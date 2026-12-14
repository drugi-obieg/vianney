// Parser for the plain-text rule format (see plan.md section 5 and extension/rules/*.rules).

// Surfaces a rule can apply to:
// - feed-card: a video in a list, in search results or on the home page.
// - related: a recommended video next to the opened one (a card like any other, with its own switch and action).
// - comment: a comment under a video.
// - watch-meta: the title and description of the opened video.
// - subtitles: the spoken words of the video.
// - thumbnail: the picture of a video card.
import { readSample, writeSample } from './stored.js';
import { CATEGORIES } from './picmodels.js';
export { readSample, writeSample };

export const TEXT_SURFACES = ['feed-card', 'related', 'comment', 'watch-meta', 'subtitles'];
// Surfaces judged by a picture classifier (experimental).
export const MEDIA_SURFACES = ['thumbnail'];
export const SURFACES = [...TEXT_SURFACES, ...MEDIA_SURFACES];
export const ACTIONS = {
  'feed-card': ['hide', 'blank', 'dim', 'label'],
  related: ['hide', 'blank', 'dim', 'label'],
  comment: ['hide', 'blur', 'dim', 'label'], // blur keeps the comment, unreadable, with a Show button
  'watch-meta': ['warn-overlay', 'label'],
  subtitles: ['mute-word', 'skip-segment', 'censor-caption'],
  thumbnail: ['blur', 'blackout', 'hide', 'blank', 'dim', 'label'], // blackout: black picture, card and title stay
};
// Action for a surface when the rule names none. A related video takes the action of a feed card because both are
// video cards. A comment is blurred, not removed, so a false alarm costs one click and the conversation stays whole.
export const DEFAULT_ACTION = { 'feed-card': 'hide', related: 'hide', comment: 'blur', 'watch-meta': 'warn-overlay', subtitles: 'mute-word', thumbnail: 'blur' };

// Display-only keys. They shape how the settings page shows a rule and never change what it does.
// - name: plain name ("God's name in vain"); `title` stays the traditional name.
// - plain: one sentence in plain words.
// - group: heading of the settings list the rule appears under.
// - example: a title the rule catches (repeatable). For text rules the tests check that it does.
// - spared: a similar title the rule leaves alone (repeatable).
// `example` and `spared` may be stored as `b64:<base64 of the UTF-8 text>` (see readSample). The shipped rule files
// use that form and tools/samples.mjs writes and reads it. A line without the prefix is plain text and works the
// same.
// A line may name the channel after " @ " ("Ouija Boards @ Ascent of Mount Carmel"). splitLine() returns the title and
// the channel, which the tests, the check of rule examples and the examples for the model treat like a card (title
// and channel).
// The examples and spared lines nearest to a card are also shown to the model beside the question (core/shots.js).
//
// Keys that change how a rule works:
// - classifier: nsfw | gore (thumbnail rules). Selects the score of the picture classifier chosen in the settings
//   (core/picmodels.js, setting media.thumbnails.model). The score is the probability that the picture belongs to the
//   category, so the rule has no "ask" line and no lexicon. A classifier answers only the categories it offers: a
//   model without a gore class leaves a gore rule silent. Every thumbnail rule needs one.
// - confirm: model. A word-list hit at or above `flag at` is not final when an on-device model is available. The
//   model is asked the rule's question too, and a clear "no" (below VETO_BELOW in sensitivity.js) overrules the hit.
//   This suits rules that flag an ideology but must spare what warns against it (Freemasonry, Communism), where both
//   sides use the same words. Without a model the word list decides alone. Needs an "ask" line.
// - spare words: <word list>. When the text of the card (title and channel) hits the list, a strong word-list hit of
//   the rule is lowered (SPARE_DROP in sensitivity.js) and the model decides. Meant for rules about books: a title
//   about the life or history of an author (biography, born, died, exile, "influence on") is not about the works the
//   Index forbade.
// - spare channel: <word list>. When the channel name of a card hits the list (Catholic, Apostolic, Carmel, ...), a
//   strong word-list hit is lowered to the top of the uncertain band: the model decides, and without a model the card
//   is not flagged. A video about an error on a Catholic channel is most likely a warning against it. Meant for rules
//   about errors, not about books.
const RULE_KEYS = new Set(['title', 'name', 'plain', 'group', 'example', 'spared', 'source', 'where', 'lexicon', 'gate', 'flag at', 'band', 'action', 'enabled', 'levels', 'confirm', 'spare channel', 'spare words', 'classifier']);

/** A line of examples may end in " @ <channel>": the title and the channel of the card it stands for. */
export function splitLine(line) {
  const s = String(line);
  const i = s.lastIndexOf(' @ ');
  if (i < 1) return { title: s, channel: '' };
  const channel = s.slice(i + 3).trim();
  return channel && channel.length <= 80 ? { title: s.slice(0, i).trim(), channel } : { title: s, channel: '' };
}

function stripComment(v) {
  return v.replace(/\s+#.*$/, '').trim();
}

function list(v) {
  return stripComment(v).split(',').map((x) => x.trim()).filter(Boolean);
}

/**
 * Parses rule text.
 * @returns {{pack: object, rules: object[], errors: {line:number,message:string}[]}}
 */
export function parseRules(text) {
  const errors = [];
  const pack = { id: '', version: 1, language: 'en', note: '' };
  const rules = [];
  let cur = null;
  let lastAsk = null;

  const fail = (line, message) => errors.push({ line, message });

  const lines = String(text ?? '').split(/\r?\n/);
  lines.forEach((rawLine, idx) => {
    const n = idx + 1;
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) return;

    const ruleHead = line.match(/^rule\s+([a-z0-9_]+)\s*(?:#.*)?$/);
    if (ruleHead) {
      cur = {
        id: ruleHead[1], title: ruleHead[1], name: '', plain: '', group: '', examples: [], spared: [], source: '', where: [], lexicon: [], asks: [], gate: null,
        flagAtRaw: null, flagAt: 0.7, band: null, actionRaw: null, action: {}, enabled: true, confirm: 'none', spareChannel: '', spareWords: '', classifier: '', line: n,
      };
      lastAsk = null;
      rules.push(cur);
      return;
    }
    if (/^rule\b/.test(line)) { fail(n, 'rule ids may only use lowercase letters, digits and underscores'); cur = null; return; }

    const kv = line.match(/^([a-z][a-z ]*?)\s*:\s*(.*)$/);
    if (!kv) { fail(n, 'cannot read this line'); return; }
    let key = kv[1].trim();
    const value = kv[2];

    if (!cur) {
      if (key === 'pack') pack.id = stripComment(value);
      else if (key === 'version') pack.version = Number(stripComment(value)) || 1;
      else if (key === 'language') pack.language = stripComment(value);
      else if (key === 'note') pack.note = value.trim();
      else fail(n, `unknown pack key "${key}"`);
      return;
    }

    const ask = key.match(/^ask (noul|score)$/);
    if (ask) {
      if (!value.trim()) { fail(n, 'a question is empty'); return; }
      lastAsk = { type: ask[1], question: value.trim(), levels: null };
      cur.asks.push(lastAsk);
      return;
    }
    if (!RULE_KEYS.has(key)) { fail(n, `unknown key "${key}" in rule ${cur.id}`); return; }

    switch (key) {
      case 'title': cur.title = value.trim(); break;
      case 'name': cur.name = value.trim(); break;
      case 'plain': cur.plain = value.trim(); break;
      case 'group': cur.group = stripComment(value); break;
      case 'example':
      case 'spared': {
        let text = '';
        try { text = readSample(value); } catch (e) { fail(n, `the b64: text of this ${key} line cannot be read`); break; }
        if (text) (key === 'example' ? cur.examples : cur.spared).push(text);
        break;
      }
      case 'source': cur.source = value.trim(); break;
      case 'where': cur.where = list(value); break;
      case 'lexicon': cur.lexicon = list(value); break;
      case 'gate': cur.gate = stripComment(value); break;
      case 'flag at': cur.flagAtRaw = stripComment(value); break;
      case 'band': { const b = Number(stripComment(value)); if (!(b >= 0 && b <= 1)) fail(n, `rule ${cur.id}: "band" must be a number between 0 and 1`); else cur.band = b; break; }
      case 'action': cur.actionRaw = stripComment(value); break;
      case 'enabled': cur.enabled = stripComment(value) !== 'false'; break;
      case 'confirm': cur.confirm = stripComment(value); break;
      case 'spare channel': cur.spareChannel = stripComment(value); break;
      case 'spare words': cur.spareWords = stripComment(value); break;
      case 'classifier': cur.classifier = stripComment(value); break;
      case 'levels':
        if (!lastAsk || lastAsk.type !== 'score') fail(n, '"levels" belongs under an "ask score" line');
        else lastAsk.levels = list(value);
        break;
      default: break;
    }
  });

  const seen = new Set();
  for (const r of rules) {
    if (seen.has(r.id)) fail(r.line, `duplicate rule id "${r.id}"`);
    seen.add(r.id);
    if (!r.name) r.name = r.title; // `name` defaults to `title`

    if (!r.where.length) fail(r.line, `rule ${r.id}: "where" is missing`);
    for (const w of r.where) if (!SURFACES.includes(w)) fail(r.line, `rule ${r.id}: unknown surface "${w}"`);
    if (r.classifier && !CATEGORIES.includes(r.classifier)) fail(r.line, `rule ${r.id}: "classifier" must be one of ${CATEGORIES.join(', ')}`);
    if (r.classifier && !r.where.every((w) => w === 'thumbnail')) fail(r.line, `rule ${r.id}: a picture classifier only looks at thumbnails`);
    if (!r.lexicon.length && !r.asks.length && !r.classifier) fail(r.line, `rule ${r.id}: needs a lexicon, an "ask" question or a "classifier"`);
    for (const a of r.asks) if (a.type === 'score' && (!a.levels || a.levels.length < 2)) fail(r.line, `rule ${r.id}: an "ask score" needs "levels" with at least two names`);

    const mediaWhere = r.where.filter((w) => MEDIA_SURFACES.includes(w));
    if (mediaWhere.length) {
      if (mediaWhere.length !== r.where.length) fail(r.line, `rule ${r.id}: a rule cannot look at both text and pictures; split it into two rules`);
      if (!r.classifier) fail(r.line, `rule ${r.id}: pictures are judged by a picture model, so it needs a "classifier" line`);
      if (r.lexicon.length) fail(r.line, `rule ${r.id}: word lists only work on text`);
      if (r.asks.length) fail(r.line, `rule ${r.id}: a picture model answers no questions: use "classifier", not "ask"`);
    }
    if (r.gate === null) r.gate = r.lexicon.length ? 'lexicon' : 'always';
    if (r.gate !== 'lexicon' && r.gate !== 'always') fail(r.line, `rule ${r.id}: gate must be "lexicon" or "always"`);
    if (r.confirm !== 'model' && r.confirm !== 'none') fail(r.line, `rule ${r.id}: confirm must be "model" or "none"`);
    else if (r.confirm === 'model' && !r.asks.some((a) => a.type === 'noul')) fail(r.line, `rule ${r.id}: "confirm: model" needs an "ask noul" question to ask`);
    else if (r.confirm === 'model' && !r.lexicon.length) fail(r.line, `rule ${r.id}: "confirm: model" confirms word-list hits, so it needs a lexicon`);
    if (r.spareChannel && !r.lexicon.length) fail(r.line, `rule ${r.id}: "spare channel" lowers word-list hits, so it needs a lexicon`);
    if (r.spareChannel && !/^[a-z0-9_]+$/.test(r.spareChannel)) fail(r.line, `rule ${r.id}: "spare channel" names a word list (letters, digits and underscores)`);
    if (r.spareWords && !r.lexicon.length) fail(r.line, `rule ${r.id}: "spare words" lowers word-list hits, so it needs a lexicon`);
    if (r.spareWords && !/^[a-z0-9_]+$/.test(r.spareWords)) fail(r.line, `rule ${r.id}: "spare words" names a word list (letters, digits and underscores)`);

    // A score question without usable levels was reported above and is ignored here.
    const scoreAsk = r.asks.find((a) => a.type === 'score' && a.levels && a.levels.length >= 2);
    r.levels = scoreAsk ? scoreAsk.levels : null;
    if (r.flagAtRaw === null) {
      r.flagAt = scoreAsk ? 1 : 0.7;
      r.flagAtLabel = scoreAsk ? scoreAsk.levels[scoreAsk.levels.length - 1] : '0.7';
    } else if (scoreAsk && Number.isNaN(Number(r.flagAtRaw))) {
      const i = scoreAsk.levels.indexOf(r.flagAtRaw);
      if (i < 0) fail(r.line, `rule ${r.id}: "flag at" must be one of ${scoreAsk.levels.join(', ')}`);
      r.flagAt = i < 0 ? 1 : i / (scoreAsk.levels.length - 1);
      r.flagAtLabel = r.flagAtRaw;
    } else {
      const v = Number(r.flagAtRaw);
      if (!(v >= 0 && v <= 1)) fail(r.line, `rule ${r.id}: "flag at" must be a number between 0 and 1`);
      r.flagAt = Math.min(1, Math.max(0, v || 0));
      r.flagAtLabel = String(r.flagAt);
    }

    // Resolve the action for each surface of the rule.
    const explicit = {};
    let bare = null;
    if (r.actionRaw) {
      for (const part of r.actionRaw.split(',').map((x) => x.trim()).filter(Boolean)) {
        const eq = part.match(/^([a-z-]+)\s*=\s*([a-z-]+)$/);
        if (eq) {
          if (!SURFACES.includes(eq[1])) fail(r.line, `rule ${r.id}: unknown surface "${eq[1]}" in action`);
          else if (!ACTIONS[eq[1]].includes(eq[2])) fail(r.line, `rule ${r.id}: action "${eq[2]}" is not valid for ${eq[1]}`);
          else explicit[eq[1]] = eq[2];
        } else if (/^[a-z-]+$/.test(part)) bare = part;
        else fail(r.line, `rule ${r.id}: cannot read action "${part}"`);
      }
    }
    if (bare && !SURFACES.some((s) => ACTIONS[s].includes(bare))) fail(r.line, `rule ${r.id}: unknown action "${bare}"`);
    for (const s of r.where) {
      if (!SURFACES.includes(s)) continue;
      r.action[s] = explicit[s] || (s === 'related' && explicit['feed-card']) || (bare && ACTIONS[s].includes(bare) ? bare : DEFAULT_ACTION[s]);
    }
  }

  return { pack, rules, errors };
}
