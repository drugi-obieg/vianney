// Settings defaults, merging and rule-pack loading, shared by the content script, the service worker and the options page.
// It uses extension APIs and is not unit-tested in Node; the pure logic is in ../core.

import { parseRules } from '../core/rules.js';
import { parseLexicon } from '../core/lexicon.js';
import { DEFAULTS as BREAK_DEFAULTS } from '../core/breaktimer.js';
import { CLEANUP_DEFAULTS } from '../core/cleanup.js';
import { DEFAULT_MODEL, modelSetting } from '../core/picmodels.js';

// The shipped rules: the text rules and the experimental picture rules.
// The second file has no header, so the two files can be joined into one text.
export const DEFAULT_PACKS = ['rules/vianney.en.rules', 'rules/vianney.media.en.rules'];

export const DEFAULT_SETTINGS = {
  enabled: true,
  language: 'auto',                // interface language: 'auto' (the browser's) or a code of shared/i18n.js (de en fr pl br es it ru tr el ar tl zh ko ja ro pt)
  rulesText: null,                 // null = the shipped pack
  sensitivity: {},                 // ruleId -> number (0..1) or level name
  actions: {},                     // ruleId -> {surface: action}: overrides the action in the rule text
  ruleEnabled: {},                 // ruleId -> boolean
  surfaces: { feed: true, related: true, comments: true, watchMeta: true, subtitles: true },   // feed: lists and search; related: recommended videos on a video page
  cleanup: { ...CLEANUP_DEFAULTS, shelfTitles: [...CLEANUP_DEFAULTS.shelfTitles] },   // hide Shorts, Games, Movies & TV and other extras
  subtitles: { autoCaptions: true, mutePre: 0.12, mutePost: 0.18, maskVisible: true },
  brk: { ...BREAK_DEFAULTS, message: '' },
  // shots: number of a rule's examples and spared lines (each side) sent to the model with its question
  // (core/shots.js); 0 = none.
  // The default of 2 per side, examples first, scored best of 11 configurations of Kev-0.6B on the rule examples;
  // 3 and 5 scored worse (research/kev-accuracy-smoke.md).
  ai: { enabled: true, shots: 2 },
  // Thumbnail judging with a small picture model that the settings page downloads (default: AdamCodd, 50 MB).
  // On by default. No thumbnail is judged until the model is downloaded, and a picture that cannot be judged is shown.
  media: {
    enabled: true,
    // hold: keep a thumbnail invisible until it was checked; after holdSeconds it is shown anyway (0 = never show unchecked)
    // model: the id of the picture classifier that looks at them (core/picmodels.js)
    thumbnails: { enabled: true, hold: true, holdSeconds: 6, maxPerPage: 60, nearViewOnly: true, model: DEFAULT_MODEL },
  },
  // Allow and block lists. They always win over a classifier; allow wins over block.
  lists: { allowVideos: [], allowChannels: [], denyVideos: [], denyChannels: [] },
  log: { enabled: true, max: 500 },
  debug: false,
};

function mergeInto(base, extra) {
  const out = Array.isArray(base) ? [...base] : { ...base };
  for (const [k, v] of Object.entries(extra || {})) {
    if (v && typeof v === 'object' && !Array.isArray(v) && base && typeof base[k] === 'object' && base[k] !== null && !Array.isArray(base[k])) out[k] = mergeInto(base[k], v);
    else out[k] = v;
  }
  return out;
}

export function mergeSettings(stored) {
  const merged = mergeInto(DEFAULT_SETTINGS, stored || {});
  delete merged.brk.showBanner;   // `showBanner` is not a setting; remove it from stored data
  // Removes stored keys of options that do not exist (Gemini Nano backend, sound check). A stored
  // `media.thumbnails.model` that is not a picture classifier id (for example 'prompt') becomes the default classifier.
  delete merged.ai.backend;
  for (const k of ['votes', 'refusalIsFlag', 'rememberFlagged', 'rememberedAction', 'audio']) delete merged.media[k];
  merged.media.thumbnails.model = modelSetting(merged);
  return merged;
}

export async function loadSettings() {
  const { settings } = await chrome.storage.local.get('settings');
  return mergeSettings(settings);
}

export async function saveSettings(settings) {
  await chrome.storage.local.set({ settings });
}

async function fetchText(path) {
  const res = await fetch(chrome.runtime.getURL(path));
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return res.text();
}

export async function loadDefaultRulesText() {
  const parts = [];
  for (const path of DEFAULT_PACKS) {
    try { parts.push(await fetchText(path)); } catch (e) { /* an optional file may be missing */ }
  }
  return parts.join('\n\n');
}

/** Parses the active rules and loads the lexicons they name. */
export async function loadPack(settings) {
  const rulesText = settings.rulesText != null ? settings.rulesText : await loadDefaultRulesText();
  const parsed = parseRules(rulesText);
  const names = new Set(parsed.rules.flatMap((r) => [...r.lexicon, ...(r.spareChannel ? [r.spareChannel] : []), ...(r.spareWords ? [r.spareWords] : [])]));
  const lexicons = {};
  const problems = [...parsed.errors.map((e) => ({ where: 'rules', line: e.line, message: e.message }))];
  for (const name of names) {
    try {
      const lex = parseLexicon(await fetchText(`lexicon/${name}.txt`), name);
      lexicons[name] = lex;
      for (const e of lex.errors) problems.push({ where: `lexicon ${name}`, line: e.line, message: e.message });
    } catch (e) {
      lexicons[name] = { entries: [], errors: [] };
      problems.push({ where: `lexicon ${name}`, line: 0, message: 'file not found' });
    }
  }
  return { rulesText, parsed, lexicons, problems };
}
