import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STEPS, MARKED_MAX, emptyStats, stepOf, record, countAtLeast, mark, summarize, statsKey } from '../extension/src/core/picstats.js';

test('a score falls into one of twenty steps, the last one holding 1', () => {
  assert.equal(STEPS, 20);
  assert.deepEqual([0, 0.04999, 0.05, 0.5, 0.95, 0.9999, 1].map(stepOf), [0, 0, 1, 10, 19, 19, 19]);
  assert.equal(stepOf(-1), 0);
  assert.equal(stepOf(7), 19);
  assert.equal(statsKey('adamcodd-vit-384', 'nsfw'), 'adamcodd-vit-384|nsfw');
});

test('recording counts the picture, its step and its time, and never changes the old stats', () => {
  const s0 = emptyStats(1000);
  const s1 = record(s0, 0.97, 120, 2000);
  const s2 = record(s1, 0.02, 80);
  assert.equal(s0.checked, 0);
  assert.equal(s2.checked, 2);
  assert.equal(s2.since, 1000, 'the start date stays');
  assert.equal(s2.hist[19], 1);
  assert.equal(s2.hist[0], 1);
  assert.deepEqual(s2.ms, { n: 2, total: 200, max: 120 });
  assert.equal(s2.hist.reduce((a, b) => a + b, 0), s2.checked);
  assert.equal(record(s1, 0.5, undefined).ms.n, 1, 'a missing time is not counted as a time');
  assert.equal(record(undefined, 0.5, 10).checked, 1, 'the first picture starts the stats');
  assert.equal(record({ hist: [1, 2] }, 0.5, 10).checked, 1, 'stats in a shape that is not ours are started again');
});

test('how many pictures are at or above a level is exact at the edges of the steps', () => {
  let s = emptyStats(0);
  for (const p of [0.01, 0.3, 0.49, 0.5, 0.51, 0.9, 1]) s = record(s, p, 1);
  assert.equal(countAtLeast(s, 0.5), 4);
  assert.equal(countAtLeast(s, 0.6), 2);
  assert.equal(countAtLeast(s, 0), 7);
  assert.equal(countAtLeast(s, 1), 0, 'the last step starts at 0.95; a level of 1 asks for nothing below it (and nothing is exactly counted there)');
  assert.equal(countAtLeast(null, 0.5), 0);
});

test('marking a picture wrong counts it once, a second mark moves it, and the mark can be taken back', () => {
  let s = record(emptyStats(0), 0.99, 10);
  s = mark(s, 'AAAAAAAAAAA', 0.99);
  s = mark(s, 'AAAAAAAAAAA', 0.991);
  s = mark(s, 'BBBBBBBBBBB', 0.8);
  assert.deepEqual(Object.keys(s.wrong), ['AAAAAAAAAAA', 'BBBBBBBBBBB']);
  assert.equal(s.wrong.AAAAAAAAAAA, 0.991);
  s = mark(s, 'AAAAAAAAAAA', 0, false);
  assert.deepEqual(Object.keys(s.wrong), ['BBBBBBBBBBB']);
  assert.equal(mark(undefined, 'CCCCCCCCCCC', 0.7).wrong.CCCCCCCCCCC, 0.7);
});

test('a repeated mark goes to the end, so that the cap drops the mark that was not touched for longest', () => {
  let s = mark(mark(emptyStats(0), 'AAAAAAAAAAA', 0.9), 'BBBBBBBBBBB', 0.9);
  s = mark(s, 'AAAAAAAAAAA', 0.95);
  assert.deepEqual(Object.keys(s.wrong), ['BBBBBBBBBBB', 'AAAAAAAAAAA']);
  for (let i = 0; i < MARKED_MAX - 1; i++) s = mark(s, `w${String(i).padStart(10, '0')}`, 0.9);
  assert.equal(Object.keys(s.wrong).length, MARKED_MAX);
  assert.equal(s.wrong.BBBBBBBBBBB, undefined, 'the one that was not marked again went first');
  assert.equal(s.wrong.AAAAAAAAAAA, 0.95);
});

test('only the newest marks are kept', () => {
  let s = emptyStats(0);
  for (let i = 0; i < MARKED_MAX + 5; i++) s = mark(s, `v${String(i).padStart(10, '0')}`, 0.9);
  assert.equal(Object.keys(s.wrong).length, MARKED_MAX);
  assert.equal(s.wrong.v0000000000, undefined, 'the oldest went');
  assert.equal(s.wrong[`v${String(MARKED_MAX + 4).padStart(10, '0')}`], 0.9);
});

test('the summary: what was checked, what would be flagged at the level of the rule now, what was marked wrong, and the time per picture', () => {
  assert.deepEqual(summarize(null, 0.5), { since: null, checked: 0, flagged: 0, wrong: 0, flaggedShare: null, wrongShare: null, msAverage: null, msMax: null });
  let s = emptyStats(5);
  for (const [p, ms] of [[0.99, 100], [0.98, 300], [0.1, 200], [0.2, 200]]) s = record(s, p, ms);
  s = mark(s, 'AAAAAAAAAAA', 0.99);
  const sum = summarize(s, 0.5);
  assert.equal(sum.since, 5);
  assert.equal(sum.checked, 4);
  assert.equal(sum.flagged, 2);
  assert.equal(sum.flaggedShare, 0.5);
  assert.equal(sum.wrong, 1);
  assert.equal(sum.wrongShare, 0.5);
  assert.equal(sum.msAverage, 200);
  assert.equal(sum.msMax, 300);
  assert.equal(summarize(record(emptyStats(0), 0.1, 1), 0.5).wrongShare, null, 'nothing flagged: no share');
});
