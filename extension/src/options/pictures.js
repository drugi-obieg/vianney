// Picture-model section of the settings page (pane "Images"): a model selector, one row per classifier (download, pause,
// cancel, delete) and the statistics "What each model did". The statistics count the thumbnails each model looked at, the
// thumbnails it would flag at the current rule level, the thumbnails marked as false alarms ("This was wrong" in the
// Activity pane) and the time it takes.
// The text of each row comes from core/picinfo.js; this file draws it and sends the button messages to the service worker.
import { PIC_MODELS, PIC_HOST_PERMISSIONS, picModel, modelSetting, chooseSet } from '../core/picmodels.js';
import { picStatusInfo, picStatsLines } from '../core/picinfo.js';
import { flagAtFor } from '../core/sensitivity.js';
import { probeGpu } from '../ai/kev-gpu.js';
import { TARGET } from '../shared/target.js';
import { t } from '../shared/i18n.js';

/**
 * @param {{$: Function, h: Function, help: Function, getSettings: () => object, update: (fn: Function) => Promise<void>, getPack: () => object}} deps
 */
export function createPictures({ $, h, help, getSettings, update, getPack }) {
  const ui = { gpu: null, status: null, stats: {}, confirm: {}, notes: {}, views: new Map(), unsupported: !TARGET.kev };

  const send = (type, extra = {}) => chrome.runtime.sendMessage({ type, ...extra }).catch((e) => ({ ok: false, error: String((e && e.message) || e) }));

  async function fetchStatus() {
    ui.gpu = ui.gpu || await probeGpu();
    const preferSets = Object.fromEntries(PIC_MODELS.map((m) => [m.id, chooseSet(m, ui.gpu).set]));
    const r = await send('pic-status', { preferSets });
    if (r && r.models) ui.status = r;
    else if (r && r.unsupported) { ui.unsupported = true; ui.status = r; }
    const r2 = await send('pic-stats');
    if (r2 && r2.stats) ui.stats = r2.stats;
  }

  /** Returns the id of another model that is being downloaded (one download at a time), or null. */
  const busyWith = (id) => {
    const job = ui.status && ui.status.job;
    return job && job.model && job.model !== id && (job.phase === 'downloading' || job.phase === 'checking') ? job.model : null;
  };

  const infoOf = (model) => {
    const st = ui.status || {};
    const job = st.job && st.job.model === model.id ? st.job : null;
    const stored = st.models && st.models[model.id] ? st.models[model.id].stored : null;
    return picStatusInfo({ model, gpu: ui.gpu, stored, job, runtime: st.runtime, selected: modelSetting(getSettings()) === model.id, confirmDelete: !!ui.confirm[model.id], note: ui.notes[model.id] || '', unsupported: ui.unsupported, busyWith: busyWith(model.id) });
  };

  // ---------------------------------------------------------------- model selector
  function paintSelect() {
    const sel = $('pic-model');
    if (!sel) return;
    const current = modelSetting(getSettings());
    const infos = new Map(PIC_MODELS.map((m) => [m.id, infoOf(m)]));
    sel.textContent = '';
    for (const m of PIC_MODELS) {
      const i = infos.get(m.id);
      const downloaded = i.id === 'ready' || i.id === 'error';
      sel.append(h('option', { value: m.id }, downloaded ? t('{name} · {size}', { name: m.name, size: i.size }) : t('{name} · {size} (not downloaded)', { name: m.name, size: i.size })));
    }
    sel.value = current;
    const note = $('pic-model-note');
    if (note) {
      const i = infos.get(current);
      note.textContent = i && i.id !== 'ready' && i.id !== 'error' ? t('This model is not downloaded yet: download it below, or thumbnails are left alone.') : '';
    }
  }

  // ---------------------------------------------------------------- one row per classifier
  async function download(model) {
    // Chrome grants a permission request only during a user gesture, so it is issued before any await (as for Kev-0.6B).
    const asked = chrome.permissions.request({ origins: [...PIC_HOST_PERMISSIONS] });
    ui.notes[model.id] = '';
    let granted = false;
    try { granted = await asked; } catch (e) {
      try { granted = await chrome.permissions.contains({ origins: [...PIC_HOST_PERMISSIONS] }); } catch (e2) { /* keep the first reason */ }
      if (!granted) ui.notes[model.id] = t('Could not ask for permission: {reason}', { reason: (e && e.message) || e });
    }
    if (!granted) {
      ui.notes[model.id] = ui.notes[model.id] || t('{name} is downloaded from huggingface.co. Without that permission nothing was downloaded.', { name: model.name });
      paintModels(true);
      return;
    }
    const { set } = chooseSet(model, ui.gpu || {});
    const r = await send('pic-download', { model: model.id, set });
    if (!r || r.ok === false || r.error) ui.notes[model.id] = r && r.error === 'busy' ? t('Another model is being downloaded: wait for it, or cancel it.') : t('The download could not start: {reason}', { reason: (r && r.error) || t('no answer') });
    await refresh();
  }

  async function act(model, id) {
    if (id === 'download' || id === 'retry') return download(model);
    if (id === 'pause') await send('pic-pause');
    else if (id === 'cancel') await send('pic-cancel', { model: model.id });
    else if (id === 'retry-run') await send('pic-retry');
    else if (id === 'delete') { ui.confirm[model.id] = true; return paintModels(true); }
    else if (id === 'delete-no') { ui.confirm[model.id] = false; return paintModels(true); }
    else if (id === 'delete-yes') {
      ui.confirm[model.id] = false;
      const r = await send('pic-delete', { model: model.id });
      if (r && r.error) ui.notes[model.id] = t('Could not delete: {reason}', { reason: r.error });
    }
    await refresh();
  }

  /**
   * Draws the rows. A row is rebuilt only when its state changes; during a download only the bar and its text are
   * updated, so a click never lands on a button that was just replaced.
   */
  function paintModels(force = false) {
    const box = $('pic-models');
    if (!box) return;
    for (const model of PIC_MODELS) {
      const info = infoOf(model);
      const key = JSON.stringify([info.id, info.tone, info.buttons, info.label, info.detail, info.note, !!info.progress]);
      const v = ui.views.get(model.id);
      if (!force && v && v.key === key && box.contains(v.article)) {
        v.bar.value = info.progress ? info.progress.fraction : 0;
        v.progressText.textContent = info.progress ? info.progress.text : '';
        continue;
      }
      const bar = h('progress', { max: 1, value: info.progress ? info.progress.fraction : 0, hidden: !info.progress });
      const progressText = h('span', { class: 'progress-text' }, info.progress ? info.progress.text : '');
      const buttons = info.buttons.map((b) => {
        const el = h('button', { class: b.primary ? 'primary' : '', type: 'button', 'data-act': b.id, disabled: !!b.disabled, title: b.why || null }, b.text);
        el.addEventListener('click', () => act(model, b.id));
        return el;
      });
      const article = h('article', { class: `model tone-${info.tone}`, 'data-model': model.id, 'data-state': info.id },
        h('div', { class: 'head' }, h('strong', {}, info.title), h('span', { class: 'pill-state' }, info.label), help(info.explain, t('About {title}', { title: info.title }))),
        h('p', { class: 'lede' }, info.lede),
        h('p', { class: 'facts' }, info.detail ? t('{facts} Runs as: {way}.', { facts: info.facts, way: info.detail }) : info.facts),
        h('div', { class: 'btn-row' }, ...buttons, info.progress ? bar : null, info.progress ? progressText : null),
        h('p', { class: 'note' }, info.note),
      );
      if (v && box.contains(v.article)) v.article.replaceWith(article);
      else box.append(article);
      ui.views.set(model.id, { key, article, bar, progressText });
    }
    paintSelect();
  }

  // ---------------------------------------------------------------- statistics ("What each model did")
  function levelsOf() {
    const s = getSettings();
    const levels = {};
    for (const r of getPack().parsed.rules) if (r.classifier && levels[r.classifier] === undefined) levels[r.classifier] = flagAtFor(r, s);
    return levels;
  }

  function histogram(counts) {
    const max = Math.max(1, ...counts);
    const box = h('span', { class: 'hist', role: 'img', 'aria-label': t('How many pictures got each score, from 0 on the left to 1 on the right (a logarithmic scale)') });
    counts.forEach((n, i) => box.append(h('i', { style: `height:${n ? Math.max(8, Math.round(100 * Math.log(1 + n) / Math.log(1 + max))) : 0}%`, title: t('{from} to {to}: {n}', { from: (i / 20).toFixed(2), to: ((i + 1) / 20).toFixed(2), n }) })));
    return box;
  }

  function paintStats() {
    const box = $('pic-stats');
    if (!box) return;
    box.textContent = '';
    const levels = levelsOf();
    let any = false;
    for (const model of PIC_MODELS) {
      const lines = picStatsLines({ model, stats: ui.stats, levels });
      if (!lines.length) continue;
      any = true;
      const reset = h('button', { class: 'small', type: 'button', 'data-reset': model.id }, t('Start again'));
      reset.addEventListener('click', async () => { await send('pic-stats-reset', { model: model.id }); await fetchStatus(); paintStats(); });
      box.append(h('article', { class: 'model tone-ok', 'data-stats': model.id },
        h('div', { class: 'head' }, h('strong', {}, model.name), reset),
        ...lines.map((l) => h('div', { class: 'stat-line', 'data-category': l.category }, h('span', {}, l.text), histogram(l.histogram))),
      ));
    }
    if (!any) box.append(h('p', { class: 'note' }, t('Nothing yet. Choose a model, download it, and browse YouTube: each thumbnail that is looked at is counted here.')));
  }

  async function refresh() {
    await fetchStatus();
    paintModels(true);
    paintStats();
  }

  // ---------------------------------------------------------------- "Test a file"
  /**
   * Returns the file as base64 JPEG, downscaled to at most 768 pixels on the long side
   * (the models take 224 to 384 pixels; phone photos are several MB).
   */
  async function jpegOf(file) {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 768 / Math.max(bmp.width, bmp.height));
    const canvas = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(bmp.width * k)), height: Math.max(1, Math.round(bmp.height * k)) });
    canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close();
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }

  /** Scores a picture file with the selected classifier and returns the lines for the result box. */
  async function testFile(file) {
    const model = picModel(modelSetting(getSettings()));
    const r = await send('pic-test', { model: model.id, image: await jpegOf(file) });
    if (!r || !r.ok) return [h('div', { class: 'r' }, r && r.error === 'unavailable'
      ? t('{name}: not downloaded yet (see the picture model rows above)', { name: model.name })
      : t('{name}: failed: {reason}', { name: model.name, reason: (r && r.error) || t('no answer') }))];
    const pct = (x) => Math.round(x * 100) + '%';
    const levels = levelsOf();
    return r.results.map((x) => h('div', { class: 'r' + (x.p >= (levels[x.category] === undefined ? 0.5 : levels[x.category]) ? ' f' : '') },
      h('strong', {}, x.category === 'gore' ? t('{model}: gory {percent}', { model: model.short, percent: pct(x.p) }) : t('{model}: indecent {percent}', { model: model.short, percent: pct(x.p) })),
      ` · ${t('every label: {labels}', { labels: Object.entries(x.scores || {}).map(([k, v]) => `${k} ${pct(v)}`).join(', ') })}`,
      x.ms ? ` · ${t('{seconds} s', { seconds: (x.ms / 1000).toFixed(2) })}` : '',
    ));
  }

  // ---------------------------------------------------------------- setup
  function bind() {
    const sel = $('pic-model');
    if (!sel) return;
    sel.addEventListener('change', async () => {
      await update((s) => { s.media.thumbnails.model = sel.value; });
      paintSelect();
    });
    chrome.runtime.onMessage.addListener((m) => {
      if (!m || m.type !== 'pic-progress') return;
      ui.status = { ...(ui.status || {}), job: m.job, runtime: m.runtime };
      const phase = m.job && m.job.phase;
      if (m.job && (m.job.finished || phase === 'idle' || phase === 'paused' || phase === 'error')) { refresh(); return; }
      paintModels();
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes.pictureStats) { ui.stats = changes.pictureStats.newValue || {}; paintStats(); }
    });
    refresh();
  }

  return { bind, refresh, paintStats, testFile, state: ui };
}

