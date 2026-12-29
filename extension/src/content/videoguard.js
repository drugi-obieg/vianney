// The pictures of a playing video: judged before they are seen, and covered while an indecent one is on the screen.
//
// Where the pictures come from, best source first:
//  1. The preview pictures of the whole video (core/storyboard.js), a few minutes ahead of the visible position.
//  2. For ads, live videos and other websites: frames from the look-ahead (ahead-main.js), up to 12 seconds ahead.
//  3. When a player allows neither: the visible video itself, twice a second. A picture is then seen for a moment.
// The picture rules decide (`where: thumbnail`, the same rules, levels and model as for thumbnails). The sound goes on;
// speech is the subject of the subtitle rules.
// A stretch that is not judged yet is covered too ("hold"), but only for a few seconds, and not at all while the model is
// missing, so a failure never blacks out a video.
// Every video on the screen has its own state and its own cover: the opened one, the small player, a preview in a list.
// Which video a player shows comes from the player itself (players-main.js), so the cover stays while the page around it
// changes to another place. The pictures over the time bar are covered by seekpreview.js.

import { parseStoryboard, picturesOf, nextSheet, sheetAt, sheetSources, sheetUrl, coverSpans } from '../core/storyboard.js';
import { listVerdict } from '../core/lists.js';
import { onNavigating } from '../shared/nav.js';
import { t } from '../shared/i18n.js';
import { SeekPreviews } from './seekpreview.js';

const TICK_MS = 200;
const AHEAD_SECONDS = 150;           // how far ahead of the visible position the preview pictures are judged
const RETRY_MS = 5000;
const FETCH_MS = 5000;
const BOARD_HOLD_SECONDS = 12;       // with preview pictures one judgement settles a long stretch, so it is waited for: loading the model takes a few seconds
const PLAYER = '#movie_player, .html5-video-player';
const MIN_SIDE = 160;                // smaller videos (previews, stickers) are left alone

const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

async function fetchSheet(url) {
  let error;
  for (const source of sheetSources(url)) {
    try {
      const res = await fetch(source, { credentials: 'omit', signal: AbortSignal.timeout(FETCH_MS) });
      if (res.ok) return await res.blob();
      error = new Error(`HTTP ${res.status}`);
    } catch (e) { error = e; }
  }
  throw error;
}

async function toBase64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
}

/** The video the user is looking at: the largest one that plays, or else the largest one. */
export function mainVideo(root = document) {
  let best = null;
  let bestScore = 0;
  for (const v of root.querySelectorAll('video')) {
    const r = (v.closest(PLAYER) || v).getBoundingClientRect();     // YouTube's <video> has no size for a moment after each change of source
    if (r.width < MIN_SIDE || r.height < MIN_SIDE / 2) continue;
    const score = r.width * r.height * (v.paused ? 1 : 10);
    if (score > bestScore) { bestScore = score; best = v; }
  }
  return best;
}

/** The videos to look after: the main one, and every other one on the screen that plays or was looked after before. */
export function watchedVideos(met, root = document) {
  const main = mainVideo(root);
  const out = main ? [main] : [];
  for (const v of root.querySelectorAll('video')) {
    if (v === main || (v.paused && !met.has(v))) continue;
    const r = (v.closest(PLAYER) || v).getBoundingClientRect();
    if (r.width >= MIN_SIDE && r.height >= MIN_SIDE / 2 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth) out.push(v);
  }
  return out;
}

const COVER_STYLE = `div { position: absolute; inset: 0; background: #000; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; color: #cbbfa8; font: 14px/1.4 system-ui, sans-serif; text-align: center; }
  span { padding: 0 16px; } p { margin: 0; display: flex; gap: 8px; pointer-events: auto; }
  button { all: unset; cursor: pointer; padding: 5px 12px; border-radius: 5px; background: rgba(255,255,255,.14); color: #fff; font-weight: 600; } button:hover, button:focus-visible { background: rgba(255,255,255,.3); }`;

/** The black cover of one video. The video itself is made black as well (video-hold.css). */
class Cover {
  constructor(video) {
    this.video = video;
    this.host = document.createElement('div');
    this.host.dataset.vianneyUi = 'cover';
    const root = this.host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = COVER_STYLE;
    this.box = document.createElement('div');
    root.append(style, this.box);
  }

  /** @param {string} key what the cover is for; its text is written again only when that changes */
  show(key, flagged, write) {
    this.video.dataset.vianneyDark = '';
    if (this.key !== key) {
      this.key = key;
      this.host.dataset.vianneyCover = flagged ? 'flagged' : 'hold';
      this.box.replaceChildren();
      if (write) write(this.box);
    }
    this.place();
  }

  /** Lays the cover over the picture. In YouTube's player it lies under the controls, which stay usable. */
  place() {
    const { video, host } = this;
    const full = document.fullscreenElement;
    const player = video.closest(PLAYER);
    const parent = player || (full && full !== video && full.contains(video) ? full : document.body);
    if (host.parentElement !== parent) parent.append(host);
    const v = player ? null : video.getBoundingClientRect();
    // YouTube moves the <video> element out of its frame while it loads, so the cover fills the player instead of following it
    const area = v ? `left:${v.left}px;top:${v.top}px;width:${v.width}px;height:${v.height}px;` : 'left:0;top:0;width:100%;height:100%;';
    const css = `position:${v ? 'fixed' : 'absolute'};pointer-events:none;z-index:${v ? 2147483000 : 11};${area}`;
    if (this.css !== css) { this.css = css; host.style.cssText = css; }
  }

  remove() {
    this.host.remove();
    delete this.video.dataset.vianneyDark;
  }
}

export class VideoGuard {
  /** @param {{engine: object, send: Function, log: Function, getSettings: Function}} deps */
  constructor({ engine, send, log, getSettings }) {
    this.engine = engine;
    this.send = send;
    this.log = log;
    this.getSettings = getSettings;
    this.details = null;             // {id, title, author, channelId, board} of the video in the address bar
    this.sources = new Map();        // address of a source -> the details of the video that is played from it
    this.tracks = new Map();         // what is known about a source (a video, or one ad): see track()
    this.covers = new Map();         // <video> -> Cover
    this.met = new WeakSet();
    this.logged = new Set();
    this.turn = 0;
    this.busy = false;
    this.frameWaits = null;
  }

  start() {
    this.previews = new SeekPreviews({ trackOf: (id) => this.tracks.get(`id:${id}`), wanted: () => this.work(), allowed: (tr) => this.allowed(tr.details), judge: (url, crop) => this.judgePart(url, crop) });
    window.addEventListener('message', (e) => {
      if (e.source !== window || !e.data || e.data.source !== 'vianney-main') return;
      if (e.data.type === 'video') this.onDetails(e.data.video);
      if (e.data.type === 'playing') this.onPlaying(e.data);
      if (e.data.type === 'ahead-frame' && this.frameWaits) this.frameWaits(e.data);
    });
    window.postMessage({ source: 'vianney-iso', type: 'which' }, location.origin);
    onNavigating(() => { this.details = null; });          // the videos that go on playing keep their details, tracks and covers
    this.timer = setInterval(() => this.tick(), TICK_MS);
    // a new source or a jump: decide at once, before its first picture is drawn
    for (const name of ['loadstart', 'loadedmetadata', 'loadeddata', 'seeking', 'play', 'playing']) document.addEventListener(name, (e) => { if (e.target instanceof HTMLVideoElement) this.tick(); }, true);
    const follow = () => { for (const c of this.covers.values()) c.place(); };
    for (const name of ['scroll', 'resize', 'fullscreenchange']) window.addEventListener(name, follow, { capture: true, passive: true });
  }

  read(v) {
    const board = parseStoryboard(v.storyboard);
    return { id: v.id, title: v.title, author: v.author, channelId: v.channelId, board: board && board.id === v.id ? board : null };
  }

  onDetails(v) {
    if (!v || (this.details && this.details.id === v.id && this.details.board)) return;
    this.details = this.read(v);
  }

  /** What a player says about itself (players-main.js). */
  onPlaying({ src, video }) {
    const known = this.sources.get(src);
    if (!video || !src || (known && known.id === video.id && known.board)) return;
    this.sources.delete(src);
    this.sources.set(src, this.read(video));
    while (this.sources.size > 30) this.sources.delete(this.sources.keys().next().value);
    this.tick();
  }

  active() {
    const s = this.getSettings();
    return !!s.enabled && s.media.video.enabled && this.engine.mediaUsable() && this.engine.pictureRules().length > 0;
  }

  /** After a change of rules, levels or model: the kept scores are judged again; another model starts over. */
  settingsChanged() {
    const model = this.engine.mediaModel();
    if (this.model !== model) this.tracks.clear();
    if (this.previews) this.previews.forget();
    this.model = model;
    for (const tr of this.tracks.values()) this.plan(tr);
    if (this.previews) this.previews.refresh();
    if (!this.active()) this.uncoverAll();
  }

  /** The state of the source that is playing: scores by second, the stretches to cover, and what the user chose to see. */
  track(video) {
    const player = video.closest(PLAYER);
    const ad = !!player && player.classList.contains('ad-showing');
    const details = ad ? null : this.sources.get(video.currentSrc) || (player && player.id === 'movie_player' ? this.details : null);
    const opened = details && this.details && this.details.id === details.id ? this.details.board : null;
    const board = details ? details.board || opened : null;
    const key = board ? `id:${board.id}` : `src:${video.currentSrc}`;
    let tr = this.tracks.get(key);
    if (!tr) {
      tr = { key, ad, board, step: board ? board.step : 1, sheets: new Map(), wanted: new Set(), scores: new Map(), spans: [], shown: new Set(), heldSince: 0, gaveUp: false, live: false, retryAt: 0 };
    }
    this.tracks.delete(key);
    this.tracks.set(key, tr);          // the last ones used stay
    while (this.tracks.size > 20) this.tracks.delete(this.tracks.keys().next().value);
    if (board && tr.quiet !== video.currentSrc) { tr.quiet = video.currentSrc; window.postMessage({ source: 'vianney-iso', type: 'ahead-off', src: video.currentSrc }, location.origin); }   // the copies of this source are not needed
    if (details) tr.details = details;
    return tr;
  }

  tick() {
    this.takeOver();
    const on = this.active();
    this.seen = [];
    const covered = new Set();
    for (const video of on ? watchedVideos(this.met) : []) {
      if (!video.currentSrc) continue;
      this.met.add(video);
      const tr = this.track(video);
      if (!tr.ad && this.allowed(tr.details)) continue;
      this.seen.push({ video, tr });
      if (this.show(video, tr)) covered.add(video);
    }
    for (const video of [...this.covers.keys()]) if (!covered.has(video)) this.uncover(video);
    if (this.previews) this.previews.tick(on);
    this.work();
  }

  /** Judges the next pictures, one request at a time; the videos on the screen take turns. */
  work() {
    if (this.busy || document.visibilityState !== 'visible' || !this.seen) return;
    const ready = this.seen.filter(({ video, tr }) => Date.now() >= tr.retryAt && (tr.board ? this.sheetFor(video, tr) !== null : !video.ended));
    if (!ready.length) return;
    const { video, tr } = ready[this.turn++ % ready.length];
    this.busy = true;
    (tr.board ? this.judgeSheet(video, tr) : this.judgeFrame(video, tr))
      .catch(() => this.failed(tr))
      .finally(() => { this.busy = false; if (tr.wanted.size) this.work(); });
  }

  /** The next sheet to judge: one that the time bar needs, or else the next one that will play. */
  sheetFor(video, tr) {
    for (const n of tr.wanted) if (!tr.sheets.has(n)) return n; else tr.wanted.delete(n);
    return nextSheet(tr.board, video.currentTime, AHEAD_SECONDS, (s) => tr.sheets.has(s));
  }

  /** Whether a video or its channel is on the user's list of allowed ones. */
  allowed(d = this.details) {
    return !!d && listVerdict(this.getSettings().lists, { id: d.id, channel: d.author, channelId: d.channelId }) === 'allow';
  }

  /** Ends the hold that early.js set before the page was drawn, once this guard covers by itself or has nothing to do. */
  takeOver() {
    const root = document.documentElement;
    if (!root.hasAttribute('data-vianney-video-hold')) return;
    this.began = this.began || Date.now();
    if (this.engine.mediaUsable() || Date.now() - this.began > 1500) root.removeAttribute('data-vianney-video-hold');
  }

  categories() {
    return [...new Set(this.engine.pictureRules().map((r) => r.category))];
  }

  async judgeSheet(video, tr) {
    const sheet = this.sheetFor(video, tr);
    if (sheet === null) return;
    const ask = { type: 'video-sheet', spec: this.specOf(tr.board), sheet, categories: this.categories() };
    let r = await this.send(ask);
    if (r && r.error === 'need-image') r = await this.send({ ...ask, image: await toBase64(await fetchSheet(sheetUrl(tr.board, sheet))) });
    if (!r || !r.scores) { this.failed(tr); return; }
    tr.sheets.set(sheet, true);
    tr.wanted.delete(sheet);
    picturesOf(tr.board, sheet).forEach((p, i) => { if (r.scores[i]) tr.scores.set(p.t, r.scores[i]); });
    this.plan(tr);
  }

  /** The specification of one level, rebuilt so that the message is short. The service worker parses it again. */
  specOf(b) {
    return [b.base, ...Array(b.level).fill(''), [b.w, b.h, b.count, b.cols, b.rows, Math.round(b.step * 1000), b.name, b.signature].join('#')].join('|');
  }

  async judgeFrame(video, tr) {
    let frame = tr.live ? null : await this.askAhead(video);
    if (frame && !frame.able) { tr.live = true; tr.why = frame.why; }
    if (tr.live && !video.paused) frame = this.drawVisible(video, tr);
    if (!frame || !frame.image) return;
    const r = await this.send({ type: 'video-frame', image: frame.image, categories: this.categories() });
    if (!r || !r.scores) { this.failed(tr); return; }
    tr.scores.set(frame.t, r.scores);
    this.plan(tr);
  }

  /** Judges a part of a sheet whose video is not known (seekpreview.js). `crop` in fractions of the sheet. */
  async judgePart(url, crop) {
    const sheet = await createImageBitmap(await fetchSheet(url));
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 180;
    canvas.getContext('2d').drawImage(sheet, crop.x * sheet.width, crop.y * sheet.height, crop.w * sheet.width, crop.h * sheet.height, 0, 0, 320, 180);
    sheet.close();
    const r = await this.send({ type: 'video-frame', image: canvas.toDataURL('image/jpeg', 0.9).split(',')[1], categories: this.categories() });
    if (!r || !r.scores) throw new Error((r && r.error) || 'no answer');
    return !!this.engine.judgeScores(r.scores);
  }

  askAhead(video) {
    return new Promise((resolve) => {
      const done = (m) => { clearTimeout(timer); this.frameWaits = null; resolve(m); };
      const timer = setTimeout(() => done(null), 3000);
      this.frameWaits = (m) => { if (m.src === video.currentSrc) done(m); };
      window.postMessage({ source: 'vianney-iso', type: 'ahead-next', src: video.currentSrc, now: video.currentTime }, location.origin);
    });
  }

  drawVisible(video, tr) {
    const now = Math.floor(video.currentTime * 2) / 2;
    if (tr.scores.has(now) || !video.videoWidth || video.readyState < 2) return null;
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 320;
      canvas.height = Math.max(1, Math.round((320 * video.videoHeight) / video.videoWidth));
      canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
      return { t: now, image: canvas.toDataURL('image/jpeg', 0.85).split(',')[1] };
    } catch (e) {
      tr.gaveUp = true;                // a video from another website: the browser lets no script read its pictures
      tr.retryAt = Infinity;
      return null;
    }
  }

  failed(tr) {
    tr.gaveUp = true;                  // no hold until a judgement succeeds again
    tr.retryAt = Date.now() + RETRY_MS;
    tr.wanted.clear();
    if (this.previews) this.previews.refresh();
  }

  plan(tr) {
    const flagged = [];
    for (const [time, scores] of tr.scores) {
      const top = this.engine.judgeScores(scores);
      if (top) flagged.push({ t: time, reason: top.title, ruleId: top.ruleId, p: top.p });
    }
    tr.flagged = flagged;
    tr.spans = coverSpans(flagged, tr.step);
    if (tr.scores.size) tr.gaveUp = false;
    if (this.previews) this.previews.refresh();
    if (flagged.length && flagged.length !== tr.logged) { tr.logged = flagged.length; this.logTrack(tr); }
  }

  logTrack(tr) {
    const d = tr.details || this.details || { id: location.host + location.pathname, title: document.title, author: '' };
    const ps = {};
    const times = new Map();
    for (const f of tr.flagged) {
      ps[f.ruleId] = Math.max(ps[f.ruleId] || 0, f.p);
      times.set(f.ruleId, [...(times.get(f.ruleId) || []), `${clock(f.t)}${tr.ad ? ' (ad)' : ''}`]);
    }
    const again = this.logged.has(d.id);
    this.logged.add(d.id);
    this.log({
      surface: 'video', id: d.id, title: d.title, channel: d.author, ps, flagged: Object.keys(ps), uncertain: [], action: 'cover', via: 'classifier', model: this.engine.mediaModel(),
      hits: [...times].map(([rule, hits]) => ({ rule, hits: hits.slice(0, 12) })), again,
    });
  }

  judgedAt(tr, now) {
    if (tr.board) return tr.sheets.has(sheetAt(tr.board, now));
    return tr.scores.has(Math.floor(now)) || tr.scores.has(Math.floor(now * 2) / 2);
  }

  /** Covers a video if its current moment asks for it. Returns whether it is covered. */
  show(video, tr) {
    const now = video.currentTime;
    const span = tr.spans.find((s) => now >= s.start - 0.25 && now <= s.end);
    if (span) {
      tr.heldSince = 0;
      if (tr.shown.has(span.start)) return false;
      this.coverOf(video).show(`${tr.key}|${span.start}`, true, (box) => this.explain(box, video, tr, span));
      return true;
    }
    const { hold, holdSeconds } = this.getSettings().media.video;
    if (!hold || video.ended || tr.gaveUp || tr.live || this.judgedAt(tr, now)) { tr.heldSince = 0; return false; }
    if (!tr.heldSince) tr.heldSince = Date.now();
    if (Date.now() - tr.heldSince >= Math.max(holdSeconds, tr.board ? BOARD_HOLD_SECONDS : 0) * 1000) return false;
    this.coverOf(video).show('hold', false);
    return true;
  }

  coverOf(video) {
    if (!this.covers.has(video)) this.covers.set(video, new Cover(video));
    return this.covers.get(video);
  }

  /** The words and buttons on the cover of a flagged stretch. */
  explain(box, video, tr, span) {
    const text = document.createElement('span');
    text.textContent = t(span.reason); // i18n-dynamic: the name of a rule (rules/*.rules)
    const row = document.createElement('p');
    const button = (label, act) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); act(); });
      row.append(b);
    };
    button(t('Show'), () => { tr.shown.add(span.start); this.uncover(video); });
    if (!tr.ad) button(t('Skip'), () => { video.currentTime = span.end + 0.05; });
    box.append(text, row);
  }

  uncover(video) {
    const cover = this.covers.get(video);
    if (cover) { cover.remove(); this.covers.delete(video); }
  }

  uncoverAll() { for (const video of [...this.covers.keys()]) this.uncover(video); }

  snapshot() {
    return {
      active: this.active(), cover: [...this.covers.values()].map((c) => c.host.dataset.vianneyCover)[0] || null, covers: this.covers.size,
      tracks: [...this.tracks.values()].map((x) => ({ key: x.key.slice(0, 40), ad: x.ad, board: !!x.board, live: x.live, why: x.why, gaveUp: x.gaveUp, sheets: x.sheets.size, scored: [...x.scores.keys()].sort((a, b) => a - b), spans: x.spans, flagged: (x.flagged || []).map((f) => [f.t, f.p]) })),
    };
  }
}
