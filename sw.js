const CACHE_NAME = 'hk-transit-shell-v19';
const SHELL_ASSETS = [
  './',
  './index.html',
  './styles.css?v=19',
  './manifest.webmanifest',
  './icon.svg',
  './js/mtr-data.js?v=19',
  './js/mtr-bus-data.js?v=19',
  './js/ctb-nlb-data.js?v=19',
  './js/api.js?v=19',
  './js/planner.js?v=19',
  './js/storage.js?v=19',
  './js/app.js?v=19',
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
  if (url.hostname.endsWith('gov.hk') || url.hostname.endsWith('kmb.hk') || url.hostname.endsWith('komoot.io')) {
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
