# Translating Vianney Content Blocker

For translators (people and programs). The extension and its website are translated into the 17 languages of dubia.cc:
`de en fr pl br es it ru tr el ar tl zh ko ja ro pt` (English is the original; `br` is Brazilian Portuguese, `pt` is European Portuguese, `zh` is Simplified Chinese,
`tl` is Tagalog/Filipino, `ar` is Modern Standard Arabic).

## What the project is

A browser extension that hides content on YouTube according to rules, for Catholics who want to guard their eyes and ears in the spirit of the Curé d'Ars (St. John Vianney).
It runs entirely on the user's computer. The rules follow the sins that the Curé d'Ars preached against (the commandments, impurity, detraction, calumny, rash judgment, ...), so many
texts use the **traditional Catholic vocabulary of moral theology and the catechism**. Use the established terms of the Catholic Church in your language (the ones of the traditional
catechism and of the Catholic Encyclopedia in that language), not secular paraphrases. When in doubt, think of how a priest of the traditional Latin Mass community would say it in that language.

## Tone

- Calm, plain, respectful. Never preachy, never ironic about the faith, never scolding the user. The settings page explains; it does not lecture.
- Address the reader politely and neutrally. Where the language has a formal and a familiar "you", use the **formal/polite** one (de *Sie*, fr *vous*, es *usted*, it *Lei*, ru *Вы*, tr *siz*, el formal plural, ro *dumneavoastră*/*dvs.*), but avoid pronouns altogether where the language lets you (infinitives, imperatives of a button: "Hinzufügen", "Ajouter"). pt/br: *você* or no pronoun; pt (Portugal): avoid *você*, use the third person or no pronoun. pl: no pronoun (imperative/infinitive). Be consistent inside one catalog.
- Buttons and menu items are short (1 to 3 words). Labels are not sentences: no full stop at their end unless the English has one. Keep the English capitalisation style of the language (German nouns capitalised, French/Italian/Spanish sentence case, ...).
- Keep roughly the same length as the English: the text lives in small boxes (phone width: 412 px). A language that is longer (German, Russian, Greek) should choose the shortest natural wording.

## Do not translate

- Names: `Vianney Content Blocker`, `Vianney`, `YouTube`, `Chrome`, `Brave`, `Firefox`, `Safari`, `Edge`, `Kev-0.6B`, `AdamCodd`, `Hugging Face`, `WebGPU`, `WebAssembly`, `GitHub`, and `Shorts` (YouTube's own name for them; a language may add its own word if YouTube does).
- Titles of sermons, books and persons in the rule sources (`Sur la Pénitence`, ...) and the names of authors on the Index (Kant, Renan, ...). The *Curé d'Ars* keeps its French name in most languages (de: *Pfarrer von Ars*, es: *Cura de Ars*, it: *Curato d'Ars*, pt: *Cura d'Ars* are the established forms; use them where established).
- Anything between backticks, file names, keyboard keys, URLs, numbers, `{placeholders}`.

## The mechanical rules (a checker enforces them: `node tools/i18n.mjs check <code>`)

1. **`{name}` placeholders stay exactly as they are** (`{n}`, `{time}`, `{total}`, `{channel}`, ...). Same names, same spelling, any position you need. Do not translate what is inside the braces.
2. **HTML tags stay exactly as they are** (`<a href="...">`, `<b>`, `<code>`, `<br>`), in the same order, with the same attributes. Translate only the text between them.
3. **Plural texts** (kind `plural`) are given as an object with the plural forms of the language, named as in CLDR / `Intl.PluralRules`:
   `de en es it pt br fr ro tr el tl`: `one` and `other` (French, Portuguese, Spanish, Italian also have `many` for large round numbers: give `one`, `many`, `other`; Romanian `one`, `few`, `other`); `pl`: `one`, `few`, `many`, `other`;
   `ru`: `one`, `few`, `many`, `other`; `ar`: `zero`, `one`, `two`, `few`, `many`, `other`; `zh ko ja`: a single string (or `{"other": ...}`).
   Each form may contain `{n}`. The checker tells you exactly which forms your language needs.
4. No empty translations, no spaces at the start or end, no line breaks.
5. Use the typographic quotes of the language (`„…“` de, `« … »` fr, `„…”` pl, `«…»` ru/es/it/el/tr, `「…」` ja/zh, ...) where the English has quotes.
6. Right-to-left (`ar`): write Arabic normally; keep Latin names and `{placeholders}` as they are (the page handles the direction).

## The break reminder: "fake video titles"

When someone has watched for a long time, the extension puts a card among the videos that looks like a video: a title, a picture with a word on it, and the channel *Vianney Content Blocker*.
The English titles are **strictly truthful** (the owner, 2026-12-14: literally true statements or plain invitations, "no risk of deception in itself"). Each title is either a true statement
(how long the video has been watched; that a break, water, a stretch or looking into the distance are good) or a plain invitation to take a break. Only the light *form* of a video title is kept.
When you translate them:
- Translate **plainly and naturally**. Do not add jokes, news flashes, plot twists, ratings, "autoplay", "buffering", doctors, scientists, experts, studies, numbers of people asked, "shocking", "you won't believe", or something that "happened to me". If the English is an invitation, yours is an invitation.
- Keep one or two words in CAPITAL LETTERS (the word the English capitalises) in languages that have capitals; a title may end in `!` or `?`. Keep brackets where the English has them.
- A title is **at most 100 characters** once `{time}` is filled in (`{time}` becomes something like "1 hour 7 minutes"; count 22 characters for it).
- The words *reminder* and *extension* do not appear in a title or a caption (nothing visible may say what the card is).
- The big words on the picture (captions, `BREAK?`, `STAND UP!`, ...) are **short, in capitals, at most 12 characters** (10 is better; one or two words).

## Context

Each text comes with `used` (the file and line where it is used: `options.html` is the settings page, `popup` the toolbar popup, `content/*` the words put into YouTube, `rules/*` the name, title and plain sentence of a rule,
`breaktitles.js` the titles of the fake videos). Open the file if a text is unclear.
Texts that are the same word in two places (`Show`, `Off`) are translated once: choose the wording that fits both.

## Glossary (English → use the established term in your language)

- rule, rules: a rule of the blocker. "Flag": mark something as matching a rule. "Flagged".
- hide / blur / dim / blank (the four things a rule can do to a card), mute (sound), mask (words of subtitles), warn (a warning over the video).
- Activity: the list of what the blocker did. Log. Allow list / Deny list (channels or videos always allowed / always hidden).
- thumbnail (the small picture of a video), subtitles/captions, comments, recommendations, Shorts, Clean up (a group of switches that remove parts of the page).
- break reminder (the card that suggests a break), snooze ("Remind me later"), dismiss.
- the local model ("model on this computer"), picture model (a small program that looks at thumbnails), download, delete.
- sins and moral terms (use the Catholic term): blasphemy, taking the Lord's name in vain, oath, cursing/imprecation, impurity, immodesty, detraction, calumny, rash judgment, tale-bearing, gluttony, anger, revenge,
  divination, the occult, atheism, indifferentism, Modernism, Freemasonry, spiritism, the Index of Forbidden Books.

## Answers to questions that translators asked (2026-12-14)

- **`{time}` and `{n}` are put in as they are** (`{time}` is the browser's own "1 hour 7 minutes" in the nominative; it cannot take a case ending). In languages with cases (pl, ru, el, tr, ...) build the sentence so that the time stands as a label ("Czas oglądania: {time}", "Время просмотра: {time}") or after a word that needs no case.
- **Buttons that copy YouTube's own interface** (Reply, Watch later, Add to queue, Like/Dislike this comment, the menu of the break card): use **YouTube's own wording in that language**, even if it is informal. Everywhere else (the settings page, the website, explanations): the polite register of the guide.
- A caption may keep an English word that is the natural word in that language (PAUSE, HELLO?); 12 characters is a hard limit, 10 is better.
- "Break reminder from {channel}: {text}" is a label for screen readers: it may say "reminder".
- Straight apostrophes are fine (the English has them); use the typographic quotes of the language for quotation marks.
- Polish: no pronoun, but 2nd-person imperatives ("wstań", "zrób") are fine.
- Greek capitals have no accents (ΜΑΤΙΑ, not ΜΆΤΙΑ).

## The website (`_data/i18n/<code>.json`)

The website has its own catalog per language, in the shape of `_data/i18n/en.json` (nested JSON; the English file is the original). Write `_data/i18n/<code>.json` with **exactly the same keys**, and translate only the values. Check it with `node tools/site-i18n.mjs check <code>` (keys, `{placeholders}`, HTML tags with their attributes, empty texts; it also lists long texts that are still English). The same rules of voice, vocabulary and register apply as above.

- **HTML inside a value stays**: `<a href="chrome://extensions" data-copy="chrome://extensions" data-hint="{hint}">`, `<em>`, `<br>`, `<kbd>` and entities such as `&amp;` are copied exactly (a check compares the tags with their attributes). Only the words between the tags are translated; the words may move around the tags to suit your grammar.
- **`{placeholders}`** (`{n}`, `{version}`, `{kb}`, `{hint}`, `{key}`, `{address}`, `{activity_url}`, `{settings_url}`) stay as they are, in any position.
- **Short texts, because they sit in a narrow sidebar or a one-line row**: `nav.*.title` (one or two words, at most about 14 characters if the language allows), `features.*.title` (one or two words), `features.*.sub` (at most about 9 words), `features.*.home` (at most about 6 words; it is a line under the heading `home.what` = "What it does", and in English each starts with a verb that follows "It": "Hides ...", "Lets you ..."; keep that shape where your language has one, otherwise a short phrase that reads naturally under that heading).
- **Never translated**: the name "Vianney Content Blocker" and "Vianney" as the app's name (in a sentence about the Saint, "Jean-Marie Vianney" is his name: keep the French form, with the saint's title as it is customary in your language), "Kev-0.6B", Chrome, Edge, Brave, Firefox, Safari, Android, iPhone, iPad, "Google Play", "SHA-256", "Shields", and every address (`chrome://...`, `brave://...`).
- **Names of things in the browsers' own screens** (Developer mode, Load unpacked, Brave Beta, Brave Shields, Trackers & ads blocking, Settings): use the words of that browser **in your language** as its menus show them, when you know them; otherwise translate plainly and keep the English name of the setting in parentheses only if the interface of that browser is not translated into your language.
- **`home.quote`**: the saint's own words. For French (`fr`) use his French exactly, from `sermons.md` line 10: "Nous devons mortifier nos yeux : ne rien regarder par curiosité, ni différents objets qui pourraient nous porter à avoir quelques mauvaises pensées", with one `<br>` after "curiosité,". For the other languages translate the French, using the English only as a help; keep the `<br>` at the same place of the sentence. `home.quote_by` names him and the sermon theme ("on penance").
- **`shots.*.alt`** describe the pictures of the Features page for a person who cannot see them. The pictures are the same in every language: **they show English YouTube and English labels** ("Show", "Occult and New Age", "Watching for 1 hour 7 minutes", "Vianney Content Blocker"). Translate the description, and keep the labels that are in the picture in English inside quotation marks, as in the English text.
- **`js.*`** are texts that the script writes into the page (`copy_failed` has `{address}`); **`layout.credits`** has two credits with links ("Background", "Icons"): translate the two words and keep the names and the links; keep "Très Riches Heures du duc de Berry" in French.
- Keep the lengths close to the English: the install page and the home page are deliberately short, and the checks of the website count words.
