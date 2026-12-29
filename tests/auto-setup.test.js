import { test } from 'node:test';
import assert from 'node:assert/strict';
import { metered, startMissing } from '../extension/src/ai/auto-setup.js';
import { setupModel } from '../extension/src/core/picmodels.js';
import { mergeSettings } from '../extension/src/shared/config.js';
import { setupRow } from '../extension/src/options/setup.js';

const PIC = 'siglip2-base-224';
/** Stand-ins for the two backends; `calls` records the downloads they were asked for. */
function backends({ kevStored = null, kevJob = null, picStored = null, picJob = null } = {}) {
  const calls = [];
  return {
    calls,
    kev: { status: async () => ({ stored: kevStored, job: kevJob }), download: async (set) => { calls.push(['kev', set]); } },
    pic: { status: async () => ({ models: { [PIC]: { stored: picStored } }, job: picJob }), download: async (id, set) => { calls.push([id, set]); }, setFor: () => 'q4' },
  };
}
const run = (b, extra = {}) => startMissing({ ...b, gpu: { webgpu: true, f16: true }, settings: mergeSettings({}), ...extra });

test('after the installation both models are downloaded, the small one first, in the files this computer needs', async () => {
  const b = backends();
  assert.deepEqual(await run(b), [PIC, 'kev']);
  assert.deepEqual(b.calls, [[PIC, 'q4'], ['kev', 'q4f16']]);
});

test('what is there or on its way is left alone, and a part of a file goes on with the same files', async () => {
  const done = backends({ kevStored: { complete: true }, picStored: { complete: true } });
  await run(done);
  assert.deepEqual(done.calls, []);
  const busy = backends({ kevJob: { phase: 'downloading' }, picJob: { phase: 'checking', model: PIC } });
  await run(busy);
  assert.deepEqual(busy.calls, []);
  const part = backends({ kevStored: { partial: true, set: 'q4' }, picStored: { complete: true } });
  await run(part);
  assert.deepEqual(part.calls, [['kev', 'q4']]);
});

test('a model that the user stopped, deleted or switched off does not come back by itself', async () => {
  const b = backends();
  await run(b, { off: { kev: true } });
  assert.deepEqual(b.calls.map(([x]) => x), [PIC]);
  const none = backends();
  await run(none, { settings: mergeSettings({ ai: { enabled: false }, media: { enabled: false } }) });
  assert.deepEqual(none.calls, []);
});

test('nothing is downloaded by itself over a phone connection or with data saving on', () => {
  assert.equal(metered(undefined), false);
  assert.equal(metered({ type: 'wifi', saveData: false }), false);
  assert.equal(metered({ type: 'cellular' }), true);
  assert.equal(metered({ saveData: true }), true);
});

test('the old default model, which nobody chose, gives way; a chosen model stays', () => {
  const model = (thumbnails) => setupModel(mergeSettings({ media: { thumbnails } }));
  assert.equal(model({}), PIC);
  assert.equal(model({ model: 'adamcodd-vit-384' }), PIC);
  assert.equal(model({ model: 'adamcodd-vit-384', chosen: true }), 'adamcodd-vit-384');
  assert.equal(model({ model: 'owen-xs-224' }), 'owen-xs-224');
});

test('a row of the page Setup: a button only when the user has something to do', () => {
  const info = (id, extra = {}) => ({ id, size: '63 MB', note: '', progress: null, buttons: [], ...extra });
  const missing = setupRow(info('not-downloaded', { buttons: [{ id: 'download', text: 'Download (63 MB)', primary: true }] }), 'Download image model');
  assert.deepEqual([missing.text, missing.done, missing.buttons.map((b) => b.text)], ['63 MB', false, ['Download image model']]);
  const busy = setupRow(info('downloading', { progress: { fraction: 0.5, text: '30 of 63 MB · 5 MB/s · file 2 of 2' }, buttons: [{ id: 'pause', text: 'Pause' }, { id: 'cancel', text: 'Cancel' }] }), 'x');
  assert.deepEqual([busy.text, busy.fraction, busy.buttons], ['30 of 63 MB', 0.5, []]);
  const ready = setupRow(info('ready', { buttons: [{ id: 'delete', text: 'Delete' }] }), 'x');
  assert.deepEqual([ready.text, ready.done, ready.buttons], ['Ready', true, []]);
  const failed = setupRow(info('error', { note: 'no connection', buttons: [{ id: 'retry', text: 'Retry' }, { id: 'delete', text: 'Delete' }] }), 'x');
  assert.deepEqual([failed.note, failed.done, failed.buttons.map((b) => b.id)], ['no connection', false, ['retry']]);
});
