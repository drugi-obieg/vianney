// What the settings page tells the user about the local models: the row of Kev-0.6B (the model that answers the rules' questions), what advice follows from it,
// and what this computer reports (the graphics chip and the free disk space, which decide how Kev-0.6B and the picture models run). Pure functions, no browser APIs,
// so they can be tested. The row of a picture model is core/picinfo.js's business.
//
// (Chrome's own model, Gemini Nano, had rows and a checklist here until 2026-12-14; it was removed, see plan.md section 4.2.)

import { chooseSet, megabytes, totalBytes } from '../ai/kev-manifest.js';
import { t, N_ } from '../shared/i18n.js';

const GiB = 1024 ** 3;

/** "44 GiB", "19.6 GiB": binary units. One decimal below 25 GiB. */
export function gib(bytes) {
  return `${(bytes / GiB).toFixed(bytes >= 25 * GiB ? 0 : 1)} GiB`;
}

// The local text model: it works in every browser that can run WebAssembly. `lede` and `used` are English wordings that are shown through t() (kevStatusInfo does it).
export const KEV_MODEL = {
  id: 'kev',
  title: 'Kev-0.6B',
  lede: N_('Runs on this computer in any browser. Reads titles and comments before you see them.'),
  used: N_('A small English decision model (Apache-2.0). It answers the rule questions that word lists cannot settle. The files are downloaded once, kept in this browser, and nothing is sent anywhere.'),
};

const mb = (bytes) => `${Math.round(bytes / 1e6)}`;

/** "123 of 346 MB · 8.4 MB/s · file 4 of 5": what is done, the speed once there is one, the file when there are several. */
const progressLine = (done, total, job) => [
  t('{done} of {total} MB', { done: mb(done), total: mb(total) }),
  job.bytesPerSecond > 0 ? t('{speed} MB/s', { speed: (job.bytesPerSecond / 1e6).toFixed(1) }) : '',
  job.files > 1 ? t('file {n} of {total}', { n: (job.fileIndex || 0) + 1, total: job.files }) : '',
].filter(Boolean).join(' · ');

/** How the local model runs, in a few words: "WebGPU, q4f16" or "WebAssembly, q4: slow". */
export function kevWay(set, device, gpu) {
  const dev = device || (set === 'q4f16' || (gpu && gpu.webgpu) ? 'webgpu' : 'wasm');
  if (dev === 'webgpu') return t('WebGPU, {set}', { set });
  return t('WebAssembly, {set}: slow', { set });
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
  const lede = t(KEV_MODEL.lede);   // i18n-dynamic: marked with N_() in KEV_MODEL
  const used = t(KEV_MODEL.used);   // i18n-dynamic: marked with N_() in KEV_MODEL
  const base = {
    title: KEV_MODEL.title, lede, set, size, progress: null, detail: '', note: s.note || '',
    facts: t('Apache-2.0, English only. Stored in this browser; nothing is sent anywhere.'),
    explain: set === 'q4'
      ? t('{used} Download size: {size} (the files for WebAssembly; a computer with WebGPU and half precision needs 346 MB).', { used, size })
      : t('{used} Download size: {size}.', { used, size }),
  };
  if (s.unsupported) {
    // a build for a browser where the local model is not offered (shared/target.js): the row says so, and nothing in it can be pressed
    return { ...base, id: 'unsupported', label: t('Not available'), tone: 'no', lede: t('Not available in this browser yet.'), facts: t('Vianney works without it: the word lists decide.'),
      explain: t('The local model has not been tried on iPhone and iPad, where the system ends a process that grows by a few hundred megabytes. Everything else in Vianney works without it.'), buttons: [] };
  }
  const download = { id: 'download', text: t('Download Kev-0.6B ({size})', { size }), primary: true };
  const del = s.confirmDelete
    ? [{ id: 'delete-yes', text: t('Delete {mb} MB', { mb: mb(stored && stored.bytesHave ? stored.bytesHave : total) }) }, { id: 'delete-no', text: t('Keep') }]
    : [{ id: 'delete', text: t('Delete model files') }];

  if (job.phase === 'downloading' || job.phase === 'checking') {
    const tot = job.total || total;
    const done = Math.min(job.done || 0, tot);
    const text = job.phase === 'checking'
      ? t('Checking what was downloaded before: {done} of {total} MB', { done: mb(done), total: mb(tot) })
      : progressLine(done, tot, job);
    return { ...base, id: job.phase === 'checking' ? 'checking' : 'downloading', label: job.phase === 'checking' ? t('Checking') : t('Downloading'), tone: 'busy', progress: { fraction: tot ? done / tot : 0, text },
      buttons: [{ id: 'pause', text: t('Pause') }, { id: 'cancel', text: t('Cancel') }] };
  }
  if (job.phase === 'error') {
    const e = job.error || {};
    const where = e.file ? `${e.file}: ` : '';
    return { ...base, id: 'error', label: t('Failed'), tone: 'no', note: `${where}${e.message || t('the download stopped')}`, buttons: [{ id: 'retry', text: t('Retry'), primary: true }, ...del.slice(0, 1)] };
  }
  if (stored && stored.complete) {
    const rt = s.runtime || null;
    if (rt && rt.state === 'error') {
      return { ...base, id: 'error', label: t('Cannot run'), tone: 'no', note: `${(rt.error && rt.error.message) || t('the model could not be started')}`, buttons: del };
    }
    return { ...base, id: 'ready', label: t('Ready'), tone: 'ok', detail: kevWay(stored.set, rt && rt.device, s.gpu), buttons: del };
  }
  if (job.phase === 'paused' || (stored && stored.partial)) {
    const have = Math.min(stored ? stored.bytesHave : 0, total);
    return { ...base, id: 'paused', label: t('Paused'), tone: 'todo', progress: { fraction: total ? have / total : 0, text: t('{have} of {total} MB downloaded', { have: mb(have), total: mb(total) }) },
      buttons: [{ id: 'download', text: t('Resume'), primary: true }, ...(s.confirmDelete ? del : [{ id: 'delete', text: t('Delete what was downloaded') }])] };
  }
  return { ...base, id: 'not-downloaded', label: t('Not downloaded'), tone: 'todo', buttons: [download] };
}

/**
 * A short sentence about what to do next, from the state of the row of Kev-0.6B (`kev`: the `id` that kevStatusInfo gives).
 * @param {{kev?: string}} s
 * @returns {{tone: string, text: string}[]}
 */
export function recommend(s) {
  if (s.kev === 'ready') return [{ tone: 'ok', text: t('Kev-0.6B is ready. Word lists now ask it when they cannot decide.') }];
  if (s.kev === 'not-downloaded') return [{ tone: 'todo', text: t('Download Kev-0.6B first: it runs on every computer, in any browser.') }];
  if (s.kev === 'downloading' || s.kev === 'checking') return [{ tone: 'busy', text: t('Kev-0.6B is downloading. You can leave this page: the download goes on.') }];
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
  const onGraphics = g && g.f16
    ? t('Kev-0.6B runs on the graphics chip here (WebGPU with half precision): {size}.', { size })
    : t('Kev-0.6B runs on the graphics chip here (WebGPU, no half precision): {size}.', { size });
  rows.push({
    label: t('Graphics'),
    value: g ? [g.vendor, g.architecture, g.description].filter(Boolean).join(' ') || t('a graphics adapter is present') : t('none found by the browser'),
    note: g ? onGraphics : t('Kev-0.6B runs on the processor here (WebAssembly, slow): {size}.', { size }),
  });
  if (typeof f.quotaBytes === 'number' && typeof f.usageBytes === 'number' && f.quotaBytes >= f.usageBytes) {
    // An extension with unlimitedStorage has no quota of its own: the browser reports what it stores plus the free space of the drive that holds the profile.
    rows.push({ label: t('Disk'), value: t('{size} free', { size: gib(f.quotaBytes - f.usageBytes) }), note: t('On the drive of this browser profile, where the downloaded models are kept.') });
  }
  return rows;
}

/** "0.8 s", "12 s", "3 min 05 s" */
export function duration(seconds) {
  if (!Number.isFinite(seconds)) return t('unknown');
  if (seconds < 10) return t('{n} s', { n: seconds.toFixed(1) });
  if (seconds < 120) return t('{n} s', { n: Math.round(seconds) });
  const m = Math.floor(seconds / 60);
  return t('{m} min {s} s', { m, s: String(Math.round(seconds - m * 60)).padStart(2, '0') });
}
