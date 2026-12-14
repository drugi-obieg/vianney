// Service-worker side of Kev-0.6B: readiness, askNoul/askScore/resetSession for the rules' questions, and the status,
// download, pause, cancel and remove operations for the settings page. The model runs in a host (kev-host.js) that
// is placed in one of two ways:
//  - the offscreen document (kev-offscreen.js) in Chrome. This file creates it on demand and forwards messages. It
//    keeps no state that matters, because the service worker can be stopped at any time: state is re-read from OPFS
//    or asked of the document.
//  - this page itself in Firefox and Safari, which have no offscreen documents (the background is an event page with
//    a window and Workers). The host is an object created on first use and dropped on close. A page does not receive
//    its own messages, so the host's announcements reach the service worker's code through `onLocalMessage`.
// The choice is made by feature detection (`chrome.offscreen`), not by browser name.
import { completeSet, mostDownloaded, removeAll, usage } from './kev-store.js';
import { TARGET } from '../shared/target.js';

const OFFSCREEN = typeof chrome !== 'undefined' && !!chrome.offscreen && typeof chrome.offscreen.createDocument === 'function';
const OFFSCREEN_URL = chrome.runtime.getURL('src/ai/kev-offscreen.html');
const ASK_TIMEOUT_MS = 90000;       // the first question also loads the model; on a CPU it takes longer than on a GPU

let creating = null;
let readyCache = { at: 0, value: null };
const READY_TTL_MS = 5000;

let host = null;                    // the host object, when it runs in this page (no offscreen documents)
let hostMaking = null;
let localListener = null;

/** Registers the service worker's own handler for the host's announcements (see the header). */
export function onLocalMessage(fn) {
  localListener = fn;
}

export function forget() {
  readyCache = { at: 0, value: null };
}

async function pageHost() {
  if (host) return host;
  if (!hostMaking) {
    hostMaking = import('./kev-host.js').then(({ createHost }) => {
      host = createHost({
        send: (msg) => {
          try { chrome.runtime.sendMessage(msg).catch(() => {}); } catch (e) { /* the extension was reloaded */ }     // for the settings page
          if (localListener) { try { localListener(msg); } catch (e) { /* a failing listener must not break the host */ } }
        },
      });
      return host;
    }).finally(() => { hostMaking = null; });
  }
  return hostMaking;
}

async function hasDocument() {
  if (!OFFSCREEN) return !!host;
  const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [OFFSCREEN_URL] });
  return contexts.length > 0;
}

export async function ensureDocument() {
  if (!OFFSCREEN) { await pageHost(); return; }
  if (await hasDocument()) return;
  if (!creating) {
    creating = chrome.offscreen.createDocument({
      url: OFFSCREEN_URL,
      reasons: ['WORKERS'],
      justification: 'Holds the on-device models (the one that answers the rules\' questions, and the picture classifiers) and the worker that downloads their files. Nothing is sent anywhere.',
    }).finally(() => { creating = null; });
  }
  await creating;
}

export async function closeDocument() {
  if (!OFFSCREEN) {
    if (!host) return false;
    const gone = host;
    host = null;
    try { await gone.destroy(); } catch (e) { /* the host is dropped regardless */ }
    forget();
    return true;
  }
  if (!(await hasDocument())) return false;
  try { await chrome.offscreen.closeDocument(); } catch (e) { return false; }
  forget();
  return true;
}

/** Sends a message to the offscreen document. Retries for a few seconds, because a new document may not have its
 *  listener registered yet. */
async function sendToDocument(msg, { timeoutMs = 15000 } = {}) {
  const end = Date.now() + timeoutMs;
  let lastError = null;
  for (;;) {
    try {
      return await chrome.runtime.sendMessage({ target: 'kev-offscreen', ...msg });
    } catch (e) {
      lastError = e;
      if (Date.now() > end) throw lastError;
      await new Promise((r) => setTimeout(r, 150));
    }
  }
}

export async function callDocument(op, extra = {}, { create = true, timeoutMs } = {}) {
  if (!OFFSCREEN) {
    if (create) await pageHost(); else if (!host) return null;
    return host.handle({ op, ...extra });
  }
  if (create) await ensureDocument();
  else if (!(await hasDocument())) return null;
  return sendToDocument({ op, ...extra }, { timeoutMs });
}

/** True when a picture model is downloading, checking, loading or loaded. `pic` is the `pic` field of the status. */
export function picActive(pic) {
  if (!pic) return false;
  const phase = pic.job && pic.job.phase;
  const state = pic.runtime && pic.runtime.state;
  return phase === 'downloading' || phase === 'checking' || state === 'loading' || state === 'ready';
}

/** Closes the document unless a download is running, Kev is loading, or a picture model is busy. */
export async function closeIfIdle() {
  const doc = await documentStatus();
  if (doc) {
    const phase = doc.job && doc.job.phase;
    const state = doc.runtime && doc.runtime.state;
    if (phase === 'downloading' || phase === 'checking' || state === 'loading' || picActive(doc.pic)) return false;
  }
  return closeDocument();
}

/** Status of the offscreen document (`job` and `runtime`), or null when there is no such document. */
export async function documentStatus() {
  try {
    return await callDocument('status', {}, { create: false, timeoutMs: 1500 });
  } catch (e) {
    return null;
  }
}

/**
 * Reports whether the model is downloaded and able to answer. The result is cached for a few seconds, and the
 * document is asked only when it exists.
 * @returns {Promise<{ready: boolean, state: 'not-downloaded'|'downloading'|'loading'|'ready'|'error', set: string|null, device: string|null, error: object|null}>}
 */
export async function readiness(force = false) {
  if (!TARGET.kev) return { ready: false, state: 'unsupported', set: null, device: null, error: null };
  if (!force && Date.now() - readyCache.at < READY_TTL_MS && readyCache.value) return readyCache.value;
  const stored = await completeSet();
  const doc = await documentStatus();
  const job = doc && doc.job;
  const rt = doc && doc.runtime;
  let state;
  if (job && (job.phase === 'downloading' || job.phase === 'checking')) state = 'downloading';
  else if (!stored) state = 'not-downloaded';
  else if (rt && rt.state === 'loading') state = 'loading';
  else if (rt && rt.state === 'error') state = 'error';
  else state = 'ready';
  const value = { ready: !!stored && state !== 'downloading' && state !== 'error', state, set: stored ? stored.set : null, device: rt ? rt.device : null, error: rt && rt.error ? rt.error : null };
  readyCache = { at: Date.now(), value };
  return value;
}

/** Resolves to `{p: null, error: 'timeout'}` when the promise takes longer than `ms`. */
function withTimeout(promise, ms) {
  return Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve({ p: null, error: 'timeout' }), ms))]);
}

export async function askNoul(question, text) {
  try {
    return await withTimeout(callDocument('ask', { kind: 'noul', question, text }), ASK_TIMEOUT_MS);
  } catch (e) {
    return { p: null, error: String((e && e.message) || e).slice(0, 200) };
  }
}

export async function askScore(question, levels, text) {
  try {
    return await withTimeout(callDocument('ask', { kind: 'score', question, levels, text }), ASK_TIMEOUT_MS);
  } catch (e) {
    return { p: null, error: String((e && e.message) || e).slice(0, 200) };
  }
}

/** Unloads the model from memory; its files stay. */
export async function resetSession() {
  try { await callDocument('unload', {}, { create: false, timeoutMs: 1500 }); } catch (e) { /* no document, so no model is loaded */ }
  forget();
}

// ------------------------------------------------------------------ for the settings page

/**
 * Everything the settings page shows about the model.
 * @returns {Promise<{stored: object|null, job: object|null, runtime: object|null, usage: object}>}
 */
export async function status(preferSet = 'q4') {
  if (!TARGET.kev) return { unsupported: true, stored: null, job: null, runtime: null, usage: { usage: 0, quota: 0 } };
  const stored = (await completeSet()) || (await mostDownloaded(preferSet));
  const doc = await documentStatus();
  return { stored, job: doc ? doc.job : null, runtime: doc ? doc.runtime : null, usage: await usage() };
}

export async function download(set, base) {
  if (!TARGET.kev) return { ok: false, error: 'The local model is not available in this browser yet.' };
  if (set !== 'q4f16' && set !== 'q4') return { ok: false, error: 'unknown set' };
  forget();
  return callDocument('download', { set, base: base || null });
}

export async function pause() {
  forget();
  return callDocument('pause', {}, { create: false });
}

export async function cancel() {
  forget();
  const r = await callDocument('cancel', {}, { create: false });
  if (r === null) { await removeAll(); return { ok: true }; }
  return r;
}

/** Deletes the model's files: stops the download, unloads the model, closes the document if idle, removes the
 *  folder. */
export async function remove() {
  forget();
  try { await callDocument('prepare-delete', {}, { create: false, timeoutMs: 5000 }); } catch (e) { /* no document: no file is held open */ }
  await closeIfIdle();                // the picture models may still use the page
  const removed = await removeAll();
  forget();
  return { ok: true, removed };
}

