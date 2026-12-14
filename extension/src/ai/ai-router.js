// Service-worker helpers that turn the local model's state into the answers a tab receives: which layers are asked
// and which status is reported. Pure functions (no extension API), tested in tests/kev-router.test.js.
//
// Kev-0.6B is the only text layer (plan.md section 4.2). `askLayered` in core/layered.js takes a list of layers,
// here with one entry.

/**
 * True when the message comes from a page of this extension (settings page, popup, offscreen document, service
 * worker). False for a content script: it carries the extension's id too, but its origin is the web page's.
 * @param {{id?: string, origin?: string, url?: string}} sender
 * @param {string} base chrome.runtime.getURL('')
 * @param {string} id chrome.runtime.id
 */
export function fromExtensionPage(sender, base, id) {
  if (!sender || sender.id !== id) return false;
  const origin = String(base).replace(/\/+$/, '');          // 'chrome-extension://<id>'; new URL(base).origin gives "null" in Node
  if (sender.origin !== undefined && sender.origin !== origin) return false;
  if (sender.url !== undefined && !String(sender.url).startsWith(base)) return false;
  return sender.origin !== undefined || sender.url !== undefined;
}

/**
 * Layer list for askLayered.
 * @param {{kev: {ready: boolean, ask: Function}}} o
 *   `ask` is `() => Promise<{p, error?}>` for the question at hand
 */
export function buildLayers({ kev }) {
  return [{ name: 'kev', available: !!kev.ready, ask: kev.ask }];
}

/**
 * Reply to the `ai-status` message. `availability` is 'available' when a model can answer, else 'unavailable'.
 * @param {{kev: {state: string, ready: boolean, device?: string, set?: string, error?: object|null}}} o
 */
export function statusFor({ kev }) {
  const layers = [
    { name: 'kev', available: !!kev.ready, state: kev.state, device: kev.device || null, set: kev.set || null, error: kev.error || null },
  ];
  const any = layers.some((l) => l.available);
  return {
    availability: any ? 'available' : 'unavailable',
    layers,
    // true while the model loads or downloads: tabs ask again soon because the answer is about to change
    loading: kev.state === 'loading' || kev.state === 'downloading',
    // changes when the set of models that can answer changes; a tab then discards the answers it cached
    key: layers.map((l) => `${l.name}:${l.available ? 1 : 0}`).join(','),
    host: 'service-worker',
  };
}

/** Reply to the `ai-ask` message: the engine reads `p` and `error`; `via` and `steps` record which layer answered. */
export function answerFor(r) {
  const out = { p: r.p };
  if (r.p === null || r.p === undefined) out.error = r.error || 'unavailable';
  if (r.via) out.via = r.via;
  if (r.steps) out.steps = r.steps;
  return out;
}
