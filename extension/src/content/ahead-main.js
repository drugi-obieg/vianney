// The look-ahead: shows the content script frames of a video a few seconds before they play. Runs in the page's own
// JavaScript world at document_start, on YouTube (ads, live videos) and on other websites the user switched on.
//
// A player that streams (MediaSource) hands the browser pieces of the video many seconds before they are seen. This script
// keeps a copy of the pieces of the picture track. When the content script asks for frames, the copies go into a second,
// invisible and silent <video>, which jumps ahead of the visible one, one second at a time, and draws what it finds.
// - Nothing is downloaded twice and nothing leaves the page: the frames go to the content script by window.postMessage.
// - The content script pulls ("ahead-next") and gets one frame ("ahead-frame") or nothing, so a slow computer is never
//   flooded. Until it asks, only the copies are kept, up to KEEP_BYTES; "ahead-off" throws them away.
// - Protected (DRM) videos and players that stream from a worker cannot be read; the content script then looks at the
//   visible video itself.
(() => {
  if (window.__vianneyAhead) return;
  window.__vianneyAhead = true;
  const MS = window.MediaSource;
  const SB = window.SourceBuffer;
  if (!MS || !SB) return;

  const KEEP_BYTES = 40e6;
  const AHEAD_SECONDS = 12;
  const BEHIND_SECONDS = 8;                  // what the copy keeps behind the visible position
  const WIDTH = 320;
  const post = (type, payload) => window.postMessage({ source: 'vianney-main', type, ...payload }, location.origin);

  const real = { add: MS.prototype.addSourceBuffer, append: SB.prototype.appendBuffer, abort: SB.prototype.abort, change: SB.prototype.changeType, url: URL.createObjectURL };
  const tracks = new WeakMap();              // the page's SourceBuffer -> its Copy
  const copies = new WeakMap();              // the page's MediaSource -> its Copy
  const sources = new Map();                 // blob: address -> MediaSource (the last few)

  class Copy {
    constructor(type) {
      this.type = type;
      this.steps = [];                       // what the page did to its buffer, in order: {data, offset} | {abort} | {change}
      this.bytes = 0;
      this.dead = false;
      this.video = null;
      this.buffer = null;
      this.sampled = new Set();
    }

    add(step) {
      if (this.dead) return;
      this.steps.push(step);
      this.bytes += step.data ? step.data.byteLength : 0;
      if (!this.video && this.bytes > KEEP_BYTES) this.close('too large');
      this.pump();
    }

    open() {
      const media = new MS();
      this.video = document.createElement('video');
      this.video.muted = true;
      this.video.preload = 'auto';
      const url = real.url.call(URL, media);
      media.addEventListener('sourceopen', () => {
        URL.revokeObjectURL(url);
        try {
          this.buffer = real.add.call(media, this.type);
          this.buffer.addEventListener('updateend', () => this.pump());
          this.pump();
        } catch (e) { this.close(String(e)); }
      }, { once: true });
      this.video.addEventListener('error', () => this.close(this.video && this.video.error ? this.video.error.message : 'error'));
      this.video.src = url;
    }

    pump() {
      const b = this.buffer;
      if (!b || b.updating || this.dead) return;
      const step = this.steps[0];
      if (!step) return;
      try {
        if (step.abort) real.abort.call(b);
        else if (step.change) real.change.call(b, step.change);
        else {
          if (b.timestampOffset !== step.offset) b.timestampOffset = step.offset;
          real.append.call(b, step.data);
        }
        this.steps.shift();
        this.bytes -= step.data ? step.data.byteLength : 0;
        if (!step.data) this.pump();
      } catch (e) {
        const old = this.video.currentTime - BEHIND_SECONDS;
        if (e.name === 'QuotaExceededError' && b.buffered.length && b.buffered.start(0) < old) b.remove(0, old);   // pump() runs again after it
        else if (e.name !== 'QuotaExceededError') this.close(String(e));
      }
    }

    has(t) {
      const r = this.buffer ? this.buffer.buffered : null;
      for (let i = 0; r && i < r.length; i++) if (t >= r.start(i) && t < r.end(i) - 0.05) return true;
      return false;
    }

    /** The next whole second, from the visible position on, that was not drawn yet and is loaded. */
    async frame(now) {
      if (this.dead) return null;
      if (!this.video) this.open();
      for (let s = Math.floor(now); s <= now + AHEAD_SECONDS; s++) {
        const t = Math.max(s, 0.05);
        if (this.sampled.has(s) || !this.has(t)) continue;
        const v = this.video;
        const seen = new Promise((resolve) => { v.addEventListener('seeked', () => resolve(true), { once: true }); setTimeout(() => resolve(false), 1500); });
        v.currentTime = t;
        if (!(await seen) || !v.videoWidth) return null;
        this.sampled.add(s);
        const canvas = document.createElement('canvas');
        canvas.width = WIDTH;
        canvas.height = Math.max(1, Math.round((WIDTH * v.videoHeight) / v.videoWidth));
        canvas.getContext('2d').drawImage(v, 0, 0, canvas.width, canvas.height);
        return { t: s, image: canvas.toDataURL('image/jpeg', 0.85).split(',')[1] };
      }
      return null;
    }

    close(why = 'closed') {
      this.dead = true;
      this.why = this.why || why;
      this.steps = [];
      this.bytes = 0;
      this.buffer = null;
      if (this.video) { this.video.removeAttribute('src'); this.video.load(); this.video = null; }
    }
  }

  MS.prototype.addSourceBuffer = function (type) {
    const buffer = real.add.call(this, type);
    try {
      if (/^video\//i.test(type) && !copies.has(this)) {
        const copy = new Copy(type);
        copies.set(this, copy);
        tracks.set(buffer, copy);
        this.addEventListener('sourceclose', () => copy.close('ended'));
      }
    } catch (e) { /* never break the page */ }
    return buffer;
  };
  SB.prototype.appendBuffer = function (data) {
    try {
      const copy = tracks.get(this);
      if (copy && !copy.dead) copy.add({ offset: this.timestampOffset, data: ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice() : new Uint8Array(data).slice() });
    } catch (e) { /* never break the page */ }
    return real.append.call(this, data);
  };
  SB.prototype.abort = function () {
    try { const copy = tracks.get(this); if (copy) copy.add({ abort: true }); } catch (e) { /* never break the page */ }
    return real.abort.call(this);
  };
  if (real.change) {
    SB.prototype.changeType = function (type) {
      try { const copy = tracks.get(this); if (copy) copy.add({ change: type }); } catch (e) { /* never break the page */ }
      return real.change.call(this, type);
    };
  }
  URL.createObjectURL = function (object) {
    const url = real.url.call(URL, object);
    if (object instanceof MS) {
      sources.set(url, object);
      while (sources.size > 6) sources.delete(sources.keys().next().value);
    }
    return url;
  };

  const copyFor = (src) => copies.get(sources.get(src));
  window.addEventListener('message', async (e) => {
    if (e.source !== window || !e.data || e.data.source !== 'vianney-iso') return;
    const { type, src } = e.data;
    if (type === 'ahead-off') { const c = copyFor(src); if (c) c.close('not needed'); }
    if (type !== 'ahead-next') return;
    const copy = copyFor(src);
    let frame = null;
    try { frame = copy ? await copy.frame(Number(e.data.now) || 0) : null; } catch (err) { if (copy) copy.close(String(err)); }
    // A player may open its MediaSource some time before it adds the picture track, so "no copy yet" is not "unable".
    post('ahead-frame', { src, able: sources.has(src) && !(copy && copy.dead), why: copy ? copy.why : sources.has(src) ? 'waiting' : 'not streamed', ...(frame || {}) });
  });
})();
