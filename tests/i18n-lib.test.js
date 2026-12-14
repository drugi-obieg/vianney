import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readLiteral, scanJs, scanHtml, scanRules, extractKeys, validateCatalog, parseCatalogSource, catalogSource, readCatalog, CODES, untranslatedShare } from '../tools/i18n-lib.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

test('a literal is read with its escapes; a template with a hole or a line break is not a text', () => {
  assert.deepEqual(readLiteral("'it\\'s' + x", 0), { text: "it's", end: 7 });
  assert.equal(readLiteral('"a\\nb"', 0).text, 'a\nb');
  assert.equal(readLiteral('`plain`', 0).text, 'plain');
  assert.equal(readLiteral('`a ${b}`', 0), null);
  assert.equal(readLiteral("'a\nb'", 0), null);
  assert.equal(readLiteral('x', 0), null);
  assert.equal(readLiteral("'\\u00e9\\x41'", 0).text, 'éA');
});

test('t(), tn() and N_() are found; a call in a comment, a method called t(), and the name "get(" are not', () => {
  const src = [
    "const a = t('Show');",
    "const b = t(\"Hide it\", { n });",
    "const c = tn('{n} hit', '{n} hits', n);",
    "const d = N_('A title');",
    "// t('in a comment')",
    " * t('in a block comment')",
    "obj.t('a method');",
    "get('not a text');",
    "const e = x; // and t('after a comment')",
    "const url = 'https://x.y/' + t('after a URL');",
  ].join('\n');
  const { found, dynamic } = scanJs(src, 'x.js');
  assert.deepEqual(found.map((f) => [f.kind, f.key, f.one]), [['text', 'Show', undefined], ['text', 'Hide it', undefined], ['plural', '{n} hits', '{n} hit'], ['text', 'A title', undefined], ['text', 'after a URL', undefined]]);
  assert.equal(dynamic.length, 0);
});

test('a call whose text is not a literal is reported, unless its line says i18n-dynamic', () => {
  const { found, dynamic } = scanJs("t(name);\nt(label); // i18n-dynamic\nt('a' + 'b');\ntn('one', other, n);", 'x.js');
  assert.equal(found.length, 0);
  assert.deepEqual(dynamic.map((d) => d.line), [1, 3, 4]);
});

test('data-i18n takes the inner HTML (white space collapsed), data-i18n-attr the attributes; script and comments are passed over', () => {
  const html = `<html><head><title data-i18n>Settings</title><script>var x = "<p data-i18n>no</p>";</script></head><body>
  <!-- <p data-i18n>in a comment</p> -->
  <h1 data-i18n>
    Vianney   settings
  </h1>
  <p data-i18n>See <a href="/x">the <b>list</b></a>.<br>Next line</p>
  <input data-i18n-attr="placeholder title" placeholder="Type &amp; go" title="Tip" value="not this">
  <p>not marked</p>
  <div data-i18n><span>nested <div>div</div> inside</span></div>
  </body></html>`;
  const { found } = scanHtml(html, 'x.html');
  assert.deepEqual(found.map((f) => [f.kind, f.key]), [
    ['text', 'Settings'],
    ['text', 'Vianney settings'],
    ['html', 'See <a href="/x">the <b>list</b></a>.<br>Next line'],
    ['text', 'Type & go'],
    ['text', 'Tip'],
    ['html', '<span>nested <div>div</div> inside</span>'],
  ]);
});

test('the rule files give the title, the name and the plain sentence of each rule', () => {
  const { found } = scanRules('rule a\n  title: A title\n  name: A name\n  plain: A plain sentence.\n  source: Sur le deuxième Commandement\n  example: b64:xx\n', 'r.rules');
  assert.deepEqual(found.map((f) => f.key), ['A title', 'A name', 'A plain sentence.']);
});

test('a catalog is valid when it has every text, no stale one, the same {names} and the same tags, and the plural forms of its language', () => {
  const keys = new Map([
    ['Show', { kind: 'text' }],
    ['{n} of {total} on', { kind: 'text' }],
    ['See <a href="/x">the list</a>.', { kind: 'html' }],
    ['{n} rules', { kind: 'plural', one: '{n} rule' }],
  ]);
  const good = { Show: 'Показать', '{n} of {total} on': '{n} из {total} включено', 'See <a href="/x">the list</a>.': 'См. <a href="/x">список</a>.', '{n} rules': { one: '{n} правило', few: '{n} правила', many: '{n} правил', other: '{n} правила' } };
  assert.deepEqual(validateCatalog('ru', good, keys), []);
  const bad = validateCatalog('ru', { Show: '', '{n} of {total} on': '{n} из {sum}', 'See <a href="/x">the list</a>.': 'См. список.', '{n} rules': { one: '{n} правило', other: '{n} правила', zero: 'x' }, Old: 'stale' }, keys);
  const text = bad.join('\n');
  assert.match(text, /empty: "Show"/);
  assert.match(text, /\{names\} differ: "\{n\} of \{total\} on"/);
  assert.match(text, /tags differ: "See/);
  assert.match(text, /form "few" missing/);
  assert.match(text, /form "many" missing/);
  assert.match(text, /form "zero" does not exist in ru/);
  assert.match(text, /stale .*"Old"/);
  assert.match(validateCatalog('de', {}, keys).join('\n'), /missing: "Show"/);
  assert.match(validateCatalog('ru', { ...good, Show: ' Показать' }, keys).join('\n'), /space at an end/);
});

test('a language without plural forms may give one string, a language with forms may not', () => {
  const keys = new Map([['{n} rules', { kind: 'plural', one: '{n} rule' }]]);
  assert.deepEqual(validateCatalog('zh', { '{n} rules': '{n} 条规则' }, keys), []);
  assert.deepEqual(validateCatalog('ja', { '{n} rules': { other: '{n} 件' } }, keys), []);
  assert.match(validateCatalog('de', { '{n} rules': '{n} Regeln' }, keys).join('\n'), /needs the plural forms/);
  assert.deepEqual(validateCatalog('de', { '{n} rules': { one: '{n} Regel', other: '{n} Regeln' } }, keys), []);
  assert.deepEqual(validateCatalog('de', { '{n} rules': { one: 'Eine Regel', other: '{n} Regeln' } }, keys), []);   // "one" may leave the number out
});

test('the catalog file is JSON after "export default", and writes back the same', () => {
  const entries = { 'Say "hi"': 'Sag „hallo“', 'a\nb': 'x', '{n} x': { one: 'a', other: 'b' } };
  const src = catalogSource('de', entries);
  assert.match(src, /^\/\/ de:/);
  assert.deepEqual(parseCatalogSource(src), entries);
  assert.throws(() => parseCatalogSource('const x = 1;'));
});

test('the share of long texts left in English is counted', () => {
  const keys = new Map([['A long enough text', { kind: 'text' }], ['Another long text here', { kind: 'text' }], ['OK', { kind: 'text' }]]);
  assert.equal(untranslatedShare({ 'A long enough text': 'A long enough text', 'Another long text here': 'Ein anderer Text', OK: 'OK' }, keys), 0.5);
});

test('the texts of the extension are all literals (nothing the tool cannot find), no text is the plural of two singulars, and every catalog that exists is whole', () => {
  const { keys, dynamic, conflicts } = extractKeys(ROOT);
  assert.deepEqual(dynamic.map((d) => `${path.relative(ROOT, d.file)}:${d.line} ${d.code}`), []);
  assert.deepEqual(conflicts, []);
  for (const code of CODES) {
    const cat = readCatalog(ROOT, code);
    if (!Object.keys(cat).length) continue;       // a language that has not been written yet (CODES must all be there at the release: tests/i18n-catalogs.test.js)
    assert.deepEqual(validateCatalog(code, cat, keys, { allowMissing: true }).slice(0, 10), [], code);   // TODO(release): strict, in tests/i18n-catalogs.test.js
  }
});
