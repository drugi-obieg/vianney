import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KEV_MODEL, kevStatusInfo, kevWay, recommend, machineRows, duration, gib } from '../extension/src/core/modelcheck.js';

test('machine rows only claim what a page can know: the graphics chip and the free space of the drive', () => {
  const rows = machineRows({ gpu: { vendor: 'apple', architecture: 'metal-3' }, quotaBytes: 5 * 1073741824 + 1000, usageBytes: 1000 });
  assert.deepEqual(rows.map((r) => r.label), ['Graphics', 'Disk']);
  const by = Object.fromEntries(rows.map((r) => [r.label, r]));
  assert.match(by.Graphics.value, /apple/);
  assert.equal(by.Disk.value, '5.0 GiB free', 'the free space of the profile drive, from the quota of an extension that has none of its own');
  assert.match(by.Disk.note, /where the downloaded models are kept/);
  const bare = machineRows({ gpu: null });
  assert.deepEqual(bare.map((r) => r.label), ['Graphics'], 'no disk row without numbers');
  assert.match(bare[0].value, /none/);
  assert.deepEqual(machineRows({ gpu: null, quotaBytes: 1, usageBytes: 5 }).map((r) => r.label), ['Graphics'], 'a quota below the usage is nonsense: no row');
});

test('duration and gib read naturally', () => {
  assert.equal(duration(0.84), '0.8 s');
  assert.equal(duration(45.4), '45 s');
  assert.equal(duration(185), '3 min 05 s');
  assert.equal(duration(NaN), 'unknown');
  assert.equal(gib(1.5 * 1073741824), '1.5 GiB');
  assert.equal(gib(60 * 1073741824), '60 GiB');
});

// ------------------------------------------------------------------------------------------------ the row of the local model (Kev-0.6B)
const GPU = { webgpu: true, f16: true };
const stored = (o = {}) => ({ set: 'q4f16', complete: false, partial: false, bytesHave: 0, bytesTotal: 345740064, ...o });

test('the row of the local model carries its name and one line about what it does', () => {
  assert.equal(KEV_MODEL.title, 'Kev-0.6B');
  assert.match(KEV_MODEL.lede, /^Runs on this computer in any browser\. Reads titles and comments before you see them\.$/);
});

test('not downloaded: one button with the name and the size of the files this computer needs', () => {
  const half = kevStatusInfo({ gpu: GPU });
  assert.deepEqual([half.id, half.label, half.tone], ['not-downloaded', 'Not downloaded', 'todo']);
  assert.equal(half.size, '346 MB');
  assert.deepEqual(half.buttons, [{ id: 'download', text: 'Download Kev-0.6B (346 MB)', primary: true }]);
  assert.match(half.facts, /Apache-2\.0, English only/);
  assert.match(half.facts, /nothing is sent anywhere/);
  const wasm = kevStatusInfo({ gpu: { webgpu: false } });
  assert.equal(wasm.size, '383 MB');
  assert.equal(wasm.buttons[0].text, 'Download Kev-0.6B (383 MB)');
  assert.equal(kevStatusInfo({ gpu: { webgpu: true, f16: false } }).size, '383 MB', 'WebGPU without half precision needs the 4-bit set');
  assert.equal(kevStatusInfo({}).id, 'not-downloaded', 'nothing known yet');
  assert.equal(half.progress, null);
});

test('downloading: a bar, megabytes done of the total, the speed, and Pause and Cancel', () => {
  const s = kevStatusInfo({ gpu: GPU, job: { phase: 'downloading', set: 'q4f16', done: 123.4e6, total: 345740064, bytesPerSecond: 8.44e6, fileIndex: 3, files: 5 } });
  assert.deepEqual([s.id, s.label, s.tone], ['downloading', 'Downloading', 'busy']);
  assert.equal(s.progress.text, '123 of 346 MB · 8.4 MB/s · file 4 of 5');
  assert.ok(Math.abs(s.progress.fraction - 123.4e6 / 345740064) < 1e-9);
  assert.deepEqual(s.buttons.map((b) => b.id), ['pause', 'cancel']);
  const early = kevStatusInfo({ gpu: GPU, job: { phase: 'downloading', set: 'q4f16', done: 0, total: 345740064, bytesPerSecond: 0 } });
  assert.equal(early.progress.text, '0 of 346 MB', 'no speed before there is one');
  const over = kevStatusInfo({ job: { phase: 'downloading', set: 'q4', done: 1e12, total: 383111829 } });
  assert.equal(over.progress.fraction, 1, 'never beyond the end');
});

test('checking: what was downloaded before is read again, and says so', () => {
  const s = kevStatusInfo({ job: { phase: 'checking', set: 'q4f16', done: 200e6, total: 345740064 } });
  assert.deepEqual([s.id, s.label, s.tone], ['checking', 'Checking', 'busy']);
  assert.match(s.progress.text, /^Checking what was downloaded before: 200 of 346 MB$/);
});

test('paused, and a partial download found on disk: Resume, with what is there, and a way to delete it', () => {
  const s = kevStatusInfo({ gpu: GPU, stored: stored({ partial: true, bytesHave: 150e6 }), job: { phase: 'paused', set: 'q4f16' } });
  assert.deepEqual([s.id, s.label], ['paused', 'Paused']);
  assert.equal(s.progress.text, '150 of 346 MB downloaded');
  assert.deepEqual(s.buttons.map((b) => b.text), ['Resume', 'Delete what was downloaded']);
  assert.equal(s.buttons[0].primary, true);
  const after = kevStatusInfo({ gpu: GPU, stored: stored({ partial: true, bytesHave: 150e6 }) });
  assert.equal(after.id, 'paused', 'the same after the browser was restarted: nothing runs, but a part is on disk');
  const q4 = kevStatusInfo({ gpu: GPU, stored: stored({ set: 'q4', partial: true, bytesHave: 100e6 }) });
  assert.equal(q4.set, 'q4');
  assert.equal(q4.size, '383 MB', 'the set that is partly downloaded stays the one that is shown');
});

test('ready: how it runs, and a delete that needs a second click', () => {
  const half = kevStatusInfo({ gpu: GPU, stored: stored({ complete: true, bytesHave: 345740064 }), runtime: { state: 'ready', device: 'webgpu', set: 'q4f16' } });
  assert.deepEqual([half.id, half.label, half.tone, half.detail], ['ready', 'Ready', 'ok', 'WebGPU, q4f16']);
  assert.deepEqual(half.buttons, [{ id: 'delete', text: 'Delete model files' }]);
  const slow = kevStatusInfo({ gpu: { webgpu: false }, stored: stored({ set: 'q4', complete: true, bytesHave: 383111829 }), runtime: { state: 'ready', device: 'wasm', set: 'q4' } });
  assert.equal(slow.detail, 'WebAssembly, q4: slow');
  const idle = kevStatusInfo({ gpu: GPU, stored: stored({ complete: true }), runtime: null });
  assert.equal(idle.detail, 'WebGPU, q4f16', 'before the first use the way is known from the files and the graphics chip');
  assert.equal(kevStatusInfo({ gpu: { webgpu: false }, stored: stored({ set: 'q4', complete: true }) }).detail, 'WebAssembly, q4: slow');
  assert.equal(kevStatusInfo({ gpu: { webgpu: true, f16: false }, stored: stored({ set: 'q4', complete: true }) }).detail, 'WebGPU, q4');
  const sure = kevStatusInfo({ stored: stored({ complete: true, bytesHave: 345740064 }), confirmDelete: true });
  assert.deepEqual(sure.buttons.map((b) => b.text), ['Delete 346 MB', 'Keep']);
  assert.equal(kevWay('q4', 'wasm'), 'WebAssembly, q4: slow');
});

test('failed: the file and the reason, Retry, and no stray words when the reason is missing', () => {
  const s = kevStatusInfo({ gpu: GPU, stored: stored({ partial: true, bytesHave: 90e6 }), job: { phase: 'error', set: 'q4f16', error: { code: 'hash-mismatch', file: 'onnx/model_q4f16.onnx_data', message: 'the SHA-256 differs from the pin. The file was deleted.' } } });
  assert.deepEqual([s.id, s.label, s.tone], ['error', 'Failed', 'no']);
  assert.equal(s.note, 'onnx/model_q4f16.onnx_data: the SHA-256 differs from the pin. The file was deleted.');
  assert.deepEqual(s.buttons.map((b) => b.id), ['retry', 'delete']);
  assert.equal(kevStatusInfo({ job: { phase: 'error' } }).note, 'the download stopped');
  const cannot = kevStatusInfo({ stored: stored({ complete: true }), runtime: { state: 'error', error: { message: 'the downloaded files need WebGPU with shader-f16' } } });
  assert.deepEqual([cannot.id, cannot.label, cannot.tone], ['error', 'Cannot run', 'no']);
  assert.match(cannot.note, /shader-f16/);
  for (const state of [{}, { job: { phase: 'error' } }, { stored: stored({ complete: true }) }, { job: { phase: 'downloading' } }]) {
    const text = JSON.stringify(kevStatusInfo(state));
    assert.doesNotMatch(text, /undefined|NaN|null"?,"?(label|title)|\[object/, JSON.stringify(state));
  }
});

test('the graphics row says what the local model will do on this computer', () => {
  const rows = (gpu) => Object.fromEntries(machineRows({ gpu }).map((r) => [r.label, r]));
  assert.match(rows({ vendor: 'apple', f16: true }).Graphics.note, /Kev-0\.6B runs on the graphics chip here \(WebGPU with half precision\): 346 MB/);
  assert.match(rows({ vendor: 'x', f16: false }).Graphics.note, /WebGPU, no half precision\): 383 MB/);
  assert.match(rows(null).Graphics.note, /Kev-0\.6B runs on the processor here \(WebAssembly, slow\): 383 MB/);
});

test('the advice is about Kev-0.6B alone, and empty while nothing is known about it', () => {
  assert.match(recommend({ kev: 'not-downloaded' })[0].text, /Download Kev-0\.6B first/);
  assert.match(recommend({ kev: 'downloading' })[0].text, /the download goes on/);
  assert.match(recommend({ kev: 'checking' })[0].text, /the download goes on/);
  assert.match(recommend({ kev: 'ready' })[0].text, /Kev-0\.6B is ready/);
  assert.deepEqual(recommend({}), []);
  assert.deepEqual(recommend({ kev: 'error' }), []);
});
