// Détection de points de boucle. Module pur (sans DOM) : tourne dans un Worker ou sous Node.
//
// Principe :
//  1. mono → sous-échantillonné (~11 kHz) → trames FFT → chroma (12) + bandes spectrales (8) + énergie
//  2. tempo estimé par autocorrélation de l'enveloppe d'attaques (affichage + petit bonus « longueur = mesures entières »)
//  3. points candidats = pics d'attaques ; chacun reçoit une signature de ~0,7 s avant et après
//  4. pour chaque paire (début, fin) : « la musique qui suit la fin ressemble-t-elle à celle qui suit le début ? »
//     (et idem pour ce qui précède) → score de similarité
//  5. les meilleures paires sont affinées à l'échantillon près (attaque + corrélation croisée de la jonction)

const N = 2048;          // taille de trame FFT
const HOP = 512;
const W = 32;            // trames par fenêtre de comparaison (~1,5 s à 11 kHz)
const NB = 8;            // bandes spectrales
const D = 12 + NB;       // dimension d'une trame
const TARGET_SR = 11025;

export const DEFAULTS = { minLoop: 4, maxResults: 8, maxPoints: 1000 };

/* ---------- FFT ---------- */

function makeFFT(n) {
  const levels = Math.log2(n);
  const rev = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    let r = 0;
    for (let b = 0; b < levels; b++) r |= ((i >> b) & 1) << (levels - 1 - b);
    rev[i] = r;
  }
  const cos = new Float32Array(n / 2), sin = new Float32Array(n / 2);
  for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos((2 * Math.PI * i) / n); sin[i] = Math.sin((2 * Math.PI * i) / n); }
  return (re, im) => {
    for (let i = 0; i < n; i++) {
      const j = rev[i];
      if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1, step = n / size;
      for (let i = 0; i < n; i += size) {
        for (let j = 0, k = 0; j < half; j++, k += step) {
          const a = i + j, b = a + half;
          const tr = re[b] * cos[k] + im[b] * sin[k];
          const ti = -re[b] * sin[k] + im[b] * cos[k];
          re[b] = re[a] - tr; im[b] = im[a] - ti;
          re[a] += tr; im[a] += ti;
        }
      }
    }
  };
}

/* ---------- Étape 1 : caractéristiques ---------- */

export function decimate(x, factor) {
  if (factor <= 1) return x;
  const n = Math.floor(x.length / factor);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let a = 0;
    const o = i * factor;
    for (let k = 0; k < factor; k++) a += x[o + k];
    out[i] = a / factor;
  }
  return out;
}

export function extractFeatures(d, dsr, progress = () => {}) {
  const nFrames = Math.floor((d.length - N) / HOP) + 1;
  const feat = new Float32Array(Math.max(0, nFrames) * D);
  const db = new Float32Array(Math.max(0, nFrames));
  const flux = new Float32Array(Math.max(0, nFrames));
  if (nFrames < 1) return { feat, db, flux, nFrames: 0 };

  const fft = makeFFT(N);
  const hann = new Float32Array(N);
  for (let i = 0; i < N; i++) hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1));
  const half = N / 2;
  const pc = new Int8Array(half).fill(-1);
  const band = new Int8Array(half).fill(-1);
  for (let k = 1; k < half; k++) {
    const f = (k * dsr) / N;
    if (f >= 100 && f <= 3500) pc[k] = ((Math.round(12 * Math.log2(f / 440) + 69) % 12) + 12) % 12;
    if (f >= 60 && f < 5000) band[k] = Math.min(NB - 1, Math.floor((NB * Math.log(f / 60)) / Math.log(5000 / 60)));
  }
  const re = new Float32Array(N), im = new Float32Array(N), prev = new Float32Array(half);
  const chroma = new Float32Array(12), bands = new Float32Array(NB);

  for (let i = 0; i < nFrames; i++) {
    const o = i * HOP;
    for (let n = 0; n < N; n++) { re[n] = d[o + n] * hann[n]; im[n] = 0; }
    fft(re, im);
    chroma.fill(0); bands.fill(0);
    let total = 0, fl = 0;
    for (let k = 1; k < half; k++) {
      const e = re[k] * re[k] + im[k] * im[k];
      const mag = Math.sqrt(e);
      if (pc[k] >= 0) chroma[pc[k]] += mag;
      if (band[k] >= 0) bands[band[k]] += e;
      total += e;
      const lm = Math.log1p(mag);
      const diff = lm - prev[k];
      if (diff > 0) fl += diff;
      prev[k] = lm;
    }
    db[i] = 10 * Math.log10(total / N + 1e-10);
    flux[i] = fl;

    let cn = 0;
    for (let c = 0; c < 12; c++) { chroma[c] = Math.sqrt(chroma[c]); cn += chroma[c] * chroma[c]; }
    cn = Math.sqrt(cn) || 1;
    let mean = 0;
    for (let b = 0; b < NB; b++) { bands[b] = Math.log10(bands[b] + 1e-3); mean += bands[b]; }
    mean /= NB;
    let bn = 0;
    for (let b = 0; b < NB; b++) { bands[b] -= mean; bn += bands[b] * bands[b]; }
    bn = Math.sqrt(bn) || 1;
    const base = i * D;
    // ne garder du « timbre » que s'il y a vraiment du signal
    const gate = db[i] > -70 ? 1 : 0;
    for (let c = 0; c < 12; c++) feat[base + c] = (chroma[c] / cn) * gate;
    for (let b = 0; b < NB; b++) feat[base + 12 + b] = (bands[b] / bn) * 0.7 * gate;
    if ((i & 255) === 0) progress(i / nFrames);
  }
  return { feat, db, flux, nFrames };
}

/* ---------- Étape 2 : tempo ---------- */

export function estimateTempo(flux, dsr) {
  const n = flux.length;
  if (n < 64) return { bpm: 0, confidence: 0 };
  const frameDur = HOP / dsr;
  let mean = 0;
  for (const v of flux) mean += v;
  mean /= n;
  const o = new Float32Array(n);
  for (let i = 0; i < n; i++) o[i] = Math.max(0, flux[i] - mean);
  const at = (t) => { // interpolation linéaire
    const i = Math.floor(t);
    if (i < 0 || i + 1 >= n) return 0;
    const f = t - i;
    return o[i] * (1 - f) + o[i + 1] * f;
  };
  const ac = (lag) => {
    let s = 0;
    const lim = n - Math.ceil(lag) - 1;
    for (let i = 0; i < lim; i++) s += o[i] * at(i + lag);
    return s / Math.max(1, lim);
  };
  const ac0 = ac(0.0001) || 1;
  let best = 0, bestScore = -1, sum = 0, count = 0;
  for (let bpm = 60; bpm <= 200; bpm += 0.5) {
    const lag = 60 / bpm / frameDur;
    let s = ac(lag) + 0.5 * ac(2 * lag) + 0.25 * ac(4 * lag);
    const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 120) / 0.9, 2));
    s *= prior;
    sum += s; count++;
    if (s > bestScore) { bestScore = s; best = bpm; }
  }
  const confidence = Math.max(0, Math.min(1, (bestScore / (sum / count) - 1) / 6));
  void ac0;
  return { bpm: best, confidence };
}

/* ---------- Étape 3-4 : candidats et scoring ---------- */

function pickPoints(flux, nFrames, maxPoints) {
  const lo = W, hi = nFrames - W;
  if (hi <= lo) return [];
  let mean = 0, cnt = 0;
  for (let i = lo; i < hi; i++) { mean += flux[i]; cnt++; }
  mean /= cnt;
  const peaks = [];
  for (let i = lo; i < hi; i++) {
    const v = flux[i];
    if (v <= mean) continue;
    let isMax = true;
    for (let k = 1; k <= 2 && isMax; k++) if (flux[i - k] > v || flux[i + k] >= v) isMax = false;
    if (isMax) peaks.push(i);
  }
  peaks.sort((a, b) => flux[b] - flux[a]);
  const chosen = peaks.slice(0, maxPoints);
  const taken = new Set(chosen);
  // musique douce (peu d'attaques) : compléter avec une grille régulière
  if (chosen.length < 250) {
    for (let i = lo; i < hi && chosen.length < 400; i += 4) {
      let near = false;
      for (let k = -2; k <= 2; k++) if (taken.has(i + k)) near = true;
      if (!near) { chosen.push(i); taken.add(i); }
    }
  }
  return chosen.sort((a, b) => a - b);
}

function windowVectors(feat, db, points) {
  const M = points.length, len = W * D;
  const after = new Float32Array(M * len), before = new Float32Array(M * len);
  const dbAfter = new Float32Array(M), dbBefore = new Float32Array(M);
  for (let m = 0; m < M; m++) {
    const i = points[m];
    after.set(feat.subarray(i * D, (i + W) * D), m * len);
    before.set(feat.subarray((i - W) * D, i * D), m * len);
    for (const v of [after, before]) {
      let n = 0;
      for (let k = 0; k < len; k++) n += v[m * len + k] * v[m * len + k];
      n = Math.sqrt(n);
      if (n > 1e-6) for (let k = 0; k < len; k++) v[m * len + k] /= n;
    }
    let a = 0, b = 0;
    for (let k = 0; k < W; k++) { a += db[i + k]; b += db[i - W + k]; }
    dbAfter[m] = a / W; dbBefore[m] = b / W;
  }
  return { after, before, dbAfter, dbBefore, len };
}

/* ---------- Étape 5 : affinage à l'échantillon ---------- */

function snapOnset(x, centre, radius) {
  const B = 256, step = 32;
  let best = centre, bestRise = -Infinity;
  for (let q = Math.max(B, centre - radius); q <= Math.min(x.length - B, centre + radius); q += step) {
    let ep = 0, en = 0;
    for (let k = 0; k < B; k++) { ep += x[q - B + k] * x[q - B + k]; en += x[q + k] * x[q + k]; }
    if (en - ep > bestRise) { bestRise = en - ep; best = q; }
  }
  return best;
}

function ncc(x, a, b, len) {
  let ab = 0, aa = 0, bb = 0;
  for (let i = 0; i < len; i++) { const p = x[a + i], q = x[b + i]; ab += p * q; aa += p * p; bb += q * q; }
  const d = Math.sqrt(aa * bb);
  return d > 1e-9 ? ab / d : 0;
}

/** Retourne { s, e, seam } : début/fin en échantillons, seam = corrélation de la jonction (−1..1). */
function refine(x, sr, factor, fs, fe) {
  const centreS = (fs * HOP + N / 2) * factor;
  const centreE = (fe * HOP + N / 2) * factor;
  const s = snapOnset(x, Math.round(centreS), Math.round(N * 0.75 * factor));
  const guess = Math.round(centreE + (s - centreS));
  const range = Math.round(HOP * 1.5 * factor);
  const L = Math.round(0.04 * sr);
  const Lb = Math.min(L, s);
  let bestE = guess, bestScore = -Infinity, bestSeam = 0;
  for (let e = guess - range; e <= guess + range; e++) {
    if (e + L > x.length || e - Lb < 0) continue;
    const after = ncc(x, s, e, L);
    const before = Lb > 64 ? ncc(x, s - Lb, e - Lb, Lb) : after;
    const sc = 0.65 * after + 0.35 * before;
    if (sc > bestScore) { bestScore = sc; bestE = e; bestSeam = sc; }
  }
  return { s, e: bestE, seam: bestSeam };
}

/* ---------- Programme principal ---------- */

/**
 * @param {Float32Array} mono  signal mono à pleine fréquence
 * @param {number} sr
 * @param {{minLoop?:number,maxResults?:number,maxPoints?:number}} [options]
 * @param {(fraction:number,label:string)=>void} [progress]
 */
export function detectLoops(mono, sr, options = {}, progress = () => {}) {
  const opt = { ...DEFAULTS, ...options };
  const duration = mono.length / sr;
  const minLoop = Math.min(opt.minLoop, duration / 4);

  progress(0, 'Préparation du signal…');
  const factor = Math.max(1, Math.round(sr / TARGET_SR));
  const d = decimate(mono, factor);
  const dsr = sr / factor;
  const frameSec = HOP / dsr;

  const { feat, db, flux, nFrames } = extractFeatures(d, dsr, (f) => progress(0.05 + f * 0.4, 'Analyse spectrale…'));
  if (nFrames < 2 * W + 8) return { candidates: [], bpm: 0, bpmConfidence: 0, duration };

  progress(0.46, 'Estimation du tempo…');
  const tempo = estimateTempo(flux, dsr);
  const beat = tempo.bpm ? 60 / tempo.bpm : 0;

  progress(0.5, 'Recherche des points candidats…');
  const points = pickPoints(flux, nFrames, opt.maxPoints);
  const M = points.length;
  const { after, before, dbAfter, dbBefore, len } = windowVectors(feat, db, points);
  // force d'attaque de référence (95e centile), pour favoriser les temps forts
  const sortedFlux = Array.from(points, (p) => flux[p]).sort((x, y) => x - y);
  const fluxRef = sortedFlux[Math.floor(sortedFlux.length * 0.95)] || 1;

  // paires
  let kept = [];
  const minFrames = Math.ceil(minLoop / frameSec);
  const push = (c) => {
    kept.push(c);
    if (kept.length > 6000) { kept.sort((p, q) => q.score - p.score); kept.length = 600; }
  };
  for (let a = 0; a < M; a++) {
    const ia = a * len;
    for (let b = a + 1; b < M; b++) {
      const gap = points[b] - points[a];
      if (gap < minFrames) continue;
      const ib = b * len;
      let sa = 0, sb = 0;
      for (let k = 0; k < len; k++) { sa += after[ia + k] * after[ib + k]; sb += before[ia + k] * before[ib + k]; }
      const loud = Math.min(1, (Math.abs(dbAfter[a] - dbAfter[b]) + Math.abs(dbBefore[a] - dbBefore[b])) / 20);
      const loopSec = gap * frameSec;
      const punch = Math.min(1, (flux[points[a]] + flux[points[b]]) / (2 * fluxRef));
      let score = 0.65 * sa + 0.35 * sb - 0.25 * loud + 0.03 * Math.min(1, loopSec / (0.5 * duration)) + 0.05 * punch;
      if (beat) {
        const beats = loopSec / beat;
        const frac = Math.abs(beats - Math.round(beats));
        score += 0.03 * Math.max(0, 1 - 4 * frac) * tempo.confidence;
      }
      if (score > 0.6) push({ a: points[a], b: points[b], score, sa, sb });
    }
    if ((a & 15) === 0) progress(0.5 + (0.4 * a) / M, 'Comparaison des passages…');
  }
  kept.sort((p, q) => q.score - p.score);

  // suppression des quasi-doublons
  const distinct = (list, limit) => {
    const out = [];
    for (const c of list) {
      if (out.every((o) => Math.abs(o.sSec - c.sSec) > 1 || Math.abs(o.eSec - c.eSec) > 1)) out.push(c);
      if (out.length >= limit) break;
    }
    return out;
  };
  const pre = distinct(kept.map((c) => ({ ...c, sSec: c.a * frameSec, eSec: c.b * frameSec })), 40);

  // affinage
  const refined = pre.map((c, idx) => {
    progress(0.9 + (0.09 * idx) / pre.length, 'Affinage à l’échantillon…');
    const r = refine(mono, sr, factor, c.a, c.b);
    const seam = Math.max(0, r.seam);
    return {
      start: r.s / sr, end: r.e / sr, startSample: r.s, endSample: r.e,
      similarity: c.score, seam,
      score: 0.75 * c.score + 0.25 * seam, // peut dépasser 1 : sert au classement, l'affichage plafonne
      sSec: r.s / sr, eSec: r.e / sr,
    };
  }).filter((c) => c.end - c.start >= minLoop * 0.8);

  // à score égal, préférer le début le plus tôt (garde plus de musique avant la boucle)
  for (const c of refined) c.score += 0.03 * (1 - c.start / duration);
  refined.sort((p, q) => q.score - p.score);
  // une seule proposition par durée de boucle : un même motif décalé de quelques secondes
  // donne exactement le même résultat à l'oreille
  const family = [];
  for (const c of refined) {
    if (family.every((o) => Math.abs(o.end - o.start - (c.end - c.start)) > 0.15)) family.push(c);
    if (family.length >= opt.maxResults) break;
  }
  const candidates = family.map(({ sSec, eSec, ...c }) => c);
  progress(1, 'Terminé');
  return { candidates, bpm: tempo.bpm, bpmConfidence: tempo.confidence, duration };
}
