const CACHE_NAME = 'hk-transit-shell-v13';
const SHELL_ASSETS = [
  './',
  './index.html',
  './styles.css?v=13',
  './manifest.webmanifest',
  './icon.svg',
  './js/mtr-data.js?v=13',
  './js/mtr-bus-data.js?v=13',
  './js/api.js?v=13',
  './js/storage.js?v=13',
  './js/app.js?v=13',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  // Always fetch live transit APIs directly from network
  if (url.hostname.endsWith('gov.hk') || url.hostname.endsWith('kmb.hk')) {
    return;
  }
  event.respondWith(
    fetch(event.request, { cache: 'no-cache' })
      .then((res) => {
        if (event.request.method === 'GET' && res.ok) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        }
        return res;
      })
      .catch(() => caches.match(event.request))
  );
});
