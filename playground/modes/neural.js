// Neural — synthetic multichannel EEG, its amplitude spectrum, and a stylised brain point cloud.
// Everything here is generated: no recordings, no source localisation.
import { TAU, clamp, smoothstep, mulberry32, gaussianSource, hashGauss, amplitudeSpectrum, hann, orbitMatrix, projectPoint } from '../core/math.js';
import { GlyphGrid, ASCII_FONT, THEME, rampPalette, hexToRgb } from '../core/renderer.js';
import { panel, axes, polyline, mapX, mapY, tag, font, niceTicks } from '../core/plot.js';

export const FS = 256; // Hz
export const WINDOW = 512; // spectrum window: 2 s, df = 0.5 Hz
export const TRACE = 1024; // 4 s of samples kept per channel
const SEED = 20261201;

/** Illustrative band limits (Hz); conventions vary between studies. Gamma capped at 45 Hz here. */
export const BANDS = [
  { id: 'delta', sym: 'δ', name: 'Delta', lo: 1, hi: 4 },
  { id: 'theta', sym: 'θ', name: 'Theta', lo: 4, hi: 8 },
  { id: 'alpha', sym: 'α', name: 'Alpha', lo: 8, hi: 13 },
  { id: 'beta', sym: 'β', name: 'Beta', lo: 13, hi: 30 },
  { id: 'gamma', sym: 'γ', name: 'Gamma', lo: 30, hi: 45 },
];

// approximate 10–20 scalp directions (x right, y up, z anterior)
export const CHANNELS = [
  ['Fp1', -0.31, 0.3, 0.95], ['Fp2', 0.31, 0.3, 0.95],
  ['C3', -0.72, 0.69, 0.02], ['C4', 0.72, 0.69, 0.02],
  ['P3', -0.52, 0.66, -0.55], ['P4', 0.52, 0.66, -0.55],
  ['O1', -0.3, 0.3, -0.95], ['O2', 0.3, 0.3, -0.95],
].map(([name, x, y, z]) => { const n = Math.hypot(x, y, z); return { name, dir: [x / n, y / n, z / n] }; });

/** Illustrative spatial weighting of each band's rhythm (e.g. posterior alpha), in [0.25, 1]. */
export function bandWeight(bandId, [x, y, z]) {
  switch (bandId) {
    case 'delta': return clamp(0.55 + 0.45 * z, 0.25, 1);
    case 'theta': return clamp(0.5 + 0.35 * z + 0.3 * (1 - Math.abs(x)), 0.25, 1);
    case 'alpha': return clamp(0.4 - 0.6 * z, 0.25, 1);
    case 'beta': return clamp(0.35 + 0.65 * (1 - Math.abs(z)) * Math.abs(x), 0.25, 1);
    default: return 0.7 + 0.1 * y;
  }
}

/**
 * Deterministic synthetic EEG. Channel c at sample n (t = n / FS):
 *   background (40 fixed-phase sinusoids, 0.5–45 Hz, amplitude ∝ 1/f, RMS ≈ 6 µV)
 * + A · w(c, band) · env_c(t) · sin(2π f_c t + φ_c)   (band rhythm, slow envelope 0.3–1)
 * + slow drift (0.07 and 0.13 Hz) + noise σ · N(0, 1)  (hash-seeded, so samples can be regenerated)
 */
export class SyntheticEEG {
  constructor(seed = SEED) {
    const rng = mulberry32(seed);
    this.seed = seed;
    this.ch = CHANNELS.map(() => {
      const K = 40;
      const f = new Float64Array(K), a = new Float64Array(K), p = new Float64Array(K);
      let ss = 0;
      for (let k = 0; k < K; k++) {
        f[k] = 0.5 * Math.pow(90, (k + rng()) / K); // log-spaced 0.5–45 Hz
        a[k] = 1 / f[k];
        p[k] = rng() * TAU;
        ss += (a[k] * a[k]) / 2;
      }
      const norm = 6 / Math.sqrt(ss);
      for (let k = 0; k < K; k++) a[k] *= norm;
      return {
        f, a, p,
        peak: BANDS.map((b) => b.lo + (0.3 + 0.4 * rng()) * (b.hi - b.lo)),
        phase: rng() * TAU,
        envF: 0.1 + 0.12 * rng(),
        envP: rng() * TAU,
        drift: [rng() * TAU, rng() * TAU],
      };
    });
    this.params = { band: 'alpha', amplitude: 24, noise: 5 };
  }
  bandIndex() {
    return BANDS.findIndex((b) => b.id === this.params.band);
  }
  envelope(c, t) {
    const ch = this.ch[c];
    return 0.65 + 0.35 * Math.sin(TAU * ch.envF * t + ch.envP); // slow envelope in [0.3, 1]
  }
  /** Instantaneous band-rhythm amplitude (µV) for channel c at time t. */
  rhythmAmplitude(c, t) {
    return this.params.amplitude * bandWeight(this.params.band, CHANNELS[c].dir) * this.envelope(c, t);
  }
  /** Parameter-independent part of sample n: 1/f background plus slow drift (µV). */
  background(c, n) {
    const t = n / FS, ch = this.ch[c];
    let s = 0;
    for (let k = 0; k < ch.f.length; k++) s += ch.a[k] * Math.sin(TAU * ch.f[k] * t + ch.p[k]);
    return s + 4 * Math.sin(TAU * 0.07 * t + ch.drift[0]) + 2 * Math.sin(TAU * 0.13 * t + ch.drift[1]);
  }
  /** Band rhythm at sample n (µV); depends on the band and amplitude settings. */
  rhythm(c, n, bandIdx = this.bandIndex()) {
    const t = n / FS, ch = this.ch[c];
    return this.rhythmAmplitude(c, t) * Math.sin(TAU * ch.peak[bandIdx] * t + ch.phase);
  }
  /** Unit-variance noise at sample n; scaled by the noise setting. */
  noiseUnit(c, n) {
    return hashGauss(this.seed + 7919 * (c + 1), n);
  }
  sample(c, n) {
    return this.background(c, n) + this.rhythm(c, n) + this.params.noise * this.noiseUnit(c, n);
  }
}

/**
 * The last `length` samples of every channel, newest at index length − 1. Background and noise do
 * not depend on the settings, so they are computed once per sample and cached; a settings change
 * only recomposes the rhythm (refresh), which keeps slider drags cheap. Values equal sample().
 */
export class EEGBuffer {
  constructor(eeg, length = TRACE) {
    this.eeg = eeg;
    this.length = length;
    this.ring = CHANNELS.map(() => new Float32Array(length));
    this.bg = CHANNELS.map(() => new Float64Array(length));
    this.nz = CHANNELS.map(() => new Float64Array(length));
    this.head = null; // index of the newest sample held
  }
  slot(n) {
    return ((n % this.length) + this.length) % this.length;
  }
  compose(c, n, k, bandIdx) {
    const e = this.eeg;
    this.ring[c][k] = this.bg[c][k] + e.rhythm(c, n, bandIdx) + e.params.noise * this.nz[c][k];
  }
  /** Hold samples (last − length, last]; only samples not held yet are computed. */
  advanceTo(last) {
    const fresh = this.head === null || last < this.head || last - this.head >= this.length;
    const from = fresh ? last - this.length + 1 : this.head + 1;
    const bandIdx = this.eeg.bandIndex();
    for (let n = from; n <= last; n++) {
      const k = this.slot(n);
      for (let c = 0; c < CHANNELS.length; c++) {
        this.bg[c][k] = this.eeg.background(c, n);
        this.nz[c][k] = this.eeg.noiseUnit(c, n);
        this.compose(c, n, k, bandIdx);
      }
    }
    this.head = last;
  }
  /** Settings changed: recompose the held samples from the cached background and noise. */
  refresh() {
    if (this.head === null) return;
    const bandIdx = this.eeg.bandIndex();
    for (let n = this.head - this.length + 1; n <= this.head; n++) {
      const k = this.slot(n);
      for (let c = 0; c < CHANNELS.length; c++) this.compose(c, n, k, bandIdx);
    }
  }
  /** Sample i of channel c, i = 0 oldest … length − 1 newest. */
  at(c, i) {
    return this.ring[c][this.slot(this.head - this.length + 1 + i)];
  }
}

/** Brain-like point cloud: two gyrified hemispheres plus a striated cerebellum (seeded, stylised). */
export function brainCloud(count, seed = SEED) {
  const rng = mulberry32(seed ^ 0x51ed), g = gaussianSource(rng);
  const pos = new Float32Array(count * 3), nrm = new Float32Array(count * 3), fold = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    let ux, uy, uz, m;
    do { ux = g(); uy = g(); uz = g(); m = Math.hypot(ux, uy, uz); } while (m < 1e-6);
    ux /= m; uy /= m; uz /= m;
    let x, y, z, nx, ny, nz;
    if (i < count * 0.13) {
      // cerebellum: low, posterior, with fine horizontal folia
      const fol = 1 + 0.05 * Math.sin(42 * uy + 6 * ux);
      x = 0.5 * ux * fol; y = -0.33 + 0.19 * uy * fol; z = -0.5 + 0.28 * uz * fol;
      nx = ux / 0.5; ny = uy / 0.19; nz = uz / 0.28;
      fold[i] = clamp((fol - 1) / 0.05, -1, 1);
    } else {
      // Hemisphere: lateral half-ellipsoid (88 % of points) plus a nearly flat medial face.
      const side = i % 2 ? 1 : -1;
      const lateral = rng() < 0.88;
      ux = lateral ? side * Math.abs(ux) : -side * Math.abs(ux);
      const rx = lateral ? 0.66 : 0.05;
      // lower profile: frontal lobe sits high, temporal lobe hangs low, occipital rests on the cerebellum
      const temporalDrop = 0.3 * Math.exp(-(((uz + 0.02) / 0.32) ** 2)) * (lateral ? 0.4 + 0.6 * Math.abs(ux) : 0.2);
      const frontalLift = 0.22 * smoothstep(0.3, 0.85, uz);
      const below = uy < 0 ? clamp(0.5 + temporalDrop - frontalLift, 0.25, 0.9) : 1;
      const gyri = 1 + 0.05 * Math.sin(5 * uy + 2 * uz + side) * Math.sin(5.5 * uz - ux);
      x = side * 0.025 + rx * ux * (lateral ? gyri : 1);
      y = 0.08 + 0.6 * uy * below * gyri;
      z = 0.82 * uz * gyri * (uz < 0 ? 0.95 : 1);
      nx = ux / rx; ny = uy / (0.6 * below); nz = uz / 0.82;
      // landmark grooves on the lateral surface: lateral (Sylvian) fissure and central sulcus
      const sylvian = uz > -0.35 && uz < 0.62 && Math.abs(uy - (-0.04 + 0.3 * uz)) < 0.075;
      const central = uy > 0.1 && Math.abs(uz - (0.12 - 0.3 * uy)) < 0.06;
      fold[i] = !lateral ? -0.3 : sylvian || central ? -1 : clamp((gyri - 1) / 0.05, -1, 1); // sulci render darker
    }
    const nm = Math.hypot(nx, ny, nz);
    pos.set([x, y, z], i * 3);
    nrm.set([nx / nm, ny / nm, nz / nm], i * 3);
  }
  // Gaussian distance weights from every point to the 8 electrode sites (for the envelope glow)
  const E = CHANNELS.map((c) => [c.dir[0] * 0.72, 0.05 + c.dir[1] * 0.62, c.dir[2] * 0.86]);
  const wts = new Float32Array(count * CHANNELS.length);
  for (let i = 0; i < count; i++) {
    let sum = 0;
    for (let c = 0; c < E.length; c++) {
      const d2 = (pos[i * 3] - E[c][0]) ** 2 + (pos[i * 3 + 1] - E[c][1]) ** 2 + (pos[i * 3 + 2] - E[c][2]) ** 2;
      const w = Math.exp(-d2 / (2 * 0.3 * 0.3));
      wts[i * E.length + c] = w;
      sum += w;
    }
    const cover = Math.min(1, sum * 1.6); // fade the glow far from any electrode
    for (let c = 0; c < E.length; c++) wts[i * E.length + c] = sum > 0 ? (wts[i * E.length + c] / sum) * cover : 0;
  }
  return { count, pos, nrm, fold, wts, electrodes: E.map((e) => e.map((v) => v * 1.12)) };
}

/**
 * Which samples to draw for a trace of n samples spread over `cols` pixel columns. With room for
 * every sample (n ≤ 2·cols) all are kept. Otherwise min/max decimation: the first and last sample,
 * plus each column's minimum and maximum in time order, so every column keeps its full vertical
 * extent (no peak is lost) with at most two vertices. Writes indices into `out`
 * (length ≥ n + 2) and returns how many were written.
 */
export function traceVertices(value, n, cols, out) {
  let k = 0;
  if (n <= 2 * cols) {
    for (let i = 0; i < n; i++) out[k++] = i;
    return k;
  }
  out[k++] = 0;
  let start = 1;
  for (let col = 0; col < cols; col++) {
    const end = Math.min(n, Math.round(((col + 1) * (n - 1)) / cols) + 1);
    if (end <= start) continue;
    let iLo = start, iHi = start, lo = value(start), hi = lo;
    for (let i = start + 1; i < end; i++) {
      const v = value(i);
      if (v < lo) { lo = v; iLo = i; } else if (v > hi) { hi = v; iHi = i; }
    }
    out[k++] = Math.min(iLo, iHi);
    if (iLo !== iHi) out[k++] = Math.max(iLo, iHi);
    start = end;
  }
  if (out[k - 1] !== n - 1) out[k++] = n - 1;
  return k;
}

const POINTS = [1800, 3600, 6400];
const LIGHT = (() => { const l = [-0.45, 0.55, 0.7], m = Math.hypot(...l); return l.map((v) => v / m); })();

export default {
  id: 'neural',
  title: 'Neural',
  subtitle: 'EEG and brain signals',
  accent: '#7fb8a4',
  concept: 'A brain rhythm is a band of frequencies: change the band and watch the waveform and its spectrum move together.',
  label: 'Synthetic EEG · illustrative neural visualization · not clinical data',
  canvasLabel: 'Neural visualization: a rotating stylised brain point cloud, eight synthetic EEG traces and their amplitude spectrum.',
  summary: 'Eight synthetic EEG channels (sum of a 1/f-like background, a rhythm in the selected frequency band, slow drift and noise) are plotted as traces with their FFT amplitude spectrum, next to a stylised brain point cloud whose brightness follows the synthetic band envelope near each electrode.',
  method: [
    'Each channel is sampled at 256 Hz as a sum of a 1/f-like background (40 fixed-phase sinusoids, 0.5–45 Hz, ≈6 µV RMS), one rhythm inside the selected band whose amplitude waxes and wanes slowly (envelope 0.3–1 × the amplitude setting), a slow drift below 0.2 Hz, and seeded Gaussian noise.',
    'The spectrum is the single-sided amplitude spectrum |X(f)| of the most recent 2 s of the selected channel: mean and linear trend removed, periodic Hann window, N = 512, Δf = 0.5 Hz, radix-2 FFT, scaled so a sinusoid of amplitude A reads A.',
    'Band limits used here (Hz): δ 1–4, θ 4–8, α 8–13, β 13–30, γ 30–45. Conventions vary between studies; γ is capped at 45 Hz for this display. Spatial emphasis (e.g. posterior α) is an illustrative convention.',
  ],
  limits: [
    'The point cloud is a stylised shape, not an anatomical model. Its brightness interpolates the synthetic band envelope from eight electrode sites with Gaussian weights; it is not source localization.',
    'Signals are synthetic and stationary apart from the envelope; they contain no artefacts, no recordings and no patient data.',
    'Hann scalloping can under-read a peak between bins by up to 1.42 dB.',
  ],
  links: [
    { title: 'Large Cognition Model: Towards Pretrained EEG Foundation Model', venue: 'arXiv preprint, 2025', href: 'https://arxiv.org/abs/2502.17464' },
    { title: 'QEEGNet: Quantum Machine Learning for Enhanced Electroencephalography Encoding', venue: 'IEEE SiPS 2024', href: 'https://doi.org/10.1109/SiPS62058.2024.00035' },
    { title: 'EEG signal-based image generation using diffusion models (NECOMIMI, journal version)', venue: 'JMIR Medical Informatics, 2025', href: 'https://doi.org/10.2196/72027' },
    { title: 'Prediction of Antidepressant Responses to Non-Invasive Brain Stimulation Using Frontal EEG Signals', venue: 'Journal of Affective Disorders, 2023', href: 'https://doi.org/10.1016/j.jad.2023.08.059' },
  ],

  create(api) {
    const eeg = new SyntheticEEG();
    const win = hann(WINDOW);
    const scratch = { re: new Float64Array(WINDOW), im: new Float64Array(WINDOW), amp: new Float64Array(WINDOW / 2 + 1), freq: new Float64Array(WINDOW / 2 + 1) };
    const seg = new Float64Array(WINDOW);
    const buf = new EEGBuffer(eeg);
    const vertexIdx = new Int32Array(TRACE + 2);
    const grid = new GlyphGrid();
    const accentRgb = hexToRgb('#7fb8a4');
    const palette = rampPalette(['#77726a', '#e9e4d8', '#9fd6c0'], 8);
    let cloud = null, w = 0, hgt = 0, layout = null;
    const YAW0 = -Math.PI / 2 + 0.4;
    let t = 0, yaw = YAW0, spin = 12, channel = 6, spectrum = null, ymax = 10;
    const proj = [0, 0, 0];

    function ensureCloud() {
      const n = POINTS[api.detailIndex()];
      if (!cloud || cloud.count !== n) cloud = brainCloud(n);
    }
    const advance = () => buf.advanceTo(Math.floor(t * FS));
    const at = (c, i) => buf.at(c, i); // i = 0 oldest
    function computeSpectrum() {
      for (let i = 0; i < WINDOW; i++) seg[i] = at(channel, TRACE - WINDOW + i);
      spectrum = amplitudeSpectrum(seg, FS, win, scratch, 'linear');
    }
    function bandStats() {
      const b = BANDS[eeg.bandIndex()];
      let kPeak = -1, inBand = 0, total = 0;
      for (let k = 0; k < spectrum.amp.length; k++) {
        const f = spectrum.freq[k], p = spectrum.amp[k] ** 2;
        if (f >= 1 && f <= 45) total += p;
        if (f >= b.lo && f <= b.hi) {
          inBand += p;
          if (kPeak < 0 || spectrum.amp[k] > spectrum.amp[kPeak]) kPeak = k;
        }
      }
      return { band: b, peakF: spectrum.freq[kPeak], peakA: spectrum.amp[kPeak], share: total ? inBand / total : 0 };
    }

    // ---- controls ----
    const C = api.controls;
    C.radios({
      legend: 'Frequency band (Hz)',
      options: BANDS.map((b) => ({ value: b.id, label: `${b.sym} ${b.lo}–${b.hi}`, title: `${b.name}, ${b.lo}–${b.hi} Hz` })),
      value: eeg.params.band,
      hint: 'Illustrative limits; conventions vary. γ capped at 45 Hz for display.',
      wide: true,
      onChange: (v) => { eeg.params.band = v; buf.refresh(); },
    });
    C.slider({ label: 'Rhythm amplitude', min: 0, max: 60, step: 1, value: eeg.params.amplitude, format: (v) => `${v} µV`, onInput: (v) => { eeg.params.amplitude = v; buf.refresh(); } });
    C.slider({ label: 'Noise σ', min: 0, max: 30, step: 0.5, value: eeg.params.noise, format: (v) => `${v.toFixed(1)} µV`, onInput: (v) => { eeg.params.noise = v; buf.refresh(); } });
    C.slider({ label: 'Rotation', min: -40, max: 40, step: 1, value: spin, format: (v) => `${v}°/s`, hint: 'Auto-rotation speed. You can also drag the brain sideways.', onInput: (v) => { spin = v; } });
    C.select({ label: 'Spectrum channel', options: CHANNELS.map((c, i) => ({ value: String(i), label: c.name })), value: String(channel), onChange: (v) => { channel = +v; } });

    api.onDrag((dx) => { yaw += dx * 0.01; });

    function doLayout() {
      if (w >= 640) {
        const bw = Math.round(w * 0.42);
        layout = { brain: { x: 0, y: 0, w: bw, h: hgt }, traces: { x: bw, y: 8, w: w - bw - 8, h: Math.round(hgt * 0.6) - 8 }, spec: { x: bw, y: Math.round(hgt * 0.6) + 4, w: w - bw - 8, h: hgt - Math.round(hgt * 0.6) - 12 } };
      } else {
        const bh = Math.round(hgt * 0.4), th = Math.round(hgt * 0.34);
        layout = { brain: { x: 0, y: 0, w, h: bh }, traces: { x: 6, y: bh, w: w - 12, h: th }, spec: { x: 6, y: bh + th + 4, w: w - 12, h: hgt - bh - th - 10 } };
      }
      grid.layout(layout.brain.w, layout.brain.h, ASCII_FONT[api.detailIndex()], api.surface.dpr);
    }

    function drawBrain(ctx) {
      const B = layout.brain;
      const R = orbitMatrix(yaw, 0.2);
      const cam = { cx: B.w / 2, cy: B.h * 0.5, scale: Math.min(B.w * 0.5, B.h * 0.75), dist: 4.5 };
      // relative envelope per electrode, scaled by sqrt(amplitude / max) so 0 µV gives no glow
      const gain = Math.sqrt(eeg.params.amplitude / 60);
      const act = CHANNELS.map((_, c) => clamp(gain * bandWeight(eeg.params.band, CHANNELS[c].dir) * eeg.envelope(c, t), 0, 1));
      const ascii = api.settings.render === 'ascii';
      if (ascii) grid.clear();
      const buckets = ascii ? null : Array.from({ length: 32 }, () => []);
      const { pos, nrm, wts, fold } = cloud;
      for (let i = 0; i < cloud.count; i++) {
        const nx = nrm[i * 3], ny = nrm[i * 3 + 1], nz = nrm[i * 3 + 2];
        const vz = R[6] * nx + R[7] * ny + R[8] * nz; // view-space normal z (towards viewer)
        if (vz < -0.25) continue; // back-facing: hidden behind the near surface
        const vx = R[0] * nx + R[1] * ny + R[2] * nz, vy = R[3] * nx + R[4] * ny + R[5] * nz;
        const lambert = Math.max(0, vx * LIGHT[0] + vy * LIGHT[1] + vz * LIGHT[2]);
        const shade = (0.1 + 0.9 * lambert) * (fold[i] < -0.99 ? 0.3 : 0.72 + 0.28 * fold[i]);
        let glow = 0;
        for (let c = 0; c < 8; c++) glow += wts[i * 8 + c] * act[c];
        projectPoint(R, pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2], cam, proj);
        const v = clamp(Math.pow(shade, 0.85) * (0.62 + 0.5 * glow), 0, 1);
        const col = Math.min(7, Math.round(glow * 8));
        if (ascii) grid.plotDepth(proj[0], proj[1], proj[2], GlyphGrid.glyphFor(0.1 + 0.9 * v), col);
        else buckets[col * 4 + Math.min(3, (v * 4) | 0)].push(proj[0], proj[1]);
      }
      if (ascii) grid.draw(ctx, B.x, B.y, palette);
      else {
        const s = 1.6 + (2 - api.detailIndex()) * 0.5;
        buckets.forEach((pts, k) => {
          if (!pts.length) return;
          const col = (k / 4) | 0, lvl = (k % 4) + 1;
          const rgb = hexToRgb(palette[col]);
          ctx.fillStyle = `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${0.18 + 0.2 * lvl})`;
          ctx.beginPath();
          for (let p = 0; p < pts.length; p += 2) ctx.rect(B.x + pts[p] - s / 2, B.y + pts[p + 1] - s / 2, s, s);
          ctx.fill();
        });
      }
      // electrodes
      cloud.electrodes.forEach((e, c) => {
        projectPoint(R, e[0], e[1], e[2], cam, proj);
        const front = proj[2] > -0.15;
        const x = B.x + proj[0], y = B.y + proj[1];
        ctx.save();
        ctx.globalAlpha = front ? 1 : 0.35;
        ctx.strokeStyle = c === channel ? '#9fd6c0' : THEME.inkDim;
        ctx.lineWidth = c === channel ? 2 : 1;
        ctx.beginPath(); ctx.arc(x, y, c === channel ? 5 : 3.5, 0, TAU); ctx.stroke();
        ctx.restore();
        if (front || c === channel) tag(ctx, CHANNELS[c].name, x + 7, y - 7, { px: 10, color: c === channel ? '#9fd6c0' : THEME.ink });
      });
      tag(ctx, 'stylised surface · glow = synthetic band envelope', B.x + 8, B.y + B.h - 12, { px: 9, color: THEME.inkDim });
    }

    /** Adds one channel's last 4 s to the current path; vertices are actual samples at their own x. */
    function tracePath(ctx, r, c, yc, uvPerPx) {
      const sx = r.w / (TRACE - 1);
      const n = traceVertices((i) => at(c, i), TRACE, Math.floor(r.w), vertexIdx);
      for (let k = 0; k < n; k++) {
        const i = vertexIdx[k], x = r.x + i * sx, y = yc - at(c, i) / uvPerPx;
        if (k) ctx.lineTo(x, y); else ctx.moveTo(x, y);
      }
    }

    function drawTraces(ctx) {
      const r = panel(ctx, layout.traces.x, layout.traces.y, layout.traces.w, layout.traces.h, 'EEG · 8 channels · last 4 s', { pad: [20, 44, 22, 38] });
      const rowH = r.h / CHANNELS.length;
      const uvPerPx = 100 / rowH; // one row spans 100 µV
      axes(ctx, r, { x: { min: -4, max: 0, ticks: [-4, -3, -2, -1, 0], format: (v) => `${v}s` } });
      const rowY = (c) => r.y + rowH * (c + 0.5);
      ctx.save();
      ctx.beginPath(); ctx.rect(r.x, r.y, r.w, r.h); ctx.clip();
      // Unselected channels in one path, at most one device pixel wide: thin strokes take the
      // rasteriser's fast hairline path. On DPR-2 screens 0.9 px would be 1.8 device px and cost
      // ~3x the main-thread time; the thinner line is drawn more opaque to keep its visual weight.
      const hair = Math.min(0.9, 1 / api.surface.dpr);
      ctx.lineWidth = hair;
      ctx.strokeStyle = hair < 0.9 ? 'rgba(233, 228, 216, 0.88)' : THEME.inkDim;
      ctx.beginPath();
      for (let c = 0; c < CHANNELS.length; c++) if (c !== channel) tracePath(ctx, r, c, rowY(c), uvPerPx);
      ctx.stroke();
      ctx.strokeStyle = '#9fd6c0';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      tracePath(ctx, r, channel, rowY(channel), uvPerPx);
      ctx.stroke();
      ctx.restore();
      for (let c = 0; c < CHANNELS.length; c++) {
        const yc = rowY(c);
        const sel = c === channel;
        font(ctx, 10);
        ctx.fillStyle = sel ? '#9fd6c0' : THEME.ink;
        ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
        ctx.fillText(CHANNELS[c].name, r.x - 6, yc);
      }
      // 50 µV scale bar in the right margin
      const bx = r.x + r.w + 10, by = r.y + 2;
      ctx.strokeStyle = THEME.ink; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(bx, by + 50 / uvPerPx); ctx.moveTo(bx - 3, by); ctx.lineTo(bx + 3, by); ctx.moveTo(bx - 3, by + 50 / uvPerPx); ctx.lineTo(bx + 3, by + 50 / uvPerPx); ctx.stroke();
      font(ctx, 9);
      ctx.fillStyle = THEME.ink; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
      ctx.fillText('50', bx + 5, by);
      ctx.fillText('µV', bx + 5, by + 10);
    }

    function drawSpectrum(ctx, stats) {
      const S = layout.spec;
      const r = panel(ctx, S.x, S.y, S.w, S.h, `|X(f)| in µV · ${CHANNELS[channel].name} · Hann, N = 512`, { pad: [22, 10, 24, 38] });
      ymax += (Math.max(4, stats.peakA * 1.35, ...Array.from(spectrum.amp.subarray(2, 92))) - ymax) * (api.isRunning() ? 0.08 : 1);
      ctx.save();
      BANDS.forEach((b, i) => {
        const x0 = mapX(r, b.lo, 0, 50), x1 = mapX(r, b.hi, 0, 50);
        const sel = b.id === eeg.params.band;
        ctx.fillStyle = sel ? `rgba(${accentRgb.join(',')},0.16)` : i % 2 ? 'rgba(233,228,216,0.03)' : 'rgba(233,228,216,0)';
        ctx.fillRect(x0, r.y, x1 - x0, r.h);
        font(ctx, 10);
        ctx.fillStyle = sel ? '#9fd6c0' : THEME.inkDim;
        ctx.textAlign = 'center'; ctx.textBaseline = 'top';
        ctx.fillText(b.sym, (x0 + x1) / 2, r.y + 2);
      });
      ctx.restore();
      axes(ctx, r, {
        x: { min: 0, max: 50, ticks: [0, 10, 20, 30, 40, 50], label: 'Hz' },
        y: { min: 0, max: ymax, ticks: niceTicks(0, ymax, 3) },
      });
      const n = spectrum.amp.length;
      polyline(ctx, r, Math.min(n, 101), (k) => spectrum.freq[k], (k) => spectrum.amp[k], { xmin: 0, xmax: 50, ymin: 0, ymax, color: THEME.ink, width: 1.2 });
      if (stats.peakA > 0) {
        const px = mapX(r, stats.peakF, 0, 50), py = mapY(r, Math.min(stats.peakA, ymax), 0, ymax);
        ctx.fillStyle = '#9fd6c0';
        ctx.beginPath(); ctx.moveTo(px, py - 3); ctx.lineTo(px - 4, py - 10); ctx.lineTo(px + 4, py - 10); ctx.fill();
        tag(ctx, `${stats.peakF.toFixed(1)} Hz`, Math.min(px + 6, r.x + r.w - 40), py - 12, { px: 10, color: '#9fd6c0' });
      }
    }

    ensureCloud();
    advance();
    computeSpectrum();

    return {
      resize(nw, nh) { w = nw; hgt = nh; doLayout(); },
      settingsChanged(what) { if (what === 'detail') { ensureCloud(); doLayout(); } },
      step(dt) {
        t += dt;
        yaw += (spin * Math.PI / 180) * dt;
        advance();
      },
      draw() {
        const ctx = api.surface.ctx;
        computeSpectrum();
        const stats = bandStats();
        drawBrain(ctx);
        drawTraces(ctx);
        drawSpectrum(ctx, stats);
        this.last = stats;
      },
      reset() { t = 0; yaw = YAW0; ymax = 10; advance(); computeSpectrum(); },
      readouts() {
        const s = this.last || bandStats();
        return [
          ['band', `${s.band.sym} ${s.band.lo}–${s.band.hi} Hz`],
          [`peak in band (${CHANNELS[channel].name})`, `${s.peakF.toFixed(1)} Hz · ${s.peakA.toFixed(1)} µV`],
          ['band share of 1–45 Hz power', `${(100 * s.share).toFixed(0)} %`],
          ['sampling', '256 Hz · 2 s window'],
        ];
      },
      describe() {
        computeSpectrum();
        const s = bandStats();
        return `Synthetic 8-channel EEG with the ${s.band.name.toLowerCase()} band (${s.band.lo}–${s.band.hi} Hz) emphasised at up to ${eeg.params.amplitude} µV, plus ${eeg.params.noise} µV noise. The amplitude spectrum of ${CHANNELS[channel].name} has its in-band peak at ${s.peakF.toFixed(1)} Hz; its height and the band's share of power rise and fall with the slow envelope (see the live readouts). Brain brightness follows the synthetic band envelope near each electrode, not source localization.`;
      },
      destroy() { cloud = null; },
    };
  },
};
