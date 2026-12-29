import { test } from 'node:test';
import assert from 'node:assert/strict';
import { coverSpans, nextSheet, parseStoryboard, picturesOf, sheetAt, sheetUrl, tilesOf } from '../extension/src/core/storyboard.js';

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

test('the pictures over the time bar: the sheet, its place and its scale give the moment', () => {
  const bg = (level, sheet) => `url("https://i.ytimg.com/sb/abcdefghijk/storyboard3_L${level}/${sheet}.jpg?sqp=x&sigh=rs")`;
  // the small picture under the mouse: 3 pictures of 243 px side by side, second one of the second row of sheet 3
  assert.deepEqual(tilesOf(board, { image: bg(2, 'M3'), position: '-243px -137px', size: '729px 411px', width: 240 }), { id: 'abcdefghijk', times: [(3 * 9 + 4) * 5] });
  // the large one while the bar is dragged
  assert.deepEqual(tilesOf(board, { image: bg(2, 'M0'), position: '0px 0px', size: '2565px 1440px', width: 854 }).times, [0]);
  // the strip of the exact search shows a row of a smaller level
  assert.deepEqual(tilesOf(board, { image: bg(1, 'M1'), position: '0px -45px', size: '800px 450px', width: 800 }).times, [], 'no picture after the last one');
  assert.deepEqual(tilesOf(board, { image: bg(1, 'M0'), position: '0px -45px', size: '800px 450px', width: 400 }).times, [50, 55, 60, 65, 70]);
  // the smallest level has no times of its own; its 100 pictures cover the whole video
  assert.equal(tilesOf(board, { image: bg(0, 'default'), position: '-48px -27px', size: '480px 270px', width: 48 }).times[0], 11 * 5.2);
  assert.equal(tilesOf(board, { image: 'url("https://i.ytimg.com/vi/abcdefghijk/mqdefault.jpg")' }), null, 'the picture of the next video');
  assert.deepEqual(tilesOf(null, { image: bg(2, 'M3') }), { id: 'abcdefghijk' });
});
