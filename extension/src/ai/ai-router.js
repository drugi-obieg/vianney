// How the service worker turns "the models" into answers: which model is asked, and what it tells a tab about it.
// Pure functions (no extension API), tested in tests/kev-router.test.js.
//
// The text layer is Kev-0.6B alone (plan.md section 4.2): it runs on every computer, on WebGPU or WebAssembly. Chrome's built-in model (Gemini Nano, the Prompt
// API) was a second layer until 2026-12-14 and was removed. `askLayered` in core/layered.js still does the asking, with a list of layers that has one entry, so
// that a second model could be put behind Kev again without changing the contract.

/**
 * Is this message from a page of this extension (the settings page, the popup, the offscreen document, the service worker itself), and not
 * from a content script on a web page? A content script has the extension's id as well, but its origin is the page's.
 * @param {{id?: string, origin?: string, url?: string}} sender
 * @param {string} base chrome.runtime.getURL('')
 * @param {string} id chrome.runtime.id
 */
export function fromExtensionPage(sender, base, id) {
  if (!sender || sender.id !== id) return false;
  const origin = String(base).replace(/\/+$/, '');          // 'chrome-extension://<id>' (not new URL(base).origin: Node says "null" for this scheme, Chrome does not)
  if (sender.origin !== undefined && sender.origin !== origin) return false;
  if (sender.url !== undefined && !String(sender.url).startsWith(base)) return false;
  return sender.origin !== undefined || sender.url !== undefined;
}

/**
 * The layers for askLayered.
 * @param {{kev: {ready: boolean, ask: Function}}} o
 *   `ask` is `() => Promise<{p, error?}>` for the question at hand
 */
export function buildLayers({ kev }) {
  return [{ name: 'kev', available: !!kev.ready, ask: kev.ask }];
}

/**
 * What `ai-status` answers a tab. `availability` is the string a tab compares with 'available': 'available' when a model can answer, 'unavailable' when none can.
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
    // tabs ask again soon while the local model is being loaded or downloaded: the answer is about to change
    loading: kev.state === 'loading' || kev.state === 'downloading',
    // changes when the set of models that can answer changes: a tab then forgets the answers it kept, which came from other states of the models
    key: layers.map((l) => `${l.name}:${l.available ? 1 : 0}`).join(','),
    host: 'service-worker',
  };
}

/** What `ai-ask` answers a tab: the engine reads p and error; the steps say which model said what. */
export function answerFor(r) {
  const out = { p: r.p };
  if (r.p === null || r.p === undefined) out.error = r.error || 'unavailable';
  if (r.via) out.via = r.via;
  if (r.steps) out.steps = r.steps;
  return out;
}
