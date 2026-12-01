// Seeded randomness and small numerical routines shared by the playground modes.
// No DOM access: this module is imported directly by the Node unit tests.

export const TAU = Math.PI * 2;
export const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
export const lerp = (a, b, t) => a + (b - a) * t;
export function smoothstep(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** mulberry32: small, fast, seedable PRNG returning floats in [0, 1). */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Standard normal draws from a uniform source (Box–Muller, both outputs used). */
export function gaussianSource(rng) {
  let spare = null;
  return function gauss() {
    if (spare !== null) {
      const s = spare;
      spare = null;
      return s;
    }
    let u = rng();
    while (u <= 0) u = rng();
    const v = rng();
    const r = Math.sqrt(-2 * Math.log(u));
    spare = r * Math.sin(TAU * v);
    return r * Math.cos(TAU * v);
  };
}

/** Stateless integer hash -> uniform [0, 1). Lets a sample be regenerated from its index. */
export function hash2(a, b) {
  let h = Math.imul((a | 0) ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(((b | 0) + 0x7f4a7c15) | 0, 0xc2b2ae35);
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d);
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Deterministic standard-normal value for (stream a, index b). */
export function hashGauss(a, b) {
  const u = Math.max(hash2(a, 2 * b), 2.3283064365386963e-10);
  const v = hash2(a ^ 0x5bd1e995, 2 * b + 1);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * v);
}

/** In-place iterative radix-2 FFT. re/im lengths must be the same power of two. */
export function fft(re, im) {
  const n = re.length;
  if (n & (n - 1)) throw new Error('fft length must be a power of two');
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const ang = -TAU / len;
    for (let k = 0; k < half; k++) {
      // direct twiddles (no recurrence) keep the error at machine precision
      const wr = Math.cos(ang * k);
      const wi = Math.sin(ang * k);
      for (let i = k; i < n; i += len) {
        const j = i + half;
        const br = re[j] * wr - im[j] * wi;
        const bi = re[j] * wi + im[j] * wr;
        re[j] = re[i] - br; im[j] = im[i] - bi;
        re[i] += br; im[i] += bi;
      }
    }
  }
}

/** Periodic (DFT-even) Hann window; coherent gain sum(w)/N is exactly 0.5. */
export function hann(n) {
  const w = new Float64Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.5 * (1 - Math.cos((TAU * i) / n));
  return w;
}

/**
 * Single-sided amplitude spectrum of a real signal.
 * The mean (or, with detrend = 'linear', the least-squares line) is removed, a Hann window
 * applied, and bins scaled by 2/sum(w) so a sinusoid of amplitude A centred on a bin reads A
 * (off-bin scalloping loss <= 1.42 dB for Hann). Returns { freq, amp }: N/2 + 1 bins, fs/N apart.
 */
export function amplitudeSpectrum(x, fs, window = hann(x.length), scratch, detrend = 'mean') {
  const n = x.length;
  const re = scratch?.re || new Float64Array(n);
  const im = scratch?.im || new Float64Array(n);
  let mean = 0, slope = 0;
  for (let i = 0; i < n; i++) mean += x[i];
  mean /= n;
  if (detrend === 'linear') {
    const c = (n - 1) / 2;
    let sxy = 0, sxx = 0;
    for (let i = 0; i < n; i++) { sxy += (i - c) * (x[i] - mean); sxx += (i - c) * (i - c); }
    slope = sxy / sxx;
  }
  let wsum = 0;
  for (let i = 0; i < n; i++) {
    re[i] = (x[i] - mean - slope * (i - (n - 1) / 2)) * window[i];
    im[i] = 0;
    wsum += window[i];
  }
  fft(re, im);
  const m = (n >> 1) + 1;
  const amp = scratch?.amp || new Float64Array(m);
  const freq = scratch?.freq || new Float64Array(m);
  for (let k = 0; k < m; k++) {
    const mag = Math.hypot(re[k], im[k]);
    amp[k] = (k === 0 || k === n >> 1 ? 1 : 2) * mag / wsum;
    freq[k] = (k * fs) / n;
  }
  return { freq, amp };
}

/** One classical fourth-order Runge–Kutta step, in place. deriv(state, params, out). */
export function rk4Step(deriv, s, dt, p, k) {
  const n = s.length;
  const { k1, k2, k3, k4, tmp } = k;
  deriv(s, p, k1);
  for (let i = 0; i < n; i++) tmp[i] = s[i] + 0.5 * dt * k1[i];
  deriv(tmp, p, k2);
  for (let i = 0; i < n; i++) tmp[i] = s[i] + 0.5 * dt * k2[i];
  deriv(tmp, p, k3);
  for (let i = 0; i < n; i++) tmp[i] = s[i] + dt * k3[i];
  deriv(tmp, p, k4);
  for (let i = 0; i < n; i++) s[i] += (dt / 6) * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]);
}

export function rk4Scratch(n) {
  return { k1: new Float64Array(n), k2: new Float64Array(n), k3: new Float64Array(n), k4: new Float64Array(n), tmp: new Float64Array(n) };
}

/** Lorenz (1963): dx = sigma (y - x), dy = x (rho - z) - y, dz = x y - beta z. */
export function lorenzDeriv(s, p, out) {
  out[0] = p.sigma * (s[1] - s[0]);
  out[1] = s[0] * (p.rho - s[2]) - s[1];
  out[2] = s[0] * s[1] - p.beta * s[2];
}

/**
 * Cyclic Jacobi eigen-decomposition of a real symmetric n x n matrix (row-major array).
 * Returns eigenvalues sorted descending and the matching unit eigenvectors.
 */
export function jacobiEigen(matrix, n) {
  const a = Float64Array.from(matrix);
  const v = new Float64Array(n * n);
  for (let i = 0; i < n; i++) v[i * n + i] = 1;
  for (let sweep = 0; sweep < 100; sweep++) {
    let off = 0;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) off += a[p * n + q] * a[p * n + q];
    if (off < 1e-22) break;
    for (let p = 0; p < n; p++) {
      for (let q = p + 1; q < n; q++) {
        const apq = a[p * n + q];
        if (Math.abs(apq) < 1e-300) continue;
        const theta = (a[q * n + q] - a[p * n + p]) / (2 * apq);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < n; k++) {
          const akp = a[k * n + p], akq = a[k * n + q];
          a[k * n + p] = c * akp - s * akq;
          a[k * n + q] = s * akp + c * akq;
        }
        for (let k = 0; k < n; k++) {
          const apk = a[p * n + k], aqk = a[q * n + k];
          a[p * n + k] = c * apk - s * aqk;
          a[q * n + k] = s * apk + c * aqk;
        }
        for (let k = 0; k < n; k++) {
          const vkp = v[k * n + p], vkq = v[k * n + q];
          v[k * n + p] = c * vkp - s * vkq;
          v[k * n + q] = s * vkp + c * vkq;
        }
      }
    }
  }
  const order = [...Array(n).keys()].sort((i, j) => a[j * n + j] - a[i * n + i]);
  return {
    values: order.map((i) => a[i * n + i]),
    vectors: order.map((i) => Float64Array.from({ length: n }, (_, k) => v[k * n + i])),
  };
}

/**
 * Principal component analysis of N samples of dimension D (row-major Float64Array).
 * Sample covariance (divides by N - 1), Jacobi eigen-solver. `previous` (optional array of
 * component vectors) fixes the arbitrary eigenvector sign so projections do not flip
 * between recomputations.
 */
export function pca(X, N, D, previous) {
  const mean = new Float64Array(D);
  for (let i = 0; i < N; i++) for (let d = 0; d < D; d++) mean[d] += X[i * D + d];
  for (let d = 0; d < D; d++) mean[d] /= N;
  const cov = new Float64Array(D * D);
  for (let i = 0; i < N; i++) {
    for (let a = 0; a < D; a++) {
      const xa = X[i * D + a] - mean[a];
      for (let b = a; b < D; b++) cov[a * D + b] += xa * (X[i * D + b] - mean[b]);
    }
  }
  for (let a = 0; a < D; a++) for (let b = a; b < D; b++) {
    cov[a * D + b] /= N - 1;
    cov[b * D + a] = cov[a * D + b];
  }
  const { values, vectors } = jacobiEigen(cov, D);
  vectors.forEach((vec, i) => {
    let s = 0;
    if (previous && previous[i]) for (let d = 0; d < D; d++) s += vec[d] * previous[i][d];
    else for (let d = 0; d < D; d++) if (Math.abs(vec[d]) > Math.abs(s)) s = vec[d];
    if (s < 0) for (let d = 0; d < D; d++) vec[d] = -vec[d];
  });
  const total = values.reduce((s, v) => s + Math.max(v, 0), 0) || 1;
  return { mean, values, vectors, explained: values.map((v) => Math.max(v, 0) / total), cov };
}

/** Project rows of X onto the first k components. Returns Float64Array N x k. */
export function projectPCA(X, N, D, model, k) {
  const out = new Float64Array(N * k);
  for (let i = 0; i < N; i++) {
    for (let c = 0; c < k; c++) {
      const vec = model.vectors[c];
      let s = 0;
      for (let d = 0; d < D; d++) s += (X[i * D + d] - model.mean[d]) * vec[d];
      out[i * k + c] = s;
    }
  }
  return out;
}

/** Rotation R = Rx(pitch) * Ry(yaw) as a flat row-major 3x3 array. */
export function orbitMatrix(yaw, pitch) {
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  return [cy, 0, sy, sp * sy, cp, -sp * cy, -cp * sy, sp, cp * cy];
}

/**
 * Rotate (x, y, z) by R and apply a mild perspective. Screen y grows downward.
 * Writes [sx, sy, depth] into out; larger depth = closer to the viewer.
 */
export function projectPoint(R, x, y, z, cam, out) {
  const rx = R[0] * x + R[1] * y + R[2] * z;
  const ry = R[3] * x + R[4] * y + R[5] * z;
  const rz = R[6] * x + R[7] * y + R[8] * z;
  const f = cam.dist / (cam.dist - rz);
  out[0] = cam.cx + rx * cam.scale * f;
  out[1] = cam.cy - ry * cam.scale * f;
  out[2] = rz;
  return out;
}
