import { buildPeaks, formatTime } from './audio.js';

const BLOCK = 256;
const HANDLE_HIT = 9; // px CSS
const MIN_VIEW = 0.005; // s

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

    new ResizeObserver(() => this.resize()).observe(canvas);
    canvas.addEventListener('pointerdown', (e) => this.down(e));
    canvas.addEventListener('pointermove', (e) => this.move(e));
    canvas.addEventListener('pointerup', (e) => this.up(e));
    canvas.addEventListener('pointercancel', (e) => this.up(e));
    canvas.addEventListener('wheel', (e) => this.wheel(e), { passive: false });
  }

  setAudio(channels, sampleRate) {
    this.channels = channels;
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

  xOf(t) { return ((t - this.v0) / (this.v1 - this.v0)) * this.canvas.clientWidth; }
  tOf(x) { return this.v0 + (x / this.canvas.clientWidth) * (this.v1 - this.v0); }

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
      const dt = ((x - d.x0) / this.canvas.clientWidth) * (this.v1 - this.v0);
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
      const dt = ((e.deltaX || e.deltaY) / this.canvas.clientWidth) * span;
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

  draw() {
    const g = this.g;
    const W = this.canvas.width, H = this.canvas.height;
    if (!W || !H) return;
    const dpr = this.dpr || 1;
    const css = getComputedStyle(this.canvas);
    const col = (n, f) => css.getPropertyValue(n).trim() || f;
    g.clearRect(0, 0, W, H);
    g.fillStyle = col('--wave-bg', '#111');
    g.fillRect(0, 0, W, H);
    if (!this.channels) return;

    const top = 22 * dpr, mid = top + (H - top) / 2, amp = ((H - top) / 2) * 0.95;
    const vd = this.v1 - this.v0;
    const nch = this.channels.length;
    const { min: pmin, max: pmax } = this.peaks;
    const sr = this.sr, len = this.channels[0].length;
    const sx = this.loop.start, ex = this.loop.end;

    // région de boucle
    const xs = (this.xOf(sx)) * dpr, xe = (this.xOf(ex)) * dpr;
    g.fillStyle = col('--loop-bg', 'rgba(80,160,255,.12)');
    g.fillRect(xs, top, xe - xs, H - top);

    // ondes
    for (let x = 0; x < W; x++) {
      const ta = this.v0 + (x / W) * vd;
      const a = Math.max(0, Math.floor(ta * sr));
      const b = Math.min(len, Math.max(a + 1, Math.floor((this.v0 + ((x + 1) / W) * vd) * sr)));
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
      g.fillStyle = inLoop ? col('--wave-in', '#5aa9ff') : col('--wave-out', '#4a5568');
      const y0 = mid - hi * amp;
      g.fillRect(x, y0, 1, Math.max(1, (hi - lo) * amp));
    }

    // règle
    g.font = `${11 * dpr}px system-ui, sans-serif`;
    g.fillStyle = col('--tick', '#8b95a5');
    g.strokeStyle = col('--tick-line', 'rgba(255,255,255,.08)');
    g.lineWidth = 1;
    const step = this.tickStep(vd);
    for (let t = Math.ceil(this.v0 / step) * step; t < this.v1; t += step) {
      const x = Math.round(this.xOf(t) * dpr) + 0.5;
      g.beginPath(); g.moveTo(x, top - 4 * dpr); g.lineTo(x, H); g.stroke();
      g.fillText(formatTime(t).replace(/\.?0+$/, ''), x + 3 * dpr, 12 * dpr);
    }

    // ligne zéro
    g.beginPath(); g.moveTo(0, mid); g.lineTo(W, mid); g.stroke();

    // poignées
    const handle = (t, label, align) => {
      const x = Math.round(this.xOf(t) * dpr) + 0.5;
      if (x < -20 || x > W + 20) return;
      g.strokeStyle = col('--handle', '#ffb454'); g.fillStyle = g.strokeStyle; g.lineWidth = 2 * dpr;
      g.beginPath(); g.moveTo(x, top); g.lineTo(x, H); g.stroke();
      g.beginPath();
      const f = align === 'right' ? -1 : 1;
      g.moveTo(x, top); g.lineTo(x + f * 12 * dpr, top); g.lineTo(x, top + 12 * dpr); g.closePath(); g.fill();
      g.fillStyle = col('--handle', '#ffb454');
      g.textAlign = align === 'right' ? 'right' : 'left';
      g.fillText(label, x + f * 15 * dpr, top + 10 * dpr);
      g.textAlign = 'left';
    };
    handle(sx, 'début', 'left');
    handle(ex, 'fin', 'right');

    // tête de lecture / position de clic
    const mark = (t, color, w) => {
      if (t == null) return;
      const x = Math.round(this.xOf(t) * dpr) + 0.5;
      if (x < 0 || x > W) return;
      g.strokeStyle = color; g.lineWidth = w * dpr;
      g.beginPath(); g.moveTo(x, top); g.lineTo(x, H); g.stroke();
    };
    if (this.playhead == null) mark(this.seek, col('--seek', 'rgba(255,255,255,.45)'), 1);
    else mark(this.playhead, col('--playhead', '#fff'), 1.5);
  }
}
