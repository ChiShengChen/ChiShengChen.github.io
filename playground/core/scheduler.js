// requestAnimationFrame lifecycle for the single active simulation.
// The loop runs only while the user has not paused it and no suspension reason is active
// (hidden tab, stage scrolled off-screen). Work time per frame is recorded for the
// adaptive-detail check and for performance measurement.

const N = 120;

export class Loop {
  constructor(tick) {
    this.tick = tick;
    this.raf = 0;
    this.last = 0;
    this.userPaused = false;
    this.suspended = new Set();
    this.dead = false;
    this.frames = 0;
    this.work = new Float32Array(N);
    this.interval = new Float32Array(N);
    this.frame = this.frame.bind(this);
  }
  get running() {
    return this.raf !== 0;
  }
  get active() {
    return !this.dead && !this.userPaused && this.suspended.size === 0;
  }
  setUserPaused(paused) {
    this.userPaused = paused;
    this.sync();
  }
  setSuspended(reason, on) {
    if (on) this.suspended.add(reason);
    else this.suspended.delete(reason);
    this.sync();
  }
  sync() {
    if (this.active && !this.raf) {
      this.last = 0;
      this.raf = requestAnimationFrame(this.frame);
    } else if (!this.active && this.raf) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
    }
  }
  frame(now) {
    this.raf = 0;
    if (!this.active) return;
    const dt = this.last ? Math.min(0.05, (now - this.last) / 1000) : 1 / 60;
    const iv = this.last ? now - this.last : 0;
    this.last = now;
    const t0 = performance.now();
    this.tick(dt);
    const k = this.frames % N;
    this.work[k] = performance.now() - t0;
    this.interval[k] = iv;
    this.frames++;
    if (this.active && !this.raf) this.raf = requestAnimationFrame(this.frame);
  }
  /** Median / p95 work time (ms) and median frame interval over the last <=120 frames. */
  stats() {
    const n = Math.min(this.frames, N);
    if (!n) return { frames: 0, workMedian: 0, workP95: 0, fps: 0 };
    const w = Array.from(this.work.subarray(0, n)).sort((a, b) => a - b);
    const iv = Array.from(this.interval.subarray(0, n)).filter((x) => x > 0).sort((a, b) => a - b);
    const med = iv.length ? iv[iv.length >> 1] : 0;
    return {
      frames: this.frames,
      workMedian: w[n >> 1],
      workP95: w[Math.min(n - 1, Math.floor(n * 0.95))],
      fps: med ? 1000 / med : 0,
    };
  }
  resetStats() {
    this.frames = 0;
  }
  destroy() {
    this.dead = true;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
  }
}
