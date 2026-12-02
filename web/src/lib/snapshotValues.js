// A Winnipeg roll's total assessed value across the wpg-parcel-history
// snapshots plus today's value, for the preliminary report. Pure; tested in
// test/snapshotValues.test.js.
//
// The snapshots carry one total per roll and no assessment year, so rows are
// labelled by snapshot date. The 2023 snapshot wrote values as text with
// thousands separators and decimals ("22,422,000.00"); later ones as plain
// integers. Assessed values only: the City publishes no tax amounts here.

/** "22,422,000.00" | "20363000" | 21605000 -> number, else null. */
export function parseValue(v) {
  if (v == null || v === '') return null;
  const n = Number(String(v).replace(/[$,\s]/g, ''));
  return Number.isFinite(n) ? n : null;
}

/**
 * rows: [{label, date, total}] oldest first, from snapshot properties keyed
 * by snapshot date plus the current record. Consecutive equal values are
 * kept (they show the value held), each later row gets `pct` vs the prior.
 */
export function snapshotRows(bySnapshot, current) {
  const rows = Object.entries(bySnapshot || {})
    .map(([date, props]) => ({ label: `Snapshot ${date}`, date, total: parseValue(props?.total_assessed_value) }))
    .filter((r) => r.total != null)
    .sort((a, b) => a.date.localeCompare(b.date));
  if (current && parseValue(current.total) != null) {
    rows.push({ label: `Current (${current.year ?? 'today'} roll)`, date: 'current', total: parseValue(current.total) });
  }
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1].total;
    rows[i].pct = a > 0 ? (100 * (rows[i].total - a)) / a : null;
  }
  return rows;
}

/** History shard file name for a neighbourhood (mirrors lib/historicalSlug.js). */
export { historicalSlugify as neighbourhoodSlug } from './historicalSlug.js';

const money = (n) => `$${Math.round(n).toLocaleString('en-CA')}`;

/**
 * The rows as a strip of bars for the parcel card (the Manitoba card's
 * history chart, ported 2026-12-02). One bar per snapshot plus today's,
 * scaled to the largest; each bar's tooltip gives its date and value.
 * Winnipeg's snapshots carry a total only, so the bars are not split into
 * land and buildings the way Manitoba's are. '' with no rows.
 */
export function snapshotBarsSvg(rows, { width = 220, height = 36 } = {}) {
  const list = (rows || []).filter((r) => Number.isFinite(r?.total));
  if (!list.length) return '';
  const pad = 2;
  const w = width - pad * 2;
  const h = height - 8;
  const max = Math.max(...list.map((r) => r.total), 1);
  const step = w / list.length;
  const bw = Math.max(1, Math.min(step * 0.72, 18));
  const bars = list.map((r, i) => {
    const top = 4 + h - (h * r.total) / max;
    const x = pad + i * step + (step - bw) / 2;
    const fill = r.date === 'current' ? '#1f5f8b' : '#9cb7cf';
    const label = String(r.label).replace(/[<>&"]/g, '');
    return `<rect x="${x.toFixed(1)}" y="${top.toFixed(1)}" width="${bw.toFixed(1)}" height="${(4 + h - top).toFixed(1)}" fill="${fill}"><title>${label}: ${money(r.total)}</title></rect>`;
  }).join('');
  return `<svg viewBox="0 0 ${width} ${height}" width="100%" height="${height}" role="img" aria-label="Total assessed value at each snapshot">${bars}</svg>`;
}

/** "$410,000 (2023-06-01) to $455,000 today, +11.0%". '' under two rows. */
export function snapshotSummary(rows) {
  const list = (rows || []).filter((r) => Number.isFinite(r?.total));
  if (list.length < 2) return '';
  const first = list[0];
  const last = list[list.length - 1];
  const pct = first.total > 0 ? (100 * (last.total - first.total)) / first.total : null;
  const end = last.date === 'current' ? 'today' : `(${last.date})`;
  return `${money(first.total)} (${first.date}) to ${money(last.total)} ${end}`
    + (pct == null ? '' : `, ${pct > 0 ? '+' : ''}${pct.toFixed(1)}%`);
}
