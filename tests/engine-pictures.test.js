import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Engine } from '../extension/src/core/engine.js';
import { parseRules } from '../extension/src/core/rules.js';

// Picture rules (those with `classifier:`) are answered by the picture classifier that the settings select.
const ROOT = new URL('../extension/', import.meta.url);
const SHIPPED = ['vianney.en.rules', 'vianney.media.en.rules'].map((f) => readFileSync(new URL(`rules/${f}`, ROOT), 'utf8')).join('\n\n');

class Backend {
  constructor(fn) { this.fn = fn; this.calls = []; this.mediaEnabled = { image: true }; }
  async askMedia(media, classifier) { this.calls.push({ media, classifier }); return this.fn({ media, classifier }); }
}

const engine = (backend, thumbnails = {}, extra = {}) => {
  const { rules, errors } = parseRules(SHIPPED);
  assert.deepEqual(errors, []);
  return new Engine({ rules, lexicons: {}, settings: { media: { enabled: true, thumbnails }, ...extra }, backend });
};
const ids = (e) => e.rulesFor('thumbnail').map((r) => r.id);

test('only the rules with a category that the chosen classifier offers run; an old or unknown model falls back to the default one (AdamCodd)', () => {
  const be = new Backend(() => ({ p: 0 }));
  assert.deepEqual(ids(engine(be)), ['nsfw_pictures'], 'no model named in the settings: AdamCodd, which has no gore category, though the gore rule is on');
  assert.deepEqual(ids(engine(be, { model: 'adamcodd-vit-384' })), ['nsfw_pictures']);
  assert.deepEqual(ids(engine(be, { model: 'owen-xs-224' })), ['nsfw_pictures', 'gore_pictures'], 'Owen has both categories');
  assert.deepEqual(ids(engine(be, { model: 'prompt' })), ['nsfw_pictures'], 'the value of the removed Chrome model is the default model now');
  assert.deepEqual(ids(engine(be, { model: 'a-model-that-was-removed' })), ['nsfw_pictures']);
  // gore: a model without a gore class does not run the rule, whether it is on or off;
  // a model with a gore class runs it when it is on
  assert.deepEqual(ids(engine(be, { model: 'adamcodd-vit-384' }, { ruleEnabled: { gore_pictures: true } })), ['nsfw_pictures']);
  assert.deepEqual(ids(engine(be, { model: 'owen-xs-224' }, { ruleEnabled: { gore_pictures: false } })), ['nsfw_pictures']);
  assert.deepEqual(engine(be, { model: 'owen-xs-224' }).rulesFor('audio'), [], 'there is no sound check any more');
});

test('a classifier is asked once for each rule, for the category of the rule, and its score is the rule\'s p', async () => {
  const be = new Backend(({ classifier }) => ({ p: classifier.category === 'gore' ? 0.2 : 0.93 }));
  const e = engine(be, { model: 'owen-xs-224' });
  const v = await e.evaluateThumbnail({ id: 'vid', media: { videoId: 'vid' } });
  assert.deepEqual(be.calls.map((c) => c.classifier), [{ model: 'owen-xs-224', category: 'nsfw' }, { model: 'owen-xs-224', category: 'gore' }]);
  assert.deepEqual(v.flagged.map((r) => r.ruleId), ['nsfw_pictures']);
  assert.equal(v.top.via, 'classifier');
  assert.equal(v.top.p, 0.93);
  assert.equal(v.action, 'blackout', 'the rule says blackout');
  assert.equal(v.model, 'owen-xs-224');
  assert.deepEqual(v.ps, { nsfw_pictures: 0.93 }, 'the gore score of 0.2 is below the uncertain band and stays out of the log');
});

test('what a classifier says about every clean picture is not logged: only flagged scores and scores of at least half the level of the rule are', async () => {
  for (const [p, expected] of [[0.0003, {}], [0.05, {}], [0.1, { nsfw_pictures: 0.1 }], [0.2, { nsfw_pictures: 0.2 }], [0.4, { nsfw_pictures: 0.4 }], [1, { nsfw_pictures: 1 }]]) {   // the rule flags at 0.20; half of that is the lowest score that is kept
    const v = await engine(new Backend(() => ({ p })), { model: 'adamcodd-vit-384' }).evaluateThumbnail({ id: 'v' + p, media: {} });
    assert.deepEqual(v.ps, expected, `p ${p}`);
  }
});

test('the sensitivity of the classifier rule moves its verdict without asking again, and the answer of one model is not used for another', async () => {
  const be = new Backend(() => ({ p: 0.7 }));
  const e = engine(be, { model: 'adamcodd-vit-384' });
  assert.equal((await e.evaluateThumbnail({ id: 'v', media: {} })).flagged.length, 1);
  e.setSettings({ media: { enabled: true, thumbnails: { model: 'adamcodd-vit-384' } }, sensitivity: { nsfw_pictures: 0.9 } });
  assert.equal((await e.evaluateThumbnail({ id: 'v', media: {} })).flagged.length, 0, 'at 0.9 a 0.7 is not enough');
  assert.equal(be.calls.length, 1, 'remembered');
  e.setSettings({ media: { enabled: true, thumbnails: { model: 'falconsai-vit-224' } } });
  await e.evaluateThumbnail({ id: 'v', media: {} });
  assert.equal(be.calls.length, 2, 'another model: asked again');
  assert.equal(be.calls[1].classifier.model, 'falconsai-vit-224');
});

test('an error of the classifier is an error of the rule, not a flag (there are no refusals to count as flags any more)', async () => {
  const be = new Backend(() => ({ p: null, error: 'unavailable' }));
  const v = await engine(be, { model: 'adamcodd-vit-384' }).evaluateThumbnail({ id: 'v', media: {} });
  assert.equal(v.flagged.length, 0);
  assert.equal(v.results[0].modelError, 'unavailable');
  assert.deepEqual(v.ps, {});
  const refuse = await engine(new Backend(() => ({ p: null, error: 'NotReadableError' })), { model: 'adamcodd-vit-384' }).evaluateThumbnail({ id: 'w', media: {} });
  assert.equal(refuse.flagged.length, 0);
  assert.equal(refuse.results[0].via, 'none');
});

test('with no usable backend nothing is flagged, whichever model is chosen', async () => {
  const be = new Backend(() => ({ p: 1 }));
  be.mediaEnabled = { image: false };
  const v = await engine(be, { model: 'adamcodd-vit-384' }).evaluateThumbnail({ id: 'v', media: {} });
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
