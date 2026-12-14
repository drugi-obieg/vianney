// Shared settings of the vendored Transformers.js, used by every model of the extension.
//
// Kev-0.6B (kev-runtime.js) and the picture models (pic-runtime.js) run in the same page: the offscreen document, or
// the background page in Firefox. Transformers.js has a single `env`, so the custom cache is installed once and answers
// each request from the folder of the repository named in the request. A runtime registers a function for its
// repository with `provideFiles` and loads with `from_pretrained(repo, {revision})`. Transformers.js treats the files as
// remote, but no network request is made.
// The ONNX Runtime build (WebGPU with asyncify, or plain WebAssembly) is chosen once per page from the device. Both
// runtimes select the device the same way: WebGPU when an adapter is found.
const providers = new Map();        // 'owner/name' -> async (path) => Blob | null
let configured = null;

/** Registers the source of one repository's files: `fn(path)` returns the stored file as a Blob, or null. */
export function provideFiles(repo, fn) {
  providers.set(repo, fn);
}

/** Parses the address Transformers.js requests, `.../<owner>/<name>/resolve/<revision>/<path>`, into {repo, path}. */
export function parseKey(key) {
  const m = /^(?:https?:\/\/[^/]+\/)?([^/]+\/[^/]+)\/resolve\/[^/]+\/(.+)$/.exec(String(key));
  return m ? { repo: m[1], path: m[2] } : null;
}

/**
 * Configures the vendored runtime. A repeated call keeps the first configuration and its device.
 * @param {object} tf the module of transformers.min.js
 * @param {{device: 'webgpu'|'wasm', runtime: {ortModule: string, ortWasm: string, ortPlainModule: string, ortPlainWasm: string}}} o
 */
export function configureRuntime(tf, { device, runtime }) {
  const { env } = tf;
  if (configured && configured.device !== device) {
    // ONNX Runtime loads its WebAssembly module once per page, so a different device would need the other build
    throw Object.assign(new Error(`the runtime of this page was started for ${configured.device}; ${device} needs a new page`), { code: 'device-mismatch' });
  }
  if (!configured) {
    const plain = device === 'wasm';
    env.allowLocalModels = false;
    env.allowRemoteModels = true;                 // the "remote" files are answered by the custom cache below
    env.useBrowserCache = false;
    env.useWasmCache = false;
    env.backends.onnx.wasm.wasmPaths = {
      mjs: chrome.runtime.getURL(plain ? runtime.ortPlainModule : runtime.ortModule),
      wasm: chrome.runtime.getURL(plain ? runtime.ortPlainWasm : runtime.ortWasm),
    };
    env.backends.onnx.wasm.proxy = false;
    env.backends.onnx.wasm.numThreads = 1;        // more threads need cross-origin isolation, which the extension does not request
    env.useCustomCache = true;
    env.customCache = {
      async match(key) {
        const k = parseKey(key);
        const provide = k && providers.get(k.repo);
        if (!provide) return undefined;
        const blob = await provide(k.path);
        return blob ? new Response(blob, { status: 200 }) : undefined;
      },
      async put() { /* no-op: the files come from the extension's own download */ },
    };
    configured = { device };
  }
  return env;
}

/** Clears the page's setup. For tests. */
export function resetForTests() {
  providers.clear();
  configured = null;
}
