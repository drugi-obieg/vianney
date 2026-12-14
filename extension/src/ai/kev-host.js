// Hosts the local model and its downloader as one object, independent of where it runs. kev-backend.js chooses the place:
//  - a hidden offscreen document in Chrome. Its page (kev-offscreen.js) wraps this object in a message listener. The
//    service worker stops after 30 seconds without work and cannot load the runtime's module files, so the model needs
//    a page of its own.
//  - the background page in Firefox and Safari, whose background is an event page with a window, a DOM and Workers
//    (they have no offscreen documents). A page does not receive its own messages, so progress goes to the service
//    worker's code through `send`.
// `send` receives the host's announcements: {type: 'kev-progress', job, runtime} and {type: 'kev-idle'}.
// Operations (`handle`): ask, download, pause, cancel, prepare-delete, unload, status. Checking who may call them is
// the job of whoever holds the host.
// The picture models (pic-host.js) run in the same host, because an extension has one offscreen document. Their
// operations all start with `pic-` and are passed on. `kev-idle` is announced only when both model kinds are idle,
// because it makes the service worker close the page.
import { KevRuntime } from './kev-runtime.js';
import { removeAll } from './kev-store.js';
import { createPicHost } from './pic-host.js';

export function createHost({ send }) {
  const IDLE_MS = 5 * 60 * 1000;     // unload after five minutes without a question (chosen, not measured)

  let job = { phase: 'idle' };       // idle | checking | downloading | paused | error
  let worker = null;
  let stopping = null;               // 'pause' | 'cancel' while the worker is being stopped
  let stopWaiters = [];              // resolved when the worker reports that it stopped (its file handles are closed by then)
  let persisted = null;              // answer of navigator.storage.persist() (null: not asked yet)

  const kevIdle = () => job.phase === 'idle' && runtime.state !== 'loading' && runtime.state !== 'ready';
  const pic = createPicHost({
    send: (msg) => {
      if (msg.type === 'pic-idle') { if (kevIdle()) send({ type: 'kev-idle' }); } else send(msg);
    },
  });

  const runtime = new KevRuntime({
    idleMs: IDLE_MS,
    onIdle: () => { if (job.phase === 'idle' && !pic.active()) send({ type: 'kev-idle' }); },
    onState: () => announce(),
  });

  function announce() {
    send({ type: 'kev-progress', job, runtime: runtime.snapshot() });
  }

  function setJob(next) {
    job = next;
    announce();
  }

  function stopWorker() {
    if (worker) { worker.terminate(); worker = null; }
    for (const done of stopWaiters.splice(0)) done();
  }

  /** Asks the worker to stop and waits up to 5 s for its report, because a file it holds open cannot be deleted. */
  function stopAndWait(why) {
    if (!worker) return Promise.resolve();
    stopping = why;
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, 5000);
      stopWaiters.push(() => { clearTimeout(timer); resolve(); });
      worker.postMessage({ op: why });
    });
  }

  async function startDownload(set, base) {
    if (job.phase === 'downloading' || job.phase === 'checking') return { ok: true, already: true };
    // request persistent storage; `unlimitedStorage` already exempts the extension from eviction, but some profiles
    // (measured: headless Chrome) still answer no
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().then((ok) => { persisted = !!ok; }, () => { persisted = false; });
    await runtime.unload();                              // the model is unloaded while its files are written
    stopWorker();
    stopping = null;
    setJob({ phase: 'checking', set, done: 0, total: 0, bytesPerSecond: 0, file: null });
    worker = new Worker(new URL('./kev-download-worker.js', import.meta.url), { type: 'module' });
    worker.onerror = (e) => { stopWorker(); setJob({ phase: 'error', set, error: { code: 'worker', message: String(e.message || 'the downloader stopped') } }); };
    worker.onmessage = async (e) => {
      const m = e.data || {};
      if (m.type === 'progress') {
        job = { ...job, phase: m.phase === 'checking' ? 'checking' : 'downloading', done: m.done, total: m.total, bytesPerSecond: m.bytesPerSecond || 0, file: m.file, fileIndex: m.fileIndex, files: m.files, fileDone: m.fileDone, fileTotal: m.fileTotal };
        announce();
      } else if (m.type === 'done') {
        stopWorker();
        setJob({ phase: 'idle', set, finished: true });
      } else if (m.type === 'stopped') {
        stopWorker();
        if (stopping === 'cancel' || m.why === 'cancel') { await removeAll().catch(() => {}); setJob({ phase: 'idle' }); } else setJob({ ...job, phase: 'paused', bytesPerSecond: 0 });
        stopping = null;
      } else if (m.type === 'error') {
        stopWorker();
        setJob({ phase: 'error', set, done: job.done, total: job.total, error: { code: m.code, message: m.message, file: m.file } });
      }
    };
    worker.postMessage({ op: 'start', set, base: base || null });
    return { ok: true };
  }

  function stopDownload(why) {
    if (!worker) { if (why === 'cancel') return removeAll().then(() => { setJob({ phase: 'idle' }); return { ok: true }; }); setJob({ ...job, phase: 'paused' }); return { ok: true }; }
    stopping = why;
    worker.postMessage({ op: why });
    return { ok: true };
  }

  async function handle(msg) {
    switch (msg.op) {
      case 'ask':
        if (job.phase === 'downloading' || job.phase === 'checking') return { p: null, error: 'downloading' };
        return runtime.ask(msg);
      case 'download':
        return startDownload(msg.set, msg.base);
      case 'pause':
        return stopDownload('pause');
      case 'cancel':
        return stopDownload('cancel');
      case 'prepare-delete':
        await stopAndWait('cancel');
        stopWorker();
        await runtime.unload();
        setJob({ phase: 'idle' });
        return { ok: true };
      case 'unload':
        await runtime.unload();
        return { ok: true };
      case 'status':
        return { job, runtime: runtime.snapshot(), persisted, pic: pic.snapshot() };
      default:
        if (typeof msg.op === 'string' && msg.op.startsWith('pic-')) return pic.handle(msg);
        return { error: 'unknown op' };
    }
  }

  /** Stops the downloader and unloads the models. The files stay. */
  async function destroy() {
    stopWorker();
    stopping = null;
    await runtime.unload();
    await pic.destroy();
  }

  return { handle, announce: () => { announce(); pic.announce(); }, destroy };
}
