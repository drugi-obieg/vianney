// Entry point of the content script (loaded by loader.js as an ES module).
// Wires together the engine, feed filter, watch guard, comment filter, break reminder, watch-time tracking,
// the experimental thumbnail check and Clean up.

import { Engine } from '../core/engine.js';
import { isDue } from '../core/breaktimer.js';
import { videoIdFrom } from '../core/lists.js';
import { loadSettings, loadPack, mergeSettings } from '../shared/config.js';
import { initLanguage } from '../shared/i18n.js';
import { FeedFilter } from './feed.js';
import { WatchGuard } from './watch.js';
import { BreakUI } from './breakcard.js';
import { startWatchTimeTracking } from './watchtime.js';
import { findCards, videoIdOf, inPlayer } from './discover.js';
import { ThumbnailGuard } from './thumbs.js';
import { VideoGuard } from './videoguard.js';
import { startPreviewGuard } from './preview.js';
import { startCleanup } from './cleanup.js';
import { CommentFilter } from './comments.js';

function send(msg) {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(msg, (r) => { void chrome.runtime.lastError; resolve(r); });
    } catch (e) {
      resolve(undefined); // the extension was reloaded: this content script is orphaned
    }
  });
}

export async function start() {
  if (window.__vianneyStarted) return;
  window.__vianneyStarted = true;

  let settings = await loadSettings();
  // The language is loaded first: components draw their words with t() when they draw them, so the catalog must
  // exist before any of them is created. initLanguage never throws; a catalog that cannot be loaded leaves English.
  await initLanguage(settings.language);
  let pack = await loadPack(settings);

  // The models run in the service worker (and the offscreen document it opens); this object forwards questions to it.
  const backend = {
    enabled: false,                              // true when the local text model (Kev-0.6B) can answer text questions
    mediaEnabled: { image: false },              // true when a picture classifier is available and the settings allow thumbnail checks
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
  const pictures = new VideoGuard({ engine, send, log, getSettings: () => settings });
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
    if (!settings.debug) breakUI.setDebug(null);   // the 'break' debug command below works only while settings.debug is true
    if (!due) { breakUI.remove(); return; }
    // The reminder is shown as a video card in a list or as a comment, at a random place (content/breakcard.js).
    // This loop updates its times and places it again if YouTube removed it; cards are searched only for placing it.
    const apply = () => breakUI.update({ due: true, seconds: (breakState && breakState.accumSeconds) || 0, cfg: settings.brk, findCards: () => findCards().filter((c) => !inPlayer(c.el)) });
    apply();
    breakTimer = setInterval(apply, 1500);
  }

  // ---- AI availability (polled, because the model can become available or unavailable)
  // `key` identifies which models can answer (the local model Kev-0.6B). When it changes, the engine's cached answers
  // are cleared and the cards are judged again. While the model is loading or downloading, the status is polled
  // again after 3 s.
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

  // ---- pictures (experimental): whether the picture classifier is available and the settings allow thumbnail checks
  async function refreshMedia() {
    const m = settings.media;
    const want = !!settings.enabled && !!m.enabled;
    const r = want ? await send({ type: 'media-status' }) : null;
    const before = JSON.stringify(backend.mediaEnabled);
    backend.mediaEnabled = { image: !!(want && r && r.image === 'available') };   // thumbs.js and videoguard.js look at their own switch
    return JSON.stringify(backend.mediaEnabled) !== before;
  }
  async function applyMedia() {
    await refreshMedia();
    thumbs.refresh();
    pictures.settingsChanged();
  }

  feed.start();
  comments.start();
  const cleanup = startCleanup(() => settings);
  startPreviewGuard();
  thumbs.start();
  pictures.start();
  watch.start();
  startWatchTimeTracking((seconds, video) => send({ type: 'watch-tick', seconds, video }), () => {
    const id = /^\/(?:watch|shorts\/|live\/)/.test(location.pathname) ? videoIdFrom(location.href.replace('/live/', '/shorts/')) : null;
    return id && { id, title: document.title.replace(/^\(\d+\+?\)\s+/, '').replace(/(?:^|\s+-\s+)YouTube$/, '') };
  });
  refreshBreak();
  refreshAi();
  setInterval(refreshAi, 60000);
  applyMedia();
  setInterval(async () => { if (await refreshMedia()) { thumbs.refresh(); pictures.settingsChanged(); } }, 60000);

  chrome.storage.onChanged.addListener(async (changes, area) => {
    if (area !== 'local') return;
    if (changes.settings) {
      const prev = settings;
      settings = mergeSettings(changes.settings.newValue);
      if (prev.language !== settings.language) await initLanguage(settings.language);   // refilter and refresh below draw the badges again in the new language
      if (prev.rulesText !== settings.rulesText) {
        pack = await loadPack(settings);
        engine = makeEngine();
        feed.engine = engine;
        comments.engine = engine;
        watch.engine = engine;
        thumbs.engine = engine;
        pictures.engine = engine;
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
    if (changes.kevEpoch) refreshAi();   // the local model was downloaded or deleted: check at once instead of at the next poll
    if (changes.picEpoch) applyMedia();  // a picture model was downloaded or deleted
    if (changes.breakState) {
      breakState = changes.breakState.newValue || null;
      refreshBreak();
    }
  });

  // ---- debug interface for the end-to-end tests (only when settings.debug is true)
  // A test writes a command into the data-vianney-cmd attribute of <html> and reads the reply from data-vianney-reply.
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
          pictures: pictures.snapshot(),
          media: backend.mediaEnabled,
          brk: { due: isDue(breakState, settings.brk), state: breakState, ui: breakUI.state() },
          rules: pack.parsed.rules.map((r) => r.id),
          problems: pack.problems,
          aiEnabled: backend.enabled,
        };
      } else if (cmd === 'video') {
        // simulates the page hook announcing a video, through the same code path as the real message
        watch.video = null;
        watch.state = { metaChecked: false };
        await watch.onVideo(args.video);
        reply = { id, watch: watch.snapshot() };
      } else if (cmd === 'break') {
        // sets where and with which words the break reminder appears
        // ({kind: 'video' | 'comment', index: n, title: n, caption: n}); no arguments restore the random choice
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
