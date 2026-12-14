// Kev-0.6B as seen from the service worker: the same surface as prompt-backend.js (availability, askNoul, askScore, reset), plus what the
// settings page needs (status, download, pause, cancel, delete). The model itself lives in a host (kev-host.js), which is either
//  - the offscreen document (kev-offscreen.js), in Chrome: this file creates that document when it is needed, forwards the messages, and keeps nothing that
//    matters in memory, because the service worker may be stopped at any moment: everything is read again from the files (OPFS) or asked of the document;
//  - this page itself, in Firefox and Safari, which have no offscreen documents: their background is an event page with a window and Workers. The host is then
//    an object here, made when it is first needed and dropped when it is closed; what it announces reaches the service worker's own code through `onLocalMessage`,
//    because a page does not hear the messages that it sends itself.
// Which of the two is decided by whether the browser has chrome.offscreen: a test of the feature, not of the browser's name.
import { completeSet, mostDownloaded, removeAll, usage } from './kev-store.js';
import { TARGET } from '../shared/target.js';

const OFFSCREEN = typeof chrome !== 'undefined' && !!chrome.offscreen && typeof chrome.offscreen.createDocument === 'function';
const OFFSCREEN_URL = chrome.runtime.getURL('src/ai/kev-offscreen.html');
const ASK_TIMEOUT_MS = 90000;       // a first question also loads the model (a few seconds), a slow processor needs more than a fast graphics chip

let creating = null;
let readyCache = { at: 0, value: null };
const READY_TTL_MS = 5000;

let host = null;                    // the host, where it lives in this page
let hostMaking = null;
let localListener = null;

/** Where the host's announcements go besides the other pages of the extension: the service worker's own handler (see the comment at the top). */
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
          try { chrome.runtime.sendMessage(msg).catch(() => {}); } catch (e) { /* the extension was reloaded */ }     // the settings page listens
          if (localListener) { try { localListener(msg); } catch (e) { /* the announcement is not worth a failure */ } }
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
    try { await gone.destroy(); } catch (e) { /* it is dropped all the same */ }
    forget();
    return true;
  }
  if (!(await hasDocument())) return false;
  try { await chrome.offscreen.closeDocument(); } catch (e) { return false; }
  forget();
  return true;
}

/** Send to the offscreen document; right after it was created its listener may not be there yet, so try again for a few seconds. */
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

/** Is the picture side of the document busy: a download, or a model in memory? (`pic` is what the document's status says about it.) */
export function picActive(pic) {
  if (!pic) return false;
  const phase = pic.job && pic.job.phase;
  const state = pic.runtime && pic.runtime.state;
  return phase === 'downloading' || phase === 'checking' || state === 'loading' || state === 'ready';
}

/** Close the document if neither model is in use. A download or a loaded model keeps it. */
export async function closeIfIdle() {
  const doc = await documentStatus();
  if (doc) {
    const phase = doc.job && doc.job.phase;
    const state = doc.runtime && doc.runtime.state;
    if (phase === 'downloading' || phase === 'checking' || state === 'loading' || picActive(doc.pic)) return false;
  }
  return closeDocument();
}

/** What the offscreen document says about the job and the runtime, or null when there is no such document. */
export async function documentStatus() {
  try {
    return await callDocument('status', {}, { create: false, timeoutMs: 1500 });
  } catch (e) {
    return null;
  }
}

/**
 * Is the model there and able to answer? Cheap: the files are looked at (cached for a few seconds), and the document is asked only if it exists.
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

/** The first line of defence against a stuck question: a time limit. */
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

/** Let go of the model (memory) without deleting its files. */
export async function resetSession() {
  try { await callDocument('unload', {}, { create: false, timeoutMs: 1500 }); } catch (e) { /* no document, nothing to do */ }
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

/** Delete every file of the model: stop the download, let go of the model, close the document, remove the folder. */
export async function remove() {
  forget();
  try { await callDocument('prepare-delete', {}, { create: false, timeoutMs: 5000 }); } catch (e) { /* the document is gone: nothing holds a file */ }
  await closeIfIdle();                // the picture models may still need the page
  const removed = await removeAll();
  forget();
  return { ok: true, removed };
}

