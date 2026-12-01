// Accessible form controls shared by every mode: native inputs with visible labels,
// values with units (also exposed as aria-valuetext), radio groups in fieldsets.

let uid = 0;
export const nextId = (p) => `pg-${p}-${++uid}`;

/** Tiny element factory. Attribute values of null/false are skipped; children may be strings. */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children.flat(Infinity)) if (c != null && c !== false) el.append(c);
  return el;
}

/** Range slider: label + live value (with unit) + optional hint. */
export function slider({ label, min, max, step, value, format, hint, onInput }) {
  const id = nextId('range');
  const fmt = format || ((v) => String(v));
  const out = h('output', { class: 'pg-ctl-value', for: id, 'aria-hidden': 'true' });
  const input = h('input', { type: 'range', id, min, max, step, value });
  const sync = () => {
    const text = fmt(+input.value);
    out.textContent = text;
    input.setAttribute('aria-valuetext', text);
  };
  input.addEventListener('input', () => {
    sync();
    onInput(+input.value);
  });
  sync();
  const hintEl = hint ? h('p', { class: 'pg-ctl-hint', id: `${id}-hint` }, hint) : null;
  if (hintEl) input.setAttribute('aria-describedby', hintEl.id);
  const el = h('div', { class: 'pg-ctl pg-ctl-range' }, h('div', { class: 'pg-ctl-head' }, h('label', { for: id }, label), out), input, hintEl);
  return {
    el, input,
    get value() { return +input.value; },
    set(v) { input.value = v; sync(); },
  };
}

/** Segmented single-choice control (radio group in a fieldset; arrow keys move between options). */
export function radios({ legend, options, value, onChange, hint }) {
  const name = nextId('choice');
  const row = h('div', { class: 'pg-seg-row' });
  const inputs = options.map((o) => {
    const id = nextId('opt');
    const input = h('input', { type: 'radio', name, id, value: o.value });
    input.checked = o.value === value;
    input.addEventListener('change', () => { if (input.checked) onChange(o.value); });
    row.append(h('span', { class: 'pg-seg-opt' }, input, h('label', { for: id, title: o.title || null }, o.label)));
    return input;
  });
  const hintEl = hint ? h('p', { class: 'pg-ctl-hint' }, hint) : null;
  const el = h('fieldset', { class: 'pg-ctl pg-seg' }, h('legend', {}, legend), row, hintEl);
  return {
    el,
    get value() { return inputs.find((i) => i.checked)?.value; },
    set(v) { inputs.forEach((i) => { i.checked = i.value === v; }); },
    setDisabled(v, disabled) {
      const i = inputs.find((x) => x.value === v);
      if (i) i.disabled = disabled;
    },
  };
}

/** Native select with a visible label. */
export function select({ label, options, value, onChange }) {
  const id = nextId('select');
  const sel = h('select', { id }, options.map((o) => h('option', { value: o.value }, o.label)));
  sel.value = value;
  sel.addEventListener('change', () => onChange(sel.value));
  const el = h('div', { class: 'pg-ctl pg-ctl-select' }, h('div', { class: 'pg-ctl-head' }, h('label', { for: id }, label)), sel);
  return { el, get value() { return sel.value; }, set(v) { sel.value = v; } };
}

/** Checkbox with label (an on/off overlay or view option). */
export function checkbox({ label, checked, onChange, hint }) {
  const id = nextId('check');
  const input = h('input', { type: 'checkbox', id });
  input.checked = !!checked;
  input.addEventListener('change', () => onChange(input.checked));
  const el = h('div', { class: 'pg-ctl pg-ctl-check' }, input, h('label', { for: id }, label), hint ? h('p', { class: 'pg-ctl-hint' }, hint) : null);
  return { el, get value() { return input.checked; }, set(v) { input.checked = !!v; } };
}

export function button({ label, onClick, cls = '', ariaLabel }) {
  const b = h('button', { type: 'button', class: `pg-btn ${cls}`.trim(), 'aria-label': ariaLabel || null }, label);
  b.addEventListener('click', onClick);
  return b;
}
