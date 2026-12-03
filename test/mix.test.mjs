import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultMixer, effectiveGains, mixStems, PRESETS, STEMS } from '../js/split/mix.js';

const stems = () => Object.fromEntries(STEMS.map((s, i) => [s.id, [Float32Array.from([i + 1, i + 1]), Float32Array.from([-(i + 1), -(i + 1)])]]));

test('gains par défaut : tout audible à 1', () => {
  assert.deepEqual(effectiveGains(defaultMixer()), { vocals: 1, drums: 1, bass: 1, other: 1 });
});

test('mute coupe un stem, le volume est respecté', () => {
  const m = defaultMixer();
  m.vocals.mute = true; m.bass.vol = 0.5;
  assert.deepEqual(effectiveGains(m), { vocals: 0, drums: 1, bass: 0.5, other: 1 });
});

test('solo : seuls les stems solo restent, même si un autre est mute', () => {
  const m = defaultMixer();
  m.drums.solo = true; m.bass.solo = true; m.bass.mute = true;
  assert.deepEqual(effectiveGains(m), { vocals: 0, drums: 1, bass: 1, other: 0 });
});

test('mixStems : somme pondérée, stems à 0 ignorés', () => {
  const [L, R] = mixStems(stems(), { vocals: 1, drums: 0, bass: 2, other: 0 });
  // vocals=1, bass=3 → 1*1 + 3*2 = 7
  assert.equal(L[0], 7);
  assert.equal(R[0], -7);
});

test('mix sans voix = somme des autres', () => {
  const [L] = mixStems(stems(), effectiveGains(PRESETS.novocals()));
  assert.equal(L[0], 2 + 3 + 4);
});

test('preset voix seule', () => {
  const g = effectiveGains(PRESETS.vocals());
  assert.deepEqual(g, { vocals: 1, drums: 0, bass: 0, other: 0 });
});
