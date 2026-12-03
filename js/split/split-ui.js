// Panneau « Séparer » : chargé à la demande (import dynamique) à la première ouverture de l'onglet.
// Le modèle et ONNX Runtime ne sont, eux, chargés qu'au clic sur « Séparer ».
import { MODELS, MODEL_CACHE } from './models.js';
import { STEMS, defaultMixer, effectiveGains, PRESETS } from './mix.js';
import { buildPeaks } from '../audio.js';

const $ = (id) => document.getElementById(id);
const mb = (b) => (b / 1048576).toFixed(0);

/**
 * @param {{ audioCtx: () => AudioContext,
 *           getInput: () => ({channels: Float32Array[], sr: number, duration: number}|null),
 *           onStems: (s: ({ids: string[], buffers: Object<string,AudioBuffer>, channels: Object<string,Float32Array[]>}|null)) => void,
 *           onMix: () => void,
 *           showError: (msg: string) => void }} deps
 */
export function createSplitPanel({ audioCtx, getInput, onStems, onMix, showError }) {
  const model = MODELS[0];
  const el = {
    run: $('splitRun'), cancel: $('splitCancel'), status: $('modelStatus'), bar: $('splitProgress'),
    label: $('splitLabel'), warn: $('splitWarn'), mixer: $('mixer'), rows: $('stemRows'),
  };
  let worker = null;
  let stems = null;
  let mixer = defaultMixer();
  const rowEls = {};

  /* ---------- État du modèle ---------- */

  async function refreshModelStatus() {
    let cached = false;
    try { cached = !!(await (await caches.open(MODEL_CACHE)).match(model.url)); } catch {}
    const iso = window.crossOriginIsolated ? '' : ' · mode un seul thread (plus lent)';
    el.status.textContent = (cached
      ? '✓ Modèle déjà téléchargé'
      : `Premier usage : téléchargement de ${mb(model.bytes)} Mo, ensuite gardé en cache`) + iso;
  }

  /* ---------- Séparation ---------- */

  function busy(on) {
    el.run.disabled = on;
    el.cancel.hidden = !on;
    el.bar.hidden = !on;
    el.label.hidden = !on;
    if (!on) el.bar.value = 0;
  }

  function stopWorker() {
    if (worker) { worker.terminate(); worker = null; }
    busy(false);
  }

  function run() {
    const input = getInput();
    if (!input) return;
    showError('');
    el.warn.hidden = true;
    if (input.sr !== 44100) {
      showError('La séparation demande un contexte audio à 44,1 kHz, que ce navigateur n’a pas accordé.');
      return;
    }
    if (input.duration > 480 && !confirm(`Ce morceau dure ${(input.duration / 60).toFixed(1)} min : la séparation sera longue et très gourmande en mémoire (environ 1 Go). Continuer ?`)) return;

    // copies : les tampons transférés au Worker sont détachés, ceux du lecteur doivent rester intacts
    const left = input.channels[0].slice();
    const right = (input.channels[1] || input.channels[0]).slice();

    busy(true);
    el.bar.removeAttribute('value');
    el.label.textContent = 'Préparation…';
    const startedAt = performance.now();
    let first = null; // premier point de progression : sert de référence pour la vitesse

    worker = new Worker(new URL('./split.worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'note') { el.warn.textContent = m.message; el.warn.hidden = false; return; }
      if (m.type === 'progress') {
        if (m.stage === 'ort') {
          if (m.fraction == null) { el.bar.removeAttribute('value'); el.label.textContent = 'Chargement du moteur IA…'; }
          else { el.bar.value = m.fraction; el.label.textContent = `Chargement du moteur IA… ${Math.round(m.fraction * 100)} %`; }
        }
        else if (m.stage === 'download') {
          el.bar.value = m.fraction;
          el.label.textContent = `Téléchargement du modèle… ${Math.round(m.fraction * 100)} % (${mb(m.loaded)} / ${mb(m.total)} Mo)`;
        } else if (m.stage === 'cached') { el.bar.removeAttribute('value'); el.label.textContent = 'Modèle trouvé en cache ✓'; }
        else if (m.stage === 'init') { el.bar.removeAttribute('value'); el.label.textContent = `Initialisation du modèle (${m.backend === 'webgpu' ? 'GPU' : 'processeur'})…`; }
        else if (m.stage === 'separate') {
          const now = performance.now();
          if (!first) first = { t: now, f: m.fraction };
          el.bar.value = Math.min(1, m.fraction);
          // vitesse mesurée entre le 1er et le dernier segment terminé (le 1er inclut l'initialisation)
          const eta = m.fraction > first.f ? ((now - first.t) * (1 - m.fraction)) / (m.fraction - first.f) / 1000 : null;
          el.label.textContent = `Séparation ${Math.round(m.fraction * 100)} % · segment ${m.segment}/${m.segments}`
            + (eta != null ? ` · reste environ ${eta >= 90 ? Math.round(eta / 60) + ' min' : Math.round(eta) + ' s'}` : '');
        }
        return;
      }
      if (m.type === 'error') { stopWorker(); showError(`Séparation impossible : ${m.message}`); return; }
      if (m.type === 'result') {
        const secs = Math.round((performance.now() - startedAt) / 1000);
        stopWorker();
        setStems(m.stems, input.channels[0].length);
        el.warn.textContent = `Terminé en ${secs >= 90 ? (secs / 60).toFixed(1) + ' min' : secs + ' s'} (${m.backend === 'webgpu' ? 'GPU' : `processeur, ${m.threads} thread${m.threads > 1 ? 's' : ''}`}).`;
        el.warn.hidden = false;
        refreshModelStatus();
      }
    };
    worker.onerror = (e) => { stopWorker(); showError(`Séparation impossible : ${e.message || 'erreur du Worker'}`); };
    worker.postMessage({ type: 'run', model, left, right, forceCpu: $('splitCpu').checked }, [left.buffer, right.buffer]);
  }

  /* ---------- Stems et mixeur ---------- */

  function setStems(raw, length) {
    const ctx = audioCtx();
    const buffers = {}, channels = {};
    for (const s of STEMS) {
      const [l, r] = raw[s.id];
      const buf = ctx.createBuffer(2, length, ctx.sampleRate);
      buf.copyToChannel(l, 0);
      buf.copyToChannel(r, 1);
      buffers[s.id] = buf;
      channels[s.id] = [buf.getChannelData(0), buf.getChannelData(1)]; // vues sur le tampon : pas de doublon mémoire
    }
    stems = { ids: STEMS.map((s) => s.id), buffers, channels };
    mixer = defaultMixer();
    renderMixer();
    el.mixer.hidden = false;
    onStems(stems);
  }

  function drawMini(canvas, chans, color) {
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(40, Math.round(canvas.clientWidth * dpr)), h = Math.round(34 * dpr);
    canvas.width = w; canvas.height = h;
    const g = canvas.getContext('2d');
    const { min, max, block } = buildPeaks(chans, 2048);
    g.fillStyle = color;
    const per = min.length / w;
    for (let x = 0; x < w; x++) {
      let lo = 0, hi = 0;
      const a = Math.floor(x * per), b = Math.max(a + 1, Math.floor((x + 1) * per));
      for (let i = a; i < b && i < min.length; i++) { if (min[i] < lo) lo = min[i]; if (max[i] > hi) hi = max[i]; }
      g.fillRect(x, h / 2 - hi * (h / 2) * 0.95, 1, Math.max(1, (hi - lo) * (h / 2) * 0.95));
    }
    void block;
  }

  function syncRow(id) {
    const m = mixer[id], r = rowEls[id];
    r.mute.classList.toggle('on', m.mute);
    r.solo.classList.toggle('on', m.solo);
    r.vol.value = m.vol;
    r.root.classList.toggle('off', effectiveGains(mixer)[id] === 0);
  }
  const syncAll = () => STEMS.forEach((s) => syncRow(s.id));

  function renderMixer() {
    el.rows.replaceChildren();
    for (const s of STEMS) {
      const root = document.createElement('div');
      root.className = 'stem';
      root.innerHTML = `<span class="name" style="color:${s.color}">${s.label}</span>
        <canvas class="mini"></canvas>
        <button type="button" class="ghost" title="Muet">M</button>
        <button type="button" class="ghost" title="Solo">S</button>
        <input type="range" min="0" max="1.5" step="0.01" value="1" aria-label="Volume ${s.label}">`;
      el.rows.append(root);
      const [mute, solo] = root.querySelectorAll('button');
      const vol = root.querySelector('input');
      rowEls[s.id] = { root, mute, solo, vol, canvas: root.querySelector('canvas') };
      mute.addEventListener('click', () => { mixer[s.id].mute = !mixer[s.id].mute; syncAll(); onMix(); });
      solo.addEventListener('click', () => { mixer[s.id].solo = !mixer[s.id].solo; syncAll(); onMix(); });
      vol.addEventListener('input', () => { mixer[s.id].vol = parseFloat(vol.value); syncAll(); onMix(); });
    }
    syncAll();
    // le canvas n'a une largeur qu'une fois affiché
    requestAnimationFrame(() => STEMS.forEach((s) => drawMini(rowEls[s.id].canvas, stems.channels[s.id], s.color)));
  }

  for (const b of document.querySelectorAll('[data-preset]')) {
    b.addEventListener('click', () => { if (!stems) return; mixer = PRESETS[b.dataset.preset](); syncAll(); onMix(); });
  }

  function dropStems() {
    stems = null;
    el.mixer.hidden = true;
    el.rows.replaceChildren();
    el.warn.hidden = true;
    onStems(null);
  }
  $('dropStems').addEventListener('click', dropStems);

  el.run.addEventListener('click', run);
  el.cancel.addEventListener('click', () => { stopWorker(); el.warn.textContent = 'Séparation annulée.'; el.warn.hidden = false; });
  refreshModelStatus();

  return {
    gains: () => effectiveGains(mixer),
    hasStems: () => !!stems,
    /** Nouveau fichier : on annule et on oublie les stems de l'ancien. */
    reset() { stopWorker(); dropStems(); refreshModelStatus(); },
    refresh: refreshModelStatus,
    mixLabel() {
      const g = effectiveGains(mixer);
      const off = STEMS.filter((s) => g[s.id] === 0).map((s) => s.id);
      return off.length === 0 ? 'mix' : `sans-${off.join('-')}`;
    },
  };
}
