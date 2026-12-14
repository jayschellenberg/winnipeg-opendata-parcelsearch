/*
 * The land-sales charts page.
 *
 * Opened from the Sales Analysis tab in its own browser tab. It holds
 * no data of its own: main.js broadcasts the currently-filtered sales
 * over a BroadcastChannel and this page redraws. So the charts track
 * the sidebar filters live — narrow the grid and the scatter narrows
 * with it — which is why "Freeze" exists for when you want them to sit
 * still while reading or screenshotting.
 *
 * TWO PAGES, as the land dashboard's first two (2026-11-01):
 *   - ADF Overview: every sale the search returned, ticked or not -- the
 *     near market -- with the dashboard's map tabs (price and year of sale,
 *     the isovalue surface, the location effect and its uncertainty).
 *   - CMS Charts: the sales ticked in the grid, the comparable set.
 * Winnipeg's sales filters run BEFORE the parcel lookup, so the search's
 * result is already the filtered set: the two pages differ only by the rows
 * unticked in the grid, and say so. Each page has a row of map tabs on top
 * and a row of chart tabs below, two charts to a tab.
 *
 * TWO SETS, switched at the top. Land and Buildings divide a price by
 * different denominators and answer different questions, so they are two
 * sets rather than one that half-applies. The three option checkboxes
 * belong to the land set and hide in Buildings mode — "Land sales only"
 * would empty it, and "Exclude already-built" exists to keep house prices
 * OUT of land rates, which is precisely what the building charts want in.
 *
 * BUILDINGS (Jason, 2026-09-16):
 *   - $/Bldg SF over time        — market conditions for improved stock
 *   - $/Bldg SF by year built    — the age/obsolescence curve
 *   - $/Bldg SF by building size — the size-adjustment curve
 *   A sale with no building rate is not in these at all: lib/sales.js
 *   withholds $/Bldg SF on a vacant group rather than inventing one, so
 *   vacant land drops out without needing a filter of its own.
 *
 * LAND — chosen for land work and deliberately non-overlapping:
 *   - $/Lot SF over time   — the market-conditions view
 *   - $/Acre vs lot size   — the size-adjustment curve, at the unit
 *                            larger parcels are actually quoted in.
 *                            (An $/Acre-over-TIME chart was tried and
 *                            dropped: $/acre is $/sf × 43,560, so it
 *                            plots the identical trend and R² as the
 *                            first chart — a third of the page saying
 *                            nothing new.)
 *   - $/Lot vs lot size    — what one lot fetched against how big it is
 *   - $/Lot SF by distance — from the subject, when one is set
 * Both sets also carry the dashboard's Sales by year, Distributions and
 * Sale/Assessment tabs.
 *
 * "Exclude already-built" defaults ON and is the most consequential
 * thing on the page. Roughly half the vacant-coded sales in the archive
 * are new-subdivision HOUSES sold while the roll still read vacant, and
 * they clear about 3x a genuine lot per square foot — a step, not a
 * gradient. Charting them drags every land trendline upward, so the
 * default is to leave them out and say in the header how many went.
 * Unticking puts them back for anyone who wants to see the contrast.
 *
 * PORTED FROM THE MANITOBA APP (2026-12-02), as Winnipeg needs them:
 *   - time adjustment: rates carried to an effective date at the fitted
 *     percent per year (applied only when its 95% range clears zero) or at a
 *     stated rate. The over-time charts always plot rates as sold.
 *   - the percentile trim (the template's CMS2), CMS page only: each measure
 *     trimmed to its own band, the trend refitted on what is left, trimmed
 *     sales drawn hollow.
 *   - Table view, the Comparables map tab with its comp table, the
 *     Comparables / Excluded records / Filter waterfall panels, the Total
 *     price and Per lot chart tabs, and the Work file zip.
 * Rates are $/Lot SF (and $/Bldg SF in Buildings mode), the city's units of
 * comparison, where Manitoba's default is $/Acre. Comp numbers and exclusion
 * reasons are lib/compTags.js's, shared with the grid through localStorage.
 */

import {
  saleRecordsFromRows, fitLinear, niceScale, dotRadius, median, logTrend, logTrendWords,
} from '../lib/salesCharts.js';
import { addPngButton } from '../lib/pngExport.js';
import {
  drawChart, drawBars, drawBoxes, fmtAxisMoney, fmtAxisDate, fmtMoney,
} from '../lib/chartRender.js';
import {
  saleWaterFacts, boxStats, waterPremium, pairedSales, WATER_GROUPS,
} from '../lib/salesWater.js';
import { properCaseAddress } from '../lib/addressFormat.js';
import { ISO_MIN_N, LOCFX_MIN_N } from '../lib/locationMaps.js';
import { createChartMap, linkMaps } from './chartMap.js';
import {
  COMP_TAGS_KEY, EXCL_REASONS_KEY, EXCLUSION_REASONS, TAG_LISTS, TAG_LIST_NAMES, normalizeTags, normalizeReasons,
  toggleTag, removeTag, moveTag, clearTags, tagNumber, tagLabel, tagDescriptions, tagRollText,
} from '../lib/compTags.js';
import {
  timeAdjustLog, timeAdjustStated, normalizeOverrideRate, percentileTrim, TRIM_MIN_SALES,
} from '../lib/salesCharts.js';
import { cardPngBlob } from '../lib/pngExport.js';
import { buildStoreZip } from '../lib/zipStore.js';
import { toCsv, buildSummaryHtml, figureFileName, workFileName } from '../lib/workFile.js';
import './charts.css';

const CHANNEL = 'wps-sales-charts';
const OPTS_KEY = 'wps_charts_opts_v1';

const $grid = document.getElementById('charts-grid');
const $sub = document.getElementById('charts-sub');
const $status = document.getElementById('charts-status');
const $landOnly = document.getElementById('land-only');
const $modeLand = document.getElementById('mode-land');
const $modeBldg = document.getElementById('mode-bldg');
const $title = document.getElementById('charts-title');
const $dropFarFlung = document.getElementById('drop-far-flung');
const $dropBuilt = document.getElementById('drop-built');
const $freeze = document.getElementById('freeze');
const $pageTabs = document.getElementById('page-tabs');

let records = [];
// The subject parcel's facts, from the main window (2026-11-01): its pin,
// its reference lines and the maps' readings at it. null when none is set.
let subject = null;
let received = false;
let mode = 'land';   // 'land' | 'bldg'
let page = 'adf';    // 'adf' | 'cms'
// The chosen map and chart tab per page and mode, by label.
let subTabs = {};
// The main window's filter waterfall for the loaded sales (lib/salesWaterfall.js).
let waterfall = null;

// The analysis settings ported from the Manitoba app (2026-12-02). Persisted
// with the rest, EXCEPT the effective date: comps are carried to today by
// default, and a date kept from an earlier visit would be stale the next
// morning while still looking deliberate. A job file pins its own date
// (effDatePinned), and that one is restored.
function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const opts = {
  effDate: todayIso(),
  effDatePinned: false,
  adjusted: true,
  // 'pct': the fitted percent per year; 'stated': opts.adjRate % per year.
  adjBasis: 'pct',
  adjRate: 3,
  trim: false,
  trimLo: 5,
  trimHi: 95,
  showTable: false,
  // The Comparables map: only the tagged sales, or every ticked one.
  compScope: 'comps',
  // The comp table's comments, by tag key, and its title (blank = default).
  compComments: {},
  compTableTitle: '',
};

// Comp tags and exclusion reasons: the grid's stores (lib/compTags.js).
function readTags() {
  try { return normalizeTags(JSON.parse(localStorage.getItem(COMP_TAGS_KEY) || 'null')); } catch { return normalizeTags(null); }
}
function readReasons() {
  try { return normalizeReasons(JSON.parse(localStorage.getItem(EXCL_REASONS_KEY) || 'null')); } catch { return {}; }
}
let tags = readTags();
let reasons = readReasons();
function saveTags(next) {
  tags = next;
  try { localStorage.setItem(COMP_TAGS_KEY, JSON.stringify(next)); } catch { /* private mode */ }
  render();
}
function setReason(key, text) {
  const t = String(text ?? '').trim().slice(0, 200);
  reasons = { ...reasons };
  if (t) reasons[key] = t; else delete reasons[key];
  try { localStorage.setItem(EXCL_REASONS_KEY, JSON.stringify(reasons)); } catch { /* private mode */ }
}
const reasonOf = (rec) => reasons[rec.tagKey] || '';
const tagOf = (rec) => tagLabel(tags, rec.tagKey) || '';
function toggleSaleTag(rec, list) {
  if (!rec?.tagKey) return;
  saveTags(toggleTag(tags, list, rec.tagKey, {
    instrument: rec.instrument, rolls: rec.roll ? [rec.roll] : [], dateMs: rec.date, address: rec.address,
  }));
}

/**
 * A click on a chart dot (Jason, 2026-12-14, as on the Manitoba charts).
 *
 * Shift-click makes the sale the next comparable, or takes it off the list:
 * the same tag the grid's star sets, so the star, the comp number on every
 * chart and the Comparables panel all follow.
 *
 * A plain click unticks the sale in the grid (or ticks it again, where an
 * unticked sale is still drawn: the ADF Overview page). The grid is the one
 * place the selection lives: the main window applies it and re-publishes,
 * and this tab redraws from that, so the charts, the map and the CSV export
 * cannot disagree about which sales are in. Off while frozen, since a frozen
 * tab ignores the republish and the click would seem to do nothing.
 */
function onDotClick(p, e) {
  const rec = p?.rec;
  if (!rec) return;
  if (e?.shiftKey) { toggleSaleTag(rec, 'comps'); return; }
  setSalesExcluded([rec], rec.selected);
}
/** Untick (excluded = true) or re-tick these sales in the grid. */
function setSalesExcluded(recs, excluded) {
  if ($freeze.checked) return;
  const keys = (recs || []).flatMap((r) => r.selKeys || []);
  if (keys.length) channel.postMessage({ type: 'set-excluded', keys, excluded: !!excluded });
}
/** The last line of a dot's hover text: what a click and a shift-click would do. */
function dotHint(rec) {
  const bits = [];
  if (rec?.selKeys?.length && !$freeze.checked) bits.push(rec.selected ? 'Click to exclude' : 'Click to include again');
  if (rec?.tagKey) bits.push(`${bits.length ? 'shift-click' : 'Shift-click'} to ${tagNumber(tags, 'comps', rec.tagKey) ? 'untag the comp' : 'tag as a comp'}`);
  return bits.length ? `\n${bits.join(' · ')}` : '';
}

// --- options persistence ----------------------------------------------------
// The three filters are ways of working and persist. `freeze` deliberately
// does NOT: a page that silently reopens frozen would look broken, and
// the user would blame the live link rather than a checkbox they set
// days ago.
function readOpts() {
  try {
    const raw = JSON.parse(localStorage.getItem(OPTS_KEY) || '{}');
    if (typeof raw.landOnly === 'boolean') $landOnly.checked = raw.landOnly;
    if (typeof raw.dropFarFlung === 'boolean') $dropFarFlung.checked = raw.dropFarFlung;
    // Absent from an options blob written before this filter existed,
    // which leaves the markup's checked default in place — the safe way
    // round, since the old charts were quietly INCLUDING these.
    if (typeof raw.dropBuilt === 'boolean') $dropBuilt.checked = raw.dropBuilt;
    if (raw.mode === 'land' || raw.mode === 'bldg') mode = raw.mode;
    if (raw.page === 'adf' || raw.page === 'cms') page = raw.page;
    if (raw.subTabs && typeof raw.subTabs === 'object') subTabs = raw.subTabs;
    for (const k of ['adjusted', 'trim', 'showTable']) if (typeof raw[k] === 'boolean') opts[k] = raw[k];
    if (raw.adjBasis === 'pct' || raw.adjBasis === 'stated') opts.adjBasis = raw.adjBasis;
    for (const k of ['adjRate', 'trimLo', 'trimHi']) if (raw[k] !== '' && Number.isFinite(Number(raw[k]))) opts[k] = Number(raw[k]);
    if (raw.compScope === 'comps' || raw.compScope === 'all') opts.compScope = raw.compScope;
    if (raw.compComments && typeof raw.compComments === 'object') opts.compComments = raw.compComments;
    if (typeof raw.compTableTitle === 'string') opts.compTableTitle = raw.compTableTitle;
    if (raw.effDatePinned && /^\d{4}-\d{2}-\d{2}$/.test(String(raw.effDate || ''))) {
      opts.effDate = raw.effDate;
      opts.effDatePinned = true;
    }
  } catch { /* defaults already in the markup */ }
}
function writeOpts() {
  try {
    localStorage.setItem(OPTS_KEY, JSON.stringify({
      landOnly: $landOnly.checked,
      dropFarFlung: $dropFarFlung.checked,
      dropBuilt: $dropBuilt.checked,
      mode,
      page,
      subTabs,
      ...opts,
    }));
  } catch { /* storage disabled — options just don't persist */ }
}

// --- analysis: trim and time adjustment, per measure (Manitoba's cmsFor) -----

/** The effective date as LOCAL midnight ms, or null. Local, because the sale
 *  dates are local days too; UTC would put every gap out by the offset. */
function effectiveMs() {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(opts.effDate || ''));
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isFinite(d.valueOf()) ? d.getTime() : null;
}
const trimWords = () => `${opts.trimLo}th–${opts.trimHi}th percentile`;
const trimOn = () => opts.trim && page === 'cms';

let analysisCache = new Map();
/**
 * One measure's analysis over the page's rows: the trim (CMS page only), the
 * set the trend is fitted on, the trend, and the adjuster that carries a
 * sale's value to the effective date. Each measure is trimmed on its own
 * band, as the land template trims each chart's own measure.
 */
function analysisFor(rows, field) {
  if (analysisCache.has(field)) return analysisCache.get(field);
  const trim = trimOn() ? percentileTrim(rows, field, opts.trimLo, opts.trimHi) : null;
  const applied = !!trim?.applied;
  const fitted = applied ? rows.filter((r) => trim.keep.has(r.instrument)) : rows;
  const lt = logTrend(fitted.filter((r) => Number.isFinite(r.date) && r[field] > 0).map((r) => ({ x: r.date, y: r[field] })));
  const effMs = effectiveMs();
  let adjust = (r) => (r[field] > 0 ? r[field] : null);
  let adjusted = false;
  let note;
  if (!opts.adjusted || effMs == null) {
    note = 'Values as sold: no time adjustment.';
  } else if (opts.adjBasis === 'stated') {
    const rate = normalizeOverrideRate(opts.adjRate);
    if (rate == null) {
      note = 'No stated rate entered, so values are as sold.';
    } else {
      adjust = (r) => timeAdjustStated(r[field], r.date, rate, effMs);
      adjusted = true;
      note = `Carried to ${opts.effDate} at a stated ${(rate * 100).toFixed(1)}% per year.`;
    }
  } else if (lt?.significant) {
    adjust = (r) => timeAdjustLog(r[field], r.date, lt.perDay, effMs);
    adjusted = true;
    note = `Carried to ${opts.effDate} at the fitted ${logTrendWords(lt)}${applied ? `, fitted on the ${trimWords()} set` : ''}.`;
  } else {
    // An unmeasured trend is not applied: carrying every sale by a slope
    // the sales cannot tell from zero would put a number on the exhibit
    // that the data does not support.
    note = `Values as sold. Market trend: ${logTrendWords(lt)}, so no time adjustment is applied. Choose a stated rate to carry them anyway.`;
  }
  const a = {
    field, trim, applied, fitted, lt, adjust, adjusted, note,
    isIn: (r) => !applied || !(r[field] > 0) || trim.keep.has(r.instrument),
    trimNote: !trimOn() ? '' : applied
      ? `${trim.removed} of ${trim.n} trimmed to the ${trimWords()} (drawn hollow).`
      : `Trim not applied: fewer than ${TRIM_MIN_SALES} sales carry this measure.`,
  };
  analysisCache.set(field, a);
  return a;
}

// --- chart construction -----------------------------------------------------
function card(title, note) {
  const wrap = document.createElement('section');
  wrap.className = 'chart-card';
  const h = document.createElement('h2');
  h.textContent = title;
  wrap.appendChild(h);
  addPngButton(wrap);
  if (note) {
    const p = document.createElement('p');
    p.className = 'chart-note';
    p.textContent = note;
    wrap.appendChild(p);
  }
  return wrap;
}

function emptyCard(title, why) {
  const wrap = card(title);
  wrap.classList.add('is-empty');
  const p = document.createElement('p');
  p.className = 'chart-empty';
  p.textContent = why;
  wrap.appendChild(p);
  return wrap;
}

const noteEl = (text) => {
  const note = document.createElement('p');
  note.className = 'chart-note';
  note.textContent = text;
  return note;
};

/**
 * One scatter with a fit, plus a read-out under it. With `an` (an
 * analysisFor result) trimmed sales draw hollow and stay out of the fit, and
 * with `adjust` the y value is carried to the effective date. A tagged sale
 * carries its comp number or Land Set place beside its dot.
 */
function scatterCard({ title, rows, xOf, yOf, xFormat, yFormat, xLabel, yLabel, overTime, valueFmt = fmtMoney, subjectX = null, subjectLabel = 'Subject', an = null, adjust = false }) {
  const adj = adjust && an?.adjusted;
  const points = rows
    .map((r) => ({
      x: xOf(r), y: adj ? an.adjust(r) : yOf(r), farFlung: r.farFlung, rec: r,
      hollow: an ? !an.isIn(r) : false, tag: tagOf(r),
    }))
    .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y) && p.y > 0);
  const shownTitle = adj ? `${title} (time-adjusted)` : title;
  if (points.length < 2) {
    return emptyCard(shownTitle, points.length === 1
      ? 'Only one sale has the figures this chart needs — a trend needs at least two.'
      : 'No sales in the current filter have the figures this chart needs.');
  }
  for (const p of points) {
    p.label = `${p.tag ? `${tagDescriptions(tags, p.rec.tagKey).join(' · ')}\n` : ''}`
      + `${whoLines(p.rec)}\n${fmtMoney(p.rec.price)}`
      + `${p.rec.lots > 1 ? ` · ${p.rec.lots} parcels` : ''}${p.hollow ? '\nTrimmed' : ''}${dotHint(p.rec)}`;
  }
  const fitPts = points.filter((p) => !p.hollow);

  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  // The subject's line widens the axis to reach it, so it is never off-chart.
  const sx = Number.isFinite(subjectX) && subjectX > 0 ? subjectX : null;
  const xScale = niceScale(Math.min(...xs, ...(sx != null ? [sx] : [])), Math.max(...xs, ...(sx != null ? [sx] : [])), 6);
  const yScale = niceScale(Math.min(0, ...ys), Math.max(...ys), 5);
  // Over time the trend is a PERCENT per year fitted on log price, with its
  // 95% range (2026-11-01): a straight dollar line over a skewed set, printed
  // as "+7.2%/yr, R² 0.00", read as a measured trend when the sales could not
  // tell it from zero. A trend the range cannot separate from zero is drawn
  // dashed and called "no measurable trend".
  const lt = overTime ? logTrend(fitPts) : null;
  const fit = overTime
    ? (lt ? { curve: true, dashed: !lt.significant, predict: lt.predict } : null)
    : fitLinear(fitPts);

  const wrap = card(shownTitle);
  wrap.appendChild(drawChart({
    points, xScale, yScale, xFormat, yFormat, fit,
    xLabel, yLabel: adj ? `${yLabel} (adjusted)` : yLabel, radius: dotRadius(points.length),
    refX: sx != null ? [{ x: sx, label: subjectLabel }] : [],
    onPointClick: onDotClick,
  }));

  const med = median(fitPts.map((p) => p.y));
  const bits = [`${points.length} sale${points.length === 1 ? '' : 's'}`, `median ${valueFmt(med)}`];
  if (overTime) bits.push(lt && !lt.significant ? `trend: ${logTrendWords(lt)}` : logTrendWords(lt));
  else if (fit) {
    // A trendline off a handful of scattered points is arithmetic, not
    // evidence, so the strength of the fit is stated beside it.
    bits.push(`R² ${fit.r2.toFixed(2)}`);
  }
  wrap.appendChild(noteEl(bits.join(' · ')));
  if (an) {
    const more = [overTime ? 'Plotted as sold: carrying them to one date would erase the trend this chart shows.' : (adjust ? an.note : ''), an.trimNote].filter(Boolean);
    if (more.length) wrap.appendChild(noteEl(more.join(' ')));
  }
  return wrap;
}

/** Sales by year: one bar per calendar year, a year with none a gap. */
function salesByYearCard(rows) {
  const years = rows.filter((r) => Number.isFinite(r.date)).map((r) => new Date(r.date).getFullYear());
  if (!years.length) return emptyCard('Sales by year', 'No sales in the current filter carry a sale date.');
  const lo = Math.min(...years); const hi = Math.max(...years);
  const n = new Map();
  for (const y of years) n.set(y, (n.get(y) || 0) + 1);
  const bars = [];
  for (let y = lo; y <= hi; y++) bars.push({ label: String(y), n: n.get(y) || 0 });
  const wrap = card('Sales by year');
  wrap.appendChild(drawBars({ bars, xLabel: 'Year of sale', counts: true }));
  wrap.appendChild(noteEl(`${years.length} sale${years.length === 1 ? '' : 's'}, each counted once in the calendar year it sold.`));
  return wrap;
}

/** A histogram on about 20 bins of a nice width. */
function histogramCard(title, values, { xLabel, fmt = fmtAxisMoney, valueFmt = fmtMoney, note = '' } = {}) {
  const v = values.filter((x) => Number.isFinite(x) && x > 0);
  if (v.length < 2) return emptyCard(title, 'No sales in the current filter carry this figure.');
  const s = niceScale(Math.min(...v), Math.max(...v), 20);
  const width = s.ticks.length > 1 ? s.ticks[1] - s.ticks[0] : 1;
  const nb = Math.max(1, Math.round((s.max - s.min) / width));
  const bars = Array.from({ length: nb }, (_, i) => ({ label: fmt(s.min + i * width), n: 0 }));
  for (const x of v) bars[Math.min(nb - 1, Math.max(0, Math.floor((x - s.min) / width)))].n += 1;
  const wrap = card(title);
  wrap.appendChild(drawBars({ bars, xLabel }));
  wrap.appendChild(noteEl([`${v.length} sales`, `median ${valueFmt(median(v))}`, note].filter(Boolean).join(' · ')));
  return wrap;
}

/** Sale / assessment: over time, and its distribution. */
function saleAsmtCards(rows) {
  const ratioFmt = (v) => v.toFixed(2);
  const note = 'Against the CURRENT roll’s total assessment, not the roll in force at the sale.';
  const a = scatterCard({
    title: 'Sale / assessment over time',
    rows: rows.filter((r) => Number.isFinite(r.date)),
    xOf: (r) => r.date,
    yOf: (r) => r.saleToAsmt,
    xFormat: fmtAxisDate,
    yFormat: (v) => v.toFixed(1),
    xLabel: 'Sale date',
    yLabel: 'Sale price / assessment',
    valueFmt: ratioFmt,
  });
  a.appendChild(noteEl(note));
  const b = histogramCard('Sale / assessment distribution', rows.map((r) => r.saleToAsmt),
    { xLabel: 'Sale price / assessment', fmt: (v) => v.toFixed(1), valueFmt: ratioFmt, note });
  return [a, b];
}

// --- what each set charts -----------------------------------------------------

/** The rate the set is about, for the maps and the distribution. */
const RATE = {
  land: { field: 'pricePerSf', unit: '$/sf', title: '$/Lot SF', digits: 2, sizeField: 'landSf', sizeLabel: 'Lot size (SF)' },
  bldg: { field: 'pricePerBldgSf', unit: '$/sf', title: '$/Bldg SF', digits: 2, sizeField: 'bldgSf', sizeLabel: 'Building size (SF)' },
};
const n0 = (v) => Math.round(v).toLocaleString('en-CA');

/**
 * The Total price and Per lot tabs (Manitoba's Total page, 2026-12-02): the
 * whole consideration, then the price of one lot, over time (as sold) and
 * against size (time-adjusted). WINNIPEG DIFFERENCE: Manitoba's page plots
 * total price against acres and frontage; Winnipeg against lot (or building)
 * square feet, and adds $/Lot, the per-lot price the city's lots trade on.
 */
function totalAndLotCharts(rows, dated) {
  const sizeField = mode === 'bldg' ? 'bldgSf' : 'landSf';
  const sizeLabel = mode === 'bldg' ? 'Building size (SF, group total)' : 'Lot size (SF, group total)';
  const subjectSize = mode === 'bldg' ? subject?.bldgSf : subject?.landSf;
  const total = analysisFor(rows, 'price');
  const out = [
    ['Total price', scatterCard({
      title: 'Total price over time', rows: dated, xOf: (r) => r.date, yOf: (r) => r.price,
      xFormat: fmtAxisDate, yFormat: fmtAxisMoney, xLabel: 'Sale date', yLabel: 'Sale price', overTime: true, an: total,
    })],
    ['Total price', scatterCard({
      title: `Total price vs ${mode === 'bldg' ? 'building' : 'lot'} size`, rows, xOf: (r) => r[sizeField], yOf: (r) => r.price,
      subjectX: subjectSize, xFormat: n0, yFormat: fmtAxisMoney, xLabel: sizeLabel, yLabel: 'Sale price', an: total, adjust: true,
    })],
  ];
  for (const [, c] of out) c.appendChild(noteEl('Total price is the whole consideration: a multi-parcel sale is one point at its full price, not split across its lots.'));
  if (mode === 'land') {
    const lot = analysisFor(rows, 'pricePerLot');
    out.push(['Per lot', scatterCard({
      title: '$/Lot over time', rows: dated, xOf: (r) => r.date, yOf: (r) => r.pricePerLot,
      xFormat: fmtAxisDate, yFormat: fmtAxisMoney, xLabel: 'Sale date', yLabel: '$ per lot', overTime: true, an: lot,
    })]);
    out.push(['Per lot', scatterCard({
      title: '$/Lot vs lot size', rows, xOf: (r) => r.landSf, yOf: (r) => r.pricePerLot,
      subjectX: subject?.landSf, xFormat: n0, yFormat: fmtAxisMoney,
      xLabel: 'Lot size (SF, group total)', yLabel: '$ per lot', an: lot, adjust: true,
    })]);
  }
  return out;
}

function landCharts(rows) {
  const dated = rows.filter((r) => Number.isFinite(r.date));
  const sf = analysisFor(rows, 'pricePerSf');
  const out = [
    ['Over time & size', scatterCard({
      title: '$/Lot SF over time', rows: dated, xOf: (r) => r.date, yOf: (r) => r.pricePerSf,
      xFormat: fmtAxisDate, yFormat: fmtAxisMoney, xLabel: 'Sale date', yLabel: '$ per lot SF', overTime: true, an: sf,
    })],
    ['Over time & size', scatterCard({
      title: '$/Acre vs lot size', rows, xOf: (r) => r.acres, yOf: (r) => r.pricePerAcre,
      subjectX: subject?.landSf ? subject.landSf / 43560 : null,
      xFormat: (v) => (v >= 1 ? v.toFixed(v >= 10 ? 0 : 1) : v.toFixed(2)), yFormat: fmtAxisMoney,
      xLabel: 'Lot size (acres, group total)', yLabel: '$ per acre', an: analysisFor(rows, 'pricePerAcre'), adjust: true,
    })],
  ];
  if (rows.some((r) => Number.isFinite(r.dist))) {
    out.push(['Distance', scatterCard({
      title: '$/Lot SF by distance from subject', rows, xOf: (r) => r.dist, yOf: (r) => r.pricePerSf,
      xFormat: (v) => `${v.toFixed(v < 10 ? 1 : 0)} km`, yFormat: fmtAxisMoney,
      xLabel: 'Distance from the subject parcel (km)', yLabel: '$ per lot SF', an: sf, adjust: true,
    })]);
  }
  return [...out, ...totalAndLotCharts(rows, dated)];
}

function bldgCharts(rows) {
  const dated = rows.filter((r) => Number.isFinite(r.date));
  const b = analysisFor(rows, 'pricePerBldgSf');
  return [
    ['Over time & age', scatterCard({
      title: '$/Bldg SF over time', rows: dated, xOf: (r) => r.date, yOf: (r) => r.pricePerBldgSf,
      xFormat: fmtAxisDate, yFormat: fmtAxisMoney, xLabel: 'Sale date', yLabel: '$ per building SF', overTime: true, an: b,
    })],
    ['Over time & age', scatterCard({
      title: '$/Bldg SF by year built', rows, xOf: (r) => r.yearBuilt, yOf: (r) => r.pricePerBldgSf,
      subjectX: subject?.yearBuilt,
      // A year is not a quantity: no thousands separator, or 1962 reads
      // as 1,962 on the axis.
      xFormat: (v) => String(Math.round(v)), yFormat: fmtAxisMoney,
      xLabel: 'Year built (oldest section)', yLabel: '$ per building SF', an: b, adjust: true,
    })],
    ['Size', scatterCard({
      title: '$/Bldg SF by building size', rows, xOf: (r) => r.bldgSf, yOf: (r) => r.pricePerBldgSf,
      subjectX: subject?.bldgSf,
      xFormat: n0, yFormat: fmtAxisMoney,
      xLabel: 'Building size (SF, group total)', yLabel: '$ per building SF', an: b, adjust: true,
    })],
    ...totalAndLotCharts(rows, dated),
  ];
}

/** Every chart for a set, as [tab label, card]. */
function chartsFor(rows) {
  const r = RATE[mode];
  const an = analysisFor(rows, r.field);
  const rateVals = rows.filter((x) => an.isIn(x)).map((x) => (an.adjusted ? an.adjust(x) : x[r.field]));
  return [
    ...(mode === 'bldg' ? bldgCharts(rows) : landCharts(rows)),
    ['Sales by year', salesByYearCard(rows)],
    ['Distributions', histogramCard(`${r.title} distribution${an.adjusted ? ' (time-adjusted)' : ''}`, rateVals,
      { xLabel: `${r.title} (${an.adjusted ? `adjusted to ${opts.effDate}` : 'as sold'})`, note: an.applied ? `${trimWords()} set` : '' })],
    ['Distributions', histogramCard(`${r.sizeLabel.replace(/ \(SF\)/, '')} distribution`, rows.map((x) => x[r.sizeField]),
      { xLabel: r.sizeLabel, fmt: n0, valueFmt: (v) => `${n0(v)} sf` })],
    ...saleAsmtCards(rows).map((c) => ['Sale/Assessment', c]),
    ...extraChartTabs(rows),
  ];
}

// --- the Water tab (ported from the Manitoba app, 2026-12-02) ---------------
// Flag-based: the City's assessors mark a parcel ADJACENT to water (its
// frontage) or under its INFLUENCE (near, no frontage), in
// property_influences. There is no frontage length or distance to water in
// Winnipeg's data, so Manitoba's charts by water class, by distance and by
// flood status are not here; the headline comparison, the water bodies, the
// size chart per group, the premium regression and the paired sales are.

const WATER_GROUP_COLORS = { Waterfront: '#0a4a94', 'Near water': '#8fc0ea', 'No water': '#b9bfbb' };
let waterCache = new Map();
/** A sale's water facts (lib/salesWater.js), cached per render. */
function saleWater(rec) {
  if (!waterCache.has(rec)) waterCache.set(rec, saleWaterFacts(rec));
  return waterCache.get(rec);
}
const pct1 = (v) => (Number.isFinite(v) ? `${v >= 0 ? '+' : '−'}${Math.abs(v * 100).toFixed(1)}%` : '—');

/** A card holding a table; `tableModel` lets the work file write it as a CSV. */
function tableCard(title, columns, rows, { note = '', empty = 'Nothing to show.' } = {}) {
  if (!rows.length) return emptyCard(title, empty);
  const wrap = card(title);
  wrap.tableModel = { columns, rows, note };
  const scroll = document.createElement('div');
  scroll.className = 'data-table-wrap';
  const table = document.createElement('table');
  table.className = 'data-table';
  const hr = document.createElement('tr');
  for (const c of columns) {
    const th = document.createElement('th');
    th.textContent = c.label;
    if (c.num) th.className = 'num';
    hr.appendChild(th);
  }
  table.createTHead().appendChild(hr);
  const body = table.createTBody();
  for (const row of rows) {
    const tr = document.createElement('tr');
    row.forEach((v, j) => {
      const td = document.createElement('td');
      if (columns[j]?.num) td.className = 'num';
      td.textContent = v ?? '';
      tr.appendChild(td);
    });
    body.appendChild(tr);
  }
  scroll.appendChild(table);
  wrap.appendChild(scroll);
  if (note) wrap.appendChild(noteEl(note));
  return wrap;
}

/** A box plot per group of `values`, in `order` (or largest group first). */
function boxCard(title, byGroup, { order = null, minN = 2, maxGroups = Infinity, note = '', empty, yLabel }) {
  let keys = [...byGroup.keys()].filter((k) => k && byGroup.get(k).length >= minN);
  keys = order ? order.filter((k) => keys.includes(k)) : keys.sort((a, b) => byGroup.get(b).length - byGroup.get(a).length);
  const dropped = Math.max(0, keys.length - maxGroups);
  keys = keys.slice(0, maxGroups);
  const groups = keys.map((k) => ({ label: k, stats: boxStats(byGroup.get(k)), color: WATER_GROUP_COLORS[k] || '#5b8fc7' }))
    .filter((g) => g.stats);
  if (!groups.length) return emptyCard(title, empty || 'No group has enough sales in the current filter.');
  const all = groups.flatMap((g) => [g.stats.min, g.stats.max]);
  const yScale = niceScale(Math.min(0, ...all), Math.max(...all), 5);
  const wrap = card(title);
  wrap.appendChild(drawBoxes({ groups, yScale, yFormat: fmtAxisMoney, yLabel }));
  const extra = dropped ? `${dropped} smaller group${dropped === 1 ? '' : 's'} not shown.` : '';
  wrap.appendChild(noteEl([groups.map((g) => `${g.label}: median ${fmtMoney(g.stats.median)} (n ${g.stats.n})`).join(' · '), note, extra].filter(Boolean).join(' ')));
  return wrap;
}

function waterCharts(rows) {
  waterCache = new Map();
  const r0 = RATE[mode];
  const an = analysisFor(rows, r0.field);
  const rate = (r) => (an.adjusted ? an.adjust(r) : (r[r0.field] > 0 ? r[r0.field] : null));
  const size = (r) => (r[r0.sizeField] > 0 ? r[r0.sizeField] : null);
  const set = an.fitted;
  const yWord = an.adjusted ? `${r0.title} (adjusted to ${opts.effDate})` : `${r0.title} (as sold)`;
  const unknown = set.filter((r) => !saleWater(r).group).length;
  const unknownNote = unknown
    ? `${plural(unknown, 'sale')} without the water field ${unknown === 1 ? 'is' : 'are'} left out (the roll record was not fetched with it); unknown is never counted as no water.`
    : '';
  const groupOf = (keyOf) => {
    const m = new Map();
    for (const r of set) {
      const k = keyOf(r);
      const v = rate(r);
      if (!k || !(v > 0)) continue;
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(v);
    }
    return m;
  };
  const cards = [];

  // 1. By water group: the headline comparison.
  cards.push(boxCard(`${r0.title} by water influence`, groupOf((r) => saleWater(r).group), {
    order: WATER_GROUPS, minN: 1, yLabel: yWord,
    note: ['Waterfront = any parcel in the sale is assessed ADJACENT to water (frontage); Near water = INFLUENCE only (near, no frontage).', an.adjusted ? an.note : '', unknownNote].filter(Boolean).join(' '),
    empty: 'No sales in the current filter carry the water field and a rate.',
  }));

  // 2. By water body, at least 2 sales each, the ten largest.
  cards.push(boxCard(`${r0.title} by water body`, groupOf((r) => saleWater(r).body), {
    minN: 2, maxGroups: 10, yLabel: yWord,
    note: 'Waterfront and near-water sales, by the river, creek or pond the assessors name; at least 2 sales per body.',
    empty: 'No water body has 2 or more sales in the current filter.',
  }));

  // 3. By size, coloured by group, a straight trend per group.
  {
    const pts = set
      .map((r) => ({ x: size(r), y: rate(r), rec: r, color: WATER_GROUP_COLORS[saleWater(r).group], tag: tagOf(r) }))
      .filter((p) => p.color && p.x > 0 && p.y > 0);
    const title = `${r0.title} by ${mode === 'bldg' ? 'building' : 'lot'} size and water influence`;
    if (pts.length < 2) {
      cards.push(emptyCard(title, 'Fewer than two sales carry the water field, a size and a rate.'));
    } else {
      for (const p of pts) p.label = `${whoLines(p.rec)}\n${saleWater(p.rec).group}\n${fmtMoney(p.rec.price)}${dotHint(p.rec)}`;
      const lines = [];
      const bits = [];
      for (const g of WATER_GROUPS) {
        const gp = pts.filter((p) => saleWater(p.rec).group === g);
        if (!gp.length) continue;
        const lin = gp.length >= 3 ? fitLinear(gp.map((p) => ({ x: p.x, y: p.y }))) : null;
        if (lin) lines.push({ predict: lin.predict, color: WATER_GROUP_COLORS[g] });
        bits.push(`${g}: ${gp.length}${lin ? '' : ' (too few for a line)'}`);
      }
      const xs = pts.map((p) => p.x);
      const ys = pts.map((p) => p.y);
      const wrap = card(title);
      wrap.appendChild(drawChart({
        points: pts, xScale: niceScale(Math.min(...xs), Math.max(...xs), 6), yScale: niceScale(Math.min(0, ...ys), Math.max(...ys), 5),
        xFormat: n0, yFormat: fmtAxisMoney, fit: null, lines,
        xLabel: r0.sizeLabel, yLabel: yWord, radius: dotRadius(pts.length),
        onPointClick: onDotClick,
      }));
      wrap.appendChild(noteEl(`Dark blue Waterfront, light blue Near water, grey No water. ${bits.join(' · ')}. The gap between the lines at a given size is the water effect; a line needs 3 sales.`));
      cards.push(wrap);
    }
  }

  // 4. Summary by group.
  cards.push(tableCard('Water influence summary', [
    { label: 'Group' }, { label: 'Sales', num: true }, { label: `Median ${mode === 'bldg' ? 'bldg' : 'lot'} SF`, num: true },
    { label: `Median ${r0.title}`, num: true }, { label: `Median adj. ${r0.title}`, num: true }, { label: 'Median price', num: true },
  ], WATER_GROUPS.map((g) => {
    const recs = set.filter((r) => saleWater(r).group === g);
    if (!recs.length) return null;
    const nominal = recs.map((r) => r[r0.field]).filter((v) => v > 0);
    const sizes = recs.map(size).filter((v) => v > 0);
    return [g, String(recs.length), sizes.length ? n0(median(sizes)) : '—', nominal.length ? fmtMoney(median(nominal)) : '—',
      an.adjusted ? fmtMoney(median(recs.map(rate).filter((v) => v > 0))) : '—', fmtMoney(median(recs.map((r) => r.price)))];
  }).filter(Boolean), { note: unknownNote, empty: 'No sales in the current filter carry the water field.' }));

  // 5. The premium: log(rate) ~ log(size) + group, against no-water sales.
  {
    const prem = waterPremium(set.map((r) => ({ rate: rate(r), size: size(r), group: saleWater(r).group })));
    cards.push(tableCard('Water premium', [
      { label: 'Group' }, { label: 'Sales', num: true }, { label: 'Premium vs no water', num: true }, { label: '95% range', num: true },
    ], prem ? prem.groups.map((g) => [g.group, String(g.n), pct1(g.premium), `${pct1(g.lo)} to ${pct1(g.hi)}`]) : [], {
      note: prem
        ? `log(${r0.title}) ~ log(size) + water group, against ${prem.baseN} no-water sales. n = ${prem.n}, R² = ${prem.r2.toFixed(2)}, size elasticity ${prem.sizeElasticity.toFixed(2)}. `
          + 'Controls for size, since waterfront lots are often a different size; a range that spans 0% is not a measured premium.'
        : '',
      empty: 'Needs sales in the No water group and at least one water group, each with a size and a rate.',
    }));
  }

  // 6. Paired sales: each waterfront sale with the dry sale closest in size.
  {
    const pairs = pairedSales(set.map((r) => ({ rec: r, size: size(r), rate: rate(r), group: saleWater(r).group })));
    const who = (r) => properCaseAddress(r.address) || r.roll;
    cards.push(tableCard('Paired sales: waterfront vs no water', [
      { label: 'Waterfront sale' }, { label: 'Sold' }, { label: 'Size', num: true }, { label: r0.title, num: true },
      { label: 'Paired dry sale' }, { label: 'Size', num: true }, { label: r0.title, num: true }, { label: 'Difference', num: true },
    ], pairs.map((p) => [
      who(p.wet.rec), isoDay(p.wet.rec.date), n0(p.wet.size), fmtMoney(p.wet.rate),
      who(p.dry.rec), n0(p.dry.size), fmtMoney(p.dry.rate), pct1(p.diff),
    ]), {
      note: pairs.length ? `Median difference across ${plural(pairs.length, 'pair')}: ${pct1(median(pairs.map((p) => p.diff)))}. Each waterfront sale is paired with the no-water sale closest in size, within half to double. ${an.adjusted ? an.note : ''}` : '',
      empty: 'No waterfront sale has a no-water sale within half to double its size.',
    }));
  }
  return cards.map((c) => ['Water', c]);
}

/** The sales on a map coloured by water group; unknown ones are left off. */
function waterMap(key, rows, setName) {
  waterCache = new Map();
  const recs = rows.filter(located).filter((r) => saleWater(r).group);
  const m = mapFor(key);
  m.setSubject(subjectPoint());
  m.setHeader(`${setName} – sales by water influence`);
  m.setSurface(null);
  m.setData({ fc: pointsFc(recs, (r) => WATER_GROUP_COLORS[saleWater(r).group]), fitKey: fitKeyOf(recs) });
  const n = (g) => recs.filter((r) => saleWater(r).group === g).length;
  m.setLegend(WATER_GROUPS.filter((g) => n(g)).map((g) => ({ color: WATER_GROUP_COLORS[g], label: `${g} (${n(g)})` })));
  const unknown = rows.filter(located).length - recs.length;
  m.setNote(recs.length
    ? `The assessors' ADJACENT (waterfront) and INFLUENCE (near water) flags.${unknown ? ` ${plural(unknown, 'sale')} without the water field not shown.` : ''}`
    : 'No sales in this set carry the water field and a location.');
  return m;
}

/** Chart tabs added by later ports: the Water tab, land and buildings alike. */
function extraChartTabs(rows) { return waterCharts(rows); }

// --- maps ---------------------------------------------------------------------

const maps = new Map();
function mapFor(key) {
  if (!maps.has(key)) maps.set(key, createChartMap());
  return maps.get(key);
}
const located = (r) => Number.isFinite(r.lat) && Number.isFinite(r.lng);
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
/**
 * Which parcel a dot is, for its hover text: the roll number first, then the
 * address under it (Jason, 2026-12-14, matching the Manitoba charts). The
 * roll used to show only when a sale had no address.
 */
const whoLines = (r) => [r.roll ? `Roll ${r.roll}` : '', properCaseAddress(r.address)].filter(Boolean).join('\n');
const tipOf = (r) => `${tagOf(r) ? `${tagDescriptions(tags, r.tagKey).join(' · ')} · ` : ''}${whoLines(r).replace('\n', ' · ')} · ${fmtMoney(r.price)}${Number.isFinite(r.date) ? ` · ${fmtAxisDate(r.date)}` : ''}`;

const QUINTILE = ['#fef0d9', '#fdcc8a', '#fc8d59', '#e34a33', '#b30000'];
const YEAR_RAMP = ['#deebf7', '#9ecae1', '#6baed6', '#3182bd', '#08519c', '#08306b'];

function pointsFc(rows, colorOf, small = false) {
  return {
    type: 'FeatureCollection',
    features: rows.map((r) => ({
      type: 'Feature',
      properties: { color: colorOf ? colorOf(r) : null, small, tip: tipOf(r), label: tagOf(r) },
      geometry: { type: 'Point', coordinates: [r.lng, r.lat] },
    })),
  };
}
const fitKeyOf = (rows) => rows.map((r) => r.instrument).join('|');

const subjectPoint = () => (Number.isFinite(subject?.lat) && Number.isFinite(subject?.lng) ? { lng: subject.lng, lat: subject.lat } : null);

function priceMap(key, rows, setName) {
  const r = RATE[mode];
  const recs = rows.filter(located).filter((x) => x[r.field] > 0);
  const vals = recs.map((x) => x[r.field]).sort((a, b) => a - b);
  const q = [0.2, 0.4, 0.6, 0.8].map((p) => vals[Math.floor(p * (vals.length - 1))]);
  const band = (v) => q.filter((t) => v > t).length;
  const m = mapFor(key);
  m.setSubject(subjectPoint());
  m.setHeader(`${setName} – ${r.title} heatmap`);
  m.setSurface(null);
  m.setData({ fc: pointsFc(recs, (x) => QUINTILE[band(x[r.field])]), fitKey: fitKeyOf(recs) });
  const edges = [vals[0], ...q, vals[vals.length - 1]];
  m.setLegend(recs.length ? QUINTILE.map((c, i) => ({ color: c, label: `${fmtMoney(edges[i])} – ${fmtMoney(edges[i + 1])}` })).reverse() : []);
  m.setNote(recs.length
    ? `Quintiles of ${r.title} as sold; each colour holds about a fifth of the ${plural(recs.length, 'sale')}.`
    : `No sales in this set carry a ${r.title} and a location.`);
  return m;
}

function yearMap(key, rows, setName) {
  const recs = rows.filter(located).filter((x) => Number.isFinite(x.date));
  const years = [...new Set(recs.map((x) => new Date(x.date).getFullYear()))].sort();
  const colorOf = (y) => YEAR_RAMP[Math.round((years.indexOf(y) / Math.max(1, years.length - 1)) * (YEAR_RAMP.length - 1))];
  const m = mapFor(key);
  m.setSubject(subjectPoint());
  m.setHeader(`${setName} – map by year of sale`);
  m.setSurface(null);
  m.setData({ fc: pointsFc(recs, (x) => colorOf(new Date(x.date).getFullYear())), fitKey: fitKeyOf(recs) });
  m.setLegend(years.map((y) => ({ color: colorOf(y), label: String(y) })).reverse());
  m.setNote('Pans and zooms with the map beside it.');
  return m;
}

// The fitted maps (lib/locationMaps.js, the land template's helpers.R
// section 28), in a worker, keyed on what was sent: a render that finds the
// answer not yet back draws the sales and says the surface is being fitted.
let fitWorker = null;
const fitCache = new Map();
const fitPending = new Set();
function hashText(t) {
  let h = 0x811c9dc5;
  for (let i = 0; i < t.length; i++) {
    h ^= t.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}
function fitFor(kind, payload) {
  const key = `${kind}:${hashText(JSON.stringify(payload))}`;
  if (fitCache.has(key)) return fitCache.get(key);
  if (!fitWorker) {
    try {
      fitWorker = new Worker(new URL('../workers/locationMaps.worker.js', import.meta.url), { type: 'module' });
      fitWorker.addEventListener('message', (e) => {
        const { key: k, result } = e.data || {};
        fitPending.delete(k);
        fitCache.set(k, result);
        while (fitCache.size > 24) fitCache.delete(fitCache.keys().next().value);
        render();
      });
    } catch (err) {
      const reason = `This browser could not start the worker that fits the surface (${err?.message || err}).`;
      return { ok: false, reason, caption: reason };
    }
  }
  if (!fitPending.has(key)) {
    fitPending.add(key);
    fitWorker.postMessage({ key, kind, ...payload });
  }
  return null;
}

function surfaceMap(key, title, recs, result, waiting) {
  const m = mapFor(key);
  m.setSubject(subjectPoint());
  m.setHeader(title);
  m.setData({ fc: pointsFc(recs, null, true), fitKey: fitKeyOf(recs) });
  m.setSurface(result?.ok ? { fills: result.fills, lines: result.lines } : null);
  m.setLegend(result?.ok ? result.legend : []);
  m.setNote(result == null ? waiting : result.caption);
  return m;
}

/** Today at local midnight: the page has no effective-date control. */
function todayMs() {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

function isovalueMap(key, rows, setName) {
  const r = RATE[mode];
  const recs = rows.filter(located).filter((x) => x[r.field] > 0);
  const result = fitFor('iso', {
    sales: recs.map((x) => ({ lon: x.lng, lat: x.lat, value: x[r.field], dateMs: x.date })),
    opts: { effMs: todayMs(), unit: r.unit, digits: r.digits, subject: subjectPoint() },
  });
  return surfaceMap(key, `${setName} isovalue – ${r.title}`, recs, result,
    `Fitting the surface on ${plural(recs.length, 'sale')}… (needs at least ${ISO_MIN_N}).`);
}

/** The location model's controls: the land template's list as far as the
 *  Winnipeg roll carries it. A control under half recorded is left out and
 *  named in the caption. */
const LOCFX_CONTROLS = {
  land: [
    { col: 'landSf', kind: 'smooth', log: true, label: 'lot size' },
    { col: 'date', kind: 'smooth', label: 'sale date' },
    { col: 'zoning', kind: 'factor', label: 'zoning' },
    { col: 'useCode', kind: 'factor', label: 'property use' },
  ],
  bldg: [
    { col: 'bldgSf', kind: 'smooth', log: true, label: 'building size' },
    { col: 'landSf', kind: 'smooth', log: true, label: 'lot size' },
    { col: 'yearBuilt', kind: 'smooth', label: 'year built' },
    { col: 'date', kind: 'smooth', label: 'sale date' },
    { col: 'useCode', kind: 'factor', label: 'property use' },
    { col: 'zoning', kind: 'factor', label: 'zoning' },
  ],
};

function locationMaps(rows, setName) {
  // Buildings mode models the sales WITH a building; land mode every sale.
  const recs = rows.filter(located).filter((x) => mode !== 'bldg' || x.pricePerBldgSf > 0);
  const result = fitFor('locfx', {
    sales: recs.map((x) => ({
      lon: x.lng, lat: x.lat, price: x.price, landSf: x.landSf, bldgSf: x.bldgSf, yearBuilt: x.yearBuilt,
      date: x.date, zoning: String(x.zoning || '').trim(), useCode: String(x.useCode || '').split(/\s+-\s+/)[0].trim(),
    })),
    controls: LOCFX_CONTROLS[mode],
    opts: { what: 'sale price', noun: 'sale', subject: subjectPoint() },
  });
  const waiting = `Fitting the location model on ${plural(recs.length, 'sale')}… (needs at least ${LOCFX_MIN_N}).`;
  const half = (part) => {
    if (result == null) return null;
    return result.ok ? { ok: true, ...result[part] } : { ok: false, caption: result.reason };
  };
  const a = surfaceMap(`${page}-${mode}-locfx`, `${setName} – location effect on sale price`, recs, half('effect'), waiting);
  const b = surfaceMap(`${page}-${mode}-locunc`, `${setName} – location effect uncertainty (95% band)`, recs, half('unc'), waiting);
  if (!a.linked) { linkMaps(a, b); a.linked = true; }
  return [a, b];
}

/** A page's map tabs: [label, () => maps]. */
function mapTabs(rows) {
  const set = page === 'adf' ? 'ADF' : 'CMS';
  const k = (name) => `${page}-${mode}-${name}`;
  const tabs = [['Price & year', () => {
    const a = priceMap(k('price'), rows, set);
    const b = yearMap(k('year'), rows, set);
    if (!a.linked) { linkMaps(a, b); a.linked = true; }
    return [a, b];
  }]];
  if (page === 'adf') {
    tabs.push(['Isovalue', () => [isovalueMap(k('iso'), rows, set)]]);
    tabs.push(['Location effect', () => locationMaps(rows, set)]);
  }
  tabs.push(['Water', () => [waterMap(k('water'), rows, set)]]);
  if (page === 'cms') {
    // The Comparables map and its table (ported from the Manitoba app,
    // 2026-12-02): the tagged sales, numbered, beside the comp table.
    tabs.push(['Comparables', () => [compMap(k('comp'), rows), { figure: compTableCard(rows), resize() {} }]]);
  }
  return tabs;
}

// --- page layout ----------------------------------------------------------------

function tabStrip(labels, active, onPick, aria) {
  const nav = document.createElement('div');
  nav.className = 'row-tabs';
  nav.setAttribute('role', 'tablist');
  nav.setAttribute('aria-label', aria);
  for (const label of labels) {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', 'tab');
    b.setAttribute('aria-selected', String(label === active));
    b.className = `row-tab${label === active ? ' is-on' : ''}`;
    b.textContent = label;
    b.addEventListener('click', () => onPick(label));
    nav.appendChild(b);
  }
  return nav;
}

function pickSub(row, label) {
  subTabs[`${page}|${mode}|${row}`] = label;
  writeOpts();
  render();
}
const subOf = (row) => subTabs[`${page}|${mode}|${row}`];

/** Distance in km between two {lat, lng}. */
function kmBetween(a, b) {
  const R = 6371;
  const rad = (d) => (d * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2
    + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/**
 * The subject, in one panel above the maps (2026-11-01): what the roll says
 * about it and where it sits among this page's sales. The maps' readings at
 * the subject are in their own captions.
 */
function subjectPanel(rows) {
  const sec = document.createElement('section');
  sec.className = 'subject-panel';
  if (!subject) {
    sec.textContent = 'No subject set. Enter a subject roll in Sales Analysis to mark it on the maps and charts.';
    return sec;
  }
  const n0 = (v) => Math.round(v).toLocaleString('en-CA');
  const facts = [
    subject.landSf ? `lot ${n0(subject.landSf)} sf` : null,
    subject.bldgSf ? `building ${n0(subject.bldgSf)} sf` : null,
    subject.yearBuilt ? `built ${subject.yearBuilt}` : null,
    subject.zoning ? `zoned ${subject.zoning}` : null,
    subject.asmt ? `assessed ${fmtMoney(subject.asmt)}` : null,
  ].filter(Boolean);
  const here = subjectPoint();
  const near = here ? rows.filter(located).map((r) => kmBetween(here, r)) : [];
  const within = (km) => near.filter((d) => d <= km).length;
  const r = RATE[mode];
  const vals = rows.map((x) => x[r.field]).filter((v) => v > 0).sort((a, b) => a - b);
  const sizeOf = mode === 'bldg' ? subject.bldgSf : subject.landSf;
  const sizes = rows.map((x) => x[r.sizeField]).filter((v) => v > 0).sort((a, b) => a - b);
  const rank = sizeOf && sizes.length ? Math.round((100 * sizes.filter((v) => v <= sizeOf).length) / sizes.length) : null;
  const b = document.createElement('strong');
  b.textContent = `Subject: ${properCaseAddress(subject.address) || subject.roll}${subject.roll ? ` (roll ${subject.roll})` : ''}`;
  sec.append(b, document.createTextNode(` — ${[
    facts.join(', '),
    here ? `${within(1)} of these sales within 1 km, ${within(3)} within 3 km` : 'no location on the roll',
    rank != null ? `its ${mode === 'bldg' ? 'building' : 'lot'} is larger than ${rank}% of theirs` : null,
    vals.length ? `${r.title} here runs ${fmtMoney(vals[Math.floor(0.25 * (vals.length - 1))])}–${fmtMoney(vals[Math.floor(0.75 * (vals.length - 1))])} (middle half)` : null,
  ].filter(Boolean).join('; ')}.`));
  return sec;
}

// The maps (and the comp table) on screen, for the work file.
let shownMaps = [];

function renderPage(rows) {
  $grid.appendChild(subjectPanel(rows));
  // Maps on top.
  const mt = mapTabs(rows);
  const mAct = mt.find(([l]) => l === subOf('map')) || mt[0];
  const mapSec = document.createElement('section');
  mapSec.className = 'page-row';
  const mapRow = document.createElement('div');
  mapRow.className = 'chart-pair';
  const shown = mAct[1]();
  shownMaps = shown;
  mapRow.append(...shown.map((m) => m.figure));
  mapSec.append(tabStrip(mt.map(([l]) => l), mAct[0], (l) => pickSub('map', l), 'Maps'), mapRow);
  $grid.appendChild(mapSec);
  requestAnimationFrame(() => { for (const m of shown) m.resize(); });

  // Charts below, two to a tab.
  const charts = chartsFor(rows);
  const labels = [...new Set(charts.map(([l]) => l))];
  const cAct = labels.includes(subOf('chart')) ? subOf('chart') : labels[0];
  const chartSec = document.createElement('section');
  chartSec.className = 'page-row';
  const pair = document.createElement('div');
  pair.className = 'chart-pair';
  pair.append(...charts.filter(([l]) => l === cAct).map(([, c]) => c));
  chartSec.append(tabStrip(labels, cAct, (l) => pickSub('chart', l), 'Charts'), pair);
  $grid.appendChild(chartSec);
  if (opts.showTable) $grid.appendChild(tableViewSection(rows));
}

/** Reflect the mode and page in the switches, the heading and which options apply. */
function syncMode() {
  $modeLand.classList.toggle('is-on', mode === 'land');
  $modeBldg.classList.toggle('is-on', mode === 'bldg');
  $modeLand.setAttribute('aria-pressed', String(mode === 'land'));
  $modeBldg.setAttribute('aria-pressed', String(mode === 'bldg'));
  if ($title) $title.textContent = mode === 'bldg' ? 'Building Sales Charts' : 'Land Sales Charts';
  for (const el of document.querySelectorAll('.land-opt')) {
    el.hidden = mode === 'bldg';
  }
  for (const b of $pageTabs.querySelectorAll('[data-page]')) {
    const on = b.dataset.page === page;
    b.classList.toggle('is-on', on);
    b.setAttribute('aria-selected', String(on));
  }
}

/**
 * Redraw, holding the chart grid where it is in the window. The redraw
 * empties and refills the grid and the panels above it gain or lose rows (a
 * comp tagged, a sale excluded), which would otherwise move the chart out
 * from under the pointer.
 */
function render() {
  const hold = window.scrollY > 0 && $grid.offsetHeight > 0;
  const top = hold ? $grid.getBoundingClientRect().top : 0;
  if (hold) $grid.style.minHeight = `${$grid.offsetHeight}px`;
  try {
    drawAll();
  } finally {
    if (hold) {
      $grid.style.minHeight = '';
      const drift = $grid.getBoundingClientRect().top - top;
      if (Math.abs(drift) > 1) window.scrollBy(0, drift);
    }
  }
}
function drawAll() {
  syncMode();
  // Counted, not just dropped. A chart that silently sheds half its
  // sales reads as a thin market rather than a cleaned one, and the
  // header has to be able to say which happened.
  syncAnalysisControls();
  let builtSeen = 0;
  const landMode = mode === 'land';
  const cut = { far: 0, noBldg: 0, notLand: 0, built: 0 };
  const near = records.filter((r) => {
    // Far-flung is a statement about the SALE (a scattered portfolio deal
    // whose blended rate is not a local comp), so it applies to both sets.
    if ($dropFarFlung.checked && r.farFlung) { cut.far += 1; return false; }
    if (!landMode) { if (Number(r.pricePerBldgSf) > 0) return true; cut.noBldg += 1; return false; }
    if ($landOnly.checked && !r.isLand) { cut.notLand += 1; return false; }
    if (r.alreadyBuilt) {
      builtSeen += 1;
      if ($dropBuilt.checked) { cut.built += 1; return false; }
    }
    return true;
  });
  const ticked = near.filter((r) => r.selected);
  const rows = page === 'adf' ? near : ticked;
  analysisCache = new Map();
  pageCounts = {
    sent: records.length,
    rows: rows.length,
    rowsList: rows,
    steps: [
      { label: 'Far-flung excluded', removed: cut.far },
      { label: 'No building area (Buildings charts)', removed: cut.noBldg },
      { label: 'Not a vacant-land sale (Land sales only)', removed: cut.notLand },
      { label: 'Already built when sold', removed: cut.built },
      { label: 'Unticked in the grid', removed: page === 'cms' ? near.length - ticked.length : 0 },
    ],
  };
  // Running totals for the waterfall's "Sales left" column.
  let left = records.length;
  for (const st of pageCounts.steps) { left -= st.removed; st.value = left; }
  renderPanels();

  $grid.textContent = '';
  if (!received) {
    $sub.textContent = 'Waiting for the Sales Analysis tab…';
    return;
  }
  const noun = landMode ? ($landOnly.checked ? 'land sale' : 'sale') : 'improved sale';
  const builtNoun = `already-built sale${builtSeen === 1 ? '' : 's'}`;
  // Said either way round: excluded is a number the reader needs to
  // judge the sample, and included is a warning that the land rates on
  // screen are partly house prices.
  const builtNote = !landMode || builtSeen === 0 ? ''
    : $dropBuilt.checked ? ` ${builtSeen} ${builtNoun} excluded.`
    : ` ⚠ Includes ${builtSeen} ${builtNoun} — these are house prices, not land prices.`;
  const unticked = near.length - ticked.length;
  const setNote = page === 'adf'
    ? ` ADF: every sale the search returned${unticked ? `, including ${unticked} unticked in the grid` : ''}.`
    : ` CMS: the sales ticked in the grid${unticked ? ` (${unticked} unticked left out)` : ''}.`;
  $sub.textContent = rows.length
    ? `${plural(rows.length, noun)} from the current grid filter.${setNote}${builtNote}`
    : `No ${noun}s in the current grid filter.${builtNote}`;

  if (!rows.length) {
    $grid.appendChild(emptyCard(
      'Nothing to chart',
      !landMode
        ? 'These charts need $/Bldg SF, which needs a building area — from the export’s '
          + 'Living Area or the assessment record. Vacant land has none by design. Widen the '
          + 'grid filter, or switch back to the Land charts.'
        : builtSeen && $dropBuilt.checked
          ? 'Every sale in the current filter was flagged already-built — a finished house sold while the roll still read vacant. Untick "Exclude already-built" to chart them anyway, but read the result as improved sales, not land.'
          : $landOnly.checked
            ? 'No vacant-land sales are in the current filter. Untick "Land sales only" to chart every sale shown in the grid.'
            : 'The grid filter is currently showing no sales.',
    ));
    return;
  }
  renderPage(rows);
}

// --- the Comparables map and its comp table (Manitoba, 2026-10-20) ----------

const COMP_COLORS = { comps: '#c0570b', set1: '#2f6f6a', set2: '#6a3d9a', none: '#8a8a8a' };
const tagListOf = (r) => (tagNumber(tags, 'comps', r.tagKey) ? 'comps'
  : tagNumber(tags, 'set1', r.tagKey) ? 'set1' : tagNumber(tags, 'set2', r.tagKey) ? 'set2' : null);
/** Comps first in comp order, then Land Set 1, Land Set 2, then by date. */
function tagRank(r) {
  for (const [i, list] of TAG_LISTS.entries()) {
    const n = tagNumber(tags, list, r.tagKey);
    if (n) return i * 10000 + n;
  }
  return 1e9;
}
/** The sales the comp map and table show: the ticked ones, tagged only unless scope is All. */
function compRecords(rows) {
  const ticked = rows.filter((r) => r.selected);
  const recs = opts.compScope === 'comps' ? ticked.filter((r) => tagOf(r)) : ticked;
  return recs.slice().sort((a, b) => tagRank(a) - tagRank(b) || (a.date ?? 0) - (b.date ?? 0));
}

function compMap(key, rows) {
  const recs = compRecords(rows).filter(located);
  const m = mapFor(key);
  m.setSubject(subjectPoint());
  m.setHeader(opts.compTableTitle || `Comparable sales – ${mode === 'bldg' ? 'improved' : 'land'}`);
  m.setSurface(null);
  const fc = pointsFc(recs, (r) => COMP_COLORS[tagListOf(r) || 'none']);
  m.setData({ fc, fitKey: fitKeyOf(recs) });
  const present = new Set(recs.map(tagListOf));
  m.setLegend([
    ...TAG_LISTS.filter((l) => present.has(l)).map((l) => ({ color: COMP_COLORS[l], label: TAG_LIST_NAMES[l] })),
    ...(present.has(null) ? [{ color: COMP_COLORS.none, label: 'Ticked, not tagged' }] : []),
  ]);
  const tagged = rows.filter((r) => r.selected && tagOf(r)).length;
  m.setNote(recs.length
    ? `${plural(recs.length, 'sale')} mapped; numbers are the comp numbers (L1-, L2- for the Land Sets).`
    : tagged
      ? 'The tagged sales here have no location on the roll.'
      : 'No comparables tagged yet. Star sales in the grid (★), or use the Tag buttons in Table view; '
        + 'or switch the map to every ticked sale.');
  return m;
}

/** {title, columns, rows, indicators}: the screen table, its copy and the work file read it. */
function compTableModel(rows) {
  const r0 = RATE[mode];
  const an = analysisFor(rows, r0.field);
  const recs = compRecords(rows);
  const rateOf = (r) => (r[r0.field] > 0 ? r[r0.field] : null);
  const adjOf = (r) => (an.adjusted ? an.adjust(r) : null);
  const sizeOf = (r) => (r[r0.sizeField] > 0 ? r[r0.sizeField] : null);
  const cols = [
    { label: '#' }, { label: 'Roll #' }, { label: 'Location' }, { label: 'Date' },
    { label: 'Price', num: true }, { label: mode === 'bldg' ? 'Bldg SF' : 'Lot SF', num: true }, { label: 'Zoning' },
    { label: r0.title, num: true }, ...(an.adjusted ? [{ label: `Adj. ${r0.title}`, num: true }] : []), { label: 'Comments' },
  ];
  const fmtD = (ms) => (Number.isFinite(ms) ? new Date(ms).toLocaleDateString('en-CA', { year: 'numeric', month: 'short', day: 'numeric' }) : '');
  const out = recs.map((r) => [
    tagOf(r), `${r.roll}${r.lots > 1 ? ` +${r.lots - 1}` : ''}`, properCaseAddress(r.address) || '', fmtD(r.date),
    fmtMoney(r.price), sizeOf(r) != null ? n0(sizeOf(r)) : '', r.zoning || '',
    rateOf(r) != null ? fmtMoney(rateOf(r)) : '', ...(an.adjusted ? [adjOf(r) != null ? fmtMoney(adjOf(r)) : ''] : []),
    (opts.compComments || {})[r.tagKey] || '',
  ]);
  const stat = (vals, fmt) => {
    const v = vals.filter((x) => x != null);
    if (!v.length) return null;
    return { Mean: fmt(v.reduce((s, x) => s + x, 0) / v.length), High: fmt(Math.max(...v)), Low: fmt(Math.min(...v)), Median: fmt(median(v)) };
  };
  return {
    title: opts.compTableTitle || 'Comparable Sales',
    columns: cols,
    rows: out,
    recs,
    indicators: [
      [`Value indicators – ${r0.title} (as sold)`, stat(recs.map(rateOf), fmtMoney)],
      ...(an.adjusted ? [[`Value indicators – ${r0.title} (adjusted to ${opts.effDate})`, stat(recs.map(adjOf), fmtMoney)]] : []),
      [`Size (${mode === 'bldg' ? 'building' : 'lot'} SF)`, stat(recs.map(sizeOf), n0)],
    ].filter(([, st]) => st),
    note: an.adjusted ? an.note : '',
  };
}

/** The comp table card beside the Comparables map: editable title and comments, a copy button. */
function compTableCard(rows) {
  const m = compTableModel(rows);
  const wrap = card(m.title);
  wrap.classList.add('comp-table-card');
  const bar = document.createElement('div');
  bar.className = 'comp-table-bar';
  const title = document.createElement('input');
  title.type = 'text';
  title.placeholder = 'Table and map title';
  title.value = opts.compTableTitle;
  title.addEventListener('change', () => { opts.compTableTitle = title.value.trim(); writeOpts(); render(); });
  const scope = document.createElement('select');
  for (const [v, l] of [['comps', 'Tagged comps only'], ['all', 'All ticked sales']]) {
    const o = document.createElement('option');
    o.value = v; o.textContent = l; o.selected = opts.compScope === v;
    scope.appendChild(o);
  }
  scope.addEventListener('change', () => { opts.compScope = scope.value; writeOpts(); render(); });
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.textContent = 'Copy table';
  copy.title = 'Copy the table and its value indicators, tab-separated, to paste into a report';
  copy.addEventListener('click', () => {
    const lines = [m.columns.map((c) => c.label), ...m.rows];
    for (const [head, st] of m.indicators) {
      lines.push([], [head]);
      for (const [k, v] of Object.entries(st)) lines.push([k, v]);
    }
    navigator.clipboard?.writeText(lines.map((l) => l.join('\t')).join('\n')).then(() => {
      copy.textContent = 'Copied';
      setTimeout(() => { copy.textContent = 'Copy table'; }, 1500);
    }).catch(() => {});
  });
  bar.append(title, scope, copy);
  wrap.appendChild(bar);
  if (!m.rows.length) {
    wrap.appendChild(noteEl('No sales to list: tag comparables, or show every ticked sale.'));
    return wrap;
  }
  const scroll = document.createElement('div');
  scroll.className = 'data-table-wrap';
  const table = document.createElement('table');
  table.className = 'data-table';
  const hr = document.createElement('tr');
  for (const c of m.columns) {
    const th = document.createElement('th');
    th.textContent = c.label;
    if (c.num) th.className = 'num';
    hr.appendChild(th);
  }
  table.createTHead().appendChild(hr);
  const body = table.createTBody();
  m.rows.forEach((row, i) => {
    const tr = document.createElement('tr');
    row.forEach((v, j) => {
      const td = document.createElement('td');
      if (m.columns[j].num) td.className = 'num';
      if (m.columns[j].label === 'Comments') {
        const inp = document.createElement('input');
        inp.type = 'text';
        inp.value = v;
        inp.dataset.key = m.recs[i].tagKey || '';
        inp.addEventListener('change', () => {
          const k = inp.dataset.key;
          if (!k) return;
          opts.compComments = { ...opts.compComments };
          if (inp.value.trim()) opts.compComments[k] = inp.value.trim().slice(0, 300);
          else delete opts.compComments[k];
          writeOpts();
        });
        td.appendChild(inp);
      } else td.textContent = v;
      tr.appendChild(td);
    });
    body.appendChild(tr);
  });
  scroll.appendChild(table);
  wrap.appendChild(scroll);
  for (const [head, st] of m.indicators) {
    wrap.appendChild(noteEl(`${head}: ${Object.entries(st).map(([k, v]) => `${k} ${v}`).join(', ')}`));
  }
  if (m.note) wrap.appendChild(noteEl(m.note));
  return wrap;
}

// --- Table view (Manitoba's Table view, with its Tag column) ---------------

function tableViewSection(rows) {
  const sec = document.createElement('section');
  sec.className = 'page-row table-view';
  const h = document.createElement('h2');
  h.className = 'table-view-title';
  h.textContent = `Table view — ${plural(rows.length, 'sale')}`;
  sec.appendChild(h);
  const r0 = RATE[mode];
  const an = analysisFor(rows, r0.field);
  const cols = [
    ['Status', (r) => (!r.selected ? `Unticked${reasonOf(r) ? `: ${reasonOf(r)}` : ''}` : an.isIn(r) ? 'In' : 'Trimmed')],
    ['Sold', (r) => (Number.isFinite(r.date) ? new Date(r.date).toLocaleDateString('en-CA') : '')],
    ['Address', (r) => properCaseAddress(r.address) || ''],
    ['Roll', (r) => r.roll],
    ['Parcels', (r) => String(r.lots)],
    ['Price', (r) => fmtMoney(r.price)],
    ['Lot SF', (r) => (r.landSf > 0 ? n0(r.landSf) : '—')],
    ['$/Lot SF', (r) => (r.pricePerSf > 0 ? fmtMoney(r.pricePerSf) : '—')],
    ['$/Lot', (r) => (r.pricePerLot > 0 ? fmtMoney(r.pricePerLot) : '—')],
    ['Bldg SF', (r) => (r.bldgSf > 0 ? n0(r.bldgSf) : '—')],
    ['$/Bldg SF', (r) => (r.pricePerBldgSf > 0 ? fmtMoney(r.pricePerBldgSf) : '—')],
    ...(an.adjusted ? [[`Adj. ${r0.title}`, (r) => { const v = an.adjust(r); return v > 0 ? fmtMoney(v) : '—'; }]] : []),
    ['Year built', (r) => (r.yearBuilt ? String(r.yearBuilt) : '—')],
    ['Zoning', (r) => r.zoning || '—'],
    ['Use', (r) => r.useCode || '—'],
    ['Dist. km', (r) => (Number.isFinite(r.dist) ? r.dist.toFixed(2) : '—')],
    ['Sale/Asmt', (r) => (r.saleToAsmt > 0 ? r.saleToAsmt.toFixed(2) : '—')],
  ];
  const wrap = document.createElement('div');
  wrap.className = 'data-table-wrap';
  const table = document.createElement('table');
  table.className = 'data-table';
  const hr = document.createElement('tr');
  for (const label of ['Tag', ...cols.map(([l]) => l)]) {
    const th = document.createElement('th');
    th.textContent = label;
    hr.appendChild(th);
  }
  table.createTHead().appendChild(hr);
  const body = table.createTBody();
  // Every cell goes in through textContent: addresses come from the CSV.
  for (const rec of rows.slice().sort((a, b) => tagRank(a) - tagRank(b) || (a.date ?? 0) - (b.date ?? 0))) {
    const tr = document.createElement('tr');
    if (!rec.selected) tr.className = 'is-excluded';
    else if (!an.isIn(rec)) tr.className = 'is-trimmed';
    const tagTd = document.createElement('td');
    tagTd.className = 'tag-cell';
    for (const [list, short] of [['comps', 'C'], ['set1', 'L1'], ['set2', 'L2']]) {
      const n = tagNumber(tags, list, rec.tagKey);
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `tag-btn${n ? ' is-on' : ''}`;
      b.textContent = n ? `${short}${list === 'comps' ? '#' : '-'}${n}` : short;
      b.title = n ? `Remove from ${TAG_LIST_NAMES[list]}` : `Add to ${TAG_LIST_NAMES[list]}`;
      b.disabled = !rec.tagKey;
      b.addEventListener('click', () => toggleSaleTag(rec, list));
      tagTd.appendChild(b);
    }
    tr.appendChild(tagTd);
    for (const [, get] of cols) {
      const td = document.createElement('td');
      td.textContent = get(rec) ?? '';
      tr.appendChild(td);
    }
    body.appendChild(tr);
  }
  wrap.appendChild(table);
  sec.appendChild(wrap);
  return sec;
}

// --- the panels: Comparables, Excluded records, Filter waterfall -----------

const $panels = document.getElementById('charts-panels');
function panel(id, summaryText) {
  let det = document.getElementById(id);
  if (!det) {
    det = document.createElement('details');
    det.id = id;
    det.className = 'charts-panel';
    det.appendChild(document.createElement('summary'));
    const body = document.createElement('div');
    body.className = 'charts-panel-body';
    det.appendChild(body);
    $panels?.appendChild(det);
  }
  det.querySelector('summary').textContent = summaryText;
  return det.querySelector('.charts-panel-body');
}
const smallBtn = (label, title, run, disabled = false) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  b.title = title;
  b.disabled = disabled;
  b.addEventListener('click', run);
  return b;
};

/** Each tag list in order, with its sale, and buttons to reorder or remove.
 *  A tag whose sale is not in the current data stays listed, greyed: a
 *  filter change must not quietly lose a comparable. */
function renderCompsPanel() {
  const total = TAG_LISTS.reduce((n, l) => n + tags[l].length, 0);
  const body = panel('comps-panel', total
    ? `Comparables — ${plural(tags.comps.length, 'comp')}${tags.set1.length ? `, Land Set 1: ${tags.set1.length}` : ''}${tags.set2.length ? `, Land Set 2: ${tags.set2.length}` : ''}`
    : 'Comparables — none tagged');
  body.textContent = '';
  body.appendChild(noteEl('Star a sale in the grid, or shift-click its dot on a chart, to make it the next comp; right-click a star (or use the Tag column in Table view) for the Land Sets. The numbers show on every chart, map and PNG and in the work file.'));
  const byKey = new Map(records.map((r) => [r.tagKey, r]));
  for (const list of TAG_LISTS) {
    if (!tags[list].length) continue;
    const h = document.createElement('h3');
    h.textContent = TAG_LIST_NAMES[list];
    body.appendChild(h);
    const table = document.createElement('table');
    table.className = 'data-table comps-table';
    tags[list].forEach((key, i) => {
      const rec = byKey.get(key);
      const info = tags.info[key] || {};
      const tr = document.createElement('tr');
      const cell = (txt, cls = '') => { const td = document.createElement('td'); if (cls) td.className = cls; td.textContent = txt ?? ''; tr.appendChild(td); return td; };
      cell(list === 'comps' ? `#${i + 1}` : `${list === 'set1' ? 'L1' : 'L2'}-${i + 1}`, 'tag');
      cell(rec ? (Number.isFinite(rec.date) ? new Date(rec.date).toLocaleDateString('en-CA') : '') : info.date);
      cell(rec ? (properCaseAddress(rec.address) || rec.roll) : (properCaseAddress(info.address) || tagRollText(tags, key) || key));
      if (rec) {
        cell(fmtMoney(rec.price), 'num');
        cell(rec.selected ? '' : 'unticked', 'gone');
      } else cell('not in the current data', 'gone').colSpan = 2;
      const act = document.createElement('td');
      act.className = 'tag-cell';
      act.append(
        smallBtn('↑', 'Move up', () => saveTags(moveTag(tags, list, key, -1)), i === 0),
        smallBtn('↓', 'Move down', () => saveTags(moveTag(tags, list, key, 1)), i === tags[list].length - 1),
        smallBtn('×', 'Remove this tag', () => saveTags(removeTag(tags, list, key))),
      );
      tr.appendChild(act);
      table.appendChild(tr);
    });
    body.appendChild(table);
  }
  if (total) {
    body.appendChild(smallBtn('Clear all tags', 'Remove every comp and Land Set tag', () => {
      if (window.confirm('Remove every comparable and Land Set tag?')) saveTags(clearTags(tags));
    }));
  }
}

/** Every unticked sale with a reason box (suggestions or free text). Saves on
 *  change without redrawing, so a republish never interrupts typing. */
function renderExclPanel() {
  const det = document.getElementById('excl-panel');
  const active = document.activeElement;
  if (det && active && det.contains(active) && active.dataset.key) return;
  const excluded = records.filter((r) => !r.selected).sort((a, b) => (a.date ?? 0) - (b.date ?? 0));
  const withReason = excluded.filter((r) => reasonOf(r)).length;
  const body = panel('excl-panel', excluded.length
    ? `Excluded records — ${plural(excluded.length, 'unticked sale')}, ${withReason} with a reason`
    : 'Excluded records — none');
  body.textContent = '';
  if (!excluded.length) {
    body.appendChild(noteEl('Sales unticked in the grid, or clicked on a chart, are listed here with the reason they are out.'));
    return;
  }
  const listId = 'excl-reason-list';
  if (!document.getElementById(listId)) {
    const dl = document.createElement('datalist');
    dl.id = listId;
    for (const r of EXCLUSION_REASONS) { const o = document.createElement('option'); o.value = r; dl.appendChild(o); }
    document.body.appendChild(dl);
  }
  const table = document.createElement('table');
  table.className = 'data-table';
  for (const r of excluded) {
    const tr = document.createElement('tr');
    for (const v of [Number.isFinite(r.date) ? new Date(r.date).toLocaleDateString('en-CA') : '', properCaseAddress(r.address) || r.roll, fmtMoney(r.price)]) {
      const td = document.createElement('td');
      td.textContent = v;
      tr.appendChild(td);
    }
    const td = document.createElement('td');
    const input = document.createElement('input');
    input.type = 'text';
    input.maxLength = 200;
    input.placeholder = 'Reason (optional)';
    input.setAttribute('list', listId);
    input.value = reasonOf(r);
    input.dataset.key = r.tagKey || '';
    input.disabled = !r.tagKey;
    const key = r.tagKey;
    input.addEventListener('change', () => { setReason(key, input.value); });
    td.appendChild(input);
    tr.appendChild(td);
    const backTd = document.createElement('td');
    backTd.appendChild(smallBtn('Include again', 'Tick this sale in the grid again', () => setSalesExcluded([r], false),
      !r.selKeys?.length || $freeze.checked));
    tr.appendChild(backTd);
    table.appendChild(tr);
  }
  body.appendChild(table);
}

/**
 * The filter waterfall: the main window's filters (in sales, in the order
 * they ran), then this page's own options, the grid's unticked rows and the
 * trim. Counts are SALES, as every chart point is one.
 */
let pageCounts = null;
function waterfallRows() {
  const out = [];
  if (waterfall && Number.isFinite(waterfall.loaded)) {
    out.push({ label: 'Sales loaded', value: waterfall.loaded, kind: 'total' });
    for (const s of waterfall.steps || []) out.push({ label: s.label, removed: s.removed, value: s.remaining });
  }
  if (!pageCounts) return out;
  const c = pageCounts;
  out.push({ label: 'Sales on the grid with a price (sent to the charts)', value: c.sent, kind: 'total' });
  for (const st of c.steps) if (st.removed) out.push(st);
  out.push({ label: page === 'adf' ? 'ADF Overview set' : 'CMS set (ticked)', value: c.rows, kind: 'total' });
  if (trimOn()) {
    const an = analysisFor(c.rowsList, RATE[mode].field);
    out.push(an.applied
      ? { label: `${RATE[mode].title}: trimmed to the ${trimWords()}`, removed: an.trim.removed, value: an.fitted.length,
        note: `band ${fmtMoney(an.trim.qLo)} – ${fmtMoney(an.trim.qHi)}, of ${an.trim.n} with a ${RATE[mode].title}` }
      : { label: `${RATE[mode].title}: trim not applied (fewer than ${TRIM_MIN_SALES} sales)`, value: c.rows });
  }
  return out;
}
function renderWaterfallPanel() {
  const rows = waterfallRows();
  const first = rows[0]?.value;
  const last = rows[rows.length - 1]?.value;
  const body = panel('waterfall-panel', rows.length && received ? `Filter waterfall — ${Number(first ?? 0).toLocaleString('en-CA')} loaded → ${Number(last ?? 0).toLocaleString('en-CA')} charted` : 'Filter waterfall');
  body.textContent = '';
  if (!rows.length || !received) { body.appendChild(noteEl('Load sales in Sales Analysis to see which filter removed which sales.')); return; }
  const table = document.createElement('table');
  table.className = 'data-table waterfall-table';
  const hr = document.createElement('tr');
  for (const l of ['Step', 'Removed', 'Sales left', '']) { const th = document.createElement('th'); th.textContent = l; hr.appendChild(th); }
  table.createTHead().appendChild(hr);
  const tb = table.createTBody();
  for (const r of rows) {
    const tr = document.createElement('tr');
    if (r.kind === 'total') tr.className = 'is-total';
    for (const [v, cls] of [[r.label, ''], [r.removed != null ? `−${r.removed.toLocaleString('en-CA')}` : '', 'num'], [Number.isFinite(r.value) ? r.value.toLocaleString('en-CA') : '', 'num'], [r.note || '', 'note']]) {
      const td = document.createElement('td');
      if (cls) td.className = cls;
      td.textContent = v;
      tr.appendChild(td);
    }
    tb.appendChild(tr);
  }
  body.appendChild(table);
}

function renderPanels() {
  renderCompsPanel();
  renderExclPanel();
  renderWaterfallPanel();
}

// --- the work file (Manitoba's charts Phase 1) ------------------------------

const WORKFILE_KEY = 'wps_charts_workfile_v1';
function readWorkfileStore() {
  try { const v = JSON.parse(localStorage.getItem(WORKFILE_KEY) || '{}'); return v && typeof v === 'object' ? v : {}; } catch { return {}; }
}
function writeWorkfileStore(patch) {
  try { localStorage.setItem(WORKFILE_KEY, JSON.stringify({ ...readWorkfileStore(), ...patch })); } catch { /* private mode */ }
}

/**
 * Everything the work file can hold for the page and set on screen: the maps
 * now showing, the comp table, and every chart card of every chart tab.
 * WINNIPEG DIFFERENCE: Manitoba paints every map tab off screen to offer all
 * of them; here only the maps on screen are offered (pick another map tab to
 * include its maps), since a WebGL map must be drawn to be captured.
 */
function workItems() {
  const items = [];
  for (const m of shownMaps) {
    if (m.figure.classList.contains('comp-table-card')) continue;
    const title = m.figure.querySelector('h2')?.textContent || 'Map';
    items.push({ key: `map:${title}`, tabLabel: 'Maps', title, kind: 'map', card: m.figure, empty: false });
  }
  if (page === 'cms' && pageCounts?.rowsList) {
    const model = compTableModel(pageCounts.rowsList);
    items.push({ key: 'comp-table', tabLabel: 'Comparables', title: model.title, kind: 'table', model, empty: !model.rows.length });
  }
  if (pageCounts?.rowsList?.length) {
    for (const [tab, c] of chartsFor(pageCounts.rowsList)) {
      const title = c.querySelector('h2')?.textContent || 'Chart';
      if (c.tableModel) {
        items.push({ key: `chart:${tab}:${title}`, tabLabel: tab, title, kind: 'table', model: c.tableModel, empty: false });
        continue;
      }
      items.push({ key: `chart:${tab}:${title}`, tabLabel: tab, title, kind: 'chart', card: c, empty: c.classList.contains('is-empty') });
    }
  }
  return items;
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result);
    fr.onerror = () => reject(fr.error);
    fr.readAsDataURL(blob);
  });
}

const isoDay = (ms) => (Number.isFinite(ms) ? new Date(ms).toLocaleDateString('en-CA') : '');
/** The CSV columns every sales list in the zip shares. */
function saleCsv(recs) {
  const an = analysisFor(pageCounts?.rowsList || [], RATE[mode].field);
  const cols = [
    ['Comp #', (r) => tagNumber(tags, 'comps', r.tagKey)],
    ['Tags', (r) => tagDescriptions(tags, r.tagKey).join(' · ')],
    ['Ticked', (r) => (r.selected ? 'Yes' : 'No')],
    ['Exclusion reason', (r) => (r.selected ? '' : reasonOf(r))],
    ['Instrument', (r) => r.instrument],
    ['Roll', (r) => r.roll],
    ['Address', (r) => properCaseAddress(r.address)],
    ['Sale date', (r) => isoDay(r.date)],
    ['Parcels', (r) => r.lots],
    ['Price', (r) => r.price],
    ['Lot SF', (r) => (r.landSf > 0 ? Math.round(r.landSf) : null)],
    ['$/Lot SF', (r) => r.pricePerSf],
    ['$/Lot', (r) => r.pricePerLot],
    ['Bldg SF', (r) => (r.bldgSf > 0 ? Math.round(r.bldgSf) : null)],
    ['$/Bldg SF', (r) => r.pricePerBldgSf],
    [`Adj. ${RATE[mode].title}`, (r) => { const v = an.adjusted ? an.adjust(r) : null; return v > 0 ? Math.round(v * 100) / 100 : null; }],
    ['Year built', (r) => r.yearBuilt],
    ['Zoning', (r) => r.zoning],
    ['Use', (r) => r.useCode],
    ['Distance km', (r) => (Number.isFinite(r.dist) ? Math.round(r.dist * 100) / 100 : null)],
    ['Sale/Asmt', (r) => r.saleToAsmt],
  ];
  return toCsv(cols.map(([l]) => l), recs.map((r) => cols.map(([, get]) => get(r))));
}

function summaryModel(rows) {
  const r0 = RATE[mode];
  const an = analysisFor(rows, r0.field);
  const saleCols = [{ label: 'Sold' }, { label: 'Address / roll' }, { label: 'Price', num: true },
    { label: mode === 'bldg' ? 'Bldg SF' : 'Lot SF', num: true }, { label: r0.title, num: true },
    { label: `Adj. ${r0.title}`, num: true }, { label: 'Zoning' }, { label: 'Dist. km', num: true }];
  const saleRow = (r) => {
    const a = an.adjusted ? an.adjust(r) : null;
    return [isoDay(r.date), properCaseAddress(r.address) || r.roll, fmtMoney(r.price),
      r[r0.sizeField] > 0 ? n0(r[r0.sizeField]) : '—', r[r0.field] > 0 ? fmtMoney(r[r0.field]) : '—',
      a > 0 ? fmtMoney(a) : '—', r.zoning || '—', Number.isFinite(r.dist) ? r.dist.toFixed(2) : '—'];
  };
  const byDate = (a, b) => (a.date ?? 0) - (b.date ?? 0);
  const byKey = new Map(records.map((r) => [r.tagKey, r]));
  const rateRows = [r0.field, 'price', ...(mode === 'land' ? ['pricePerLot'] : [])].map((f) => {
    const a = analysisFor(rows, f);
    const label = { pricePerSf: '$/Lot SF', pricePerBldgSf: '$/Bldg SF', price: 'Total price', pricePerLot: '$/Lot' }[f];
    const vals = a.fitted.map((r) => r[f]).filter((v) => v > 0);
    return [label, String(vals.length), vals.length ? fmtMoney(median(vals)) : '—', a.lt ? logTrendWords(a.lt) : '—'];
  });
  return {
    title: subject?.roll ? `Sales work file — roll ${subject.roll}` : 'Sales work file',
    generated: new Date().toLocaleString('en-CA', { dateStyle: 'medium', timeStyle: 'short' }),
    app: 'Winnipeg Parcel Search',
    build: typeof __APP_COMMIT__ !== 'undefined' ? `build ${__APP_COMMIT__}` : '',
    subject: subject ? [
      ['Roll', subject.roll], ['Address', properCaseAddress(subject.address)],
      ['Lot', subject.landSf ? `${n0(subject.landSf)} sf` : ''], ['Building', subject.bldgSf ? `${n0(subject.bldgSf)} sf` : ''],
      ['Year built', subject.yearBuilt || ''], ['Zoning', subject.zoning || ''],
    ] : null,
    settings: [
      ['Chart set', `${mode === 'bldg' ? 'Buildings' : 'Land'} — ${page === 'adf' ? 'ADF Overview (every sale returned)' : 'CMS (ticked sales)'}`],
      ['Effective date', opts.effDate],
      ['Time adjustment', an.note || 'Off'],
      ['Percentile trim', trimOn() ? trimWords() : 'Off'],
      ['Options', [$landOnly.checked && mode === 'land' ? 'land sales only' : '', $dropBuilt.checked && mode === 'land' ? 'already-built excluded' : '', $dropFarFlung.checked ? 'far-flung excluded' : ''].filter(Boolean).join(', ') || 'none'],
    ],
    rates: { columns: [{ label: 'Measure' }, { label: 'Sales', num: true }, { label: 'Median (as sold)', num: true }, { label: 'Trend' }], rows: rateRows },
    waterfall: {
      columns: [{ label: 'Step' }, { label: 'Removed', num: true }, { label: 'Sales left', num: true }, { label: '' }],
      rows: waterfallRows().map((r) => [r.label, r.removed != null ? `−${r.removed.toLocaleString('en-CA')}` : '', Number.isFinite(r.value) ? r.value.toLocaleString('en-CA') : '', r.note || '']),
    },
    tagged: TAG_LISTS.map((list) => ({
      title: TAG_LIST_NAMES[list],
      columns: [{ label: '#' }, ...saleCols],
      rows: tags[list].map((k, i) => {
        const r = byKey.get(k);
        const n = list === 'comps' ? String(i + 1) : `${list === 'set1' ? 'L1' : 'L2'}-${i + 1}`;
        const info = tags.info[k] || {};
        return r ? [n, ...saleRow(r)] : [n, info.date || '', `${info.address || tagRollText(tags, k) || k} (not in the current data)`, '', '', '', '', '', ''];
      }),
    })).filter((t) => t.rows.length),
    comps: { columns: saleCols, rows: rows.filter((r) => r.selected).sort(byDate).map(saleRow) },
    excluded: { columns: [...saleCols, { label: 'Reason' }], rows: records.filter((r) => !r.selected).sort(byDate).map((r) => [...saleRow(r), reasonOf(r) || '—']) },
  };
}

/**
 * Build and download the zip: summary.html, the sales CSVs, a CSV per table
 * and a PNG per chart or map ticked. Snapshotted up front, so a republish
 * from the main window mid-export cannot mix two sets of sales.
 */
async function buildWorkFile(selected, onStep, { embed = true } = {}) {
  const enc = new TextEncoder();
  const rows = pageCounts?.rowsList || [];
  const items = workItems().filter((it) => !it.empty && selected.has(it.key));
  const all = records.slice().sort((a, b) => (a.date ?? 0) - (b.date ?? 0));
  const byKey = new Map(records.map((r) => [r.tagKey, r]));
  const tagged = tags.comps.map((k) => byKey.get(k)).filter(Boolean);
  const files = [
    { name: 'cms.csv', data: enc.encode(saleCsv(all)) },
    { name: 'comps.csv', data: enc.encode(saleCsv(tags.comps.length ? tagged : all.filter((r) => r.selected))) },
  ];
  const excludedRecs = all.filter((r) => !r.selected);
  if (excludedRecs.length) files.push({ name: 'excluded.csv', data: enc.encode(saleCsv(excludedRecs)) });
  for (const list of ['set1', 'set2']) {
    const recs = tags[list].map((k) => byKey.get(k)).filter(Boolean);
    if (recs.length) files.push({ name: `land-set-${list.slice(-1)}.csv`, data: enc.encode(saleCsv(recs)) });
  }
  const model = summaryModel(rows);
  const figures = [];
  const nImages = items.filter((it) => it.kind !== 'table').length;
  let images = 0;
  for (const [idx, it] of items.entries()) {
    if (it.kind === 'table') {
      const name = `tables/${figureFileName(idx, it.tabLabel, it.title, 'csv')}`;
      files.push({ name, data: enc.encode(toCsv(it.model.columns.map((c) => c.label), it.model.rows)) });
      figures.push({ tabLabel: it.tabLabel, title: it.title, kind: 'table', columns: it.model.columns, rows: it.model.rows, note: it.model.note });
      continue;
    }
    onStep(`Rendering image ${images + 1} of ${nImages}…`);
    const png = await cardPngBlob(it.card);
    if (!png) continue;
    const name = `charts/${figureFileName(idx, it.tabLabel, it.title, 'png')}`;
    files.push({ name, data: new Uint8Array(await png.arrayBuffer()) });
    figures.push({ tabLabel: it.tabLabel, title: it.title, kind: 'image', src: embed ? await blobToDataUrl(png) : name });
    images += 1;
  }
  onStep('Writing the zip…');
  files.unshift({ name: 'summary.html', data: enc.encode(buildSummaryHtml({ ...model, figures, linkedImages: !embed })) });
  const zip = buildStoreZip(files);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(zip);
  a.download = workFileName(subject?.roll, todayIso());
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  return { images, bytes: zip.size };
}

const $workfileOpen = document.getElementById('workfile-open');
const $workfileDialog = document.getElementById('workfile-dialog');
const $workfileList = document.getElementById('workfile-list');
const $workfileGo = document.getElementById('workfile-go');
const $workfileEmbed = document.getElementById('workfile-embed');
const $workfileStatus = document.getElementById('workfile-status');
function renderWorkfileList() {
  const off = new Set(readWorkfileStore().off || []);
  $workfileList.textContent = '';
  let lastTab = null;
  for (const it of workItems()) {
    if (it.tabLabel !== lastTab) {
      const h = document.createElement('p');
      h.className = 'workfile-tab';
      h.textContent = it.tabLabel;
      $workfileList.appendChild(h);
      lastTab = it.tabLabel;
    }
    const label = document.createElement('label');
    label.className = 'workfile-item';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.dataset.key = it.key;
    box.checked = !it.empty && !off.has(it.key);
    box.disabled = it.empty;
    box.addEventListener('change', () => {
      const now = new Set(readWorkfileStore().off || []);
      if (box.checked) now.delete(it.key); else now.add(it.key);
      writeWorkfileStore({ off: [...now] });
    });
    label.append(box, document.createTextNode(` ${it.title}${it.empty ? ' (nothing to draw)' : ''}`));
    $workfileList.appendChild(label);
  }
}
$workfileOpen.addEventListener('click', () => {
  if (!received || !pageCounts?.rowsList?.length) { window.alert('Nothing to put in a work file yet: load sales in Sales Analysis first.'); return; }
  $workfileEmbed.checked = readWorkfileStore().embed !== false;
  $workfileStatus.textContent = '';
  renderWorkfileList();
  $workfileDialog.showModal();
});
$workfileEmbed.addEventListener('change', () => writeWorkfileStore({ embed: $workfileEmbed.checked }));
$workfileGo.addEventListener('click', async () => {
  const selected = new Set([...$workfileList.querySelectorAll('input[data-key]:checked')].map((b) => b.dataset.key));
  $workfileGo.disabled = true;
  try {
    const out = await buildWorkFile(selected, (t) => { $workfileStatus.textContent = t; }, { embed: $workfileEmbed.checked });
    $workfileStatus.textContent = `Saved: ${plural(out.images, 'image')}, ${(out.bytes / 1048576).toFixed(1)} MB.`;
  } catch (err) {
    console.warn('Work file failed', err);
    $workfileStatus.textContent = `The work file failed: ${err?.message || err}`;
  } finally {
    $workfileGo.disabled = false;
  }
});
document.getElementById('workfile-close')?.addEventListener('click', () => $workfileDialog.close());

// --- the analysis controls ---------------------------------------------------

const $effDate = document.getElementById('eff-date');
const $adjOn = document.getElementById('adj-on');
const $adjBasis = document.getElementById('adj-basis');
const $adjRate = document.getElementById('adj-rate');
const $trimOn = document.getElementById('trim-on');
const $trimLo = document.getElementById('trim-lo');
const $trimHi = document.getElementById('trim-hi');
const $showTable = document.getElementById('show-table');
function syncAnalysisControls() {
  $effDate.value = opts.effDate;
  $adjOn.checked = opts.adjusted;
  $adjBasis.value = opts.adjBasis;
  $adjRate.value = String(opts.adjRate);
  $adjRate.hidden = opts.adjBasis !== 'stated';
  document.getElementById('adj-rate-unit').hidden = opts.adjBasis !== 'stated';
  $trimOn.checked = opts.trim;
  $trimLo.value = String(opts.trimLo);
  $trimHi.value = String(opts.trimHi);
  $showTable.checked = opts.showTable;
  document.getElementById('trim-wrap').title = page === 'cms'
    ? 'Trim each measure to this percentile band and refit the trend on what is left (the land template\'s CMS2). Trimmed sales are drawn hollow.'
    : 'The trim applies to the CMS page only: the ADF Overview shows every sale.';
}
$effDate.addEventListener('change', () => {
  const ok = /^\d{4}-\d{2}-\d{2}$/.test($effDate.value);
  opts.effDate = ok ? $effDate.value : todayIso();
  opts.effDatePinned = ok && $effDate.value !== todayIso();
  writeOpts(); render();
});
$adjOn.addEventListener('change', () => { opts.adjusted = $adjOn.checked; writeOpts(); render(); });
$adjBasis.addEventListener('change', () => { opts.adjBasis = $adjBasis.value === 'stated' ? 'stated' : 'pct'; writeOpts(); render(); });
$adjRate.addEventListener('change', () => { opts.adjRate = $adjRate.value === '' ? '' : Number($adjRate.value); writeOpts(); render(); });
$trimOn.addEventListener('change', () => { opts.trim = $trimOn.checked; writeOpts(); render(); });
for (const [el, k] of [[$trimLo, 'trimLo'], [$trimHi, 'trimHi']]) {
  el.addEventListener('change', () => { const n = Number(el.value); if (Number.isFinite(n)) opts[k] = n; writeOpts(); render(); });
}
$showTable.addEventListener('change', () => { opts.showTable = $showTable.checked; writeOpts(); render(); });

// The grid changed the tags or reasons: follow it.
window.addEventListener('storage', (e) => {
  if (e.key === COMP_TAGS_KEY) { tags = readTags(); render(); }
  else if (e.key === EXCL_REASONS_KEY) { reasons = readReasons(); renderExclPanel(); }
  else if (e.key === OPTS_KEY) { readOpts(); render(); }
});

// --- live link back to the app ----------------------------------------------
const channel = new BroadcastChannel(CHANNEL);
channel.addEventListener('message', (e) => {
  const msg = e.data;
  if (!msg || msg.type !== 'sales') return;
  if ($freeze.checked && received) {
    $status.textContent = 'Frozen — the grid changed but these charts are held.';
    return;
  }
  // A bare YYYY-MM-DD is a LOCAL day (Date.parse would read it as UTC and
  // put every sale a day early west of Greenwich), the same reading the
  // grid's star and the time adjustment use.
  records = saleRecordsFromRows(msg.rows || [], {
    parseDate: (iso) => {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
      return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime() : Date.parse(iso);
    },
  });
  subject = msg.subject || null;
  waterfall = msg.waterfall || null;
  received = true;
  $status.textContent = '';
  render();
});
// Ask the app to send what it has: this tab may have been opened after
// the grid was already populated, in which case no broadcast is coming.
channel.postMessage({ type: 'request' });

for (const el of [$landOnly, $dropFarFlung, $dropBuilt]) {
  el.addEventListener('change', () => { writeOpts(); render(); });
}
$modeLand.addEventListener('click', () => { mode = 'land'; writeOpts(); render(); });
$modeBldg.addEventListener('click', () => { mode = 'bldg'; writeOpts(); render(); });
for (const b of $pageTabs.querySelectorAll('[data-page]')) {
  b.addEventListener('click', () => { page = b.dataset.page; writeOpts(); render(); });
}
$freeze.addEventListener('change', () => {
  $status.textContent = $freeze.checked
    ? 'Frozen — updates from the Sales Analysis tab are paused.'
    : '';
  if (!$freeze.checked) channel.postMessage({ type: 'request' });
  // The dots' hover text says whether a click will do anything.
  else render();
});
let resizeTimer = null;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { for (const m of maps.values()) m.resize(); }, 150);
});

readOpts();
render();
