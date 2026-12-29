import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EXCLUDED, hostOf, scriptsFor, setSite, siteOf, siteOn, siteRules, websiteOf } from '../extension/src/core/sites.js';
import { mergeSettings } from '../extension/src/shared/config.js';
import { parseRules } from '../extension/src/core/rules.js';
import { bundle, OUT } from '../tools/make-site-bundle.mjs';

const read = (path) => readFileSync(new URL(`../extension/${path}`, import.meta.url), 'utf8');
const manifest = JSON.parse(read('manifest.json'));
const on = (sites = {}) => mergeSettings({ sites: { enabled: true, ...sites } });

test('content/site.bundle.js is what the tool makes of the current sources', () => {
  assert.equal(readFileSync(OUT, 'utf8'), bundle(), 'run: node tools/make-site-bundle.mjs');
  assert.doesNotMatch(bundle(), /^\s*(?:import|export)\b/m, 'a classic script');
});

test('no website can find out that the extension is installed: no file is open to all of them', () => {
  for (const r of manifest.web_accessible_resources) for (const m of r.matches) assert.match(m, /youtube\.com|vianney\.cc/);
  assert.deepEqual(manifest.optional_host_permissions, ['http://*/*', 'https://*/*'], 'access to other websites is asked for, not taken');
  assert.equal('host_permissions' in manifest, false);
});

test('host names: address or name, lower case, without www; nonsense gives nothing', () => {
  assert.equal(hostOf('https://www.Example.com/a?b'), 'example.com');
  assert.equal(hostOf('news.example.org'), 'news.example.org');
  for (const bad of ['', 'chrome://settings', 'file:///x', 'a b', null]) assert.equal(hostOf(bad), '', String(bad));
});

test('the website a host belongs to', () => {
  for (const [host, site] of [['en.wikipedia.org', 'wikipedia.org'], ['news.bbc.co.uk', 'bbc.co.uk'], ['bbc.co.uk', 'bbc.co.uk'], ['www.folha.uol.com.br', 'uol.com.br'], ['heise.de', 'heise.de'], ['m.heise.de', 'heise.de'], ['127.0.0.1', '127.0.0.1'], ['localhost', 'localhost'], ['old.reddit.com', 'reddit.com']]) assert.equal(siteOf(host), site, host);
});

test('off until switched on; a website that is switched off takes its subdomains with it', () => {
  assert.equal(siteOn(mergeSettings({}), 'example.com'), false);
  assert.equal(siteOn(on(), 'example.com'), true);
  assert.equal(siteOn({ ...on(), enabled: false }, 'example.com'), false, 'the main switch');
  const s = on({ filters: '@@||example.com^' });
  assert.equal(siteOn(s, 'news.example.com'), false);
  assert.equal(siteOn(s, 'notexample.com'), true);
  assert.equal(setSite({ filters: '@@||b.org^' }, 'https://www.a.org/x', false).filters, '@@||b.org^\n@@||a.org^');
  assert.equal(setSite({ filters: '@@||a.org^\n@@||b.org^' }, 'news.a.org', true).filters, '@@||b.org^', 'switching a subdomain on lifts what covers it');
  assert.equal(on({ off: ['old.example', 'b.org'] }).sites.filters, '@@||old.example^\n@@||b.org^', 'the list of version 0.8.0 is taken over');
  assert.equal('off' in on({ off: [] }).sites, false);
});

test('the scripts to register: none when off, never on YouTube, not on websites that are switched off', () => {
  assert.deepEqual(scriptsFor(mergeSettings({})), []);
  const scripts = scriptsFor(on({ filters: '@@||example.com^' }));
  assert.deepEqual(scripts.map((s) => s.id), ['sites', 'sites-ahead', 'embedded', 'embedded-ahead']);
  for (const s of scripts) {
    if (s.id.startsWith('embedded')) assert.deepEqual(s.matches, ['https://www.youtube.com/embed/*'], 'a YouTube video in another website');
    else for (const x of [...EXCLUDED, '*://example.com/*', '*://*.example.com/*']) assert.ok(s.excludeMatches.includes(x), x);
    for (const f of [...s.js, ...(s.css || [])]) assert.ok(read(f).length, f);
  }
  assert.deepEqual(scriptsFor(on({ videos: false })).map((s) => s.id), ['sites', 'embedded']);
});

test('a row of the activity log names the website it is about; rows about YouTube name none', () => {
  assert.equal(websiteOf({ surface: 'site', id: 'site:1', channel: 'www.example.com' }), 'example.com');
  assert.equal(websiteOf({ surface: 'video', id: 'news.example.com/a', channel: 'news.example.com' }), 'news.example.com');
  assert.equal(websiteOf({ surface: 'video', id: 'dQw4w9WgXcQ', channel: 'A channel' }), '');
  assert.equal(websiteOf({ surface: 'feed-card', id: '', channel: 'A channel' }), '');
});

test('only rules that hold everywhere apply: speech, purity, pictures and mockery of the faith', () => {
  const rules = siteRules(parseRules(`${read('rules/vianney.en.rules')}\n\n${read('rules/vianney.media.en.rules')}`).rules).map((r) => r.id);
  for (const id of ['blasphemy', 'lords_name', 'coarse_words', 'impure_sights', 'nsfw_pictures', 'mockery_of_faith']) assert.ok(rules.includes(id), id);
  for (const id of ['gambling']) assert.ok(!rules.includes(id), id);
});
