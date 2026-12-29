// Builds the Firefox and Safari extensions from the one source in extension/ (Chrome, Edge and Brave use extension/
// as it is: tools/pack.mjs).
//
//   node tools/build.mjs firefox | safari | all
// Output: dist/<target>/ and dist/vianney-content-blocker-<version>-<target>.zip
//
// The code is the same for every browser; where a browser lacks a feature, the code tests for it
// (chrome.offscreen: kev-backend.js). Only the manifest and src/shared/target.js (what this build offers) differ:
//   Firefox  the background is an event page (`scripts`, because Firefox has no service workers); the Chrome-only
//            keys and permission are removed; the add-on gets its ID, the lowest Firefox version that supports every
//            key used, and the declaration AMO requires of new add-ons that it collects no data.
//   Safari   the same, plus `persistent: false` (iOS ends a page that stays open), the local model off
//            (shared/target.js) with the files and permissions only it needs, and Safari 18 as the minimum because
//            of `world: "MAIN"`.
// Every build, Chrome's included, also runs on the mobile site m.youtube.com (Brave and Firefox on Android and Safari
// on iPhone open that one); the Safari step below only makes sure of it.
// checkBuild verifies each build after it is made, and tests/build.test.js runs it on both targets.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
export const TARGETS = ['firefox', 'safari'];

// Permanent ID of the add-on at Mozilla; it cannot change once a signed version is out. Form: `name@domain`,
// where the domain is the site's.
export const GECKO_ID = 'vianney@vianney.cc';
// Address of the file (written by tools/firefox-release.mjs) where an add-on outside Mozilla's store looks for newer
// versions. It must be in the manifest from the first signed version; tests/build.test.js checks that it points at
// the site.
export const SITE = 'https://vianney.cc';
export const UPDATE_URL = `${SITE}/downloads/firefox-updates.json`;
export const FIREFOX_MIN = '140.0';   // data_collection_permissions (the no-data declaration AMO asks for) exists from this version; world: "MAIN" needs 128
export const FIREFOX_ANDROID_MIN = '142.0';   // same on Android; the linter reports a mismatch between the two
export const SAFARI_MIN = '18.0';     // content scripts with world: "MAIN"
const PHONE_SITE = 'https://m.youtube.com/*';
const OPTIONS_PAGE = 'src/options/options.html';

/** The TARGET line of src/shared/target.js for each build; the rest of the file is unchanged. */
export const TARGET_LINE = {
  firefox: "export const TARGET = Object.freeze({ name: 'firefox', kev: true, sites: true, history: true });",
  safari: "export const TARGET = Object.freeze({ name: 'safari', kev: false, sites: false, history: false });",
};

export function targetFileText(chromeText, target) {
  const line = /^export const TARGET = .*$/m;
  if (!line.test(chromeText)) throw new Error('src/shared/target.js has no TARGET line');
  return chromeText.replace(line, TARGET_LINE[target]);
}

/** Returns the manifest of a target as a new object, given the Chrome manifest. Pure. */
export function transformManifest(chrome, target) {
  if (!TARGETS.includes(target)) throw new Error(`unknown target ${target}`);
  const m = JSON.parse(JSON.stringify(chrome));
  const worker = m.background && m.background.service_worker;
  if (!worker) throw new Error('the Chrome manifest has no background service worker');

  delete m.key;                           // Chrome's extension ID key; Firefox and Safari ignore it
  delete m.minimum_chrome_version;
  delete m.externally_connectable;        // only the Chrome extension answers the website's "is it installed" query
  m.permissions = (m.permissions || []).filter((p) => p !== 'offscreen');   // no offscreen documents here; the model runs in the background page
  // In Chrome the website can open the settings page by the extension ID that `key` fixes; here the extension
  // address is not known in advance.
  m.web_accessible_resources = (m.web_accessible_resources || []).filter((r) => !r.resources.includes(OPTIONS_PAGE));
  m.background = { scripts: [worker], type: 'module' };

  if (target === 'firefox') {
    m.browser_specific_settings = {
      gecko: { id: GECKO_ID, update_url: UPDATE_URL, strict_min_version: FIREFOX_MIN, data_collection_permissions: { required: ['none'] } },
      gecko_android: { strict_min_version: FIREFOX_ANDROID_MIN },
    };
  }

  if (target === 'safari') {
    m.background.persistent = false;
    m.browser_specific_settings = { safari: { strict_min_version: SAFARI_MIN } };
    // No local model and no other websites here: no model files to store, no host permission to request, no scripts to
    // register, no WebAssembly to compile.
    m.permissions = m.permissions.filter((p) => p !== 'unlimitedStorage' && p !== 'scripting');
    delete m.optional_host_permissions;
    delete m.optional_permissions;        // `history`: Safari has no history API
    m.content_security_policy = { extension_pages: "script-src 'self';" };
    const phone = (matches) => (matches.includes('https://www.youtube.com/*') && !matches.includes(PHONE_SITE) ? [...matches, PHONE_SITE] : matches);
    m.content_scripts = m.content_scripts.map((c) => ({ ...c, matches: phone(c.matches) }));
    m.web_accessible_resources = m.web_accessible_resources.map((r) => ({ ...r, matches: phone(r.matches) }));
  }
  return m;
}

/** Checks a build and throws on the first violation. Called after each build and by the tests. */
export function checkBuild(dir, target, manifest = JSON.parse(readFileSync(resolve(dir, 'manifest.json'), 'utf8'))) {
  const fail = (what) => { throw new Error(`${target}: ${what}`); };
  if (manifest.manifest_version !== 3) fail('not a Manifest V3');
  if (manifest.background.service_worker) fail('a service worker: neither browser starts one (an event page: background.scripts)');
  if (!manifest.background.scripts || manifest.background.type !== 'module') fail('the background must be module scripts');
  if ('key' in manifest || 'minimum_chrome_version' in manifest || 'externally_connectable' in manifest) fail('a key that only Chrome reads');
  if ((manifest.permissions || []).includes('offscreen')) fail('the offscreen permission does not exist here');
  if (manifest.web_accessible_resources.some((r) => r.resources.includes(OPTIONS_PAGE))) fail('the settings page is open to a website by an ID that this browser does not give');
  const bss = manifest.browser_specific_settings || {};
  if (target === 'firefox') {
    if (!/^[a-zA-Z0-9-._]*@[a-zA-Z0-9-._]+$/.test((bss.gecko || {}).id || '')) fail('the add-on needs an ID of the form name@domain');
    if (JSON.stringify(bss.gecko.data_collection_permissions) !== '{"required":["none"]}') fail('AMO asks for data_collection_permissions');
    if (!/^https:\/\/[^/]+\/.+\.json$/.test(bss.gecko.update_url || '')) fail('an add-on signed outside the store updates itself from an https address (update_url), which cannot be added after the first signing');
  }
  const everyScript = [...(manifest.content_scripts || []), ...manifest.web_accessible_resources.filter((r) => r.matches.some((x) => x.includes('youtube.com')))];
  if (!everyScript.every((c) => c.matches.includes(PHONE_SITE))) fail('the content scripts must run on the mobile site of YouTube (m.youtube.com) too');
  if (target === 'safari') {
    if (!bss.safari || !bss.safari.strict_min_version) fail('a least version of Safari');
    if (manifest.background.persistent !== false) fail('iOS needs a background that is not persistent');
  }
  return true;
}

function zip(dir, out) {
  rmSync(out, { force: true });
  execFileSync('zip', ['-r', '-q', '-X', out, '.'], { cwd: dir, stdio: 'inherit' });   // zips the contents, not the folder, so manifest.json is at the archive root
}

/**
 * Builds one target.
 * @param {string} target
 * @param {{out?: string, zipFile?: boolean}} [o] out: output folder (default dist/<target>)
 */
export function build(target, { out = resolve(root, 'dist', target), zipFile = true } = {}) {
  const chrome = JSON.parse(readFileSync(resolve(root, 'extension/manifest.json'), 'utf8'));
  const manifest = transformManifest(chrome, target);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  // Safari skips extension/vendor (the local model, about 10 MB of WebAssembly and scripts), which it never loads.
  const skip = (p) => p.endsWith('.DS_Store') || (target === 'safari' && /[\\/]extension[\\/]vendor([\\/]|$)/.test(p));
  cpSync(resolve(root, 'extension'), out, { recursive: true, filter: (p) => !skip(p) });
  writeFileSync(resolve(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  writeFileSync(resolve(out, 'src/shared/target.js'), targetFileText(readFileSync(resolve(root, 'extension/src/shared/target.js'), 'utf8'), target));
  checkBuild(out, target, manifest);
  const file = resolve(root, 'dist', `vianney-content-blocker-${manifest.version}-${target}.zip`);
  if (zipFile) zip(out, file);
  return { dir: out, zip: zipFile ? file : null, manifest };
}

if (import.meta.main) {
  const arg = process.argv[2] || 'all';
  const which = arg === 'all' ? TARGETS : [arg];
  for (const t of which) {
    if (!TARGETS.includes(t)) { console.error(`usage: node tools/build.mjs ${TARGETS.join(' | ')} | all`); process.exit(1); }
    const r = build(t);
    console.log(`${t}: ${r.dir}  ${r.zip}`);
  }
}
