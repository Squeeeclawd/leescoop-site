// Always fetch live pages. Cache only a small connection notice, never event data or API replies.
const shell = 'leescoop-offline-v1';
self.addEventListener('install', event => {
  event.waitUntil(caches.open(shell).then(cache => cache.add('/offline.html')).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith('leescoop-offline-') && key !== shell) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || request.mode !== 'navigate' || url.origin !== self.location.origin ||
      /^\/(api|admin)(\/|$)/.test(url.pathname)) return;
  event.respondWith(fetch(request).catch(async () =>
    (await caches.match('/offline.html')) || new Response('Reconnect to check LeeScoop.', { status:503 })));
});
