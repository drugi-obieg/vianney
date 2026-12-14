// Masks the vulgar part of words so that the UI never shows one in full.
// The rule examples are real sentences, because the word lists must catch what people write.
// Of each stem the first letter stays and the other letters become stars:
// "fuck" becomes "f***", "fucking" becomes "f***ing", "bullshit" becomes "b*******".
//
// STEMS lists what is masked; mild words (damn, hell, crap) are not on it.
// tests/censor.test.js checks that every vulgar entry of coarse_words is covered and that no example shown contains a stem in full.

export const STEMS = [
  'motherfuck', 'fuck', 'bullshit', 'shit', 'cunt', 'bitch', 'bastard', 'asshole', 'arsehole', 'dumbass', 'jackass', 'dickhead',
  'whore', 'slut', 'twat', 'wank', 'bollock', 'piss', 'douche', 'pussy',
];

const STEM_RE = new RegExp(`\\b(\\w*?)(${[...STEMS].sort((a, b) => b.length - a.length).join('|')})(\\w*)`, 'gi');

/** Returns the text with the stem of every vulgar word masked. Text without such a word is returned unchanged. */
export function censor(text) {
  return String(text).replace(STEM_RE, (_, pre, stem, post) => pre + stem[0] + '*'.repeat(stem.length - 1) + post);
}

/** True when the text contains a stem in full, i.e. a word that was not masked. */
export function hasVulgar(text) {
  return new RegExp(STEMS.join('|'), 'i').test(String(text));
}
