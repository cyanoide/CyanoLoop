import test from 'node:test';
import assert from 'node:assert/strict';
import { DemucsProcessor, CONSTANTS } from '../js/split/demucs/index.js';

// Faux ONNX Runtime + faux modèle : on teste la découpe en segments et le recollage, pas l'IA.
class Tensor {
  constructor(type, data, dims) { this.type = type; this.data = data; this.dims = dims; }
}
const T = CONSTANTS.TRAINING_SAMPLES;
const fakeSession = {
  inputNames: ['mix', 'spec'],
  outputNames: ['freq', 'time'],
  async run() {
    // sortie « temps » : chaque stem a une valeur constante (t+1)/10 ; sortie « fréquence » : zéros
    const time = new Float32Array(4 * 2 * T);
    for (let t = 0; t < 4; t++) time.fill((t + 1) / 10, t * 2 * T, (t + 1) * 2 * T);
    return {
      time: new Tensor('float32', time, [1, 4, 2, T]),
      freq: new Tensor('float32', new Float32Array(4 * 4 * CONSTANTS.MODEL_SPEC_BINS * CONSTANTS.MODEL_SPEC_FRAMES), [1, 4, 4, CONSTANTS.MODEL_SPEC_BINS, CONSTANTS.MODEL_SPEC_FRAMES]),
    };
  },
};

async function separate(seconds) {
  const events = [];
  const p = new DemucsProcessor({ ort: { Tensor }, onProgress: (e) => events.push(e) });
  p.session = fakeSession;
  const n = Math.round(seconds * CONSTANTS.SAMPLE_RATE);
  const out = await p.separate(new Float32Array(n), new Float32Array(n));
  return { out, events, n };
}

test('progression : dernier segment = total, fraction = 1 (clip de 12 s avec court reliquat)', async () => {
  const { events } = await separate(12); // cas qui affichait « segment 3/2 »
  const last = events.at(-1);
  assert.equal(last.currentSegment, last.totalSegments);
  assert.equal(last.progress, 1);
  assert.ok(events.every((e) => e.progress <= 1 && e.currentSegment <= e.totalSegments));
});

test('quatre stems de la bonne longueur, recollés sans trou', async () => {
  const { out, n } = await separate(16);
  for (const id of ['drums', 'bass', 'other', 'vocals']) {
    assert.equal(out[id].left.length, n);
    assert.equal(out[id].right.length, n);
  }
  // valeur constante par stem : le recollage pondéré doit la restituer partout (aux bords près)
  const mid = Math.floor(n / 2);
  assert.ok(Math.abs(out.drums.left[mid] - 0.1) < 1e-3, `drums ${out.drums.left[mid]}`);
  assert.ok(Math.abs(out.vocals.left[mid] - 0.4) < 1e-3, `vocals ${out.vocals.left[mid]}`);
});
