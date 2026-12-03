// Service worker : met toute l'application en cache pour un usage hors ligne.
// __BUILD__ est remplacé par le SHA du commit au déploiement (workflow GitHub Pages) :
// chaque version a donc son propre cache, installé en entier avant de prendre la main.
const VERSION = '__BUILD__';
const CACHE = `looper-${VERSION}`;

const ASSETS = [
  './',
  'index.html',
  'style.css',
  'manifest.webmanifest',
  'js/app.js',
  'js/audio.js',
  'js/waveform.js',
  'js/detect.js',
  'js/detect.worker.js',
  'js/mp3.js',
  'js/export.worker.js',
  'js/vendor/lamejs.js',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  // pas de skipWaiting : la nouvelle version s'active quand tous les onglets sont fermés,
  // pour ne jamais mélanger des modules de deux versions dans une même session
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('looper-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const hit = await cache.match(req, { ignoreSearch: true });
      if (hit) return hit;
      try {
        return await fetch(req);
      } catch (err) {
        if (req.mode === 'navigate') return (await cache.match('index.html')) || Response.error();
        throw err;
      }
    }),
  );
});
