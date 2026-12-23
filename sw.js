const CACHE_NAME = 'hk-transit-shell-v21';
const SHELL_ASSETS = [
  './',
  './index.html',
  './styles.css?v=21',
  './manifest.webmanifest',
  './icon.svg',
  './js/mtr-data.js?v=21',
  './js/mtr-bus-data.js?v=21',
  './js/ctb-nlb-data.js?v=21',
  './js/api.js?v=21',
  './js/planner.js?v=21',
  './js/storage.js?v=21',
  './js/app.js?v=21',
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
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  // Strictly cache same-origin app shell assets only; never intercept or cache cross-origin APIs
  if (url.origin !== self.location.origin) {
    return;
  }
  event.respondWith(
    fetch(event.request, { cache: 'no-cache' })
      .then((res) => {
        if (res.ok && res.type === 'basic') {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        }
        return res;
      })
      .catch(() => caches.match(event.request))
  );
});
