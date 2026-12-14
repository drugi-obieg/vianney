// What each picture model did, kept for months so that the owner can compare them (the Activity page shows it).
//
// For every model and category (`<model id>|<category>`) the service worker keeps:
//  - `checked`: how many pictures were shown to the model (a picture counts once per model: the answer is remembered for 30 days, and shown again after that);
//  - `hist`: how many of them got a score in each of 20 equal steps from 0 to 1 (step i holds scores from i/20 up to, not including, (i+1)/20; the last one holds 1);
//    from this, "how many would be flagged at level L" can be worked out for any L later, so moving the sensitivity does not make the history useless;
//  - `wrong`: the pictures that the owner marked as a false alarm (video id -> the score it got), at most MARKED_MAX of them, the oldest dropped first;
//  - `ms`: how long the pictures took (count, total, slowest), in milliseconds, so that the speed of a model on this computer is known.
// The owner does not look at what was flagged: a marked "wrong" is a thumbnail that was blacked out although it should not have been. Pictures that a model missed
// cannot be marked (they are shown and nothing is logged), so a miss rate is not kept: only a false-alarm count and the share of flagged pictures can be read from here.
// Pure functions, no extension API; tested in tests/picstats.test.js.

export const STEPS = 20;
export const MARKED_MAX = 500;

export const statsKey = (model, category) => `${model}|${category}`;

export function emptyStats(now = Date.now()) {
  return { since: now, checked: 0, hist: new Array(STEPS).fill(0), wrong: {}, ms: { n: 0, total: 0, max: 0 } };
}

export const stepOf = (p) => Math.min(STEPS - 1, Math.max(0, Math.floor(p * STEPS + 1e-9)));

/** The stats after one more picture got the score `p` (and took `ms` milliseconds). */
export function record(stats, p, ms, now = Date.now()) {
  const s = stats && Array.isArray(stats.hist) && stats.hist.length === STEPS ? stats : emptyStats(now);
  const hist = s.hist.slice();
  hist[stepOf(p)]++;
  const m = s.ms || { n: 0, total: 0, max: 0 };
  const took = Number.isFinite(ms) && ms >= 0 ? ms : null;
  return { ...s, checked: s.checked + 1, hist, ms: took === null ? m : { n: m.n + 1, total: m.total + took, max: Math.max(m.max, took) } };
}

/** How many of the pictures got a score of at least `level`. A step counts when it lies wholly at or above the level (so the number is exact for levels at a step edge: 0.5, 0.6, ...). */
export function countAtLeast(stats, level) {
  if (!stats) return 0;
  let n = 0;
  for (let i = 0; i < STEPS; i++) if (i / STEPS >= level - 1e-9) n += stats.hist[i];
  return n;
}

/** Mark a picture as a false alarm (or take the mark away). Returns new stats. */
export function mark(stats, id, p, wrong = true, now = Date.now()) {
  const s = stats || emptyStats(now);
  const marked = { ...s.wrong };
  if (wrong) {
    delete marked[id];                                    // a repeated mark moves it to the end
    marked[id] = Math.round(p * 1000) / 1000;
    const ids = Object.keys(marked);
    for (const old of ids.slice(0, Math.max(0, ids.length - MARKED_MAX))) delete marked[old];
  } else {
    delete marked[id];
  }
  return { ...s, wrong: marked };
}

/** The numbers the Activity page prints for one model and category, at the flag level `level` that the rule has now. */
export function summarize(stats, level) {
  if (!stats) return { since: null, checked: 0, flagged: 0, wrong: 0, flaggedShare: null, wrongShare: null, msAverage: null, msMax: null };
  const flagged = countAtLeast(stats, level);
  const wrong = Object.keys(stats.wrong || {}).length;
  const ms = stats.ms || { n: 0, total: 0, max: 0 };
  return {
    since: stats.since,
    checked: stats.checked,
    flagged,
    wrong,
    flaggedShare: stats.checked ? flagged / stats.checked : null,
    wrongShare: flagged ? Math.min(1, wrong / flagged) : null,    // of what was flagged, how much was marked wrong (marks on pictures flagged at an older level may exceed it: capped)
    msAverage: ms.n ? Math.round(ms.total / ms.n) : null,
    msMax: ms.n ? ms.max : null,
  };
}
