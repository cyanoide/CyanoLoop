// Lisibilité du verre : le fond bouge, donc le contraste texte / fond aussi.
// On estime la couleur du fond derrière chaque surface (halos animés + couleur de base), on y ajoute la teinte
// du verre, puis on règle un « voile » (--veil, couleur du thème) juste assez opaque pour tenir un contraste WCAG de 4,5:1
// avec le texte secondaire (le moins contrasté). Le verre reste transparent là où il n'y a pas de problème.
const SELECTOR = '.drop, fieldset, .split, .stem, .candidates li, button:not(.ghost):not(.link):not(.tab), .button, .error';
const TARGET = 4.5;
const MAX_VEIL = 0.82;

const num = (s) => parseFloat(s);
function color(str, fallback) {
  const m = String(str).match(/-?\d*\.?\d+/g);
  if (!m || m.length < 3) return fallback;
  const [r, g, b, a = 1] = m.map(Number);
  if (/#/.test(str)) return fallback;
  return [r, g, b, a];
}
function hex(str, fallback) {
  const m = String(str).trim().match(/^#([0-9a-f]{6})$/i);
  if (!m) return color(str, fallback);
  const n = parseInt(m[1], 16);
  return [n >> 16, (n >> 8) & 255, n & 255, 1];
}
const over = (top, bottom) => { // top = [r,g,b,a] au-dessus de bottom (opaque)
  const a = top[3];
  return [top[0] * a + bottom[0] * (1 - a), top[1] * a + bottom[1] * (1 - a), top[2] * a + bottom[2] * (1 - a)];
};
const lum = ([r, g, b]) => {
  const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
const contrast = (a, b) => { const l1 = lum(a), l2 = lum(b); return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05); };

function theme() {
  const root = getComputedStyle(document.documentElement);
  const v = (n) => root.getPropertyValue(n).trim();
  return {
    bg: hex(v('--bg'), [232, 234, 239, 1]).slice(0, 3),
    text: hex(v('--muted'), [93, 101, 120, 1]).slice(0, 3), // le texte le moins contrasté
    panel: color(v('--panel'), [255, 255, 255, 0.3]),
    orbs: [v('--orb-1'), v('--orb-2'), v('--orb-3'), v('--orb-4')].map((c) => color(c, [0, 0, 0, 0])),
  };
}

function orbState() {
  const s = getComputedStyle(document.body, '::before');
  const p = (n, d) => { const x = s.getPropertyValue(n).trim(); return x ? num(x) : d; };
  const w = innerWidth, h = innerHeight;
  const d = [[15, 10, 520], [88, 30, 480], [30, 92, 560], [80, 85, 440]];
  return [1, 2, 3, 4].map((i) => ({ x: (p(`--x${i}`, d[i - 1][0]) / 100) * w, y: (p(`--y${i}`, d[i - 1][1]) / 100) * h, r: p(`--r${i}`, d[i - 1][2]) }));
}

function backdropAt(x, y, th, orbs) {
  let c = th.bg;
  for (let i = 3; i >= 0; i--) { // le 1er halo est au-dessus dans le CSS ; chaque halo s'estompe linéairement jusqu'à son rayon
    const o = orbs[i], k = 1 - Math.hypot(x - o.x, y - o.y) / o.r;
    if (k > 0) { const t = th.orbs[i]; c = over([t[0], t[1], t[2], t[3] * k], c); }
  }
  return over(th.panel, c);
}

/** Opacité minimale du voile pour que le texte tienne le contraste sur ce fond. */
function veilFor(base, th) {
  if (contrast(th.text, base) >= TARGET) return 0;
  let lo = 0, hi = MAX_VEIL;
  if (contrast(th.text, over([...th.bg, hi], base)) < TARGET) return MAX_VEIL;
  for (let i = 0; i < 8; i++) {
    const mid = (lo + hi) / 2;
    if (contrast(th.text, over([...th.bg, mid], base)) >= TARGET) hi = mid; else lo = mid;
  }
  return hi;
}

function update() {
  if (document.hidden) return;
  const th = theme();
  const orbs = orbState();
  for (const el of document.querySelectorAll(SELECTOR)) {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2 || r.bottom < -40 || r.top > innerHeight + 40) continue;
    let need = 0;
    // marge de 16 px : la réfraction décale un peu le fond
    for (let i = 0; i <= 5; i++) for (let j = 0; j <= 2; j++) {
      const x = r.left - 16 + ((r.width + 32) * i) / 5, y = r.top - 16 + ((r.height + 32) * j) / 2;
      need = Math.max(need, veilFor(backdropAt(x, y, th, orbs), th));
    }
    const cur = parseFloat(el.style.getPropertyValue('--veil')) || 0;
    if (Math.abs(need - cur) > 0.02) el.style.setProperty('--veil', need.toFixed(2));
  }
}

export function initLegible() {
  update();
  setInterval(update, 400);
  addEventListener('scroll', () => update(), { passive: true });
}
