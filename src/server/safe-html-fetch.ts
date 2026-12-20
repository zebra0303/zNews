import { sanitizeHttpUrl } from '@/domain/url';

const MAX_REDIRECT_HOPS = 4;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const DEFAULT_USER_AGENT = 'zNews/1.0 (+https://znews.zlog.pe.kr)';

export interface FetchSafeHtmlOptions {
  url: string;
  maxBytes: number;
  timeoutMs: number;
  stopAtHeadEnd?: boolean;
  fetcher?: typeof fetch;
  userAgent?: string;
}

export interface FetchSafeHtmlResult {
  html: string;
  effectiveUrl: string;
}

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

/**
 * Checks whether a URL is a public non-PDF HTTP(S) URL not matching any excluded hostnames.
 */
export function isEligiblePublicHtmlUrl(
  rawUrl: string | undefined,
  excludedHosts: readonly string[]
): rawUrl is string {
  if (!rawUrl || !isPublicHttpUrl(rawUrl)) return false;

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }

  const host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  if (excludedHosts.some((excluded) => host === excluded || host.endsWith(`.${excluded}`))) {
    return false;
  }
  if (parsed.pathname.toLowerCase().endsWith('.pdf')) {
    return false;
  }
  return true;
}

async function readBoundedHtmlStream(
  response: Response,
  maxBytes: number,
  stopAtHeadEnd: boolean
): Promise<string> {
  if (!response.body) {
    const text = await response.text();
    const bytes = new TextEncoder().encode(text);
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
      if (stopAtHeadEnd && html.toLowerCase().includes('</head>')) {
        break;
      }
    }
    html += decoder.decode();
  } finally {
    await reader.cancel().catch(() => {});
  }

  return html;
}

/**
 * Fetches an HTML document with SSRF protection across manual redirects (up to 4 hops),
 * strict content-type filtering, timeout enforcement, and byte-bounded stream reading.
 */
export async function fetchSafeHtml(
  options: FetchSafeHtmlOptions
): Promise<FetchSafeHtmlResult | null> {
  if (!isPublicHttpUrl(options.url)) return null;

  const fetcher = options.fetcher ?? globalThis.fetch;
  const signal = AbortSignal.timeout(options.timeoutMs);
  let currentUrl = options.url;

  try {
    for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop += 1) {
      const res = await fetcher(currentUrl, {
        headers: {
          'User-Agent': options.userAgent ?? DEFAULT_USER_AGENT,
          Accept: 'text/html, application/xhtml+xml;q=0.9',
        },
        redirect: 'manual',
        signal,
        cache: 'no-store',
      });

      if (REDIRECT_STATUSES.has(res.status)) {
        await res.body?.cancel().catch(() => undefined);
        const location = res.headers.get('location');
        if (!location || hop === MAX_REDIRECT_HOPS) return null;

        let nextUrl: string;
        try {
          nextUrl = new URL(location, currentUrl).toString();
        } catch {
          return null;
        }
        if (!isPublicHttpUrl(nextUrl)) return null;

        currentUrl = nextUrl;
        continue;
      }

      const effectiveUrl = res.url || currentUrl;
      if (!isPublicHttpUrl(effectiveUrl) || !res.ok) {
        await res.body?.cancel().catch(() => undefined);
        return null;
      }

      const contentType = (res.headers.get('content-type') ?? '').trim().toLowerCase();
      if (
        !contentType.startsWith('text/html') &&
        !contentType.startsWith('application/xhtml+xml')
      ) {
        await res.body?.cancel().catch(() => undefined);
        return null;
      }

      const html = await readBoundedHtmlStream(
        res,
        options.maxBytes,
        options.stopAtHeadEnd ?? false
      );
      return { html, effectiveUrl };
    }
  } catch {
    return null;
  }

  return null;
}
