import { test } from 'node:test';
import assert from 'node:assert/strict';

// YouTube signals page navigation with events: `yt-navigate-*` on the desktop site,
// `state-navigate*` on the mobile site.
// A fake window records the registered listeners.
const listeners = new Map();
globalThis.window = {
  addEventListener(name, fn) { (listeners.get(name) ?? listeners.set(name, []).get(name)).push(fn); },
};
const { NAV_START, NAV_END, onNavigated, onNavigating } = await import('../extension/src/shared/nav.js');
const fire = (name) => (listeners.get(name) ?? []).forEach((fn) => fn());

test('both sites are listened to: the desktop events and the mobile ones', () => {
  assert.deepEqual(NAV_START, ['yt-navigate-start', 'state-navigatestart']);
  assert.deepEqual(NAV_END, ['yt-navigate-finish', 'state-navigateend']);
});

test('onNavigated runs on the end of a move on either site, and not on its beginning', () => {
  let n = 0;
  onNavigated(() => { n += 1; });
  fire('yt-navigate-start'); fire('state-navigatestart');
  assert.equal(n, 0);
  fire('yt-navigate-finish');
  assert.equal(n, 1);
  fire('state-navigateend');
  assert.equal(n, 2);
});

test('onNavigating runs on the beginning of a move on either site', () => {
  let n = 0;
  onNavigating(() => { n += 1; });
  fire('yt-navigate-start'); fire('state-navigatestart');
  assert.equal(n, 2);
  fire('yt-navigate-finish'); fire('state-navigateend');
  assert.equal(n, 2);
});
