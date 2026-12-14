/*
 * The maths behind the land-sales charts.
 *
 * Pure: no DOM, no fetch, no app imports, so it runs under plain node
 * like the rest of lib/. src/charts/ owns the page; lib/chartRender.js
 * owns the pixels; this file owns the numbers.
 *
 * The one modelling decision worth stating up front: a chart point is a
 * SALE, not a grid row. A three-parcel assembly renders as three rows
 * in the table (that is what an appraiser wants to read) but it is one
 * transaction, and letting it contribute three points would triple its
 * weight in every trendline. saleRecordsFromRows collapses by
 * instrument, keeping the group-level figures the grid already stamps.
 *
 * Its one import is lib/compTags.js (pure as well), so a record's comp-tag
 * key is built by the same function the grid's star uses.
 */

import { saleTagKey } from './compTags.js';

/** Vacant-land use codes: the V prefix, plus condo-vacant. Kept in step
 *  with isVacantUseCode in lib/salesFilters.js — duplicated rather than
 *  imported so this module stays dependency-free. */
export function isLandUseCode(code) {
  // Strip the " - NAME" the live roll publishes ("CNVAC - CONDO VACANT")
  // before comparing. The V-prefix half survived that form by accident;
  // the CNVAC equality test did not.
  const c = String(code ?? '').trim().toUpperCase().split(/[\s-]/)[0];
  if (!c) return false;
  return c.startsWith('V') || c === 'CNVAC';
}

/**
 * Collapse joined grid rows to one record per sale.
 *
 * @param {Array} rows        [{ assess: Feature }]
 * @param {object} opts
 * @param {(iso: string) => number|null} opts.parseDate ISO date -> ms
 * @returns {Array<{instrument, date, price, landSf, acres, pricePerSf,
 *   pricePerAcre, pricePerLot, useCode, zoning, lots, isLand, roll, address,
 *   alreadyBuilt}>}
 */
/**
 * A grid row's sale as the comparable-tag input (lib/compTags.js
 * saleTagKey): instrument, rolls, date, address. The grid's star and the
 * charts page both build their key through this one function, so the two
 * can never name a sale differently.
 */
export function saleTagInput(p) {
  // A bare YYYY-MM-DD is read as a LOCAL date: Date.parse takes it as UTC
  // midnight, which in Winnipeg is the evening before, and the remembered
  // date of a tag would then read a day early.
  const raw = String(p?._saleDate ?? '').trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  const ms = iso ? new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])).getTime() : (raw ? Date.parse(raw) : NaN);
  return {
    instrument: p?._saleInstrument ?? '',
    rolls: p?.roll_number ? [String(p.roll_number)] : [],
    dateMs: Number.isFinite(ms) ? ms : null,
    dateText: p?._saleDate ?? '',
    address: p?.full_address || '',
  };
}

export function saleRecordsFromRows(rows, { parseDate } = {}) {
  const byInstrument = new Map();
  for (const row of rows || []) {
    const p = row?.assess?.properties;
    if (!p) continue;
    const key = String(p._saleInstrument ?? '');
    const seen = byInstrument.get(key);
    if (seen) {
      // One point per transaction, but the water facts are every member's:
      // a sale that includes a fronting lot bought water (the Water tab).
      seen.waters.push(String(p.property_influences ?? ''));
      if (p._selKey) seen.selKeys.push(String(p._selKey));
      if (!p._waterLoaded) seen.waterLoaded = false;
      continue;
    }
    const price = Number(p._salePrice);
    if (!Number.isFinite(price) || price <= 0) continue;
    const ms = parseDate ? parseDate(p._saleDate) : Date.parse(p._saleDate);
    byInstrument.set(key, {
      instrument: key,
      // The comparable-tag key (lib/compTags.js), built exactly as the grid's
      // star builds it.
      tagKey: saleTagKey(saleTagInput(p)),
      roll: p.roll_number || '',
      address: p.full_address || '',
      date: Number.isFinite(ms) ? ms : null,
      price,
      landSf: Number(p._pricePerSf) > 0 ? price / Number(p._pricePerSf) : null,
      acres: Number.isFinite(Number(p._saleAcres)) ? Number(p._saleAcres) : null,
      pricePerSf: Number.isFinite(Number(p._pricePerSf)) ? Number(p._pricePerSf) : null,
      pricePerAcre: Number.isFinite(Number(p._pricePerAcre)) ? Number(p._pricePerAcre) : null,
      pricePerLot: Number.isFinite(Number(p._pricePerLot)) ? Number(p._pricePerLot) : null,
      // --- the building side ------------------------------------------
      // Derived the same way landSf is: back out of the RATE rather than
      // re-reading the area, so the x axis and the y axis of the
      // "$/Bldg SF by building size" chart are guaranteed to describe the
      // same denominator. lib/sales.js sums living area across a
      // multi-parcel sale and withholds the rate entirely on a vacant
      // group, so a null here is a sale with no building to rate.
      pricePerBldgSf: Number.isFinite(Number(p._pricePerBldgSf)) ? Number(p._pricePerBldgSf) : null,
      bldgSf: Number(p._pricePerBldgSf) > 0 ? price / Number(p._pricePerBldgSf) : null,
      // Numeric, and the OLDEST year of a multi-section sale — the same
      // figure the grid sorts Year Built by. The display string ("1911,
      // 1913, 1954") cannot go on an axis.
      yearBuilt: (() => {
        for (const raw of [p._saleYearBuiltNumeric, p.year_built]) {
          const n = Number(raw);
          if (Number.isFinite(n) && n >= 1700 && n <= 2200) return n;
        }
        return null;
      })(),
      useCode: p._saleUseCode || p.property_use_code || '',
      zoning: p._saleZoning || p.zoning || '',
      lots: Number(p._saleGroupSize) || 1,
      dist: Number.isFinite(Number(p._dist)) ? Number(p._dist) : null,
      // Ticked in the grid (2026-11-01). The charts' CMS page is the ticked
      // sales, its ADF Overview page every one. A payload from an older tab
      // carries no flag and was only ever the ticked rows.
      selected: p._selected !== false,
      // The grid's row key of every row of this sale (2026-12-14): what a
      // click on the sale's dot sends back to untick or re-tick it.
      selKeys: p._selKey ? [String(p._selKey)] : [],
      lat: Number.isFinite(Number(p._lat)) && p._lat != null ? Number(p._lat) : null,
      lng: Number.isFinite(Number(p._lng)) && p._lng != null ? Number(p._lng) : null,
      // Sale price over the CURRENT roll's total assessment, as a ratio
      // (lib/sales.js stamps it as a percentage).
      saleToAsmt: Number(p._saleToAsmt) > 0 ? Number(p._saleToAsmt) / 100 : null,
      // The member parcels' property_influences (lib/salesWater.js), and
      // whether every member's query asked for the field: absent is
      // "unknown", never "no water" (lib/water.js).
      waters: [String(p.property_influences ?? '')],
      waterLoaded: !!p._waterLoaded,
      // Prefer the grid's permit-corrected category, so the charts and the
      // table cannot disagree about what "land" is. It carries two things
      // the raw code cannot: an already-built sale is no longer Land, and a
      // TEARDOWN — an improved-coded sale that in fact bought a lot — now
      // is. Falls back to the use code for a payload sent by an older tab.
      isLand: p._saleCategory
        ? p._saleCategory === 'Land'
        : isLandUseCode(p._saleUseCode || p.property_use_code || ''),
      farFlung: !!p._farFlung,
      // The permit record contradicts a vacant use code: a new-build
      // permit closed 6+ months before the sale, so a finished house
      // changed hands with the lot. Its rate is a house price wearing a
      // land label — src/charts/main.js drops these by default.
      alreadyBuilt: p._buildVerdict === 'already-built',
    });
  }
  return [...byInstrument.values()];
}

/**
 * Ordinary least squares. Returns null when fewer than two points share
 * no x-variance — a vertical fit is not a trend, it is one date.
 *
 * @returns {{slope: number, intercept: number, r2: number, predict: Function}|null}
 */
export function fitLinear(points) {
  const pts = (points || []).filter(
    (p) => Number.isFinite(p.x) && Number.isFinite(p.y),
  );
  const n = pts.length;
  if (n < 2) return null;
  let sx = 0, sy = 0;
  for (const p of pts) { sx += p.x; sy += p.y; }
  const mx = sx / n;
  const my = sy / n;
  let sxx = 0, sxy = 0;
  for (const p of pts) {
    const dx = p.x - mx;
    sxx += dx * dx;
    sxy += dx * (p.y - my);
  }
  if (sxx === 0) return null;
  const slope = sxy / sxx;
  const intercept = my - slope * mx;
  let ssTot = 0, ssRes = 0;
  for (const p of pts) {
    const yh = slope * p.x + intercept;
    ssTot += (p.y - my) ** 2;
    ssRes += (p.y - yh) ** 2;
  }
  const r2 = ssTot === 0 ? 1 : 1 - ssRes / ssTot;
  return { slope, intercept, r2, n, predict: (x) => slope * x + intercept };
}

/**
 * Nice round axis bounds and tick positions for a value range.
 *
 * Always spans zero-or-min to max with a little headroom, because a
 * land-rate chart whose y-axis starts at $18/sf exaggerates a flat
 * market into a dramatic one.
 */
export function niceScale(min, max, targetTicks = 5) {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return { min: 0, max: 1, ticks: [0, 1] };
  if (min === max) {
    const pad = Math.abs(min) || 1;
    min -= pad / 2;
    max += pad / 2;
  }
  const span = max - min;
  const rawStep = span / Math.max(1, targetTicks);
  const mag = 10 ** Math.floor(Math.log10(rawStep));
  const norm = rawStep / mag;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * mag;
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const ticks = [];
  // Guard the loop against a pathological step; 1e4 is far more ticks
  // than any chart draws and simply stops a hang on absurd input.
  for (let v = lo, i = 0; v <= hi + step / 2 && i < 1e4; v += step, i++) {
    ticks.push(Number(v.toFixed(10)));
  }
  return { min: lo, max: hi, ticks };
}

/** Dot radius that thins out as the set grows, so 400 sales stay
 *  readable without hiding a 12-sale set. */
export function dotRadius(count) {
  if (count <= 20) return 5;
  if (count <= 60) return 4;
  if (count <= 150) return 3.2;
  return 2.6;
}

/**
 * Median — the headline an appraiser trusts over a mean on a small,
 * skewed comp set. Null on an empty list.
 */
export function median(values) {
  const v = (values || []).filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = v.length >> 1;
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

/**
 * Annual rate of change implied by a time fit, as a percentage of the
 * period's median value. Slope alone is $/ms, which means nothing to
 * read; "+4.2%/yr" does. Null when there is no usable fit.
 */
export function annualTrendPct(fit, medianValue) {
  if (!fit || !Number.isFinite(medianValue) || medianValue <= 0) return null;
  const perYear = fit.slope * 365.25 * 24 * 60 * 60 * 1000;
  return (perYear / medianValue) * 100;
}

/** Two-sided 97.5% Student t quantile, for 95% ranges. */
export function t975(df) {
  const T = [12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228,
    2.201, 2.179, 2.16, 2.145, 2.131, 2.12, 2.11, 2.101, 2.093, 2.086,
    2.08, 2.074, 2.069, 2.064, 2.06, 2.056, 2.052, 2.048, 2.045, 2.042];
  if (!(df >= 1)) return NaN;
  return df <= 30 ? T[Math.floor(df) - 1] : 1.96 + 2.4 / df;
}

/**
 * The market trend as a PERCENT per year with its 95% range (2026-11-01),
 * the Manitoba site's logTrend: the slope of log(price) on the sale date.
 * A dollar slope over a skewed set misstates the cheap sales; and a rate
 * printed without its range ("+7.2%/yr, R² 0.00") reads as measured when the
 * sales cannot tell it from zero -- `significant` is false then.
 *
 * @param {Array<{x:number, y:number}>} points  x = sale date (ms), y > 0
 * @returns {{pctPerYear, lo, hi, significant, n, predict}|null}
 */
export function logTrend(points) {
  const pts = (points || []).filter((p) => Number.isFinite(p?.x) && Number(p?.y) > 0);
  const n = pts.length;
  if (n < 3) return null;
  const xs = pts.map((p) => p.x / 86400000);
  const ys = pts.map((p) => Math.log(p.y));
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) { sxx += (xs[i] - mx) ** 2; sxy += (xs[i] - mx) * (ys[i] - my); }
  if (!(sxx > 1e-9 * n)) return null;
  const slope = sxy / sxx;
  const icpt = my - slope * mx;
  let rss = 0;
  for (let i = 0; i < n; i++) rss += (ys[i] - icpt - slope * xs[i]) ** 2;
  const se = Math.sqrt(rss / (n - 2) / sxx);
  const t = t975(n - 2);
  const yr = (b) => Math.exp(b * 365) - 1;
  const lo = yr(slope - t * se);
  const hi = yr(slope + t * se);
  return {
    // perDay: the slope in log units per day, which timeAdjustLog applies.
    perDay: slope,
    pctPerYear: yr(slope), lo, hi, significant: lo > 0 || hi < 0, n,
    predict: (ms) => Math.exp(icpt + slope * (ms / 86400000)),
  };
}

/** "+4.1%/yr (95%: +1.2% to +7.0%)", or "Not measurable" (no rate and no
 *  range: a figure beside "spans zero" still reads as a finding) when the
 *  range spans zero. Same wording as the Manitoba app. */
export function logTrendWords(lt) {
  if (!lt) return 'too few dated sales for a trend';
  const f = (v) => `${v >= 0 ? '+' : '−'}${Math.abs(v * 100).toFixed(1)}%`;
  const range = `(95%: ${f(lt.lo)} to ${f(lt.hi)})`;
  return lt.significant ? `${f(lt.pctPerYear)}/yr ${range}` : 'Not measurable';
}

// --- Time adjustment and percentile trim (ported from the Manitoba app,
// 2026-12-02) ------------------------------------------------------------
//
// Manitoba's versions read `record[metric]` and `record.dateMs`; a Winnipeg
// chart record carries `date`, and the rate fields are named for the city's
// units ($/Lot SF, $/Bldg SF, $/Lot, total price), so these take the value
// and the date directly. The arithmetic is Manitoba's, line for line.

const MS_PER_DAY = 86400000;

/** A value carried from `dateMs` to `effMs` at a log trend's slope (log units per day). */
export function timeAdjustLog(value, dateMs, logPerDay, effMs) {
  if (!(Number(value) > 0)) return null;
  if (!Number.isFinite(dateMs) || !Number.isFinite(effMs) || !Number.isFinite(logPerDay)) return Number(value);
  return Number(value) * Math.exp(logPerDay * ((effMs - dateMs) / MS_PER_DAY));
}

/**
 * A stated annual rate as a share: "5" and "0.05" both mean five percent, the
 * land template's rule. Null for blank, zero or nonsense: no stated rate.
 */
export function normalizeOverrideRate(input) {
  if (input === '' || input == null) return null;
  const n = Number(input);
  if (!Number.isFinite(n) || n === 0) return null;
  return Math.abs(n) > 1 ? n / 100 : n;
}

/**
 * A value carried to `effMs` at a stated percent per year, simple interest
 * as the template's override does (`price * (1 + rate * days/365)`), clamped
 * at zero: a steep fall over a long gap must not show a negative rate.
 */
export function timeAdjustStated(value, dateMs, rate, effMs) {
  if (!(Number(value) > 0)) return null;
  if (!Number.isFinite(dateMs) || !Number.isFinite(effMs) || !Number.isFinite(rate)) return Number(value);
  return Math.max(0, Number(value) * (1 + rate * (((effMs - dateMs) / MS_PER_DAY) / 365)));
}

/**
 * Sample quantile, R's default (type 7), so a trimmed set here and in the
 * land template hold the same sales.
 */
export function quantile7(values, p) {
  const xs = (values || []).map(Number).filter(Number.isFinite).sort((a, b) => a - b);
  if (!xs.length || !Number.isFinite(p)) return null;
  const q = Math.min(1, Math.max(0, p));
  const h = (xs.length - 1) * q;
  const lo = Math.floor(h);
  const hi = Math.ceil(h);
  return xs[lo] + (h - lo) * (xs[hi] - xs[lo]);
}

/** Below this many sales the trim does nothing: the template's `nrow(CMS1) > 5`. */
export const TRIM_MIN_SALES = 6;

/**
 * The template's CMS2: the sales whose NOMINAL `field` sits inside the
 * [loPct, hiPct] percentile band. Trimmed on the value as sold, since the
 * time trend is refitted on what is left. Keyed by instrument.
 *
 * @returns {{applied, keep:Set<string>, qLo, qHi, n, removed}}
 */
export function percentileTrim(records, field, loPct, hiPct) {
  const withValue = (records || []).filter((r) => Number(r?.[field]) > 0);
  const all = new Set(withValue.map((r) => r.instrument));
  const lo = Number(loPct);
  const hi = Number(hiPct);
  const bandOk = Number.isFinite(lo) && Number.isFinite(hi) && lo >= 0 && hi <= 100 && lo < hi;
  if (withValue.length < TRIM_MIN_SALES || !bandOk) {
    return { applied: false, keep: all, qLo: null, qHi: null, n: withValue.length, removed: 0 };
  }
  const vals = withValue.map((r) => Number(r[field]));
  const qLo = quantile7(vals, lo / 100);
  const qHi = quantile7(vals, hi / 100);
  const keep = new Set(withValue
    .filter((r) => { const v = Number(r[field]); return v >= qLo && v <= qHi; })
    .map((r) => r.instrument));
  return { applied: true, keep, qLo, qHi, n: withValue.length, removed: withValue.length - keep.size };
}
