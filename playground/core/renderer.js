// Canvas surface (DPR-aware, resize-observed), ASCII glyph grid and clean raster helpers.
// ASCII cells are drawn from a pre-rendered glyph atlas with drawImage: one blit per
// non-empty cell, aligned to whole device pixels, instead of thousands of fillText calls.

export const MONO = 'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, "Liberation Mono", "DejaVu Sans Mono", monospace';
export const THEME = {
  ink: '#e9e4d8',
  inkDim: 'rgba(233, 228, 216, 0.62)',
  inkFaint: 'rgba(233, 228, 216, 0.30)',
  rule: 'rgba(233, 228, 216, 0.16)',
  grid: 'rgba(233, 228, 216, 0.07)',
  panel: 'rgba(15, 17, 19, 0.82)',
};
/** Glyph density ramp, sparse -> dense. Index 0 (space) is never drawn. */
export const RAMP = ' .:-=+*#%@';
export const DPR_CAP = 2;

export class RendererError extends Error {}

/** Create a canvas that fills `host`, tracking its CSS size and devicePixelRatio (capped). */
export function createSurface(host, { onResize, label } = {}) {
  const canvas = document.createElement('canvas');
  canvas.className = 'pg-canvas';
  let ctx = null;
  try {
    ctx = canvas.getContext('2d');
  } catch (e) {
    ctx = null;
  }
  if (!ctx) throw new RendererError('Canvas 2D is not available in this browser.');
  canvas.setAttribute('role', 'img');
  if (label) canvas.setAttribute('aria-label', label);
  host.appendChild(canvas);

  const s = { canvas, ctx, width: 0, height: 0, dpr: 1 };
  s.resize = () => {
    const w = Math.max(1, Math.round(host.clientWidth));
    const h = Math.max(1, Math.round(host.clientHeight));
    const dpr = Math.min(DPR_CAP, window.devicePixelRatio || 1);
    if (w === s.width && h === s.height && dpr === s.dpr) return false;
    s.width = w; s.height = h; s.dpr = dpr;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    onResize?.(w, h, dpr);
    return true;
  };
  const ro = new ResizeObserver(() => s.resize());
  ro.observe(host);
  s.resize();
  // a pixel-ratio change (zoom at max width, another monitor) does not resize the box
  let mq = null;
  const onDpr = () => { s.resize(); watchDpr(); };
  const watchDpr = () => {
    mq?.removeEventListener?.('change', onDpr);
    mq = window.matchMedia?.(`(resolution: ${window.devicePixelRatio || 1}dppx)`) || null;
    mq?.addEventListener?.('change', onDpr);
  };
  watchDpr();
  s.clear = () => {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(s.dpr, 0, 0, s.dpr, 0, 0);
  };
  s.destroy = () => {
    ro.disconnect();
    mq?.removeEventListener?.('change', onDpr);
    canvas.remove();
    canvas.width = 0; // release the backing store promptly
    canvas.height = 0;
  };
  return s;
}

// ---------- colour helpers ----------
export function hexToRgb(hex) {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
export function rgbToHex([r, g, b]) {
  return '#' + [r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
}
/** n colours interpolated piecewise-linearly (sRGB) through `stops`. */
export function rampPalette(stops, n) {
  const rgb = stops.map(hexToRgb);
  return Array.from({ length: n }, (_, i) => {
    const t = (i / (n - 1)) * (rgb.length - 1);
    const k = Math.min(rgb.length - 2, Math.floor(t));
    const f = t - k;
    return rgbToHex(rgb[k].map((c, j) => c + (rgb[k + 1][j] - c) * f));
  });
}

// ---------- ASCII glyph grid ----------
let measureCtx = null;
function advance(fontPx) {
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
  measureCtx.font = `${fontPx}px ${MONO}`;
  return measureCtx.measureText('M').width || fontPx * 0.6;
}

const atlasCache = new Map();
function getAtlas(charset, palette, fontPx, cwDev, chDev, dpr) {
  const key = `${charset}|${palette.join(',')}|${fontPx}|${cwDev}|${chDev}|${dpr}`;
  let atlas = atlasCache.get(key);
  if (atlas) return atlas;
  atlas = document.createElement('canvas');
  atlas.width = cwDev * charset.length;
  atlas.height = chDev * palette.length;
  const g = atlas.getContext('2d');
  g.font = `${fontPx * dpr}px ${MONO}`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  palette.forEach((col, p) => {
    g.fillStyle = col;
    for (let k = 1; k < charset.length; k++) g.fillText(charset[k], k * cwDev + cwDev / 2, p * chDev + chDev / 2 + dpr * 0.5);
  });
  if (atlasCache.size > 12) atlasCache.delete(atlasCache.keys().next().value);
  atlasCache.set(key, atlas);
  return atlas;
}
export function clearAtlasCache() {
  atlasCache.clear();
}

/**
 * A rows x cols grid of (glyph index, palette index) cells with an optional depth buffer.
 * The first RAMP.length characters of `charset` are the density ramp, so value-based
 * plotting and custom glyphs (e.g. class markers) share one atlas.
 */
export class GlyphGrid {
  constructor(charset = RAMP) {
    this.charset = charset;
    this.cols = 0; this.rows = 0;
  }
  layout(w, h, fontPx, dpr) {
    this.fontPx = fontPx;
    this.dpr = dpr;
    this.cwDev = Math.max(2, Math.round(advance(fontPx) * dpr));
    this.chDev = Math.max(4, Math.round(fontPx * 1.2 * dpr));
    this.cw = this.cwDev / dpr;
    this.ch = this.chDev / dpr;
    this.cols = Math.max(1, Math.floor(w / this.cw));
    this.rows = Math.max(1, Math.floor(h / this.ch));
    const n = this.cols * this.rows;
    if (!this.glyph || this.glyph.length !== n) {
      this.glyph = new Uint8Array(n);
      this.color = new Uint8Array(n);
      this.depth = new Float32Array(n);
    }
    this.clear();
    return this;
  }
  clear() {
    this.glyph.fill(0);
    this.color.fill(0);
    this.depth.fill(-Infinity);
  }
  /** value in [0, 1] -> ramp glyph index */
  static glyphFor(v) {
    const g = (v * RAMP.length) | 0;
    return g < 0 ? 0 : g >= RAMP.length ? RAMP.length - 1 : g;
  }
  setCell(i, j, glyph, color) {
    const k = j * this.cols + i;
    this.glyph[k] = glyph;
    this.color[k] = color;
  }
  /** Max-combine a value at CSS-pixel coordinates (relative to the grid origin). */
  plot(x, y, v, color) {
    const i = (x / this.cw) | 0, j = (y / this.ch) | 0;
    if (i < 0 || j < 0 || i >= this.cols || j >= this.rows || x < 0 || y < 0) return;
    const k = j * this.cols + i, g = GlyphGrid.glyphFor(v);
    if (g > this.glyph[k]) { this.glyph[k] = g; this.color[k] = color; }
  }
  /** Depth-tested write: keeps the cell's closest sample (larger z = closer). */
  plotDepth(x, y, z, glyph, color) {
    const i = (x / this.cw) | 0, j = (y / this.ch) | 0;
    if (i < 0 || j < 0 || i >= this.cols || j >= this.rows || x < 0 || y < 0) return;
    const k = j * this.cols + i;
    if (z > this.depth[k]) { this.depth[k] = z; this.glyph[k] = glyph; this.color[k] = color; }
  }
  line(x0, y0, x1, y1, v, color) {
    const len = Math.hypot(x1 - x0, y1 - y0);
    const n = Math.max(1, Math.ceil(len / (Math.min(this.cw, this.ch) * 0.5)));
    for (let s = 0; s <= n; s++) this.plot(x0 + ((x1 - x0) * s) / n, y0 + ((y1 - y0) * s) / n, v, color);
  }
  /** Blit all non-empty cells at CSS offset (x0, y0) using `palette` (array of hex colours). */
  draw(ctx, x0, y0, palette) {
    const atlas = getAtlas(this.charset, palette, this.fontPx, this.cwDev, this.chDev, this.dpr);
    const { cols, rows, glyph, color, cwDev, chDev } = this;
    const ox = Math.round(x0 * this.dpr), oy = Math.round(y0 * this.dpr);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    for (let j = 0, k = 0; j < rows; j++) {
      const dy = oy + j * chDev;
      for (let i = 0; i < cols; i++, k++) {
        const g = glyph[k];
        if (g) ctx.drawImage(atlas, g * cwDev, color[k] * chDev, cwDev, chDev, ox + i * cwDev, dy, cwDev, chDev);
      }
    }
    ctx.restore();
  }
}

// ---------- clean raster ----------
/** Small offscreen RGBA image scaled onto the main canvas (smoothed) for "Clean" rendering. */
export class FieldRaster {
  resize(cols, rows) {
    if (this.cols === cols && this.rows === rows) return this;
    this.cols = cols; this.rows = rows;
    if (!this.canvas) this.canvas = document.createElement('canvas');
    this.canvas.width = cols;
    this.canvas.height = rows;
    this.ctx = this.canvas.getContext('2d');
    this.image = this.ctx.createImageData(cols, rows);
    this.data = this.image.data;
    return this;
  }
  set(i, j, r, g, b, a = 255) {
    const k = (j * this.cols + i) * 4;
    const d = this.data;
    d[k] = r; d[k + 1] = g; d[k + 2] = b; d[k + 3] = a;
  }
  blit(ctx, x, y, w, h, smooth = true) {
    this.ctx.putImageData(this.image, 0, 0);
    ctx.save();
    ctx.imageSmoothingEnabled = smooth;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(this.canvas, x, y, w, h);
    ctx.restore();
  }
  release() {
    if (this.canvas) { this.canvas.width = 0; this.canvas.height = 0; }
    this.canvas = null;
  }
}

/** Font sizes (CSS px) of ASCII cells for detail levels low / medium / high. */
export const ASCII_FONT = [13, 11, 9];
