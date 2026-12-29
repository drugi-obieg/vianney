import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VideoGuard } from '../extension/src/content/videoguard.js';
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
