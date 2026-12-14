// Entry point of the content script (loaded by loader.js as an ES module).
// Wires together: engine, feed filter, watch guard, break reminder, watch-time tracking, the experimental
// image (thumbnail) check, and Clean up.

import { Engine } from '../core/engine.js';
import { isDue } from '../core/breaktimer.js';
import { loadSettings, loadPack, mergeSettings } from '../shared/config.js';
import { initLanguage } from '../shared/i18n.js';
import { FeedFilter } from './feed.js';
import { WatchGuard } from './watch.js';
import { BreakUI } from './breakcard.js';
import { startWatchTimeTracking } from './watchtime.js';
import { findCards, videoIdOf, inPlayer } from './discover.js';
import { ThumbnailGuard } from './thumbs.js';
import { startPreviewGuard } from './preview.js';
import { startCleanup } from './cleanup.js';
import { CommentFilter } from './comments.js';

function send(msg) {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(msg, (r) => { void chrome.runtime.lastError; resolve(r); });
    } catch (e) {
      resolve(undefined); // the extension was reloaded: this old content script is orphaned
    }
  });
}

export async function start() {
  if (window.__vianneyStarted) return;
  window.__vianneyStarted = true;

  let settings = await loadSettings();
  // The language first: every component below draws its words with t() at the moment it draws them, so the catalog must be loaded before any of them is made.
  // (initLanguage never throws: a catalog that cannot be loaded leaves the words in English.)
  await initLanguage(settings.language);
  let pack = await loadPack(settings);

  // The models live in the service worker (and the offscreen document it opens); this is a thin proxy.
  const backend = {
    enabled: false,                              // the local text model (Kev-0.6B) can answer text questions
    mediaEnabled: { image: false },              // a picture classifier can judge thumbnails, and the settings allow it
    askNoul: (question, text) => send({ type: 'ai-ask', kind: 'noul', question, text }),
    askScore: (question, levels, text) => send({ type: 'ai-ask', kind: 'score', question, levels, text }),
    askMedia: (media, classifier) => send({ type: 'media-ask', media, classifier }),
  };

  const makeEngine = () => new Engine({ rules: pack.parsed.rules, lexicons: pack.lexicons, settings, backend });
  let engine = makeEngine();

  const log = (entry) => { send({ type: 'log', entry: { ...entry, page: location.pathname } }); };

  const thumbs = new ThumbnailGuard({ engine, log, getSettings: () => settings, rescan: () => feed.schedule(0) });
  const feed = new FeedFilter({ engine, log, getSettings: () => settings, onCards: (cards) => thumbs.observe(cards) });
  const watch = new WatchGuard({ engine, log, getSettings: () => settings });
  const comments = new CommentFilter({ engine, log, getSettings: () => settings });

  // ---- break reminder
  let breakState = (await chrome.storage.local.get('breakState')).breakState || null;
  const breakUI = new BreakUI({
    onSnooze: () => send({ type: 'break-snooze' }),
    onDismiss: () => send({ type: 'break-dismiss' }),
  });
  let breakTimer = null;
  function refreshBreak() {
    const due = isDue(breakState, settings.brk);
    clearInterval(breakTimer);
    if (!settings.debug) breakUI.setDebug(null);   // the hook of the end-to-end test (cmd 'break' below) works only while settings.debug is true
    if (!due) { breakUI.remove(); return; }
    // The reminder is a video in a list or a comment, put at a random place and kept there (content/breakcard.js). This loop only brings its times up to date
    // and puts it back if YouTube removed it; the cards are looked for only when it has to be placed.
    const apply = () => breakUI.update({ due: true, seconds: (breakState && breakState.accumSeconds) || 0, cfg: settings.brk, findCards: () => findCards().filter((c) => !inPlayer(c.el)) });
    apply();
    breakTimer = setInterval(apply, 1500);
  }

  // ---- AI availability (checked now and then, because the model can come and go)
  // `key` names which models can answer (the local model Kev-0.6B). When that changes, the answers kept in the engine's cache came from another state of the
  // models, so they are forgotten and the cards are judged again. While the local model is loading or being downloaded the answer is about to change, so ask
  // again soon.
  let aiKey = null;
  let aiSoon = null;
  async function refreshAi() {
    const r = await send({ type: 'ai-status' });
    const was = backend.enabled;
    backend.enabled = !!settings.ai.enabled && !!r && r.availability === 'available';
    const key = r && r.key ? r.key : null;
    const changed = key !== aiKey;
    aiKey = key;
    if (backend.enabled && (!was || changed)) { engine.cache.clear(); feed.refilter(); comments.refilter(); watch.settingsChanged(); }
    clearTimeout(aiSoon);
    if (r && r.loading) aiSoon = setTimeout(refreshAi, 3000);
  }

  // ---- pictures (experimental): can the picture classifier judge thumbnails right now, and do the settings allow it
  async function refreshMedia() {
    const m = settings.media;
    const want = !!settings.enabled && !!m.enabled;
    const r = want ? await send({ type: 'media-status' }) : null;
    const before = JSON.stringify(backend.mediaEnabled);
    backend.mediaEnabled = { image: !!(want && m.thumbnails.enabled && r && r.image === 'available') };
    return JSON.stringify(backend.mediaEnabled) !== before;
  }
  async function applyMedia() {
    await refreshMedia();
    thumbs.refresh();
  }

  feed.start();
  comments.start();
  const cleanup = startCleanup(() => settings);
  startPreviewGuard();
  thumbs.start();
  watch.start();
  startWatchTimeTracking((seconds) => send({ type: 'watch-tick', seconds }));
  refreshBreak();
  refreshAi();
  setInterval(refreshAi, 60000);
  applyMedia();
  setInterval(async () => { if (await refreshMedia()) thumbs.refresh(); }, 60000);

  chrome.storage.onChanged.addListener(async (changes, area) => {
    if (area !== 'local') return;
    if (changes.settings) {
      const prev = settings;
      settings = mergeSettings(changes.settings.newValue);
      if (prev.language !== settings.language) await initLanguage(settings.language);   // the badges are drawn again below (refilter, refresh), in the new language
      if (prev.rulesText !== settings.rulesText) {
        pack = await loadPack(settings);
        engine = makeEngine();
        feed.engine = engine;
        comments.engine = engine;
        watch.engine = engine;
        thumbs.engine = engine;
      }
      engine.setSettings(settings);
      cleanup.refresh();
      feed.refilter();
      comments.refilter();
      watch.settingsChanged();
      refreshBreak();
      refreshAi();
      applyMedia();
    }
    if (changes.kevEpoch) refreshAi();   // the local model was downloaded or deleted: look at once, not in a minute
    if (changes.picEpoch) applyMedia();  // the same for a picture model
    if (changes.breakState) {
      breakState = changes.breakState.newValue || null;
      refreshBreak();
    }
  });

  // ---- debug interface for the end-to-end tests (only when settings.debug is true)
  // The page writes a command into an attribute; we answer in another one. Disabled by default.
  const root = document.documentElement;
  new MutationObserver(async () => {
    if (!settings.debug) return;
    const raw = root.getAttribute('data-vianney-cmd');
    if (!raw) return;
    root.removeAttribute('data-vianney-cmd');
    let reply;
    try {
      const { id, cmd, args } = JSON.parse(raw);
      if (cmd === 'snapshot') {
        reply = {
          id,
          feed: { hidden: feed.hiddenCount, lastScanMs: feed.lastScanMs, findMs: (() => { const t = performance.now(); findCards(); return Math.round(performance.now() - t); })(), cards: findCards().length, ids: findCards().map((c) => c.id), states: [...document.querySelectorAll('[data-vianney-state]')].map((el) => { const a = el.querySelector('a[title]'); const link = el.querySelector('a[href*="/watch?v="], a[href*="/shorts/"]'); return { id: link ? videoIdOf(link) : null, state: el.dataset.vianneyState, reason: el.dataset.vianneyReason, title: (a ? a.getAttribute('title') : el.textContent.replace(/\s+/g, ' ').trim()).slice(0, 90) }; }) },
          watch: watch.snapshot(),
          comments: comments.snapshot(),
          thumbs: thumbs.snapshot(),
          media: backend.mediaEnabled,
          brk: { due: isDue(breakState, settings.brk), state: breakState, ui: breakUI.state() },
          rules: pack.parsed.rules.map((r) => r.id),
          problems: pack.problems,
          aiEnabled: backend.enabled,
        };
      } else if (cmd === 'video') {
        // simulate the page hook announcing a video (for tests): same code path as the real message
        watch.video = null;
        watch.state = { metaChecked: false };
        await watch.onVideo(args.video);
        reply = { id, watch: watch.snapshot() };
      } else if (cmd === 'break') {
        // for the end-to-end test: decide where and with which words the break reminder appears ({kind: 'video' | 'comment', index: n, title: n, caption: n}), or leave it to chance again (no arguments)
        breakUI.setDebug(args && Object.keys(args).length ? args : null);
        refreshBreak();
        reply = { id, ui: breakUI.state() };
      } else if (cmd === 'flush') {
        reply = { id, ok: true };
      } else if (cmd === 'evaluate') {
        const v = await engine.evaluate(args.item, args.surface);
        reply = { id, flagged: v.flagged.map((r) => ({ rule: r.ruleId, p: r.p })), ps: v.ps, action: v.action };
      } else reply = { id, error: 'unknown command' };
    } catch (e) {
      reply = { error: String(e) };
    }
    root.setAttribute('data-vianney-reply', JSON.stringify(reply));
  }).observe(root, { attributes: true, attributeFilter: ['data-vianney-cmd'] });
}
