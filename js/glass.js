// Option « Réfraction du verre » : vraie déformation du fond derrière les grands panneaux.
// `backdrop-filter: url(#svg)` n'est rendu que par Chromium. C'est le réglage le plus coûteux de l'appli
// (le fond doit être re-filtré à chaque image tant qu'il bouge) : il est donc désactivé par défaut.
import { createGlass, engine } from './vendor/liquid-glass.js';

const PANEL = { refraction: 22, bezel: 0.3, curvature: 4, chroma: 0.1, blur: 3, specular: 0.6, specularWidth: 2 };
const FALLBACK = 'blur(12px) saturate(130%)';
const active = new Map(); // élément -> verre

export const supported = engine === 'blink';

export function enableGlass() {
  if (!supported) return;
  for (const el of document.querySelectorAll('.drop, .split, fieldset')) {
    if (active.has(el)) continue;
    const r = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 16;
    active.set(el, createGlass(el, { ...PANEL, mode: 'backdrop', fit: true, radius: Math.min(r, 40), fallback: FALLBACK }));
  }
}

export function disableGlass() {
  for (const [el, g] of active) { g.destroy(); el.style.backdropFilter = ''; el.style.webkitBackdropFilter = ''; }
  active.clear();
}
