// Text normalization and tokenization shared by every part of the extension. Pure functions only: no browser APIs, so
// the same code runs in Node tests.

const MARKS = /[\u0300-\u036f]/g;

// Marker for a word that was bleeped or left out. YouTube's auto-captions show a bleeped word as "[ __ ]" (sometimes
// with non-breaking spaces). Captions written by people name it instead: "[expletive]", "(profanity)". The pattern
// accepts descriptors that say a swear word was spoken. "[bleep]" is excluded because the sound is already bleeped,
// so no word needs muting.
export const CENSORED = '<censored>';
const CENSOR_MARKER = /\[[\s\u00a0]*_+[\s\u00a0]*\]|[[(][\s\u00a0]*(?:expletives?|profanit(?:y|ies)|profane language|obscenit(?:y|ies)|swearing|cursing|bad words?|strong language|explicit language)[\s\u00a0]*[\])]/i;

// A token is a run of letters, digits and asterisks (asterisks keep masked words such as "f***" together), optionally
// with inner apostrophes ("don't"), or the censor marker.
const TOKEN_RE = new RegExp(CENSOR_MARKER.source + "|[\\p{L}\\p{N}*]+(?:['\u2018\u2019\u02bc][\\p{L}\\p{N}]+)*", 'giu');

/** Normalizes a word for matching: strips accents, lower-cases, unifies apostrophes. A censor marker gives CENSORED. */
export function normalizeWord(word) {
  if (CENSOR_MARKER.test(word)) return CENSORED;
  return String(word)
    .normalize('NFKD')
    .replace(MARKS, '')
    .toLowerCase()
    .replace(/[\u2018\u2019\u02bc\u00b4`]/g, "'");
}

// ---------------------------------------------------------------- masked words
// People hide the middle of a swear word with symbols: "f***", "f**k", "sh*t", "bulls***", "a**hole", "f#ck", "f@#$",
// "sh!t", "f--k", "f___". The tokenizer resolves such a word to the word it hides ("f***ing" -> "fucking"), so the
// ordinary word lists catch it and no list has to spell out every masking. A masked word that fits none of the words
// below stays as written, so "well-known", "R&B" or "wow!" are not touched.
//
// What counts as a masking (chosen, not measured; tests/text-lexicon.test.js pins it):
// - The first letters are real, a run of symbols follows, and the symbols hide exactly as many letters as the run is
//   long (as censor.js writes them). A run at the very end may be up to 3 symbols too long (people write "f*****" for
//   "fucking").
// - Letters after the symbols are the end of the word or a suffix ("f***ing", "motherf***er", "a**hole").
// - * # @ $ % & ^ ~ and _ may stand anywhere in the word. ! . and - count only inside a word, with a letter after
//   them ("sh!t", "f--k"), so the full stop of a sentence or an exclamation mark is never taken for a letter.
// - When several words fit ("d***": damn, dick) the first in MASKABLE wins. The list runs from the heaviest word
//   down, so a filter errs to the safe side, and the word list still decides with its own weight (damn and dick are
//   0.50, below the default threshold).
// A word of symbols only ("@#$%", "$#!") is a bleep, like "[ __ ]", when it has 3 to 8 symbols, at least two kinds,
// and one of @ # $ % &.
const MASK_CHARS = '*#@$%&^~_!.\\-';
const MASKED_RE = /(?<![\p{L}\p{N}])\p{L}*(?:[*#@$%&^~_]|[!.\-]+(?=\p{L}))[\p{L}*#@$%&^~_!.\-]*/gu;
const IS_MASK = new Set([...MASK_CHARS.replace('\\-', '-')]);
export const MASKABLE = [
  'motherfuck', 'fuck', 'bullshit', 'shit', 'cunt', 'bitch', 'asshole', 'arsehole', 'bastard', 'dickhead', 'jackass', 'dumbass', 'whore', 'slut', 'twat', 'wank',
  'pussy', 'piss', 'douche', 'prick', 'dick', 'cock', 'goddamn', 'damn', 'crap', 'ass', 'arse',
];

function stripMarks(word) {
  return String(word).normalize('NFKD').replace(MARKS, '').toLowerCase();
}

/** Splits a word into letter runs and counts of mask symbols: "sh*t" -> [{lit:'sh'},{n:1},{lit:'t'}] */
function segments(word) {
  const segs = [];
  for (const ch of word) {
    const mask = IS_MASK.has(ch);
    const last = segs[segs.length - 1];
    if (mask) { if (last && last.n) last.n++; else segs.push({ n: 1 }); } else if (last && last.lit !== undefined) last.lit += ch; else segs.push({ lit: ch });
  }
  return segs;
}

/**
 * Returns the word `stem` hides behind these segments (stem plus a suffix), or null.
 * - mode 0: every letter run lies wholly inside the stem or wholly after it.
 * - mode 1: a letter run may start inside the stem and continue as the suffix ("f*cking").
 * - mode 2: as mode 1, and a symbol run at the very end may be up to 3 symbols too long ("f*****").
 */
function fitWord(segs, stem, mode) {
  let i = 0;
  let extra = '';
  for (let k = 0; k < segs.length; k++) {
    const sg = segs[k];
    if (sg.lit !== undefined) {
      if (i >= stem.length) extra += sg.lit;                       // after the stem: a suffix ("ing", "er", "s")
      else if (stem.startsWith(sg.lit, i)) i += sg.lit.length;     // inside the stem: the letters must be its own
      else if (mode >= 1 && sg.lit.startsWith(stem.slice(i))) { extra += sg.lit.slice(stem.length - i); i = stem.length; }
      else return null;
    } else {
      // A word starts with a real letter, and a symbol after the end of the stem hides no letter.
      if (k === 0 || i >= stem.length) return null;
      if (i + sg.n <= stem.length) i += sg.n;
      else if (mode >= 2 && k === segs.length - 1 && i + sg.n <= stem.length + 3) i = stem.length;
      else return null;
    }
  }
  return i === stem.length ? stem + extra : null;
}

/** Returns the word a masked token hides, CENSORED for a bleep made of symbols, or null when it hides no known word. */
export function unmask(candidate) {
  const letters = /\p{L}/u.test(candidate);
  const word = stripMarks(candidate).replace(letters ? /[!.\-]+$/ : /[.\-]+$/, '');
  if (!word) return null;
  if (!letters) {
    const kinds = new Set(word);
    return word.length >= 3 && word.length <= 8 && kinds.size >= 2 && /[@#$%&]/.test(word) ? CENSORED : null;
  }
  const segs = segments(word);
  if (segs.length < 2 || segs[0].lit === undefined) return null;
  for (const mode of [0, 1, 2]) {                                  // a closer fit anywhere beats a looser one
    for (const stem of MASKABLE) {
      const hit = fitWord(segs, stem, mode);
      if (hit) return hit;
    }
  }
  return null;
}

function findMasked(src) {
  const out = [];
  MASKED_RE.lastIndex = 0;
  let m;
  while ((m = MASKED_RE.exec(src)) !== null) {
    const raw = m[0].replace(/\p{L}/u.test(m[0]) ? /[!.\-]+$/ : /[.\-]+$/, '');
    const t = unmask(raw);
    if (t) out.push({ raw, t, s: m.index, e: m.index + raw.length });
  }
  return out;
}

/**
 * Splits text into tokens. Each token keeps its original character offsets (s, e) so that callers can mask or
 * highlight words in the original string. A masked swear word is one token whose `t` is the word it hides.
 * @returns {{raw:string,t:string,s:number,e:number}[]}
 */
export function tokenize(text) {
  const normal = [];
  const src = String(text ?? '');
  TOKEN_RE.lastIndex = 0;
  let m;
  while ((m = TOKEN_RE.exec(src)) !== null) {
    const raw = m[0];
    if (/^\*+$/.test(raw)) continue; // a lone bullet or emphasis marker is not a word
    normal.push({ raw, t: normalizeWord(raw), s: m.index, e: m.index + raw.length });
  }
  const masked = findMasked(src);
  if (!masked.length) return normal;
  const out = [];
  let mi = 0;
  for (const tok of normal) {
    while (mi < masked.length && masked[mi].e <= tok.s) out.push(masked[mi++]);
    if (mi < masked.length && tok.s < masked[mi].e && tok.e > masked[mi].s) continue; // inside a masked word
    out.push(tok);
  }
  while (mi < masked.length) out.push(masked[mi++]);
  return out;
}

/** Returns lower-cased, accent-stripped text with single spaces, the form that regex lexicon entries match against. */
export function normalizeText(text) {
  return tokenize(text).map((tok) => tok.t).join(' ');
}

/** Replaces the given token ranges of `text` with a mask. Ranges hold inclusive token indices. */
export function maskTokens(text, tokens, ranges, mask = '\u25ae\u25ae\u25ae') {
  const sorted = [...ranges].sort((a, b) => a.from - b.from);
  let out = '';
  let cursor = 0;
  for (const { from, to } of sorted) {
    const a = tokens[from]?.s;
    const b = tokens[to]?.e;
    if (a == null || b == null || a < cursor) continue;
    out += text.slice(cursor, a) + mask;
    cursor = b;
  }
  return out + text.slice(cursor);
}

/** Returns a short stable hash (FNV-1a, 32 bit) for cache keys. */
export function hashText(text) {
  let h = 0x811c9dc5;
  const s = String(text);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
}
