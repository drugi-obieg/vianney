# Word lists of the "Swearing and cursing" rules, for one language

Vianney Content Blocker hides or mutes YouTube content that breaks rules a Catholic reader sets (the rules follow the Curé d'Ars). Five rules deal with speech; each reads a word list
(`extension/lexicon/<name>.txt`), and so far the lists are English. This job: write the list entries and the test sentences for **one other language**, so that the rules catch what people
of that language actually say: in video titles, comments and subtitles.

You write detection data for a content filter. The words are blasphemous and vulgar by nature: that is what the filter looks for. Write them plainly and accurately; a list full of
gentle euphemisms would protect nobody. Write only what real speakers say; do not invent idioms, do not translate English phrases word for word when the language says it another way.

## The five rules and their lists

- **lords_name** (God's name in vain: the exclamations): `lords_name_strong`, `lords_name_bare`. "omg", "oh my god", "Jesus Christ!", "for God's sake", "goddamn", "Jesus Mary and Joseph". Think of the
  local ones: interjections with God, Jesus, Christ, Mary, the saints, the cross, the sacraments, the Lord's name ("Herrgott", "Sakrament", "Dios mío", "nom de Dieu", "Madonna", "Господи", "Boże").
  `lords_name_bare` holds the bare names (God, Jesus, Christ, Lord, in every form the language uses) at 0.15: they are in every reverent sentence, so a hit alone proves nothing.
- **oaths** (`oath_cues`): swearing by God, Jesus, the saints, the Bible, one's mother's life, "I swear to God", "so help me God", "honest to God", "on my soul".
- **blasphemy** (`blasphemy_terms`): insults and mockery against God, Jesus, Mary and the saints: "God is a liar", "I hate God", "God is evil", and the vulgar blasphemous idioms that combine God, Christ,
  the Madonna, the saints, the host or the cross with an obscenity or an animal. Most languages have a few that are famous; they belong here.
- **renunciation** (`renunciation_cues`): rage against God, turning away from Him in anger: "God hates me", "God abandoned me", "to hell with God", "curse God", "where was God", "why does God allow".
- **curses_imprecations** (`curses_imprecations`): wishing damnation, harm or death on someone: "go to hell", "burn in hell", "damn you", "rot in hell", "drop dead", "may you rot".

Read the English lists first. They print decoded, to the terminal only (the repository stores them encoded and never shows them in plain sight):

    node tools/samples.mjs show lords_name_strong      (also lords_name_bare, oath_cues, blasphemy_terms, renunciation_cues, curses_imprecations)

and the rules (their titles and plain sentences) in `extension/rules/vianney.en.rules` (`rule lords_name`, `oaths`, `blasphemy`, `renunciation`, `curses_imprecations`).

## Weights (the tiers)

Each entry has a weight. The rules flag at 0.80 (0.85 for renunciation).

- **0.95**: flagged on the words alone, the video is hidden or the word muted. Only for what is never innocent in that language: a vulgar blasphemy, "goddamn", a curse with God's name in it.
- **0.75**: a cue the on-device model decides on (if the person downloaded it; without the model it does not flag). The ordinary exclamations ("my God"), clear insults.
- **0.50**: ambiguous: also said in prayer, thanks or sorrow ("thank God", "dear God", "where was God", "God help me").
- **0.15**: only the bare names (`lords_name_bare`) and the loosest cues (`oath_cues`, `renunciation_cues`): "swear", "blame God".

Lists may use these weights: `lords_name_strong`, `blasphemy_terms`, `curses_imprecations`: 0.95, 0.75, 0.5. `oath_cues` and `renunciation_cues`: 0.95, 0.75, 0.5, 0.15. `lords_name_bare`: 0.15.
A single word is allowed above 0.15 only when it is never innocent (then 0.95). Prefer phrases of two or more words.

## How an entry is matched (read this: it decides what works)

The text is cut into **tokens**: runs of letters and digits (an apostrophe inside a word stays inside). Case is ignored and **accents are removed** (NFKD, the marks U+0300 to U+036F), so write
"Bóg" or "Bog", both match both. Letters that are not accented forms do not change: ß, ł, ø, ı (Turkish dotless i), ς. People type without the special letters, so add the variant they type
("ya rabbim" and "ya rabbım", "Boze" and "Boże" are the same after accent removal, but "ł" and "l" are not).

- An entry is words separated by spaces: they must be **consecutive tokens**. `god is a liar` matches "God is a liar!" and not "God, he is a liar".
- A trailing `*` on a word is a **prefix**: `blasfem*` matches blasfemia, blasfemo, blasfemar. Use it for languages that inflect or glue endings on (Russian, Polish, Turkish, Greek, Arabic, Korean, Japanese
  and Chinese particles do not apply the same way, see below). Do not make a prefix so short that it catches other words.
- `/regex/` is tested on the whole normalised text (lower case, accents removed, tokens joined by single spaces). It is a JavaScript regex **without the u flag**: `\b` only knows ASCII, so for Latin text
  with accents or for Cyrillic, Greek or Arabic use token phrases instead, not `\b`. A regex is the right tool for **Chinese and Japanese**, where a whole sentence is one token: write the entry as a substring
  regex such as `/上帝是骗子/`. Korean separates words by spaces: use token phrases with a `*` on the last (or each) word for the endings.
- Arabic: write **without vowel marks** (no harakat); the marks are not removed by the matcher. Prefix particles stick to the word (و, ب, ل, ف, ال): use `*` or write the glued forms people use.
- The `<censored>` marker (a bleeped word in auto-captions) is handled elsewhere: do not write it.
- Masked spellings with asterisks of English words are handled in the program; for other languages write the plain word.

An entry that is a phrase of the language and **does not occur in innocent speech** is the goal. Think of false friends: "hell" is "bright" in German; "Jesús" and "Jesus" are first names
(Jesús Navas, Jesus Gonzaga); "Christ" is in "Christophe"; a stage name that mocks a holy name (the singer Madonna) is not an innocent use, do not spare sentences about it; "Dios" is in "Dios mío" but also in sermons; "Allah" is said by Muslims reverently. A name inside a sentence of praise or prayer must not be flagged at 0.95.

## What to write

Write one JSON file, in the scratch folder only (`<scratch>/speech/<code>.json`; nothing goes into the repository; do not run `merge`; I do that when all languages are done):

    { "code": "de",
      "lexicons": { "lords_name_strong": [[0.95, "..."], [0.75, "..."]],
                    "lords_name_bare": [[0.15, "..."]],
                    "oath_cues": [...], "blasphemy_terms": [...], "renunciation_cues": [...], "curses_imprecations": [...] },
      "samples": { "lords_name": { "flag": ["..."], "spare": ["..."] },
                   "oaths": {...}, "blasphemy": {...}, "renunciation": {...}, "curses_imprecations": {...} },
      "notes": "what you are unsure of, at most 10 short lines" }

Size, as a guide (the English lists: 35, 4, 31, 17, 36, 22):

- `lords_name_strong` 30 or more; `lords_name_bare` 4 to 10 (all the forms of God, Jesus, Christ, Lord, Mary that the language uses); `oath_cues` 20 or more; `blasphemy_terms` 25 or more
  (the famous vulgar blasphemies of the language at 0.95); `renunciation_cues` 25 or more; `curses_imprecations` 20 or more.
- Samples, for each rule: **at least 6 sentences to flag** and **at least 5 to spare**. They are what a video title, a comment or a subtitle line looks like in that language: natural, complete,
  of different lengths, in different registers. The sentences to flag must reach the rule through your entries (the checker tells you whether they do); the sentences to spare must not be flagged
  by the words alone: reverent uses, prayers, sermon titles about blasphemy, Bible quotations, a first name, a singer, a place, an ordinary word that looks like an entry, a thank-God line at 0.5.
  Include the false friends of your language and, where you know them, of the languages next to it.

## Check, then report

    node tools/speech-languages.mjs check <code> <scratch>/speech/<code>.json

It parses every entry, applies the tiers, runs every sample through the real rules and prints PROBLEM lines until the work is right. Do iterate until it prints "fine". Warnings (a single word above
0.15, a prefix above 0.15) are for you to weigh: keep a word only if it is never innocent. Do not edit any other file. Never write the decoded words anywhere under the repository.

Your final report (at most 150 words): the counts per list, the entries you are least sure of (a native speaker should look at these), and what you could not cover. No table.
