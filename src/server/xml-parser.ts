import { XMLParser } from 'fast-xml-parser';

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

/**
 * Performs an uncached fetch with explicit User-Agent, Accept header, and AbortSignal timeout.
 */
export async function fetchWithTimeout(
  url: string,
  timeoutMs = 7000,
  accept = 'application/rss+xml, application/atom+xml, application/xml, application/json, text/xml;q=0.9, */*;q=0.8',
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
