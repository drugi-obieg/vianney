// "Choose parts of this page" (pop-up): the user points at a post, a comment or a result, and says what to do with all parts
// like it. The choice becomes a line of the user's filter list (core/sitefilters.js).

import { levelsAt } from '../core/pickselector.js';
import { t, direction } from '../shared/i18n.js';

const STYLE = `
  .frames div { position: fixed; box-sizing: border-box; pointer-events: none; border: 1px solid #b3424f; background: rgba(179,66,79,.10); border-radius: 3px; }
  .frames div.own { border-width: 2px; background: rgba(179,66,79,.24); }
  .bar { position: fixed; left: 50%; bottom: 18px; transform: translateX(-50%); box-sizing: border-box; width: max-content; max-width: min(760px, calc(100vw - 24px)); padding: 12px 14px;
         display: flex; flex-direction: column; gap: 9px; border-radius: 10px; background: #14110d; color: #efe7d6; font: 14px/1.4 system-ui, sans-serif; box-shadow: 0 6px 30px rgba(0,0,0,.45); }
  .row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; } .grow { flex: 1 1 auto; }
  code { font: 11px/1.3 ui-monospace, monospace; color: #a89a83; overflow-wrap: anywhere; max-height: 2.6em; overflow: hidden; }
  button { all: unset; cursor: pointer; box-sizing: border-box; padding: 6px 12px; border-radius: 6px; background: rgba(255,255,255,.12); font-weight: 600; }
  button:hover, button:focus-visible { background: rgba(255,255,255,.26); } button.main { background: #7a1f2b; } button.main:hover, button.main:focus-visible { background: #96303d; }
  button:disabled { opacity: .35; cursor: default; }`;
const MAX_FRAMES = 150;
const DONE_MS = 7000;
const BLOCKED = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend', 'dblclick', 'auxclick', 'contextmenu'];

let close = null;                    // ends the choice that is open

/** @param {{save: Function, take: Function}} deps save({kind, selector}) keeps a choice, take() takes it back */
export function startPicker({ save, take }) {
  if (close) close();
  const host = document.createElement('div');
  host.dataset.vianneyUi = 'pick';
  host.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483600;';
  const root = host.attachShadow({ mode: 'open' });
  const make = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children); return e; };
  const frames = make('div', { className: 'frames' });
  const bar = make('div', { className: 'bar', dir: direction() });
  bar.style.pointerEvents = 'auto';
  root.append(make('style', { textContent: STYLE }), frames, bar);
  document.documentElement.append(host);

  let levels = [];
  let at = 0;
  let fixed = false;                 // a part was clicked
  let over = null;

  const button = (label, act, main = false) => { const b = make('button', { type: 'button', textContent: label, className: main ? 'main' : '' }); b.addEventListener('click', act); return b; };
  const draw = () => {
    frames.replaceChildren();
    const level = levels[at];
    if (!level) return;
    let all = [];
    try { all = [...document.querySelectorAll(level.selector)]; } catch (e) { /* not possible: the selector was just used */ }
    for (const el of [level.el, ...all.filter((x) => x !== level.el)]) {
      const r = el.getBoundingClientRect();
      if (!r.width || r.bottom < 0 || r.top > innerHeight || frames.children.length >= MAX_FRAMES) continue;
      const f = make('div', { className: el === level.el ? 'own' : '' });
      f.style.cssText = `left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;`;
      frames.append(f);
    }
  };
  const write = () => {
    const level = levels[at];
    if (!fixed || !level) { bar.replaceChildren(make('div', { className: 'row' }, make('span', { className: 'grow', textContent: t('Point at a post, a comment or a result and click it.') }), button(t('Cancel'), end))); return; }
    const step = (by) => { at += by; draw(); write(); };
    const smaller = button(t('Smaller'), () => step(-1)); smaller.disabled = at === 0;
    const larger = button(t('Larger'), () => step(1)); larger.disabled = at === levels.length - 1;
    bar.replaceChildren(
      make('div', { className: 'row' }, make('span', { className: 'grow', textContent: level.count > 1 ? t('Similar parts on this page: {n}', { n: level.count }) : t('Only this part') }), smaller, larger),
      make('code', { textContent: level.selector }),
      make('div', { className: 'row' }, button(t('Check as one piece'), () => keep('check'), true), button(t('Always hide'), () => keep('hide')), button(t('Leave alone'), () => keep('skip')), make('span', { className: 'grow' }), button(t('Cancel'), end)),
    );
  };
  const keep = async (kind) => {
    const part = { kind, selector: levels[at].selector };
    stop();
    frames.replaceChildren();
    const r = await save(part);
    bar.replaceChildren(make('div', { className: 'row' }, make('span', { className: 'grow', textContent: r && r.ok ? t('Saved. The list is in the settings under Other websites.') : t('This could not be saved.') }),
      ...(r && r.ok ? [button(t('Undo'), () => { take(part); end(); })] : []), button(t('Close'), end)));
    setTimeout(end, DONE_MS);
  };

  const ours = (e) => e.composedPath().includes(host);
  const swallow = (e) => { if (ours(e)) return; e.preventDefault(); e.stopImmediatePropagation(); };
  const move = (e) => {
    if (fixed || ours(e) || e.target === over || !e.target.localName) return;
    over = e.target;
    ({ levels, start: at } = levelsAt(over));
    draw();
  };
  const click = (e) => {
    if (ours(e)) return;
    swallow(e);
    if (e.target !== over) { fixed = false; move(e); }                       // a tap, or another part after the first click
    fixed = levels.length > 0;
    write();
  };
  const key = (e) => { if (e.key === 'Escape') { swallow(e); e.preventDefault(); end(); } };
  const on = [['pointermove', move], ['click', click], ['keydown', key], ['scroll', draw], ['resize', draw], ...BLOCKED.map((n) => [n, swallow])];
  for (const [n, fn] of on) window.addEventListener(n, fn, { capture: true, passive: false });
  function stop() { for (const [n, fn] of on) window.removeEventListener(n, fn, { capture: true }); }
  function end() { stop(); host.remove(); if (close === end) close = null; }
  close = end;
  write();
}
