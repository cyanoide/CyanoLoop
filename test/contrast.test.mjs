import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// Garantit par construction la lisibilité du verre sur le fond animé : au pire (les quatre halos au maximum et
// superposés, ce qui n'arrive jamais vraiment), le texte courant et le texte secondaire tiennent 4,5:1 (WCAG AA).
const css = fs.readFileSync(new URL('../style.css', import.meta.url), 'utf8');
const root = css.slice(css.indexOf(':root'), css.indexOf('}', css.indexOf(':root')));
const v = (name) => { const m = root.match(new RegExp(`--${name}:\\s*([^;]+);`)); assert.ok(m, `variable --${name}`); return m[1].trim(); };
const nums = (s) => s.match(/-?\d*\.?\d+/g).map(Number);
const hex = (s) => { const n = parseInt(s.replace('#', ''), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
const over = (top, a, bot) => top.map((t, i) => t * a + bot[i] * (1 - a));
const lin = (x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
const lum = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

test('texte lisible sur le verre, même sur le pire fond possible', () => {
  let bg = hex(v('bg'));
  for (const n of [1, 2, 3, 4]) { const [r, g, b, a] = nums(v(`orb-${n}`)); bg = over([r, g, b], a, bg); }
  const [pr, pg, pb, pa] = nums(v('panel'));
  const [, , , ta] = nums(v('glass-tint-top').replace('rgba', ''));
  let panel = over([pr, pg, pb], pa, bg);
  panel = over([255, 255, 255], ta, panel); // teinte claire du verre, en haut de chaque carte
  assert.ok(ratio(hex(v('text')), panel) >= 4.5, `texte ${ratio(hex(v('text')), panel).toFixed(2)}`);
  assert.ok(ratio(hex(v('muted')), panel) >= 4.5, `texte secondaire ${ratio(hex(v('muted')), panel).toFixed(2)}`);
});
