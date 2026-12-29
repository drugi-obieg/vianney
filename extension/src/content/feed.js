// Feed filter: finds the cards on the page, asks the engine about them, applies the action and logs the result.

import { findCards, extractMeta, cardSurface } from './discover.js';
import { applyCardAction, clearCard, ensureStyle, setCardTags, DEFAULT_CARD_TAGS } from './actions.js';
import { listVerdict } from '../core/lists.js';
import { onNavigated } from '../shared/nav.js';
import { N_ } from '../shared/i18n.js';
import { JobQueue } from '../shared/queue.js';

// Scan scheduling.
// - A change joins the scan that is already due instead of postponing it (no debounce). YouTube changes the page
//   continuously while it renders, so a debounce would never fire.
// - The scan runs in requestAnimationFrame, right before the next paint, so a card flagged by the word lists is hidden
//   before it is drawn.
// - A scan waits until about three times its own cost has passed since the previous one, which keeps the filter under
//   about a quarter of the CPU on a busy page.
// - The model works through a queue of its own. A scan never waits for it: YouTube also puts other videos into cards that
//   are already on the page, and the word lists must see those at once.
const HIDDEN_TAB_MS = 250; // requestAnimationFrame does not run in a hidden tab
const HEARTBEAT_MS = 1500;
const CONCURRENCY = 3;

// Reasons that decide() returns besides rule names. They stay English in data-vianney-reason; the badge that shows one
// calls t() on it (actions.js). N_() marks them for the translation tools.
export const REASONS = [N_('Blocked'), N_('Music video')];

export class FeedFilter {
  /**
   * @param {{engine: object, log: Function, getSettings: Function, onCards?: Function}} deps
   */
  constructor({ engine, log, getSettings, onCards }) {
    this.engine = engine;
    this.log = log;
    this.getSettings = getSettings;
    this.onCards = onCards || (() => {});
    this.seen = new WeakMap(); // card element -> its last job {card, meta, surface, sig}: what was judged or is being judged
    this.timer = null;
    this.raf = 0;
    this.tags = new Set(DEFAULT_CARD_TAGS);  // tag names of cards: the defaults cover the first paint, the rest are learned (see actions.js)
    this.queue = new JobQueue(CONCURRENCY, (job) => this.handle(job));   // cards that a model could still flag
    this.lastScanMs = 0;     // how long the last scan took, for diagnostics
    this.lastScanEnd = 0;
    this.observer = new MutationObserver(() => this.schedule());
    this.heartbeat = null;
  }

  /**
   * Counts the cards hidden or blanked right now by a title rule, a list or a thumbnail check.
   * Counted live because pictures are judged later than titles.
   */
  get hiddenCount() {
    return document.querySelectorAll('[data-vianney-state="hide"], [data-vianney-state="blank"], [data-vianney-thumb="hide"], [data-vianney-thumb="blank"]').length;
  }

  start() {
    ensureStyle();
    setCardTags(this.tags);
    document.documentElement.setAttribute('data-vianney-armed', '');
    try {
      chrome.storage.local.get('cardTags').then(({ cardTags }) => {
        if (Array.isArray(cardTags)) { for (const t of cardTags) this.tags.add(t); setCardTags(this.tags); }
      }).catch(() => {});
    } catch (e) { /* the extension was reloaded */ }
    // childList catches new cards. attributes and characterData catch titles that are filled in after the card exists
    // (a title attribute or the text of a heading).
    this.observer.observe(document.documentElement, {
      childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['title', 'aria-label', 'href'],
    });
    onNavigated(() => this.schedule(0));
    // safety net for changes that no observer reports
    this.heartbeat = setInterval(() => { if (document.visibilityState === 'visible') this.schedule(); }, HEARTBEAT_MS);
    this.schedule(0);
  }

  stop() {
    clearInterval(this.heartbeat);
    document.documentElement.removeAttribute('data-vianney-armed');
    this.observer.disconnect();
    for (const el of document.querySelectorAll('[data-vianney-state]')) clearCard(el);
  }

  /** Discards earlier verdicts (rules or settings changed) and evaluates every card again. */
  refilter() {
    this.seen = new WeakMap();
    this.queue.clear();
    for (const el of document.querySelectorAll('[data-vianney-state]')) clearCard(el);
    this.schedule(0);
  }

  schedule(delay) {
    if (this.timer || this.raf) return; // a scan is already due: this change joins it
    const wait = delay !== undefined ? delay : Math.max(0, this.lastScanMs * 3 - (performance.now() - this.lastScanEnd));
    const run = () => {
      cancelAnimationFrame(this.raf);
      clearTimeout(this.timer);
      this.raf = 0;
      this.timer = null;
      this.scan();
    };
    const arm = () => {
      this.timer = setTimeout(run, HIDDEN_TAB_MS);       // a hidden tab never gets the frame
      this.raf = requestAnimationFrame(run);              // the usual case: right before the next paint
    };
    if (wait > 4) this.timer = setTimeout(() => { this.timer = null; arm(); }, wait);
    else arm();
  }

  scan() {
    const t0 = performance.now();
    try {
      const s = this.getSettings();
      const armed = !!s.enabled && (s.surfaces.feed !== false || s.surfaces.related !== false);
      document.documentElement.toggleAttribute('data-vianney-armed', armed); // when off, no card is held back
      if (!s.enabled) return;
      const cards = findCards();
      this.onCards(cards); // the thumbnail check has its own switch, independent of the title filter
      const todo = [];
      for (const card of cards) {
        const surface = cardSurface(card.el);       // a list or search result, or a recommendation next to the video being watched
        if (s.surfaces[surface === 'related' ? 'related' : 'feed'] === false) continue;
        const meta = extractMeta(card);
        const sig = card.id + '|' + meta.title + '|' + meta.channel + '|' + surface + (meta.music ? '|music' : '');   // music badges can be drawn after the title
        const last = this.seen.get(card.el);
        if (last && last.sig === sig) continue;
        const job = { card, meta, surface, sig };
        this.seen.set(card.el, job);
        todo.push(job);
      }
      // Synchronously, before the next paint: the lists and the word lists. A card they flag is never shown.
      const later = [];
      for (const job of todo) {
        try { if (!this.applyQuick(job)) later.push(job); } catch (e) { console.warn('[vianney] card failed', e); }
      }
      this.release(cards);
      for (const job of later) this.queue.push(job);
    } finally {
      this.lastScanMs = Math.round(performance.now() - t0);
      this.lastScanEnd = performance.now();
    }
  }

  /** Whether the card still shows what the job is about: not another video, and the rules have not changed. */
  current(job) { return this.seen.get(job.card.el) === job; }

  /** Applies the allow and block lists and the music mark. They take precedence over every rule. */
  decide(card, meta) {
    const s = this.getSettings();
    const listed = listVerdict(s.lists, { id: card.id, channel: meta.channel, handle: meta.handle, channelId: meta.channelId });
    if (listed === 'allow') return { skip: true };
    if (listed === 'deny') return { action: 'hide', reason: 'Blocked', via: 'list' };
    if (s.cleanup && s.cleanup.music === true && meta.music) return { action: 'hide', reason: 'Music video', via: 'mark' };   // YouTube's own music mark (option "Music videos" under Clean up)
    return null;
  }

  /** Marks the cards as looked at, so they may be shown (a flagged card is hidden by its state), and learns tags. */
  release(cards) {
    let grew = false;
    for (const c of cards) {
      if (!c.el.hasAttribute('data-vianney-seen')) c.el.setAttribute('data-vianney-seen', '');
      const tag = c.el.tagName.toLowerCase();
      if (tag.includes('-') && !this.tags.has(tag)) { this.tags.add(tag); grew = true; }
    }
    if (grew) {
      setCardTags(this.tags);
      try { chrome.storage.local.set({ cardTags: [...this.tags] }).catch(() => {}); } catch (e) { /* the extension was reloaded */ }
    }
  }

  /**
   * Applies everything that needs no model, synchronously.
   * @returns {boolean} true when the card is fully decided; false when a model could still flag it (handle() asks it)
   */
  applyQuick({ card, meta, surface }) {
    if (!meta.title && !meta.channel) return true; // no text to judge yet; the signature changes when the title arrives
    const decided = this.decide(card, meta);
    if (decided && decided.skip) { clearCard(card.el); return true; }
    if (decided) {
      applyCardAction(card.el, decided.action, decided.reason);
      this.log({ surface, id: card.id, title: meta.title, channel: meta.channel, ps: decided.top ? { [decided.top.ruleId]: decided.top.p } : {}, flagged: decided.top ? [decided.top.ruleId] : [], uncertain: [], action: decided.action, via: decided.via, hits: [] });
      return true;
    }
    const verdict = this.engine.evaluateQuick(meta, surface);
    if (verdict.top && verdict.action) applyCardAction(card.el, verdict.action, verdict.top.title);
    else clearCard(card.el);
    if (verdict.undecided) return false;
    this.logVerdict(card, meta, verdict, surface);
    return true;
  }

  /** The slow path for cards that a model could still flag. */
  async handle(job) {
    const { card, meta, surface } = job;
    if (!this.current(job)) return;
    if (!card.el.isConnected) { this.seen.delete(card.el); return; }      // judged again if it comes back
    const verdict = await this.engine.evaluate(meta, surface);
    if (!this.current(job)) return;
    // The lists can change while the model works (a click on "Allow this channel" evaluates every card again, but this
    // answer is still on its way). The lists win over every answer, so they are checked again before it is used.
    const decided = this.decide(card, meta);
    if (decided) {
      if (decided.skip) clearCard(card.el); else applyCardAction(card.el, decided.action, decided.reason);
      return;
    }
    if (verdict.top && verdict.action) applyCardAction(card.el, verdict.action, verdict.top.title);
    else clearCard(card.el);
    this.logVerdict(card, meta, verdict, surface);
  }

  logVerdict(card, meta, verdict, surface) {
    const top = verdict.top;
    const uncertain = verdict.results.filter((r) => r.uncertain).map((r) => r.ruleId);
    if (top || uncertain.length || Object.keys(verdict.ps).length) {
      this.log({
        surface, id: card.id, title: meta.title, channel: meta.channel,
        ps: verdict.ps, flagged: verdict.flagged.map((r) => r.ruleId), uncertain,
        action: top ? verdict.action : null, via: top ? top.via : null,
        hits: verdict.results.filter((r) => r.hits.length).map((r) => ({ rule: r.ruleId, hits: r.hits.map((h) => h.text) })),
      });
    }
  }
}
