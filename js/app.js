import { Waveform } from './waveform.js';
import { findZeroCrossing, effectiveCrossfade, formatTime } from './audio.js';
import { mixStems } from './split/mix.js'; // 1 Ko : le reste du module Séparer n'est chargé qu'à la demande

const $ = (id) => document.getElementById(id);
const els = {
  drop: $('drop'), file: $('file'), error: $('error'), editor: $('editor'),
  fileName: $('fileName'), fileInfo: $('fileInfo'), changeFile: $('changeFile'),
  start: $('start'), end: $('end'), repeats: $('repeats'), crossfade: $('crossfade'), crossfadeOut: $('crossfadeOut'),
  fadeIn: $('fadeIn'), fadeOut: $('fadeOut'), summary: $('summary'),
  playFull: $('playFull'), playLoop: $('playLoop'), playJunction: $('playJunction'),
  generate: $('generate'), result: $('result'), resultAudio: $('resultAudio'), download: $('download'),
};

const state = { channels: null, sr: 44100, buffer: null, start: 0, end: 1, name: '', mode: 'loop', stems: null };
let actx = null;
let playing = null; // { srcs, gains, t0, offset, looping, mode }
let resultUrl = null;

// 44,1 kHz imposé : c'est le taux de Demucs, donc original et stems restent alignés sans rééchantillonnage.
const audioCtx = () => (actx ||= new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 44100 }));

/* ---------- Programme audio : l'original, ou le mix des stems dans l'onglet Séparer ---------- */

let split = null; // panneau Séparer, chargé à la demande
let mixCache = { key: '', channels: null };

const stemsActive = () => state.mode === 'split' && !!state.stems && !!split;

function programChannels() {
  if (!stemsActive()) return state.channels;
  const gains = split.gains();
  const key = state.stems.ids.map((id) => gains[id]).join(',');
  if (mixCache.key !== key || !mixCache.channels) mixCache = { key, channels: mixStems(state.stems.channels, gains) };
  return mixCache.channels;
}

function layers() {
  if (!stemsActive()) return [{ id: 'main', buffer: state.buffer, gain: 1 }];
  const g = split.gains();
  return state.stems.ids.map((id) => ({ id, buffer: state.stems.buffers[id], gain: g[id] }));
}

/** Le mixeur a changé : on ajuste les volumes en direct, sans couper la lecture. */
function applyMix() {
  if (!playing || !actx) return;
  const g = split.gains();
  for (const [id, node] of Object.entries(playing.gains)) node.gain.setTargetAtTime(g[id] ?? 1, actx.currentTime, 0.01);
}

const wave = new Waveform($('wave'), {
  onLoopChange: (s, e) => setLoop(s, e),
  onSeek: (t) => { if (playing?.mode === 'full') play('full'); },
});

/* ---------- Chargement ---------- */

function showError(msg) { els.error.textContent = msg; els.error.hidden = !msg; }

async function loadFile(file) {
  showError('');
  stop();
  try {
    const ctx = audioCtx();
    const buf = await ctx.decodeAudioData(await file.arrayBuffer());
    state.buffer = buf;
    state.sr = buf.sampleRate;
    state.channels = Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i));
    state.name = file.name;
    state.start = 0;
    state.end = buf.duration;
    state.stems = null;
    mixCache = { key: '', channels: null };
    split?.reset(); // les stems de l'ancien fichier ne valent plus rien
    wave.setAudio(state.channels, state.sr);
    els.fileName.textContent = file.name;
    els.fileInfo.textContent = `${formatTime(buf.duration)} · ${buf.numberOfChannels === 1 ? 'mono' : 'stéréo'} · ${buf.sampleRate} Hz`;
    els.drop.hidden = true;
    els.editor.hidden = false;
    clearResult();
    resetDetection();
    wave.resize();
    setLoop(0, buf.duration);
  } catch (err) {
    showError(`Impossible de lire ce fichier (${err?.message || 'format non pris en charge par le navigateur'}).`);
  }
}

els.file.addEventListener('change', () => { if (els.file.files[0]) loadFile(els.file.files[0]); els.file.value = ''; });
els.changeFile.addEventListener('click', () => els.file.click());
window.addEventListener('dragover', (e) => { e.preventDefault(); els.drop.classList.add('over'); });
window.addEventListener('dragleave', () => els.drop.classList.remove('over'));
window.addEventListener('drop', (e) => {
  e.preventDefault();
  els.drop.classList.remove('over');
  const f = e.dataTransfer?.files?.[0];
  if (f) loadFile(f);
});

/* ---------- Boucle ---------- */

function setLoop(start, end) {
  const dur = state.buffer.duration;
  const gap = 1 / state.sr;
  start = Math.max(0, Math.min(start, dur - gap));
  end = Math.max(start + gap, Math.min(end, dur));
  state.start = start; state.end = end;
  els.start.value = start.toFixed(3);
  els.end.value = end.toFixed(3);
  wave.setLoop(start, end);
  if (playing?.looping) for (const s of playing.srcs) { s.loopStart = start; s.loopEnd = end; }
  updateSummary();
}

const secToSample = (t) => Math.round(t * state.sr);

els.start.addEventListener('change', () => setLoop(parseFloat(els.start.value) || 0, state.end));
els.end.addEventListener('change', () => setLoop(state.start, parseFloat(els.end.value) || state.buffer.duration));
function snap(which) {
  const radius = Math.round(state.sr * 0.02);
  const idx = secToSample(which === 'start' ? state.start : state.end);
  const z = findZeroCrossing(programChannels(), idx, radius) / state.sr;
  if (which === 'start') setLoop(z, state.end); else setLoop(state.start, z);
}
$('snapStart').addEventListener('click', () => snap('start'));
$('snapEnd').addEventListener('click', () => snap('end'));

function settings() {
  return {
    start: secToSample(state.start), end: secToSample(state.end),
    repeats: Math.max(1, Math.min(100, parseInt(els.repeats.value, 10) || 1)),
    crossfade: (parseFloat(els.crossfade.value) || 0) / 1000,
    fadeIn: Math.max(0, parseFloat(els.fadeIn.value) || 0),
    fadeOut: Math.max(0, parseFloat(els.fadeOut.value) || 0),
  };
}

function updateSummary() {
  if (!state.buffer) return;
  const o = settings();
  const len = state.channels[0].length;
  const loopSec = (o.end - o.start) / state.sr;
  const total = (len + (o.repeats - 1) * (o.end - o.start)) / state.sr;
  const cf = effectiveCrossfade(len, o.start, o.end, o.crossfade, state.sr, o.repeats);
  els.crossfadeOut.textContent = `${Math.round(o.crossfade * 1000)} ms`;
  const isMp3 = exp.format.value === 'mp3';
  const mb = isMp3
    ? (total * parseInt(exp.bitrate.value, 10) * 1000) / 8 / 1048576
    : (total * state.sr * (stemsActive() ? 2 : state.channels.length) * 2) / 1048576;
  let html = `Boucle de <b>${loopSec.toFixed(3)} s</b> · durée finale <b>${formatTime(total)}</b> · ${isMp3 ? 'MP3' : 'WAV'} ≈ ${mb.toFixed(mb < 10 ? 1 : 0)} Mo`;
  if (o.repeats > 1 && cf < Math.round(o.crossfade * state.sr)) {
    const none = len - o.end === 0 ? ' (il n’y en a pas : reculez le point de fin)' : '';
    html += `<br><span class="warn">Transition réduite à ${Math.round((cf / state.sr) * 1000)} ms : elle utilise l’audio qui suit le point de fin${none}.</span>`;
  }
  if (total > 1800) html += `<br><span class="warn">Rendu très long : la génération peut être lente et gourmande en mémoire.</span>`;
  els.summary.innerHTML = html;
}
for (const id of ['repeats', 'crossfade', 'fadeIn', 'fadeOut']) els[id].addEventListener('input', updateSummary);

/* ---------- Lecture ---------- */

function stop() {
  if (playing) {
    for (const s of playing.srcs) { s.onended = null; try { s.stop(); } catch {} }
    playing = null;
  }
  for (const b of [els.playFull, els.playLoop, els.playJunction]) b.classList.remove('active');
  els.playFull.textContent = '▶︎ Morceau';
  els.playLoop.textContent = '↻ Boucle';
  els.playJunction.textContent = '⇄ Jonction';
  if (state.buffer) wave.setPlayhead(null);
  pulse?.stop();
}

// Nœud commun avant la sortie : un analyseur, qui fait vibrer légèrement le fond au rythme de la musique (js/pulse.js).
let analyser = null, pulse = null;
function sink(ctx) {
  if (!analyser) {
    analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.55;
    analyser.connect(ctx.destination);
  }
  return analyser;
}

function play(mode) {
  if (!state.buffer) return;
  const was = playing?.mode;
  stop();
  if (was === mode && mode !== 'full') return; // bascule lecture/arrêt
  const ctx = audioCtx();
  ctx.resume();
  let offset = 0, looping = false;
  if (mode === 'loop') { looping = true; offset = state.start; }
  else if (mode === 'junction') { looping = true; offset = Math.max(0, state.end - 2); }
  else offset = wave.seek < state.buffer.duration - 0.01 ? wave.seek : 0;

  // une source + un gain par couche (1 pour l'original, 4 pour les stems), démarrées au même instant
  const when = ctx.currentTime + 0.05;
  const srcs = [], gains = {};
  for (const l of layers()) {
    const src = ctx.createBufferSource();
    src.buffer = l.buffer;
    const g = ctx.createGain();
    g.gain.value = l.gain;
    src.connect(g).connect(sink(ctx));
    if (looping) { src.loop = true; src.loopStart = state.start; src.loopEnd = state.end; }
    src.start(when, offset);
    srcs.push(src); gains[l.id] = g;
  }
  srcs[0].onended = () => { if (playing?.srcs[0] === srcs[0]) stop(); };
  playing = { srcs, gains, t0: when, offset, looping, mode };
  const btn = { full: els.playFull, loop: els.playLoop, junction: els.playJunction }[mode];
  btn.classList.add('active');
  btn.textContent = '■︎ Stop';
  requestAnimationFrame(tick);
  if (pulse) pulse.start();
  else import('./pulse.js').then((m) => { pulse = m.createPulse(analyser); if (playing) pulse.start(); }).catch(() => {});
}

function tick() {
  if (!playing) return;
  let p = playing.offset + Math.max(0, actx.currentTime - playing.t0);
  if (playing.looping && p >= state.end) p = state.start + ((p - state.end) % (state.end - state.start));
  wave.setPlayhead(p);
  requestAnimationFrame(tick);
}

els.playFull.addEventListener('click', () => (playing?.mode === 'full' ? stop() : play('full')));
els.playLoop.addEventListener('click', () => play('loop'));
els.playJunction.addEventListener('click', () => play('junction'));
window.addEventListener('keydown', (e) => {
  if (e.code === 'Space' && state.buffer && !/INPUT|BUTTON|TEXTAREA/.test(document.activeElement?.tagName)) {
    e.preventDefault();
    playing ? stop() : play('full');
  }
});
$('fitAll').addEventListener('click', () => wave.fitAll());
$('fitLoop').addEventListener('click', () => wave.fitLoop());

/* ---------- Détection automatique ---------- */

let worker = null;
const det = {
  btn: $('detect'), minLoop: $('minLoop'), tempo: $('tempo'), bar: $('progress'),
  label: $('progressLabel'), list: $('candidates'), none: $('noCandidates'),
};

function resetDetection() {
  cancelDetection();
  det.list.hidden = true; det.list.replaceChildren();
  det.none.hidden = true; det.tempo.textContent = '';
}

function cancelDetection() {
  if (worker) { worker.terminate(); worker = null; }
  det.btn.textContent = '⌕ Détecter les boucles';
  det.bar.hidden = true; det.label.hidden = true;
}

function startDetection() {
  det.list.hidden = true; det.none.hidden = true; det.tempo.textContent = '';
  det.bar.value = 0; det.bar.hidden = false; det.label.hidden = false; det.label.textContent = 'Démarrage…';
  det.btn.textContent = '✕ Annuler';

  // mono à pleine fréquence, transféré au Worker (copie unique)
  const chans = programChannels(); // l'original, ou le mix des stems dans l'onglet Séparer
  const n = chans[0].length;
  const mono = new Float32Array(n);
  for (const ch of chans) for (let i = 0; i < n; i++) mono[i] += ch[i];
  if (chans.length > 1) for (let i = 0; i < n; i++) mono[i] /= chans.length;

  worker = new Worker(new URL('./detect.worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = (e) => {
    const m = e.data;
    if (m.type === 'progress') { det.bar.value = m.fraction; det.label.textContent = m.label; }
    else if (m.type === 'result') { cancelDetection(); showCandidates(m.result); }
    else if (m.type === 'error') { cancelDetection(); showError(`Détection impossible : ${m.message}`); }
  };
  worker.onerror = (e) => { cancelDetection(); showError(`Détection impossible : ${e.message || 'erreur du Worker'}`); };
  worker.postMessage(
    { mono, sampleRate: state.sr, options: { minLoop: Math.max(1, parseFloat(det.minLoop.value) || 4) } },
    [mono.buffer],
  );
}

function showCandidates({ candidates, bpm, bpmConfidence }) {
  det.tempo.textContent = bpm && bpmConfidence > 0.15 ? `Tempo estimé ≈ ${Math.round(bpm)} BPM` : '';
  det.list.replaceChildren();
  if (!candidates.length) { det.none.hidden = false; return; }
  candidates.forEach((c, i) => {
    const li = document.createElement('li');
    // le score brut va d'environ 0,6 (douteux) à 1,08 (répétition exacte)
    const pct = Math.round(Math.min(1, Math.max(0, (c.score - 0.6) / 0.48)) * 100);
    li.innerHTML = `<span class="rank">${i + 1}</span>
      <span class="times">${formatTime(c.start)} → ${formatTime(c.end)}<small>${(c.end - c.start).toFixed(2)} s</small></span>
      <span class="meter"><span class="bar"><i style="width:${pct}%"></i></span><span class="pct">${pct} %</span></span>
      <button type="button" class="ghost">▶︎ Écouter</button>`;
    li.addEventListener('click', () => {
      for (const o of det.list.children) o.classList.remove('selected');
      li.classList.add('selected');
      setLoop(c.start, c.end);
      stop();
      play('junction');
    });
    det.list.append(li);
  });
  det.list.hidden = false;
}

det.btn.addEventListener('click', () => (worker ? cancelDetection() : startDetection()));

/* ---------- Export ---------- */

function clearResult() {
  if (resultUrl) URL.revokeObjectURL(resultUrl);
  resultUrl = null;
  els.result.hidden = true;
  els.resultAudio.removeAttribute('src');
}

const exp = {
  format: $('format'), bitrate: $('bitrate'), bitrateWrap: $('bitrateWrap'),
  cancel: $('cancelExport'), bar: $('exportProgress'), label: $('exportLabel'), info: $('resultInfo'),
};
let exportWorker = null;

exp.format.addEventListener('change', () => { exp.bitrateWrap.hidden = exp.format.value !== 'mp3'; if (state.buffer) updateSummary(); });
exp.bitrate.addEventListener('change', () => { if (state.buffer) updateSummary(); });

function endExport() {
  if (exportWorker) { exportWorker.terminate(); exportWorker = null; }
  els.generate.disabled = false;
  exp.cancel.hidden = true; exp.bar.hidden = true; exp.label.hidden = true;
}
exp.cancel.addEventListener('click', endExport);

els.generate.addEventListener('click', () => {
  showError('');
  stop();
  const format = exp.format.value;
  const kbps = parseInt(exp.bitrate.value, 10);
  els.generate.disabled = true;
  exp.cancel.hidden = false; exp.bar.hidden = false; exp.label.hidden = false;
  exp.bar.value = 0; exp.label.textContent = 'Démarrage…';

  exportWorker = new Worker(new URL('./export.worker.js', import.meta.url), { type: 'module' });
  exportWorker.onmessage = (e) => {
    const m = e.data;
    if (m.type === 'progress') { exp.bar.value = m.fraction; exp.label.textContent = m.label; return; }
    endExport();
    if (m.type === 'error') { showError(`Erreur pendant le traitement : ${m.message}`); return; }
    clearResult();
    const ext = format === 'mp3' ? 'mp3' : 'wav';
    resultUrl = URL.createObjectURL(new Blob([m.data], { type: m.mime }));
    els.resultAudio.src = resultUrl;
    els.download.href = resultUrl;
    const tag = stemsActive() ? `_${split.mixLabel()}` : '';
    els.download.download = `${state.name.replace(/\.[^.]+$/, '')}${tag}_loop.${ext}`;
    els.download.textContent = `↓ Télécharger le ${ext.toUpperCase()}`;
    exp.info.textContent = `${(m.data.length / 1048576).toFixed(1)} Mo${format === 'mp3' ? ` · ${kbps} kbps · ${m.sampleRate} Hz` : ''}`;
    els.result.hidden = false;
  };
  exportWorker.onerror = (e) => { endExport(); showError(`Erreur pendant le traitement : ${e.message || 'erreur du Worker'}`); };
  // les canaux sont copiés (le morceau reste disponible pour la suite)
  exportWorker.postMessage({ channels: programChannels(), sampleRate: state.sr, settings: settings(), format, kbps });
});

/* ---------- Onglets : Boucler (léger) / Séparer (IA, chargé à la demande) ---------- */

const tabs = { loop: $('tabLoop'), split: $('tabSplit') };

async function ensureSplit() {
  if (split) return;
  try {
    const mod = await import('./split/split-ui.js'); // ~10 Ko ; ni ONNX ni modèle à ce stade
    split = mod.createSplitPanel({
      audioCtx,
      getInput: () => (state.buffer ? { channels: state.channels, sr: state.sr, duration: state.buffer.duration } : null),
      onStems: (s) => { // nouveaux stems (ou stems supprimés) : le programme audio change
        state.stems = s;
        mixCache = { key: '', channels: null };
        stop(); resetDetection(); clearResult();
        if (state.buffer) updateSummary();
      },
      onMix: applyMix,
      showError,
    });
  } catch (err) {
    showError(`Impossible de charger le module de séparation : ${err?.message || err}`);
  }
}

async function setTab(mode) {
  if (state.mode === mode) return;
  stop(); resetDetection(); clearResult();
  state.mode = mode;
  for (const [k, b] of Object.entries(tabs)) b.setAttribute('aria-selected', String(k === mode));
  $('splitPanel').hidden = mode !== 'split';
  history.replaceState(null, '', mode === 'split' ? '#separer' : location.pathname + location.search);
  if (mode === 'split') await ensureSplit();
  if (state.buffer) updateSummary();
}
tabs.loop.addEventListener('click', () => setTab('loop'));
tabs.split.addEventListener('click', () => setTab('split'));
if (location.hash === '#separer') setTab('split');

/* ---------- Hors ligne (PWA) ---------- */

// En local (localhost) on n'enregistre le service worker que sur demande (?pwa), pour ne pas
// servir de fichiers périmés pendant le développement.
const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
if ('serviceWorker' in navigator && (!isLocal || new URLSearchParams(location.search).has('pwa'))) {
  // Le calcul multi-thread de l'IA exige une page « cross-origin isolated ». Le service worker ajoute les
  // en-têtes nécessaires, mais seulement aux pages qu'il sert : au tout premier chargement, un rechargement
  // unique est donc nécessaire (on le saute si un fichier est déjà ouvert : l'IA tournera sur un seul thread).
  if (!window.crossOriginIsolated && !sessionStorage.getItem('coi-reload')) {
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (state.buffer) return;
      sessionStorage.setItem('coi-reload', '1');
      location.reload();
    }, { once: true });
  }
  navigator.serviceWorker.register('sw.js').then(() => navigator.serviceWorker.ready).then(() => {
    $('offline').textContent = '✓ Disponible hors ligne.';
  }).catch(() => {});
}

// Réfraction du verre (Chromium seulement) : chargée après le reste, l'appli marche sans.
// Option de réfraction (Chromium seulement, désactivée par défaut : c'est le réglage le plus coûteux).
{
  const box = $('refract');
  const chromium = !!navigator.userAgentData?.brands?.some((b) => /Chromium/.test(b.brand));
  const set = (on) => import('./glass.js').then((m) => (on ? m.enableGlass() : m.disableGlass())).catch(() => {});
  if (!chromium) box.closest('label').hidden = true;
  else {
    try { box.checked = localStorage.getItem('glass') === '1'; } catch {}
    box.addEventListener('change', () => {
      try { localStorage.setItem('glass', box.checked ? '1' : '0'); } catch {}
      set(box.checked);
    });
    if (box.checked) window.addEventListener('load', () => set(true));
  }

  // Garde-fou : si la page est lente de façon durable (calcul graphique, pas un travail ponctuel de l'appli comme le décodage
  // d'un fichier), on fige le fond et on coupe la réfraction plutôt que de ramer. Les mesures pendant lesquelles le thread
  // principal a été occupé (tâche longue) sont écartées.
  let busy = 0;
  try { new PerformanceObserver((l) => { busy += l.getEntries().length; }).observe({ type: 'longtask', buffered: false }); } catch {}
  const measure = () => new Promise((res) => {
    let f = 0; const t0 = performance.now(); busy = 0;
    const tick = () => { f++; const dt = performance.now() - t0; if (dt < 1500) requestAnimationFrame(tick); else res({ fps: f / (dt / 1000), busy }); };
    requestAnimationFrame(tick);
  });
  window.addEventListener('load', async () => {
    await new Promise((r) => setTimeout(r, 4000));
    let low = 0, valid = 0;
    for (let i = 0; i < 6 && valid < 3 && low < 3; i++) {
      if (document.hidden) { await new Promise((r) => setTimeout(r, 1500)); continue; }
      const m = await measure();
      if (m.busy > 0) continue; // fenêtre faussée par un travail de l'appli
      valid++;
      if (m.fps < 24) low++;
    }
    if (low >= 3) {
      document.documentElement.classList.add('slow');
      box.checked = false; set(false);
      $('slowNote').hidden = false;
    }
  });
}

// Choix du fond (traits / traits 2 / halos / uni), mémorisé. L'attribut est posé tôt par un petit script dans index.html.
{
  const root = document.documentElement;
  const buttons = document.querySelectorAll('button[data-bg]');
  const sync = () => buttons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.bg === root.dataset.bg)));
  const hsl = (hex) => { // [teinte 0-360, saturation 0-1, luminosité 0-1]
    const r = parseInt(hex.slice(1, 3), 16) / 255, g = parseInt(hex.slice(3, 5), 16) / 255, b = parseInt(hex.slice(5, 7), 16) / 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
    const sat = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
    let h = 0;
    if (d) h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [((h * 60) + 360) % 360, sat, l];
  };

  // Couleur des traits (Traits et Traits 2) : au hasard à chaque visite (vide) ou choisie, mémorisée.
  const ringPick = $('ringColor'), ringAuto = $('ringAuto');
  const saved = () => { try { return localStorage.getItem('ringColor') || ''; } catch { return ''; } };
  if (saved()) ringPick.value = saved();
  // Traits : dégradé de trois teintes voisines autour d'une teinte néon (au hasard ou celle choisie)
  const applyLines = () => {
    const h = saved() ? hsl(saved())[0] : Math.random() * 360;
    const c = (d) => `hsl(${((h + d) % 360).toFixed(0)} 100% 62%)`;
    root.style.setProperty('--la', c(0)); root.style.setProperty('--lb', c(50)); root.style.setProperty('--lc', c(110));
  };
  // Traits 2 : formes tirées au hasard, générées à la demande ; un nouveau clic en donne de nouvelles
  const rings = (fresh) => {
    const host = document.querySelector('#bg .rings');
    if (root.dataset.bg === 'rings' && (fresh || !host.firstChild)) import('./rings.js').then((m) => m.buildRings(host, saved())).catch(() => {});
  };
  const showPickers = () => {
    ringPick.hidden = ringAuto.hidden = root.dataset.bg !== 'lines' && root.dataset.bg !== 'rings';
    $('plainColor').hidden = root.dataset.bg !== 'plain';
  };
  ringPick.addEventListener('input', () => { try { localStorage.setItem('ringColor', ringPick.value); } catch {} applyLines(); rings(true); });
  ringAuto.addEventListener('click', () => { try { localStorage.removeItem('ringColor'); } catch {} applyLines(); rings(true); });
  for (const b of buttons) b.addEventListener('click', () => {
    const again = root.dataset.bg === b.dataset.bg;
    root.dataset.bg = b.dataset.bg;
    try { localStorage.setItem('bg', b.dataset.bg); } catch {}
    sync(); showPickers(); rings(again);
    if (again && b.dataset.bg === 'lines') applyLines(); // un nouveau clic sur Traits : nouvelle teinte
  });
  applyLines(); sync(); showPickers(); rings(false);

  // Fond « Uni » : couleur au choix, ramenée à une luminosité sombre pour que le texte reste lisible.
  const pick = $('plainColor');
  const applyPlain = (hex) => {
    const [h, sat] = hsl(hex);
    const c = (l) => `hsl(${h.toFixed(0)} ${(Math.min(1, sat) * 100).toFixed(0)}% ${(l * 100).toFixed(0)}%)`;
    root.style.setProperty('--plain', c(0.2)); root.style.setProperty('--plain-hi', c(0.3)); root.style.setProperty('--plain-lo', c(0.08));
  };
  try { pick.value = localStorage.getItem('plainColor') || pick.value; } catch {}
  applyPlain(pick.value);
  pick.addEventListener('input', () => { applyPlain(pick.value); try { localStorage.setItem('plainColor', pick.value); } catch {} });
}
