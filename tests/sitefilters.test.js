import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { addPart, covers, filtersFor, hostsOff, parseFilters, partLine, removeLine, setHost } from '../extension/src/core/sitefilters.js';

const BUILT_IN = readFileSync(new URL('../extension/rules/websites.txt', import.meta.url), 'utf8');

test('the lines of a list: comments, websites that are off, parts to check, to hide and to leave alone', () => {
  const { entries, errors } = parseFilters(['! a comment', '[Adblock Plus 2.0]', '', '@@||Example.com^', '@@||b.org^$document', 'www.a.com,~shop.a.com#?#.post > a', '##.everywhere', 'c.net#@#h2'].join('\n'));
  assert.deepEqual(errors, []);
  assert.deepEqual(entries.map((e) => [e.kind, e.domains.map((d) => (d.not ? '~' : '') + d.host).join(), e.selector]), [
    ['off', 'example.com', undefined], ['off', 'b.org', undefined], ['check', 'a.com,~shop.a.com', '.post > a'], ['hide', '', '.everywhere'], ['skip', 'c.net', 'h2'],
  ]);
  const bad = parseFilters('||ads.example^\nexample.com\na.com##+js(set, x, 1)\n<b>#?#x\na.com#?#');
  assert.deepEqual(bad.errors.map((e) => e.line), [1, 2, 3, 4, 5], 'what this extension cannot do is reported, not ignored');
  assert.deepEqual(bad.entries, []);
});

test('a name covers its subdomains; "google.*" covers every ending', () => {
  for (const [listed, host, yes] of [['reddit.com', 'reddit.com', true], ['reddit.com', 'old.reddit.com', true], ['reddit.com', 'notreddit.com', false], ['google.*', 'google.com', true], ['google.*', 'google.co.uk', true],
    ['google.*', 'news.google.de', true], ['google.*', 'google.evil.example.com', false], ['google.*', 'mygoogle.com', false]]) assert.equal(covers(listed, host), yes, `${listed} ${host}`);
});

test('what applies to a host; a line that leaves parts alone cancels the built-in one', () => {
  const list = 'a.com,~shop.a.com#?#.post\n#?#.status\na.com##.ad';
  assert.deepEqual(filtersFor([list], 'news.a.com'), { off: false, check: ['.post', '.status'], hide: ['.ad'], skip: [], named: true });
  assert.deepEqual(filtersFor([list], 'shop.a.com').check, ['.status']);
  assert.equal(filtersFor([list], 'b.org').named, false, 'only a line for all websites');
  assert.deepEqual(filtersFor([list, 'a.com#@#.post'], 'a.com').check, ['.status']);
  assert.equal(filtersFor(['', '@@||a.com^'], 'x.a.com').off, true);
});

test('switching a website off and on; parts chosen in a page', () => {
  assert.equal(setHost('', 'www.A.com', false), '@@||a.com^');
  assert.equal(setHost('! mine\n', 'a.com', false), '! mine\n@@||a.com^');
  assert.equal(setHost('@@||a.com^', 'x.a.com', false), '@@||a.com^', 'covered already');
  assert.equal(setHost('! mine\n@@||a.com^\n@@||b.org^', 'x.a.com', true), '! mine\n@@||b.org^');
  assert.deepEqual(hostsOff('@@||a.com^\na.com##.x\n@@||b.org^'), ['a.com', 'b.org']);
  const one = addPart('! mine', 'www.a.com', 'check', 'li.post');
  assert.equal(one, '! mine\na.com#?#li.post');
  assert.equal(addPart(one, 'a.com', 'check', 'li.post'), one, 'not twice');
  assert.equal(removeLine(one, partLine('a.com', 'check', 'li.post')), '! mine');
});

test('the built-in list can be read and names the websites it is meant for', () => {
  assert.deepEqual(parseFilters(BUILT_IN).errors, []);
  for (const host of ['news.ycombinator.com', 'reddit.com', 'old.reddit.com', 'x.com', 'discord.com', 'google.com', 'google.de', 'search.brave.com', 'bsky.app', 'threads.com', 'facebook.com', 'instagram.com', 'linkedin.com', 'duckduckgo.com', 'bing.com']) {
    const f = filtersFor([BUILT_IN], host);
    assert.ok(f.named && f.check.length, host);
    assert.equal(f.off, false, host);
  }
  assert.equal(filtersFor([BUILT_IN], 'example.com').named, false);
});
