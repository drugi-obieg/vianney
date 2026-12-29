// Service worker: the only writer of shared state (log, watch time, break state) and the entry point
// to the local models (Kev-0.6B and the picture classifiers).
// The browser may stop and restart it at any time, so all state is kept in chrome.storage.local.

import { addPlayback, snooze, dismiss, freshState } from '../core/breaktimer.js';
import { loadSettings, saveSettings, loadPack } from '../shared/config.js';
import { pickLanguage, DEFAULT_LANGUAGE } from '../shared/i18n.js';
import * as kev from '../ai/kev-backend.js';
import * as pic from '../ai/pic-backend.js';
import { probeGpu } from '../ai/kev-gpu.js';
import { TARGET } from '../shared/target.js';
import { metered, startMissing } from '../ai/auto-setup.js';
import { CATEGORIES, modelSetting, offers, picModel, setupModel } from '../core/picmodels.js';
import { parseStoryboard, picturesOf } from '../core/storyboard.js';
import { SITES_PERMISSION, hostOf, scriptsFor, siteOn, siteRules } from '../core/sites.js';
import { addPart, filtersFor, partLine, removeLine } from '../core/sitefilters.js';
import { hashText } from '../core/text.js';
import { statsKey, record as recordStat, mark as markStat, emptyStats } from '../core/picstats.js';
import { askLayered } from '../core/layered.js';
import { addToLog, compactLog } from '../core/logmerge.js';
import { addWatch, watchKey, expiredKeys } from '../core/watchlog.js';
import { buildLayers, statusFor, answerFor, fromExtensionPage } from '../ai/ai-router.js';

// Runs read-modify-write sequences on storage one after another, so parallel tabs cannot overwrite each other.
let chain = Promise.resolve();
function exclusive(fn) {
  const run = chain.then(fn, fn);
  chain = run.catch(() => {});
  return run;
}

async function readBreakState(cfg) {
  const { breakState } = await chrome.storage.local.get('breakState');
  return breakState || freshState(Date.now(), cfg);
}

async function appendLog(entry) {
  const settings = await loadSettings();
  if (!settings.log.enabled) return { ok: true, skipped: true };
  const { log: before = [] } = await chrome.storage.local.get('log');
  // One row per checked item, however often it is checked (core/logmerge.js).
  const log = addToLog(before, { ...entry, t: entry.t || Date.now() }, settings.log.max);
  await chrome.storage.local.set({ log });
  return { ok: true, size: log.length };
}

/** Records how long a video played (core/watchlog.js), for the history report. Nothing is recorded in a private window. */
async function recordWatch(msg, sender, settings) {
  if (!msg.video || !settings.log.enabled || (sender && sender.tab && sender.tab.incognito)) return;
  const now = Date.now();
  const key = watchKey(now);
  const { [key]: before } = await chrome.storage.local.get(key);
  const next = addWatch(before, { ...msg.video, seconds: msg.seconds }, now);
  if (!next) return;
  await chrome.storage.local.set({ [key]: next });
  if (!before) await chrome.storage.local.remove(expiredKeys(Object.keys(await chrome.storage.local.get(null)), now));   // once a day
}

// ------------------------------------------------------------------ the models download by themselves
let setupRun = null;

/** Starts the downloads that are missing (ai/auto-setup.js). Not on a metered connection, unless the user asks for it. */
function autoSetup() {
  setupRun = setupRun || (async () => {
    const settings = await loadSettings();
    if (!settings.enabled || settings.debug || /Headless/.test(navigator.userAgent) || navigator.webdriver || metered(navigator.connection)) return [];   // automated tests start their downloads themselves
    const { setupOff = {} } = await chrome.storage.local.get('setupOff');
    return startMissing({ kev, pic, gpu: await probeGpu(), settings, off: setupOff });
  })().finally(() => { setupRun = null; });
  return setupRun;
}

/** Remembers that the user stopped or deleted a model (`on` false), so that it does not come back by itself. */
async function rememberSetup(which, on) {
  const { setupOff = {} } = await chrome.storage.local.get('setupOff');
  if (!!setupOff[which] === !on) return;
  await chrome.storage.local.set({ setupOff: { ...setupOff, [which]: !on } });
}

/** A picture model that was downloaded by itself is also the one that is used. */
async function useSetupModel(id) {
  const settings = await loadSettings();
  if (id !== setupModel(settings) || id === modelSetting(settings)) return;
  settings.media.thumbnails.model = id;
  await chrome.storage.local.set({ settings });
}

let kevAnnounced = false;   // set once the end of a Kev-0.6B download has been announced to the tabs
let picAnnounced = false;   // the same for a picture model download

// ------------------------------------------------------------------ pictures (experimental)
const MEDIA_CACHE_MAX = 1500;
const MEDIA_CACHE_TTL_MS = 30 * 24 * 3600 * 1000;
const FLAGGED_MAX = 2000;
const thumbBlobs = new Map(); // small in-memory LRU of thumbnail blobs

let mediaAvailCache = { at: 0, value: null, model: null };

/** State of a picture classifier for the tabs: available, downloading, downloadable, unavailable or unsupported. */
async function picAvailability(model, force) {
  const r = await pic.readiness(model, force);
  if (r.state === 'unsupported') return 'unsupported';
  if (r.state === 'downloading') return 'downloading';
  if (r.state === 'not-downloaded') return 'downloadable';
  return r.ready ? 'available' : 'unavailable';
}

/** Returns the picture classifier chosen in the settings (`imageModel`) and its state (`image`). */
async function mediaAvailability(force = false) {
  const model = modelSetting(await loadSettings());
  const ttl = 3000;                                    // short, because a classifier can finish downloading while the page is open
  if (!force && mediaAvailCache.value && mediaAvailCache.model === model && Date.now() - mediaAvailCache.at < ttl) return mediaAvailCache.value;
  mediaAvailCache = { at: Date.now(), value: { image: await picAvailability(model, force), imageModel: model }, model };
  // `picReady` tells the scripts that run before the page is drawn whether holding pictures back makes sense
  const picReady = mediaAvailCache.value.image === 'available';
  const { picReady: was = false } = await chrome.storage.local.get('picReady');
  if (was !== picReady) await chrome.storage.local.set({ picReady });
  return mediaAvailCache.value;
}

/** Fetches the thumbnail of a video from YouTube's image server, which allows cross-origin reads. */
async function fetchThumbnail(id) {
  if (!/^[\w-]{11}$/.test(id)) throw new Error('bad video id');
  if (thumbBlobs.has(id)) { const b = thumbBlobs.get(id); thumbBlobs.delete(id); thumbBlobs.set(id, b); return b; }
  let blob = null;
  for (const name of ['mqdefault', 'hqdefault']) {
    const res = await fetch(`https://i.ytimg.com/vi/${id}/${name}.jpg`, { credentials: 'omit' });
    if (!res.ok) continue;
    blob = await res.blob();
    if (blob.size > 1500) break; // a size that does not exist is answered with a tiny placeholder image
  }
  if (!blob) throw new Error('no thumbnail');
  thumbBlobs.set(id, blob);
  while (thumbBlobs.size > 24) thumbBlobs.delete(thumbBlobs.keys().next().value);
  return blob;
}

function blobFromBase64(b64, type) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

async function mediaCacheGet(key) {
  const { mediaCache = {} } = await chrome.storage.local.get('mediaCache');
  const hit = mediaCache[key];
  return hit && Date.now() - hit.t < MEDIA_CACHE_TTL_MS ? hit.p : null;
}

function mediaCachePut(key, p) {
  return exclusive(async () => {
    const { mediaCache = {} } = await chrome.storage.local.get('mediaCache');
    mediaCache[key] = { p, t: Date.now() };
    const keys = Object.keys(mediaCache);
    if (keys.length > MEDIA_CACHE_MAX) {
      keys.sort((a, b) => mediaCache[a].t - mediaCache[b].t).slice(0, keys.length - MEDIA_CACHE_MAX).forEach((k) => delete mediaCache[k]);
    }
    await chrome.storage.local.set({ mediaCache });
  });
}

/** Adds one freshly classified picture to the per-model statistics shown on the Activity page. */
function recordPicture(model, category, p, ms) {
  return exclusive(async () => {
    const { pictureStats = {} } = await chrome.storage.local.get('pictureStats');
    const key = statsKey(model, category);
    pictureStats[key] = recordStat(pictureStats[key], p, ms);
    await chrome.storage.local.set({ pictureStats });
  });
}

/** Classifies a thumbnail with a picture classifier (core/picmodels.js).
 * Returns one probability for the category of the rule. */
async function handleClassifierAsk(settings, msg, model) {
  const c = msg.classifier;
  if (!c || c.model !== model || !CATEGORIES.includes(c.category)) return { p: null, error: 'model-changed' };     // the tab has not received the changed setting yet
  if (!offers(model, c.category)) return { p: null, error: 'not-offered' };
  if (!/^[\w-]{11}$/.test(String(msg.media && msg.media.videoId))) return { p: null, error: 'fetch-failed' };
  const key = `image|${msg.media.videoId}|${model}|${c.category}`;
  const cached = await mediaCacheGet(key);
  if (cached !== null) return { p: cached, cached: true };
  if (!(await pic.readiness(model)).ready) return { p: null, error: 'unavailable' };
  let blob;
  try {
    blob = await fetchThumbnail(msg.media.videoId);
  } catch (e) {
    return { p: null, error: 'fetch-failed' };
  }
  const r = await pic.ask(model, c.category, blob);
  if (typeof r.p !== 'number') return { p: null, error: r.error || 'unavailable' };
  await mediaCachePut(key, r.p);
  await recordPicture(model, c.category, r.p, r.ms);
  return { p: r.p };
}

// ------------------------------------------------------------------ the pictures of a playing video
const VIDEO_CACHE_MAX = 150;                 // videos whose scores are kept, so watching one again costs nothing

const round3 = (p) => Math.round(p * 1000) / 1000;

/** Scores a picture in the asked categories: `{nsfw: 0.93}`, or `{error}`. */
async function scoreIn(model, categories, blob) {
  const out = {};
  for (const c of categories) {
    const r = await pic.ask(model, c, blob);
    if (typeof r.p !== 'number') return { error: r.error || 'unavailable' };
    out[c] = round3(r.p);
  }
  return { scores: out };
}

/** The model for a playing video or another website, and the categories it can answer; or `{error}`. */
async function pictureJudge(settings, categories, on) {
  if (!settings.enabled || !settings.media.enabled || !on) return { error: 'disabled' };
  const model = modelSetting(settings);
  const wanted = CATEGORIES.filter((c) => Array.isArray(categories) && categories.includes(c) && offers(model, c));
  if (!wanted.length) return { error: 'not-offered' };
  if (!(await pic.readiness(model)).ready) return { error: 'unavailable' };
  return { model, wanted };
}

/**
 * Judges one sheet of a video's preview pictures (core/storyboard.js). YouTube's image server lets only YouTube's pages
 * read a sheet, so the content script fetches it: it asks without the picture first and is told `need-image` when the
 * scores are not known yet.
 * @returns {Promise<{scores: object[]}|{error: string}>} one `{nsfw: p}` per picture of the sheet
 */
async function handleVideoSheet(msg) {
  const settings = await loadSettings();
  const board = parseStoryboard(msg.spec);
  if (!board || !Number.isInteger(msg.sheet) || msg.sheet < 0 || msg.sheet >= board.sheets) return { error: 'bad request' };
  const judge = await pictureJudge(settings, msg.categories, settings.media.video.enabled);
  if (judge.error) return judge;
  const key = `${board.id}|${judge.model}|${judge.wanted.join('+')}`;
  const { videoCache = {} } = await chrome.storage.local.get('videoCache');
  const known = videoCache[key] && videoCache[key].sheets[msg.sheet];
  if (known) return { scores: known, cached: true };
  if (typeof msg.image !== 'string' || msg.image.length > 4e6) return { error: 'need-image' };
  const sheet = await createImageBitmap(blobFromBase64(msg.image, 'image/jpeg'));
  const scores = [];
  try {
    const canvas = new OffscreenCanvas(board.w, board.h);
    const ctx = canvas.getContext('2d');
    for (const p of picturesOf(board, msg.sheet)) {
      ctx.drawImage(sheet, -p.x, -p.y);
      const r = await scoreIn(judge.model, judge.wanted, await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.95 }));
      if (r.error) return r;
      scores.push(r.scores);
    }
  } finally { sheet.close(); }
  await exclusive(async () => {
    const { videoCache: cache = {} } = await chrome.storage.local.get('videoCache');
    cache[key] = { t: Date.now(), sheets: { ...(cache[key] ? cache[key].sheets : {}), [msg.sheet]: scores } };
    const keys = Object.keys(cache);
    if (keys.length > VIDEO_CACHE_MAX) keys.sort((a, b) => cache[a].t - cache[b].t).slice(0, keys.length - VIDEO_CACHE_MAX).forEach((k) => delete cache[k]);
    await chrome.storage.local.set({ videoCache: cache });
  });
  return { scores };
}

/** Judges one frame of a video that has no preview pictures (an ad, a live video), sent by the look-ahead. Nothing is kept. */
async function handleVideoFrame(msg) {
  if (typeof msg.image !== 'string' || msg.image.length > 1e6) return { error: 'bad request' };
  const settings = await loadSettings();
  const judge = await pictureJudge(settings, msg.categories, settings.media.video.enabled);
  return judge.error ? judge : scoreIn(judge.model, judge.wanted, blobFromBase64(msg.image, 'image/jpeg'));
}

// ------------------------------------------------------------------ other websites
const PICTURE_MAX_BYTES = 20e6;
const PICTURE_SIDE = 384;            // a picture is made this small before it is handed to the model

let syncing = Promise.resolve();      // a queue of its own: the activity log must not wait for the browser's registration

/** Tells the browser on which websites to run the checks. Called after every change of the settings or permissions. */
async function syncSites() {
  if (!chrome.scripting || !chrome.scripting.registerContentScripts) return;
  const run = syncing.then(async () => {
    const allowed = await chrome.permissions.contains(SITES_PERMISSION);
    const wanted = allowed ? scriptsFor(await loadSettings()) : [];
    const ids = (await chrome.scripting.getRegisteredContentScripts()).map((s) => s.id);
    if (ids.length) await chrome.scripting.unregisterContentScripts({ ids });
    if (wanted.length) await chrome.scripting.registerContentScripts(wanted);
  });
  syncing = run.catch(() => {});
  return run;
}

let sitePacks = null;                // {rulesText, general, all}: read once, while this worker lives
let siteList = null;                 // rules/websites.txt

/** The extension's own list of the posts, comments and results of well-known websites. */
const readSiteList = async () => { siteList = siteList || await (await fetch(chrome.runtime.getURL('rules/websites.txt'))).text(); return siteList; };

/**
 * What the script for other websites needs: the rules that apply there, their word lists, the filters for the host and the
 * words of the language. All rules are sent only for a page with posts or results (`msg.all`, or the list names the website).
 */
async function handleSitePack(msg) {
  const settings = await loadSettings();
  if (!sitePacks || sitePacks.rulesText !== settings.rulesText) {
    const pack = await loadPack(settings);
    const withLists = (rules) => {
      const used = new Set(rules.flatMap((r) => [...r.lexicon, r.spareChannel, r.spareWords].filter(Boolean)));
      return { rules, texts: Object.fromEntries(Object.entries(pack.texts).filter(([name]) => used.has(name))) };
    };
    sitePacks = { rulesText: settings.rulesText, general: withLists(siteRules(pack.parsed.rules)), all: withLists(pack.parsed.rules) };
  }
  const filters = filtersFor([await readSiteList(), settings.sites.filters], hostOf(msg.host) || String(msg.host || ''));
  const all = !!msg.all || (settings.sites.feeds && filters.named);
  const code = pickLanguage(settings.language, Array.isArray(msg.languages) ? msg.languages : []);
  return { ...(all ? sitePacks.all : sitePacks.general), all, filters, catalog: code === DEFAULT_LANGUAGE ? {} : await readCatalog(code) };
}

/** Reads a language file as data: a service worker may not import a module at run time. The file is `export default {JSON};`. */
async function readCatalog(code) {
  try {
    const text = await (await fetch(chrome.runtime.getURL(`src/i18n/${code}.js`))).text();
    return JSON.parse(text.slice(text.indexOf('export default') + 14).trim().replace(/;$/, ''));
  } catch (e) { return {}; }
}

/** Judges one picture of another website: by its address (the browser usually still has it) or by its bytes. */
async function handleSitePicture(msg, sender) {
  const settings = await loadSettings();
  const page = sender && (sender.url || sender.origin);
  if (!siteOn(settings, sender && sender.tab && sender.tab.url ? sender.tab.url : page)) return { error: 'disabled' };
  const judge = await pictureJudge(settings, msg.categories, settings.sites.pictures);
  if (judge.error) return judge;
  let blob;
  let key = null;
  if (typeof msg.image === 'string' && msg.image.length < 4e6) blob = blobFromBase64(msg.image, 'image/jpeg');
  else if (/^https?:\/\//.test(String(msg.url))) {
    key = `site|${hashText(msg.url)}|${judge.model}`;
    const known = {};
    for (const c of judge.wanted) known[c] = await mediaCacheGet(`${key}|${c}`);
    if (Object.values(known).every((p) => p !== null)) return { scores: known, cached: true };
    // the same request the page made for the picture, from the browser's cache when it is still there
    const res = await fetch(msg.url, { cache: 'force-cache', credentials: 'include', redirect: 'follow' });
    if (!res.ok || Number(res.headers.get('content-length')) > PICTURE_MAX_BYTES) return { error: 'fetch-failed' };
    blob = await res.blob();
    if (blob.size > PICTURE_MAX_BYTES) return { error: 'too large' };
  } else return { error: 'bad request' };
  const picture = await createImageBitmap(blob);
  const k = Math.min(1, PICTURE_SIDE / Math.max(picture.width, picture.height));
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(picture.width * k)), Math.max(1, Math.round(picture.height * k)));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';                  // a transparent picture on white, as most pages show it
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(picture, 0, 0, canvas.width, canvas.height);
  picture.close();
  const r = await scoreIn(judge.model, judge.wanted, await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.95 }));
  if (r.scores && key && !(sender && sender.tab && sender.tab.incognito)) for (const c of judge.wanted) await mediaCachePut(`${key}|${c}`, r.scores[c]);
  return r;
}

async function handleMediaAsk(msg) {
  const settings = await loadSettings();
  if (!settings.enabled || !settings.media.enabled || !settings.media.thumbnails.enabled) return { p: null, error: 'disabled' };
  // The model named in the settings answers. A tab that asks for another model gets an error and asks again.
  return handleClassifierAsk(settings, msg, modelSetting(settings));
}

async function handle(msg, sender) {
  switch (msg && msg.type) {
    case 'log':
      return exclusive(() => appendLog(msg.entry));

    case 'watch-tick':
      return exclusive(async () => {
        const settings = await loadSettings();
        const { brk } = settings;
        await recordWatch(msg, sender, settings);
        const next = addPlayback(await readBreakState(brk), Date.now(), Number(msg.seconds) || 0, brk);
        await chrome.storage.local.set({ breakState: next });
        return { ok: true, accumSeconds: next.accumSeconds };
      });

    case 'break-snooze':
    case 'break-dismiss':
      return exclusive(async () => {
        const { brk } = await loadSettings();
        const s = await readBreakState(brk);
        const next = msg.type === 'break-snooze' ? snooze(s, brk) : dismiss(s, brk);
        await chrome.storage.local.set({ breakState: next });
        return { ok: true };
      });

    case 'break-test': // makes the reminder due immediately (button on the settings page)
      return exclusive(async () => {
        const { brk } = await loadSettings();
        const s = await readBreakState(brk);
        await chrome.storage.local.set({ breakState: { ...s, accumSeconds: Math.max(s.accumSeconds, 1), nextDueSeconds: Math.max(s.accumSeconds, 1) } });
        return { ok: true };
      });

    case 'break-reset':
      return exclusive(async () => {
        const { brk } = await loadSettings();
        await chrome.storage.local.set({ breakState: freshState(Date.now(), brk) });
        return { ok: true };
      });

    case 'ai-status':
      // Whether the local model (Kev-0.6B) can answer; see ai/ai-router.js.
      return statusFor({ kev: await kev.readiness(!!msg.force) });

    case 'ai-ask': {
      const settings = await loadSettings();
      if (!settings.ai.enabled) return { p: null, error: 'disabled' };
      const kevState = await kev.readiness();
      const question = String(msg.question || '');
      const text = String(msg.text || '');
      const score = msg.kind === 'score';
      const layers = buildLayers({ kev: { ready: kevState.ready, ask: () => (score ? kev.askScore(question, msg.levels, text) : kev.askNoul(question, text)) } });
      return answerFor(await askLayered(layers));
    }

    // ---- Kev-0.6B management: only pages of this extension may query it or start, stop or delete a download.
    // Content scripts on web pages are rejected.
    case 'kev-status':
    case 'kev-download':
    case 'kev-pause':
    case 'kev-cancel':
    case 'kev-delete':
    case 'kev-progress':
    case 'kev-idle': {
      if (!fromExtensionPage(sender, chrome.runtime.getURL(''), chrome.runtime.id)) return { ok: false, error: 'not allowed' };
      if (msg.type === 'kev-status') return kev.status(msg.preferSet === 'q4f16' ? 'q4f16' : 'q4');
      if (msg.type === 'kev-download') {
        // With debug on, the download may come from a local test server instead of Hugging Face.
        // The files are checked against pinned hashes in both cases.
        const settings = await loadSettings();
        const base = settings.debug && /^http:\/\/(127\.0\.0\.1|localhost):\d+\//.test(String(msg.base || '')) ? String(msg.base) : null;
        await rememberSetup('kev', true);
        return kev.download(msg.set, base);
      }
      if (['kev-pause', 'kev-cancel', 'kev-delete'].includes(msg.type)) await rememberSetup('kev', false);
      if (msg.type === 'kev-pause') return kev.pause();
      if (msg.type === 'kev-cancel') return kev.cancel();
      if (msg.type === 'kev-delete') { const r = await kev.remove(); await chrome.storage.local.set({ kevEpoch: Date.now() }); return r; }
      if (msg.type === 'kev-progress') {
        kev.forget();
        if (msg.job && msg.job.finished && !kevAnnounced) { kevAnnounced = true; await chrome.storage.local.set({ kevEpoch: Date.now() }); }   // makes the tabs query the models again
        if (msg.job && msg.job.phase === 'downloading') kevAnnounced = false;
        return { ok: true };
      }
      // 'kev-idle': no model has been used for a while.
      // Closes the model page unless a download or a loaded model needs it.
      await kev.closeIfIdle();
      return { ok: true };
    }

    // ---- Picture model management: the same restriction to pages of this extension applies.
    case 'pic-status':
    case 'pic-download':
    case 'pic-pause':
    case 'pic-cancel':
    case 'pic-delete':
    case 'pic-retry':
    case 'pic-progress':
    case 'pic-stats':
    case 'pic-test':
    case 'pic-mark':
    case 'pic-stats-reset': {
      if (!fromExtensionPage(sender, chrome.runtime.getURL(''), chrome.runtime.id)) return { ok: false, error: 'not allowed' };
      if (msg.type === 'pic-status') return pic.status(msg.preferSets || {});
      if (msg.type === 'pic-download') {
        const settings = await loadSettings();
        const base = settings.debug && /^http:\/\/(127\.0\.0\.1|localhost):\d+\//.test(String(msg.base || '')) ? String(msg.base) : null;
        if (msg.model === setupModel(settings)) await rememberSetup('pic', true);
        return pic.download(msg.model, msg.set, base);
      }
      if (['pic-pause', 'pic-cancel', 'pic-delete'].includes(msg.type) && (!msg.model || msg.model === setupModel(await loadSettings()))) await rememberSetup('pic', false);
      if (msg.type === 'pic-pause') return pic.pause();
      if (msg.type === 'pic-cancel') return pic.cancel(msg.model);
      if (msg.type === 'pic-delete') { const r = await pic.remove(msg.model); await chrome.storage.local.set({ picEpoch: Date.now() }); return r; }
      if (msg.type === 'pic-retry') { await pic.resetSession(); mediaAvailCache = { at: 0, value: null, model: null }; await chrome.storage.local.set({ picEpoch: Date.now() }); return { ok: true }; }
      if (msg.type === 'pic-progress') {
        pic.forget();
        mediaAvailCache = { at: 0, value: null, model: null };
        if (msg.job && msg.job.finished && !picAnnounced) { picAnnounced = true; await useSetupModel(msg.job.model); await chrome.storage.local.set({ picEpoch: Date.now() }); }   // makes the tabs query the models again
        if (msg.job && msg.job.phase === 'downloading') picAnnounced = false;
        return { ok: true };
      }
      if (msg.type === 'pic-stats') {
        const { pictureStats = {} } = await chrome.storage.local.get('pictureStats');
        return { ok: true, stats: pictureStats };
      }
      if (msg.type === 'pic-test') {          // "Test a file": scores one picture in every category of the model; not counted in the statistics or cached
        const model = picModel(msg.model);
        if (!model || typeof msg.image !== 'string' || msg.image.length > 8e6) return { ok: false, error: 'bad request' };
        if (!(await pic.readiness(model.id)).ready) return { ok: false, error: 'unavailable' };
        const blob = blobFromBase64(msg.image, 'image/jpeg');
        const results = [];
        for (const category of CATEGORIES.filter((c) => offers(model, c))) {
          const r = await pic.ask(model.id, category, blob);
          if (typeof r.p !== 'number') return { ok: false, error: r.error || 'unavailable' };
          results.push({ category, p: r.p, scores: r.scores, ms: r.ms });
        }
        return { ok: true, results };
      }
      if (msg.type === 'pic-stats-reset') {
        return exclusive(async () => {
          const { pictureStats = {} } = await chrome.storage.local.get('pictureStats');
          for (const key of Object.keys(pictureStats)) if (!msg.model || key.startsWith(`${msg.model}|`)) delete pictureStats[key];
          await chrome.storage.local.set({ pictureStats });
          return { ok: true };
        });
      }
      // 'pic-mark': marks a thumbnail as wrongly hidden (blacked out or blurred), or removes that mark.
      const category = String(msg.category || '');
      if (!picModel(msg.model) || !CATEGORIES.includes(category) || !/^[\w-]{11}$/.test(String(msg.id || ''))) return { ok: false, error: 'bad mark' };
      return exclusive(async () => {
        const { pictureStats = {}, log = [] } = await chrome.storage.local.get(['pictureStats', 'log']);
        const key = statsKey(msg.model, category);
        const wrong = msg.wrong !== false;
        pictureStats[key] = markStat(pictureStats[key] || emptyStats(), msg.id, Number(msg.p) || 0, wrong);
        const row = log.find((e) => e.surface === 'thumbnail' && e.id === msg.id);
        if (row) { if (wrong) row.wrong = true; else delete row.wrong; }
        await chrome.storage.local.set({ pictureStats, log });
        return { ok: true, wrong: Object.keys(pictureStats[key].wrong).length };
      });
    }

    case 'setup-start':                // the settings page was opened
      if (!fromExtensionPage(sender, chrome.runtime.getURL(''), chrome.runtime.id)) return { ok: false, error: 'not allowed' };
      return { ok: true, started: await autoSetup() };

    case 'debug-reset-ai': { // browser tests only (debug on): drops the model sessions
      const settings = await loadSettings();
      if (!settings.debug) return { error: 'debug only' };
      await kev.resetSession();
      await pic.resetSession();
      mediaAvailCache = { at: 0, value: null, model: null };
      return { ok: true };
    }

    case 'media-status':
      return mediaAvailability(!!msg.force);

    case 'media-ask':
      return handleMediaAsk(msg);

    case 'video-sheet':
      return handleVideoSheet(msg);

    case 'site-pack':
      return handleSitePack(msg);

    // a part that was chosen in the page (content/picker.js), or the choice taken back
    case 'site-part':
      return exclusive(async () => {
        const settings = await loadSettings();
        const { host, kind, selector } = msg;
        if (!hostOf(host) || !['check', 'hide', 'skip'].includes(kind) || typeof selector !== 'string' || !selector || selector.length > 400 || /[\r\n]/.test(selector)) return { error: 'bad request' };
        settings.sites.filters = msg.undo ? removeLine(settings.sites.filters, partLine(host, kind, selector)) : addPart(settings.sites.filters, host, kind, selector);
        await saveSettings(settings);
        return { ok: true };
      });

    case 'site-picture':
      return handleSitePicture(msg, sender);

    case 'video-frame':
      return handleVideoFrame(msg);

    case 'media-clear':
      return exclusive(async () => {
        await chrome.storage.local.remove(['mediaCache', 'videoCache']);
        thumbBlobs.clear();
        return { ok: true };
      });

    default:
      return { error: 'unknown message' };
  }
}

// Firefox and Safari have no offscreen document, so the model runs in this page and its progress reports are not
// delivered as messages. They are passed to handle() directly, with the sender an offscreen document would have.
kev.onLocalMessage((msg) => handle(msg, { id: chrome.runtime.id, origin: chrome.runtime.getURL('').replace(/\/+$/, ''), url: chrome.runtime.getURL('src/ai/kev-offscreen.html') }));

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  handle(msg, sender).then(sendResponse).catch((e) => sendResponse({ error: String((e && e.message) || e) }));
  return true; // asynchronous response
});

// The website (vianney.cc) may send one message, "hello", to detect whether the extension is installed and its version.
// The manifest restricts external messages to that site (externally_connectable); the origin is checked again here.
const SITE_ORIGINS = ['https://vianney.cc', 'https://www.vianney.cc'];

async function handleSite(msg, sender) {
  if (!sender || !SITE_ORIGINS.includes(String(sender.origin || '').replace(/\/+$/, ''))) return { ok: false, error: 'not allowed' };
  switch (msg && msg.type) {
    case 'hello': return { ok: true, id: chrome.runtime.id, version: chrome.runtime.getManifest().version };
    default: return { ok: false, error: 'unknown message' };
  }
}

// Chrome only: the other browsers lack this event or never fire it, because their manifests have no
// externally_connectable. The check keeps a missing event from stopping the script.
if (chrome.runtime.onMessageExternal) {
  chrome.runtime.onMessageExternal.addListener((msg, sender, sendResponse) => {
    handleSite(msg, sender).then(sendResponse).catch((e) => sendResponse({ ok: false, error: String((e && e.message) || e) }));
    return true;
  });
}

chrome.storage.onChanged.addListener((changes, area) => { if (area === 'local' && changes.settings) syncSites().catch(() => {}); });
if (chrome.permissions) {
  chrome.permissions.onAdded.addListener(() => syncSites().catch(() => {}));
  chrome.permissions.onRemoved.addListener(() => syncSites().catch(() => {}));
}
if (chrome.runtime.onStartup) chrome.runtime.onStartup.addListener(() => { syncSites().catch(() => {}); autoSetup().catch(() => {}); });

chrome.runtime.onInstalled.addListener(async (details) => {
  syncSites().catch(() => {});
  const { settings } = await chrome.storage.local.get('settings');
  if (!settings) await chrome.storage.local.set({ settings: {} });
  if (TARGET.kev) autoSetup().catch(() => {});
  if (details.reason === 'install') chrome.runtime.openOptionsPage();
  if (details.reason === 'update') {
    // Migration: clears leftover toolbar badge text on open tabs.
    try { for (const t of await chrome.tabs.query({})) chrome.action.setBadgeText({ tabId: t.id, text: '' }).catch(() => {}); } catch (e) { /* no tabs to clear */ }
    // Migration: merges duplicate log rows for the same video.
    await exclusive(async () => {
      const { log } = await chrome.storage.local.get('log');
      if (Array.isArray(log) && log.length) await chrome.storage.local.set({ log: compactLog(log, (await loadSettings()).log.max) });
    });
    // Migration: deletes the stored list of flagged videos, which no code reads.
    try { await chrome.storage.local.remove('flaggedVideos'); } catch (e) { /* ignore */ }
  }
});
