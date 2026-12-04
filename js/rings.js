// Fond « Traits 2 » : un seul motif géant d'anneaux concentriques aux contours organiques (comme des courbes de niveau),
// aux couleurs néon tirées au hasard à chaque génération. Dessiné une fois en SVG ; seule la rotation très lente est animée (par le GPU).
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

const NEON = ['#ff2bd6', '#00f0ff', '#b6ff00', '#ff3d81', '#ffe600', '#7c3aff', '#00ffa3'];

/** Une seule famille, géante : on ne voit que quelques arcs, comme si on était dans une des parties d'un immense motif. */
function family() {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 1000 1000');
  svg.setAttribute('aria-hidden', 'true');
  const size = rand(165, 190); // vmax : plus grand que l'écran, mais pas au point de saturer la mémoire graphique
  // centre du motif près d'un bord, parfois hors écran : l'écran en montre une portion d'anneaux larges
  const side = Math.random();
  const cx = side < 0.5 ? rand(-15, 35) : rand(65, 115), cy = Math.random() < 0.5 ? rand(-15, 35) : rand(65, 115);
  svg.style.cssText = `width:${size}vmax;height:${size}vmax;left:calc(${cx.toFixed(0)}% - ${(size / 2).toFixed(0)}vmax);top:calc(${cy.toFixed(0)}% - ${(size / 2).toFixed(0)}vmax);` +
    `animation-duration:${rand(420, 700).toFixed(0)}s;animation-direction:${Math.random() < 0.5 ? 'reverse' : 'normal'};`;

  const defs = document.createElementNS(NS, 'defs');
  const grad = document.createElementNS(NS, 'linearGradient');
  grad.setAttribute('id', 'rg'); grad.setAttribute('x1', '0'); grad.setAttribute('y1', '0'); grad.setAttribute('x2', '1'); grad.setAttribute('y2', '1');
  const pick = [...NEON].sort(() => Math.random() - 0.5).slice(0, 3);
  pick.forEach((c, k) => { const st = document.createElementNS(NS, 'stop'); st.setAttribute('offset', k / 2); st.setAttribute('stop-color', c); grad.append(st); });
  defs.append(grad); svg.append(defs);

  const harmonics = [2, 3, 4, 5].slice(0, Math.floor(rand(3, 4.99))).map((n) => ({ n, amp: rand(0.04, 0.12) / (n * 0.55), phase: rand(0, 6.283) }));
  const rings = Math.floor(rand(34, 46)), gap = rand(8.5, 11.5), start = rand(20, 60);
  const mid = 500 + rand(-30, 30), mid2 = 500 + rand(-30, 30);
  for (let i = 0; i < rings; i++) {
    const d = ringPath(start + i * gap, harmonics, i * rand(0.1, 0.16), mid, mid2);
    const op = (0.95 - 0.55 * (i / rings)).toFixed(2); // les anneaux s'estompent doucement vers l'extérieur
    for (const [w, o] of [[5, 0.16], [1.5, 1]]) { // un trait large et pâle sous le trait fin : lueur néon sans filtre coûteux
      const p = document.createElementNS(NS, 'path');
      p.setAttribute('d', d); p.setAttribute('fill', 'none'); p.setAttribute('stroke', 'url(#rg)');
      p.setAttribute('stroke-width', w); p.setAttribute('vector-effect', 'non-scaling-stroke');
      p.setAttribute('opacity', (op * o).toFixed(2));
      svg.append(p);
    }
  }
  return svg;
}

/** (Re)génère le fond : un seul motif géant, tiré au hasard. Appeler à nouveau donne une nouvelle forme et de nouvelles couleurs. */
export function buildRings(host = document.querySelector('#bg .rings')) {
  if (!host) return;
  host.replaceChildren(family());
}
