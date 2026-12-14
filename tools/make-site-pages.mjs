// The pages of the website in the other languages: /de/, /de/features.html, /de/install.html, ... Each is a stub that names its language and its page and includes the
// page itself (_includes/pages/<page>.html), whose texts come from _data/i18n/<language>.json. English is the root of the site (index.html, features.html, install.html)
// and is written by hand. Run: node tools/make-site-pages.mjs   (node tools/make-site-pages.mjs --check says whether the files are as they should be)
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
export const PAGES = [
  { id: 'home', file: 'index.html', extra: ['credits: true'] },
  { id: 'features', file: 'features.html', extra: ['options_css: true'] },
  { id: 'install', file: 'install.html', extra: [] },
];

/** the languages of the site, from _data/languages.yml: [{code, tag, name, dir}] */
export function siteLanguages() {
  return readFileSync(new URL('_data/languages.yml', root), 'utf8').split('\n').filter((l) => l.startsWith('- {')).map((l) => {
    const item = {};
    for (const part of l.slice(3, l.lastIndexOf('}')).split(/,\s+(?=[a-z]+:)/)) { const i = part.indexOf(':'); item[part.slice(0, i).trim()] = part.slice(i + 1).trim(); }
    return item;
  });
}

export function stub(code, page) {
  return ['---', 'layout: default', `lang: ${code}`, `page_id: ${page.id}`, ...page.extra, '---',
    `{%- comment -%}Made by tools/make-site-pages.mjs: the ${page.id} page in the language "${code}". Its texts are in _data/i18n/${code}.json.{%- endcomment -%}`,
    `{% include pages/${page.id}.html %}`, ''].join('\n');
}

/** every file the stubs should be: path (relative to the site) -> text */
export function wanted() {
  const out = {};
  for (const l of siteLanguages()) {
    if (l.code === 'en') continue;
    for (const page of PAGES) out[`${l.code}/${page.file}`] = stub(l.code, page);
  }
  return out;
}

function main() {
  const want = wanted();
  const folders = new Set(Object.keys(want).map((p) => p.split('/')[0]));
  const check = process.argv.includes('--check');
  let wrong = 0;
  for (const [path, text] of Object.entries(want)) {
    const url = new URL(path, root);
    const same = existsSync(url) && readFileSync(url, 'utf8') === text;
    if (same) continue;
    wrong++;
    if (check) { console.log(`differs: ${path}`); continue; }
    mkdirSync(new URL(`${path.split('/')[0]}/`, root), { recursive: true });
    writeFileSync(url, text);
  }
  // a folder of a language that is no longer in the list goes
  for (const name of readdirSync(root)) {
    if (!/^[a-z]{2}$/.test(name) || folders.has(name) || name === 'en') continue;
    const dir = new URL(`${name}/`, root);
    const files = readdirSync(dir);
    if (files.length && files.every((f) => PAGES.some((p) => p.file === f))) { wrong++; if (check) console.log(`stale: ${name}/`); else rmSync(dir, { recursive: true }); }
  }
  console.log(check ? (wrong ? `${wrong} file(s) to write: node tools/make-site-pages.mjs` : 'the pages of the languages are as they should be') : `wrote ${wrong} file(s) for ${folders.size} languages`);
  if (check && wrong) process.exitCode = 1;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) main();
