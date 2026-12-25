const STATIC_CACHE = 'prismrank-static-v1';
const DATA_CACHE = 'prismrank-data-v1';
const ACTIVE_CACHES = new Set([STATIC_CACHE, DATA_CACHE]);

function getBaseUrl() {
  return new URL('./', self.registration.scope).href;
}

function getRelativePath(requestUrl) {
  const baseUrl = getBaseUrl();
  if (!requestUrl.startsWith(baseUrl)) {
    return null;
  }
  const suffix = requestUrl.slice(baseUrl.length);
  return suffix.split('?')[0].split('#')[0];
}

self.addEventListener('install', (event) => {
  const baseUrl = getBaseUrl();
  const precacheUrls = [
    baseUrl,
    new URL('index.html', baseUrl).href,
    new URL('manifest.webmanifest', baseUrl).href,
    new URL('icons/favicon.svg', baseUrl).href,
    new URL('icons/icon-192.png', baseUrl).href,
  ];
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) =>
        Promise.allSettled(
          precacheUrls.map((url) =>
            cache.add(new Request(url, { cache: 'reload' }))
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
        Promise.all(
          keys
            .filter((key) => !ACTIVE_CACHES.has(key))
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

async function handleLatestStaleWhileRevalidate(request, event) {
  const cache = await caches.open(DATA_CACHE);
  const cachedResponse = await cache.match(request);

  const revalidatePromise = (async () => {
    try {
      const networkResponse = await fetch(request, { cache: 'no-cache' });
      if (!networkResponse || !networkResponse.ok) {
        return networkResponse;
      }

      const newCloneForCompare = networkResponse.clone();
      const newCloneForCache = networkResponse.clone();

      let oldGeneratedAt = null;
      if (cachedResponse) {
        try {
          const oldJson = await cachedResponse.clone().json();
          oldGeneratedAt = oldJson?.generated_at ?? null;
        } catch {
          // Ignore malformed cache payload
        }
      }

      await cache.put(request, newCloneForCache);

      if (oldGeneratedAt) {
        try {
          const newJson = await newCloneForCompare.json();
          const newGeneratedAt = newJson?.generated_at ?? null;
          if (newGeneratedAt && newGeneratedAt !== oldGeneratedAt) {
            const clients = await self.clients.matchAll({
              type: 'window',
              includeUncontrolled: true,
            });
            for (const client of clients) {
              client.postMessage({
                type: 'PRISMRANK_DATA_UPDATED',
                generated_at: newGeneratedAt,
                snapshot_date: newJson?.snapshot_date ?? null,
              });
            }
          }
        } catch {
          // Ignore JSON parse error
        }
      }

      return networkResponse;
    } catch {
      return null;
    }
  })();

  if (cachedResponse) {
    event.waitUntil(revalidatePromise);
    return cachedResponse;
  }

  const fresh = await revalidatePromise;
  if (fresh) return fresh;
  return new Response('Offline', { status: 503, statusText: 'Service Unavailable' });
}

async function handleNetworkFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  try {
    const networkResponse = await fetch(request, { cache: 'no-cache' });
    if (networkResponse && networkResponse.ok) {
      await cache.put(request, networkResponse.clone());
    }
    return networkResponse;
  } catch {
    const cached = await cache.match(request);
    if (cached) return cached;
    return new Response('Offline', { status: 503, statusText: 'Service Unavailable' });
  }
}

async function handleCacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) {
    return cached;
  }
  const networkResponse = await fetch(request);
  if (networkResponse && networkResponse.ok) {
    await cache.put(request, networkResponse.clone());
  }
  return networkResponse;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const relPath = getRelativePath(request.url);
  if (relPath === null) return;

  if (relPath === 'data/latest.json') {
    event.respondWith(handleLatestStaleWhileRevalidate(request, event));
    return;
  }

  if (relPath === 'data/archive.json' || relPath.startsWith('data/history/')) {
    event.respondWith(handleNetworkFirst(request, DATA_CACHE));
    return;
  }

  if (
    relPath.startsWith('assets/') ||
    relPath.startsWith('icons/') ||
    relPath === 'manifest.webmanifest'
  ) {
    event.respondWith(handleCacheFirst(request, STATIC_CACHE));
    return;
  }

  if (request.mode === 'navigate' || relPath === '' || relPath === 'index.html') {
    event.respondWith(
      (async () => {
        const cache = await caches.open(STATIC_CACHE);
        try {
          const networkResponse = await fetch(request);
          if (networkResponse && networkResponse.ok) {
            await cache.put(new URL('index.html', getBaseUrl()).href, networkResponse.clone());
          }
          return networkResponse;
        } catch {
          return (
            (await cache.match(request)) ||
            (await cache.match(new URL('index.html', getBaseUrl()).href)) ||
            (await cache.match(getBaseUrl())) ||
            new Response('Offline', { status: 503, statusText: 'Service Unavailable' })
          );
        }
      })()
    );
  }
});
