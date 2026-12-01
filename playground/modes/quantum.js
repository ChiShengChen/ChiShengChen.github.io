// Quantum — analytic interference of two coherent point sources (complex amplitudes).
// psi = a1 exp(i k r1) + a2 exp(i (k r2 + phi)); I = |psi|^2. Illustrative wave field, not a
// quantum-circuit simulator.
import { TAU, clamp } from '../core/math.js';
import { GlyphGrid, RAMP, ASCII_FONT, THEME, FieldRaster, hexToRgb, rgbToHex } from '../core/renderer.js';
import { panel, axes, polyline, mapX, mapY, tag, font } from '../core/plot.js';

export const XS = 5; // sources sit at x = XS, y = ±d/2; the field spans x in [0, LX] with LX set by the stage width
export const PERIOD = 1.6; // seconds per cycle of the global phase e^{-iωt} (slow, no flicker)

/** psi at t = 0. Returns [Re, Im]. */
export function psi(x, y, p) {
  const k = TAU / p.lambda;
  const r1 = Math.hypot(x - XS, y - p.d / 2);
  const r2 = Math.hypot(x - XS, y + p.d / 2);
  const a2 = p.ratio;
  return [Math.cos(k * r1) + a2 * Math.cos(k * r2 + p.phi), Math.sin(k * r1) + a2 * Math.sin(k * r2 + p.phi)];
}
/** Analytic intensity I = a1² + a2² + 2 a1 a2 cos(k (r2 − r1) + φ) with a1 = 1. */
export function intensityAnalytic(x, y, p) {
  const k = TAU / p.lambda;
  const dr = Math.hypot(x - XS, y + p.d / 2) - Math.hypot(x - XS, y - p.d / 2);
  return 1 + p.ratio * p.ratio + 2 * p.ratio * Math.cos(k * dr + p.phi);
}
export const visibilityTheory = (a2) => (2 * a2) / (1 + a2 * a2);

/** Sample the screen at x = xScreen over [y0, y1]; measure fringe spacing and visibility. */
export function screenProfile(p, xScreen, y0, y1, n = 400) {
  const ys = new Float64Array(n), I = new Float64Array(n);
  const Imax = (1 + p.ratio) ** 2;
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < n; i++) {
    ys[i] = y0 + ((y1 - y0) * i) / (n - 1);
    const [re, im] = psi(xScreen, ys[i], p);
    I[i] = (re * re + im * im) / Imax;
    lo = Math.min(lo, I[i]); hi = Math.max(hi, I[i]);
  }
  // local maxima near the centre -> mean spacing; visibility needs an interior max and min
  const peaks = [];
  let interiorMin = 0;
  for (let i = 1; i < n - 1; i++) {
    if (I[i] >= I[i - 1] && I[i] > I[i + 1] && I[i] > lo + 0.5 * (hi - lo)) peaks.push(ys[i]);
    if (I[i] <= I[i - 1] && I[i] < I[i + 1]) interiorMin++;
  }
  const central = peaks.filter((y) => Math.abs(y) < (y1 - y0) / 4);
  let spacing = NaN;
  const use = central.length >= 2 ? central : peaks;
  if (use.length >= 2) spacing = (use[use.length - 1] - use[0]) / (use.length - 1);
  const fullFringe = peaks.length >= 1 && interiorMin >= 1;
  return { ys, I, visibility: fullFringe && hi + lo > 0 ? (hi - lo) / (hi + lo) : NaN, spacing, peaks };
}

const VIEWS = { re: 'Re ψ (instantaneous real part)', intensity: '|ψ|² intensity', phase: 'arg ψ phase' };

function hsl(h, s, l) {
  const a = s * Math.min(l, 1 - l);
  const f = (n) => { const k = (n + h / 30) % 12; return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
  return rgbToHex([f(0) * 255, f(8) * 255, f(4) * 255]);
}
// one atlas palette: 0 ink (Re > 0), 1 lavender (Re < 0), 2–7 intensity ramp, 8–19 phase hues
const LAV = '#b3a7e6';
const PALETTE = ['#e9e4d8', LAV, '#6f6a63', '#8f8a81', '#aba69c', '#c8c2b6', '#dcd6ca', '#f2ede2', ...Array.from({ length: 12 }, (_, i) => hsl(i * 30, 0.5, 0.68))];
const PHASE_RGB = Array.from({ length: 360 }, (_, i) => hexToRgb(hsl(i, 0.55, 0.62)));

export default {
  id: 'quantum',
  title: 'Quantum',
  subtitle: 'wave function and interference',
  accent: '#a99bdc',
  concept: 'Two complex amplitudes add before they are squared: their relative phase decides where the waves cancel.',
  label: 'Analytic two-source interference · illustrative · not a quantum-circuit simulator',
  canvasLabel: 'Quantum visualization: interference field of two coherent point sources with a detection screen and its intensity profile.',
  summary: 'An analytic interference field ψ = a₁e^{ikr₁} + a₂e^{i(kr₂+φ)} from two coherent point sources, shown as its real part, its intensity |ψ|² or its phase, with the relative intensity along a screen on the right.',
  method: [
    'ψ(x, y) = a₁ e^{i k r₁} + a₂ e^{i(k r₂ + φ)}, with k = 2π/λ and r₁, r₂ the distances to the sources at (5 u, ±d/2). a₁ = 1 and a₂ is set by the amplitude ratio. The sources are idealised: coherent, monochromatic, with no geometric spreading (amplitude does not fall off with distance).',
    'Re ψ is drawn with the global time factor e^{−iωt}, so crests travel outward; |ψ|² = a₁² + a₂² + 2a₁a₂ cos(k(r₂ − r₁) + φ) does not depend on t, so the intensity view is stationary by construction. Intensity is shown as I/(a₁ + a₂)², a relative intensity in [0, 1]: it is not normalised and is not a probability.',
    'The screen profile is I(y)/(a₁ + a₂)² sampled at 400 points along the dashed screen line (x = L_x − 1, so L = L_x − 6 from the sources; L_x is 60 u on wide screens, less on narrow ones). In the ASCII view each glyph cell shows ψ averaged over 2 × 4 sub-samples (a box filter) to avoid aliasing. Fringe spacing is measured from its maxima and compared with the small-angle estimate λL/d; visibility (I_max − I_min)/(I_max + I_min) is compared with 2a₁a₂/(a₁² + a₂²).',
  ],
  limits: [
    'Scalar 2-D wave field: no slits, no diffraction envelope, no 1/√r spreading, no measurement or decoherence.',
    'The small-angle spacing λL/d assumes L ≫ d and |y| ≪ L; the measured value differs when those fail, which is expected.',
    'This visualises superposition and phase only. It is not a many-qubit simulation and says nothing about quantum advantage.',
  ],
  links: [
    { title: 'Quantum Adaptive Self-Attention for Quantum Transformer Models (QASA)', venue: 'Quantum Science and Technology, 2026', href: 'https://doi.org/10.1088/2058-9565/ae8b21' },
    { title: 'Exploring the potential of QEEGNet for cross-task and cross-dataset EEG encoding with quantum machine learning', venue: 'Journal of Signal Processing Systems, 2026', href: 'https://doi.org/10.1007/s11265-025-01979-2' },
    { title: 'Quantum-enhanced channel mixing in RWKV models for time series forecasting (QuantumRWKV)', venue: 'arXiv preprint, 2025', href: 'https://arxiv.org/abs/2505.13524' },
    { title: 'Unraveling quantum environments: Transformer-assisted learning in Lindblad dynamics', venue: 'Physical Review A, 2025', href: 'https://doi.org/10.1103/gsxk-45mk' },
  ],

  create(api) {
    const p = { lambda: 3, phi: 0, d: 14, ratio: 1 };
    let LX = 60, xScreen = 59;
    let view = 're', phasors = false, t = 0;
    let w = 0, hgt = 0, field = null, prof = null, LY = 30;
    const grid = new GlyphGrid();
    const raster = new FieldRaster();
    let cache = null; // per-cell Re ψ0, Im ψ0
    let profile = null;

    function doLayout() {
      const pw = w >= 640 ? Math.max(150, Math.round(w * 0.22)) : Math.round(w * 0.3);
      field = { x: 0, y: 0, w: w - pw, h: hgt };
      prof = { x: w - pw, y: 0, w: pw, h: hgt };
      LX = clamp(Math.round(field.w / 12.5), 24, 60); // keep ≥ ~12 px per length unit
      xScreen = LX - 1;
      LY = (LX * field.h) / field.w;
      grid.layout(field.w, field.h, ASCII_FONT[api.detailIndex()], api.surface.dpr);
      const cell = [5, 3, 2][api.detailIndex()];
      raster.resize(Math.max(8, Math.round(field.w / cell)), Math.max(8, Math.round(field.h / cell)));
      cache = null;
    }
    const toX = (px) => (px / field.w) * LX;
    const toY = (py) => (0.5 - py / field.h) * LY;
    const fromX = (x) => field.x + (x / LX) * field.w;
    const fromY = (y) => field.y + (0.5 - y / LY) * field.h;

    function buildCache() {
      const ascii = api.settings.render === 'ascii';
      const cols = ascii ? grid.cols : raster.cols, rows = ascii ? grid.rows : raster.rows;
      const cw = field.w / cols, ch = field.h / rows;
      const A = new Float32Array(cols * rows), B = new Float32Array(cols * rows);
      // box filter: average ψ over sx × sy sub-samples per cell (ASCII cells are ~2× taller than wide)
      const sx = ascii ? 2 : 1, sy = ascii ? 4 : 1;
      for (let j = 0, k = 0; j < rows; j++) {
        for (let i = 0; i < cols; i++, k++) {
          let re = 0, im = 0;
          for (let b = 0; b < sy; b++) {
            const y = toY((j + (b + 0.5) / sy) * ch);
            for (let a = 0; a < sx; a++) {
              const v = psi(toX((i + (a + 0.5) / sx) * cw), y, p);
              re += v[0]; im += v[1];
            }
          }
          A[k] = re / (sx * sy); B[k] = im / (sx * sy);
        }
      }
      cache = { A, B, cols, rows, ascii, key: `${p.lambda}|${p.phi}|${p.d}|${p.ratio}|${LX}` };
      profile = screenProfile(p, xScreen, -LY / 2, LY / 2);
    }
    function ensureCache() {
      const ascii = api.settings.render === 'ascii';
      if (!cache || cache.ascii !== ascii || cache.key !== `${p.lambda}|${p.phi}|${p.d}|${p.ratio}|${LX}`) buildCache();
    }

    // ---- controls ----
    const C = api.controls;
    C.radios({ legend: 'Quantity shown', options: Object.entries(VIEWS).map(([value, label]) => ({ value, label: label.split(' (')[0] })), value: view, wide: true,
      hint: 'Re ψ moves in time; |ψ|² is stationary; arg ψ is colour (hue wheel) with optional phasor needles.',
      onChange: (v) => { view = v; } });
    C.slider({ label: 'Wavelength λ', min: 2, max: 10, step: 0.1, value: p.lambda, format: (v) => `${v.toFixed(1)} u`, onInput: (v) => { p.lambda = v; } });
    C.slider({ label: 'Relative phase φ', min: 0, max: 360, step: 5, value: 0, format: (v) => `${v}° (${(v / 180).toFixed(2)}π)`, onInput: (v) => { p.phi = (v * Math.PI) / 180; } });
    C.slider({ label: 'Source separation d', min: 2, max: 24, step: 0.5, value: p.d, format: (v) => `${v.toFixed(1)} u`, onInput: (v) => { p.d = v; } });
    C.slider({ label: 'Amplitude ratio a₂/a₁', min: 0, max: 1, step: 0.05, value: p.ratio, format: (v) => v.toFixed(2), onInput: (v) => { p.ratio = v; } });
    C.checkbox({ label: 'Phasor needles (angle = arg ψ, length ∝ |ψ|)', checked: phasors, onChange: (v) => { phasors = v; } });

    function drawField(ctx) {
      ensureCache();
      const th = (TAU * t) / PERIOD, c = Math.cos(th), s = Math.sin(th);
      const amax = 1 + p.ratio;
      const { A, B } = cache;
      if (cache.ascii) {
        const n = grid.cols * grid.rows;
        for (let k = 0; k < n; k++) {
          const re = A[k] * c + B[k] * s, im = B[k] * c - A[k] * s;
          let g, col;
          if (view === 're') {
            // crests: full density ramp in ink; troughs: at most ':' in lavender; nodes stay blank
            if (re >= 0) { g = GlyphGrid.glyphFor(0.1 + 0.9 * Math.pow(re / amax, 0.85)); col = 0; }
            else { g = GlyphGrid.glyphFor(Math.min(0.29, (-0.32 * re) / amax)); col = 1; }
          } else if (view === 'intensity') {
            const v = (re * re + im * im) / (amax * amax);
            g = GlyphGrid.glyphFor(v);
            col = 2 + Math.min(5, (v * 6) | 0);
          } else {
            const v = Math.sqrt(re * re + im * im) / amax;
            g = GlyphGrid.glyphFor(0.15 + 0.85 * v);
            col = 8 + ((((Math.atan2(im, re) / TAU) * 12 + 12.5) | 0) % 12);
          }
          grid.glyph[k] = g; grid.color[k] = col;
        }
        grid.draw(ctx, field.x, field.y, PALETTE);
      } else {
        const d = raster.data, n = raster.cols * raster.rows;
        const ink = [233, 228, 216], lav = hexToRgb(LAV);
        for (let k = 0, o = 0; k < n; k++, o += 4) {
          const re = A[k] * c + B[k] * s, im = B[k] * c - A[k] * s;
          let r, g, b;
          if (view === 're') {
            const v = re / amax, m = Math.abs(v), base = v >= 0 ? ink : lav;
            r = 12 + (base[0] - 12) * m; g = 14 + (base[1] - 14) * m; b = 16 + (base[2] - 16) * m;
          } else if (view === 'intensity') {
            const v = Math.pow((re * re + im * im) / (amax * amax), 0.8);
            r = 12 + 221 * v; g = 14 + 214 * v; b = 16 + 200 * v;
          } else {
            const v = Math.sqrt(re * re + im * im) / amax;
            const hue = PHASE_RGB[(((Math.atan2(im, re) * 180) / Math.PI + 360) | 0) % 360];
            r = 12 + (hue[0] - 12) * v; g = 14 + (hue[1] - 14) * v; b = 16 + (hue[2] - 16) * v;
          }
          d[o] = r; d[o + 1] = g; d[o + 2] = b; d[o + 3] = 255;
        }
        raster.blit(ctx, field.x, field.y, field.w, field.h, true);
      }
      if (phasors) drawPhasors(ctx, c, s, amax);
      // sources, screen, separation bracket
      const sx = fromX(XS);
      [[p.d / 2, 'S₁'], [-p.d / 2, 'S₂']].forEach(([y, name], i) => {
        const py = fromY(y);
        ctx.strokeStyle = THEME.ink; ctx.fillStyle = '#0c0e10'; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(sx, py, 4.5, 0, TAU); ctx.fill(); ctx.stroke();
        tag(ctx, i ? `${name} a₂=${p.ratio.toFixed(2)}, φ=${Math.round((p.phi * 180) / Math.PI)}°` : `${name} a₁=1`, sx + 9, py + (i ? 10 : -10), { px: 10 });
      });
      ctx.save();
      ctx.strokeStyle = THEME.inkDim; ctx.setLineDash([2, 3]);
      ctx.beginPath(); ctx.moveTo(sx - 12, fromY(p.d / 2)); ctx.lineTo(sx - 12, fromY(-p.d / 2)); ctx.stroke();
      ctx.setLineDash([4, 4]);
      const scx = fromX(xScreen);
      ctx.beginPath(); ctx.moveTo(scx, field.y); ctx.lineTo(scx, field.y + field.h); ctx.stroke();
      ctx.restore();
      tag(ctx, `d=${p.d.toFixed(1)}`, sx - 16, fromY(0), { px: 9, align: 'right', color: THEME.inkDim });
      tag(ctx, 'screen', scx - 4, field.y + 12, { px: 9, align: 'right', color: THEME.inkDim });
      tag(ctx, `${VIEWS[view]} · λ = ${p.lambda.toFixed(1)} u`, field.x + 8, field.y + field.h - 12, { px: 10 });
      if (view === 'phase') drawWheel(ctx, field.x + field.w - 40, field.y + field.h - 40);
    }

    function drawPhasors(ctx, c, s, amax) {
      const step = w < 640 ? 26 : 30;
      ctx.save();
      ctx.strokeStyle = THEME.ink; ctx.fillStyle = THEME.ink; ctx.lineWidth = 1.2;
      ctx.beginPath();
      for (let py = step / 2; py < field.h; py += step) {
        for (let px = step / 2; px < field.w; px += step) {
          const [a, b] = psi(toX(px), toY(py), p);
          const re = a * c + b * s, im = b * c - a * s;
          const len = (Math.hypot(re, im) / amax) * step * 0.46;
          const ang = Math.atan2(im, re);
          const x0 = field.x + px, y0 = field.y + py;
          ctx.moveTo(x0, y0);
          ctx.lineTo(x0 + Math.cos(ang) * len, y0 - Math.sin(ang) * len); // screen y points down
          ctx.rect(x0 - 1, y0 - 1, 2, 2);
        }
      }
      ctx.stroke();
      ctx.restore();
    }

    function drawWheel(ctx, cx, cy) {
      const r = 22;
      for (let a = 0; a < 360; a += 6) {
        ctx.strokeStyle = hsl(a, 0.55, 0.62);
        ctx.lineWidth = 6;
        ctx.beginPath(); ctx.arc(cx, cy, r, (-a * Math.PI) / 180, (-(a + 7) * Math.PI) / 180, true); ctx.stroke();
      }
      font(ctx, 9); ctx.fillStyle = THEME.ink; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('0', cx + r + 10, cy); ctx.fillText('π', cx - r - 9, cy); ctx.fillText('π/2', cx, cy - r - 9);
      ctx.fillText('arg ψ', cx, cy);
    }

    function drawProfile(ctx) {
      const r = panel(ctx, prof.x + 6, prof.y + 8, prof.w - 14, prof.h - 16, prof.w < 160 ? 'I/(a₁+a₂)²' : 'screen · I/(a₁+a₂)²', { pad: [22, 8, 26, 10] });
      // vertical axis is the field's y axis: map with the same transform as the field
      const yAt = (y) => fromY(y);
      ctx.save();
      ctx.beginPath(); ctx.rect(r.x, r.y, r.w, r.h); ctx.clip();
      ctx.strokeStyle = THEME.grid;
      [0, 0.5, 1].forEach((v) => { const x = r.x + v * r.w; ctx.beginPath(); ctx.moveTo(x, r.y); ctx.lineTo(x, r.y + r.h); ctx.stroke(); });
      // small-angle predicted maxima: y_m = (m − φ/2π) λ L / d
      const L = xScreen - XS;
      ctx.strokeStyle = '#a99bdc'; ctx.lineWidth = 1;
      for (let m = -30; m <= 30; m++) {
        const y = ((m - p.phi / TAU) * p.lambda * L) / p.d;
        if (Math.abs(y) > LY / 2) continue;
        const py = yAt(y);
        ctx.beginPath(); ctx.moveTo(r.x + r.w - 8, py); ctx.lineTo(r.x + r.w, py); ctx.stroke();
      }
      ctx.strokeStyle = THEME.ink; ctx.lineWidth = 1.3;
      ctx.beginPath();
      for (let i = 0; i < profile.ys.length; i++) {
        const x = r.x + profile.I[i] * r.w, py = yAt(profile.ys[i]);
        if (i) ctx.lineTo(x, py); else ctx.moveTo(x, py);
      }
      ctx.stroke();
      ctx.restore();
      font(ctx, 9); ctx.fillStyle = THEME.inkDim; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
      ctx.fillText('0', r.x, r.y + r.h + 3); ctx.fillText('1', r.x + r.w, r.y + r.h + 3);
      ctx.textAlign = 'left';
      ctx.fillText('ticks: λL/d maxima', r.x, r.y + r.h + 13);
    }

    function stats() {
      ensureCache();
      const L = xScreen - XS;
      return {
        predicted: (p.lambda * L) / p.d,
        measured: profile.spacing,
        vis: profile.visibility,
        visTh: visibilityTheory(p.ratio),
        centre: (1 + p.ratio ** 2 + 2 * p.ratio * Math.cos(p.phi)) / (1 + p.ratio) ** 2,
      };
    }

    return {
      resize(nw, nh) { w = nw; hgt = nh; doLayout(); },
      settingsChanged() { doLayout(); },
      step(dt) { t += dt; },
      draw() {
        const ctx = api.surface.ctx;
        drawField(ctx);
        drawProfile(ctx);
      },
      reset() { t = 0; },
      readouts() {
        const s = stats();
        return [
          ['k = 2π/λ', `${(TAU / p.lambda).toFixed(3)} rad/u`],
          ['fringe spacing on screen', `${Number.isFinite(s.measured) ? s.measured.toFixed(2) : '—'} u measured · ${s.predicted.toFixed(2)} u λL/d`],
          ['visibility', `${Number.isFinite(s.vis) ? s.vis.toFixed(2) : 'n/a (< 1 fringe on screen)'} measured · ${s.visTh.toFixed(2)} theory`],
          ['I/(a₁+a₂)² at y = 0', s.centre.toFixed(2)],
        ];
      },
      describe() {
        const s = stats();
        return `Two coherent point sources ${p.d.toFixed(1)} u apart with wavelength ${p.lambda.toFixed(1)} u, relative phase ${Math.round((p.phi * 180) / Math.PI)}° and amplitude ratio ${p.ratio.toFixed(2)}; showing ${VIEWS[view]}. On the screen, bright fringes are ${Number.isFinite(s.measured) ? s.measured.toFixed(2) : 'not resolvable'} u apart (small-angle estimate ${s.predicted.toFixed(2)} u) with visibility ${Number.isFinite(s.vis) ? s.vis.toFixed(2) : 'not measurable (less than one full fringe on the screen)'} (theory ${s.visTh.toFixed(2)}). Relative intensity at the centre line: ${s.centre.toFixed(2)}.`;
      },
      destroy() { raster.release(); cache = null; },
    };
  },
};
