// The preview pictures of a video: the small pictures YouTube shows over the time bar. They cover the whole video, one
// every 2 to 10 seconds, so a scene can be judged minutes before it plays, without decoding the video.
//
// `storyboards.playerStoryboardSpecRenderer.spec` in the player's data describes them, separated by "|": an address with
// the placeholders $L (level) and $N (sheet), then one entry per level, from tiny to 320x180:
//   width # height # pictures # columns # rows # milliseconds between pictures # sheet name (M$M) # signature
// A sheet is one JPEG with columns x rows pictures. Pure functions, used by the content script and the service worker.

const HOST = /^https:\/\/i\.ytimg\.com\/sb\/([\w-]{11})\//;
const MAX_PICTURES = 5000;
const MARGIN = 2.5;                  // seconds

/** Reads the specification. Returns the level with the largest pictures, or null when there is none (live videos, ads). */
export function parseStoryboard(spec) {
  const [base, ...levels] = String(spec || '').split('|');
  const id = (HOST.exec(base) || [])[1];
  if (!id) return null;
  let best = null;
  levels.forEach((text, level) => {
    const [w, h, count, cols, rows, ms, name, signature] = text.split('#');
    const n = [w, h, count, cols, rows, ms].map(Number);
    if (!n.every((x) => Number.isInteger(x) && x > 0) || n[2] > MAX_PICTURES || !name || !signature) return;   // level 0 has no times (ms = 0)
    if (!best || n[0] > best.w) best = { id, base, level, w: n[0], h: n[1], count: n[2], cols: n[3], rows: n[4], step: n[5] / 1000, name, signature };
  });
  if (!best) return null;
  best.perSheet = best.cols * best.rows;
  best.sheets = Math.ceil(best.count / best.perSheet);
  return best;
}

export function sheetUrl(board, sheet) {
  return `${board.base.replace('$L', board.level).replace('$N', board.name.replace('$M', sheet))}&sigh=${encodeURIComponent(board.signature).replace(/%24/g, '$')}`;
}

/** The pictures of a sheet: number in the video, second it shows, and place on the sheet. */
export function picturesOf(board, sheet) {
  const out = [];
  for (let i = 0; i < board.perSheet; i++) {
    const n = sheet * board.perSheet + i;
    if (n >= board.count) break;
    out.push({ n, t: n * board.step, x: (i % board.cols) * board.w, y: Math.floor(i / board.cols) * board.h });
  }
  return out;
}

export const sheetAt = (board, seconds) => Math.min(board.sheets - 1, Math.max(0, Math.floor(seconds / board.step / board.perSheet)));

/**
 * The next sheet to judge: the one that is playing, then the ones after it, as far as `ahead` seconds.
 * @param {(sheet: number) => boolean} done sheets that are judged or being judged
 * @returns {number|null}
 */
export function nextSheet(board, now, ahead, done) {
  const last = sheetAt(board, now + ahead);
  for (let s = sheetAt(board, now); s <= last; s++) if (!done(s)) return s;
  return null;
}

/**
 * Turns flagged moments into stretches to cover. What happens between two pictures is not known, so a flagged picture
 * covers the time up to its neighbors on both sides, and a little more (MARGIN), because a scene often fades into the next.
 * @param {{t: number, reason: string}[]} flagged
 * @returns {{start: number, end: number, reason: string}[]} sorted, without overlaps
 */
export function coverSpans(flagged, step) {
  const reach = step + Math.min(MARGIN, step / 2);
  const out = [];
  for (const f of [...flagged].sort((a, b) => a.t - b.t)) {
    const start = Math.max(0, f.t - reach);
    const end = f.t + reach;
    const last = out[out.length - 1];
    if (last && start <= last.end + 0.05) last.end = Math.max(last.end, end);
    else out.push({ start, end, reason: f.reason });
  }
  return out;
}
