// Checks extension/src/core/picmodels.js against Hugging Face: node tools/check-pic-manifest.mjs [--full] [<model id>]
//
// Read-only, for every picture model (or the one named). The steps:
//  1. Fetches the pinned commit from the API; the size of every pinned file must equal the API's and the SHA-256
//     of every large file must equal the API's `lfs.sha256`.
//  2. Downloads the small files (not stored with Git LFS): size and SHA-256 must equal the pin and the Git blob id
//     the API's. config.json is parsed; its labels (`id2label` or `label_names`) and image size must equal those
//     in picmodels.js. (SigLIP 2 has no labels of its own; its descriptions are in core/concepts.js.)
//  3. Requests the first 16 bytes of each file with a `Range` header, through the redirect, and expects `206` and a
//     `Content-Range` with the pinned total size (a resumed download relies on this).
//  4. With --full, streams the large files and computes their SHA-256 (about 200 MB for all models; nothing is kept).
// Exit status 1 when anything differs.
import { createHash } from 'node:crypto';
import { PIC_MODELS, filesFor, downloadUrl } from '../extension/src/core/picmodels.js';

const FULL = process.argv.includes('--full');
const only = process.argv.slice(2).find((a) => !a.startsWith('--'));
let failures = 0;
const ok = (msg) => console.log('ok    ' + msg);
const bad = (msg) => { failures++; console.log('FAIL  ' + msg); };
const check = (cond, msg) => (cond ? ok(msg) : bad(msg));
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const gitBlobId = (buf) => createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');
const getJson = async (url) => { const res = await fetch(url); if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`); return res.json(); };

for (const model of PIC_MODELS.filter((m) => !only || m.id === only)) {
  console.log(`\n== ${model.id}  ${model.repo} @ ${model.commit.slice(0, 8)}`);
  const api = `https://huggingface.co/api/models/${model.repo}`;
  const info = await getJson(`${api}/revision/${model.commit}?blobs=true`);
  check(info.sha === model.commit, 'the API knows the pinned commit');
  const tree = await getJson(`${api}/tree/${model.commit}?recursive=true`);
  const byPath = new Map(tree.map((e) => [e.path, e]));
  const siblings = new Map((info.siblings || []).map((s) => [s.rfilename, s]));
  const every = [...new Map(model.setOrder.flatMap((s) => filesFor(model, s)).map((f) => [f.path, f])).values()];
  for (const f of every) {
    const t = byPath.get(f.path);
    const s = siblings.get(f.path);
    if (!t || !s) { bad(`${f.path}: not in the repository at the pinned commit`); continue; }
    check(t.size === f.size && s.size === f.size, `${f.path}: size ${f.size} (API ${t.size})`);
    if (s.lfs) check(s.lfs.sha256 === f.sha256, `${f.path}: SHA-256 equals the API's lfs.sha256`);
  }
  for (const f of every.filter((x) => !(siblings.get(x.path) || {}).lfs)) {
    const buf = Buffer.from(await (await fetch(downloadUrl(model, f.path))).arrayBuffer());
    check(buf.length === f.size, `${f.path}: downloaded ${buf.length} bytes`);
    check(sha256(buf) === f.sha256, `${f.path}: SHA-256 of the download equals the pin`);
    check(gitBlobId(buf) === (byPath.get(f.path) || {}).oid, `${f.path}: Git blob id equals the API's`);
    if (f.path === 'config.json') {
      const cfg = JSON.parse(buf.toString('utf8'));
      const labels = cfg.id2label ? Object.keys(cfg.id2label).sort((a, b) => a - b).map((k) => cfg.id2label[k]) : (cfg.label_names || (cfg.pretrained_cfg && cfg.pretrained_cfg.label_names));
      const norm = (l) => String(l).toLowerCase().replace(/^(safe|normal)$/, 'sfw');      // authors name the same label differently ("safe", "normal")
      if (labels && model.output !== 'concepts') check(JSON.stringify(labels.map(norm)) === JSON.stringify(model.labels.map(norm)), `config.json: labels ${JSON.stringify(labels)} agree with ${JSON.stringify(model.labels)}`);
      const size = cfg.image_size || (cfg.vision_config && cfg.vision_config.image_size) || (cfg.pretrained_cfg && cfg.pretrained_cfg.input_size && cfg.pretrained_cfg.input_size[1]);
      if (size) check(size === model.input.size, `config.json: image size ${size} equals the input size`);
    }
  }
  for (const f of every) {
    const res = await fetch(downloadUrl(model, f.path), { headers: { Range: 'bytes=0-15' }, redirect: 'follow' });
    const buf = Buffer.from(await res.arrayBuffer());
    const cr = res.headers.get('content-range') || '';
    check(res.status === 206 && buf.length === 16 && cr === `bytes 0-15/${f.size}`, `${f.path}: Range answered ${res.status} "${cr}" from ${new URL(res.url).host}`);
  }
  if (FULL) {
    for (const f of every.filter((x) => (siblings.get(x.path) || {}).lfs)) {
      const res = await fetch(downloadUrl(model, f.path));
      const h = createHash('sha256');
      let n = 0;
      for await (const chunk of res.body) { h.update(chunk); n += chunk.length; }
      check(n === f.size && h.digest('hex') === f.sha256, `${f.path}: streamed ${n} bytes, SHA-256 equals the pin`);
    }
  }
}
console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
process.exit(failures ? 1 : 0);
