import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { parseRules } from '../extension/src/core/rules.js';
import { parseLexicon } from '../extension/src/core/lexicon.js';
import { Engine } from '../extension/src/core/engine.js';
import { addressWords, gradeOf, judgePage, pageFrom, pagesFrom, summarize, MIN_PAGES } from '../extension/src/core/history.js';

// The browsing-history report, run with the shipped rules and word lists.
const ROOT = new URL('../extension/', import.meta.url);
const read = (p) => readFileSync(new URL(p, ROOT), 'utf8');
const { rules } = parseRules(read('rules/vianney.en.rules'));
const lexicons = {};
for (const f of readdirSync(new URL('lexicon/', ROOT))) lexicons[f.replace(/\.txt$/, '')] = parseLexicon(read(`lexicon/${f}`), f);
const engine = (settings = {}) => new Engine({ rules, lexicons, settings });
const judge = (url, title = '', { settings, lists } = {}) => judgePage(engine(settings), pageFrom({ url, title }), lists);
const ids = (verdict) => (verdict ? verdict.rules.map((r) => r.id) : []);

test('a page is flagged by its title, or by its address alone', () => {
  const byTitle = judge('https://news.example/a/1', 'Online gambling is booming');
  assert.deepEqual(byTitle.rules.map((r) => [r.id, r.where]), [['gambling', 'title']]);
  const byAddress = judge('https://news.example/online-gambling-guide');
  assert.deepEqual(byAddress.rules.map((r) => [r.id, r.where]), [['gambling', 'address']]);
  assert.deepEqual(ids(judge('https://www.google.com/search?q=online+gambling&sca_esv=1')), ['gambling'], 'a search counts by its words');
  assert.equal(judge('https://weather.example/today', 'Weather today'), null);
});

test('the user\'s switches and sensitivity apply', () => {
  const at = ['https://news.example/a/1', 'Online gambling is booming'];
  assert.equal(judge(...at, { settings: { ruleEnabled: { gambling: false } } }), null);
  assert.equal(judge(...at, { settings: { sensitivity: { gambling: 1 } } }), null);
});

test('a Catholic site is spared where the rule spares Catholic channels', () => {
  const title = 'Inside a Masonic lodge';
  assert.deepEqual(ids(judge('https://blog.example/x', title)), ['freemasonry']);
  assert.equal(judge('https://www.catholic.com/x', title), null, 'by its host');
  assert.equal(judge('https://blog.example/x', `${title} | Catholic Answers`), null, 'by the name in the title');
});

test('identifiers and unrelated parameters are not read as words', () => {
  const words = (u) => addressWords(new URL(u));
  assert.equal(words('https://docs.example/1aBcd-Ass_9xQ/edit'), 'edit');
  assert.equal(words('https://blog.example/my-long-post-3f2a9b1c'), 'my long post');
  assert.equal(words('https://x.example/The-10-Best-Books.html'), 'The 10 Best Books');
  assert.equal(words('https://x.example/a?utm_source=casino&q=https%3A%2F%2Fcasino.example'), 'a');
  assert.doesNotThrow(() => words('https://x.example/%E0%A4%A'), 'a broken escape');
});

test('only web pages count, each once with its latest visit', () => {
  for (const url of ['chrome://settings/', 'file:///tmp/a.html', 'about:blank', 'nonsense']) assert.equal(pageFrom({ url }), null, url);
  const pages = pagesFrom([
    { url: 'https://a.example/x?s=1', title: 'X', lastVisitTime: 1 },
    { url: 'https://a.example/x?s=2#top', title: '(2) X', lastVisitTime: 5 },
    { url: 'https://a.example/y', title: 'Y', lastVisitTime: 3 },
    { url: 'https://www.youtube.com/watch?v=aaaaaaaaaaa', title: 'YouTube', lastVisitTime: 2 },
    { url: 'https://www.youtube.com/watch?v=bbbbbbbbbbb', title: 'YouTube', lastVisitTime: 2 },
  ]);
  assert.deepEqual(pages.map((p) => [p.host, p.title, p.t]), [['a.example', 'X', 5], ['a.example', 'Y', 3], ['youtube.com', '', 2], ['youtube.com', '', 2]]);
});

test('the allow and block lists win for YouTube videos', () => {
  const url = 'https://www.youtube.com/watch?v=aaaaaaaaaaa';
  assert.equal(judge(url, 'Online gambling - YouTube', { lists: { allowVideos: ['aaaaaaaaaaa'] } }), null);
  assert.deepEqual(judge(url, 'A walk - YouTube', { lists: { denyVideos: ['aaaaaaaaaaa'] } }), { list: true, rules: [] });
});

test('the grade follows the share of flagged pages, and few pages give none', () => {
  assert.deepEqual([0, 9, 10, 30, 60, 120, 250, 1000].map((n) => gradeOf(n, 1000)), ['A', 'A', 'B', 'C', 'D', 'E', 'F', 'F']);
  assert.equal(gradeOf(0, MIN_PAGES - 1), null);
  assert.equal(gradeOf(0, 0), null);
});

test('the summary counts rules and sites, most first', () => {
  const page = (host, ...r) => ({ host, verdict: { list: false, rules: r.map((id) => ({ id })) } });
  const s = summarize([page('a', 'x', 'y'), page('b', 'y'), page('b', 'y')], 100);
  assert.deepEqual([s.flagged, s.total, s.share, s.grade], [3, 100, 0.03, 'C']);
  assert.deepEqual(s.rules, [{ id: 'y', n: 3 }, { id: 'x', n: 1 }]);
  assert.deepEqual(s.sites, [{ id: 'b', n: 2 }, { id: 'a', n: 1 }]);
});

test('the history permission is optional, and the report page is not open to websites', () => {
  const m = JSON.parse(read('manifest.json'));
  assert.deepEqual(m.optional_permissions, ['history']);
  assert.ok(!m.permissions.includes('history'));
  assert.ok(!m.web_accessible_resources.some((r) => r.resources.some((p) => p.includes('history'))));
});
