import { XMLParser } from 'fast-xml-parser';
import { sanitizeHttpUrl } from '@/domain/url';

/**
 * Shared fast-xml-parser instance preserving attributes as string values.
 */
export const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  trimValues: true,
  parseTagValue: false,
});

/**
 * Normalizes a single XML node or array into an array.
 */
export function asArray<T>(value: T | T[] | null | undefined): T[] {
  if (value === null || value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}

/**
 * Extracts trimmed text content from a fast-xml-parser node (string, primitive, or `#text` object).
 */
export function extractTextNode(node: unknown): string {
  if (typeof node === 'string') return node.trim();
  if (typeof node === 'number' || typeof node === 'boolean') return String(node);
  if (Array.isArray(node)) {
    return node.length > 0 ? extractTextNode(node[0]) : '';
  }
  if (node && typeof node === 'object' && '#text' in node) {
    return extractTextNode((node as Record<string, unknown>)['#text']);
  }
  return '';
}

/**
 * Parses a raw date input to an ISO-8601 string, falling back to the current timestamp.
 */
export function safeIsoDate(raw: unknown): string {
  if (typeof raw === 'string' && raw.trim().length > 0) {
    const parsed = Date.parse(raw.trim());
    if (Number.isFinite(parsed)) {
      return new Date(parsed).toISOString();
    }
  } else if (typeof raw === 'number' && Number.isFinite(raw)) {
    return new Date(raw).toISOString();
  }
  return new Date().toISOString();
}

/**
 * Truncates text to at most `maxLength` characters with an ellipsis when needed.
 */
export function truncateText(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  if (maxLength <= 1) return text.slice(0, Math.max(0, maxLength));
  return `${text.slice(0, maxLength - 1).trimEnd()}…`;
}

const IMAGE_URL_EXT_RE = /\.(?:jpe?g|png|webp|gif|avif|svg)(?:$|[?#])/i;
const HTML_IMG_SRC_RE = /<img\b(?:[^>]*?\s)src\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;

/**
 * Decodes common HTML entities in attribute values such as URLs.
 */
export function decodeAttributeEntities(raw: string): string {
  return raw
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, code: string) => {
      const cp = Number(code);
      return Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    })
    .replace(/&#x([0-9a-fA-F]+);/gi, (_, hex: string) => {
      const cp = Number.parseInt(hex, 16);
      return Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    });
}

function getStringAttr(node: unknown, key: string): string {
  if (!node || typeof node !== 'object') return '';
  const value = (node as Record<string, unknown>)[key];
  return typeof value === 'string' ? value.trim() : '';
}

function toSafeImageUrl(raw: string): string | undefined {
  if (!raw) return undefined;
  return sanitizeHttpUrl(decodeAttributeEntities(raw)) ?? undefined;
}

/**
 * Extracts a validated http/https main image URL from RSS media tags, enclosures, or raw HTML strings.
 */
export function extractRssImageUrl(
  item: Record<string, unknown>,
  rawHtmlStrings: string[]
): string | undefined {
  for (const node of asArray(item['media:content'])) {
    const medium = getStringAttr(node, '@_medium').toLowerCase();
    const type = getStringAttr(node, '@_type').toLowerCase();
    const isImage = medium === 'image' || type.startsWith('image/') || (!medium && !type);
    if (!isImage) continue;
    const safe = toSafeImageUrl(getStringAttr(node, '@_url'));
    if (safe) return safe;
  }

  for (const node of asArray(item['media:thumbnail'])) {
    const safe = toSafeImageUrl(getStringAttr(node, '@_url'));
    if (safe) return safe;
  }

  for (const node of asArray(item.enclosure)) {
    const rawUrl = getStringAttr(node, '@_url');
    const type = getStringAttr(node, '@_type').toLowerCase();
    if (!rawUrl) continue;
    const decodedUrl = decodeAttributeEntities(rawUrl);
    const isImage = type.startsWith('image/') || IMAGE_URL_EXT_RE.test(decodedUrl);
    if (!isImage) continue;
    const safe = sanitizeHttpUrl(decodedUrl);
    if (safe) return safe;
  }

  for (const html of rawHtmlStrings) {
    if (!html) continue;
    for (const match of html.matchAll(HTML_IMG_SRC_RE)) {
      const candidate = (match[1] ?? match[2] ?? match[3] ?? '').trim();
      const safe = toSafeImageUrl(candidate);
      if (safe) return safe;
    }
  }

  return undefined;
}

/**
 * Performs an uncached fetch with explicit User-Agent, Accept header, and AbortSignal timeout.
 */
export async function fetchWithTimeout(
  url: string,
  timeoutMs = 7000,
  accept = 'application/rss+xml, application/atom+xml, application/xml, application/json, text/xml;q=0.9, */*;q=0.8'
): Promise<Response> {
  return fetch(url, {
    headers: {
      'User-Agent': 'zNews/1.0 (+https://localhost)',
      Accept: accept,
    },
    signal: AbortSignal.timeout(timeoutMs),
    cache: 'no-store',
  });
}
