import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VideoGuard } from '../extension/src/content/videoguard.js';
import { darkTimes } from '../extension/src/content/seekpreview.js';
import { parseStoryboard } from '../extension/src/core/storyboard.js';
import { parseTranscript } from '../extension/src/core/captions.js';

// The parts of the video guard that need no page. What a viewer sees is checked in a real browser.
const guard = ({ lists = {}, log = () => {} } = {}) => new VideoGuard({
  engine: { judgeScores: (s) => (s.nsfw >= 0.2 ? { ruleId: 'nsfw_pictures', title: 'Indecent pictures', p: s.nsfw } : null), mediaModel: () => 'm' },
  send: async () => ({}), log, getSettings: () => ({ lists, media: { video: { enabled: true, hold: true, holdSeconds: 4 } } }),
});
const track = (scores, extra = {}) => ({ step: 5, ad: false, scores: new Map(scores), spans: [], ...extra });

test('flagged moments become a stretch to cover and one log entry with their times; more of them belong to the same sighting', () => {
  const entries = [];
  const g = guard({ log: (e) => entries.push(e) });
  g.details = { id: 'abcdefghijk', title: 'T', author: 'A' };
  const tr = track([[135, { nsfw: 0.01 }], [140, { nsfw: 0.9 }], [145, { nsfw: 0.02 }]]);
  g.plan(tr);
  assert.deepEqual(tr.spans, [{ start: 132.5, end: 147.5, reason: 'Indecent pictures' }]);
  tr.scores.set(145, { nsfw: 0.4 });
  g.plan(tr);
  g.plan(tr);
  assert.deepEqual(entries.map((e) => [e.id, e.again, e.hits]), [['abcdefghijk', false, [{ rule: 'nsfw_pictures', hits: ['2:20'] }]], ['abcdefghijk', true, [{ rule: 'nsfw_pictures', hits: ['2:20', '2:25'] }]]]);
  assert.deepEqual(entries[1].ps, { nsfw_pictures: 0.9 });
});

test('a video or channel on the list of allowed ones is not covered', () => {
  const details = { id: 'abcdefghijk', title: 'T', author: 'Some Channel' };
  for (const [lists, allowed] of [[{}, false], [{ allowVideos: ['abcdefghijk'] }, true], [{ allowChannels: ['Some Channel'] }, true], [{ allowChannels: ['Another'] }, false]]) {
    const g = guard({ lists });
    assert.equal(g.allowed(), false, 'nothing is known yet');
    g.details = details;
    assert.equal(g.allowed(), allowed, JSON.stringify(lists));
  }
});

test('the transcript of YouTube gives words with times, when the captions come back empty', () => {
  const line = (timestamp, simpleText) => ({ transcriptSegmentViewModel: { timestamp, simpleText } });
  const { tokens, approx } = parseTranscript({ a: [{ b: line('0:00', "How You're Getting [ __ ]") }, { b: line('1:02:03', 'the end') }] });
  assert.equal(approx, true);
  assert.equal(tokens[0].start, 0);
  const last = tokens.filter((t) => t.t === 'the')[0];
  assert.ok(last.start >= 3723 && last.start < 3725, String(last.start));
  assert.ok(tokens.every((t) => t.slack >= 0.5), 'the times are full seconds, so every word gets a margin');
  assert.deepEqual(parseTranscript({ nothing: 1 }).tokens, []);
});

test('a picture over the time bar is dark while its stretch is flagged or not judged; after a failure only flagged ones are', () => {
  const board = parseStoryboard('https://i.ytimg.com/sb/abcdefghijk/storyboard3_L$L/$N.jpg?sqp=x|320#180#104#3#3#5000#M$M#rs$C');
  const tr = { board, spans: [{ start: 12.5, end: 27.5 }], sheets: new Map([[0, true]]), gaveUp: false };
  assert.deepEqual(darkTimes(tr, [5, 15, 20, 30, 45]), [false, true, true, false, true], 'second 45 is on sheet 1');
  assert.deepEqual(darkTimes({ ...tr, gaveUp: true }, [5, 15, 45]), [false, true, true], 'after a failure it stays black until the next try');
});

test('a source keeps the video its player named, whatever the address bar says by then', () => {
  const g = guard();
  g.tick = () => {};
  const spec = (id) => `https://i.ytimg.com/sb/${id}/storyboard3_L$L/$N.jpg?sqp=x|320#180#104#3#3#5000#M$M#rs$C`;
  global.window = global.window || { postMessage() {} };
  global.location = global.location || { origin: 'https://www.youtube.com' };
  const player = (id, ad = false) => ({ id, classList: { contains: (c) => ad && c === 'ad-showing' } });
  const video = (currentSrc, p) => ({ currentSrc, closest: () => p });
  g.onPlaying({ src: 'blob:1', video: { id: 'aaaaaaaaaaa', title: 'A', author: 'x', storyboard: spec('aaaaaaaaaaa') } });
  g.onDetails({ id: 'bbbbbbbbbbb', title: 'B', author: 'y', storyboard: spec('bbbbbbbbbbb') });
  const main = player('movie_player');
  assert.equal(g.track(video('blob:1', main)).key, 'id:aaaaaaaaaaa', 'the small player still shows A');
  assert.equal(g.track(video('blob:2', main)).key, 'id:bbbbbbbbbbb', 'not named yet: the opened video');
  assert.equal(g.track(video('blob:3', player('inline-player'))).key, 'src:blob:3', 'a preview in a list is never taken for the opened video');
  assert.equal(g.track(video('blob:1', player('movie_player', true))).key, 'src:blob:1', 'an ad is judged by itself');
  g.details = null;
  assert.equal(g.track(video('blob:1', main)).key, 'id:aaaaaaaaaaa', 'the page is being left');
});

test('a stretch the user chose to see is not dark over the time bar either', () => {
  const board = parseStoryboard('https://i.ytimg.com/sb/abcdefghijk/storyboard3_L$L/$N.jpg?sqp=x|320#180#104#3#3#5000#M$M#rs$C');
  const tr = { board, spans: [{ start: 12.5, end: 27.5 }], shown: new Set([12.5]), sheets: new Map([[0, true]]), gaveUp: false };
  assert.deepEqual(darkTimes(tr, [15, 45]), [false, true]);
});
