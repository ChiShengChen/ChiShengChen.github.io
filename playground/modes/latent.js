// Latent — representation geometry of seeded synthetic data: raw coordinates vs a computed
// PCA projection vs (for the Swiss roll) the generator's own coordinates. No learned model.
import { TAU, clamp, mulberry32, gaussianSource, pca, projectPCA, orbitMatrix, projectPoint, jacobiEigen } from '../core/math.js';
import { GlyphGrid, RAMP, ASCII_FONT, THEME, hexToRgb, rgbToHex } from '../core/renderer.js';
import { tag, font } from '../core/plot.js';

export const CLASSES = ['A', 'B', 'C', 'D', 'E'];
export const D_CLUSTERS = 8;
const CENTRES = [[1, 0, 0], [-0.5, 0.866, 0], [-0.5, -0.866, 0], [0, 0, 1.2], [0, 0, -1.2]];
const COLORS = ['#e9e4d8', '#e0a458', '#86b3d9', '#c58fd0', '#8cc084'];
const GLYPHS = 'ox+^#';
const SHAPES = ['circle', 'cross', 'plus', 'triangle', 'square'];

/** k orthonormal vectors in R^D (Gram–Schmidt on seeded Gaussian draws). */
export function orthonormalBasis(D, k, rng) {
  const g = gaussianSource(rng), basis = [];
  while (basis.length < k) {
    const v = Float64Array.from({ length: D }, () => g());
    for (const b of basis) { const d = v.reduce((s, x, i) => s + x * b[i], 0); for (let i = 0; i < D; i++) v[i] -= d * b[i]; }
    const n = Math.hypot(...v);
    if (n > 1e-8) basis.push(v.map((x) => x / n));
  }
  return basis;
}

/** Fixed random draws for n points; separation and noise are applied afterwards, so sliders morph smoothly. */
export function baseDraws(kind, n, seed = 20261201) {
  const rng = mulberry32(seed ^ (kind === 'roll' ? 0xabc : 0x123) ^ n), g = gaussianSource(rng);
  if (kind === 'clusters') {
    const Q = orthonormalBasis(D_CLUSTERS, 3, rng);
    const labels = Uint8Array.from({ length: n }, (_, i) => i % 5);
    const noise = Float64Array.from({ length: n * D_CLUSTERS }, () => g());
    return { kind, n, D: D_CLUSTERS, Q, labels, noise };
  }
  const u = Float64Array.from({ length: n }, () => rng()), v = Float64Array.from({ length: n }, () => rng());
  const labels = Uint8Array.from(u, (x) => Math.min(4, Math.floor(x * 5)));
  const noise = Float64Array.from({ length: n * 3 }, () => g());
  return { kind, n, D: 3, u, v, labels, noise };
}

/** Data matrix X (n x D) for the current separation / noise. */
export function makeData(base, sep, sigma) {
  const { n, D } = base, X = new Float64Array(n * D);
  if (base.kind === 'clusters') {
    for (let i = 0; i < n; i++) {
      const c = CENTRES[base.labels[i]];
      for (let d = 0; d < D; d++) X[i * D + d] = sep * (base.Q[0][d] * c[0] + base.Q[1][d] * c[1] + base.Q[2][d] * c[2]) + sigma * base.noise[i * D + d];
    }
    return { X, intrinsic: null };
  }
  const intrinsic = new Float64Array(n * 3);
  for (let i = 0; i < n; i++) {
    const t = 1.5 * Math.PI * (1 + 2 * base.u[i]), hgt = 21 * base.v[i];
    X[i * 3] = (t * Math.cos(t)) / 7 + sigma * base.noise[i * 3];
    X[i * 3 + 1] = hgt / 7 - 1.5 + sigma * base.noise[i * 3 + 1];
    X[i * 3 + 2] = (t * Math.sin(t)) / 7 + sigma * base.noise[i * 3 + 2];
    intrinsic[i * 3] = t; intrinsic[i * 3 + 1] = hgt; intrinsic[i * 3 + 2] = 0;
  }
  return { X, intrinsic };
}

/**
 * Linear separability of labelled points (n x k): training accuracy of linear discriminant
 * analysis with equal priors, i.e. nearest class mean under the Mahalanobis distance of the
 * pooled within-class covariance. Invariant to affine rescaling of the shown axes, so an
 * irrelevant high-variance axis does not hide class structure. Chance is 20 % for 5 classes.
 */
export function ldaAccuracy(Y, n, k, labels) {
  const cm = Array.from({ length: 5 }, () => new Float64Array(k)), cn = new Float64Array(5);
  for (let i = 0; i < n; i++) { cn[labels[i]]++; for (let d = 0; d < k; d++) cm[labels[i]][d] += Y[i * k + d]; }
  cm.forEach((m, c) => { if (cn[c]) for (let d = 0; d < k; d++) m[d] /= cn[c]; });
  const S = new Float64Array(k * k);
  for (let i = 0; i < n; i++) {
    const m = cm[labels[i]];
    for (let a = 0; a < k; a++) for (let b = 0; b < k; b++) S[a * k + b] += (Y[i * k + a] - m[a]) * (Y[i * k + b] - m[b]);
  }
  for (let a = 0; a < k * k; a++) S[a] /= Math.max(1, n - 5);
  const { values, vectors } = jacobiEigen(S, k);
  const scale = Math.max(...values) * 1e-9 + 1e-12; // ridge for degenerate directions
  const Wt = vectors.map((v, a) => v.map((x) => x / Math.sqrt(Math.max(values[a], 0) + scale)));
  const z = new Float64Array(k), mz = cm.map((m) => Wt.map((w) => w.reduce((s, x, d) => s + x * m[d], 0)));
  let hit = 0;
  for (let i = 0; i < n; i++) {
    for (let a = 0; a < k; a++) { let s = 0; for (let d = 0; d < k; d++) s += Wt[a][d] * Y[i * k + d]; z[a] = s; }
    let best = -1, bd = Infinity;
    for (let c = 0; c < 5; c++) {
      if (!cn[c]) continue;
      let s = 0;
      for (let a = 0; a < k; a++) s += (z[a] - mz[c][a]) ** 2;
      if (s < bd) { bd = s; best = c; }
    }
    if (best === labels[i]) hit++;
  }
  return hit / n;
}

const POINTS = [600, 1200, 2400];
const shade = (hex, f) => rgbToHex(hexToRgb(hex).map((c, i) => [12, 14, 16][i] + (c - [12, 14, 16][i]) * f));
const PALETTE = COLORS.flatMap((c) => [shade(c, 0.45), shade(c, 0.72), c]);
const CHARSET = RAMP + GLYPHS;
const sub = (n) => String(n).replace(/\d/g, (d) => '₀₁₂₃₄₅₆₇₈₉'[d]);

export default {
  id: 'latent',
  title: 'Latent',
  subtitle: 'representation geometry',
  accent: '#86b3d9',
  concept: 'The same points can look tangled or separated depending on which coordinates you look through.',
  label: 'Synthetic embeddings · illustrative representation geometry',
  canvasLabel: 'Latent visualization: a rotating 3-D scatter of five labelled synthetic classes, shown in raw coordinates, in a computed PCA projection or in the generator coordinates of a Swiss roll.',
  summary: 'Seeded synthetic points in five labelled classes (Gaussian clusters in 8-D, or a 3-D Swiss roll), shown in raw coordinates, in their PCA projection computed in the browser, or, for the Swiss roll, in the generator coordinates (t, h).',
  method: [
    'Clusters: five class centres (a triangular bipyramid in 3-D) are scaled by the separation and embedded in 8-D with a random orthonormal basis, then every coordinate gets Gaussian noise σ. "Raw" shows the first three of the eight coordinates, which mix the class structure with noise.',
    'PCA is computed in the page: sample covariance of the data (divided by N − 1), eigen-decomposition with the cyclic Jacobi method, projection onto the top three components; eigenvector signs are kept consistent between updates. Explained-variance ratios are eigenvalues over their sum.',
    'Swiss roll: t ∈ [1.5π, 4.5π], h ∈ [0, 21], (t cos t, h, t sin t)/7 plus noise; classes are five bands of t. "Generator (t, h)" shows the analytic coordinates used to create the data, not a learned embedding. Linear separability is the training accuracy of linear discriminant analysis (nearest class mean in the pooled within-class Mahalanobis metric) in the coordinates shown; chance is 20 %.',
  ],
  limits: [
    'No neural network, t-SNE or UMAP is involved; the only computed embedding is linear PCA.',
    'PCA keeps directions of largest variance, which need not be the directions that separate classes; with low separation or high noise the classes overlap in every linear view.',
    'Points are synthetic and seeded; displays are rescaled isotropically to fit, so relative spreads between axes are preserved.',
  ],
  links: [
    { title: 'MUSE: multimodal contrastive learning for EEG-based image recognition', venue: 'arXiv preprint, 2024', href: 'https://arxiv.org/abs/2406.16910' },
    { title: 'EEG signal-based image generation using diffusion models (NERV encoder)', venue: 'JMIR Medical Informatics, 2025', href: 'https://doi.org/10.2196/72027' },
    { title: 'Large Cognition Model: Towards Pretrained EEG Foundation Model', venue: 'arXiv preprint, 2025', href: 'https://arxiv.org/abs/2502.17464' },
    { title: 'A Unified SPD Token Transformer Framework for EEG Classification: Systematic Comparison of Geometric Embeddings', venue: 'under review, Neurocomputing (arXiv)', href: 'https://arxiv.org/abs/2601.21521' },
  ],

  create(api) {
    const S = { kind: 'clusters', view: 'pca', sep: 1.6, sigma: 0.35, spin: 10 };
    let base = null, data = null, model = null, prevVecs = null;
    let coords = null; // current view coordinates (n x 3), unscaled
    let from = null, to = null, mix = 1, yaw = 0.7;
    let w = 0, hgt = 0, hover = null, info = null;
    const grid = new GlyphGrid(CHARSET);
    let screen = null; // projected positions for hover
    const proj = [0, 0, 0];

    function regenerate(keepMorph = false) {
      const n = POINTS[api.detailIndex()];
      if (!base || base.n !== n || base.kind !== S.kind) { base = baseDraws(S.kind, n); prevVecs = null; }
      data = makeData(base, S.sep, S.sigma);
      model = pca(data.X, n, base.D, prevVecs);
      prevVecs = model.vectors;
      setView(keepMorph);
    }
    function viewCoords() {
      const n = base.n, D = base.D, out = new Float64Array(n * 3);
      if (S.view === 'pca') return projectPCA(data.X, n, D, model, 3);
      if (S.view === 'intrinsic' && data.intrinsic) return Float64Array.from(data.intrinsic);
      for (let i = 0; i < n; i++) for (let d = 0; d < 3; d++) out[i * 3 + d] = data.X[i * D + d];
      return out;
    }
    /** Centre and rescale isotropically into the unit ball. */
    function normalise(Y) {
      const n = base.n, m = [0, 0, 0];
      for (let i = 0; i < n; i++) for (let d = 0; d < 3; d++) m[d] += Y[i * 3 + d] / n;
      let r = 1e-9;
      for (let i = 0; i < n; i++) r = Math.max(r, Math.hypot(Y[i * 3] - m[0], Y[i * 3 + 1] - m[1], Y[i * 3 + 2] - m[2]));
      return Float32Array.from(Y, (v, k) => (v - m[k % 3]) / r);
    }
    function setView(morph) {
      coords = viewCoords();
      const target = normalise(coords);
      const animate = morph && to && to.length === target.length && api.isRunning() && !api.reducedMotion();
      from = animate ? current() : target;
      to = target;
      mix = animate ? 0 : 1;
      const k = S.view === 'intrinsic' ? 2 : 3;
      const Y = new Float64Array(base.n * k);
      for (let i = 0; i < base.n; i++) for (let d = 0; d < k; d++) Y[i * k + d] = coords[i * 3 + d];
      const total = model.values.reduce((s, v) => s + Math.max(0, v), 0);
      let rawShare = 0;
      if (S.view === 'raw') for (let d = 0; d < 3; d++) { let v = 0, mu = 0; for (let i = 0; i < base.n; i++) mu += data.X[i * base.D + d] / base.n; for (let i = 0; i < base.n; i++) v += (data.X[i * base.D + d] - mu) ** 2 / (base.n - 1); rawShare += v / total; }
      info = { acc: ldaAccuracy(Y, base.n, k, base.labels), rawShare };
    }
    function current() {
      if (mix >= 1) return to;
      const e = mix * mix * (3 - 2 * mix);
      return Float32Array.from(to, (v, k) => from[k] + (v - from[k]) * e);
    }

    const C = api.controls;
    const viewCtl = C.radios({
      legend: 'Representation', wide: true,
      options: [{ value: 'raw', label: 'Raw coordinates' }, { value: 'pca', label: 'PCA projection' }, { value: 'intrinsic', label: 'Generator (t, h)' }],
      value: S.view,
      hint: '“Generator (t, h)” is the Swiss roll’s analytic parameterisation, available for that dataset only.',
      onChange: (v) => { S.view = v; setView(true); },
    });
    C.radios({
      legend: 'Dataset',
      options: [{ value: 'clusters', label: 'Clusters (8-D)' }, { value: 'roll', label: 'Swiss roll (3-D)' }],
      value: S.kind,
      onChange: (v) => {
        S.kind = v;
        viewCtl.setDisabled('intrinsic', v !== 'roll');
        sepCtl.input.disabled = v === 'roll';
        if (v !== 'roll' && S.view === 'intrinsic') { S.view = 'pca'; viewCtl.set('pca'); }
        regenerate(false);
      },
    });
    const sepCtl = C.slider({ label: 'Cluster separation', min: 0, max: 3, step: 0.05, value: S.sep, format: (v) => v.toFixed(2), hint: 'Clusters only: distance of class centres from the origin.', onInput: (v) => { S.sep = v; regenerate(false); } });
    C.slider({ label: 'Noise σ', min: 0, max: 1, step: 0.01, value: S.sigma, format: (v) => v.toFixed(2), onInput: (v) => { S.sigma = v; regenerate(false); } });
    C.slider({ label: 'Rotation', min: -40, max: 40, step: 1, value: S.spin, format: (v) => `${v}°/s`, hint: 'Auto-rotation; drag the cloud sideways to turn it.', onInput: (v) => { S.spin = v; } });
    viewCtl.setDisabled('intrinsic', true);
    api.onDrag((dx) => { yaw += dx * 0.01; });
    api.onHover((x, y) => { hover = x == null ? null : [x, y]; });

    function axisLabels() {
      if (S.view === 'pca') return model.explained.slice(0, 3).map((e, i) => `PC${i + 1} ${(100 * e).toFixed(0)}%`);
      if (S.view === 'intrinsic') return ['t', 'h', ''];
      return ['x₁', 'x₂', 'x₃'];
    }

    function draw() {
      const ctx = api.surface.ctx;
      const P = current();
      const flat = S.view === 'intrinsic' && mix >= 1;
      const R = flat ? orbitMatrix(0, 0) : orbitMatrix(yaw, 0.38);
      const cam = { cx: w / 2, cy: hgt / 2 + 6, scale: Math.min(w, hgt) * 0.42, dist: 5 };
      const n = base.n;
      if (!screen || screen.length !== n * 3) screen = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        projectPoint(R, P[i * 3], P[i * 3 + 1], P[i * 3 + 2], cam, proj);
        screen[i * 3] = proj[0]; screen[i * 3 + 1] = proj[1]; screen[i * 3 + 2] = proj[2];
      }
      // axes triad
      const labels = axisLabels();
      [[1, 0, 0], [0, 1, 0], [0, 0, 1]].forEach((a, i) => {
        if (!labels[i]) return;
        const o = projectPoint(R, 0, 0, 0, cam, [0, 0, 0]);
        const e = projectPoint(R, a[0] * 1.08, a[1] * 1.08, a[2] * 1.08, cam, [0, 0, 0]);
        ctx.strokeStyle = THEME.inkFaint; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(o[0], o[1]); ctx.lineTo(e[0], e[1]); ctx.stroke();
        tag(ctx, labels[i], e[0], e[1], { px: 10, align: 'center', color: THEME.inkDim });
      });
      if (api.settings.render === 'ascii') {
        grid.clear();
        for (let i = 0; i < n; i++) {
          const z = screen[i * 3 + 2], lvl = z > 0.3 ? 2 : z > -0.3 ? 1 : 0;
          grid.plotDepth(screen[i * 3], screen[i * 3 + 1], z, RAMP.length + base.labels[i], base.labels[i] * 3 + lvl);
        }
        grid.draw(ctx, 0, 0, PALETTE);
      } else {
        const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => screen[a * 3 + 2] - screen[b * 3 + 2]);
        ctx.lineWidth = 1.2;
        for (const i of order) {
          const z = screen[i * 3 + 2], c = base.labels[i];
          const col = PALETTE[c * 3 + (z > 0.3 ? 2 : z > -0.3 ? 1 : 0)];
          shape(ctx, SHAPES[c], screen[i * 3], screen[i * 3 + 1], 2.6 + 0.9 * clamp(z + 1, 0, 2), col);
        }
      }
      legend(ctx);
      if (hover) tooltip(ctx);
    }

    function shape(ctx, kind, x, y, r, col) {
      ctx.strokeStyle = col; ctx.fillStyle = col;
      ctx.beginPath();
      if (kind === 'circle') { ctx.arc(x, y, r, 0, TAU); ctx.stroke(); return; }
      if (kind === 'cross') { ctx.moveTo(x - r, y - r); ctx.lineTo(x + r, y + r); ctx.moveTo(x + r, y - r); ctx.lineTo(x - r, y + r); }
      else if (kind === 'plus') { ctx.moveTo(x - r, y); ctx.lineTo(x + r, y); ctx.moveTo(x, y - r); ctx.lineTo(x, y + r); }
      else if (kind === 'triangle') { ctx.moveTo(x, y - r); ctx.lineTo(x + r, y + r * 0.8); ctx.lineTo(x - r, y + r * 0.8); ctx.closePath(); }
      else { ctx.rect(x - r * 0.8, y - r * 0.8, r * 1.6, r * 1.6); }
      ctx.stroke();
    }

    function legend(ctx) {
      const ascii = api.settings.render === 'ascii';
      font(ctx, 10);
      CLASSES.forEach((name, c) => {
        const x = 12, y = 16 + c * 16;
        if (ascii) { ctx.fillStyle = COLORS[c]; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(GLYPHS[c], x + 4, y); }
        else shape(ctx, SHAPES[c], x + 4, y, 3.5, COLORS[c]);
        ctx.fillStyle = THEME.ink; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
        ctx.fillText(S.kind === 'roll' ? `band ${c + 1} of t` : `class ${name}`, x + 14, y);
      });
      tag(ctx, S.view === 'pca' ? 'PCA (computed)' : S.view === 'intrinsic' ? 'generator coordinates (analytic, not learned)' : 'raw coordinates x₁–x₃', 12, hgt - 14, { px: 10, color: THEME.inkDim });
    }

    function tooltip(ctx) {
      let best = -1, bd = 14 * 14;
      for (let i = 0; i < base.n; i++) {
        const dx = screen[i * 3] - hover[0], dy = screen[i * 3 + 1] - hover[1], d = dx * dx + dy * dy;
        if (d < bd) { bd = d; best = i; }
      }
      if (best < 0) return;
      const names = S.view === 'pca' ? ['PC1', 'PC2', 'PC3'] : S.view === 'intrinsic' ? ['t', 'h'] : ['x₁', 'x₂', 'x₃'];
      const vals = names.map((nm, d) => `${nm} ${coords[best * 3 + d].toFixed(2)}`).join(' · ');
      const lbl = S.kind === 'roll' ? `band ${base.labels[best] + 1}` : `class ${CLASSES[base.labels[best]]}`;
      ctx.strokeStyle = THEME.ink;
      ctx.beginPath(); ctx.arc(screen[best * 3], screen[best * 3 + 1], 7, 0, TAU); ctx.stroke();
      const tx = Math.min(screen[best * 3] + 12, w - 10), right = tx > w - 220;
      tag(ctx, `${lbl} · ${vals}`, right ? screen[best * 3] - 12 : tx, screen[best * 3 + 1] - 12, { px: 10, align: right ? 'right' : 'left' });
    }

    regenerate(false);

    return {
      resize(nw, nh) { w = nw; hgt = nh; grid.layout(w, hgt, ASCII_FONT[api.detailIndex()], api.surface.dpr); },
      settingsChanged(what) {
        if (what === 'detail') { regenerate(false); grid.layout(w, hgt, ASCII_FONT[api.detailIndex()], api.surface.dpr); }
      },
      step(dt) {
        if (!(S.view === 'intrinsic' && mix >= 1)) yaw += (S.spin * Math.PI / 180) * dt;
        if (mix < 1) mix = Math.min(1, mix + dt / 0.8);
      },
      draw,
      reset() { yaw = 0.7; mix = 1; from = to; },
      readouts() {
        const rows = [['data', S.kind === 'clusters' ? `5 classes · ${base.n} points · 8-D` : `Swiss roll · ${base.n} points · 3-D`]];
        if (S.view === 'pca') rows.push(['explained variance', model.explained.slice(0, 3).map((e, i) => `PC${sub(i + 1)} ${(100 * e).toFixed(1)}%`).join(' · ')]);
        else if (S.view === 'raw') rows.push(['variance in x₁–x₃', `${(100 * info.rawShare).toFixed(1)} % of total`]);
        else rows.push(['shown', 'generator coordinates (t, h)']);
        rows.push(['linear (LDA) class accuracy, shown axes', `${(100 * info.acc).toFixed(1)} % · chance 20 %`]);
        return rows;
      },
      describe() {
        const view = S.view === 'pca' ? `its PCA projection (the top three components explain ${(100 * model.explained.slice(0, 3).reduce((a, b) => a + b, 0)).toFixed(1)} % of the variance)` : S.view === 'raw' ? `its first three raw coordinates (${(100 * info.rawShare).toFixed(1)} % of the total variance)` : 'the analytic generator coordinates (t, h)';
        return `${S.kind === 'clusters' ? `Five synthetic Gaussian classes in 8-D (separation ${S.sep.toFixed(2)}, noise ${S.sigma.toFixed(2)})` : `A synthetic Swiss roll split into five bands (noise ${S.sigma.toFixed(2)})`}, ${base.n} points, shown in ${view}. A linear classifier (LDA) fitted in these coordinates labels ${(100 * info.acc).toFixed(1)} % of points correctly (chance 20 %). Classes are drawn with distinct glyphs or shapes as well as colours.`;
      },
      destroy() {},
    };
  },
};
