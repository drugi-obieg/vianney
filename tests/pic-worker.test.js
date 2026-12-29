import { test } from 'node:test';
import assert from 'node:assert/strict';
import { picModel, filesFor, storeDirFor } from '../extension/src/core/picmodels.js';

// Loads the service worker with a stub `chrome` object, a stub private file system that holds one downloaded picture
// model, and a stub offscreen document that answers in place of the model. The run in a real browser is the `pictures`
// scenario of tools/e2e.py.
const BASE = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop/';
const ID = 'abcdefghijklmnopabcdefghijklmnop';
const calls = [];
const store = {};
let listener = null;
let docOpen = false;
const answers = { pic: (m) => ({ p: 0.93, scores: { sfw: 0.07, nsfw: 0.93 }, ms: 120 }) };

globalThis.chrome = {
  runtime: {
    id: ID,
    getURL: (p = '') => BASE + p,
    onMessage: { addListener: (fn) => { listener = fn; } },
    onMessageExternal: { addListener() {} },
    getManifest: () => ({ version: '9.9.9' }),
    onInstalled: { addListener() {} },
    openOptionsPage() {},
    getContexts: async () => (docOpen ? [{}] : []),
    sendMessage: async (m) => {
      calls.push(['sendMessage', m]);
      if (m.target !== 'kev-offscreen') return { ok: true };
      if (m.op === 'pic-ask') return answers.pic(m);
      if (m.op === 'status') return { job: { phase: 'idle' }, runtime: { state: 'idle' }, pic: { job: { phase: 'idle' }, runtime: { state: 'ready', model: 'adamcodd-vit-384', device: 'wasm' } } };
      return { ok: true };
    },
  },
  storage: { local: {
    get: async (k) => {
      const keys = k === undefined || k === null ? Object.keys(store) : Array.isArray(k) ? k : [k];
      return Object.fromEntries(keys.map((x) => [x, structuredClone(store[x])]).filter(([, v]) => v !== undefined));
    },
    set: async (o) => { calls.push(['storage.set', Object.keys(o)]); for (const [k, v] of Object.entries(o)) store[k] = structuredClone(v); },
    remove: async () => {},
  }, onChanged: { addListener() {} } },
  offscreen: { createDocument: async () => { calls.push('createDocument'); docOpen = true; }, closeDocument: async () => { calls.push('closeDocument'); docOpen = false; } },
  action: { setBadgeText: async () => {} },
  tabs: { create: async () => ({ id: 1 }), query: async () => [] },
};

// In-memory private file system; `download()` below stores a model's files and its state.json (all verified) in it.
const dirs = new Map();
const notFound = () => Object.assign(new Error('not found'), { name: 'NotFoundError' });
const dirHandle = (name) => ({
  getFileHandle: async (f) => { const d = dirs.get(name); if (!d.has(f)) throw notFound(); return { getFile: async () => d.get(f) }; },
  entries: async function* () { for (const [n, f] of dirs.get(name)) yield [n, { kind: 'file', getFile: async () => f }]; },
});
Object.defineProperty(globalThis.navigator, 'storage', { configurable: true, value: {
  getDirectory: async () => ({
    getDirectoryHandle: async (name, { create } = {}) => { if (!dirs.has(name)) { if (!create) throw notFound(); dirs.set(name, new Map()); } return dirHandle(name); },
    entries: async function* () { for (const n of dirs.keys()) yield [n, { kind: 'directory' }]; },
    removeEntry: async (name) => { dirs.delete(name); },
  }),
  estimate: async () => ({ usage: 0, quota: 1e10 }),
} });
const adam = picModel('adamcodd-vit-384');
function download(model, set) {
  const d = new Map();
  const verified = {};
  for (const f of filesFor(model, set)) { d.set(f.path.replace(/\//g, '__'), { size: f.size }); verified[f.path] = { size: f.size, sha256: f.sha256 }; }
  d.set('state.json', { size: 10, text: async () => JSON.stringify({ version: 1, model: model.id, commit: model.commit, set, verified }) });
  dirs.set(storeDirFor(model), d);
}

let fetched = 0;
globalThis.fetch = async (url) => { fetched++; assert.match(String(url), /^https:\/\/i\.ytimg\.com\/vi\/[\w-]{11}\/(mq|hq)default\.jpg$/); return { ok: true, blob: async () => new Blob([new Uint8Array(3000).fill(7)], { type: 'image/jpeg' }) }; };

await import('../extension/src/background/service-worker.js');
const send = (msg, sender) => new Promise((resolve) => listener(msg, sender, resolve));
const PAGE = { id: ID, origin: 'chrome-extension://' + ID, url: BASE + 'src/options/options.html', tab: { id: 7 } };
const CONTENT = { id: ID, origin: 'https://www.youtube.com', url: 'https://www.youtube.com/watch?v=abc', tab: { id: 9 } };
const settings = (model, extra = {}) => { store.settings = { enabled: true, media: { enabled: true, thumbnails: { model } }, ...extra }; };
const VID = 'dQw4w9WgXcQ';
const picCalls = (op) => calls.filter((c) => Array.isArray(c) && c[0] === 'sendMessage' && c[1].op === op).map((c) => c[1]);

test('a content script on a web page may not look at, start, stop, delete, mark or reset anything of the picture models', async () => {
  for (const type of ['pic-status', 'pic-download', 'pic-pause', 'pic-cancel', 'pic-delete', 'pic-retry', 'pic-progress', 'pic-stats', 'pic-test', 'pic-mark', 'pic-stats-reset']) {
    calls.length = 0;
    const r = await send({ type, model: 'adamcodd-vit-384', set: 'q4', category: 'nsfw', id: VID, job: { finished: true } }, CONTENT);
    assert.deepEqual(r, { ok: false, error: 'not allowed' }, type);
    assert.deepEqual(calls, [], `${type}: nothing was done: ${JSON.stringify(calls)}`);
  }
  assert.deepEqual(await send({ type: 'pic-delete', model: 'adamcodd-vit-384' }, undefined), { ok: false, error: 'not allowed' }, 'no sender at all');
});

test('a page of the extension sees every model, which files are on disk, and what the document is doing', async () => {
  download(adam, 'q4');
  docOpen = true;                    // the offscreen document exists and answers the status below
  const r = await send({ type: 'pic-status' }, PAGE);
  assert.deepEqual(Object.keys(r.models), ['siglip2-base-224', 'adamcodd-vit-384', 'falconsai-vit-224', 'marqo-vit-tiny-384', 'owen-xs-224']);
  assert.equal(r.models['adamcodd-vit-384'].stored.complete, true);
  assert.equal(r.models['adamcodd-vit-384'].stored.set, 'q4');
  assert.equal(r.models['falconsai-vit-224'].stored.complete, false);
  assert.equal(r.models['falconsai-vit-224'].stored.bytesHave, 0);
  assert.equal(r.runtime.model, 'adamcodd-vit-384');
  assert.ok(r.onDisk['adamcodd-vit-384'] > 57e6, 'the size on disk is reported');
});

test('what can judge pictures follows the setting: SigLIP 2 by default, also for the value that meant Chrome\'s model, "downloadable" when a classifier is chosen and not there', async () => {
  delete store.settings;
  download(picModel('siglip2-base-224'), 'q4');
  const first = await send({ type: 'media-status', force: true }, CONTENT);
  assert.deepEqual([first.image, first.imageModel], ['available', 'siglip2-base-224'], 'the default model, with its files in place');
  assert.deepEqual(Object.keys(first).sort(), ['image', 'imageModel'], 'a picture model is all there is to ask about');
  settings('prompt');
  const old = await send({ type: 'media-status', force: true }, CONTENT);
  assert.deepEqual([old.image, old.imageModel], ['available', 'siglip2-base-224'], 'an old setting for Chrome\'s own model (no longer offered) is the default model');
  settings('adamcodd-vit-384');
  const ok = await send({ type: 'media-status', force: true }, CONTENT);
  assert.deepEqual([ok.image, ok.imageModel], ['available', 'adamcodd-vit-384']);
  settings('owen-xs-224');
  const missing = await send({ type: 'media-status', force: true }, CONTENT);
  assert.deepEqual([missing.image, missing.imageModel], ['downloadable', 'owen-xs-224']);
});

test('a thumbnail is shown to the chosen classifier; its score comes back, is remembered, and counted once in what the model did', async () => {
  settings('adamcodd-vit-384');
  delete store.pictureStats;
  calls.length = 0;
  fetched = 0;
  const msg = { type: 'media-ask', media: { videoId: VID }, classifier: { model: 'adamcodd-vit-384', category: 'nsfw' } };
  const r = await send(msg, CONTENT);
  assert.deepEqual(r, { p: 0.93 });
  const ask = picCalls('pic-ask');
  assert.equal(ask.length, 1);
  assert.deepEqual([ask[0].model, ask[0].category], ['adamcodd-vit-384', 'nsfw']);
  assert.equal(ask[0].image, Buffer.from(new Uint8Array(3000).fill(7)).toString('base64'), 'the bytes of the thumbnail, as base64');
  assert.equal(fetched, 1);
  const s = store.pictureStats['adamcodd-vit-384|nsfw'];
  assert.equal(s.checked, 1);
  assert.equal(s.hist[18], 1, '0.93 is in the step from 0.90');
  assert.deepEqual(s.ms, { n: 1, total: 120, max: 120 });
  // The same picture again is answered from the 30-day cache: no second question, no second count.
  calls.length = 0;
  const again = await send(msg, CONTENT);
  assert.deepEqual(again, { p: 0.93, cached: true });
  assert.equal(picCalls('pic-ask').length, 0);
  assert.equal(store.pictureStats['adamcodd-vit-384|nsfw'].checked, 1);
  // Another picture is counted separately.
  await send({ ...msg, media: { videoId: 'AAAAAAAAAAA' } }, CONTENT);
  assert.equal(store.pictureStats['adamcodd-vit-384|nsfw'].checked, 2);
});

test('what one model said about a picture is not what another one is told: switching the model asks again, and each has its own count', async () => {
  const owen = picModel('owen-xs-224');
  const kept = structuredClone(store.pictureStats);
  download(owen, owen.setOrder[owen.setOrder.length - 1]);
  try {
    const ask = (model) => send({ type: 'media-ask', media: { videoId: 'DDDDDDDDDDD' }, classifier: { model, category: 'nsfw' } }, CONTENT);
    settings('adamcodd-vit-384');
    delete store.pictureStats;
    await ask('adamcodd-vit-384');
    assert.deepEqual(await ask('adamcodd-vit-384'), { p: 0.93, cached: true });
    settings('owen-xs-224');
    await send({ type: 'media-status', force: true }, CONTENT);      // force a fresh check of the files on disk
    calls.length = 0;
    assert.deepEqual(await ask('owen-xs-224'), { p: 0.93 }, 'the other model is asked, not the memory of the first one');
    assert.equal(picCalls('pic-ask').length, 1);
    assert.equal(store.pictureStats['adamcodd-vit-384|nsfw'].checked, 1);
    assert.equal(store.pictureStats['owen-xs-224|nsfw'].checked, 1);
  } finally {
    dirs.delete(storeDirFor(owen));
    store.pictureStats = kept;
    await send({ type: 'media-status', force: true }, CONTENT);
  }
});

test('the setting decides which model answers: a tab that has not seen a changed setting, a category the model does not have, a bad id, and a model that is not downloaded all get an error and nothing is counted', async () => {
  settings('adamcodd-vit-384');
  const before = JSON.stringify(store.pictureStats);
  const ask = (over) => send({ type: 'media-ask', media: { videoId: 'BBBBBBBBBBB' }, classifier: { model: 'adamcodd-vit-384', category: 'nsfw' }, ...over }, CONTENT);
  calls.length = 0;
  assert.equal((await ask({ classifier: { model: 'falconsai-vit-224', category: 'nsfw' } })).error, 'model-changed');
  assert.equal((await ask({ classifier: { model: 'adamcodd-vit-384', category: 'gore' } })).error, 'not-offered');
  assert.equal((await ask({ classifier: { model: 'adamcodd-vit-384', category: 'violence' } })).error, 'model-changed');
  assert.equal((await ask({ classifier: undefined })).error, 'model-changed', 'a tab that names no model at all');
  assert.equal((await ask({ media: { videoId: 'not an id' } })).error, 'fetch-failed');
  assert.equal(picCalls('pic-ask').length, 0);
  settings('owen-xs-224');
  assert.equal((await ask({ classifier: { model: 'owen-xs-224', category: 'nsfw' } })).error, 'unavailable', 'chosen, not downloaded');
  // 'prompt' is not a picture model: the setting falls back to the default,
  // so a tab asking for another model gets "model-changed".
  settings('prompt');
  assert.equal((await ask({ classifier: { model: 'owen-xs-224', category: 'nsfw' } })).error, 'model-changed');
  assert.equal(JSON.stringify(store.pictureStats), before, 'nothing was counted');
  settings('adamcodd-vit-384', { media: { enabled: false, thumbnails: { model: 'adamcodd-vit-384' } } });
  assert.equal((await ask({})).error, 'disabled');
});

test('an answer that is no number is an error and is neither remembered nor counted', async () => {
  settings('adamcodd-vit-384');
  answers.pic = () => ({ p: null, error: 'timeout' });
  const before = JSON.stringify(store.pictureStats);
  const r = await send({ type: 'media-ask', media: { videoId: 'CCCCCCCCCCC' }, classifier: { model: 'adamcodd-vit-384', category: 'nsfw' } }, CONTENT);
  assert.deepEqual(r, { p: null, error: 'timeout' });
  assert.equal(JSON.stringify(store.pictureStats), before);
  answers.pic = () => ({ p: 0.93, scores: {}, ms: 120 });
});

test('the user marks a flagged thumbnail as a false alarm: the model\'s count and the row of the log both say so, and the mark can be taken back', async () => {
  store.log = [{ surface: 'thumbnail', id: VID, title: 'x', model: 'adamcodd-vit-384', ps: { nsfw_pictures: 0.93 }, flagged: ['nsfw_pictures'], n: 1, t: 1 }, { surface: 'thumbnail', id: 'AAAAAAAAAAA', n: 1, t: 2 }];
  const mark = (extra = {}) => send({ type: 'pic-mark', model: 'adamcodd-vit-384', category: 'nsfw', id: VID, p: 0.93, ...extra }, PAGE);
  assert.deepEqual(await mark(), { ok: true, wrong: 1 });
  assert.deepEqual(store.pictureStats['adamcodd-vit-384|nsfw'].wrong, { [VID]: 0.93 });
  assert.equal(store.log[0].wrong, true);
  assert.equal(store.log[1].wrong, undefined, 'only that row');
  assert.deepEqual(await mark(), { ok: true, wrong: 1 }, 'the same mark twice is one mark');
  assert.deepEqual(await mark({ wrong: false }), { ok: true, wrong: 0 });
  assert.equal(store.log[0].wrong, undefined);
  for (const bad of [{ model: 'nobody' }, { category: 'violence' }, { id: 'short' }]) assert.deepEqual(await mark(bad), { ok: false, error: 'bad mark' }, JSON.stringify(bad));
});

test('the stats can be read by the settings page and started again, for one model or for all', async () => {
  const r = await send({ type: 'pic-stats' }, PAGE);
  assert.equal(r.stats['adamcodd-vit-384|nsfw'].checked, 2);
  store.pictureStats['owen-xs-224|nsfw'] = { since: 1, checked: 9, hist: new Array(20).fill(0), wrong: {}, ms: { n: 0, total: 0, max: 0 } };
  await send({ type: 'pic-stats-reset', model: 'adamcodd-vit-384' }, PAGE);
  assert.deepEqual(Object.keys(store.pictureStats), ['owen-xs-224|nsfw']);
  await send({ type: 'pic-stats-reset' }, PAGE);
  assert.deepEqual(Object.keys(store.pictureStats), []);
});

test('a download names a local server only when the debug switch is on; only a model and a set that exist can be asked for; the end is announced once through the storage', async () => {
  delete store.settings;
  calls.length = 0;
  await send({ type: 'pic-download', model: 'adamcodd-vit-384', set: 'q4', base: 'http://127.0.0.1:8765/' }, PAGE);
  assert.equal(picCalls('pic-download')[0].base, null, 'debug is off: the address is ignored');
  store.settings = { debug: true };
  calls.length = 0;
  await send({ type: 'pic-download', model: 'adamcodd-vit-384', set: 'q4', base: 'http://127.0.0.1:8765/' }, PAGE);
  assert.equal(picCalls('pic-download')[0].base, 'http://127.0.0.1:8765/');
  assert.equal((await send({ type: 'pic-download', model: 'adamcodd-vit-384', set: 'fp32' }, PAGE)).ok, false, 'a set that this model does not have');
  assert.equal((await send({ type: 'pic-download', model: 'nobody', set: 'q4' }, PAGE)).ok, false);
  delete store.settings;
  calls.length = 0;
  await send({ type: 'pic-progress', job: { phase: 'idle', finished: true } }, PAGE);
  await send({ type: 'pic-progress', job: { phase: 'idle', finished: true } }, PAGE);
  assert.equal(calls.filter((c) => Array.isArray(c) && c[0] === 'storage.set' && c[1].includes('picEpoch')).length, 1);
});

test('deleting a model removes its folder, closes the page when nothing else needs it, and announces the change', async () => {
  download(adam, 'q4');
  docOpen = true;
  calls.length = 0;
  const r = await send({ type: 'pic-delete', model: 'adamcodd-vit-384' }, PAGE);
  assert.equal(r.ok, true);
  assert.equal(dirs.has(storeDirFor(adam)), false, 'the folder is gone');
  assert.ok(picCalls('pic-delete').length === 1);
  assert.ok(calls.some((c) => Array.isArray(c) && c[0] === 'storage.set' && c[1].includes('picEpoch')));
});

test('"Test a file": a page of the extension gets every category of the model for one picture, counted and remembered nowhere; a bad request or a missing model is an error', async () => {
  download(adam, 'q4');
  docOpen = true;
  settings('adamcodd-vit-384');
  delete store.pictureStats;
  answers.pic = () => ({ p: 0.93, scores: { sfw: 0.07, nsfw: 0.93 }, ms: 120 });
  const image = Buffer.from(new Uint8Array(500).fill(9)).toString('base64');
  calls.length = 0;
  const r = await send({ type: 'pic-test', model: 'adamcodd-vit-384', image }, PAGE);
  assert.deepEqual(r, { ok: true, results: [{ category: 'nsfw', p: 0.93, scores: { sfw: 0.07, nsfw: 0.93 }, ms: 120 }] });
  assert.equal(picCalls('pic-ask').length, 1);
  assert.equal(store.pictureStats, undefined, 'a test is not counted');
  assert.deepEqual(await send({ type: 'pic-test', model: 'nobody', image }, PAGE), { ok: false, error: 'bad request' });
  assert.deepEqual(await send({ type: 'pic-test', model: 'adamcodd-vit-384' }, PAGE), { ok: false, error: 'bad request' });
  assert.deepEqual(await send({ type: 'pic-test', model: 'owen-xs-224', image }, PAGE), { ok: false, error: 'unavailable' }, 'not downloaded');
});
