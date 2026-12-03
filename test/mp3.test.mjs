import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeMp3 } from '../js/mp3.js';
import { resample } from '../js/audio.js';

const sine = (sr, sec, f = 440) => Float32Array.from({ length: Math.round(sr * sec) }, (_, i) => 0.5 * Math.sin((2 * Math.PI * f * i) / sr));

// Compte les trames MPEG par leur mot de synchronisation (0xFFEx).
function countFrames(d) {
  let n = 0;
  for (let i = 0; i + 1 < d.length; i++) if (d[i] === 0xff && (d[i + 1] & 0xe0) === 0xe0) n++;
  return n;
}

test('MP3 stéréo 44,1 kHz : taille cohérente avec le débit et trames valides', () => {
  const x = sine(44100, 4);
  const { data, sampleRate } = encodeMp3([x, x], 44100, 192);
  assert.equal(sampleRate, 44100);
  const expected = (192 * 1000 * 4) / 8;
  assert.ok(Math.abs(data.length - expected) / expected < 0.08, `taille ${data.length} vs ~${expected}`);
  assert.ok(countFrames(data) > 4 * 38 - 5, 'environ 38 trames par seconde');
  assert.equal(data[0], 0xff);
});

test('MP3 mono', () => {
  const { data } = encodeMp3([sine(44100, 2)], 44100, 128);
  assert.ok(data.length > 20000 && data.length < 40000);
});

test('taux inhabituel (96 kHz) : rééchantillonné en 48 kHz', () => {
  const x = sine(96000, 1);
  const { sampleRate, data } = encodeMp3([x], 96000, 128);
  assert.equal(sampleRate, 48000);
  assert.ok(data.length > 10000);
});

test('débit invalide refusé', () => {
  assert.throws(() => encodeMp3([sine(44100, 1)], 44100, 123));
});

test('resample: durée conservée', () => {
  const out = resample([sine(96000, 1)], 96000, 48000);
  assert.equal(out[0].length, 48000);
});
