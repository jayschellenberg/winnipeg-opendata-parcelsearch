/**
 * Development Permits overlay (New development section; Jason, 2026-12-23,
 * for highest and best use and future supply).
 *
 * Data: Detailed Development Permit Data w842-cdeb, issued since 14 November
 * 2022. A development permit approves the USE or the siting under the zoning
 * by-law. It normally comes before the building permit, so this is an earlier
 * and softer signal than Redevelopment Permits: approved, not under way. One
 * project can appear in both layers, so their counts must not be added.
 *
 * Left out: mobile signs, home occupations, accessory structures (sheds,
 * garages, decks).
 *
 * KIND, first match wins
 *   use     the City's subcategory (or work type) is change of use
 *   multi   multi-family sub-type, or three or more units created (25
 *           Station Place, 156 units, is filed as Non Residential)
 *   home    single / two-family sub-type
 *   other   no subcategory from the City: could be anything
 *   nonres  the rest: new non-residential buildings and additions
 *
 * New and additions are one City category; it does not separate them for
 * most rows (work_type is just 'Permit'), so neither does this layer.
 *
 * Pure: no DOM, no network. Tested in test/developmentPermits.test.js.
 */

import { redevCutoff } from './redevelopmentPermits.js';

/** First issue date in the City's table. */
export const DEV_PERMITS_SINCE = '2022-11-14';

export const DEV_PERMIT_KINDS = [
  { key: 'use', color: '#0891b2', label: 'Change of use' },
  { key: 'multi', color: '#4338ca', label: 'Multi-family' },
  { key: 'nonres', color: '#facc15', label: 'Non-residential, new / addition' },
  { key: 'home', color: '#65a30d', label: 'House / duplex, new / addition' },
  { key: 'other', color: '#6b7280', label: 'Type not given' },
];

/** 'no-homes' drops houses and duplexes, their changes of use included. */
export const DEV_PERMIT_SHOW_OPTIONS = ['all', 'no-homes', 'use', 'multi', 'nonres'];
export const DEFAULT_DEV_PERMIT_SHOW = 'all';

const MULTI_MIN_UNITS = 3;

export function cleanDevPermitShow(v) {
  const s = String(v ?? '').trim().toLowerCase();
  return DEV_PERMIT_SHOW_OPTIONS.includes(s) ? s : DEFAULT_DEV_PERMIT_SHOW;
}

const upper = (v) => String(v ?? '').trim().toUpperCase();
const count = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};
const isoDay = (v) => /^\d{4}-\d{2}-\d{2}/.exec(String(v || ''))?.[0] ?? null;

/** Single / two-family by sub-type, and not a multi-unit project. */
function isHome(row) {
  return /SINGLE FAMILY|1-2 FAMILY/.test(upper(row?.sub_type)) && count(row?.dwelling_units_created) < MULTI_MIN_UNITS;
}

export function devPermitKind(row) {
  const sub = upper(row?.subcategory);
  if (sub === 'CHANGE OF USE' || upper(row?.work_type) === 'CHANGE OF USE') return 'use';
  if (/MULTI FAMILY/.test(upper(row?.sub_type)) || count(row?.dwelling_units_created) >= MULTI_MIN_UNITS) return 'multi';
  if (isHome(row)) return 'home';
  return sub ? 'nonres' : 'other';
}

/** Raw rows -> { features, unplaced }; one per permit number. */
export function devPermitFeatures(rows) {
  const features = [];
  const seen = new Set();
  let unplaced = 0;
  for (const r of rows || []) {
    if (upper(r?.permit_type) !== 'DEVELOPMENT PERMITS') continue;
    if (upper(r.subcategory) === 'ACCESSORY STRUCTURE') continue;
    const permitNumber = r.permit_number ? String(r.permit_number) : null;
    if (permitNumber && seen.has(permitNumber)) continue;
    if (permitNumber) seen.add(permitNumber);
    const date = isoDay(r.issue_date);
    const lon = Number(r.point?.coordinates?.[0]);
    const lat = Number(r.point?.coordinates?.[1]);
    if (!date || !lon || !lat) { unplaced++; continue; }
    const unit = r.unit_number ? `${r.unit_type || 'Unit'} ${r.unit_number}` : null;
    const street = [r.street_number, r.street_name, r.street_type, r.street_direction]
      .filter((x) => x != null && String(x).trim()).join(' ');
    features.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [lon, lat] },
      properties: {
        kind: devPermitKind(r),
        home: isHome(r) ? 1 : 0,
        date,
        applied: isoDay(r.application_received_date),
        permitNumber,
        subType: r.sub_type || null,
        // 'Permit' is the City's filler for most rows and says nothing.
        workType: r.work_type && upper(r.work_type) !== 'PERMIT' ? r.work_type : null,
        address: [street, unit].filter(Boolean).join(', ') || null,
        neighbourhood: r.neighbourhood_name ? String(r.neighbourhood_name).trim() : null,
        unitsCreated: count(r.dwelling_units_created),
        unitsLost: count(r.dwelling_units_lost),
      },
    });
  }
  return { features, unplaced };
}

/** Cut to the section's Within period and the Show choice. */
export function filterDevPermits(features, years, show, today = new Date()) {
  const cut = redevCutoff(years, today);
  const s = cleanDevPermitShow(show);
  return (features || []).filter((f) => {
    const p = f?.properties;
    if (!p?.date || p.date < cut) return false;
    if (s === 'all') return true;
    if (s === 'no-homes') return !p.home;
    return p.kind === s;
  });
}

/** { use: {n, units}, ... } for the legend. */
export function devPermitCounts(features) {
  const out = Object.fromEntries(DEV_PERMIT_KINDS.map((k) => [k.key, { n: 0, units: 0 }]));
  for (const f of features || []) {
    const c = out[f?.properties?.kind];
    if (!c) continue;
    c.n++;
    c.units += Number(f.properties.unitsCreated) || 0;
  }
  return out;
}

/** MapLibre 'match' colouring by kind. */
export function devPermitColorExpression() {
  return ['match', ['get', 'kind'], ...DEV_PERMIT_KINDS.flatMap((k) => [k.key, k.color]), '#6b7280'];
}

/** Popup parts for one permit (caller escapes). */
export function devPermitPopupParts(p) {
  const lines = [];
  if (p?.address) lines.push(p.address);
  const what = [p?.subType, p?.workType].filter(Boolean).join(' · ');
  if (what) lines.push(what);
  lines.push(`Issued ${p?.date || 'unknown'}${p?.applied ? ` (applied ${p.applied})` : ''}`);
  const created = Number(p?.unitsCreated) || 0;
  const lost = Number(p?.unitsLost) || 0;
  const units = [];
  if (created) units.push(`${created} unit${created === 1 ? '' : 's'} created`);
  if (lost) units.push(`${lost} lost`);
  if (units.length) lines.push(units.join(' · '));
  if (p?.permitNumber) lines.push(`Development permit ${p.permitNumber}`);
  return { heading: DEV_PERMIT_KINDS.find((k) => k.key === p?.kind)?.label || 'Development permit', lines };
}
