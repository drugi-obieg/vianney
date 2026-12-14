// The tools of the translation of the extension (see extension/src/shared/i18n.js for how a text is written and looked up).
//   extractKeys(root)     every text that has to be translated, found in the sources: t('...'), tn('...', '...', n), N_('...'), data-i18n in the HTML, the rule files
//   validateCatalog(...)  what a catalog (src/i18n/<code>.js) has to satisfy: all keys, no stale ones, the same {names} and the same tags, the plural forms of its language
//   readCatalog / catalogSource   the file format: `export default {...}` where the object is JSON, so that a person and a program can both write it
import fs from 'node:fs';
import path from 'node:path';

export const CODES = ['de', 'fr', 'pl', 'br', 'es', 'it', 'ru', 'tr', 'el', 'ar', 'tl', 'zh', 'ko', 'ja', 'ro', 'pt'];   // English is the key, it has no catalog
export const TAGS = { de: 'de', en: 'en', fr: 'fr', pl: 'pl', br: 'pt-BR', es: 'es', it: 'it', ru: 'ru', tr: 'tr', el: 'el', ar: 'ar', tl: 'tl', zh: 'zh-Hans', ko: 'ko', ja: 'ja', ro: 'ro', pt: 'pt-PT' };

const SKIP_DIRS = new Set(['vendor', 'i18n', 'fonts', 'icons', 'node_modules']);
const collapse = (s) => s.replace(/\s+/g, ' ').trim();

function* walk(dir, ext) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) yield* walk(path.join(dir, e.name), ext); continue; }
    if (ext.some((x) => e.name.endsWith(x))) yield path.join(dir, e.name);
  }
}

// ---------------------------------------------------------------- JavaScript: t('...'), tn('...', '...', n), N_('...')

/** Read a string literal that starts at src[i] (a quote). Returns { text, end } (end: the index after the closing quote), or null (not a plain literal). */
export function readLiteral(src, i) {
  const q = src[i];
  if (q !== "'" && q !== '"' && q !== '`') return null;
  let out = '';
  for (let j = i + 1; j < src.length; j++) {
    const c = src[j];
    if (c === '\\') {
      const n = src[j + 1];
      const map = { n: '\n', t: '\t', r: '\r', '\\': '\\', "'": "'", '"': '"', '`': '`', '$': '$', '0': '\0' };
      if (n === 'u') { const m = /^\\u([0-9a-fA-F]{4})/.exec(src.slice(j, j + 6)); if (!m) return null; out += String.fromCharCode(parseInt(m[1], 16)); j += 5; continue; }
      if (n === 'x') { const m = /^\\x([0-9a-fA-F]{2})/.exec(src.slice(j, j + 4)); if (!m) return null; out += String.fromCharCode(parseInt(m[1], 16)); j += 3; continue; }
      if (n === '\n') { j += 1; continue; }
      out += n in map ? map[n] : n; j += 1; continue;
    }
    if (c === q) return { text: out, end: j + 1 };
    if (q === '`' && c === '$' && src[j + 1] === '{') return null;       // a template with a hole is not a text
    if (q !== '`' && c === '\n') return null;
    out += c;
  }
  return null;
}

const skipSpace = (src, i) => { while (i < src.length && /\s/.test(src[i])) i++; return i; };

/**
 * The texts of one JavaScript source. A call whose first argument is not a literal is reported in `dynamic` (it cannot be found by a tool); a line that has `i18n-dynamic`
 * (a comment) is let through: the text is then marked somewhere else with N_().
 */
export function scanJs(src, file = '') {
  const found = [];
  const dynamic = [];
  const re = /(?<![\w$.])(tn|t|N_)\(/g;
  let m;
  while ((m = re.exec(src))) {
    const lineStart = src.lastIndexOf('\n', m.index) + 1;
    const lineEnd = src.indexOf('\n', m.index) === -1 ? src.length : src.indexOf('\n', m.index);
    const before = src.slice(lineStart, m.index);
    if (/^\s*(\/\/|\*|\/\*)/.test(before)) continue;                        // in a comment
    if (/\/\/[^'"`]*$/.test(before)) continue;                              // after a // on the same line (a quote before it would be a URL in a string)
    const line = src.slice(lineStart, lineEnd);
    const lineNo = src.slice(0, m.index).split('\n').length;
    const kind = m[1];
    let i = skipSpace(src, m.index + m[0].length);
    const first = readLiteral(src, i);
    const ends = (lit) => lit && /^[,)]/.test(src.slice(skipSpace(src, lit.end)));      // 'a' + 'b' is not one text
    if (!ends(first)) { if (!/i18n-dynamic/.test(line)) dynamic.push({ file, line: lineNo, call: kind, code: line.trim().slice(0, 120) }); continue; }
    if (kind === 'tn') {
      i = skipSpace(src, first.end);
      if (src[i] !== ',') { dynamic.push({ file, line: lineNo, call: kind, code: line.trim().slice(0, 120) }); continue; }
      i = skipSpace(src, i + 1);
      const second = readLiteral(src, i);
      if (!ends(second)) { dynamic.push({ file, line: lineNo, call: kind, code: line.trim().slice(0, 120) }); continue; }
      found.push({ key: second.text, one: first.text, kind: 'plural', file, line: lineNo });
    } else {
      found.push({ key: first.text, kind: 'text', file, line: lineNo });
    }
  }
  return { found, dynamic };
}

// ---------------------------------------------------------------- HTML: data-i18n and data-i18n-attr

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);

/** The texts of one HTML source: the inner HTML (white space collapsed) of every element with data-i18n, and the attributes named by data-i18n-attr. */
export function scanHtml(src, file = '') {
  const found = [];
  const tagRe = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][\w-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
  const stack = [];
  let m;
  let rawUntil = null;
  while ((m = tagRe.exec(src))) {
    if (m[0].startsWith('<!--')) continue;
    const closing = m[1] === '/';
    const name = m[2].toLowerCase();
    if (rawUntil) { if (closing && name === rawUntil) rawUntil = null; continue; }
    if (!closing && (name === 'script' || name === 'style') && !/\/\s*$/.test(m[3])) { rawUntil = name; stack.push({ name, mark: false }); continue; }
    const attrs = m[3];
    if (!closing) {
      const attr = (n) => { const r = new RegExp(`(?:^|\\s)${n}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(attrs); return r ? (r[1] ?? r[2]) : null; };
      const lineNo = src.slice(0, m.index).split('\n').length;
      const names = attr('data-i18n-attr');
      if (names) for (const n of names.split(/\s+/).filter(Boolean)) { const v = attr(n); if (v) found.push({ key: decodeEntities(v), kind: 'text', file, line: lineNo }); }
      if (/(?:^|\s)data-i18n(?=[\s=/>]|$)/.test(attrs) && !VOID.has(name)) stack.push({ name, mark: true, start: m.index + m[0].length, line: lineNo });
      else if (!VOID.has(name) && !/\/\s*$/.test(attrs)) stack.push({ name, mark: false });
    } else {
      // pop to the matching open tag
      let k = stack.length - 1;
      while (k >= 0 && stack[k].name !== name) k--;
      if (k < 0) continue;
      const top = stack[k];
      stack.length = k;
      if (top.mark) { const inner = collapse(src.slice(top.start, m.index)); if (inner) found.push({ key: inner, kind: inner.includes('<') ? 'html' : 'text', file, line: top.line }); }
    }
  }
  return { found, dynamic: [] };
}

function decodeEntities(s) { return s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'"); }

// ---------------------------------------------------------------- the rule files: title, name, plain of every rule

/** The texts of the rule files (extension/rules/*.rules) that a person reads: the title, the short name and the plain sentence of each rule. */
export function scanRules(src, file = '') {
  const found = [];
  const lines = src.split('\n');
  lines.forEach((l, idx) => {
    const m = /^  (title|name|plain):\s*(.+?)\s*$/.exec(l);
    if (m) found.push({ key: m[2], kind: 'text', file, line: idx + 1 });
  });
  return { found, dynamic: [] };
}

/**
 * Every text to translate, for the extension in `root`.
 * @returns {{ keys: Map<string, {kind: string, one?: string, files: string[]}>, dynamic: object[], conflicts: string[] }}
 */
export function extractKeys(root) {
  const ext = path.join(root, 'extension');
  const keys = new Map();
  const dynamic = [];
  const conflicts = [];
  const add = (f) => {
    const have = keys.get(f.key);
    const where = `${path.relative(root, f.file)}:${f.line}`;
    if (!have) { keys.set(f.key, { kind: f.kind, ...(f.one ? { one: f.one } : {}), files: [where] }); return; }
    if (!have.files.includes(where)) have.files.push(where);
    if (f.kind === 'plural' && have.kind !== 'plural') { have.kind = 'plural'; have.one = f.one; }
    else if (f.kind === 'plural' && have.one !== f.one) conflicts.push(`"${f.key}" is the plural of "${have.one}" and of "${f.one}"`);
    else if (f.kind === 'html' && have.kind === 'text') have.kind = 'html';
  };
  const files = [];
  for (const f of walk(path.join(ext, 'src'), ['.js', '.html'])) files.push(f);
  for (const f of files.sort()) {
    if (f.endsWith(path.join('shared', 'i18n.js'))) continue;
    const src = fs.readFileSync(f, 'utf8');
    const r = f.endsWith('.html') ? scanHtml(src, f) : scanJs(src, f);
    r.found.forEach(add);
    dynamic.push(...r.dynamic);
  }
  const rulesDir = path.join(ext, 'rules');
  if (fs.existsSync(rulesDir)) for (const f of fs.readdirSync(rulesDir).filter((n) => n.endsWith('.rules')).sort()) scanRules(fs.readFileSync(path.join(rulesDir, f), 'utf8'), path.join(rulesDir, f)).found.forEach(add);
  return { keys, dynamic, conflicts };
}

// ---------------------------------------------------------------- catalogs

export const catalogPath = (root, code) => path.join(root, 'extension', 'src', 'i18n', `${code}.js`);

/** Read the catalog of a language: the object after `export default`. {} when there is no file. */
export function readCatalog(root, code) {
  const p = catalogPath(root, code);
  if (!fs.existsSync(p)) return {};
  return parseCatalogSource(fs.readFileSync(p, 'utf8'));
}

export function parseCatalogSource(src) {
  const m = /^[\s\S]*?export default (\{[\s\S]*\});?\s*$/.exec(src);
  if (!m) throw new Error('not a catalog: no "export default {...}"');
  return JSON.parse(m[1]);
}

/** The text of a catalog file: a short header, and the object as JSON with the keys in the given order (one entry a line, so that a diff shows what changed). */
export function catalogSource(code, entries) {
  const lines = Object.entries(entries).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)}`);
  return `// ${code}: the wording of this language for each English text of the extension (see src/shared/i18n.js; tools/i18n.mjs checks and writes this file).\nexport default {\n${lines.join(',\n')}\n};\n`;
}

const names = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
const tagList = (s) => [...String(s).matchAll(/<\/?[a-zA-Z][^>]*>/g)].map((m) => m[0].replace(/\s+/g, ' ')).join('');

/**
 * What is wrong with a catalog (an array of strings; empty when it is fine).
 * @param {string} code
 * @param {Record<string, any>} catalog
 * @param {Map<string, {kind: string}>} keys from extractKeys
 * @param {{allowMissing?: boolean}} [options] allowMissing: a catalog that is still being written may lack texts (what is there is checked all the same)
 */
export function validateCatalog(code, catalog, keys, { allowMissing = false } = {}) {
  const problems = [];
  const categories = new Intl.PluralRules(TAGS[code] || code).resolvedOptions().pluralCategories;
  if (!allowMissing) for (const key of keys.keys()) if (!(key in catalog)) problems.push(`missing: ${JSON.stringify(key)}`);
  for (const key of Object.keys(catalog)) if (!keys.has(key)) problems.push(`stale (no such text any more): ${JSON.stringify(key)}`);
  for (const [key, info] of keys) {
    if (!(key in catalog)) continue;
    const v = catalog[key];
    const where = JSON.stringify(key);
    const check = (text, label) => {
      if (typeof text !== 'string' || text.trim() === '') { problems.push(`empty${label}: ${where}`); return; }
      if (text !== text.trim()) problems.push(`space at an end${label}: ${where}`);
      const want = names(key);
      const got = names(text);
      if (info.kind === 'plural' && label) { for (const n of got) if (!want.includes(n)) problems.push(`unknown {${n}}${label}: ${where}`); }
      else if (want.join() !== got.join()) problems.push(`{names} differ${label}: ${where} has [${want}] but the translation has [${got}]`);
      if (tagList(key) !== tagList(text)) problems.push(`tags differ${label}: ${where}`);
    };
    if (info.kind === 'plural') {
      if (typeof v === 'string') { if (categories.length > 1 && categories.join() !== 'other') problems.push(`needs the plural forms (${categories.join(', ')}): ${where}`); check(v, ''); continue; }
      if (!v || typeof v !== 'object') { problems.push(`not an object of plural forms: ${where}`); continue; }
      for (const c of categories) if (!(c in v)) problems.push(`form "${c}" missing: ${where}`);
      for (const c of Object.keys(v)) { if (!categories.includes(c)) problems.push(`form "${c}" does not exist in ${code}: ${where}`); else check(v[c], ` (${c})`); }
    } else {
      if (typeof v !== 'string') { problems.push(`not a string: ${where}`); continue; }
      check(v, '');
    }
  }
  return problems;
}

/** How many of the texts were left as they are in English (a catalog that did not translate shows here). Short ones (names, "OK") do not count. */
export function untranslatedShare(catalog, keys) {
  let long = 0;
  let same = 0;
  for (const [key, info] of keys) {
    if (key.length < 12 || info.kind === 'plural') continue;
    long++;
    if (catalog[key] === key) same++;
  }
  return long ? same / long : 0;
}
