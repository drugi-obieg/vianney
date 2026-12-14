// The stored form of text that the repository should not show in plain sight (blasphemy, vulgar words, irreverent titles): `b64:` and the base64 of the UTF-8
// text. Used by the example and spared lines of the rule files (rules.js) and by the entries of the word lists (lexicon.js). tools/samples.mjs reads and writes it.
// Text without the prefix is plain text and is used as it is, so people can write their own files in plain text.

export const PREFIX = 'b64:';

/** The text of a stored value (or the value itself when it is plain). Throws when the base64 is broken or is not UTF-8. */
export function readSample(value) {
  const v = String(value).trim();
  if (!v.startsWith(PREFIX)) return v;
  const bin = atob(v.slice(PREFIX.length).trim());
  return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))).trim();
}

/** The stored form of a text. */
export function writeSample(text) {
  const bytes = new TextEncoder().encode(String(text).trim());
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return PREFIX + btoa(bin);
}

export const isStored = (value) => String(value).trim().startsWith(PREFIX);
