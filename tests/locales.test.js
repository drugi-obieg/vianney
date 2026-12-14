// Checks extension/_locales/<code>/messages.json, the name and description shown in the stores and in the browser's
// extension list. tools/make-locales.mjs generates the files from the catalogs and the manifest references them.
// Release gate: every language has a file, it is up to date, and the description is short enough for Chrome.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CODES, readCatalog } from '../tools/i18n-lib.mjs';
import { CHROME_CODE, DESCRIPTION, NAME, messages } from '../tools/make-locales.mjs';
import { STORE_DESCRIPTION_MAX } from '../extension/src/shared/store-text.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'extension/manifest.json'), 'utf8'));
const folder = (code) => CHROME_CODE[code] || code;
const messagesOf = (code) => JSON.parse(fs.readFileSync(path.join(root, 'extension/_locales', folder(code), 'messages.json'), 'utf8'));

test('the manifest takes the description from the locale files, in English by default; the name is the name', () => {
  assert.equal(manifest.description, '__MSG_extDescription__');
  assert.equal(manifest.default_locale, 'en');
  assert.equal(manifest.name, NAME);
  assert.equal(manifest.action.default_title, NAME);
});

test('there is a locale folder for English and for each of the 16 other languages, under the code that Chrome knows', () => {
  const found = fs.readdirSync(path.join(root, 'extension/_locales')).filter((n) => !n.startsWith('.')).sort();
  const wanted = ['en', ...CODES.filter((c) => c !== 'en').map(folder)].sort();
  assert.deepEqual(found, wanted);
  assert.equal(folder('br'), 'pt_BR');
  assert.equal(folder('pt'), 'pt_PT');
  assert.equal(folder('zh'), 'zh_CN');
  assert.equal(folder('tl'), 'fil');
});

test('each locale file is the catalog as it is now (run node tools/make-locales.mjs after the catalogs change), and its description fits', () => {
  assert.deepEqual(messagesOf('en'), messages(DESCRIPTION));
  for (const code of CODES.filter((c) => c !== 'en')) {
    const description = readCatalog(root, code)[DESCRIPTION];
    assert.ok(description, `${code}: no translation of the description`);
    const m = messagesOf(code);
    assert.deepEqual(m, messages(description), `${code}: the locale file is out of date`);
    assert.equal(m.extName.message, NAME, `${code}: the name is not translated`);
    assert.ok([...m.extDescription.message].length <= STORE_DESCRIPTION_MAX, `${code}: ${[...m.extDescription.message].length} characters`);
  }
});
