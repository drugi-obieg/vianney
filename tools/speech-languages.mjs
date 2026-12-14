#!/usr/bin/env node
// The word lists of the "Swearing and cursing" rules for the languages other than English, and the sample sentences that test them.
//
//   node tools/speech-languages.mjs check <code> <file.json>   check one language's work (nothing is written): the entries parse, the weights are the tiers of the English lists, every sample
//                                                              sentence behaves (flagged samples reach the rule, spared ones do not), nothing in the other languages' samples or in the
//                                                              English spared titles is flagged by the new entries
//   node tools/speech-languages.mjs merge <code> <file.json>   the same check, then write: the entries as `b64:` lines in a block `# --- language: <code> ---` at the end of each word list
//                                                              (an earlier block of the same language is replaced), the samples as `b64:` strings in tests/fixtures/speech-samples.json
//   node tools/speech-languages.mjs show <code>                print one language's block and samples, decoded, to the terminal
//
// The file is JSON, in plain text, and it stays outside the repository (the scratch folder): the repository never holds these words in plain sight (tools/samples.mjs).
//   { "code": "de",
//     "lexicons": { "lords_name_strong": [[0.95, "herrgott nochmal"], ...], "lords_name_bare": [...], "oath_cues": [...], "blasphemy_terms": [...], "renunciation_cues": [...], "curses_imprecations": [...] },
//     "samples":  { "lords_name": { "flag": ["..."], "spare": ["..."] }, "oaths": {...}, "blasphemy": {...}, "renunciation": {...}, "curses_imprecations": {...} } }
// An entry is written the way the English lists write it (core/lexicon.js): words matched on tokens (accents are ignored, case too), a trailing * is a prefix, several words are consecutive
// tokens, /regex/ is tested on the normalised text (the way to match inside a run of Chinese or Japanese characters, which has no spaces).
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseRules, splitLine } from '../extension/src/core/rules.js';
import { parseLexicon } from '../extension/src/core/lexicon.js';
import { Engine } from '../extension/src/core/engine.js';
import { uncertainFloor } from '../extension/src/core/sensitivity.js';
import { readSample, writeSample, isStored } from '../extension/src/core/stored.js';
import { CODES } from './i18n-lib.mjs';

const root = new URL('../', import.meta.url);
const FIXTURE = 'tests/fixtures/speech-samples.json';
export const RULES = ['lords_name', 'oaths', 'blasphemy', 'renunciation', 'curses_imprecations'];
/** The word lists, and the weights each may use (the tiers of the English lists; 0.95 is "flag on the words alone", the lists of the other languages use it for what is never innocent). */
export const LISTS = {
  lords_name_strong: [0.95, 0.75, 0.5],
  lords_name_bare: [0.15],
  oath_cues: [0.95, 0.75, 0.5, 0.15],
  blasphemy_terms: [0.95, 0.75, 0.5],
  renunciation_cues: [0.95, 0.75, 0.5, 0.15],
  curses_imprecations: [0.95, 0.75, 0.5],
};
const RULE_OF_LIST = { lords_name_strong: 'lords_name', lords_name_bare: 'lords_name', oath_cues: 'oaths', blasphemy_terms: 'blasphemy', renunciation_cues: 'renunciation', curses_imprecations: 'curses_imprecations' };
export const marker = (code) => `# --- language: ${code} ---`;
const MARKER = /^# --- language: ([a-z]+) ---$/;

const read = (p) => readFileSync(new URL(p, root), 'utf8');

/** The text of a word list without the block of one language (and the text of that block). */
export function withoutBlock(text, code) {
  const lines = text.replace(/\s+$/, '').split('\n');
  const out = [];
  let skipping = false;
  for (const l of lines) {
    const m = l.match(MARKER);
    if (m) skipping = m[1] === code;
    if (!skipping) out.push(l);
  }
  return out.join('\n');
}

/** The entries of one language's block of a word list: the lines after its marker up to the next marker. */
export function blockOf(text, code) {
  const out = [];
  let inside = false;
  for (const l of text.split('\n')) {
    const m = l.match(MARKER);
    if (m) { inside = m[1] === code; continue; }
    if (inside && l.trim() && !l.trim().startsWith('#')) out.push(l.trim());
  }
  return out;
}

const fixture = () => (existsSync(new URL(FIXTURE, root)) ? JSON.parse(read(FIXTURE)) : {});
const decodeAll = (list) => (list || []).map((s) => readSample(s));

/** What the engine makes of one sentence for one rule: 'flagged' (the words alone reach the rule), 'band' (a word list cue, the model decides), 'none'. */
export function verdict(engine, rule, sentence) {
  const item = splitLine(sentence);
  const stage = engine.lexiconStage(rule, engine.textFor(item, 'feed-card'), item.channel);
  if (stage.pLex >= stage.flagAt - 1e-9) return 'flagged';
  if (stage.pLex >= uncertainFloor(stage.flagAt, rule.band === null ? undefined : rule.band) - 1e-9 && stage.pLex > 0) return 'band';
  return 'none';
}

/** The rules and the word lists as they are now, with the entries of `code` replaced by `entries` ({list: [[weight, text]]}). */
export function load(code, entries) {
  const { rules } = parseRules(['vianney.en.rules', 'vianney.media.en.rules'].map((f) => read(`extension/rules/${f}`)).join('\n\n'));
  const texts = {};
  const problems = [];
  const lexicons = {};
  for (const name of Object.keys(LISTS)) {
    let text = withoutBlock(read(`extension/lexicon/${name}.txt`), code);
    if (entries) {
      const lines = (entries[name] || []).map(([w, e]) => `${Number(w).toFixed(2)} | ${isStored(e) ? e : writeSample(e)}`);
      if (lines.length) text += `\n${marker(code)}\n${lines.join('\n')}\n`;
    }
    texts[name] = text;
    const lex = parseLexicon(text, name);
    for (const er of lex.errors) problems.push(`${name}: line ${er.line}: ${er.message}`);
    lexicons[name] = lex;
  }
  for (const f of ['coarse_words', 'insult_cues']) lexicons[f] = parseLexicon(read(`extension/lexicon/${f}.txt`), f);
  const byId = Object.fromEntries(rules.map((r) => [r.id, r]));
  const engines = Object.fromEntries(RULES.map((id) => [id, new Engine({ rules, lexicons, settings: { ruleEnabled: { [id]: true } }, backend: null })]));
  return { rules, byId, engines, texts, problems, lexicons };
}

/** All the checks on one language's work. Returns {problems, warnings, report}. */
export function checkWork(work) {
  const code = work.code;
  const problems = [];
  const warnings = [];
  const report = [];
  if (!CODES.includes(code) || code === 'en') problems.push(`"${code}" is not one of the 16 languages`);
  const L = work.lexicons || {};
  for (const name of Object.keys(L)) if (!(name in LISTS)) problems.push(`unknown word list "${name}"`);
  for (const [name, tiers] of Object.entries(LISTS)) {
    const list = L[name];
    if (!Array.isArray(list) || !list.length) { problems.push(`${name}: no entries`); continue; }
    const seen = new Set();
    for (const row of list) {
      if (!Array.isArray(row) || row.length !== 2) { problems.push(`${name}: an entry must be [weight, "text"]: ${JSON.stringify(row)}`); continue; }
      const [w, e] = row;
      if (!tiers.includes(Number(w))) problems.push(`${name}: weight ${w} is not one of ${tiers.join(', ')} ("${e}")`);
      if (typeof e !== 'string' || !e.trim()) { problems.push(`${name}: empty entry`); continue; }
      if (seen.has(e.trim().toLowerCase())) problems.push(`${name}: "${e}" twice`);
      seen.add(e.trim().toLowerCase());
      const words = e.trim().split(/\s+/);
      if (!e.trim().startsWith('/') && words.length === 1 && Number(w) > 0.15 && !e.includes('*') ) warnings.push(`${name}: the single word "${e}" at ${w}: only for a word that is never innocent`);
      if (!e.trim().startsWith('/') && words.length === 1 && e.includes('*') && Number(w) > 0.15) warnings.push(`${name}: the prefix "${e}" at ${w}: check what else starts that way`);
    }
    report.push(`${name}: ${list.length} entries`);
  }
  const S = work.samples || {};
  for (const id of RULES) {
    const s = S[id];
    if (!s || !Array.isArray(s.flag) || !Array.isArray(s.spare)) { problems.push(`samples.${id}: needs "flag" and "spare" lists`); continue; }
    if (s.flag.length < 4) problems.push(`samples.${id}: at least 4 sentences to flag (${s.flag.length})`);
    if (s.spare.length < 3) problems.push(`samples.${id}: at least 3 sentences to spare (${s.spare.length})`);
  }
  if (problems.length) return { problems, warnings, report };
  const entries = Object.fromEntries(Object.entries(L).map(([n, rows]) => [n, rows.map(([w, e]) => [w, e.trim()])]));
  const ctx = load(code, entries);
  problems.push(...ctx.problems);
  for (const id of RULES) {
    const rule = ctx.byId[id];
    const engine = ctx.engines[id];
    let words = 0;
    let band = 0;
    for (const sentence of S[id].flag) {
      const v = verdict(engine, rule, sentence);
      if (v === 'none') problems.push(`${id}: not flagged and no cue for the model: "${sentence}"`);
      else if (v === 'band') band++; else words++;
    }
    for (const sentence of S[id].spare) {
      const v = verdict(engine, rule, sentence);
      if (v === 'flagged') problems.push(`${id}: a sentence to spare is flagged by the words alone: "${sentence}"`);
    }
    report.push(`${id}: ${words} of ${S[id].flag.length} samples flagged by the words alone, ${band} handed to the model, ${S[id].spare.length} spared`);
  }
  // nothing the other languages spare, and nothing the English rules spare, may be flagged by the new entries
  const fx = fixture();
  for (const other of Object.keys(fx)) {
    if (other === code) continue;
    for (const id of RULES) for (const s of decodeAll(fx[other]?.[id]?.spare)) if (verdict(ctx.engines[id], ctx.byId[id], s) === 'flagged') problems.push(`${id}: a sentence that ${other} spares is flagged by the ${code} entries: "${s}"`);
  }
  for (const rule of ctx.rules.filter((r) => r.lexicon.length)) {
    for (const id of RULES) for (const s of rule.spared) if (verdict(ctx.engines[id], ctx.byId[id], s) === 'flagged') problems.push(`${id}: the title "${s}" (spared by ${rule.id}) is flagged by the ${code} entries`);
  }
  return { problems, warnings, report };
}

function writeBlocks(work) {
  const code = work.code;
  for (const name of Object.keys(LISTS)) {
    const file = new URL(`extension/lexicon/${name}.txt`, root);
    const rows = (work.lexicons[name] || []).map(([w, e]) => `${Number(w).toFixed(2)} | ${writeSample(e.trim())}`);
    const text = withoutBlock(readFileSync(file, 'utf8'), code);
    writeFileSync(file, `${text}\n${marker(code)}\n${rows.join('\n')}\n`);
  }
  const fx = fixture();
  fx[code] = Object.fromEntries(RULES.map((id) => [id, { flag: work.samples[id].flag.map((s) => writeSample(s)), spare: work.samples[id].spare.map((s) => writeSample(s)) }]));
  const sorted = Object.fromEntries(CODES.filter((c) => fx[c]).map((c) => [c, fx[c]]));
  mkdirSync(dirname(new URL(FIXTURE, root).pathname), { recursive: true });
  writeFileSync(new URL(FIXTURE, root), JSON.stringify(sorted, null, 1) + '\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [cmd, code, file] = process.argv.slice(2);
  if (cmd === 'show') {
    for (const name of Object.keys(LISTS)) {
      console.log(`== ${name}`);
      for (const l of blockOf(read(`extension/lexicon/${name}.txt`), code)) { const m = l.match(/^(\S+)\s*\|\s*(.*)$/); console.log(`${m[1]} | ${readSample(m[2])}`); }
    }
    const fx = fixture()[code] || {};
    for (const id of RULES) { console.log(`== samples ${id}`); for (const k of ['flag', 'spare']) for (const s of decodeAll(fx[id]?.[k])) console.log(`${k}: ${s}`); }
  } else if (cmd === 'check' || cmd === 'merge') {
    const work = JSON.parse(readFileSync(file, 'utf8'));
    if (work.code !== code) { console.error(`the file is for "${work.code}", not "${code}"`); process.exit(1); }
    const { problems, warnings, report } = checkWork(work);
    for (const r of report) console.log(r);
    for (const w of warnings) console.log(`warning: ${w}`);
    for (const p of problems) console.log(`PROBLEM: ${p}`);
    if (problems.length) { console.log(`${problems.length} problem(s): nothing written`); process.exit(1); }
    if (cmd === 'merge') { writeBlocks(work); console.log(`written: the ${code} blocks of the word lists and ${FIXTURE}`); } else console.log('fine (nothing written: use merge)');
  } else {
    console.error('usage: node tools/speech-languages.mjs check|merge <code> <file.json>   |   show <code>');
    process.exit(1);
  }
}
