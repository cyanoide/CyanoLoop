// Encodage MP3 (module pur, utilisable dans un Worker ou sous Node).
import { Mp3Encoder } from './vendor/lamejs.js';
import { resample } from './audio.js';

export const MP3_RATES = [8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000];
export const MP3_BITRATES = [96, 128, 160, 192, 256, 320];

const toInt16 = (f, a, b) => {
  const out = new Int16Array(b - a);
  for (let i = a; i < b; i++) {
    const x = Math.max(-1, Math.min(1, f[i]));
    out[i - a] = x < 0 ? x * 0x8000 : x * 0x7fff;
  }
  return out;
};

/**
 * @param {Float32Array[]} channels  1 ou 2 canaux (au-delà de 2, seuls les 2 premiers sont gardés)
 * @param {number} sampleRate
 * @param {number} kbps
 * @param {(fraction:number)=>void} [progress]
 * @returns {{ data: Uint8Array, sampleRate: number }}
 */
export function encodeMp3(channels, sampleRate, kbps, progress = () => {}) {
  if (!MP3_BITRATES.includes(kbps)) throw new Error(`Débit MP3 non pris en charge : ${kbps} kbps`);
  let chans = channels.slice(0, 2);
  let rate = sampleRate;
  if (!MP3_RATES.includes(rate)) { rate = 48000; chans = resample(chans, sampleRate, rate); }

  const enc = new Mp3Encoder(chans.length, rate, kbps);
  const total = chans[0].length;
  const BLOCK = 1152 * 16;
  const parts = [];
  let size = 0;
  for (let i = 0; i < total; i += BLOCK) {
    const end = Math.min(total, i + BLOCK);
    const buf = chans.length === 2
      ? enc.encodeBuffer(toInt16(chans[0], i, end), toInt16(chans[1], i, end))
      : enc.encodeBuffer(toInt16(chans[0], i, end));
    if (buf.length) { parts.push(buf); size += buf.length; }
    if (((i / BLOCK) & 31) === 0) progress(i / total);
  }
  const tail = enc.flush();
  if (tail.length) { parts.push(tail); size += tail.length; }

  const data = new Uint8Array(size);
  let o = 0;
  for (const p of parts) { data.set(p, o); o += p.length; }
  progress(1);
  return { data, sampleRate: rate };
}
