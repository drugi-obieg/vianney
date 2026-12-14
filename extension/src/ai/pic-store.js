// Where the files of the picture models live: the extension's private file system (OPFS), as for Kev-0.6B (kev-store.js), one folder for each model and commit
// (`pic-<model id>-<8 letters of the commit>/`), the files under flat names (`onnx/model_q4.onnx` is `onnx__model_q4.onnx`) and `state.json`, which records which
// files were verified against their SHA-256. A file counts as present only when state.json says it was verified AND its size is the pinned size; a partial file
// stays on disk (a resumed download continues it) but is never loaded.
import { PIC_MODELS, STORE_PREFIX, filesFor, storeDirFor, totalBytes } from '../core/picmodels.js';

export const STATE_FILE = 'state.json';
export const flatName = (path) => path.replace(/\//g, '__');

const root = () => navigator.storage.getDirectory();

/** The folder of a model's pinned commit; `create` makes it. Null when it does not exist. */
export async function storeDir(model, create = false) {
  try {
    return await (await root()).getDirectoryHandle(storeDirFor(model), { create });
  } catch (e) {
    if (e && e.name === 'NotFoundError') return null;
    throw e;
  }
}

export async function readState(model, dir) {
  if (!dir) return null;
  try {
    const state = JSON.parse(await (await (await dir.getFileHandle(STATE_FILE)).getFile()).text());
    return state && state.commit === model.commit && state.model === model.id ? state : null;
  } catch (e) {
    return null;
  }
}

export async function writeState(model, dir, state) {
  const w = await (await dir.getFileHandle(STATE_FILE, { create: true })).createWritable();
  await w.write(JSON.stringify({ version: 1, model: model.id, commit: model.commit, ...state }));
  await w.close();
}

async function sizeOf(dir, path) {
  try {
    return (await (await dir.getFileHandle(flatName(path))).getFile()).size;
  } catch (e) {
    return -1;
  }
}

/** What is stored for one set of one model's files. */
export async function inspect(model, setId) {
  const dir = await storeDir(model, false);
  const state = await readState(model, dir);
  const verified = (state && state.verified) || {};
  const files = [];
  for (const f of filesFor(model, setId)) {
    const have = dir ? await sizeOf(dir, f.path) : -1;
    const v = verified[f.path];
    files.push({ path: f.path, size: f.size, have: Math.max(0, have), verified: !!(v && v.sha256 === f.sha256 && v.size === f.size && have === f.size) });
  }
  const complete = files.every((f) => f.verified);
  const bytesHave = files.reduce((n, f) => n + (f.verified ? f.size : Math.min(f.have, f.size)), 0);
  return { model: model.id, set: setId, files, complete, bytesHave, bytesTotal: totalBytes(model, setId), partial: !complete && bytesHave > 0 };
}

/** The first complete set of the model (in the order of its `setOrder`), or null. */
export async function completeSet(model) {
  for (const id of model.setOrder) {
    const s = await inspect(model, id);
    if (s.complete) return s;
  }
  return null;
}

/** The set with the most bytes on disk (to show a partial download); `prefer` wins a tie, and without one the set that runs everywhere (the last of the order). */
export async function mostDownloaded(model, prefer = model.setOrder[model.setOrder.length - 1]) {
  let best = null;
  for (const id of model.setOrder) {
    const s = await inspect(model, id);
    if (!best || s.bytesHave > best.bytesHave || (s.bytesHave === best.bytesHave && id === prefer)) best = s;
  }
  return best;
}

/** One stored file as a File, or null. */
export async function openFile(model, path) {
  const dir = await storeDir(model, false);
  if (!dir) return null;
  try {
    return await (await dir.getFileHandle(flatName(path))).getFile();
  } catch (e) {
    return null;
  }
}

/** Delete the files of one model (every commit of it), or of all picture models. Throws when a file is in use. */
export async function removeFiles(model) {
  const r = await root();
  const names = [];
  for await (const [name] of r.entries()) {
    if (model ? name.startsWith(`${STORE_PREFIX}${model.id}-`) : PIC_MODELS.some((m) => name.startsWith(`${STORE_PREFIX}${m.id}-`))) names.push(name);
  }
  for (const name of names) await r.removeEntry(name, { recursive: true });
  return names.length;
}

/** The size on disk of every picture model that has files. */
export async function sizesOnDisk() {
  const out = {};
  for (const m of PIC_MODELS) {
    const dir = await storeDir(m, false);
    if (!dir) continue;
    let n = 0;
    for await (const [, handle] of dir.entries()) if (handle.kind === 'file') n += (await handle.getFile()).size;
    if (n) out[m.id] = n;
  }
  return out;
}
