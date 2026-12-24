# Vianney Content Blocker

A browser extension, mainly for YouTube, that hides content you decided against. It applies rules written in plain text:

- Word lists decide first.
- A small local text model (Kev-0.6B, downloaded once from the settings page) is an optional second opinion for rules that ask a question.
- A small picture model judges thumbnails.
- Subtitles are checked for words and passages to mute or skip.

The name and the starting idea come from St. Jean-Marie Vianney, the Curé of Ars, on guarding the eyes and the ears.

- Site: https://vianney.cc/
- [plan.md](plan.md): research findings, architecture, milestones, open questions
- [sermons.md](sermons.md): the sermon passages the project starts from, with sources
- [rules.md](rules.md): the rules and the sources each one follows
- `research/`: measurements and design notes (models, languages, phones)

## Status

Version 0.7.1 is a test build (see "What is tested").

- **Browsers.** Chrome 138 or newer. Firefox 140 or newer and Safari 18 on iPhone and iPad are built from the same source (see "Other browsers").
- **Languages.** 17: de, en, fr, pl, br (Brazilian Portuguese), es, it, ru, tr, el, ar, tl, zh (Simplified Chinese), ko, ja, ro, pt (European Portuguese). The settings page, the pop-up, the messages on YouTube, the break card, the rule names and the whole website are translated. See "Languages".
- **Rules.** 51, of which 49 check text and 2 check pictures. Every rule, the picture check and every Clean-up switch except the one for music videos is on from the first start. Chant and hymns are music, so that switch stays off.
- **Phones.** The extension works on the mobile site of YouTube (`m.youtube.com`), which Brave and Firefox on Android and Safari on an iPhone open. It is verified in a phone emulation on the real site and has not run on a device yet.
- **Models.** Kev-0.6B for text and four small picture classifiers, all optional downloads. Chrome's built-in model (Gemini Nano) is not used (see "Why Chrome's own model is not used").
- **Settings.** Settings from earlier versions still load.

## The website

A Jekyll site built from the root of the repository (by `.github/workflows/deploy.yml`, with the builder of GitHub Pages) and served from Cloudflare Pages at https://vianney.cc. It has three pages (`index.html` Idea, `features.html`, `install.html`) and their data in `_data/`. `plan.md`, `rules.md` and `sermons.md` are not published.

- **Layout on a phone.** The list of pages is one step back ("< Vianney", as in iOS Settings), so every page also carries the same list at its foot (`.foot-nav` in the layout). The site opens on the Idea page, and the painting of the month shows through, blurred.
- **Features page.** Each feature shows how YouTube looks once a filter has worked, and the piece of the settings page where it is set. Content that was filtered is never shown.
  - The picture comes from `python3 tools/make-feature-scenes.py`. It takes the picture from the real extension on the real YouTube (signed out, English) and puts its own titles, comments and gradients in place of the real content, so no real person, channel or video appears. It needs the test browser of `tools/e2e-chrome.sh` and ImageMagick with WebP, and writes sizes and descriptions to `_data/shots.json`.
  - The settings are HTML, not a picture, so the text keeps its size at any width, can be searched and follows light and dark. `python3 tools/make-feature-options.py` copies the markup of those groups from the real settings page into `_data/options.json` (with the state it shows, without ids, popovers and handlers). `node tools/make-options-css.mjs` writes `assets/options-view.css` from `options.css`, with each rule under `.xopt`.
  - The Rules feature shows one rule in its own format, from `_data/rules.json`. `node tools/make-site-data.mjs` writes it from the rule files, with the number of rules the site names.
- **Links into the extension.** The install page links to Activity and Tweak settings. That needs a fixed extension ID:
  - `manifest.json` carries a public `key`. The derived ID is in `_data/extension.yml` (`node tools/extension-id.mjs` prints it).
  - `web_accessible_resources` lets only `https://vianney.cc/*` and `https://www.vianney.cc/*` open the settings page.
  - The private key was not kept. A store listing gets its own ID, and the links would need it.
  - A web page cannot open `chrome://` addresses, so the link to `chrome://extensions` copies the address.
- **Seasonal painting.** `?month=3` (also `mar`, `March`) shows the painting of another month. `lift_months` in `_data/wallpaper.yml` lists the months in which characters of the painting stand in front of the window (January, February, June, July, September, October), on tablets and desktops only. `?lift=overlap` shows them on any page of a wider screen.
- **Local preview.** Build the site with Jekyll and serve the output. For the links into the extension to work there, the installed copy of the extension needs `http://127.0.0.1/*` in the `matches` of its `web_accessible_resources` entry.

## Deploying the website

`.github/workflows/deploy.yml` runs for every push to `main` and by hand (never for a pull request, because the repository is public). It runs `npm test`, builds the site with GitHub's Jekyll builder and uploads `_site` to the Cloudflare Pages project `vianney` with wrangler. Then `tools/cloudflare-pages.sh` makes sure that the project exists, that `vianney.cc` and `www.vianney.cc` are its custom domains with a proxied CNAME record each, and that the live site is the build that was just made. `tests/cloudflare-pages.test.js` runs that script against a stand-in for the API, and `tests/workflow.test.js` checks what keeps the secrets safe.

- **Secrets.** `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`, under Settings, Secrets and variables, Actions, or in the environment `production` limited to the branch `main`.
- **Token permissions.** A custom token with three permissions: Account, Cloudflare Pages, Edit (on the account); Zone, DNS, Edit; Zone, Zone, Read (both on the zone `vianney.cc` only). Cloudflare cannot limit the first one to a single Pages project, so do not share the token with another site. The first step of the deploy reads Pages, the zone and its DNS records, and names a missing permission before anything is uploaded. `DNS Settings` and `DNS Views` are for internal DNS and are not the DNS permission. The optional variable `CLOUDFLARE_ZONE_ID` is for tokens that may not read zones.
- **Releases.** Run `npm run release` on a local machine, then commit `downloads/` and `_data/`. The workflow refuses a site whose download does not match the checksum in `downloads/latest.json`.
- **DNS records.** The script never deletes one. An A or AAAA record at one of the names stops it with a message, and a CNAME that does not point to a `pages.dev` address is left as it is.

## Try it

Download the zip from the [install page](https://vianney.cc/install.html) and follow the steps there. From a clone of the repository:

1. Open `chrome://extensions`, switch on **Developer mode**, click **Load unpacked** and choose the `extension/` folder. Alternatively, unzip the zip that `npm run pack` writes into its own folder and choose that folder. Chrome also accepts the zip dropped onto the extensions page.
2. The settings page opens, laid out like System Settings.
   - Each rule has its description with examples, a sensitivity slider (how confident a rule must be before it acts) and a choice of what it does.
   - Every section ends with a *Reset to defaults* button, and *Reset all settings* sits at the foot of the sidebar. Resetting the rules or the lists asks first.
   - **Test rules** takes a pasted title or subtitles.
   - **On-device AI** has a *Download* button for Kev-0.6B and shows what the computer can run (graphics chip, free disk space).
   - Defaults: all 51 rules, Images, the picture model AdamCodd (to be downloaded) and every Clean-up switch except music videos are on. The Activity list is where false alarms get found and allowed.
3. Browse YouTube. Cards that match a rule are hidden, and **Activity** in the settings says why.
   - Activity has one row per video or comment, however often it was seen, with a count and buttons to allow or block the video or its channel. The toolbar icon has no counter.
   - **Scope** has a switch for each place that is checked: lists and search results, recommended videos next to a video, the video page, its comments and its subtitles.
   - A flagged comment is blurred, with a **Show** button. On a video page a flagged word in the subtitles is muted, and flagged words in the visible captions are masked.
   - Swear words that the uploader masked (`f***`, `sh*t`, `f#ck`, `bulls***`, `@#$%`) are read as the word they hide, so the word lists need no entry per spelling. YouTube's `[ __ ]` and a caption's `[expletive]` count as a spoken swear word. `[bleep]` does not, because the sound is already bleeped.
   - Captions written by people have a time per line, not per word, so the mute is widened by 15% of the line's length on each side, at least 0.25 and at most 0.6 seconds (chosen, not measured). Auto-captions have a time per word and get only the padding from the settings.
   - **Clean up** hides the extras around videos: Shorts, Games, Movies & TV, the Explore part of the sidebar, banners, and any shelf whose title is on a list (the list starts with "Von YouTube empfohlen" and "Recommended by YouTube"). It can also hide music videos, which YouTube marks itself with a note in front of the length on the thumbnail or the badge of an official artist channel.
   - The toolbar icon opens a small panel in the manner of iOS with the most-used switches and the recent activity.
4. Break reminder: set a short time in the settings (for example 1 minute) and play a video for that long. At a random place, and never first, the page gets one video among its videos (in a list, in search results or among the recommendations) or one comment under a video.
   - It is drawn like the real thing. The title is a true statement or a plain invitation with one word in capitals (for example "Stand up and STRETCH for a minute"), and where the views would be it shows how long you have been watching.
   - The channel is "Vianney Content Blocker", and the portrait of St. Jean-Marie Vianney is its picture and its channel icon.
   - It is not a popup. Ignore it, or use its three dots for "Remind me later" or "Dismiss". The settings have a switch for the videos and one for the comments.
5. Images (experimental, on by default): analyzes thumbnails with a small picture classifier that the extension downloads (see "Picture models"). No picture is judged until a model is downloaded. The default is AdamCodd (50 MB), and the rule that blacks out thumbnails flags from a score of 0.20. Every part has a switch and every rule a slider. Allow and block lists win over the model. There is no check of sound; the subtitle rules cover spoken words where captions exist.

No data leaves your browser, the extension does not learn from your viewing, and it needs no account. Without the optional on-device AI the rules work from their word lists. The text model is Kev-0.6B (346 MB from huggingface.co, 383 MB on a computer without WebGPU; Apache-2.0; English only). It is kept in the browser's private storage and checked against pinned SHA-256 values, and Pause, Cancel and Delete are on the settings page. It answers the rules' questions where the word lists cannot decide (see "The local model"). Thumbnails are judged by one of four small picture classifiers of 13 to 50 MB, downloaded the same way (see "Picture models").

## Languages

The extension and the website exist in 17 languages. The extension follows the browser's language unless one is chosen at the top of the Rules pane. The website sits at `/<code>/` (the English pages keep their addresses); `?lang=de` or the browser's languages choose on an English page; Arabic is laid out right to left.

- **Translated.** The settings page, the pop-up, the messages on YouTube, the break card, the rule names, the store description (`extension/_locales/`) and the website.
- **Stays English.** The example lines of the rules, the questions put to the on-device model and the pictures on the Features page. The word lists are English except the five speech rules (God's name in vain, oaths, blasphemy, rage against God, curses), which have lists in all 16 other languages. The lists are stored encoded like the English ones.
- **Source of the texts.** The English text is the key in `extension/src/i18n/<code>.js` (one catalog per language) and `_data/i18n/<code>.json` (the site). The translations were made by a model and the open doubts are in `research/i18n-translator-notes.md`.
- **Tools.** `node tools/i18n.mjs check` and `node tools/site-i18n.mjs check` compare the catalogs with the English texts. `node tools/make-site-pages.mjs` writes the page of each language, and `node tools/make-locales.mjs` writes the Chrome `_locales`. `node tools/speech-languages.mjs check` tests the speech lists (`tests/speech-languages.test.js`).
- **Design.** `research/i18n.md`, `research/i18n-speech-lists.md` and `tools/i18n-guide.md`.

## Browsing-history report

An extra: **Open report**, in the pop-up (Activity) or on the settings page (Activity), grades the pages of the browsing history, on any site, by title and address alone.

- **Rules.** The text rules for list titles, with your switches and sensitivity levels. The word lists decide alone; the on-device model is not asked, because a history has thousands of pages. Allowed and blocked videos count as such, and a site with a Catholic name is spared like a Catholic channel.
- **Grade.** The share of flagged pages: A below 1%, B 3%, C 6%, D 12%, E 25%, otherwise F (chosen, not measured). A page counts once, however often it was opened, and fewer than 20 pages get no grade.
- **Privacy.** The `history` permission is optional and asked for on the first report; *Withdraw permission* gives it back. The report is neither stored nor sent. Flagged pages are listed as text, not as links.
- **Time online.** Below the grade: a calendar of the last 13 weeks (redder means more time; a day can be chosen), the hours of the day by kind of site, the YouTube videos watched, and flags for days of 4 hours or more, nights with 30 minutes or more between 23:00 and 5:00, and sittings as long as the break reminder's time (limits chosen, not measured).
  - The history API has no visit lengths. A visit lasts until the next one; after a gap of more than 15 minutes (30 for a video) it counts 2 minutes.
  - From this version on, the service worker records how long each YouTube video plays (`watched-<day>` in `chrome.storage.local`, 91 days, not in private windows). *Delete recorded watch times* removes it; clearing the browser's history does not.
  - Chromium's own `History` file does have lengths (`visits.visit_duration`). The user can choose it in the report; it is read in the page and not stored. A length includes the time a tab was merely open, so it only shortens a visit, except for a video (up to 60 minutes).
  - The kind of a site comes from a list of known hosts and a few words in the name; the rest is "Search and other".
- **Limits.** The word lists are mostly English and were written for video titles. Safari has no history API, so its build has no report.
- **Where the code is.** `core/history.js` (what is read from an address, the verdict, the grade), `core/habits.js` (time online), `core/sitecategory.js`, `core/watchlog.js` (recorded playback), `core/historyfile.js` (a small SQLite reader) and `src/history/` (the page). Tests: `tests/history.test.js`, `tests/habits.test.js`.

## Other browsers

The code is the same for every browser. `tools/build.mjs` makes the three things that differ: the manifest, one small file (`extension/src/shared/target.js`, which states what the build offers) and, for Safari, the omission of the local model's files. Where a browser lacks a feature the code asks for the feature, not for the browser's name.

- **Firefox** (140 or newer; the manifest declares it because AMO asks every new add-on what data it collects, which is none).
  - `node tools/build.mjs firefox` writes `dist/firefox/` and `dist/vianney-content-blocker-<version>-firefox.zip`.
  - To try it, open `about:debugging`, This Firefox, Load Temporary Add-on, and choose `dist/firefox/manifest.json`.
  - A normal Firefox installs only an add-on that Mozilla has signed. `tools/sign-firefox.sh` signs it (unlisted: signed, not published in the store) with the keys of an account at addons.mozilla.org in `WEB_EXT_API_KEY` and `WEB_EXT_API_SECRET`. Developer Edition, Nightly and ESR can switch the check off (`xpinstall.signatures.required`).
  - The add-on ID is `vianney@vianney.cc` and cannot change once a signed version is out. For the signed file to update itself from the site, the manifest needs an `update_url` before the first signing.
  - Firefox has no offscreen documents, so the local model lives in the background page. It runs on WebAssembly on one thread (no WebGPU on Linux, and extension pages are not isolated enough for threads).
  - `python3 -I tools/firefox-smoke.py` installs the build into a throwaway headless Firefox and checks it. With `--model` it also downloads the model and asks it a question.
- **Phones** (`research/mobile.md`). The install page chooses what to show by the device that opens it: the layout sets `<html data-platform>` before the first paint, and `<html data-brave>` when Brave identifies itself. `?platform=desktop|android|ios|all` shows another. Every build matches the mobile site of YouTube (`m.youtube.com`), and the card finder, the rules, Clean up, the video page and the picture check work on it.
  - Verified in a phone emulation on the real site: `python3 tools/e2e.py mobile` (17 checks), `comments-mobile` (14), `player-mobile` (11), `break-mobile` (12), and `pictures-mobile` with a downloaded model (13).
  - The mobile site differs from the desktop one in several places: the title of a card comes from an `h4` or from the label of a Short; the channel and its handle come from the line of small print (the link of its picture has no text); the recommended videos are `ytm-item-section-renderer[section-identifier="related-items"]`; and it sends other navigation events (`state-navigateend`, not `yt-navigate-finish`), so every content script listens through `src/shared/nav.js` and the MAIN-world hook follows the video of the player.
  - Comments (the teaser of the top comment and the sheet) are judged. A teaser that should be hidden is blurred, because it is also the button that opens the comments. The subtitle check and the break reminder work in the emulation.
  - Not covered on the mobile site: the hover preview (a phone has none) and any real device.
  - **Brave for Android** has extensions in Beta and Nightly only, behind `brave://flags/#brave-android-extensions`. The install page says how to enable it and load the folder. Brave names three ways to install (Chrome Web Store, unpacked, a `.crx`); this extension is not in the Chrome Web Store.
  - **Firefox for Android** can install an add-on today. The build and its lint exist, but it needs a signed file, so the page says "not published yet" until `release.firefox` exists. Chrome for Android has no extensions.
  - Links to stores that exist (`chrome`, `ios`) go into `_data/stores.yml`, which a release never rewrites. The install page shows a button for each one that is filled in.
- **Safari, iPhone and iPad** (iOS 18 or newer). Apple's tool for the Xcode project runs only on a Mac.
  - `tools/safari.sh` makes `dist/safari-xcode/`. Open it in Xcode, choose your Team for the app and for its extension, and run it on a device. A free Apple account runs it for seven days; TestFlight and the App Store need the paid program. `tools/safari.sh --build` also builds it for the Simulator. Set `BUNDLE_ID` to an identifier that is yours.
  - Without a Mac, the workflow *Safari extension (iOS)* does the same on GitHub's runners and keeps the project for a week. On `macos-15-intel` (Xcode 16.4, where Apple's tool is still called `safari-web-extension-converter`, which `tools/safari.sh` falls back to) it made the project and built it for the iOS Simulator, unsigned, and the build succeeded. It has not been started in a Simulator or on a device.
  - The local model is off in this build (`kev: false`) because a process that grows by hundreds of megabytes may be ended on an iPhone, so there are no picture models either. Safari asks for each site once (Settings, Safari, Extensions).

## Why Chrome's own model is not used

The extension uses a small text model (Kev-0.6B) and a small picture model, which behave the same on every computer that runs WebAssembly. Chrome's built-in model (Gemini Nano, through the Prompt API) is not used, for these reasons:

- Chrome decides itself whether and when to download it (about 11 GB, with 20 GiB free on the drive).
- The flags, the policies and the "On-device AI" switch differ by Chrome version and by machine.
- A page cannot read most of what decides whether it works.
- Chromium and the other browsers have no such model.
- It could not be made to run reliably on the test machines.

The decision is in `plan.md` section 4.2. What was learned about the model is kept in `research/`.

## The local model

- **What it is.** Kev-0.6B (`onnx-community/kev-0.6b-ONNX`, 4-bit weights, base Qwen3-0.6B) answers the yes/no questions of the rules with a probability, one forward pass per question.
  - It runs in a hidden page of the extension (an offscreen document). Firefox and Safari have none, so the background page holds it: `kev-host.js`, chosen by `kev-backend.js` by asking whether `chrome.offscreen` exists.
  - It runs on the graphics chip through WebGPU when the browser has it (half precision when the chip offers `shader-f16`: 346 MB), otherwise on the processor through WebAssembly (383 MB). WebAssembly is about fifteen times slower: 1.8 s against 0.12 s per question, measured on one computer.
- **Where the files are.** `extension/src/ai/`:
  - `kev-manifest.js`: the pinned commit, sizes and SHA-256 of every file.
  - `kev-core.js`: how a question is laid out for the model and how the answer is read.
  - `kev-download.js` and `kev-download-worker.js`: the resumable downloader, which checks the hashes while it writes.
  - `kev-store.js`: the files in OPFS.
  - `kev-offscreen.html`, `kev-offscreen.js` and `kev-runtime.js`: the model.
  - `kev-backend.js`: the service worker's side.
  - `ai-router.js`: what the service worker answers about the model, and the single layer that asks it.
  - `extension/vendor/` holds the runtime that reads the model (Transformers.js and ONNX Runtime Web, with their licenses and pinned hashes; `node tools/vendor-kev.mjs --check`). The weights are data and are not in the extension. The runtime is code and is, because an extension may not run code that it downloads. The extension zip is therefore about 11 MB.
- **First use.** Settings, On-device AI, "Download Kev-0.6B". Chrome asks once for permission to talk to huggingface.co and hf.co, and no other request is made. The files go into the extension's private file system (OPFS) under a folder named for the pinned commit.
  - A broken connection resumes from the byte where it stopped. A file whose SHA-256 differs from the pin is deleted and reported.
  - The model loads when the first question arrives (about two seconds on WebGPU) and unloads after five idle minutes. It holds 1 to 1.5 GB while loaded. Delete removes every file.
- **Check on the rule examples.** The same pane runs the example and spared titles of every rule through the real rules, with the word lists alone and with the models, and counts what the models change in both directions. The lines are the rule author's illustrations, not a test set. `research/kev-accuracy-smoke.md` has the same run in Node, with numbers.
- **Settings.** `ai.enabled`, and `ai.shots`: how many example lines go beside each question (`core/shots.js`).
- **Sample lines and word lists.** The `example:` and `spared:` lines of the shipped rule files and the entries of the shipped word lists are stored as `b64:` followed by the base64 of the text, so the repository does not show blasphemy, vulgar words or irreverent titles in plain sight. Weights and comments stay plain. A plain line works the same, so your own files can stay readable.
  - `npm run samples:decode` writes the files decoded, in place. Edit them as plain text, then `npm run samples:encode` stores them again before you commit.
  - `node tools/samples.mjs show [rule or word list]` prints one decoded to the terminal.
  - `npm run samples:check` fails while a plain line is left. The tests and the first step of the CI job run the same check.
  - `tools/add-lines.mjs` writes new sample lines in the stored form. The rules editor in the settings shows the stored form.
- **Research.** `research/kev-0.6b-browser.md` (the design basis), `research/kev-progress.md` (what was built and measured, gate by gate) and `research/kev-accuracy-smoke.md`.

## Picture models

A picture classifier is small (13 to 50 MB), deterministic (a number from 0 to 1, not an answer in words) and runs on every computer. **Settings, Images, Picture model** switches between four classifiers, with AdamCodd as the default. Only the chosen one runs, so what each model does can be compared over weeks of browsing.

- **The models.** `core/picmodels.js` pins repository, commit, size and SHA-256 of every file. `tools/pin-pic-model.mjs` prints the pins from Hugging Face, and `node tools/check-pic-manifest.mjs --full` checks them again against the real files.
  - **AdamCodd ViT, 384 px** (`AdamCodd/vit-base-nsfw-detector`, Apache-2.0; 50 MB with WebGPU, 58 MB without). Its card says it counts cleavage and a lot of bare skin as NSFW, which suits this extension best.
  - **Falconsai ViT, 224 px** (`onnx-community/nsfw_image_detection-ONNX`; 50 MB, 57 MB without WebGPU). The ONNX repository states no license; the original `Falconsai/nsfw_image_detection` is Apache-2.0.
  - **Marqo ViT-tiny, 384 px** (`KanariKanaru/nsfw-image-detection-384-onnx`; 22 MB, full precision).
  - **Owen XS, 224 px** (`OwenElliott/image-safety-classifier-xs`, MIT; 13 MB). The only one with a second category, gore (its labels are SFW, NSFW and NSFL).
  - Marqo and Owen are single-author conversions. Their hashes are pinned, but nobody else maintains them.
- **How a rule uses a model.** `classifier: nsfw` or `classifier: gore` on the `thumbnail` surface (`core/rules.js`). A picture rule with an `ask` line, a word list or another surface is an error. The score of a category is the sum of the probabilities of its labels, and the rule's slider is the threshold.
  - `nsfw_pictures` blacks out from 0.20 (chosen, not measured).
  - `gore_pictures` blurs from 0.60. Only Owen's model has the category, so the rule is silent with the others.
  - Both are in `rules/vianney.media.en.rules`.
- **Where it runs.** In the same hidden page as Kev-0.6B (the background page in Firefox), through the vendored transformers.js. The picture is drawn into a square canvas (squashed, not cropped), turned into the numbers the model expects (`(byte * scale - mean) / std`, per model) and sent through the network, on WebGPU (half precision, 4-bit) or WebAssembly (4-bit or full precision).
  - Measured per picture on one Apple M2 with headless Chrome 159: AdamCodd 0.14 s with WebGPU and 2.7 s without; Falconsai 0.05 and 0.95 s; Marqo 0.03 and 0.26 s; Owen 0.014 and 0.044 s.
  - Scores of WebAssembly and WebGPU agree to the fourth digit on the pictures tried.
- **The record.** `chrome.storage.local.pictureStats` keeps, per model and category, how many pictures were looked at, a histogram of the scores in 20 steps, how long it took, and the pictures you marked as wrong (at most 500, with their score). A picture is counted once, the first time it is judged.
  - The Activity list names the model on every row and has a **This was wrong** button (and "Marked wrong (undo)") on pictures that were blacked out or blurred. The settings show the numbers (`core/picstats.js`, `core/picinfo.js`).
  - A miss cannot be marked, because a picture that was not hidden is not in the list. The record therefore shows how often a model fires and how often you disagreed, never how often it was blind.
- **Where the code is.**
  - `core/picmodels.js`: the registry.
  - `core/picstats.js` and `core/picinfo.js`: the record and its lines.
  - `ai/pic-store.js`: the files in OPFS.
  - `ai/pic-download-worker.js`: the download.
  - `ai/pic-runtime.js`: the model in memory.
  - `ai/pic-host.js`: the operations of the hidden page (`kev-host.js` includes it).
  - `ai/pic-backend.js`: the service worker's side.
  - `ai/tf-env.js`: one transformers configuration for Kev and the classifiers.
  - `options/pictures.js`: the switcher, the rows and the numbers on the settings page.
- **Files and privacy.** Same as Kev. Chrome asks once for permission to talk to huggingface.co and hf.co. The files go into OPFS (`pic-<model>-<commit>`) and are checked against the pinned SHA-256 while they are written. Pause, Cancel and Delete are on the settings page, and one download runs at a time. The service worker reads the pictures, and they never leave the browser. Safari has no picture models in this build (`kev: false`).
- **First look.** `research/picture-models-first-look.md` labels 295 thumbnails from eight ordinary searches, blind and with a strict standard, by one labeller in one session.
  - AdamCodd is the only model that separates immodest from clean pictures. At 0.50 it blacks out 25 of 91 clear cases and 1 of 135 clean ones; at 0.20, 43 and 6.
  - No model treats shirtless men as NSFW.
  - Any accuracy figure beyond that one labelling is unverified, as is the difference between quantized and full-precision weights. The Activity list and the statistics are meant to supply accuracy from real use.
- **Research.** `research/small-vlm-webgpu.md` covers the candidates and why a small classifier was chosen over a small vision-language model.

## What is tested

- **`npm test`** (Node 20 or newer, no dependencies) runs unit tests for:
  - text and word-list matching, the rule parser (including that the shipped rule files join into one clean pack), the engine (the deterministic stage, the model, thumbnails), sensitivity, allow and block lists, the break timer and the caption parser;
  - every example and "left alone" title that a rule shows on the settings page, run through the real rules and word lists, so the page cannot promise what the rules do not do;
  - the model rows (what to download, what this computer can run) and the sources of the settings page and the website (icons, colors, type, the wallpaper, the length of the pages);
  - the language catalogs and the speech lists of the 16 languages against each other and against the English spared titles.
- **The website** is also tested in a browser, on an emulated phone and a desktop (`tools/e2e.py site`, against the built site), in every language.
- **`tools/e2e-chrome.sh` then `python3 tools/e2e.py`** loads the extension into a throwaway headless Chrome and drives real YouTube pages: feed filtering, the slider, false alarms on religious searches, a Catholic channel being spared, the break reminder as a video and as a comment (measured against the real neighbors), subtitle muting, the settings page and the model rows, and the thumbnail guard. It also searches from YouTube's own search box the way a person does, counts the frames in which a matching result is painted (also with the processor slowed down), hovers over results to check the preview video, and takes pixel readings of screenshots. The test browser starts muted.
- **The local model.** Unit tests cover the layout and decoding of questions (against a transcription of the model card's recipe and of the open-jev package), the SHA-256, the resumable downloader (against a local server that cuts connections, flips a byte and answers 503), the layers and the status, and the counting of the check on the rule examples (`tests/kev-*.test.js`, `tests/modelcheck.test.js`).
  - `python3 tools/kev-test-ext.py <folder>` makes a copy of the extension that may talk to `tools/kev-mirror.mjs`.
  - With it, `KEV_FILES=<the pinned files> E2E_EXT_DIR=<folder> python3 tools/e2e.py kev` downloads the real files in a real Chrome, cuts the connection and resumes, refuses a flipped byte, asks a real YouTube title through the content script, the service worker and the offscreen document, and deletes everything.
- **The thumbnail guard** is tested with a stand-in for the picture classifier, put into the service worker as a second message listener (`FAKE_CLASSIFIER_JS` in `tools/e2e.py`). Real thumbnails go through the page and only the model's score is scripted. The real models are tested by the `pictures*` scenarios, which download the real files and judge real thumbnails in a real Chrome with permission for Hugging Face (`python3 tools/kev-test-ext.py <folder> --hf`, then `E2E_EXT_DIR=<folder> python3 tools/e2e.py pictures`, `pictures-ui` or `pictures-page`; `E2E_GPU_FLAG=" "` turns WebGPU on). Unit tests: `tests/picmodels.test.js`, `picstats.test.js`, `picinfo.test.js`, `engine-pictures.test.js`, `pic-worker.test.js` (the service worker against a stub of Chrome and an in-memory OPFS) and `pic-inpage.test.js` (the host in the background page).
- **Firefox.** `tools/build.mjs` and its tests, Mozilla's linter (`web-ext lint`, no errors), and `tools/firefox-smoke.py` in Firefox 161: the add-on installs, the content script starts, the settings page and the background page answer, and with `--model` the local model downloads (383 MB, checked against its hashes) and answers questions on WebAssembly.
- **Safari.** The manifest, the script and the workflow are tested as text. The build has not been run on a Mac or an iPhone.
- **Not verified yet.** Subtitles from a real signed-in session (an anonymous headless browser gets an empty caption body from YouTube, so this needs a normal profile), the Safari build on a device, YouTube itself in Firefox and Safari, a phone that is not an emulation, and any accuracy figure for the picture models beyond the first look.

Not affiliated with or endorsed by YouTube or Google.

## License and credits

MIT, see [LICENSE](LICENSE). It covers the project's own text and code. The quoted sermon passages are public domain; the English renderings are working translations by the project.

- The icon is the well-known portrait of St. Jean-Marie Vianney (public domain, [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Jean-Marie_Vianney.png)), cut to black and white by `tools/make-icons.py`.
- The type, Calmet UI (version 0.2), is traced from a print of 1732 (Calmet's commentary) and dedicated to the public domain under CC0 1.0 Universal, not under the MIT license. See `extension/src/options/fonts/LICENSE-font.txt` and `CC0-1.0.txt` beside it.
  - It holds only the traced letters, digits and punctuation. A character it lacks (`%`, `+`, the middle dot, `é`) is set by the next font of the stack.
  - `python3 tools/make-font-cc0.py` writes the files from the two unextended files of the font's own project.
- The website's background is the calendar of the *Très Riches Heures du duc de Berry* (Limbourg brothers, about 1415; public domain): a 16:9 plate cut from each month's page, from Wikimedia Commons (`assets/months/credits.json` names the file page of each). Next to the plates are cut-out characters (found with Apple Vision) and `stage.js`, which lifts some of them in front of the window. Open any page with `?lift=overlap` to see it. It is off by default, because the characters cover parts of the page.
- The icons in the settings page and on the website are from [Lucide](https://lucide.dev) (ISC), see `extension/src/options/LICENSE-icons.txt`. `tools/make-icon-data.py` writes them from the downloaded files.
