// Amélioration progressive : vraie réfraction du fond derrière les panneaux et boutons.
// `backdrop-filter: url(#svg)` n'est rendu que par Chromium : ailleurs, on garde le flou CSS de style.css.
import { createGlass, engine } from './vendor/liquid-glass.js';

const PANEL = { refraction: 22, bezel: 0.3, curvature: 4, chroma: 0.1, blur: 3, specular: 0.6, specularWidth: 2 };
const BUTTON = { refraction: 14, bezel: 0.85, curvature: 3, chroma: 0.12, blur: 1.5, specular: 0.7, specularWidth: 1.5 };
const FALLBACK = 'blur(14px) saturate(140%)';

export function initGlass() {
  if (engine !== 'blink') return;
  if (matchMedia('(prefers-reduced-transparency: reduce)').matches) return;
  const apply = (selector, optics) => {
    for (const el of document.querySelectorAll(selector)) {
      if (el.dataset.glass) continue;
      // un panneau en verre est une « racine de fond » : un verre imbriqué n'y voit que le panneau, pas la page
      if (optics === BUTTON && el.parentElement.closest('.split, fieldset')) continue;
      el.dataset.glass = '1';
      const r = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 16;
      createGlass(el, { ...optics, mode: 'backdrop', fit: true, radius: Math.min(r, 40), fallback: FALLBACK });
    }
  };
  apply('.drop, .split, fieldset', PANEL);
  apply('button:not(.ghost):not(.link):not(.tab), a.button', BUTTON);
}
