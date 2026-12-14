import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { LANGUAGES } from '../extension/src/shared/i18n.js';
import { siteLanguages, wanted, PAGES } from '../tools/make-site-pages.mjs';
import { SITE_CODES, readSiteCatalog, validateSiteCatalog, flatten } from '../tools/site-i18n-lib.mjs';

// The website is in the 17 languages of dubia.cc, like the extension: English at the root, every other language in a folder of its own.
const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const en = readSiteCatalog('en');

test('the list of languages of the site is the list of languages of the extension', () => {
  const site = siteLanguages();
  assert.equal(site.length, 17);
  assert.deepEqual(site.map((l) => [l.code, l.tag, l.name, l.dir]), LANGUAGES.map((l) => [l.code, l.tag, l.name, l.dir]), '_data/languages.yml and extension/src/shared/i18n.js agree');
  assert.deepEqual(site.filter((l) => l.code !== 'en').map((l) => l.code), SITE_CODES);
  assert.deepEqual(site.filter((l) => l.dir === 'rtl').map((l) => l.code), ['ar']);
});

test('every language but English has its three pages in a folder named for it, made by tools/make-site-pages.mjs, and a catalog to go with them', () => {
  for (const [path, text] of Object.entries(wanted())) assert.equal(existsSync(new URL(path, root)) ? read(path) : null, text, `${path}: run node tools/make-site-pages.mjs`);
  for (const name of readdirSync(root)) {
    if (!/^[a-z]{2}$/.test(name) || !existsSync(new URL(`${name}/index.html`, root))) continue;
    assert.ok(SITE_CODES.includes(name), `${name}/ is the folder of a language the site does not have`);
    assert.deepEqual(readdirSync(new URL(`${name}/`, root)).sort(), PAGES.map((p) => p.file).sort(), `${name}/: the three pages, nothing else`);
    assert.ok(existsSync(new URL(`_data/i18n/${name}.json`, root)), `${name}/ has pages but _data/i18n/${name}.json does not exist: a page without its words`);
  }
  // the English pages: the root, the language written out, the page named
  for (const page of PAGES) {
    const text = read(page.file);
    assert.match(text, /^lang: en$/m, page.file);
    assert.match(text, new RegExp(`^page_id: ${page.id}$`, 'm'), page.file);
    assert.ok(text.includes(`{% include pages/${page.id}.html %}`), `${page.file} includes its page`);
    for (const extra of page.extra) assert.ok(text.includes(extra), `${page.file}: ${extra}`);
  }
});

test('every catalog that exists has the texts of the English one, with its placeholders and tags: nothing missing, nothing added, nothing left empty', () => {
  const have = SITE_CODES.filter((c) => existsSync(new URL(`_data/i18n/${c}.json`, root)));
  for (const code of have) assert.deepEqual(validateSiteCatalog(code, readSiteCatalog(code), en), [], `${code}.json (node tools/site-i18n.mjs check ${code})`);
  assert.deepEqual(readdirSync(new URL('_data/i18n/', root)).map((f) => f.replace(/\.json$/, '')).filter((c) => c !== 'en' && !SITE_CODES.includes(c)), [], 'no catalog of a language the site does not have');
});

test('the templates ask only for texts that the English catalog has', () => {
  const sources = ['_layouts/default.html', '_includes/language-list.html', '_includes/credits.html', '_includes/feature-item.html', ...PAGES.map((p) => `_includes/pages/${p.id}.html`)];
  const keys = flatten(en);
  const nested = (path) => path.split('.').reduce((o, k) => (o ? o[k] : undefined), en);
  for (const file of sources) {
    const text = read(file).replace(/\{%-? comment -?%\}[\s\S]*?\{%-? endcomment -?%\}/g, '');
    for (const m of text.matchAll(/\b(?:t|here_t)\.([a-z_]+)\.([a-z_]+)\b/g)) if (m[0].startsWith('t.')) assert.ok(nested(`${m[1]}.${m[2]}`) !== undefined, `${file}: t.${m[1]}.${m[2]} is not in en.json`);
    for (const m of text.matchAll(/\bti\.([a-z_0-9]+)\b/g)) assert.ok(typeof en.install[m[1]] === 'string', `${file}: ti.${m[1]} is not in en.json`);
  }
  // every text of the catalog is used somewhere (a text nobody asks for is a text somebody translates for nothing)
  const used = sources.map(read).join('\n') + read('_data/nav.yml') + read('_data/features.yml');
  for (const k of Object.keys(keys)) {
    const [group, ...rest] = k.split('.');
    const last = rest[rest.length - 1];
    if (['nav', 'features', 'shots', 'pages'].includes(group)) continue;       // looked up by id: t.nav[item.id], t.features[f.id], ...
    if (group === 'js') { assert.ok(read('assets/site.js').includes(last), `${k} is used by site.js`); continue; }
    assert.ok(used.includes(`.${last}`) || used.includes(`'${last}'`), `${k}: no template uses it`);
  }
  assert.deepEqual(Object.keys(en.nav).sort(), read('_data/nav.yml').split('\n').filter((l) => l.startsWith('- id:')).map((l) => l.slice(6).trim()).sort(), 'a text for each page of the sidebar');
  assert.deepEqual(Object.keys(en.pages).sort(), PAGES.map((p) => p.id).sort(), 'a description for each page');
});

// ---- which language a visitor gets: the script of _includes/lang-script.html, run against a page of its own

function run({ here = 'en', languages = ['en-US'], search = '', saved = '', hash = '', alternates } = {}) {
  const text = read('_includes/lang-script.html').replace(/\{%-? comment -?%\}[\s\S]*?\{%-? endcomment -?%\}/g, '');
  const langs = siteLanguages();
  const source = text.replace('{{ site.data.languages | map: \'code\' | jsonify }}', JSON.stringify(langs.map((l) => l.code)))
    .replace('{{ site.data.languages | map: \'tag\' | jsonify }}', JSON.stringify(langs.map((l) => l.tag)))
    .replace(/^\s*<script>|<\/script>\s*$/g, '');
  const store = { 'vianney-lang': saved || null };
  const where = { replaced: null, clicks: null };
  const links = alternates || Object.fromEntries(langs.map((l) => [l.tag, `https://vianney.cc/${l.code === 'en' ? '' : `${l.code}/`}install.html`]));
  let click = null;
  const doc = {
    getAttribute: (n) => (n === 'data-lang' ? here : null),
    querySelector: (sel) => { const tag = (sel.match(/hreflang="([^"]+)"/) || [])[1]; return links[tag] ? { href: links[tag], getAttribute: () => links[tag] } : null; },   // a <link> has an absolute .href and no .pathname
    addEventListener: (type, fn) => { if (type === 'click') click = fn; },
  };
  const context = {
    document: doc, URLSearchParams, URL,
    navigator: { languages, language: languages[0] },
    location: { search, hash, replace: (u) => { where.replaced = u; } },
    localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } },
  };
  vm.runInNewContext(`(function (document) { ${source.replace('})(document.documentElement);', '})(document);')} }) (document)`.replace('(function (document) {  (function (d) {', '(function (document) { (function (d) {'), context);
  return { replaced: where.replaced, store, click: (code) => click({ target: { closest: () => ({ getAttribute: () => code }) } }) };
}

test('an English page sends a visitor whose browser asks for another language of the site to it, by the rules of the extension', () => {
  const to = (languages) => run({ languages }).replaced;
  assert.equal(to(['en-US']), null, 'English stays');
  assert.equal(to(['de-DE', 'en']), '/de/install.html');
  assert.equal(to(['pt-BR']), '/br/install.html', 'Brazil');
  assert.equal(to(['pt']), '/br/install.html', 'a bare "pt" is Brazil');
  assert.equal(to(['pt-PT']), '/pt/install.html', 'Portugal');
  assert.equal(to(['fil']), '/tl/install.html', 'Filipino is Tagalog');
  assert.equal(to(['zh-TW']), '/zh/install.html', 'every Chinese is Simplified (the one translation)');
  assert.equal(to(['nb', 'fr']), '/fr/install.html', 'Norwegian is not translated: the next language of the browser is looked at');
  assert.equal(to(['sv', 'xx']), null, 'a language the site has not: English');
  assert.equal(to(['ar-EG']), '/ar/install.html');
});

test('a page in another language sends nobody away unless ?lang= asks; ?lang= wins and is remembered; a saved choice beats the browser', () => {
  assert.equal(run({ here: 'de', languages: ['fr'] }).replaced, null, 'a German page stays German');
  const asked = run({ here: 'de', languages: ['de'], search: '?lang=fr' });
  assert.equal(asked.replaced, '/fr/install.html');
  assert.equal(asked.store['vianney-lang'], 'fr', 'and it is remembered');
  assert.equal(run({ languages: ['en'], search: '?lang=de&month=3', hash: '#x' }).replaced, '/de/install.html?month=3#x', 'the rest of the address stays, ?lang= goes');
  assert.equal(run({ search: '?lang=xx', languages: ['en'] }).replaced, null, 'an unknown language is ignored');
  assert.equal(run({ languages: ['de'], saved: 'ja' }).replaced, '/ja/install.html', 'a saved choice beats the browser');
  assert.equal(run({ languages: ['de'], saved: 'en' }).replaced, null, 'English chosen on purpose stays English');
  assert.equal(run({ here: 'de', saved: 'ja', languages: ['de'] }).replaced, null, 'a link to a German page is a choice too: it is not overruled by an older one');
  assert.equal(run({ here: 'ja', saved: 'ja', languages: ['de'] }).replaced, null);
  const picked = run({});
  picked.click('ko');
  assert.equal(picked.store['vianney-lang'], 'ko', 'a language picked in the list is remembered');
  assert.equal(run({ alternates: {}, languages: ['de'] }).replaced, null, 'no page in that language: nothing happens');
});
