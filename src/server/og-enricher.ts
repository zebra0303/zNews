import { stripHtmlAndDecode } from '@/domain/keywords/normalizer';
import type { Article } from '@/domain/types';
import {
  extractLeadParagraphFromHtml,
  isDuplicateOrLowValueSummary,
  needsSummaryEnrichment,
} from '@/server/article-summary';
import { fetchSafeHtml, isEligiblePublicHtmlUrl, isPublicHttpUrl } from '@/server/safe-html-fetch';
import type { CachedArticleMeta, SqliteNewsRepository } from '@/server/sqlite-repository';
import { TtlCache } from '@/server/ttl-cache';
import { decodeAttributeEntities, truncateText } from '@/server/xml-parser';

export { isPublicHttpUrl };

export interface OpenGraphMeta {
  imageUrl?: string;
  description?: string;
}

export interface ParseOpenGraphOptions {
  title?: string;
}

export type ArticleMetaRepo = Pick<
  SqliteNewsRepository,
  'getCachedArticleMeta' | 'getCachedArticleMetaBatch' | 'setCachedArticleMeta'
>;

export interface OpenGraphEnrichOptions {
  maxArticles?: number;
  concurrency?: number;
  timeoutMs?: number;
  maxBytes?: number;
  repo?: ArticleMetaRepo;
}

const DEFAULT_MAX_ARTICLES = 12;
const DEFAULT_CONCURRENCY = 4;
const DEFAULT_TIMEOUT_MS = 3500;
const DEFAULT_MAX_HTML_BYTES = 192 * 1024;
const OG_DESCRIPTION_MIN_LEN = 20;
const OG_DESCRIPTION_MAX_LEN = 240;
const OG_CACHE_MAX_ENTRIES = 500;
const OG_SUCCESS_TTL_MS = 30 * 60 * 1000;
const OG_FAILURE_TTL_MS = 5 * 60 * 1000;
const SQLITE_SUCCESS_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const SQLITE_EMPTY_TTL_MS = 6 * 60 * 60 * 1000;

export const OG_EXCLUDED_HOSTS = ['news.ycombinator.com', 'arxiv.org', 'news.google.com'] as const;

const META_TAG_RE = /<meta\b[^>]*>/gi;
const LINK_TAG_RE = /<link\b[^>]*>/gi;
const LD_JSON_RE =
  /<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
const ATTR_RE = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
const HN_STATS_SUMMARY_RE = /^Hacker News · (\d+ points · \d+ comments)$/;

const IGNORED_IMAGE_PATTERNS = [
  'J6_coFbogxhRI9iM864NL_liGXvsQp2AupsKei7z0cNNfDvGUmWUy20nuUhkREQyrpY4bEeIBuc',
  '/favicon.ico',
  '1x1.gif',
  'pixel.gif',
];

const OG_USER_AGENT = 'Mozilla/5.0 (compatible; zNews/1.0; +https://znews.zlog.pe.kr)';

const ogCache = new TtlCache<OpenGraphMeta>(OG_CACHE_MAX_ENTRIES);

function resolvePublicImageUrl(rawValue: string | undefined, baseUrl: string): string | undefined {
  if (!rawValue) return undefined;
  const decoded = decodeAttributeEntities(rawValue.trim());
  if (!decoded) return undefined;
  if (IGNORED_IMAGE_PATTERNS.some((pattern) => decoded.includes(pattern))) {
    return undefined;
  }
  try {
    const resolved = new URL(decoded, baseUrl).toString();
    return isPublicHttpUrl(resolved) ? resolved : undefined;
  } catch {
    return undefined;
  }
}

function cleanMetaDescription(
  rawValue: string | undefined,
  articleTitle?: string
): string | undefined {
  if (!rawValue) return undefined;
  const cleaned = stripHtmlAndDecode(rawValue);
  if (cleaned.length < OG_DESCRIPTION_MIN_LEN) return undefined;
  if (articleTitle && isDuplicateOrLowValueSummary(cleaned, articleTitle)) return undefined;
  return truncateText(cleaned, OG_DESCRIPTION_MAX_LEN);
}

function collectJsonLdMeta(html: string): { images: string[]; descriptions: string[] } {
  const images: string[] = [];
  const descriptions: string[] = [];

  const extractImageValue = (value: unknown): void => {
    if (typeof value === 'string' && value.trim()) {
      images.push(value.trim());
      return;
    }
    if (Array.isArray(value)) {
      for (const entry of value) {
        extractImageValue(entry);
      }
      return;
    }
    if (value && typeof value === 'object') {
      const obj = value as Record<string, unknown>;
      if (typeof obj.url === 'string' && obj.url.trim()) {
        images.push(obj.url.trim());
      } else if (typeof obj.contentUrl === 'string' && obj.contentUrl.trim()) {
        images.push(obj.contentUrl.trim());
      }
    }
  };

  const visitNode = (node: unknown): void => {
    if (!node) return;
    if (Array.isArray(node)) {
      for (const item of node) visitNode(item);
      return;
    }
    if (typeof node !== 'object') return;
    const record = node as Record<string, unknown>;
    if ('image' in record) extractImageValue(record.image);
    if ('thumbnailUrl' in record) extractImageValue(record.thumbnailUrl);
    if (typeof record.description === 'string' && record.description.trim()) {
      descriptions.push(record.description.trim());
    }
    if (Array.isArray(record['@graph'])) {
      visitNode(record['@graph']);
    }
  };

  for (const match of html.matchAll(LD_JSON_RE)) {
    const rawJson = match[1]?.trim();
    if (!rawJson || rawJson.length > 32_000) continue;
    try {
      const parsed = JSON.parse(rawJson) as unknown;
      visitNode(parsed);
    } catch {
      // Ignore invalid JSON-LD blocks.
    }
  }

  return { images, descriptions };
}

/**
 * Extracts OpenGraph, Twitter, link image_src, JSON-LD, and lead-paragraph metadata from HTML.
 */
export function parseOpenGraphMeta(
  html: string,
  baseUrl: string,
  options: ParseOpenGraphOptions = {}
): OpenGraphMeta {
  const imageCandidates: {
    og: string[];
    twitter: string[];
    link: string[];
    jsonLd: string[];
  } = { og: [], twitter: [], link: [], jsonLd: [] };
  const descCandidates: {
    og: string[];
    twitter: string[];
    meta: string[];
    jsonLd: string[];
  } = { og: [], twitter: [], meta: [], jsonLd: [] };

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
    if (key === 'og:image:secure_url' || key === 'og:image' || key === 'og:image:url') {
      imageCandidates.og.push(content);
    } else if (key === 'twitter:image' || key === 'twitter:image:src') {
      imageCandidates.twitter.push(content);
    } else if (key === 'og:description') {
      descCandidates.og.push(content);
    } else if (key === 'twitter:description') {
      descCandidates.twitter.push(content);
    } else if (key === 'description') {
      descCandidates.meta.push(content);
    }
  }

  for (const tagMatch of html.matchAll(LINK_TAG_RE)) {
    const tag = tagMatch[0];
    let rel = '';
    let href: string | undefined;
    for (const attrMatch of tag.matchAll(ATTR_RE)) {
      const attrName = attrMatch[1].toLowerCase();
      const attrValue = attrMatch[2] ?? attrMatch[3] ?? attrMatch[4] ?? '';
      if (attrName === 'rel') {
        rel = attrValue.trim().toLowerCase();
      } else if (attrName === 'href') {
        href = attrValue;
      }
    }
    if (rel === 'image_src' && href) {
      imageCandidates.link.push(href);
    }
  }

  const ld = collectJsonLdMeta(html);
  imageCandidates.jsonLd.push(...ld.images);
  descCandidates.jsonLd.push(...ld.descriptions);

  let imageUrl: string | undefined;
  for (const candidate of [
    ...imageCandidates.og,
    ...imageCandidates.twitter,
    ...imageCandidates.link,
    ...imageCandidates.jsonLd,
  ]) {
    const safe = resolvePublicImageUrl(candidate, baseUrl);
    if (safe) {
      imageUrl = safe;
      break;
    }
  }

  let description: string | undefined;
  for (const candidate of [
    ...descCandidates.og,
    ...descCandidates.twitter,
    ...descCandidates.meta,
    ...descCandidates.jsonLd,
  ]) {
    const cleaned = cleanMetaDescription(candidate, options.title);
    if (cleaned) {
      description = cleaned;
      break;
    }
  }

  if (!description) {
    description = extractLeadParagraphFromHtml(html, options.title, OG_DESCRIPTION_MAX_LEN);
  }

  const meta: OpenGraphMeta = {};
  if (imageUrl) meta.imageUrl = imageUrl;
  if (description) meta.description = description;
  return meta;
}

function isFreshSqliteMeta(entry: CachedArticleMeta, nowMs: number): boolean {
  const ttl = entry.status === 'ok' ? SQLITE_SUCCESS_TTL_MS : SQLITE_EMPTY_TTL_MS;
  return nowMs - entry.updatedAt < ttl;
}

async function fetchOpenGraphMeta(
  url: string,
  title: string,
  timeoutMs: number,
  maxBytes: number
): Promise<OpenGraphMeta> {
  const cached = ogCache.get(url);
  if (cached !== undefined) return cached;

  const fetched = await fetchSafeHtml({
    url,
    maxBytes,
    timeoutMs,
    stopAtHeadEnd: false,
    userAgent: OG_USER_AGENT,
  });

  if (!fetched) {
    ogCache.set(url, {}, OG_FAILURE_TTL_MS);
    return {};
  }

  const meta = parseOpenGraphMeta(fetched.html, fetched.effectiveUrl, { title });
  const ttl = meta.imageUrl || meta.description ? OG_SUCCESS_TTL_MS : OG_FAILURE_TTL_MS;
  ogCache.set(url, meta, ttl);
  return meta;
}

export function applyOpenGraphMeta(article: Article, meta: OpenGraphMeta): Article {
  if (!meta.imageUrl && !meta.description) return article;

  let summary = article.summary;
  if (meta.description && !isDuplicateOrLowValueSummary(meta.description, article.title)) {
    if (article.source === 'hn') {
      const statsMatch = article.summary.match(HN_STATS_SUMMARY_RE);
      if (statsMatch) {
        summary = `${meta.description} (${statsMatch[1]})`;
      } else if (article.summary === 'Hacker News top story' || !article.summary.trim()) {
        summary = meta.description;
      }
    } else if (needsSummaryEnrichment(article)) {
      summary = meta.description;
    }
  }

  const nextImageUrl = article.imageUrl ?? meta.imageUrl;

  if (summary === article.summary && nextImageUrl === article.imageUrl) {
    return article;
  }

  return {
    ...article,
    summary,
    ...(nextImageUrl ? { imageUrl: nextImageUrl } : {}),
  };
}

/**
 * Overlays SQLite-cached thumbnails & descriptions onto feed articles in O(1) batch time.
 */
export function applyCachedMetaToArticles(
  articles: Article[],
  repo: Pick<SqliteNewsRepository, 'getCachedArticleMetaBatch'>,
  nowMs: number = Date.now()
): Article[] {
  if (articles.length === 0) return articles;
  try {
    const cachedMap = repo.getCachedArticleMetaBatch(articles.map((a) => a.id));
    if (cachedMap.size === 0) return articles;
    return articles.map((article) => {
      const cached = cachedMap.get(article.id);
      if (!cached || !isFreshSqliteMeta(cached, nowMs)) return article;
      return applyOpenGraphMeta(article, {
        imageUrl: cached.imageUrl,
        description: cached.summary,
      });
    });
  } catch {
    return articles;
  }
}

/**
 * Returns true if an article is missing a thumbnail or meaningful summary and can be fetched safely.
 */
export function isEnrichableArticle(
  article: Pick<Article, 'url' | 'title' | 'summary' | 'source' | 'sourceLabel' | 'imageUrl'>
): boolean {
  const needsImage = !article.imageUrl;
  const needsSummary = needsSummaryEnrichment(article);
  if (!needsImage && !needsSummary) return false;
  return isEligiblePublicHtmlUrl(article.url, OG_EXCLUDED_HOSTS);
}

/**
 * Enriches eligible articles missing `imageUrl` or meaningful `summary` with SSRF-safe,
 * memory- and optionally SQLite-cached OpenGraph + lead-paragraph metadata.
 */
export async function enrichArticlesWithOpenGraph(
  articles: Article[],
  options: OpenGraphEnrichOptions = {}
): Promise<Article[]> {
  if (articles.length === 0) return articles;

  const maxArticles = Math.max(0, options.maxArticles ?? DEFAULT_MAX_ARTICLES);
  const concurrency = Math.max(1, options.concurrency ?? DEFAULT_CONCURRENCY);
  const timeoutMs = Math.max(100, options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const maxBytes = Math.max(4096, options.maxBytes ?? DEFAULT_MAX_HTML_BYTES);
  const nowMs = Date.now();

  const result = [...articles];
  const sqliteCache = options.repo
    ? options.repo.getCachedArticleMetaBatch(articles.map((a) => a.id))
    : new Map<string, CachedArticleMeta>();

  const targetIndices: number[] = [];

  for (let i = 0; i < articles.length; i += 1) {
    const article = articles[i];
    const cached = sqliteCache.get(article.id);
    if (cached && isFreshSqliteMeta(cached, nowMs)) {
      result[i] = applyOpenGraphMeta(article, {
        imageUrl: cached.imageUrl,
        description: cached.summary,
      });
      continue;
    }

    if (targetIndices.length < maxArticles && isEnrichableArticle(article)) {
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
      const meta = await fetchOpenGraphMeta(article.url, article.title, timeoutMs, maxBytes);
      result[idx] = applyOpenGraphMeta(article, meta);

      if (options.repo) {
        try {
          options.repo.setCachedArticleMeta(article.id, {
            imageUrl: meta.imageUrl,
            summary: meta.description,
            status: meta.imageUrl || meta.description ? 'ok' : 'empty',
          });
        } catch {
          // Non-fatal cache write error.
        }
      }
    }
  });

  await Promise.all(workers);
  return result;
}
