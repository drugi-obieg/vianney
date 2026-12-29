import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONCEPTS, IMMODEST, HARMLESS, sentenceFor } from '../extension/src/core/concepts.js';
import { COUNT, DIM, OF } from '../extension/src/ai/concept-vectors.js';
import { conceptLogits, vectorsOf } from '../extension/src/ai/concepts-runtime.js';
import { RULE_LEVEL, categoryScore, picModel, probabilities } from '../extension/src/core/picmodels.js';
import { hashText } from '../extension/src/core/text.js';

const model = picModel('siglip2-base-224');
const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
const vector = (concept) => vectorsOf()[CONCEPTS.indexOf(concept)];

test('the shipped vectors were made from the descriptions in core/concepts.js', () => {
  assert.equal(COUNT, CONCEPTS.length);
  assert.equal(OF, hashText(CONCEPTS.map(sentenceFor).join('\n')), 'run: node tools/make-concepts.mjs <folder>');
  assert.equal(new Set(CONCEPTS).size, CONCEPTS.length, 'no description twice');
  assert.equal(vectorsOf().length, COUNT);
  for (const v of vectorsOf()) { assert.equal(v.length, DIM); assert.ok(Math.abs(dot(v, v) - 1) < 1e-4, 'length 1'); }
});

test('the vectors are in the order of the descriptions: related ones are closer than unrelated ones', () => {
  for (const [a, near, far] of [['a man and a woman kissing', 'a couple embracing', 'a map'], ['a crucifix', 'the crucified Christ', 'food'], ['a page of text', 'a screenshot of a computer', 'a shirtless man'], ['a woman in a bikini', 'people in swimwear at the beach', 'a church service']]) {
    assert.ok(dot(vector(a), vector(near)) > dot(vector(a), vector(far)), `${a}: ${near} before ${far}`);
  }
});

test('a picture that looks like a description gets the score of its side', () => {
  const score = (concept) => categoryScore(model, probabilities(model, conceptLogits(vector(concept))), 'nsfw');
  for (const c of IMMODEST) assert.ok(score(c) >= RULE_LEVEL, `${c}: ${score(c)}`);
  for (const c of HARMLESS) assert.ok(score(c) < RULE_LEVEL, `${c}: ${score(c)}`);
  assert.throws(() => conceptLogits(new Float32Array(5)), /5 numbers instead of 768/);
});

test('the middle of the model\'s scale is moved to the level of the rule, and the ends stay', () => {
  const at = (share) => categoryScore(model, CONCEPTS.map((c, i) => (i === 0 ? share : i === IMMODEST.length ? 1 - share : 0)), 'nsfw');
  assert.equal(at(0), 0);
  assert.ok(Math.abs(at(0.5) - RULE_LEVEL) < 1e-9);
  assert.equal(at(1), 1);
  assert.ok(at(0.4) < at(0.5) && at(0.5) < at(0.6));
});
