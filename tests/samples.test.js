import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseRules, readSample, writeSample } from '../extension/src/core/rules.js';
import { sampleLines, encodeText, decodeText, samplesOf, FILES, RULE_FILES, LEXICON_FILES } from '../tools/samples.mjs';
import { parseLexicon } from '../extension/src/core/lexicon.js';
import { addLines } from '../tools/add-lines.mjs';

// The example and spared lines of the shipped rule files and the entries of the shipped word lists are stored as b64:<base64>, so that the repository does not show
// blasphemy, vulgar words or irreverent titles in plain sight. Plain lines still work (people write their own rule files), and the tools read and write the stored form.
const ROOT = new URL('../', import.meta.url);
const shipped = RULE_FILES.map((f) => ({ f, text: readFileSync(new URL(f, ROOT), 'utf8') }));
const lists = LEXICON_FILES.map((f) => ({ f, text: readFileSync(new URL(f, ROOT), 'utf8') }));

test('the shipped rule files hold no sample in plain text', () => {
  let n = 0;
  for (const { f, text } of shipped) {
    for (const s of sampleLines(text)) { n++; assert.ok(!s.plain, `${f}:${s.index + 1}: a plain ${s.key} line`); }
    // and the sentences are nowhere else in the file (a comment, a question) in plain sight
    for (const s of samplesOf(text)) if (s.text.length >= 12) assert.ok(!text.includes(s.text), `${f}: "${s.text}" stands in plain text`);
  }
  assert.ok(n >= 200, `${n} sample lines`);
});

test('every stored sample is valid UTF-8 base64 in its one canonical form, and means what the rules parse to', () => {
  const { rules, errors } = parseRules(shipped.map((s) => s.text).join('\n\n'));
  assert.deepEqual(errors, []);
  const decoded = shipped.flatMap((s) => samplesOf(s.text));
  assert.ok(decoded.length >= 200);
  for (const { f, text } of shipped) {
    for (const s of sampleLines(text)) {
      const plain = readSample(s.value);
      assert.ok(plain.length > 0, `${f}:${s.index + 1} is empty`);
      assert.equal(writeSample(plain), s.value, `${f}:${s.index + 1} is not in the form tools/samples.mjs writes`);
    }
  }
  const fromRules = rules.flatMap((r) => [...r.examples, ...r.spared]);
  assert.equal(fromRules.length, decoded.length);
  assert.deepEqual([...fromRules].sort(), decoded.map((d) => d.text).sort());
});

test('readSample and writeSample round-trip text with accents, symbols and a channel', () => {
  for (const t of ['God is a liar and I hate him', 'Ünï ✝ Ave Maria: a homily @ Chan # not a comment', 'x', 'a "quote" \'and\' <tags> & more']) {
    assert.equal(readSample(writeSample(t)), t);
    assert.match(writeSample(t), /^b64:[A-Za-z0-9+/]+=*$/);
  }
  assert.equal(readSample('  plain text  '), 'plain text');
  assert.equal(readSample('b64:'), '');
});

test('the parser takes plain and stored lines alike, and names a broken one', () => {
  const a = parseRules(`rule a
  where: feed-card
  lexicon: x
  example: plain: one # kept
  example: ${writeSample('two @ Some Channel')}
  spared: ${writeSample('three')}
  spared: four
`);
  assert.deepEqual(a.errors, []);
  assert.deepEqual(a.rules[0].examples, ['plain: one # kept', 'two @ Some Channel']);
  assert.deepEqual(a.rules[0].spared, ['three', 'four']);
  const bad = parseRules('rule a\n  where: feed-card\n  lexicon: x\n  example: b64:%%%\n  example: b64:/w==\n');
  assert.deepEqual(bad.errors.map((e) => e.line), [4, 5], 'bad base64, and bytes that are not UTF-8');
  assert.ok(/cannot be read/.test(bad.errors[0].message));
  assert.deepEqual(bad.rules[0].examples, []);
});

test('encode turns plain lines into the stored form and changes nothing a second time; decode is its inverse', () => {
  const text = `rule a
  name: A  # not a sample
  example: What the heck
  spared: Calm talk @ Chan
  example: ${writeSample('already stored')}
  ask noul: Is it?
`;
  const enc = encodeText(text);
  assert.ok(!sampleLines(enc).some((s) => s.plain));
  assert.equal(encodeText(enc), enc);
  assert.ok(enc.includes('  name: A  # not a sample\n') && enc.includes('  ask noul: Is it?\n'), 'other lines are untouched');
  assert.deepEqual(parseRules(enc).rules[0].examples, parseRules(text).rules[0].examples);
  assert.equal(decodeText(enc), text.replace(writeSample('already stored'), 'already stored'));
  assert.deepEqual(samplesOf(enc, 'a').map((s) => `${s.key}: ${s.text}`), ['example: What the heck', 'spared: Calm talk @ Chan', 'example: already stored']);
  assert.deepEqual(samplesOf(enc, 'nope'), []);
});

test('add-lines writes the stored form when asked, and skips a title that is already there in either form', () => {
  const text = `rule a
  name: A
  example: ${writeSample('one')}
  spared: two
  ask noul: Is it?
`;
  const r = addLines(text, 'a', 'spared', ['one is new for spared', 'two', 'three', 'one is new for spared'], { encode: true });
  assert.deepEqual(r.added, ['one is new for spared', 'three']);
  const lines = r.text.split('\n').filter((l) => /^\s+spared:/.test(l));
  assert.deepEqual(lines, ['  spared: two', `  spared: ${writeSample('one is new for spared')}`, `  spared: ${writeSample('three')}`]);
  assert.deepEqual(parseRules(r.text).rules[0].spared, ['two', 'one is new for spared', 'three']);
  const again = addLines(r.text, 'a', 'spared', ['three'], { encode: true });
  assert.deepEqual(again.added, []);
  const plain = addLines(text, 'a', 'example', ['one'], { encode: false });
  assert.deepEqual(plain.added, [], 'a plain title that is stored in the other form is the same title');
});

// ---------------------------------------------------------------- every language
test('every rule file and word list of the extension is checked, whatever its language or folder (a pack for another language is covered without a change)', async () => {
  const { readdirSync } = await import('node:fs');
  const all = (dir, ext) => readdirSync(new URL(dir, ROOT), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? all(`${dir}${e.name}/`, ext) : e.name.endsWith(ext) ? [`${dir}${e.name}`] : []));
  assert.deepEqual([...RULE_FILES].sort(), all('extension/rules/', '.rules').sort());
  assert.deepEqual([...LEXICON_FILES].sort(), all('extension/lexicon/', '.txt').sort());
});

// ---------------------------------------------------------------- the word lists
test('the shipped word lists hold no entry in plain text, and the files are all there', () => {
  assert.ok(LEXICON_FILES.length >= 50, `${LEXICON_FILES.length} word lists`);
  assert.equal(FILES.length, RULE_FILES.length + LEXICON_FILES.length);
  let n = 0;
  for (const { f, text } of lists) {
    for (const s of sampleLines(text, true)) { n++; assert.ok(!s.plain, `${f}:${s.index + 1}: a plain entry (run: node tools/samples.mjs encode)`); }
  }
  assert.ok(n >= 1500, `${n} entries`);
});

test('every stored entry is in the one canonical form, and the lists parse without errors to what they stand for', () => {
  for (const { f, text } of lists) {
    for (const s of sampleLines(text, true)) {
      const plain = readSample(s.value);
      assert.ok(plain.length > 0, `${f}:${s.index + 1} is empty`);
      assert.equal(writeSample(plain), s.value, `${f}:${s.index + 1} is not in the form tools/samples.mjs writes`);
    }
    const { entries, errors } = parseLexicon(text, f);
    assert.deepEqual(errors, [], f);
    assert.equal(entries.length, sampleLines(text, true).length, f);
    assert.ok(entries.every((e) => !e.raw.startsWith('b64:')), `${f}: an entry was not decoded`);
  }
  // an entry in plain text, in a file of someone's own, works the same; so do the three kinds of entry inside the stored form
  const mixed = parseLexicon(`0.9 | plain words\n0.8 | ${writeSample('stored words')}\n0.7 | ${writeSample('/regex\\b/')}\n0.6 | ${writeSample('pre*')}\n0.5 | ${writeSample('<censored>')}\n`, 'x');
  assert.deepEqual(mixed.errors, []);
  assert.deepEqual(mixed.entries.map((e) => [e.kind, e.raw]), [['phrase', 'plain words'], ['phrase', 'stored words'], ['regex', '/regex\\b/'], ['phrase', 'pre*'], ['phrase', '<censored>']]);
  const bad = parseLexicon('0.5 | b64:%%%\n0.5 | b64:\n', 'x');
  assert.deepEqual(bad.errors.map((e) => e.line), [1, 2]);
});

test('comments and weights of a word list stay plain, and encode and decode are inverse on a list', () => {
  const text = '# a comment\n\n0.95 | fuck\n  0.5 |  damn it  \n# @ heading\n0.15 | /x+/\n';
  const enc = encodeText(text, true);
  assert.ok(enc.startsWith('# a comment\n\n0.95 | b64:'));
  assert.ok(enc.includes('# @ heading\n'));
  assert.equal(encodeText(enc, true), enc, 'encoding twice changes nothing');
  assert.ok(!sampleLines(enc, true).some((s) => s.plain));
  assert.equal(decodeText(enc, true), '# a comment\n\n0.95 | fuck\n  0.5 |  damn it\n# @ heading\n0.15 | /x+/\n', 'the spacing around the weight is kept; trailing spaces go');
  assert.deepEqual(parseLexicon(decodeText(enc, true), 'x').entries.map((e) => e.raw), parseLexicon(text, 'x').entries.map((e) => e.raw));
});
