// Translation tools for the website. Usage:
//   node tools/site-i18n.mjs check [code ...]     compares the catalogs with en.json (all languages when none is named)
//   node tools/site-i18n.mjs same <code>          lists the texts of that language that are identical to the English ones
import { SITE_CODES, readSiteCatalog, validateSiteCatalog, untranslated } from './site-i18n-lib.mjs';

const [command, ...rest] = process.argv.slice(2);
const en = readSiteCatalog('en');
if (command === 'check') {
  let bad = 0;
  for (const code of rest.length ? rest : SITE_CODES) {
    const problems = validateSiteCatalog(code, readSiteCatalog(code), en);
    console.log(`${code}: ${problems.length ? `${problems.length} problem(s)` : 'ok'}`);
    for (const p of problems) console.log(`  ${p}`);
    bad += problems.length;
  }
  process.exitCode = bad ? 1 : 0;
} else if (command === 'same') {
  for (const k of untranslated(readSiteCatalog(rest[0]), en)) console.log(k);
} else {
  console.log('usage: node tools/site-i18n.mjs check [code ...] | same <code>');
  process.exitCode = 2;
}
