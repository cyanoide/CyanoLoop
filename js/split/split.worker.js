// Séparation de sources dans un Worker : téléchargement/cache du modèle, ONNX Runtime, Demucs.
// Rien de tout ça n'est chargé tant que l'utilisateur n'a pas cliqué sur « Séparer ».
import { DemucsProcessor } from './demucs/index.js';
import { ORT_BASES, ORT_ENTRY, ORT_ENTRY_BYTES, ORT_TIMEOUT_MS, MODEL_CACHE } from './models.js';

const post = (m, transfer) => self.postMessage(m, transfer || []);

/** Télécharge un fichier avec progression ; abandonne au bout de `limitMs` (0 = patient). */
async function fetchBlob(url, limitMs, onProgress) {
  const ctrl = new AbortController();
  const timer = limitMs ? setTimeout(() => ctrl.abort(), limitMs) : null;
  try {
    const resp = await fetch(url, { signal: ctrl.signal });
    if (!resp.ok || !resp.body) throw new Error(`HTTP ${resp.status}`);
    const total = parseInt(resp.headers.get('Content-Length'), 10) || ORT_ENTRY_BYTES;
    const reader = resp.body.getReader();
    const chunks = [];
    let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      got += value.length;
      onProgress(Math.min(1, got / total));
    }
    return new Blob(chunks, { type: 'text/javascript' });
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function loadOrt() {
  // dernier essai sans limite de temps sur la première source : mieux vaut lent que rien
  const attempts = [...ORT_BASES.map((b) => [b, ORT_TIMEOUT_MS]), [ORT_BASES[0], 0]];
  const errors = [];
  for (const [base, limit] of attempts) {
    try {
      const blob = await fetchBlob(base + ORT_ENTRY, limit, (f) => post({ type: 'progress', stage: 'ort', fraction: f }));
      const ort = await import(URL.createObjectURL(blob));
      ort.env.wasm.wasmPaths = base; // le runtime n'est plus servi depuis son URL d'origine : on lui dit où sont les .wasm
      return ort;
    } catch (err) {
      const host = new URL(base).hostname;
      errors.push(`${host} : ${err?.name === 'AbortError' ? 'trop lent' : err?.message || err}`);
      post({ type: 'note', message: `Moteur IA : ${errors[errors.length - 1]}, autre source…` });
    }
  }
  throw new Error(`Impossible de charger le moteur ONNX Runtime (${errors.join(' ; ')}). Une connexion est nécessaire la première fois.`);
}

/** Modèle depuis le cache du navigateur, sinon téléchargé (avec progression) puis mis en cache. */
async function getModelBuffer(model) {
  const cache = await caches.open(MODEL_CACHE);
  const hit = await cache.match(model.url);
  if (hit) {
    const buf = await hit.arrayBuffer();
    if (buf.byteLength > model.bytes * 0.9) { post({ type: 'progress', stage: 'cached' }); return buf; }
    await cache.delete(model.url); // entrée incomplète : on refait
  }

  const resp = await fetch(model.url);
  if (!resp.ok || !resp.body) throw new Error(`Téléchargement du modèle impossible (HTTP ${resp.status}).`);
  const total = parseInt(resp.headers.get('Content-Length'), 10) || model.bytes;
  const out = new Uint8Array(total);
  const reader = resp.body.getReader();
  let got = 0, lastPost = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (got + value.length > out.length) throw new Error('Le modèle reçu est plus gros que prévu.');
    out.set(value, got);
    got += value.length;
    const now = performance.now();
    if (now - lastPost > 150) { lastPost = now; post({ type: 'progress', stage: 'download', fraction: got / total, loaded: got, total }); }
  }
  if (got < model.bytes * 0.9) throw new Error('Téléchargement du modèle incomplet. Réessayez.');
  const buf = got === out.length ? out.buffer : out.buffer.slice(0, got);
  try {
    await cache.put(model.url, new Response(buf.slice(0), { headers: { 'Content-Type': 'application/octet-stream' } }));
  } catch {
    post({ type: 'note', message: 'Le modèle n’a pas pu être mis en cache (espace insuffisant) : il sera retéléchargé la prochaine fois.' });
  }
  return buf;
}

async function run({ model, left, right, forceCpu }) {
  post({ type: 'progress', stage: 'ort' });
  const ort = await loadOrt();
  ort.env.logLevel = 'error';
  const threads = self.crossOriginIsolated ? Math.min(navigator.hardwareConcurrency || 4, 8) : 1;
  ort.env.wasm.numThreads = threads;

  const modelBuffer = await getModelBuffer(model);

  const backends = [];
  if (!forceCpu && typeof navigator !== 'undefined' && navigator.gpu) {
    try { if (await navigator.gpu.requestAdapter()) backends.push('webgpu'); } catch {}
  }
  backends.push('wasm');

  let lastError = null;
  for (const backend of backends) {
    try {
      post({ type: 'progress', stage: 'init', backend });
      const processor = new DemucsProcessor({
        ort,
        sessionOptions: { executionProviders: [backend] },
        onProgress: (p) => post({ type: 'progress', stage: 'separate', fraction: p.progress, segment: p.currentSegment, segments: p.totalSegments, backend }),
      });
      await processor.loadModel(modelBuffer);
      const stems = await processor.separate(left, right);
      const out = {};
      const transfer = [];
      for (const id of model.stems) {
        out[id] = [stems[id].left, stems[id].right];
        transfer.push(stems[id].left.buffer, stems[id].right.buffer);
      }
      post({ type: 'result', stems: out, backend, threads: backend === 'wasm' ? threads : 1 }, transfer);
      return;
    } catch (err) {
      lastError = err;
      if (backend !== backends[backends.length - 1]) {
        post({ type: 'note', message: `${backend} indisponible ou en échec (${err?.message || err}), repli sur ${backends[backends.indexOf(backend) + 1]}.` });
      }
    }
  }
  throw lastError || new Error('Séparation impossible.');
}

self.onmessage = async (e) => {
  if (e.data?.type !== 'run') return;
  try {
    await run(e.data);
  } catch (err) {
    post({ type: 'error', message: err?.message || String(err) });
  }
};
