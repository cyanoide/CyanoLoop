import test from 'node:test';
import assert from 'node:assert/strict';
import { detectLoops } from '../js/detect.js';

const SR = 44100;

// Morceau synthétique : intro (3 s) + corps de 8 s répété 3 fois + outro (2 s).
// Corps : 4 accords de 2 s, grosse caisse toutes les 0,5 s (120 BPM), arpège en croches.
function note(buf, t0, dur, freq, amp, decay) {
  const i0 = Math.round(t0 * SR), n = Math.round(dur * SR);
  for (let i = 0; i < n && i0 + i < buf.length; i++) {
    const t = i / SR;
    buf[i0 + i] += amp * Math.sin(2 * Math.PI * freq * t) * Math.exp(-t * decay) * Math.min(1, t * 400);
  }
}
function body(buf, t0) {
  const chords = [[220, 277.18, 329.63], [174.61, 220, 261.63], [196, 246.94, 293.66], [164.81, 207.65, 246.94]];
  chords.forEach((ch, c) => {
    const ct = t0 + c * 2;
    ch.forEach((f) => note(buf, ct, 2, f, 0.12, 0.6));
    for (let k = 0; k < 8; k++) note(buf, ct + k * 0.25, 0.25, ch[k % 3] * 2, 0.15, 14);
    for (let k = 0; k < 4; k++) note(buf, ct + k * 0.5, 0.4, 55, 0.5, 9);
  });
}
function makeTrack() {
  const buf = new Float32Array(Math.round(SR * 29));
  for (let k = 0; k < 6; k++) note(buf, k * 0.5, 0.6, 130.81 * (1 + k * 0.25), 0.2, 3); // intro différente
  for (let r = 0; r < 3; r++) body(buf, 3 + r * 8);
  note(buf, 27, 2, 98, 0.3, 2); note(buf, 27, 2, 147, 0.2, 2);                          // outro différente
  return buf;
}

test('retrouve une boucle de 8 s (ou multiple) à l’échantillon près', () => {
  const track = makeTrack();
  const r = detectLoops(track, SR, { minLoop: 4 });
  assert.ok(r.candidates.length > 0, 'au moins un candidat');
  const top = r.candidates[0];
  const bar = 8 * SR;
  const len = top.endSample - top.startSample;
  const off = Math.abs(len - Math.round(len / bar) * bar);
  assert.ok(off <= 3, `longueur multiple de 8 s à ±3 échantillons (écart ${off})`);
  assert.ok(top.score > 0.8, `score élevé (${top.score.toFixed(2)})`);
  // le corps est périodique : n'importe quelle attaque donne un raccord parfait, mais on veut un changement d'accord (toutes les 2 s)
  const phase = ((top.start - 3) % 2 + 2) % 2;
  assert.ok(Math.min(phase, 2 - phase) < 0.05, `début sur un changement d’accord (phase ${phase.toFixed(3)} s)`);
  assert.ok(top.seam > 0.99, `raccord quasi parfait (${top.seam.toFixed(3)})`);
});

test('tempo ≈ 120 BPM (ou sa moitié)', () => {
  const r = detectLoops(makeTrack(), SR);
  const near = (x, t) => Math.abs(x - t) < 3;
  assert.ok(near(r.bpm, 120) || near(r.bpm, 60), `bpm = ${r.bpm}`);
});

test('signal très court : aucun candidat, pas d’erreur', () => {
  const r = detectLoops(new Float32Array(SR), SR);
  assert.deepEqual(r.candidates, []);
});

test('silence : aucun plantage', () => {
  const r = detectLoops(new Float32Array(SR * 20), SR);
  assert.ok(Array.isArray(r.candidates));
});
