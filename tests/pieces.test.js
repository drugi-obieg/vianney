import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { lookOf, questionsOf, strongest } from '../extension/src/core/pieces.js';
import { Engine } from '../extension/src/core/engine.js';
import { parseRules, splitLine } from '../extension/src/core/rules.js';
import { parseLexicon } from '../extension/src/core/lexicon.js';
import { candidates, madeUp } from '../extension/src/core/pickselector.js';

const read = (p) => readFileSync(new URL(`../extension/${p}`, import.meta.url), 'utf8');
const { rules } = parseRules(read('rules/vianney.en.rules'));
const lexicons = Object.fromEntries([...new Set(rules.flatMap((r) => [...r.lexicon, r.spareChannel, r.spareWords].filter(Boolean)))].map((n) => [n, parseLexicon(read(`lexicon/${n}.txt`), n)]));
const engine = new Engine({ rules, lexicons, settings: {} });
const judge = (piece) => strongest(questionsOf({ title: '', body: '', name: '', ...piece }).map((q) => lookOf(engine, q, engine.evaluateQuick(q.item, q.surface))));
const example = (id) => splitLine(rules.find((r) => r.id === id).examples[0]).title;
const long = 'A quiet paragraph about the garden behind the house and the weather of last week. '.repeat(5);

test('a title is judged like the title of a video, a text like a comment', () => {
  assert.deepEqual(questionsOf({ title: 'How to repair an old pocket watch', body: 'by someone, 3 hours ago', name: 'watches' }).map((q) => [q.surface, q.item.title || q.item.text]), [['feed-card', 'How to repair an old pocket watch'], ['comment', 'by someone, 3 hours ago']]);
  assert.deepEqual(questionsOf({ title: '', body: 'A short post', name: '' }).map((q) => [q.surface, !!q.asComment]), [['feed-card', true], ['comment', false]], 'a post without a title is judged both ways');
  assert.equal(questionsOf({ title: 'Jane Doe', body: 'A short post', name: '' })[0].item.title, 'Jane Doe A short post', 'the heading is only a name');
  assert.deepEqual(questionsOf({ title: '', body: long, name: '' }).map((q) => q.surface), ['comment'], 'a long text is no title');
});

test('a flagged title removes the piece; a flagged text without a title is only blurred', () => {
  const title = example('gambling');
  assert.equal(judge({ title: `${title} and much more of the same`, body: long }).look, 'hide');
  assert.equal(judge({ body: title }).look, 'blur');
  assert.equal(judge({ title: 'How to repair an old pocket watch', body: long }), null);
});

test('words that are masked in the page do not count again', () => {
  const [, question] = questionsOf({ title: 'How to repair an old pocket watch', body: 'one two three', name: '' }, (s) => s.replace('two', ''));
  assert.equal(question.item.text, 'one  three');
});

// the few parts of an element that the choice of a selector needs
const el = (localName, attrs = {}, parent = null) => ({ localName, id: attrs.id || '', classList: (attrs.class || '').split(' ').filter(Boolean), getAttribute: (n) => attrs[n] || null, parentElement: parent });

test('selectors for a chosen part: marks that last come before class names, made-up class names last', () => {
  assert.equal(candidates(el('shreddit-post', { class: 'block' }))[0], 'shreddit-post');
  assert.deepEqual(candidates(el('div', { 'data-testid': 'feedItem-by-someone.example.com', class: 'css-1dbjc4n' })).slice(0, 2), ['[data-testid="feedItem-by-someone.example.com"]', '[data-testid^="feedItem-by-"]']);
  assert.equal(candidates(el('li', { id: 'chat-messages-1234-5678' }))[0], 'li[id^="chat-messages-"]');
  assert.deepEqual(candidates(el('tr', { class: 'athing comtr', id: '51097445' })), ['tr.athing.comtr', 'tr.athing', 'tr.comtr', 'tr']);
  assert.equal(candidates(el('div', {}, el('div', { class: 'results' })))[0], 'div.results > div');
  for (const c of ['css-1dbjc4n', 'x1yztbdb', 'sc-bdVaJa', 'r-18u37iz']) assert.equal(madeUp(c), true, c);
  for (const c of ['athing', 'post', 'feed-shared-update-v2', 'search-result', 'comment__body', 'tweet']) assert.equal(madeUp(c), false, c);
});
