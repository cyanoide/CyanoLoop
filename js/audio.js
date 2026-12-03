// Fonctions audio pures (sans DOM), testables sous Node.

/**
 * Crossfade réellement applicable (en échantillons).
 * Il utilise la suite naturelle du morceau après le point de fin, donc il est
 * limité par ce qui reste après `end` et par la moitié de la boucle.
 */
export function effectiveCrossfade(length, start, end, crossfadeSec, sampleRate, repeats) {
  if (repeats < 2) return 0;
  const wanted = Math.round(crossfadeSec * sampleRate);
  return Math.max(0, Math.min(wanted, length - end, Math.floor((end - start) / 2)));
}

/**
 * Construit le morceau final :
 *   [0, end)  puis (repeats-1) fois [start, end)  puis [end, fin)
 * Chaque jonction fin→début est un crossfade « equal-power » entre la suite
 * naturelle (audio après `end`) et le début de la boucle. La boucle ne raccourcit
 * donc pas et l'intro et l'outro sont raccordées sans coupure.
 *
 * @param {Float32Array[]} channels
 * @param {number} sampleRate
 * @param {{start:number,end:number,repeats:number,crossfade:number,fadeIn:number,fadeOut:number}} o
 *   start/end en échantillons, crossfade/fadeIn/fadeOut en secondes
 */
export function renderLoop(channels, sampleRate, o) {
  const len = channels[0].length;
  const s = Math.max(0, Math.round(o.start));
  const e = Math.min(len, Math.round(o.end));
  const n = Math.max(1, Math.round(o.repeats));
  if (!(s < e)) throw new Error('Le début doit précéder la fin.');
  const loopLen = e - s;
  const c = effectiveCrossfade(len, s, e, o.crossfade, sampleRate, n);
  const total = len + (n - 1) * loopLen;

  const out = channels.map((src) => {
    const dst = new Float32Array(total);
    dst.set(src.subarray(0, e), 0);
    let w = e;
    for (let k = 1; k < n; k++) {
      for (let i = 0; i < c; i++) {
        const t = ((i + 0.5) / c) * (Math.PI / 2);
        dst[w + i] = src[e + i] * Math.cos(t) + src[s + i] * Math.sin(t);
      }
      dst.set(src.subarray(s + c, e), w + c);
      w += loopLen;
    }
    dst.set(src.subarray(e, len), w);
    return dst;
  });

  const fi = Math.min(total, Math.round(o.fadeIn * sampleRate));
  const fo = Math.min(total, Math.round(o.fadeOut * sampleRate));
  for (const ch of out) {
    for (let i = 0; i < fi; i++) ch[i] *= i / fi;
    for (let i = 0; i < fo; i++) ch[total - 1 - i] *= i / fo;
  }
  return { channels: out, crossfadeSamples: c };
}

/** WAV PCM 16 bits entrelacé. Retourne un Uint8Array. */
export function encodeWav(channels, sampleRate) {
  const nch = channels.length;
  const frames = channels[0].length;
  const dataBytes = frames * nch * 2;
  if (dataBytes + 44 > 0xffffffff) throw new Error('Fichier trop long pour un WAV (4 Go).');
  const buf = new ArrayBuffer(44 + dataBytes);
  const v = new DataView(buf);
  const str = (off, s) => { for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + dataBytes, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true);
  v.setUint16(22, nch, true); v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * nch * 2, true); v.setUint16(32, nch * 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, dataBytes, true);
  let p = 44;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < nch; c++) {
      const x = Math.max(-1, Math.min(1, channels[c][i]));
      v.setInt16(p, x < 0 ? x * 0x8000 : x * 0x7fff, true);
      p += 2;
    }
  }
  return new Uint8Array(buf);
}

/** Rééchantillonnage linéaire (suffisant pour ramener un taux inhabituel vers 44,1/48 kHz). */
export function resample(channels, fromRate, toRate) {
  if (fromRate === toRate) return channels;
  const n = Math.floor((channels[0].length * toRate) / fromRate);
  const ratio = fromRate / toRate;
  return channels.map((src) => {
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const p = i * ratio, j = Math.floor(p), f = p - j;
      out[i] = src[j] * (1 - f) + (src[j + 1] ?? src[j]) * f;
    }
    return out;
  });
}

/** Passage par zéro montant le plus proche de `index` (dans ±radius), sinon `index`. */
export function findZeroCrossing(channels, index, radius) {
  const len = channels[0].length;
  const mono = (i) => { let a = 0; for (const ch of channels) a += ch[i]; return a / channels.length; };
  for (let d = 0; d <= radius; d++) {
    for (const i of d === 0 ? [index] : [index - d, index + d]) {
      if (i > 0 && i < len && mono(i - 1) <= 0 && mono(i) > 0) return i;
    }
  }
  return index;
}

/** Pyramide min/max par blocs, pour dessiner la forme d'onde rapidement. */
export function buildPeaks(channels, block) {
  const len = channels[0].length;
  const n = Math.ceil(len / block);
  const min = new Float32Array(n);
  const max = new Float32Array(n);
  for (let b = 0; b < n; b++) {
    let lo = 1, hi = -1;
    const a = b * block, z = Math.min(len, a + block);
    for (const ch of channels) {
      for (let i = a; i < z; i++) { const x = ch[i]; if (x < lo) lo = x; if (x > hi) hi = x; }
    }
    min[b] = lo; max[b] = hi;
  }
  return { min, max, block };
}

export function formatTime(t) {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(3).padStart(6, '0')}`;
}
