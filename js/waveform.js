import { buildPeaks, formatTime } from './audio.js';

const BLOCK = 256;
const HANDLE_HIT = 9; // px CSS
const MIN_VIEW = 0.005; // s
const PAD = 14; // marge latérale en px CSS : les poignées de début/fin ne sont plus coupées par le bord

/**
 * Forme d'onde sur canvas : zoom (molette), défilement (Maj+molette ou glisser),
 * poignées de début/fin à glisser, clic pour placer la tête de lecture.
 */
export class Waveform {
  constructor(canvas, { onLoopChange, onSeek }) {
    this.canvas = canvas;
    this.g = canvas.getContext('2d');
    this.onLoopChange = onLoopChange;
    this.onSeek = onSeek;
    this.channels = null;
    this.sr = 44100;
    this.duration = 0;
    this.v0 = 0;
    this.v1 = 1;
    this.loop = { start: 0, end: 1 };
    this.playhead = null;
    this.seek = 0;
    this.drag = null;
    this.rev = 0; // change quand l'audio change : invalide le calque en cache

    new ResizeObserver(() => this.resize()).observe(canvas);
    canvas.addEventListener('pointerdown', (e) => this.down(e));
    canvas.addEventListener('pointermove', (e) => this.move(e));
    canvas.addEventListener('pointerup', (e) => this.up(e));
    canvas.addEventListener('pointercancel', (e) => this.up(e));
    canvas.addEventListener('wheel', (e) => this.wheel(e), { passive: false });
  }

  setAudio(channels, sampleRate) {
    this.channels = channels;
    this.rev++;
    this.sr = sampleRate;
    this.duration = channels[0].length / sampleRate;
    this.peaks = buildPeaks(channels, BLOCK);
    this.loop = { start: 0, end: this.duration };
    this.seek = 0;
    this.playhead = null;
    this.fitAll();
  }

  setLoop(start, end) { this.loop = { start, end }; this.draw(); }
  setPlayhead(t) { this.playhead = t; this.draw(); }
  fitAll() { this.setView(0, this.duration); }
  fitLoop() {
    const pad = (this.loop.end - this.loop.start) * 0.1;
    this.setView(this.loop.start - pad, this.loop.end + pad);
  }

  setView(a, b) {
    const d = Math.max(MIN_VIEW, Math.min(this.duration, b - a));
    let v0 = Math.max(0, Math.min(this.duration - d, a));
    this.v0 = v0; this.v1 = v0 + d;
    this.draw();
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.max(1, Math.round(r.width * dpr));
    this.canvas.height = Math.max(1, Math.round(r.height * dpr));
    this.dpr = dpr;
    this.draw();
  }

  usable() { return Math.max(1, this.canvas.clientWidth - 2 * PAD); }
  xOf(t) { return PAD + ((t - this.v0) / (this.v1 - this.v0)) * this.usable(); }
  tOf(x) { return this.v0 + ((x - PAD) / this.usable()) * (this.v1 - this.v0); }

  hit(x) {
    const ds = Math.abs(x - this.xOf(this.loop.start));
    const de = Math.abs(x - this.xOf(this.loop.end));
    if (Math.min(ds, de) > HANDLE_HIT) return null;
    return ds <= de ? 'start' : 'end';
  }

  down(e) {
    if (!this.channels) return;
    this.canvas.setPointerCapture(e.pointerId);
    const x = e.offsetX;
    const target = this.hit(x);
    this.drag = { target, x0: x, lastX: x, moved: false, v0: this.v0 };
  }

  move(e) {
    if (!this.channels) return;
    const x = e.offsetX;
    if (!this.drag) { this.canvas.style.cursor = this.hit(x) ? 'ew-resize' : 'crosshair'; return; }
    const d = this.drag;
    if (Math.abs(x - d.x0) > 3) d.moved = true;
    if (d.target) {
      const t = Math.max(0, Math.min(this.duration, this.tOf(x)));
      const snap = (v) => Math.round(v * this.sr) / this.sr;
      const gap = 1 / this.sr;
      if (d.target === 'start') this.onLoopChange(snap(Math.min(t, this.loop.end - gap)), this.loop.end);
      else this.onLoopChange(this.loop.start, snap(Math.max(t, this.loop.start + gap)));
    } else if (d.moved) {
      const dt = ((x - d.x0) / this.usable()) * (this.v1 - this.v0);
      this.setView(d.v0 - dt, d.v0 - dt + (this.v1 - this.v0));
    }
  }

  up(e) {
    const d = this.drag;
    this.drag = null;
    if (!d || d.target || d.moved) return;
    this.seek = Math.max(0, Math.min(this.duration, this.tOf(e.offsetX)));
    this.onSeek(this.seek);
    this.draw();
  }

  wheel(e) {
    if (!this.channels) return;
    e.preventDefault();
    const span = this.v1 - this.v0;
    if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      const dt = ((e.deltaX || e.deltaY) / this.usable()) * span;
      this.setView(this.v0 + dt, this.v1 + dt);
      return;
    }
    const anchor = this.tOf(e.offsetX);
    const frac = (anchor - this.v0) / span;
    const nspan = Math.max(MIN_VIEW, Math.min(this.duration, span * Math.exp(e.deltaY * 0.0015)));
    this.setView(anchor - frac * nspan, anchor - frac * nspan + nspan);
  }

  tickStep(span) {
    const target = span / 8;
    const steps = [0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
    return steps.find((s) => s >= target) || 600;
  }

  /** Dessin complet (règle, onde, boucle, poignées) : fait une seule fois, puis réutilisé tant que rien ne change. */
  renderStatic(g, W, H) {
    const dpr = this.dpr || 1;
    const css = getComputedStyle(this.canvas);
    const col = (n, f) => css.getPropertyValue(n).trim() || f;
    g.clearRect(0, 0, W, H); // le fond (verre) est fait par le CSS
    this.markColors = { seek: col('--seek', 'rgba(255,255,255,.45)'), play: col('--playhead', '#fff') };
    if (!this.channels) return;

    const top = 30 * dpr, bottom = H - 10 * dpr, mid = (top + bottom) / 2, amp = ((bottom - top) / 2) * 0.92;
    const vd = this.v1 - this.v0;
    const nch = this.channels.length;
    const { min: pmin, max: pmax } = this.peaks;
    const sr = this.sr, len = this.channels[0].length;
    const sx = this.loop.start, ex = this.loop.end;
    const padD = Math.round(PAD * dpr), UW = W - 2 * padD;
    const rr = (x, y, w, h, r) => { g.beginPath(); g.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2)); g.fill(); };

    // zone de boucle : bande lumineuse discrète
    const xs = Math.max(padD, this.xOf(sx) * dpr), xe = Math.min(W - padD, this.xOf(ex) * dpr);
    if (xe > xs) {
      g.fillStyle = col('--loop-bg', 'rgba(255,255,255,.06)');
      g.beginPath(); g.roundRect(xs, top - 8 * dpr, xe - xs, bottom - top + 16 * dpr, 10 * dpr); g.fill();
    }

    // règle : petits repères et heures, sans bandeau
    g.font = `${11 * dpr}px system-ui, sans-serif`;
    g.textBaseline = 'alphabetic';
    const step = this.tickStep(vd);
    for (let t = Math.ceil(this.v0 / step) * step; t < this.v1; t += step) {
      const x = Math.round(this.xOf(t) * dpr) + 0.5;
      g.strokeStyle = col('--tick-line', 'rgba(255,255,255,.06)'); g.lineWidth = 1;
      g.beginPath(); g.moveTo(x, top - 6 * dpr); g.lineTo(x, H); g.stroke();
      g.fillStyle = col('--tick', 'rgba(255,255,255,.55)');
      g.fillText(formatTime(t).replace(/\.?0+$/, ''), x + 4 * dpr, 15 * dpr);
    }

    // onde en barres arrondies, dégradé dans la boucle, grisée en dehors
    const grad = g.createLinearGradient(padD, 0, W - padD, 0);
    grad.addColorStop(0, col('--wave-a', '#5ee7ff'));
    grad.addColorStop(1, col('--wave-b', '#a78bfa'));
    const outCol = col('--wave-out', 'rgba(255,255,255,.2)');
    const bw = Math.max(2, Math.round(3 * dpr)), gap = Math.max(1, Math.round(1.5 * dpr));
    const minBar = Math.max(2, Math.round(2 * dpr));
    for (let x = padD; x + bw <= W - padD; x += bw + gap) {
      const ta = this.v0 + ((x - padD) / UW) * vd;
      const a = Math.max(0, Math.floor(ta * sr));
      const b = Math.min(len, Math.max(a + 1, Math.floor((this.v0 + ((x + bw - padD) / UW) * vd) * sr)));
      if (a >= len) break;
      let lo = 1, hi = -1;
      if (b - a >= BLOCK * 2) {
        const ba = Math.floor(a / BLOCK), bb = Math.min(pmin.length, Math.ceil(b / BLOCK));
        for (let i = ba; i < bb; i++) { if (pmin[i] < lo) lo = pmin[i]; if (pmax[i] > hi) hi = pmax[i]; }
      } else {
        for (let c = 0; c < nch; c++) {
          const ch = this.channels[c];
          for (let i = a; i < b; i++) { const v = ch[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
        }
      }
      const inLoop = ta >= sx && ta <= ex;
      g.fillStyle = inLoop ? grad : outCol;
      const h = Math.max(minBar, (hi - lo) * amp);
      rr(x, mid - (hi * amp + (h - (hi - lo) * amp) / 2), bw, h, bw);
    }

    // poignées : fins traits blancs avec une petite prise arrondie en haut
    const handle = (t, label, align) => {
      const x = Math.round(this.xOf(t) * dpr) + 0.5;
      if (x < -20 || x > W + 20) return;
      const hc = col('--handle', '#fff');
      g.save();
      g.shadowColor = 'rgba(255,255,255,.55)'; g.shadowBlur = 8 * dpr;
      g.fillStyle = hc;
      rr(x - 1 * dpr, top - 8 * dpr, 2 * dpr, bottom - top + 16 * dpr, dpr);
      g.restore();
      g.fillStyle = hc;
      rr(x - 5 * dpr, top - 14 * dpr, 10 * dpr, 16 * dpr, 5 * dpr);
      g.fillStyle = col('--tick', 'rgba(255,255,255,.7)');
      g.textAlign = align === 'right' ? 'right' : 'left';
      g.fillText(label, x + (align === 'right' ? -9 : 9) * dpr, top + 6 * dpr);
      g.textAlign = 'left';
    };
    handle(sx, 'début', 'left');
    handle(ex, 'fin', 'right');
  }

  /** Image affichée : le calque statique (mis en cache) + la tête de lecture, seule partie qui bouge pendant l'écoute. */
  draw() {
    const g = this.g;
    const W = this.canvas.width, H = this.canvas.height;
    if (!W || !H) return;
    const dpr = this.dpr || 1;
    const key = `${W}|${H}|${this.rev}|${this.v0}|${this.v1}|${this.loop.start}|${this.loop.end}`;
    if (!this.layer || key !== this.layerKey) {
      this.layer ||= document.createElement('canvas');
      if (this.layer.width !== W || this.layer.height !== H) { this.layer.width = W; this.layer.height = H; }
      this.renderStatic(this.layer.getContext('2d'), W, H);
      this.layerKey = key;
    }
    g.clearRect(0, 0, W, H);
    g.drawImage(this.layer, 0, 0);
    if (!this.channels) return;
    const top = 30 * dpr;
    // tête de lecture / position de clic
    const mark = (t, color, w) => {
      if (t == null) return;
      const x = Math.round(this.xOf(t) * dpr) + 0.5;
      if (x < 0 || x > W) return;
      g.strokeStyle = color; g.lineWidth = w * dpr;
      g.beginPath(); g.moveTo(x, top - 6 * dpr); g.lineTo(x, H); g.stroke();
    };
    if (this.playhead == null) mark(this.seek, this.markColors.seek, 1);
    else mark(this.playhead, this.markColors.play, 1.5);
  }
}
