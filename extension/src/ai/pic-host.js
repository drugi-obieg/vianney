// The picture models and their downloader, as one object that does not care where it lives (see kev-host.js, which holds it beside Kev-0.6B: there is one
// offscreen document per extension). `send` takes what it announces: {type: 'pic-progress', job, runtime} and {type: 'pic-idle'}.
// The operations (handle): pic-ask, pic-download, pic-pause, pic-cancel, pic-delete, pic-unload, pic-status. Who may call them is the business of whoever holds the host.
// Only one download runs at a time (the files are small, and the bandwidth is the owner's); a second one is refused with `busy`.
import { PicRuntime } from './pic-runtime.js';
import { picModel } from '../core/picmodels.js';
import { removeFiles } from './pic-store.js';

export function createPicHost({ send }) {
  const IDLE_MS = 5 * 60 * 1000;     // CHOICE: the model leaves memory after five minutes without a picture

  let job = { phase: 'idle' };       // idle | checking | downloading | paused | error; with `model` once a download was started
  let worker = null;
  let stopping = null;               // 'pause' | 'cancel' while the worker is being stopped
  let stopWaiters = [];

  const runtime = new PicRuntime({
    idleMs: IDLE_MS,
    onIdle: () => { if (job.phase === 'idle') send({ type: 'pic-idle' }); },
    onState: () => announce(),
  });

  function announce() {
    send({ type: 'pic-progress', job, runtime: runtime.snapshot() });
  }

  function setJob(next) {
    job = next;
    announce();
  }

  const busy = () => job.phase === 'downloading' || job.phase === 'checking';

  function stopWorker() {
    if (worker) { worker.terminate(); worker = null; }
    for (const done of stopWaiters.splice(0)) done();
  }

  function stopAndWait(why) {
    if (!worker) return Promise.resolve();
    stopping = why;
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, 5000);
      stopWaiters.push(() => { clearTimeout(timer); resolve(); });
      worker.postMessage({ op: why });
    });
  }

  async function startDownload(modelId, set, base) {
    const model = picModel(modelId);
    if (!model || !model.sets[set]) return { ok: false, error: 'unknown model or set' };
    if (busy()) return job.model === modelId ? { ok: true, already: true } : { ok: false, error: 'busy' };
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    if (runtime.model === modelId) await runtime.unload();            // never keep the model in memory while its files are being written
    stopWorker();
    stopping = null;
    setJob({ phase: 'checking', model: modelId, set, done: 0, total: 0, bytesPerSecond: 0, file: null });
    worker = new Worker(new URL('./pic-download-worker.js', import.meta.url), { type: 'module' });
    worker.onerror = (e) => { stopWorker(); setJob({ phase: 'error', model: modelId, set, error: { code: 'worker', message: String(e.message || 'the downloader stopped') } }); };
    worker.onmessage = async (e) => {
      const m = e.data || {};
      if (m.type === 'progress') {
        job = { ...job, phase: m.phase === 'checking' ? 'checking' : 'downloading', done: m.done, total: m.total, bytesPerSecond: m.bytesPerSecond || 0, file: m.file, fileIndex: m.fileIndex, files: m.files, fileDone: m.fileDone, fileTotal: m.fileTotal };
        announce();
      } else if (m.type === 'done') {
        stopWorker();
        setJob({ phase: 'idle', model: modelId, set, finished: true });
      } else if (m.type === 'stopped') {
        stopWorker();
        if (stopping === 'cancel' || m.why === 'cancel') { await removeFiles(model).catch(() => {}); setJob({ phase: 'idle' }); } else setJob({ ...job, phase: 'paused', bytesPerSecond: 0 });
        stopping = null;
      } else if (m.type === 'error') {
        stopWorker();
        setJob({ phase: 'error', model: modelId, set, done: job.done, total: job.total, error: { code: m.code, message: m.message, file: m.file } });
      }
    };
    worker.postMessage({ op: 'start', model: modelId, set, base: base || null });
    return { ok: true };
  }

  function stopDownload(why) {
    const model = picModel(job.model);
    if (!worker) {
      if (why === 'cancel') return (model ? removeFiles(model) : Promise.resolve()).then(() => { setJob({ phase: 'idle' }); return { ok: true }; });
      setJob({ ...job, phase: 'paused' });
      return { ok: true };
    }
    stopping = why;
    worker.postMessage({ op: why });
    return { ok: true };
  }

  async function handle(msg) {
    switch (msg.op) {
      case 'pic-ask':
        if (busy() && job.model === msg.model) return { p: null, error: 'downloading' };
        return runtime.ask(msg);
      case 'pic-download':
        return startDownload(msg.model, msg.set, msg.base);
      case 'pic-pause':
        return stopDownload('pause');
      case 'pic-cancel':
        return stopDownload('cancel');
      case 'pic-delete': {                 // one model's files (msg.model), or all of them
        const model = msg.model ? picModel(msg.model) : null;
        if (!job.model || !model || job.model === model.id) { await stopAndWait('cancel'); stopWorker(); }
        if (!model || runtime.model === model.id) await runtime.unload();
        if (!model || job.model === model.id) setJob({ phase: 'idle' });
        return { ok: true };
      }
      case 'pic-unload':
        await runtime.unload();
        return { ok: true };
      case 'pic-status':
        return { job, runtime: runtime.snapshot() };
      default:
        return { error: 'unknown op' };
    }
  }

  /** True while something would be lost by closing the page: a download, or a model in memory. */
  const active = () => busy() || runtime.state === 'loading' || runtime.state === 'ready';

  async function destroy() {
    stopWorker();
    stopping = null;
    await runtime.unload();
  }

  return { handle, announce, destroy, active, snapshot: () => ({ job, runtime: runtime.snapshot() }) };
}
