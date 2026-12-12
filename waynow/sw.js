// Keeps the app itself available offline. Map tiles, search and routes always come from the network.
const CACHE = 'waynow-v8';
const FILES = ['./', 'index.html', 'check.html', 'js/check.js', 'css/app.css', 'js/app.js', 'js/nav.js', 'js/i18n.js', 'js/eduw-account.js', 'js/eduw-mount.js', 'vendor/maplibre-gl.js', 'vendor/maplibre-gl.css', 'icons/icon.svg', 'site.webmanifest'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // Network first, so updates show up at once; the cache is the offline fallback.
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('index.html'))));
});
