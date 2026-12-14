// Pins a picture model. Usage: node tools/pin-pic-model.mjs <repo> [<commit>] [--files=a,b,c]
// Reads Hugging Face without writing any file and prints, for the repository at one commit, every file of a browser build
// (config, preprocessing and the ONNX files) with its size and SHA-256, as the entries extension/src/core/picmodels.js needs.
// Large files are Git LFS files, so the API supplies their SHA-256; small files are downloaded and hashed here.
// Without --files it lists every file of the commit, so the files to pin can be chosen.
import { createHash } from 'node:crypto';

const [repo, maybeCommit] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const filesArg = (process.argv.find((a) => a.startsWith('--files=')) || '').slice(8);
if (!repo) { console.error('usage: node tools/pin-pic-model.mjs <repo> [<commit>] [--files=a,b,c]'); process.exit(2); }
const get = async (url) => { const r = await fetch(url); if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`); return r; };
const info = await (await get(`https://huggingface.co/api/models/${repo}${maybeCommit ? `/revision/${maybeCommit}` : ''}?blobs=true`)).json();
const commit = info.sha;
const tree = await (await get(`https://huggingface.co/api/models/${repo}/tree/${commit}?recursive=true`)).json();
const byPath = new Map(tree.map((e) => [e.path, e]));
const siblings = new Map((info.siblings || []).map((s) => [s.rfilename, s]));
console.error(`${repo} @ ${commit}  licence ${info.cardData && info.cardData.license}  modified ${info.lastModified}`);
if (!filesArg) {
  for (const e of tree.filter((x) => x.type === 'file')) console.log(`${String(e.size).padStart(11)}  ${e.lfs ? 'lfs ' : '    '}${e.path}`);
  process.exit(0);
}
const out = [];
for (const path of filesArg.split(',')) {
  const t = byPath.get(path);
  const s = siblings.get(path);
  if (!t) { console.error(`not in the repository: ${path}`); process.exit(1); }
  let sha = s && s.lfs && s.lfs.sha256;
  if (!sha) {
    const buf = Buffer.from(await (await get(`https://huggingface.co/${repo}/resolve/${commit}/${path}`)).arrayBuffer());
    if (buf.length !== t.size) throw new Error(`${path}: downloaded ${buf.length}, the API says ${t.size}`);
    sha = createHash('sha256').update(buf).digest('hex');
  }
  out.push({ path, size: t.size, sha256: sha });
}
console.log(JSON.stringify({ repo, commit, license: info.cardData && info.cardData.license, files: out }, null, 2));
