// Resets settings to the shipped values, for one section of the settings page or for all of them.
//
// Each section of the settings page owns some keys of the stored settings (config.js, DEFAULT_SETTINGS). A reset replaces
// those keys with a fresh copy of the shipped value and keeps the others. Data that is not a setting is kept as well: the
// activity log, the remembered flagged videos, the break reminder's watch time and the downloaded models.

import { DEFAULT_SETTINGS } from './config.js';

/** Keys owned by each section of the settings page (the section id is the pane id). */
export const SECTION_KEYS = {
  rules: ['ruleEnabled', 'sensitivity', 'actions', 'rulesText'],   // which rules are on, their sensitivity, their actions and the rule text
  break: ['brk'],
  subtitles: ['surfaces', 'subtitles'],                           // the pane "Scope"
  cleanup: ['cleanup'],
  setup: ['ai'],
  media: ['media'],
  sites: ['sites'],
  lists: ['lists'],                                               // the allow and block lists
};

/** Settings that belong to no section: the master switch in the sidebar and the log size. Only "reset all" restores them. */
export const OTHER_KEYS = ['enabled', 'log'];

/** Keys that no reset restores: the debug switch (used by the end-to-end tests) and the language. */
export const NEVER_RESET = ['debug', 'language'];

/** Returns every key that "reset all settings" replaces. */
export const allKeys = () => Object.keys(DEFAULT_SETTINGS).filter((k) => !NEVER_RESET.includes(k));

const copy = (v) => JSON.parse(JSON.stringify(v));

/** Returns a copy of the settings with `keys` set to their shipped values. Does not modify its argument. */
export function resetKeys(settings, keys) {
  const out = { ...settings };
  for (const k of keys) {
    if (!(k in DEFAULT_SETTINGS)) throw new Error(`no such setting: ${k}`);
    out[k] = copy(DEFAULT_SETTINGS[k]);
  }
  return out;
}
