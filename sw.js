// Service worker :
//  1. met l'application (légère) en cache pour un usage hors ligne ;
//  2. ajoute COOP/COEP aux réponses, ce qui rend la page « cross-origin isolated » (SharedArrayBuffer),
//     nécessaire à l'IA multi-thread de l'onglet Séparer (GitHub Pages ne permet pas de régler ces en-têtes) ;
//  3. garde en cache le runtime ONNX (CDN) après sa première utilisation.
// Le modèle IA (~172 Mo) n'est PAS ici : le Worker de séparation le met dans son propre cache, à la demande.
//
// __BUILD__ est remplacé par le SHA du commit au déploiement : un cache par version.
const VERSION = '__BUILD__';
const CACHE = `looper-${VERSION}`;
const ORT_CACHE = 'ort-v1'; // volontairement hors du préfixe « looper- » : conservé d'une version à l'autre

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
  'js/vendor/lamejs.js', 'js/vendor/liquid-glass.js', 'js/glass.js', 'js/rings.js', 'js/pulse.js',
  'js/split/mix.js',
  'js/split/models.js',
  'js/split/split-ui.js',
  'js/split/split.worker.js',
  'js/split/demucs/constants.js',
  'js/split/demucs/fft.js',
  'js/split/demucs/index.js',
  'js/split/demucs/processor.js',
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

/** Ajoute COOP/COEP à une réponse du même site. Les réponses opaques ne peuvent pas être réécrites. */
function isolate(resp) {
  if (!resp || resp.status === 0 || resp.type === 'opaque' || resp.type === 'opaqueredirect') return resp;
  const headers = new Headers(resp.headers);
  headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
  return new Response(resp.body, { status: resp.status, statusText: resp.statusText, headers });
}

const isOrt = (url) =>
  (url.hostname === 'cdn.jsdelivr.net' && url.pathname.startsWith('/npm/onnxruntime-web@')) ||
  (url.hostname === 'unpkg.com' && url.pathname.startsWith('/onnxruntime-web@'));

async function ortCacheFirst(req) {
  const cache = await caches.open(ORT_CACHE);
  const hit = await cache.match(req);
  if (hit) return hit;
  const resp = await fetch(req);
  if (resp.ok && resp.type === 'cors') cache.put(req, resp.clone()).catch(() => {});
  return resp;
}

async function appCacheFirst(req) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(req, { ignoreSearch: true });
  if (hit) return isolate(hit);
  try {
    return isolate(await fetch(req));
  } catch (err) {
    if (req.mode === 'navigate') {
      const index = await cache.match('index.html');
      if (index) return isolate(index);
    }
    throw err;
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === self.location.origin) event.respondWith(appCacheFirst(req));
  else if (isOrt(url)) event.respondWith(ortCacheFirst(req));
  // tout le reste (modèle Hugging Face, etc.) : comportement normal du navigateur
});
