import test from 'node:test';
import assert from 'node:assert/strict';
import { renderLoop, encodeWav, findZeroCrossing, effectiveCrossfade, buildPeaks } from '../js/audio.js';

const SR = 1000;
const ramp = (n) => Float32Array.from({ length: n }, (_, i) => i / n);

test('longueur = original + (n-1) × boucle', () => {
  const ch = [ramp(1000)];
  const { channels } = renderLoop(ch, SR, { start: 200, end: 600, repeats: 4, crossfade: 0, fadeIn: 0, fadeOut: 0 });
  assert.equal(channels[0].length, 1000 + 3 * 400);
});

test('sans crossfade: contenu exactement intro + boucles + outro', () => {
  const src = ramp(1000);
  const { channels } = renderLoop([src], SR, { start: 200, end: 600, repeats: 3, crossfade: 0, fadeIn: 0, fadeOut: 0 });
  const out = channels[0];
  assert.equal(out[599], src[599]);
  assert.equal(out[600], src[200]);          // 1er saut fin → début
  assert.equal(out[1000], src[200]);         // 2e saut
  assert.equal(out[1400], src[600]);         // outro
  assert.equal(out[out.length - 1], src[999]);
});

test('crossfade: pas de raccourcissement, jonction continue', () => {
  const src = Float32Array.from({ length: 1000 }, () => 0.5); // signal constant
  const { channels, crossfadeSamples } = renderLoop([src], SR, { start: 200, end: 600, repeats: 3, crossfade: 0.05, fadeIn: 0, fadeOut: 0 });
  assert.equal(crossfadeSamples, 50);
  assert.equal(channels[0].length, 1000 + 2 * 400);
  // equal-power sur signal corrélé: reste borné (≤ √2 × 0.5)
  for (const x of channels[0]) assert.ok(x <= 0.5 * Math.SQRT2 + 1e-6);
});

test('crossfade limité par ce qui reste après la fin et par la boucle', () => {
  assert.equal(effectiveCrossfade(1000, 200, 950, 1, SR, 3), 50);   // 50 échantillons après la fin
  assert.equal(effectiveCrossfade(1000, 200, 300, 1, SR, 3), 50);   // moitié de la boucle (100/2)
  assert.equal(effectiveCrossfade(1000, 200, 600, 1, SR, 1), 0);    // une seule lecture
});

test('fondus', () => {
  const src = Float32Array.from({ length: 1000 }, () => 1);
  const { channels } = renderLoop([src], SR, { start: 0, end: 500, repeats: 1, crossfade: 0, fadeIn: 0.1, fadeOut: 0.2 });
  assert.equal(channels[0][0], 0);
  assert.ok(Math.abs(channels[0][50] - 0.5) < 1e-6);
  assert.equal(channels[0][999], 0);
  assert.equal(channels[0][500], 1);
});

test('début ≥ fin refusé', () => {
  assert.throws(() => renderLoop([ramp(100)], SR, { start: 50, end: 50, repeats: 2, crossfade: 0, fadeIn: 0, fadeOut: 0 }));
});

test('WAV: en-tête et taille', () => {
  const wav = encodeWav([ramp(100), ramp(100)], 44100);
  const v = new DataView(wav.buffer);
  assert.equal(String.fromCharCode(...wav.slice(0, 4)), 'RIFF');
  assert.equal(v.getUint16(22, true), 2);
  assert.equal(v.getUint32(24, true), 44100);
  assert.equal(wav.length, 44 + 100 * 2 * 2);
  assert.equal(v.getUint32(40, true), 400);
});

test('passage par zéro montant', () => {
  const sig = Float32Array.from({ length: 200 }, (_, i) => Math.sin((i / 50) * 2 * Math.PI));
  const z = findZeroCrossing([sig], 47, 30);
  assert.ok(sig[z - 1] <= 0 && sig[z] > 0);
  assert.equal(z, 51); // premier échantillon strictement positif après le zéro à 50
});

test('peaks min/max', () => {
  const p = buildPeaks([Float32Array.from([0, 1, -1, 0.5])], 2);
  assert.deepEqual([...p.max], [1, 0.5]);
  assert.deepEqual([...p.min], [0, -1]);
});
