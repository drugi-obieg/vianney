import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { parseRules } from '../extension/src/core/rules.js';

const SAMPLE = `
pack: test
version: 1
language: en
note: draft

rule lords_name        # comment after the id
  title: Taking the Lord's name in vain
  source: Sur le deuxieme Commandement
  where: subtitles, watch-meta
  lexicon: strong, bare
  ask noul: Is the name of God used as an exclamation, and not in prayer?
  flag at: 0.60   # default sensitivity
  action: subtitles=mute-word, watch-meta=warn-overlay
  enabled: true

rule gossip
  where: feed-card, subtitles
  ask score: How much of this talks about private faults of a named person?
    levels: none, mild, heavy
  flag at: heavy
  action: hide
`;

test('parses packs, rules, defaults and per-surface actions', () => {
  const { pack, rules, errors } = parseRules(SAMPLE);
  assert.deepEqual(errors, []);
  assert.equal(pack.id, 'test');
  assert.equal(rules.length, 2);
  const [a, b] = rules;
  assert.deepEqual(a.where, ['subtitles', 'watch-meta']);
  assert.deepEqual(a.lexicon, ['strong', 'bare']);
  assert.equal(a.gate, 'lexicon'); // default: lexicon listed
  assert.equal(a.flagAt, 0.6);
  assert.deepEqual(a.action, { subtitles: 'mute-word', 'watch-meta': 'warn-overlay' });
  assert.equal(b.gate, 'always'); // default: no lexicon
  assert.equal(b.flagAt, 1); // level "heavy" is the top of three levels
  assert.deepEqual(b.levels, ['none', 'mild', 'heavy']);
  // a bare action applies where valid and falls back to the surface default elsewhere
  assert.deepEqual(b.action, { 'feed-card': 'hide', subtitles: 'mute-word' });
});

test('score levels map to thresholds', () => {
  const { rules } = parseRules(SAMPLE.replace('flag at: heavy', 'flag at: mild'));
  assert.equal(rules[1].flagAt, 0.5);
});

test('reports errors with line numbers', () => {
  const bad = parseRules('rule Bad-Id\n\nrule a\n  where: nowhere\n  flag at: 3\n  frobnicate: x\n');
  const msgs = bad.errors.map((e) => e.message).join(' | ');
  assert.match(msgs, /lowercase letters/);
  assert.match(msgs, /unknown surface "nowhere"/);
  assert.match(msgs, /needs a lexicon, an "ask"/);
  assert.match(msgs, /unknown key "frobnicate"/);
  assert.match(msgs, /between 0 and 1/);
  assert.ok(bad.errors.every((e) => Number.isInteger(e.line) && e.line > 0));
});

test('rejects an action that is not valid for its surface', () => {
  const r = parseRules('rule a\n  where: feed-card\n  lexicon: x\n  action: feed-card=mute-word\n');
  assert.match(r.errors.map((e) => e.message).join(), /not valid for feed-card/);
});

test('duplicate ids and missing levels are errors', () => {
  const r = parseRules('rule a\n  where: feed-card\n  lexicon: x\nrule a\n  where: feed-card\n  ask score: q\n');
  const msgs = r.errors.map((e) => e.message).join(' | ');
  assert.match(msgs, /duplicate rule id/);
  assert.match(msgs, /needs "levels"/);
});

const ROOT = new URL('../extension/', import.meta.url);

test('the shipped rule pack parses cleanly and only references lexicons that exist', () => {
  const dir = new URL('rules/', ROOT);
  const files = readdirSync(dir).filter((f) => f.endsWith('.rules'));
  assert.ok(files.length >= 1, 'no .rules file shipped');
  let total = 0;
  for (const f of files) {
    const { rules, errors } = parseRules(readFileSync(new URL(f, dir), 'utf8'));
    assert.deepEqual(errors, [], `${f}: ${JSON.stringify(errors)}`);
    assert.ok(rules.length >= 1, `${f}: no rules`);
    total += rules.length;
    for (const r of rules) {
      for (const name of r.lexicon) {
        assert.ok(existsSync(new URL(`lexicon/${name}.txt`, ROOT)), `${f}: rule ${r.id} references missing lexicon ${name}`);
      }
    }
  }
  assert.ok(total >= 4, 'expected a real pack');
});

test('the shipped files join into one pack: no errors, unique ids, and the picture rules are all there', () => {
  const dir = new URL('rules/', ROOT);
  const text = ['vianney.en.rules', 'vianney.media.en.rules'].map((f) => readFileSync(new URL(f, dir), 'utf8')).join('\n\n');
  const { rules, errors } = parseRules(text);
  assert.deepEqual(errors, []);
  assert.equal(new Set(rules.map((r) => r.id)).size, rules.length);
  assert.equal(rules.length, 51, '49 text rules and the 2 picture rules');
  const media = rules.filter((r) => r.where.some((w) => w === 'thumbnail'));
  assert.deepEqual(media.map((r) => r.id), ['nsfw_pictures', 'gore_pictures']);
  assert.ok(media.every((r) => !r.lexicon.length && !r.asks.length), 'a picture model answers no questions, and word lists are for text');
  // a picture rule names the category of the classifier that answers it
  assert.deepEqual(media.map((r) => [r.id, r.classifier]), [['nsfw_pictures', 'nsfw'], ['gore_pictures', 'gore']]);
  // every picture rule must say where its authority is
  assert.ok(media.every((r) => r.source));
  assert.equal(rules.some((r) => r.where.includes('audio')), false, 'there is no sound check any more');
});

// ---------------------------------------------------------------- pictures (experimental surface)
test('"blackout" is a thumbnail action, and only a thumbnail action', () => {
  const ok = parseRules('rule a\n  where: thumbnail\n  classifier: nsfw\n  action: thumbnail=blackout\n');
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.rules[0].action.thumbnail, 'blackout');
  const bad = parseRules('rule a\n  where: feed-card\n  lexicon: x\n  action: feed-card=blackout\n');
  assert.ok(bad.errors.some((e) => /not valid for feed-card/.test(e.message)));
});

test('a thumbnail rule gets the default action "blur" when it names none, and takes the media actions', () => {
  const { rules, errors } = parseRules('rule a\n  where: thumbnail\n  classifier: nsfw\n  flag at: 0.30\nrule b\n  where: thumbnail\n  classifier: gore\n  action: hide\n');
  assert.deepEqual(errors, []);
  assert.deepEqual(rules[0].where, ['thumbnail']);
  assert.equal(rules[0].action.thumbnail, 'blur');
  assert.equal(rules[0].flagAt, 0.3);
  assert.equal(rules[1].action.thumbnail, 'hide', 'a bare action applies where valid');
});

test('a picture rule needs a classifier, must not mix with text surfaces, and takes no word list and no question', () => {
  const msgs = (text) => parseRules(text).errors.map((e) => e.message).join(' | ');
  assert.match(msgs('rule a\n  where: thumbnail\n  lexicon: x\n'), /needs a "classifier" line/);
  assert.match(msgs('rule a\n  where: thumbnail\n  lexicon: x\n  classifier: nsfw\n'), /word lists only work on text/);
  assert.match(msgs('rule a\n  where: thumbnail, feed-card\n  classifier: nsfw\n'), /both text and pictures/);
  assert.match(msgs('rule a\n  where: thumbnail\n  ask noul: q\n'), /needs a "classifier" line/);
  assert.match(msgs('rule a\n  where: thumbnail\n  classifier: nsfw\n  ask noul: q\n'), /answers no questions/);
  assert.match(msgs('rule a\n  where: thumbnail\n  classifier: nsfw\n  action: thumbnail=mute-word\n'), /not valid for thumbnail/);
});

test('a thumbnail rule names a picture classifier category, and nothing else may', () => {
  const ok = parseRules('rule a\n  where: thumbnail\n  classifier: nsfw\n  flag at: 0.5\n  action: thumbnail=blackout\n');
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.rules[0].classifier, 'nsfw');
  assert.deepEqual(ok.rules[0].asks, []);
  const msgs = (text) => parseRules(text).errors.map((e) => e.message).join(' | ');
  assert.match(msgs('rule a\n  where: thumbnail\n  classifier: violence\n'), /"classifier" must be one of nsfw, gore/);
  assert.match(msgs('rule a\n  where: feed-card\n  lexicon: x\n  classifier: nsfw\n'), /only looks at thumbnails/);
  assert.match(msgs('rule a\n  where: thumbnail\n'), /needs a lexicon, an "ask" question or a "classifier"/);
});

test('what the rules of an earlier version had that is gone is reported, not understood: the sound surface, its actions, and "refusal"', () => {
  const msgs = (text) => parseRules(text).errors.map((e) => e.message).join(' | ');
  assert.match(msgs('rule a\n  where: audio\n  ask noul: q\n'), /unknown surface "audio"/);
  assert.match(msgs('rule a\n  where: thumbnail\n  classifier: nsfw\n  refusal: flag\n'), /unknown key "refusal"/);
  assert.match(msgs('rule a\n  where: subtitles\n  lexicon: x\n  action: mute-next\n'), /unknown action "mute-next"/);
});
