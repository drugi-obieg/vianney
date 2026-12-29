import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { categoryOf, CATEGORIES } from '../extension/src/core/sitecategory.js';
import { buildTimeline, dayStart, dayTotals, habitsOf, sitesOf, videosOf, visitEnds } from '../extension/src/core/habits.js';
import { addWatch, expiredKeys, watchKey } from '../extension/src/core/watchlog.js';
import { readHistoryFile } from '../extension/src/core/historyfile.js';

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
  assert.equal((visitEnds([visit(at(9), 'other', { length: 3 * MIN }), visit(at(9, 10))], at(9, 10))[0] - at(9)) / MIN, 3, 'a page closed earlier ends earlier');
  assert.equal((visitEnds([visit(at(9), 'other', { length: 600 * MIN })], at(20))[0] - at(9)) / MIN, 2, 'an open tab is no proof of presence');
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

const sqlite = (() => { try { execFileSync('python3', ['-c', 'import sqlite3']); return true; } catch (e) { return false; } })();
test('the History file of a Chromium browser is read with lengths, and other files are refused', { skip: !sqlite && 'needs python3 with sqlite3' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'vianney-history-'));
  try {
    const file = join(dir, 'History');
    // Small pages make a deep b-tree, and long addresses need overflow pages.
    execFileSync('python3', ['-c', `
import sqlite3, sys
c = sqlite3.connect(sys.argv[1]); c.execute('PRAGMA page_size=1024')
c.execute('CREATE TABLE urls(id INTEGER PRIMARY KEY AUTOINCREMENT,url LONGVARCHAR,title LONGVARCHAR,visit_count INTEGER DEFAULT 0 NOT NULL,typed_count INTEGER DEFAULT 0 NOT NULL,last_visit_time INTEGER NOT NULL,hidden INTEGER DEFAULT 0 NOT NULL)')
c.execute('CREATE TABLE visits(id INTEGER PRIMARY KEY AUTOINCREMENT,url INTEGER NOT NULL,visit_time INTEGER NOT NULL,from_visit INTEGER,transition INTEGER DEFAULT 0 NOT NULL,segment_id INTEGER,visit_duration INTEGER DEFAULT 0 NOT NULL)')
end = 0x30000000
for i in range(1, 3001):
    c.execute('INSERT INTO urls VALUES(?,?,?,1,0,0,?)', (i, 'https://a.example/' + str(i) + ('x' * 5000 if i % 500 == 0 else ''), 'Seite ü ' + str(i), 0))
    c.execute('INSERT INTO visits VALUES(?,?,?,0,?,0,?)', (i, i, 13400000000000000 + i * 1000000, end, i * 1000000))
c.execute('INSERT INTO visits VALUES(9001,1,13400000000000000,0,?,0,5)', (end | 8,))   # a reload
c.execute('INSERT INTO visits VALUES(9002,1,13400000000000000,0,1,0,5)')               # a redirect
c.commit()`, file]);
    const bytes = readFileSync(file);
    const visits = readHistoryFile(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
    assert.equal(visits.length, 3000);
    const v = visits.find((x) => x.title === 'Seite ü 500');
    assert.equal(v.url.length, 'https://a.example/500'.length + 5000);
    assert.equal(v.length, 500000);
    assert.ok(Math.abs(v.t - (13400000500000000 / 1000 - 11644473600000)) < 1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
  assert.throws(() => readHistoryFile(new ArrayBuffer(4096)), /not an SQLite file/);
});

test('the most used websites are ranked by estimated time over the whole history, and YouTube counts recorded playback', () => {
  const visits = [{ t: 0, site: 'a.org' }, { t: 10 * MIN, site: 'youtube.com', id: 'x' }, { t: 12 * MIN, site: 'a.org' }, { t: 13 * MIN, site: 'b.org' }];
  const list = sitesOf(visits, [{ id: 'x', t0: 11 * MIN, t: 41 * MIN, s: 1800 }], 0, 100 * MIN);
  assert.deepEqual(list, [{ site: 'youtube.com', seconds: 1800, visits: 1 }, { site: 'a.org', seconds: 11 * 60, visits: 2 }, { site: 'b.org', seconds: 120, visits: 1 }]);
  assert.deepEqual(sitesOf(visits, [], 12 * MIN, 100 * MIN).map((s) => s.site), ['b.org', 'a.org'], 'only since the given time');
});
