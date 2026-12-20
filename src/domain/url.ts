const TRACKING_PARAMS = new Set([
  'ref',
  'fbclid',
  'gclid',
  'mc_cid',
  'mc_eid',
]);

function isTrackingParam(paramName: string): boolean {
  const lower = paramName.toLowerCase();
  return lower.startsWith('utm_') || TRACKING_PARAMS.has(lower);
}

/**
 * Validates that a URL uses an http or https scheme and returns its normalized URL string.
 */
export function sanitizeHttpUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Normalizes a URL by lowercasing the host, stripping fragments and tracking params,
 * sorting remaining query parameters, and removing trailing slashes on non-root paths.
 */
export function canonicalizeUrl(rawUrl: string): string {
  const safe = sanitizeHttpUrl(rawUrl);
  if (!safe) return rawUrl.trim();

  const parsed = new URL(safe);
  parsed.hostname = parsed.hostname.toLowerCase();
  parsed.hash = '';

  const keptParams: Array<[string, string]> = [];
  parsed.searchParams.forEach((value, key) => {
    if (!isTrackingParam(key)) {
      keptParams.push([key, value]);
    }
  });
  keptParams.sort(([aKey, aVal], [bKey, bVal]) =>
    aKey.localeCompare(bKey) || aVal.localeCompare(bVal),
  );

  parsed.search = '';
  for (const [k, v] of keptParams) {
    parsed.searchParams.append(k, v);
  }

  if (parsed.pathname !== '/' && parsed.pathname.endsWith('/')) {
    parsed.pathname = parsed.pathname.replace(/\/+$/, '') || '/';
  }

  return parsed.toString();
}

function fnv1a64Hex(input: string): string {
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= BigInt(input.charCodeAt(i));
    hash = (hash * prime) & mask;
  }
  return hash.toString(16).padStart(16, '0');
}

/**
 * Computes a deterministic article ID (`art_<16-hex-fnv1a64>`) from the canonicalized URL.
 */
export function createArticleId(rawUrl: string): string {
  return `art_${fnv1a64Hex(canonicalizeUrl(rawUrl))}`;
}
