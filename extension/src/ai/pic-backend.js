// Service-worker side of the picture models: readiness, asking about one picture, and the status, download, pause,
// cancel and remove operations for the settings page. The models run in the same host as Kev-0.6B (kev-host.js: the
// offscreen document in Chrome, the background page in Firefox), so the document is created and reached through
// kev-backend.js. This file keeps no state that matters, because the service worker can be stopped at any time.
import { PIC_MODELS, picModel, chooseSet, megabytes } from '../core/picmodels.js';
import { completeSet, mostDownloaded, removeFiles, sizesOnDisk } from './pic-store.js';
import { callDocument, documentStatus, closeIfIdle, forget as forgetKev } from './kev-backend.js';
import { TARGET } from '../shared/target.js';

const ASK_TIMEOUT_MS = 90000;       // the first picture also loads the model (takes seconds on a CPU)
const READY_TTL_MS = 5000;
const ready = new Map();            // model id -> {at, value}

export function forget() {
  ready.clear();
  forgetKev();
}

/** Picture-model part of the document's status, `{job, runtime}`, or null. */
async function picStatus() {
  const doc = await documentStatus();
  return doc && doc.pic ? doc.pic : null;
}

/**
 * Reports whether this model is downloaded and able to answer. The result is cached for a few seconds, and the
 * document is asked only when it exists.
 * @returns {Promise<{ready: boolean, state: 'unsupported'|'not-downloaded'|'downloading'|'loading'|'ready'|'error', set: string|null, device: string|null, error: object|null}>}
 */
export async function readiness(modelId, force = false) {
  const model = picModel(modelId);
  if (!TARGET.kev || !model) return { ready: false, state: 'unsupported', set: null, device: null, error: null };
  const hit = ready.get(modelId);
  if (!force && hit && Date.now() - hit.at < READY_TTL_MS) return hit.value;
  const stored = await completeSet(model);
  const st = await picStatus();
  const job = st && st.job && st.job.model === modelId ? st.job : null;
  const rt = st && st.runtime && st.runtime.model === modelId ? st.runtime : null;
  let state;
  if (job && (job.phase === 'downloading' || job.phase === 'checking')) state = 'downloading';
  else if (!stored) state = 'not-downloaded';
  else if (rt && rt.state === 'loading') state = 'loading';
  else if (rt && rt.state === 'error') state = 'error';
  else state = 'ready';
  const value = { ready: !!stored && state !== 'downloading' && state !== 'error', state, set: stored ? stored.set : null, device: rt ? rt.device : null, error: rt && rt.error ? rt.error : null };
  ready.set(modelId, { at: Date.now(), value });
  return value;
}

function withTimeout(promise, ms) {
  let timer;
  return Promise.race([promise, new Promise((resolve) => { timer = setTimeout(() => resolve({ p: null, error: 'timeout' }), ms); })]).finally(() => clearTimeout(timer));
}

/** Encodes a Blob as base64, because messages between extension pages are JSON and cannot carry bytes. */
export async function base64Of(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** Asks a model about one picture. Returns the score of one category (0 to 1) and the probabilities of all labels. */
export async function ask(modelId, category, blob) {
  try {
    const image = await base64Of(blob);
    return await withTimeout(callDocument('pic-ask', { model: modelId, category, image }), ASK_TIMEOUT_MS);
  } catch (e) {
    return { p: null, error: String((e && e.message) || e).slice(0, 200) };
  }
}

/** Unloads the model from memory; its files stay. */
export async function resetSession() {
  try { await callDocument('pic-unload', {}, { create: false, timeoutMs: 1500 }); } catch (e) { /* no document, so no model is loaded */ }
  forget();
}

// ------------------------------------------------------------------ for the settings page

/**
 * Everything the settings page shows about the picture models.
 * @returns {Promise<{unsupported?: boolean, models: Record<string, {stored: object|null}>, job: object|null, runtime: object|null, onDisk: Record<string, number>}>}
 */
export async function status(preferSets = {}) {
  if (!TARGET.kev) return { unsupported: true, models: {}, job: null, runtime: null, onDisk: {} };
  const models = {};
  for (const m of PIC_MODELS) models[m.id] = { stored: (await completeSet(m)) || (await mostDownloaded(m, preferSets[m.id])) };
  const st = await picStatus();
  return { models, job: st ? st.job : null, runtime: st ? st.runtime : null, onDisk: await sizesOnDisk() };
}

export async function download(modelId, set, base) {
  const model = picModel(modelId);
  if (!TARGET.kev) return { ok: false, error: 'The local models are not available in this browser yet.' };
  if (!model || !model.sets[set]) return { ok: false, error: 'unknown model or set' };
  forget();
  return callDocument('pic-download', { model: modelId, set, base: base || null });
}

export async function pause() {
  forget();
  return callDocument('pic-pause', {}, { create: false });
}

export async function cancel(modelId) {
  forget();
  const r = await callDocument('pic-cancel', {}, { create: false });
  if (r === null) { const m = picModel(modelId); if (m) await removeFiles(m); return { ok: true }; }
  return r;
}

/** Deletes the files of one model: stops its download, unloads it, removes the folder, closes the document if idle. */
export async function remove(modelId) {
  const model = picModel(modelId);
  if (!model) return { ok: false, error: 'unknown model' };
  forget();
  try { await callDocument('pic-delete', { model: modelId }, { create: false, timeoutMs: 5000 }); } catch (e) { /* no document: no file is held open */ }
  const removed = await removeFiles(model);
  await closeIfIdle();
  forget();
  return { ok: true, removed };
}

/** Which files of a model this computer needs. */
export const setFor = (modelId, gpu) => chooseSet(picModel(modelId), gpu).set;

/** Download size this computer needs for a model, e.g. "50 MB". */
export function sizeLine(model, gpu) {
  const { set } = chooseSet(model, gpu);
  return megabytes(model.common.concat(model.sets[set].files).reduce((n, f) => n + f.size, 0));
}
