import { test } from 'node:test';
import assert from 'node:assert/strict';
import { titleOfLabel } from '../extension/src/content/discover.js';

// Label of a Short's card on the mobile site: "<title>, <views> - play Short", in the language of the page.
// The German examples are taken from m.youtube.com.
test('the title of a Short is the label without its tail of views and the words "play Short"', () => {
  assert.equal(titleOfLabel('What produces most of the oxygen on Earth?, 471.880 Aufrufe – Short abspielen'), 'What produces most of the oxygen on Earth?');
  assert.equal(titleOfLabel('Why, oh why, do we sleep?, 1,2 Mio. Aufrufe – Short abspielen'), 'Why, oh why, do we sleep?');
  assert.equal(titleOfLabel('A title, 471K views - play Short'), 'A title');
  assert.equal(titleOfLabel('  A  spaced   title, 12 views — play Short  '), 'A spaced title');
});

test('a label without that tail gives no title: nothing else is taken for one', () => {
  assert.equal(titleOfLabel(''), '');
  assert.equal(titleOfLabel(null), '');
  assert.equal(titleOfLabel('Zu Kanal „CasinoGrounds“'), '');
  assert.equal(titleOfLabel('471.880 Aufrufe'), '');
});
