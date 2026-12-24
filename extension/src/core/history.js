// Browsing-history report: judges each page by its title and address with the rules for list titles, and grades the result.
// Pure functions only; src/history/report.js reads the history and draws the report.
//
// Word lists alone decide (Engine.evaluateQuick): a history has thousands of pages, too many to ask a model about each.

import { listVerdict, videoIdFrom } from './lists.js';

// Letter grades: the share of flagged pages must stay below the limit; anything above the last limit is LOWEST.
// Chosen, not measured.
export const GRADES = Object.freeze([['A', 0.01], ['B', 0.03], ['C', 0.06], ['D', 0.12], ['E', 0.25]]);
export const LOWEST = 'F';
/** Below this number of pages one page would move the grade by several letters, so none is given. */
export const MIN_PAGES = 20;

/** Letter for `flagged` of `total` pages, or null when there are too few pages. */
export function gradeOf(flagged, total) {
  if (total < MIN_PAGES) return null;
  const hit = GRADES.find(([, limit]) => flagged / total < limit);
  return hit ? hit[0] : LOWEST;
}

const YOUTUBE = /^(?:(?:www|m|music)\.)?youtube\.com$|^youtu\.be$/;
const SEARCH_PARAMS = ['q', 'query', 'search_query', 'search', 'p'];

/** Video id of a YouTube address, or ''. */
export function youtubeId(url) {
  return YOUTUBE.test(url.hostname) ? videoIdFrom(url.href) || '' : '';
}

/** A page title without the counter of unread messages and the name YouTube. */
export const cleanTitle = (title, youtube) => {
  const text = String(title || '').trim().replace(/^\(\d+\+?\)\s+/, '');     // "(3) Title"
  return youtube ? text.replace(/(?:^|\s+-\s+)YouTube$/, '') : text;
};

const decode = (s) => { try { return decodeURIComponent(s); } catch (e) { return s; } };

/**
 * Words of one path segment ("best-casino-bonus" gives "best casino bonus"). An identifier has no words: its letters are
 * random and could spell a listed one. A segment that mixes digits with inner capitals ("1aSs-Qx9") is dropped whole;
 * otherwise only the pieces with digits next to letters ("3f2a9b1c") are.
 */
function segmentWords(segment) {
  const text = decode(segment).replace(/\.(?:html?|php|aspx?|pdf)$/i, '');
  if (/\d/.test(text) && /\p{Ll}\p{Lu}/u.test(text)) return '';
  return text.split(/[-_+.,:;~\s]+/).filter((w) => w && !(/\d/.test(w) && /\p{L}/u.test(w))).join(' ');
}

/** Words of an address: its path and, on a search page, what was searched for. Other parameters are ignored. */
export function addressWords(url) {
  const parts = url.pathname.split('/').map(segmentWords);
  for (const name of SEARCH_PARAMS) {
    const v = url.searchParams.get(name);
    if (v && !/^https?:/i.test(v) && !/^\d+$/.test(v)) parts.push(v);
  }
  return parts.filter(Boolean).join(' / ');
}

/** Words of a host name without "www" and the ending: "www.some-site.com" gives "some site". */
const hostWords = (host) => host.split('.').slice(0, -1).filter((l) => !/^(?:www\d*|m)$/.test(l)).join(' ').replace(/-/g, ' ');

/** Name of the site at the end of a title ("Article | Site"), or ''. */
function siteName(title) {
  const m = /\s(?:[|·–—-]|::)\s([^|·–—]{2,50})$/.exec(title);
  return m ? m[1].trim() : '';
}

/**
 * Turns a history entry ({url, title, lastVisitTime}) into a page to judge, or null when it is not a web page.
 * Entries with the same `key` are the same page: the same address up to its parameters, with the same title.
 */
export function pageFrom(entry) {
  let url;
  try { url = new URL(entry.url); } catch (e) { return null; }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const youtube = YOUTUBE.test(url.hostname);
  let title = cleanTitle(entry.title, youtube);
  if (/^https?:\/\//i.test(title)) title = '';                                       // a page without a title may carry its address
  const id = youtubeId(url);
  return {
    key: [url.host, url.pathname, id, title].join('|'),
    host: url.hostname.replace(/^www\./, ''),
    title,
    address: addressWords(url),
    site: [youtube ? '' : siteName(title), hostWords(url.hostname)].filter(Boolean).join(' '),
    id,
    t: entry.lastVisitTime || 0,
  };
}

/** Pages of a list of history entries, each once (its latest visit), newest first. */
export function pagesFrom(entries) {
  const pages = new Map();
  for (const entry of entries) {
    const page = pageFrom(entry);
    if (!page) continue;
    const have = pages.get(page.key);
    if (!have || have.t < page.t) pages.set(page.key, page);
  }
  return [...pages.values()].sort((a, b) => b.t - a.t);
}

/**
 * Judges a page. Title and address are judged apart, so that no phrase is matched across them. The site is given as the
 * channel, so a rule that spares Catholic channels spares Catholic sites.
 * @returns {{list: boolean, rules: {id: string, where: 'title'|'address', hits: string[]}[]}|null} null: not flagged
 */
export function judgePage(engine, page, lists) {
  const listed = page.id ? listVerdict(lists, { id: page.id }) : null;
  if (listed === 'allow') return null;
  const rules = new Map();
  for (const where of ['title', 'address']) {
    if (!page[where] && where === 'address') continue;
    for (const r of engine.evaluateQuick({ title: page[where], channel: page.site }, 'feed-card').flagged) {
      if (!rules.has(r.ruleId)) rules.set(r.ruleId, { id: r.ruleId, where, hits: r.hits.map((h) => h.text) });
    }
  }
  if (!rules.size && listed !== 'deny') return null;
  return { list: listed === 'deny', rules: [...rules.values()] };
}

const ranked = (counts) => [...counts].map(([id, n]) => ({ id, n })).sort((a, b) => b.n - a.n || (a.id < b.id ? -1 : 1));

/** Totals of a report. `flagged` holds the flagged pages, each with its `verdict` (judgePage). */
export function summarize(flagged, total) {
  const rules = new Map();
  const sites = new Map();
  for (const page of flagged) {
    for (const r of page.verdict.rules) rules.set(r.id, (rules.get(r.id) || 0) + 1);
    sites.set(page.host, (sites.get(page.host) || 0) + 1);
  }
  return { total, flagged: flagged.length, share: total ? flagged.length / total : 0, grade: gradeOf(flagged.length, total), rules: ranked(rules), sites: ranked(sites) };
}
