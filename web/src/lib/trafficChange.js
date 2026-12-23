/**
 * Traffic "Change over time": each street on the newest City Traffic Flow
 * Map, classed as increasing, declining or stable since about 2010.
 *
 * Deliberately slow to call a change (Jason, 2026-12-23: "would rather show
 * stable than definitive increases or declines if changes are small"). The
 * counts are noisy: between the 2022 and 2023 maps half the streets moved
 * more than 11% and one in ten more than 37%; between 2023 and 2024 one in
 * ten moved more than 17%. So periods are averaged, and a street is called
 * up or down only when ALL of these hold; anything else is stable:
 *   1. the averages differ by at least MIN_PCT percent;
 *   2. they differ by at least MIN_VEHICLES a day (20% of a quiet street is
 *      a handful of cars);
 *   3. every recent figure is beyond every early figure, so one odd year
 *      cannot make a trend.
 * 2022 is left out of the recent period: traffic was still unsettled.
 *
 * Only figures the City printed are used, never those estimated from line
 * width. A street without an early figure or without both recent ones is
 * "not enough counts", not stable.
 */
import { TRAFFIC_FLOW_YEAR, bearingNear, flowHistory } from './trafficFlowMap.js';

export const EARLY_YEARS = [2008, 2009, 2012];
export const RECENT_YEARS = [2023, 2024];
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

const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;

/** Rows [{year, volume, exact}] -> {key, early, recent, pct}; averages null when missing. */
export function classifyChange(rows) {
  const pick = (years) => (rows || [])
    .filter((r) => years.includes(r.year) && r.exact && r.volume > 0)
    .map((r) => r.volume);
  const a = pick(EARLY_YEARS);
  const b = pick(RECENT_YEARS);
  if (!a.length || b.length < RECENT_YEARS.length) {
    return { key: 'none', early: a.length ? mean(a) : null, recent: b.length ? mean(b) : null, pct: null };
  }
  const early = mean(a);
  const recent = mean(b);
  const pct = (recent / early - 1) * 100;
  const big = Math.abs(pct) >= MIN_PCT && Math.abs(recent - early) >= MIN_VEHICLES;
  let key = 'stable';
  if (big && Math.min(...b) > Math.max(...a)) key = 'up';
  if (big && Math.max(...b) < Math.min(...a)) key = 'down';
  return { key, early, recent, pct };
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
    lines.push(`Average ${vehicles(p.early)} a day in ${EARLY_YEARS[0]} to ${EARLY_YEARS[EARLY_YEARS.length - 1]}, `
      + `${vehicles(p.recent)} in ${RECENT_YEARS.join(' and ')}`);
  }
  if (key === 'up' || key === 'down') lines.push(`About ${roughPct((p.recent / p.early - 1) * 100)}`);
  if (key === 'stable') lines.push('Any difference is within the normal swing of these counts, or the years do not agree.');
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
