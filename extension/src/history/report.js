// Browsing-history report: reads the history of the chosen period, judges every page (core/history.js) and shows a grade,
// the rules and sites it came from, and the flagged pages.
//
// - The `history` permission is optional and requested here, on a click. The page can also give it back.
// - The report is neither stored nor sent: it exists only while this page is open.
// - Flagged pages are shown as text, not as links, so the report does not lead back to them.

import { loadSettings, saveSettings, loadPack } from '../shared/config.js';
import { Engine } from '../core/engine.js';
import { GRADES, LOWEST, pagesFrom, judgePage, summarize } from '../core/history.js';
import { WEEKS, dayStart } from '../core/habits.js';
import { formatDuration } from '../core/breaktimer.js';
import { createHabits } from './habits.js';
import { SITES_PERMISSION, setSite, siteOn } from '../core/sites.js';
import { switchSites } from '../shared/sites-switch.js';
import { addToList } from '../core/lists.js';
import { censor } from '../core/censor.js';
import { TARGET } from '../shared/target.js';
import { t, tn, initLanguage, applyDocument, language, languageTag } from '../shared/i18n.js';

const $ = (id) => document.getElementById(id);
const PERMISSION = { permissions: ['history'] };
const MAX_ENTRIES = 1000000;   // history.search returns 100 entries unless told otherwise
const SLICE_MS = 40;           // the page is redrawn between slices of this length
const PAGE_ROWS = 100;
const TOP = 10;                // rules and sites listed

function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === false || v == null) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
  return el;
}

let settings;
let pack;
let habits;
let run = 0;          // number of the current run; an older run that is still working stops
let filter = null;    // {kind: 'rule'|'site', id} or null
let rows = PAGE_ROWS;
let siteRows = TOP;

const locale = () => (language() === 'en' ? undefined : languageTag());
const percent = (x) => new Intl.NumberFormat(locale(), { style: 'percent', maximumFractionDigits: 1 }).format(x);
/** A share as text; a few pages among thousands read "< 0.1%", not "0%". */
const shareText = (x) => (x > 0 && x < 0.001 ? `< ${percent(0.001)}` : percent(x));
const number = (n) => new Intl.NumberFormat(locale()).format(n);
const ruleName = (id) => { const r = pack.parsed.rules.find((x) => x.id === id); return r ? t(r.name) : id; }; // i18n-dynamic: rule names come from the rule files
const say = (text) => { $('message').textContent = text; };

/** The limits of the grades in words that need no translation: "A < 1% · B < 3% · ... · F ≥ 25%". */
const scale = () => [...GRADES.map(([g, limit]) => `${g} < ${percent(limit)}`), `${LOWEST} ≥ ${percent(GRADES[GRADES.length - 1][1])}`].join(' · ');

function tallies(kind, list, name, repaint) {
  const most = list.length ? list[0].n : 1;
  return h('div', { class: 'group' }, list.slice(0, TOP).map(({ id, n }) => {
    const on = !!filter && filter.kind === kind && filter.id === id;
    return h('button', { type: 'button', class: 'tally', 'data-id': id, title: name(id), 'aria-pressed': String(on), onclick: () => { filter = on ? null : { kind, id }; rows = PAGE_ROWS; repaint(); } },
      h('span', { class: 'name' }, name(id)), h('span', {}, h('span', { class: 'bar', style: `display: block; width: ${(100 * n) / most}%` })), h('span', { class: 'n' }, number(n)));
  }));
}

function pageRow(page) {
  const { rules, list } = page.verdict;
  const why = rules.map((r) => `${ruleName(r.id)}: ${censor(r.hits.join(', '))}${r.where === 'address' ? ` (${t('in the address')})` : ''}`);
  if (list) why.push(t('your list'));
  return h('li', {},
    h('div', { class: 't' }, `${new Date(page.t).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' })} · ${page.host}`),
    h('div', {}, censor(page.title || page.address || t('(no title)'))),
    h('div', { class: 'flag' }, why.join(' · ')),
    page.id && !list ? h('div', { class: 'acts' }, h('button', {
      type: 'button', class: 'small',
      onclick: async () => {
        settings = await loadSettings();
        settings.lists = addToList(settings.lists, 'allowVideos', page.id);
        await saveSettings(settings);
        grade();
      },
    }, t('Allow this video'))) : null);
}

function toggle(label, checked, onChange) {
  const input = h('input', { type: 'checkbox', 'aria-label': label });
  input.checked = checked;
  input.addEventListener('change', () => onChange(input.checked));
  return h('div', { class: 'control' }, h('label', { class: 'switch' }, input, h('span', { class: 'knob' })));
}

const about = (s) => `≈ ${formatDuration(Math.max(60, s.seconds))} · ${tn('{n} visit', '{n} visits', s.visits, { n: number(s.visits) })}`;

/**
 * The websites used most, over the whole history that the browser keeps. Once other websites are checked, each has a switch.
 * "Copy list" is for telling somebody which websites need rules of their own.
 */
async function drawSites() {
  const box = $('sites');
  const list = habits.sites();
  if (!list.length) { box.replaceChildren(); return; }
  const allowed = TARGET.sites && await chrome.permissions.contains(SITES_PERMISSION).catch(() => false);
  const on = settings.sites.enabled && allowed;
  const save = async (change) => { settings = await loadSettings(); change(settings); await saveSettings(settings); };
  const copy = h('button', { type: 'button', class: 'small', id: 'copy-sites', onclick: async () => {
    await navigator.clipboard.writeText(list.slice(0, 100).map((s, i) => `${i + 1}. ${s.site}: ${about(s)}`).join('\n'));
    copy.textContent = t('Copied');
    setTimeout(() => { copy.textContent = t('Copy list'); }, 2000);
  } }, t('Copy list'));
  box.replaceChildren(...[
    h('div', { class: 'group-title' }, t('Most used websites'), ' ', copy),
    h('p', { class: 'muted' }, t('Last {n} weeks, by estimated time.', { n: WEEKS })),
    TARGET.sites ? h('div', { class: 'group' }, h('div', { class: 'row' }, h('div', { class: 'label' }, t('Check other websites'), h('div', { class: 'sub' }, t('Applies the rules outside YouTube.'))),
      toggle(t('Check other websites'), on, async (want) => { await switchSites(want, (enabled) => save((s) => { s.sites.enabled = enabled; })); drawSites(); }))) : null,
    h('div', { class: 'group', id: 'site-list' }, list.slice(0, siteRows).map((s) => h('div', { class: 'row' },
      h('div', { class: 'label' }, s.site, h('div', { class: 'sub' }, about(s))),
      on && s.site !== 'youtube.com' ? toggle(s.site, siteOn({ ...settings, enabled: true }, s.site), async (want) => { await save((x) => { x.sites = setSite(x.sites, s.site, want); }); drawSites(); }) : null))),
  ].filter(Boolean));
  if (list.length > siteRows) box.append(h('div', { class: 'btn-row' }, h('button', { type: 'button', onclick: () => { siteRows += PAGE_ROWS; drawSites(); } }, t('Show more'))));
}

function draw(flagged, total) {
  const box = $('result');
  const sum = summarize(flagged, total);
  const repaint = () => {
    const { activeElement } = document;
    const focused = activeElement && activeElement.dataset ? activeElement.dataset.id : null;
    const list = flagged.filter((p) => !filter || (filter.kind === 'site' ? p.host === filter.id : p.verdict.rules.some((r) => r.id === filter.id)));
    box.replaceChildren(
      h('div', { class: 'group grade' },
        h('div', { class: 'letter', id: 'letter' }, sum.grade || '–'),
        h('div', {},
          h('div', { id: 'count' }, tn('{flagged} of {total} page flagged ({percent})', '{flagged} of {total} pages flagged ({percent})', total, { flagged: number(sum.flagged), total: number(total), percent: shareText(sum.share) })),
          h('div', { class: 'sub' }, sum.grade ? scale() : t('Too few pages for a grade')))),
      h('p', { class: 'muted' }, t('A page counts once, however often it was opened. The word lists are mostly English and can be wrong.')));
    if (!flagged.length) return;
    if (sum.rules.length) box.append(h('div', { class: 'group-title' }, t('Rules')), tallies('rule', sum.rules, ruleName, repaint));
    box.append(h('div', { class: 'group-title' }, t('Sites')), tallies('site', sum.sites, (id) => id, repaint));
    box.append(h('div', { class: 'group-title' }, t('Flagged pages')), h('ol', { class: 'log', id: 'pages' }, list.slice(0, rows).map(pageRow)));
    if (list.length > rows) box.append(h('div', { class: 'btn-row' }, h('button', { type: 'button', id: 'more', onclick: () => { rows += PAGE_ROWS; repaint(); } }, t('Show more'))));
    if (focused) { const again = [...box.querySelectorAll('.tally')].find((el) => el.dataset.id === focused); if (again) again.focus(); }   // a redraw replaces the button that was pressed
  };
  repaint();
}

async function grade() {
  const mine = ++run;
  const bar = $('progress');
  filter = null;
  rows = PAGE_ROWS;
  $('ask').hidden = true;
  $('report').hidden = false;
  $('result').replaceChildren();
  $('habits').hidden = true;
  $('sites').replaceChildren();
  say(t('Reading the history…'));
  bar.value = 0;
  bar.hidden = false;
  try {
    if (!habits.loaded()) await habits.load({ stopped: () => mine !== run, progress: (x) => { bar.value = x; } });
    if (mine !== run) return;
    const days = Number($('period').value);          // whole calendar days, today included; 0 = everything
    const from = days ? dayStart(Date.now(), days - 1) : 0;
    const entries = await chrome.history.search({ text: '', startTime: from, maxResults: MAX_ENTRIES });
    const pages = pagesFrom(entries);
    const engine = new Engine({ rules: pack.parsed.rules, lexicons: pack.lexicons, settings });
    const flagged = [];
    let sliceEnd = 0;
    for (let i = 0; i < pages.length; i++) {
      if (performance.now() > sliceEnd) {
        bar.value = i / pages.length;
        await new Promise((r) => setTimeout(r));
        if (mine !== run) return;
        sliceEnd = performance.now() + SLICE_MS;
      }
      const verdict = judgePage(engine, pages[i], settings.lists);
      if (verdict) flagged.push({ ...pages[i], verdict });
    }
    if (mine !== run) return;
    say(pages.length ? '' : t('No pages in this period.'));
    if (pages.length) draw(flagged, pages.length);
    await drawSites();
    $('habits').hidden = false;
    habits.show({ from, days, label: $('period').selectedOptions[0].textContent });
  } catch (e) {
    if (mine === run) say(t('The check failed: {reason}', { reason: String((e && e.message) || e) }));
  }
  if (mine === run) bar.hidden = true;
}

function askFirst(message = '') {
  run++;
  habits.clear();
  $('report').hidden = true;
  $('result').replaceChildren();
  $('ask').hidden = false;
  say(message);
}

async function init() {
  settings = await loadSettings();
  await initLanguage(settings.language);
  applyDocument();
  pack = await loadPack(settings);
  habits = createHabits({ h, box: $('habits'), engine: new Engine({ rules: pack.parsed.rules, lexicons: pack.lexicons, settings }), breakMinutes: () => settings.brk.afterMinutes });
  $('allow').addEventListener('click', async () => {
    let granted = false;
    try { granted = await chrome.permissions.request(PERMISSION); } catch (e) { /* a browser without a history API, such as Firefox for Android */ say(t('This browser does not let extensions read the history.')); return; }
    if (granted && chrome.history) grade();
    else askFirst(t('There is no report without this permission.'));
  });
  $('withdraw').addEventListener('click', async () => { await chrome.permissions.remove(PERMISSION); askFirst(); });
  $('period').addEventListener('change', grade);
  if (await chrome.permissions.contains(PERMISSION) && chrome.history) grade(); else askFirst();
}

init();
