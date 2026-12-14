// The settings of the vendored Transformers.js that every model of the extension shares, in one place.
//
// Two runtimes live in the same page (the offscreen document, or the background page in Firefox): Kev-0.6B (kev-runtime.js) and the picture models (pic-runtime.js).
// Transformers.js keeps ONE `env`, so both used to set `env.customCache` before loading, which would send one model's file requests to the other's folder if the two loads
// overlapped. Now the cache is installed once and answers each request from the folder of the repository that the request names: a runtime registers a function for its
// repository (`provideFiles`) and Transformers.js is told to ask for files "remotely" with `from_pretrained(repo, {revision})`; nothing is fetched from anywhere.
// The ONNX Runtime files (the WebGPU build with asyncify, or the plain WebAssembly one) are chosen once per page by the device, so two models that run on the same device
// agree; both runtimes pick the device in the same way (WebGPU when an adapter is found).
const providers = new Map();        // 'owner/name' -> async (path) => Blob | null
let configured = null;

/** Register where the files of one repository come from: `fn(path)` gives the stored file as a Blob, or null. */
export function provideFiles(repo, fn) {
  providers.set(repo, fn);
}

/** The address Transformers.js asks for: .../<owner>/<name>/resolve/<revision>/<path> */
export function parseKey(key) {
  const m = /^(?:https?:\/\/[^/]+\/)?([^/]+\/[^/]+)\/resolve\/[^/]+\/(.+)$/.exec(String(key));
  return m ? { repo: m[1], path: m[2] } : null;
}

/**
 * Set up the vendored runtime. Safe to call again: the second call finds it done (the device is the first one's).
 * @param {object} tf the module of transformers.min.js
 * @param {{device: 'webgpu'|'wasm', runtime: {ortModule: string, ortWasm: string, ortPlainModule: string, ortPlainWasm: string}}} o
 */
export function configureRuntime(tf, { device, runtime }) {
  const { env } = tf;
  if (configured && configured.device !== device) {
    // ONNX Runtime loads its WebAssembly module once per page: a different device would need the other build, which cannot be loaded now
    throw Object.assign(new Error(`the runtime of this page was started for ${configured.device}; ${device} needs a new page`), { code: 'device-mismatch' });
  }
  if (!configured) {
    const plain = device === 'wasm';
    env.allowLocalModels = false;
    env.allowRemoteModels = true;                 // the "remote" files are answered by the custom cache below: nothing is fetched
    env.useBrowserCache = false;
    env.useWasmCache = false;
    env.backends.onnx.wasm.wasmPaths = {
      mjs: chrome.runtime.getURL(plain ? runtime.ortPlainModule : runtime.ortModule),
      wasm: chrome.runtime.getURL(plain ? runtime.ortPlainWasm : runtime.ortWasm),
    };
    env.backends.onnx.wasm.proxy = false;
    env.backends.onnx.wasm.numThreads = 1;        // more threads need cross-origin isolation, which the extension does not ask for
    env.useCustomCache = true;
    env.customCache = {
      async match(key) {
        const k = parseKey(key);
        const provide = k && providers.get(k.repo);
        if (!provide) return undefined;
        const blob = await provide(k.path);
        return blob ? new Response(blob, { status: 200 }) : undefined;
      },
      async put() { /* nothing is ever stored here: the files come from our own download */ },
    };
    configured = { device };
  }
  return env;
}

/** For the tests: forget the page's setup. */
export function resetForTests() {
  providers.clear();
  configured = null;
}
