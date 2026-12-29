// Posts, comments, messages and search results of other websites. The filter list (rules/websites.txt and the user's own,
// core/sitefilters.js) says which parts of a page are such pieces; each is judged as a whole by all rules, as YouTube's cards
// and comments are (core/pieces.js), and then hidden, blurred or dimmed (site.css). The first click on a blurred or dimmed
// piece shows it.
// The list also names parts that are always hidden and parts that are left alone.

import { JobQueue } from '../shared/queue.js';
import { questionsOf, lookOf, strongest } from '../core/pieces.js';
import { t } from '../shared/i18n.js';

const TITLE = 'h1, h2, h3, h4, [role="heading"], [slot="title"], a.title, .title > a, .titleline > a, .snippet-title, [data-testid="result-title-a"]';
const NO_TITLE = '[aria-labelledby*="message-username"], .visually-hidden, .sr-only';      // the name over a chat message; headings for screen readers only
const NAME = '[data-testid="User-Name"], .hnuser, a.author, a.subreddit, [slot="authorName"], [data-testid="subreddit-name"], a[href^="/r/"], a[href^="/@"], a[href^="/profile/"], cite';
const NOT_TEXT = 'script, style, noscript, textarea, input, select, svg, [data-vianney-ui]';
const SLICE_MS = 12;
const ASKS_PER_PAGE = 300;           // pieces per page that the text model is asked about
const AT_ONCE = 2;
const NEAR = '800px 0px';            // the model is asked about a piece when it comes this near to the screen

const clean = (s) => s.replace(/\s+/g, ' ').trim();

/** The selectors that this browser understands, as one. */
export function joined(selectors) {
  const probe = document.createDocumentFragment();
  return selectors.filter((s) => { try { probe.querySelector(s); return true; } catch (e) { return false; } }).join(', ');
}

/** The text of a piece: without the pieces inside it, and as it was before words were masked. */
export function readPiece(el, selector, original) {
  const parts = [];
  let heading = [...el.querySelectorAll(TITLE)].find((h) => !h.matches(NO_TITLE) && h.closest(selector) === el && clean(h.textContent)) || null;
  if (el.getAttribute('post-title')) heading = null;                                    // Reddit writes the title into the element itself
  const titleParts = [];
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, (n) => (n.nodeType === 1 && (n.matches(NOT_TEXT) || n.matches(selector)) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT));
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.nodeType !== 3) continue;
    (heading && heading.contains(n) ? titleParts : parts).push(original(n));
  }
  const names = [...el.querySelectorAll(NAME)].filter((n) => n.closest(selector) === el).slice(0, 3).map((n) => clean(n.textContent).slice(0, 80));
  return { title: clean(el.getAttribute('post-title') || titleParts.join('')).slice(0, 400), body: clean(parts.join(' ')), name: [...new Set(names)].filter(Boolean).join(' ') };
}

export class PieceGuard {
  /** @param {{getSettings: Function, found: Function, original: (node: Text) => string, getEngine: () => Promise<object>}} deps getEngine: an engine with all rules, made when the first piece appears */
  constructor({ getSettings, found, original, getEngine }) {
    this.getSettings = getSettings;
    this.found = found;
    this.original = original;
    this.getEngine = getEngine;
    this.engine = null;
    this.near = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        this.near.unobserve(e.target);
        const job = this.seen.get(e.target);
        if (job && job.open && this.asks > 0) { this.asks--; this.queue.push(job); }
      }
    }, { rootMargin: NEAR });
    this.setFilters({ check: [], hide: [], skip: [] });
  }

  setFilters({ check, hide, skip }) {
    this.reset();
    this.check = this.getSettings().sites.feeds ? joined(check) : '';
    this.hide = joined(hide);
    this.skip = joined(skip);
  }

  /** Forgets every verdict: after a change of rules, settings or filters. */
  reset() {
    for (const el of document.querySelectorAll('[data-vianney-post]')) this.look(el, null);
    this.seen = new WeakMap();       // piece -> its last job
    this.todo = new Set();
    this.asks = ASKS_PER_PAGE;
    if (this.queue) this.queue.clear();
    this.near.disconnect();
    this.queue = new JobQueue(AT_ONCE, (job) => this.ask(job));
  }

  /** Whether a node lies in a part that is checked as one piece (then its links are not judged one by one). */
  covers(el) { return !!this.check && !!el.closest(this.check); }

  add(node) {
    const el = node.nodeType === 1 ? node : node.parentElement;
    if (!el || (!this.check && !this.hide)) return;
    if (this.hide && node.nodeType === 1) for (const x of this.within(el, this.hide)) this.look(x, 'hide');
    if (!this.check) return;
    const around = el.closest(this.check);
    if (around) this.todo.add(around);
    if (node.nodeType === 1) for (const x of this.within(el, this.check)) this.todo.add(x);
  }

  within(el, selector) { return [...(el.matches(selector) ? [el] : []), ...el.querySelectorAll(selector)]; }

  /** Judges what was found, one slice now (before the browser draws it), the rest in later turns. */
  run() {
    if (!this.todo.size) return;
    if (!this.engine) {
      if (!this.asked) { this.asked = true; this.getEngine().then((engine) => { this.asked = false; this.engine = engine; if (engine) this.run(); }); }
      return;
    }
    const end = performance.now() + SLICE_MS;
    for (const el of this.todo) {
      if (performance.now() > end) break;
      this.todo.delete(el);
      if (el.isConnected) this.judge(el);
    }
    if (this.todo.size && !this.timer) this.timer = setTimeout(() => { this.timer = 0; this.run(); }, 8);
  }

  judge(el) {
    if ((this.skip && el.closest(this.skip)) || (this.hide && el.closest(this.hide))) return;
    const piece = readPiece(el, this.check, this.original);
    const key = `${piece.title}\n${piece.name}\n${piece.body}`;
    const last = this.seen.get(el);
    if (last && last.key === key) return;
    const mask = this.getSettings().sites.words ? (text) => this.engine.maskText(text, '') : undefined;
    const job = { el, key, piece, questions: questionsOf(piece, mask) };
    this.seen.set(el, job);
    if (el.dataset.vianneyPost === 'shown' && last && last.piece.title === piece.title && piece.body.startsWith(last.piece.body.slice(0, 200))) return;     // only the time or the number of likes changed
    const verdicts = job.questions.map((q) => this.engine.evaluateQuick(q.item, q.surface));
    this.apply(job, verdicts);
    job.open = verdicts.some((v) => v.undecided);
    if (job.open) { this.near.unobserve(el); this.near.observe(el); }           // tells at once whether it is near
  }

  async ask(job) {
    if (this.seen.get(job.el) !== job || !job.el.isConnected) return;
    const verdicts = [];
    for (const q of job.questions) verdicts.push(await this.engine.evaluate(q.item, q.surface));
    if (this.seen.get(job.el) === job && job.el.dataset.vianneyPost !== 'shown') this.apply(job, verdicts);
  }

  apply(job, verdicts) {
    const worst = strongest(verdicts.map((v, i) => lookOf(this.engine, job.questions[i], v)));
    this.look(job.el, worst && worst.look, worst && worst.top);
    if (!worst) return;
    const { top } = worst;
    this.found({ ruleId: top.ruleId, p: top.p, text: job.piece.title || job.piece.body });
  }

  look(el, look, top) {
    if (!look) { delete el.dataset.vianneyPost; if (el.dataset.vianneyTitle) { delete el.dataset.vianneyTitle; el.removeAttribute('title'); } return; }
    el.dataset.vianneyPost = look;
    if (top && look !== 'hide' && !el.title) { el.title = t('{rule}. Click to show.', { rule: t(top.title) }); el.dataset.vianneyTitle = '1'; } // i18n-dynamic: the inner t() translates a rule name
  }

  /** The first click on a blurred or dimmed piece shows it. Returns whether the click was used up. */
  reveal(target) {
    const el = target.closest('[data-vianney-post="blur"], [data-vianney-post="dim"]');
    if (!el) return false;
    this.look(el, null);
    el.dataset.vianneyPost = 'shown';
    return true;
  }
}
