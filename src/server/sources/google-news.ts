import { extractKeywords } from '@/domain/keywords/extractor';
import {
  normalizeKeyword,
  stripHtmlAndDecode,
  stripPublisherSuffix,
} from '@/domain/keywords/normalizer';
import type { Article, ArticleCategory, ArticleLanguage } from '@/domain/types';
import { createArticleId, sanitizeHttpUrl } from '@/domain/url';
import { TtlCache } from '@/server/ttl-cache';
import {
  asArray,
  extractRssImageUrl,
  extractTextNode,
  fetchWithTimeout,
  safeIsoDate,
  truncateText,
  xmlParser,
} from '@/server/xml-parser';

const GOOGLE_NEWS_KO_TOP_URL = 'https://news.google.com/rss?hl=ko&gl=KR&ceid=KR:ko';
const GOOGLE_NEWS_EN_TOP_URL = 'https://news.google.com/rss?hl=en-US&gl=US&ceid=US:en';
const GOOGLE_NEWS_KO_TECH_URL =
  'https://news.google.com/rss/headlines/section/topic/TECHNOLOGY?hl=ko&gl=KR&ceid=KR:ko';
const GOOGLE_NEWS_KO_FALLBACK_QUERY = '인공지능 OR 반도체 OR 과학 OR 수학';

const SEARCH_CACHE_TTL_MS = 5 * 60 * 1000;
const DEFAULT_KO_CACHE_TTL_MS = 10 * 60 * 1000;
const DESCRIPTION_MAX_LEN = 280;

const googleNewsCache = new TtlCache<Article[]>(200);

export interface ParseGoogleNewsOptions {
  lang: ArticleLanguage;
  category: ArticleCategory;
  originKeyword?: string;
  limit?: number;
  sortByLatest?: boolean;
}

/**
 * Builds a localized Google News RSS search URL for Korean or English queries.
 */
export function buildGoogleNewsSearchUrl(query: string, lang: ArticleLanguage): string {
  const encoded = encodeURIComponent(query.trim());
  if (lang === 'ko') {
    return `https://news.google.com/rss/search?q=${encoded}&hl=ko&gl=KR&ceid=KR:ko`;
  }
  return `https://news.google.com/rss/search?q=${encoded}&hl=en-US&gl=US&ceid=US:en`;
}

function normalizeComparableText(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9가-힣]/g, '');
}

function isDuplicateTitleDescription(
  description: string,
  cleanTitle: string,
  publisher?: string,
  sourceLabel?: string
): boolean {
  if (!description) return true;

  const descNorm = normalizeComparableText(description);
  const titleNorm = normalizeComparableText(cleanTitle);
  if (!descNorm || descNorm === titleNorm) return true;

  let stripped = description;
  for (const part of [cleanTitle, publisher, sourceLabel]) {
    if (part) {
      stripped = stripped.split(part).join(' ');
    }
  }
  const remainderNorm = normalizeComparableText(stripped);
  return remainderNorm.length === 0;
}

function buildFallbackSummary(
  sourceLabel: string,
  lang: ArticleLanguage,
  category: ArticleCategory,
  originKeyword?: string
): string {
  if (originKeyword) {
    return lang === 'ko'
      ? `${sourceLabel} · '${originKeyword}' 관련 최신 기사`
      : `${sourceLabel} · Latest coverage on "${originKeyword}"`;
  }
  if (category === 'general') {
    return lang === 'ko'
      ? `${sourceLabel} · 주요 종합 뉴스 헤드라인`
      : `${sourceLabel} · Top global news headline`;
  }
  return lang === 'ko'
    ? `${sourceLabel} · 주요 기술·과학 헤드라인`
    : `${sourceLabel} · Top technology headline`;
}

/**
 * Parses Google News RSS XML into normalized Articles with publisher extraction and safe URLs.
 */
export function parseGoogleNewsRssXml(xml: string, options: ParseGoogleNewsOptions): Article[] {
  const limit = options.limit ?? 10;
  const parseCap = options.sortByLatest ? Math.max(limit * 3, 30) : limit;
  const originTrimmed = options.originKeyword?.trim() || undefined;
  const parsed = xmlParser.parse(xml) as {
    rss?: { channel?: { item?: Record<string, unknown> | Record<string, unknown>[] } };
  };
  const items = asArray(parsed?.rss?.channel?.item);
  const articles: Article[] = [];

  for (const item of items) {
    if (articles.length >= parseCap) break;
    if (!item || typeof item !== 'object') continue;

    const safeUrl = sanitizeHttpUrl(extractTextNode(item.link));
    if (!safeUrl) continue;

    const rawTitle = extractTextNode(item.title);
    const { cleanTitle, publisher } = stripPublisherSuffix(rawTitle);
    if (!cleanTitle) continue;

    const sourceTagText = stripHtmlAndDecode(extractTextNode(item.source));
    const defaultLabel = options.lang === 'ko' ? 'Google 뉴스' : 'Google News';
    const sourceLabel = sourceTagText || publisher || defaultLabel;

    const rawContentEncoded = extractTextNode(item['content:encoded']);
    const rawDescriptionNode = extractTextNode(item.description);
    const rawDesc = stripHtmlAndDecode(rawDescriptionNode);
    const duplicated = isDuplicateTitleDescription(rawDesc, cleanTitle, publisher, sourceLabel);
    const summary = duplicated
      ? buildFallbackSummary(sourceLabel, options.lang, options.category, originTrimmed)
      : truncateText(rawDesc, DESCRIPTION_MAX_LEN);
    const imageUrl = extractRssImageUrl(item, [rawContentEncoded, rawDescriptionNode]);

    const extracted = extractKeywords({
      title: cleanTitle,
      summary: duplicated ? undefined : summary,
      maxKeywords: 6,
    });

    let keywords = extracted;
    if (originTrimmed) {
      const originNorm = normalizeKeyword(originTrimmed);
      const hasOrigin = extracted.some((kw) => normalizeKeyword(kw) === originNorm);
      if (!hasOrigin) {
        keywords = [originTrimmed, ...extracted].slice(0, 6);
      }
    }

    const article: Article = {
      id: createArticleId(safeUrl),
      title: cleanTitle,
      summary,
      url: safeUrl,
      source: options.lang === 'ko' ? 'google-news-ko' : 'google-news-en',
      sourceLabel,
      category: options.category,
      language: options.lang,
      publishedAt: safeIsoDate(extractTextNode(item.pubDate)),
      keywords,
    };
    if (originTrimmed) {
      article.originKeyword = originTrimmed;
    }
    if (imageUrl) {
      article.imageUrl = imageUrl;
    }

    articles.push(article);
  }

  if (options.sortByLatest) {
    articles.sort((a, b) => {
      const timeA = Date.parse(a.publishedAt);
      const timeB = Date.parse(b.publishedAt);
      return (Number.isFinite(timeB) ? timeB : 0) - (Number.isFinite(timeA) ? timeA : 0);
    });
    return articles.slice(0, limit);
  }

  return articles;
}

/**
 * Searches Google News RSS for a localized keyword with 5-minute TTL caching.
 */
export async function fetchGoogleNewsSearch(
  query: string,
  lang: ArticleLanguage,
  bypassCache = false
): Promise<Article[]> {
  const trimmed = query.trim();
  const cacheKey = `gn:search:${lang}:${trimmed.toLowerCase()}`;
  if (!bypassCache) {
    const cached = googleNewsCache.get(cacheKey);
    if (cached) return cached;
  }

  const res = await fetchWithTimeout(
    buildGoogleNewsSearchUrl(trimmed, lang),
    7000,
    'application/rss+xml, application/xml, text/xml'
  );
  if (!res.ok) {
    throw new Error(`Google News search failed with HTTP ${res.status}`);
  }

  const xml = await res.text();
  const articles = parseGoogleNewsRssXml(xml, {
    lang,
    category: 'personalized',
    originKeyword: trimmed,
    limit: 10,
    sortByLatest: true,
  });

  googleNewsCache.set(cacheKey, articles, SEARCH_CACHE_TTL_MS);
  return articles;
}

/**
 * Fetches default Korean technology headlines from Google News RSS with fallback search query.
 */
export async function fetchDefaultKoreanTechArticles(bypassCache = false): Promise<Article[]> {
  const cacheKey = 'gn:default:ko-tech';
  if (!bypassCache) {
    const cached = googleNewsCache.get(cacheKey);
    if (cached) return cached;
  }

  let articles: Article[] = [];
  let primaryError: unknown = null;

  try {
    const res = await fetchWithTimeout(
      GOOGLE_NEWS_KO_TECH_URL,
      7000,
      'application/rss+xml, application/xml, text/xml'
    );
    if (!res.ok) {
      throw new Error(`Google News Korean tech headlines failed with HTTP ${res.status}`);
    }
    const xml = await res.text();
    articles = parseGoogleNewsRssXml(xml, {
      lang: 'ko',
      category: 'tech',
      limit: 15,
      sortByLatest: true,
    });
  } catch (error) {
    primaryError = error;
  }

  if (articles.length === 0) {
    const fallbackRes = await fetchWithTimeout(
      buildGoogleNewsSearchUrl(GOOGLE_NEWS_KO_FALLBACK_QUERY, 'ko'),
      7000,
      'application/rss+xml, application/xml, text/xml'
    );
    if (!fallbackRes.ok) {
      if (primaryError instanceof Error) {
        throw primaryError;
      }
      throw new Error(`Google News Korean fallback failed with HTTP ${fallbackRes.status}`);
    }
    const fallbackXml = await fallbackRes.text();
    articles = parseGoogleNewsRssXml(fallbackXml, {
      lang: 'ko',
      category: 'tech',
      limit: 15,
      sortByLatest: true,
    });
  }

  googleNewsCache.set(cacheKey, articles, DEFAULT_KO_CACHE_TTL_MS);
  return articles;
}

/**
 * Fetches all-category top headlines from Google News Korea RSS (경제, 정치, 사회, 국제, 문화, 스포츠, IT 등 전체).
 */
export async function fetchDefaultKoreanTopHeadlines(bypassCache = false): Promise<Article[]> {
  const cacheKey = 'gn:default:ko-top';
  if (!bypassCache) {
    const cached = googleNewsCache.get(cacheKey);
    if (cached) return cached;
  }

  const res = await fetchWithTimeout(
    GOOGLE_NEWS_KO_TOP_URL,
    7000,
    'application/rss+xml, application/xml, text/xml'
  );
  if (!res.ok) {
    throw new Error(`Google News Korean top headlines failed with HTTP ${res.status}`);
  }

  const xml = await res.text();
  const articles = parseGoogleNewsRssXml(xml, {
    lang: 'ko',
    category: 'general',
    limit: 20,
    sortByLatest: true,
  });

  googleNewsCache.set(cacheKey, articles, DEFAULT_KO_CACHE_TTL_MS);
  return articles;
}

/**
 * Fetches all-category top headlines from Google News US/Global RSS.
 */
export async function fetchDefaultEnglishTopHeadlines(bypassCache = false): Promise<Article[]> {
  const cacheKey = 'gn:default:en-top';
  if (!bypassCache) {
    const cached = googleNewsCache.get(cacheKey);
    if (cached) return cached;
  }

  const res = await fetchWithTimeout(
    GOOGLE_NEWS_EN_TOP_URL,
    7000,
    'application/rss+xml, application/xml, text/xml'
  );
  if (!res.ok) {
    throw new Error(`Google News English top headlines failed with HTTP ${res.status}`);
  }

  const xml = await res.text();
  const articles = parseGoogleNewsRssXml(xml, {
    lang: 'en',
    category: 'general',
    limit: 15,
    sortByLatest: true,
  });

  googleNewsCache.set(cacheKey, articles, DEFAULT_KO_CACHE_TTL_MS);
  return articles;
}
