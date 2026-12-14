import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Engine } from '../extension/src/core/engine.js';
import { parseRules } from '../extension/src/core/rules.js';

// The picture rules are answered by Chrome's own model (rules with `ask` lines) or by the picture classifier that the settings name (rules with `classifier:`).
const ROOT = new URL('../extension/', import.meta.url);
const SHIPPED = ['vianney.en.rules', 'vianney.media.en.rules'].map((f) => readFileSync(new URL(`rules/${f}`, ROOT), 'utf8')).join('\n\n');

class Backend {
  constructor(fn) { this.fn = fn; this.calls = []; this.mediaEnabled = { image: true, audio: true }; }
  async askMedia(kind, question, media, opts) { this.calls.push({ kind, question, media, opts }); return this.fn({ kind, question, media, opts }); }
}

const engine = (backend, thumbnails = {}, extra = {}) => {
  const { rules, errors } = parseRules(SHIPPED);
  assert.deepEqual(errors, []);
  return new Engine({ rules, lexicons: {}, settings: { media: { enabled: true, votes: 2, thumbnails }, ...extra }, backend });
};
const ids = (e) => e.rulesFor('thumbnail').map((r) => r.id);

test('with Chrome\'s own model the rules with questions run; with a classifier only the rules with a category it offers run', () => {
  const be = new Backend(() => ({ p: 0 }));
  assert.deepEqual(ids(engine(be)), ['explicit_images', 'immodest_images', 'violent_images'], 'no model named in the settings: Chrome\'s model, whose three rules are all on');
  assert.deepEqual(ids(engine(be, { model: 'prompt' })), ['explicit_images', 'immodest_images', 'violent_images']);
  assert.deepEqual(ids(engine(be, { model: 'adamcodd-vit-384' })), ['nsfw_pictures'], 'no questions, and the gore rule is on but AdamCodd has no gore category');
  assert.deepEqual(ids(engine(be, { model: 'owen-xs-224' })), ['nsfw_pictures', 'gore_pictures'], 'Owen has both categories');
  assert.deepEqual(ids(engine(be, { model: 'a-model-that-was-removed' })), ['explicit_images', 'immodest_images', 'violent_images'], 'an unknown model falls back to Chrome\'s');
  // gore: switched on, a model without a gore class leaves it silent; the one with a gore class answers it
  const on = { ruleEnabled: { gore_pictures: true } };
  assert.deepEqual(ids(engine(be, { model: 'adamcodd-vit-384' }, on)), ['nsfw_pictures']);
  assert.deepEqual(ids(engine(be, { model: 'owen-xs-224' }, on)), ['nsfw_pictures', 'gore_pictures']);
  // the audio rules do not depend on the picture model
  assert.deepEqual(engine(be, { model: 'owen-xs-224' }).rulesFor('audio').map((r) => r.id), ['audio_explicit', 'audio_coarse', 'audio_lords_name']);
});

test('a classifier is asked once for each rule, for the category of the rule, and its score is the rule\'s p', async () => {
  const be = new Backend(({ opts }) => ({ p: opts.classifier.category === 'gore' ? 0.2 : 0.93 }));
  const e = engine(be, { model: 'owen-xs-224' }, { ruleEnabled: { gore_pictures: true } });
  const v = await e.evaluateMedia('thumbnail', { id: 'vid', media: { videoId: 'vid' } });
  assert.deepEqual(be.calls.map((c) => [c.kind, c.question, c.opts.classifier]), [['image', '', { model: 'owen-xs-224', category: 'nsfw' }], ['image', '', { model: 'owen-xs-224', category: 'gore' }]]);
  assert.deepEqual(v.flagged.map((r) => r.ruleId), ['nsfw_pictures']);
  assert.equal(v.top.via, 'classifier');
  assert.equal(v.top.p, 0.93);
  assert.equal(v.action, 'blackout', 'the rule says blackout');
  assert.equal(v.model, 'owen-xs-224');
  assert.deepEqual(v.ps, { nsfw_pictures: 0.93 }, 'the gore score of 0.2 is below the uncertain band and stays out of the log');
});

test('what a classifier says about every clean picture is not logged: only flagged scores and scores of at least half the level of the rule are', async () => {
  for (const [p, expected] of [[0.0003, {}], [0.05, {}], [0.1, { nsfw_pictures: 0.1 }], [0.2, { nsfw_pictures: 0.2 }], [0.4, { nsfw_pictures: 0.4 }], [1, { nsfw_pictures: 1 }]]) {   // the rule flags at 0.20: half of it is the lowest that is kept
    const v = await engine(new Backend(() => ({ p })), { model: 'adamcodd-vit-384' }).evaluateMedia('thumbnail', { id: 'v' + p, media: {} });
    assert.deepEqual(v.ps, expected, `p ${p}`);
  }
  // Chrome's own model keeps its habit: every non-zero score is shown
  const v = await engine(new Backend(() => ({ p: 0.5 }))).evaluateMedia('thumbnail', { id: 'x', media: {} });
  assert.deepEqual(Object.keys(v.ps).sort(), ['explicit_images', 'immodest_images', 'violent_images']);
  assert.equal(v.model, null, 'no classifier: no model on the verdict');
});

test('the sensitivity of the classifier rule moves its verdict without asking again, and the answer of one model is not used for another', async () => {
  const be = new Backend(() => ({ p: 0.7 }));
  const e = engine(be, { model: 'adamcodd-vit-384' });
  assert.equal((await e.evaluateMedia('thumbnail', { id: 'v', media: {} })).flagged.length, 1);
  e.setSettings({ media: { enabled: true, thumbnails: { model: 'adamcodd-vit-384' } }, sensitivity: { nsfw_pictures: 0.9 } });
  assert.equal((await e.evaluateMedia('thumbnail', { id: 'v', media: {} })).flagged.length, 0, 'at 0.9 a 0.7 is not enough');
  assert.equal(be.calls.length, 1, 'remembered');
  e.setSettings({ media: { enabled: true, thumbnails: { model: 'falconsai-vit-224' } } });
  await e.evaluateMedia('thumbnail', { id: 'v', media: {} });
  assert.equal(be.calls.length, 2, 'another model: asked again');
  assert.equal(be.calls[1].opts.classifier.model, 'falconsai-vit-224');
});

test('an error of the classifier is an error of the rule, not a flag, and a refusal flag is for Chrome\'s model only', async () => {
  const be = new Backend(() => ({ p: null, error: 'unavailable' }));
  const v = await engine(be, { model: 'adamcodd-vit-384' }).evaluateMedia('thumbnail', { id: 'v', media: {} });
  assert.equal(v.flagged.length, 0);
  assert.equal(v.results[0].modelError, 'unavailable');
  assert.deepEqual(v.ps, {});
  const refuse = await engine(new Backend(() => ({ p: null, error: 'NotReadableError' })), { model: 'adamcodd-vit-384' }).evaluateMedia('thumbnail', { id: 'w', media: {} });
  assert.equal(refuse.flagged.length, 0, 'the classifier rule says nothing about refusals');
});

test('with no usable backend nothing is flagged, whichever model is chosen', async () => {
  const be = new Backend(() => ({ p: 1 }));
  be.mediaEnabled = { image: false, audio: false };
  const v = await engine(be, { model: 'adamcodd-vit-384' }).evaluateMedia('thumbnail', { id: 'v', media: {} });
  assert.equal(v.flagged.length, 0);
  assert.equal(be.calls.length, 0);
  assert.equal(v.results[0].needsModel, true);
});

test('the shipped classifier rule blacks the picture out from 0.20 (strict, from the first look at real thumbnails) and is on; the gore rule is on too', () => {
  const { rules } = parseRules(SHIPPED);
  const n = rules.find((r) => r.id === 'nsfw_pictures');
  assert.deepEqual([n.classifier, n.flagAt, n.action.thumbnail, n.enabled, n.asks.length], ['nsfw', 0.2, 'blackout', true, 0]);
  const g = rules.find((r) => r.id === 'gore_pictures');
  assert.deepEqual([g.classifier, g.enabled], ['gore', true]);
});
