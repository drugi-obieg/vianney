// What the settings page shows about the picture models: the row of each model (its state, its buttons) and the line of statistics under it.
// Pure, so that every state can be tested (tests/picinfo.test.js); the page that draws it is options/pictures.js.
import { chooseSet, totalBytes, megabytes } from './picmodels.js';
import { summarize } from './picstats.js';

const mb = (bytes) => `${Math.round(bytes / 1e6)}`;
const mbps = (bytesPerSecond) => `${(bytesPerSecond / 1e6).toFixed(1)} MB/s`;
const seconds = (ms) => `${(ms / 1000).toFixed(ms < 1000 ? 2 : 1)} s`;

/** How a model runs, in a few words. */
export function picWay(model, set, device) {
  const dev = device === 'webgpu' ? 'WebGPU' : 'WebAssembly';
  return `${dev}, ${model.sets[set] ? model.sets[set].label.split(', ').pop() : set}`;
}

/**
 * The row of one picture model.
 * @param {{model: object, gpu?: object|null, stored?: object|null, job?: object|null, runtime?: object|null, selected?: boolean, confirmDelete?: boolean, note?: string, unsupported?: boolean, busyWith?: string|null}} s
 *   `job`: the downloader's job when it is about THIS model (the page passes null for another model's); `busyWith`: the id of the model that is being downloaded, when it is another one
 */
export function picStatusInfo(s) {
  const { model } = s;
  const job = s.job || { phase: 'idle' };
  const stored = s.stored || null;
  const pick = chooseSet(model, s.gpu || {});
  const set = job.set || (stored && (stored.complete || stored.partial) ? stored.set : pick.set);
  const total = totalBytes(model, set);
  const size = megabytes(total);
  const base = {
    id: 'not-downloaded', title: model.name, lede: model.plain, set, size, progress: null, detail: '', note: s.note || '', selected: !!s.selected,
    facts: `${model.license}. ${size} to download. Stored in this browser; nothing is sent anywhere.`,
    explain: `${model.plain} Source: ${model.source}. Built from ${model.baseModel}. Download size: ${size}${model.setOrder.length > 1 && set !== model.setOrder[0] ? ' (the files for WebAssembly; a computer with WebGPU and half precision needs ' + megabytes(totalBytes(model, model.setOrder[0])) + ')' : ''}.`,
  };
  if (s.unsupported) return { ...base, id: 'unsupported', label: 'Not available', tone: 'no', lede: 'Not available in this browser yet.', facts: 'Vianney works without it.', buttons: [] };
  const download = { id: 'download', text: `Download (${size})`, primary: true };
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
    return { ...base, id: 'error', label: 'Failed', tone: 'no', note: `${e.file ? e.file + ': ' : ''}${e.message || 'the download stopped'}`, buttons: [{ id: 'retry', text: 'Retry', primary: true }, ...del.slice(0, 1)] };
  }
  const other = s.busyWith ? { id: 'download', text: `Download (${size})`, primary: true, disabled: true, why: 'Another model is being downloaded: wait for it, or cancel it.' } : null;
  if (stored && stored.complete) {
    const rt = s.runtime && s.runtime.model === model.id ? s.runtime : null;
    if (rt && rt.state === 'error') {
      return { ...base, id: 'error', label: 'Cannot run', tone: 'no', note: `${(rt.error && rt.error.message) || 'the model could not be started'}`, buttons: [{ id: 'retry-run', text: 'Try again', primary: true }, ...del] };
    }
    const way = rt && rt.device ? picWay(model, stored.set, rt.device) : '';
    const speed = rt && rt.lastMs ? `, ${seconds(rt.lastMs)} for the last picture` : '';
    return { ...base, id: 'ready', label: s.selected ? 'In use' : 'Ready', tone: 'ok', detail: way ? `${way}${speed}` : '', buttons: del };
  }
  if (job.phase === 'paused' || (stored && stored.partial)) {
    const have = Math.min(stored ? stored.bytesHave : 0, total);
    return { ...base, id: 'paused', label: 'Paused', tone: 'todo', progress: { fraction: total ? have / total : 0, text: `${mb(have)} of ${mb(total)} MB downloaded` },
      buttons: [other ? { ...other, text: 'Resume' } : { id: 'download', text: 'Resume', primary: true }, ...(s.confirmDelete ? del : [{ id: 'delete', text: 'Delete what was downloaded' }])] };
  }
  return { ...base, id: 'not-downloaded', label: 'Not downloaded', tone: 'todo', buttons: [other || download] };
}

const day = (t) => new Date(t).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
const share = (x) => (x === null ? '' : ` (${Math.round(x * 1000) / 10}%)`);

/**
 * The lines of the statistics of one model, for the categories it has counts for.
 * @param {{model: object, stats: Record<string, object>, levels: Record<string, number>}} s `stats` by `<model>|<category>`; `levels` the flag level of the rule of each category now
 * @returns {{category: string, text: string, histogram: number[], wrong: number}[]}
 */
export function picStatsLines({ model, stats = {}, levels = {} }) {
  const out = [];
  for (const category of Object.keys(model.categories)) {
    const s = stats[`${model.id}|${category}`];
    if (!s || !s.checked) continue;
    const level = levels[category] === undefined ? 0.5 : levels[category];
    const sum = summarize(s, level);
    const noun = category === 'gore' ? 'gory' : 'indecent';
    const parts = [
      `${sum.checked} checked since ${day(sum.since)}`,
      `${sum.flagged}${share(sum.flaggedShare)} ${noun} at ${level.toFixed(2)} or more`,
      `${sum.wrong} marked wrong${sum.flagged ? share(sum.wrongShare) : ''}`,
    ];
    if (sum.msAverage !== null) parts.push(`${seconds(sum.msAverage)} on average (slowest ${seconds(sum.msMax)})`);
    out.push({ category, text: parts.join(' · '), histogram: s.hist, wrong: sum.wrong });
  }
  return out;
}
