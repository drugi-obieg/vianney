// The language of the extension: the settings page, the popup, and the words that the extension puts into YouTube (the warning, the break reminder, "Show").
//
// THE KEY OF A TEXT IS ITS ENGLISH WORDING. The code says  t('Show')  and  t('{n} rules on', { n })  and  tn('{n} hit', '{n} hits', n);  a catalog (src/i18n/<code>.js) maps the English wording
// to the wording of its language. A text without an entry is shown in English, so the English interface needs no catalog at all, and a missing translation is a text in English, never a blank.
//   - {name} in a text is replaced by params.name, in every language; a translation keeps the same {names} (tools/i18n-check.mjs and tests/i18n-catalogs.test.js check it).
//   - tn(one, other, n): the key is `other`; a catalog gives an object with the plural forms of its language (zero one two few many other, as Intl.PluralRules names them).
//   - N_('text') marks a text that is only written down here and shown later through t() (a list of titles, a table of labels): it returns the text and lets tools/i18n-extract.mjs find it.
//   - In HTML: data-i18n on an element translates its content (the key is the inner HTML with its whitespace collapsed), data-i18n-attr="title placeholder" translates those attributes.
//     applyDocument() does it; the English is kept in data-i18n-src so that the language can change again.
//
// 17 languages, the ones of dubia.cc (codes as there: br is Brazilian Portuguese, pt is European Portuguese, zh is Simplified Chinese).

export const LANGUAGES = Object.freeze([
  { code: 'de', tag: 'de', name: 'Deutsch', dir: 'ltr' },
  { code: 'en', tag: 'en', name: 'English', dir: 'ltr' },
  { code: 'fr', tag: 'fr', name: 'Français', dir: 'ltr' },
  { code: 'pl', tag: 'pl', name: 'Polski', dir: 'ltr' },
  { code: 'br', tag: 'pt-BR', name: 'Português (Brasil)', dir: 'ltr' },
  { code: 'es', tag: 'es', name: 'Español', dir: 'ltr' },
  { code: 'it', tag: 'it', name: 'Italiano', dir: 'ltr' },
  { code: 'ru', tag: 'ru', name: 'Русский', dir: 'ltr' },
  { code: 'tr', tag: 'tr', name: 'Türkçe', dir: 'ltr' },
  { code: 'el', tag: 'el', name: 'Ελληνικά', dir: 'ltr' },
  { code: 'ar', tag: 'ar', name: 'العربية', dir: 'rtl' },
  { code: 'tl', tag: 'tl', name: 'Tagalog', dir: 'ltr' },
  { code: 'zh', tag: 'zh-Hans', name: '中文', dir: 'ltr' },
  { code: 'ko', tag: 'ko', name: '한국어', dir: 'ltr' },
  { code: 'ja', tag: 'ja', name: '日本語', dir: 'ltr' },
  { code: 'ro', tag: 'ro', name: 'Română', dir: 'ltr' },
  { code: 'pt', tag: 'pt-PT', name: 'Português (Portugal)', dir: 'ltr' },
]);

export const DEFAULT_LANGUAGE = 'en';
/** The value of settings.language that means "the language of the browser". */
export const AUTO = 'auto';

export const isLanguage = (code) => LANGUAGES.some((l) => l.code === code);
export const infoOf = (code) => LANGUAGES.find((l) => l.code === code) || LANGUAGES.find((l) => l.code === DEFAULT_LANGUAGE);

/**
 * The language to use. `setting` is settings.language: a code, or 'auto' (or anything else) to follow the browser. `preferred` is the list of languages of the browser, best first
 * (navigator.languages). A language of the browser that has no catalog is passed over for the next one; none at all: English.
 * [choice] A bare "pt" (no country) gives Brazilian Portuguese, which most Portuguese speakers write; "pt-PT" gives the European one. Every "zh-..." gives Simplified Chinese.
 */
export function pickLanguage(setting, preferred = []) {
  if (isLanguage(setting)) return setting;
  for (const raw of preferred || []) {
    const tag = String(raw || '').toLowerCase().replace('_', '-');
    const base = tag.split('-')[0];
    if (!base) continue;
    if (base === 'pt') return tag === 'pt-pt' ? 'pt' : 'br';
    if (base === 'fil' || base === 'tl') return 'tl';
    if (base === 'nb' || base === 'nn' || base === 'no') continue;     // not translated: look at the next language of the browser
    if (isLanguage(base)) return base;
  }
  return DEFAULT_LANGUAGE;
}

/** Put the {names} of a text in: {n} becomes params.n. A name that is not in params stays as it is. */
export function fill(text, params) {
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (whole, name) => (Object.prototype.hasOwnProperty.call(params, name) && params[name] !== undefined && params[name] !== null ? String(params[name]) : whole));
}

/** A translator for one catalog (an object: English wording -> wording, or -> an object of plural forms) in one language (a BCP 47 tag, for the plural rules). */
export function makeTranslator(catalog = {}, tag = 'en') {
  let rules;
  try { rules = new Intl.PluralRules(tag); } catch (e) { rules = new Intl.PluralRules('en'); }
  const own = (key) => (Object.prototype.hasOwnProperty.call(catalog, key) ? catalog[key] : undefined);
  const t = (text, params) => {
    const v = own(text);
    return fill(typeof v === 'string' && v !== '' ? v : text, params);
  };
  const tn = (one, other, n, params) => {
    const v = own(other);
    let text;
    if (v && typeof v === 'object') text = v[rules.select(n)] ?? v.other ?? other;
    else if (typeof v === 'string' && v !== '') text = v;                      // a language without forms may give one string
    else text = n === 1 ? one : other;                                         // English
    return fill(text, { n, ...params });
  };
  return { t, tn, tag };
}

const state = { code: DEFAULT_LANGUAGE, tr: makeTranslator({}, 'en') };

/** The text in the language that is set. */
export const t = (text, params) => state.tr.t(text, params);
/** A text with a number: tn('{n} rule', '{n} rules', 3) */
export const tn = (one, other, n, params) => state.tr.tn(one, other, n, params);
/** Marks a text for the extraction tool and returns it: for a text that is shown later, through t(). */
export const N_ = (text) => text;

export const language = () => state.code;
export const languageTag = () => infoOf(state.code).tag;
export const direction = () => infoOf(state.code).dir;

/** The catalog of a language: src/i18n/<code>.js, an ES module with the catalog as its default export. */
export async function loadCatalog(code) {
  if (code === DEFAULT_LANGUAGE || !isLanguage(code)) return {};
  const module = await import(new URL(`../i18n/${code}.js`, import.meta.url).href);
  return module.default || {};
}

/** Use a language. A catalog that cannot be loaded leaves the text in English (and says so on the console), it never stops the caller. */
export async function setLanguage(code, load = loadCatalog) {
  const wanted = isLanguage(code) ? code : DEFAULT_LANGUAGE;
  let catalog = {};
  try { catalog = wanted === DEFAULT_LANGUAGE ? {} : await load(wanted); } catch (e) {
    console.warn(`[Vianney] no catalog for "${wanted}", English is used:`, e);
    state.code = DEFAULT_LANGUAGE; state.tr = makeTranslator({}, 'en');
    return DEFAULT_LANGUAGE;
  }
  state.code = wanted;
  state.tr = makeTranslator(catalog, infoOf(wanted).tag);
  return wanted;
}

/** Choose by the setting and the languages of the browser, then use it. */
export function initLanguage(setting, preferred = (typeof navigator !== 'undefined' ? (navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language]) : []), load = loadCatalog) {
  return setLanguage(pickLanguage(setting, preferred), load);
}

const collapse = (s) => s.replace(/\s+/g, ' ').trim();

/** Translate the HTML of a page that has data-i18n / data-i18n-attr (see the head of this file), and set <html lang dir>. */
export function applyDocument(root = document) {
  const doc = root.ownerDocument || root;
  const info = infoOf(state.code);
  doc.documentElement.lang = info.tag;
  doc.documentElement.dir = info.dir;
  for (const el of root.querySelectorAll('[data-i18n]')) {
    if (!el.hasAttribute('data-i18n-src')) el.setAttribute('data-i18n-src', collapse(el.innerHTML));
    const src = el.getAttribute('data-i18n-src');
    const text = t(src);
    if (collapse(el.innerHTML) !== collapse(text)) { if (text.includes('<')) el.innerHTML = text; else el.textContent = text; }
  }
  for (const el of root.querySelectorAll('[data-i18n-attr]')) {
    for (const name of el.getAttribute('data-i18n-attr').split(/\s+/).filter(Boolean)) {
      const mark = `data-i18n-src-${name}`;
      if (!el.hasAttribute(mark)) el.setAttribute(mark, el.getAttribute(name) || '');
      el.setAttribute(name, t(el.getAttribute(mark)));
    }
  }
}

/** The key of an element of HTML: what applyDocument and tools/i18n-extract.mjs both use. */
export const htmlKey = collapse;

// ---- numbers of time, in the language that is set (the browser's own rules for plurals and units: no catalog needed)

/** "1 hour 7 minutes", in the language that is set. */
export function formatDuration(seconds) {
  const tag = languageTag();
  const m = Math.round(seconds / 60);
  const h = Math.floor(m / 60);
  const r = m % 60;
  const unit = (n, name) => new Intl.NumberFormat(tag, { style: 'unit', unit: name, unitDisplay: 'long' }).format(n);
  const parts = [];
  if (h) parts.push(unit(h, 'hour'));
  if (r || !h) parts.push(unit(r, 'minute'));
  return new Intl.ListFormat(tag, { type: 'unit', style: 'narrow' }).format(parts);
}

/** "1 minute ago", in the language that is set. */
export function minutesAgo(n) {
  return new Intl.RelativeTimeFormat(languageTag(), { numeric: 'always' }).format(-n, 'minute');
}

/** "1 hour ago", in the language that is set. */
export function hoursAgo(n) {
  return new Intl.RelativeTimeFormat(languageTag(), { numeric: 'always' }).format(-n, 'hour');
}
