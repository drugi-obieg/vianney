// The texts of the website in each language: _data/i18n/<language>.json, shaped like en.json (the English one is the original). This checks a catalog against it.
import { existsSync, readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
export const SITE_CODES = ['de', 'fr', 'pl', 'br', 'es', 'it', 'ru', 'tr', 'el', 'ar', 'tl', 'zh', 'ko', 'ja', 'ro', 'pt'];
export const catalogUrl = (code) => new URL(`_data/i18n/${code}.json`, root);
export const readSiteCatalog = (code) => (existsSync(catalogUrl(code)) ? JSON.parse(readFileSync(catalogUrl(code), 'utf8')) : null);

/** every text of a catalog by its path: {"install.step1": "...", ...} */
export function flatten(obj, prefix = '', out = {}) {
  for (const [k, v] of Object.entries(obj)) {
    if (v && typeof v === 'object') flatten(v, `${prefix}${k}.`, out);
    else out[`${prefix}${k}`] = v;
  }
  return out;
}

const placeholders = (s) => [...String(s).matchAll(/\{[a-z_]+\}/g)].map((m) => m[0]).sort();
const tags = (s) => [...String(s).matchAll(/<\/?[a-z][^>]*>/gi)].map((m) => m[0]).sort();

/** The problems of a catalog against the English one: [] when it is right. */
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
    // tags with their attributes stay exactly as they are (an address, a data-copy, a placeholder): only the words between them are translated
    if (tags(english).join('\n') !== tags(text).join('\n')) problems.push(`${k}: the HTML tags differ from the English ones`);
    if (code !== 'en' && text === english && english.length > 25 && !/^(https?:|chrome|brave)/.test(english)) problems.push(`${k}: the same as English (a long text is translated)`);
  }
  return problems;
}

/** how many of the texts are still the English ones */
export function untranslated(cat, en = readSiteCatalog('en')) {
  const a = flatten(en);
  const b = flatten(cat);
  return Object.keys(a).filter((k) => b[k] === a[k]);
}
