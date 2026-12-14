// Checks the website's translation catalogs (_data/i18n/<language>.json) against en.json, the English original.
// Each catalog has the same shape as en.json.
import { existsSync, readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
export const SITE_CODES = ['de', 'fr', 'pl', 'br', 'es', 'it', 'ru', 'tr', 'el', 'ar', 'tl', 'zh', 'ko', 'ja', 'ro', 'pt'];
export const catalogUrl = (code) => new URL(`_data/i18n/${code}.json`, root);
export const readSiteCatalog = (code) => (existsSync(catalogUrl(code)) ? JSON.parse(readFileSync(catalogUrl(code), 'utf8')) : null);

/** Every text of a catalog keyed by its path: {"install.step1": "...", ...}. */
export function flatten(obj, prefix = '', out = {}) {
  for (const [k, v] of Object.entries(obj)) {
    if (v && typeof v === 'object') flatten(v, `${prefix}${k}.`, out);
    else out[`${prefix}${k}`] = v;
  }
  return out;
}

const placeholders = (s) => [...String(s).matchAll(/\{[a-z_]+\}/g)].map((m) => m[0]).sort();
const tags = (s) => [...String(s).matchAll(/<\/?[a-z][^>]*>/gi)].map((m) => m[0]).sort();

/** Problems of a catalog compared with the English one; an empty array means the catalog is valid. */
export function validateSiteCatalog(code, cat, en = readSiteCatalog('en')) {
  const problems = [];
  if (!cat) return [`no file _data/i18n/${code}.json`];
  const a = flatten(en);
  const b = flatten(cat);
  for (const k of Object.keys(a)) if (!(k in b)) problems.push(`missing: ${k}`);
  for (const k of Object.keys(b)) if (!(k in a)) problems.push(`not in the English catalog: ${k}`);
  for (const [k, english] of Object.entries(a)) {
    const text = b[k];
    if (typeof text !== 'string') continue;
    if (!text.trim()) { problems.push(`${k}: empty`); continue; }
    if (text !== text.trim()) problems.push(`${k}: space at the start or the end`);
    if (placeholders(english).join() !== placeholders(text).join()) problems.push(`${k}: placeholders ${placeholders(english).join(' ') || '(none)'} in English, ${placeholders(text).join(' ') || '(none)'} here`);
    // HTML tags keep their attributes unchanged (address, data-copy, placeholder); only the text between tags is translated
    if (tags(english).join('\n') !== tags(text).join('\n')) problems.push(`${k}: the HTML tags differ from the English ones`);
    if (code !== 'en' && text === english && english.length > 25 && !/^(https?:|chrome|brave)/.test(english)) problems.push(`${k}: the same as English (a long text is translated)`);
  }
  return problems;
}

/** Paths of the texts that are identical to the English ones. */
export function untranslated(cat, en = readSiteCatalog('en')) {
  const a = flatten(en);
  const b = flatten(cat);
  return Object.keys(a).filter((k) => b[k] === a[k]);
}
