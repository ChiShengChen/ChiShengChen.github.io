// Mode host: builds the shared experiment shell (title, limitation label, stage, readouts,
// toolbar, controls, method, links, back links) and owns the lifecycle of exactly one mode
// instance: mount / pause / resume / resize / destroy.
//
// A mode definition (modes/*.js default export) provides metadata plus create(api), which
// returns an instance { resize(w, h), step(dt), draw(), reset(), readouts(), describe(),
// settingsChanged?(what), destroy?() }. The instance owns its own simulation state.
import { createSurface, clearAtlasCache, RendererError } from './renderer.js';
import { Loop } from './scheduler.js';
import { h, slider, radios, select, checkbox, button } from './controls.js';

const KEY = 'pg-settings-v1';
const DETAILS = ['low', 'medium', 'high'];

/** Only optional visualisation settings are persisted, never the active mode. */
function readSettings() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || '{}');
    return {
      render: s.render === 'clean' || s.render === 'ascii' ? s.render : null,
      detail: DETAILS.includes(s.detail) ? s.detail : null,
    };
  } catch (e) {
    return { render: null, detail: null };
  }
}
function writeSettings(s) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch (e) { /* storage may be unavailable (private mode); settings stay in memory */ }
}

const isModified = (e) => e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey;

export function createHost(def, { container, announce, academicHref, onBack, position }) {
  const ac = new AbortController();
  const { signal } = ac;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const stored = readSettings();
  const autoDetail = matchMedia('(max-width: 640px)').matches || (navigator.hardwareConcurrency || 8) <= 4 ? 'low' : 'medium';
  const settings = { render: stored.render || 'ascii', detail: stored.detail || autoDetail };
  let detailLocked = !!stored.detail;
  let surface = null, loop = null, inst = null, io = null;
  let drawRaf = 0, descTimer = 0, lastReadout = 0, adaptMark = 0, destroyed = false, failed = false;

  // ---------- shell DOM ----------
  const back = (cls) => {
    const a = h('a', { class: `pg-back ${cls}`, href: academicHref }, h('span', { 'aria-hidden': 'true' }, '← '), 'Back to academic site');
    a.addEventListener('click', (e) => {
      if (isModified(e)) return;
      e.preventDefault();
      onBack();
    });
    return a;
  };
  const heading = h('h2', { id: 'pg-title', class: 'pg-title', tabindex: '-1' }, def.title, h('span', { class: 'pg-title-sub' }, ` — ${def.subtitle}`));
  const stage = h('div', { class: 'pg-stage' });
  const desc = h('p', { id: 'pg-desc', class: 'pg-desc' });
  const readoutEl = h('dl', { class: 'pg-readouts' });
  const playBtn = button({ label: 'Pause', onClick: () => togglePlay() });
  const resetBtn = button({ label: 'Reset', ariaLabel: 'Reset simulation', onClick: () => doReset() });
  const renderCtl = radios({
    legend: 'Render',
    options: [{ value: 'ascii', label: 'ASCII' }, { value: 'clean', label: 'Clean' }],
    value: settings.render,
    onChange: (v) => {
      settings.render = v;
      writeSettings({ render: settings.render, detail: detailLocked ? settings.detail : undefined });
      inst?.settingsChanged?.('render');
      changed();
    },
  });
  const detailCtl = radios({
    legend: 'Detail',
    options: DETAILS.map((d) => ({ value: d, label: d[0].toUpperCase() + d.slice(1, d === 'medium' ? 3 : undefined) })),
    value: settings.detail,
    onChange: (v) => {
      settings.detail = v;
      detailLocked = true;
      writeSettings({ render: settings.render, detail: v });
      inst?.settingsChanged?.('detail');
      changed();
    },
  });
  const controlsEl = h('div', { class: 'pg-controls' });
  const toolbar = h('div', { class: 'pg-toolbar', role: 'group', 'aria-label': 'Playback and rendering' },
    h('div', { class: 'pg-toolbar-buttons' }, playBtn, resetBtn), renderCtl.el, detailCtl.el);

  const linkList = def.links?.length
    ? h('ul', { class: 'pg-linklist' }, def.links.map((l) => h('li', {}, h('a', { href: l.href, target: '_blank', rel: 'noopener' }, l.title), h('span', { class: 'pg-venue' }, ` — ${l.venue}`))))
    : h('p', { class: 'pg-muted' }, def.linksNote || 'No related publications yet.');

  const root = h('section', { class: 'pg-root', 'data-mode': def.id, 'aria-labelledby': 'pg-title', style: `--pg-accent: ${def.accent}` },
    h('div', { class: 'pg-topbar' }, back('pg-back-top'), h('span', { class: 'pg-kicker' }, `Research Playground · ${position}`)),
    h('div', { class: 'pg-head' },
      heading,
      h('p', { class: 'pg-concept' }, def.concept),
      h('p', { class: 'pg-label' }, def.label)),
    h('figure', { class: 'pg-figure' }, stage, h('figcaption', {}, desc)),
    readoutEl,
    toolbar,
    h('div', { class: 'pg-body' },
      h('section', { class: 'pg-panel', 'aria-labelledby': 'pg-controls-h' }, h('h3', { id: 'pg-controls-h' }, 'Controls'), controlsEl),
      h('section', { class: 'pg-notes', 'aria-labelledby': 'pg-method-h' },
        h('h3', { id: 'pg-method-h' }, 'Method'), def.method.map((p) => h('p', {}, p)),
        h('h3', {}, 'Limitations'), h('ul', { class: 'pg-limits' }, def.limits.map((p) => h('li', {}, p))))),
    h('section', { class: 'pg-links', 'aria-labelledby': 'pg-links-h' }, h('h3', { id: 'pg-links-h' }, 'Related research'), linkList),
    h('p', { class: 'pg-foot' }, back('pg-back-bottom')));

  // ---------- API handed to the mode ----------
  const wrap = (fn) => (...args) => { fn(...args); changed(); };
  const api = {
    get surface() { return surface; },
    settings,
    signal,
    detailIndex: () => DETAILS.indexOf(settings.detail),
    reducedMotion: () => motion.matches,
    // "animating": true inside frames too (loop.running is 0 while a frame callback executes)
    isRunning: () => !!loop?.active,
    changed: () => changed(),
    requestDraw: () => requestDraw(),
    announce,
    controls: {
      group(title) {
        const g = h('div', { class: 'pg-ctl-group', role: 'group', 'aria-label': title });
        controlsEl.append(g);
        return g;
      },
      slider: (o, parent = controlsEl) => add(parent, slider({ ...o, onInput: wrap(o.onInput) }), o),
      radios: (o, parent = controlsEl) => add(parent, radios({ ...o, onChange: wrap(o.onChange) }), o),
      select: (o, parent = controlsEl) => add(parent, select({ ...o, onChange: wrap(o.onChange) }), o),
      checkbox: (o, parent = controlsEl) => add(parent, checkbox({ ...o, onChange: wrap(o.onChange) }), o),
      button: (o, parent = controlsEl) => { const b = button({ ...o, onClick: wrap(o.onClick) }); parent.append(b); return b; },
      note: (text, parent = controlsEl) => { const p = h('p', { class: 'pg-ctl-hint' }, text); parent.append(p); return p; },
    },
    /** Horizontal/vertical drag on the stage. touch-action: pan-y keeps vertical page scrolling. */
    onDrag(fn) {
      const c = surface.canvas;
      c.classList.add('pg-draggable');
      let last = null;
      c.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        last = [e.clientX, e.clientY];
        c.setPointerCapture?.(e.pointerId);
      }, { signal });
      c.addEventListener('pointermove', (e) => {
        if (!last) return;
        fn(e.clientX - last[0], e.clientY - last[1]);
        last = [e.clientX, e.clientY];
        requestDraw();
      }, { signal });
      const end = () => { last = null; };
      c.addEventListener('pointerup', end, { signal });
      c.addEventListener('pointercancel', end, { signal });
    },
    /** Pointer hover position in CSS px (null when the pointer leaves). */
    onHover(fn) {
      const c = surface.canvas;
      c.addEventListener('pointermove', (e) => {
        const r = c.getBoundingClientRect();
        fn(e.clientX - r.left, e.clientY - r.top, e.pointerType);
        requestDraw();
      }, { signal });
      c.addEventListener('pointerleave', () => { fn(null); requestDraw(); }, { signal });
    },
  };
  function add(parent, ctl, o = {}) {
    if (o.wide) ctl.el.classList.add('pg-ctl-wide');
    parent.append(ctl.el);
    return ctl;
  }

  // ---------- lifecycle ----------
  function mount() {
    container.replaceChildren(root);
    try {
      surface = createSurface(stage, {
        label: def.canvasLabel,
        onResize: (w, hgt) => {
          if (!inst) return;
          inst.resize(w, hgt);
          drawNow();
        },
      });
      surface.canvas.setAttribute('aria-describedby', 'pg-desc');
      inst = def.create(api);
      inst.resize(surface.width, surface.height);
    } catch (err) {
      fail(err);
      return false;
    }
    loop = new Loop(frame);
    loop.userPaused = motion.matches; // reduced motion: static first frame, Play is explicit
    if (document.hidden) loop.suspended.add('hidden');
    try {
      updatePlay();
      drawNow();
      describeNow();
      document.addEventListener('visibilitychange', () => loop.setSuspended('hidden', document.hidden), { signal });
      const onMotion = (e) => {
        if (e.matches && !loop.userPaused) {
          loop.setUserPaused(true);
          updatePlay();
          announce('Animation paused because reduced motion is preferred.');
        }
      };
      if (motion.addEventListener) motion.addEventListener('change', onMotion, { signal });
      else if (motion.addListener) { motion.addListener(onMotion); signal.addEventListener('abort', () => motion.removeListener(onMotion)); }
      surface.canvas.addEventListener('contextlost', () => loop.setSuspended('context', true), { signal });
      surface.canvas.addEventListener('contextrestored', () => {
        clearAtlasCache();
        loop.setSuspended('context', false);
        drawNow();
      }, { signal });
      if ('IntersectionObserver' in window) {
        io = new IntersectionObserver((entries) => {
          const e = entries[entries.length - 1];
          loop?.setSuspended('offscreen', !e.isIntersecting);
        });
        io.observe(stage);
      }
    } catch (err) {
      fail(err);
      return false;
    }
    if (failed) return false;
    loop.sync();
    return true;
  }

  function frame(dt) {
    try {
      inst.step(dt);
      draw();
    } catch (err) {
      fail(err);
      return;
    }
    const now = performance.now();
    if (now - lastReadout > 250) {
      lastReadout = now;
      updateReadouts();
      adapt();
    }
  }
  function draw() {
    surface.clear();
    inst.draw();
  }
  function drawNow() {
    if (destroyed || failed || !inst) return;
    if (drawRaf) cancelAnimationFrame(drawRaf);
    drawRaf = 0;
    try {
      draw();
      updateReadouts();
    } catch (err) {
      fail(err);
    }
  }
  /** Redraw once while paused (the running loop redraws every frame anyway). */
  function requestDraw() {
    if (destroyed || failed || !inst || loop?.active || drawRaf) return;
    drawRaf = requestAnimationFrame(() => {
      drawRaf = 0;
      drawNow();
    });
  }
  function changed() {
    requestDraw();
    clearTimeout(descTimer);
    descTimer = setTimeout(describeNow, 250);
  }
  function describeNow() {
    if (!destroyed && !failed && inst) desc.textContent = inst.describe();
  }
  const readoutCells = [];
  function updateReadouts() {
    const rows = inst?.readouts?.() || [];
    rows.forEach(([label, value], i) => {
      let cell = readoutCells[i];
      if (!cell) {
        cell = { dt: h('dt'), dd: h('dd') };
        readoutEl.append(h('div', {}, cell.dt, cell.dd));
        readoutCells[i] = cell;
      }
      if (cell.dt.textContent !== label) cell.dt.textContent = label;
      if (cell.dd.textContent !== value) cell.dd.textContent = value;
    });
  }
  function adapt() {
    if (detailLocked || loop.frames - adaptMark < 90) return;
    adaptMark = loop.frames;
    const idx = DETAILS.indexOf(settings.detail);
    if (idx > 0 && loop.stats().workMedian > 14) {
      settings.detail = DETAILS[idx - 1];
      detailCtl.set(settings.detail);
      inst.settingsChanged?.('detail');
      loop.resetStats();
      adaptMark = 0;
      announce(`Detail lowered to ${settings.detail} to keep the animation smooth.`);
    }
  }
  function updatePlay() {
    const paused = !loop || loop.userPaused;
    playBtn.textContent = paused ? '▶ Play' : '❚❚ Pause';
    playBtn.setAttribute('aria-label', paused ? 'Play animation' : 'Pause animation');
    root.classList.toggle('is-paused', paused);
  }
  function togglePlay() {
    if (!loop) return;
    loop.setUserPaused(!loop.userPaused);
    updatePlay();
    if (loop.userPaused) requestDraw();
  }
  function doReset() {
    if (!inst) return;
    inst.reset();
    drawNow();
    describeNow();
    announce('Simulation reset.');
  }
  function fail(err) {
    if (failed) return;
    failed = true;
    loop?.destroy();
    io?.disconnect();
    ac.abort(); // drop visibility / motion / canvas listeners of the failed instance
    // keep text, method, links and back links; replace the stage with an explanation
    const why = err instanceof RendererError ? err.message : 'The visualization stopped because of an unexpected error.';
    surface?.destroy();
    surface = null;
    stage.replaceChildren(h('div', { class: 'pg-fallback', role: 'note' },
      h('p', {}, h('strong', {}, 'This visualization could not run here. '), why),
      h('p', {}, h('span', { class: 'pg-muted' }, 'What it shows: '), def.summary)));
    stage.classList.add('is-failed');
    toolbar.hidden = true;
    controlsEl.closest('.pg-panel').hidden = true;
    readoutEl.hidden = true;
    desc.textContent = def.summary;
    announce(`${def.title} visualization unavailable: ${why}`);
    if (!(err instanceof RendererError)) console.error(err);
  }

  return {
    root,
    mount,
    pause() { loop?.setUserPaused(true); updatePlay(); requestDraw(); },
    resume() { loop?.setUserPaused(false); updatePlay(); },
    resize() { surface?.resize(); },
    focusTitle() { heading.focus(); },
    stats() {
      return { mode: def.id, failed, running: !!loop?.running, paused: !!loop?.userPaused, detail: settings.detail, render: settings.render, ...(loop ? loop.stats() : {}) };
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      ac.abort();
      io?.disconnect();
      loop?.destroy();
      if (drawRaf) cancelAnimationFrame(drawRaf);
      clearTimeout(descTimer);
      try { inst?.destroy?.(); } catch (e) { /* best effort */ }
      surface?.destroy();
      inst = null;
      surface = null;
      root.remove();
    },
  };
}
