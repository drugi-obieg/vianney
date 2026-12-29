// Decision engine: a deterministic word-list stage first, a model only where the word lists cannot decide.
//
// Cascade for one rule and one piece of text (plan.md section 4.2):
//   1. Lexicon hits give p_lex, the heaviest weight among the hits (0 without a hit).
//   2. If p_lex reaches the rule's flag-at level, the rule fires and no model is asked.
//      A rule with `confirm: model` also asks a model when one is available, and a clear "no" overrules the hit.
//      Without a model the word list decides alone.
//   3. Otherwise, if the rule has questions, a backend is available and the gate allows it,
//      the model answers and its answer becomes p.
//      Gate "lexicon" asks only after at least one cue; gate "always" asks every time.
//   4. Without a model the weak p_lex stands, so weak cues only flag when the user lowers the slider.
// The same text, rules, settings and backend answers always give the same verdict.

import { tokenize, hashText, maskTokens } from './text.js';
import { makeMatcher, maxWeight } from './lexicon.js';
import { flagAtFor, uncertainFloor, isFlagged, VETO_BELOW, SPARE_DROP } from './sensitivity.js';
import { withExamples } from './shots.js';
import { ACTIONS } from './rules.js';
import { modelSetting, offers } from './picmodels.js';

const SEVERITY = { hide: 5, blank: 4, 'warn-overlay': 4, 'skip-segment': 4, blackout: 3.5, blur: 3, 'mute-word': 3, 'censor-caption': 2, dim: 2, label: 1 };

export function strongestAction(actions) {
  return actions.reduce((best, a) => (!best || (SEVERITY[a] || 0) > (SEVERITY[best] || 0) ? a : best), null);
}

/**
 * @typedef {{askNoul?: Function, askScore?: Function, enabled?: boolean}} Backend
 */
export class Engine {
  /**
   * @param {{rules: object[], lexicons: Record<string, object>, settings?: object, backend?: Backend|null}} opts
   */
  constructor({ rules, lexicons, settings = {}, backend = null }) {
    this.rules = rules;
    this.settings = settings;
    this.backend = backend;
    this.matcher = makeMatcher(lexicons);
    this.cache = new Map();
  }

  setSettings(settings) {
    this.settings = settings || {};
  }

  setBackend(backend) {
    this.backend = backend;
    this.cache.clear();
  }

  /**
   * Action taken when a rule flags on a surface: the user's choice in the settings (settings.actions[ruleId][surface])
   * if this surface supports it, otherwise the action written in the rule.
   */
  actionFor(rule, surface) {
    const mine = this.settings.actions && this.settings.actions[rule.id] && this.settings.actions[rule.id][surface];
    return mine && ACTIONS[surface] && ACTIONS[surface].includes(mine) ? mine : rule.action[surface];
  }

  isEnabled(rule) {
    const o = this.settings.ruleEnabled ? this.settings.ruleEnabled[rule.id] : undefined;
    return o === undefined ? rule.enabled : !!o;
  }

  /** The picture classifier (core/picmodels.js) that answers the thumbnail rules: the one in the settings, or the default. */
  mediaModel() {
    return modelSetting(this.settings);
  }

  /**
   * The enabled rules of a surface. For thumbnails, only rules with a `classifier:` category that the chosen model offers
   * (a model without a gore class skips a gore rule).
   */
  rulesFor(surface) {
    const rules = this.rules.filter((r) => r.where.includes(surface) && this.isEnabled(r));
    if (surface !== 'thumbnail') return rules;
    const model = this.mediaModel();
    return rules.filter((r) => r.classifier && offers(model, r.classifier));
  }

  textFor(item, surface) {
    if (surface === 'subtitles' || surface === 'comment') return item.text || '';
    if (surface === 'watch-meta') return [item.title, item.channel, item.description, item.keywords].filter(Boolean).join('\n');
    return [item.title, item.channel].filter(Boolean).join('\n');
  }

  modelUsable() {
    return !!this.backend && this.backend.enabled !== false;
  }

  /** Number of examples per side shown beside a question (settings.ai.shots; 0 when the settings do not set it). */
  shots() {
    const n = this.settings && this.settings.ai ? Number(this.settings.ai.shots) : 0;
    return Number.isFinite(n) ? n : 0;
  }

  /** The yes/no question as sent to the model: the rule's own, then its nearest examples and spared lines (core/shots.js). */
  questionFor(rule, q, text, leaveOut) {
    return q.type === 'noul' ? withExamples(q.question, rule, { shots: this.shots(), text, leaveOut }) : q.question;
  }

  /**
   * Asks the model all questions of a rule; the highest p wins. Returns {p} or {error}.
   * `leaveOut` is a line of the rule that is not shown as an example.
   */
  async ask(rule, text, leaveOut = null) {
    const key = `${rule.id}|${hashText(text)}|${this.shots()}|${leaveOut ? hashText(leaveOut) : ''}`;
    if (this.cache.has(key)) return this.cache.get(key);
    let best = null;
    let error = null;
    for (const q of rule.asks) {
      let r;
      try {
        if (q.type === 'noul') r = await this.backend.askNoul(this.questionFor(rule, q, text, leaveOut), text);
        else r = await this.backend.askScore(q.question, q.levels, text);
      } catch (e) {
        r = { p: null, error: String((e && e.name) || e) };
      }
      if (r && typeof r.p === 'number') best = best === null ? r.p : Math.max(best, r.p);
      else if (r && r.error) error = r.error;
    }
    const out = best === null ? { p: null, error: error || 'unavailable' } : { p: best };
    if (best !== null) this.cache.set(key, out);
    return out;
  }

  /**
   * Deterministic stage of one rule: what the word lists say, and whether a model could still change the answer.
   * `channel` is the channel name of the card. A strong hit is lowered to just under the flag level,
   * into the band where a model decides (with no model it is not flagged), when:
   * - the rule has `spare channel` and the channel name hits that word list (a Catholic channel);
   * - the text hits the rule's `spare words` list (for example text about an author's life, not the author's books).
   */
  lexiconStage(rule, text, channel = '') {
    const tokens = tokenize(text);
    const hits = rule.lexicon.length ? this.matcher.match(tokens, rule.lexicon) : [];
    let pLex = maxWeight(hits);
    const flagAt = flagAtFor(rule, this.settings);
    let channelSpared = false;
    let wordsSpared = false;
    if (pLex >= flagAt - 1e-9) {
      if (rule.spareChannel && channel && this.matcher.match(tokenize(channel), [rule.spareChannel]).length) channelSpared = true;
      if (rule.spareWords && this.matcher.match(tokens, [rule.spareWords]).length) wordsSpared = true;
      if (channelSpared || wordsSpared) pLex = Math.min(pLex, flagAt - SPARE_DROP);
    }
    const low = uncertainFloor(flagAt, rule.band === null ? undefined : rule.band);
    // The model is asked only inside the uncertain band (or always, for gate "always" rules).
    const needsModel = rule.asks.length > 0 && pLex < flagAt - 1e-9
      && (rule.gate === 'always' || (hits.length > 0 && pLex >= low - 1e-9));
    // a strong hit that the rule wants the model to look at too (`confirm: model`): the model may overrule it
    const needsConfirm = rule.confirm === 'model' && rule.asks.length > 0 && hits.length > 0 && pLex >= flagAt - 1e-9;
    return { tokens, hits, pLex, flagAt, low, needsModel, needsConfirm, channelSpared, wordsSpared };
  }

  /**
   * Evaluates one rule on some text.
   * `opts.leaveOut`: a line of the rule that is not shown to the model as an example
   * (used when checking the rule's own examples).
   */
  async evalRule(rule, text, opts = {}) {
    const { tokens, hits, pLex, flagAt, low, needsModel, needsConfirm, channelSpared, wordsSpared } = this.lexiconStage(rule, text, opts.channel || '');
    let p = pLex;
    let via = pLex > 0 ? 'lexicon' : 'none';
    let modelError = null;
    let vetoed = false;
    if (needsModel && this.modelUsable()) {
      const m = await this.ask(rule, text, opts.leaveOut);
      if (typeof m.p === 'number') { p = m.p; via = 'model'; } else modelError = m.error;
    } else if (needsConfirm && this.modelUsable()) {
      const m = await this.ask(rule, text, opts.leaveOut);
      if (typeof m.p !== 'number') modelError = m.error;                   // no answer: the word list stands
      else if (m.p < VETO_BELOW) { p = m.p; via = 'model'; vetoed = true; } // a clear no overrules it
      else via = 'lexicon+model';                                           // confirmed, or not sure enough to overrule
    }
    return {
      ruleId: rule.id,
      p,
      pLex,
      flagAt,
      vetoed,
      channelSpared,
      wordsSpared,
      flagged: isFlagged(p, flagAt),
      uncertain: p > 0 && p < flagAt && p >= low - 1e-9,
      via,
      needsModel: needsModel && !this.modelUsable(),
      modelError,
      hits: hits.slice(0, 6).map((h) => ({ entry: h.entry, weight: h.weight, text: tokens.slice(h.from, h.to + 1).map((t) => t.raw).join(' ') })),
    };
  }

  /**
   * True when the backend can judge pictures right now. Independent of the switch for text questions:
   * pictures have their own settings and model availability (the classifier must be downloaded, loaded and chosen).
   */
  mediaUsable() {
    return !!this.backend && !!(this.backend.mediaEnabled && this.backend.mediaEnabled.image);
  }

  /** Asks the picture classifier for the score of the rule's category: the probability that the picture belongs to it. */
  async askMedia(rule, item) {
    const model = this.mediaModel();
    const key = `thumbnail|${item.id}|${rule.id}|${model}`;
    if (this.cache.has(key)) return this.cache.get(key);
    let r;
    try {
      r = await this.backend.askMedia(item.media, { model, category: rule.classifier });
    } catch (e) {
      r = { p: null, error: String((e && e.name) || e) };
    }
    const out = r && typeof r.p === 'number' ? { p: r.p } : { p: null, error: (r && r.error) || 'unavailable' };
    if (out.p !== null) this.cache.set(key, out);        // only answers are cached, not errors
    return out;
  }

  /** Evaluates one thumbnail rule on a picture. */
  async evalMediaRule(rule, item) {
    const flagAt = flagAtFor(rule, this.settings);
    const low = uncertainFloor(flagAt);
    const base = { ruleId: rule.id, pLex: 0, flagAt, hits: [], needsModel: false, modelError: null };
    if (!this.mediaUsable()) return { ...base, p: 0, flagged: false, uncertain: false, via: 'none', needsModel: true };
    const m = await this.askMedia(rule, item);
    let p = 0;
    let via = 'none';
    let modelError = null;
    if (typeof m.p === 'number') { p = m.p; via = 'classifier'; } else modelError = m.error;
    return { ...base, p, flagged: isFlagged(p, flagAt), uncertain: p > 0 && p < flagAt && p >= low - 1e-9, via, modelError };
  }

  /**
   * Judges a thumbnail against every enabled picture rule that the chosen classifier can answer.
   * @param {{id: string, media: object}} item
   */
  async evaluateThumbnail(item) {
    const results = [];
    for (const rule of this.rulesFor('thumbnail')) {
      const r = await this.evalMediaRule(rule, item);
      r.action = this.actionFor(rule, 'thumbnail');
      r.title = rule.name;
      results.push(r);
    }
    const flagged = results.filter((r) => r.flagged).sort((a, b) => b.p - a.p);
    // a classifier returns a probability for every picture (never exactly 0), so only scores that matter
    // are kept for the log: flagged, or at least half the rule's level. The Activity list then shows near misses
    // (the uncertain band of the text rules would span the whole range at a level of 0.20).
    const ps = {};
    for (const r of results) if (r.p > 0 && (r.flagged || r.p >= r.flagAt / 2 - 1e-9)) ps[r.ruleId] = r.p;
    return { surface: 'thumbnail', results, flagged, ps, action: strongestAction(flagged.map((r) => r.action)), top: flagged[0] || null, model: this.mediaModel() };
  }

  /** The picture rules in force, as `{ruleId, title, category, flagAt}`: for the pictures of a video and of other websites. */
  pictureRules() {
    return this.rulesFor('thumbnail').map((r) => ({ ruleId: r.id, title: r.name, category: r.classifier, flagAt: flagAtFor(r, this.settings), action: this.actionFor(r, 'thumbnail') }));
  }

  /** The strongest picture rule that these scores (`{nsfw: p, gore: p}`) reach, or null. */
  judgeScores(scores) {
    let top = null;
    for (const r of this.pictureRules()) {
      const p = scores ? scores[r.category] : undefined;
      if (typeof p === 'number' && isFlagged(p, r.flagAt) && (!top || p > top.p)) top = { ...r, p };
    }
    return top;
  }

  /**
   * The deterministic stage alone, for every enabled rule, synchronously: what the word lists decide without a model.
   * The feed filter applies it in the same task in which a card appears, so a card the word lists flag is never painted.
   * - A model can add flags to this result (it answers below the flag-at level).
   * - For a rule with `confirm: model`, a model can remove a flag (a clear "no" overrules a strong hit).
   *   The hit is applied first anyway, because flagged content must not be painted while the model runs;
   *   the slow path restores the card if the model overrules it.
   * `undecided` is true when a model could still change the answer.
   */
  evaluateQuick(item, surface) {
    const text = this.textFor(item, surface);
    const results = [];
    let undecided = false;
    for (const rule of this.rulesFor(surface)) {
      if (!text.trim()) continue;
      const { tokens, hits, pLex, flagAt, low, needsModel, needsConfirm, channelSpared, wordsSpared } = this.lexiconStage(rule, text, item.channel || '');
      if ((needsModel || needsConfirm) && this.modelUsable()) undecided = true;
      results.push({
        ruleId: rule.id, title: rule.name, action: this.actionFor(rule, surface),
        p: pLex, pLex, flagAt, channelSpared, wordsSpared, flagged: isFlagged(pLex, flagAt), uncertain: pLex > 0 && pLex < flagAt && pLex >= low - 1e-9,
        via: pLex > 0 ? 'lexicon' : 'none', needsModel: needsModel && !this.modelUsable(), modelError: null,
        hits: hits.slice(0, 6).map((h) => ({ entry: h.entry, weight: h.weight, text: tokens.slice(h.from, h.to + 1).map((t) => t.raw).join(' ') })),
      });
    }
    const flagged = results.filter((r) => r.flagged).sort((a, b) => b.p - a.p);
    const ps = {};
    for (const r of results) if (r.p > 0) ps[r.ruleId] = r.p;
    return { surface, results, flagged, ps, action: strongestAction(flagged.map((r) => r.action)), top: flagged[0] || null, undecided };
  }

  /** Evaluates a card or a video page against every enabled rule for the surface. `opts.leaveOut`: see evalRule. */
  async evaluate(item, surface, opts = {}) {
    const text = this.textFor(item, surface);
    const results = [];
    for (const rule of this.rulesFor(surface)) {
      if (!text.trim()) continue;
      const r = await this.evalRule(rule, text, { ...opts, channel: item.channel || '' });
      r.action = this.actionFor(rule, surface);
      r.title = rule.name;
      results.push(r);
    }
    const flagged = results.filter((r) => r.flagged).sort((a, b) => b.p - a.p);
    const ps = {};
    for (const r of results) if (r.p > 0) ps[r.ruleId] = r.p;
    return {
      surface,
      results,
      flagged,
      ps,
      action: strongestAction(flagged.map((r) => r.action)),
      top: flagged[0] || null,
    };
  }

  /** Masks words of visible caption text that flag by the lexicon alone (no model, so it is instant). */
  maskText(text, mask = '\u25ae\u25ae\u25ae') {
    const tokens = tokenize(text);
    if (!tokens.length) return text;
    const ranges = [];
    for (const rule of this.rulesFor('subtitles')) {
      if (!rule.lexicon.length) continue;
      const flagAt = flagAtFor(rule, this.settings);
      for (const h of this.matcher.match(tokens, rule.lexicon)) if (isFlagged(h.weight, flagAt)) ranges.push({ from: h.from, to: h.to });
    }
    return ranges.length ? maskTokens(text, tokens, ranges, mask) : text;
  }

  /**
   * Evaluates caption tokens (with start/end seconds). Returns one decision per lexicon hit that flags.
   * @param {{raw:string,t:string,start?:number,end?:number,slack?:number}[]} tokens
   */
  async evaluateSubtitles(tokens, { context = 24, maxModelCalls = 40 } = {}) {
    const decisions = [];
    let calls = 0;
    for (const rule of this.rulesFor('subtitles')) {
      if (!rule.lexicon.length) continue;
      const hits = this.matcher.match(tokens, rule.lexicon);
      const flagAt = flagAtFor(rule, this.settings);
      const low = uncertainFloor(flagAt, rule.band === null ? undefined : rule.band);
      for (const h of hits) {
        let p = h.weight;
        let via = 'lexicon';
        let win = null;
        if (rule.asks.length && p < flagAt - 1e-9 && p >= low - 1e-9 && this.modelUsable() && calls < maxModelCalls) {
          calls++;
          const a = Math.max(0, h.from - context);
          const b = Math.min(tokens.length - 1, h.to + context);
          const text = tokens.slice(a, b + 1).map((t) => t.raw).join(' ');
          const m = await this.ask(rule, text);
          if (typeof m.p === 'number') { p = m.p; via = 'model'; win = { a, b }; }
        }
        if (!isFlagged(p, flagAt)) continue;
        // a skip-segment decision covers the whole stretch the model judged, not only the cue words
        const action = this.actionFor(rule, 'subtitles');
        const wide = via === 'model' && action === 'skip-segment' && win;
        const first = wide ? tokens[win.a] : tokens[h.from];
        const last = wide ? tokens[win.b] : tokens[h.to];
        decisions.push({
          ruleId: rule.id, title: rule.name, action, p, flagAt, via,
          from: h.from, to: h.to, entry: h.entry,
          text: tokens.slice(h.from, h.to + 1).map((t) => t.raw).join(' '),
          start: first && first.start, end: last && last.end, slack: Math.max((first && first.slack) || 0, (last && last.slack) || 0),
        });
      }
    }
    return decisions;
  }
}
