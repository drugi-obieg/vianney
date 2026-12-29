// Picture models: small models that score how likely a picture is to be indecent (one of them also scores gore). They
// are the only judges of pictures: thumbnails, the pictures of a video, and pictures on other websites.
// - SigLIP 2, the default, compares a picture with written descriptions (core/concepts.js), so it also knows an embrace
//   or an immodest dress. The others are classifiers trained on nudity.
// - The settings page lets the user pick one, and the Activity page counts what each model flagged and what was marked
//   as a false alarm. What small tests showed: research/picture-models-first-look.md.
//
// The entries are data pinned against Hugging Face. tools/pin-pic-model.mjs prints an entry and
// tools/check-pic-manifest.mjs repeats the check.
// - Repo and commit: every file address contains the commit, so a later change to a repository has no effect here.
// - Size and SHA-256 of each file come from the API (`?blobs=true`, `lfs.sha256` for large files; small files were
//   hashed locally). ai/kev-download.js verifies the SHA-256 while it writes and discards a file that does not match.
// - Labels, input size, mean and standard deviation come from each model's config.json, preprocessor_config.json or
//   model card (`source` names the document).
// The weights are not code. The runtime that reads them (Transformers.js with ONNX Runtime) is vendored in
// extension/vendor/ (see vendor/README.md) and never downloaded.
// The module uses no extension API, so the engine and the tests can import it.
// Texts a person reads (`plain`, `source`, the license note) are English strings marked with N_() and shown through
// t() in core/picinfo.js. The `label` of a file set is not shown as is: picinfo.js shows only its last part.

import { N_ } from '../shared/i18n.js';
import { CONCEPTS, IMMODEST } from './concepts.js';

const HOST = 'https://huggingface.co';

/**
 * The picture models and their file sets. A model has one set for every computer, or two: a smaller one for WebGPU
 * with the `shader-f16` feature (half precision) and a 4-bit one for WebAssembly and for WebGPU without that feature
 * (as for Kev-0.6B, see ai/kev-manifest.js).
 * - `needs: 'f16'` - only where WebGPU offers `shader-f16`.
 * - `needs: 'any'` - everywhere.
 */
export const PIC_MODELS = Object.freeze([
  {
    id: 'siglip2-base-224',
    name: 'SigLIP 2 base 224',
    short: 'SigLIP 2',
    repo: 'onnx-community/siglip2-base-patch16-224-ONNX',
    commit: 'dedd1e35000301332db9d8d769b3c0f9d5af72ad',
    license: 'Apache-2.0',
    baseModel: 'google/siglip2-base-patch16-224',
    plain: N_('Compares a picture with written descriptions, such as "a couple embracing" or "a woman in a low-cut dress". It therefore also finds flirting, embraces and immodest dress, which models trained on nudity often miss.'),
    source: N_('https://huggingface.co/google/siglip2-base-patch16-224 (the model, by Google); https://huggingface.co/onnx-community/siglip2-base-patch16-224-ONNX (the ONNX files; only the picture half is downloaded)'),
    labels: [...CONCEPTS],
    output: 'concepts',                  // the graph returns the vector of the picture; ai/concepts-runtime.js turns it into one logit per description
    tensor: 'pooler_output',
    categories: { nsfw: [...IMMODEST] },
    // Its scores lie higher than AdamCodd's: 0.50 separates best here, 0.20 there (the level of the rule nsfw_pictures).
    // `middle` is moved to the level 0.20, so one slider fits every model.
    middle: 0.5,
    input: { name: 'pixel_values', size: 224, resize: 'squash', mean: [0.5, 0.5, 0.5], std: [0.5, 0.5, 0.5], scale: 1 / 255 },
    load: { subfolder: 'onnx', file: 'vision_model' },
    common: [
      { path: 'config.json', size: 435, sha256: 'e43a9f7692d3819886a82cb2097048258d444f123c67d37ec825f9345b019cf2' },
    ],
    // The half-precision file of this repository (vision_model_q4f16.onnx) is not offered: on the graphics chip it gave
    // wrong scores (2 of 8 clearly immodest pictures flagged instead of 8 of 8; right on the processor).
    setOrder: ['q4'],
    sets: {
      q4: { id: 'q4', label: 'WebGPU or WebAssembly, 4-bit', needs: 'any', dtype: 'q4', files: [{ path: 'onnx/vision_model_q4.onnx', size: 63267466, sha256: '03e61be280fb24114facd87a1e1e6b2b654aad49845686da2f930c72740914aa' }] },
    },
  },
  {
    id: 'adamcodd-vit-384',
    name: 'AdamCodd ViT-base 384',
    short: 'AdamCodd ViT',
    repo: 'AdamCodd/vit-base-nsfw-detector',
    commit: '8587de998f441aac03fdd57a85d2e4cb808c7d64',
    license: 'Apache-2.0',
    baseModel: 'google/vit-base-patch16-384',
    // Description for the user, quoting the model card where possible.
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
    // The graph's input is named `input`; the converter's notes say `pixel_values`, but running the model reports
    // `input`.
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

/** Classifier of a new install, and the fallback for an unknown value of `media.thumbnails.model`. */
export const DEFAULT_MODEL = 'siglip2-base-224';
const OLD_DEFAULT = 'adamcodd-vit-384';      // until version 0.7.1

/** The rule level (`flag at`) that a model's own `middle` is moved to. */
export const RULE_LEVEL = 0.2;

/** Categories a rule can ask a classifier about (the `classifier:` key of a rule). */
export const CATEGORIES = Object.freeze(['nsfw', 'gore']);

export function picModel(id) {
  return PIC_MODELS.find((m) => m.id === id) || null;
}

/** Returns the `media.thumbnails.model` setting if it names an existing model, otherwise the default model id. */
export function modelSetting(settings) {
  const id = settings && settings.media && settings.media.thumbnails && settings.media.thumbnails.model;
  return picModel(id) ? id : DEFAULT_MODEL;
}

/**
 * The model that is downloaded by itself: the default one, unless the user picked another. Installations from before
 * SigLIP 2 have the old default in their settings without ever having chosen it.
 */
export function setupModel(settings) {
  const { model, chosen } = (settings && settings.media && settings.media.thumbnails) || {};
  return picModel(model) && (chosen || model !== OLD_DEFAULT) ? model : DEFAULT_MODEL;
}

/** Returns true when the model (an object or an id) has scores for `category`. */
export function offers(model, category) {
  const m = typeof model === 'string' ? picModel(model) : model;
  return !!m && Object.prototype.hasOwnProperty.call(m.categories, category);
}

export function setOf(model, setId) {
  const s = model && model.sets[setId];
  if (!s) throw new Error(`${model && model.id}: no such file set: ${setId}`);
  return s;
}

/** Files to download for a set: the common files first, then the weights. */
export function filesFor(model, setId) {
  return [...model.common, ...setOf(model, setId).files];
}

export function totalBytes(model, setId) {
  return filesFor(model, setId).reduce((n, f) => n + f.size, 0);
}

/**
 * Chooses the file set for this computer from what a page can learn about the graphics adapter.
 * @param {{webgpu?: boolean, f16?: boolean}} gpu `webgpu`: an adapter was found; `f16`: it has the `shader-f16` feature
 * @returns {{set: string, device: 'webgpu'|'wasm'}}
 */
export function chooseSet(model, gpu) {
  const webgpu = !!(gpu && gpu.webgpu);
  const f16 = webgpu && !!gpu.f16;
  const set = model.setOrder.find((id) => model.sets[id].needs === 'any' || (model.sets[id].needs === 'f16' && f16));
  return { set, device: webgpu ? 'webgpu' : 'wasm' };
}

/** Formats a byte count in decimal megabytes, e.g. "50 MB". */
export function megabytes(bytes) {
  return `${Math.round(bytes / 1e6)} MB`;
}

/** URL of one pinned file. `base` replaces the host and repository path; only the test build passes it. */
export function downloadUrl(model, path, base) {
  if (base) return `${String(base).replace(/\/+$/, '')}/${model.id}/${path}`;
  return `${HOST}/${model.repo}/resolve/${model.commit}/${path}`;
}

/** Prefix of the folder names in the extension's private file system (OPFS): one folder per model and commit. */
export const STORE_PREFIX = 'pic-';
export function storeDirFor(model) {
  return `${STORE_PREFIX}${model.id}-${model.commit.slice(0, 8)}`;
}

/**
 * Returns the probability of each label from the graph output. Logits go through a softmax; output that is already
 * probabilities (`output: 'probs'`) is returned as is.
 */
export function probabilities(model, values) {
  const v = Array.from(values, Number);
  if (v.length !== model.labels.length) throw new Error(`${model.id}: the graph gave ${v.length} values for ${model.labels.length} labels`);
  if (model.output === 'probs') return v;
  const max = Math.max(...v);
  const e = v.map((x) => Math.exp(x - max));
  const sum = e.reduce((a, b) => a + b, 0);
  return e.map((x) => x / sum);
}

/** Score of one category: the summed probability of its labels (0..1), or null when the model lacks the category. */
export function categoryScore(model, probs, category) {
  if (!offers(model, category)) return null;
  let p = 0;
  for (const label of model.categories[category]) p += probs[model.labels.indexOf(label)];
  p = Math.min(1, Math.max(0, p));
  const m = model.middle;
  if (m) p = p < m ? (p / m) * RULE_LEVEL : RULE_LEVEL + ((p - m) / (1 - m)) * (1 - RULE_LEVEL);
  return p;
}

/**
 * Converts the RGBA bytes of a `size` x `size` image to the Float32 input of the graph, in channel, row, column
 * order. Each value is `(byte * scale - mean) / std`.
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
