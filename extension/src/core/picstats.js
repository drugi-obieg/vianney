// Statistics on what each picture model did, kept for months and shown on the Activity page.
//
// For every model and category (key `<model id>|<category>`) the service worker keeps:
// - `checked`: how many pictures the model scored. A picture counts once per model: its answer is cached for 30 days
//   and counted again after that.
// - `hist`: how many pictures got a score in each of 20 equal steps from 0 to 1. Step i holds scores from i/20 up to,
//   not including, (i+1)/20; the last step also holds 1. The count flagged at any level L can be derived later, so
//   changing the sensitivity keeps the history useful.
// - `wrong`: pictures the user marked as a false alarm (video id -> score), at most MARKED_MAX, the oldest dropped
//   first.
// - `ms`: time per picture in milliseconds (count, total, slowest), which gives the speed of a model on this
//   computer.
// A "wrong" mark means a thumbnail was blacked out although it should not have been. Pictures a model missed are
// shown and not logged, so no miss rate exists: only the false-alarm count and the share of flagged pictures can be
// read from here.
// Pure functions without extension API; tested in tests/picstats.test.js.

export const STEPS = 20;
export const MARKED_MAX = 500;

export const statsKey = (model, category) => `${model}|${category}`;

export function emptyStats(now = Date.now()) {
  return { since: now, checked: 0, hist: new Array(STEPS).fill(0), wrong: {}, ms: { n: 0, total: 0, max: 0 } };
}

export const stepOf = (p) => Math.min(STEPS - 1, Math.max(0, Math.floor(p * STEPS + 1e-9)));

/** Returns the stats after one more picture got the score `p` and took `ms` milliseconds. */
export function record(stats, p, ms, now = Date.now()) {
  const s = stats && Array.isArray(stats.hist) && stats.hist.length === STEPS ? stats : emptyStats(now);
  const hist = s.hist.slice();
  hist[stepOf(p)]++;
  const m = s.ms || { n: 0, total: 0, max: 0 };
  const took = Number.isFinite(ms) && ms >= 0 ? ms : null;
  return { ...s, checked: s.checked + 1, hist, ms: took === null ? m : { n: m.n + 1, total: m.total + took, max: Math.max(m.max, took) } };
}

/**
 * Counts the pictures with a score of at least `level`. A step counts when it lies wholly at or above the level, so
 * the result is exact for levels on a step edge (0.5, 0.6, ...).
 */
export function countAtLeast(stats, level) {
  if (!stats) return 0;
  let n = 0;
  for (let i = 0; i < STEPS; i++) if (i / STEPS >= level - 1e-9) n += stats.hist[i];
  return n;
}

/** Marks a picture as a false alarm, or removes the mark when `wrong` is false. Returns new stats. */
export function mark(stats, id, p, wrong = true, now = Date.now()) {
  const s = stats || emptyStats(now);
  const marked = { ...s.wrong };
  if (wrong) {
    delete marked[id];                                    // a repeated mark moves the entry to the end
    marked[id] = Math.round(p * 1000) / 1000;
    const ids = Object.keys(marked);
    for (const old of ids.slice(0, Math.max(0, ids.length - MARKED_MAX))) delete marked[old];
  } else {
    delete marked[id];
  }
  return { ...s, wrong: marked };
}

/** Numbers the Activity page prints for one model and category, at the rule's current flag level `level`. */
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
    // Share of flagged pictures marked wrong. Capped at 1 because marks on pictures flagged at an earlier level can
    // exceed the count.
    wrongShare: flagged ? Math.min(1, wrong / flagged) : null,
    msAverage: ms.n ? Math.round(ms.total / ms.n) : null,
    msMax: ms.n ? ms.max : null,
  };
}
