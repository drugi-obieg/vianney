// What the settings page tells the user about the local models: the row of Kev-0.6B (the model that answers the rules' questions), what advice follows from it,
// and what this computer reports (the graphics chip and the free disk space, which decide how Kev-0.6B and the picture models run). Pure functions, no browser APIs,
// so they can be tested. The row of a picture model is core/picinfo.js's business.
//
// (Chrome's own model, Gemini Nano, had rows and a checklist here until 2026-12-14; it was removed, see plan.md section 4.2.)

import { chooseSet, megabytes, totalBytes } from '../ai/kev-manifest.js';

const GiB = 1024 ** 3;

/** "44 GiB", "19.6 GiB": binary units. One decimal below 25 GiB. */
export function gib(bytes) {
  return `${(bytes / GiB).toFixed(bytes >= 25 * GiB ? 0 : 1)} GiB`;
}

// The local text model: it works in every browser that can run WebAssembly.
export const KEV_MODEL = {
  id: 'kev',
  title: 'Kev-0.6B',
  lede: 'Runs on this computer in any browser. Reads titles and comments before you see them.',
  used: 'A small English decision model (Apache-2.0). It answers the rule questions that word lists cannot settle. The files are downloaded once, kept in this browser, and nothing is sent anywhere.',
};

const mb = (bytes) => `${Math.round(bytes / 1e6)}`;
const mbps = (bytesPerSecond) => `${(bytesPerSecond / 1e6).toFixed(1)} MB/s`;

/** How the local model runs, in a few words: "WebGPU, q4f16" or "WebAssembly, q4: slow". */
export function kevWay(set, device, gpu) {
  const dev = device || (set === 'q4f16' || (gpu && gpu.webgpu) ? 'webgpu' : 'wasm');
  if (dev === 'webgpu') return `WebGPU, ${set}`;
  return `WebAssembly, ${set}: slow`;
}

/**
 * What the row of the local model shows, from what is known about it. Pure, so that every state can be tested.
 * @param {{gpu?: {webgpu?: boolean, f16?: boolean}|null,
 *          stored?: {set: string, complete: boolean, partial?: boolean, bytesHave: number, bytesTotal: number}|null,
 *          job?: {phase: string, set?: string, done?: number, total?: number, bytesPerSecond?: number, fileIndex?: number, files?: number, error?: {code?: string, message?: string, file?: string}}|null,
 *          runtime?: {state: string, device?: string, set?: string, error?: {message?: string}|null}|null,
 *          confirmDelete?: boolean, note?: string, unsupported?: boolean}} s
 * @returns {{id: string, label: string, tone: 'ok'|'todo'|'busy'|'no'|'unknown', title: string, lede: string, facts: string, set: string, size: string,
 *            progress: {fraction: number, text: string}|null, detail: string, note: string, buttons: {id: string, text: string, primary?: boolean}[], explain: string}}
 */
export function kevStatusInfo(s = {}) {
  const job = s.job || { phase: 'idle' };
  const stored = s.stored || null;
  const pick = chooseSet(s.gpu || {});
  const set = job.set || (stored && (stored.complete || stored.partial) ? stored.set : pick.set);
  const total = totalBytes(set);
  const size = megabytes(total);
  const base = {
    title: KEV_MODEL.title, lede: KEV_MODEL.lede, set, size, progress: null, detail: '', note: s.note || '',
    facts: 'Apache-2.0, English only. Stored in this browser; nothing is sent anywhere.',
    explain: `${KEV_MODEL.used} Download size: ${size}${set === 'q4' ? ' (the files for WebAssembly; a computer with WebGPU and half precision needs 346 MB)' : ''}.`,
  };
  if (s.unsupported) {
    // a build for a browser where the local model is not offered (shared/target.js): the row says so, and nothing in it can be pressed
    return { ...base, id: 'unsupported', label: 'Not available', tone: 'no', lede: 'Not available in this browser yet.', facts: 'Vianney works without it: the word lists decide.',
      explain: 'The local model has not been tried on iPhone and iPad, where the system ends a process that grows by a few hundred megabytes. Everything else in Vianney works without it.', buttons: [] };
  }
  const download = { id: 'download', text: `Download Kev-0.6B (${size})`, primary: true };
  const del = s.confirmDelete
    ? [{ id: 'delete-yes', text: `Delete ${mb(stored && stored.bytesHave ? stored.bytesHave : total)} MB` }, { id: 'delete-no', text: 'Keep' }]
    : [{ id: 'delete', text: 'Delete model files' }];

  if (job.phase === 'downloading' || job.phase === 'checking') {
    const tot = job.total || total;
    const done = Math.min(job.done || 0, tot);
    const where = job.files > 1 ? ` · file ${(job.fileIndex || 0) + 1} of ${job.files}` : '';
    const text = job.phase === 'checking'
      ? `Checking what was downloaded before: ${mb(done)} of ${mb(tot)} MB`
      : `${mb(done)} of ${mb(tot)} MB${job.bytesPerSecond > 0 ? ` · ${mbps(job.bytesPerSecond)}` : ''}${where}`;
    return { ...base, id: job.phase === 'checking' ? 'checking' : 'downloading', label: job.phase === 'checking' ? 'Checking' : 'Downloading', tone: 'busy', progress: { fraction: tot ? done / tot : 0, text },
      buttons: [{ id: 'pause', text: 'Pause' }, { id: 'cancel', text: 'Cancel' }] };
  }
  if (job.phase === 'error') {
    const e = job.error || {};
    const where = e.file ? `${e.file}: ` : '';
    return { ...base, id: 'error', label: 'Failed', tone: 'no', note: `${where}${e.message || 'the download stopped'}`, buttons: [{ id: 'retry', text: 'Retry', primary: true }, ...del.slice(0, 1)] };
  }
  if (stored && stored.complete) {
    const rt = s.runtime || null;
    if (rt && rt.state === 'error') {
      return { ...base, id: 'error', label: 'Cannot run', tone: 'no', note: `${(rt.error && rt.error.message) || 'the model could not be started'}`, buttons: del };
    }
    return { ...base, id: 'ready', label: 'Ready', tone: 'ok', detail: kevWay(stored.set, rt && rt.device, s.gpu), buttons: del };
  }
  if (job.phase === 'paused' || (stored && stored.partial)) {
    const have = Math.min(stored ? stored.bytesHave : 0, total);
    return { ...base, id: 'paused', label: 'Paused', tone: 'todo', progress: { fraction: total ? have / total : 0, text: `${mb(have)} of ${mb(total)} MB downloaded` },
      buttons: [{ id: 'download', text: 'Resume', primary: true }, ...(s.confirmDelete ? del : [{ id: 'delete', text: 'Delete what was downloaded' }])] };
  }
  return { ...base, id: 'not-downloaded', label: 'Not downloaded', tone: 'todo', buttons: [download] };
}

/**
 * A short sentence about what to do next, from the state of the row of Kev-0.6B (`kev`: the `id` that kevStatusInfo gives).
 * @param {{kev?: string}} s
 * @returns {{tone: string, text: string}[]}
 */
export function recommend(s) {
  if (s.kev === 'ready') return [{ tone: 'ok', text: 'Kev-0.6B is ready. Word lists now ask it when they cannot decide.' }];
  if (s.kev === 'not-downloaded') return [{ tone: 'todo', text: 'Download Kev-0.6B first: it runs on every computer, in any browser.' }];
  if (s.kev === 'downloading' || s.kev === 'checking') return [{ tone: 'busy', text: 'Kev-0.6B is downloading. You can leave this page: the download goes on.' }];
  return [];
}

/**
 * Rows about this computer, from what a page may read.
 * @param {{gpu?: {vendor?: string, architecture?: string, description?: string, f16?: boolean}|null, quotaBytes?: number, usageBytes?: number}} f
 * @returns {{label: string, value: string, note: string}[]}
 */
export function machineRows(f) {
  const rows = [];
  const g = f.gpu;
  const size = megabytes(totalBytes(chooseSet({ webgpu: !!g, f16: !!(g && g.f16) }).set));
  rows.push({
    label: 'Graphics',
    value: g ? [g.vendor, g.architecture, g.description].filter(Boolean).join(' ') || 'a graphics adapter is present' : 'none found by the browser',
    note: g
      ? `Kev-0.6B runs on the graphics chip here (WebGPU${g.f16 ? ' with half precision' : ', no half precision'}): ${size}.`
      : `Kev-0.6B runs on the processor here (WebAssembly, slow): ${size}.`,
  });
  if (typeof f.quotaBytes === 'number' && typeof f.usageBytes === 'number' && f.quotaBytes >= f.usageBytes) {
    // An extension with unlimitedStorage has no quota of its own: the browser reports what it stores plus the free space of the drive that holds the profile.
    rows.push({ label: 'Disk', value: `${gib(f.quotaBytes - f.usageBytes)} free`, note: 'On the drive of this browser profile, where the downloaded models are kept.' });
  }
  return rows;
}

/** "0.8 s", "12 s", "3 min 05 s" */
export function duration(seconds) {
  if (!Number.isFinite(seconds)) return 'unknown';
  if (seconds < 10) return `${seconds.toFixed(1)} s`;
  if (seconds < 120) return `${Math.round(seconds)} s`;
  const m = Math.floor(seconds / 60);
  return `${m} min ${String(Math.round(seconds - m * 60)).padStart(2, '0')} s`;
}
