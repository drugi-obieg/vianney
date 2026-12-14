#!/usr/bin/env node
// Writes extension/_locales/<code>/messages.json from the catalogs: the name and the description of the extension as the stores and the browser's list of extensions show them.
// Run: node tools/make-locales.mjs   (after the catalogs changed). The manifest has "description": "__MSG_extDescription__" and "default_locale": "en"; its "name" stays the literal name.
// The name is the name of the extension and is not translated. Chrome's own codes differ from ours: br is pt_BR, pt is pt_PT, zh is zh_CN, tl is fil.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CODES, readCatalog } from './i18n-lib.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CHROME_CODE = { br: 'pt_BR', pt: 'pt_PT', zh: 'zh_CN', tl: 'fil' };
export const NAME = 'Vianney Content Blocker';
export const DESCRIPTION = 'Hides YouTube content you decided against, using rules you write in plain text. Everything runs on your machine.';

export function messages(description) {
  return { extName: { message: NAME, description: 'The name of the extension (not translated).' }, extDescription: { message: description, description: 'What the extension does, in a sentence (the stores show it; at most 132 characters).' } };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = path.join(root, 'extension', '_locales');
  const write = (code, description) => {
    const d = path.join(dir, CHROME_CODE[code] || code);
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'messages.json'), JSON.stringify(messages(description), null, 2) + '\n');
  };
  write('en', DESCRIPTION);
  for (const code of CODES) {
    const d = readCatalog(root, code)[DESCRIPTION];
    if (!d) { console.error(`${code}: no translation of the description yet`); continue; }
    write(code, d);
  }
  console.log(`written to ${dir}`);
}
