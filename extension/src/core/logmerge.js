// Activity log merge: keeps one row per checked item, not one row per check.
//
// YouTube redraws its page constantly, a scan revisits the same card after every settings change,
// and the same video returns in the next list. Each repeat would add a row, so one flagged video could fill the page.
// Rows are joined by (surface, id). A row records how many times the item was seen (`n`), when it was first
// seen (`t0`) and last seen (`t`, the sort key of the list).
//
// The latest verdict wins, because it comes from the rules and settings now in force.
// The subtitles surface logs once per passage, and what one passage found does not replace what another found,
// so its findings are added up.
// Pure functions, no extension API; tested in tests/logmerge.test.js.

const ADDS_UP = new Set(['subtitles']);   // surfaces whose findings are added up instead of replaced
const HITS_CAP = 30;       // maximum number of passages one row keeps

/** Key that identifies an item: its surface plus the item id (title and channel when there is no id). */
export function logKey(e) {
  const id = e && e.id ? String(e.id) : `${(e && e.title) || ''}|${(e && e.channel) || ''}`;
  return `${(e && e.surface) || ''}|${id}`;
}

const union = (a = [], b = []) => [...new Set([...a, ...b])];

function mergeHits(a = [], b = []) {
  const byRule = new Map();
  for (const h of [...a, ...b]) {
    const seen = byRule.get(h.rule) || [];
    byRule.set(h.rule, union(seen, h.hits || []));
  }
  let room = HITS_CAP;
  const out = [];
  for (const [rule, hits] of byRule) {
    const kept = hits.slice(0, Math.max(0, room));
    room -= kept.length;
    if (kept.length) out.push({ rule, hits: kept });
  }
  return out;
}

/** Merges the existing row `old` and a new `entry` for the same item into one row. `again`: the same sighting, now with more findings. */
export function mergeEntry(old, entry) {
  const base = { ...old, ...entry };
  base.n = (old.n || 1) + (entry.again ? 0 : entry.n || 1);
  delete base.again;
  base.t0 = Math.min(old.t0 || old.t || Infinity, entry.t0 || entry.t || Infinity);
  if (!Number.isFinite(base.t0)) delete base.t0;
  base.t = Math.max(old.t || 0, entry.t || 0);
  if (ADDS_UP.has(entry.surface)) {
    base.ps = {};
    for (const src of [old.ps || {}, entry.ps || {}]) for (const [rule, p] of Object.entries(src)) base.ps[rule] = Math.max(base.ps[rule] || 0, p);
    base.flagged = union(old.flagged, entry.flagged);
    base.uncertain = union(old.uncertain, entry.uncertain).filter((r) => !base.flagged.includes(r));
    base.action = [...new Set([...(old.action ? String(old.action).split(',') : []), ...(entry.action ? String(entry.action).split(',') : [])])].join(',') || null;
    base.via = entry.via || old.via || null;
    base.hits = mergeHits(old.hits, entry.hits);
  }
  if (!entry.error) delete base.error;
  return base;
}

/**
 * Adds an entry: into the row of the same item when there is one (that row moves to the end, as the newest),
 * else as a new row.
 * Returns a new array of at most `max` rows; the oldest rows are dropped first.
 */
export function addToLog(log, entry, max = Infinity) {
  const rows = Array.isArray(log) ? [...log] : [];
  const key = logKey(entry);
  let at = -1;
  // search from the end: the same item is usually near it
  for (let i = rows.length - 1; i >= 0; i--) if (logKey(rows[i]) === key) { at = i; break; }
  if (at >= 0) rows.push(mergeEntry(rows.splice(at, 1)[0], entry));
  else {
    const { again, ...row } = entry;
    rows.push({ ...row, n: entry.n || 1, t0: entry.t0 || entry.t });
  }
  return rows.length > max ? rows.slice(rows.length - max) : rows;
}

/** Compacts a log that has repeated entries into one row per item. Rows keep the order of their last sighting. */
export function compactLog(log, max = Infinity) {
  const sorted = [...(Array.isArray(log) ? log : [])].sort((a, b) => (a.t || 0) - (b.t || 0));
  let out = [];
  for (const e of sorted) out = addToLog(out, e);
  return out.length > max ? out.slice(out.length - max) : out;
}
