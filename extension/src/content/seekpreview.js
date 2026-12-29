// The preview pictures over YouTube's time bar: the small one under the mouse, the large one while the bar is dragged, and
// the strip of the exact search. They come from the sheets that videoguard.js judges anyway, so their times are known.
// A picture stays black (video-hold.css) until it is judged; an indecent stretch stays black.

import { sheetAt, tilesOf } from '../core/storyboard.js';

const SHOWN = '.ytp-tooltip-bg, .ytp-storyboard-framepreview-img, .ytp-fine-scrubbing-thumbnail';

/** Which of the moments must not be seen: `true` for a flagged one and, while the model works, for one that is not judged yet. */
export function darkTimes(tr, times) {
  return times.map((time) => tr.spans.some((s) => time >= s.start && time <= s.end) || (!tr.gaveUp && !tr.sheets.has(sheetAt(tr.board, time))));
}

export class SeekPreviews {
  /** @param {{trackOf: (id: string) => object|null, wanted: Function}} deps the state of a video, and what to do when a sheet is asked for */
  constructor({ trackOf, wanted }) {
    this.trackOf = trackOf;
    this.wanted = wanted;
    this.watched = new Set();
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

  update(el) {
    const s = el.style;
    const width = parseFloat(s.width) || el.offsetWidth;
    const about = { image: s.backgroundImage, position: s.backgroundPosition, size: s.backgroundSize, width };
    const named = tilesOf(null, about);
    const tr = named && this.trackOf(named.id);
    const times = tr && tr.board ? tilesOf(tr.board, about).times : null;
    if (!times) { this.mark(el, 'ok'); return; }                                   // another kind of picture, or a video this script knows nothing about
    const dark = darkTimes(tr, times);
    const missing = tr.gaveUp ? [] : [...new Set(times.map((time) => sheetAt(tr.board, time)))].filter((n) => !tr.sheets.has(n) && !tr.wanted.has(n));
    if (missing.length && this.inView(el)) { for (const n of missing) tr.wanted.add(n); this.wanted(); }
    if (dark.every((d) => d)) this.mark(el, 'black');
    else if (!dark.includes(true)) this.mark(el, 'ok');
    else this.mark(el, 'part', `linear-gradient(90deg, ${dark.map((d, i) => `${d ? '#000' : 'transparent'} ${(100 * i) / dark.length}% ${(100 * (i + 1)) / dark.length}%`).join(', ')})`);
  }

  inView(el) { const r = el.getBoundingClientRect(); return r.right > 0 && r.left < innerWidth && r.width > 0; }

  mark(el, state, fill = '') {
    if (el.dataset.vianneySeek !== state) el.dataset.vianneySeek = state;
    if (el.style.getPropertyValue('--vianney-seek') !== fill) { if (fill) el.style.setProperty('--vianney-seek', fill); else el.style.removeProperty('--vianney-seek'); }
  }
}
