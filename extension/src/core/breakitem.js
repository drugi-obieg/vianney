// Pure helpers for the break reminder drawn as a video card or as a comment: placement and the small texts.
// The drawing itself is content/breakcard.js; the functions here are testable without a browser.
// The placement limits and the wording are chosen, not measured.
// Placement is random, never first, and one reminder at a time.

import { formatDuration, minutesAgo, hoursAgo, t } from '../shared/i18n.js';

/** Minimum number of items on the page before the reminder is placed (chosen, not measured). Needs neighbors on both sides. */
export const MIN_ITEMS = 3;
/** Highest index among the list cards at which the video card is placed. Index 0, the first card, is never used. */
export const MAX_CARD_INDEX = 7;
/** Highest index among the loaded comment threads at which the comment is placed (chosen: few users see a far place). */
export const MAX_COMMENT_INDEX = 10;

const clamp = (r) => (r >= 0 && r < 1 ? r : 0);

/**
 * Index (0-based) before which the item is inserted among `n` items on the page. Never 0.
 * Returns null when `n` is below MIN_ITEMS, so the caller waits until the page has loaded more.
 * @param {number} n number of items on the page
 * @param {() => number} rand returns a number in [0, 1)
 * @param {number} [max] highest index that may be used
 */
export function pickIndex(n, rand, max = MAX_CARD_INDEX) {
  if (!(n >= MIN_ITEMS)) return null;
  const top = Math.min(max, n - 1);
  return 1 + Math.floor(clamp(rand()) * top);   // 1..top
}

/**
 * Chooses the form of the reminder on a video page: 'video' (in the recommendations) or 'comment'.
 * - A coin toss when both are possible, otherwise the only possible one
 *   (comments load only after the user scrolls down to them).
 * - Returns null when neither is possible.
 * @param {() => number} rand
 * @param {{video: boolean, comment: boolean}} can
 */
export function pickKind(rand, can) {
  if (can.video && can.comment) return clamp(rand()) < 0.5 ? 'video' : 'comment';
  if (can.video) return 'video';
  if (can.comment) return 'comment';
  return null;
}

/**
 * Key of the page a pick belongs to; a new key means a new pick.
 * On a watch page only the `v` parameter counts, because YouTube adds a time parameter when a chapter is selected
 * and that must not move the reminder.
 */
export function locationKey(pathname, search) {
  if (pathname === '/watch') {
    const v = new URLSearchParams(search).get('v');
    return v ? `/watch?v=${v}` : pathname;
  }
  return pathname + search;
}

/** Watched time in the format of a YouTube video length, e.g. "7:00" or "1:07:00". Whole minutes, like the sentence beside it. */
export function clockText(seconds) {
  const m = Math.max(0, Math.round(seconds / 60));
  const h = Math.floor(m / 60);
  const r = String(m % 60).padStart(2, '0');
  return h ? `${h}:${r}:00` : `${m % 60}:00`;
}

/** Line under the video title, where YouTube shows views and age (wording chosen). */
export function watchingText(seconds) {
  return t('Watching for {time}', { time: formatDuration(seconds) });
}

/** Sentence used as the comment text and as the video description in search results. `message` is the user's custom text, if set. */
export function sentenceText(seconds, message) {
  const own = message && message.trim();
  return t("You've been watching for {time}. {message}", { time: formatDuration(seconds), message: own || t('This is a good moment to take a break.') });
}

/**
 * Age of the comment as YouTube writes it ("1 minute ago", "3 minutes ago", "1 hour ago"), in the language that is set.
 * The caller grows `minutes` while the comment is on the page, because a comment stuck at "1 minute ago" looks fake.
 */
export function agoText(minutes) {
  const m = Math.max(1, Math.floor(minutes));
  return m < 60 ? minutesAgo(m) : hoursAgo(Math.floor(m / 60));
}
