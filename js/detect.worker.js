import { detectLoops } from './detect.js';

self.onmessage = (e) => {
  const { mono, sampleRate, options } = e.data;
  try {
    const result = detectLoops(mono, sampleRate, options, (fraction, label) =>
      self.postMessage({ type: 'progress', fraction, label }));
    self.postMessage({ type: 'result', result });
  } catch (err) {
    self.postMessage({ type: 'error', message: err?.message || String(err) });
  }
};
