import { stripHtmlAndDecode } from '@/domain/keywords/normalizer';
import type { Article } from '@/domain/types';
import { sanitizeHttpUrl } from '@/domain/url';
import { TtlCache } from '@/server/ttl-cache';
import { decodeAttributeEntities, truncateText } from '@/server/xml-parser';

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

const MAX_REDIRECT_HOPS = 4;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const EXCLUDED_HOSTS = ['news.ycombinator.com', 'arxiv.org', 'news.google.com'];
const META_TAG_RE = /<meta\b[^>]*>/gi;
const ATTR_RE = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
const HN_STATS_SUMMARY_RE = /^Hacker News · (\d+ points · \d+ comments)$/;

const ogCache = new TtlCache<OpenGraphMeta>(OG_CACHE_MAX_ENTRIES);

function isPrivateIpv4(host: string): boolean {
  const match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!match) return false;

  const octets = match.slice(1).map(Number);
  if (octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) return true;

  const [a, b, c] = octets;
  if (a === 0 || a === 10 || a === 127 || a >= 224) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 0 && c === 0) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  return false;
}

function isPrivateIpv6(host: string): boolean {
  if (!host.includes(':')) return false;
  if (host === '::' || host === '::1') return true;
  if (/^f[cd][0-9a-f]{2}(:|$)/.test(host)) return true;
  if (/^fe[89ab][0-9a-f](:|$)/.test(host)) return true;
  if (/^64:ff9b:/.test(host)) return true;
  if (/^ff[0-9a-f]{2}:/.test(host)) return true;
  if (host.startsWith('::ffff:')) return true;
  return false;
}

/**
 * Validates that a URL is a public http/https URL, blocking localhost, internal TLDs, and private IP ranges.
 */
export function isPublicHttpUrl(rawUrl: string): boolean {
  const safe = sanitizeHttpUrl(rawUrl);
  if (!safe) return false;

  let parsed: URL;
  try {
    parsed = new URL(safe);
  } catch {
    return false;
  }

  const host = parsed.hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '');

  if (!host) return false;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return false;
  }
  if (isPrivateIpv4(host) || isPrivateIpv6(host)) {
    return false;
  }
  return true;
}

function isEligibleArticleUrl(rawUrl: string): boolean {
  if (!isPublicHttpUrl(rawUrl)) return false;

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }

  const host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  if (EXCLUDED_HOSTS.some((excluded) => host === excluded || host.endsWith(`.${excluded}`))) {
    return false;
  }
  if (parsed.pathname.toLowerCase().endsWith('.pdf')) {
    return false;
  }
  return true;
}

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

async function readHeadHtml(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) {
    const text = await response.text();
    const encoder = new TextEncoder();
    const bytes = encoder.encode(text);
    const sliced = bytes.byteLength > maxBytes ? bytes.subarray(0, maxBytes) : bytes;
    return new TextDecoder('utf-8', { fatal: false }).decode(sliced);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: false });
  let totalBytes = 0;
  let html = '';

  try {
    while (totalBytes < maxBytes) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      const remaining = maxBytes - totalBytes;
      const slice = value.byteLength > remaining ? value.subarray(0, remaining) : value;
      totalBytes += slice.byteLength;
      html += decoder.decode(slice, { stream: true });
      if (html.toLowerCase().includes('</head>')) {
        break;
      }
    }
    html += decoder.decode();
  } finally {
    await reader.cancel().catch(() => {});
  }

  return html;
}

async function fetchOpenGraphMeta(url: string, timeoutMs: number): Promise<OpenGraphMeta> {
  const cached = ogCache.get(url);
  if (cached !== undefined) return cached;

  const signal = AbortSignal.timeout(timeoutMs);
  let currentUrl = url;

  try {
    for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop += 1) {
      const res = await fetch(currentUrl, {
        headers: {
          'User-Agent': 'zNews/1.0 (+https://localhost)',
          Accept: 'text/html, application/xhtml+xml;q=0.9',
        },
        redirect: 'manual',
        signal,
        cache: 'no-store',
      });

      if (REDIRECT_STATUSES.has(res.status)) {
        await res.body?.cancel().catch(() => undefined);
        const location = res.headers.get('location');
        if (!location || hop === MAX_REDIRECT_HOPS) {
          ogCache.set(url, {}, OG_FAILURE_TTL_MS);
          return {};
        }

        let nextUrl: string;
        try {
          nextUrl = new URL(location, currentUrl).toString();
        } catch {
          ogCache.set(url, {}, OG_FAILURE_TTL_MS);
          return {};
        }

        if (!isPublicHttpUrl(nextUrl)) {
          ogCache.set(url, {}, OG_FAILURE_TTL_MS);
          return {};
        }

        currentUrl = nextUrl;
        continue;
      }

      const effectiveUrl = res.url || currentUrl;
      if (!isPublicHttpUrl(effectiveUrl) || !res.ok) {
        await res.body?.cancel().catch(() => undefined);
        ogCache.set(url, {}, OG_FAILURE_TTL_MS);
        return {};
      }

      const contentType = (res.headers.get('content-type') ?? '').trim().toLowerCase();
      if (
        !contentType.startsWith('text/html') &&
        !contentType.startsWith('application/xhtml+xml')
      ) {
        await res.body?.cancel().catch(() => undefined);
        ogCache.set(url, {}, OG_FAILURE_TTL_MS);
        return {};
      }

      const html = await readHeadHtml(res, MAX_HTML_BYTES);
      const meta = parseOpenGraphMeta(html, effectiveUrl);
      const ttl = meta.imageUrl || meta.description ? OG_SUCCESS_TTL_MS : OG_FAILURE_TTL_MS;
      ogCache.set(url, meta, ttl);
      return meta;
    }

    ogCache.set(url, {}, OG_FAILURE_TTL_MS);
    return {};
  } catch {
    ogCache.set(url, {}, OG_FAILURE_TTL_MS);
    return {};
  }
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
    if (!article.imageUrl && isEligibleArticleUrl(article.url)) {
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
