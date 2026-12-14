// Examples inside the question: a small model answers better when it is shown what counts and what does not.
//
// The examples are the rule's own lines. Every `example:` line is a title the rule must flag; every `spared:` line is
// a similar title it leaves alone. The model sees a few of each beside the question, the ones nearest to the text it
// is asked about, so a Catholic warning meets other Catholic warnings and an invitation to join meets other
// invitations. The selection is deterministic: the same rule, text and settings give the same question.
// The settings page lets the user add lines to a rule's `spared:` or `example:` lines; they are used from then on.
//
// `leaveOut` serves tests and the check of the rule examples: an example equal to the text itself must not be shown
// to the model as its own answer.

import { splitLine } from './rules.js';

// Most examples per side ever shown, whatever the settings say. Chosen, not measured; the model's context is small
// (research/kev-0.6b-browser.md).
export const MAX_SHOTS = 5;

const words = (t) => new Set(String(t).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').split(/[^a-z0-9]+/).filter((w) => w.length > 2));

/** Returns the `n` lines sharing the most words with `text` (overlap of word sets). Ties keep the rule's order. */
export function nearest(lines, text, n) {
  if (!text) return lines.slice(0, n);
  const w = words(text);
  const scored = lines.map((line, i) => {
    const v = words(line);
    let hit = 0;
    for (const x of v) if (w.has(x)) hit++;
    return { line, i, score: hit / (v.size + w.size - hit || 1) };
  });
  scored.sort((a, b) => b.score - a.score || a.i - b.i);
  return scored.slice(0, n).map((x) => x.line);
}

// Formats a line like a card: the title, then the channel in parentheses when the line is "title @ channel".
const quote = (line) => {
  const { title, channel } = splitLine(line);
  return `“${title.replace(/\s+/g, ' ').trim().slice(0, 140)}”${channel ? ` (${channel.replace(/\s+/g, ' ').slice(0, 60)})` : ''}`;
};

/**
 * Returns the question preceded by examples: what counts, what does not, then the question. With `shots` 0, or when
 * one side has no example, it returns the question unchanged. Examples first separated the rule examples clearly
 * better for Kev-0.6B than examples after the question: the engine got 25 of the 228 lines wrong against 56, and the
 * model alone reached an AUC of 0.82 against 0.75. Two examples per side beat three or five
 * (research/kev-accuracy-smoke.md).
 * @param {string} question
 * @param {{examples?: string[], spared?: string[]}} rule
 * @param {{shots?: number, text?: string, leaveOut?: string|null}} [opts]
 *   shots: examples per side (0 = none); text: the text the question is about; leaveOut: an example line to skip
 */
export function withExamples(question, rule, { shots = 0, text = '', leaveOut = null } = {}) {
  const n = Math.min(MAX_SHOTS, Math.max(0, Math.floor(Number(shots)) || 0));
  if (!n) return question;
  const keep = (t) => t !== leaveOut;
  const yes = nearest((rule.examples || []).filter(keep), text, n);
  const no = nearest((rule.spared || []).filter(keep), text, n);
  if (!yes.length || !no.length) return question;
  return `Examples that count (yes): ${yes.map(quote).join('; ')}\nExamples that do not count (no): ${no.map(quote).join('; ')}\nQuestion: ${question}`;
}
