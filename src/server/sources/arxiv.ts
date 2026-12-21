import { extractKeywords } from '@/domain/keywords/extractor';
import { stripHtmlAndDecode } from '@/domain/keywords/normalizer';
import type { Article, ArticleCategory } from '@/domain/types';
import { createArticleId, sanitizeHttpUrl } from '@/domain/url';
import { isDuplicateOrLowValueSummary } from '@/server/article-summary';
import { TtlCache } from '@/server/ttl-cache';
import {
  asArray,
  extractTextNode,
  fetchWithTimeout,
  safeIsoDate,
  truncateText,
  xmlParser,
} from '@/server/xml-parser';

const ARXIV_FEED_URL =
  'https://export.arxiv.org/api/query?search_query=cat:math.*+OR+cat:cs.AI&sortBy=submittedDate&sortOrder=descending&max_results=20';
const ARXIV_CACHE_TTL_MS = 10 * 60 * 1000;
const ARXIV_SUMMARY_MAX_LEN = 320;

const arxivCache = new TtlCache<Article[]>(20);

function resolveArxivUrl(entry: Record<string, unknown>): string | null {
  const links = asArray(
    entry.link as Record<string, unknown> | Record<string, unknown>[] | undefined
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
  }

  return sanitizeHttpUrl(extractTextNode(entry.id));
}

function resolvePrimaryCategory(entry: Record<string, unknown>): string {
  const primaryNode = entry['arxiv:primary_category'] as Record<string, unknown> | undefined;
  if (primaryNode && typeof primaryNode['@_term'] === 'string' && primaryNode['@_term'].trim()) {
    return primaryNode['@_term'].trim();
  }
  const categories = asArray(
    entry.category as Record<string, unknown> | Record<string, unknown>[] | undefined
  );
  for (const cat of categories) {
    if (
      cat &&
      typeof cat === 'object' &&
      typeof cat['@_term'] === 'string' &&
      cat['@_term'].trim()
    ) {
      return cat['@_term'].trim();
    }
  }
  return '';
}

/**
 * Parses an arXiv Atom feed XML payload into normalized math/science Articles.
 */
export function parseArxivXml(xml: string): Article[] {
  const parsed = xmlParser.parse(xml) as {
    feed?: { entry?: Record<string, unknown> | Record<string, unknown>[] };
  };
  const entries = asArray(parsed?.feed?.entry);
  const articles: Article[] = [];

  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;

    const safeUrl = resolveArxivUrl(entry);
    if (!safeUrl) continue;

    const title = stripHtmlAndDecode(extractTextNode(entry.title));
    if (!title) continue;

    const cleanSummary = stripHtmlAndDecode(extractTextNode(entry.summary));
    const summary = !isDuplicateOrLowValueSummary(cleanSummary, title)
      ? truncateText(cleanSummary, ARXIV_SUMMARY_MAX_LEN)
      : '';

    const primaryCat = resolvePrimaryCategory(entry);
    const category: ArticleCategory = primaryCat.startsWith('math.') ? 'math' : 'science';
    const sourceLabel = primaryCat ? `arXiv (${primaryCat})` : 'arXiv';

    const publishedAt = safeIsoDate(
      extractTextNode(entry.published) || extractTextNode(entry.updated)
    );

    articles.push({
      id: createArticleId(safeUrl),
      title,
      summary,
      url: safeUrl,
      source: 'arxiv',
      sourceLabel,
      category,
      language: 'en',
      publishedAt,
      keywords: extractKeywords({ title, summary: cleanSummary || undefined }),
    });
  }

  return articles;
}

/**
 * Fetches latest math and AI papers from arXiv Atom API with 10-minute TTL caching.
 */
export async function fetchArxivArticles(bypassCache = false): Promise<Article[]> {
  const cacheKey = 'arxiv:default';
  if (!bypassCache) {
    const cached = arxivCache.get(cacheKey);
    if (cached) return cached;
  }

  const res = await fetchWithTimeout(
    ARXIV_FEED_URL,
    7000,
    'application/atom+xml, application/xml, text/xml'
  );
  if (!res.ok) {
    throw new Error(`arXiv feed failed with HTTP ${res.status}`);
  }

  const xml = await res.text();
  const articles = parseArxivXml(xml);
  arxivCache.set(cacheKey, articles, ARXIV_CACHE_TTL_MS);
  return articles;
}
