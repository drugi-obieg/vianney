// The "Swearing and cursing" rules in the 16 languages other than English: the word lists have a block for every language (tools/speech-languages.mjs writes them, stored as b64:),
// and tests/fixtures/speech-samples.json holds sentences, also stored as b64:, that each rule must flag (by the words alone, or by handing them to the model) and sentences it must spare.
// The release gate: every language is there, the samples behave against the real rules, and no language's entries flag a sentence that another language (or English) spares.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CODES } from '../tools/i18n-lib.mjs';
import { LISTS, RULES, blockOf, load, verdict } from '../tools/speech-languages.mjs';
import { readSample, isStored } from '../extension/src/core/stored.js';

const root = new URL('../', import.meta.url);
const fixture = JSON.parse(readFileSync(new URL('tests/fixtures/speech-samples.json', root), 'utf8'));
const lists = Object.fromEntries(Object.keys(LISTS).map((n) => [n, readFileSync(new URL(`extension/lexicon/${n}.txt`, root), 'utf8')]));
const decode = (a) => a.map((s) => readSample(s));
const ctx = load('', undefined);
const MINIMUM = { lords_name_strong: 12, lords_name_bare: 3, oath_cues: 8, blasphemy_terms: 10, renunciation_cues: 10, curses_imprecations: 8 };

test('every one of the 16 languages has its samples for the five rules, all stored as b64:', () => {
  assert.deepEqual(Object.keys(fixture).sort(), [...CODES].sort());
  for (const code of CODES) {
    for (const id of RULES) {
      const s = fixture[code][id];
      assert.ok(s && s.flag.length >= 4 && s.spare.length >= 3, `${code}/${id}: at least 4 sentences to flag and 3 to spare`);
      for (const line of [...s.flag, ...s.spare]) assert.ok(isStored(line), `${code}/${id}: a sample that is not stored as b64:`);
    }
  }
});

test('every one of the 16 languages has a block in each of the six word lists, with the weights of the tiers, all stored as b64:', () => {
  for (const code of CODES) {
    for (const [name, tiers] of Object.entries(LISTS)) {
      const block = blockOf(lists[name], code);
      assert.ok(block.length >= MINIMUM[name], `${code}/${name}: ${block.length} entries (at least ${MINIMUM[name]})`);
      for (const line of block) {
        const m = line.match(/^(\d*\.?\d+)\s*\|\s*(\S.*)$/);
        assert.ok(m, `${code}/${name}: a line that is not "weight | entry"`);
        assert.ok(tiers.includes(Number(m[1])), `${code}/${name}: weight ${m[1]} is not a tier of the list`);
        assert.ok(isStored(m[2]), `${code}/${name}: an entry that is not stored as b64:`);
      }
    }
  }
});

test('the sentences to flag reach their rule (by the words, or by the model band), in every language', () => {
  const failures = [];
  for (const code of CODES) {
    for (const id of RULES) {
      for (const s of decode(fixture[code][id].flag)) if (verdict(ctx.engines[id], ctx.byId[id], s) === 'none') failures.push(`${code}/${id}: "${s}"`);
    }
  }
  assert.deepEqual(failures, []);
});

test('no sentence that any language (or English) spares is flagged by the words of any language', () => {
  const failures = [];
  const spared = [];
  for (const code of CODES) for (const id of RULES) for (const s of decode(fixture[code][id].spare)) spared.push([`${code}/${id}`, s]);
  for (const rule of ctx.rules.filter((r) => r.lexicon.length)) for (const s of rule.spared) spared.push([`en/${rule.id}`, s]);
  for (const [where, s] of spared) for (const id of RULES) if (verdict(ctx.engines[id], ctx.byId[id], s) === 'flagged') failures.push(`${where}: "${s}" is flagged by ${id}`);
  assert.deepEqual(failures, []);
});

test('the English examples of the five rules are still flagged (the other languages added to the lists, they did not change them)', () => {
  for (const id of RULES) for (const s of ctx.byId[id].examples) assert.notEqual(verdict(ctx.engines[id], ctx.byId[id], s), 'none', `${id}: "${s}"`);
});
