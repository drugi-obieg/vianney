// The list of filters for other websites, written like the lists of uBlock Origin. Pure functions.
//
//   ! a comment
//   @@||example.com^           the website (with its subdomains) is not checked
//   example.com#?#.post        every part that matches is checked as one piece, like a video or a comment on YouTube
//   example.com##.post         every part that matches is always hidden (the meaning it has in uBlock Origin)
//   example.com#@#.sidebar     every part that matches is left alone
//
// Before the mark stand no website (the line holds everywhere) or several, with commas: "a.com,b.com,~shop.b.com" leaves
// shop.b.com out, "google.*" means google with any ending. After it stands a CSS selector.
// The extension's own list is rules/websites.txt; the user's is the setting sites.filters.

const KIND = { '#?#': 'check', '##': 'hide', '#@#': 'skip' };
const MARK = { check: '#?#', hide: '##', skip: '#@#' };
const HOST = /^[a-z0-9.-]+$/;

const cleanHost = (s) => s.trim().toLowerCase().replace(/^www\./, '');

function readDomains(text) {
  const domains = [];
  for (const part of text.split(',')) {
    const not = part.trim().startsWith('~');
    const host = cleanHost(part.trim().replace(/^~/, ''));
    if (!host || !HOST.test(host.replace(/\.\*$/, ''))) return null;
    domains.push({ host, not });
  }
  return domains;
}

const parsed = new Map();             // the last lists that were read: a page asks often

/** @returns {{entries: {kind: string, domains: {host: string, not: boolean}[], selector?: string}[], errors: {line: number, text: string}[]}} */
export function parseFilters(text) {
  const source = String(text || '');
  if (parsed.has(source)) return parsed.get(source);
  const entries = [];
  const errors = [];
  source.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith('!') || /^\[.*\]$/.test(line)) return;
    const off = /^@@\|\|([^\s^/$]+)\^?(?:\$[\w,~=-]*)?$/.exec(line);
    const part = /^([^#\s]*)(#@#|#\?#|##)\s*(\S.*)$/.exec(line);
    const domains = off ? readDomains(off[1]) : part && (part[1] ? readDomains(part[1]) : []);
    if (!domains || (part && /^\+js\(/.test(part[3]))) errors.push({ line: i + 1, text: line });
    else if (off) entries.push({ kind: 'off', domains });
    else entries.push({ kind: KIND[part[2]], domains, selector: part[3] });
  });
  const result = { entries, errors };
  if (parsed.size > 6) parsed.clear();
  parsed.set(source, result);
  return result;
}

const ENDING = /^[a-z]{2,}(?:\.[a-z]{2})?$/;

/** Whether a listed name ("example.com", "google.*") covers a host. */
export function covers(listed, host) {
  if (!listed.endsWith('.*')) return host === listed || host.endsWith(`.${listed}`);
  const name = listed.slice(0, -1);                                   // "google."
  const at = host.startsWith(name) ? 0 : host.lastIndexOf(`.${name}`) + 1;
  return (at > 0 || host.startsWith(name)) && ENDING.test(host.slice(at + name.length));
}

function applies(domains, host) {
  if (domains.some((d) => d.not && covers(d.host, host))) return false;
  const wanted = domains.filter((d) => !d.not);
  return !wanted.length || wanted.some((d) => covers(d.host, host));
}

/**
 * What the lists say about a host. A selector in a "left alone" line cancels the same selector in the other lines.
 * @param {string[]} lists texts, the extension's own first
 * @returns {{off: boolean, check: string[], hide: string[], skip: string[], named: boolean}} named: a "check" line names this website
 */
export function filtersFor(lists, host) {
  const h = cleanHost(host || '');
  const out = { off: false, check: [], hide: [], skip: [], named: false };
  for (const list of lists) for (const e of parseFilters(list).entries) {
    if (!applies(e.domains, h)) continue;
    if (e.kind === 'off') { out.off = true; continue; }
    if (!out[e.kind].includes(e.selector)) out[e.kind].push(e.selector);
    if (e.kind === 'check' && e.domains.some((d) => !d.not)) out.named = true;
  }
  for (const kind of ['check', 'hide']) out[kind] = out[kind].filter((s) => !out.skip.includes(s));
  return out;
}

/** The hosts that a list switches off. */
export const hostsOff = (text) => parseFilters(text).entries.filter((e) => e.kind === 'off').flatMap((e) => e.domains.filter((d) => !d.not).map((d) => d.host));

function withLine(text, line) {
  const before = String(text || '').trimEnd();
  if (before.split('\n').some((l) => l.trim() === line)) return before;
  return before ? `${before}\n${line}` : line;
}

/** The list with a website switched on or off. Switching on removes every line that switches it or a domain above it off. */
export function setHost(text, host, on) {
  const h = cleanHost(host || '');
  if (!h) return text;
  if (!on) return hostsOff(text).some((o) => covers(o, h)) ? text : withLine(text, `@@||${h}^`);
  return String(text || '').split('\n').filter((l) => !hostsOff(l).some((o) => covers(o, h))).join('\n');
}

/** The list with one more line: the parts of a website that match the selector are checked, hidden or left alone. */
export const partLine = (host, kind, selector) => `${cleanHost(host)}${MARK[kind]}${selector}`;
export const addPart = (text, host, kind, selector) => withLine(text, partLine(host, kind, selector));

/** The list without a line. */
export const removeLine = (text, line) => String(text || '').split('\n').filter((l) => l.trim() !== line).join('\n');
