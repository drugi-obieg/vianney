// Toolbar popup: quick settings (switches and one stepper) and the recent activity, without the full settings page.
// Changes are saved immediately and open YouTube pages pick them up, as with the settings page.

import { loadSettings, saveSettings, mergeSettings, loadDefaultRulesText } from '../shared/config.js';
import { parseRules } from '../core/rules.js';
import { formatDuration, isDue } from '../core/breaktimer.js';
import { addToList } from '../core/lists.js';
import { censor } from '../core/censor.js';
import { TARGET } from '../shared/target.js';
import { SITES_PERMISSION, hostOf, setSite, siteOn, websiteOf } from '../core/sites.js';
import { t, N_, initLanguage, applyDocument, language, languageTag } from '../shared/i18n.js';

const $ = (id) => document.getElementById(id);

function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === false || v == null) continue;
    if (k === 'class') el.className = v;
    else if (k === 'checked' || k === 'disabled' || k === 'hidden') el[k] = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return el;
}

// Entries of the Settings tab as [label, path in the settings].
const HIDE = [[N_('Shorts'), ['cleanup', 'shorts']], [N_('Games'), ['cleanup', 'games']], [N_('Movies & TV'), ['cleanup', 'movies']], [N_('Explore section'), ['cleanup', 'explore']], [N_('More from YouTube'), ['cleanup', 'more']], [N_('Suggestions & banners'), ['cleanup', 'banners']]];
const CHECK = [[N_('Lists and search results'), ['surfaces', 'feed']], [N_('Recommended videos'), ['surfaces', 'related']], [N_('Video page'), ['surfaces', 'watchMeta']], [N_('Comments'), ['surfaces', 'comments']], [N_('Subtitles'), ['surfaces', 'subtitles']]];

let settings;
let log = [];
let breakState = null;
let names = {};
let flaggedOnly = true;
let site = null;   // {allowed: the browser gives access to other websites, host: that of the open tab, '' on YouTube and on pages that are no website}

const read = (path) => path.reduce((o, k) => (o == null ? o : o[k]), settings);
async function write(path, value) {
  settings = mergeSettings(settings);
  let o = settings;
  for (const k of path.slice(0, -1)) o = o[k];
  o[path[path.length - 1]] = value;
  await saveSettings(settings);
}

function switchRow(label, path) {
  const input = h('input', { type: 'checkbox', checked: read(path) !== false });
  input.addEventListener('change', () => write(path, input.checked));
  return h('div', { class: 'row' }, h('span', { class: 'label' }, label), h('label', { class: 'switch' }, input, h('span', { class: 'knob' })));
}

function stepperRow(label, path, format, { min, max, step }) {
  const value = h('span', { class: 'value' });
  const show = () => { value.textContent = format(read(path)); };
  const move = async (d) => { await write(path, Math.min(max, Math.max(min, Number(read(path)) + d * step))); show(); };
  show();
  return h('div', { class: 'row' }, h('span', { class: 'label' }, label), value,
    h('div', { class: 'stepper' }, h('button', { type: 'button', 'aria-label': t('Less: {label}', { label }), onclick: () => move(-1) }, '−'), h('button', { type: 'button', 'aria-label': t('More: {label}', { label }), onclick: () => move(1) }, '+')));
}

/** The website of the open tab. Its address can only be read once the browser gives access to all websites. */
async function readSite() {
  if (!TARGET.sites) return null;
  const allowed = await chrome.permissions.contains(SITES_PERMISSION).catch(() => false);
  const [tab] = allowed ? await chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []) : [];
  const host = tab && /^https?:/.test(tab.url || '') ? hostOf(tab.url) : '';
  return { allowed, tab: tab && tab.id, host: /(?:^|\.)youtube\.com$/.test(host) ? '' : host };
}

function siteRows() {
  const open = h('div', { class: 'row' }, h('button', { class: 'pill', type: 'button', onclick: () => openOptions('#sites') }, t('Set up')));
  if (!settings.sites.enabled || !site.allowed) return [open];
  if (!site.host) return [switchRow(t('Check other websites'), ['sites', 'enabled'])];
  const input = h('input', { type: 'checkbox', checked: siteOn({ ...settings, enabled: true }, site.host) });
  input.addEventListener('change', async () => { settings = mergeSettings(settings); settings.sites = setSite(settings.sites, site.host, input.checked); await saveSettings(settings); });
  const rows = [h('div', { class: 'row' }, h('span', { class: 'label' }, t('Check {site}', { site: site.host })), h('label', { class: 'switch' }, input, h('span', { class: 'knob' })))];
  if (input.checked) {
    // the script in the page takes over; it is not there in a page that was open before the website was switched on
    const pick = h('button', { class: 'pill', type: 'button', onclick: async () => {
      const r = await chrome.tabs.sendMessage(site.tab, { type: 'pick' }, { frameId: 0 }).catch(() => null);
      if (r && r.ok) window.close(); else pick.replaceWith(h('span', { class: 'value' }, t('Reload the page first.')));
    } }, t('Choose'));
    rows.push(h('div', { class: 'row' }, h('span', { class: 'label' }, t('Parts of this page')), pick));
  }
  return rows;
}

const group = (title, rows) => [h('div', { class: 'group-title' }, title), h('div', { class: 'group' }, rows)];

function renderSettings() {
  const box = $('settings');
  box.textContent = '';
  box.classList.toggle('off', !settings.enabled);
  if (isDue(breakState, settings.brk)) box.append(h('div', { class: 'callout' }, t('Time for a break.')));
  box.append(
    ...group(t('Hide'), HIDE.map(([l, p]) => switchRow(t(l), p))), // i18n-dynamic: labels are marked with N_()
    ...group(t('Check'), CHECK.map(([l, p]) => switchRow(t(l), p))), // i18n-dynamic: labels are marked with N_()
    ...(site ? group(t('Other websites'), siteRows()) : []),
    ...group(t('Break reminder'), [switchRow(t('Reminders'), ['brk', 'enabled']), stepperRow(t('Remind after'), ['brk', 'afterMinutes'], (n) => t('{n} min', { n }), { min: 15, max: 480, step: 15 })]),
  );
}

const today = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };
const flaggedToday = () => log.filter((e) => e.t >= today() && e.flagged && e.flagged.length).length;

function renderStatus() {
  $('status').textContent = settings.enabled ? t('{n} flagged today', { n: flaggedToday() }) : t('Off');
  $('enabled').checked = settings.enabled;
}

function renderActivity() {
  const box = $('activity');
  box.textContent = '';
  box.append(...group(t('Today'), [
    h('div', { class: 'row' }, h('span', { class: 'label' }, t('Flagged')), h('span', { class: 'value' }, String(flaggedToday()))),
    h('div', { class: 'row' }, h('span', { class: 'label' }, t('Watch time')), h('span', { class: 'value' }, breakState ? formatDuration(breakState.accumSeconds) : '–')),
  ]));
  const only = h('input', { type: 'checkbox', checked: flaggedOnly });
  only.addEventListener('change', () => { flaggedOnly = only.checked; renderActivity(); });
  box.append(...group(t('Recent'), [h('div', { class: 'row' }, h('span', { class: 'label' }, t('Flagged only')), h('label', { class: 'switch' }, only, h('span', { class: 'knob' })))]));
  const items = [...log].reverse().filter((e) => !flaggedOnly || (e.flagged && e.flagged.length)).slice(0, 8);
  const list = h('div', { class: 'group' });
  if (!items.length) list.append(h('div', { class: 'empty' }, flaggedOnly ? t('Nothing flagged yet.') : t('No activity yet.')));
  for (const e of items) {
    const flagged = e.flagged && e.flagged.length;
    const time = new Date(e.t).toLocaleTimeString(language() === 'en' ? [] : languageTag(), { hour: '2-digit', minute: '2-digit' });
    const entry = h('div', { class: 'entry' },
      h('div', { class: 'title' }, censor(e.title || t('(no title)'))),
      h('div', { class: 'meta' }, [time, e.n > 1 ? t('seen {n}×', { n: e.n }) : '', flagged ? e.flagged.map((id) => (names[id] ? t(names[id]) : id)).join(', ') : ''].filter(Boolean).join(' · '))); // i18n-dynamic: rule names come from the rule files
    // Offers Allow (flagged entries) or Block (others) for the video and for its channel.
    // A false alarm usually concerns the channel.
    const acts = h('div', { class: 'acts' });
    const offer = (label, key, value) => {
      const btn = h('button', { class: 'pill', type: 'button' }, label);
      btn.addEventListener('click', async () => {
        settings = mergeSettings(settings);
        settings.lists = addToList(settings.lists, key, value);
        await saveSettings(settings);
        btn.textContent = t('Added');
        btn.disabled = true;
      });
      acts.append(btn);
    };
    if (/^[\w-]{11}$/.test(e.id || '')) offer(flagged ? t('Allow video') : t('Block video'), flagged ? 'allowVideos' : 'denyVideos', e.id);
    if (e.channel && e.surface !== 'comment' && !websiteOf(e)) offer(flagged ? t('Allow channel') : t('Block channel'), flagged ? 'allowChannels' : 'denyChannels', e.channel);
    if (acts.children.length) entry.append(acts);
    list.append(entry);
  }
  box.append(list);
  box.append(h('div', { class: 'group-title' }, ''), h('div', { class: 'group' }, h('div', { class: 'row' }, h('button', { class: 'pill', type: 'button', onclick: () => openOptions('#log') }, t('Open Activity')))));
  if (TARGET.history) box.append(...group(t('Browsing history'), [h('div', { class: 'row' }, h('button', { class: 'pill', type: 'button', onclick: () => { chrome.tabs.create({ url: chrome.runtime.getURL('src/history/report.html') }); window.close(); } }, t('Open report')))]));
}

function openOptions(hash) {
  if (hash) chrome.tabs.create({ url: chrome.runtime.getURL('src/options/options.html' + hash) });
  else chrome.runtime.openOptionsPage();
  window.close();
}

function showTab(name) {
  for (const b of document.querySelectorAll('#tabs button')) b.setAttribute('aria-selected', String(b.dataset.tab === name));
  $('settings').hidden = name !== 'settings';
  $('activity').hidden = name !== 'activity';
  if (name === 'activity') renderActivity();
}

async function init() {
  settings = await loadSettings();
  await initLanguage(settings.language);   // must precede drawing: the page markup and every text built below use the catalog
  applyDocument();
  ({ log = [], breakState = null } = await chrome.storage.local.get(['log', 'breakState']));
  site = await readSite();
  try { names = Object.fromEntries(parseRules(settings.rulesText != null ? settings.rulesText : await loadDefaultRulesText()).rules.map((r) => [r.id, r.name])); } catch (e) { names = {}; }

  $('enabled').addEventListener('change', async () => { await write(['enabled'], $('enabled').checked); renderStatus(); renderSettings(); });
  for (const b of document.querySelectorAll('#tabs button')) b.addEventListener('click', () => showTab(b.dataset.tab));
  $('open').addEventListener('click', () => openOptions());
  renderStatus();
  renderSettings();

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.log) { log = changes.log.newValue || []; renderStatus(); if (!$('activity').hidden) renderActivity(); }
    if (changes.breakState) { breakState = changes.breakState.newValue || null; renderSettings(); if (!$('activity').hidden) renderActivity(); }
    if (changes.settings) {
      const was = settings.language;
      settings = mergeSettings(changes.settings.newValue);
      if (settings.language === was) { renderStatus(); renderSettings(); return; }
      // the language was changed on the settings page: draw everything again in the new language
      initLanguage(settings.language).then(() => { applyDocument(); renderStatus(); renderSettings(); if (!$('activity').hidden) renderActivity(); });
    }
  });
}

init();
