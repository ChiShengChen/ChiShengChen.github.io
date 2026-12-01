// Dynamics — sensitivity to initial conditions in the Lorenz system.
// Two trajectories, fixed-step RK4 (dt = 0.005), bounded buffers. Both curves are simulations;
// neither is a forecast.
import { clamp, rk4Step, rk4Scratch, lorenzDeriv, orbitMatrix, projectPoint } from '../core/math.js';
import { GlyphGrid, ASCII_FONT, THEME, hexToRgb } from '../core/renderer.js';
import { panel, axes, polyline, mapX, mapY, tag, font, niceTicks } from '../core/plot.js';

export const DT = 0.005;
export const CLASSIC = { sigma: 10, rho: 28, beta: 8 / 3 };
export const LYAPUNOV_CLASSIC = 0.9056; // largest Lyapunov exponent, classic parameters (literature value)
const SAMPLE_EVERY = 8; // steps between time-series samples (0.04 time units)
const SERIES = 1000; // 40 time units of series
const LIMIT = 1e4;

export const isClassic = (p) => Math.abs(p.sigma - 10) < 1e-6 && Math.abs(p.rho - 28) < 1e-6 && Math.abs(p.beta - 8 / 3) < 0.006;

/** Two Lorenz trajectories with bounded trail and series buffers. */
export class LorenzPair {
  constructor(params, trail = 3000) {
    this.p = { ...params };
    this.k = rk4Scratch(3);
    this.setTrail(trail);
    this.series = { t: new Float32Array(SERIES), xa: new Float32Array(SERIES), xb: new Float32Array(SERIES), ld: new Float32Array(SERIES), n: 0, head: 0 };
    this.delta = 1e-6;
    this.reset();
  }
  setTrail(n) {
    this.trailN = n;
    this.ta = new Float32Array(n * 3);
    this.tb = new Float32Array(n * 3);
    this.tHead = 0;
    this.tCount = 0;
  }
  /** Start A on the attractor (after a 10 time-unit transient), B = A + (δ, 0, 0). */
  reset(delta = this.delta) {
    this.delta = delta;
    const a = Float64Array.of(1, 1, 1);
    for (let i = 0; i < 2000; i++) rk4Step(lorenzDeriv, a, DT, this.p, this.k);
    if (!a.every(Number.isFinite) || a.some((v) => Math.abs(v) > LIMIT)) a.set([1, 1, 1]);
    this.a = a;
    this.b = Float64Array.of(a[0] + delta, a[1], a[2]);
    this.t = 0;
    this.steps = 0;
    this.cross = null;
    this.tHead = 0; this.tCount = 0;
    this.series.n = 0; this.series.head = 0;
    this.record();
    this.unstable = false;
  }
  separation() {
    return Math.hypot(this.a[0] - this.b[0], this.a[1] - this.b[1], this.a[2] - this.b[2]);
  }
  record() {
    const s = this.series, i = s.head;
    const d = this.separation();
    s.t[i] = this.t; s.xa[i] = this.a[0]; s.xb[i] = this.b[0]; s.ld[i] = d > 0 ? Math.log10(d) : -16;
    s.head = (i + 1) % SERIES;
    s.n = Math.min(SERIES, s.n + 1);
  }
  /** Advance n RK4 steps. Returns false (and flags instability) if a state leaves the finite/bounded range. */
  advance(n) {
    for (let i = 0; i < n; i++) {
      rk4Step(lorenzDeriv, this.a, DT, this.p, this.k);
      rk4Step(lorenzDeriv, this.b, DT, this.p, this.k);
      this.t += DT;
      this.steps++;
      for (let c = 0; c < 3; c++) {
        if (!Number.isFinite(this.a[c]) || !Number.isFinite(this.b[c]) || Math.abs(this.a[c]) > LIMIT || Math.abs(this.b[c]) > LIMIT) {
          this.unstable = true;
          return false;
        }
      }
      const h = this.tHead * 3;
      this.ta[h] = this.a[0]; this.ta[h + 1] = this.a[1]; this.ta[h + 2] = this.a[2];
      this.tb[h] = this.b[0]; this.tb[h + 1] = this.b[1]; this.tb[h + 2] = this.b[2];
      this.tHead = (this.tHead + 1) % this.trailN;
      this.tCount = Math.min(this.trailN, this.tCount + 1);
      if (this.steps % SAMPLE_EVERY === 0) this.record();
      if (this.cross === null && this.separation() > 1) this.cross = this.t;
    }
    return true;
  }
}

const TRAILS = [1200, 2400, 4800];
const AMBER = '#e0a458';
const PALETTE = ['#5c5850', '#8f8a80', '#c2bcb0', '#e9e4d8', '#6b5532', '#9a7a45', '#c99250', '#f0b766'];
const sup = (n) => String(n).replace('-', '⁻').replace(/\d/g, (d) => '⁰¹²³⁴⁵⁶⁷⁸⁹'[d]);

export default {
  id: 'dynamics',
  title: 'Dynamics',
  subtitle: 'chaos and forecasting horizons',
  accent: '#e0a458',
  concept: 'Two trajectories that start almost together drift apart exponentially: that, not noise, is what limits long forecasts of chaotic systems.',
  label: 'Numerical simulation (RK4) · illustrative · neither curve is a forecast',
  canvasLabel: 'Dynamics visualization: two Lorenz trajectories in 3-D, their x(t) time series and the logarithm of their separation over time.',
  summary: 'Two trajectories of the Lorenz system integrated with fourth-order Runge–Kutta from initial states that differ by δ in x, shown on the attractor in 3-D with their x(t) time series and log₁₀ of their separation.',
  method: [
    'Lorenz (1963): dx/dt = σ(y − x), dy/dt = x(ρ − z) − y, dz/dt = xy − βz, integrated with classical fourth-order Runge–Kutta at a fixed Δt = 0.005. Trajectory A starts on the attractor after a 10-time-unit transient from (1, 1, 1); B starts at A + (δ, 0, 0).',
    'The separation |A − B| is sampled every 0.04 time units. For the classic parameters (σ = 10, ρ = 28, β = 8/3) the dashed line has slope λ₁ ≈ 0.906, the published largest Lyapunov exponent, as a reference; the unit tests check that this integrator reproduces λ₁ ≈ 0.9 by Benettin renormalisation.',
    'Trails, series and the frame budget are bounded (at most 2 000 steps per frame). States are checked for finite values below 10⁴; if one leaves that range the pair resets and says so.',
  ],
  limits: [
    'Both trajectories are simulations of a known model; neither is a prediction, and no forecasting model or performance number is shown.',
    'Time is in model units. The time at which the separation exceeds 1 depends on δ, the starting point and the parameters, so it varies between runs.',
    'Outside the classic parameters the reference slope is hidden; for ρ < 24.74 trajectories may settle onto fixed points and stop diverging.',
  ],
  links: [
    { title: 'Quantum Adaptive Self-Attention for Quantum Transformer Models (QASA)', venue: 'Quantum Science and Technology, 2026', href: 'https://doi.org/10.1088/2058-9565/ae8b21' },
    { title: 'Quantum-enhanced channel mixing in RWKV models for time series forecasting (QuantumRWKV)', venue: 'arXiv preprint, 2025', href: 'https://arxiv.org/abs/2505.13524' },
    { title: 'FreqLens: Interpretable Frequency Attribution for Time Series Forecasting', venue: 'under review, ICLR 2027 (arXiv)', href: 'https://arxiv.org/abs/2602.08768' },
    { title: 'Benchmarking Quantum and Classical Sequential Models for Urban Telecommunication Forecasting', venue: 'IEEE GLOBECOM Workshops, 2025', href: 'https://doi.org/10.1109/GCWkshps68340.2025.11590888' },
  ],

  create(api) {
    const params = { ...CLASSIC };
    let deltaExp = -6, speed = 1, spin = 8, yaw = 0.6, acc = 0;
    const pair = new LorenzPair(params, TRAILS[api.detailIndex()]);
    pair.reset(10 ** deltaExp);
    const grid = new GlyphGrid();
    let w = 0, hgt = 0, L = null;
    const proj = [0, 0, 0], prev = [0, 0, 0];

    /** While paused (or reduced motion), show a meaningful static state: integrate 25 time units. */
    function preview() {
      pair.reset(10 ** deltaExp);
      if (!api.isRunning()) pair.advance(5000);
    }
    function restart(msg) {
      pair.reset(10 ** deltaExp);
      if (!api.isRunning()) pair.advance(5000);
      if (msg) api.announce(msg);
    }

    const C = api.controls;
    const sliders = {};
    C.slider({ label: 'Initial perturbation δ', min: -10, max: -1, step: 1, value: deltaExp, format: (v) => `10${sup(v)}`, hint: 'B starts at A + (δ, 0, 0). Changing δ restarts both trajectories.', onInput: (v) => { deltaExp = v; preview(); } });
    sliders.sigma = C.slider({ label: 'σ', min: 1, max: 20, step: 0.1, value: params.sigma, format: (v) => v.toFixed(1), onInput: (v) => { params.sigma = v; pair.p.sigma = v; if (!api.isRunning()) preview(); } });
    sliders.rho = C.slider({ label: 'ρ', min: 0.5, max: 50, step: 0.5, value: params.rho, format: (v) => v.toFixed(1), onInput: (v) => { params.rho = v; pair.p.rho = v; if (!api.isRunning()) preview(); } });
    sliders.beta = C.slider({ label: 'β', min: 0.5, max: 5, step: 0.01, value: params.beta, format: (v) => v.toFixed(2), onInput: (v) => { params.beta = v; pair.p.beta = v; if (!api.isRunning()) preview(); } });
    C.slider({ label: 'Integration speed', min: 0.1, max: 3, step: 0.1, value: speed, format: (v) => `${v.toFixed(1)} t.u./s`, onInput: (v) => { speed = v; } });
    C.slider({ label: 'Rotation', min: -30, max: 30, step: 1, value: spin, format: (v) => `${v}°/s`, hint: 'Auto-rotation; you can also drag the attractor sideways.', onInput: (v) => { spin = v; } });
    C.button({
      label: 'Classic preset (10, 28, 8/3)',
      onClick: () => {
        Object.assign(params, CLASSIC);
        Object.assign(pair.p, CLASSIC);
        sliders.sigma.set(10); sliders.rho.set(28); sliders.beta.set(8 / 3);
        restart('Classic Lorenz parameters restored and trajectories restarted.');
      },
    });
    api.onDrag((dx) => { yaw += dx * 0.01; });

    function doLayout() {
      if (w >= 640) {
        const aw = Math.round(w * 0.6);
        L = { att: { x: 0, y: 0, w: aw, h: hgt }, xs: { x: aw, y: 8, w: w - aw - 8, h: Math.round(hgt / 2) - 10 }, dv: { x: aw, y: Math.round(hgt / 2) + 2, w: w - aw - 8, h: hgt - Math.round(hgt / 2) - 10 } };
      } else {
        const ah = Math.round(hgt * 0.52), ph = Math.round((hgt - ah) / 2);
        L = { att: { x: 0, y: 0, w, h: ah }, xs: { x: 6, y: ah, w: w - 12, h: ph - 4 }, dv: { x: 6, y: ah + ph, w: w - 12, h: hgt - ah - ph - 6 } };
      }
      grid.layout(L.att.w, L.att.h, ASCII_FONT[api.detailIndex()], api.surface.dpr);
    }

    function drawAttractor(ctx) {
      const A = L.att;
      const R = orbitMatrix(yaw, 0.3);
      const S = Math.max(10, params.rho); // normalise attractor size
      const zc = Math.max(params.rho - 1, 0);
      const cam = { cx: A.w / 2, cy: A.h / 2, scale: Math.min(A.w, A.h) * 0.43, dist: 5 };
      // Lorenz (x, y, z) -> render (x, z − zc, y): z is up
      const P = (buf, i, out) => projectPoint(R, buf[i * 3] / S, (buf[i * 3 + 2] - zc) / S, buf[i * 3 + 1] / S, cam, out);
      const n = pair.tCount, N = pair.trailN, start = (pair.tHead - n + N) % N;
      const ascii = api.settings.render === 'ascii';
      if (ascii) grid.clear();
      [[pair.ta, 0], [pair.tb, 4]].forEach(([buf, base]) => {
        if (ascii) {
          for (let k = 1; k < n; k++) {
            const i0 = (start + k - 1) % N, i1 = (start + k) % N;
            P(buf, i0, prev); P(buf, i1, proj);
            const age = k / n; // 0 old -> 1 new
            grid.line(prev[0], prev[1], proj[0], proj[1], 0.2 + 0.55 * age, base + Math.min(3, (age * 4) | 0));
          }
        } else {
          const rgb = hexToRgb(base ? AMBER : '#e9e4d8');
          const BANDS = 8;
          for (let b = 0; b < BANDS; b++) {
            const k0 = Math.max(1, Math.floor((b * n) / BANDS)), k1 = Math.floor(((b + 1) * n) / BANDS);
            if (k1 <= k0) continue;
            ctx.strokeStyle = `rgba(${rgb.join(',')},${0.12 + (0.85 * (b + 1)) / BANDS})`;
            ctx.lineWidth = base ? 1.1 : 1.3;
            ctx.beginPath();
            P(buf, (start + k0 - 1) % N, proj);
            ctx.moveTo(A.x + proj[0], A.y + proj[1]);
            for (let k = k0; k <= k1 && k < n; k++) { P(buf, (start + k) % N, proj); ctx.lineTo(A.x + proj[0], A.y + proj[1]); }
            ctx.stroke();
          }
        }
      });
      if (ascii) grid.draw(ctx, A.x, A.y, PALETTE);
      // heads
      [[pair.a, 'A', THEME.ink], [pair.b, 'B', AMBER]].forEach(([s, name, col], i) => {
        projectPoint(R, s[0] / S, (s[2] - zc) / S, s[1] / S, cam, proj);
        const x = A.x + proj[0], y = A.y + proj[1];
        ctx.fillStyle = col;
        ctx.beginPath(); ctx.arc(x, y, 3.5, 0, Math.PI * 2); ctx.fill();
        tag(ctx, name, x + (i ? 8 : -8), y + (i ? 8 : -8), { px: 11, color: col, align: i ? 'left' : 'right' });
      });
      tag(ctx, `σ=${params.sigma.toFixed(1)}  ρ=${params.rho.toFixed(1)}  β=${params.beta.toFixed(2)}  ·  t=${pair.t.toFixed(1)}`, A.x + 8, A.y + A.h - 12, { px: 10, color: THEME.inkDim });
    }

    function seriesRange() {
      const s = pair.series;
      const tEnd = Math.max(40, s.n ? s.t[(s.head - 1 + SERIES) % SERIES] : 0);
      return { s, t0: tEnd - 40, t1: tEnd, idx: (i) => (s.head - s.n + i + SERIES) % SERIES };
    }

    function drawSeries(ctx) {
      const { s, t0, t1, idx } = seriesRange();
      const r = panel(ctx, L.xs.x, L.xs.y, L.xs.w, L.xs.h, 'x(t) · A (light) and B (amber) · simulated', { pad: [20, 10, 22, 34] });
      const ym = Math.max(5, params.rho);
      axes(ctx, r, { x: { min: t0, max: t1, ticks: niceTicks(t0, t1, 4) }, y: { min: -ym, max: ym, ticks: niceTicks(-ym, ym, 4) } });
      polyline(ctx, r, s.n, (i) => s.t[idx(i)], (i) => s.xa[idx(i)], { xmin: t0, xmax: t1, ymin: -ym, ymax: ym, color: THEME.ink, width: 1.2 });
      polyline(ctx, r, s.n, (i) => s.t[idx(i)], (i) => s.xb[idx(i)], { xmin: t0, xmax: t1, ymin: -ym, ymax: ym, color: AMBER, width: 1.2, dash: [3, 2] });
    }

    function drawDivergence(ctx) {
      const { s, t0, t1, idx } = seriesRange();
      const r = panel(ctx, L.dv.x, L.dv.y, L.dv.w, L.dv.h, 'log₁₀ |A − B|', { pad: [20, 10, 22, 34] });
      const ymin = Math.min(-10, deltaExp - 1), ymax = 2;
      axes(ctx, r, { x: { min: t0, max: t1, ticks: niceTicks(t0, t1, 4), label: 'time (model units)' }, y: { min: ymin, max: ymax, ticks: niceTicks(ymin, ymax, 3) } });
      // |Δ| = 1 tolerance line
      ctx.save();
      ctx.strokeStyle = THEME.inkFaint; ctx.setLineDash([2, 3]);
      const y1 = mapY(r, 0, ymin, ymax);
      ctx.beginPath(); ctx.moveTo(r.x, y1); ctx.lineTo(r.x + r.w, y1); ctx.stroke();
      ctx.restore();
      tag(ctx, '|Δ| = 1', r.x + 4, y1 - 7, { px: 9, color: THEME.inkDim, bg: null });
      if (isClassic(params)) {
        // reference slope from the start of this run: log10 δ + λ1 t / ln 10
        const slope = LYAPUNOV_CLASSIC / Math.LN10;
        const ld0 = deltaExp; // log10 δ
        const tEndRef = (Math.log10(30) - ld0) / slope; // where the reference reaches attractor scale
        polyline(ctx, r, 2, (i) => (i ? Math.min(t1, tEndRef) : 0), (i) => (i ? ld0 + slope * Math.min(t1, tEndRef) : ld0), { xmin: t0, xmax: t1, ymin, ymax, color: '#e0a458', width: 1, dash: [5, 4], alpha: 0.8 });
        tag(ctx, 'reference slope λ₁ ≈ 0.906', r.x + r.w - 4, r.y + 8, { px: 9, align: 'right', color: '#e0a458', bg: null });
      }
      polyline(ctx, r, s.n, (i) => s.t[idx(i)], (i) => s.ld[idx(i)], { xmin: t0, xmax: t1, ymin, ymax, color: THEME.ink, width: 1.3 });
      if (pair.cross !== null && pair.cross >= t0) {
        const x = mapX(r, pair.cross, t0, t1);
        ctx.strokeStyle = THEME.inkDim;
        ctx.beginPath(); ctx.moveTo(x, r.y); ctx.lineTo(x, r.y + r.h); ctx.stroke();
      }
    }

    if (!api.isRunning()) pair.advance(api.reducedMotion() ? 5000 : 0);

    return {
      resize(nw, nh) { w = nw; hgt = nh; doLayout(); },
      settingsChanged(what) {
        if (what === 'detail') {
          pair.setTrail(TRAILS[api.detailIndex()]);
          doLayout();
        }
      },
      step(dt) {
        yaw += (spin * Math.PI / 180) * dt;
        acc += (speed * dt) / DT;
        const n = Math.min(2000, Math.floor(acc));
        acc -= n;
        if (n && !pair.advance(n)) restart('The trajectories left the bounded range; the simulation was reset.');
      },
      draw() {
        const ctx = api.surface.ctx;
        drawAttractor(ctx);
        drawSeries(ctx);
        drawDivergence(ctx);
      },
      reset() { acc = 0; restart(); },
      readouts() {
        const d = pair.separation();
        const rows = [
          ['t (simulated)', pair.t.toFixed(2)],
          ['|A − B|', d.toExponential(2)],
          ['|A − B| first exceeds 1 at', pair.cross === null ? 'not yet' : `t = ${pair.cross.toFixed(2)}`],
        ];
        if (isClassic(params)) rows.push(['reference (1/λ₁)·ln(1/δ)', `≈ ${(Math.log(10 ** -deltaExp) / LYAPUNOV_CLASSIC).toFixed(1)}`]);
        rows.push(['integrator', 'RK4 · Δt = 0.005']);
        return rows;
      },
      describe() {
        return `Two Lorenz trajectories (σ = ${params.sigma.toFixed(1)}, ρ = ${params.rho.toFixed(1)}, β = ${params.beta.toFixed(2)}) start 10^${deltaExp} apart in x. ${pair.cross === null ? `So far (t = ${pair.t.toFixed(1)}) their separation is ${pair.separation().toExponential(1)}.` : `Their separation first exceeded 1 at t = ${pair.cross.toFixed(1)} model time units, after which they wander the same attractor independently.`} Both are numerical simulations, not forecasts.`;
      },
      destroy() {},
    };
  },
};
