// Le fond (Traits, Traits 2) respire légèrement avec la musique : graves surtout, un peu de l'énergie globale.
// Seule l'opacité des calques de traits est modifiée (pas de mise à l'échelle, pas de groupe d'opacité englobant) :
// c'est le réglage le moins coûteux pour un calque masqué.
export function createPulse(analyser) {
  const data = new Uint8Array(analyser.frequencyBinCount);
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  let raf = 0, running = false, level = 0, peak = 0.15;
  const mean = (a, b) => { let s = 0; for (let i = a; i < b; i++) s += data[i]; return s / (b - a) / 255; };

  const layers = () => document.querySelectorAll('#bg b, #bg .rings svg');
  function apply(reset) {
    const v = reset ? '' : (0.78 + 0.22 * level).toFixed(3);
    for (const el of layers()) el.style.opacity = v;
  }

  function frame() {
    raf = 0;
    let target = 0;
    if (running && !document.hidden && !reduce.matches && !document.documentElement.classList.contains('slow')) {
      analyser.getByteFrequencyData(data);
      const raw = 0.65 * mean(0, 4) + 0.35 * mean(0, 64);
      peak = Math.max(raw, peak * 0.995, 0.12); // s'adapte au volume du morceau : un morceau doux pulse aussi
      target = Math.min(1, raw / peak);
    }
    level += (target - level) * (target > level ? 0.55 : 0.1); // attaque rapide, retombée douce
    apply();
    if (running || level > 0.01) raf = requestAnimationFrame(frame);
    else { level = 0; apply(true); }
  }

  return {
    start() { running = true; if (!raf) raf = requestAnimationFrame(frame); },
    stop() { running = false; if (!raf) raf = requestAnimationFrame(frame); },
  };
}
