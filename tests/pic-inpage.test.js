import { test } from 'node:test';
import assert from 'node:assert/strict';

// Firefox and Safari have no chrome.offscreen: the picture models live in the same page host as Kev-0.6B, in the background page (kev-backend.js says why).
// Here `chrome` has no `offscreen`, and Worker is a stand-in that the test controls.
const sent = [];
globalThis.chrome = {
  runtime: {
    id: 'vianney@example',
    getURL: (p = '') => 'moz-extension://11111111-2222-3333-4444-555555555555/' + p,
    sendMessage: async (m) => { sent.push(m); return { ok: true }; },
  },
};
Object.defineProperty(globalThis.navigator, 'storage', { configurable: true, value: {
  getDirectory: async () => ({ getDirectoryHandle: async () => { throw Object.assign(new Error('no folder'), { name: 'NotFoundError' }); }, entries: async function* () {}, removeEntry: async () => {} }),
  estimate: async () => ({ usage: 0, quota: 1e10 }),
  persist: async () => true,
} });
const workers = [];
globalThis.Worker = class {
  constructor(url, opts) { this.url = String(url); this.opts = opts; this.posted = []; this.terminated = false; workers.push(this); }
  postMessage(m) { this.posted.push(m); }
  terminate() { this.terminated = true; }
};

const kev = await import('../extension/src/ai/kev-backend.js');
const pic = await import('../extension/src/ai/pic-backend.js');
const local = [];
kev.onLocalMessage((m) => local.push(m));

test('with nothing downloaded no picture model is there, and asking for the status makes no host', async () => {
  const st = await pic.status();
  assert.deepEqual([st.job, st.runtime], [null, null]);
  assert.equal(st.models['adamcodd-vit-384'].stored.complete, false);
  assert.equal(st.models['adamcodd-vit-384'].stored.set, 'q4');
  assert.equal(workers.length, 0);
  const r = await pic.readiness('adamcodd-vit-384', true);
  assert.deepEqual([r.ready, r.state], [false, 'not-downloaded']);
  assert.deepEqual((await pic.readiness('nobody', true)).state, 'unsupported');
});

test('a download makes the host in this page, starts the picture downloader, and the announcements reach the service worker\'s own handler', async () => {
  const r = await pic.download('adamcodd-vit-384', 'q4', null);
  assert.equal(r.ok, true);
  assert.equal(workers.length, 1);
  assert.match(workers[0].url, /pic-download-worker\.js$/);
  assert.deepEqual(workers[0].opts, { type: 'module' });
  assert.deepEqual(workers[0].posted, [{ op: 'start', model: 'adamcodd-vit-384', set: 'q4', base: null }]);
  assert.ok(local.some((m) => m.type === 'pic-progress' && m.job.phase === 'checking' && m.job.model === 'adamcodd-vit-384'));
  workers[0].onmessage({ data: { type: 'progress', phase: 'downloading', done: 1000, total: 4000, bytesPerSecond: 500, file: 'onnx/model_q4.onnx', fileIndex: 1, files: 2 } });
  const st = await pic.status();
  assert.equal(st.job.phase, 'downloading');
  assert.equal(st.job.done, 1000);
  assert.equal((await pic.readiness('adamcodd-vit-384', true)).state, 'downloading');
  // a second model cannot start while one downloads
  assert.deepEqual(await pic.download('owen-xs-224', 'fp32', null), { ok: false, error: 'busy' });
  assert.equal(workers.length, 1);
  assert.deepEqual(await pic.download('adamcodd-vit-384', 'q4', null), { ok: true, already: true });
  // a picture asked of a model that is being downloaded is an answer without a probability
  assert.deepEqual(await pic.ask('adamcodd-vit-384', 'nsfw', new Blob([new Uint8Array(10)])), { p: null, error: 'downloading' });
});

test('Kev-0.6B\'s status carries the picture side, and the page is not closed while a picture model is being downloaded', async () => {
  const doc = await kev.documentStatus();
  assert.equal(doc.pic.job.phase, 'downloading');
  assert.equal(kev.picActive(doc.pic), true);
  assert.equal(await kev.closeIfIdle(), false, 'busy: stays open');
  workers[0].onmessage({ data: { type: 'done', model: 'adamcodd-vit-384', set: 'q4' } });
  assert.ok(local.some((m) => m.type === 'pic-progress' && m.job.finished === true));
  assert.equal(workers[0].terminated, true);
  assert.equal(kev.picActive((await kev.documentStatus()).pic), false);
  assert.equal(await kev.closeIfIdle(), true, 'nothing needs the page now');
});

test('picActive: a download or a loaded model is activity, an idle host is not', () => {
  assert.equal(kev.picActive(null), false);
  assert.equal(kev.picActive({ job: { phase: 'idle' }, runtime: { state: 'idle' } }), false);
  assert.equal(kev.picActive({ job: { phase: 'paused' }, runtime: { state: 'error' } }), false);
  assert.equal(kev.picActive({ job: { phase: 'checking' }, runtime: { state: 'idle' } }), true);
  assert.equal(kev.picActive({ job: { phase: 'idle' }, runtime: { state: 'ready' } }), true);
  assert.equal(kev.picActive({ job: { phase: 'idle' }, runtime: { state: 'loading' } }), true);
});
