// Runs a picture model in the offscreen document (or the background page in Firefox). The model is loaded once from
// the files in OPFS, scores one picture at a time and is unloaded when idle. It uses the same runtime as Kev-0.6B
// (vendored Transformers.js with ONNX Runtime), configured by tf-env.js.
//
// Scoring one picture:
//  1. The thumbnail JPEG is decoded (createImageBitmap) and drawn on a square canvas of the model's input size. The
//     whole picture is squeezed into the square (no crop), as the model's preprocessor config specifies.
//  2. The bytes become Float32 values `(byte / 255 - mean) / std`, ordered channel, row, column (`toTensorData` in
//     core/picmodels.js).
//  3. The graph returns one number per label. Logits become probabilities with a softmax; a graph that already ends
//     in a softmax returns probabilities. A model without classes (SigLIP 2) returns a vector, which is compared with
//     the vectors of written descriptions (concepts-runtime.js); each description then counts as a label.
//  4. The result is the sum of the probabilities of the labels of the asked category (`nsfw`, `gore`).
// The picture is not stored.
import { picModel, filesFor, setOf, probabilities, categoryScore, toTensorData, offers } from '../core/picmodels.js';
import { conceptLogits } from './concepts-runtime.js';
import { completeSet, openFile } from './pic-store.js';
import { probeGpu } from './kev-gpu.js';
import { configureRuntime, provideFiles } from './tf-env.js';
import { KEV } from './kev-manifest.js';

const ASK_TIMEOUT_MS = 60000;      // chosen, not measured: a picture that takes longer means the GPU or the runtime is stuck

/** Draws the picture on a square canvas and returns its RGBA bytes. Exported for the browser tests. */
export async function pixelsOf(blob, size) {
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(size, size) : Object.assign(document.createElement('canvas'), { width: size, height: size });
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, size, size);
    return { rgba: ctx.getImageData(0, 0, size, size).data, width: bitmap.width, height: bitmap.height };
  } finally {
    if (bitmap.close) bitmap.close();
  }
}

export function bytesOfBase64(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

export class PicRuntime {
  /** @param {{idleMs?: number, onIdle?: () => void, onState?: (s: object) => void}} o */
  constructor({ idleMs = 5 * 60 * 1000, onIdle = () => {}, onState = () => {} } = {}) {
    this.idleMs = idleMs;
    this.onIdle = onIdle;
    this.onState = onState;
    this.state = 'idle';                 // idle | loading | ready | error
    this.model = null;                   // id of the loaded (or loading) model
    this.device = null;
    this.set = null;
    this.error = null;
    this.loadedMs = null;
    this.asked = 0;
    this.lastMs = null;                  // duration of the last picture (preparation and graph)
    this._loading = null;
    this._queue = Promise.resolve();
    this._timer = null;
    this._parts = null;
  }

  snapshot() {
    return { state: this.state, model: this.model, device: this.device, set: this.set, error: this.error, loadedMs: this.loadedMs, asked: this.asked, lastMs: this.lastMs };
  }

  _set(patch) {
    Object.assign(this, patch);
    this.onState(this.snapshot());
  }

  _touch() {
    clearTimeout(this._timer);
    if (this.idleMs > 0 && this.state === 'ready') this._timer = setTimeout(() => { this.unload().then(() => this.onIdle()); }, this.idleMs);
  }

  /** Loads a model from OPFS. A running load of the same model is shared; loading another model replaces the loaded one. */
  async load(modelId) {
    if (this.state === 'ready' && this.model === modelId) return this.snapshot();
    if (this._loading && this._loadingModel === modelId) return this._loading;
    if (this._loading) { try { await this._loading; } catch (e) { /* the failure belongs to the other model */ } return this.load(modelId); }
    if (this.state === 'ready') await this._drop();
    this._loadingModel = modelId;
    this._loading = this._load(modelId).finally(() => { this._loading = null; this._loadingModel = null; });
    return this._loading;
  }

  async _load(modelId) {
    const t0 = performance.now();
    const model = picModel(modelId);
    this._set({ state: 'loading', model: modelId, error: null });
    try {
      if (!model) throw Object.assign(new Error(`unknown picture model: ${modelId}`), { code: 'unknown-model' });
      const stored = await completeSet(model);
      if (!stored) throw Object.assign(new Error('the model files are not (completely) downloaded'), { code: 'not-downloaded' });
      const gpu = await probeGpu();
      const device = gpu.webgpu ? 'webgpu' : 'wasm';
      if (setOf(model, stored.set).needs === 'f16' && !(gpu.webgpu && gpu.f16)) {
        throw Object.assign(new Error('the downloaded files need WebGPU with shader-f16, which this computer does not offer now; delete them and download the WebAssembly files'), { code: 'needs-webgpu' });
      }
      const dtype = setOf(model, stored.set).dtype;
      const tf = await import(chrome.runtime.getURL(KEV.runtime.transformers));
      const { PreTrainedModel, Tensor } = tf;
      const env = configureRuntime(tf, { device, runtime: KEV.runtime });
      provideFiles(model.repo, async (path) => {
        const file = filesFor(model, stored.set).find((f) => f.path === path);
        if (!file) return null;
        const blob = await openFile(model, file.path);
        return blob && blob.size === file.size ? blob : null;
      });
      const loaded = await PreTrainedModel.from_pretrained(model.repo, { dtype, device, revision: model.commit, subfolder: model.load.subfolder, model_file_name: model.load.file });
      this._parts = { tf, Tensor, model, loaded, env, def: model };
      const gpuDevice = device === 'webgpu' && env.backends.onnx.webgpu ? env.backends.onnx.webgpu.device : null;
      if (gpuDevice && gpuDevice.lost) gpuDevice.lost.then((info) => { if (this._parts && this._parts.loaded === loaded) this._broken(`the graphics device was lost (${info && info.reason}: ${info && info.message})`); });
      this._set({ device, set: stored.set });
      // the first picture compiles the shaders, so run a gray one now
      await this._run(model, new Uint8ClampedArray(model.input.size * model.input.size * 4).fill(128));
      this.loadedMs = Math.round(performance.now() - t0);
      this._set({ state: 'ready' });
      this._touch();
      return this.snapshot();
    } catch (e) {
      const message = String((e && e.message) || e).slice(0, 400);
      await this._drop();
      this._set({ state: 'error', error: { code: (e && e.code) || 'load-failed', message } });
      throw e;
    }
  }

  /** Returns the probabilities of all labels for the pixels of one picture. */
  async _run(model, rgba) {
    const { Tensor, loaded } = this._parts;
    const t0 = performance.now();
    const data = toTensorData(rgba, model.input);
    const out = await loaded({ [model.input.name]: new Tensor('float32', data, [1, 3, model.input.size, model.input.size]) });
    const tensor = out.logits || out[model.tensor || model.output] || Object.values(out)[0];
    const values = tensor.to('float32').data;
    const probs = probabilities(model, model.output === 'concepts' ? conceptLogits(values) : values);
    this.lastMs = Math.round(performance.now() - t0);
    return probs;
  }

  _broken(message) {
    this._drop();
    this._set({ state: 'error', error: { code: 'device-lost', message } });
  }

  /**
   * Scores one picture. Pictures are processed one at a time.
   * @param {{model: string, category: string, image: string}} msg `image`: JPEG or PNG bytes, base64
   * @returns {Promise<{p: number|null, error?: string, scores?: object, ms?: number}>}
   */
  ask(msg) {
    const run = this._queue.then(async () => {
      try {
        const model = picModel(msg.model);
        if (!model) return { p: null, error: 'unknown-model' };
        if (!offers(model, msg.category)) return { p: null, error: 'not-offered' };
        if (this.state !== 'ready' || this.model !== msg.model) await this.load(msg.model);
        const answer = await Promise.race([
          (async () => {
            const t0 = performance.now();
            const { rgba } = await pixelsOf(new Blob([bytesOfBase64(msg.image)]), model.input.size);
            const probs = await this._run(model, rgba);
            const scores = Object.fromEntries(model.labels.map((l, i) => [l, Math.round(probs[i] * 1e5) / 1e5]));
            return { p: categoryScore(model, probs, msg.category), scores, ms: Math.round(performance.now() - t0) };
          })(),
          new Promise((_, reject) => setTimeout(() => reject(Object.assign(new Error(`no answer within ${ASK_TIMEOUT_MS / 1000} s`), { code: 'timeout' })), ASK_TIMEOUT_MS)),
        ]);
        this.asked++;
        this._touch();
        return answer;
      } catch (e) {
        if (e && e.code === 'timeout') this._broken(e.message);
        else if (this.state === 'ready') this._set({ error: { code: 'ask-failed', message: String((e && e.message) || e).slice(0, 300) } });
        return { p: null, error: (e && e.code) || String((e && e.message) || e).slice(0, 200) };
      }
    });
    this._queue = run.catch(() => {});
    return run;
  }

  async _drop() {
    const parts = this._parts;
    this._parts = null;
    clearTimeout(this._timer);
    if (parts && parts.loaded && parts.loaded.dispose) { try { await parts.loaded.dispose(); } catch (e) { /* the session is released either way */ } }
  }

  /** Releases the model and its memory. The next picture loads it again. */
  async unload() {
    await this._drop();
    this._set({ state: 'idle', error: null, model: null });
  }
}
