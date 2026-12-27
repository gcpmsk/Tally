/** Opens the app without internet and shows the last loaded books (read only). Saving needs a connection. */
const SHELL = 'bk-shell-3';
const DATA = 'bk-data';

self.addEventListener('install', event => event.waitUntil((async () => {
  const cache = await caches.open(SHELL);
  await cache.addAll(/* shell */ ['/']);
  await self.skipWaiting();
})()));
self.addEventListener('activate', event => event.waitUntil((async () => {
  await caches.delete('bk-shell-1');
  await self.clients.claim();
})()));

async function answer(request, store, key) {
  try {
    const response = await fetch(request);
    if (store === DATA && key.endsWith('/api/me') && response.ok && !(await response.clone().json()).user) await caches.delete(DATA);
    // A missing file is answered with the home page; never keep that under a script's name.
    else if (response.ok && !response.redirected && (key.endsWith('/') || !response.headers.get('content-type')?.includes('text/html'))) await (await caches.open(store)).put(key, response.clone());
    return response;
  } catch (err) {
    const saved = await (await caches.open(store)).match(key);
    if (saved) return saved;
    throw err;
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname === '/api/me') event.respondWith(answer(request, DATA, `${url.origin}/api/me`));
  // Each company keeps its own copy.
  else if (url.pathname === '/api/books') event.respondWith(answer(request, DATA, `${url.origin}/api/books?company=${request.headers.get('x-company') ?? ''}`));
  else if (url.pathname === '/' || (/^\/[\w-]+\.(js|css|svg|webmanifest)$/.test(url.pathname) && url.pathname !== '/sw.js')) event.respondWith(answer(request, SHELL, `${url.origin}${url.pathname}`));
});
