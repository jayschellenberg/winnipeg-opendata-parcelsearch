/**
 * The parcel report's site checks (Jason, 2026-12-23: "Build the report").
 *
 * Every check answers one of three ways, and they are never mixed up:
 *   applies   something was found
 *   clear     the data loaded and nothing was found
 *   unknown   the data did not load, or does not cover the city
 * A layer that failed must never read as clear, so every function here takes
 * undefined to mean "did not load".
 *
 * Pure: text only, no HTML. Tested in test/siteChecks.test.js.
 */
import { coveragePct, nearParcel } from './siteGeometry.js';
import { ourWpgArea } from './ourWpgAreas.js';
import { FLOOD_ZONES, floodZone } from './flood.js';
import { bearingNear } from './trafficFlowMap.js';
import { newestCountIsOdd } from './trafficChange.js';
import { redevCutoff } from './redevelopmentPermits.js';

export const UNKNOWN_TEXT = 'Could not be checked: the data did not load. Reload the report.';
const applies = (label, text) => ({ label, state: 'applies', text });
const clear = (label, text) => ({ label, state: 'clear', text });
export const unknown = (label, text = UNKNOWN_TEXT) => ({ label, state: 'unknown', text });

/** Under 1% is two maps not quite lining up, not land inside an area. */
const MIN_PCT = 1;
const FULL_PCT = 99;
/** Outside, but close enough that a drawn line should be confirmed. */
const NEAR_EDGE_M = 30;
/** A street's centreline this close to the parcel edge may be its frontage. */
export const FRONTAGE_M = 50;

const partText = (pct) => (pct >= FULL_PCT ? '' : ` (${Math.round(pct)}% of the parcel)`);

/** 'Inside', 'Partly inside (40% of the parcel)', 'Outside'... for one boundary. */
export function boundaryCheck(label, parcel, fc, { inside, outside = 'Outside.' }) {
  if (!fc?.features) return unknown(label);
  const pct = coveragePct(parcel, fc.features);
  if (pct >= FULL_PCT) return applies(label, `Inside. ${inside}`.trim());
  if (pct >= MIN_PCT) return applies(label, `Partly inside${partText(pct)}. ${inside}`.trim());
  const edge = nearParcel(parcel, fc.features, NEAR_EDGE_M)[0];
  return clear(label, edge ? `${outside} The boundary is within ${NEAR_EDGE_M} m, so confirm with the City.` : outside);
}

/** Areas a parcel is in, [{ f, pct }], largest share first, slivers dropped. */
export function areasOver(parcel, features) {
  return (features || []).map((f) => ({ f, pct: coveragePct(parcel, [f]) }))
    .filter((x) => x.pct >= MIN_PCT)
    .sort((a, b) => b.pct - a.pct);
}

/** Which zoning by-law governs, from the Downtown Boundary. */
export function zoningBylaw(parcel, downtown) {
  if (!downtown?.features) return { name: 'Zoning', note: 'The Downtown Boundary did not load, so confirm which zoning by-law applies.' };
  const pct = coveragePct(parcel, downtown.features);
  if (pct >= FULL_PCT) return { name: 'Zoning (Downtown By-law 100/2004)', note: '' };
  if (pct < MIN_PCT) return { name: 'Zoning (By-law 200/2006)', note: '' };
  return { name: 'Zoning (By-laws 100/2004 and 200/2006)', note: `The Downtown Boundary crosses this parcel${partText(pct)}. Confirm which by-law applies.` };
}

export function ourWpgCheck(parcel, fc) {
  const label = 'OurWinnipeg policy area';
  if (!fc?.features) return unknown(label);
  const share = new Map();
  for (const { f, pct } of areasOver(parcel, fc.features)) {
    share.set(f.properties.area, (share.get(f.properties.area) || 0) + pct);
  }
  const list = [...share].sort((a, b) => b[1] - a[1]);
  if (!list.length) return clear(label, 'The parcel falls in a gap between the mapped areas.');
  const names = list.map(([k, pct]) => `${ourWpgArea(k).label}${partText(pct)}`).join('; ');
  return applies(label, list.length === 1 ? `${names}. ${ourWpgArea(list[0][0]).text.split('. ')[0].replace(/\.?$/, '.')}` : `${names}.`);
}

/**
 * The City's map data holds only some adopted plans, so finding none is
 * never "clear". Its infill map marks land under a secondary plan as well.
 */
export function secondaryPlanCheck(parcel, fc, infill) {
  const label = 'Secondary plan';
  if (!fc?.features) return unknown(label);
  const caveat = "The City's map data has only its precincts and major redevelopment sites, not every adopted plan, so check the City's list.";
  const hits = areasOver(parcel, fc.features).map(({ f, pct }) => {
    const p = f.properties || {};
    const kind = p.plan_kind === 'Precinct' ? `Precinct ${p.precinct_name || ''}`.trim() : `Major redevelopment site${p.feature_name ? `, ${p.feature_name}` : ''}`;
    return `${kind}${partText(pct)}`;
  });
  if (hits.length) return applies(label, `${hits.join('; ')}. ${caveat}`);
  const marked = areasOver(parcel, (infill?.features || []).filter((f) => f.properties?.variant === 'Secondary Plan'));
  if (marked.length) return applies(label, `The City's infill map marks this land as under a secondary plan, without naming it. ${caveat}`);
  return unknown(label, `None mapped. ${caveat}`);
}

export function infillCheck(parcel, fc) {
  const label = 'Residential infill guidelines';
  if (!fc?.features) return unknown(label);
  const classes = areasOver(parcel, fc.features.filter((f) => f.properties?.kind === 'class'));
  if (classes.length) {
    return applies(label, `${classes.map(({ f, pct }) => `${f.properties.title}${partText(pct)}`).join('; ')}. Traced from the City's map, so confirm at the lot line.`);
  }
  const outer = areasOver(parcel, fc.features.filter((f) => f.properties?.kind === 'outer'));
  return outer.length
    ? applies(label, 'In the Mature Community area where the guidelines apply, but no guideline area is mapped here. Confirm with the City.')
    : clear(label, 'Outside.');
}

/** Centres are areas; corridors are drawn as lines along the street. */
export function corridorCheck(parcel, fc) {
  const label = 'Mixed use centre or corridor';
  if (!fc?.features) return unknown(label);
  const isLine = (f) => /Line/.test(f?.geometry?.type || '');
  const centres = areasOver(parcel, fc.features.filter((f) => !isLine(f)))
    .map(({ f, pct }) => `Regional Mixed Use Centre${f.properties.feature_name ? `, ${f.properties.feature_name}` : ''}${partText(pct)}`);
  const lines = new Set(nearParcel(parcel, fc.features.filter(isLine), FRONTAGE_M)
    .map((f) => `${f.properties.pdo_kind === 'Urban Corridor' ? 'Urban' : 'Regional'} Mixed Use Corridor within ${FRONTAGE_M} m${f.properties.feature_name ? `, ${f.properties.feature_name}` : ''}`));
  const hits = [...centres, ...lines];
  return hits.length ? applies(label, `${hits.join('; ')}.`) : clear(label, 'None.');
}

/**
 * Flood. Inside Winnipeg the 1-in-200-year layer reaches only three
 * neighbourhoods on the western edge, along the Assiniboine (Assiniboia
 * Downs, Glendale, River West Park; measured 2026-12-23). Off it means "not
 * mapped", so that check never reads clear. The Special Management Area
 * covers the whole city and so says nothing about one site.
 * `groups` is { dfa, f200, hist, corridor }, each a collection or undefined.
 */
export const FLOOD_NOTE = "Manitoba's 1-in-200-year flood layer covers only a strip along the Assiniboine at the city's western edge; elsewhere in Winnipeg that hazard is not mapped here. "
  + 'All of Winnipeg is in the Red River Valley Special Management Area. These outlines are simplified for display and are not a flood determination.';

export function floodChecks(parcel, groups) {
  const zones = (key, label, none) => {
    const fc = groups?.[key];
    if (!fc?.features) return unknown(label);
    const hits = FLOOD_ZONES.filter((z) => z.group === key).map((z) => ({
      zone: z, pct: coveragePct(parcel, fc.features.filter((f) => f.properties?.code === z.code)),
    })).filter((x) => x.pct >= MIN_PCT);
    if (hits.length) return applies(label, `${hits.map((h) => `${floodZone(h.zone.code).label}${partText(h.pct)}`).join('; ')}.`);
    return clear(label, nearParcel(parcel, fc.features, NEAR_EDGE_M).length
      ? `${none} The mapped edge is within ${NEAR_EDGE_M} m, so confirm.` : none);
  };
  const f200 = zones('f200', '1-in-200-year flood', '');
  return [
    zones('dfa', 'Designated flood area', 'Outside.'),
    f200.state === 'clear' ? unknown(f200.label, 'Not mapped at this location, which does not mean it is clear.') : f200,
    zones('hist', 'Past flooding (1997, 2009, 2011)', 'Outside the mapped extents.'),
    zones('corridor', 'Waterway permit area', 'Outside the mapped river (107 m) and creek (76 m) corridors.'),
  ];
}

const squash = (s) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
/** Does a listing's address start with the parcel's number and street name? */
export function sameAddress(address, { number, name } = {}) {
  const want = squash(`${number ?? ''} ${name ?? ''}`);
  if (!squash(number) || !squash(name)) return false;
  const got = squash(address);
  return got === want || got.startsWith(`${want} `);
}

const HERITAGE_NEAR_M = 100;
/** { check, onSite, near } from the heritage features. */
export function heritageFindings(parcel, features, address) {
  const label = 'Heritage';
  if (!features) return { check: unknown(label), onSite: [], near: [] };
  const all = nearParcel(parcel, features, HERITAGE_NEAR_M);
  const isOn = (f) => f._m === 0 || sameAddress(f.properties.address, address);
  const onSite = all.filter(isOn);
  const near = all.filter((f) => !isOn(f));
  const caveat = "The City's data leaves out nominated buildings, conservation districts and provincial or federal designations.";
  const listed = onSite.filter((f) => f.properties.kind === 'listed').length;
  let check;
  if (listed) check = applies(label, `On the City's protected list. ${caveat}`);
  else if (onSite.length) check = applies(label, `On the Commemorative List, for which the City states no restriction. ${caveat}`);
  else check = clear(label, `Not on the City's lists. ${caveat}`);
  return { check, onSite, near };
}

export const DEV_NEAR_M = 1000;
export const DEV_YEARS = 3;
/** Development permits on the parcel (all), and near it (recent, no houses). */
export function devPermitFindings(parcel, features, address, today = new Date()) {
  const label = 'Development permits on this site';
  if (!features) return { check: unknown(label), onSite: [], near: [] };
  const all = nearParcel(parcel, features, DEV_NEAR_M);
  const isOn = (f) => f._m === 0 || (f._m < 100 && sameAddress(f.properties.address, address));
  const onSite = all.filter(isOn).sort((a, b) => b.properties.date.localeCompare(a.properties.date));
  const cut = redevCutoff(DEV_YEARS, today);
  const near = all.filter((f) => !isOn(f) && !f.properties.home && f.properties.date >= cut);
  const check = onSite.length
    ? applies(label, `${onSite.length} issued since November 2022; latest ${onSite[0].properties.date}.`)
    : clear(label, 'None issued since November 2022.');
  return { check, onSite, near };
}

const angle = (a, b) => { const d = Math.abs(a - b) % 180; return Math.min(d, 180 - d); };
/** The name of the road running along `line` near `at`, or null. */
export function roadNameAt(at, bearing, roads) {
  const here = { type: 'Feature', geometry: { type: 'Point', coordinates: at } };
  const hit = nearParcel(here, roads, 30).find((r) => r.properties?.full_name
    && (bearing == null || angle(bearingNear(r.geometry, at) ?? bearing, bearing) <= 30));
  return hit?.properties.full_name || null;
}

/**
 * Counted streets beside the parcel. `lines` is buildTrafficChange's output,
 * so the trend here is the one the map shows. `roads` only supplies names.
 */
export function trafficFindings(parcel, lines, roads) {
  const label = 'Traffic';
  if (!lines) return { check: unknown(label), streets: [] };
  const streets = nearParcel(parcel, lines, FRONTAGE_M).map((f) => ({
    name: roadNameAt(f._at, bearingNear(f.geometry, f._at), roads),
    m: f._m,
    props: f.properties,
    odd: newestCountIsOdd(JSON.parse(f.properties.history || '[]')),
  })).sort((a, b) => b.props.avg_daily_volume - a.props.avg_daily_volume);
  if (!streets.length) return { check: clear(label, `No street within ${FRONTAGE_M} m is on the City's traffic flow map, which covers major streets only.`), streets };
  const top = streets.find((s) => !s.odd);
  if (!top) return { check: applies(label, 'The count beside the site needs checking. See Traffic below.'), streets };
  return {
    check: applies(label, `${top.name || 'Busiest street beside the site'}: ${Number(top.props.avg_daily_volume).toLocaleString('en-CA')} vehicles a day. See Traffic below.`),
    streets,
  };
}

/** 'None within 1 km' style count check for a list that may not have loaded. */
export function countCheck(label, hits, { none, some }) {
  if (!hits) return unknown(label);
  return hits.length ? applies(label, some(hits)) : clear(label, none);
}
