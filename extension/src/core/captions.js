// Captions: parses YouTube's json3 timed text into word tokens with times, and plans mute/skip spans.
//
// json3 shape (auto-generated captions): {events:[{tStartMs, dDurationMs, segs:[{utf8, tOffsetMs}]}]}
// Auto-generated captions carry a start offset per word; manual captions usually do not, so their
// words are spread over the event's duration by character count. The real position of such a word within its line
// is unknown, so it carries a `slack`: seconds by which a mute or skip is widened on each side (see SLACK).

import { tokenize } from './text.js';

/**
 * Seconds by which a word with an estimated time is widened on each side: a share of its line, between a floor and a ceiling.
 * - Chosen, not measured. A word placed by its letters can be off by the speaker's pace and pauses;
 *   the ceiling keeps a long line from being muted whole.
 * - To be tuned on real manual captions with known word times. A signed-out test browser gets none:
 *   YouTube answers the caption request with an empty body (it does get the transcript, see parseTranscript).
 */
export const SLACK = { fraction: 0.15, min: 0.25, max: 0.6 };
export const slackFor = (lineSeconds) => Math.min(SLACK.max, Math.max(SLACK.min, SLACK.fraction * lineSeconds));

/**
 * Parses json3 (string or object) into word tokens with start and end times in seconds.
 * `approx` is true when at least one word time was estimated; `events` counts the caption events that held words.
 * @returns {{tokens: {raw:string,t:string,start:number,end:number}[], approx: boolean, events: number}}
 */
export function parseJson3(input) {
  const data = typeof input === 'string' ? JSON.parse(input) : input;
  const tokens = [];
  let approx = false;
  let events = 0;
  for (const ev of (data && data.events) || []) {
    if (!ev.segs) continue;
    const evStart = (ev.tStartMs || 0) / 1000;
    const evEnd = evStart + (ev.dDurationMs || 0) / 1000;
    const words = [];
    ev.segs.forEach((seg) => {
      const parts = tokenize(seg.utf8 || '');
      parts.forEach((p, i) => {
        words.push({ raw: p.raw, t: p.t, start: i === 0 && seg.tOffsetMs != null ? evStart + seg.tOffsetMs / 1000 : null, estimated: false });
      });
    });
    if (!words.length) continue;
    events++;
    if (words[0].start === null) words[0].start = evStart;
    // fill gaps between known starts proportionally to word length
    let i = 0;
    while (i < words.length) {
      if (words[i].start !== null) { i++; continue; }
      const prevIdx = i - 1;
      let j = i;
      while (j < words.length && words[j].start === null) j++;
      const from = words[prevIdx].start;
      const to = j < words.length ? words[j].start : Math.max(evEnd, from + 0.2 * (j - prevIdx));
      const span = words.slice(prevIdx, j).reduce((n, w) => n + w.raw.length, 0) || 1;
      let acc = words[prevIdx].raw.length;
      for (let k = i; k < j; k++) {
        words[k].start = from + ((to - from) * acc) / span;
        words[k].estimated = true;
        acc += words[k].raw.length;
      }
      approx = true;
      i = j;
    }
    const slack = slackFor(evEnd - evStart);
    words.forEach((w, k) => {
      const next = k + 1 < words.length ? words[k + 1].start : Math.max(evEnd, w.start + 0.3);
      // a word ends where the next one starts, so its end is an estimate when the next word's start is
      const guessed = w.estimated || (k + 1 < words.length && words[k + 1].estimated);
      tokens.push({ raw: w.raw, t: w.t, start: w.start, end: Math.max(next, w.start + 0.05), slack: guessed ? slack : 0 });
    });
  }
  return { tokens, approx, events };
}

/** Seconds added to the slack of a transcript line: its time is given in whole seconds, rounded down. */
export const TRANSCRIPT_SLACK = 0.5;

/**
 * Reads the answer of YouTube's transcript panel into word tokens, as parseJson3 does.
 * - It is asked for as soon as a video opens and usually arrives before the captions, which the player may load late or,
 *   for a signed-out viewer, not at all. The captions replace it when they come, because their times are exact.
 * - It gives one time per line, in whole seconds. The words are placed by their letters, with a wider slack.
 * @param {string|object} input the JSON answer
 */
export function parseTranscript(input) {
  const data = typeof input === 'string' ? JSON.parse(input) : input;
  const lines = [];
  const walk = (x) => {
    if (!x || typeof x !== 'object') return;
    const s = x.transcriptSegmentViewModel;
    if (s && typeof s.simpleText === 'string' && /^\d+(:\d\d){1,2}$/.test(s.timestamp || '')) {
      lines.push({ start: s.timestamp.split(':').reduce((sum, n) => sum * 60 + Number(n), 0), text: s.simpleText });
      return;
    }
    for (const v of Array.isArray(x) ? x : Object.values(x)) walk(v);
  };
  walk(data);
  lines.sort((a, b) => a.start - b.start);
  const at = (i) => lines[i].start + (lines[i].start ? TRANSCRIPT_SLACK : 0);          // the middle of the second it was rounded down from
  const events = lines.map((l, i) => ({
    tStartMs: at(i) * 1000,
    dDurationMs: (i + 1 < lines.length ? Math.min(at(i + 1) - at(i), 15) : 6) * 1000,   // no line lasts longer than about 10 s; a gap is a pause
    segs: [{ utf8: l.text }],
  }));
  const parsed = parseJson3({ events });
  for (const t of parsed.tokens) t.slack = (t.slack || SLACK.min) + TRANSCRIPT_SLACK;
  return { ...parsed, approx: true };
}

/**
 * Turns decisions (see Engine.evaluateSubtitles) into sorted, merged spans in seconds.
 * @param {{action:string,start?:number,end?:number,slack?:number,ruleId?:string,p?:number,text?:string}[]} decisions
 */
export function buildSpans(decisions, { pre = 0.12, post = 0.18 } = {}) {
  const raw = decisions
    .filter((d) => typeof d.start === 'number' && typeof d.end === 'number')
    .map((d) => ({ action: d.action, start: Math.max(0, d.start - pre - (d.slack || 0)), end: d.end + post + (d.slack || 0), rules: [d.ruleId], text: d.text }))
    .sort((a, b) => a.start - b.start);
  const out = [];
  for (const s of raw) {
    const last = out[out.length - 1];
    if (last && last.action === s.action && s.start <= last.end + 0.05) {
      last.end = Math.max(last.end, s.end);
      last.text += ' | ' + s.text;
      for (const r of s.rules) if (!last.rules.includes(r)) last.rules.push(r);
    } else out.push({ ...s, rules: [...s.rules] });
  }
  return out;
}

/** The span that contains time t, or null. Spans must be sorted and non-overlapping per action. */
export function findActive(spans, t) {
  let lo = 0;
  let hi = spans.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const s = spans[mid];
    if (t < s.start) hi = mid - 1;
    else if (t > s.end) lo = mid + 1;
    else return s;
  }
  // spans of different actions may overlap: check the neighbors before giving up
  for (let k = Math.max(0, lo - 2); k <= Math.min(spans.length - 1, lo + 1); k++) {
    if (t >= spans[k].start && t <= spans[k].end) return spans[k];
  }
  return null;
}
