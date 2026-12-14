import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { tokenize, normalizeWord, maskTokens, hashText, unmask, CENSORED, MASKABLE } from '../extension/src/core/text.js';
import { censor, STEMS } from '../extension/src/core/censor.js';
import { parseLexicon, makeMatcher, maxWeight } from '../extension/src/core/lexicon.js';

const LEX_DIR = new URL('../extension/lexicon/', import.meta.url);

test('tokenize strips accents, lower-cases and keeps original offsets', () => {
  const toks = tokenize("Café déjà vu, Don't!");
  assert.deepEqual(toks.map((t) => t.t), ['cafe', 'deja', 'vu', "don't"]);
  assert.equal("Café déjà vu, Don't!".slice(toks[1].s, toks[1].e), 'déjà');
});

test('tokenize recognises the auto-caption censor marker, also with non-breaking spaces', () => {
  assert.deepEqual(tokenize('what the [ __ ] is that').map((t) => t.t), ['what', 'the', '<censored>', 'is', 'that']);
  assert.deepEqual(tokenize('a [ __ ] b').map((t) => t.t), ['a', '<censored>', 'b']);
});

test('a masked swear word is one token, written as the word it hides, and a lone asterisk is dropped', () => {
  const toks = tokenize('f*** you *** ok');
  assert.deepEqual(toks.map((t) => t.t), ['fuck', 'you', 'ok']);
  assert.equal(toks[0].raw, 'f***', 'the original spelling stays, so that it can be masked or shown');
  assert.deepEqual([toks[0].s, toks[0].e], [0, 4]);
  assert.deepEqual(tokenize('well-known facts').map((t) => t.t), ['well', 'known', 'facts']);
});

test('every way of masking a swear word that people write in captions, titles and comments is read as the word', () => {
  const same = {
    fuck: ['f***', 'f**k', 'f*ck', 'fu*k', 'f#ck', 'f@ck', 'f$#@', 'f@#$', 'f$%^', 'f--k', 'f__k', 'f___', 'F***', 'F**K', 'f*****'],
    fucking: ['f***ing', 'f*cking', 'f**king', 'F***ING', 'f#cking'],
    shit: ['sh*t', 's**t', 's***', 'sh!t', 'shi*', 'S***'],
    bullshit: ['bulls***', 'bull****', 'bullsh*t', 'b*******'],
    bitch: ['b*tch', 'b**ch', 'b***h', 'b****', 'b!tch'],
    bastard: ['b******', 'b*stard', 'ba*tard'],
    wanker: ['w***er', 'w*nker'],
    asshole: ['a**hole', 'a$$hole', 'a******', 'a**h*le'],
    ass: ['a$$', 'a**'],
    cunt: ['c**t', 'c***', 'cu*t'],
    motherfucker: ['motherf***er', 'mother****er', 'M*********er'],
    damn: ['d*mn', 'd**n', 'dam*'],
    piss: ['p*ss', 'p***'],
  };
  for (const [word, spellings] of Object.entries(same)) {
    for (const sp of spellings) {
      const toks = tokenize(`what the ${sp} is that`);
      assert.deepEqual(toks.map((t) => t.t), ['what', 'the', word, 'is', 'that'], sp);
      assert.equal(toks[2].raw, sp, sp);
    }
  }
});

test('what censor.js shows is read back as the same word (the page and the matcher agree)', () => {
  // Two words of the same length and first letter look alike when masked ("s***" is "shit" or "slut"); the reading is
  // the first one in the list, and `alike` records the exceptions.
  const alike = { slut: 'shit' };
  for (const word of ['fuck', 'fucking', 'bullshit', 'shit', 'cunt', 'bitch', 'bastard', 'asshole', 'motherfucker', 'dickhead', 'whore', 'slut', 'twat', 'wanker', 'piss', 'douche', 'pussy', 'jackass']) {
    const shown = censor(word);
    assert.notEqual(shown, word, word);
    assert.equal(tokenize(shown)[0].t, alike[word] || word, `${word} -> ${shown}`);
  }
});

test('ordinary text with symbols is left alone', () => {
  const same = ['well-known fact', 'R&B and AT&T', 'wow! really? yes... fine.', 'e.g. the U.S.A. and Mr.Smith', 'save 50% on $5 items', '#shorts @user #1', 'C++ and C# are languages',
    'A* algorithm and b*', 'my_var snake_case', 'Ms. Pac-Man', 'ass. mass. pass.', 'He said: "damn!"', 'Hello***world', 'pass*word', 'Ke$ha and P!nk', 'S&P 500', 'cl*ss', 'ST*R WARS', 'f', 'sh'];
  for (const t of same) {
    for (const tok of tokenize(t)) assert.ok(!MASKABLE.includes(tok.t) || tok.raw.toLowerCase() === tok.t, `${t}: "${tok.raw}" was read as "${tok.t}"`);
  }
  assert.equal(unmask('f'), null);
  assert.equal(unmask('f*'), null, 'one star hides one letter: "fu" is not a word we know');
  assert.equal(unmask('***ing'), null, 'a masked word starts with a real letter');
  assert.equal(unmask('f***ing!'), 'fucking', 'the exclamation mark after the word is not part of it');
  assert.equal(unmask('f.'), null);
});

test('a bleep made of symbols counts as the bleep marker, plain symbols do not', () => {
  assert.equal(unmask('@#$%'), CENSORED);
  assert.equal(unmask('$#!'), CENSORED);
  assert.equal(unmask('&*#@!'), CENSORED);
  assert.deepEqual(tokenize('what the @#$%! is that').map((t) => t.t), ['what', 'the', CENSORED, 'is', 'that']);
  for (const t of ['$$$', '***', '!!!', '###', '@@', '%%%%', '!?!', '50%']) assert.ok(!tokenize(t).some((x) => x.t === CENSORED), t);
});

test('a caption that names the bad word: [expletive], (profanity)', () => {
  assert.deepEqual(tokenize('he said [expletive] again').map((t) => t.t), ['he', 'said', CENSORED, 'again']);
  assert.deepEqual(tokenize('(Profanity) and [ Explicit Language ]').map((t) => t.t), [CENSORED, 'and', CENSORED]);
  for (const t of ['[bleep]', '(bleep)', '[music]', '[laughter]', '(applause)']) assert.ok(!tokenize(t).some((x) => x.t === CENSORED), t + ' is a sound, not a spoken word');
});

test('the list of maskable words is in step with the mask of the settings page', () => {
  for (const stem of STEMS) {
    const shown = censor(stem);
    if (shown === stem) continue;
    assert.ok(MASKABLE.some((w) => w === stem || stem.startsWith(w) || w.startsWith(stem)) || unmask(shown), `${stem}: the page shows "${shown}" but the matcher cannot read it`);
  }
});

test('curly apostrophes are unified', () => {
  assert.equal(normalizeWord('God’s'), "god's");
});

test('maskTokens replaces token ranges in the original string', () => {
  const text = 'well, damn it all';
  const toks = tokenize(text);
  assert.equal(maskTokens(text, toks, [{ from: 1, to: 2 }], '###'), 'well, ### all');
});

test('hashText is stable and differs for different text', () => {
  assert.equal(hashText('abc'), hashText('abc'));
  assert.notEqual(hashText('abc'), hashText('abd'));
});

test('parseLexicon reports unreadable lines and bad weights', () => {
  const { entries, errors } = parseLexicon('0.9 | ok\nnonsense\n1.5 | too heavy\n# comment\n\n0.5 | /(/', 'x');
  assert.equal(entries.length, 1);
  assert.equal(errors.length, 3);
  assert.deepEqual(errors.map((e) => e.line), [2, 3, 6]);
});

function matcherFor(text) {
  return makeMatcher({ t: parseLexicon(text, 't') });
}

test('phrases match consecutive tokens, case- and accent-insensitively', () => {
  const m = matcherFor('0.95 | oh my god');
  const { hits } = m.matchText('Oh, MY God! that was close', ['t']);
  assert.equal(hits.length, 1);
  assert.deepEqual([hits[0].from, hits[0].to, hits[0].weight], [0, 2, 0.95]);
  assert.equal(m.matchText('oh my goodness', ['t']).hits.length, 0);
});

test('a trailing * is a prefix match on that word only', () => {
  const m = matcherFor('0.9 | fuck*\n0.5 | what the hell');
  assert.equal(m.matchText('this fucking thing', ['t']).hits.length, 1);
  assert.equal(m.matchText('a fuchsia dress', ['t']).hits.length, 0);
  assert.equal(m.matchText('what the Hell', ['t']).hits.length, 1);
});

test('regex entries match on normalised text and map back to token spans', () => {
  const m = matcherFor('0.95 | /\\b\\w*fuck\\w*\\b/');
  const { hits, tokens } = m.matchText('what a clusterfuck today', ['t']);
  assert.equal(hits.length, 1);
  assert.equal(tokens[hits[0].from].t, 'clusterfuck');
});

test('<censored> matches the bleep marker', () => {
  const m = matcherFor('0.9 | <censored>');
  assert.equal(m.matchText('you [ __ ] idiot', ['t']).hits.length, 1);
});

test('the heaviest hit wins for an identical token span', () => {
  const m = matcherFor('0.5 | damn\n0.9 | damn');
  const { hits } = m.matchText('damn', ['t']);
  assert.equal(hits.length, 1);
  assert.equal(maxWeight(hits), 0.9);
});

test('whole-word matching: no hit inside a longer word', () => {
  const m = matcherFor('0.9 | ass');
  assert.equal(m.matchText('a classic assassin', ['t']).hits.length, 0);
});

test('every shipped lexicon file parses without errors', () => {
  const files = readdirSync(LEX_DIR).filter((f) => f.endsWith('.txt'));
  assert.ok(files.length >= 5, 'expected the shipped lexicons');
  for (const f of files) {
    const { errors, entries } = parseLexicon(readFileSync(new URL(f, LEX_DIR), 'utf8'), f);
    assert.deepEqual(errors, [], `${f} has errors`);
    assert.ok(entries.length > 0, `${f} is empty`);
  }
});

test('shipped coarse-word and Lord-name lexicons catch the intended forms and spare reverent speech', () => {
  const read = (f) => parseLexicon(readFileSync(new URL(f, LEX_DIR), 'utf8'), f);
  const m = makeMatcher({ coarse: read('coarse_words.txt'), strong: read('lords_name_strong.txt'), bare: read('lords_name_bare.txt') });
  const w = (text, names) => maxWeight(m.matchText(text, names).hits);
  assert.ok(w('this is fucking great', ['coarse']) >= 0.9);
  assert.ok(w('what the [ __ ] was that', ['coarse']) >= 0.9);
  for (const masked of ['what the f*** is this', 'what the f**k', 'sh*t happens', 's*** happens', 'bulls*** again', 'you b*tch', 'a**hole', 'the f@#$ing thing', 'f#ck this', 'what the @#$%!']) assert.ok(w(masked, ['coarse']) >= 0.75, masked);
  assert.equal(w('well-known R&B, 50% of $5', ['coarse']), 0);
  assert.ok(w('oh my god that is awful', ['strong']) >= 0.9);
  assert.ok(w('I swear to God I did not', ['strong']) >= 0.75);
  assert.equal(w('We pray to God for mercy and thank Jesus Christ our Lord', ['strong']), 0.75); // "jesus christ" alone is ambiguous
  assert.equal(w('Praise the Lord', ['strong']), 0);
  assert.equal(w('the lord is my shepherd', ['bare']), 0.15);
  assert.equal(w('Gregorian chant for evening prayer', ['coarse', 'strong', 'bare']), 0);
});
