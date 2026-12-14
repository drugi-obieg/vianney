import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actionFor, targetFor, COMMENT, TEASER } from '../extension/src/content/comments.js';

// Fakes of elements: matches(selector) answers by the tag; closest(selector) answers by the chain of parents.
const el = (tag, parent = null) => ({
  tag, parent,
  matches(sel) { return sel.split(',').map((s) => s.trim()).includes(this.tag); },
  closest(sel) { const list = sel.split(',').map((s) => s.trim()); for (let e = this; e; e = e.parent) if (list.includes(e.tag)) return e; return null; },
});

test('the comments of the mobile site are found as the comments of the desktop site are', () => {
  for (const tag of ['ytd-comment-view-model', 'ytd-comment-renderer', 'ytm-comment-renderer', TEASER]) assert.ok(COMMENT.split(',').map((s) => s.trim()).includes(tag), tag);
});

test('the teaser of the top comment is blurred when the settings say hide: it is also the button that opens the comments', () => {
  assert.equal(actionFor(el(TEASER), 'hide'), 'blur');
  assert.equal(actionFor(el(TEASER), 'blur'), 'blur');
  assert.equal(actionFor(el('ytm-comment-renderer'), 'hide'), 'hide');
  assert.equal(actionFor(el('ytd-comment-view-model'), 'hide'), 'hide');
});

test('a hidden comment that starts a thread takes the thread; a reply takes only itself (desktop and mobile)', () => {
  for (const [thread, replies, comment] of [['ytd-comment-thread-renderer', 'ytd-comment-replies-renderer', 'ytd-comment-view-model'], ['ytm-comment-thread-renderer', 'ytm-comment-replies-renderer', 'ytm-comment-renderer']]) {
    const t = el(thread);
    const top = el(comment, t);
    const reply = el(comment, el(replies, t));
    assert.equal(targetFor(top, 'hide'), t);
    assert.equal(targetFor(reply, 'hide'), reply);
    assert.equal(targetFor(top, 'blur'), top);
  }
});
