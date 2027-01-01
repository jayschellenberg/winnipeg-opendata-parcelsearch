// Assessment history block for the Winnipeg preliminary report: the roll's
// total assessed value at each wpg-parcel-history snapshot and today, with
// the change between them, then what the record itself changed and any
// proposed value the City had posted. Renders nothing without at least one
// snapshot.

import { snapshotRows, snapshotChanges, proposedValues, classPortions } from '../lib/snapshotValues.js';
import { fetchRollSnapshots } from '../lib/snapshotHistory.js';
import { fmtMoney } from '../lib/reportData.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const pct = (v) => (v == null ? '' : `${v > 0 ? '+' : ''}${v.toFixed(1)}%`);

/** The block's HTML from fetched snapshots, or '' with fewer than two rows. Pure. */
export function assessmentHistoryHtml(found, { current, currentYear } = {}) {
  const rows = snapshotRows(found, { total: current, year: currentYear });
  if (rows.length < 2) return '';
  const table = (head, body) => `<table class="rp-table"><thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table>`;
  const values = table(['', 'Roll year', 'Valued as of', 'Total assessed', 'Change'], rows.map((r) => `<tr><td>${esc(r.date === 'current' ? 'Current' : r.label)}</td><td>${esc(r.date === 'current' ? currentYear : r.year)}</td><td>${esc(r.valued)}</td><td>${fmtMoney(r.total)}</td><td>${pct(r.pct)}</td></tr>`).join(''));

  // Value by class, only where the roll was split between classes at some date.
  const split = Object.entries(found).filter(([, p]) => p?.details).sort(([a], [b]) => a.localeCompare(b))
    .map(([date, p]) => ({ date, portions: classPortions(p.details) }));
  const byClass = split.some((s) => s.portions.length > 1)
    ? `<h3>Assessed value by class</h3>${table(['Snapshot', 'Class', 'Status', 'Value'], split.flatMap((s) => s.portions.map((x, i) => `<tr><td>${i ? '' : esc(s.date)}</td><td>${esc(x.cls)}</td><td>${esc(x.status)}</td><td>${x.value == null ? '' : fmtMoney(x.value)}</td></tr>`)).join(''))}${
      split.some((s) => s.portions.some((x) => x.cls === 'Farm use value'))
        ? '<p class="rp-note">A farm is listed at market value and again at the lower farm-use value, so the lines may not add up to the total.</p>' : ''}`
    : '';

  const hasDetails = split.length > 1;
  const changes = snapshotChanges(found);
  const changed = changes.length
    ? `<h3>Changes in the assessment record</h3>${table(['Between snapshots', 'Item', 'Before', 'After'], changes.map((c) => `<tr><td>${esc(c.from)} and ${esc(c.to)}</td><td>${esc(c.what)}</td><td>${esc(c.before)}</td><td>${esc(c.after)}</td></tr>`).join(''))}<p class="rp-note">The City's record changed between these dates; the event itself may be earlier. Confirm against permits.</p>`
    : hasDetails ? '<p class="rp-note">No change between snapshots in property class, taxable status, year built, living area, dwelling units or building type.</p>' : '';

  const proposed = proposedValues(found).map((p) => `<p class="rp-note">Proposed ${esc(p.year)} assessment, as posted on ${esc(p.date)}: ${fmtMoney(p.total)}${p.valued ? `, valued as of ${esc(p.valued)}` : ''}.</p>`).join('');

  return `
    <h3>Assessed value over time</h3>
    ${values}
    <p class="rp-note">From the semi-annual snapshots of the City's Assessment Parcels kept by this site. Winnipeg reassesses every two years.</p>${proposed}${byClass}${changed}`;
}

export async function renderAssessmentHistory(el, { roll, neighbourhood, current, currentYear, cite }) {
  if (!el || !roll || !neighbourhood) return;
  const found = await fetchRollSnapshots(roll, neighbourhood);
  if (!Object.keys(found).length) return;
  const html = assessmentHistoryHtml(found, { current, currentYear });
  if (!html) return;
  el.innerHTML = html;
  cite?.('Assessment history', `Snapshots of City of Winnipeg Assessment Parcels (wpg-parcel-history): ${Object.keys(found).sort().join(', ')}.`);
}
