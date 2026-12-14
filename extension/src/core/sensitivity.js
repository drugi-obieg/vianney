// Per-rule sensitivity: how confident a rule must be before it flags.
//
// Every rule has a default `flag at` level. The user may override it with a slider (yes/no rules) or a dropdown
// (rules with levels). The setting is stored as settings.sensitivity[ruleId]. Deterministic: the same settings always
// give the same threshold.

import { t, N_ } from '../shared/i18n.js';

export const PRESETS = Object.freeze({ strict: 0.9, balanced: 0.7, lenient: 0.5 });

// Width of the "uncertain" band below the flag threshold. Fixed, so moving the slider never needs a second setting.
// Chosen, not measured; to be fitted on the labelled set.
export const UNCERTAIN_OFFSET = 0.2;

// A word-list hit that a rule asks the model to confirm (`confirm: model`) stands unless the model answers below this
// value, that is, unless it is fairly sure the text is not what the rule is about (a Catholic warning about
// Freemasonry, say). Same bound as UNSURE_LOW in layered.js. Chosen, not measured; to be fitted on the labelled set.
export const VETO_BELOW = 0.35;

// Distance below the flag level to which a strong word-list hit is lowered when the rule's `spare channel` or `spare
// words` list matches the card (a Catholic channel, say). The result lies inside the uncertain band of every rule
// with the default band (0.2), so the model decides. Chosen, not measured; to be fitted on the labelled set.
export const SPARE_DROP = 0.05;

const EPS = 1e-9;

/** Effective flag-at threshold (0..1) for a rule under the user's settings. */
export function flagAtFor(rule, settings) {
  const o = settings && settings.sensitivity ? settings.sensitivity[rule.id] : undefined;
  if (o === undefined || o === null || o === '') return rule.flagAt;
  if (rule.levels && typeof o === 'string' && Number.isNaN(Number(o))) {
    const i = rule.levels.indexOf(o);
    return i < 0 ? rule.flagAt : i / (rule.levels.length - 1);
  }
  const v = Number(o);
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : rule.flagAt;
}

/**
 * Returns the lowest word-list score that still asks the model. A rule may widen the band with `band: <number>`; the
 * default is UNCERTAIN_OFFSET. A rule that flags only at its top level (gossip at "heavy" = 1.0) needs a wide band:
 * its cues weigh 0.75 at most, so with the default band the model would never be asked and the rule could never fire.
 */
export function uncertainFloor(flagAt, width = UNCERTAIN_OFFSET) {
  const w = Number.isFinite(width) ? Math.min(1, Math.max(0, width)) : UNCERTAIN_OFFSET;
  return Math.max(0, flagAt - w);
}

export function isFlagged(p, flagAt) {
  return p >= flagAt - EPS;
}

/** Name of the level a numeric threshold corresponds to, for rules with levels. */
export function levelLabel(rule, flagAt) {
  if (!rule.levels) return null;
  const i = Math.round(flagAt * (rule.levels.length - 1));
  return rule.levels[Math.min(rule.levels.length - 1, Math.max(0, i))];
}

// Level names the shipped rules give to a score question (`levels: none, mild, heavy` in rules/*.rules). The model
// and the rule files use the English names (levelLabel returns them); the interface shows levelName(...) or
// levelOrAbove(...) in the interface language.
export const LEVEL_NAMES = [N_('none'), N_('mild'), N_('heavy')];
const LEVELS_OR_ABOVE = { none: N_('None or above'), mild: N_('Mild or above'), heavy: N_('Heavy or above') };

/** Returns the translated display name of a level as levelLabel gives it (e.g. 'heavy'). Unknown names stay. */
export const levelName = (name) => t(name);   // i18n-dynamic: the value is one of LEVEL_NAMES

/** Returns the label of a level choice, e.g. "Heavy or above". An unknown name gets a capital first letter. */
export function levelOrAbove(name) {
  if (LEVELS_OR_ABOVE[name]) return t(LEVELS_OR_ABOVE[name]);   // i18n-dynamic: the value is one of LEVELS_OR_ABOVE
  const shown = String(name);
  return t('{level} or above', { level: `${shown.slice(0, 1).toUpperCase()}${shown.slice(1)}` });
}

/**
 * Counts how many logged items would newly flag (`more`) or stop flagging (`fewer`) at another sensitivity.
 * @param {{ps?: Record<string, number>}[]} entries log entries with the probability per rule
 */
export function wouldChange(entries, ruleId, currentFlagAt, newFlagAt) {
  let more = 0;
  let fewer = 0;
  let considered = 0;
  for (const e of entries) {
    const p = e.ps ? e.ps[ruleId] : undefined;
    if (p === undefined) continue;
    considered++;
    const now = isFlagged(p, currentFlagAt);
    const then = isFlagged(p, newFlagAt);
    if (!now && then) more++;
    if (now && !then) fewer++;
  }
  return { more, fewer, considered };
}
