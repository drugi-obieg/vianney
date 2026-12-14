# Mobile: where could the extension run? (searched 2026-12-14)

The owner's point: people watch YouTube on phones, and the extension has nothing there yet. What can run a WebExtension on a phone at all, from searches on 2026-12-14 (secondary sources; nothing here was run on a device):

## Brave on Android

- The stable release has **no extension support**. Brave said "not currently planned", changed the status to "TBD" in July 2026, and started work in October 2026 ([PiunikaWeb, 2026-10-01](https://piunikaweb.com/2026/10/01/brave-starts-work-android-extensions/), [GitHub issue 49525](https://github.com/brave/brave-browser/issues/49525)).
- **Nightly 1.102.25 or later** has extensions behind a flag (restart needed; install through `brave://extensions`, which leads to the Chrome Web Store), per [PiunikaWeb, 2026-11-23](https://piunikaweb.com/2026/11/23/brave-nightly-now-supports-extensions-on-android-but-theres-a-catch/). No date for the stable release was found.
- So for Brave the honest answer today: only on Nightly, for people who set a flag. The extension is a Chrome MV3 one, which is what Brave's work targets (MV3 and MV2), so it should load there without a build of its own: **untested**.

## Firefox on Android

- WebExtensions have worked since Firefox 120. Only add-ons that their developer marked as Android-compatible appear on addons.mozilla.org for Android; an XPI file can also be installed by hand ([Android Police](https://www.androidpolice.com/firefox-best-add-on-extensions-android-app/), [Wikipedia](https://en.wikipedia.org/wiki/Firefox_for_Android)).
- The Firefox build of this extension exists (`node tools/build.mjs firefox`, minimum 140; `FIREFOX_ANDROID_MIN` is 142). It has been run in desktop Firefox 161 only. This is the **one place today where a phone user could install it**, from a signed XPI or from AMO.
- WebGPU is off by default in Firefox for Android (behind `gfx.webgpu.ignore-blocklist`), so the picture and text models would run on WebAssembly, on one thread: measured on an M2 Mac, AdamCodd takes 2.7 s per picture that way, so a phone would be several times slower. A smaller model (Marqo, Owen) or fewer pictures per page would be needed.

## Safari on iPhone and iPad

- Safari extensions are real on iOS. The build exists (`node tools/build.mjs safari`, `tools/safari.sh`), it needs a Mac with Xcode (or the GitHub workflow) and an Apple account to put on a device; the App Store needs the paid programme. **No device run has happened.**
- The build has `kev: false`: no local models. Without models only the word lists work, and the word lists are what covers blasphemy and bad language, but **not immodesty** (that needs the picture model).
- Safari 26 turned **WebGPU on by default** on iOS 26 ([web.dev](https://web.dev/blog/webgpu-supported-major-browsers), [MacRumors](https://www.macrumors.com/guide/ios-26-safari-features/)); sources disagree on which iPhones. Whether it is reachable from an extension's background page, and whether a 50 MB model fits in the memory an extension process is given on an iPhone, is unknown.
- iPhone Safari opens `m.youtube.com`, a different page from the one the adapters were written for; the build matches it too, untested.

## Chrome on Android

- No extension support (known; not searched again).

## What this means for the plan

- Reachable soonest: Firefox on Android (a signed add-on, the existing Firefox build), with the models on WebAssembly. Next: Brave Android once extensions reach its stable release (nothing to build, only to test). Hardest and most valuable: Safari on iPhone (a Mac, Xcode, an Apple account, an iPhone, and a decision on the models).
- Without a model on the phone, the text rules still work (word lists), and a **second path for pictures** would be a rule on what can be read without a model (for example the title and the channel), or a model that runs somewhere else; neither exists.
- A phone page is not the desktop page: the adapters (`m.youtube.com`) need a real look on a device, and the settings page has to work at a phone's width (it already has a phone layout for the site, not for the settings).

## Measured on 2026-12-14: the extension on the mobile site of YouTube

- Headless Chrome 159 with a phone emulation (Pixel 8 user agent, 412 x 915, touch) on the real `m.youtube.com`, a copy of the extension whose manifest also matches `https://m.youtube.com/*` (what the Safari build adds).
- The mobile page is a different page: its cards are `ytm-video-with-context-renderer` (search; 35 and 39 in two searches), `ytm-rich-item-renderer` with `yt-lockup-view-model` (home), and `ytm-shorts-lockup-view-model`. The desktop page has `ytd-video-renderer` and others.
- **The extension found 1 of 35 cards and 0 of 39**, and hid none of a search for casino slots (the gambling rule is on). So the content scripts, as they are, do nothing useful on `m.youtube.com`: the adapters need a mobile one (discovery, the title and the channel of a card, the thumbnail, the hide and blur actions, the watch page).
- Until then the working way on a phone is the desktop version of the page: Firefox for Android has "Desktop site" in its menu, Safari on iPhone "Request Desktop Website". The install page says so. An iPad opens the desktop site by itself.
- Also not yet looked at: the settings page at a phone's width, and the popup on a phone.

## What the owner has to do for a phone install

- **Firefox for Android:** an account at addons.mozilla.org (free), its API keys (https://addons.mozilla.org/developers/addon/api/key/), then `WEB_EXT_API_KEY=... WEB_EXT_API_SECRET=... tools/sign-firefox.sh`, commit what it writes (`downloads/`, `_data/release.json`), push. The install page then offers "Add to Firefox" to Android and to computers. Nothing else is needed: the build, the lint (0 errors) and the script exist.
- **iPhone:** a Mac with Xcode (this one has only the Command Line Tools), an Apple Developer account (the paid programme, for TestFlight and the App Store), `BUNDLE_ID` set to an identifier of that account, `tools/safari.sh`, then Xcode to sign and upload. When there is an App Store or TestFlight link, put it in `_data/release.json` as `"ios": {"url": "...", "label": "TestFlight"}` and the install page offers it. The workflow *Safari extension (iOS)* builds the project on GitHub's Macs without a Team, to see that it compiles.
- **Brave for Android:** nothing to build: Nightly 1.102.25 or later with the extensions flag, the Chrome version, **untested**; and the mobile adapters are missing there too.
