# Translator notes (0.7.0)

The 16 translations (extension: `extension/src/i18n/<code>.js`, 679 texts each; website: `_data/i18n/<code>.json`, 99 strings each) were made by a model, one run per language, with
`tools/i18n-guide.md` as the style guide. Nobody who speaks these languages has read them yet. This file collects what each run was unsure of, so that a native
reader (best: a Catholic one) can check those places first. The checkers (`node tools/i18n.mjs check`, `node tools/site-i18n.mjs check`, `tests/i18n-catalogs.test.js`)
only prove that every text is there, that `{names}` and tags match, that the plural forms are right and that the break reminder fits its card. They do not prove that
the wording is good.

## What nearly every language reported

- **The words of the faith.** The rule names were translated from the English wording and, where the Curé's text (`sermons.md`) gave a phrase, from his French. Terms with no fixed
  equivalent that several runs flagged: tale-bearing, detraction against calumny (easily swapped), rash judgment, "lewdness and immodesty" against "impurity", and "swearing and cursing"
  (the group also holds oaths, so "swearing" is the narrow word in some languages). Please check the 40-odd rule titles and names first.
- **The saint's name.** The guide says to keep the French "Jean-Marie Vianney" on the site. de/es/it/pl/ru/tr/ro use that form; ja, ko, zh and el use the established local form.
  The Curé d'Ars is written the way each run thought most Catholic ("Ars Papazı" in Turkish may sound Orthodox or Protestant; "Peder"/"Rahip" are the alternatives).
- **YouTube's, Chrome's and Brave's own words** (sidebar names, "Developer mode", "Load unpacked", "Brave Shields & privacy", "Trackers & ads blocking", the YouTube prompt
  "Recommendations not quite right?") are from memory in every language. They were not compared with the real screens. Tagalog keeps the English names in brackets.
- **"On-device AI"** became "local AI" in most languages (short enough for the sidebar and the site's two-word titles); "Sensitivity" is a threshold (a lower value flags more), so
  ja, ko and zh use a word for "threshold" and de/ko/ja say "lower the value". If you prefer the literal word, it is a find-and-replace in the catalog.
- **Number formats.** The texts written by hand use the language's decimal comma and thousands separator ("0,9654", "20 000"); the numbers that the program writes (`toFixed`, percentages)
  keep the English dot. A screen can therefore show both. Making the program format them with `Intl` is a small follow-up.
- **Quotation marks and names of authors.** Index authors are kept in Latin letters in most languages and written out (katakana, Hangul, Cyrillic, with the Latin name in brackets in zh)
  in ja, ko, ru and zh, against the guide. Quotes use each language's own marks (« » for fr/pt/tr/ar, 「」 for zh and ja, and so on).
- **Fit.** Nobody saw the text in its box. The longest labels (the sidebar is 212 px, the phone 412 px) were checked by the e2e scenario `i18n` for overflow, not for beauty. Several runs
  said "Break reminder" is three words in their language where the site wants one or two (de, es, fr, pl, pt, ro, tr, el).

## Problems in the English that the runs reported (and what was done)

- **"…a clear no overrules it (it is for what must not flag a warning against the same thing)"** (`options.js`, "Model confirms") was garbled; every run guessed. Reworded to
  "(this is for rules that must not flag a warning against the same thing)", the key renamed in all catalogs with the translations kept.
- **Sentences put together from pieces** (`examplecheck.js`: `{who} {changes}.`, `{a} and {b}`): a verb cannot agree with both "the models" and "Kev-0.6B". All runs wrote
  "{who}: {changes}." with noun phrases. The joiners `, `, `; `, ` · ` and " and " are still English-shaped.
- **A count in front of a noun in a plain text** ("{n} flagged today", "{n} checked since {date}", "{n} marked wrong", "{count} gory at {level} or more") is wrong for n = 1 in most
  languages; the runs rewrote them as "Label: {n}". Making them `tn()` plurals would be cleaner.
- **One word, several places.** "Blocked" is the list heading and the badge on a card; "Hide" a popup group, an action and a button; "Flagged" a heading and a label; "Check" a group and a button.
  Each has one translation.
- **Entities in keys.** "Movies &amp; TV", "Suggestions &amp; banners", "Video title &amp; description" carry an HTML entity in the key. Most runs wrote "and" in their language to be
  safe; `applyDocument` now treats a translation with `&` or `<` as HTML, like the key.
- **Units.** `megabytes()` writes "MB" and `gib()` "GiB" in English. The French run wrote "Mo/s" by hand in one text; it was set back to "MB/s" so that a screen does not show "Mo" next to "MB". "Mo" (and "МБ", "ميغابايت" …) needs the program to format sizes with `Intl`.
- **Right-to-left.** The Arabic run wrote "0 on the right, 1 on the left" for the histogram and "←" for "→", because the page mirrors; if the chart is ever forced to `direction: ltr`, change the text back.
- **Strict / Balanced / Lenient.** The Chinese run noted that "Strict" is 90 % and flags fewer than "Lenient" (50 %): the English labels may read inverted. Not changed.

## Per language: what to check

- **de.** "Unkeuschheit und Schamlosigkeit", "Unkeusche Anblicke", "Unschamhafte Kleidung"; "Ehrabschneidung" (the Catechism says "üble Nachrede"); "Modernismus, die Zusammenfassung aller
  Häresien" (the official wording of Pascendi may be "Sammelbecken"); "Fluchen und Verwünschen" next to "Gotteslästerung"; "Lokale KI"; "Gegenbeispiele" for spared lines; "Strauß".
  Brave names "Tracker- & Werbeblockierung" and "Brave Shields & Datenschutz" unverified.
- **fr.** "signalé" for flagged (could read "reported to someone"; "repéré", "détecté"); "IA locale"; "Caviarder" for mask; "Rapporter les propos d'autrui" for tale-bearing (a priest should
  check); the Curé's own phrases are used where his text had them; "Plus de YouTube", "Section Explorer", "Films et séries"; Chrome "Charger l'extension non empaquetée".
- **pl.** "Roznoszenie wieści" (no firm term; "Donosicielstwo" would mislead); "Wykrywa" in rule sentences and "oznaczone" for the state; "Przysięgi i przekleństwa";
  "Nieczystość i nieskromność"; "św. Jean-Marie Vianney" (usual: "Jan Maria Vianney"); "wyjątki" for spared lines; levels "brak / lekki / silny".
- **br.** "Impureza e imodéstia"; "Palavrões e maldições" (stricter: "Juramentos e maldições"); "Mexerico" (old-fashioned; "Intriga"); "São Jean-Marie Vianney" (usual: "São João Maria
  Vianney"); "IA local"; "Filmes e TV"; Chrome "Carregar sem compactação"; Brave "Bloqueio de rastreadores e anúncios".
- **pt (European).** "assinalar" for flag ("sinalizar"); "Detração e maledicência", "Mexerico"; "Mentiras para enganar ou divertir"; "secções" for shelves collides with "Secções" in the settings
  sidebar; "Carregar descompactada" (least sure); "Modo de programador"; nav title "Funções" against heading "Funcionalidades"; "Código-fonte"; mixed infinitive and formal imperative.
- **es.** "Detracción y murmuración" (the Catechism: "maledicencia"); "Llevar chismes" (technical: "susurración"); "Impureza e inmodestia"; "equipo" for computer (Spain: "ordenador");
  "Enter" on the keyboard (Spanish keyboards: "Intro"); "Esto fue un error" may sound like the user's mistake; "Películas y TV"; thousands as "20 000" with a no-break space; "san Jean-Marie Vianney" (usual: "San Juan María Vianney").
- **it.** "Segnala/segnalato" (YouTube's "Report"); "Bestemmie e imprecazioni" (drops "swearing"; "Giuramenti e imprecazioni"); "Maldicenza" for detraction; "Riferire le parole altrui";
  "Impudicizia e immodestia" ("Impurità e immodestia"); buttons in the "tu" imperative; "IA locale"; "san Jean-Marie Vianney" (usual: "san Giovanni Maria Vianney"); "Brave Shields e privacy".
- **ru.** «Арсский кюре»; «святой Жан-Мари Вианней» (Catholics: «св. Иоанн Мария Вианней»); authors transliterated; «Брань и проклятия»; «Клятва Богом» (more traditional «Божба»); «Отмечено» for flagged
  ("Сработать"); «Журнал» for Activity; "Allow & Block" «Разрешить и блокировать» (23 characters, may wrap); MB kept in Latin; "Playables" and "Labs" left untranslated.
- **tr.** "Ars Papazı" (see above); "Tanrı'ya küfür" overlaps "Küfür ve lanet"; "Peşin hüküm"; "Gıybet", "İftira"; "edebe aykırı" for indecent; "Mezhepler" for sects ("tarikat" means an order);
  "Laf taşıma"; "Index'te"; vowel harmony after apostrophes ("Kev-0.6B'yi", "Vianney'nin"); "Paketlenmemiş öğe yükle"; "%75"-style percentages could not be written because `{percent}` carries the sign.
- **el.** "ΤΝ στη συσκευή" (abbreviation for the sidebar); "Ίνδεξ" for the Index; "Καταλαλιά", "Επιπόλαιη κρίση" (no catechism term known); "Βρισιές και κατάρες" is colloquial; "νεκρώνουμε τα μάτια
  μας" for "mortifier nos yeux"; "επισημαίνω" for flag; "Επιτρεπόμενα και αποκλεισμένα" (29 characters) wraps in the sidebar; "Πεδίο ελέγχου" for Scope is a guess; "Παναγία".
- **ar.** "رصد" for flag; "الغيبة" (Islamic overtones), "الافتراء", "النميمة", "الإكليروس", "خوري آرس"; "الأسبيريتية" and "تحضير الأرواح"; "الحداثوية"; index "فهرس الكتب المحظورة"; the sidebar title
  "الذكاء الاصطناعي على الجهاز" (27 characters) wraps; Latin names, URLs and `{placeholders}` inside Arabic sentences were not seen rendered.
- **tl.** "Paninira" and "Paninirang-puri" for detraction and calumny (may be swapped); "Pamumusong"; "Pagdadala ng sabi-sabi" (made up); "Galit" for anger; "Hesus" or "Jesus"; "na-flag" in the
  settings and "Tinutukoy" in the rule sentences; "panuntunan" for rules; Chrome and Brave menu names kept in English in brackets; "kayo/ninyo" without "po"; `one` and `other` of every plural carry the same wording on purpose.
- **zh (Simplified).** 标记门槛 for sensitivity (灵敏度 is the alternative); 「」 quotes (mainland standard: “”); "毁谤" and "诽谤" (easily confused); "妄断"; "搬弄是非"; "宗教无差别论"; "招魂术";
  "圣若望·玛利亚·维雅纳"; "本地 AI"; "活动记录" for Activity; "精简页面" for Clean up; the composed sentences of the example check have no space around `{who}` and `{where}`.
- **ko.** 합쇼체 on the settings page and the site, 해요체 in the break cards (older); "가톨릭" not "천주교"; "하느님", "유다교"; "탐지" for flag; "험담", "중상", "경솔한 판단", "이간질"; "성 요한 마리아 비안네";
  "화면 정리" for Clean up; authors in Hangul; "민감도 값을 낮추세요"; Chrome and Brave menu names from memory.
- **ja.** しきい値 for sensitivity (感度 would read backwards); 検出 for flag; "聖ヨハネ・マリア・ビアンネ"; authors in katakana; 陰口 and 中傷; "不適切" for indecent pictures; "宗教無差別主義", "近代主義", "心霊主義";
  "オンデバイスAI"; the long labels "休憩リマインダー" and "次のタイトルの棚を非表示" need a look at 412 px; the YouTube and Chrome menu names are guesses.
- **ro.** "semnalat" for flagged ("marcat"); "Defăimare", "Calomnie", "Judecată temerară" (as remembered from the Catechism); "Aducerea de vorbe" (own pick); "Înjurături și blesteme" (coarse; "Jurăminte și
  blesteme" too narrow); "IA pe dispozitiv"; "Ce se verifică" for Scope; buttons as verbal nouns and prompts as polite imperatives; "{n} de reguli" is right only from 20 up (the pack has 42);
  comma-below diacritics only.

## Not translated on purpose

- The pictures of the Features page (they show the extension in English: ≈ 7 MB more for 16 more sets); their descriptions are translated and say that the labels in the picture are English.
- The rule texts themselves (the example and spared lines, the word lists, the questions put to the models): they are English, as are the YouTube pages they are written against. They are stored as `b64:` in the repository
  (`tools/samples.mjs`); no non-English sample or word list exists yet. `tools/samples.mjs` now covers every `*.rules` file and every word list under `extension/lexicon/` (also in sub-folders), so a
  language pack added later is checked by `npm run samples:check`, by the tests and by the CI job like the English one.
- Rule-parser messages, model error text, brand and model names.
