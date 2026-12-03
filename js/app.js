import { Waveform } from './waveform.js';
import { findZeroCrossing, effectiveCrossfade, formatTime } from './audio.js';

const $ = (id) => document.getElementById(id);
const els = {
  drop: $('drop'), file: $('file'), error: $('error'), editor: $('editor'),
  fileName: $('fileName'), fileInfo: $('fileInfo'), changeFile: $('changeFile'),
  start: $('start'), end: $('end'), repeats: $('repeats'), crossfade: $('crossfade'), crossfadeOut: $('crossfadeOut'),
  fadeIn: $('fadeIn'), fadeOut: $('fadeOut'), summary: $('summary'),
  playFull: $('playFull'), playLoop: $('playLoop'), playJunction: $('playJunction'),
  generate: $('generate'), result: $('result'), resultAudio: $('resultAudio'), download: $('download'),
};

const state = { channels: null, sr: 44100, buffer: null, start: 0, end: 1, name: '' };
let actx = null;
let playing = null; // { src, t0, offset, looping, mode }
let resultUrl = null;

const audioCtx = () => (actx ||= new (window.AudioContext || window.webkitAudioContext)());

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
  if (playing?.looping) { playing.src.loopStart = start; playing.src.loopEnd = end; }
  updateSummary();
}

const secToSample = (t) => Math.round(t * state.sr);

els.start.addEventListener('change', () => setLoop(parseFloat(els.start.value) || 0, state.end));
els.end.addEventListener('change', () => setLoop(state.start, parseFloat(els.end.value) || state.buffer.duration));
function snap(which) {
  const radius = Math.round(state.sr * 0.02);
  const idx = secToSample(which === 'start' ? state.start : state.end);
  const z = findZeroCrossing(state.channels, idx, radius) / state.sr;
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
    : (total * state.sr * state.channels.length * 2) / 1048576;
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
    playing.src.onended = null;
    try { playing.src.stop(); } catch {}
    playing = null;
  }
  for (const b of [els.playFull, els.playLoop, els.playJunction]) b.classList.remove('active');
  els.playFull.textContent = '▶ Morceau';
  els.playLoop.textContent = '🔁 Boucle';
  els.playJunction.textContent = '🎯 Jonction';
  if (state.buffer) wave.setPlayhead(null);
}

function play(mode) {
  if (!state.buffer) return;
  const was = playing?.mode;
  stop();
  if (was === mode && mode !== 'full') return; // bascule lecture/arrêt
  const ctx = audioCtx();
  ctx.resume();
  const src = ctx.createBufferSource();
  src.buffer = state.buffer;
  src.connect(ctx.destination);
  let offset = 0, looping = false;
  if (mode === 'loop') { looping = true; offset = state.start; }
  else if (mode === 'junction') { looping = true; offset = Math.max(0, state.end - 2); }
  else offset = wave.seek < state.buffer.duration - 0.01 ? wave.seek : 0;
  if (looping) { src.loop = true; src.loopStart = state.start; src.loopEnd = state.end; }
  src.onended = () => { if (playing?.src === src) stop(); };
  src.start(0, offset);
  playing = { src, t0: ctx.currentTime, offset, looping, mode };
  const btn = { full: els.playFull, loop: els.playLoop, junction: els.playJunction }[mode];
  btn.classList.add('active');
  btn.textContent = '■ Stop';
  requestAnimationFrame(tick);
}

function tick() {
  if (!playing) return;
  let p = playing.offset + (actx.currentTime - playing.t0);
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
  det.btn.textContent = '🔍 Détecter les boucles';
  det.bar.hidden = true; det.label.hidden = true;
}

function startDetection() {
  det.list.hidden = true; det.none.hidden = true; det.tempo.textContent = '';
  det.bar.value = 0; det.bar.hidden = false; det.label.hidden = false; det.label.textContent = 'Démarrage…';
  det.btn.textContent = '✖ Annuler';

  // mono à pleine fréquence, transféré au Worker (copie unique)
  const n = state.channels[0].length;
  const mono = new Float32Array(n);
  for (const ch of state.channels) for (let i = 0; i < n; i++) mono[i] += ch[i];
  if (state.channels.length > 1) for (let i = 0; i < n; i++) mono[i] /= state.channels.length;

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
      <button type="button" class="ghost">▶ Écouter</button>`;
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
    els.download.download = `${state.name.replace(/\.[^.]+$/, '')}_loop.${ext}`;
    els.download.textContent = `⬇ Télécharger le ${ext.toUpperCase()}`;
    exp.info.textContent = `${(m.data.length / 1048576).toFixed(1)} Mo${format === 'mp3' ? ` · ${kbps} kbps · ${m.sampleRate} Hz` : ''}`;
    els.result.hidden = false;
  };
  exportWorker.onerror = (e) => { endExport(); showError(`Erreur pendant le traitement : ${e.message || 'erreur du Worker'}`); };
  // les canaux sont copiés (le morceau reste disponible pour la suite)
  exportWorker.postMessage({ channels: state.channels, sampleRate: state.sr, settings: settings(), format, kbps });
});

/* ---------- Hors ligne (PWA) ---------- */

// En local (localhost) on n'enregistre le service worker que sur demande (?pwa), pour ne pas
// servir de fichiers périmés pendant le développement.
const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
if ('serviceWorker' in navigator && (!isLocal || new URLSearchParams(location.search).has('pwa'))) {
  navigator.serviceWorker.register('sw.js').then(() => navigator.serviceWorker.ready).then(() => {
    $('offline').textContent = '✓ Disponible hors ligne.';
  }).catch(() => {});
}
