// Browsing habits: how long the user was online, when, on what kind of site, and which YouTube videos were watched.
// Pure functions; src/history/ reads the data and draws the charts. All limits here are chosen, not measured.
//
// The browser gives an extension the time of each visit but not its length, so time is estimated:
// - A visit lasts until the next one. After a gap longer than GAP the user is taken to have left, and the visit counts TAIL.
// - Where the length is known (Chrome's own History file, core/historyfile.js), a page closed earlier ends earlier. A
//   known length includes the time a tab was merely open, so it never lengthens a visit, except for a video (up to VIDEO_TAB).
// - Playback that the extension recorded itself (core/watchlog.js) is exact.
// Times are kept as one category per minute, so overlapping tabs are never counted twice.

import { CATEGORIES } from './sitecategory.js';
import { dayKey } from './breaktimer.js';

const MIN = 60000;
export const WEEKS = 13;                 // length of the calendar; Chrome keeps about 90 days of history
export const GAP = 15 * MIN;
export const VIDEO_GAP = 30 * MIN;       // a gap after opening a video
export const TAIL = 2 * MIN;
export const VIDEO_TAB = 60 * MIN;
export const DAY_LIMIT = 4 * 60;         // minutes online in a day that are flagged
export const NIGHT = { from: 23, to: 5 };
export const NIGHT_LIMIT = 30;           // minutes online in a night that are flagged
export const PAUSE = 10;                 // minutes offline that end a sitting

const VIDEO = CATEGORIES.indexOf('video');

/** Local midnight `days` calendar days before `ms`. */
export function dayStart(ms, days = 0) {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - days).getTime();
}

/** End of each visit. `visits` ({t, id, length}) are sorted by time; `length` (ms) is present only when it is known. */
export function visitEnds(visits, now) {
  return visits.map((v, i) => {
    const gap = (i + 1 < visits.length ? visits[i + 1].t : now) - v.t;
    const stay = gap <= (v.id ? VIDEO_GAP : GAP) ? gap : TAIL;
    return v.t + Math.max(0, v.length > 0 ? Math.min(stay, v.length) : stay);
  });
}

/**
 * One byte per minute since `start`: 0 offline, otherwise 1 + the index of the category.
 * @param {{t: number, category: string, id?: string, length?: number}[]} visits sorted by time
 * @param {{t0: number, t: number}[]} watched recorded playback, from t0 to t
 */
export function buildTimeline(visits, watched, start, now) {
  const minutes = new Uint8Array(Math.max(0, Math.ceil((now - start) / MIN)));
  const at = (t) => Math.floor((t - start) / MIN);
  const ends = visitEnds(visits, now);
  visits.forEach((v, i) => minutes.fill(1 + CATEGORIES.indexOf(v.category), Math.max(0, at(v.t)), Math.max(0, at(v.t) + 1, Math.ceil((ends[i] - start) / MIN))));
  // A video plays while other pages are open, so it only fills minutes that are still empty.
  const fill = (from, to) => { for (let m = Math.max(0, at(from)); m < Math.min(minutes.length, Math.ceil((to - start) / MIN)); m++) if (!minutes[m]) minutes[m] = 1 + VIDEO; };
  for (const w of watched) fill(w.t0, w.t);
  for (const v of visits) if (v.id && v.length > 0) fill(v.t, v.t + Math.min(v.length, VIDEO_TAB));
  return { start, minutes };
}

/** Minutes online per local day: Map of day key to minutes. */
export function dayTotals({ start, minutes }) {
  const days = new Map();
  for (let m = 0; m < minutes.length; m++) if (minutes[m]) { const k = dayKey(start + m * MIN); days.set(k, (days.get(k) || 0) + 1); }
  return days;
}

/**
 * Habits between two times.
 * @returns {{hours: number[][], byCategory: number[], total: number, perDay: Map, overDays: number, lateNights: number, longest: number}}
 *   hours[h][c]: minutes in hour h of the day on category c (index in CATEGORIES), summed over all days
 */
export function habitsOf({ start, minutes }, from, to) {
  const hours = Array.from({ length: 24 }, () => CATEGORIES.map(() => 0));
  const byCategory = CATEGORIES.map(() => 0);
  const perDay = new Map();
  const nights = new Map();
  let total = 0; let longest = 0; let sitStart = -1; let last = -Infinity;
  const first = Math.max(0, Math.floor((from - start) / MIN));
  const end = Math.min(minutes.length, Math.ceil((to - start) / MIN));
  for (let m = first; m < end; m++) {
    if (!minutes[m]) continue;
    const c = minutes[m] - 1;
    const time = start + m * MIN;
    const hour = new Date(time).getHours();
    total++; byCategory[c]++; hours[hour][c]++;
    const day = dayKey(time);
    perDay.set(day, (perDay.get(day) || 0) + 1);
    if (hour >= NIGHT.from || hour < NIGHT.to) { const night = dayKey(time - NIGHT.to * 60 * MIN); nights.set(night, (nights.get(night) || 0) + 1); }   // the hours after midnight belong to the evening before
    if (m - last > PAUSE) sitStart = m;
    last = m;
    longest = Math.max(longest, m - sitStart + 1);
  }
  const over = (map, limit) => [...map.values()].filter((n) => n >= limit).length;
  return { hours, byCategory, total, perDay, overDays: over(perDay, DAY_LIMIT), lateNights: over(nights, NIGHT_LIMIT), longest };
}

/**
 * The websites used most since `from`, by estimated time: {site, seconds, visits}. Playback recorded by the extension runs
 * while other pages are open, so YouTube counts the larger of the two times.
 * @param {{t: number, site: string}[]} visits sorted by time
 */
export function sitesOf(visits, watched, from, now) {
  const sites = new Map();
  const ends = visitEnds(visits, now);
  visits.forEach((v, i) => {
    if (v.t < from) return;
    const s = sites.get(v.site) || { site: v.site, seconds: 0, visits: 0 };
    s.seconds += (ends[i] - v.t) / 1000;
    s.visits++;
    sites.set(v.site, s);
  });
  const tube = sites.get('youtube.com');
  if (tube) tube.seconds = Math.max(tube.seconds, watched.reduce((sum, w) => sum + (w.t0 >= from ? w.s : 0), 0));
  return [...sites.values()].sort((a, b) => b.seconds - a.seconds || b.visits - a.visits);
}

/**
 * YouTube videos between two times, longest first: {id, title, seconds, exact}. A video with recorded playback counts by
 * that; for the others the time is estimated from the visits.
 */
export function videosOf(visits, watched, from, to, now) {
  const videos = new Map();
  const ends = visitEnds(visits, now);
  const get = (id) => { if (!videos.has(id)) videos.set(id, { id, title: '', recorded: 0, estimated: 0 }); return videos.get(id); };
  visits.forEach((v, i) => {
    if (!v.id || v.t < from || v.t >= to) return;
    const e = get(v.id);
    e.title = v.title || e.title;
    e.estimated += (v.length > 0 ? Math.min(v.length, VIDEO_TAB) : ends[i] - v.t) / 1000;
  });
  for (const w of watched) if (w.t0 >= from && w.t0 < to) { const e = get(w.id); e.title = e.title || w.title; e.recorded += w.s; }
  return [...videos.values()].map((e) => ({ id: e.id, title: e.title, seconds: e.recorded || e.estimated, exact: e.recorded > 0 })).sort((a, b) => b.seconds - a.seconds);
}
