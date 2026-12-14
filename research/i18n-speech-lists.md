# The "Swearing and cursing" rules in 16 other languages (0.7.1)

The five speech rules (`lords_name`, `oaths`, `blasphemy`, `renunciation`, `curses_imprecations`) used English word lists only. 0.7.1 adds a block for each of the 16 other languages to the six word lists
(`extension/lexicon/{lords_name_strong,lords_name_bare,oath_cues,blasphemy_terms,renunciation_cues,curses_imprecations}.txt`), each under a comment line `# --- language: <code> ---`.

## How it is built

- **Entries.** One run per language (a model, with `tools/speech-languages-guide.md`) wrote the entries and the test sentences in the scratch folder, in plain text. `node tools/speech-languages.mjs merge <code> <file>` checks them
  and writes them into the repository as `b64:` lines (the same storage as the English lists: `tools/samples.mjs`, `npm run samples:check`). The plain files stay outside the repository.
- **Tiers.** The weights are the tiers of the English lists: 0.95 flags on the words alone (only what is never innocent: a vulgar blasphemy, "goddamn"-like words), 0.75 and 0.50 are cues for the on-device model
  (without the model they do not flag; 0.50 stays below the model's band at the default sensitivity), 0.15 for the bare names and the loosest cues.
- **Samples.** `tests/fixtures/speech-samples.json` holds, for every language and rule, 6 or more sentences to flag and 5 or more to spare (stored as `b64:`). `tests/speech-languages.test.js` runs them against the real rules:
  every sentence to flag reaches its rule (by the words, or by the model band); no sentence to spare, from any language or from the English rules, is flagged by the words of any language; the English examples still flag.
- **Matching.** Words are matched on tokens, accents removed, case ignored. Chinese and Japanese have no spaces, so their entries are substring regexes; Korean, Russian, Polish, Turkish, Greek and Arabic use `*` prefixes or spelled-out forms.
  The cost is small: 0.03 ms for the five rules on a comment of 100 words.
- **The model.** The questions put to the on-device model are still English; how well Kev-0.6B answers them for text in other languages has not been measured.
- A rule's own examples and spared titles (shown in the settings, and used as examples for the model) are still English only.

## Counts (entries per list: strong / bare / oaths / blasphemy / renunciation / curses)

de 149/10/56/174/104/148 · fr 98/6/49/95/70/83 · pl 127/10/64/88/174/166 · br 67/8/43/72/69/68 · es 66/7/52/65/85/71 · it 127/8/54/139/95/136 · ru 273/6/139/513/230/639 · tr 38/10/34/41/37/55 ·
el 49/12/52/60/67/76 · ar 250/29/174/292/316/333 · tl 63/9/58/96/222/68 · zh 57/9/55/67/74/72 · ko 98/10/83/190/186/100 · ja 33/10/28/37/37/35 · ro 67/9/83/143/75/89 · pt 78/7/58/95/94/68.

## What each run was unsure of

The doubtful entries are not quoted here: the repository does not show these words in plain sight (`tools/samples.mjs`). `node tools/speech-languages.mjs show <code>` prints one language's entries and samples, decoded, to the terminal, for a native reader to go through.
What the runs flagged, by kind:

- **Vulgar blasphemies written from memory or built from a pattern** (a name of God, Christ, Mary or a saint joined to an obscenity): every language has some, and several runs said they knew few real, fixed idioms (German, Polish, Romanian, Japanese, Tagalog, Turkish, Arabic, Korean, Chinese:
  the 0.95 entries there are mostly patterns). Italian and Spanish have famous ones and a few regional forms that were written from memory (Italian: several regional bestemmie; Spanish: a River Plate form and a few "me cago en …" variants).
  A native reader should confirm that they are real and that they are never innocent, since 0.95 flags on the words alone.
- **Exclamations that are also prayers or ordinary speech**, held at 0.75 or 0.5 so that the model decides or they act only at a more sensitive setting: "my God" and "oh my God" in several languages (German: the Act of Contrition and Psalm 22 begin with it; Spanish; French;
  Chinese: it opens Protestant prayers), "ai meu deus" (Brazilian, held at 0.95: confirm), "thank God" forms, Arabic oaths and thanks (left out or held low on purpose: يالله, يلا, الحمد لله, إن شاء الله, ما شاء الله), Turkish "Allah allah" (0.5: it also occurs in dhikr), French "wallah" (0.5, a policy call).
- **Single words and prefixes above 0.15**, kept because they are never innocent: Italian "oddio", "perdio" and the glued forms people write (prefixes); German `jessas*`, `jesses*` (the second also catches the genitive of the name Jesse), `herrje*`, `sakra`;
  Spanish: one glued vulgar blasphemy written as a single word; Polish "dalibóg"; Tagalog `jusko*`, `susmi*`; Korean 28 warnings, all such words; Turkish four curse words that never stand in a prayer. A prefix catches more than its stem: check each one.
- **False friends that decided a weight**: Brazilian and European Portuguese "Jesus" (the footballer Gabriel Jesus, the coach Jorge Jesus: any entry with the bare name stays at 0.75); the French and Spanish words for the host that are also the name of the Roman port (only inside phrases, or at 0.75);
  Romanian "pe Dumnezeu" (an object marker: 0.15); Russian бог, господь and христос are spelled out in their case forms, not `*`, so that богатый, господин, Христина and Христофор are not caught; Turkish has no `sik*` prefix (a prayer typed without Turkish letters would match);
  one Italian 0.95 form would also catch a phrase about the Egyptian god Anubis; Chinese and Japanese use no bare 神 and watch 神経, 精神, 阪神, 女神.
- **Folding collisions** (the matcher removes accents and folds some letters): Turkish ö to o ("ölürsün" and "olursun" are the same text, "God is dead" could not be covered); Polish ł is kept, so every ł word has a plain-l spelling too; Arabic entries are expanded into the spellings people type (hamza forms, ي/ى, ة/ه), which is why those lists are long.
- **Weights above the English tiers**: Korean (a curse at 0.95), Arabic (a curse at 0.95), Japanese loanword exclamations at 0.95 (the same as English "omg"); Japanese 死ね at 0.75 (also a gamers' word); Chinese 天杀的, 不得好死, 天打雷劈 at 0.75 (they also occur in narration).
- **Not spared on purpose**: no sentence about the singer Madonna is a sample to spare (the stage name itself mocks the Virgin, the owner pointed out); a place, a painting or a statue of that name is.

## Not covered

Regional and dialect forms beyond what is listed above, Latin-letter spellings of non-Latin languages (Greeklish, Arabizi beyond about 25 Arabic entries, pinyin), masked spellings, stretched spellings, words split by other text, Catalan, Galician, Ukrainian and Belarusian, and the insults against single saints.
