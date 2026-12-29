import { extractKeywords } from '@/domain/keywords/extractor';
import { stripHtmlAndDecode } from '@/domain/keywords/normalizer';
import type { Article, ArticleCategory, ArticleLanguage, ArticleSource } from '@/domain/types';
import { canonicalizeUrl, createArticleId, sanitizeHttpUrl } from '@/domain/url';
import { isDuplicateOrLowValueSummary } from '@/server/article-summary';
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

const DIRECT_RSS_CACHE_TTL_MS = 10 * 60 * 1000;
const DIRECT_RSS_TIMEOUT_MS = 6500;
const DIRECT_SUMMARY_MAX_LEN = 280;

const directRssCache = new TtlCache<Article[]>(20);

export interface DirectRssFeedSpec {
  id: string;
  url: string;
  source: Extract<ArticleSource, 'korean-rss' | 'global-rss'>;
  sourceLabel: string;
  category: ArticleCategory;
  language: ArticleLanguage;
  limit: number;
  detectScienceCategory?: boolean;
}

export const KOREAN_DIRECT_RSS_FEEDS: readonly DirectRssFeedSpec[] = [
  {
    id: 'yna-all',
    url: 'https://www.yna.co.kr/rss/news.xml',
    source: 'korean-rss',
    sourceLabel: '연합뉴스',
    category: 'general',
    language: 'ko',
    limit: 8,
  },
  {
    id: 'yna-politics',
    url: 'https://www.yna.co.kr/rss/politics.xml',
    source: 'korean-rss',
    sourceLabel: '연합뉴스 정치',
    category: 'general',
    language: 'ko',
    limit: 6,
  },
  {
    id: 'yna-society',
    url: 'https://www.yna.co.kr/rss/society.xml',
    source: 'korean-rss',
    sourceLabel: '연합뉴스 사회',
    category: 'general',
    language: 'ko',
    limit: 6,
  },
  {
    id: 'sbs-headline',
    url: 'https://news.sbs.co.kr/news/headlineRssFeed.do?plink=RSSREADER',
    source: 'korean-rss',
    sourceLabel: 'SBS 뉴스',
    category: 'general',
    language: 'ko',
    limit: 6,
  },
  {
    id: 'donga-all',
    url: 'https://rss.donga.com/total.xml',
    source: 'korean-rss',
    sourceLabel: '동아일보',
    category: 'general',
    language: 'ko',
    limit: 6,
  },
  {
    id: 'yna-economy',
    url: 'https://www.yna.co.kr/rss/economy.xml',
    source: 'korean-rss',
    sourceLabel: '연합뉴스 경제',
    category: 'economy',
    language: 'ko',
    limit: 8,
  },
  {
    id: 'mk-all',
    url: 'https://www.mk.co.kr/rss/30000001/',
    source: 'korean-rss',
    sourceLabel: '매일경제',
    category: 'economy',
    language: 'ko',
    limit: 8,
  },
  {
    id: 'yna-international',
    url: 'https://www.yna.co.kr/rss/international.xml',
    source: 'korean-rss',
    sourceLabel: '연합뉴스 국제',
    category: 'world',
    language: 'ko',
    limit: 8,
  },
  {
    id: 'yna-culture',
    url: 'https://www.yna.co.kr/rss/culture.xml',
    source: 'korean-rss',
    sourceLabel: '연합뉴스 문화',
    category: 'culture',
    language: 'ko',
    limit: 8,
  },
  {
    id: 'yna-sports',
    url: 'https://www.yna.co.kr/rss/sports.xml',
    source: 'korean-rss',
    sourceLabel: '연합뉴스 스포츠',
    category: 'sports',
    language: 'ko',
    limit: 8,
  },
  {
    id: 'geeknews',
    url: 'https://feeds.feedburner.com/geeknews-feed',
    source: 'korean-rss',
    sourceLabel: 'GeekNews',
    category: 'tech',
    language: 'ko',
    limit: 6,
  },
  {
    id: 'etnews-it',
    url: 'https://rss.etnews.com/Section902.xml',
    source: 'korean-rss',
    sourceLabel: '전자신문',
    category: 'tech',
    language: 'ko',
    limit: 6,
  },
];

export const GLOBAL_DIRECT_RSS_FEEDS: readonly DirectRssFeedSpec[] = [
  {
    id: 'bbc-world',
    url: 'https://feeds.bbci.co.uk/news/world/rss.xml',
    source: 'global-rss',
    sourceLabel: 'BBC World',
    category: 'world',
    language: 'en',
    limit: 8,
  },
  {
    id: 'bbc-business',
    url: 'https://feeds.bbci.co.uk/news/business/rss.xml',
    source: 'global-rss',
    sourceLabel: 'BBC Business',
    category: 'economy',
    language: 'en',
    limit: 6,
  },
  {
    id: 'bbc-culture',
    url: 'https://feeds.bbci.co.uk/news/entertainment_and_arts/rss.xml',
    source: 'global-rss',
    sourceLabel: 'BBC Culture',
    category: 'culture',
    language: 'en',
    limit: 6,
  },
  {
    id: 'bbc-sport',
    url: 'https://feeds.bbci.co.uk/sport/rss.xml',
    source: 'global-rss',
    sourceLabel: 'BBC Sport',
    category: 'sports',
    language: 'en',
    limit: 6,
  },
  {
    id: 'bbc-science',
    url: 'https://feeds.bbci.co.uk/news/science_and_environment/rss.xml',
    source: 'global-rss',
    sourceLabel: 'BBC Science',
    category: 'science',
    language: 'en',
    limit: 6,
  },
  {
    id: 'bbc-tech',
    url: 'https://feeds.bbci.co.uk/news/technology/rss.xml',
    source: 'global-rss',
    sourceLabel: 'BBC Tech',
    category: 'tech',
    language: 'en',
    limit: 5,
  },
  {
    id: 'the-verge',
    url: 'https://www.theverge.com/rss/index.xml',
    source: 'global-rss',
    sourceLabel: 'The Verge',
    category: 'tech',
    language: 'en',
    limit: 5,
  },
  {
    id: 'ars-technica',
    url: 'https://feeds.arstechnica.com/arstechnica/index',
    source: 'global-rss',
    sourceLabel: 'Ars Technica',
    category: 'tech',
    language: 'en',
    limit: 5,
    detectScienceCategory: true,
  },
];

const YNA_DATELINE_RE = /^\([^)]+=연합뉴스\)\s*[^=]{0,24}=\s*/;
const TRAILING_READ_MORE_RE =
  /\s*(?:Read more|Continue reading|원문\s*보기|기사\s*전문)\s*\.{0,3}\s*$/i;

function cleanDirectFeedSummary(rawText: string): string {
  return rawText
    .replace(YNA_DATELINE_RE, '')
    .replace(TRAILING_READ_MORE_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function resolveFeedEntryUrl(item: Record<string, unknown>): string | null {
  const linkNode = item.link;
  if (typeof linkNode === 'string') {
    return sanitizeHttpUrl(linkNode);
  }
  const links = asArray(
    linkNode as Record<string, unknown> | Record<string, unknown>[] | undefined
  );
  const alternate = links.find(
    (link) =>
      link &&
      typeof link === 'object' &&
      (link['@_rel'] === 'alternate' || link['@_type'] === 'text/html') &&
      typeof link['@_href'] === 'string'
  );
  if (alternate && typeof alternate['@_href'] === 'string') {
    const safe = sanitizeHttpUrl(alternate['@_href']);
    if (safe) return safe;
  }
  for (const link of links) {
    if (link && typeof link === 'object' && typeof link['@_href'] === 'string') {
      const safe = sanitizeHttpUrl(link['@_href']);
      if (safe) return safe;
    }
    const text = extractTextNode(link);
    if (text) {
      const safe = sanitizeHttpUrl(text);
      if (safe) return safe;
    }
  }
  return sanitizeHttpUrl(extractTextNode(item.guid) || extractTextNode(item.id));
}

function resolveEntryCategory(
  item: Record<string, unknown>,
  spec: DirectRssFeedSpec
): ArticleCategory {
  if (!spec.detectScienceCategory) return spec.category;
  const categories = asArray(item.category).map((cat) => {
    if (
      cat &&
      typeof cat === 'object' &&
      typeof (cat as Record<string, unknown>)['@_term'] === 'string'
    ) {
      return String((cat as Record<string, unknown>)['@_term']).toLowerCase();
    }
    return stripHtmlAndDecode(extractTextNode(cat)).toLowerCase();
  });
  if (categories.some((cat) => cat.includes('math'))) return 'math';
  if (
    categories.some(
      (cat) => cat.includes('science') || cat.includes('physics') || cat.includes('space')
    )
  ) {
    return 'science';
  }
  return spec.category;
}

/**
 * Parses an RSS 2.0 or Atom XML payload from an official publisher feed into normalized Articles.
 */
export function parseDirectRssXml(xml: string, spec: DirectRssFeedSpec): Article[] {
  const parsed = xmlParser.parse(xml) as {
    rss?: { channel?: { item?: Record<string, unknown> | Record<string, unknown>[] } };
    feed?: { entry?: Record<string, unknown> | Record<string, unknown>[] };
  };

  const rawEntries = [...asArray(parsed?.rss?.channel?.item), ...asArray(parsed?.feed?.entry)];

  const articles: Article[] = [];
  for (const item of rawEntries) {
    if (articles.length >= spec.limit) break;
    if (!item || typeof item !== 'object') continue;

    const safeUrl = resolveFeedEntryUrl(item);
    if (!safeUrl) continue;

    const title = stripHtmlAndDecode(extractTextNode(item.title));
    if (!title) continue;

    const rawDescription = extractTextNode(item.description);
    const rawSummary = extractTextNode(item.summary);
    const rawContentEncoded = extractTextNode(item['content:encoded']);
    const rawContent = extractTextNode(item.content);

    const summaryCandidateRaw = rawDescription || rawSummary || rawContent || rawContentEncoded;
    const cleanedSummary = cleanDirectFeedSummary(stripHtmlAndDecode(summaryCandidateRaw));
    const hasUsefulSummary = !isDuplicateOrLowValueSummary(
      cleanedSummary,
      title,
      undefined,
      spec.sourceLabel
    );
    const summary = hasUsefulSummary ? truncateText(cleanedSummary, DIRECT_SUMMARY_MAX_LEN) : '';

    const imageUrl = extractRssImageUrl(item, [
      rawContentEncoded,
      rawContent,
      rawDescription,
      rawSummary,
    ]);

    const publishedAt = safeIsoDate(
      extractTextNode(item.pubDate) ||
        extractTextNode(item.published) ||
        extractTextNode(item.updated) ||
        extractTextNode(item['dc:date'])
    );

    articles.push({
      id: createArticleId(safeUrl),
      title,
      summary,
      url: safeUrl,
      source: spec.source,
      sourceLabel: spec.sourceLabel,
      category: resolveEntryCategory(item, spec),
      language: spec.language,
      publishedAt,
      keywords: extractKeywords({
        title,
        summary: summary || undefined,
        maxKeywords: 6,
      }),
      ...(imageUrl ? { imageUrl } : {}),
    });
  }

  return articles;
}

async function fetchDirectFeedGroup(
  cacheKey: string,
  specs: readonly DirectRssFeedSpec[],
  bypassCache: boolean
): Promise<Article[]> {
  return directRssCache.getOrLoad(
    cacheKey,
    DIRECT_RSS_CACHE_TTL_MS,
    async () => {
      const settled = await Promise.allSettled(
        specs.map(async (spec) => {
          const res = await fetchWithTimeout(
            spec.url,
            DIRECT_RSS_TIMEOUT_MS,
            'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8'
          );
          if (!res.ok) {
            throw new Error(`${spec.sourceLabel} feed failed with HTTP ${res.status}`);
          }
          const xml = await res.text();
          return parseDirectRssXml(xml, spec);
        })
      );

      let fulfilledCount = 0;
      let firstError: unknown = null;
      const collected: Article[] = [];
      const seenUrls = new Set<string>();

      for (const result of settled) {
        if (result.status === 'fulfilled') {
          fulfilledCount += 1;
          for (const article of result.value) {
            const canon = canonicalizeUrl(article.url);
            if (seenUrls.has(canon)) continue;
            seenUrls.add(canon);
            collected.push(article);
          }
        } else if (!firstError) {
          firstError = result.reason;
        }
      }

      if (fulfilledCount === 0) {
        throw firstError instanceof Error
          ? firstError
          : new Error(`All direct RSS feeds failed for ${cacheKey}`);
      }

      collected.sort((a, b) => {
        const timeA = Date.parse(a.publishedAt);
        const timeB = Date.parse(b.publishedAt);
        return (Number.isFinite(timeB) ? timeB : 0) - (Number.isFinite(timeA) ? timeA : 0);
      });

      return collected;
    },
    {
      bypassCache,
      shouldCache: (items) => items.length > 0,
    }
  );
}

/**
 * Fetches curated Korean official media & tech RSS feeds with real summaries and thumbnails.
 */
export async function fetchKoreanDirectRssArticles(bypassCache = false): Promise<Article[]> {
  return fetchDirectFeedGroup('direct-rss:ko', KOREAN_DIRECT_RSS_FEEDS, bypassCache);
}

/**
 * Fetches curated global general & tech official RSS feeds with real summaries and thumbnails.
 */
export async function fetchGlobalDirectRssArticles(bypassCache = false): Promise<Article[]> {
  return fetchDirectFeedGroup('direct-rss:en', GLOBAL_DIRECT_RSS_FEEDS, bypassCache);
}
