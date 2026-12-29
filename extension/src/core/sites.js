// Other websites: which ones are checked, by which rules, and which scripts the browser is told to run there.
// Pure functions; the service worker registers the scripts, content/site.js does the checking.

import { covers, hostsOff, setHost } from './sitefilters.js';

/** Everywhere but YouTube, which has scripts of its own in the manifest, and the extension's site. */
export const ALL_SITES = Object.freeze(['http://*/*', 'https://*/*']);
export const EXCLUDED = Object.freeze(['https://www.youtube.com/*', 'https://m.youtube.com/*', '*://vianney.cc/*', '*://*.vianney.cc/*']);
// A YouTube video embedded in another website. The scripts of the manifest run only in YouTube's own pages.
export const EMBEDDED = Object.freeze(['https://www.youtube.com/embed/*']);
export const SITES_PERMISSION = Object.freeze({ origins: ALL_SITES });

// Rules that hold for any website: speech (God's name, oaths, blasphemy, curses, coarse words) and purity. The others
// judge what a video is about (gambling, sects, forbidden books, gossip) and would cover half of an encyclopedia.
const GROUPS = ['speech', 'purity', 'pictures'];
const ALSO = ['mockery_of_faith'];
export const siteRules = (rules) => rules.filter((r) => GROUPS.includes(r.group) || ALSO.includes(r.id));

/** Host name as it is stored and compared: lower case, without "www.". Accepts an address too. Returns '' for nonsense. */
export function hostOf(text) {
  const s = String(text || '').trim().toLowerCase();
  if (!s) return '';
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//.test(s) ? s : `https://${s}`);
    return /^https?:$/.test(u.protocol) ? u.hostname.replace(/^www\./, '') : '';
  } catch (e) { return ''; }
}

// Second-level endings under a country, such as "co.uk" or "com.br". Not a complete list; a site that it misses is only grouped too widely.
const SECOND = /^(?:com?|org|net|gov|gob|gouv|edu|ac|or|ne|go|nom)$/;

/** The website a host belongs to: "en.wikipedia.org" is "wikipedia.org", "news.bbc.co.uk" is "bbc.co.uk". */
export function siteOf(host) {
  const h = hostOf(host);
  const labels = h.split('.');
  if (labels.length < 3 || /^[\d.]+$|[:[]/.test(h)) return h;
  const last = labels.length - 1;
  return labels.slice(labels[last].length === 2 && SECOND.test(labels[last - 1]) ? -3 : -2).join('.');
}

/** The website a row of the activity log is about, or '' for a row about YouTube. */
export const websiteOf = (e) => (e.surface === 'site' || (e.surface === 'video' && !/^[\w-]{11}$/.test(e.id || '')) ? hostOf(e.channel) : '');

/** Whether a website is checked: the feature is on and the user's list (core/sitefilters.js) does not switch it off. */
export function siteOn(settings, host) {
  const h = hostOf(host);
  return !!(settings.enabled && settings.sites.enabled && h) && !hostsOff(settings.sites.filters).some((o) => covers(o, h));
}

/** The settings with one website switched on or off. */
export function setSite(sites, host, on) {
  return { ...sites, filters: setHost(sites.filters, hostOf(host), on) };
}

/** The scripts to register for the current settings; an empty list when no website is to be checked. */
export function scriptsFor(settings) {
  if (!settings.enabled || !settings.sites.enabled) return [];
  const excludeMatches = [...EXCLUDED, ...hostsOff(settings.sites.filters).filter((h) => /^[a-z0-9.-]+$/.test(h)).flatMap((h) => [`*://${h}/*`, `*://*.${h}/*`])];
  const places = [['sites', { matches: [...ALL_SITES], excludeMatches }], ['embedded', { matches: [...EMBEDDED] }]];
  const videos = settings.sites.videos && settings.media.enabled;
  return places.flatMap(([id, where]) => {
    const common = { ...where, allFrames: true, runAt: 'document_start', persistAcrossSessions: true };
    const checks = { id, js: ['src/content/site-early.js', 'src/content/site.bundle.js'], css: ['src/content/site.css', 'src/content/video-hold.css'], ...common };
    return videos ? [checks, { id: `${id}-ahead`, js: ['src/content/ahead-main.js', ...(id === 'embedded' ? ['src/content/players-main.js'] : [])], world: 'MAIN', ...common }] : [checks];
  });
}
