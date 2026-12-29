// zNews Progressive Web App Service Worker (10-year bounded caches, multi-user safe)
const SW_VERSION = 'znews-v5';
const STATIC_CACHE = `${SW_VERSION}-static`;
const PAGES_CACHE = `${SW_VERSION}-pages`;
const API_CACHE = `${SW_VERSION}-api`;

const MAX_STATIC_ENTRIES = 120;
const MAX_PAGES_ENTRIES = 16;
const MAX_API_ENTRIES = 60;

const ACTIVE_CACHES = new Set([STATIC_CACHE, PAGES_CACHE, API_CACHE]);

const PRECACHE_URLS = [
  '/manifest.webmanifest',
  '/favicon.ico',
  '/icon.png',
  '/apple-icon.png',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
];

const CACHEABLE_API_PREFIXES = ['/api/feeds/default', '/api/feeds/search'];

const NON_CACHEABLE_PAGE_PREFIXES = ['/login', '/signup', '/admin'];

async function trimCache(cacheName, maxEntries) {
  try {
    const cache = await caches.open(cacheName);
    const keys = await cache.keys();
    if (keys.length <= maxEntries) return;
    const excess = keys.length - maxEntries;
    await Promise.all(keys.slice(0, excess).map((key) => cache.delete(key)));
  } catch {
    // Ignore cache trim errors cleanly.
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) =>
        Promise.allSettled(
          PRECACHE_URLS.map((url) =>
            cache.add(new Request(url, { cache: 'reload' })).catch(() => undefined)
          )
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => !ACTIVE_CACHES.has(key)).map((key) => caches.delete(key)))
      )
      .then(() => self.clients.claim())
  );
});

function isStaticAssetPath(pathname) {
  return (
    pathname.startsWith('/_next/static/') ||
    pathname.startsWith('/icons/') ||
    pathname === '/favicon.ico' ||
    pathname === '/icon.png' ||
    pathname === '/apple-icon.png' ||
    pathname === '/manifest.webmanifest'
  );
}

function isCacheableApiPath(pathname) {
  return CACHEABLE_API_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

function isNonCacheablePagePath(pathname) {
  return NON_CACHEABLE_PAGE_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

function normalizeApiCacheRequest(request) {
  const url = new URL(request.url);
  if (url.searchParams.has('refresh')) {
    url.searchParams.delete('refresh');
    return new Request(url.toString(), { method: 'GET' });
  }
  return request;
}

async function handleStaticRequest(request) {
  const cache = await caches.open(STATIC_CACHE);
  const cached = await cache.match(request);
  if (cached) {
    return cached;
  }
  const networkRes = await fetch(request);
  if (networkRes && networkRes.ok && networkRes.status === 200) {
    cache
      .put(request, networkRes.clone())
      .then(() => trimCache(STATIC_CACHE, MAX_STATIC_ENTRIES))
      .catch(() => undefined);
  }
  return networkRes;
}

async function handleNavigationRequest(request, pathname) {
  const shouldCache = !isNonCacheablePagePath(pathname);
  const cache = await caches.open(PAGES_CACHE);
  try {
    const networkRes = await fetch(request);
    if (
      shouldCache &&
      networkRes &&
      networkRes.ok &&
      networkRes.status === 200 &&
      !networkRes.redirected
    ) {
      cache
        .put(request, networkRes.clone())
        .then(() => trimCache(PAGES_CACHE, MAX_PAGES_ENTRIES))
        .catch(() => undefined);
    }
    return networkRes;
  } catch {
    if (shouldCache) {
      const cachedExact = await cache.match(request);
      if (cachedExact) return cachedExact;
      const cachedRoot = (await cache.match('/')) || (await caches.match('/'));
      if (cachedRoot) return cachedRoot;
    }
    return new Response(
      '<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>zNews 오프라인</title><style>body{font-family:"Pretendard Variable",Pretendard,system-ui,-apple-system,sans-serif;background:#09090b;color:#f4f4f5;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px;text-align:center}.card{max-width:360px;background:#18181b;border:1px solid #27272a;border-radius:16px;padding:24px}h1{font-size:18px;margin:0 0 8px}p{font-size:13px;color:#a1a1aa;line-height:1.6;margin:0 0 16px}button{background:#4f46e5;color:#fff;border:0;border-radius:10px;padding:10px 18px;font-weight:600;cursor:pointer}</style></head><body><div class="card"><h1>오프라인 상태입니다</h1><p>아직 오프라인 캐시가 준비되지 않았습니다. 네트워크에 연결된 상태에서 로그인 후 접속하면 이후 오프라인에서도 저장된 피드와 기사를 읽을 수 있습니다.</p><button onclick="location.reload()">다시 시도</button></div></body></html>',
      { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
    );
  }
}

async function handleApiRequest(request) {
  const cache = await caches.open(API_CACHE);
  const cacheKey = normalizeApiCacheRequest(request);
  try {
    const networkRes = await fetch(request);
    if (networkRes && networkRes.ok && networkRes.status === 200) {
      cache
        .put(cacheKey, networkRes.clone())
        .then(() => trimCache(API_CACHE, MAX_API_ENTRIES))
        .catch(() => undefined);
    }
    return networkRes;
  } catch {
    const cached = await cache.match(cacheKey);
    if (cached) {
      return cached;
    }
    return new Response(
      JSON.stringify({ error: 'Offline: no cached data available', offline: true }),
      {
        status: 503,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      }
    );
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/auth/')) return;

  if (request.mode === 'navigate') {
    event.respondWith(handleNavigationRequest(request, url.pathname));
    return;
  }

  if (isStaticAssetPath(url.pathname)) {
    event.respondWith(handleStaticRequest(request));
    return;
  }

  if (isCacheableApiPath(url.pathname)) {
    event.respondWith(handleApiRequest(request));
  }
});

self.addEventListener('message', (event) => {
  if (!event.data) return;
  if (event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }
  if (event.data.type === 'CLEAR_USER_CACHES') {
    event.waitUntil(
      Promise.all([caches.delete(PAGES_CACHE), caches.delete(API_CACHE)]).catch(() => undefined)
    );
  }
});
