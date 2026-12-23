/**
 * Traffic "Change over time": each street on the newest City Traffic Flow
 * Map, classed as increasing, declining or stable since about 2010.
 *
 * Deliberately slow to call a change (Jason, 2026-12-23: "would rather show
 * stable than definitive increases or declines if changes are small", and no
 * trend resting on one very high or very low count). The counts are noisy:
 * between the 2022 and 2023 maps half the streets moved more than 11%.
 *
 * Each period's MIDDLE value (median) is used, so one extreme count does not
 * set it. A street is called up or down only when:
 *   1. the two middle values differ by at least MIN_PCT percent;
 *   2. and by at least MIN_VEHICLES a day (20% of a quiet street is a
 *      handful of cars);
 *   3. and both still hold after leaving out any one count;
 *   4. and, where the early period is a single count, a different 2018 or
 *      2019 count is within MIN_PCT of it.
 * Anything else is stable. The City often reprints a figure on the next map,
 * so a run of identical figures counts once.
 *
 * Tested 2026-12-23 by halving, then raising by 60%, each count on each
 * street in turn: a stable street turned into a false trend 5% of the time,
 * against 21% for the first version, which compared averages.
 *
 * Only figures the City printed are used, never those estimated from line
 * width. A street without an early figure or without two recent ones is
 * "not enough counts", not stable.
 */
import { TRAFFIC_FLOW_YEAR, bearingNear, flowHistory } from './trafficFlowMap.js';

export const EARLY_YEARS = [2008, 2009, 2012, 2015];
export const RECENT_YEARS = [2022, 2023, 2024];
const MIN_RECENT = 2;
/** Used only to back up an early period that is a single count. */
const BACKUP_YEARS = [2018, 2019];
export const MIN_PCT = 20;
export const MIN_VEHICLES = 1500;

/** Draw order: later entries paint over earlier ones. */
export const CHANGE_CLASSES = [
  { key: 'none', color: '#d1d5db', label: 'Not enough counts' },
  { key: 'stable', color: '#7c8594', label: 'Stable, or no clear change' },
  { key: 'down', color: '#c2410c', label: 'Clear decline' },
  { key: 'up', color: '#1d4ed8', label: 'Clear increase' },
];
const classOf = (key) => CHANGE_CLASSES.find((c) => c.key === key);

function median(values) {
  const a = [...values].sort((x, y) => x - y);
  const mid = a.length >> 1;
  return a.length % 2 ? a[mid] : (a[mid - 1] + a[mid]) / 2;
}

function direction(early, recent) {
  const a = median(early);
  const b = median(recent);
  if (Math.abs(b / a - 1) * 100 < MIN_PCT || Math.abs(b - a) < MIN_VEHICLES) return 'stable';
  return b > a ? 'up' : 'down';
}

/** The list with each entry left out in turn (nothing to leave out of one). */
const leaveOneOut = (a) => (a.length > 1 ? a.map((_, i) => a.filter((__, j) => j !== i)) : []);

/**
 * Rows [{year, volume, exact}] -> {key, early, recent, pct, oneEarly}.
 * early / recent are the middle values (null when missing); oneEarly says the
 * early period is a single count, reprinted or alone.
 */
export function classifyChange(rows) {
  const printed = (years) => (rows || []).filter((r) => years.includes(r.year) && r.exact && r.volume > 0);
  const distinct = (list) => list.filter((r, i) => i === 0 || r.volume !== list[i - 1].volume).map((r) => r.volume);
  const recentRows = printed(RECENT_YEARS);
  const a = distinct(printed(EARLY_YEARS));
  const b = distinct(recentRows);
  const early = a.length ? median(a) : null;
  const recent = b.length ? median(b) : null;
  const oneEarly = a.length === 1;
  if (!a.length || recentRows.length < MIN_RECENT) return { key: 'none', early, recent, pct: null, oneEarly };
  let key = direction(a, b);
  if (leaveOneOut(a).some((x) => direction(x, b) !== key) || leaveOneOut(b).some((x) => direction(a, x) !== key)) {
    key = 'stable';
  }
  // Nothing can be left out of a single early count, so it needs a second,
  // different figure near it before it can carry a trend.
  if (oneEarly && !printed(BACKUP_YEARS).some((r) => r.volume !== a[0]
    && Math.abs(r.volume / a[0] - 1) * 100 < MIN_PCT)) key = 'stable';
  return { key, early, recent, pct: (recent / early - 1) * 100, oneEarly };
}

/**
 * True when the newest printed count is far from this street's other years
 * (over 2.2 times apart and 4,000 vehicles). Either traffic really changed
 * or the City's number was read onto the wrong street: on the 2023 and 2024
 * maps King St by City Hall carries Main Street's figure (2026-12-23).
 */
export function newestCountIsOdd(history) {
  const newest = (history || []).find((r) => r.year === TRAFFIC_FLOW_YEAR && r.exact && r.volume > 0);
  const others = (history || []).filter((r) => r.year !== TRAFFIC_FLOW_YEAR && r.volume > 0).map((r) => r.volume);
  if (!newest || others.length < 3) return false;
  const mid = median(others);
  return Math.max(newest.volume / mid, mid / newest.volume) > 2.2 && Math.abs(newest.volume - mid) > 4000;
}

/** Points at a quarter, half and three quarters along a line's longest part. */
export function samplePoints(geometry) {
  const lines = geometry?.type === 'LineString' ? [geometry.coordinates]
    : geometry?.type === 'MultiLineString' ? geometry.coordinates : [];
  let best = null;
  for (const line of lines) {
    const k = Math.cos(((line[0]?.[1] ?? 0) * Math.PI) / 180);
    const cum = [0];
    for (let i = 1; i < line.length; i++) {
      cum.push(cum[i - 1] + Math.hypot((line[i][0] - line[i - 1][0]) * k, line[i][1] - line[i - 1][1]));
    }
    if (!best || cum[cum.length - 1] > best.cum[best.cum.length - 1]) best = { line, cum };
  }
  const total = best?.cum[best.cum.length - 1];
  if (!total) return [];
  return [0.25, 0.5, 0.75].map((share) => {
    const at = share * total;
    const i = Math.max(1, best.cum.findIndex((c) => c >= at));
    const t = (at - best.cum[i - 1]) / (best.cum[i] - best.cum[i - 1] || 1);
    const [p, q] = [best.line[i - 1], best.line[i]];
    return [p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])];
  });
}

/** One history per street: each year's middle value across the sample points. */
export function segmentHistory(byYear, geometry) {
  const runs = samplePoints(geometry).map((p) => flowHistory(byYear, p, bearingNear(geometry, p)));
  if (!runs.length) return [];
  return runs[0].map(({ year }, i) => {
    const hits = runs.map((r) => r[i]).filter((r) => r.volume > 0);
    const printed = hits.filter((r) => r.exact);
    const use = (printed.length ? printed : hits).sort((x, y) => x.volume - y.volume);
    const mid = use[Math.floor((use.length - 1) / 2)];
    return { year, volume: mid ? mid.volume : null, exact: mid ? mid.exact : false };
  });
}

/** Rounded to 5%: the counts do not support anything finer. */
export function roughPct(pct) {
  const r = Math.round(pct / 5) * 5;
  return `${r > 0 ? '+' : ''}${r}%`;
}

/** Every year's flow map -> the lines the traffic layer draws, quietest first. */
export function buildTrafficChange(byYear) {
  for (const y of [...EARLY_YEARS, ...RECENT_YEARS]) {
    if (!byYear?.[y]) throw new Error(`traffic change: the ${y} flow map did not load`);
  }
  const features = byYear[TRAFFIC_FLOW_YEAR].features.map((f) => {
    const history = segmentHistory(byYear, f.geometry);
    const c = classifyChange(history);
    const called = c.key === 'up' || c.key === 'down';
    return {
      type: 'Feature',
      geometry: f.geometry,
      properties: {
        traffic_kind: 'change',
        change_key: c.key,
        line_color: classOf(c.key).color,
        avg_daily_volume: f.properties.avg_daily_volume,
        // Only a called change prints a figure on the map.
        volume_label: called ? roughPct(c.pct) : '',
        early: c.early,
        recent: c.recent,
        one_early: c.oneEarly ? 1 : 0,
        history: JSON.stringify(history),
      },
    };
  });
  const rank = (f) => CHANGE_CLASSES.findIndex((c) => c.key === f.properties.change_key);
  features.sort((a, b) => rank(a) - rank(b));
  return { type: 'FeatureCollection', features };
}

/** Legend rows, most telling first. */
export function changeLegendRows(fc) {
  return [...CHANGE_CLASSES].reverse().map((c) => ({
    ...c, count: (fc?.features || []).filter((f) => f.properties.change_key === c.key).length,
  }));
}

const vehicles = (v) => (Math.round(v / 100) * 100).toLocaleString('en-CA');

/** Popup parts (caller escapes): heading, lines, rows, source. */
export function changePopupParts(p) {
  let history = [];
  try { history = JSON.parse(p?.history || '[]'); } catch { /* popup just lacks the table */ }
  const key = p?.change_key;
  const lines = [];
  if (key !== 'none') {
    lines.push(`Typically ${vehicles(p.early)} a day in ${EARLY_YEARS[0]} to ${EARLY_YEARS[EARLY_YEARS.length - 1]}, `
      + `${vehicles(p.recent)} in ${RECENT_YEARS[0]} to ${RECENT_YEARS[RECENT_YEARS.length - 1]}`);
  }
  if (key === 'up' || key === 'down') {
    const one = Number(p.one_early) === 1;
    lines.push(`About ${roughPct((p.recent / p.early - 1) * 100)}${one ? '' : ', and it holds with any one count left out'}`);
    if (one) lines.push('The City printed one early count here; its 2018 or 2019 count is close to it.');
  }
  if (key === 'stable') lines.push('Any difference is within the normal swing of these counts, or it rests on one count.');
  if (key === 'none') lines.push('The City did not print enough figures here to compare the two periods.');
  return {
    heading: `Traffic: ${(classOf(key)?.label || '').toLowerCase()}`,
    lines,
    rows: history.map((r) => ({
      year: r.year,
      text: r.volume == null ? 'not on the map' : `${r.exact ? '' : '~'}${r.volume.toLocaleString('en-CA')}`,
      current: false,
    })),
    source: `Source: City of Winnipeg Traffic Flow Maps, weekday traffic both ways.${
      history.some((r) => r.volume != null && !r.exact) ? ' ~ = estimated from line width, not used.' : ''}`,
  };
}
