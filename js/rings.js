// Fond « Traits 2 » : des familles d'anneaux concentriques aux contours organiques (comme des courbes de niveau),
// tirées au hasard à chaque génération. Dessinées une fois en SVG ; seule la rotation lente est animée (par le GPU).
const NS = 'http://www.w3.org/2000/svg';
const rand = (a, b) => a + Math.random() * (b - a);

/** Un anneau : rayon r(θ) = R · (1 + somme de quelques harmoniques de phases aléatoires). Les harmoniques sont partagées par toute la famille, avec une dérive de phase par anneau : les contours « coulent » les uns dans les autres. */
function ringPath(R, harmonics, drift, cx, cy, steps = 120) {
  let d = '';
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * Math.PI * 2;
    let k = 1;
    for (const h of harmonics) k += h.amp * Math.sin(h.n * t + h.phase + drift * h.n * 0.35);
    const r = R * k;
    d += `${i ? 'L' : 'M'}${(cx + r * Math.cos(t)).toFixed(1)} ${(cy + r * Math.sin(t)).toFixed(1)}`;
  }
  return d + 'Z';
}

function family(index) {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 1000 1000');
  svg.setAttribute('aria-hidden', 'true');
  const size = rand(70, 105); // vmax
  // trois zones de l'écran (haut-gauche, droite, bas) pour que les familles ne s'empilent pas ; position = centre de la famille
  const zones = [[[5, 35], [5, 35]], [[60, 95], [15, 55]], [[20, 70], [65, 100]]];
  const [[x0, x1], [y0, y1]] = zones[index % zones.length];
  svg.style.cssText = `width:${size}vmax;height:${size}vmax;left:calc(${rand(x0, x1).toFixed(0)}% - ${(size / 2).toFixed(0)}vmax);top:calc(${rand(y0, y1).toFixed(0)}% - ${(size / 2).toFixed(0)}vmax);` +
    `animation-duration:${rand(160, 300).toFixed(0)}s;animation-direction:${index % 2 ? 'reverse' : 'normal'};`;
  const gid = `rg${index}`;
  const defs = document.createElementNS(NS, 'defs');
  const grad = document.createElementNS(NS, 'linearGradient');
  grad.setAttribute('id', gid); grad.setAttribute('x1', '0'); grad.setAttribute('y1', '0'); grad.setAttribute('x2', '1'); grad.setAttribute('y2', '1');
  const palettes = [['#5ee7ff', '#7aa8ff'], ['#a78bfa', '#e879f9'], ['#7aa8ff', '#a78bfa'], ['#5ee7ff', '#e879f9']];
  const [c1, c2] = palettes[Math.floor(Math.random() * palettes.length)];
  for (const [o, c] of [[0, c1], [1, c2]]) {
    const s = document.createElementNS(NS, 'stop'); s.setAttribute('offset', o); s.setAttribute('stop-color', c); grad.append(s);
  }
  defs.append(grad); svg.append(defs);

  const harmonics = [2, 3, 4, 5].slice(0, Math.floor(rand(2, 4.99))).map((n) => ({ n, amp: rand(0.025, 0.11) / (n * 0.6), phase: rand(0, 6.283) }));
  const rings = Math.floor(rand(14, 24));
  const gap = rand(14, 22), start = rand(30, 90), cx = 500 + rand(-40, 40), cy = 500 + rand(-40, 40);
  for (let i = 0; i < rings; i++) {
    const p = document.createElementNS(NS, 'path');
    p.setAttribute('d', ringPath(start + i * gap, harmonics, i * rand(0.12, 0.2), cx, cy));
    p.setAttribute('fill', 'none');
    p.setAttribute('stroke', `url(#${gid})`);
    p.setAttribute('stroke-width', '1.2');
    p.setAttribute('vector-effect', 'non-scaling-stroke');
    p.setAttribute('opacity', (0.62 * (1 - i / (rings * 1.05))).toFixed(2)); // les anneaux s'estompent vers l'extérieur
    svg.append(p);
  }
  return svg;
}

/** (Re)génère le fond : 3 familles d'anneaux au hasard. Appeler à nouveau donne de nouvelles formes. */
export function buildRings(host = document.querySelector('#bg .rings')) {
  if (!host) return;
  host.replaceChildren(...[0, 1, 2].map(family));
}
