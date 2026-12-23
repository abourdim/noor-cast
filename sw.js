/* NoorCast Service Worker v0.10.15
   Cache-first for app shell, network-first for fonts. */

const CACHE_NAME = 'noorcast-v0_10_15';
const APP_SHELL = [
  './',
  './index.html',
  './noorcast.js',
  './style.css',
  './icon.svg',
  './assets/logo.svg',
  './assets/workshop-diy-logo.svg',
  './manifest.json',
  './flags/en.svg',
  './flags/fr.svg',
  './flags/ar.svg',
  './fonts/amiri-400.woff2',
  './fonts/amiri-400-ar.woff2',
  './fonts/amiri-700.woff2',
  './fonts/amiri-700-ar.woff2',
  './fonts/bangers-400.woff2',
  './fonts/orbitron-500-700.woff2',
  './fonts/righteous-400.woff2',
  './fonts/tajawal-400.woff2',
  './fonts/tajawal-400-ar.woff2',
  './fonts/tajawal-500.woff2',
  './fonts/tajawal-500-ar.woff2',
  './fonts/tajawal-700.woff2',
  './fonts/tajawal-700-ar.woff2',
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(APP_SHELL.map(u => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  // v0.10.15: newest version first, cache when offline. (Cache-first meant every
  // update needed two reloads before it showed up.)
  e.respondWith(
    fetch(e.request, e.request.mode === 'navigate' ? undefined : { cache: 'no-cache' }).then(res => {
      if (res.ok && res.type === 'basic') {
        const copy = res.clone();
        e.waitUntil(caches.open(CACHE_NAME).then(c => c.put(e.request, copy)));
      }
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || Response.error()))
  );
});
