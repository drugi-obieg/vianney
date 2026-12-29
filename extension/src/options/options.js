// Settings page: rules (with a sensitivity control each), break reminder, scope, clean up, on-device AI, images,
// allow & block lists, activity log and rule tester.

import { loadSettings, saveSettings, loadPack, loadDefaultRulesText, mergeSettings } from '../shared/config.js';
import { SECTION_KEYS, resetKeys, allKeys } from '../shared/reset.js';
import { Engine } from '../core/engine.js';
import { parseRules, splitLine, ACTIONS } from '../core/rules.js';
import { flagAtFor, wouldChange, uncertainFloor, PRESETS } from '../core/sensitivity.js';
import { formatDuration } from '../core/breaktimer.js';
import { addToList, parseListText, videoIdFrom } from '../core/lists.js';
import { recommend, machineRows, duration, kevStatusInfo } from '../core/modelcheck.js';
import { KEV, chooseSet } from '../ai/kev-manifest.js';
import { probeGpu } from '../ai/kev-gpu.js';
import { MODEL_NAMES, countLines, runCheck, summarize, modelsSeen, describeLine, describeRule, describeTotals } from '../core/examplecheck.js';
import { censor } from '../core/censor.js';
import { normalizeTitles } from '../core/cleanup.js';
import { t, tn, N_, initLanguage, applyDocument, LANGUAGES, AUTO, isLanguage, language, languageTag } from '../shared/i18n.js';
import { icon } from './icons.js';
import { createPictures } from './pictures.js';
import { createSetup } from './setup.js';
import { TARGET } from '../shared/target.js';
import { hostOf, setSite, siteOn, SITES_PERMISSION, websiteOf } from '../core/sites.js';
import { hostsOff, parseFilters } from '../core/sitefilters.js';
import { switchSites } from '../shared/sites-switch.js';
import { picModel, modelSetting } from '../core/picmodels.js';

const $ = (id) => document.getElementById(id);

function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === false || v == null) continue;
    if (k === 'class') el.className = v;
    else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'hidden') el[k] = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return el;
}

// Small (?) button that opens a popover with an explanation.
let helpCount = 0;
function help(content, label = t('More information')) {
  const id = 'help-' + (++helpCount);
  const body = typeof content === 'string' ? h('p', {}, content) : content;
  const pop = h('div', { id, class: 'popover', popover: 'auto' }, body);
  const btn = h('button', { class: 'help', type: 'button', 'aria-label': label, popovertarget: id }, '?');
  pop.addEventListener('beforetoggle', (e) => { if (e.newState === 'open') pop.style.visibility = 'hidden'; });
  pop.addEventListener('toggle', (e) => {
    if (e.newState !== 'open') return;
    const r = btn.getBoundingClientRect();
    const w = pop.offsetWidth;
    const hgt = pop.offsetHeight;
    const left = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), window.innerWidth - w - 8);
    const below = r.bottom + 6 + hgt <= window.innerHeight - 8;
    pop.style.left = left + 'px';
    pop.style.top = (below ? r.bottom + 6 : Math.max(8, r.top - hgt - 6)) + 'px';
    pop.style.visibility = 'visible';
  });
  return h('span', { class: 'help-wrap' }, btn, pop);
}

let settings;
let pack;
let defaultRulesText = '';
let log = [];

async function update(mutator) {
  settings = mergeSettings(settings);
  mutator(settings);
  await saveSettings(settings);
}

const pictures = createPictures({ $, h, help, getSettings: () => settings, update, getPack: () => pack, changed: () => setup.paint() });
const setup = createSetup({ $, h, steps: [
  { id: 'text', name: () => t('Text model'), about: () => t('Reads titles and comments when the word lists are unsure.'), download: () => t('Download text model'), info: () => kevInfo(), act: (id) => kevAct(id) },
  { id: 'image', name: () => t('Image model'), about: () => t('Looks at thumbnails, videos and pictures.'), download: () => t('Download image model'), info: () => pictures.setupInfo(), act: (id) => pictures.setupAct(id) },
] });

const pct = (x) => Math.round(x * 100) + '%';
// Display names for the engine's `via` values (how a verdict was reached).
const VIA_LABEL = { mark: N_("YouTube's music mark"), lexicon: N_('word list'), 'lexicon+model': N_('word list, confirmed by on-device AI'), model: N_('on-device AI'), classifier: N_('picture model'), list: N_('your list') };
const viaName = (via) => t(VIA_LABEL[via] || via); // i18n-dynamic: VIA_LABEL is marked with N_

// Time of day in the page language; English uses the browser's default format.
const clock = (ms) => new Date(ms).toLocaleTimeString(language() === 'en' ? undefined : languageTag());

// ------------------------------------------------------------------ display names and rule groups
const SURFACE_NAME = {
  'feed-card': N_('Lists and search results'), related: N_('Recommended videos'), 'watch-meta': N_('Video page'), comment: N_('Comments'), subtitles: N_('Subtitles'),
  thumbnail: N_('Thumbnails'), video: N_('Videos'), site: N_('Other websites'),
};
const surfaceName = (surface) => t(SURFACE_NAME[surface] || surface); // i18n-dynamic: SURFACE_NAME is marked with N_
// Display names of the actions a rule takes when it flags. The action in force is the user's choice, else the rule text's.
const ACTION_LABEL = {
  hide: N_('Hide'), blank: N_('Blank'), dim: N_('Dim & label'), label: N_('Label'), blur: N_('Blur'), blackout: N_('Black out'), 'warn-overlay': N_('Pause & warn'),
  cover: N_('Cover'), 'mute-word': N_('Mute word'), 'skip-segment': N_('Skip segment'), 'censor-caption': N_('Mask caption'),
};
const actionName = (action) => t(ACTION_LABEL[action] || action); // i18n-dynamic: ACTION_LABEL is marked with N_
// Rule groups in display order. A rule whose group is not listed here falls under OTHER_GROUP.
const RULE_GROUPS = [
  { id: 'purity', title: N_('Lewdness and immodesty'), icon: 'eye-off', color: 'pink' },
  { id: 'speech', title: N_('Swearing and cursing'), icon: 'message-square-warning', color: 'red' },
  { id: 'people', title: N_('Talk about other people'), icon: 'users', color: 'orange' },
  { id: 'belief', title: N_('Unbelief and other religions'), icon: 'book-open', color: 'blue' },
  { id: 'anticatholic', title: N_('Anti-Catholicism'), icon: 'church', color: 'purple' },
  { id: 'leisure', title: N_('Games, shows and excess'), icon: 'dices', color: 'indigo' },
  { id: 'pictures', title: N_('Images (experimental)'), icon: 'image', color: 'teal' },
];
const OTHER_GROUP = { id: 'other', title: N_('Other'), icon: 'shield-check', color: 'grey' };
const groupOf = (rule) => RULE_GROUPS.find((g) => g.id === rule.group) || OTHER_GROUP;
const groupTitle = (g) => t(g.title); // i18n-dynamic: the titles are marked with N_ above

// Lower-case names of the levels of a scaled rule (`levels: none, mild, heavy` in rules/*.rules).
// A level not listed here is shown as written in the rule.
const LEVEL_NAME = { none: N_('none'), mild: N_('mild'), heavy: N_('heavy') };
const levelName = (level) => t(LEVEL_NAME[level] || level); // i18n-dynamic: LEVEL_NAME is marked with N_
const capital = (text) => `${text[0].toUpperCase()}${text.slice(1)}`;

const tile = (iconName, color, cls = '') => { const el = h('span', { class: `tile ${cls} c-${color}` }); el.append(icon(iconName, cls === 'big' ? 24 : 15)); return el; };
const isEnabled = (rule) => (settings.ruleEnabled[rule.id] !== undefined ? settings.ruleEnabled[rule.id] : rule.enabled);

/** Returns a macOS-style switch built on a checkbox. */
function toggleSwitch(checked, onChange) {
  const input = h('input', { type: 'checkbox', checked: !!checked });
  input.addEventListener('change', () => onChange(input.checked));
  const label = h('label', { class: 'switch' }, input, h('span', { class: 'knob' }));
  label.addEventListener('click', (e) => e.stopPropagation()); // the surrounding row opens the rule on click; the switch must not trigger that
  return label;
}

// ------------------------------------------------------------------ rules
/** Returns the highest entry weight in the rule's word lists, the most a lexicon alone can reach. */
function lexiconReach(rule) {
  let reach = 0;
  for (const name of rule.lexicon) for (const e of (pack.lexicons[name] && pack.lexicons[name].entries) || []) reach = Math.max(reach, e.weight);
  return reach;
}

const MEDIA_SURFACES = ['thumbnail'];
const isMediaRule = (rule) => rule.where.length > 0 && rule.where.every((w) => MEDIA_SURFACES.includes(w));

/** Returns how a rule decides at the current sensitivity: word list alone, with the model, or never. */
function ruleMode(rule) {
  if (isMediaRule(rule)) return { id: 'exp', label: t('Experimental'), text: t('Analyzes thumbnails with a picture model. Inactive until Images is on.') };
  const weights = rule.lexicon.flatMap((n) => ((pack.lexicons[n] && pack.lexicons[n].entries) || []).map((e) => e.weight));
  const flagAt = flagAtFor(rule, settings);
  const floor = uncertainFloor(flagAt, rule.band === null ? undefined : rule.band);
  if (weights.some((w) => w >= flagAt - 1e-9)) return { id: 'words', label: t('Word list'), text: t('Flags from its word list alone.') };
  if (rule.asks.length && weights.some((w) => w >= floor - 1e-9)) return { id: 'ai', label: t('Needs AI'), text: t('The word list raises suspicion and the on-device AI decides. Without it, nothing is flagged unless sensitivity is lowered.') };
  return { id: 'no', label: t('Never flags'), text: t('Cannot flag at this sensitivity. Lower it.') };
}

const modePill = (m) => (m.id === 'words' ? null : h('span', { class: `pill ${m.id === 'exp' ? 'exp' : m.id === 'ai' ? 'ai' : 'no'}`, title: m.text }, m.label));

let ruleView = 'compact';
let searchQuery = '';

// Text a search matches: name, title and plain text in the page language and in English, the group title and the examples.
const ruleText = (r) => [t(r.name), r.name, t(r.title), r.title, t(r.plain), r.plain, groupTitle(groupOf(r)), ...r.examples].join(' ').toLowerCase(); // i18n-dynamic: rule texts are translated using their English text
/** Splits a query into words and drops the last letter of words with 5 or more letters, so "gamble" matches "gambling". */
const searchTerms = (q) => q.toLowerCase().split(/\s+/).filter(Boolean).map((w) => (w.length >= 5 ? w.slice(0, -1) : w));
const ruleMatches = (r, q) => !q || searchTerms(q).every((w) => ruleText(r).includes(w));

/** Wraps the searched words in <mark> elements. */
function hl(text) {
  const words = searchTerms(searchQuery).filter((w) => w.length > 1);
  if (!words.length) return text;
  const re = new RegExp('(' + words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')', 'ig');
  return text.split(re).map((part, i) => (i % 2 ? h('mark', {}, part) : part));
}

function ruleRow(rule) {
  const g = groupOf(rule);
  const on = isEnabled(rule);
  const mode = ruleMode(rule);
  const sw = toggleSwitch(on, async (checked) => {
    await update((s) => { s.ruleEnabled[rule.id] = checked; });
    row.classList.toggle('off', !checked);
    updateStatus();
  });
  const chev = h('span', { class: 'chev' }); chev.append(icon('chevron-right', 16));
  const row = h('div', { class: 'row rule-row' + (on ? '' : ' off'), 'data-rule': rule.id, role: 'link', tabindex: '0', title: t(rule.title) }, // i18n-dynamic
    tile(g.icon, g.color),
    h('div', { class: 'label' },
      h('div', { class: 'title' }, hl(t(rule.name)), modePill(mode)), // i18n-dynamic
      rule.examples.length ? h('div', { class: 'eg' }, t('Example: “{text}”', { text: censor(rule.examples[0]) })) : null),
    h('div', { class: 'control' }, sw, chev));
  const open = () => { location.hash = '#rules/' + rule.id; };
  row.addEventListener('click', open);
  row.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
  return row;
}

function renderRules() {
  const list = $('rule-list');
  list.textContent = '';
  list.classList.toggle('show-examples', ruleView === 'examples');
  let shown = 0;
  const known = new Set(RULE_GROUPS.map((g) => g.id));
  const buckets = [...RULE_GROUPS, OTHER_GROUP];
  for (const g of buckets) {
    const rules = pack.parsed.rules.filter((r) => (known.has(r.group) ? r.group : 'other') === g.id && ruleMatches(r, searchQuery));
    if (!rules.length) continue;
    shown += rules.length;
    list.append(h('div', { class: 'rule-group', 'data-group': g.id }, h('div', { class: 'group-title' }, groupTitle(g)), h('div', { class: 'group' }, rules.map(ruleRow))));
  }
  if (!shown) list.append(h('div', { class: 'no-match' }, searchQuery ? t('No rule matches “{query}”.', { query: searchQuery }) : t('There are no rules.')));
  updateStatus();
}

function updateStatus() {
  const total = pack.parsed.rules.length;
  // a picture rule is active only while Images is on
  const on = pack.parsed.rules.filter((r) => isEnabled(r) && (!isMediaRule(r) || settings.media.enabled)).length;
  const waiting = pack.parsed.rules.filter((r) => isEnabled(r) && isMediaRule(r) && !settings.media.enabled).length;
  const count = document.querySelector('#nav [data-pane="rules"] .count');
  if (count) count.textContent = String(on);
  const sum = $('rules-summary');
  sum.textContent = t('{on} of {total} on', { on, total });
  if (waiting) sum.append(help(tn('{n} image rule is enabled but inactive until Images is on.', '{n} image rules are enabled but inactive until Images is on.', waiting), t('About inactive rules')));
  document.getElementById('nav').classList.toggle('is-off', !settings.enabled);
}

function actionControls(rule) {
  const wrap = h('div', { class: 'acts-row' });
  const own = () => (settings.actions && settings.actions[rule.id]) || {};
  const picks = [];
  for (const surface of rule.where) {
    if (!ACTIONS[surface]) continue;
    const fallback = rule.action[surface];     // the action in the rule text; shown when the user has not chosen another
    const choices = ACTIONS[surface].includes(fallback) ? ACTIONS[surface] : [fallback, ...ACTIONS[surface]];
    const sel = h('select', { 'aria-label': t('Action: {surface}', { surface: surfaceName(surface) }) }, choices.map((a) => h('option', { value: a }, actionName(a))));
    sel.value = own()[surface] || fallback;
    sel.addEventListener('change', async () => {
      await update((s) => {
        s.actions = s.actions || {};
        const mine = { ...(s.actions[rule.id] || {}) };
        if (sel.value === fallback) delete mine[surface]; else mine[surface] = sel.value;   // the rule's own action is not stored as a user setting
        if (Object.keys(mine).length) s.actions[rule.id] = mine; else delete s.actions[rule.id];
      });
      refresh();
    });
    picks.push([sel, fallback]);
    wrap.append(h('div', { class: 'line' }, h('span', {}, surfaceName(surface)), sel));
  }
  const reset = h('button', {
    type: 'button', class: 'small', title: t('Put what this rule does back to what the rule says'),
    onclick: async () => {
      await update((s) => { if (s.actions) delete s.actions[rule.id]; });
      for (const [sel, fallback] of picks) sel.value = fallback;
      refresh();
    },
  }, t('Reset to defaults'));
  const refresh = () => { reset.disabled = !Object.keys(own()).length; };
  refresh();
  wrap.append(h('div', { class: 'line reset' }, reset));
  return wrap;
}

function sensitivityControl(rule, card, onReset) {
  const preview = h('p', { class: 'preview' });
  const reachNote = h('p', { class: 'reach' });
  const blocked = h('span', { class: 'pill no', hidden: true }, t('Never flags'));
  const showReach = (candidate) => {
    let text = '';
    if (isMediaRule(rule)) {      // a picture model returns a probability for every picture, so any level is reachable
      reachNote.textContent = t('Needs Images to be on.');
      blocked.hidden = true;
      return;
    }
    const reach = lexiconReach(rule);
    if (!rule.lexicon.length) text = t('No word list: needs the on-device AI.');
    else if (reach < candidate - 1e-9) text = t('The word list reaches {percent}. Lower the sensitivity or use the on-device AI.', { percent: pct(reach) });
    reachNote.textContent = text;
    blocked.hidden = !(rule.lexicon.length && reach < candidate - 1e-9 && !rule.asks.length);
  };
  const wrap = h('div', { class: 'sens' });
  const presets = h('div', { class: 'presets' });
  const saved = () => flagAtFor(rule, settings);
  let resetBtn = null;
  const refreshReset = () => { if (resetBtn) resetBtn.disabled = settings.sensitivity[rule.id] === undefined; };
  const showPreview = (candidate) => {
    const w = wouldChange(log, rule.id, saved(), candidate);
    preview.textContent = !w.considered
      ? t('No activity for this rule yet.')
      : t('Of {considered} logged items for this rule, {more} more and {fewer} fewer would be flagged.', { considered: w.considered, more: w.more, fewer: w.fewer });
  };
  const info = help(h('div', {}, h('p', {}, t('Minimum confidence needed to flag. Lower values flag more, including wrong matches.')), reachNote, preview), t('About this setting'));

  if (rule.levels) {
    const sel = h('select', {}, rule.levels.map((l) => h('option', { value: l }, t('{level} or above', { level: capital(levelName(l)) }))));
    sel.value = rule.levels[Math.round(saved() * (rule.levels.length - 1))];
    const at = () => rule.levels.indexOf(sel.value) / (rule.levels.length - 1);
    sel.addEventListener('change', async () => { showPreview(at()); showReach(at()); await update((s) => { s.sensitivity[rule.id] = sel.value; }); refreshReset(); });
    sel.addEventListener('input', () => { showPreview(at()); showReach(at()); });
    wrap.append(sel, info, blocked);
  } else {
    const range = h('input', { type: 'range', min: 0, max: 100, step: 5, 'aria-label': t('Sensitivity') });
    range.value = Math.round(saved() * 100);
    const out = h('output', {});
    const label = () => { out.textContent = `${range.value}%`; };
    label();
    range.addEventListener('input', () => { label(); showPreview(Number(range.value) / 100); showReach(Number(range.value) / 100); });
    range.addEventListener('change', async () => { await update((s) => { s.sensitivity[rule.id] = Number(range.value) / 100; }); showPreview(saved()); refreshReset(); });
    const preset = (name, text) => h('button', {
      class: 'small', title: t('{preset}: {percent}', { preset: text, percent: pct(PRESETS[name]) }),
      onclick: async () => { range.value = Math.round(PRESETS[name] * 100); label(); await update((s) => { s.sensitivity[rule.id] = PRESETS[name]; }); showPreview(saved()); showReach(saved()); refreshReset(); },
    }, text);
    wrap.append(range, out, info, blocked);
    presets.append(preset('strict', t('Strict')), preset('balanced', t('Balanced')), preset('lenient', t('Lenient')));
  }
  resetBtn = h('button', {
    type: 'button', class: 'small', title: t('Default: {level}', { level: rule.levels ? levelName(rule.flagAtLabel) : pct(rule.flagAt) }),
    onclick: async () => { await update((s) => { delete s.sensitivity[rule.id]; }); if (onReset) onReset(); },
  }, t('Reset to defaults'));
  refreshReset();
  presets.append(resetBtn);
  wrap.append(presets);
  card.append(wrap);
  showPreview(saved());
  showReach(saved());
}

/** Renders the detail page of one rule: description, examples, sensitivity, actions. */
function renderRuleDetail(id) {
  const box = $('rule-detail');
  box.textContent = '';
  const rule = pack.parsed.rules.find((r) => r.id === id);
  if (!rule) { box.append(h('p', { class: 'muted' }, t('Rule not found.')), h('a', { href: '#rules' }, t('Rules'))); return; }
  const g = groupOf(rule);
  const mode = ruleMode(rule);
  const again = () => renderRuleDetail(id);
  const sw = toggleSwitch(isEnabled(rule), async (checked) => { await update((s) => { s.ruleEnabled[rule.id] = checked; }); updateStatus(); });
  const back = h('a', { class: 'back-link', href: '#rules' }); back.append(icon('chevron-left', 16), t('Rules'));
  const about = h('dl', {},
    h('dt', {}, t('Applies to')), h('dd', {}, rule.where.map(surfaceName).join(', ')),
    h('dt', {}, t('Method')), h('dd', {}, mode.text),
    rule.title !== rule.name ? [h('dt', {}, t('Original title')), h('dd', {}, t(rule.title))] : null, // i18n-dynamic
    rule.source ? [h('dt', {}, t('Source')), h('dd', {}, rule.source)] : null);
  box.append(back, h('div', { class: 'detail-head' }, tile(g.icon, g.color, 'big'),
    h('div', {}, h('h2', {}, t(rule.name), modePill(mode), help(about, t('About this rule'))), h('div', { class: 'sub' }, t(rule.plain))), sw)); // i18n-dynamic

  // Examples of text rules go through the engine's lexicon stage, so each tag shows the outcome at the current sensitivity.
  box.append(h('div', { class: 'group-title' }, t('Examples'), help(isMediaRule(rule)
    ? t('These describe an image.')
    : t('Titles marked ✓ are flagged. The others look similar but are not.'))));
  const engine = new Engine({ rules: pack.parsed.rules, lexicons: pack.lexicons, settings, backend: null });
  const lineText = (line) => { const { title, channel } = splitLine(line); return channel ? t('“{title}” on {channel}', { title: censor(title), channel }) : t('“{title}”', { title: censor(title) }); };
  const tagFor = (line) => {
    if (isMediaRule(rule)) return null;
    const item = splitLine(line);
    const stage = engine.lexiconStage(rule, engine.textFor(item, 'feed-card'), item.channel);
    if (stage.pLex >= stage.flagAt - 1e-9) return h('span', { class: 'pill tag' }, t('Word list'));
    if (stage.needsModel) return h('span', { class: 'pill ai tag', title: t('The word list finds a cue and the on-device AI decides.') }, t('Needs AI'));
    return h('span', { class: 'pill no tag', title: t('The word list does not reach the current sensitivity.') }, t('Below sensitivity'));
  };
  const eg = h('div', { class: 'group eg-list' });
  for (const line of rule.examples) eg.append(h('div', { class: 'row ok' }, h('span', { class: 'mark' }, '✓'), h('span', { class: 'text' }, lineText(line)), tagFor(line)));
  for (const line of rule.spared) eg.append(h('div', { class: 'row skip' }, h('span', { class: 'mark' }, '–'), h('span', { class: 'text' }, lineText(line)), h('span', { class: 'pill tag' }, t('Not flagged'))));
  box.append(eg);

  box.append(h('div', { class: 'group-title' }, t('Sensitivity (confidence)')));
  const sens = h('div', { class: 'row stack' });
  sensitivityControl(rule, sens, again);
  box.append(h('div', { class: 'group' }, sens));

  box.append(h('div', { class: 'group-title' }, t('Actions')));
  box.append(h('div', { class: 'group' }, h('div', { class: 'row stack' }, actionControls(rule))));

  const det = h('details', { class: 'advanced' }, h('summary', {}, t('Technical details')));
  const kv = h('dl', { class: 'kv' });
  const add = (k, v) => { if (v) kv.append(h('dt', {}, k), h('dd', {}, v)); };
  add(t('Word lists'), rule.lexicon.join(', '));
  add(t('Rule ID'), rule.id);
  if (rule.spareChannel) add(t('Catholic channels'), t('A card from a channel with a Catholic name (Apostolic, Carmel, ...) is not flagged by the word list alone: the on-device AI decides.'));
  if (rule.confirm === 'model') add(t('Model confirms'), t('A strong word-list hit is checked by the on-device AI when there is one; a clear no overrules it (this is for rules that must not flag a warning against the same thing).'));
  rule.asks.forEach((a) => add(a.type === 'noul' ? t('Model question') : t('Model scale'), a.question + (a.levels ? ` (${a.levels.join(', ')})` : '')));
  det.append(kv);
  box.append(det);
}

function renderProblems() {
  const box = $('problems');
  if (!pack.problems.length) { box.hidden = true; return; }
  box.hidden = false;
  box.textContent = '';
  box.append(h('strong', {}, t('Problems in rule or word-list files:')), h('ul', {}, pack.problems.map((p) => h('li', {}, p.line ? t('{where} line {line}: {message}', { where: p.where, line: p.line, message: p.message }) : t('{where}: {message}', { where: p.where, message: p.message })))));
}

function renderLexicons() {
  const parts = Object.entries(pack.lexicons).map(([name, l]) => t('{name} ({entries})', { name, entries: tn('{n} entry', '{n} entries', l.entries.length) }));
  $('lexicons').textContent = parts.length ? t('Word lists: {lists}', { lists: parts.join(', ') }) : '';
}

function bindEditor() {
  const ta = $('rules-text');
  const msg = $('rules-messages');
  ta.value = pack.rulesText;
  const say = (cls, text) => { msg.textContent = ''; msg.append(h('div', { class: cls }, text)); };
  const check = () => {
    const r = parseRules(ta.value);
    if (r.errors.length) { msg.textContent = ''; r.errors.forEach((e) => msg.append(h('div', { class: 'err' }, t('line {line}: {message}', { line: e.line, message: e.message })))); return false; }
    say('ok', tn('Valid: {n} rule.', 'Valid: {n} rules.', r.rules.length));
    return true;
  };
  $('rules-validate').addEventListener('click', check);
  $('rules-save').addEventListener('click', async () => {
    if (!check()) return;
    await update((s) => { s.rulesText = ta.value === defaultRulesText ? null : ta.value; });
    pack = await loadPack(settings);
    renderRules(); renderProblems(); renderLexicons();
    say('ok', t('Saved.'));
  });
  $('rules-reset').addEventListener('click', async () => {
    await update((s) => { s.rulesText = null; });
    pack = await loadPack(settings);
    ta.value = pack.rulesText;
    renderRules(); renderProblems(); renderLexicons();
    say('ok', t('Reset to defaults.'));
  });
}

// ------------------------------------------------------------------ reset to defaults
// Reset buttons: one at the end of each pane and one for all settings at the foot of the sidebar.
// When a reset would discard user input, the first click asks for confirmation inline (a native dialog would block the
// automated tests) and the second click resets. The page reloads afterwards so every control shows the stored value;
// a note on the toolbar confirms the reset.
const NOTE_KEY = 'vianney-settings-note';

// `label`, `note` and `warn` are marked with N_() where they are defined (PANE_RESETS, buildResets)
// and translated with t() here.
function resetControl({ keys, warn = '', label = N_('Reset to defaults'), note = N_('Reset to defaults.'), small = false }) {
  const box = h('div', { class: 'reset-row' });
  const run = async () => {
    await update((s) => { Object.assign(s, resetKeys(s, keys)); });
    try { sessionStorage.setItem(NOTE_KEY, note); } catch (e) { /* the note is optional */ }
    location.reload();
  };
  const button = (text, onclick, cls = '') => h('button', { type: 'button', class: [small ? 'small' : '', cls].filter(Boolean).join(' '), onclick }, text);
  const idle = () => { box.textContent = ''; box.append(button(t(label), warn ? ask : run)); }; // i18n-dynamic
  const ask = () => { box.textContent = ''; box.append(h('p', {}, t(warn)), button(t('Reset'), run, 'danger'), button(t('Cancel'), idle)); }; // i18n-dynamic
  idle();
  return box;
}

// Per pane: the settings keys to reset, the toolbar note shown afterwards, and the `warn` text
// when the reset asks for confirmation.
const PANE_RESETS = {
  rules: { keys: SECTION_KEYS.rules, note: N_('The rules are back to their defaults.'), warn: N_('Every rule goes back to what it was at installation: which are on, how sure each must be, what each does, and the rule text.') },
  break: { keys: SECTION_KEYS.break, note: N_('The break reminder is back to its defaults.') },
  subtitles: { keys: SECTION_KEYS.subtitles, note: N_('Scope is back to its defaults.') },
  cleanup: { keys: SECTION_KEYS.cleanup, note: N_('Clean up is back to its defaults.') },
  sites: { keys: SECTION_KEYS.sites, note: N_('Other websites is back to its defaults.') },
  setup: { keys: SECTION_KEYS.setup, note: N_('Setup is back to its defaults.') },
  media: { keys: SECTION_KEYS.media, note: N_('Images is back to its defaults.') },
  lists: { keys: SECTION_KEYS.lists, note: N_('The lists are empty again.'), warn: N_('This empties the allow and block lists.') },
};

function buildResets() {
  for (const [id, spec] of Object.entries(PANE_RESETS)) if ($(id)) ($(id).querySelector(':scope > details.advanced:last-of-type') || $(id)).append(resetControl(spec));
  $('nav').after(h('div', { class: 'sidebar-foot' }, resetControl({
    keys: allKeys(), small: true, label: N_('Reset all settings'), note: N_('All settings are back to their defaults.'),
    warn: N_('Every setting goes back to what it was at installation: the switches, the rules, the lists. The activity log and downloaded models stay.'),
  })));
  try {
    const note = sessionStorage.getItem(NOTE_KEY);
    if (note) {
      sessionStorage.removeItem(NOTE_KEY);
      const el = $('toolbar-note');
      el.textContent = t(note); // i18n-dynamic: the stored note is the English text, see resetControl
      setTimeout(() => { el.textContent = ''; }, 6000);
    }
  } catch (e) { /* no session storage: no note */ }
}

// ------------------------------------------------------------------ general, break, subtitles
function bindGeneral() {
  const en = $('enabled');
  en.checked = settings.enabled;
  en.addEventListener('change', async () => { await update((s) => { s.enabled = en.checked; }); updateStatus(); });
}

function bindBreak() {
  const map = [
    ['brk-enabled', 'enabled', 'checkbox'], ['brk-after', 'afterMinutes', 'number'], ['brk-snooze', 'snoozeMinutes', 'number'],
    ['brk-period', 'period', 'select'], ['brk-gap', 'sessionGapMinutes', 'number'], ['brk-card', 'showCard', 'checkbox'],
    ['brk-comment', 'showComment', 'checkbox'], ['brk-message', 'message', 'text'],
  ];
  for (const [id, key, kind] of map) {
    const el = $(id);
    if (kind === 'checkbox') el.checked = !!settings.brk[key]; else el.value = settings.brk[key];
    el.addEventListener('change', () => {
      let v = kind === 'checkbox' ? el.checked : el.value;
      if (kind === 'number') { v = Math.max(1, Number(v) || 1); el.value = v; }
      return update((s) => { s.brk[key] = v; });
    });
  }
  $('brk-test').addEventListener('click', () => chrome.runtime.sendMessage({ type: 'break-test' }));
  $('brk-reset').addEventListener('click', () => chrome.runtime.sendMessage({ type: 'break-reset' }));
  renderBreakStatus();
}

async function renderBreakStatus() {
  const { breakState } = await chrome.storage.local.get('breakState');
  const el = $('brk-status');
  if (!breakState) { el.textContent = t('No watch time yet.'); return; }
  const times = { time: formatDuration(breakState.accumSeconds), next: formatDuration(breakState.nextDueSeconds) };
  el.textContent = settings.brk.period === 'day' ? t('Watch time this day: {time} · next reminder at {next}', times) : t('Watch time this session: {time} · next reminder at {next}', times);
}

const CAPTION_TEXT = {
  requested: N_('captions requested, waiting for text.'),
  empty: N_('the caption request returned no text, so nothing was filtered.'),
  unreadable: N_('the caption text could not be read.'),
  unavailable: N_('no captions available.'),
};

async function renderCaptionDiag() {
  const { captionDiag } = await chrome.storage.local.get('captionDiag');
  const el = $('sub-diag');
  if (!captionDiag) { el.textContent = t('No caption activity yet.'); return; }
  const when = clock(captionDiag.t);
  const track = captionDiag.lang ? captionDiag.lang + (captionDiag.kind ? ', ' + captionDiag.kind : '') : '';
  const counts = { words: captionDiag.words, flagged: captionDiag.flagged, track };
  const what = captionDiag.status === 'loaded'
    ? (track ? t('captions loaded. {words} words ({track}), {flagged} flagged.', counts) : t('captions loaded. {words} words, {flagged} flagged.', counts))
    : captionDiag.status === 'transcript' ? t('transcript loaded. {words} words, {flagged} flagged.', counts)
    : CAPTION_TEXT[captionDiag.status] ? t(CAPTION_TEXT[captionDiag.status]) : captionDiag.status; // i18n-dynamic: CAPTION_TEXT is marked with N_
  el.textContent = captionDiag.title
    ? t('Last video ({when}, “{title}”): {what}', { when, title: captionDiag.title.slice(0, 60), what })
    : t('Last video ({when}): {what}', { when, what });
}

function bindSubtitles() {
  renderCaptionDiag();
  const checks = [['sub-feed', ['surfaces', 'feed']], ['sub-related', ['surfaces', 'related']], ['sub-meta', ['surfaces', 'watchMeta']], ['sub-comments', ['surfaces', 'comments']], ['sub-subs', ['surfaces', 'subtitles']], ['sub-auto', ['subtitles', 'autoCaptions']], ['sub-mask', ['subtitles', 'maskVisible']]];
  for (const [id, [a, b]] of checks) {
    const el = $(id);
    el.checked = settings[a][b] !== false;
    el.addEventListener('change', () => update((s) => { s[a][b] = el.checked; }));
  }
  for (const [id, key] of [['sub-pre', 'mutePre'], ['sub-post', 'mutePost']]) {
    const el = $(id);
    el.value = settings.subtitles[key];
    el.addEventListener('change', () => update((s) => { s.subtitles[key] = Math.min(1, Math.max(0, Number(el.value) || 0)); }));
  }
}

// ------------------------------------------------------------------ clean up
function bindCleanup() {
  for (const key of ['shorts', 'shortsAsVideos', 'games', 'movies', 'explore', 'more', 'banners', 'music']) {
    const el = $('cl-' + key);
    el.checked = key === 'music' ? settings.cleanup.music === true : settings.cleanup[key] !== false;     // music is off by default; the other options are on by default
    el.addEventListener('change', () => update((s) => { s.cleanup[key] = el.checked; }));
  }
  const ta = $('cl-titles');
  ta.value = (settings.cleanup.shelfTitles || []).join('\n');
  ta.addEventListener('change', async () => {
    const titles = normalizeTitles(ta.value);
    await update((s) => { s.cleanup.shelfTitles = titles; });
    ta.value = titles.join('\n');
  });
}

// ------------------------------------------------------------------ other websites
const NO_ACCESS = N_('The browser has not given access to other websites, so nothing is checked there.');

/** The switch shows what is in force: the setting together with the permission, which can also be withdrawn in the browser. */
async function renderSites() {
  if (!$('sites')) return;
  const allowed = await chrome.permissions.contains(SITES_PERMISSION).catch(() => false);
  $('sites-enabled').checked = settings.sites.enabled && allowed;
  $('sites-note').textContent = settings.sites.enabled && !allowed ? t(NO_ACCESS) : ''; // i18n-dynamic: marked with N_
  if (document.activeElement !== $('sites-filters')) $('sites-filters').value = settings.sites.filters;
  renderFilterErrors();
  const off = hostsOff(settings.sites.filters);
  const field = h('input', { type: 'text', placeholder: 'example.com', spellcheck: false, 'aria-label': t('Website') });
  const add = async () => {
    const host = hostOf(field.value);
    if (!host || !(host.includes('.') || host === 'localhost')) return;
    await update((s) => { s.sites = setSite(s.sites, host, false); });
    renderSites();
  };
  field.addEventListener('keydown', (e) => { if (e.key === 'Enter') add(); });
  $('sites-off').replaceChildren(
    ...off.map((host) => h('div', { class: 'row' }, h('div', { class: 'label' }, host), h('div', { class: 'control' }, h('button', { type: 'button', onclick: async () => { await update((s) => { s.sites = setSite(s.sites, host, true); }); renderSites(); } }, t('Remove'))))),
    h('div', { class: 'row' }, h('div', { class: 'label' }, field), h('div', { class: 'control' }, h('button', { type: 'button', onclick: add }, t('Add')))),
  );
}

/** Names the lines of the user's list that cannot be read, and the selectors this browser does not know. */
function renderFilterErrors() {
  const { entries, errors } = parseFilters(settings.sites.filters);
  const probe = document.createDocumentFragment();
  const wrong = entries.filter((e) => { try { if (e.selector) probe.querySelector(e.selector); return false; } catch (x) { return true; } }).map((e) => e.selector);
  const all = [...errors.map((e) => e.text), ...wrong];
  $('sites-errors').textContent = all.length ? t('These lines cannot be read: {lines}', { lines: all.slice(0, 5).join('  ') }) : '';
}

function bindSites() {
  if (!$('sites')) return;
  $('sites-enabled').addEventListener('change', async () => {
    const on = $('sites-enabled').checked;
    const allowed = await switchSites(on, (enabled) => update((s) => { s.sites.enabled = enabled; }));
    await renderSites();
    if (on && !allowed) $('sites-note').textContent = t(NO_ACCESS); // i18n-dynamic: marked with N_
  });
  for (const key of ['pages', 'feeds', 'words', 'links', 'pictures', 'videos']) {
    const el = $('site-' + key);
    el.checked = settings.sites[key] !== false;
    el.addEventListener('change', () => update((s) => { s.sites[key] = el.checked; }));
  }
  $('sites-filters').addEventListener('change', async () => {
    await update((s) => { s.sites.filters = $('sites-filters').value.trim(); });
    $('sites-filters').blur();
    renderSites();
  });
  $('sites-advanced').addEventListener('toggle', async () => { if (!$('sites-builtin').textContent) $('sites-builtin').textContent = await (await fetch(chrome.runtime.getURL('rules/websites.txt'))).text(); });
  chrome.permissions.onAdded.addListener(renderSites);
  chrome.permissions.onRemoved.addListener(renderSites);
  renderSites();
}

// ------------------------------------------------------------------ on-device AI: Kev-0.6B and machine details
async function collectMachine() {
  const f = { gpu: null };
  try {
    if (navigator.gpu) {
      const adapter = await navigator.gpu.requestAdapter();
      if (adapter) {
        const info = adapter.info || (adapter.requestAdapterInfo ? await adapter.requestAdapterInfo() : null);
        f.gpu = { ...(info ? { vendor: info.vendor, architecture: info.architecture, description: info.description } : {}), f16: adapter.features.has('shader-f16') };
      }
    }
  } catch (e) { /* no graphics adapter available to pages */ }
  try { const est = await navigator.storage.estimate(); f.quotaBytes = est.quota; f.usageBytes = est.usage; } catch (e) { /* ignore */ }
  return f;
}

// ---- Kev-0.6B row: the local model that answers the rules' questions
const kevUi = { gpu: null, stored: null, job: null, runtime: null, unsupported: false, confirmDelete: false, note: '', view: null, poll: null };

/** Returns the status shown in the Kev row, derived from the known state of the model. */
const kevInfo = () => kevStatusInfo({ gpu: kevUi.gpu, stored: kevUi.stored, job: kevUi.job, runtime: kevUi.runtime, unsupported: kevUi.unsupported, confirmDelete: kevUi.confirmDelete, note: kevUi.note });

/** Asks the service worker (which asks the offscreen document) what is stored and what is running. */
async function kevFetch() {
  kevUi.gpu = await probeGpu();
  try {
    const r = await chrome.runtime.sendMessage({ type: 'kev-status', preferSet: chooseSet(kevUi.gpu).set });
    if (r && r.stored !== undefined) { kevUi.stored = r.stored; kevUi.job = r.job; kevUi.runtime = r.runtime; kevUi.unsupported = !!r.unsupported; }
  } catch (e) { /* the worker is not running or is reloading; the next check asks again */ }
  clearTimeout(kevUi.poll);
  const phase = kevUi.job && kevUi.job.phase;
  if (phase === 'downloading' || phase === 'checking') kevUi.poll = setTimeout(() => kevRefresh(), 5000);   // fallback poll; progress normally arrives by message
}

async function kevRefresh() {
  await kevFetch();
  paintText();
  renderAdvice();
}

const kevSend = (type, extra = {}) => chrome.runtime.sendMessage({ type, ...extra }).catch((e) => ({ ok: false, error: String((e && e.message) || e) }));

async function kevDownload() {
  // With the debug setting on, a test build may download from a local mirror; its origin is listed in the test manifest.
  const mirror = settings.debug && settings.kevMirror ? String(settings.kevMirror) : null;
  kevUi.note = '';
  const set = kevInfo().set;
  const r = await kevSend('kev-download', { set, base: mirror });
  if (!r || r.ok === false || r.error) kevUi.note = t('The download could not start: {reason}', { reason: (r && r.error) || t('no answer') });
  await kevRefresh();
}

async function kevAct(id) {
  if (id === 'download' || id === 'retry') return kevDownload();
  if (id === 'pause') await kevSend('kev-pause');
  else if (id === 'cancel') await kevSend('kev-cancel');
  else if (id === 'delete') { kevUi.confirmDelete = true; return paintText(true); }
  else if (id === 'delete-no') { kevUi.confirmDelete = false; return paintText(true); }
  else if (id === 'delete-yes') { kevUi.confirmDelete = false; const r = await kevSend('kev-delete'); if (r && r.error) kevUi.note = t('Could not delete: {reason}', { reason: r.error }); kevUi.job = null; kevUi.runtime = null; }
  await kevRefresh();
}

function kevButtons(info) {
  return info.buttons.map((b) => {
    const el = h('button', { class: b.primary ? 'primary' : '', type: 'button', 'data-act': b.id }, b.text);
    el.addEventListener('click', () => kevAct(b.id));
    return el;
  });
}

/**
 * Draws the Kev row. It is rebuilt only when the state changes; during a download only the bar and its text are updated,
 * so a click never lands on a button that was just replaced.
 */
function paintKev(force = false) {
  const box = $('ai-models');
  if (!box) return;
  const info = kevInfo();
  const key = JSON.stringify([info.id, info.tone, info.buttons, info.title, info.label, info.detail, info.note, !!info.progress]);
  const v = kevUi.view;
  if (!force && v && v.key === key && box.contains(v.article)) {
    v.bar.value = info.progress ? info.progress.fraction : 0;
    v.progressText.textContent = info.progress ? info.progress.text : '';
    return;
  }
  const bar = h('progress', { max: 1, value: info.progress ? info.progress.fraction : 0, hidden: !info.progress });
  const progressText = h('span', { class: 'progress-text' }, info.progress ? info.progress.text : '');
  const article = h('article', { class: `model tone-${info.tone}`, 'data-model': 'kev', 'data-state': info.id },
    h('div', { class: 'head' }, h('strong', {}, info.title), h('span', { class: 'pill-state' }, info.label), help(info.explain, t('About {title}', { title: info.title }))),
    h('p', { class: 'lede' }, info.lede),
    h('p', { class: 'facts' }, info.detail ? t('{facts} Runs as: {way}.', { facts: info.facts, way: info.detail }) : info.facts),
    h('div', { class: 'btn-row' }, ...kevButtons(info), info.progress ? bar : null, info.progress ? progressText : null),
    h('p', { class: 'note' }, info.note),
  );
  if (v && box.contains(v.article)) v.article.replaceWith(article); else box.prepend(article);
  kevUi.view = { key, article, bar, progressText };
}

/** The model's row under Advanced and the one of the page Setup. */
function paintText(force = false) {
  paintKev(force);
  setup.paint();
}

function onKevMessage(m) {
  if (!m || m.type !== 'kev-progress') return;       // ignores other messages and sends no response
  kevUi.job = m.job;
  kevUi.runtime = m.runtime;
  const phase = m.job && m.job.phase;
  if (m.job && (m.job.finished || phase === 'idle' || phase === 'paused' || phase === 'error')) { kevRefresh(); return; }   // the stored files changed
  paintText();
}

function renderModels() {
  const box = $('ai-models');
  box.textContent = '';
  kevUi.view = null;
  paintText(true);
}

function renderAdvice() {
  const box = $('ai-advice');
  box.textContent = '';
  const items = recommend({ kev: kevInfo().id });
  if (!items.length) return;
  box.append(h('p', { class: `tone-${items[0].tone}` }, items[0].text));
}

async function renderMachine() {
  const dl = $('ai-machine');
  dl.textContent = '';
  for (const row of machineRows(await collectMachine())) {
    dl.append(h('dt', {}, row.label), h('dd', {}, row.value, h('span', { class: 'note' }, row.note)));
  }
}

async function runModelCheck() {
  $('ai-status').textContent = t('Checking…');
  await kevFetch();
  renderModels();
  renderAdvice();
  await renderMachine();
  $('ai-status').textContent = '';
}

// ------------------------------------------------------------------ check on the rule examples
let examplesCtl = null; // AbortController of the running check

/** Sends a question to the service worker, which asks Kev-0.6B (the same path a tab's questions take). */
const askModels = (msg) => chrome.runtime.sendMessage({ type: 'ai-ask', kind: msg.kind, question: msg.question, levels: msg.levels, text: msg.text });

function renderExamples(out, results, stopped, seconds, names) {
  out.textContent = '';
  const { rules, totals } = summarize(results);
  const say = (text, cls) => out.append(h('div', { class: 'r' + (cls ? ' ' + cls : '') }, text));
  const checked = stopped
    ? tn('{n} rule checked (stopped early)', '{n} rules checked (stopped early)', results.length)
    : tn('{n} rule checked', '{n} rules checked', results.length);
  say(t('{checked}, {lines} lines, {time}. Models that answered: {models}.', { checked, lines: totals.examples + totals.spared, time: duration(seconds), models: names.length ? names.join(', ') : t('none') }));
  if (!names.length) say(t('No model answered, so the result is the word lists alone. Download Kev-0.6B above and run the check again.'), 'note');
  const box = h('div', { class: 'r' });
  box.append(h('strong', {}, t('All rules together')));
  const list = h('ul', { class: 'lines' });
  for (const line of describeTotals(totals, names)) list.append(h('li', {}, line));
  box.append(list);
  out.append(box);
  say(t("These lines are the rule author's own illustrations, not a labelled test set: the counts say whether the models help each rule on its own examples, not how often they are right on real videos."), 'note');
  results.forEach((r, i) => {
    const s = rules[i];
    const changed = s.gained > 0 || s.added > 0 || s.cleared > 0 || s.lost > 0;   // the models changed the verdict of the word lists, in either direction
    const details = h('details', { class: 'r' + (changed ? ' f' : '') });
    details.append(h('summary', {}, describeRule({ ...s, name: t(s.name) }))); // i18n-dynamic
    const ul = h('ul', { class: 'lines' });
    for (const line of r.lines) ul.append(h('li', {}, describeLine(line)));
    details.append(ul);
    out.append(details);
  });
}

async function runExamplesCheck() {
  const out = $('ai-examples-out');
  const bar = $('ai-examples-progress');
  const run = $('ai-examples-run');
  const stop = $('ai-examples-stop');
  const count = $('ai-examples-count');
  out.textContent = '';
  const status = await chrome.runtime.sendMessage({ type: 'ai-status', force: true }).catch(() => null);
  if (!settings.ai.enabled) { out.append(h('div', { class: 'r' }, t('Use on-device AI is switched off above. Switch it on and run the check again.'))); return; }
  const lines = countLines(pack.parsed.rules);
  if (!lines) { out.append(h('div', { class: 'r' }, t('No rule with a question and examples was found.'))); return; }
  const layers = status && status.layers ? status.layers.filter((l) => l.available).map((l) => MODEL_NAMES[l.name] || l.name) : [];
  examplesCtl = new AbortController();
  run.disabled = true;
  stop.hidden = false;
  bar.hidden = false;
  bar.value = 0;
  count.textContent = layers.length ? t('Asking {models}…', { models: new Intl.ListFormat(languageTag(), { type: 'conjunction' }).format(layers) }) : t('No model is ready: the word lists alone…');
  const t0 = performance.now();
  try {
    const { results, stopped } = await runCheck({
      rules: pack.parsed.rules, lexicons: pack.lexicons, settings, ask: askModels, signal: examplesCtl.signal,
      onProgress: (p) => { bar.value = p.done / p.total; count.textContent = t('{done} of {total} lines · {rule}', { done: p.done, total: p.total, rule: p.rule }); },
    });
    renderExamples(out, results, stopped, (performance.now() - t0) / 1000, modelsSeen(results));
  } catch (e) {
    out.append(h('div', { class: 'r' }, t('The check failed: {reason}', { reason: `${(e && e.name) || e}${e && e.message ? ' (' + e.message + ')' : ''}` })));
  } finally {
    examplesCtl = null;
    run.disabled = false;
    stop.hidden = true;
    bar.hidden = true;
    count.textContent = '';
  }
}

function bindAi() {
  const en = $('ai-enabled');
  en.checked = settings.ai.enabled;
  en.addEventListener('change', () => update((s) => { s.ai.enabled = en.checked; }));
  $('ai-check').addEventListener('click', () => runModelCheck());
  chrome.runtime.onMessage.addListener(onKevMessage);
  $('ai-examples-run').addEventListener('click', runExamplesCheck);
  $('ai-examples-stop').addEventListener('click', () => { if (examplesCtl) examplesCtl.abort(); });
  runModelCheck();
}

// ------------------------------------------------------------------ experimental: images
async function mediaAvailability() {
  // asks the service worker, where the checks run; falls back to the model named in the settings
  try {
    const r = await chrome.runtime.sendMessage({ type: 'media-status', force: true });
    if (r && r.image) return r;
  } catch (e) { /* the worker is not running or is reloading */ }
  return { image: 'unavailable', imageModel: modelSetting(settings) };
}

// Status words for the selected picture classifier; the service worker reports its readiness as one of these keys.
const PIC_TEXT = { available: N_('ready'), downloading: N_('downloading'), downloadable: N_('not downloaded yet'), unavailable: N_('cannot run (see its row below)'), unsupported: N_('not available in this browser') };

async function renderMediaStatus() {
  const r = await mediaAvailability();
  const classifier = picModel(r.imageModel || modelSetting(settings));
  $('media-status').textContent = t('Images: {model}, {state}', { model: classifier.short, state: t(PIC_TEXT[r.image] || r.image) }); // i18n-dynamic: PIC_TEXT is marked with N_
  $('media-help').replaceChildren(help(h('p', {}, t('Images: {name} looks at the thumbnails. {plain}', { name: classifier.name, plain: t(classifier.plain) })), t('About compatibility'))); // i18n-dynamic
  return r;
}

function renderLists() {
  for (const key of ['allowVideos', 'allowChannels', 'denyVideos', 'denyChannels']) {
    const ta = $('list-' + key);
    if (document.activeElement !== ta) ta.value = (settings.lists[key] || []).join('\n');
  }
}

function bindMedia() {
  const checks = [
    ['media-enabled', (s) => s.media, 'enabled'],
    ['th-enabled', (s) => s.media.thumbnails, 'enabled'], ['th-near', (s) => s.media.thumbnails, 'nearViewOnly'], ['th-hold', (s) => s.media.thumbnails, 'hold'],
    ['vd-enabled', (s) => s.media.video, 'enabled'], ['vd-hold', (s) => s.media.video, 'hold'],
  ];
  for (const [id, where, key] of checks) {
    const el = $(id);
    el.checked = where(settings)[key] !== false && !!where(settings)[key];
    el.addEventListener('change', async () => {
      await update((s) => { where(s)[key] = el.checked; });
      if (id === 'media-enabled') renderRules();
    });
  }
  const numbers = [
    ['th-hold-s', (s) => s.media.thumbnails, 'holdSeconds', 0, 60], ['th-max', (s) => s.media.thumbnails, 'maxPerPage', 1, 500],
    ['vd-hold-s', (s) => s.media.video, 'holdSeconds', 1, 60],
  ];
  for (const [id, where, key, lo, hi] of numbers) {
    const el = $(id);
    el.value = where(settings)[key];
    el.addEventListener('change', async () => {
      const v = Math.min(hi, Math.max(lo, Math.round(Number(el.value)) || lo));
      el.value = v;
      await update((s) => { where(s)[key] = v; });
    });
  }
  $('media-recheck').addEventListener('click', renderMediaStatus);
  $('media-clear').textContent = t('Clear media cache');     // the label is restored after "Cleared", so it is set here, not marked in the HTML
  $('media-clear').addEventListener('click', async () => {
    await chrome.runtime.sendMessage({ type: 'media-clear' });
    $('media-clear').textContent = t('Cleared');
    setTimeout(() => { $('media-clear').textContent = t('Clear media cache'); }, 2000);
  });

  // allow and block lists
  renderLists();
  for (const key of ['allowVideos', 'allowChannels', 'denyVideos', 'denyChannels']) {
    const ta = $('list-' + key);
    ta.addEventListener('change', async () => {
      const lines = parseListText(ta.value);
      let kept = lines;
      const dropped = [];
      if (key.endsWith('Videos')) {
        kept = [];
        for (const l of lines) { const id = videoIdFrom(l); if (id) kept.push(id); else dropped.push(l); }
      }
      kept = [...new Set(kept)];
      await update((s) => { s.lists[key] = kept; });
      ta.value = kept.join('\n');
      const msg = $('list-messages');
      msg.textContent = '';
      if (dropped.length) msg.append(h('div', { class: 'err' }, t('Skipped (not a video ID or URL): {items}', { items: dropped.join(', ') })));
      else msg.append(h('div', { class: 'ok' }, t('Saved.')));
    });
  }

  // test a file with the selected picture model
  $('media-run').addEventListener('click', async () => {
    const out = $('media-result');
    out.textContent = '';
    const file = $('media-file').files[0];
    if (!file) { out.textContent = t('Choose a file first.'); return; }
    out.textContent = t('Analyzing…');
    try {
      const lines = await pictures.testFile(file);
      out.textContent = '';
      out.append(...lines);
    } catch (e) {
      out.textContent = t('Analysis failed: {reason}', { reason: (e && e.message) || e });
    }
  });

  pictures.bind();
  renderMediaStatus();
}

// ------------------------------------------------------------------ log
function logActions(e) {
  const site = websiteOf(e);
  if (site && siteOn(settings, site)) {
    return h('div', { class: 'acts' }, h('button', {
      class: 'small',
      onclick: async () => { await update((s) => { s.sites = setSite(s.sites, site, false); }); renderSites(); renderLog(); },
    }, t('Do not check {site}', { site })));
  }
  if (!/^[\w-]{11}$/.test(e.id || '')) return null;
  const flagged = e.flagged && e.flagged.length;
  const row = h('div', { class: 'acts' });
  const add = (label, key, value) => row.append(h('button', {
    class: 'small',
    onclick: async (ev) => {
      await update((s) => { s.lists = addToList(s.lists, key, value); });
      ev.target.textContent = t('Added');
      ev.target.disabled = true;
      renderLists();
    },
  }, label));
  if (flagged) {
    add(t('Allow this video'), 'allowVideos', e.id);
    if (e.channel) add(t('Allow this channel'), 'allowChannels', e.channel);
    // a picture classifier flagged it: the user can mark the verdict wrong; the model statistics
    // (Images, What each model did) count it
    const category = e.surface === 'thumbnail' && e.model && picModel(e.model) ? ((pack.parsed.rules.find((r) => e.flagged.includes(r.id) && r.classifier) || {}).classifier || null) : null;
    if (category) {
      const p = Math.max(0, ...e.flagged.map((id) => (e.ps || {})[id] || 0));
      row.append(h('button', {
        class: 'small',
        'data-wrong': e.wrong ? 'yes' : 'no',
        onclick: async (ev) => {
          const now = ev.target.dataset.wrong !== 'yes';
          const r = await chrome.runtime.sendMessage({ type: 'pic-mark', model: e.model, category, id: e.id, p, wrong: now });
          if (r && r.ok) { ev.target.dataset.wrong = now ? 'yes' : 'no'; ev.target.textContent = now ? t('Marked wrong (undo)') : t('This was wrong'); }
        },
      }, e.wrong ? t('Marked wrong (undo)') : t('This was wrong')));
    }
  } else {
    add(t('Block this video'), 'denyVideos', e.id);
    if (e.channel) add(t('Block this channel'), 'denyChannels', e.channel);
  }
  return row;
}

function renderLog() {
  const only = $('log-flagged').checked;
  const list = $('log-list');
  list.textContent = '';
  const items = [...log].reverse().filter((e) => !only || (e.flagged && e.flagged.length)).slice(0, 150);
  if (!items.length) list.append(h('li', {}, only ? t('Nothing flagged yet.') : t('No activity yet.')));
  const nameOf = (id) => { const r = pack.parsed.rules.find((x) => x.id === id); return r ? t(r.name) : id; }; // i18n-dynamic
  for (const e of items) {
    const ps = Object.entries(e.ps || {}).map(([r, p]) => `${nameOf(r)} ${pct(p)}`).join(', ');
    const head = [clock(e.t), surfaceName(e.surface)];
    if (e.n > 1) head.push(t('seen {n}×', { n: e.n }));
    if (e.via) head.push(viaName(e.via));
    if (e.model && picModel(e.model)) head.push(picModel(e.model).short);
    if (e.wrong) head.push(t('marked wrong'));
    const flaggedRules = (e.flagged || []).map(nameOf).join(', ');
    const actions = e.action ? e.action.split(',').map(actionName).join(', ') : '';
    list.append(h('li', {},
      h('div', { class: 't' }, head.join(' · ')),
      h('div', {}, [censor(e.title || t('(no title)')), e.channel ? ` (${e.channel})` : '']),
      h('div', {}, [
        e.flagged && e.flagged.length ? h('span', { class: 'flag' }, (actions ? t('Flagged: {rules} → {actions}', { rules: flaggedRules, actions }) : t('Flagged: {rules}', { rules: flaggedRules })) + '  ') : '',
        e.uncertain && e.uncertain.length ? h('span', { class: 'unc' }, t('Uncertain: {rules}', { rules: e.uncertain.map(nameOf).join(', ') }) + '  ') : '',
        ps ? `(${ps})` : '',
      ]),
      e.hits && e.hits.length ? h('div', { class: 't' }, e.hits.map((x) => `${nameOf(x.rule)}: ${censor(x.hits.join(', '))}`).join(' · ')) : null,
      e.error ? h('div', { class: 't' }, t('Model error: {error}', { error: e.error })) : null,
      logActions(e),
    ));
  }
}

function bindLog() {
  $('history-group').hidden = !TARGET.history;
  $('history-open').addEventListener('click', () => chrome.tabs.create({ url: chrome.runtime.getURL('src/history/report.html') }));
  $('log-flagged').addEventListener('change', renderLog);
  $('log-clear').addEventListener('click', async () => { await chrome.storage.local.set({ log: [] }); });
  $('log-export').addEventListener('click', () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(log, null, 2)], { type: 'application/json' }));
    const a = h('a', { href: url, download: 'vianney-log.json' });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  });
  renderLog();
}

// ------------------------------------------------------------------ test rules
function bindTest() {
  $('test-run').addEventListener('click', async () => {
    const text = $('test-text').value;
    const surface = $('test-surface').value;
    const out = $('test-result');
    out.textContent = '';
    if (!text.trim()) { out.textContent = t('Enter some text first.'); return; }
    const status = await chrome.runtime.sendMessage({ type: 'ai-status' }).catch(() => null);
    const backend = {
      enabled: !!settings.ai.enabled && !!status && status.availability === 'available',
      askNoul: (question, text) => askModels({ kind: 'noul', question, text }),
      askScore: (question, levels, text) => askModels({ kind: 'score', question, levels, text }),
    };
    const engine = new Engine({ rules: pack.parsed.rules, lexicons: pack.lexicons, settings, backend });
    const verdict = await engine.evaluate({ title: text, channel: '', description: '', text }, surface);
    const shown = verdict.results.filter((r) => r.p > 0 || r.needsModel || r.modelError);
    if (!shown.length) { out.append(h('div', { class: 'r' }, t('No rules flagged this text.'))); return; }
    for (const r of shown.sort((a, b) => b.p - a.p)) {
      const parts = [
        t('{percent} (threshold {threshold})', { percent: pct(r.p), threshold: pct(r.flagAt) }),
        r.flagged ? t('Flagged → {action}', { action: actionName(r.action) }) : r.uncertain ? t('Uncertain') : t('Not flagged'),
      ];
      if (r.via !== 'none') parts.push(viaName(r.via));
      if (r.needsModel) parts.push(t('Needs the on-device AI, which is unavailable'));
      if (r.modelError) parts.push(t('Model error: {error}', { error: r.modelError }));
      out.append(h('div', { class: 'r' + (r.flagged ? ' f' : '') },
        h('strong', {}, t(r.title)), `: ${parts.join(' · ')}`, // i18n-dynamic
        r.hits.length ? h('div', { class: 'hits' }, t('Matches: {matches}', { matches: r.hits.map((x) => t('“{text}” ({percent})', { text: censor(x.text), percent: pct(x.weight) })).join(', ') })) : null,
      ));
    }
  });
}

// ------------------------------------------------------------------ storage changes
function onStorage(changes, area) {
  if (area !== 'local') return;
  if (changes.settings) { settings = mergeSettings(changes.settings.newValue); pictures.settingsChanged(); }   // saved by the pop-up or the service worker
  if (changes.log) { log = changes.log.newValue || []; renderLog(); }
  if (changes.breakState) renderBreakStatus();
  if (changes.captionDiag) renderCaptionDiag();
}

// ------------------------------------------------------------------ sidebar, headers, routing, search
function buildChrome() {
  for (const el of document.querySelectorAll('[data-icon]:not(section)')) el.append(icon(el.dataset.icon, Number(el.dataset.size) || 16)); // sections are skipped: their data-icon is used for the pane header
  for (const el of document.querySelectorAll('[data-help]:not(section)')) el.replaceWith(help(el.dataset.help));
  const nav = $('nav');
  for (const sec of document.querySelectorAll('section.pane[data-title]')) {
    const title = h('h2', {}, sec.dataset.title, sec.dataset.help ? help(sec.dataset.help, t('About {title}', { title: sec.dataset.title })) : null);
    sec.prepend(h('header', { class: 'pane-head' }, tile(sec.dataset.icon, sec.dataset.color, 'big'), h('div', {}, title, sec.dataset.about ? h('p', {}, sec.dataset.about) : null)));
    nav.append(h('a', { class: 'nav-item', href: '#' + sec.id, 'data-pane': sec.id }, tile(sec.dataset.icon, sec.dataset.color, 'sm'), h('span', {}, sec.dataset.title), h('span', { class: 'count' })));
  }
  $('status-sub').textContent = t('Version {version}', { version: chrome.runtime.getManifest().version });
}

function showPane(id, arg) {
  const panes = [...document.querySelectorAll('section.pane')];
  const target = id === 'rules' && arg ? 'rule-detail' : panes.some((p) => p.id === id) ? id : 'rules';
  for (const p of panes) p.hidden = p.id !== target;
  if (target === 'rule-detail') renderRuleDetail(arg);
  const navId = target === 'rule-detail' ? 'rules' : target;
  for (const a of document.querySelectorAll('#nav .nav-item')) {
    if (a.dataset.pane === navId) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  const sec = $(target);
  const rule = target === 'rule-detail' ? pack.parsed.rules.find((r) => r.id === arg) : null;
  $('toolbar-title').textContent = rule ? t(rule.name) : (sec.dataset.title || ''); // i18n-dynamic
  window.scrollTo(0, 0); // reset the scroll position that the browser set for the URL fragment
  syncHistoryButtons();
}

function route() {
  const [id, arg] = location.hash.replace(/^#/, '').split('/');
  showPane(id || ($('setup') && setup.left() ? 'setup' : 'rules'), arg);
}

function syncHistoryButtons() {
  const nav = window.navigation;
  $('back').disabled = nav ? !nav.canGoBack : false;
  $('forward').disabled = nav ? !nav.canGoForward : false;
}

function bindChrome() {
  window.addEventListener('hashchange', route);
  $('back').addEventListener('click', () => history.back());
  $('forward').addEventListener('click', () => history.forward());
  if (window.navigation) window.navigation.addEventListener('navigatesuccess', syncHistoryButtons);

  for (const b of document.querySelectorAll('#rule-view button')) {
    b.addEventListener('click', () => {
      ruleView = b.dataset.view;
      for (const x of document.querySelectorAll('#rule-view button')) x.setAttribute('aria-selected', String(x === b));
      renderRules();
    });
  }

  $('search').addEventListener('input', () => {
    searchQuery = $('search').value;
    const q = searchQuery.trim().toLowerCase();
    if (q && !location.hash.startsWith('#rules') ) location.hash = '#rules'; // the search applies to rules
    else if (q && location.hash.startsWith('#rules/')) location.hash = '#rules';
    renderRules();
    // as in macOS System Settings, sections without a match are dimmed
    for (const a of document.querySelectorAll('#nav .nav-item')) {
      const sec = $(a.dataset.pane);
      const hit = !q || a.textContent.toLowerCase().includes(q) || (a.dataset.pane === 'rules' ? pack.parsed.rules.some((r) => ruleMatches(r, q)) : sec.textContent.toLowerCase().includes(q));
      a.classList.toggle('dim', !hit);
    }
  });
}

/**
 * Fills the language select (`<select id="language">` in options.html): automatic (the browser language) and the
 * languages of shared/i18n.js, each in its own name.
 * A change is saved like any other setting and the page reloads so everything is drawn in the new language.
 */
function bindLanguage() {
  const sel = $('language');
  if (!sel) return;
  sel.textContent = '';
  sel.append(h('option', { value: AUTO }, t('Automatic (the language of the browser)')));
  for (const l of LANGUAGES) sel.append(h('option', { value: l.code }, l.name));
  sel.value = isLanguage(settings.language) ? settings.language : AUTO;
  sel.addEventListener('change', async () => {
    await update((s) => { s.language = sel.value; });
    location.reload();
  });
}

async function init() {
  settings = await loadSettings();
  await initLanguage(settings.language);   // before anything is drawn, so all texts use the chosen language
  applyDocument();                          // translates the static HTML (data-i18n, data-i18n-attr) and sets <html lang dir>
  pack = await loadPack(settings);
  defaultRulesText = await loadDefaultRulesText();
  ({ log = [] } = await chrome.storage.local.get('log'));
  if (!TARGET.sites) $('sites').remove();
  if (!TARGET.kev) $('setup').remove();
  buildChrome();
  buildResets();
  bindLanguage(); bindGeneral(); renderRules(); renderProblems(); renderLexicons(); bindEditor();
  bindBreak(); bindSubtitles(); bindCleanup(); bindSites(); bindAi(); bindMedia(); bindLog(); bindTest();
  bindChrome();
  const modelsKnown = TARGET.kev ? Promise.all([kevFetch(), pictures.known()]) : null;
  await Promise.race([modelsKnown, new Promise((r) => setTimeout(r, 1500))]);   // the page opens on Setup while a model is missing
  route();
  if ($('setup')) { setup.paint(); chrome.runtime.sendMessage({ type: 'setup-start' }).then(() => kevRefresh()).catch(() => {}); }
  chrome.storage.onChanged.addListener(onStorage);
}

init().catch((e) => { document.body.prepend(h('pre', {}, t('Could not start the settings page: {error}', { error: String(e) }))); });
