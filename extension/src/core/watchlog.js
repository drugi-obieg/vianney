// Record of how long each YouTube video played, for the browsing-habits part of the history report.
// One list per local day under its own storage key, so that a report of 15 more seconds rewrites one day and not months.
// Kept KEEP_DAYS days, about as long as Chrome keeps its history. Pure functions; the service worker stores the result.

import { dayKey } from './breaktimer.js';

export const PREFIX = 'watched-';
export const KEEP_DAYS = 91;
const JOIN_MS = 90 * 1000;   // reports arrive every 15 s while a video plays; a longer silence starts a new entry
const MAX_PER_REPORT = 60;   // seconds one report may add

export const watchKey = (ms) => PREFIX + dayKey(ms);

/** Adds `seconds` of playback that ended at `now` to the entries {id, title, t0, t, s} of a day. Returns a new list, or null when the video is not valid. */
export function addWatch(entries, { id, title, seconds }, now) {
  const s = Math.min(MAX_PER_REPORT, Number(seconds) || 0);
  if (!/^[\w-]{11}$/.test(String(id || '')) || s <= 0) return null;
  const name = String(title || '').slice(0, 200);
  const list = [...(entries || [])];
  let i = list.length - 1;
  while (i >= 0 && !(list[i].id === id && now - s * 1000 - list[i].t <= JOIN_MS)) i--;
  if (i < 0) list.push({ id, title: name, t0: now - s * 1000, t: now, s });
  else list[i] = { ...list[i], title: name || list[i].title, t: now, s: Math.round((list[i].s + s) * 10) / 10 };
  return list;
}

/** The storage keys that are watch records, and of those the ones past their time. */
export const watchKeys = (keys) => keys.filter((k) => k.startsWith(PREFIX));
export const expiredKeys = (keys, now) => { const d = new Date(now); const oldest = watchKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() - KEEP_DAYS).getTime()); return watchKeys(keys).filter((k) => k < oldest); };
