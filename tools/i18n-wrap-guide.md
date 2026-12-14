# Marking the texts of the extension for translation (for programmers)

Goal: every text that a person reads in the extension's interface can be translated into the 17 languages, **and the English interface stays byte-for-byte what it is now**
(the end-to-end tests read English texts). Read the head of `extension/src/shared/i18n.js` first: it defines `t`, `tn`, `N_`, `data-i18n`, `data-i18n-attr`.
The key of a text is its English wording; a catalog maps it to another language; a text without an entry shows in English.

## What gets translated, what does not

Translate (mark): everything a user can see or hear in the interface: labels, buttons, headings, paragraphs of help, placeholders, `title=`/`aria-label=` attributes, status lines, error and
empty-state messages that appear on a page, confirmation dialogs (`confirm()`/`alert()`), texts put into YouTube pages (warning overlay, "Show"/"Hide" buttons, banners), the names/titles/descriptions
of settings, groups of rules, models, actions ("hide", "blur", ...), surfaces ("feed card", "comment", ...), the toolbar popup, the Activity (log) page's headings and the sentence parts it builds.

Do NOT translate: code identifiers, element ids/classes, storage keys, message `type` strings, values of `<option value>`/`data-*` that code reads, CSS, URLs, file names, console output (`console.log/warn/error`),
developer-only debug output (`settings.debug` things), exceptions that only a developer sees, the English **rule texts that are data** (the questions `ask`, word lists, `example:` lines), and the rule file texts
`title:`/`name:`/`plain:` (those are found by the extraction tool in `extension/rules/*.rules`; you only make the code that SHOWS them call `t()` on them: `t(rule.title)` with `// i18n-dynamic` on that line).
Brand and model names (`Vianney Content Blocker`, `Kev-0.6B`, `AdamCodd`, `Hugging Face`, `YouTube`, `WebGPU`, ...) stay as part of a bigger text but are not texts of their own.

## JavaScript

```js
import { t, tn, N_ } from '../shared/i18n.js';      // path relative to the file (the module is extension/src/shared/i18n.js)
button.textContent = t('Show');
el.textContent = t('{n} of {total} rules on', { n, total });          // never `${n} of ${total} ...` inside the text, never fragments pasted together
el.textContent = tn('{n} rule', '{n} rules', n);                       // numbers: singular, plural (the key is the plural), the count; {n} is filled in
const LABELS = { hide: N_('Hide'), blur: N_('Blur') };               // a text only written down here and shown later: N_() at the definition ...
label.textContent = t(LABELS[action]);                               // ... t() where it is shown; mark that line with  // i18n-dynamic
```

- The first argument of `t()` / `tn()` / `N_()` must be ONE string literal ('...', "..." or a template without `${}`). No `+`, no variables, no `${}` in the text: the tool that finds the texts cannot read those. A
  dynamic call that cannot be a literal (the text comes from a table made with `N_()`, or from a rule file) gets the comment `// i18n-dynamic` on the same line.
- Whole sentences, never fragments: a translator must be able to reorder the words. "Watch time this day: {time} · next reminder at {next}" is one text with `{time}` and `{next}`.
- Put dynamic parts in `{name}` placeholders (letters, digits, underscore) and pass them as the second argument. Numbers that read as words ("1 hour 7 minutes") come from `formatDuration()` of the module (`Intl`).
- Do not translate and re-join pieces of a sentence that a person writes (their own text from a text box), only your own wording around it.
- Keep punctuation and spacing in the text exactly as it is now (a trailing "…" or ":" belongs to the text). Keep capitalisation.
- A text that appears at two places is marked at both (same literal): it is one entry.
- Module-level constants evaluated at import time (before the language is loaded) must not call `t()`: use `N_()` there and `t()` at the point of use.
- English output must not change: for the English language `t(x)` returns x with `{names}` filled in.

## HTML

Mark an element whose whole content is translatable text with `data-i18n`: `<h2 data-i18n>Settings</h2>`. The key is its inner HTML with the white space collapsed, so a line of text with a `<a>`, `<b>`, `<code>`, `<br>` inside
works too (the translator keeps the tags). Rules:
- Only mark an element when ALL of its content is the text (plus inline tags). If it holds other elements (buttons, inputs, spans with ids that code writes to), wrap the text in a `<span data-i18n>` of its own.
- Attributes: `data-i18n-attr="title aria-label placeholder"` translates those attributes of the element (the key is the attribute's value). `<title data-i18n>` is allowed.
- Write the HTML the way the browser serialises it (double quotes, `<br>` not `<br/>`, `&amp;` for `&`), because the key is compared with the browser's `innerHTML`.
- Do not mark elements whose text code overwrites at run time (then mark the JS that writes it instead); do not mark `<script>`/`<style>`.
- Text that only a developer sees (hidden test hooks) stays unmarked.

## Checking your work

- `node --check <file>` for each changed JS file; `npm test` must stay green (it includes `tests/i18n-lib.test.js`, which finds every text and refuses a call it cannot read).
- `node tools/i18n.mjs summary` shows the number of texts the tools find (it grows as you mark). A line that the tool reports as "dynamic" is an error to fix or to mark `// i18n-dynamic` where legitimate.
- Texts that should be in the interface but the tool does not find are the bug: grep your files for remaining visible English (`textContent =`, `innerHTML`, template literals, `title:`, `label:`, `placeholder`, `alert(`, `confirm(`, `.title =`, `aria-label`).
- Do not run the translation tools (`todo`, `merge`); other people translate after you. Do not edit `extension/src/i18n/*.js`.
