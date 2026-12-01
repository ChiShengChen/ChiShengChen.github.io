// Minimal instrument-style plotting on a 2D canvas: framed panels, ticks, polylines.
import { MONO, THEME } from './renderer.js';

export function font(ctx, px, weight = '') {
  ctx.font = `${weight ? weight + ' ' : ''}${px}px ${MONO}`;
}

/** Draw a framed panel with an optional title. Returns the inner plotting rectangle. */
export function panel(ctx, x, y, w, h, title, { pad = [18, 8, 18, 34], frame = true } = {}) {
  ctx.save();
  if (frame) {
    ctx.strokeStyle = THEME.rule;
    ctx.lineWidth = 1;
    ctx.strokeRect(Math.round(x) + 0.5, Math.round(y) + 0.5, Math.round(w) - 1, Math.round(h) - 1);
  }
  if (title) {
    font(ctx, 10);
    ctx.fillStyle = THEME.inkDim;
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    ctx.fillText(title, x + 7, y + 5);
  }
  ctx.restore();
  const [pt, pr, pb, pl] = pad;
  return { x: x + pl, y: y + pt, w: Math.max(4, w - pl - pr), h: Math.max(4, h - pt - pb) };
}

export const mapX = (r, v, min, max) => r.x + ((v - min) / (max - min)) * r.w;
export const mapY = (r, v, min, max) => r.y + r.h - ((v - min) / (max - min)) * r.h;

/** Axis ticks + labels on the left (y) and bottom (x) of rectangle r. */
export function axes(ctx, r, { x, y }) {
  ctx.save();
  font(ctx, 9);
  ctx.fillStyle = THEME.inkDim;
  ctx.strokeStyle = THEME.grid;
  ctx.lineWidth = 1;
  if (x) {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (const t of x.ticks) {
      const px = Math.round(mapX(r, t, x.min, x.max)) + 0.5;
      ctx.beginPath(); ctx.moveTo(px, r.y); ctx.lineTo(px, r.y + r.h); ctx.stroke();
      ctx.fillText(x.format ? x.format(t) : String(t), px, r.y + r.h + 3);
    }
    if (x.label) {
      ctx.textAlign = 'right';
      ctx.fillText(x.label, r.x + r.w, r.y + r.h + 3 + 10);
    }
  }
  if (y) {
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (const t of y.ticks) {
      const py = Math.round(mapY(r, t, y.min, y.max)) + 0.5;
      ctx.beginPath(); ctx.moveTo(r.x, py); ctx.lineTo(r.x + r.w, py); ctx.stroke();
      ctx.fillText(y.format ? y.format(t) : String(t), r.x - 4, py);
    }
    if (y.label) {
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      ctx.fillText(y.label, r.x, r.y - 2);
    }
  }
  ctx.restore();
}

/** Polyline of n points, values from accessor fns, clipped to rectangle r. */
export function polyline(ctx, r, n, xAt, yAt, { xmin, xmax, ymin, ymax, color = THEME.ink, width = 1, dash = null, alpha = 1 }) {
  if (n < 2) return;
  ctx.save();
  ctx.beginPath();
  ctx.rect(r.x, r.y, r.w, r.h);
  ctx.clip();
  ctx.strokeStyle = color;
  ctx.globalAlpha = alpha;
  ctx.lineWidth = width;
  ctx.lineJoin = 'round';
  if (dash) ctx.setLineDash(dash);
  ctx.beginPath();
  let started = false;
  for (let i = 0; i < n; i++) {
    const yv = yAt(i);
    if (!Number.isFinite(yv)) { started = false; continue; }
    const px = mapX(r, xAt(i), xmin, xmax), py = mapY(r, yv, ymin, ymax);
    if (started) ctx.lineTo(px, py); else { ctx.moveTo(px, py); started = true; }
  }
  ctx.stroke();
  ctx.restore();
}

/** Small label with a dark backing so it stays legible over a busy field. */
export function tag(ctx, text, x, y, { color = THEME.ink, align = 'left', baseline = 'middle', px = 10, bg = THEME.panel } = {}) {
  ctx.save();
  font(ctx, px);
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  const w = ctx.measureText(text).width;
  const bx = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x;
  const by = baseline === 'middle' ? y - px * 0.65 : baseline === 'top' ? y - 2 : y - px * 1.2;
  if (bg) {
    ctx.fillStyle = bg;
    ctx.fillRect(bx - 3, by, w + 6, px * 1.3);
  }
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
  ctx.restore();
}

/** "Nice" tick values covering [min, max] with about `count` ticks. */
export function niceTicks(min, max, count = 4) {
  const span = max - min;
  if (!(span > 0)) return [min];
  const raw = span / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) || 10 * mag;
  const out = [];
  for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-9; v += step) out.push(+v.toFixed(10));
  return out;
}
