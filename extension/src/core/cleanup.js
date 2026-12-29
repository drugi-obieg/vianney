// Clean up: hides the extras YouTube shows around videos (Shorts, Games, Movies & TV, the Explore part of the sidebar,
// banners, and shelves whose title the user lists). Pure functions, testable; content/cleanup.js applies them to the page.
//
// The selectors come from the live page (German interface).
// They avoid language-dependent words wherever the page offers another handle:
// - element names (ytd-reel-shelf-renderer);
// - shelf contents (a Shorts card, a Playables card, a movie card);
// - link targets (/gaming, /feed/storefront).
// Only the Shorts sidebar entry is found by its name, "Shorts", which is the same in every language.
// Shelves are matched by title only when the user lists them.

export const CLEANUP_DEFAULTS = Object.freeze({
  shorts: true,            // Shorts shelves, Shorts shown as ordinary results, the Shorts entry of the sidebar
  shortsAsVideos: true,    // a /shorts/ address opens in the normal player instead
  games: true,             // Gaming and Playables
  movies: true,            // Movies & TV: the entry, shelves and movie results
  explore: true,           // the Explore section of the sidebar (Music, Live, Podcasts and so on)
  more: true,              // "More from YouTube": Premium, YouTube Music, Kids, Labs
  banners: true,           // suggestion banners and the topic chips above the feed
  // videos YouTube marks as music (note on the length, official artist badge); off by default
  // because chant and hymns would be hidden (core/musicmark.js)
  music: false,
  shelfTitles: ['Von YouTube empfohlen', 'Recommended by YouTube'],   // hide any shelf whose title contains one of these
});

/** Switches applied through the stylesheet, in the order of the settings page. */
export const TOKENS = ['shorts', 'games', 'movies', 'explore', 'more', 'banners'];

const hide = (token, selectors) => selectors.map((s) => `html[data-vianney-clean~="${token}"] ${s}`).join(',\n') + ' { display: none !important; }';
const entry = (inner) => [`ytd-guide-entry-renderer:has(${inner})`, `ytd-mini-guide-entry-renderer:has(${inner})`];
// Since the end of 2026 the sidebar can be one single section: Home, Shorts, Subscriptions, and a list "More" with the
// entries of the former sections. There only the entries are hidden, never the section, which would take Home with it.
const MORE_LIST = 'ytd-guide-collapsible-section-entry-renderer';
const ownSection = (link) => `ytd-guide-section-renderer:has(${link}):not(:has(a[href="/"], ${MORE_LIST}))`;
const inMore = (links) => `${MORE_LIST}:has(a[href="/premium"]) ytd-guide-entry-renderer:has(${links})`;
const shortsLink = 'a[href^="/shorts/"]';

export const CLEANUP_CSS = [
  hide('shorts', [
    'ytd-reel-shelf-renderer',                                              // the Shorts shelf in search, on the watch page and elsewhere
    'ytd-rich-section-renderer:has(ytd-rich-shelf-renderer[is-shorts])',   // the Shorts shelf of the home feed
    'ytd-rich-section-renderer:has(ytm-shorts-lockup-view-model)',
    'grid-shelf-view-model:has(ytm-shorts-lockup-view-model)',             // the Shorts shelf of search results, header included
    ...['ytd-video-renderer', 'ytd-rich-item-renderer', 'ytd-compact-video-renderer', 'ytd-grid-video-renderer', 'yt-lockup-view-model',
      // the mobile site (m.youtube.com): cards in search, in a video's list and on a channel page
      'ytm-video-with-context-renderer', 'ytm-rich-item-renderer', 'ytm-compact-video-renderer', 'ytm-media-item'].map((t) => `${t}:has(${shortsLink})`),
    ...entry('a[title="Shorts"]'),
    'ytd-mini-guide-entry-renderer[aria-label="Shorts"]',
    // the Shorts tab at the bottom of the mobile site; found by its class, the same in every language
    'ytm-pivot-bar-item-renderer:has(.pivot-shorts)',
  ]),
  hide('games', [
    ...entry('a[href="/gaming"]'),
    ...entry('a[href="/playables"]'),
    'ytd-rich-section-renderer:has(ytd-mini-game-card-view-model)',
  ]),
  hide('movies', [
    ...entry('a[href^="/feed/storefront"]'),
    'ytd-movie-renderer',
    'ytd-compact-movie-renderer',
    'ytd-shelf-renderer:has(ytd-grid-movie-renderer)',
    'ytd-shelf-renderer:has(ytd-movie-renderer)',
  ]),
  // the sidebar section with Music, Live, Gaming, Podcasts and so on; found by its Music entry (a link to a fixed channel)
  hide('explore', [ownSection('a[href="/channel/UC-9-kyTW8ZkZNDHQJ6FgpwQ"]'), inMore('a[href^="/channel/UC"], a[href^="/feed/storefront"], a[href="/feed/charts"], a[href="/gaming"], a[href="/podcasts"], a[href="/playables"]')]),
  hide('more', [ownSection('a[href="/premium"]'), inMore('a[href="/premium"], a[href^="https://music.youtube.com"], a[href^="https://www.youtubekids.com"], a[href="/labs"]')]),
  hide('banners', [
    'ytd-feed-nudge-renderer',
    'ytd-rich-section-renderer:has(ytd-feed-nudge-renderer)',
    'ytm-feed-nudge-renderer',
    'ytm-rich-section-renderer:has(ytm-feed-nudge-renderer)',
    'ytd-statement-banner-renderer',
    'ytd-browse[page-subtype="home"] ytd-feed-filter-chip-bar-renderer',
  ]),
  // shelves whose title the user listed (content/cleanup.js sets the attribute)
  '[data-vianney-shelf="hidden"] { display: none !important; }',
].join('\n');

/** Tokens for the `data-vianney-clean` attribute on <html>: the switches that are on. */
export function cleanupTokens(cfg) {
  const c = { ...CLEANUP_DEFAULTS, ...(cfg || {}) };
  return TOKENS.filter((t) => c[t] !== false);
}

/** Normalizes the shelf titles from the settings: trimmed, lower case, no empty lines or duplicates. */
export function normalizeTitles(titles) {
  const list = Array.isArray(titles) ? titles : String(titles || '').split('\n');
  return [...new Set(list.map((t) => String(t).replace(/\s+/g, ' ').trim().toLowerCase()).filter(Boolean))];
}

/** True when the title of a shelf contains one of the (normalized) titles. */
export function titleMatches(title, normalized) {
  const t = String(title || '').replace(/\s+/g, ' ').trim().toLowerCase();
  return !!t && normalized.some((n) => t.includes(n));
}

/** "/shorts/abc123DEF45" becomes "/watch?v=abc123DEF45"; anything else is null. */
export function shortsWatchPath(pathname) {
  const m = /^\/shorts\/([\w-]{11})(?:[/?#]|$)/.exec(pathname || '');
  return m ? `/watch?v=${m[1]}` : null;
}

/** Elements that can be a shelf with a title. */
export const SHELF_SELECTOR = 'ytd-shelf-renderer, ytd-rich-shelf-renderer, ytd-reel-shelf-renderer, ytd-horizontal-card-list-renderer, grid-shelf-view-model, ytd-rich-section-renderer';
/** Elements inside a shelf that hold its title. */
export const TITLE_SELECTOR = '#title, h2, [role="heading"]';
