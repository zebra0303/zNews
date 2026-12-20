import { stripHtmlAndDecode } from '@/domain/keywords/normalizer';
import type { Article } from '@/domain/types';
import { fetchSafeHtml, isEligiblePublicHtmlUrl, isPublicHttpUrl } from '@/server/safe-html-fetch';
import { TtlCache } from '@/server/ttl-cache';
import { decodeAttributeEntities, truncateText } from '@/server/xml-parser';

export { isPublicHttpUrl };

export interface OpenGraphMeta {
  imageUrl?: string;
  description?: string;
}

export interface OpenGraphEnrichOptions {
  maxArticles?: number;
  concurrency?: number;
  timeoutMs?: number;
}

const DEFAULT_MAX_ARTICLES = 12;
const DEFAULT_CONCURRENCY = 4;
const DEFAULT_TIMEOUT_MS = 2500;
const MAX_HTML_BYTES = 64 * 1024;
const OG_DESCRIPTION_MIN_LEN = 20;
const OG_DESCRIPTION_MAX_LEN = 240;
const OG_CACHE_MAX_ENTRIES = 200;
const OG_SUCCESS_TTL_MS = 15 * 60 * 1000;
const OG_FAILURE_TTL_MS = 5 * 60 * 1000;

const EXCLUDED_HOSTS = ['news.ycombinator.com', 'arxiv.org', 'news.google.com'];
const META_TAG_RE = /<meta\b[^>]*>/gi;
const ATTR_RE = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
const HN_STATS_SUMMARY_RE = /^Hacker News · (\d+ points · \d+ comments)$/;

const ogCache = new TtlCache<OpenGraphMeta>(OG_CACHE_MAX_ENTRIES);

function resolvePublicImageUrl(rawValue: string | undefined, baseUrl: string): string | undefined {
  if (!rawValue) return undefined;
  const decoded = decodeAttributeEntities(rawValue.trim());
  if (!decoded) return undefined;
  try {
    const resolved = new URL(decoded, baseUrl).toString();
    return isPublicHttpUrl(resolved) ? resolved : undefined;
  } catch {
    return undefined;
  }
}

function cleanMetaDescription(rawValue: string | undefined): string | undefined {
  if (!rawValue) return undefined;
  const cleaned = stripHtmlAndDecode(rawValue);
  if (cleaned.length < OG_DESCRIPTION_MIN_LEN) return undefined;
  return truncateText(cleaned, OG_DESCRIPTION_MAX_LEN);
}

/**
 * Extracts OpenGraph/Twitter image and description metadata from an HTML head fragment.
 */
export function parseOpenGraphMeta(html: string, baseUrl: string): OpenGraphMeta {
  const imageCandidates: { og: string[]; twitter: string[] } = { og: [], twitter: [] };
  const descCandidates: { og: string[]; meta: string[] } = { og: [], meta: [] };

  for (const tagMatch of html.matchAll(META_TAG_RE)) {
    const tag = tagMatch[0];
    let key = '';
    let content: string | undefined;

    for (const attrMatch of tag.matchAll(ATTR_RE)) {
      const attrName = attrMatch[1].toLowerCase();
      const attrValue = attrMatch[2] ?? attrMatch[3] ?? attrMatch[4] ?? '';
      if (attrName === 'property' || attrName === 'name') {
        key = attrValue.trim().toLowerCase();
      } else if (attrName === 'content') {
        content = attrValue;
      }
    }

    if (!key || !content) continue;
    if (key === 'og:image') {
      imageCandidates.og.push(content);
    } else if (key === 'twitter:image') {
      imageCandidates.twitter.push(content);
    } else if (key === 'og:description') {
      descCandidates.og.push(content);
    } else if (key === 'description') {
      descCandidates.meta.push(content);
    }
  }

  let imageUrl: string | undefined;
  for (const candidate of [...imageCandidates.og, ...imageCandidates.twitter]) {
    const safe = resolvePublicImageUrl(candidate, baseUrl);
    if (safe) {
      imageUrl = safe;
      break;
    }
  }

  let description: string | undefined;
  for (const candidate of [...descCandidates.og, ...descCandidates.meta]) {
    const cleaned = cleanMetaDescription(candidate);
    if (cleaned) {
      description = cleaned;
      break;
    }
  }

  const meta: OpenGraphMeta = {};
  if (imageUrl) meta.imageUrl = imageUrl;
  if (description) meta.description = description;
  return meta;
}

async function fetchOpenGraphMeta(url: string, timeoutMs: number): Promise<OpenGraphMeta> {
  const cached = ogCache.get(url);
  if (cached !== undefined) return cached;

  const fetched = await fetchSafeHtml({
    url,
    maxBytes: MAX_HTML_BYTES,
    timeoutMs,
    stopAtHeadEnd: true,
    userAgent: 'zNews/1.0 (+https://localhost)',
  });

  if (!fetched) {
    ogCache.set(url, {}, OG_FAILURE_TTL_MS);
    return {};
  }

  const meta = parseOpenGraphMeta(fetched.html, fetched.effectiveUrl);
  const ttl = meta.imageUrl || meta.description ? OG_SUCCESS_TTL_MS : OG_FAILURE_TTL_MS;
  ogCache.set(url, meta, ttl);
  return meta;
}

function applyOpenGraphMeta(article: Article, meta: OpenGraphMeta): Article {
  if (!meta.imageUrl && !meta.description) return article;

  let summary = article.summary;
  if (meta.description) {
    if (article.source === 'hn') {
      const statsMatch = article.summary.match(HN_STATS_SUMMARY_RE);
      if (statsMatch) {
        summary = `${meta.description} (${statsMatch[1]})`;
      } else if (article.summary === 'Hacker News top story' || !article.summary.trim()) {
        summary = meta.description;
      }
    } else if (!article.summary.trim() || article.summary === article.title) {
      summary = meta.description;
    }
  }

  return {
    ...article,
    summary,
    ...(meta.imageUrl ? { imageUrl: meta.imageUrl } : {}),
  };
}

/**
 * Enriches eligible articles missing `imageUrl` with SSRF-safe, TTL-cached OpenGraph metadata.
 */
export async function enrichArticlesWithOpenGraph(
  articles: Article[],
  options: OpenGraphEnrichOptions = {}
): Promise<Article[]> {
  if (articles.length === 0) return articles;

  const maxArticles = Math.max(0, options.maxArticles ?? DEFAULT_MAX_ARTICLES);
  const concurrency = Math.max(1, options.concurrency ?? DEFAULT_CONCURRENCY);
  const timeoutMs = Math.max(100, options.timeoutMs ?? DEFAULT_TIMEOUT_MS);

  const result = [...articles];
  const targetIndices: number[] = [];

  for (let i = 0; i < articles.length && targetIndices.length < maxArticles; i += 1) {
    const article = articles[i];
    if (!article.imageUrl && isEligiblePublicHtmlUrl(article.url, EXCLUDED_HOSTS)) {
      targetIndices.push(i);
    }
  }

  if (targetIndices.length === 0) return result;

  let nextCursor = 0;
  const workerCount = Math.min(concurrency, targetIndices.length);

  const workers = Array.from({ length: workerCount }, async () => {
    while (nextCursor < targetIndices.length) {
      const idx = targetIndices[nextCursor];
      nextCursor += 1;
      const article = articles[idx];
      const meta = await fetchOpenGraphMeta(article.url, timeoutMs);
      result[idx] = applyOpenGraphMeta(article, meta);
    }
  });

  await Promise.all(workers);
  return result;
}
