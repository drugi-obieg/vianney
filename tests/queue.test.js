import test from 'node:test';
import assert from 'node:assert/strict';
import { JobQueue } from '../extension/src/shared/queue.js';

globalThis.MutationObserver = class { observe() {} disconnect() {} };
const { FeedFilter } = await import('../extension/src/content/feed.js');
const { CommentFilter } = await import('../extension/src/content/comments.js');

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test('a queue runs a few jobs at a time, in order, and goes on after a failure', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const started = [];
  const finish = [];
  const queue = new JobQueue(2, (job) => { started.push(job); return new Promise((resolve, reject) => finish.push(job === 'b' ? reject : resolve)); });
  for (const job of ['a', 'b', 'c', 'd']) queue.push(job);
  assert.deepEqual(started, ['a', 'b'], 'two at a time');
  finish[1](new Error('x'));
  await settle();
  assert.deepEqual(started, ['a', 'b', 'c'], 'the failed one made room');
  queue.clear();
  finish[0](); finish[2]();
  await settle();
  assert.deepEqual(started, ['a', 'b', 'c'], 'forgotten before it started');
  queue.push('e');
  assert.equal(started.at(-1), 'e', 'and it works again');
});

/** An element that notes every change; `asked` counts the questions to the model. */
function setup(Filter) {
  const changes = [];
  const el = { isConnected: true, dataset: new Proxy({}, { set: (o, k, v) => { changes.push(k); o[k] = v; return true; }, deleteProperty: (o, k) => { changes.push(k); return delete o[k]; } }), closest: () => null, matches: () => false, querySelector: () => null, removeAttribute: (n) => changes.push(n), setAttribute: (n) => changes.push(n) };
  const answers = [];
  const engine = { evaluate: () => new Promise((resolve) => answers.push(resolve)) };
  const filter = new Filter({ engine, log: () => changes.push('log'), getSettings: () => ({ lists: {}, cleanup: {} }) });
  return { filter, el, changes, answers };
}
const verdict = { top: null, action: null, results: [], ps: { x: 1 }, flagged: [] };

test('an answer of the model for a card that shows another video by now is dropped', async () => {
  const { filter, el, changes, answers } = setup(FeedFilter);
  const job = { card: { el, id: 'one' }, meta: { title: 'One' }, surface: 'feed-card', sig: 'one' };
  filter.seen.set(el, job);
  filter.queue.push(job);
  assert.equal(answers.length, 1);
  filter.seen.set(el, { ...job, sig: 'two' });
  answers[0](verdict);
  await settle();
  assert.deepEqual(changes, []);
  filter.queue.push(job);
  await settle();
  assert.equal(answers.length, 1, 'and the model is not asked about what is gone');
});

test('a card or comment that left the page is not asked about, but judged again when it returns', async () => {
  for (const [Filter, key] of [[FeedFilter, 'feed'], [CommentFilter, 'comments']]) {
    const { filter, el, answers } = setup(Filter);
    const job = { card: { el }, el, text: 'x', meta: {}, sig: 'x' };
    filter.seen.set(el, job);
    el.isConnected = false;
    filter.queue.push(job);
    await settle();
    assert.equal(answers.length, 0, key);
    assert.equal(filter.seen.has(el), false, key);
  }
});
