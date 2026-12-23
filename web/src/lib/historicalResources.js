/**
 * Historical Resources overlay (Reference group; Jason, 2026-12-23, for
 * highest and best use): the City's heritage lists as map points.
 *
 * Data: Historical Resources ptpx-kgiu, ~730 rows, two lists in one table
 * (sub_code):
 *   List of Historical Resources  PROTECTED. Per the City's page, listing
 *       protects the resource from demolition, and altering a protected
 *       element needs a heritage permit. (winnipeg.ca/node/36878)
 *   Commemorative List            recognition; the City's page states no
 *       restriction.
 * They are drawn solid against hollow so the two are never confused.
 *
 * NOT in the data: the Nominated List, heritage conservation districts and
 * provincial or federal designations. No dot is not proof of no protection,
 * and the legend says so.
 *
 * About 17 rows have no point (mostly gates and pillars). Several resources
 * can share one point, so the popup takes a list.
 *
 * Pure: no DOM, no network. Tested in test/historicalResources.test.js.
 */

export const HERITAGE_SHOW_OPTIONS = ['both', 'listed'];
export const DEFAULT_HERITAGE_SHOW = 'both';

export const HERITAGE_KINDS = [
  { key: 'listed', label: 'Listed: protected' },
  { key: 'commemorative', label: 'Commemorative: recognition only' },
];

export function cleanHeritageShow(v) {
  const s = String(v ?? '').trim().toLowerCase();
  return HERITAGE_SHOW_OPTIONS.includes(s) ? s : DEFAULT_HERITAGE_SHOW;
}

const text = (v) => {
  const s = String(v ?? '').trim();
  return s && s.toUpperCase() !== 'N/A' ? s : null;
};

function kindOf(subCode) {
  const s = String(subCode || '').trim().toLowerCase();
  if (s === 'list of historical resources') return 'listed';
  if (s === 'commemorative list') return 'commemorative';
  return null;
}

/** The City writes 'https://host/reports\\File.pdf'; make it a real URL. */
export function reportUrl(v) {
  const s = text(v);
  return s ? s.replace(/\\/g, '/') : null;
}

/** 'Grade II' and 'II' both → 'II'; anything else → null. */
export function cleanGrade(v) {
  const m = /^(?:grade\s+)?(I{1,3})$/i.exec(String(v ?? '').trim());
  return m ? m[1].toUpperCase() : null;
}

function pointOf(row) {
  const c = row?.point?.coordinates;
  if (!Array.isArray(c) || c.length < 2) return null;
  const lon = Number(c[0]); const lat = Number(c[1]);
  return Number.isFinite(lon) && Number.isFinite(lat) && lon && lat ? [lon, lat] : null;
}

/** Raw rows -> { features, unplaced }. Rows on neither list are ignored. */
export function heritageFeatures(rows) {
  const features = [];
  let unplaced = 0;
  for (const r of rows || []) {
    const kind = kindOf(r?.sub_code);
    if (!kind) continue;
    const pt = pointOf(r);
    if (!pt) { unplaced++; continue; }
    const number = text(r.street_number);
    const listed = /^\d{4}-\d{2}-\d{2}/.exec(String(r.date_listed || ''));
    features.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: pt },
      properties: {
        kind,
        name: text(r.historical_name),
        address: [number === '0' ? null : number, text(r.street_name)].filter(Boolean).join(' ') || null,
        built: text(r.construction_date),
        dateListed: listed ? listed[0] : null,
        grade: cleanGrade(r.grade),
        protectedElements: [text(r.condition_1), text(r.condition_2)].filter(Boolean).join('\n\n') || null,
        summary: text(r.summary),
        longReport: reportUrl(r.long_report_url),
        shortReport: reportUrl(r.short_report_url),
        summaryReport: reportUrl(r.report_summary),
      },
    });
  }
  return { features, unplaced };
}

export function filterHeritage(features, show) {
  if (cleanHeritageShow(show) === 'both') return [...(features || [])];
  return (features || []).filter((f) => f?.properties?.kind === 'listed');
}

export function heritageCounts(features) {
  const out = { listed: 0, commemorative: 0 };
  for (const f of features || []) if (f?.properties?.kind in out) out[f.properties.kind]++;
  return out;
}

const GRADE_NOTES = {
  I: 'Grade I: whole building, inside and out',
  II: 'Grade II: exterior, structure and listed elements',
  III: 'Grade III: exterior, structure and listed elements',
};

/** Popup parts for one resource (caller escapes). */
export function heritagePopupParts(p) {
  const listed = p?.kind === 'listed';
  const lines = [];
  if (p?.address) lines.push(p.address);
  if (p?.built) lines.push(`Built ${p.built}`);
  if (listed && p?.dateListed) lines.push(`Listed ${p.dateListed}`);
  if (listed && GRADE_NOTES[p?.grade]) lines.push(`${GRADE_NOTES[p.grade]} (assigned under the previous by-law)`);
  if (p?.summary) lines.push(p.summary);
  const links = [];
  if (p?.shortReport) links.push({ label: 'Short report (PDF)', url: p.shortReport });
  if (p?.longReport) links.push({ label: 'Full report (PDF)', url: p.longReport });
  if (p?.summaryReport) links.push({ label: 'Summary (PDF)', url: p.summaryReport });
  return {
    heading: p?.name || 'Historical resource',
    status: listed ? 'List of Historical Resources' : 'Commemorative List',
    effect: listed
      ? 'Protected from demolition; altering a protected element needs a heritage permit.'
      : 'Recognition only: the City states no restriction for this list.',
    lines,
    protectedElements: p?.protectedElements || null,
    links,
  };
}
