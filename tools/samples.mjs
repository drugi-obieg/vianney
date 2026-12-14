// The example and spared lines of the rule files, and the entries of the word lists, are stored as `b64:<base64>` (core/stored.js), so that the repository does not
// show blasphemy, vulgar words or irreverent titles in plain sight. This tool is the way in and out. Comment lines and the weights of the word lists stay plain.
//
// To edit (what an agent or a person does): `decode --write`, change the files as plain text, `encode`, `npm test`. The test (and the CI job) fails while a plain line is left.
//
//   node tools/samples.mjs encode         turn every plain sample line and word-list entry into its b64 form (in place; running it twice changes nothing)
//   node tools/samples.mjs check          exit 1 and list the lines when something plain is left in the shipped files
//   node tools/samples.mjs show [name]    print the samples of one rule, or the entries of one word list (or of everything), decoded, to the terminal
//   node tools/samples.mjs decode         print the files decoded, to the terminal (nothing is written)
//   node tools/samples.mjs decode --write write them decoded, in place: to edit them. Run `encode` before you commit.
// New sample lines: tools/add-lines.mjs writes them in the b64 form already.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { readSample, writeSample } from '../extension/src/core/rules.js';
import { isStored } from '../extension/src/core/stored.js';

const root = new URL('../', import.meta.url);
// Every rule file and word list of the extension, whatever its language (vianney.de.rules, lexicon/de/…): a language added later is covered without a change here.
const walk = (dir, ext) => readdirSync(new URL(dir, root), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
  .flatMap((e) => (e.isDirectory() ? walk(`${dir}${e.name}/`, ext) : e.name.endsWith(ext) ? [`${dir}${e.name}`] : []));
export const RULE_FILES = walk('extension/rules/', '.rules');
export const LEXICON_FILES = walk('extension/lexicon/', '.txt');
export const FILES = [...RULE_FILES, ...LEXICON_FILES];
const SAMPLE = /^(\s+)(example|spared):\s*(.*?)\s*$/;
const ENTRY = /^(\s*)(\d*\.?\d+\s*\|\s*)(.+?)\s*$/;                  // a word-list line: `weight | entry` (a comment starts with #, so it never matches)
const isLexicon = (file) => file.includes('/lexicon/');

/** Every sample line of a rule file's text: {index, indent, key, value, plain} (plain is true when the value is not in the b64 form). */
export function sampleLines(text, lexicon = false) {
  const out = [];
  text.split('\n').forEach((line, index) => {
    if (lexicon) {
      const e = line.match(ENTRY);
      if (e && !line.trim().startsWith('#')) out.push({ index, indent: e[1], key: e[2], value: e[3], plain: !isStored(e[3]), lexicon: true });
      return;
    }
    const m = line.match(SAMPLE);
    if (m && m[3]) out.push({ index, indent: m[1], key: m[2], value: m[3], plain: !isStored(m[3]) });
  });
  return out;
}

const render = (s, value) => (s.lexicon ? `${s.indent}${s.key}${value}` : `${s.indent}${s.key}: ${value}`);

/** The text with every plain sample (or word-list entry, with `lexicon`) turned into the b64 form. */
export function encodeText(text, lexicon = false) {
  const lines = text.split('\n');
  for (const s of sampleLines(text, lexicon)) if (s.plain) lines[s.index] = render(s, writeSample(s.value));
  return lines.join('\n');
}

/** The text with every b64 sample (or entry) written out. */
export function decodeText(text, lexicon = false) {
  const lines = text.split('\n');
  for (const s of sampleLines(text, lexicon)) if (!s.plain) lines[s.index] = render(s, readSample(s.value));
  return lines.join('\n');
}

/** [{rule, key, text}] of one rule or all. */
export function samplesOf(text, ruleId = null) {
  const out = [];
  let rule = null;
  text.split('\n').forEach((line) => {
    const head = line.match(/^rule\s+([a-z0-9_]+)/);
    if (head) { rule = head[1]; return; }
    const m = line.match(SAMPLE);
    if (m && m[3] && (!ruleId || rule === ruleId)) out.push({ rule, key: m[2], text: readSample(m[3]) });
  });
  return out;
}

if (import.meta.main) {
  const [cmd, ...rest] = process.argv.slice(2);
  const write = rest.includes('--write');
  const arg = rest.find((x) => !x.startsWith('--'));
  const url = (f) => new URL(f, root);
  const read = (f) => readFileSync(url(f), 'utf8');
  if (cmd === 'encode') {
    for (const f of FILES) {
      const before = read(f);
      const after = encodeText(before, isLexicon(f));
      if (after !== before) writeFileSync(url(f), after);
      const lines = sampleLines(before, isLexicon(f));
      console.log(`${f}: ${lines.filter((s) => s.plain).length} line(s) encoded, ${lines.filter((s) => !s.plain).length} were already`);
    }
  } else if (cmd === 'check') {
    let bad = 0;
    for (const f of FILES) for (const s of sampleLines(read(f), isLexicon(f)).filter((x) => x.plain)) { bad++; console.error(`${f}:${s.index + 1}: a plain ${isLexicon(f) ? 'word-list entry' : s.key + ' line'}`); }
    if (bad) console.error(`${bad} plain line(s). Run: node tools/samples.mjs encode`);
    process.exit(bad ? 1 : 0);
  } else if (cmd === 'show') {
    let n = 0;
    for (const f of RULE_FILES) for (const s of samplesOf(read(f), arg || null)) { n++; console.log(`${s.rule} ${s.key}: ${s.text}`); }
    for (const f of LEXICON_FILES) {
      const name = f.replace(/^.*\//, '').replace(/\.txt$/, '');
      if (arg && arg !== name) continue;
      for (const s of sampleLines(read(f), true)) { n++; console.log(`${name} ${s.key.trim()} ${readSample(s.value)}`); }
    }
    if (!n) { console.error(arg ? `nothing named "${arg}"` : 'nothing found'); process.exit(1); }
  } else if (cmd === 'decode') {
    for (const f of FILES) {
      const text = decodeText(read(f), isLexicon(f));
      if (write) { if (text !== read(f)) writeFileSync(url(f), text); } else process.stdout.write(`# ---- ${f}\n${text}\n`);
    }
    if (write) console.error('decoded in place: run `node tools/samples.mjs encode` before you commit');
  } else {
    console.error('usage: node tools/samples.mjs encode | check | show [rule or word list] | decode [--write]');
    process.exit(2);
  }
}
