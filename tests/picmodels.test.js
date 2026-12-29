import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PIC_MODELS, DEFAULT_MODEL, CATEGORIES, picModel, modelSetting, offers, filesFor, totalBytes, chooseSet, downloadUrl, storeDirFor, probabilities, categoryScore, toTensorData, megabytes } from '../extension/src/core/picmodels.js';
import { parseKey } from '../extension/src/ai/tf-env.js';

// The registry is data. tools/check-pic-manifest.mjs verifies it against Hugging Face over the network; these tests check
// that the data is consistent in itself.

test('every model has a pinned commit, pinned files with a size and a SHA-256, and labels that its categories use', () => {
  const ids = new Set();
  for (const m of PIC_MODELS) {
    assert.ok(!ids.has(m.id), `${m.id}: unique id`);
    ids.add(m.id);
    assert.match(m.id, /^[a-z0-9-]+$/);
    assert.match(m.commit, /^[0-9a-f]{40}$/, `${m.id}: a full commit, not a branch`);
    assert.ok(m.name && m.short && m.license && m.plain && m.source, `${m.id}: described`);
    assert.ok(m.plain.length > 40 && m.plain.length < 400, `${m.id}: plain text of a sensible length`);
    assert.deepEqual(Object.keys(m.sets).sort(), [...m.setOrder].sort(), `${m.id}: setOrder names the sets`);
    for (const path of new Set(m.setOrder.flatMap((s) => filesFor(m, s)).map((f) => f.path))) assert.ok(path && !path.startsWith('/') && !path.includes('..'), `${m.id}: ${path}`);
    for (const s of m.setOrder) {
      for (const f of filesFor(m, s)) {
        assert.ok(Number.isInteger(f.size) && f.size > 0, `${m.id}/${f.path}: size`);
        assert.match(f.sha256, /^[0-9a-f]{64}$/, `${m.id}/${f.path}: SHA-256`);
      }
      assert.ok(['f16', 'any'].includes(m.sets[s].needs));
      assert.ok(m.sets[s].files.length >= 1);
    }
    assert.ok(m.setOrder.some((s) => m.sets[s].needs === 'any'), `${m.id}: one set runs on every computer`);
    for (const [cat, labels] of Object.entries(m.categories)) {
      assert.ok(CATEGORIES.includes(cat), `${m.id}: ${cat} is a category a rule can name`);
      for (const l of labels) assert.ok(m.labels.includes(l), `${m.id}: ${cat} uses the label ${l}`);
    }
    assert.ok(offers(m, 'nsfw'), `${m.id}: every model answers nsfw`);
    assert.ok(['logits', 'probs', 'concepts'].includes(m.output));
    assert.ok(m.input.size >= 224 && m.input.size <= 448 && m.input.mean.length === 3 && m.input.std.length === 3 && m.input.name);
    // config.json, which Transformers.js reads, is pinned too; the whole download stays under 100 MB.
    assert.ok(m.common.some((f) => f.path === 'config.json'));
    assert.ok(totalBytes(m, m.setOrder[0]) < 100e6, `${m.id}: under 100 MB`);
  }
  assert.ok(PIC_MODELS.length >= 4);
});

test('the models that were measured in the research are the ones pinned, with the sizes of the Hugging Face API', () => {
  assert.equal(picModel('adamcodd-vit-384').sets.q4f16.files[0].size, 50302325);
  assert.equal(picModel('adamcodd-vit-384').sets.q4.files[0].size, 57925254);
  assert.equal(picModel('marqo-vit-tiny-384').sets.fp32.files[0].size, 22450633);
  assert.equal(picModel('owen-xs-224').sets.fp32.files[0].size, 13137569);
  assert.equal(picModel('falconsai-vit-224').sets.q4f16.files[0].size, 49718585);
  assert.deepEqual(picModel('owen-xs-224').labels, ['NSFL', 'NSFW', 'SFW'], 'the order of the graph\'s outputs (model card)');
  assert.equal(picModel('adamcodd-vit-384').license, 'Apache-2.0');
});

test('the setting names a model; anything unknown (also the \'prompt\' of the removed Chrome model) falls back to the default one', () => {
  assert.equal(DEFAULT_MODEL, 'siglip2-base-224');
  assert.ok(picModel(DEFAULT_MODEL), 'the default is a model of the registry');
  assert.equal(modelSetting({}), DEFAULT_MODEL);
  assert.equal(modelSetting({ media: { thumbnails: {} } }), DEFAULT_MODEL);
  assert.equal(modelSetting({ media: { thumbnails: { model: 'owen-xs-224' } } }), 'owen-xs-224');
  assert.equal(modelSetting({ media: { thumbnails: { model: 'a-model-that-was-removed' } } }), DEFAULT_MODEL);
  assert.equal(modelSetting({ media: { thumbnails: { model: 'prompt' } } }), DEFAULT_MODEL);
});

test('only the model with a gore class offers gore', () => {
  assert.deepEqual(PIC_MODELS.filter((m) => offers(m, 'gore')).map((m) => m.id), ['owen-xs-224']);
  assert.equal(offers('adamcodd-vit-384', 'gore'), false);
  assert.equal(offers('nobody', 'nsfw'), false);
});

test('which files a computer gets: half precision where WebGPU has shader-f16, the 4-bit file otherwise, the one file for models that have only one', () => {
  const a = picModel('adamcodd-vit-384');
  assert.deepEqual(chooseSet(a, { webgpu: true, f16: true }), { set: 'q4f16', device: 'webgpu' });
  assert.deepEqual(chooseSet(a, { webgpu: true, f16: false }), { set: 'q4', device: 'webgpu' });
  assert.deepEqual(chooseSet(a, { webgpu: false, f16: false }), { set: 'q4', device: 'wasm' });
  assert.deepEqual(chooseSet(a, undefined), { set: 'q4', device: 'wasm' });
  for (const id of ['marqo-vit-tiny-384', 'owen-xs-224']) {
    assert.equal(chooseSet(picModel(id), { webgpu: true, f16: true }).set, 'fp32');
    assert.equal(chooseSet(picModel(id), {}).set, 'fp32');
  }
  assert.equal(megabytes(totalBytes(a, 'q4f16')), '50 MB');
  assert.throws(() => filesFor(a, 'fp32'), /no such file set/);
});

test('an address contains the commit; the test build may name another base, and the folder in the private file system names the model and the commit', () => {
  const a = picModel('adamcodd-vit-384');
  assert.equal(downloadUrl(a, 'onnx/model_q4.onnx'), `https://huggingface.co/AdamCodd/vit-base-nsfw-detector/resolve/${a.commit}/onnx/model_q4.onnx`);
  assert.equal(downloadUrl(a, 'config.json', 'http://127.0.0.1:9/'), 'http://127.0.0.1:9/adamcodd-vit-384/config.json');
  assert.equal(storeDirFor(a), 'pic-adamcodd-vit-384-8587de99');
  assert.notEqual(storeDirFor(a), storeDirFor(picModel('falconsai-vit-224')));
});

test('logits become probabilities with a softmax; a graph that ends in one is taken as it is; a wrong count of values is an error', () => {
  const a = picModel('adamcodd-vit-384');
  const p = probabilities(a, [0, 0]);
  assert.deepEqual(p, [0.5, 0.5]);
  const q = probabilities(a, [-2, 3]);
  assert.ok(Math.abs(q[0] + q[1] - 1) < 1e-12);
  assert.ok(q[1] > 0.99 && q[0] < 0.01);
  assert.deepEqual(probabilities(a, [1000, 1001]).map((x) => Math.round(x * 1e6) / 1e6), [0.268941, 0.731059], 'large logits do not overflow');
  const owen = picModel('owen-xs-224');
  assert.deepEqual(probabilities(owen, [0.1, 0.2, 0.7]), [0.1, 0.2, 0.7]);
  assert.throws(() => probabilities(a, [1, 2, 3]), /3 values for 2 labels/);
});

test('the score of a category is the sum of the probabilities of its labels, in the order of the model\'s own labels', () => {
  const owen = picModel('owen-xs-224');
  const probs = [0.1, 0.2, 0.7];                       // NSFL, NSFW, SFW
  assert.equal(categoryScore(owen, probs, 'nsfw'), 0.2);
  assert.equal(categoryScore(owen, probs, 'gore'), 0.1);
  const marqo = picModel('marqo-vit-tiny-384');        // labels nsfw, safe: index 0 is the unsafe class
  assert.equal(categoryScore(marqo, [0.9, 0.1], 'nsfw'), 0.9);
  const adam = picModel('adamcodd-vit-384');           // labels sfw, nsfw: index 1 is the unsafe class
  assert.equal(categoryScore(adam, [0.9, 0.1], 'nsfw'), 0.1);
  assert.equal(categoryScore(adam, [0.9, 0.1], 'gore'), null, 'a category the model does not have');
  // Synthetic model whose category has two labels.
  const split = { labels: ['safe', 'topless', 'explicit'], categories: { nsfw: ['topless', 'explicit'] } };
  assert.ok(Math.abs(categoryScore(split, [0.5, 0.25, 0.25], 'nsfw') - 0.5) < 1e-12, 'the labels of a category add up');
  assert.equal(categoryScore(split, [0.1, 0.6, 0.6], 'nsfw'), 1, 'and the sum never passes 1');
});

test('the pixels are fed as channel, row, column, each value (byte / 255 - mean) / std', () => {
  const input = { size: 2, mean: [0.5, 0.5, 0.5], std: [0.5, 0.5, 0.5], scale: 1 / 255 };
  // four pixels: red, green, blue, white (alpha is ignored)
  const rgba = Uint8ClampedArray.from([255, 0, 0, 255, 0, 255, 0, 7, 0, 0, 255, 0, 255, 255, 255, 255]);
  const out = toTensorData(rgba, input);
  assert.equal(out.length, 12);
  assert.deepEqual(Array.from(out.slice(0, 4)), [1, -1, -1, 1], 'the red plane');
  assert.deepEqual(Array.from(out.slice(4, 8)), [-1, 1, -1, 1], 'the green plane');
  assert.deepEqual(Array.from(out.slice(8, 12)), [-1, -1, 1, 1], 'the blue plane');
  assert.throws(() => toTensorData(rgba.slice(0, 8), input), /expected 16 bytes/);
  // A graph with normalization built in takes the raw bytes.
  const raw = toTensorData(rgba, { size: 2, mean: [0, 0, 0], std: [1, 1, 1], scale: 1 });
  assert.deepEqual(Array.from(raw.slice(0, 4)), [255, 0, 0, 255]);
});

test('the shared runtime answers a file request from the folder of the repository that the request names', () => {
  assert.deepEqual(parseKey('https://huggingface.co/AdamCodd/vit-base-nsfw-detector/resolve/8587de998f441aac03fdd57a85d2e4cb808c7d64/onnx/model_q4.onnx'), { repo: 'AdamCodd/vit-base-nsfw-detector', path: 'onnx/model_q4.onnx' });
  assert.deepEqual(parseKey('onnx-community/kev-0.6b-ONNX/resolve/5a82/config.json'), { repo: 'onnx-community/kev-0.6b-ONNX', path: 'config.json' });
  assert.equal(parseKey('https://example.com/nothing'), null);
});
