// A Winnipeg roll's total assessed value across the wpg-parcel-history
// snapshots plus today's value, for the preliminary report. Pure; tested in
// test/snapshotValues.test.js.
//
// Rows are labelled by snapshot date and carry the roll year and valuation
// date from the details files (r/build_snapshot_details.R, 2027-01-01) where
// those were read. The 2023 snapshot wrote values as text with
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
    .map(([date, props]) => ({
      label: `Snapshot ${date}`,
      date,
      total: parseValue(props?.total_assessed_value),
      year: props?.details?.assessment_year ?? null,
      valued: props?.details?.valuation_date ?? null,
    }))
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
 * The City publishes no land and building split, so the bars are not split
 * the way Manitoba's are. '' with no rows.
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
    const roll = r.date !== 'current' && r.year ? ` (${r.year} roll)` : '';
    const label = `${r.label}${roll}`.replace(/[<>&"]/g, '');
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

const sentence = (s) => { const t = String(s ?? '').trim().toLowerCase(); return t ? t[0].toUpperCase() + t.slice(1) : ''; };

/**
 * The assessed portions worth showing: [{ cls, status, value }]. The City
 * lists some portions at $0 (a class kept open on the roll); those are left
 * out unless every portion is $0.
 */
export function classPortions(details) {
  const all = (details?.classes || []).map(([cls, status, value]) => ({ cls: sentence(cls), status: sentence(status), value: value ?? null }));
  const live = all.filter((p) => p.value > 0);
  return live.length ? live : all;
}

/** "Residential 1, taxable; Other, exempt", in a fixed order so two dates compare. */
export function classText(details) {
  const names = classPortions(details).map((p) => (p.status ? `${p.cls}, ${p.status.toLowerCase()}` : p.cls));
  return [...new Set(names)].sort().join('; ');
}

const CHANGE_FIELDS = [
  ['year_built', 'Year built', (v) => String(v), 'year_built'],
  ['living_area', 'Living area', (v) => `${Number(v).toLocaleString('en-CA')} sf`, 'total_living_area'],
  ['dwelling_units', 'Dwelling units', (v) => String(v), 'dwelling_units'],
  ['building_type', 'Building type', (v) => sentence(v), 'building_type'],
];

/**
 * What the assessment record changed between consecutive snapshots:
 * [{ from, to, what, before, after }], oldest first. "blank" is a field the
 * City had and left empty; a field it did not publish yet (`absent`) is not a
 * change. Snapshots whose details could not be read are stepped over.
 */
export function snapshotChanges(bySnapshot) {
  const list = Object.entries(bySnapshot || {})
    .filter(([, p]) => p?.details)
    .sort(([a], [b]) => a.localeCompare(b));
  const out = [];
  for (let i = 1; i < list.length; i++) {
    const [from, { details: a }] = list[i - 1];
    const [to, { details: b }] = list[i];
    const add = (what, before, after) => {
      if (before !== after) out.push({ from, to, what, before: before || 'blank', after: after || 'blank' });
    };
    add('Class and status', classText(a), classText(b));
    for (const [key, what, show, source] of CHANGE_FIELDS) {
      if (a.absent?.includes(source) || b.absent?.includes(source)) continue;
      add(what, a[key] == null ? '' : show(a[key]), b[key] == null ? '' : show(b[key]));
    }
  }
  return out;
}

/** Proposed totals the City had posted on a snapshot date: [{ date, year, valued, total }]. */
export function proposedValues(bySnapshot) {
  return Object.entries(bySnapshot || {})
    .filter(([, p]) => Number.isFinite(p?.details?.proposed_total) && p.details.proposed_year)
    .map(([date, { details: d }]) => ({ date, year: d.proposed_year, valued: d.proposed_date, total: d.proposed_total }))
    .sort((a, b) => a.date.localeCompare(b.date));
}
