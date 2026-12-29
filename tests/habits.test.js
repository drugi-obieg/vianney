import { test } from 'node:test';
import assert from 'node:assert/strict';
import { categoryOf, CATEGORIES } from '../extension/src/core/sitecategory.js';
import { buildTimeline, dayStart, dayTotals, habitsOf, leisureOf, sitesOf, videosOf, visitEnds } from '../extension/src/core/habits.js';
import { addWatch, expiredKeys, watchKey } from '../extension/src/core/watchlog.js';

const MIN = 60000;
const day = new Date(2026, 10, 25).getTime();                          // a Wednesday, local midnight
const at = (h, m = 0, d = 0) => new Date(2026, 10, 25 + d, h, m).getTime();
const visit = (t, category = 'other', more = {}) => ({ t, category, ...more });
const VID = 'aaaaaaaaaaa';

test('sites fall into categories by host, parent domain, name and hints', () => {
  const cases = { 'm.youtube.com': 'video', 'www.amazon.co.uk': 'shopping', 'old.reddit.com': 'social', 'en.wikipedia.org': 'work', 'mail.google.com': 'work', 'www.google.com': 'other', 'shop.example.com': 'shopping', 'x.com': 'social', 'netflix.com': 'video', 'max.com': 'video', 'phoenix.com': 'other', 'news.ycombinator.com': 'social', 'aws.amazon.com': 'work', localhost: 'work' };
  for (const [host, want] of Object.entries(cases)) assert.equal(categoryOf(host), want, host);
  assert.equal(categoryOf('www.some-abbey.org', (w) => /abbey/.test(w)), 'faith');
});

test('a visit lasts until the next one, and a long gap counts two minutes', () => {
  const v = [visit(at(9)), visit(at(9, 10)), visit(at(12), 'video', { id: VID }), visit(at(12, 25))];
  assert.deepEqual(visitEnds(v, at(20)).map((e, i) => (e - v[i].t) / MIN), [10, 2, 25, 2], 'a video may last longer than a page');
});

test('overlapping videos and pages are not counted twice', () => {
  const line = buildTimeline([visit(at(9), 'work'), visit(at(9, 5), 'work')], [{ id: VID, t0: at(9), t: at(9, 30), s: 1800 }], day, at(23));
  const h = habitsOf(line, day, at(23));
  assert.equal(h.total, 30);
  assert.equal(h.byCategory[CATEGORIES.indexOf('work')], 7);
  assert.equal(h.byCategory[CATEGORIES.indexOf('video')], 23);
  assert.equal(h.hours[9].reduce((a, b) => a + b), 30);
  assert.equal(h.longest, 30);
});

test('long days, late nights and long sittings are found', () => {
  const visits = [];
  for (let m = 0; m < 250; m += 5) visits.push(visit(at(9, m)));       // 9:00 to 13:07
  for (let m = 0; m < 60; m += 5) visits.push(visit(at(23, 30 + m)));   // 23:30 to 0:27, over midnight
  const line = buildTimeline(visits, [], day, at(12, 0, 1));
  const h = habitsOf(line, day, at(12, 0, 1));
  assert.deepEqual([h.overDays, h.lateNights, h.longest], [1, 1, 247], 'one night, although it touches two days');
  assert.deepEqual([...dayTotals(line).keys()], ['2026-11-25', '2026-11-26']);
  assert.equal(habitsOf(line, dayStart(at(12, 0, 1)), at(12, 0, 1)).total, 27);
});

test('a video counts by its recorded playback, otherwise by an estimate', () => {
  const visits = [visit(at(9), 'video', { id: VID, title: 'One' }), visit(at(9, 20), 'video', { id: 'bbbbbbbbbbb', title: 'Two' }), visit(at(9, 25))];
  const list = videosOf(visits, [{ id: VID, title: 'One', t0: at(9), t: at(9, 4), s: 240 }], day, at(23), at(23));
  assert.deepEqual(list.map((v) => [v.title, v.seconds, v.exact]), [['Two', 300, false], ['One', 240, true]]);
});

test('playback reports join into one entry per sitting, and old days are dropped', () => {
  let l = addWatch(undefined, { id: VID, title: 'One', seconds: 15 }, at(9));
  l = addWatch(l, { id: 'bbbbbbbbbbb', title: 'Two', seconds: 15 }, at(9) + 5000);
  l = addWatch(l, { id: VID, title: 'One', seconds: 15 }, at(9) + 15000);
  assert.deepEqual(l.map((e) => [e.id, e.s]), [[VID, 30], ['bbbbbbbbbbb', 15]], 'two tabs at once');
  assert.equal(addWatch(l, { id: VID, seconds: 15 }, at(10)).length, 3, 'a new entry after a pause');
  assert.equal(addWatch(l, { id: 'nonsense', seconds: 15 }, at(10)), null);
  assert.equal(addWatch([], { id: VID, seconds: 9999 }, at(10))[0].s, 60);
  const old = watchKey(dayStart(at(9), 92));
  assert.deepEqual(expiredKeys(['settings', old, watchKey(at(9))], at(9)), [old]);
});

test('the most used websites are ranked by estimated time over the whole history, and YouTube counts recorded playback', () => {
  const visits = [{ t: 0, site: 'a.org' }, { t: 10 * MIN, site: 'youtube.com', id: 'x' }, { t: 12 * MIN, site: 'a.org' }, { t: 13 * MIN, site: 'b.org' }];
  const list = sitesOf(visits, [{ id: 'x', t0: 11 * MIN, t: 41 * MIN, s: 1800 }], 0, 100 * MIN);
  assert.deepEqual(list, [{ site: 'youtube.com', seconds: 1800, visits: 1 }, { site: 'a.org', seconds: 11 * 60, visits: 2 }, { site: 'b.org', seconds: 120, visits: 1 }]);
  assert.deepEqual(sitesOf(visits, [], 12 * MIN, 100 * MIN).map((s) => s.site), ['b.org', 'a.org'], 'only since the given time');
});

test('social media and videos by day: websites and videos ranked by time, newest day first', () => {
  const v = (t, site, category, more = {}) => ({ t, site, category, ...more });
  const visits = [
    v(at(9), 'reddit.com', 'social'), v(at(9, 12), 'x.com', 'social'), v(at(9, 15), 'work.example', 'work'), v(at(9, 20), 'youtube.com', 'video', { id: VID, title: 'One' }), v(at(9, 30), 'work.example', 'work'),
    v(at(10, 0, 1), 'x.com', 'social'), v(at(10, 5, 1), 'work.example', 'work'),
    v(at(10, 0, 3), 'work.example', 'work'),
  ];
  const watched = [{ id: 'bbbbbbbbbbb', title: 'Two', t0: at(20), t: at(20, 40), s: 2400 }];
  const { sites, days } = leisureOf(visits, watched, day, at(23, 0, 3), at(23, 0, 3));
  assert.deepEqual(days.map((d) => [new Date(d.start).getDate(), d.seconds / 60]), [[26, 5], [25, 55]], 'the day with work only is left out');
  assert.deepEqual(days[1].sites.map((s) => [s.site, s.category, s.seconds / 60, s.exact]), [['youtube.com', 'video', 40, true], ['reddit.com', 'social', 12, false], ['x.com', 'social', 3, false]], 'the recorded playback of YouTube is longer than the estimate');
  assert.deepEqual(days[1].videos().map((x) => [x.title, x.seconds / 60, x.exact]), [['Two', 40, true], ['One', 10, false]]);
  assert.deepEqual(days[0].videos(), []);
  assert.deepEqual(sites.map((s) => [s.site, s.seconds / 60]), [['youtube.com', 40], ['reddit.com', 12], ['x.com', 8]]);
  assert.deepEqual(leisureOf(visits, watched, dayStart(at(0, 0, 1)), at(23, 0, 3), at(23, 0, 3)).sites.map((s) => s.site), ['x.com'], 'only since the given time');
});
