/* Turnos y Normativa Policial - PWA iPhone
   Precarga completa para consultar la normativa sin conexión.
   Para publicar una actualización: sube el número de CACHE_VERSION
   junto con los archivos nuevos. Los datos del usuario (calendario,
   favoritas, ajustes) viven en localStorage y nunca se tocan aquí. */
const CACHE_VERSION = 'tnp-iphone-v2';
const PRECACHE = [
  './',
  'index.html',
  'app.js',
  'data.js',
  'pwa.js',
  'cabecera.jpg',
  'manifest.webmanifest',
  'icon-180.png',
  'icon-192.png',
  'icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k !== CACHE_VERSION).map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // La actualización de normativa y los enlaces oficiales van siempre a red.
  if (url.origin !== self.location.origin) return;
  if (url.pathname.includes('manifiesto.json') || url.pathname.includes('normativa-')) return;

  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_VERSION).then((cache) => cache.put(req, copy));
        }
        return res;
      }).catch(() => {
        if (req.mode === 'navigate') return caches.match('index.html');
        return Response.error();
      });
    })
  );
});
