import { test } from 'node:test';
import assert from 'node:assert/strict';
import { askLayered } from '../extension/src/core/layered.js';
import { buildLayers, statusFor, answerFor, fromExtensionPage } from '../extension/src/ai/ai-router.js';
import { DEFAULT_SETTINGS, mergeSettings } from '../extension/src/shared/config.js';
import { SECTION_KEYS, resetKeys } from '../extension/src/shared/reset.js';

const BASE = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop/';
const ID = 'abcdefghijklmnopabcdefghijklmnop';

test('who may control the local model: pages of the extension, never a content script on a web page', () => {
  assert.equal(fromExtensionPage({ id: ID, origin: 'chrome-extension://abcdefghijklmnopabcdefghijklmnop', url: BASE + 'src/options/options.html' }, BASE, ID), true, 'the settings page');
  assert.equal(fromExtensionPage({ id: ID, origin: 'chrome-extension://abcdefghijklmnopabcdefghijklmnop', url: BASE + 'src/ai/kev-offscreen.html' }, BASE, ID), true, 'the offscreen document');
  assert.equal(fromExtensionPage({ id: ID, url: BASE + 'src/background/service-worker.js' }, BASE, ID), true, 'the service worker, if it only reports a url');
  assert.equal(fromExtensionPage({ id: ID, origin: 'chrome-extension://abcdefghijklmnopabcdefghijklmnop' }, BASE, ID), true, 'or only an origin');
  // a content script carries the extension's id too, but the origin and the url of the web page it runs in
  assert.equal(fromExtensionPage({ id: ID, origin: 'https://www.youtube.com', url: 'https://www.youtube.com/watch?v=x', tab: { id: 1 } }, BASE, ID), false, 'a content script on YouTube');
  assert.equal(fromExtensionPage({ id: ID, url: 'https://www.youtube.com/' }, BASE, ID), false);
  assert.equal(fromExtensionPage({ id: ID, origin: 'https://evil.example', url: BASE + 'src/options/options.html' }, BASE, ID), false, 'an origin that is not the extension\'s decides, whatever the url says');
  assert.equal(fromExtensionPage({ id: 'someoneelse', origin: 'chrome-extension://abcdefghijklmnopabcdefghijklmnop' }, BASE, ID), false, 'another extension');
  assert.equal(fromExtensionPage({ id: ID }, BASE, ID), false, 'nothing to go by');
  assert.equal(fromExtensionPage(undefined, BASE, ID), false);
  assert.equal(fromExtensionPage({ id: ID, origin: 'chrome-extension://abcdefghijklmnopabcdefghijklmnop', url: 'chrome-extension://otherotherotherotherotherother/x.html' }, BASE, ID), false, 'a page of another extension');
});

test('the text layer is Kev alone: there is no choice of models any more, and an old stored choice is dropped', () => {
  assert.deepEqual(DEFAULT_SETTINGS.ai, { enabled: true, shots: 2 });
  assert.equal('backend' in DEFAULT_SETTINGS.ai, false);
  // an old stored `ai.backend` ('auto', 'kev' or 'prompt') loads without a fuss and is not carried on; the switch and the shots are kept
  for (const backend of ['auto', 'kev', 'prompt', 'gpt']) {
    const merged = mergeSettings({ ai: { enabled: false, backend, shots: 4 } });
    assert.deepEqual(merged.ai, { enabled: false, shots: 4 }, backend);
  }
  assert.deepEqual(mergeSettings({}).ai, { enabled: true, shots: 2 });
  // "Reset to defaults" of the On-device AI pane puts the switch and the shots back, and nothing else is touched
  assert.deepEqual(SECTION_KEYS.ai, ['ai']);
  const reset = resetKeys({ ai: { enabled: false, shots: 0 }, enabled: false }, SECTION_KEYS.ai);
  assert.deepEqual(reset.ai, { enabled: true, shots: 2 });
  assert.equal(reset.enabled, false);
});

test('settings stored before 2026-12-14 (Chrome\'s own model, votes, sound) load without a fuss: what is gone is dropped, what stays is kept', () => {
  assert.deepEqual(Object.keys(DEFAULT_SETTINGS.media).sort(), ['enabled', 'thumbnails']);
  assert.deepEqual(Object.keys(DEFAULT_SETTINGS.media.thumbnails).sort(), ['enabled', 'hold', 'holdSeconds', 'maxPerPage', 'model', 'nearViewOnly']);
  const old = mergeSettings({ media: { enabled: false, votes: 3, refusalIsFlag: true, rememberFlagged: false, rememberedAction: 'hide', audio: { enabled: true, window: 8 },
    thumbnails: { enabled: true, hold: false, holdSeconds: 9, model: 'prompt' } } });
  assert.deepEqual(Object.keys(old.media).sort(), ['enabled', 'thumbnails'], 'votes, refusal, remembered verdicts and the sound check are gone');
  assert.equal(old.media.enabled, false, 'the switch of the feature is kept');
  assert.deepEqual([old.media.thumbnails.hold, old.media.thumbnails.holdSeconds], [false, 9], 'and so are the choices about thumbnails');
  assert.equal(old.media.thumbnails.model, 'adamcodd-vit-384', 'the model "prompt" (Chrome\'s own) becomes the default picture model');
  assert.equal(mergeSettings({ media: { thumbnails: { model: 'owen-xs-224' } } }).media.thumbnails.model, 'owen-xs-224', 'a picture model that was chosen stays chosen');
  assert.equal(mergeSettings({ media: { thumbnails: { model: 'a-model-nobody-knows' } } }).media.thumbnails.model, 'adamcodd-vit-384');
});

const answer = (p, error) => async () => (p === undefined ? { p: null, error } : { p });
const layers = (kevReady, kevAsk) => buildLayers({ kev: { ready: kevReady, ask: kevAsk } });

test('one layer, Kev: it is there when it is ready, and a model that is not there is skipped', () => {
  assert.deepEqual(layers(true, answer(0.5)).map((l) => [l.name, l.available]), [['kev', true]]);
  assert.deepEqual(layers(false, answer(0.5)).map((l) => [l.name, l.available]), [['kev', false]]);
});

test('through askLayered: a sure answer, an unsure one (with nobody to look again, it stands), a failure, and no model', async () => {
  const sure = await askLayered(layers(true, answer(0.9)));
  assert.deepEqual([sure.p, sure.via], [0.9, 'kev']);
  const unsure = await askLayered(layers(true, answer(0.5)));
  assert.deepEqual([unsure.p, unsure.via], [0.5, 'kev'], 'there is no second model to take another look: what Kev said stands');
  const broken = await askLayered(layers(true, answer(undefined, 'timeout')));
  assert.deepEqual([broken.p, broken.error], [null, 'timeout']);
  const none = await askLayered(layers(false, answer(0.5)));
  assert.deepEqual([none.p, none.error], [null, 'unavailable']);
  assert.deepEqual(answerFor(none), { p: null, error: 'unavailable', steps: [] });
  assert.deepEqual(answerFor(sure), { p: 0.9, via: 'kev', steps: sure.steps });
});

test('what a tab is told: Kev ready makes the answer "available", and the key changes with the state of the model', () => {
  const ready = { ready: true, state: 'ready', device: 'webgpu', set: 'q4f16' };
  const none = { ready: false, state: 'not-downloaded' };
  const on = statusFor({ kev: ready });
  assert.equal(on.availability, 'available');
  assert.equal(on.key, 'kev:1');
  assert.deepEqual(on.layers.map((l) => [l.name, l.available]), [['kev', true]]);
  assert.equal(on.layers[0].device, 'webgpu');
  assert.equal(on.layers[0].set, 'q4f16');
  const off = statusFor({ kev: none });
  assert.equal(off.availability, 'unavailable', 'nothing can answer');
  assert.equal(off.key, 'kev:0');
  assert.notEqual(on.key, off.key);
  assert.equal('backend' in on, false);
});

test('the local model is "loading" while it loads or downloads, so that tabs ask again soon', () => {
  assert.equal(statusFor({ kev: { ready: false, state: 'downloading' } }).loading, true);
  assert.equal(statusFor({ kev: { ready: true, state: 'loading' } }).loading, true);
  assert.equal(statusFor({ kev: { ready: true, state: 'ready' } }).loading, false);
  assert.equal(statusFor({ kev: { ready: false, state: 'not-downloaded' } }).loading, false);
});
