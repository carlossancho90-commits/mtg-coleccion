// Guarda la app en el dispositivo. El lector (vendor/) sale de la copia; el resto se pide a la red
// primero, para recibir actualizaciones, y de la copia si no hay conexión. Scryfall no se guarda.
const CACHE = 'mtg-coleccion-app-1';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'parse.js', 'detect.js', 'names.js', 'cloud.js', 'diary.js', 'manifest.webmanifest', 'icon-192.png', 'vendor/tesseract.min.js', 'vendor/worker.min.js', 'vendor/eng.traineddata.gz'];

self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const saved = await cache.match(e.request);
    if (saved && url.pathname.includes('/vendor/')) return saved;
    try {
      const r = await fetch(e.request);
      if (r.ok) await cache.put(e.request, r.clone()).catch(() => {});
      return r;
    } catch (err) {
      if (saved) return saved;
      throw err;
    }
  })());
});
