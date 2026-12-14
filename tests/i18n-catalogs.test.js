import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { CODES, extractKeys, readCatalog, validateCatalog, untranslatedShare } from '../tools/i18n-lib.mjs';
import { TITLES, CAPTIONS } from '../extension/src/core/breaktitles.js';
import { formatDuration, setLanguage, fill } from '../extension/src/shared/i18n.js';
import { STORE_DESCRIPTION } from '../extension/src/shared/store-text.js';

// The gate of a release: every one of the 16 catalogs has every text of the extension (the settings page, the pop-up, the words put into YouTube, the rules), none that no
// longer exists, the same {names} and tags, and the break reminder still fits the card in every language. The unit tests of the tools (i18n-lib.test.js) are lenient on purpose.
const root = fileURLToPath(new URL('../', import.meta.url));
const { keys } = extractKeys(root);

test('every language has every text of the extension, with the same {names} and tags, and no text that is gone', () => {
  for (const code of CODES) assert.deepEqual(validateCatalog(code, readCatalog(root, code), keys), [], `${code}: node tools/i18n.mjs check ${code}`);
});

test('few of the long texts are left in English (a language may keep some: Tagalog and Romanian use English words, a rule name is a name)', () => {
  for (const code of CODES) assert.ok(untranslatedShare(readCatalog(root, code), keys) <= 0.15, `${code}: ${(untranslatedShare(readCatalog(root, code), keys) * 100).toFixed(1)}% of the long texts are still English`);
});

test('the break reminder fits its card in every language: a title of at most 100 characters with the longest time filled in, a caption of at most 12', async () => {
  for (const code of CODES) {
    const cat = readCatalog(root, code);
    await setLanguage(code, async () => cat);
    const times = [formatDuration(100 * 3600 + 59 * 60), formatDuration(22 * 3600 + 37 * 60)];
    for (const title of TITLES) {
      assert.ok(cat[title], `${code}: no translation of "${title}"`);
      for (const time of times) assert.ok([...fill(cat[title], { time })].length <= 100, `${code}: "${fill(cat[title], { time })}" is longer than 100 characters`);
      assert.ok(!/reminder|extension/i.test(cat[title]), `${code}: a title must not say what the card is: "${cat[title]}"`);
    }
    for (const caption of CAPTIONS) {
      assert.ok(cat[caption], `${code}: no translation of "${caption}"`);
      assert.ok([...cat[caption]].length <= 12, `${code}: "${cat[caption]}" is longer than 12 characters`);
    }
  }
  await setLanguage('en');
});

test('the description of the extension in the stores fits the 132 characters that Chrome allows, in every language', () => {
  assert.ok(STORE_DESCRIPTION.length <= 132);
  for (const code of CODES) {
    const d = readCatalog(root, code)[STORE_DESCRIPTION];
    assert.ok(d, `${code}: no description`);
    assert.ok([...d].length <= 132, `${code}: the description has ${[...d].length} characters (Chrome shows 132 at most)`);
  }
});
