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

import { parseStoryboard, picturesOf, nextSheet, sheetAt, sheetUrl, coverSpans } from '../core/storyboard.js';
import { listVerdict } from '../core/lists.js';
import { onNavigating } from '../shared/nav.js';
import { t } from '../shared/i18n.js';

const TICK_MS = 200;
const AHEAD_SECONDS = 150;           // how far ahead of the visible position the preview pictures are judged
const RETRY_MS = 5000;
const PLAYER = '#movie_player, .html5-video-player';
const MIN_SIDE = 160;                // smaller videos (previews, stickers) are left alone

const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

async function fetchBase64(url) {
  const res = await fetch(url, { credentials: 'omit' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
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

export class VideoGuard {
  /** @param {{engine: object, send: Function, log: Function, getSettings: Function}} deps */
  constructor({ engine, send, log, getSettings }) {
    this.engine = engine;
    this.send = send;
    this.log = log;
    this.getSettings = getSettings;
    this.details = null;             // {id, title, author, board} of the opened YouTube video
    this.tracks = new Map();         // what is known about a source (the opened video, or one ad): see track()
    this.cover = null;
    this.busy = false;
    this.frameWaits = null;
  }

  start() {
    window.addEventListener('message', (e) => {
      if (e.source !== window || !e.data || e.data.source !== 'vianney-main') return;
      if (e.data.type === 'video') this.onDetails(e.data.video);
      if (e.data.type === 'ahead-frame' && this.frameWaits) this.frameWaits(e.data);
    });
    onNavigating(() => { this.details = null; this.uncover(); });
    this.timer = setInterval(() => this.tick(), TICK_MS);
    // a new source or a jump: decide at once, before its first picture is drawn
    for (const name of ['loadstart', 'loadedmetadata', 'loadeddata', 'seeking', 'play', 'playing']) document.addEventListener(name, (e) => { if (e.target instanceof HTMLVideoElement) this.tick(); }, true);
  }

  onDetails(v) {
    if (!v || (this.details && this.details.id === v.id && this.details.board)) return;
    const board = parseStoryboard(v.storyboard);
    this.details = { id: v.id, title: v.title, author: v.author, channelId: v.channelId, board: board && board.id === v.id ? board : null };
  }

  active() {
    const s = this.getSettings();
    return !!s.enabled && s.media.video.enabled && this.engine.mediaUsable() && this.engine.pictureRules().length > 0;
  }

  /** After a change of rules, levels or model: the kept scores are judged again; another model starts over. */
  settingsChanged() {
    const model = this.engine.mediaModel();
    if (this.model !== model) this.tracks.clear();
    this.model = model;
    for (const tr of this.tracks.values()) this.plan(tr);
    if (!this.active()) this.uncover();
  }

  /** The state of the source that is playing: scores by second, the stretches to cover, and what the user chose to see. */
  track(video) {
    const player = video.closest(PLAYER);
    const ad = !!player && player.classList.contains('ad-showing');
    const board = !ad && this.details ? this.details.board : null;
    const key = board ? `id:${board.id}` : `src:${video.currentSrc}`;
    let tr = this.tracks.get(key);
    if (!tr) {
      tr = { key, ad, board, step: board ? board.step : 1, sheets: new Map(), scores: new Map(), spans: [], shown: new Set(), heldSince: 0, gaveUp: false, live: false, retryAt: 0 };
      this.tracks.set(key, tr);
      while (this.tracks.size > 12) this.tracks.delete(this.tracks.keys().next().value);
      if (board) window.postMessage({ source: 'vianney-iso', type: 'ahead-off', src: video.currentSrc }, location.origin);   // the copies of this video are not needed
    }
    return tr;
  }

  tick() {
    this.takeOver();
    const video = this.active() ? mainVideo() : null;
    if (!video || !video.currentSrc || video.ended) { this.uncover(); return; }
    const tr = this.track(video);
    if (!tr.ad && this.allowed()) { this.uncover(); return; }
    this.show(video, tr);
    if (!this.busy && Date.now() >= tr.retryAt && document.visibilityState === 'visible') {
      this.busy = true;
      (tr.board ? this.judgeSheet(video, tr) : this.judgeFrame(video, tr))
        .catch(() => this.failed(tr))
        .finally(() => { this.busy = false; });
    }
  }

  /** Whether the opened video or its channel is on the user's list of allowed ones. */
  allowed() {
    const d = this.details;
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
    const sheet = nextSheet(tr.board, video.currentTime, AHEAD_SECONDS, (s) => tr.sheets.has(s));
    if (sheet === null) return;
    const ask = { type: 'video-sheet', spec: this.specOf(tr.board), sheet, categories: this.categories() };
    let r = await this.send(ask);
    if (r && r.error === 'need-image') r = await this.send({ ...ask, image: await fetchBase64(sheetUrl(tr.board, sheet)) });
    if (!r || !r.scores) { this.failed(tr); return; }
    tr.sheets.set(sheet, true);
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
    if (flagged.length && flagged.length !== tr.logged) { tr.logged = flagged.length; this.logTrack(tr); }
  }

  logTrack(tr) {
    const d = this.details || { id: location.host + location.pathname, title: document.title, author: '' };
    const ps = {};
    const times = new Map();
    for (const f of tr.flagged) {
      ps[f.ruleId] = Math.max(ps[f.ruleId] || 0, f.p);
      times.set(f.ruleId, [...(times.get(f.ruleId) || []), `${clock(f.t)}${tr.ad ? ' (ad)' : ''}`]);
    }
    const again = this.logged === d.id;
    this.logged = d.id;
    this.log({
      surface: 'video', id: d.id, title: d.title, channel: d.author, ps, flagged: Object.keys(ps), uncertain: [], action: 'cover', via: 'classifier', model: this.engine.mediaModel(),
      hits: [...times].map(([rule, hits]) => ({ rule, hits: hits.slice(0, 12) })), again,
    });
  }

  judgedAt(tr, now) {
    if (tr.board) return tr.sheets.has(sheetAt(tr.board, now));
    return tr.scores.has(Math.floor(now)) || tr.scores.has(Math.floor(now * 2) / 2);
  }

  /** Covers or uncovers the visible video for the current moment. */
  show(video, tr) {
    const now = video.currentTime;
    const span = tr.spans.find((s) => now >= s.start - 0.25 && now <= s.end);
    if (span) {
      tr.heldSince = 0;
      if (tr.shown.has(span.start)) this.uncover(); else this.coverWith(video, tr, span);
      return;
    }
    const { hold, holdSeconds } = this.getSettings().media.video;
    const waiting = hold && !tr.gaveUp && !tr.live && !this.judgedAt(tr, now);
    if (!waiting) { tr.heldSince = 0; this.uncover(); return; }
    if (!tr.heldSince) tr.heldSince = Date.now();
    if (Date.now() - tr.heldSince < holdSeconds * 1000) this.coverWith(video, tr, null); else this.uncover();
  }

  coverWith(video, tr, span) {
    const full = document.fullscreenElement;
    const parent = video.closest(PLAYER) || (full && full !== video && full.contains(video) ? full : document.body);
    const key = span ? `${tr.key}|${span.start}` : 'hold';
    if (this.cover && this.cover.key === key && this.cover.host.isConnected && this.cover.host.parentElement === parent) { this.place(video, parent); return; }
    this.uncover();
    const host = document.createElement('div');
    host.dataset.vianneyUi = 'cover';
    host.dataset.vianneyCover = span ? 'flagged' : 'hold';
    const root = host.attachShadow({ mode: 'open' });
    const box = document.createElement('div');
    const style = document.createElement('style');
    style.textContent = `div { position: absolute; inset: 0; background: #000; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; color: #cbbfa8; font: 14px/1.4 system-ui, sans-serif; text-align: center; }
      span { padding: 0 16px; } p { margin: 0; display: flex; gap: 8px; pointer-events: auto; }
      button { all: unset; cursor: pointer; padding: 5px 12px; border-radius: 5px; background: rgba(255,255,255,.14); color: #fff; font-weight: 600; } button:hover, button:focus-visible { background: rgba(255,255,255,.3); }`;
    if (span) {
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
      button(t('Show'), () => { tr.shown.add(span.start); this.uncover(); });
      if (!tr.ad) button(t('Skip'), () => { video.currentTime = span.end + 0.05; });
      box.append(text, row);
    }
    root.append(style, box);
    this.cover = { key, host, own: false };
    parent.append(host);
    this.place(video, parent);
  }

  /** Lays the cover over the picture. In YouTube's player it lies under the controls, which stay usable. */
  place(video, parent) {
    const { host } = this.cover;
    const inPlayer = parent.matches(PLAYER);
    const v = inPlayer ? null : video.getBoundingClientRect();
    // YouTube moves the <video> element out of its frame while it loads, so the cover fills the player instead of following it
    const area = v ? `left:${v.left}px;top:${v.top}px;width:${v.width}px;height:${v.height}px;` : 'left:0;top:0;width:100%;height:100%;';
    const css = `position:${v ? 'fixed' : 'absolute'};pointer-events:none;z-index:${v ? 2147483000 : 11};${area}`;
    if (this.cover.css !== css) { this.cover.css = css; host.style.cssText = css; }
  }

  uncover() {
    if (!this.cover) return;
    this.cover.host.remove();
    this.cover = null;
  }

  snapshot() {
    return {
      active: this.active(), cover: this.cover ? this.cover.host.dataset.vianneyCover : null,
      tracks: [...this.tracks.values()].map((x) => ({ key: x.key.slice(0, 40), ad: x.ad, board: !!x.board, live: x.live, why: x.why, gaveUp: x.gaveUp, sheets: x.sheets.size, scored: [...x.scores.keys()].sort((a, b) => a - b), spans: x.spans, flagged: (x.flagged || []).map((f) => [f.t, f.p]) })),
    };
  }
}
