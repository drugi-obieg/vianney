// What the settings page shows about the picture models: the row of each model (its state, its buttons) and the line of statistics under it.
// Pure, so that every state can be tested (tests/picinfo.test.js); the page that draws it is options/pictures.js.
import { chooseSet, totalBytes, megabytes } from './picmodels.js';
import { summarize } from './picstats.js';
import { t, N_, language, languageTag } from '../shared/i18n.js';

const mb = (bytes) => `${Math.round(bytes / 1e6)}`;
const seconds = (ms) => t('{n} s', { n: (ms / 1000).toFixed(ms < 1000 ? 2 : 1) });

/** "123 of 346 MB · 8.4 MB/s · file 4 of 5": what is done, the speed once there is one, the file when there are several. */
const progressLine = (done, total, job) => [
  t('{done} of {total} MB', { done: mb(done), total: mb(total) }),
  job.bytesPerSecond > 0 ? t('{speed} MB/s', { speed: (job.bytesPerSecond / 1e6).toFixed(1) }) : '',
  job.files > 1 ? t('file {n} of {total}', { n: (job.fileIndex || 0) + 1, total: job.files }) : '',
].filter(Boolean).join(' · ');

// The last part of the label of a set of files (core/picmodels.js: "WebGPU, half precision"), the part that a person reads after the name of the device.
export const PRECISIONS = [N_('half precision'), N_('4-bit'), N_('single precision')];

/** How a model runs, in a few words. */
export function picWay(model, set, device) {
  const precision = model.sets[set] ? model.sets[set].label.split(', ').pop() : set;
  return t('{device}, {precision}', { device: device === 'webgpu' ? 'WebGPU' : 'WebAssembly', precision: t(precision) });   // i18n-dynamic: one of PRECISIONS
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
  const plain = t(model.plain);       // i18n-dynamic: marked with N_() in core/picmodels.js
  const source = t(model.source);     // i18n-dynamic: marked with N_() in core/picmodels.js
  const license = t(model.license);   // i18n-dynamic: the long note is marked with N_() in core/picmodels.js; 'Apache-2.0' and 'MIT' are names and stay as they are
  const base = {
    id: 'not-downloaded', title: model.name, lede: plain, set, size, progress: null, detail: '', note: s.note || '', selected: !!s.selected,
    facts: t('{license}. {size} to download. Stored in this browser; nothing is sent anywhere.', { license, size }),
    explain: model.setOrder.length > 1 && set !== model.setOrder[0]
      ? t('{plain} Source: {source}. Built from {base}. Download size: {size} (the files for WebAssembly; a computer with WebGPU and half precision needs {big}).', { plain, source, base: model.baseModel, size, big: megabytes(totalBytes(model, model.setOrder[0])) })
      : t('{plain} Source: {source}. Built from {base}. Download size: {size}.', { plain, source, base: model.baseModel, size }),
  };
  if (s.unsupported) return { ...base, id: 'unsupported', label: t('Not available'), tone: 'no', lede: t('Not available in this browser yet.'), facts: t('Vianney works without it.'), buttons: [] };
  const download = { id: 'download', text: t('Download ({size})', { size }), primary: true };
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
    return { ...base, id: 'error', label: t('Failed'), tone: 'no', note: `${e.file ? e.file + ': ' : ''}${e.message || t('the download stopped')}`, buttons: [{ id: 'retry', text: t('Retry'), primary: true }, ...del.slice(0, 1)] };
  }
  const other = s.busyWith ? { id: 'download', text: t('Download ({size})', { size }), primary: true, disabled: true, why: t('Another model is being downloaded: wait for it, or cancel it.') } : null;
  if (stored && stored.complete) {
    const rt = s.runtime && s.runtime.model === model.id ? s.runtime : null;
    if (rt && rt.state === 'error') {
      return { ...base, id: 'error', label: t('Cannot run'), tone: 'no', note: `${(rt.error && rt.error.message) || t('the model could not be started')}`, buttons: [{ id: 'retry-run', text: t('Try again'), primary: true }, ...del] };
    }
    const way = rt && rt.device ? picWay(model, stored.set, rt.device) : '';
    const detail = way && rt.lastMs ? t('{way}, {time} for the last picture', { way, time: seconds(rt.lastMs) }) : way;
    return { ...base, id: 'ready', label: s.selected ? t('In use') : t('Ready'), tone: 'ok', detail, buttons: del };
  }
  if (job.phase === 'paused' || (stored && stored.partial)) {
    const have = Math.min(stored ? stored.bytesHave : 0, total);
    return { ...base, id: 'paused', label: t('Paused'), tone: 'todo', progress: { fraction: total ? have / total : 0, text: t('{have} of {total} MB downloaded', { have: mb(have), total: mb(total) }) },
      buttons: [other ? { ...other, text: t('Resume') } : { id: 'download', text: t('Resume'), primary: true }, ...(s.confirmDelete ? del : [{ id: 'delete', text: t('Delete what was downloaded') }])] };
  }
  return { ...base, id: 'not-downloaded', label: t('Not downloaded'), tone: 'todo', buttons: [other || download] };
}

// The date in the language that is set (English: the browser's own way of writing it, as before).
const day = (ms) => new Date(ms).toLocaleDateString(language() === 'en' ? undefined : languageTag(), { year: 'numeric', month: 'short', day: 'numeric' });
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
    const flagged = `${sum.flagged}${share(sum.flaggedShare)}`;
    const parts = [
      t('{n} checked since {date}', { n: sum.checked, date: day(sum.since) }),
      category === 'gore' ? t('{count} gory at {level} or more', { count: flagged, level: level.toFixed(2) }) : t('{count} indecent at {level} or more', { count: flagged, level: level.toFixed(2) }),
      sum.flagged ? t('{n} marked wrong ({share}%)', { n: sum.wrong, share: Math.round(sum.wrongShare * 1000) / 10 }) : t('{n} marked wrong', { n: sum.wrong }),
    ];
    if (sum.msAverage !== null) parts.push(t('{avg} on average (slowest {max})', { avg: seconds(sum.msAverage), max: seconds(sum.msMax) }));
    out.push({ category, text: parts.join(' · '), histogram: s.hist, wrong: sum.wrong });
  }
  return out;
}
