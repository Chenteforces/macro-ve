/* Service worker: la app abre sin conexión; los datos se piden a la red primero y, si falla, se usa la copia. */
const VERSION = 'macrove-v8';
const SHELL = ['./', 'index.html', 'app.css', 'variante.css', 'app.js', 'manifest.webmanifest', 'icons/icon-192.png',
  'icons/icon-512.png', 'icons/apple-touch-icon.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  const dato = ['datos.json', 'noticias.json', 'tasas.json'].find((f) => url.pathname.endsWith('/data/' + f));
  if (dato) {
    // red primero (datos frescos), copia guardada si no hay conexión
    e.respondWith(fetch(e.request).then((r) => {
      if (r.ok) { const copia = r.clone(); caches.open(VERSION).then((c) => c.put('data/' + dato, copia)); }
      return r;
    }).catch(() => caches.match('data/' + dato)));
    return;
  }
  // interfaz: copia guardada primero, actualizándola en segundo plano
  e.respondWith(caches.match(e.request).then((hit) => {
    const red = fetch(e.request).then((r) => {
      if (r.ok) { const copia = r.clone(); caches.open(VERSION).then((c) => c.put(e.request, copia)); }
      return r;
    }).catch(() => hit);
    return hit || red;
  }));
});
