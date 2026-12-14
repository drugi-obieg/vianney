#!/usr/bin/env node
// Command-line tool for the translation of the extension (rules in extension/src/shared/i18n.js, checks in
// tools/i18n-lib.mjs).
//   node tools/i18n.mjs summary                 number of texts and completeness of each catalog
//   node tools/i18n.mjs check [code ...]        report the problems of the catalogs (exit 1 if there are any)
//   node tools/i18n.mjs todo <code> <file> [part ...]
//                                               write the texts <code> still lacks, with where they are used, as
//                                               JSON for a translator; each `part` is a word of a file path
//                                               (`breaktitles`, `rules/`) that limits the output to texts used there
//   node tools/i18n.mjs prune [code ...]        remove the entries whose texts no longer exist in the sources
//   node tools/i18n.mjs merge <code> <file>     read a JSON object {English: translation} (a plural is an object of
//                                               forms), check it and add it to the catalog of <code>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CODES, extractKeys, readCatalog, validateCatalog, catalogPath, catalogSource, untranslatedShare } from './i18n-lib.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const [cmd, code, file, ...parts] = process.argv.slice(2);
const { keys, dynamic, conflicts } = extractKeys(root);
const order = [...keys.keys()];
const need = (c) => { if (!CODES.includes(c)) { console.error(`unknown language "${c}"; one of ${CODES.join(' ')}`); process.exit(2); } };

if (dynamic.length || conflicts.length) {
  for (const d of dynamic) console.error(`dynamic ${d.call}() at ${path.relative(root, d.file)}:${d.line}: ${d.code}`);
  for (const c of conflicts) console.error(`conflict: ${c}`);
}

if (cmd === 'summary') {
  const kinds = {};
  for (const v of keys.values()) kinds[v.kind] = (kinds[v.kind] || 0) + 1;
  console.log(`${keys.size} texts`, JSON.stringify(kinds));
  for (const c of CODES) {
    const cat = readCatalog(root, c);
    const missing = order.filter((k) => !(k in cat)).length;
    console.log(`${c}: ${Object.keys(cat).length} entries, ${missing} missing, ${(untranslatedShare(cat, keys) * 100).toFixed(1)}% of the long texts left in English`);
  }
} else if (cmd === 'check') {
  let bad = 0;
  for (const c of code ? [code] : CODES) {
    need(c);
    if (!fs.existsSync(catalogPath(root, c))) { console.log(`${c}: no catalog`); bad++; continue; }
    const problems = validateCatalog(c, readCatalog(root, c), keys);
    console.log(`${c}: ${problems.length ? problems.length + ' problems' : 'fine'}`);
    for (const p of problems.slice(0, 40)) console.log(`   ${p}`);
    if (problems.length > 40) console.log(`   ... and ${problems.length - 40} more`);
    if (problems.length) bad++;
  }
  process.exit(bad || dynamic.length || conflicts.length ? 1 : 0);
} else if (cmd === 'todo') {
  need(code);
  const cat = readCatalog(root, code);
  const inPart = (k) => !parts.length || keys.get(k).files.some((f) => parts.some((p) => f.includes(p)));
  const todo = order.filter((k) => !(k in cat) && inPart(k)).map((k) => {
    const v = keys.get(k);
    const fake = v.files.some((f) => f.includes('breaktitles'));
    return { text: k, kind: v.kind, ...(v.kind === 'plural' ? { singular: v.one } : {}), ...(fake ? { role: k.length <= 12 ? 'caption on the thumbnail of the fake video: short, in capitals, at most 12 characters' : 'title of the fake video: at most 100 characters once {time} is filled in' } : {}), used: v.files.slice(0, 3) };
  });
  fs.writeFileSync(file, JSON.stringify(todo, null, 1));
  console.log(`${todo.length} texts written to ${file}`);
} else if (cmd === 'prune') {
  for (const c of (code ? [code, file, ...parts] : CODES).filter(Boolean)) {
    need(c);
    const cat = readCatalog(root, c);
    const keep = {};
    let gone = 0;
    for (const k of order) if (k in cat) keep[k] = cat[k];
    gone = Object.keys(cat).length - Object.keys(keep).length;
    if (gone) fs.writeFileSync(catalogPath(root, c), catalogSource(c, keep));
    console.log(`${c}: ${gone} removed, ${Object.keys(keep).length} left`);
  }
} else if (cmd === 'merge') {
  need(code);
  const incoming = JSON.parse(fs.readFileSync(file, 'utf8'));
  const cat = readCatalog(root, code);
  let added = 0;
  for (const [k, v] of Object.entries(incoming)) { if (!keys.has(k)) { console.error(`ignored (no such text): ${JSON.stringify(k)}`); continue; } cat[k] = v; added++; }
  const ordered = {};
  for (const k of order) if (k in cat) ordered[k] = cat[k];
  const problems = validateCatalog(code, ordered, new Map([...keys].filter(([k]) => k in ordered)));       // validates only the entries present; the rest is still to be translated
  for (const p of problems.slice(0, 60)) console.error(`   ${p}`);
  if (problems.length) { console.error(`${problems.length} problems: nothing written`); process.exit(1); }
  fs.mkdirSync(path.dirname(catalogPath(root, code)), { recursive: true });
  fs.writeFileSync(catalogPath(root, code), catalogSource(code, ordered));
  console.log(`${code}: ${added} merged, ${Object.keys(ordered).length} of ${keys.size} texts in the catalog`);
} else {
  console.error('usage: node tools/i18n.mjs summary | check [code] | prune [code ...] | todo <code> <file> [part ...] | merge <code> <file>');
  process.exit(2);
}
