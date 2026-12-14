import { test } from 'node:test';
import assert from 'node:assert/strict';
import { picModel } from '../extension/src/core/picmodels.js';
import { picStatusInfo, picStatsLines, picWay } from '../extension/src/core/picinfo.js';
import { emptyStats, record, mark } from '../extension/src/core/picstats.js';

const adam = picModel('adamcodd-vit-384');
const owen = picModel('owen-xs-224');
const complete = { set: 'q4', complete: true, partial: false, bytesHave: 57925969, bytesTotal: 57925969 };

test('a model that is not downloaded offers one button, named with the size of the files this computer needs', () => {
  const wasm = picStatusInfo({ model: adam, gpu: { webgpu: false } });
  assert.deepEqual([wasm.id, wasm.label, wasm.tone, wasm.size], ['not-downloaded', 'Not downloaded', 'todo', '58 MB']);
  assert.deepEqual(wasm.buttons.map((b) => b.text), ['Download (58 MB)']);
  const gpu = picStatusInfo({ model: adam, gpu: { webgpu: true, f16: true } });
  assert.equal(gpu.size, '50 MB');
  assert.match(wasm.explain, /the files for WebAssembly; a computer with WebGPU and half precision needs 50 MB/);
  assert.equal(picStatusInfo({ model: owen, gpu: { webgpu: true, f16: true } }).size, '13 MB', 'one file for every computer');
  assert.match(wasm.facts, /Apache-2\.0\. 58 MB to download\. Stored in this browser; nothing is sent anywhere\./);
});

test('while it downloads: a bar, the numbers, Pause and Cancel; checking is its own state', () => {
  const job = { phase: 'downloading', model: adam.id, set: 'q4', done: 20e6, total: 57925969, bytesPerSecond: 5e6, fileIndex: 1, files: 2 };
  const r = picStatusInfo({ model: adam, job });
  assert.deepEqual([r.id, r.label, r.tone], ['downloading', 'Downloading', 'busy']);
  assert.equal(r.progress.text, '20 of 58 MB · 5.0 MB/s · file 2 of 2');
  assert.ok(Math.abs(r.progress.fraction - 20e6 / 57925969) < 1e-9);
  assert.deepEqual(r.buttons.map((b) => b.id), ['pause', 'cancel']);
  assert.equal(picStatusInfo({ model: adam, job: { ...job, phase: 'checking' } }).label, 'Checking');
});

test('ready: the way it runs and the time of the last picture; "In use" when it is the chosen one; Delete asks first', () => {
  const rt = { state: 'ready', model: adam.id, device: 'wasm', lastMs: 2734 };
  const r = picStatusInfo({ model: adam, stored: complete, runtime: rt });
  assert.deepEqual([r.id, r.label, r.tone, r.detail], ['ready', 'Ready', 'ok', 'WebAssembly, 4-bit, 2.7 s for the last picture']);
  assert.equal(picStatusInfo({ model: adam, stored: complete, runtime: rt, selected: true }).label, 'In use');
  assert.deepEqual(r.buttons.map((b) => b.id), ['delete']);
  assert.deepEqual(picStatusInfo({ model: adam, stored: complete, confirmDelete: true }).buttons.map((b) => b.text), ['Delete 58 MB', 'Keep']);
  assert.equal(picStatusInfo({ model: adam, stored: complete, runtime: { state: 'ready', model: 'another', device: 'webgpu' } }).detail, '', 'the runtime of another model says nothing about this one');
  assert.equal(picWay(owen, 'fp32', 'webgpu'), 'WebGPU, single precision');
});

test('a model that cannot run says why and offers to try again; a failed download offers Retry', () => {
  const r = picStatusInfo({ model: adam, stored: complete, runtime: { state: 'error', model: adam.id, error: { message: 'out of memory' } } });
  assert.deepEqual([r.id, r.label, r.tone, r.note], ['error', 'Cannot run', 'no', 'out of memory']);
  assert.deepEqual(r.buttons.map((b) => b.id), ['retry-run', 'delete']);
  const f = picStatusInfo({ model: adam, job: { phase: 'error', error: { file: 'onnx/model_q4.onnx', message: 'the SHA-256 does not match' } } });
  assert.deepEqual([f.label, f.note], ['Failed', 'onnx/model_q4.onnx: the SHA-256 does not match']);
  assert.deepEqual(f.buttons.map((b) => b.id), ['retry', 'delete']);
});

test('paused, and another model downloading: the button is there but cannot be pressed, and says why', () => {
  const p = picStatusInfo({ model: adam, stored: { set: 'q4', complete: false, partial: true, bytesHave: 30e6, bytesTotal: 57925969 }, job: { phase: 'paused' } });
  assert.deepEqual([p.id, p.progress.text], ['paused', '30 of 58 MB downloaded']);
  assert.deepEqual(p.buttons.map((b) => b.id), ['download', 'delete']);
  const busy = picStatusInfo({ model: owen, busyWith: adam.id });
  assert.equal(busy.buttons[0].disabled, true);
  assert.match(busy.buttons[0].why, /Another model is being downloaded/);
  assert.equal(picStatusInfo({ model: owen }).buttons[0].disabled, undefined);
});

test('a browser without the local models: nothing can be pressed', () => {
  const u = picStatusInfo({ model: adam, unsupported: true });
  assert.deepEqual([u.id, u.buttons], ['unsupported', []]);
});

test('the statistics line: checked, flagged, marked wrong, speed; only for the categories that have counts', () => {
  let s = emptyStats(Date.UTC(2026, 11, 14));
  for (const [p, ms] of [[0.99, 2000], [0.98, 3000], [0.1, 1000], [0.2, 2000]]) s = record(s, p, ms);
  s = mark(s, 'AAAAAAAAAAA', 0.99);
  const lines = picStatsLines({ model: adam, stats: { 'adamcodd-vit-384|nsfw': s }, levels: { nsfw: 0.5 } });
  assert.equal(lines.length, 1);
  assert.equal(lines[0].category, 'nsfw');
  assert.match(lines[0].text, /^4 checked since .*2026 · 2 \(50%\) indecent at 0\.50 or more · 1 marked wrong \(50%\) · 2\.0 s on average \(slowest 3\.0 s\)$/);
  assert.equal(lines[0].histogram.length, 20);
  assert.deepEqual(picStatsLines({ model: adam, stats: {}, levels: {} }), []);
  assert.deepEqual(picStatsLines({ model: owen, stats: { 'owen-xs-224|nsfw': s }, levels: {} }).map((l) => l.category), ['nsfw'], 'gore has no counts');
  const gore = picStatsLines({ model: owen, stats: { 'owen-xs-224|gore': s }, levels: { gore: 0.6 } });
  assert.match(gore[0].text, /gory at 0\.60 or more/);
});
