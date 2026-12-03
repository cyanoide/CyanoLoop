// Rendu de la boucle + encodage, hors du thread principal.
import { renderLoop, encodeWav } from './audio.js';
import { encodeMp3 } from './mp3.js';

self.onmessage = (e) => {
  const { channels, sampleRate, settings, format, kbps } = e.data;
  try {
    self.postMessage({ type: 'progress', fraction: 0, label: 'Assemblage de la boucle…' });
    const out = renderLoop(channels, sampleRate, settings);
    let data, rate = sampleRate, mime;
    if (format === 'mp3') {
      const r = encodeMp3(out.channels, sampleRate, kbps, (f) =>
        self.postMessage({ type: 'progress', fraction: 0.1 + 0.9 * f, label: 'Encodage MP3…' }));
      data = r.data; rate = r.sampleRate; mime = 'audio/mpeg';
    } else {
      self.postMessage({ type: 'progress', fraction: 0.5, label: 'Écriture du WAV…' });
      data = encodeWav(out.channels, sampleRate); mime = 'audio/wav';
    }
    self.postMessage({ type: 'result', data, mime, sampleRate: rate }, [data.buffer]);
  } catch (err) {
    self.postMessage({ type: 'error', message: err?.message || String(err) });
  }
};
