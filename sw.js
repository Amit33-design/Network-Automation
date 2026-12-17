/*
 * Offline support. The site and the land list are kept on the phone so the
 * register still opens without a signal. Pages and data are fetched fresh when
 * online (network first); photos and libraries never change once uploaded, so
 * they are served from the saved copy (cache first).
 */
const CACHE = "land-register-v1";
const SHELL = ["./", "index.html", "area.js", "lands.json", "manifest.webmanifest", "icon.svg", "icon-192.png", "icon-512.png",
  "vendor/exifr.full.umd.js", "vendor/leaflet.js", "vendor/leaflet.css", "vendor/images/layers.png", "vendor/images/layers-2x.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin) return;   // GitHub API, maps: always live
  const key = url.pathname.endsWith("/lands.json") ? new Request(url.origin + url.pathname) : req;  // ignore ?t= cache-busters
  const cacheFirst = /\/(photos|vendor)\//.test(url.pathname) || /\.png$/.test(url.pathname);
  if (cacheFirst) {
    e.respondWith(caches.match(key).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(key, copy)); }
      return res;
    })));
    return;
  }
  e.respondWith(fetch(req).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(key, copy)); }
    return res;
  }).catch(() => caches.match(key, { ignoreSearch: true }).then((hit) => hit || caches.match("index.html"))));
});
