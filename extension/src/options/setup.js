// The page "Setup". The two models download by themselves (ai/auto-setup.js); this page shows how far they are, one row
// each, in plain words. A button appears only when a download was stopped or failed. Everything technical is under
// "Advanced" (options.js, pictures.js), which also owns the state and the downloads.
import { t } from '../shared/i18n.js';

/** The buttons shown here; the others (pause, cancel, delete) are under "Advanced". */
const SHOWN = new Set(['download', 'retry', 'retry-run']);

/**
 * What a row says for a state of its model (kevStatusInfo in core/modelcheck.js, picStatusInfo in core/picinfo.js). Pure.
 * @param {{id: string, size: string, buttons: object[], progress: {fraction: number, text: string}|null, note: string}} info
 * @param {string} download the words on the download button
 */
export function setupRow(info, download) {
  const done = info.id === 'ready';
  const buttons = done ? [] : info.buttons.filter((b) => SHOWN.has(b.id)).map((b) => (b.id === 'download' && info.id === 'not-downloaded' ? { ...b, text: download } : b));
  const text = done ? t('Ready') : info.id === 'unsupported' ? t('Not available in this browser yet.') : info.progress ? info.progress.text.split(' · ')[0] : info.size;   // the amount, without speed and file number
  return { state: info.id, done: done || info.id === 'unsupported', ready: done, buttons, text, note: info.note || '', fraction: info.progress ? info.progress.fraction : null };
}

/**
 * @param {{$: Function, h: Function, steps: {id: string, name: () => string, about: () => string, download: () => string, info: () => object, act: (id: string) => void}[]}} deps
 */
export function createSetup({ $, h, steps }) {
  const views = new Map();

  /** Number of models that are still missing. */
  const left = () => steps.filter((s) => !setupRow(s.info(), s.download()).done).length;

  function draw(step) {
    const row = setupRow(step.info(), step.download());
    const key = JSON.stringify([row.state, row.buttons, row.note, row.fraction === null]);
    const v = views.get(step.id);
    if (v && v.key === key) {                       // during a download only the bar and its text change, so a click never lands on a button that was just replaced
      if (row.fraction !== null) v.bar.value = row.fraction;
      v.text.textContent = row.text;
      return;
    }
    const bar = h('progress', { max: 1, value: row.fraction || 0, hidden: row.fraction === null });
    const text = h('span', {}, row.text);
    const el = h('div', { class: 'row setup-row', 'data-step': step.id, 'data-state': row.state },
      h('div', { class: 'label' }, step.name(), h('div', { class: 'sub' }, step.about()), bar, h('div', { class: row.ready ? 'sub ready' : 'sub' }, text), row.note ? h('div', { class: 'sub problem' }, row.note) : null),
      h('div', { class: 'control' }, row.buttons.map((b) => h('button', { type: 'button', class: b.primary ? 'primary' : '', 'data-act': b.id, disabled: !!b.disabled, title: b.why || null, onclick: () => step.act(b.id) }, b.text))));
    if (v) v.el.replaceWith(el); else $('setup-rows').append(el);
    views.set(step.id, { key, el, bar, text });
  }

  function paint() {
    if (!$('setup-rows')) return;
    steps.forEach(draw);
    const n = left();
    const busy = [...views.values()].some((v) => ['downloading', 'checking'].includes(v.el.dataset.state));
    $('setup-note').textContent = !n ? t('Everything is ready.') : busy ? t('You can close this page. The download goes on, and the word lists already work.') : '';
    const count = document.querySelector('#nav [data-pane="setup"] .count');
    if (count) count.textContent = n ? String(n) : '✓';
  }

  return { paint, left };
}
