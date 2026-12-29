// Turns an element the user clicked into a CSS selector that also finds the parts like it: all posts of a feed, all
// results of a search. Used by content/picker.js. Works on DOM elements, but needs no layout.

const MARKS = ['data-testid', 'data-test-id', 'data-test', 'data-qa', 'data-type', 'data-component-type', 'data-layout', 'itemprop', 'role'];
const LEVELS = 24;

const quote = (value) => `"${value.replace(/["\\]/g, '\\$&')}"`;
const name = (s) => (globalThis.CSS && CSS.escape ? CSS.escape(s) : s.replace(/[^\w-]/g, '\\$&'));

/** Class names that a build tool made up ("css-1dbjc4n", "x1yztbdb", "sc-bdVaJa") change with every release of the website. */
export const madeUp = (c) => /^(?:css|sc|jsx?|jss|emotion|styled)-/.test(c) || /^[a-z]{1,3}\d[a-z\d]{4,}$/.test(c) || (/\d/.test(c) && /[a-z]/i.test(c) && !/^[a-z]+(?:[-_][a-z]+)*[-_]?\d{1,2}$/i.test(c)) || (/[a-z][A-Z]/.test(c) && c.length <= 7) || /^[^aeiouAEIOU]{5,}$/.test(c);

/** Selectors for one element, the ones that are likely to last first. */
export function candidates(el) {
  const tag = el.localName;
  const out = [];
  if (tag.includes('-')) out.push(tag);
  for (const attr of MARKS) {
    const v = el.getAttribute(attr);
    if (!v || v.length > 80 || (attr === 'role' && !/^(?:article|listitem|row|option)$/.test(v))) continue;
    out.push(`${attr === 'role' ? tag : ''}[${attr}=${quote(v)}]`);
    const stem = /^(.{3,}?[-_:])[^-_:]*[\d.@][^]*$/.exec(v) || /^(.{6,}[-_:])[^-_:]+$/.exec(v);
    if (stem) out.push(`[${attr}^=${quote(stem[1])}]`);
  }
  if (el.getAttribute('aria-posinset')) out.push(`${tag}[aria-posinset]`);
  const id = /^(\D{3,}?[-_:]?)\d[\w-]*$/.exec(el.id || '');
  if (id) out.push(`${tag}[id^=${quote(id[1])}]`);
  const classes = [...el.classList].filter((c) => c.length < 60);
  const lasting = classes.filter((c) => !madeUp(c));
  for (let i = 0; i < lasting.length && i < 6; i++) for (let k = i + 1; k < lasting.length && k < 6; k++) out.push(`${tag}.${name(lasting[i])}.${name(lasting[k])}`);
  for (const c of lasting.slice(0, 8)) out.push(`${tag}.${name(c)}`);
  const parent = el.parentElement;
  const under = parent && (parent.id && !/\d/.test(parent.id) ? `#${name(parent.id)}` : [...parent.classList].filter((c) => !madeUp(c)).map((c) => `${parent.localName}.${name(c)}`)[0]);
  if (under) out.push(`${under} > ${tag}`);
  if (/^(?:article|li|tr)$/.test(tag)) out.push(tag);
  for (const c of classes.filter(madeUp).slice(0, 4)) out.push(`${tag}.${name(c)}`);
  return [...new Set(out)];
}

/** The way from the page to one element, for a part that is not repeated. */
function path(el) {
  if (el.id && !/\d{3}/.test(el.id)) return `#${name(el.id)}`;
  const parent = el.parentElement;
  if (!parent || parent.localName === 'html') return el.localName;
  const same = [...parent.children].filter((x) => x.localName === el.localName);
  return `${path(parent)} > ${el.localName}${same.length > 1 ? `:nth-of-type(${same.indexOf(el) + 1})` : ''}`;
}

/** A selector for the element and the parts like it: the first candidate that finds several of the same kind. */
export function selectorFor(el, root = el.ownerDocument) {
  let best = null;
  for (const selector of candidates(el)) {
    let found;
    try { found = [...root.querySelectorAll(selector)]; } catch (e) { continue; }
    if (!found.includes(el)) continue;
    // parts that lie in each other are no list, unless the mark is a clear one (answers inside answers)
    if (!/^\[data-|^[a-z]+-[\w-]+$/.test(selector) && found.some((x) => x !== el && (x.contains(el) || el.contains(x)))) continue;
    if (found.length >= 3) return { selector, count: found.length };
    if (!best || found.length > best.count) best = { selector, count: found.length };
  }
  return best || { selector: path(el), count: 1 };
}

/** How many of the matching parts stand in one list with the element: under the same parent, or each in frames of its own. */
function neighbors(el, found) {
  let mine = el;
  let theirs = found;
  for (let depth = 1; depth <= 6; depth++) {
    mine = mine.parentElement;
    if (!mine || mine.localName === 'html') return { count: 0 };
    theirs = theirs.map((x) => x && x.parentElement);
    const count = theirs.filter((x) => x === mine).length;
    if (count >= 3) return { count, list: mine };
  }
  return { count: 0 };
}

/**
 * The parts around a point of the page, from small to large, and the one that is most likely meant: the largest one
 * that still has many neighbors of its kind in one list (a post in a feed, not a paragraph in it, nor a section of the page).
 * @returns {{levels: {el: Element, selector: string, count: number}[], start: number}}
 */
export function levelsAt(el) {
  const levels = [];
  for (let x = el; x && x.parentElement && x.localName !== 'body' && levels.length < LEVELS; x = x.parentElement) {
    const level = { el: x, ...selectorFor(x) };
    const last = levels[levels.length - 1];
    if (last && x.children.length === 1 && last.count === level.count && last.count > 1) levels[levels.length - 1] = level;     // a frame around the same thing
    else levels.push(level);
  }
  let start = Math.max(0, levels.findIndex((l) => l.count >= 3));
  const inList = levels.map((l) => {
    if (l.count < 3) return 0;
    const { count, list } = neighbors(l.el, [...l.el.ownerDocument.querySelectorAll(l.selector)]);
    const [w, h] = [l.el.offsetWidth, l.el.offsetHeight];
    return w >= 160 && h >= 12 && list && h <= 0.7 * list.offsetHeight ? count : 0;
  });
  const enough = 0.4 * Math.max(...inList);
  if (enough) start = inList.findLastIndex((n) => n >= enough);
  return { levels, start };
}
