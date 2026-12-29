// The preview pictures over YouTube's time bar: the small one under the mouse, the large one while the bar is dragged, and
// the strip of the exact search. They are found by the address of their picture, not by names of elements, which YouTube
// changes and does not show to everyone alike.
// Every such picture is black from the start (video-hold.css) and is shown only after a judgement:
//  1. The video is known: the picture has a time, and videoguard.js judges the sheet it is on.
//  2. It is not: the picture itself is cut out of its sheet and judged, with its neighbors, as a scene goes on between them.
// When a judgement fails, the picture stays black and is tried again: a missing preview does no harm.

import { cropsOf, sheetAt, tilesOf, withNeighbors } from '../core/storyboard.js';

const SHOWN = '[style*="ytimg.com/sb/"]';
const RETRY_MS = 5000;
const MAX_KEPT = 400;

/** Which of the moments must not be seen: `true` for a flagged one that the user did not choose to see, and for one that is not judged yet. */
export function darkTimes(tr, times) {
  return times.map((time) => tr.spans.some((s) => time >= s.start && time <= s.end && !(tr.shown && tr.shown.has(s.start))) || !tr.sheets.has(sheetAt(tr.board, time)));
}

export class SeekPreviews {
  /**
   * @param {{trackOf: (id: string) => object|null, wanted: Function, allowed: (tr: object) => boolean, judge: (url: string, crop: object) => Promise<boolean>}} deps
   *   the state of a video; what to do when a sheet is asked for; whether the user allowed the video; whether a part of a sheet is indecent
   */
  constructor({ trackOf, wanted, allowed, judge }) {
    this.trackOf = trackOf;
    this.wanted = wanted;
    this.allowed = allowed;
    this.judge = judge;
    this.watched = new Set();
    this.known = new Map();          // part of a sheet -> true (indecent), false, a promise, or the time of the next try
    this.observer = new MutationObserver((records) => { for (const el of new Set(records.map((r) => r.target))) this.update(el); });     // runs before the change is drawn
  }

  /** Called several times a second: finds new elements. */
  tick(on) {
    document.documentElement.toggleAttribute('data-vianney-previews', on);
    this.on = on;
    if (!on) return;
    for (const el of this.watched) if (!el.isConnected) this.watched.delete(el); else if (el.dataset.vianneySeek !== 'ok') this.update(el);      // the strip is moved as a whole
    for (const el of document.querySelectorAll(SHOWN)) {
      if (this.watched.has(el)) continue;
      this.watched.add(el);
      this.observer.observe(el, { attributes: true, attributeFilter: ['style'] });
      this.update(el);
    }
  }

  /** After a judgement. */
  refresh() { if (this.on) for (const el of this.watched) this.update(el); }

  /** After a change of rules or model. */
  forget() { this.known.clear(); }

  update(el) {
    const s = el.style;
    const about = { image: s.backgroundImage, position: s.backgroundPosition, size: s.backgroundSize, width: parseFloat(s.width) || el.offsetWidth, height: parseFloat(s.height) || el.offsetHeight };
    const named = tilesOf(null, about);
    if (!named) { this.mark(el, /\/sb\//.test(about.image) ? 'black' : 'ok'); return; }                         // no preview picture, for example that of the next video
    const tr = this.trackOf(named.id);
    if (tr && this.allowed(tr)) { this.mark(el, 'ok'); return; }
    const times = tr && tr.board ? tilesOf(tr.board, about).times : null;
    this.paint(el, times && times.length ? this.byTime(el, tr, times) : this.byPicture(el, about));
  }

  byTime(el, tr, times) {
    const missing = [...new Set(times.map((time) => sheetAt(tr.board, time)))].filter((n) => !tr.sheets.has(n) && !tr.wanted.has(n));
    if (missing.length && this.inView(el)) { for (const n of missing) tr.wanted.add(n); this.wanted(); }
    return darkTimes(tr, times);
  }

  byPicture(el, about) {
    const url = (/url\(["']?([^"')]+)/.exec(about.image) || [])[1];
    const crops = cropsOf(about);
    if (!url || !crops.length) return [true];
    const ask = this.inView(el);
    const isDark = (crop) => {
      const key = `${url}|${[crop.x, crop.y, crop.w, crop.h].map((n) => n.toFixed(2))}`;
      const known = this.known.get(key);
      if (ask && (known === undefined || (typeof known === 'number' && Date.now() >= known))) this.look(key, url, crop);
      return known !== false;
    };
    return crops.map((crop) => withNeighbors(crop).map(isDark).includes(true));
  }

  look(key, url, crop) {
    if (this.known.size > MAX_KEPT) this.known.clear();
    const asked = this.judge(url, crop).catch(() => Date.now() + RETRY_MS).then((answer) => { if (this.known.get(key) === asked) this.known.set(key, answer); this.refresh(); });
    this.known.set(key, asked);
  }

  inView(el) { const r = el.getBoundingClientRect(); return r.right > 0 && r.left < innerWidth && r.width > 0; }

  paint(el, dark) {
    if (dark.every((d) => d)) this.mark(el, 'black');
    else if (!dark.includes(true)) this.mark(el, 'ok');
    else this.mark(el, 'part', `linear-gradient(90deg, ${dark.map((d, i) => `${d ? '#000' : 'transparent'} ${(100 * i) / dark.length}% ${(100 * (i + 1)) / dark.length}%`).join(', ')})`);
  }

  mark(el, state, fill = '') {
    if (el.dataset.vianneySeek !== state) el.dataset.vianneySeek = state;
    if (el.style.getPropertyValue('--vianney-seek') !== fill) { if (fill) el.style.setProperty('--vianney-seek', fill); else el.style.removeProperty('--vianney-seek'); }
  }
}
