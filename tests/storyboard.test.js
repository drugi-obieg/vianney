import { test } from 'node:test';
import assert from 'node:assert/strict';
import { coverSpans, nextSheet, parseStoryboard, picturesOf, sheetAt, sheetUrl } from '../extension/src/core/storyboard.js';

const SPEC = 'https://i.ytimg.com/sb/abcdefghijk/storyboard3_L$L/$N.jpg?sqp=x|48#27#100#10#10#0#default#rs$A|80#45#104#10#10#5000#M$M#rs$B|320#180#104#3#3#5000#M$M#rs$C';
const board = parseStoryboard(SPEC);

test('the level with the largest pictures is read; what is no storyboard gives null', () => {
  assert.deepEqual([board.id, board.level, board.w, board.h, board.step, board.perSheet, board.sheets], ['abcdefghijk', 2, 320, 180, 5, 9, 12]);
  assert.equal(sheetUrl(board, 3), 'https://i.ytimg.com/sb/abcdefghijk/storyboard3_L2/M3.jpg?sqp=x&sigh=rs$C');
  for (const bad of ['', null, 'https://evil.example/sb/abcdefghijk/$N|320#180#9#3#3#5000#M$M#x', 'https://i.ytimg.com/sb/abcdefghijk/$N|320#180#99999999#3#3#5000#M$M#x', 'https://i.ytimg.com/sb/abcdefghijk/$N']) assert.equal(parseStoryboard(bad), null, String(bad));
});

test('the pictures of a sheet with their times and places; the last sheet is not full', () => {
  assert.deepEqual(picturesOf(board, 1)[4], { n: 13, t: 65, x: 320, y: 180 });
  assert.equal(picturesOf(board, 11).length, 104 - 11 * 9);
});

test('the sheet that is playing comes first, then the ones after it, as far as the look-ahead reaches', () => {
  assert.equal(sheetAt(board, 100), 2);
  assert.equal(sheetAt(board, 1e6), 11);
  const done = new Set();
  const order = [];
  for (let s = nextSheet(board, 100, 90, (x) => done.has(x)); s !== null; s = nextSheet(board, 100, 90, (x) => done.has(x))) { done.add(s); order.push(s); }
  assert.deepEqual(order, [2, 3, 4]);
});

test('a flagged picture covers the time up to its neighbors and a little more; close ones join', () => {
  assert.deepEqual(coverSpans([{ t: 140, reason: 'x' }], 5), [{ start: 132.5, end: 147.5, reason: 'x' }]);
  assert.deepEqual(coverSpans([{ t: 20, reason: 'x' }, { t: 0, reason: 'x' }, { t: 5, reason: 'x' }, { t: 60, reason: 'x' }], 5).map((s) => [s.start, s.end]), [[0, 27.5], [52.5, 67.5]]);
  assert.deepEqual(coverSpans([{ t: 10, reason: 'x' }], 1).map((s) => [s.start, s.end]), [[8.5, 11.5]]);
});
