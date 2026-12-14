// Extension description shown on the browser's store pages and extension list (manifest "description", in
// _locales/<code>/messages.json). It is defined here so the translation tools find it like every other text;
// tools/make-locales.mjs turns the catalogs into the _locales folders.
// Chrome limits the description to 132 characters in every language (tests/locales.test.js).
import { N_ } from './i18n.js';

export const STORE_DESCRIPTION = N_('Hides YouTube content you decided against, using rules you write in plain text. Everything runs on your machine.');
export const STORE_DESCRIPTION_MAX = 132;
