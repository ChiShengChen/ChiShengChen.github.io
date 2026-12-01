// Research Playground mode switch: URL state, history, focus and lazy lifecycle.
// This is the only playground script on the default page. It never restores a mode from
// storage: `/` always opens Academic; only an explicit `?mode=` deep link opens a mode.
// Renderers, simulations and playground.css load on first opt-in via dynamic import.

const nav = document.querySelector('.pg-switch');
const academic = document.getElementById('academic-view');
if (nav && academic) init();

function init() {
  const html = document.documentElement;
  const links = [...nav.querySelectorAll('a[data-mode]')];
  const MODES = links.map((a) => a.dataset.mode).filter((m) => m !== 'academic');
  const label = (m) => links.find((a) => a.dataset.mode === m)?.textContent.trim() || m;
  const baseTitle = document.title;
  const siteName = baseTitle.split(' — ')[0];
  const status = document.createElement('p');
  status.className = 'pg-sr-only';
  status.setAttribute('aria-live', 'polite');
  nav.append(status);

  let current = null;
  let host = null;
  let token = 0;
  let view = null;
  let academicScroll = 0;
  let cssPromise = null;

  const modeOf = (search) => {
    const m = new URLSearchParams(search).get('mode');
    return MODES.includes(m) ? m : 'academic';
  };
  const urlFor = (mode) => {
    const u = new URL(location.href);
    if (mode === 'academic') u.searchParams.delete('mode');
    else u.searchParams.set('mode', mode);
    u.hash = '';
    return u;
  };
  const rel = (u) => u.pathname + u.search + u.hash;
  const samePage = (a, b) => a.replace(/index\.html$/, '') === b.replace(/index\.html$/, '');
  const isModified = (e) => e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey;

  function announce(msg) {
    status.textContent = '';
    setTimeout(() => { status.textContent = msg; }, 30);
  }

  function markActive(mode) {
    for (const a of links) {
      const on = a.dataset.mode === mode;
      if (on) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
      a.href = rel(urlFor(a.dataset.mode)); // keep unrelated query parameters on every link
    }
    const active = links.find((a) => a.dataset.mode === mode);
    const row = active?.closest('ul');
    if (row && row.scrollWidth > row.clientWidth) {
      row.scrollLeft = active.offsetLeft - (row.clientWidth - active.offsetWidth) / 2;
    }
  }

  function ensureView() {
    if (!view) {
      view = document.createElement('div');
      view.id = 'pg-view';
      view.className = 'pg-view';
      academic.after(view);
    }
    return view;
  }

  function ensureCss() {
    if (!cssPromise) {
      cssPromise = new Promise((resolve, reject) => {
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = new URL('./playground.css', import.meta.url).href;
        link.onload = () => resolve();
        link.onerror = () => { cssPromise = null; link.remove(); reject(new Error('stylesheet failed to load')); };
        document.head.append(link);
      });
    }
    return cssPromise;
  }

  function destroyHost() {
    host?.destroy();
    host = null;
  }

  function scrollToId(hash) {
    const id = decodeURIComponent(hash.slice(1));
    const el = id && document.getElementById(id);
    if (!el) return false;
    el.scrollIntoView({ block: 'start' });
    // move focus like a fragment navigation would, without leaving a tabindex behind
    if (!el.hasAttribute('tabindex')) {
      el.setAttribute('tabindex', '-1');
      el.addEventListener('blur', () => el.removeAttribute('tabindex'), { once: true });
    }
    el.focus({ preventScroll: true });
    return true;
  }

  function showStatus(mode, text, retry) {
    const v = ensureView();
    v.replaceChildren();
    const box = document.createElement('div');
    box.className = 'pg-status';
    const p = document.createElement('p');
    p.textContent = text;
    box.append(p);
    if (retry) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = 'Retry';
      // a failed dynamic import stays cached in this document's module map: reload to retry
      b.addEventListener('click', () => location.reload());
      box.append(b, ' ');
      const a = document.createElement('a');
      a.href = rel(urlFor('academic'));
      a.textContent = 'Back to academic site';
      a.addEventListener('click', (e) => { if (isModified(e)) return; e.preventDefault(); go('academic', { focusSwitch: true }); });
      box.append(a);
    } else {
      box.setAttribute('role', 'status');
    }
    v.append(box);
  }

  async function apply(mode, opts = {}) {
    if (mode === current) return;
    const my = ++token;
    current = mode;
    markActive(mode);
    // back/forward can destroy the view that holds focus: keep focus on the switch instead
    const focusLost = view && view.contains(document.activeElement);
    const keepFocus = () => { if (focusLost) links.find((a) => a.dataset.mode === mode)?.focus({ preventScroll: true }); };

    if (mode === 'academic') {
      destroyHost();
      if (view) { view.hidden = true; view.replaceChildren(); }
      academic.hidden = false;
      html.classList.remove('pg-boot', 'pg-active');
      document.title = baseTitle;
      if (opts.initial) return;
      if (opts.hash) scrollToId(opts.hash);
      else window.scrollTo(0, academicScroll);
      if (opts.focusSwitch || focusLost) links[0].focus({ preventScroll: true });
      announce('Academic site shown.');
      return;
    }

    academic.hidden = true;
    ensureView().hidden = false;
    html.classList.add('pg-active');
    document.title = `${label(mode)} · Research Playground — ${siteName}`;
    destroyHost();
    showStatus(mode, `Loading ${label(mode)}…`);
    try {
      const [registry, def] = await Promise.all([
        import('./registry.js'),
        import('./registry.js').then((r) => r.load(mode)),
        ensureCss(),
      ]);
      if (my !== token) return; // a newer switch happened while loading
      const order = registry.ORDER;
      host = registry.createHost(def, {
        container: view,
        announce,
        academicHref: rel(urlFor('academic')),
        onBack: () => go('academic', { focusSwitch: true }),
        position: `${String(order.indexOf(mode) + 1).padStart(2, '0')} / ${String(order.length).padStart(2, '0')}`,
      });
      const ok = host.mount(); // on failure the host has already announced why
      html.classList.remove('pg-boot');
      if (view.getBoundingClientRect().top < 0) nav.scrollIntoView({ block: 'start' });
      keepFocus();
      if (ok && !opts.initial) announce(`${label(mode)} playground opened below.`);
    } catch (err) {
      if (my !== token) return;
      html.classList.remove('pg-boot');
      keepFocus();
      showStatus(mode, `The ${label(mode)} visualization could not be loaded (${err.message || 'network error'}). The academic site is unaffected.`, true);
      announce(`${label(mode)} could not be loaded.`);
    }
  }

  function go(mode, opts = {}) {
    if (mode === current) return;
    if (current === 'academic') academicScroll = window.scrollY;
    history.pushState({ pgMode: mode }, '', rel(urlFor(mode)));
    apply(mode, opts);
  }

  nav.addEventListener('click', (e) => {
    const a = e.target.closest('a[data-mode]');
    if (!a || isModified(e)) return;
    e.preventDefault();
    go(a.dataset.mode);
  });

  // In-page links (header nav, "#research", "index.html#about") return to Academic first.
  document.addEventListener('click', (e) => {
    if (current === 'academic' || e.defaultPrevented || isModified(e)) return;
    const a = e.target.closest('a[href]');
    if (!a || nav.contains(a) || a.closest('#pg-view')) return;
    const u = new URL(a.getAttribute('href'), location.href);
    if (u.origin !== location.origin || !samePage(u.pathname, location.pathname) || !u.hash) return;
    e.preventDefault();
    const next = urlFor('academic');
    next.hash = u.hash;
    history.pushState({ pgMode: 'academic' }, '', rel(next));
    apply('academic', { hash: u.hash });
  });

  window.addEventListener('popstate', () => {
    const mode = modeOf(location.search);
    if (mode === current) return;
    if (current === 'academic') academicScroll = window.scrollY;
    apply(mode, { pop: true });
  });

  // Unknown or explicit "academic" mode values fall back to the canonical academic URL.
  const requested = new URLSearchParams(location.search).get('mode');
  if (requested !== null && !MODES.includes(requested)) history.replaceState(history.state, '', rel(new URL(urlFor('academic').href + location.hash)));
  apply(modeOf(location.search), { initial: true });

  // Inspection hook used by the regression tests and performance measurements.
  window.__researchPlayground = {
    get mode() { return current; },
    stats: () => host?.stats() || null,
    pause: () => host?.pause(),
    resume: () => host?.resume(),
  };
}
