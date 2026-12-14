import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { parseRules } from '../extension/src/core/rules.js';
import { parseLexicon } from '../extension/src/core/lexicon.js';
import { Engine } from '../extension/src/core/engine.js';
import { parseJson3, buildSpans, findActive, slackFor, SLACK } from '../extension/src/core/captions.js';
import { DEFAULT_SETTINGS } from '../extension/src/shared/config.js';

// The whole way from a caption file to the seconds that are muted, with the shipped rules and word lists and the shipped padding.
// What people write in captions: auto-captions give "[ __ ]" and a time for every word; captions made by people give a line and its time, and
// the words in it are placed by their letters.
const ROOT = new URL('../extension/', import.meta.url);
const { rules } = parseRules(['vianney.en.rules', 'vianney.media.en.rules'].map((f) => readFileSync(new URL(`rules/${f}`, ROOT), 'utf8')).join('\n\n'));
const lexicons = {};
for (const f of readdirSync(new URL('lexicon/', ROOT))) lexicons[f.replace(/\.txt$/, '')] = parseLexicon(readFileSync(new URL(`lexicon/${f}`, ROOT), 'utf8'), f);
const { mutePre: PRE, mutePost: POST } = DEFAULT_SETTINGS.subtitles;

async function spansFor(json3, settings = {}) {
  const engine = new Engine({ rules, lexicons, settings, backend: null });
  const { tokens } = parseJson3(json3);
  const decisions = await engine.evaluateSubtitles(tokens);
  return { decisions, spans: buildSpans(decisions, { pre: PRE, post: POST }) };
}

const line = (start, seconds, text) => ({ tStartMs: start * 1000, dDurationMs: seconds * 1000, segs: [{ utf8: text }] });

test('captions made by people: every way of writing the word is muted, and the mute covers a word that sits early or late in the line', async () => {
  const written = ['What the f*** is going on', 'What the f**k is going on', 'What the f*ck is going on', 'What the f#ck is going on', 'What the f@#$ is going on',
    'What the f--k is going on', 'What the f___ is going on', 'What the [expletive] is going on', 'What the @#$%! is going on', 'What the fuck is going on',
    "What the f***ing hell is going on", 'This is bulls*** and you know it', 'You absolute a**hole, go on', 'Oh sh*t, here we go', 'He is a b*tch, go on'];
  for (const text of written) {
    const { decisions, spans } = await spansFor({ events: [line(10, 3, text)] });
    assert.ok(decisions.length >= 1, `${text}: nothing was flagged`);
    assert.ok(decisions.every((d) => d.action === 'mute-word'), text);
    assert.equal(spans.length, 1, text);
    const where = text.split(' ');
    // the real word could be spoken anywhere in the line; the estimate from the letters is the middle of where it may be
    const bad = decisions[0];
    assert.ok(bad.slack >= SLACK.min && bad.slack <= SLACK.max, `${text}: the time is a guess, so the mute is widened (slack ${bad.slack})`);
    assert.ok(findActive(spans, bad.start + 0.05), `${text}: the estimated word is muted`);
    assert.ok(findActive(spans, bad.start - bad.slack + 0.02), `${text}: and a word that comes a little earlier`);
    assert.ok(findActive(spans, bad.end + bad.slack - 0.02), `${text}: and a little later`);
    assert.ok(spans[0].end - spans[0].start < 2.6, `${text}: but not the whole line (${where.length} words, ${(spans[0].end - spans[0].start).toFixed(2)} s muted of 3)`);
  }
});

test('auto-captions: the bleeped word is muted at its own time, with the padding of the settings and nothing more', async () => {
  const json = {
    events: [
      { tStartMs: 1000, dDurationMs: 4000, segs: [{ utf8: 'what' }, { utf8: ' the', tOffsetMs: 300 }, { utf8: ' [ __ ]', tOffsetMs: 700 }, { utf8: ' is', tOffsetMs: 1200 }, { utf8: ' that', tOffsetMs: 1500 }] },
    ],
  };
  const { decisions, spans } = await spansFor(json);
  assert.equal(decisions.length, 1);
  assert.equal(decisions[0].slack, 0, 'the word has its own time');
  assert.equal(spans.length, 1);
  assert.ok(Math.abs(spans[0].start - (1.7 - PRE)) < 1e-9 && Math.abs(spans[0].end - (2.2 + POST)) < 1e-9, JSON.stringify(spans));
  assert.equal(findActive(spans, 1.4), null, 'the word before is not muted');
  assert.ok(findActive(spans, 1.9));
  assert.equal(findActive(spans, 2.5), null, 'nor the word after');
});

test('auto-captions with masked spellings are muted too', async () => {
  for (const word of [' f***', ' sh*t', ' f#cking', ' bulls***']) {
    const json = { events: [{ tStartMs: 0, dDurationMs: 3000, segs: [{ utf8: 'oh' }, { utf8: word, tOffsetMs: 500 }, { utf8: ' no', tOffsetMs: 1100 }] }] };
    const { spans } = await spansFor(json);
    assert.equal(spans.length, 1, word);
    assert.ok(findActive(spans, 0.8), word);
    assert.equal(findActive(spans, 0.2), null, word);
  }
});

test('a caption that says [bleep] is not muted: the sound is already bleeped', async () => {
  const { decisions } = await spansFor({ events: [line(5, 3, 'What the [bleep] is going on'), line(9, 2, '(bleep) off')] });
  assert.deepEqual(decisions, []);
});

test('plain speech and symbols in captions are left alone', async () => {
  const text = ['Well-known R&B at 50% off, $5 only', 'Wow! Really? Yes... fine.', 'He said: "damn!"', 'The pass*word is wrong', 'Rock-n-roll, 24/7'];
  const { decisions } = await spansFor({ events: text.map((t, i) => line(i * 4, 3, t)) });
  assert.deepEqual(decisions, [], 'and a mild word ("damn") stays below the default threshold');
});

test('the slack is a share of the line between a floor and a ceiling', () => {
  assert.equal(slackFor(0.5), SLACK.min);
  assert.equal(slackFor(100), SLACK.max);
  assert.ok(Math.abs(slackFor(3) - 0.45) < 1e-9);
});

test('words with their own time carry no slack; a line without word times gives every word the slack of the line', () => {
  const { tokens } = parseJson3({ events: [line(0, 4, 'one two three four'), { tStartMs: 10000, dDurationMs: 4000, segs: [{ utf8: 'a' }, { utf8: ' b', tOffsetMs: 500 }, { utf8: ' c', tOffsetMs: 1000 }] }] });
  const byText = Object.fromEntries(tokens.map((t) => [t.t, t.slack]));
  assert.ok(['one', 'two', 'three', 'four'].every((w) => byText[w] === slackFor(4)), JSON.stringify(byText));
  assert.deepEqual([byText.a, byText.b, byText.c], [0, 0, 0]);
});
