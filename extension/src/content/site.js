// Other websites (only after the user switched them on in the settings): the same rules as on YouTube, applied to any page.
//
//  - Page     The title and the address are judged like a video title. A page whose rule asks for a warning on YouTube is
//             covered by the same warning here.
//  - Words    A listed word is masked in the text (▮▮▮), as in the captions of a video.
//  - Pieces   Posts, comments, messages and search results are judged as a whole (content/pieces.js).
//  - Links    A link or heading about an impure subject is blurred. The first click shows it, the next one follows it.
//  - Pictures Judged by the picture model before they are shown; an indecent one turns black, with a "Show" button.
//  - Videos   content/videoguard.js.
// To pieces, all rules apply; to the rest, only those that hold everywhere (siteRules in core/sites.js). The word lists decide at once; the text model, if there
// is one, is asked about a limited number of links and headings with a weak cue. Text the user types is never touched, nor is code.
// The browser runs this file joined with its modules (site.bundle.js, tools/make-site-bundle.mjs). Rules, word lists and
// the language come from the service worker, so that no file of the extension has to be open to websites.
// Not covered: pictures set as a background by a style sheet, and text drawn in pictures or on a canvas.

import { Engine } from '../core/engine.js';
import { pageFrom, judgePage } from '../core/history.js';
import { parseLexicon } from '../core/lexicon.js';
import { hashText } from '../core/text.js';
import { hostOf, siteOn, siteRules } from '../core/sites.js';
import { loadSettings, mergeSettings } from '../shared/config.js';
import { initLanguage, t } from '../shared/i18n.js';
import { createOverlay } from './warning.js';
import { VideoGuard } from './videoguard.js';
import { PieceGuard } from './pieces.js';
import { startPicker } from './picker.js';

const SKIP = 'script, style, noscript, textarea, input, select, code, pre, kbd, samp, svg, [contenteditable=""], [contenteditable="true"], [data-vianney-ui]';
const TOPICS = 'a[href], h1, h2, h3, h4, [role="heading"]';
const SLICE_MS = 8;                  // work per turn, so that a long page stays smooth
const MIN_PICTURE = 64;              // smaller pictures are icons
const NEAR = '800px 0px';
const PICTURES_AT_ONCE = 3;
const LOG_AFTER_MS = 2500;
const ASKS_PER_PAGE = 40;            // links and headings per page that the text model is asked about

function send(msg) {
  return new Promise((resolve) => {
    try { chrome.runtime.sendMessage(msg, (r) => { void chrome.runtime.lastError; resolve(r); }); } catch (e) { resolve(undefined); }
  });
}

/** Text: masks words and blurs links and headings. */
class TextGuard {
  constructor({ engine, getSettings, found, apart }) {
    this.engine = engine;
    this.getSettings = getSettings;
    this.found = found;
    this.apart = apart;              // whether a link is judged with the piece around it
    this.skip = SKIP;
    this.nodes = new WeakMap();      // text node -> its text after the check
    this.before = new WeakMap();     // text node -> its text before words were masked
    this.topics = new WeakMap();     // link or heading -> text that was judged
    this.queue = [];
    this.timer = 0;
    this.asks = ASKS_PER_PAGE;
  }

  original(node) { return this.nodes.get(node) === node.nodeValue && this.before.has(node) ? this.before.get(node) : node.nodeValue; }

  add(root) {
    if (root.nodeType === 1 || root.nodeType === 3) this.queue.push(root);
  }

  /** Works off what was added, one slice now (before the browser draws it), the rest in later turns. */
  run() {
    if (this.running) return;
    this.running = true;
    const end = performance.now() + SLICE_MS;
    while (this.queue.length && performance.now() < end) {
      const item = this.queue[0];
      if (item.walker) {
        const node = item.walker.nextNode();
        if (node) this.check(node); else this.queue.shift();
      } else if (!item.isConnected || (item.parentElement && item.parentElement.closest(this.skip))) this.queue.shift();
      else if (item.nodeType === 3) { this.queue.shift(); if (this.nodes.get(item) === item.nodeValue) continue; this.words(item); const topic = item.parentElement && item.parentElement.closest(TOPICS); if (topic) this.topic(topic); }
      else {
        const walker = document.createTreeWalker(item, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, (n) => (n.nodeType === 1 && n.matches(this.skip) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT));
        this.queue[0] = { walker };
        if (!item.matches(this.skip)) this.check(item); else this.queue.shift();
      }
    }
    this.running = false;
    if (this.queue.length && !this.timer) this.timer = setTimeout(() => { this.timer = 0; this.run(); }, 12);
  }

  check(node) {
    if (node.nodeType === 3) this.words(node);
    else if (node.matches(TOPICS)) this.topic(node);
  }

  words(node) {
    const text = node.nodeValue;
    if (!text || text.length < 3 || this.nodes.get(node) === text || !/\p{L}/u.test(text)) return;
    let out = text;
    if (this.getSettings().sites.words) out = this.engine.maskText(text);
    this.nodes.set(node, out);
    if (out !== text) { this.before.set(node, text); node.nodeValue = out; this.found({}); }
  }

  topic(el) {
    if (!this.getSettings().sites.links || this.apart(el)) return;
    const text = el.textContent.replace(/\s+/g, ' ').trim();
    if (text.length < 8 || text.length > 300 || this.topics.get(el) === text) return;
    this.topics.set(el, text);
    if (el.dataset.vianneySite === 'shown') return;
    // a word that is masked is dealt with; the link is judged by what is left of it
    const item = { title: this.getSettings().sites.words ? this.engine.maskText(text, '') : text };
    const verdict = this.engine.evaluateQuick(item, 'feed-card');
    this.blur(el, text, verdict.top);
    if (verdict.top || !verdict.undecided || this.asks <= 0) return;
    this.asks--;
    this.engine.evaluate(item, 'feed-card').then((v) => { if (v.top && this.topics.get(el) === text) this.blur(el, text, v.top); }).catch(() => {});
  }

  blur(el, text, top) {
    if (!top) { if (el.dataset.vianneySite) delete el.dataset.vianneySite; return; }
    if (el.parentElement && el.parentElement.closest('[data-vianney-site="blur"]')) return;      // blurred with what is around it
    el.dataset.vianneySite = 'blur';
    if (!el.title) el.title = t('{rule}. Click to show.', { rule: t(top.title) }); // i18n-dynamic: the inner t() translates a rule name
    this.found({ ruleId: top.ruleId, p: top.p, text });
  }
}

/** Pictures: judged near the screen, invisible until then (site.css). */
class PictureGuard {
  constructor({ engine, getSettings, found }) {
    this.engine = engine;
    this.getSettings = getSettings;
    this.found = found;
    this.known = new Map();          // address -> top rule or null
    this.queue = new Set();
    this.busy = 0;
    this.button = null;
    this.near = new IntersectionObserver((entries) => { for (const e of entries) if (e.isIntersecting) { this.near.unobserve(e.target); this.want(e.target); } }, { rootMargin: NEAR });
  }

  active() { return this.getSettings().sites.pictures && this.engine.mediaUsable() && this.engine.pictureRules().length > 0; }

  add(img) {
    if (!this.active()) { this.mark(img, 'ok'); return; }
    if (this.skip && img.closest(this.skip)) { this.mark(img, 'ok'); return; }
    if (!img.complete || !img.currentSrc) return;                     // its load event brings it back
    if (img.dataset.vianneyPic && img.dataset.vianneyPicSrc === hashText(img.currentSrc)) return;
    delete img.dataset.vianneyPic;                                     // another picture in the same element
    const r = img.getBoundingClientRect();
    const [w, h] = r.width ? [r.width, r.height] : [img.naturalWidth, img.naturalHeight];
    if (w < MIN_PICTURE || h < MIN_PICTURE || /^data:image\/svg|\.svg(?:$|\?)/i.test(img.currentSrc)) { this.mark(img, 'ok'); return; }
    if (this.known.has(img.currentSrc)) this.settle(img, this.known.get(img.currentSrc));
    else this.near.observe(img);
  }

  want(img) { this.queue.add(img); this.pump(); }

  pump() {
    while (this.busy < PICTURES_AT_ONCE && this.queue.size) {
      const img = this.queue.values().next().value;
      this.queue.delete(img);
      if (!img.isConnected) continue;
      this.busy++;
      this.judge(img).catch(() => this.mark(img, 'ok')).finally(() => { this.busy--; this.pump(); });
    }
  }

  async judge(img) {
    const src = img.currentSrc;
    const categories = [...new Set(this.engine.pictureRules().map((r) => r.category))];
    const own = /^(?:data|blob):/.test(src);
    const r = await send({ type: 'site-picture', categories, ...(own ? { image: this.draw(img) } : { url: src }) });
    if (img.currentSrc !== src) { this.add(img); return; }
    if (!r || !r.scores) { this.mark(img, 'ok'); return; }            // cannot be judged: shown
    const top = this.engine.judgeScores(r.scores);
    this.known.set(src, top);
    this.settle(img, top);
    if (top) this.found({ ruleId: top.ruleId, p: top.p });
  }

  draw(img) {
    const canvas = document.createElement('canvas');
    const k = Math.min(1, 384 / Math.max(img.naturalWidth, img.naturalHeight));
    canvas.width = Math.max(1, Math.round(img.naturalWidth * k));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * k));
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.9).split(',')[1];
  }

  settle(img, top) { this.mark(img, top ? 'black' : 'ok'); }

  mark(img, state) {
    img.dataset.vianneyPic = state;
    img.dataset.vianneyPicSrc = hashText(img.currentSrc || '');
  }

  /** One shared "Show" button that appears over the blacked-out picture under the mouse or finger. */
  offer(img) {
    if (!this.button) {
      this.button = document.createElement('div');
      this.button.dataset.vianneyUi = 'show';
      const root = this.button.attachShadow({ mode: 'open' });
      root.innerHTML = '<style>button{all:unset;cursor:pointer;font:600 12px system-ui,sans-serif;padding:5px 10px;border-radius:5px;background:#7a1f2b;color:#fff}button:hover,button:focus-visible{background:#96303d}</style><button type="button"></button>';
      root.querySelector('button').addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); if (this.over) this.over.dataset.vianneyPic = 'shown'; this.button.remove(); });
    }
    this.over = img;
    this.button.shadowRoot.querySelector('button').textContent = t('Show');
    const r = img.getBoundingClientRect();
    this.button.style.cssText = `position:fixed;z-index:2147483000;left:${Math.max(0, r.left) + 6}px;top:${Math.max(0, r.top) + 6}px;`;
    document.documentElement.append(this.button);
    clearTimeout(this.gone);
    this.gone = setTimeout(() => this.button.remove(), 3000);
  }
}

export async function start() {
  if (window.__vianneySite) return;
  window.__vianneySite = true;
  if (window.top === window && location.hostname === 'www.youtube.com') return;      // see site-early.js
  const root = document.documentElement;
  const showAll = () => root.removeAttribute('data-vianney-pics');
  let settings = await loadSettings();
  const host = location.hostname || (() => { try { return new URL(document.referrer).hostname; } catch (e) { return ''; } })();
  // a frame counts as part of the website it is shown on (Firefox does not name the pages above a frame)
  const above = [...(location.ancestorOrigins || [])];
  const checked = () => [host, ...above].every((h) => siteOn(settings, h));
  if (!checked()) { showAll(); return; }
  const site = hostOf(above[above.length - 1] || host);      // the website in the address bar
  const languages = typeof navigator.languages === 'object' ? [...navigator.languages] : [navigator.language];
  let pack = await send({ type: 'site-pack', languages, host });
  if (!pack || !pack.rules) { showAll(); return; }
  await initLanguage(settings.language, languages, async () => pack.catalog);
  const backend = {
    enabled: false,
    mediaEnabled: { image: false },
    askNoul: (question, body) => send({ type: 'ai-ask', kind: 'noul', question, text: body }),
    askScore: (question, levels, body) => send({ type: 'ai-ask', kind: 'score', question, levels, text: body }),
  };
  const makeEngine = (rules) => new Engine({ rules, lexicons: Object.fromEntries(Object.entries(pack.texts).map(([name, text]) => [name, parseLexicon(text, name)])), settings, backend });
  let engine = makeEngine(siteRules(pack.rules));

  // One row in the activity log for each page.
  let seen = { id: '', ps: {}, texts: new Map() };
  let logTimer = 0;
  let logged = '';
  const found = ({ ruleId, p, text }) => {
    const id = `site:${hashText(location.host + location.pathname)}`;
    if (seen.id !== id) seen = { id, ps: {}, texts: new Map() };               // some websites change pages without loading a new one
    if (ruleId) seen.ps[ruleId] = Math.max(seen.ps[ruleId] || 0, p);
    const texts = seen.texts.get(ruleId) || [];
    if (text && texts.length < 6) seen.texts.set(ruleId, [...texts, text.slice(0, 120)]);
    if (!Object.keys(seen.ps).length || window.top !== window) return;               // masked words alone are not worth a row
    clearTimeout(logTimer);
    logTimer = setTimeout(() => {
      const again = logged === id;
      logged = id;
      send({ type: 'log', entry: {
        surface: 'site', id, again, title: document.title.slice(0, 160), channel: site, ps: seen.ps, flagged: Object.keys(seen.ps), uncertain: [],
        action: 'cover', hits: [...seen.texts].map(([rule, hits]) => ({ rule, hits })), page: location.pathname,
      } });
    }, LOG_AFTER_MS);
  };

  const pieces = new PieceGuard({
    getSettings: () => settings, found, original: (node) => text.original(node),
    // the rules about subjects are only needed, and only sent, when the page has such pieces
    getEngine: async () => { if (!pack.all) { const more = await send({ type: 'site-pack', languages, host, all: true }); if (more && more.rules) pack = more; } return pack.all ? makeEngine(pack.rules) : null; },
  });
  const text = new TextGuard({ engine, getSettings: () => settings, found, apart: (el) => pieces.covers(el) });
  const pictures = new PictureGuard({ engine, getSettings: () => settings, found });
  const videos = new VideoGuard({ engine, send, log: (entry) => send({ type: 'log', entry: { ...entry, channel: site, page: location.pathname } }), getSettings: () => ({ ...settings, media: { ...settings.media, video: { ...settings.media.video, enabled: settings.media.video.enabled && settings.sites.videos } } }) });
  const guards = [text, pictures, videos];
  const useFilters = () => {
    pieces.setFilters(checked() ? pack.filters : { check: [], hide: [], skip: [] });           // switched off meanwhile: the posts come back at once
    text.skip = pieces.skip ? `${SKIP}, ${pieces.skip}` : SKIP;
    pictures.skip = pieces.skip;
  };
  useFilters();

  // ---- the page as a whole
  let warned = '';
  let judged = '';
  const checkPage = () => {
    if (window.top !== window || !settings.sites.pages || judged === `${location.href} ${document.title}`) return;
    judged = `${location.href} ${document.title}`;
    const page = pageFrom({ url: location.href, title: document.title });
    if (!page || warned === page.key) return;
    const verdict = judgePage(engine, page, settings.lists);
    const rule = verdict && verdict.rules.map((r) => pack.rules.find((x) => x.id === r.id)).find((r) => r && engine.actionFor(r, 'watch-meta') === 'warn-overlay');
    if (!rule) return;
    warned = page.key;
    const close = () => overlay.remove();
    const overlay = createOverlay({
      title: t(rule.name), // i18n-dynamic: a rule name (rules/*.rules)
      reason: t('The title or address of this page is flagged.'),
      anyway: t('Show anyway'),
      onWatch: close,
      onLeave: () => { if (history.length > 1) history.back(); else location.href = 'about:blank'; },
    });
    overlay.style.cssText += 'inset:0;';
    root.append(overlay);
    found({ ruleId: rule.id, p: 1, text: document.title });
  };

  // ---- pictures need the model; until it is known to be there, nothing is held back
  async function refreshMedia() {
    const r = settings.media.enabled && (settings.sites.pictures || settings.sites.videos) ? await send({ type: 'media-status' }) : null;
    const was = backend.mediaEnabled.image;
    backend.mediaEnabled = { image: !!r && r.image === 'available' };
    root.toggleAttribute('data-vianney-pics', pictures.active());
    if (was !== backend.mediaEnabled.image) { document.querySelectorAll('img').forEach((img) => { delete img.dataset.vianneyPicSrc; pictures.add(img); }); videos.settingsChanged(); }
  }

  const collect = (node) => {
    text.add(node);
    pieces.add(node);
    if (node.nodeType !== 1) return;
    if (node.localName === 'img') pictures.add(node);
    else if (node.getElementsByTagName) for (const img of node.getElementsByTagName('img')) pictures.add(img);
  };
  const scan = (nodes) => { nodes.forEach(collect); text.run(); pieces.run(); };
  new MutationObserver((records) => {
    const added = new Set();
    const nodes = [];
    for (const r of records) {
      if (r.type === 'characterData') { text.add(r.target); pieces.add(r.target); }
      // while a page loads, every element is reported by itself; what lies in one that was just added is read with it
      else for (const n of r.addedNodes) { if (!added.has(n.parentNode)) nodes.push(n); added.add(n); }
    }
    scan(nodes);
    checkPage();
  }).observe(root, { childList: true, subtree: true, characterData: true });
  document.addEventListener('load', (e) => { if (e.target instanceof HTMLImageElement) pictures.add(e.target); }, true);
  document.addEventListener('error', (e) => { if (e.target instanceof HTMLImageElement) pictures.mark(e.target, 'ok'); }, true);
  document.addEventListener('pointerover', (e) => {
    const img = e.target.closest && (e.target.closest('img[data-vianney-pic="black"]') || (e.target.querySelector && e.target.children.length < 4 && e.target.querySelector(':scope > img[data-vianney-pic="black"]')));
    if (img) pictures.offer(img);
  }, true);
  document.addEventListener('click', (e) => {
    if (!e.target.closest) return;
    const el = e.target.closest('[data-vianney-site="blur"]');
    if (el) el.dataset.vianneySite = 'shown'; else if (!pieces.reveal(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
  }, true);

  const ai = settings.ai.enabled ? await send({ type: 'ai-status' }) : null;
  backend.enabled = !!ai && ai.availability === 'available';
  await refreshMedia();
  videos.start();
  scan([root]);
  checkPage();
  document.addEventListener('DOMContentLoaded', checkPage);
  setInterval(refreshMedia, 60000);

  chrome.storage.onChanged.addListener(async (changes, area) => {
    if (area !== 'local') return;
    if (changes.settings) {
      const before = settings;
      settings = mergeSettings(changes.settings.newValue);
      const changed = (...keys) => keys.some((k) => JSON.stringify(before[k]) !== JSON.stringify(settings[k]));
      if (changed('rulesText', 'sites')) {
        const next = await send({ type: 'site-pack', languages, host, all: !!pack.all });
        if (next && next.rules) { pack = next; engine = makeEngine(siteRules(pack.rules)); for (const g of guards) g.engine = engine; pieces.engine = null; }
      }
      engine.setSettings(settings);
      if (pieces.engine) pieces.engine.setSettings(settings);
      if (changed('rulesText', 'sites', 'sensitivity', 'actions', 'ruleEnabled')) { judged = ''; useFilters(); pieces.add(document.body); pieces.run(); }
      await refreshMedia();
      videos.settingsChanged();
    }
    if (changes.picEpoch) refreshMedia();
  });

  // the pop-up asks for the choice of parts ("Choose parts of this page")
  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (!msg || msg.type !== 'pick' || window.top !== window) return;
    startPicker({ save: (part) => send({ type: 'site-part', host, ...part }), take: (part) => send({ type: 'site-part', host, ...part, undo: true }) });
    reply({ ok: true });
  });
}
