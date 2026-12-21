import { extractKeywords } from '@/domain/keywords/extractor';
import { stripHtmlAndDecode } from '@/domain/keywords/normalizer';
import type { Article, ArticleCategory } from '@/domain/types';
import { createArticleId, sanitizeHttpUrl } from '@/domain/url';
import { cleanQuantaBoilerplate, isDuplicateOrLowValueSummary } from '@/server/article-summary';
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

const QUANTA_FEED_URL = 'https://www.quantamagazine.org/feed/';
const QUANTA_LIMIT = 20;
const QUANTA_SUMMARY_MAX_LEN = 300;
const QUANTA_CACHE_TTL_MS = 10 * 60 * 1000;

const quantaCache = new TtlCache<Article[]>(20);

/**
 * Parses Quanta Magazine RSS 2.0 XML into normalized math/science Articles.
 */
export function parseQuantaRssXml(xml: string): Article[] {
  const parsed = xmlParser.parse(xml) as {
    rss?: { channel?: { item?: Record<string, unknown> | Record<string, unknown>[] } };
  };
  const items = asArray(parsed?.rss?.channel?.item);
  const articles: Article[] = [];

  for (const item of items) {
    if (articles.length >= QUANTA_LIMIT) break;
    if (!item || typeof item !== 'object') continue;

    const safeUrl = sanitizeHttpUrl(extractTextNode(item.link));
    if (!safeUrl) continue;

    const title = stripHtmlAndDecode(extractTextNode(item.title));
    if (!title) continue;

    const rawContentEncoded = extractTextNode(item['content:encoded']);
    const rawDescription = extractTextNode(item.description);
    const cleanDescription = cleanQuantaBoilerplate(stripHtmlAndDecode(rawDescription));
    const hasUsefulSummary = !isDuplicateOrLowValueSummary(
      cleanDescription,
      title,
      undefined,
      'Quanta Magazine'
    );
    const summary = hasUsefulSummary ? truncateText(cleanDescription, QUANTA_SUMMARY_MAX_LEN) : '';
    const imageUrl = extractRssImageUrl(item, [rawContentEncoded, rawDescription]);

    const categories = asArray(item.category).map((cat) =>
      stripHtmlAndDecode(extractTextNode(cat)).toLowerCase()
    );
    const category: ArticleCategory = categories.some((cat) => cat.includes('math'))
      ? 'math'
      : 'science';

    articles.push({
      id: createArticleId(safeUrl),
      title,
      summary,
      url: safeUrl,
      source: 'quanta',
      sourceLabel: 'Quanta Magazine',
      category,
      language: 'en',
      publishedAt: safeIsoDate(extractTextNode(item.pubDate)),
      keywords: extractKeywords({
        title,
        summary: cleanDescription || undefined,
      }),
      ...(imageUrl ? { imageUrl } : {}),
    });
  }

  return articles;
}

/**
 * Fetches latest Quanta Magazine articles with 10-minute TTL caching.
 */
export async function fetchQuantaArticles(bypassCache = false): Promise<Article[]> {
  const cacheKey = 'quanta:feed';
  if (!bypassCache) {
    const cached = quantaCache.get(cacheKey);
    if (cached) return cached;
  }

  const res = await fetchWithTimeout(
    QUANTA_FEED_URL,
    7000,
    'application/rss+xml, application/xml, text/xml'
  );
  if (!res.ok) {
    throw new Error(`Quanta Magazine feed failed with HTTP ${res.status}`);
  }

  const xml = await res.text();
  const articles = parseQuantaRssXml(xml);
  quantaCache.set(cacheKey, articles, QUANTA_CACHE_TTL_MS);
  return articles;
}
