import net from 'node:net';
import { isPrivateOrReservedIp, safeFetch } from '@zebra/core/server';
import { sanitizeHttpUrl } from '@/domain/url';

const MAX_REDIRECT_HOPS = 4;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const DEFAULT_USER_AGENT = 'zNews/1.0 (+https://znews.zlog.pe.kr)';
const MAX_PINNED_RESPONSE_BYTES = 4 * 1024 * 1024;
// Capture native global fetch at module load to distinguish real runtime requests from mocked test spies
const NATIVE_FETCH = globalThis.fetch;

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

/**
 * Validates that a URL is a public http/https URL, blocking localhost, internal TLDs,
 * and all RFC 6890 / IPv6 private or reserved IP ranges via @zebra/core/server.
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
  if (net.isIP(host) !== 0 && isPrivateOrReservedIp(host)) {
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

function isHtmlContentType(res: Response): boolean {
  const contentType = (res.headers.get('content-type') ?? '').trim().toLowerCase();
  return contentType.startsWith('text/html') || contentType.startsWith('application/xhtml+xml');
}

/**
 * Fetches an HTML document with SSRF protection (DNS-pinned safeFetch from @zebra/core/server
 * in production runtime, or validated manual redirect hops when a custom/mocked fetcher is used),
 * strict content-type filtering, timeout enforcement, and byte-bounded stream reading.
 */
export async function fetchSafeHtml(
  options: FetchSafeHtmlOptions
): Promise<FetchSafeHtmlResult | null> {
  if (!isPublicHttpUrl(options.url)) return null;

  const headers = {
    'User-Agent': options.userAgent ?? DEFAULT_USER_AGENT,
    Accept: 'text/html, application/xhtml+xml;q=0.9',
  };

  // Production path: delegate to @zebra/core/server safeFetch for DNS validation and IP pinning against DNS rebinding
  if (!options.fetcher && globalThis.fetch === NATIVE_FETCH) {
    try {
      const res = await safeFetch(options.url, {
        headers,
        maxRedirects: MAX_REDIRECT_HOPS,
        timeoutMs: options.timeoutMs,
        maxResponseBytes: Math.max(options.maxBytes * 8, MAX_PINNED_RESPONSE_BYTES),
        cache: 'no-store',
      });
      const effectiveUrl = res.url || options.url;
      if (!isPublicHttpUrl(effectiveUrl) || !res.ok || !isHtmlContentType(res)) {
        await res.body?.cancel().catch(() => undefined);
        return null;
      }
      const html = await readBoundedHtmlStream(
        res,
        options.maxBytes,
        options.stopAtHeadEnd ?? false
      );
      return { html, effectiveUrl };
    } catch {
      return null;
    }
  }

  // Test/injected fetcher path: validate every manual redirect hop against isPublicHttpUrl
  const fetcher = options.fetcher ?? globalThis.fetch;
  const signal = AbortSignal.timeout(options.timeoutMs);
  let currentUrl = options.url;

  try {
    for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop += 1) {
      const res = await fetcher(currentUrl, {
        headers,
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
      if (!isPublicHttpUrl(effectiveUrl) || !res.ok || !isHtmlContentType(res)) {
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
