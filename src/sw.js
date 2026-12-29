const CACHE_PREFIX = 'yueji-';
const CACHE_NAME = '__YUEJI_CACHE_NAME__';
const PRECACHE_ASSETS = __YUEJI_PRECACHE_ASSETS__;
const scopeUrl = self.registration.scope;

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(PRECACHE_ASSETS.map((asset) => new URL(asset, scopeUrl).href));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
      .map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    if (request.mode === 'navigate') {
      const shell = await cache.match(new URL('index.html', scopeUrl).href);
      if (shell) return shell;
      return fetch(request);
    }
    const cached = await cache.match(request, { ignoreSearch: true });
    if (cached) return cached;
    return fetch(request);
  })());
});

self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || data.type !== 'YUEJI_CACHE_STATUS') return;
  const port = event.ports && event.ports[0];
  if (!port) return;
  event.waitUntil((async () => {
    try {
      const cache = await caches.open(CACHE_NAME);
      let missingCount = 0;
      for (const asset of PRECACHE_ASSETS) {
        const response = await cache.match(new URL(asset, scopeUrl).href);
        if (!response) missingCount += 1;
      }
      port.postMessage({
        type: 'YUEJI_CACHE_STATUS_RESULT',
        cacheName: CACHE_NAME,
        ready: missingCount === 0,
        missingCount,
        total: PRECACHE_ASSETS.length,
      });
    } catch (error) {
      port.postMessage({
        type: 'YUEJI_CACHE_STATUS_RESULT',
        cacheName: CACHE_NAME,
        ready: false,
        missingCount: PRECACHE_ASSETS.length,
        total: PRECACHE_ASSETS.length,
        error: String(error && error.message ? error.message : error),
      });
    }
  })());
});
