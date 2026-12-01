// Thermal — conceptual 2-D heat transport around one server rack.
// Explicit finite-volume advection–diffusion on a small grid, velocity from an analytic
// streamfunction. Not validated CFD; temperatures are on an illustrative, uncalibrated scale.
import { clamp, smoothstep, mulberry32 } from '../core/math.js';
import { GlyphGrid, ASCII_FONT, THEME, FieldRaster, rampPalette, hexToRgb } from '../core/renderer.js';
import { panel, axes, mapX, mapY, tag, font } from '../core/plot.js';

export const W = 1.6, H = 1; // domain (model length units)
export const HR = 0.76; // top of the rack zone; above it is the return plenum
export const TURN = 0.4; // width of the turning regions next to the side walls
export const RACK = { x0: 0.66, x1: 0.94, y0: 0.05, y1: 0.7, slots: 8 };
export const COIL = { x0: 0.06, x1: 0.3, y0: 0.28, y1: 0.8 };
export const ALPHA = 0.004; // thermal diffusivity (model units)
export const Q_SCALE = 40; // °C per model time unit generated in a server slot at 100 % load
export const T_MAX = 90; // hard safety bound (°C); reaching it is reported
export const T_LO = 15, T_HI = 60; // colour scale

/** Streamfunction ψ(x, y): one closed circulation loop; ψ = 0 on every wall. */
export function streamfunction(x, y, U) {
  const S = smoothstep(0, TURN, x) * smoothstep(0, TURN, W - x);
  const Y = y <= HR ? y / HR : (H - y) / (H - HR);
  return U * S * Y;
}

export class ThermalModel {
  constructor(ny = 40, seed = 20261201) {
    const nx = Math.round((ny * W) / H);
    Object.assign(this, { nx, ny, h: H / ny });
    const N = nx * ny;
    this.T = new Float64Array(N);
    this.Tn = new Float64Array(N);
    this.q = new Float64Array(N);
    this.kap = new Float64Array(N);
    this.slot = new Int8Array(N).fill(-1);
    this.u = new Float64Array((nx + 1) * ny); // vertical faces, x = i h
    this.v = new Float64Array(nx * (ny + 1)); // horizontal faces, y = j h
    this.psi = new Float64Array((nx + 1) * (ny + 1));
    this.uc = new Float64Array(N);
    this.vc = new Float64Array(N);
    const rng = mulberry32(seed);
    this.util = Array.from({ length: RACK.slots }, () => 0.55 + 0.45 * rng());
    this.params = { heat: 0.6, cooling: 1.5, speed: 0.5, dir: 1, supply: 20 };
    this.time = 0;
    this.clipped = false;
    this.configure();
    this.T.fill(this.params.supply);
  }
  configure(params = {}) {
    Object.assign(this.params, params);
    const { nx, ny, h } = this, P = this.params;
    const U = 0.8 * P.speed * P.dir;
    this.U = U;
    // ψ is pinned to exactly 0 on the boundary (nx·h need not equal W in floating point), so every
    // wall face has exactly zero velocity and the upwind update never reads outside the grid
    for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
      const wall = i === 0 || j === 0 || i === nx || j === ny;
      this.psi[j * (nx + 1) + i] = wall ? 0 : streamfunction(i * h, j * h, U);
    }
    const ps = (i, j) => this.psi[j * (nx + 1) + i];
    for (let j = 0; j < ny; j++) for (let i = 0; i <= nx; i++) this.u[j * (nx + 1) + i] = (ps(i, j + 1) - ps(i, j)) / h;
    for (let j = 0; j <= ny; j++) for (let i = 0; i < nx; i++) this.v[j * nx + i] = -(ps(i + 1, j) - ps(i, j)) / h;
    const sh = (RACK.y1 - RACK.y0) / RACK.slots;
    let maxOut = 0;
    // assign cells to server slots, then scale each slot's source so its *total* heat is the same
    // at every grid resolution (a slot covers only ~2 cells on the coarsest grid)
    const cells = new Float64Array(RACK.slots);
    for (let j = 0; j < ny; j++) {
      const y = (j + 0.5) * h;
      for (let i = 0; i < nx; i++) {
        const x = (i + 0.5) * h, k = j * nx + i;
        this.slot[k] = -1;
        if (x > RACK.x0 && x < RACK.x1 && y > RACK.y0 && y < RACK.y1) {
          const s = Math.min(RACK.slots - 1, Math.floor((y - RACK.y0) / sh));
          this.slot[k] = s;
          cells[s]++;
        }
      }
    }
    const slotArea = (RACK.x1 - RACK.x0) * sh * 0.76; // nominal heated area per server
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const x = (i + 0.5) * h, y = (j + 0.5) * h, k = j * nx + i, s = this.slot[k];
        this.q[k] = s >= 0 ? (P.heat * this.util[s] * Q_SCALE * slotArea) / (cells[s] * h * h) : 0;
        this.kap[k] = x > COIL.x0 && x < COIL.x1 && y > COIL.y0 && y < COIL.y1 ? P.cooling : 0;
        const ue = this.u[j * (nx + 1) + i + 1], uw = this.u[j * (nx + 1) + i];
        const vn = this.v[(j + 1) * nx + i], vs = this.v[j * nx + i];
        this.uc[k] = 0.5 * (ue + uw);
        this.vc[k] = 0.5 * (vn + vs);
        const out = Math.max(0, ue) + Math.max(0, -uw) + Math.max(0, vn) + Math.max(0, -vs);
        if (out > maxOut) maxOut = out;
      }
    }
    // Positivity (discrete maximum principle) for upwind advection + FTCS diffusion:
    // dt * (outflow / h + 4 alpha / h^2) <= 1; we use 0.9 of the limit.
    this.maxOut = maxOut;
    this.dt = 0.9 / (maxOut / h + (4 * ALPHA) / (h * h));
  }
  substep(dt) {
    const { nx, ny, h, T, Tn, u, v, q, kap } = this;
    const Ts = this.params.supply, a = (ALPHA * dt) / (h * h), c = dt / h;
    let clipped = false;
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i, Tk = T[k];
        const uw = u[j * (nx + 1) + i], ue = u[j * (nx + 1) + i + 1];
        const vs = v[j * nx + i], vn = v[(j + 1) * nx + i];
        // upwind fluxes; a neighbour is read only when air actually flows in from it, and wall
        // faces carry exactly zero velocity, so no out-of-range cell is ever touched
        const Fw = uw > 0 ? uw * T[k - 1] : uw < 0 ? uw * Tk : 0;
        const Fe = ue > 0 ? ue * Tk : ue < 0 ? ue * T[k + 1] : 0;
        const Fs = vs > 0 ? vs * T[k - nx] : vs < 0 ? vs * Tk : 0;
        const Fn = vn > 0 ? vn * Tk : vn < 0 ? vn * T[k + nx] : 0;
        // diffusion with zero-flux (adiabatic) walls
        let lap = 0;
        if (i > 0) lap += T[k - 1] - Tk;
        if (i < nx - 1) lap += T[k + 1] - Tk;
        if (j > 0) lap += T[k - nx] - Tk;
        if (j < ny - 1) lap += T[k + nx] - Tk;
        let t = Tk + c * (Fw - Fe + Fs - Fn) + a * lap + dt * q[k];
        if (kap[k] > 0) t = Ts + (t - Ts) * Math.exp(-kap[k] * dt); // exact relaxation in the coil
        if (t > T_MAX) { t = T_MAX; clipped = true; }
        Tn[k] = t;
      }
    }
    this.T = Tn; this.Tn = T;
    this.time += dt;
    if (clipped) this.clipped = true;
  }
  /** Advance simulated time `span` with at most maxSub substeps. Returns substeps used. */
  advance(span, maxSub = 60) {
    const n = Math.min(maxSub, Math.max(1, Math.ceil(span / this.dt)));
    const dt = Math.min(this.dt, span / n);
    for (let s = 0; s < n; s++) this.substep(dt);
    this.lastSub = n;
    this.lastSpan = n * dt;
    return n;
  }
  /** Run toward steady state within a wall-clock budget (ms). */
  equilibrate(budgetMs = 40) {
    const t0 = performance.now();
    let change = Infinity;
    while (performance.now() - t0 < budgetMs) {
      const before = this.T.slice();
      for (let s = 0; s < 40; s++) this.substep(this.dt);
      change = 0;
      for (let k = 0; k < before.length; k++) change = Math.max(change, Math.abs(this.T[k] - before[k]));
      change /= 40 * this.dt; // °C per model time unit
      if (change < 0.02) break;
    }
    return change;
  }
  resetField() {
    this.T.fill(this.params.supply);
    this.time = 0;
    this.clipped = false;
  }
  /** Heat added by servers and removed by the coil (°C · area / time unit); equal at steady state. */
  energy() {
    const { T, q, kap, h } = this, Ts = this.params.supply;
    let qin = 0, qout = 0;
    for (let k = 0; k < T.length; k++) { qin += q[k]; if (kap[k] > 0) qout += kap[k] * (T[k] - Ts); }
    return { qin: qin * h * h, qout: qout * h * h };
  }
  sample(x, y) {
    const { nx, ny, h, T } = this;
    const fx = clamp(x / h - 0.5, 0, nx - 1), fy = clamp(y / h - 0.5, 0, ny - 1);
    const i = Math.min(nx - 2, Math.floor(fx)), j = Math.min(ny - 2, Math.floor(fy));
    const ax = fx - i, ay = fy - j, k = j * nx + i;
    return (T[k] * (1 - ax) + T[k + 1] * ax) * (1 - ay) + (T[k + nx] * (1 - ax) + T[k + nx + 1] * ax) * ay;
  }
  velocity(x, y) {
    const { nx, ny, h } = this;
    const fx = clamp(x / h - 0.5, 0, nx - 1), fy = clamp(y / h - 0.5, 0, ny - 1);
    const i = Math.min(nx - 2, Math.floor(fx)), j = Math.min(ny - 2, Math.floor(fy));
    const ax = fx - i, ay = fy - j, k = j * nx + i;
    const lerp2 = (A) => (A[k] * (1 - ax) + A[k + 1] * ax) * (1 - ay) + (A[k + nx] * (1 - ax) + A[k + nx + 1] * ax) * ay;
    return [lerp2(this.uc), lerp2(this.vc)];
  }
  /** Mean temperature entering (front face) and leaving (back face) each server slot. */
  probes() {
    const { nx, h, T } = this;
    const flow = this.params.dir >= 0;
    const colL = Math.floor(RACK.x0 / h) - 1, colR = Math.ceil(RACK.x1 / h);
    const front = flow ? colL : colR, back = flow ? colR : colL;
    const sums = Array.from({ length: RACK.slots }, () => [0, 0, 0]);
    for (let j = 0; j < this.ny; j++) {
      for (let i = 0; i < nx; i++) {
        const s = this.slot[j * nx + i];
        if (s < 0 || i !== Math.floor(RACK.x0 / h) + 1) continue;
        sums[s][0] += T[j * nx + front]; sums[s][1] += T[j * nx + back]; sums[s][2]++;
      }
    }
    return sums.map(([a, b, n]) => ({ inlet: n ? a / n : NaN, exhaust: n ? b / n : NaN }));
  }
  hottest() {
    let k = 0;
    for (let i = 1; i < this.T.length; i++) if (this.T[i] > this.T[k]) k = i;
    const j = Math.floor(k / this.nx), i = k % this.nx;
    return { T: this.T[k], x: (i + 0.5) * this.h, y: (j + 0.5) * this.h, slot: this.slot[k] };
  }
}

/** Marching-squares segments of iso-ψ (streamlines), in domain coordinates. */
export function streamlines(model, levels) {
  const { nx, ny, h, psi } = model;
  const segs = [];
  const P = (i, j) => psi[j * (nx + 1) + i];
  for (const L of levels) {
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const c = [P(i, j), P(i + 1, j), P(i + 1, j + 1), P(i, j + 1)];
        const xy = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]];
        const pts = [];
        for (let e = 0; e < 4; e++) {
          const a = c[e] - L, b = c[(e + 1) % 4] - L;
          if ((a < 0) !== (b < 0)) {
            const f = a / (a - b);
            const p0 = xy[e], p1 = xy[(e + 1) % 4];
            pts.push([(p0[0] + (p1[0] - p0[0]) * f) * h, (p0[1] + (p1[1] - p0[1]) * f) * h]);
          }
        }
        if (pts.length >= 2) segs.push(pts[0][0], pts[0][1], pts[1][0], pts[1][1]);
        if (pts.length === 4) segs.push(pts[2][0], pts[2][1], pts[3][0], pts[3][1]);
      }
    }
  }
  return segs;
}

const NY = [24, 36, 54];
const TRACERS = [24, 40, 64];
const SIM_RATE = 3; // model time units per second
const CMAP = rampPalette(['#1d3b53', '#2f6f8f', '#7fb3c2', '#e9e4d8', '#e8b45e', '#d9653b', '#a8323e'], 16);
const CMAP_RGB = rampPalette(['#1d3b53', '#2f6f8f', '#7fb3c2', '#e9e4d8', '#e8b45e', '#d9653b', '#a8323e'], 128).map(hexToRgb);
const norm = (T) => clamp((T - T_LO) / (T_HI - T_LO), 0, 1);

export default {
  id: 'thermal',
  title: 'Thermal',
  subtitle: 'heat and airflow around a server rack',
  accent: '#e07a5f',
  concept: 'Heat from servers is carried by moving air to a cooling coil; how fast the loop turns and how hard the coil works set where hot spots form.',
  label: 'Conceptual thermal model · not validated CFD · illustrative research direction',
  canvasLabel: 'Thermal visualization: temperature field and airflow streamlines in a 2-D cross-section with a cooling coil, one server rack and a return plenum.',
  summary: 'A conceptual 2-D cross-section with a cooling coil on the left, one rack of eight servers and a return plenum above; a prescribed circulating airflow carries server heat to the coil while an explicit advection–diffusion solver updates the temperature field.',
  method: [
    'Temperature T obeys ∂T/∂t + u·∇T = α∇²T + q − κ(T − T_s) on a 1.6 × 1 grid (24–54 cells tall), where q is heat from the eight server slots (per-server load varies), κ is the coil strength inside the coil region and T_s the supply temperature. The coil term is applied as an exact exponential relaxation.',
    'Airflow is not solved: it is prescribed by a streamfunction ψ = U·S(x)·Y(y) forming one closed loop (through the rack, up the hot aisle, back through the plenum, down through the coil). Face velocities are finite differences of ψ, so the discrete flow is exactly divergence-free and has zero flux through every wall; streamlines are contours of ψ.',
    'Advection is first-order upwind in flux form, diffusion explicit (FTCS), walls adiabatic. The time step is Δt = 0.9 / (Σ outflow / h + 4α/h²), which keeps every update a convex combination (a discrete maximum principle), so temperatures stay bounded. A hard bound of 90 °C is reported if reached.',
  ],
  limits: [
    'Not computational fluid dynamics: no momentum equation, buoyancy, turbulence, pressure drop or fan curves; the flow pattern is assumed.',
    'Temperatures use an illustrative, uncalibrated °C scale. Nothing here represents a real facility, measured data or validated performance.',
    'First-order upwinding adds numerical diffusion, so fronts look smoother than a higher-order scheme would show.',
  ],
  links: [],
  linksNote: 'No related publications yet: this mode is a conceptual sketch.',

  create(api) {
    let model = null, w = 0, hgt = 0, L = null, segs = [];
    let tracers = [];
    const grid = new GlyphGrid(' .,:;+*x#%'); // non-directional ramp: no '-' / '=' stripes in a 2-D field
    const raster = new FieldRaster();
    const params = { heat: 0.6, cooling: 1.5, speed: 0.5, dir: 1, supply: 20 };
    let lastFrameSub = 0;

    function build() {
      const T = model ? model.T : null;
      const old = model;
      model = new ThermalModel(NY[api.detailIndex()]);
      model.configure(params);
      if (old && T) for (let j = 0; j < model.ny; j++) for (let i = 0; i < model.nx; i++) model.T[j * model.nx + i] = old.sample((i + 0.5) * model.h, (j + 0.5) * model.h);
      else { model.resetField(); model.equilibrate(60); }
      refreshFlow();
      raster.resize(model.nx, model.ny);
    }
    function refreshFlow() {
      const U = Math.abs(model.U);
      segs = U > 1e-6 ? streamlines(model, [0.15, 0.3, 0.45, 0.6, 0.75, 0.9].map((f) => f * model.U)) : [];
      const n = TRACERS[api.detailIndex()];
      const rng = mulberry32(7);
      tracers = Array.from({ length: n }, () => spawn(rng));
    }
    function spawn(rng = Math.random) {
      const x = 0.05 + rng() * (W - 0.1), y = 0.03 + rng() * (H - 0.06);
      return { x, y, age: rng() * 4, tail: [] };
    }
    function reconfigure() {
      model.configure(params);
      refreshFlow();
      if (!api.isRunning()) model.equilibrate(40); // static view shows the new (near-)steady state
    }

    const C = api.controls;
    C.slider({ label: 'Heat load', min: 0, max: 100, step: 5, value: params.heat * 100, format: (v) => `${v} % of max`, onInput: (v) => { params.heat = v / 100; reconfigure(); } });
    C.slider({ label: 'Cooling intensity κ', min: 0.2, max: 4, step: 0.1, value: params.cooling, format: (v) => `${v.toFixed(1)} /t.u.`, onInput: (v) => { params.cooling = v; reconfigure(); } });
    C.radios({ legend: 'Airflow direction', options: [{ value: '1', label: 'Front → back' }, { value: '-1', label: 'Back → front' }], value: '1',
      hint: 'Reverses the whole loop: air then reaches the rack from the hot-aisle side.',
      onChange: (v) => { params.dir = +v; reconfigure(); } });
    C.slider({ label: 'Airflow speed', min: 0, max: 100, step: 5, value: params.speed * 100, format: (v) => `${v} % fan`, hint: 'At 0 % heat only diffuses and the 90 °C bound may be reached.', onInput: (v) => { params.speed = v / 100; reconfigure(); } });
    C.slider({ label: 'Supply (inlet) temperature T_s', min: 14, max: 30, step: 0.5, value: params.supply, format: (v) => `${v.toFixed(1)} °C`, onInput: (v) => { params.supply = v; reconfigure(); } });

    function doLayout() {
      if (w >= 640) {
        const side = 230;
        const s = Math.min((w - side - 16) / W, hgt - 24);
        const fw = s * W, fh = s * H;
        L = { field: { x: 8, y: Math.round((hgt - fh) / 2), w: fw, h: fh }, legend: { x: 8 + fw + 18, y: Math.round((hgt - fh) / 2), w: 12, h: fh, vertical: true }, srv: { x: 8 + fw + 70, y: Math.round((hgt - fh) / 2) - 4, w: w - (8 + fw + 70) - 8, h: fh + 8 } };
      } else {
        const fw = w - 12, fh = fw / W;
        L = { field: { x: 6, y: 6, w: fw, h: fh }, legend: { x: 40, y: fh + 22, w: fw - 70, h: 10, vertical: false }, srv: { x: 6, y: fh + 54, w: fw, h: hgt - fh - 60 } };
      }
      grid.layout(L.field.w, L.field.h, ASCII_FONT[api.detailIndex()], api.surface.dpr);
    }
    const X = (x) => L.field.x + (x / W) * L.field.w;
    const Y = (y) => L.field.y + (1 - y / H) * L.field.h;

    function drawField(ctx) {
      const F = L.field;
      if (api.settings.render === 'ascii') {
        // colour = absolute temperature (legend); glyph density = rise above the supply temperature
        const Ts = params.supply, span = Math.max(5, T_HI - Ts);
        for (let j = 0, k = 0; j < grid.rows; j++) {
          const y = H * (1 - (j + 0.5) * grid.ch / F.h);
          for (let i = 0; i < grid.cols; i++, k++) {
            const T = model.sample(W * ((i + 0.5) * grid.cw / F.w), y);
            const rise = clamp((T - Ts) / span, 0, 1);
            grid.glyph[k] = GlyphGrid.glyphFor(0.06 + 0.94 * Math.pow(rise, 0.8));
            grid.color[k] = Math.min(15, (norm(T) * 16) | 0);
          }
        }
        grid.draw(ctx, F.x, F.y, CMAP);
      } else {
        const d = raster.data, { nx, ny, T } = model;
        for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
          const c = CMAP_RGB[Math.min(127, (norm(T[j * nx + i]) * 128) | 0)], o = ((ny - 1 - j) * nx + i) * 4;
          d[o] = c[0]; d[o + 1] = c[1]; d[o + 2] = c[2]; d[o + 3] = 235;
        }
        raster.blit(ctx, F.x, F.y, F.w, F.h, true);
      }
      ctx.save();
      // streamlines (iso-ψ)
      ctx.strokeStyle = 'rgba(233,228,216,0.28)'; ctx.lineWidth = 1; ctx.setLineDash([3, 3]);
      ctx.beginPath();
      for (let s = 0; s < segs.length; s += 4) { ctx.moveTo(X(segs[s]), Y(segs[s + 1])); ctx.lineTo(X(segs[s + 2]), Y(segs[s + 3])); }
      ctx.stroke();
      ctx.setLineDash([]);
      // tracers
      ctx.fillStyle = THEME.ink; ctx.strokeStyle = 'rgba(233,228,216,0.5)';
      for (const p of tracers) {
        if (p.tail.length > 1) {
          ctx.beginPath(); ctx.moveTo(X(p.tail[0][0]), Y(p.tail[0][1]));
          for (const q of p.tail) ctx.lineTo(X(q[0]), Y(q[1]));
          ctx.stroke();
        }
        ctx.fillRect(X(p.x) - 1, Y(p.y) - 1, 2.2, 2.2);
      }
      // rack, slots, coil
      ctx.strokeStyle = THEME.ink; ctx.lineWidth = 1.2;
      ctx.strokeRect(X(RACK.x0), Y(RACK.y1), X(RACK.x1) - X(RACK.x0), Y(RACK.y0) - Y(RACK.y1));
      ctx.lineWidth = 0.6;
      const sh = (RACK.y1 - RACK.y0) / RACK.slots;
      for (let s = 1; s < RACK.slots; s++) { const y = Y(RACK.y0 + s * sh); ctx.beginPath(); ctx.moveTo(X(RACK.x0), y); ctx.lineTo(X(RACK.x1), y); ctx.stroke(); }
      ctx.strokeStyle = '#7fb3c2'; ctx.lineWidth = 1; ctx.setLineDash([4, 3]);
      ctx.strokeRect(X(COIL.x0), Y(COIL.y1), X(COIL.x1) - X(COIL.x0), Y(COIL.y0) - Y(COIL.y1));
      ctx.restore();
      ctx.strokeStyle = THEME.rule; ctx.strokeRect(F.x + 0.5, F.y + 0.5, F.w - 1, F.h - 1);
      const small = w < 640;
      tag(ctx, small ? 'coil' : `cooling coil · T_s ${params.supply.toFixed(0)} °C`, X((COIL.x0 + COIL.x1) / 2), Y(COIL.y1) - 9, { px: 9, align: 'center', color: '#a9d2dd' });
      tag(ctx, 'rack · servers 1–8', X((RACK.x0 + RACK.x1) / 2), Y(RACK.y1) - 9, { px: 9, align: 'center' });
      if (!small) {
        tag(ctx, 'return plenum', X(W / 2), Y(H) + 10, { px: 9, align: 'center', color: THEME.inkDim });
        tag(ctx, params.dir > 0 ? 'cold aisle' : 'warm side', X(0.48), Y(0.1), { px: 9, align: 'center', color: THEME.inkDim });
        tag(ctx, params.dir > 0 ? 'hot aisle' : 'intake side', X(1.27), Y(0.1), { px: 9, align: 'center', color: THEME.inkDim });
      }
      if (model.clipped) tag(ctx, '90 °C model bound reached', F.x + F.w - 6, F.y + 12, { px: 10, align: 'right', color: '#f0b766' });
      if (api.settings.render === 'ascii' && !small) tag(ctx, 'colour = T · glyph density = rise above T_s', F.x + 6, F.y + F.h - 10, { px: 9, color: THEME.inkDim });
    }

    function drawLegend(ctx) {
      const G = L.legend;
      const n = 64;
      for (let i = 0; i < n; i++) {
        const c = CMAP_RGB[Math.min(127, Math.floor((i / n) * 128))];
        ctx.fillStyle = `rgb(${c.join(',')})`;
        if (G.vertical) ctx.fillRect(G.x, G.y + G.h - ((i + 1) * G.h) / n, G.w, G.h / n + 0.5);
        else ctx.fillRect(G.x + (i * G.w) / n, G.y, G.w / n + 0.5, G.h);
      }
      font(ctx, 9); ctx.fillStyle = THEME.ink;
      [15, 25, 35, 45, 55].forEach((T) => {
        const f = (T - T_LO) / (T_HI - T_LO);
        if (G.vertical) { ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(`${T}`, G.x + G.w + 4, G.y + G.h * (1 - f)); }
        else { ctx.textAlign = 'center'; ctx.textBaseline = 'top'; ctx.fillText(`${T}`, G.x + G.w * f, G.y + G.h + 3); }
      });
      ctx.fillStyle = THEME.inkDim;
      if (G.vertical) { ctx.textAlign = 'left'; ctx.textBaseline = 'bottom'; ctx.fillText('°C*', G.x, G.y - 4); }
      else { ctx.textAlign = 'right'; ctx.textBaseline = 'top'; ctx.fillText('°C*', G.x - 6, G.y); }
    }

    function drawServers(ctx) {
      const S = L.srv;
      const r = panel(ctx, S.x, S.y, S.w, S.h, 'per server: in ○ → out ●', { pad: [22, 12, 30, 34] });
      axes(ctx, r, { x: { min: T_LO, max: T_HI, ticks: [20, 30, 40, 50, 60], label: '°C*' } });
      const pr = model.probes();
      const rowH = r.h / RACK.slots;
      pr.forEach((p, s) => {
        const y = r.y + r.h - rowH * (s + 0.5); // server 1 at the bottom, as in the rack
        const x0 = mapX(r, clamp(p.inlet, T_LO, T_HI), T_LO, T_HI), x1 = mapX(r, clamp(p.exhaust, T_LO, T_HI), T_LO, T_HI);
        ctx.strokeStyle = THEME.inkDim; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke();
        ctx.strokeStyle = '#a9d2dd'; ctx.fillStyle = '#0c0e10';
        ctx.beginPath(); ctx.arc(x0, y, 3.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#e8875f';
        ctx.beginPath(); ctx.arc(x1, y, 3.5, 0, Math.PI * 2); ctx.fill();
        font(ctx, 9); ctx.fillStyle = THEME.ink; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
        ctx.fillText(`${s + 1}`, r.x - 8, y);
      });
      font(ctx, 9); ctx.fillStyle = THEME.inkDim; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
      ctx.fillText('* illustrative scale', S.x + 6, S.y + S.h - 12);
    }

    function stepTracers(span) {
      for (let i = 0; i < tracers.length; i++) {
        const p = tracers[i];
        const [u1, v1] = model.velocity(p.x, p.y);
        const [u2, v2] = model.velocity(p.x + 0.5 * span * u1, p.y + 0.5 * span * v1);
        p.tail.push([p.x, p.y]);
        if (p.tail.length > 7) p.tail.shift();
        p.x += span * u2; p.y += span * v2; p.age += span;
        if (p.age > 8 || p.x < 0.01 || p.x > W - 0.01 || p.y < 0.01 || p.y > H - 0.01 || Math.hypot(u2, v2) < 0.02) tracers[i] = spawn();
      }
    }

    build();

    return {
      resize(nw, nh) { w = nw; hgt = nh; doLayout(); },
      settingsChanged(what) { if (what === 'detail') { build(); doLayout(); } },
      step(dt) {
        const span = SIM_RATE * dt;
        lastFrameSub = model.advance(span, 60);
        stepTracers(model.lastSpan);
      },
      draw() {
        const ctx = api.surface.ctx;
        drawField(ctx);
        drawLegend(ctx);
        drawServers(ctx);
      },
      reset() { model.resetField(); refreshFlow(); },
      readouts() {
        const pr = model.probes().filter((p) => Number.isFinite(p.inlet));
        const mean = (k) => pr.reduce((s, p) => s + p[k], 0) / pr.length;
        const hot = model.hottest();
        const e = model.energy();
        return [
          ['rack inlet (mean)', `${mean('inlet').toFixed(1)} °C*`],
          ['rack exhaust (mean)', `${mean('exhaust').toFixed(1)} °C*`],
          ['hottest air', `${hot.T.toFixed(1)} °C*${hot.slot >= 0 ? ` · server ${hot.slot + 1}` : ''}`],
          ['heat removed / added', e.qin > 0 ? (e.qout / e.qin).toFixed(2) : '—'],
          ['solver', `Δt ${model.dt.toFixed(4)} · ${api.isRunning() ? `${lastFrameSub || '—'} substeps/frame` : 'paused'} · ${model.nx}×${model.ny} grid`],
        ];
      },
      describe() {
        const pr = model.probes().filter((p) => Number.isFinite(p.inlet));
        const mean = (k) => pr.reduce((s, p) => s + p[k], 0) / pr.length;
        const hot = model.hottest();
        const e = model.energy();
        return `Conceptual 2-D model: heat load ${Math.round(params.heat * 100)} %, coil κ ${params.cooling.toFixed(1)}, airflow ${Math.round(params.speed * 100)} % ${params.dir > 0 ? 'front to back' : 'back to front'}, supply ${params.supply.toFixed(1)} °C. Mean rack inlet ${mean('inlet').toFixed(1)} °C and exhaust ${mean('exhaust').toFixed(1)} °C on an illustrative scale; hottest air ${hot.T.toFixed(1)} °C${hot.slot >= 0 ? ` at server ${hot.slot + 1}` : ''}. Heat removed / added ${e.qin > 0 ? (e.qout / e.qin).toFixed(2) : '—'} (≈ 1 at steady state).${model.clipped ? ' The 90 °C model bound was reached.' : ''}`;
      },
      destroy() { raster.release(); model = null; },
    };
  },
};
