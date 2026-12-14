import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LANGUAGES, pickLanguage, fill, makeTranslator, setLanguage, t, tn, N_, language, direction, formatDuration, minutesAgo, hoursAgo, applyDocument, htmlKey } from '../extension/src/shared/i18n.js';

test('the 17 languages of dubia.cc, with their codes', () => {
  assert.deepEqual(LANGUAGES.map((l) => l.code), ['de', 'en', 'fr', 'pl', 'br', 'es', 'it', 'ru', 'tr', 'el', 'ar', 'tl', 'zh', 'ko', 'ja', 'ro', 'pt']);
  assert.deepEqual(LANGUAGES.filter((l) => l.dir === 'rtl').map((l) => l.code), ['ar']);
  for (const l of LANGUAGES) assert.doesNotThrow(() => new Intl.PluralRules(l.tag), l.tag);
});

test('the language is the setting, or else the first language of the browser that has a catalog, or else English', () => {
  assert.equal(pickLanguage('de', ['fr']), 'de');
  assert.equal(pickLanguage('auto', ['fr-CA', 'en']), 'fr');
  assert.equal(pickLanguage('auto', ['nb-NO', 'it']), 'it');          // not translated: the next one
  assert.equal(pickLanguage('auto', ['sv', 'fi']), 'en');
  assert.equal(pickLanguage('auto', []), 'en');
  assert.equal(pickLanguage('nonsense', ['ja-JP']), 'ja');
  assert.equal(pickLanguage(undefined, undefined), 'en');
});

test('Portuguese, Filipino and Chinese are told apart as the owner meant: pt-BR and bare pt are Brazil, pt-PT is Portugal, fil is Tagalog, every zh is Simplified', () => {
  assert.equal(pickLanguage('auto', ['pt-BR']), 'br');
  assert.equal(pickLanguage('auto', ['pt']), 'br');
  assert.equal(pickLanguage('auto', ['pt-PT']), 'pt');
  assert.equal(pickLanguage('auto', ['pt_PT']), 'pt');
  assert.equal(pickLanguage('auto', ['fil-PH']), 'tl');
  assert.equal(pickLanguage('auto', ['zh-TW']), 'zh');
  assert.equal(pickLanguage('auto', ['zh-Hans-CN']), 'zh');
});

test('{names} are filled in, and a name that is not given stays', () => {
  assert.equal(fill('{n} of {total} on', { n: 3, total: 51 }), '3 of 51 on');
  assert.equal(fill('{n} of {total}', { n: 3 }), '3 of {total}');
  assert.equal(fill('plain', { n: 3 }), 'plain');
  assert.equal(fill('{n}', { n: 0 }), '0');
  assert.equal(fill('{x}', null), '{x}');
});

test('English needs no catalog: t gives the text, tn picks one or other', () => {
  assert.equal(t('Show'), 'Show');
  assert.equal(t('{n} rules on', { n: 5 }), '5 rules on');
  assert.equal(tn('{n} rule', '{n} rules', 1), '1 rule');
  assert.equal(tn('{n} rule', '{n} rules', 2), '2 rules');
  assert.equal(tn('{n} rule', '{n} rules', 0), '0 rules');
  assert.equal(N_('Later'), 'Later');
});

test('a catalog replaces the text, a missing or empty entry leaves the English, and the forms of a plural come from the rules of the language', () => {
  const ru = makeTranslator({ Show: 'Показать', Hide: '', '{n} rules': { one: '{n} правило', few: '{n} правила', many: '{n} правил', other: '{n} правила' } }, 'ru');
  assert.equal(ru.t('Show'), 'Показать');
  assert.equal(ru.t('Hide'), 'Hide');
  assert.equal(ru.t('Never seen'), 'Never seen');
  assert.deepEqual([1, 2, 5, 21, 22, 25].map((n) => ru.tn('{n} rule', '{n} rules', n)), ['1 правило', '2 правила', '5 правил', '21 правило', '22 правила', '25 правил']);
  const ar = makeTranslator({ '{n} rules': { zero: 'لا قواعد', one: 'قاعدة', two: 'قاعدتان', few: '{n} قواعد', many: '{n} قاعدة', other: '{n} قاعدة' } }, 'ar');
  assert.deepEqual([0, 1, 2, 3, 11, 100].map((n) => ar.tn('{n} rule', '{n} rules', n)), ['لا قواعد', 'قاعدة', 'قاعدتان', '3 قواعد', '11 قاعدة', '100 قاعدة']);
  const zh = makeTranslator({ '{n} rules': '{n} 条规则' }, 'zh-Hans');          // a language without forms: one string
  assert.equal(zh.tn('{n} rule', '{n} rules', 1), '1 条规则');
  assert.equal(zh.tn('{n} rule', '{n} rules', 7), '7 条规则');
});

test('the words of the catalog are never mistaken for properties of an object (toString, constructor, __proto__)', () => {
  const tr = makeTranslator({}, 'en');
  assert.equal(tr.t('toString'), 'toString');
  assert.equal(tr.t('constructor'), 'constructor');
  assert.equal(tr.t('__proto__'), '__proto__');
});

test('setLanguage uses the catalog that the loader gives, and goes back to English when it cannot load it', async () => {
  assert.equal(language(), 'en');
  await setLanguage('de', async (code) => (code === 'de' ? { Show: 'Anzeigen', '{n} hits': { one: '{n} Treffer', other: '{n} Treffer' } } : {}));
  assert.equal(language(), 'de');
  assert.equal(t('Show'), 'Anzeigen');
  assert.equal(tn('{n} hit', '{n} hits', 4), '4 Treffer');
  const warn = console.warn; console.warn = () => {};
  try {
    assert.equal(await setLanguage('fr', async () => { throw new Error('no file'); }), 'en');
  } finally { console.warn = warn; }
  assert.equal(language(), 'en');
  assert.equal(t('Show'), 'Show');
  assert.equal(await setLanguage('klingon', async () => ({ Show: 'x' })), 'en');
  assert.equal(t('Show'), 'Show');
});

test('the direction is right-to-left for Arabic only', async () => {
  await setLanguage('ar', async () => ({}));
  assert.equal(direction(), 'rtl');
  await setLanguage('ja', async () => ({}));
  assert.equal(direction(), 'ltr');
  await setLanguage('en');
});

test('a time of watching is written the way the language writes it (English stays "1 hour 7 minutes")', async () => {
  assert.equal(formatDuration(4020), '1 hour 7 minutes');
  assert.equal(formatDuration(7200), '2 hours');
  assert.equal(formatDuration(60), '1 minute');
  assert.equal(formatDuration(0), '0 minutes');
  assert.equal(minutesAgo(1), '1 minute ago');
  assert.equal(minutesAgo(3), '3 minutes ago');
  assert.equal(hoursAgo(1), '1 hour ago');
  await setLanguage('ru', async () => ({}));
  assert.equal(formatDuration(4020), '1 час 7 минут');
  assert.equal(formatDuration(25 * 60), '25 минут');
  await setLanguage('de', async () => ({}));
  assert.match(formatDuration(4020), /1 Stunde.*7 Minuten/);
  assert.match(minutesAgo(1), /vor 1 Minute/);
  for (const l of LANGUAGES) {
    await setLanguage(l.code, async () => ({}));
    for (const s of [0, 60, 3600, 4020, 86400]) assert.ok(/\d|[٠-٩]|[^\x00-\x7f]/.test(formatDuration(s)) && !/NaN|undefined/.test(formatDuration(s)), `${l.code} ${s}: ${formatDuration(s)}`);
    assert.ok(!/NaN|undefined/.test(minutesAgo(5) + hoursAgo(2)), l.code);
  }
  await setLanguage('en');
});

// A very small stand-in for a page, enough for applyDocument.
function fakeDoc(elements) {
  const doc = { documentElement: { lang: '', dir: '' } };
  const make = (e) => {
    const attrs = { ...(e.attrs || {}) };
    const el = {
      innerHTML: e.html ?? '', textContent: e.html ?? '',
      getAttribute: (n) => (n in attrs ? attrs[n] : null), setAttribute: (n, v) => { attrs[n] = String(v); }, hasAttribute: (n) => n in attrs, attrs,
    };
    // the stand-in is not a parser: a text set as text is escaped, as in a browser, so that a test can tell the two ways apart
    Object.defineProperty(el, 'textContent', { get() { return this.innerHTML.replace(/&amp;/g, '&'); }, set(v) { this.innerHTML = String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;'); } });
    return el;
  };
  const els = elements.map(make);
  const root = {
    ownerDocument: doc,
    querySelectorAll: (sel) => els.filter((e) => (sel === '[data-i18n]' ? e.hasAttribute('data-i18n') : e.hasAttribute('data-i18n-attr'))),
  };
  return { root, els, doc };
}

test('applyDocument translates the marked elements and attributes, keeps the English, and can change language again', async () => {
  const { root, els, doc } = fakeDoc([
    { html: '\n   Settings   page ', attrs: { 'data-i18n': '' } },
    { html: 'See <a href="/x">the list</a>.', attrs: { 'data-i18n': '' } },
    { html: 'untouched' },
    { attrs: { 'data-i18n-attr': 'title placeholder', title: 'Search', placeholder: 'Type here' } },
  ]);
  const catalog = { 'Settings page': 'Einstellungen', 'See <a href="/x">the list</a>.': 'Siehe <a href="/x">die Liste</a>.', Search: 'Suchen', 'Type here': 'Hier tippen' };
  await setLanguage('de', async () => catalog);
  applyDocument(root);
  assert.equal(doc.documentElement.lang, 'de');
  assert.equal(doc.documentElement.dir, 'ltr');
  assert.equal(els[0].innerHTML, 'Einstellungen');
  assert.equal(els[1].innerHTML, 'Siehe <a href="/x">die Liste</a>.');
  assert.equal(els[2].innerHTML, 'untouched');
  assert.equal(els[3].getAttribute('title'), 'Suchen');
  assert.equal(els[3].getAttribute('placeholder'), 'Hier tippen');
  await setLanguage('en');
  applyDocument(root);
  assert.equal(els[0].innerHTML, 'Settings page');
  assert.equal(els[1].innerHTML, 'See <a href="/x">the list</a>.');
  assert.equal(els[3].getAttribute('title'), 'Search');
  assert.equal(doc.documentElement.lang, 'en');
});

test('a translation with an entity or a tag is HTML, the way the key is: "Movies &amp; TV" shows one ampersand', async () => {
  const { root, els } = fakeDoc([
    { html: 'Movies &amp; TV', attrs: { 'data-i18n': '' } },
    { html: 'Plain', attrs: { 'data-i18n': '' } },
  ]);
  await setLanguage('de', async () => ({ 'Movies &amp; TV': 'Filme &amp; TV', Plain: 'Einfach' }));
  applyDocument(root);
  assert.equal(els[0].innerHTML, 'Filme &amp; TV');
  assert.equal(els[1].innerHTML, 'Einfach');
  await setLanguage('en');
});

test('the key of an HTML element: its inner HTML with the white space collapsed', () => {
  assert.equal(htmlKey('\n  a   <b>b</b>\n c  '), 'a <b>b</b> c');
});
