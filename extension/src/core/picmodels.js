// The picture models: small classifiers that look at a thumbnail and say how likely it is to be indecent (or, for one of them, gory).
// They are the only judges of pictures (Chrome's own model, Gemini Nano, was removed on 2026-12-14); the owner chooses one in the settings and watches how it does
// (the Activity page keeps a count of what each model flagged and what was marked as a false alarm), because nobody has measured them on this project's data.
//
// What is here is DATA, checked against Hugging Face on 2026-12-14 (tools/pin-pic-model.mjs prints the entries; tools/check-pic-manifest.mjs repeats the check):
//  - repo and commit: the address of every file contains the commit, so a later change of a repository changes nothing here;
//  - the size and the SHA-256 of every file come from the API (`?blobs=true`, `lfs.sha256` for the large ones; the small files were hashed here). The downloader
//    checks the SHA-256 again while it writes (ai/kev-download.js), so a file that does not match is never kept;
//  - labels, input size, mean and standard deviation are the ones in each model's own config.json / preprocessor_config.json / model card (`source` says where).
// The weights are not code. The runtime that reads them (Transformers.js with ONNX Runtime) is vendored in extension/vendor/ (vendor/README.md), never downloaded.
// Pure data and functions: no extension API, so the engine and the tests can import it.
// The wordings that a person reads (`plain`, `source` and the licence note; the label of a set of files is not shown as it is: picinfo.js shows its last part) are marked with N_(): they are English here and shown through t() (core/picinfo.js does it).

import { N_ } from '../shared/i18n.js';

const HOST = 'https://huggingface.co';

/**
 * The sets of files. A model may have one set for every computer, or two: a smaller one for WebGPU with the `shader-f16` feature (half precision), and a
 * 4-bit one for WebAssembly (and for WebGPU without that feature), as for Kev-0.6B (ai/kev-manifest.js).
 *  - `needs: 'f16'`: only where WebGPU offers `shader-f16`;  - `needs: 'any'`: everywhere.
 */
export const PIC_MODELS = Object.freeze([
  {
    id: 'adamcodd-vit-384',
    name: 'AdamCodd ViT-base 384',
    short: 'AdamCodd ViT',
    repo: 'AdamCodd/vit-base-nsfw-detector',
    commit: '8587de998f441aac03fdd57a85d2e4cb808c7d64',
    license: 'Apache-2.0',
    baseModel: 'google/vit-base-patch16-384',
    // what it is for, in the card's own words where there are some
    plain: N_('Counts cleavage or a lot of bare skin as indecent, and nudity, drawn or photographed. The author says it was trained to be restrictive: "if the image shows cleavage or too much skin, it will be classified as NSFW".'),
    source: N_('https://huggingface.co/AdamCodd/vit-base-nsfw-detector (model card; accuracy 0.9654 on the author\'s own evaluation set, 0.86 on generated images)'),
    labels: ['sfw', 'nsfw'],
    output: 'logits',
    categories: { nsfw: ['nsfw'] },
    input: { name: 'pixel_values', size: 384, resize: 'squash', mean: [0.5, 0.5, 0.5], std: [0.5, 0.5, 0.5], scale: 1 / 255 },
    load: { subfolder: 'onnx', file: 'model' },
    common: [
      { path: 'config.json', size: 715, sha256: '604d1da5e3cc8b6dc3f2768a911ed61a44a331cfcee9ecde2ce2cba9a1e7972b' },
    ],
    setOrder: ['q4f16', 'q4'],
    sets: {
      q4f16: { id: 'q4f16', label: 'WebGPU, half precision', needs: 'f16', dtype: 'q4f16', files: [{ path: 'onnx/model_q4f16.onnx', size: 50302325, sha256: '8402aaf2e181980706e1e264727ca9c3b65cc96bd715d6969e75da4010f8b734' }] },
      q4: { id: 'q4', label: 'WebAssembly, 4-bit', needs: 'any', dtype: 'q4', files: [{ path: 'onnx/model_q4.onnx', size: 57925254, sha256: 'a76b59a27ffa5426682841f916e27f801690627f9193bab1d35bd54b6e32cd61' }] },
    },
  },
  {
    id: 'falconsai-vit-224',
    name: 'Falconsai ViT-base 224',
    short: 'Falconsai ViT',
    repo: 'onnx-community/nsfw_image_detection-ONNX',
    commit: '1ceb3c7fe1e9f3f2507e6df577437f23a9149fd5',
    license: N_('Apache-2.0 (the upstream model, Falconsai/nsfw_image_detection; this ONNX copy states no licence)'),
    baseModel: 'google/vit-base-patch16-224-in21k',
    plain: N_('Explicit content only. The most downloaded one, and the least strict: another vendor\'s table has it finding 31 % of mildly revealing pictures and 79 % of medium ones. A baseline to compare the others with.'),
    source: N_('https://huggingface.co/Falconsai/nsfw_image_detection (model card; accuracy 0.98 on the author\'s data); the ONNX copy: https://huggingface.co/onnx-community/nsfw_image_detection-ONNX'),
    labels: ['normal', 'nsfw'],
    output: 'logits',
    categories: { nsfw: ['nsfw'] },
    input: { name: 'pixel_values', size: 224, resize: 'squash', mean: [0.5, 0.5, 0.5], std: [0.5, 0.5, 0.5], scale: 1 / 255 },
    load: { subfolder: 'onnx', file: 'model' },
    common: [
      { path: 'config.json', size: 764, sha256: '0e01783cf842a0acaa6b3b6594b941bee4d39a1918756b27d23f503878889696' },
    ],
    setOrder: ['q4f16', 'q4'],
    sets: {
      q4f16: { id: 'q4f16', label: 'WebGPU, half precision', needs: 'f16', dtype: 'q4f16', files: [{ path: 'onnx/model_q4f16.onnx', size: 49718585, sha256: 'f581e1a74222549c96af999558da547812a1fb74d038db71a3348d4a212a5c7d' }] },
      q4: { id: 'q4', label: 'WebAssembly, 4-bit', needs: 'any', dtype: 'q4', files: [{ path: 'onnx/model_q4.onnx', size: 56757898, sha256: '6c68b125d5d8f557329a8c8fc88cc38c06a12c27ee45aaa03a554d07a89180d3' }] },
    },
  },
  {
    id: 'marqo-vit-tiny-384',
    name: 'Marqo ViT-tiny 384',
    short: 'Marqo ViT-tiny',
    repo: 'KanariKanaru/nsfw-image-detection-384-onnx',
    commit: '8edc47eedf74b30fd379673bc202fe3b754b1538',
    license: 'Apache-2.0',
    baseModel: 'timm/vit_tiny_patch16_384.augreg_in21k_ft_in1k',
    plain: N_('The smallest accurate one: 22 MB, single precision. It is Marqo\'s model (98.56 % on their own 20,000 pictures) converted to ONNX by a third party, who reports that the converted graph gives the same answers as the original to 1e-6. Nothing is said about swimwear or underwear.'),
    source: N_('https://huggingface.co/Marqo/nsfw-image-detection-384 (the model); https://huggingface.co/KanariKanaru/nsfw-image-detection-384-onnx (the ONNX file: manifest.json names the input 384x384, mean and std 0.5, output `logits`, labels nsfw / safe; the input is called `input`, found by running it)'),
    labels: ['nsfw', 'safe'],
    output: 'logits',
    categories: { nsfw: ['nsfw'] },
    // the graph's input is called `input` (found by running it: "Missing the following inputs: input"; the converter's notes say `pixel_values`)
    input: { name: 'input', size: 384, resize: 'squash', mean: [0.5, 0.5, 0.5], std: [0.5, 0.5, 0.5], scale: 1 / 255 },
    load: { subfolder: '', file: 'model' },
    common: [
      { path: 'config.json', size: 629, sha256: 'ae848d1dca0aeccd38f2ebb4b1bb47219cdc7f34e3ddc50c8d6430abe74d79b4' },
    ],
    setOrder: ['fp32'],
    sets: {
      fp32: { id: 'fp32', label: 'single precision', needs: 'any', dtype: 'fp32', files: [{ path: 'model.onnx', size: 22450633, sha256: 'e9350e576608afe4b57a089ffeb0ebafa1389cdcea4882dd61df28c45f1c24d2' }] },
    },
  },
  {
    id: 'owen-xs-224',
    name: 'Owen Elliott safety classifier XS',
    short: 'Owen XS',
    repo: 'OwenElliott/image-safety-classifier-xs',
    commit: '2b33625727f94d117e9896bec2521d8fa030caa2',
    license: 'MIT',
    baseModel: 'timm/swiftformer_xs.dist_in1k (Apache-2.0)',
    plain: N_('Three classes: indecent ("pornographic or highly suggestive"), gory, and safe. 13 MB, the smallest, and the only one here that knows gore. A 2026 model by one author; its accuracy (97.76 %) is on his own 320,000 scraped pictures, which were labelled with the help of Marqo\'s model.'),
    source: N_('https://huggingface.co/OwenElliott/image-safety-classifier-xs (model card: input 224x224 in the range 0 to 255, normalisation and softmax are in the graph; the input is called `image`; classes NSFL, NSFW, SFW)'),
    labels: ['NSFL', 'NSFW', 'SFW'],
    output: 'probs',
    categories: { nsfw: ['NSFW'], gore: ['NSFL'] },
    input: { name: 'image', size: 224, resize: 'squash', mean: [0, 0, 0], std: [1, 1, 1], scale: 1 },
    load: { subfolder: 'onnx', file: 'image-safety-classifier-xs' },
    common: [
      { path: 'config.json', size: 918, sha256: '8c04885be244bda81ca6527ab784fae644632284e00febf6f988f4758397dcd9' },
    ],
    setOrder: ['fp32'],
    sets: {
      fp32: { id: 'fp32', label: 'single precision', needs: 'any', dtype: 'fp32', files: [{ path: 'onnx/image-safety-classifier-xs.onnx', size: 13137569, sha256: '8c28c49d9075f3ad15ebdc2961f02d5b3f99be944815b848b49c9f0e6f3fb689' }] },
    },
  },
]);

/** The classifier that a new install has, and that an old or unknown value of `media.thumbnails.model` falls back to (the value 'prompt' meant Chrome's own model, which is gone). */
export const DEFAULT_MODEL = 'adamcodd-vit-384';

/** The categories that a rule can ask a classifier about (the `classifier:` key of a rule). */
export const CATEGORIES = Object.freeze(['nsfw', 'gore']);

/** Hosts asked for at the click on "Download": the page, and the CDN that the page redirects to. */
export const PIC_HOST_PERMISSIONS = Object.freeze(['https://huggingface.co/*', 'https://*.hf.co/*']);

export function picModel(id) {
  return PIC_MODELS.find((m) => m.id === id) || null;
}

/** The setting, as a model id that exists: anything else (an old value such as 'prompt', a model that was removed) is the default classifier. */
export function modelSetting(settings) {
  const id = settings && settings.media && settings.media.thumbnails && settings.media.thumbnails.model;
  return picModel(id) ? id : DEFAULT_MODEL;
}

/** Which categories does the model answer? `{nsfw: ['nsfw']}` -> ['nsfw'] */
export function offers(model, category) {
  const m = typeof model === 'string' ? picModel(model) : model;
  return !!m && Object.prototype.hasOwnProperty.call(m.categories, category);
}

export function setOf(model, setId) {
  const s = model && model.sets[setId];
  if (!s) throw new Error(`${model && model.id}: no such file set: ${setId}`);
  return s;
}

/** The files to download for a set: the common ones first, then the weights. */
export function filesFor(model, setId) {
  return [...model.common, ...setOf(model, setId).files];
}

export function totalBytes(model, setId) {
  return filesFor(model, setId).reduce((n, f) => n + f.size, 0);
}

/**
 * Which set this computer should have, from what a page can ask of the graphics adapter.
 * @param {{webgpu?: boolean, f16?: boolean}} gpu `webgpu`: an adapter was found; `f16`: it has the `shader-f16` feature
 * @returns {{set: string, device: 'webgpu'|'wasm'}}
 */
export function chooseSet(model, gpu) {
  const webgpu = !!(gpu && gpu.webgpu);
  const f16 = webgpu && !!gpu.f16;
  const set = model.setOrder.find((id) => model.sets[id].needs === 'any' || (model.sets[id].needs === 'f16' && f16));
  return { set, device: webgpu ? 'webgpu' : 'wasm' };
}

/** "50 MB": decimal megabytes, as download sizes are quoted. */
export function megabytes(bytes) {
  return `${Math.round(bytes / 1e6)} MB`;
}

/** The address of one pinned file. `base` replaces the host and the repository path: it is for the test build only. */
export function downloadUrl(model, path, base) {
  if (base) return `${String(base).replace(/\/+$/, '')}/${model.id}/${path}`;
  return `${HOST}/${model.repo}/resolve/${model.commit}/${path}`;
}

/** Where the files live in the extension's private file system (OPFS): one folder for each model and commit. */
export const STORE_PREFIX = 'pic-';
export function storeDirFor(model) {
  return `${STORE_PREFIX}${model.id}-${model.commit.slice(0, 8)}`;
}

/** The probabilities of the labels, from what the graph gave out (logits are turned into probabilities; a graph that ends in a softmax is taken as it is). */
export function probabilities(model, values) {
  const v = Array.from(values, Number);
  if (v.length !== model.labels.length) throw new Error(`${model.id}: the graph gave ${v.length} values for ${model.labels.length} labels`);
  if (model.output === 'probs') return v;
  const max = Math.max(...v);
  const e = v.map((x) => Math.exp(x - max));
  const sum = e.reduce((a, b) => a + b, 0);
  return e.map((x) => x / sum);
}

/** The score of one category: the probabilities of its labels added up. */
export function categoryScore(model, probs, category) {
  if (!offers(model, category)) return null;
  let p = 0;
  for (const label of model.categories[category]) p += probs[model.labels.indexOf(label)];
  return Math.min(1, Math.max(0, p));
}

/**
 * The pixels the graph is fed with: RGBA bytes of an image that is already `size` x `size` -> Float32 in the order channel, row, column, each
 * value `(byte * scale - mean) / std`.
 */
export function toTensorData(rgba, input) {
  const n = input.size * input.size;
  if (rgba.length !== n * 4) throw new Error(`expected ${n * 4} bytes of RGBA, got ${rgba.length}`);
  const out = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 3; c++) out[c * n + i] = (rgba[i * 4 + c] * input.scale - input.mean[c]) / input.std[c];
  }
  return out;
}
