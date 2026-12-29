// A piece of another website (a post, a comment, a message, a search result) judged as a whole, like a video card or a
// comment on YouTube. Pure functions; content/pieces.js finds the pieces in the page and applies the result.

const SHORT_TITLE = 25;              // a heading this short is often only a name or a time
const SHORT_BODY = 300;              // a text this short is a subject by itself, like a title
export const MAX_BODY = 6000;

/** What an action of the rules means for a piece. */
const LOOK = { hide: 'hide', blank: 'hide', dim: 'dim', label: 'dim', blur: 'blur' };
const RANK = { hide: 3, blur: 2, dim: 1 };

/**
 * The questions a piece raises: its title is judged by the rules for titles; its text by those for comments. A short text
 * without a real title is judged both ways, but handled like a comment: blurred, not removed.
 * @param {{title: string, body: string, name: string}} piece name: author, group or website; a Catholic one is spared like a Catholic channel
 * @param {(text: string) => string} mask takes out the words that are masked in the page anyway
 */
export function questionsOf({ title, body, name }, mask = (s) => s) {
  const text = mask(body).slice(0, MAX_BODY);
  const out = [];
  const real = title.length >= SHORT_TITLE || (title && body.length > SHORT_BODY);
  if (real) out.push({ surface: 'feed-card', item: { title, channel: name } });
  else if (body.length <= SHORT_BODY && (title || body)) out.push({ surface: 'feed-card', item: { title: `${title} ${text}`.trim(), channel: name }, asComment: !!body });
  if (text.trim().length > 2) out.push({ surface: 'comment', item: { text } });
  return out;
}

/** How a verdict changes the look of the piece: {look, top} or null. */
export function lookOf(engine, question, verdict) {
  if (!verdict || !verdict.top) return null;
  const action = question.asComment ? (rule(engine, verdict).where.includes('comment') ? engine.actionFor(rule(engine, verdict), 'comment') : 'blur') : verdict.action;
  return { look: LOOK[action] || 'blur', top: verdict.top };
}
const rule = (engine, verdict) => engine.rules.find((r) => r.id === verdict.top.ruleId) || { where: [] };

/** The stronger of several looks. */
export const strongest = (looks) => looks.filter(Boolean).reduce((best, l) => (!best || RANK[l.look] > RANK[best.look] ? l : best), null);
