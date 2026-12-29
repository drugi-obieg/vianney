// The "Time online" part of the history report: a calendar of the last weeks, the hours of the day by kind of site, the
// habits that are over a limit, and social media and videos day by day. The arithmetic is in core/habits.js.

import { CATEGORIES, categoryOf } from '../core/sitecategory.js';
import { WEEKS, NIGHT, DAY_LIMIT, LEISURE_LIMIT, buildTimeline, dayStart, dayTotals, habitsOf, leisureOf, sitesOf } from '../core/habits.js';
import { siteOf } from '../core/sites.js';
import { cleanTitle, youtubeId } from '../core/history.js';
import { watchKeys } from '../core/watchlog.js';
import { dayKey, formatDuration } from '../core/breaktimer.js';
import { tokenize } from '../core/text.js';
import { censor } from '../core/censor.js';
import { t, tn, N_, languageTag } from '../shared/i18n.js';

const CATEGORY_NAME = {
  video: N_('Video'), social: N_('Social media'), news: N_('News'), shopping: N_('Shopping'), games: N_('Games'),
  work: N_('Work and learning'), faith: N_('Faith'), other: N_('Search and other'),
};
const categoryName = (c) => t(CATEGORY_NAME[c]); // i18n-dynamic: CATEGORY_NAME is marked with N_
const SKIPPED = ['auto_subframe', 'reload'];     // visits that nobody chose: frames, and tabs that reload by themselves
const BATCH = 200;                               // history.getVisits calls at a time
const LEVELS = [0, 60, 120, 240, 360];           // minutes above which a day of the calendar gets the next darker red
const SITE_ROWS = 8;
const DAY_ROWS = 7;
const VIDEO_ROWS = 10;

const duration = (minutes) => formatDuration(minutes * 60);
const hourName = (hour) => new Intl.DateTimeFormat(languageTag(), { hour: 'numeric', minute: '2-digit' }).format(new Date(2000, 0, 1, hour));

/**
 * @param {{h: Function, box: HTMLElement, engine: object, breakMinutes: () => number}} ctx
 *   engine: supplies the word list of Catholic names, which marks a site as "Faith"
 */
export function createHabits({ h, box, engine, breakMinutes }) {
  let data = null;       // {timeline, totals, visits, watched, now}
  let range = null;      // {from, days, label}
  let picked = null;     // start of the day chosen in the calendar, or null
  let dayRows = DAY_ROWS;

  // ---------------------------------------------------------------- data
  const categories = new Map();
  function siteCategory(host) {
    if (!categories.has(host)) categories.set(host, categoryOf(host, (words) => engine.matcher.match(tokenize(words), ['catholic_channels']).length > 0));
    return categories.get(host);
  }

  /** Turns {url, title, t} into visits for core/habits.js, sorted by time. */
  function toVisits(raw) {
    const out = [];
    for (const r of raw) {
      let url;
      try { url = new URL(r.url); } catch (e) { continue; }
      if (url.protocol !== 'https:' && url.protocol !== 'http:') continue;
      const id = youtubeId(url);
      out.push({ t: r.t, category: siteCategory(url.hostname), site: siteOf(url.hostname), id, title: id ? cleanTitle(r.title, true) : '' });
    }
    return out.sort((a, b) => a.t - b.t);
  }

  async function visitsFromBrowser(start, stopped, progress) {
    const entries = await chrome.history.search({ text: '', startTime: start, maxResults: 1000000 });
    const raw = [];
    for (let i = 0; i < entries.length; i += BATCH) {
      const lists = await Promise.all(entries.slice(i, i + BATCH).map((e) => chrome.history.getVisits({ url: e.url }).then((visits) => [e, visits])));
      if (stopped()) return null;
      for (const [e, visits] of lists) for (const v of visits) if (v.visitTime >= start && !SKIPPED.includes(v.transition)) raw.push({ url: e.url, title: e.title, t: v.visitTime });
      progress(i / entries.length);
    }
    return raw;
  }

  async function readWatched(start) {
    const all = await chrome.storage.local.get(null);
    return watchKeys(Object.keys(all)).flatMap((k) => all[k]).filter((w) => w.t0 >= start);
  }

  /** Reads everything once; showing another period needs no new reading. */
  async function load({ stopped = () => false, progress = () => {} } = {}) {
    const now = Date.now();
    const start = dayStart(now, WEEKS * 7);
    const raw = await visitsFromBrowser(start, stopped, progress);
    if (!raw || stopped()) return false;
    const visits = toVisits(raw);
    const watched = await readWatched(start);
    const timeline = buildTimeline(visits, watched, start, now);
    data = { visits, watched, now, timeline, totals: dayTotals(timeline) };
    return true;
  }

  // ---------------------------------------------------------------- tooltip
  const tip = h('div', { class: 'tip', role: 'presentation' });
  tip.hidden = true;
  document.body.append(tip);
  function tooltip(el, lines) {
    const show = () => {
      tip.replaceChildren(...lines().map((l) => h('div', {}, l.category ? h('i', { class: `key cat-${l.category}` }) : null, h('strong', {}, l.value), ` ${l.label}`)));
      tip.hidden = false;
      const r = el.getBoundingClientRect();
      tip.style.left = `${Math.max(8, Math.min(window.innerWidth - tip.offsetWidth - 8, r.left + r.width / 2 - tip.offsetWidth / 2))}px`;
      tip.style.top = `${r.top - tip.offsetHeight - 6 > 0 ? r.top - tip.offsetHeight - 6 : r.bottom + 6}px`;
    };
    const hide = () => { tip.hidden = true; };
    for (const e of ['pointerenter', 'focus']) el.addEventListener(e, show);
    for (const e of ['pointerleave', 'blur']) el.addEventListener(e, hide);
    return el;
  }

  // ---------------------------------------------------------------- calendar
  function calendar() {
    const tag = languageTag();
    const info = new Intl.Locale(tag);
    const week = info.getWeekInfo ? info.getWeekInfo() : info.weekInfo;
    const firstDay = week ? week.firstDay % 7 : 1;
    const today = dayStart(data.now);
    const back = (new Date(today).getDay() - firstDay + 7) % 7 + (WEEKS - 1) * 7;   // the grid starts on the first day of a week
    const date = new Intl.DateTimeFormat(tag, { weekday: 'short', day: 'numeric', month: 'long' });
    const month = new Intl.DateTimeFormat(tag, { month: 'short' });
    const weekday = new Intl.DateTimeFormat(tag, { weekday: 'short' });
    const grid = h('div', { class: 'cal' });
    const cells = [];
    for (let i = 0; i <= back; i++) {
      const start = dayStart(today, back - i);
      const col = Math.floor(i / 7) + 2;
      const row = (i % 7) + 2;
      if (i < 7 && i % 2 === 0) grid.append(h('span', { class: 'cal-label', style: `grid-column: 1; grid-row: ${row}` }, weekday.format(start)));
      const d = new Date(start);
      if (i % 7 === 0 && (i === 0 ? d.getDate() <= 21 : d.getDate() <= 7)) grid.append(h('span', { class: 'cal-label', style: `grid-column: ${col} / span 3; grid-row: 1` }, month.format(start)));
      const minutes = data.totals.get(dayKey(start)) || 0;
      const level = LEVELS.filter((l) => minutes > l).length;
      const current = picked === null ? start === today : start === picked;
      const cell = h('button', {
        type: 'button', class: `day red-${level}`, style: `grid-column: ${col}; grid-row: ${row}`, tabindex: current ? '0' : '-1',
        'aria-pressed': String(start === picked), 'aria-label': `${date.format(start)}: ${duration(minutes)}`, 'data-day': dayKey(start),
        onclick: () => { picked = picked === start ? null : start; dayRows = DAY_ROWS; draw(); const again = box.querySelector(`[data-day="${dayKey(start)}"]`); if (again) again.focus(); },
        onkeydown: (e) => {
          const side = getComputedStyle(grid).direction === 'rtl' ? -7 : 7;
          const step = { ArrowUp: -1, ArrowDown: 1, ArrowLeft: -side, ArrowRight: side }[e.key];
          const next = step && cells[i + step];
          if (next) { e.preventDefault(); cell.tabIndex = -1; next.tabIndex = 0; next.focus(); }
        },
      });
      cells.push(tooltip(cell, () => [{ value: duration(minutes), label: date.format(start) }]));
      grid.append(cell);
    }
    const hours = (n) => new Intl.NumberFormat(tag, { style: 'unit', unit: 'hour', unitDisplay: 'narrow' }).format(n / 60);
    const legend = h('div', { class: 'cal-legend' }, LEVELS.flatMap((l, i) => [h('i', { class: `day red-${i + 1}` }), h('span', {}, i + 1 < LEVELS.length ? `≤ ${hours(LEVELS[i + 1])}` : `> ${hours(l)}`)]));
    return h('div', { class: 'group chart' }, h('div', { class: 'cal-scroll' }, grid), legend);
  }

  // ---------------------------------------------------------------- hours of the day
  function hoursChart(habits, days) {
    const mean = habits.hours.map((row) => row.map((n) => n / days));
    const sums = mean.map((row) => row.reduce((a, b) => a + b, 0));
    const top = [4, 8, 20, 40, 60].find((n) => n >= Math.max(...sums) - 1e-9) || 60;
    const used = CATEGORIES.map((c, i) => i).filter((i) => habits.byCategory[i] > 0);
    const minutes = (n) => new Intl.NumberFormat(languageTag(), { style: 'unit', unit: 'minute', unitDisplay: 'short', maximumFractionDigits: 1 }).format(n);
    const plot = h('div', { class: 'plot' });
    for (let i = 0; i <= 4; i++) plot.append(h('div', { class: 'gridline', style: `bottom: ${i * 25}%` }, h('span', {}, i ? minutes((top * i) / 4) : '0')));
    plot.append(h('div', { class: 'columns' }, mean.map((row, hour) => tooltip(
      h('div', { class: 'column', role: 'img', 'aria-label': `${hourName(hour)}: ${minutes(sums[hour])}` },
        used.filter((c) => row[c] > 0).map((c) => h('i', { class: `cat-${CATEGORIES[c]}`, style: `height: ${(100 * row[c]) / top}%` }))),
      () => [{ value: minutes(sums[hour]), label: `${hourName(hour)} – ${hourName((hour + 1) % 24)}` }, ...used.filter((c) => row[c] > 0).reverse().map((c) => ({ category: CATEGORIES[c], value: minutes(row[c]), label: categoryName(CATEGORIES[c]) }))]))));
    const table = h('table', {},
      h('thead', {}, h('tr', {}, h('th', {}, t('Hour')), used.map((c) => h('th', {}, categoryName(CATEGORIES[c]))))),
      h('tbody', {}, mean.map((row, hour) => (sums[hour] > 0 ? h('tr', {}, h('th', {}, hourName(hour)), used.map((c) => h('td', {}, row[c] ? minutes(row[c]) : '–'))) : null))));
    return h('div', { class: 'group chart' },
      h('div', { class: 'legend' }, used.map((c) => h('span', {}, h('i', { class: `cat-${CATEGORIES[c]}` }), `${categoryName(CATEGORIES[c])} `, h('strong', {}, duration(habits.byCategory[c]))))),
      plot, h('div', { class: 'axis' }, [0, 6, 12, 18].map((hour) => h('span', {}, hourName(hour)))),
      h('details', {}, h('summary', {}, t('Show as a table')), h('div', { class: 'table-scroll' }, table)));
  }

  // ---------------------------------------------------------------- habits over a limit
  function limits(habits, days, leisure) {
    const row = (label, value, flagged) => h('div', { class: 'row' + (flagged ? ' over' : '') }, h('div', { class: 'label' }, label),
      h('div', { class: 'control' }, h('span', {}, value), flagged ? h('span', { class: 'pill no' }, t('Flagged')) : null));
    const ofDays = (n) => tn('{count} of {n} day', '{count} of {n} days', days, { count: n });
    const night = { from: hourName(NIGHT.from), to: hourName(NIGHT.to) };
    return h('div', { class: 'group', id: 'limits' },
      row(days > 1 ? t('Time online per day') : t('Time online'), duration(habits.total / days), days === 1 && habits.overDays > 0),
      days > 1 ? row(t('Days with {time} or more', { time: duration(DAY_LIMIT) }), ofDays(habits.overDays), habits.overDays > 0) : null,
      row(t('Days with {time} or more of social media and videos', { time: duration(LEISURE_LIMIT) }), ofDays(leisure.days.filter((d) => d.seconds >= LEISURE_LIMIT * 60).length), leisure.days.some((d) => d.seconds >= LEISURE_LIMIT * 60)),
      row(t('Late at night ({from} to {to})', night), ofDays(habits.lateNights), habits.lateNights > 0),
      row(t('Longest time without a break'), duration(habits.longest), habits.longest >= breakMinutes()));
  }

  // ---------------------------------------------------------------- social media and videos
  const unit = (n, name) => new Intl.NumberFormat(languageTag(), { style: 'unit', unit: name, unitDisplay: 'short' }).format(n);
  /** "2 hr 5 min": short, because it stands in a column. */
  const brief = (seconds) => { const m = Math.max(1, Math.round(seconds / 60)); return [m >= 60 ? unit(Math.floor(m / 60), 'hour') : '', m % 60 || m < 60 ? unit(m % 60, 'minute') : ''].filter(Boolean).join(' '); };
  const about = (seconds, exact) => `${exact ? '' : '≈ '}${brief(seconds)}`;
  const usage = (s, most) => h('div', { class: 'usage' }, h('span', { class: 'name' }, s.site), h('i', { class: `bar cat-${s.category}`, style: `width: ${(100 * s.seconds) / most}%` }), h('span', { class: 'n' }, about(s.seconds, s.exact)));

  /** One day, to open: its websites in order of time, then its YouTube videos in order of time. */
  function dayRow(d, most, open) {
    const date = new Intl.DateTimeFormat(languageTag(), { weekday: 'short', day: 'numeric', month: 'long' }).format(d.start);
    const over = d.seconds >= LEISURE_LIMIT * 60;
    const body = h('div', { class: 'day-body' });
    const fill = () => {
      if (body.children.length) return;
      const videos = d.videos().filter((v) => v.seconds >= 30);
      const list = h('ol', {});
      const show = (from) => {
        for (const v of videos.slice(from, from + VIDEO_ROWS)) list.append(h('li', {}, h('span', {}, censor(v.title || t('(no title)'))), h('span', { class: 'n' }, about(v.seconds, v.exact))));
        if (videos.length > from + VIDEO_ROWS) { const more = h('button', { type: 'button', class: 'small', onclick: () => { more.remove(); show(from + VIDEO_ROWS); } }, t('Show more')); body.append(more); }
      };
      body.append(...d.sites.filter((s) => s.seconds >= 30).map((s) => usage(s, d.sites[0].seconds)), ...(videos.length ? [h('div', { class: 'day-title' }, t('YouTube videos')), list] : []));
      show(0);
    };
    const el = h('details', { class: 'day-row' + (over ? ' over' : '') },
      h('summary', {}, h('span', { class: 'name' }, date),
        h('span', { class: 'split', style: `width: ${(100 * d.seconds) / most}%` }, ['social', 'video'].map((c) => [c, d.sites.reduce((sum, s) => sum + (s.category === c ? s.seconds : 0), 0)]).filter(([, n]) => n > 0).map(([c, n]) => h('i', { class: `cat-${c}`, style: `flex: ${n}` }))),
        h('span', { class: 'n' }, brief(d.seconds))),
      body);
    el.addEventListener('toggle', () => { if (el.open) fill(); });
    if (open) { fill(); el.open = true; }
    return el;
  }

  function leisureRows({ sites, days: list }, days) {
    if (!sites.length) return [];
    const most = Math.max(...list.map((d) => d.seconds));
    return [h('div', { class: 'group-title' }, t('Social media and videos')),
      days > 1 ? h('div', { class: 'group', id: 'leisure-sites' }, sites.slice(0, SITE_ROWS).filter((s) => s.seconds >= 60).map((s) => usage(s, sites[0].seconds))) : null,
      days > 1 ? h('div', { class: 'group-title' }, t('Day by day')) : null,
      h('div', { class: 'group', id: 'leisure-days' }, list.slice(0, dayRows).map((d, i) => dayRow(d, most, i === 0))),
      list.length > dayRows ? h('div', { class: 'btn-row' }, h('button', { type: 'button', onclick: () => { dayRows += 2 * DAY_ROWS; draw(); } }, t('Show more'))) : null];
  }

  // ---------------------------------------------------------------- the section
  function draw() {
    if (!data || !range) return;
    tip.hidden = true;
    const from = picked === null ? range.from : picked;
    const to = picked === null ? data.now : Math.min(data.now, dayStart(picked, -1));
    // "Entire history" has as many days as there is something recorded
    const first = data.totals.size ? new Date(`${[...data.totals.keys()].sort()[0]}T00:00`).getTime() : dayStart(data.now);
    const start = Math.max(from, picked === null && !range.days ? first : 0);
    const days = picked !== null ? 1 : range.days || Math.round((dayStart(data.now) - first) / 86400000) + 1;
    const habits = habitsOf(data.timeline, start, to);
    const leisure = leisureOf(data.visits, data.watched, start, to, data.now);
    const label = picked === null ? range.label : new Intl.DateTimeFormat(languageTag(), { dateStyle: 'full' }).format(picked);
    box.replaceChildren(...[
      h('h2', {}, t('Time online')),
      h('p', { class: 'muted' }, t('Estimated from the times of your visits. The extension also records on this computer how long YouTube videos play, and keeps that for {n} days. Times marked ≈ are estimates.', { n: WEEKS * 7 })),
      h('div', { class: 'group-title' }, t('Last {n} weeks: choose a day to see it', { n: WEEKS })), calendar(),
      h('div', { class: 'group-title', id: 'range-label' }, label, picked === null ? null : h('button', { type: 'button', class: 'small', onclick: () => { picked = null; draw(); } }, t('Show the whole period'))),
      ...(habits.total ? [limits(habits, days, leisure), h('div', { class: 'group-title' }, days > 1 ? t('Average minutes in each hour of the day') : t('Minutes in each hour of the day')), hoursChart(habits, days), ...leisureRows(leisure, days)]
        : [h('p', { class: 'muted' }, t('No time online in this period.'))]),
      data.watched.length ? h('div', { class: 'btn-row' }, h('button', {
        type: 'button', id: 'forget',
        onclick: async () => { await chrome.storage.local.remove(watchKeys(Object.keys(await chrome.storage.local.get(null)))); data.watched = []; data.timeline = buildTimeline(data.visits, [], data.timeline.start, data.now); data.totals = dayTotals(data.timeline); draw(); },
      }, t('Delete recorded watch times'))) : null,
    ].filter(Boolean));
  }

  return {
    load,
    loaded: () => !!data,
    /** The websites used most in the whole time that was read (core/habits.js). */
    sites: () => sitesOf(data.visits, data.watched, data.timeline.start, data.now),
    show(next) { range = next; picked = null; dayRows = DAY_ROWS; draw(); },
    clear() { data = null; box.replaceChildren(); },
  };
}
