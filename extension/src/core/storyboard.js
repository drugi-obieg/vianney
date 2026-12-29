// The preview pictures of a video: the small pictures YouTube shows over the time bar. They cover the whole video, one
// every 2 to 10 seconds, so a scene can be judged minutes before it plays, without decoding the video.
//
// `storyboards.playerStoryboardSpecRenderer.spec` in the player's data describes them, separated by "|": an address with
// the placeholders $L (level) and $N (sheet), then one entry per level, from tiny to 320x180:
//   width # height # pictures # columns # rows # milliseconds between pictures # sheet name (M$M) # signature
// A sheet is one JPEG with columns x rows pictures. Pure functions, used by the content script and the service worker.

const HOST = /^https:\/\/i\d*\.ytimg\.com\/sb\/([\w-]{11})\//;      // i, i1 … i9: the same pictures on several servers
const MAX_PICTURES = 5000;
const MARGIN = 2.5;                  // seconds

/**
 * Reads the specification. Returns the level with the largest pictures, or null when there is none (live videos, ads).
 * `levels` tells how the pictures of every level are laid out (tilesOf).
 */
export function parseStoryboard(spec) {
  const [base, ...levels] = String(spec || '').split('|');
  const id = (HOST.exec(base) || [])[1];
  if (!id) return null;
  let best = null;
  const layouts = [];
  levels.forEach((text, level) => {
    const [w, h, count, cols, rows, ms, name, signature] = text.split('#');
    const n = [w, h, count, cols, rows, ms].map(Number);
    if (n.slice(0, 5).every((x) => Number.isInteger(x) && x > 0)) layouts[level] = { w: n[0], h: n[1], count: n[2], cols: n[3], rows: n[4], step: n[5] / 1000 || 0 };
    if (!n.every((x) => Number.isInteger(x) && x > 0) || n[2] > MAX_PICTURES || !name || !signature) return;   // level 0 has no times (ms = 0)
    if (!best || n[0] > best.w) best = { id, base, level, w: n[0], h: n[1], count: n[2], cols: n[3], rows: n[4], step: n[5] / 1000, name, signature };
  });
  if (!best) return null;
  best.perSheet = best.cols * best.rows;
  best.sheets = Math.ceil(best.count / best.perSheet);
  best.levels = layouts.map((l) => ({ ...l, step: l.step || (best.count * best.step) / l.count }));   // level 0: its pictures are spread evenly
  return best;
}

export function sheetUrl(board, sheet) {
  return `${board.base.replace('$L', board.level).replace('$N', board.name.replace('$M', sheet))}&sigh=${encodeURIComponent(board.signature).replace(/%24/g, '$')}`;
}

/**
 * Where a sheet can be fetched. YouTube's page may load it from a server with a number, which shows it but often refuses
 * to let a script read it; `i.ytimg.com` has the same sheet and allows it.
 */
export function sheetSources(url) {
  return [...new Set([url.replace(/^https:\/\/i\d*\.ytimg\.com\//, 'https://i.ytimg.com/'), url])];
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
 * Which moments an element of YouTube's seek bar shows. Such an element has a sheet as its background, moved so that one
 * picture, or a row of them, lies in its frame.
 * @param {{image: string, position: string, size: string, width: number}} style the background and the width of the element
 * @returns {{id: string, times?: number[]}|null} null: no preview pictures; without `times`: they belong to another video
 */
export function tilesOf(board, { image, position, size, width }) {
  const m = /\/sb\/([\w-]{11})\/storyboard\d*_L(\d+)\/([\w-]+)\.\w+/.exec(image || '');
  if (!m) return null;
  const l = board && board.id === m[1] && board.levels[Number(m[2])];
  if (!l) return { id: m[1] };
  const sheet = Number((/^M(\d+)$/.exec(m[3]) || [0, 0])[1]);
  const [x, y] = (/(-?[\d.]+)px\s+(-?[\d.]+)px/.exec(position || '') || [0, 0, 0]).slice(1).map(Number);
  const w = (parseFloat(size) || l.w * l.cols) / l.cols;             // YouTube scales the sheet
  const col = Math.round(-x / w);
  const row = Math.round(-y / ((w * l.h) / l.w));
  const first = sheet * l.cols * l.rows + row * l.cols + col;
  const shown = Math.min(l.cols - col, Math.max(1, Math.round(width / w)));
  return { id: m[1], times: Array.from({ length: shown }, (_, i) => first + i).filter((n) => n < l.count).map((n) => n * l.step) };
}

/**
 * The same without knowing the video: where the shown pictures lie on their sheet, as fractions of its size. A wide element
 * shows several pictures side by side.
 * @param {{position: string, size: string, width: number, height: number}} style the background and the size of the element
 * @returns {{x: number, y: number, w: number, h: number}[]} empty when the style does not tell
 */
export function cropsOf({ position, size, width, height }) {
  const [, W, H] = (/^([\d.]+)px\s+([\d.]+)px$/.exec(size || '') || []).map(Number);
  const [, px, py] = (/(-?[\d.]+)px\s+(-?[\d.]+)px/.exec(position || '') || []).map(Number);
  if (!(W > 0 && H > 0 && width > 0 && height > 0) || px === undefined) return [];
  const across = Math.min(width, W + px);                            // the last row may end early
  const n = Math.max(1, Math.round(across / ((height * 16) / 9)));
  const w = n > 1 ? across / n : width;
  return Array.from({ length: n }, (_, i) => ({ x: (i * w - px) / W, y: -py / H, w: w / W, h: height / H })).filter((c) => c.x > -0.01 && c.y > -0.01 && c.x < 1 && c.y < 1);
}

/** A picture on a sheet (cropsOf) with the ones before and after it, which end or start on the neighboring row at the edge. */
export function withNeighbors(crop) {
  const cols = Math.max(1, Math.round(1 / crop.w));
  const rows = Math.max(1, Math.round(1 / crop.h));
  const n = Math.round(crop.y / crop.h) * cols + Math.round(crop.x / crop.w);
  return [n, n - 1, n + 1].filter((i) => i >= 0 && i < cols * rows).map((i) => (i === n ? crop : { ...crop, x: (i % cols) * crop.w, y: Math.floor(i / cols) * crop.h }));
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
