// SODA (Socrata) API client for Winnipeg Open Data.
//
// Two datasets:
//   Survey Parcels     sjjm-nj47   (id, lot, block, plan, description, location)
//      geometry column name in SoQL: `location`  (multipolygon)
//   Assessment Parcels d4mq-wa44   (roll_number, full_address, zoning, geometry, ...)
//      geometry column name in SoQL: `geometry`  (multipolygon)
//
// Two search flows, both built from paged SODA calls:
//
//   A) Legal-description search (plan/lot/block/description):
//      1. searchSurveyParcels({ plan, lot, block, desc })
//      2. fetchAssessmentOverlap(surveyFc)   — intersects(geometry, ...)
//      then joinSurveyWithAssessment() for the results table.
//      The Survey Parcels geometry is what is drawn on the map.
//
//   B) Assessment-first search (Roll #, Address, and/or Zoning fields):
//      1. searchAssessmentParcels({ roll, address, zoning })
//      2. fetchSurveyOverlap(assessFc)       — intersects(location, ...)
//      then joinAssessmentWithSurvey() for the results table.
//      The Assessment Parcels geometry is what is drawn on the map.
//
// In both flows the spatial fetch is a bbox-rectangle SUPERSET and the final
// polygon-overlap join is done client-side with turf.js, so matching is exact.
// See "Per-feature spatial unions" below for why the fetch must be an
// intersection test and never a containment one.
// User-facing searches intentionally cap at 1,000 rows and return
// truncation metadata; enrichment and overlay queries page until complete.

import bbox from '@turf/bbox';
import booleanIntersects from '@turf/boolean-intersects';
import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import { yearSeriesFromEntries, annualizedGrowth, latestFullYear, FULL_YEAR_MIN_DAYS } from './lib/trafficSeries.js';
import { intersect } from '@turf/intersect';
import { area } from '@turf/area';
import { waterTokens } from './lib/water.js';
import { mergeOurWpgAreas } from './lib/ourWpgAreas.js';
import { dedupeAddresses, groupAddressesByStreet } from './lib/addressFormat.js';

/**
 * The assessment-parcel field list, shared by every path that returns
 * d4mq-wa44 features. ONE constant on purpose: it was previously
 * duplicated between the attribute search and the address
 * cross-reference fetch, and the two had already drifted —
 * property_class_1 was added to the first only, so a parcel surfaced
 * via the address cross-reference came back with no assessment class.
 * A field that only some paths return is worse than one no path
 * returns, because the gap shows up as a blank cell on an arbitrary
 * subset of rows.
 *
 *   property_class_1     — the sales-tab "Filter by class" control, and
 *                          the popup's Class · Status line.
 *   status_1             — TAXABLE / EXEMPT / GRANT / …, the second half
 *                          of that line. Its own field rather than folded
 *                          into the class because ~5,500 parcels are not
 *                          TAXABLE, and a comp that is exempt is a comp
 *                          you need to know is exempt before you use it.
 *   property_influences  — the City's own water verdicts
 *                          (RED RIVER ADJACENT, RETENTION POND
 *                          INFLUENCE, …) behind the Water column and
 *                          the waterfront filters. See lib/water.js.
 */
const ASSESS_SELECT = [
  'roll_number', 'full_address', 'unit_number', 'zoning', 'property_use_code',
  'centroid_lat', 'centroid_lon', 'assessed_land_area', 'dwelling_units',
  'total_assessed_value', 'detail_url', 'current_assessment_year',
  'property_class_1', 'status_1', 'property_influences',
  // Residential attributes behind the Residential column preset.
  'building_type', 'year_built', 'total_living_area', 'rooms',
  'geometry',
].join(',');

/**
 * Stamp every assessment record as having been asked about its water
 * influences — see the three-state note in lib/water.js. Socrata omits
 * null fields, so without this a parcel with no influences is
 * indistinguishable from a query that never requested them.
 */
function stampWaterLoaded(fc) {
  for (const f of fc?.features || []) {
    if (f.properties) f.properties._waterLoaded = true;
  }
  return fc;
}

const SURVEY_URL = 'https://data.winnipeg.ca/resource/sjjm-nj47.geojson';
const ASSESS_URL = 'https://data.winnipeg.ca/resource/d4mq-wa44.geojson';
// Civic addresses dataset. One row per officially recognized address with a
// `point` geometry. No roll_number link — addresses join to assessment
// parcels geometrically (point-in-polygon).
const ADDRESSES_URL = 'https://data.winnipeg.ca/resource/cam2-ii3u.json';
// Zoning By-law Parcels dataset (~18K polygons). Geometry column: `location`.
// Used to render a toggleable zoning overlay scoped to the search-result area.
const ZONING_URL = 'https://data.winnipeg.ca/resource/dxrp-w6re.geojson';

// OurWinnipeg policy-area datasets used as toggleable overlays. All
// small, citywide — fetched whole and cached for the session, no
// per-search filtering. Geometry column: `location` for all of them.
//
// "Secondary Plans" is the union of two datasets per the City's metadata:
//   xh28-4smq Precinct: "Precincts define the geographic boundaries of
//     [secondary] plans" — for new-community development.
//   piz6-n3at Major Redevelopment Site: "Secondary plans to guide the
//     area's transformation must be adopted by Council prior to
//     development" — for major infill/intensification sites.
const SECONDARY_PLAN_PRECINCT_URL  = 'https://data.winnipeg.ca/resource/xh28-4smq.geojson';  // OurWPG Precinct (5)
const SECONDARY_PLAN_REDEV_URL     = 'https://data.winnipeg.ca/resource/piz6-n3at.geojson';  // OurWPG Major Redev Site (11)
const INFILL_GUIDELINE_URL         = 'https://data.winnipeg.ca/resource/5guk-f7xw.geojson';  // OurWPG Mature Community
const AIRPORT_AREA_URL             = 'https://data.winnipeg.ca/resource/3nva-2f66.geojson';  // OurWPG Airport Area
const NEW_COMMUNITY_URL            = 'https://data.winnipeg.ca/resource/xkjt-v43a.geojson';  // OurWPG New Community
const RECENT_COMMUNITY_URL         = 'https://data.winnipeg.ca/resource/pmhu-s9aj.geojson';  // OurWPG Recent Community
const EMPLOYMENT_LANDS_URL         = 'https://data.winnipeg.ca/resource/a9rt-buw5.geojson';  // OurWPG Employment Lands
const RURAL_AGRICULTURAL_URL       = 'https://data.winnipeg.ca/resource/2h9x-q656.geojson';  // OurWPG Rural Agricultural
const DOWNTOWN_BOUNDARY_URL        = 'https://data.winnipeg.ca/resource/c26m-yeye.geojson';  // CentrePlan 2050 Downtown Boundary
const MALLS_REGIONAL_CENTRE_URL    = 'https://data.winnipeg.ca/resource/wv32-jdtk.geojson';  // OurWPG Regional Mixed Use Centre
const CORRIDORS_URBAN_URL          = 'https://data.winnipeg.ca/resource/t4kh-5gtd.geojson';  // OurWPG Urban Mixed Use Corridor
const CORRIDORS_REGIONAL_URL       = 'https://data.winnipeg.ca/resource/ahzi-uwu2.geojson';  // OurWPG Regional Mixed Use Corridor

// Traffic-volume overlays. Midblock counts are 15-minute portable-count rows
// keyed by study/corridor but have no geometry. Road Network supplies the
// street-centerline geometry we use for a best-effort corridor match. Permanent
// count stations have point geometry and are shown as station circles.
const MIDBLOCK_TRAFFIC_COUNTS_URL = 'https://data.winnipeg.ca/resource/buvf-b9wp.json';
const PERMANENT_TRAFFIC_COUNTS_URL = 'https://data.winnipeg.ca/resource/46sc-6jrs.json';
const ROAD_NETWORK_URL = 'https://data.winnipeg.ca/resource/ngsx-caav.geojson';

// Every Socrata dataset the app queries, for the Data Status dialog's
// live-services block. Metadata endpoint (same origin, already in the
// CSP): https://data.winnipeg.ca/api/views/<id>.json
export const SOCRATA_SOURCES = [
  { id: 'd4mq-wa44', label: 'Assessment Parcels' },
  { id: 'sjjm-nj47', label: 'Survey Parcels' },
  { id: 'cam2-ii3u', label: 'Civic Addresses' },
  { id: 'dxrp-w6re', label: 'Zoning By-law Parcels' },
  { id: 'xh28-4smq', label: 'OurWinnipeg Precincts' },
  { id: 'piz6-n3at', label: 'OurWinnipeg Major Redevelopment Sites' },
  { id: '5guk-f7xw', label: 'OurWinnipeg Mature Communities (Infill)' },
  { id: 'xkjt-v43a', label: 'OurWinnipeg New Communities' },
  { id: 'pmhu-s9aj', label: 'OurWinnipeg Recent Communities' },
  { id: 'a9rt-buw5', label: 'OurWinnipeg Employment Lands' },
  { id: '2h9x-q656', label: 'OurWinnipeg Rural and Agricultural' },
  { id: 'c26m-yeye', label: 'Downtown Boundary' },
  { id: 'wv32-jdtk', label: 'Regional Mixed Use Centres' },
  { id: 't4kh-5gtd', label: 'Urban Mixed Use Corridors' },
  { id: 'ahzi-uwu2', label: 'Regional Mixed Use Corridors' },
  { id: 'buvf-b9wp', label: 'Traffic Counts (midblock)' },
  { id: '46sc-6jrs', label: 'Traffic Counts (permanent stations)' },
  { id: 'ngsx-caav', label: 'Road Network' },
  { id: 'w842-cdeb', label: 'Development Permits' },
  { id: 'ptpx-kgiu', label: 'Historical Resources' },
];

// Optional Socrata app token. Raises the anonymous rate limit.
// Set via Vercel env var VITE_SODA_APP_TOKEN; undefined in anonymous mode.
// SECURITY: any VITE_-prefixed env var is statically inlined into the public
// client bundle and is therefore visible to anyone who views the JS. That's
// fine for a Socrata app token (low-sensitivity, read-only public data, just
// a rate-limit raiser) — but NEVER put a real secret behind a VITE_ name. If
// rate-limit abuse ever matters, proxy SODA through a Vercel serverless
// function instead of shipping a token to the browser.
// The try/catch keeps the exact `import.meta.env.VITE_*` text that Vite
// statically replaces at build time, while letting plain Node evaluate the
// module (npm test imports this file) — import.meta.env doesn't exist there
// and bare property access on it would throw at import time.
const APP_TOKEN = (() => {
  try { return import.meta.env.VITE_SODA_APP_TOKEN; } catch { return undefined; }
})();

const USER_SEARCH_LIMIT = 1000;
const SODA_PAGE_SIZE = 5000;
const SODA_MAX_ROWS = 100000;
const TRAFFIC_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
// V5: V4 entries were built from a page loop ordered by count-date alone —
// non-unique across >60k grouped rows, so pages could drop or double-count
// study-days for up to 30 cached days. The key bump orphans them.
// V6: line features carry the per-year corridor series + growth (2026-09-14).
const TRAFFIC_CACHE_KEY = 'trafficVolumeLinesV6';
const TRAFFIC_STATION_SERIES_CACHE_KEY = 'trafficStationSeriesV1';

/**
 * Query Survey Parcels by attribute. Any provided field is partial-matched
 * with SoQL `like '%x%'`. All provided fields are ANDed. Returns a
 * FeatureCollection (possibly empty).
 */
export async function searchSurveyParcels({ plan, lot, block, desc, condoUnit, condoPlan }) {
  const clauses = [];
  if (plan)  clauses.push(likeClause('plan', plan));
  if (lot)   clauses.push(likeClause('lot', lot));
  if (block) clauses.push(likeClause('block', block));
  if (desc)  clauses.push(likeClause('description', desc));
  const cu = condoUnitClause(condoUnit);
  if (cu)    clauses.push(cu);
  const cp = condoPlanClause(condoPlan);
  if (cp)    clauses.push(cp);
  if (clauses.length === 0) {
    return { type: 'FeatureCollection', features: [] };
  }

  const params = new URLSearchParams({
    $where: clauses.join(' AND '),
    $order: 'id',
  });
  return fetchSodaPaged(SURVEY_URL, params, {
    pageSize: USER_SEARCH_LIMIT,
    maxRows: USER_SEARCH_LIMIT,
    allowTruncated: true,
    label: 'Survey parcel search',
  });
}

/**
 * The roll for a condominium-unit survey parcel (lot "UNIT 38"), as a
 * one-element array, or null when the parcel isn't a condo unit or no
 * single roll fits.
 *
 * The centroid join can't do this. Every roll in a condo complex carries
 * the complex's footprint and centroid, so the complex centroid is never
 * inside one unit's small polygon, and the unit's centre is often outside
 * the footprint. Measured on plan 43498 (1010 Wilkes): unit 38 matched no
 * roll at all. What does line up is the number: the unit polygon touches
 * the complex's 81 rolls (the complex plus 80 units) and exactly one of
 * them is suite 38. When the numbering doesn't line up (no roll with that
 * suite, or two), this returns null and the row falls back to the
 * ordinary join rather than guessing.
 */
function condoUnitRoll(surveyFeature, assessFc) {
  const m = /^UNIT\s+0*(\S+)$/i.exec(String(surveyFeature.properties?.lot ?? '').trim());
  if (!m) return null;
  if (!surveyFeature.geometry) return null;
  const unit = m[1].toUpperCase();
  const hits = assessFc.features.filter((a) =>
    String(a.properties?.unit_number ?? '').trim().toUpperCase().replace(/^0+(?=.)/, '') === unit
    && a.geometry && booleanIntersects(surveyFeature, a));
  return hits.length === 1 ? hits : null;
}

/**
 * Fetch Assessment Parcels that overlap the supplied Survey Parcels. Uses
 * one small within_box clause per survey parcel, OR'd together and batched,
 * so geographically-spread results don't collapse into a single city-wide
 * bbox that hits the row limit before reaching the relevant parcels.
 * Returns only the fields needed for enrichment.
 */
export async function fetchAssessmentOverlap(surveyFc) {
  // `intersects`, not `within_box`: an assessment parcel routinely consolidates
  // several survey lots, so it is BIGGER than the lot we are searching from and
  // a containment query drops it. Measured on plan 2930 (the Border St
  // warehouse, one roll over lots 22-24): 8 of 12 survey lots lost their
  // assessment parcel outright, leaving rows with no roll number, no address
  // and no assessed value. It also silently disabled partial-lot detection,
  // which asks this same question about every parcel a survey lot touches.
  return fetchPerFeatureBboxIntersects({
    baseUrl: ASSESS_URL,
    geomColumn: 'geometry',
    select: ASSESS_SELECT,
    dedupeKey: 'roll_number',
    fc: surveyFc,
  });
}

/**
 * For each survey parcel, find every assessment parcel whose centroid lies
 * inside it. Returns an array of rows:
 *   { survey: <Feature>, assess: <Feature>|null }
 * A survey parcel with no matches produces a single row with assess=null.
 *
 * Why centroid-in-polygon instead of booleanIntersects:
 *   Adjacent parcels share a boundary edge. booleanIntersects returns true
 *   for any shared point — including edge touches — so neighbouring lots
 *   incorrectly appear as matches. Checking the assessment centroid keeps
 *   only the parcel whose interior sits inside the survey polygon.
 *   Falls back to booleanIntersects when centroid coords are missing.
 */
export function joinSurveyWithAssessment(surveyFc, assessFc) {
  const rows = [];
  // In the legal flow, `assessFc` is the result of fetchAssessmentOverlap
  // keyed off `surveyFc` — i.e. it already contains every assessment that
  // touches each survey. So `matches.length > 1` for a survey is a true
  // partial signal, no extra fetch needed.
  const partialSurveyIds = new Set();
  const nearAssess = gridIndex(assessFc.features, assessKeys);
  for (const s of surveyFc.features) {
    let matches;
    try {
      matches = condoUnitRoll(s, assessFc)
        ?? nearAssess(surveyKeys(s)).filter((a) => parcelsOverlap(s, a));
    } catch (err) {
      console.warn('join error; falling back to unmatched row', err);
      matches = [];
    }
    if (matches.length > 1) {
      const id = s.properties?.id;
      if (id != null) partialSurveyIds.add(id);
    }
    // One row per survey parcel. When multiple assessment rolls fall on the
    // same survey lot (duplex / condo splits), their fields are merged into
    // a single synthetic feature so the table stays one-row-per-parcel. The
    // survey side is wrapped in mergeSurveyFeatures purely to apply the
    // partial marker to the lot value when applicable.
    const sMerged = mergeSurveyFeatures([s], partialSurveyIds);
    rows.push({ survey: sMerged, assess: mergeAssessFeatures(matches) });
  }
  return rows;
}

// ---------- Assessment-first search flow (mirror of the above) ----------

/**
 * Query Assessment Parcels by any combination of attribute filters:
 * roll number, full address, and/or zoning. Each provided field is
 * partial-matched with SoQL `like '%x%'` and all provided fields are
 * ANDed together. Returns a FeatureCollection with assessment-parcel
 * geometry suitable for rendering directly on the map.
 */
export async function searchAssessmentParcels({
  roll, addressFrom, addressTo, addressStreet, addressStreetExact, zoning, suite, duMode, duMin,
  waterfront, nearWater, pucs,
}) {
  // A roll list longer than rollClause's IN cap is split here rather than
  // silently truncated there. Before the Import list modal existed, no UI
  // could produce one — a hand-typed chip list never reaches 500 — but an
  // imported list of a thousand addresses does, and losing the tail
  // without saying so would look exactly like a successful search. Every
  // other filter rides along on each chunk, so the result is identical to
  // what one query would have returned if the URL had room.
  const rollTokens = splitRollTokens(roll);
  if (rollTokens.length > ROLL_IN_CAP) {
    const rest = {
      addressFrom, addressTo, addressStreet, addressStreetExact, zoning, suite, duMode, duMin,
      waterfront, nearWater, pucs,
    };
    const chunks = [];
    for (let i = 0; i < rollTokens.length; i += ROLL_IN_CAP) {
      chunks.push(rollTokens.slice(i, i + ROLL_IN_CAP));
    }
    const fcs = await Promise.all(
      chunks.map((c) => searchAssessmentParcels({ ...rest, roll: c.join(',') }))
    );
    return mergeFcByKey(fcs, 'roll_number');
  }
  const clauses = [];
  const rc = rollClause(roll);
  if (rc)      clauses.push(rc);
  for (const ac of buildAddressClauses({ addressFrom, addressTo, addressStreet, addressStreetExact })) {
    clauses.push(ac);
  }
  const zc = zoningClause(zoning);
  if (zc)      clauses.push(zc);
  const sc = suiteClause(suite);
  if (sc)      clauses.push(sc);
  const duClause = buildDuClause(duMode, duMin);
  if (duClause) clauses.push(duClause);
  const wc = buildWaterClause({ waterfront, nearWater });
  if (wc)      clauses.push(wc);
  const pc = pucsClause(pucs);
  if (pc)      clauses.push(pc);
  if (clauses.length === 0) {
    return { type: 'FeatureCollection', features: [] };
  }

  const params = new URLSearchParams({
    $where: clauses.join(' AND '),
    $select: ASSESS_SELECT,
    $order: 'full_address',
  });
  const fc = await fetchSodaPaged(ASSESS_URL, params, {
    pageSize: USER_SEARCH_LIMIT,
    maxRows: USER_SEARCH_LIMIT,
    allowTruncated: true,
    label: 'Assessment parcel search',
  });
  return stampWaterLoaded(fc);
}

/**
 * SoQL clause for the water-influence filters.
 *
 * Runs SERVER-SIDE on purpose. A post-filter over the fetched page
 * would return "the waterfront ones among the first N matches" rather
 * than all the waterfront ones — the mistake the Manitoba app made and
 * had to work around, where a muni-wide search surfaced 1 waterfront
 * parcel out of 378.
 *
 * Matches on the FULL token. `property_influences` also contains
 * COMMERCIAL ADJACENT and COMMERCIAL INFLUENCE, so a `like '%ADJACENT%'`
 * would sweep commercial parcels into a waterfront search. The token
 * list comes from lib/water.js, the same one the column parses with, so
 * the filter and the verdict can never disagree about what counts.
 *
 * Both boxes ticked = the union (any water influence at all), which is
 * what ticking both plainly means.
 */
function buildWaterClause({ waterfront, nearWater }) {
  if (!waterfront && !nearWater) return null;
  const tokens = waterfront && nearWater
    ? waterTokens()
    : waterTokens(!!waterfront);
  const ors = tokens.map((t) => `property_influences like '%${t}%'`);
  return `(${ors.join(' OR ')})`;
}

/**
 * Build a SoQL clause for the dwelling-units filter. The `dwelling_units`
 * column on d4mq-wa44 is stored as text, so we cast with ::number to compare
 * numerically (otherwise "9" > "10" lexicographically, which is wrong).
 *
 *   duMode = 'zero' -> "dwelling_units::number = 0"  (vacant lots only)
 *   duMode = 'min'  -> "dwelling_units::number >= N" (≥ N dwelling units)
 *   anything else   -> null (no filter)
 */
function buildDuClause(duMode, duMin) {
  if (duMode === 'zero') return 'dwelling_units::number = 0';
  if (duMode === 'min') {
    const n = parseInt(duMin, 10);
    if (Number.isFinite(n) && n > 0) return `dwelling_units::number >= ${n}`;
  }
  return null;
}

/**
 * Fetch every assessment parcel whose roll_number is in the supplied list.
 * Transparently splits the list into ≤500-roll chunks (the rollClause IN
 * cap) and merges by roll_number — dedupe is built into mergeFcByKey.
 * Designed for the Sales Analysis tab, where uploaded CSVs can carry
 * thousands of rolls; rollClause alone silently truncated past 500 and
 * synthetic "not in d4mq-wa44" rows then misreported the cause.
 *
 * Chunks run in parallel because Socrata easily handles ~20 concurrent
 * paged calls (the citywide-zoning path already does that). Truncation
 * propagates: meta.truncated is true if ANY chunk hit its row cap.
 */
// The same boundary rollClause caps a single IN-list at (ROLL_IN_CAP).
// Written out rather than aliased: that const is declared far below this
// point in the module, so referencing it here is a temporal-dead-zone
// error at import time.
const ROLL_CHUNK_SIZE = 500;
export async function searchAssessmentParcelsByRolls(rolls) {
  const distinct = [...new Set(rolls.map((r) => String(r ?? '').trim()))]
    .filter((r) => r.length > 0);
  if (distinct.length === 0) {
    return featureCollection([]);
  }
  const chunks = [];
  for (let i = 0; i < distinct.length; i += ROLL_CHUNK_SIZE) {
    chunks.push(distinct.slice(i, i + ROLL_CHUNK_SIZE));
  }
  const fcs = await Promise.all(
    chunks.map((c) => searchAssessmentParcels({ roll: c.join(',') }))
  );
  const merged = mergeFcByKey(fcs, 'roll_number');
  // Stamp the chunk count so the sales-tab status can say "queried in N
  // chunks" — useful context for a 2000-roll CSV.
  if (chunks.length > 1) {
    merged.meta = merged.meta || {};
    merged.meta.chunkCount = chunks.length;
    merged.meta.rollCount = distinct.length;
  }
  return merged;
}

/**
 * Expanded assessment-parcel search. Always runs the direct attribute query
 * (roll/address/zoning ANDed against d4mq-wa44.full_address). When `address`
 * is provided, also cross-references the civic-Addresses dataset
 * (cam2-ii3u): every matching address is a point that may sit on a parcel
 * whose *primary* full_address differs (e.g. "440 Hargrave" is a side door
 * of a parcel listed in assessment as "400 Hargrave"). Those extra parcels
 * are pulled in via per-point `intersects` and merged into the result,
 * deduped by roll_number.
 *
 * Roll/zoning filters carry through to the cross-reference path so the
 * combined intent — "parcel must match all the filters the user typed" —
 * stays consistent regardless of which path surfaced it.
 */
export async function searchAssessmentParcelsExpanded({
  roll, addressFrom, addressTo, addressStreet, addressStreetExact, zoning, suite, duMode, duMin,
  waterfront, nearWater, pucs,
}) {
  const directPromise = searchAssessmentParcels({
    roll, addressFrom, addressTo, addressStreet, addressStreetExact, zoning, suite, duMode, duMin,
    waterfront, nearWater, pucs,
  });
  const xrefPromise = (addressFrom || addressTo || addressStreet)
    ? searchAddressesAndFindParcels(
        { addressFrom, addressTo, addressStreet, addressStreetExact },
        { roll, zoning, suite, duMode, duMin, waterfront, nearWater, pucs }
      )
    : Promise.resolve({ type: 'FeatureCollection', features: [] });
  const [directFc, xrefFc] = await Promise.all([directPromise, xrefPromise]);
  const merged = mergeFcByKey([directFc, xrefFc], 'roll_number');
  // Enrich each parcel's full_address with all civic addresses that fall
  // inside it, so multi-address parcels read e.g. "400 HARGRAVE STREET,
  // 440 HARGRAVE ST" — recognizable from any search direction. Wrapped
  // so any unexpected failure (cam2-ii3u down, malformed geometry, etc.)
  // never blocks the primary search results from rendering.
  let civicAddresses = { type: 'FeatureCollection', features: [] };
  try {
    ({ addresses: civicAddresses } = await enrichAssessmentAddresses(merged));
  } catch (err) {
    console.warn('address enrichment threw, continuing without it', err);
  }
  try {
    await enrichAssessmentZoning(merged);
  } catch (err) {
    console.warn('zoning enrichment threw, continuing without it', err);
  }
  return { parcels: merged, addresses: civicAddresses };
}

/**
 * Query the Addresses dataset for every civic address whose full_address
 * matches `like '%X%'`. Returns a FeatureCollection of Point features —
 * one per matching civic address. Schema preserved for debugging only;
 * downstream code only cares about geometry.
 *
 * Uses the .json endpoint (not .geojson) because the dataset has two
 * geometry-typed columns and explicit conversion is more predictable than
 * letting Socrata pick one.
 */
export async function searchAddresses({ addressFrom, addressTo, addressStreet, addressStreetExact }) {
  const clauses = [];
  for (const ac of buildAddressClauses({ addressFrom, addressTo, addressStreet, addressStreetExact })) {
    clauses.push(ac);
  }
  if (clauses.length === 0) {
    return { type: 'FeatureCollection', features: [] };
  }
  const params = new URLSearchParams({
    $where: clauses.join(' AND '),
    $select: 'full_address,point',
    $order: 'full_address',
  });
  const { rows, meta } = await fetchSodaRowsPaged(ADDRESSES_URL, params, {
    pageSize: USER_SEARCH_LIMIT,
    maxRows: USER_SEARCH_LIMIT,
    allowTruncated: true,
    label: 'Civic address search',
  });
  const features = rows
    .filter((r) => r.point?.coordinates?.length === 2)
    .map((r) => ({
      type: 'Feature',
      geometry: r.point,
      properties: { full_address: r.full_address },
    }));
  return featureCollection(features, meta);
}

/**
 * Typeahead source for the map's address box: civic addresses matching what
 * the user has typed so far, straight off cam2-ii3u.
 *
 * The clause narrows on the STRUCTURED columns rather than on full_address,
 * because "1393 Bor" is a number and a street-name prefix, not a substring
 * of anything — full_address spells the type out between them. A bare number
 * is matched as a prefix so "139" still offers 1393; a number WITH a street
 * fragment is matched exactly, since by then the user has said which one.
 *
 * Capped small and ordered server-side: this runs on every keystroke pause,
 * and the ranking that decides the visible order is lib/mapAddressSearch.js.
 */
export async function suggestCivicAddresses(raw, limit = 60) {
  const s = String(raw ?? '').toUpperCase().replace(/[.,]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s) return [];
  const m = s.match(/^(\d+)\s*(.*)$/);
  const number = m ? m[1] : null;
  const street = streetKey(m ? m[2] : s);
  const clauses = [];
  if (number) clauses.push(street
    ? `street_number = '${escapeSoql(number)}'`
    : `starts_with(street_number, '${escapeSoql(number)}')`);
  if (street) clauses.push(`upper(street_name) like '%${escapeSoql(street)}%'`);
  if (!clauses.length) return [];
  const params = new URLSearchParams({
    $where: clauses.join(' AND '),
    $select: 'full_address,street_number,street_name,street_type',
    $order: 'street_name,street_number',
    $limit: String(limit),
  });
  return fetchSoda(`${ADDRESSES_URL}?${params.toString()}`);
}

/**
 * Enrich every parcel's `full_address` with the complete set of civic
 * addresses from cam2-ii3u that fall inside its polygon. The assessment
 * dataset stores only the primary address per parcel, but a single parcel
 * can have many official civic addresses (corner buildings, large
 * commercial sites — 400 Hargrave is also 440 Hargrave). Without this,
 * searching by Plan / Roll / etc. shows only the primary address and the
 * user can't tell that the parcel is the same one they found earlier
 * via a secondary-address search.
 *
 * Returns the same `assessFc` object with `full_address` mutated in-place
 * to a comma-joined list (primary first, then alphabetical). Distinct only
 * — duplicates between primary and civic-dataset entries collapse.
 */
/**
 * Batch address lookup for the Import list modal: every assessment parcel
 * on `street` whose civic number appears in `numbers`.
 *
 * ONE QUERY PER STREET, not per address. A pasted comp list is nearly
 * always a handful of addresses on one or two streets, so grouping by
 * street turns an N-address import into ~1 request. `street` runs through
 * streetNameClause, so "Selkirk Ave" matches street_name "SELKIRK" with
 * street_type "AVENUE" in its own column, exactly as the sidebar search does.
 *
 * Returns raw rows (not a FeatureCollection): the modal only needs the roll
 * and the address text to show a review line. Geometry comes later, from the
 * ordinary roll search the confirmed list feeds into — no point shipping
 * 245K-vertex polygons for a screen that renders text.
 *
 * `street_number` is left UNQUOTED here. It is a text column that Socrata
 * casts for an integer IN-list, which is what buildAddressClauses has always
 * relied on; the cast also makes "0330" and "330" the same number.
 */
const ADDRESS_NUMBER_CHUNK = 500;

export async function fetchAssessmentRowsByStreet(street, numbers) {
  const sc = streetNameClause(street);
  if (!sc) return [];
  const nums = [...new Set(
    (numbers || []).map((n) => parseInt(n, 10)).filter((n) => Number.isFinite(n) && n > 0)
  )];
  if (!nums.length) return [];
  const chunks = [];
  for (let i = 0; i < nums.length; i += ADDRESS_NUMBER_CHUNK) {
    chunks.push(nums.slice(i, i + ADDRESS_NUMBER_CHUNK));
  }
  const pages = await Promise.all(chunks.map((chunk) => {
    const params = new URLSearchParams({
      $where: `${sc} AND street_number IN (${chunk.join(',')})`,
      $select: 'roll_number,full_address,street_number,street_name,street_type',
      $order: 'street_number',
    });
    return fetchSodaRowsPaged(ASSESS_ROWS_URL, params, {
      pageSize: USER_SEARCH_LIMIT,
      maxRows: USER_SEARCH_LIMIT,
      allowTruncated: true,
      label: 'Imported list address lookup',
    }).then(({ rows }) => rows);
  }));
  return pages.flat();
}

/**
 * The same batch lookup against the civic-address dataset (cam2-ii3u),
 * returning Point features. This is the SIDE-DOOR path: cam2 is the City's
 * address authority and carries addresses the assessment roll does not list
 * as a parcel's primary (440 Hargrave on the parcel assessed as 400
 * Hargrave). Only called for the addresses the direct lookup missed, so a
 * clean list never pays for it.
 *
 * `street_number` IS quoted here, matching suggestCivicAddresses — cam2
 * stores it as text and that path is the proven one against this dataset.
 */
export async function fetchCivicAddressPointsByStreet(street, numbers) {
  const normalized = normalizeStreetQuery(street);
  if (!normalized) return { type: 'FeatureCollection', features: [] };
  const nums = [...new Set(
    (numbers || []).map((n) => parseInt(n, 10)).filter((n) => Number.isFinite(n) && n > 0)
  )];
  if (!nums.length) return { type: 'FeatureCollection', features: [] };
  const chunks = [];
  for (let i = 0; i < nums.length; i += ADDRESS_NUMBER_CHUNK) {
    chunks.push(nums.slice(i, i + ADDRESS_NUMBER_CHUNK));
  }
  const pages = await Promise.all(chunks.map((chunk) => {
    const inList = chunk.map((n) => `'${escapeSoql(String(n))}'`).join(',');
    const params = new URLSearchParams({
      $where: `upper(street_name) like '%${escapeSoql(normalized)}%' AND street_number IN (${inList})`,
      $select: 'full_address,street_number,street_name,point',
      $order: 'street_number',
    });
    return fetchSodaRowsPaged(ADDRESSES_URL, params, {
      pageSize: USER_SEARCH_LIMIT,
      maxRows: USER_SEARCH_LIMIT,
      allowTruncated: true,
      label: 'Imported list civic-address lookup',
    }).then(({ rows }) => rows);
  }));
  const features = pages.flat()
    .filter((r) => r.point?.coordinates?.length === 2)
    .map((r) => ({
      type: 'Feature',
      geometry: r.point,
      properties: {
        full_address: r.full_address,
        street_number: r.street_number,
        street_name: r.street_name,
      },
    }));
  return featureCollection(features);
}

/**
 * Which assessment parcel contains each of these civic-address points.
 * Thin wrapper over the same per-point `intersects` helper the sidebar's
 * address cross-reference uses; returns rows rather than geometry for the
 * same reason fetchAssessmentRowsByStreet does.
 */
export async function fetchAssessmentRowsAtPoints(pointFc) {
  if (!pointFc?.features?.length) return [];
  const fc = await fetchPerPointIntersects({
    baseUrl: ASSESS_URL,
    geomColumn: 'geometry',
    select: 'roll_number,full_address,street_number,street_name,street_type',
    dedupeKey: 'roll_number',
    fc: pointFc,
    extraWhere: null,
  });
  return (fc.features || []).map((f) => f.properties || {});
}

/**
 * Verify a pasted list of roll numbers and hand back their addresses, so
 * the review screen can show what each roll actually IS before the user
 * commits to it. Chunked on the same 500-roll boundary rollClause caps at.
 */
export async function fetchAssessmentRowsByRolls(rolls) {
  const distinct = [...new Set((rolls || []).map(normalizeRoll).filter(Boolean))];
  if (!distinct.length) return [];
  const chunks = [];
  for (let i = 0; i < distinct.length; i += ROLL_IN_CAP) chunks.push(distinct.slice(i, i + ROLL_IN_CAP));
  const pages = await Promise.all(chunks.map((chunk) => {
    const inList = chunk.map((r) => `'${escapeSoql(r)}'`).join(',');
    const params = new URLSearchParams({
      $where: `roll_number IN (${inList})`,
      $select: 'roll_number,full_address,street_number,street_name,street_type',
      $order: 'roll_number',
    });
    return fetchSodaRowsPaged(ASSESS_ROWS_URL, params, {
      pageSize: USER_SEARCH_LIMIT,
      maxRows: USER_SEARCH_LIMIT,
      allowTruncated: true,
      label: 'Imported list roll lookup',
    }).then(({ rows }) => rows);
  }));
  return pages.flat();
}

/**
 * Compute the area-weighted top-2 zoning districts for each assessment
 * parcel by intersecting the parcel polygon with every overlapping
 * zoning polygon. The Zoning column on d4mq-wa44 carries a single
 * primary code (the City's tax-assessment classification); area-weighted
 * computation reveals splits — e.g. a corner lot that's 70% R2 and 30%
 * C1, or where the assessment dataset's primary disagrees with the
 * actual mapped zone.
 *
 * Mutates each parcel's properties in place to add:
 *   zoning_top1, zoning_top1_pct  — the highest-coverage zone code + %
 *   zoning_top2, zoning_top2_pct  — second highest, or null if < 1%
 * The original `zoning` field is left untouched.
 *
 * Non-fatal: failures (turf throwing on bad geometry, zoning fetch
 * timing out) leave the parcel with its original zoning only.
 */
export async function enrichAssessmentZoning(assessFc) {
  if (!assessFc?.features?.length) return assessFc;
  let zoningFc;
  try {
    zoningFc = await fetchZoningOverlap(assessFc);
  } catch (err) {
    console.warn('zoning enrichment fetch failed', err);
    return assessFc;
  }
  if (!zoningFc?.features?.length) return assessFc;

  for (const parcel of assessFc.features) {
    try {
      // Quick bbox prefilter so we only run @turf/intersect against
      // zone polygons whose bbox actually overlaps this parcel.
      const candidates = zoningFc.features.filter((z) =>
        bboxesOverlap(parcel, z)
      );
      if (!candidates.length) continue;

      const totals = new Map();   // zone code -> total intersected area in m²
      let parcelArea = 0;
      try { parcelArea = area(parcel); } catch { /* ignore — fallback below */ }

      for (const zone of candidates) {
        try {
          // @turf/intersect v7 takes a FeatureCollection of two features,
          // not two separate args (v6 signature). Wrapping here so we don't
          // silently fall through to the zone-as-options misinterpretation.
          const inter = intersect({
            type: 'FeatureCollection',
            features: [parcel, zone],
          });
          if (!inter) continue;
          const a = area(inter);
          if (!Number.isFinite(a) || a <= 0) continue;
          const code = zone.properties?.zoning ?? '?';
          totals.set(code, (totals.get(code) || 0) + a);
        } catch { /* one zone polygon failed; keep going */ }
      }
      if (totals.size === 0) continue;

      const sorted = [...totals.entries()].sort((a, b) => b[1] - a[1]);
      const denom = parcelArea > 0
        ? parcelArea
        : sorted.reduce((s, [, v]) => s + v, 0);
      const pct = (m2) => denom > 0 ? Math.round((m2 / denom) * 1000) / 10 : null;

      const [top1Code, top1Area] = sorted[0];
      parcel.properties.zoning_top1 = top1Code;
      parcel.properties.zoning_top1_pct = pct(top1Area);
      if (sorted.length > 1) {
        const [top2Code, top2Area] = sorted[1];
        const top2Pct = pct(top2Area);
        // Suppress digitization-sliver entries < 1% — they're noise.
        if (top2Pct != null && top2Pct >= 1) {
          parcel.properties.zoning_top2 = top2Code;
          parcel.properties.zoning_top2_pct = top2Pct;
        }
      }
    } catch (err) {
      console.warn('zoning intersect skipped for', parcel.properties?.roll_number, err);
    }
  }
  return assessFc;
}

/** Quick bbox-overlap check used as a prefilter before @turf/intersect.
 *  Cheap; eliminates the obvious non-overlaps so we don't pay the
 *  intersection cost for every parcel × every zone in the result set. */
function bboxesOverlap(a, b) {
  try {
    const [a1, a2, a3, a4] = bbox(a);
    const [b1, b2, b3, b4] = bbox(b);
    return !(a3 < b1 || b3 < a1 || a4 < b2 || b4 < a2);
  } catch { return true; /* on error, fall through and let intersect decide */ }
}

export async function enrichAssessmentAddresses(assessFc) {
  const emptyAddrs = { type: 'FeatureCollection', features: [] };
  if (!assessFc.features.length) {
    return { parcels: assessFc, addresses: emptyAddrs };
  }
  let addressesFc;
  try {
    addressesFc = await fetchAddressPointsForParcels(assessFc);
  } catch (err) {
    console.warn('civic address enrichment failed', err);
    return { parcels: assessFc, addresses: emptyAddrs };
  }

  // We mutate parcel.full_address in-place AND collect the label points
  // for the map's civic-address layer. Those labels are built PER
  // PARCEL and grouped by street (groupAddressesByStreet), so a lot
  // holding 511 and 513 Selkirk draws one "511 & 513 SELKIRK AVE"
  // instead of two labels stacked on one narrow lot. Grouping has to
  // happen inside this loop because it is parcel-scoped: the same two
  // numbers on two SEPARATE lots are two labels, not one.
  //
  // Cross-parcel dedupe still applies, now on the finished label and
  // its position rather than on a single address string — overlapping
  // parcels would otherwise stamp the same merged label twice.
  const labelFeatures = [];
  const seenLabels = new Set();

  for (const parcel of assessFc.features) {
    // Guard each parcel individually so one bad/odd geometry doesn't
    // abort the whole pass and leave the rest of the table without
    // address enrichment. (booleanPointInPolygon can throw on edge-
    // case geometries; better to skip the parcel than the batch.)
    // A shapeless parcel (Socrata's `geometry: null`) contains no address
    // point, and turf throws on it.
    if (!parcel.geometry) continue;
    try {
      const insideAddrs = addressesFc.features.filter(
        (addr) => booleanPointInPolygon(addr, parcel)
      );
      const matches = insideAddrs
        .map((addr) => addr.properties?.full_address)
        .filter(Boolean);
      if (matches.length === 0) continue;
      const primary = parcel.properties?.full_address || '';
      const ordered = [...new Set(matches.map((a) => a.trim()))];
      ordered.sort((a, b) => {
        // Keep the primary first; everything else alphabetical.
        if (a === primary) return -1;
        if (b === primary) return 1;
        return a.localeCompare(b);
      });
      if (primary) ordered.unshift(primary);
      // Collapse spellings of the SAME address. The assessment record
      // writes the street type in full ("407 LYNDALE DRIVE") and the
      // civic dataset abbreviates it ("407 LYNDALE DR"), so an exact
      // dedupe kept both and the cell read the address twice. Unit
      // designators collapse too — every unit's address point falls
      // inside a shared condo footprint, so one roll could otherwise
      // list hundreds of entries naming the same street address.
      // Primary is first, so the assessment's own spelling survives.
      parcel.properties.full_address = dedupeAddresses(ordered).join(', ');

      // Stash this parcel's label points, one per street. Stamp a
      // `street_num` (the leading civic token) so the label layer's
      // coalesce fallback still has something to draw if a label ever
      // comes through empty.
      const points = [];
      for (const addr of insideAddrs) {
        const fa = (addr.properties?.full_address || '').trim();
        const [lng, lat] = addr.geometry?.coordinates || [];
        if (!fa || !Number.isFinite(lng) || !Number.isFinite(lat)) continue;
        points.push({ display: fa, lng, lat });
      }
      for (const grp of groupAddressesByStreet(points)) {
        const at = `${grp.lng.toFixed(6)},${grp.lat.toFixed(6)}`;
        const dedupeKey = `${grp.label}@${at}`;
        if (seenLabels.has(dedupeKey)) continue;
        seenLabels.add(dedupeKey);
        const numMatch = grp.label.match(/^(\d+(?:[A-Za-z]|\s?1\/2)?)/);
        labelFeatures.push({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [grp.lng, grp.lat] },
          properties: {
            full_address: grp.label,
            street_num: numMatch ? numMatch[1] : '',
            // How many source addresses this label stands for. 1 means
            // nothing was merged; the layer can stay agnostic, but a
            // future hover has the count without re-deriving it.
            address_count: grp.addresses.length,
          },
        });
      }
    } catch (err) {
      console.warn('parcel address enrichment skipped for', parcel.properties?.roll_number, err);
    }
  }
  return {
    parcels: assessFc,
    addresses: { type: 'FeatureCollection', features: labelFeatures },
  };
}

/**
 * Per-parcel within_box query against cam2-ii3u to fetch civic-address
 * points covering the parcel set. The dataset has both `location` and
 * `point` geometry-typed columns; `point` is the GeoJSON Point we want.
 * Uses .json (not .geojson) so the column choice is explicit and the
 * conversion to features happens in code.
 */
async function fetchAddressPointsForParcels(parcelFc) {
  if (!parcelFc.features.length) {
    return { type: 'FeatureCollection', features: [] };
  }
  const round = (n) => n.toFixed(6);
  const PAD = 0.002;
  // Same null-geometry guard as paddedBoxes(): a parcel with no
  // polygon has an infinite bbox, and one Infinity clause 400s its whole batch.
  const clauses = [];
  for (const f of parcelFc.features) {
    let bb;
    try { bb = bbox(f); } catch { continue; }
    if (!Array.isArray(bb) || !bb.every(Number.isFinite)) continue;
    const [minLon, minLat, maxLon, maxLat] = bb;
    clauses.push(`within_box(point,${round(maxLat + PAD)},${round(minLon - PAD)},${round(minLat - PAD)},${round(maxLon + PAD)})`);
  }
  if (!clauses.length) {
    return { type: 'FeatureCollection', features: [] };
  }

  const BATCH = 50;
  const batches = [];
  for (let i = 0; i < clauses.length; i += BATCH) {
    batches.push(clauses.slice(i, i + BATCH));
  }

  const responses = await Promise.all(
    batches.map((group) => {
      const params = new URLSearchParams({
        $where: group.join(' OR '),
        $select: 'full_address,point',
        $order: 'full_address',
      });
      return fetchSodaRowsPaged(ADDRESSES_URL, params, {
        label: 'Civic address enrichment',
      });
    })
  );

  const features = [];
  const seen = new Set();
  for (const { rows } of responses) {
    for (const row of rows) {
      if (!row.point?.coordinates || row.point.coordinates.length !== 2) continue;
      const key = `${row.full_address}|${row.point.coordinates.join(',')}`;
      if (seen.has(key)) continue;
      seen.add(key);
      features.push({
        type: 'Feature',
        geometry: row.point,
        properties: { full_address: row.full_address },
      });
    }
  }
  return featureCollection(features);
}

/**
 * Cross-reference path for the assessment-first flow: take every civic
 * address matching the user's text, find the assessment parcel that
 * contains each point, and return those parcels.
 *
 * `extraFilters` re-applies the user's roll / zoning constraints so the
 * cross-reference path can't surface parcels that wouldn't have matched
 * the direct query for unrelated reasons.
 */
async function searchAddressesAndFindParcels(addressInput, extraFilters) {
  const addressFc = await searchAddresses(addressInput);
  if (!addressFc.features.length) {
    return { type: 'FeatureCollection', features: [] };
  }
  const candidates = await fetchAssessmentByAddressPoints(addressFc, extraFilters);
  // No client-side re-filter: the SoQL `intersects` below already answers
  // "contains this point" exactly. Filtering again with turf could only
  // subtract — a point sitting on a parcel's own boundary is a real match
  // that the two libraries can disagree about.
  return featureCollection(candidates.features, mergeMeta([addressFc, candidates]));
}

/**
 * Per-point containment lookup against the assessment dataset. `extraFilters`
 * (roll, zoning) get ANDed with the OR'd intersects clauses so the user's
 * non-address filters still apply on this path.
 */
async function fetchAssessmentByAddressPoints(addressFc, extraFilters = {}) {
  const extras = [];
  const rc = rollClause(extraFilters.roll);
  if (rc) extras.push(rc);
  const zc2 = zoningClause(extraFilters.zoning);
  if (zc2) extras.push(zc2);
  const sc2 = suiteClause(extraFilters.suite);
  if (sc2) extras.push(sc2);
  const duClause = buildDuClause(extraFilters.duMode, extraFilters.duMin);
  if (duClause) extras.push(duClause);
  // The water filter has to apply on THIS path too. Without it a
  // "Waterfront only" search would still pull in every parcel the
  // address cross-reference happened to touch, quietly leaking
  // non-waterfront rows into the result.
  const wc = buildWaterClause(extraFilters);
  if (wc) extras.push(wc);
  // Same for the PUCS filter: a side-door address must not pull in a
  // parcel of a different use.
  const pc = pucsClause(extraFilters.pucs);
  if (pc) extras.push(pc);
  return fetchPerPointIntersects({
    baseUrl: ASSESS_URL,
    geomColumn: 'geometry',
    select: 'roll_number,full_address,zoning,property_use_code,centroid_lat,centroid_lon,assessed_land_area,dwelling_units,total_assessed_value,detail_url,current_assessment_year,geometry',
    dedupeKey: 'roll_number',
    fc: addressFc,
    extraWhere: extras.length ? extras.join(' AND ') : null,
  }).then(stampWaterLoaded);
}

/**
 * Merge several FeatureCollections, dropping duplicates by a property key.
 * First-seen wins, so callers can order inputs by preference (e.g. direct
 * matches before cross-reference matches).
 */
function mergeFcByKey(fcs, key) {
  const seen = new Set();
  const features = [];
  const meta = mergeMeta(fcs);
  for (const fc of fcs) {
    for (const feat of fc.features) {
      const k = feat.properties?.[key];
      if (k != null && seen.has(k)) continue;
      if (k != null) seen.add(k);
      features.push(feat);
    }
  }
  return featureCollection(features, meta);
}

/**
 * Fetch Zoning By-law Parcels that overlap the supplied search results.
 * Scoped to the result area only (per-feature within_box, same pattern as
 * the survey/assessment overlap helpers) so we never pull all 18K zones
 * citywide. Returns a FeatureCollection of zoning polygons keyed by `id`.
 */
// Session-lived cache keyed by a stable hash of the parcel set's bboxes.
// Lets the user toggle Show Zoning off and on for the same search without
// re-running the same per-parcel within_box batch. In-memory only —
// resets on page reload, which is fine because every page-load runs a
// fresh search anyway. Bounded to the most recent few entries so the
// cache can't grow unbounded if the user runs many different searches in
// one session.
const ZONING_CACHE = new Map();
const ZONING_CACHE_MAX = 8;

// IndexedDB-backed cache for the citywide zoning fetch. ~13.5 MB gzipped
// over the wire, ~42 MB parsed; far too big for localStorage's 5 MB
// quota but trivial for IndexedDB (browser quotas in the hundreds of
// MB). Cached for a week — provincial zoning bylaws don't change
// hour-to-hour and a stale day in mid-cache is irrelevant for
// appraisal-research purposes. The cache is shared opportunistically
// by fetchZoningOverlap (per-search subset filter) so a cache-warm
// session avoids the per-parcel within_box network round trips too.
const CITY_ZONING_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const CITY_ZONING_CACHE_KEY = 'cityZoning';
let _cityZoningPromise = null;

/**
 * Guard for the CITYWIDE overlays (zoning, streets), where zero features is
 * always a defect and never a legitimate answer — unlike a parcel search,
 * which may correctly match nothing.
 *
 * The failure this exists for is a stale dataset id. Socrata answers an
 * unknown-but-well-formed resource with 200 and an empty page rather than an
 * error, so the overlay just silently renders nothing. The streets layer is
 * the exposed one: `ngsx-caav` is a metadata `modifyingViewUid`, not the
 * portal-facing dataset id, and the City republishing that view changes it.
 *
 * Refusing to CACHE an empty result matters as much as the warning: these
 * layers are IndexedDB-cached for a week, so caching emptiness would keep the
 * overlay blank for days after the City had already fixed things.
 *
 * @returns {boolean} true when the result is usable, and safe to cache
 */
export function isUsableCitywideFc(fc, label, resourceUrl) {
  if (fc?.features?.length) return true;
  console.warn(
    `[${label}] returned 0 features — treating as a failure, not caching it. `
    + `The dataset id in ${resourceUrl} has most likely changed; re-check it on `
    + `data.winnipeg.ca (for view-backed layers the live id is the metadata's `
    + `modifyingViewUid, not the id in the portal URL).`
  );
  return false;
}

/**
 * Return the entire dxrp-w6re zoning dataset (~18,400 polygons).
 * Reads from IndexedDB if a fresh entry exists; otherwise hits the
 * network and writes the result back to IndexedDB for next time. The
 * returned promise is memoised module-side so concurrent callers
 * share one in-flight fetch.
 */
export async function fetchCityZoning() {
  if (_cityZoningPromise) return _cityZoningPromise;
  _cityZoningPromise = (async () => {
    try {
      const cached = await idbReadCache(CITY_ZONING_CACHE_KEY, CITY_ZONING_TTL_MS);
      if (cached) return cached;
    } catch (err) {
      console.warn('IndexedDB read failed; falling back to network', err);
    }
    const params = new URLSearchParams({
      $select: 'id,zoning,short_description,long_description,map_colour,location',
      $order: 'id',
    });
    const fc = await fetchSodaPaged(ZONING_URL, params, {
      label: 'Citywide zoning fetch',
    });
    // Fire-and-forget so the caller doesn't wait on the disk write.
    if (isUsableCitywideFc(fc, 'Citywide zoning', ZONING_URL)) {
      idbWriteCache(CITY_ZONING_CACHE_KEY, fc).catch((err) =>
        console.warn('IndexedDB write failed for cityZoning', err)
      );
    }
    return fc;
  })();
  // Clear the memoisation slot if the fetch fails so a retry can run.
  _cityZoningPromise.catch(() => { _cityZoningPromise = null; });
  return _cityZoningPromise;
}

// Winnipeg Streets overlay — the City Road Network centrelines (ngsx-caav,
// ROAD_NETWORK_URL) trimmed to just what the overlay needs: the street name for
// labels, the class for styling, and the line geometry. ~0.8 MB gzipped for the
// whole city. Streets change rarely, so it's IndexedDB-cached for a week like
// the zoning layer, and the in-flight promise is memoised module-side.
/*
 * Demolition permits, for the Sales Analysis "Demo" evidence columns.
 *
 * Building Permits (it4w-cpf4) filtered to demolition work, matching the
 * definition in the Permits project's WpgDemoPermits.qmd so the site and
 * that report can never disagree about what counts: work_type Demolish or
 * Demolition / Construct, minus Accessory Structures (sheds, garages,
 * fences) but KEEPING rows with no permit_type, which are otherwise real
 * demolitions dropped on a technicality.
 *
 * The whole set since 2018 is ~2,600 rows — one request, cached for a
 * week, indexed in memory. Fetched only when a sales set is loaded.
 */
const DEMO_PERMITS_URL = 'https://data.winnipeg.ca/resource/it4w-cpf4.json';
const DEMO_PERMITS_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const DEMO_PERMITS_CACHE_KEY = 'wpgDemoPermits';
// 2018 rather than 2020: the flag looks two years EITHER side of a sale,
// so the earliest sales in an archive starting 2020-01 need permits back
// to 2018-01 to be judged on the same footing as later ones.
const DEMO_PERMITS_SINCE = '2018-01-01T00:00:00.000';
let _demoPermitsPromise = null;

/** Raw demolition-permit rows. lib/demoPermits.js turns them into an index. */
export async function fetchDemoPermits() {
  if (_demoPermitsPromise) return _demoPermitsPromise;
  _demoPermitsPromise = (async () => {
    try {
      const cached = await idbReadCache(DEMO_PERMITS_CACHE_KEY, DEMO_PERMITS_TTL_MS);
      if (cached) return cached;
    } catch (err) {
      console.warn('IndexedDB read failed for demo permits; refetching', err);
    }
    const where = "(work_type='Demolish' OR work_type='Demolition / Construct')"
      + " AND ((permit_type!='Accessory Structures') OR permit_type IS NULL)"
      + ` AND issue_date >= '${DEMO_PERMITS_SINCE}'`;
    const params = new URLSearchParams({
      $select: 'issue_date,permit_number,work_type,permit_type,sub_type,street_number,street_name,street_type',
      $where: where,
      $limit: '50000',
    });
    const rows = await fetchSoda(`${DEMO_PERMITS_URL}?${params}`);
    if (Array.isArray(rows) && rows.length) {
      idbWriteCache(DEMO_PERMITS_CACHE_KEY, rows).catch((err) =>
        console.warn('IndexedDB write failed for demo permits', err)
      );
    }
    return rows || [];
  })();
  _demoPermitsPromise.catch(() => { _demoPermitsPromise = null; });
  return _demoPermitsPromise;
}

/*
 * Every open-data building permit at one civic address, for the
 * parcel card's Permits dialog (permitsDialog.js). Number + street name
 * only; lib/ppdPermits.js#sameStreet trims type/direction mismatches
 * client-side, because the table's street_type is sometimes blank.
 */
const ADDRESS_PERMITS_SELECT = [
  'issue_date', 'permit_number', 'parent_permit_number', 'permit_group',
  'permit_type', 'sub_type', 'work_type', 'street_number', 'street_name',
  'street_type', 'street_direction', 'unit_number', 'applicant_business_name',
  'dwelling_units_created', 'dwelling_units_lost', 'type_of_structure',
  'application_received_date', 'status', 'final_date', 'major_project', 'address',
].join(',');

export async function fetchPermitsAtAddress({ number, name }) {
  if (!number || !name) return [];
  const params = new URLSearchParams({
    $select: ADDRESS_PERMITS_SELECT,
    $where: `street_number = '${escapeSoql(number)}' AND upper(street_name) = '${escapeSoql(String(name).toUpperCase())}'`,
    $order: 'issue_date DESC',
    $limit: '2000',
  });
  const rows = await fetchSoda(`${DEMO_PERMITS_URL}?${params}`);
  return Array.isArray(rows) ? rows : [];
}

/*
 * New-construction permits, for the "already built" evidence column.
 *
 * Construct New, minus Accessory Structures — a shed or a detached
 * garage is not the building that turns a vacant-coded sale into an
 * improved one, and they are half the Construct New rows.
 *
 * Reaches back to 2016, two years earlier than the demolition set: this
 * column asks whether a house was FINISHED before the sale, so a permit
 * well before the archive's own 2020 start is still the answer for an
 * early sale. ~23,000 rows, one request, cached for a week.
 */
const BUILD_PERMITS_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const BUILD_PERMITS_CACHE_KEY = 'wpgBuildPermits';
const BUILD_PERMITS_SINCE = '2016-01-01T00:00:00.000';
let _buildPermitsPromise = null;

/** Raw new-construction permit rows. lib/permitEvidence.js indexes them. */
export async function fetchBuildPermits() {
  if (_buildPermitsPromise) return _buildPermitsPromise;
  _buildPermitsPromise = (async () => {
    try {
      const cached = await idbReadCache(BUILD_PERMITS_CACHE_KEY, BUILD_PERMITS_TTL_MS);
      if (cached) return cached;
    } catch (err) {
      console.warn('IndexedDB read failed for build permits; refetching', err);
    }
    const where = "work_type='Construct New' AND (permit_type!='Accessory Structures')"
      + ` AND issue_date >= '${BUILD_PERMITS_SINCE}'`;
    const params = new URLSearchParams({
      $select: 'issue_date,permit_number,work_type,permit_type,sub_type,street_number,street_name',
      $where: where,
      $limit: '60000',
    });
    const rows = await fetchSoda(`${DEMO_PERMITS_URL}?${params}`);
    if (Array.isArray(rows) && rows.length) {
      idbWriteCache(BUILD_PERMITS_CACHE_KEY, rows).catch((err) =>
        console.warn('IndexedDB write failed for build permits', err)
      );
    }
    return rows || [];
  })();
  _buildPermitsPromise.catch(() => { _buildPermitsPromise = null; });
  return _buildPermitsPromise;
}

/*
 * Redevelopment permits overlay (lib/redevelopmentPermits.js): every
 * Construct New and Demolish permit for the last ten calendar years, with
 * the City's own point. Accessory structures out, but rows with no
 * permit_type kept (the demolition fetch above explains why). ~25,000
 * rows, one request, cached a week. The since-date is 1 January, so the
 * cache key only rolls over once a year.
 */
const REDEV_PERMITS_TTL_MS = 7 * 24 * 60 * 60 * 1000;
let _redevPermitsPromise = null;

export async function fetchRedevelopmentPermits(since) {
  if (_redevPermitsPromise) return _redevPermitsPromise;
  const cacheKey = `wpgRedevPermits:${since}`;
  _redevPermitsPromise = (async () => {
    try {
      const cached = await idbReadCache(cacheKey, REDEV_PERMITS_TTL_MS);
      if (cached) return cached;
    } catch (err) {
      console.warn('IndexedDB read failed for redevelopment permits; refetching', err);
    }
    const where = "work_type in('Construct New','Demolish')"
      + " AND ((permit_type!='Accessory Structures') OR permit_type IS NULL)"
      + ` AND issue_date >= '${since}'`;
    const params = new URLSearchParams({
      $select: 'issue_date,permit_number,work_type,permit_type,sub_type,street_number,street_name,'
        + 'street_type,street_direction,address,neighbourhood_name,dwelling_units_created,dwelling_units_lost,point',
      $where: where,
      $order: 'issue_date',
      $limit: '60000',
    });
    const rows = await fetchSoda(`${DEMO_PERMITS_URL}?${params}`);
    if (Array.isArray(rows) && rows.length) {
      idbWriteCache(cacheKey, rows).catch((err) =>
        console.warn('IndexedDB write failed for redevelopment permits', err)
      );
    }
    return rows || [];
  })();
  _redevPermitsPromise.catch(() => { _redevPermitsPromise = null; });
  return _redevPermitsPromise;
}

/*
 * Development Permits (lib/developmentPermits.js) and Historical Resources
 * (lib/historicalResources.js): one request each (~6,400 and ~730 rows),
 * cached a week in IndexedDB and once per visit in memory.
 */
const POINT_LAYER_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const _pointLayerPromises = new Map();

function fetchPointLayerRows(cacheKey, url) {
  if (_pointLayerPromises.has(cacheKey)) return _pointLayerPromises.get(cacheKey);
  const promise = (async () => {
    try {
      const cached = await idbReadCache(cacheKey, POINT_LAYER_TTL_MS);
      if (cached) return cached;
    } catch (err) {
      console.warn(`IndexedDB read failed for ${cacheKey}; refetching`, err);
    }
    const rows = await fetchSoda(url);
    if (Array.isArray(rows) && rows.length) {
      idbWriteCache(cacheKey, rows).catch((err) => console.warn(`IndexedDB write failed for ${cacheKey}`, err));
    }
    return rows || [];
  })();
  _pointLayerPromises.set(cacheKey, promise);
  promise.catch(() => _pointLayerPromises.delete(cacheKey));
  return promise;
}

/** Raw development-permit rows, without signs, home occupations and sheds. */
export function fetchDevelopmentPermits() {
  const params = new URLSearchParams({
    $select: 'issue_date,application_received_date,permit_number,permit_type,sub_type,work_type,subcategory,'
      + 'street_number,street_name,street_type,street_direction,unit_type,unit_number,neighbourhood_name,'
      + 'dwelling_units_created,dwelling_units_lost,point',
    $where: "permit_type='Development Permits' AND (subcategory!='ACCESSORY STRUCTURE' OR subcategory IS NULL)",
    $order: 'issue_date',
    $limit: '50000',
  });
  return fetchPointLayerRows('wpgDevPermits', `https://data.winnipeg.ca/resource/w842-cdeb.json?${params}`);
}

/** Raw Historical Resources rows (both City lists). */
export function fetchHistoricalResources() {
  const params = new URLSearchParams({
    $select: 'sub_code,street_number,street_name,historical_name,construction_date,date_listed,grade,'
      + 'condition_1,condition_2,summary,long_report_url,short_report_url,report_summary,point',
    $order: ':id',
    $limit: '5000',
  });
  return fetchPointLayerRows('wpgHistoricalResources', `https://data.winnipeg.ca/resource/ptpx-kgiu.json?${params}`);
}

const WPG_STREETS_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const WPG_STREETS_CACHE_KEY = 'wpgStreets';
let _wpgStreetsPromise = null;
export async function fetchWinnipegStreets() {
  if (_wpgStreetsPromise) return _wpgStreetsPromise;
  _wpgStreetsPromise = (async () => {
    try {
      const cached = await idbReadCache(WPG_STREETS_CACHE_KEY, WPG_STREETS_TTL_MS);
      if (cached) return cached;
    } catch (err) {
      console.warn('IndexedDB read failed; falling back to network', err);
    }
    const params = new URLSearchParams({
      $select: 'full_name,type,the_geom',
      $order: 'segment_id',
    });
    const fc = await fetchSodaPaged(ROAD_NETWORK_URL, params, {
      label: 'Winnipeg streets fetch',
    });
    if (isUsableCitywideFc(fc, 'Winnipeg streets', ROAD_NETWORK_URL)) {
      idbWriteCache(WPG_STREETS_CACHE_KEY, fc).catch((err) =>
        console.warn('IndexedDB write failed for wpgStreets', err)
      );
    }
    return fc;
  })();
  _wpgStreetsPromise.catch(() => { _wpgStreetsPromise = null; });
  return _wpgStreetsPromise;
}

export async function fetchZoningOverlap(parcelFc) {
  const key = parcelSetCacheKey(parcelFc);
  if (key && ZONING_CACHE.has(key)) {
    // Cache hit — return a shallow clone so callers can freely mutate
    // the FC without poisoning the cache.
    const cached = ZONING_CACHE.get(key);
    return { type: 'FeatureCollection', features: [...cached.features] };
  }

  // Opportunistic citywide cache: if the IndexedDB cache is fresh, we
  // already have every zoning polygon in memory after the first read,
  // so we can filter to the parcel-set bbox in-process and skip the
  // per-parcel within_box round-trips entirely. Falls back to the
  // network fetch when the cache is cold or unreachable.
  let fc = null;
  try {
    const cityCached = await idbReadCache(CITY_ZONING_CACHE_KEY, CITY_ZONING_TTL_MS);
    if (cityCached?.features?.length) {
      fc = filterZonesToParcelBbox(cityCached, parcelFc);
    }
  } catch { /* IDB unavailable; fall through to per-parcel fetch */ }

  if (!fc) {
    // `intersects`, not `within_box`: a zoning district is far larger than
    // the lot it governs, so a containment query returns the small
    // neighbouring districts and drops the one the parcel is actually in.
    // On the Border St warehouse it answered with six R1-M single-family
    // polygons and not one of the M2 districts covering the site, so the
    // area-weighted columns came back blank — but only until the citywide
    // cache warmed, which is what made it invisible: the same search gave
    // different answers on a first visit and a second.
    fc = await fetchPerFeatureBboxIntersects({
      baseUrl: ZONING_URL,
      geomColumn: 'location',
      select: 'id,zoning,short_description,long_description,map_colour,location',
      dedupeKey: 'id',
      fc: parcelFc,
    });
  }

  if (key) {
    ZONING_CACHE.set(key, fc);
    // Trim the oldest entries when over the cap. JS Maps preserve
    // insertion order so .keys().next() is the oldest.
    while (ZONING_CACHE.size > ZONING_CACHE_MAX) {
      ZONING_CACHE.delete(ZONING_CACHE.keys().next().value);
    }
  }
  return fc;
}

/**
 * Filter a citywide zoning FC down to only the polygons whose bbox
 * overlaps the parcel set's bbox (with a 150m pad on each side, same
 * pattern as the SoQL within_box query). Cheap O(N) over ~18K rows.
 */
function filterZonesToParcelBbox(cityFc, parcelFc) {
  if (!parcelFc?.features?.length) {
    return { type: 'FeatureCollection', features: [] };
  }
  let pMinLon, pMinLat, pMaxLon, pMaxLat;
  try { [pMinLon, pMinLat, pMaxLon, pMaxLat] = bbox(parcelFc); }
  catch { return { type: 'FeatureCollection', features: cityFc.features }; }
  const PAD = 0.002;
  pMinLon -= PAD; pMinLat -= PAD;
  pMaxLon += PAD; pMaxLat += PAD;

  const features = [];
  for (const z of cityFc.features) {
    try {
      const [zMinLon, zMinLat, zMaxLon, zMaxLat] = bbox(z);
      if (zMaxLon < pMinLon || zMinLon > pMaxLon) continue;
      if (zMaxLat < pMinLat || zMinLat > pMaxLat) continue;
      features.push(z);
    } catch { /* skip malformed */ }
  }
  return { type: 'FeatureCollection', features };
}

// ---------- IndexedDB helpers (`wpsCache` DB, single `cache` store) ----------

const IDB_DB_NAME = 'wpsCache';
const IDB_STORE = 'cache';
let _idbOpenPromise = null;

function idbOpen() {
  if (_idbOpenPromise) return _idbOpenPromise;
  _idbOpenPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('indexedDB not available'));
      return;
    }
    const req = indexedDB.open(IDB_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('indexedDB open blocked'));
  });
  // Reset the singleton on failure so a later attempt can re-open.
  _idbOpenPromise.catch(() => { _idbOpenPromise = null; });
  return _idbOpenPromise;
}

async function idbReadCache(key, ttlMs) {
  const db = await idbOpen();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readonly');
    const req = tx.objectStore(IDB_STORE).get(key);
    req.onsuccess = () => {
      const entry = req.result;
      if (!entry || typeof entry !== 'object' || !('t' in entry) || !('v' in entry)) {
        resolve(null);
        return;
      }
      if (Date.now() - entry.t > ttlMs) { resolve(null); return; }
      resolve(entry.v);
    };
    req.onerror = () => reject(req.error);
  });
}

async function idbWriteCache(key, value) {
  const db = await idbOpen();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    const req = tx.objectStore(IDB_STORE).put({ v: value, t: Date.now() }, key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

/**
 * Build a stable cache key for a parcel set: the sorted, rounded bboxes
 * of every feature joined into one string. Two searches that produce the
 * same parcel polygons (in any order) generate the same key.
 *
 * Returns null for empty input — callers skip the cache entirely.
 */
function parcelSetCacheKey(fc) {
  if (!fc?.features?.length) return null;
  const parts = [];
  for (const f of fc.features) {
    try {
      const [a, b, c, d] = bbox(f);
      // 5 decimal places ≈ ~1m at this latitude — far tighter than any
      // realistic difference between two "same-ness" parcel sets.
      parts.push(`${a.toFixed(5)},${b.toFixed(5)},${c.toFixed(5)},${d.toFixed(5)}`);
    } catch { /* skip a single bad feature; remaining set still keys stably */ }
  }
  parts.sort();
  return parts.join('|');
}

// ---------- Historical (as-of-date) overlay — CDN fetchers ----------
//
// Since 2026-09-14 the parcel + survey polygons stream from per-snapshot
// PMTiles archives on R2 (r/build_historical_tiles.R, lib/historicalTiles.js);
// these fetchers now serve the index, the per-neighbourhood lineage files and
// the whole-city as-of zoning.
//
// The historical shards + lineage live in the data-only repo
// jayschellenberg/wpg-parcel-history, served free via the jsDelivr CDN. The URL
// is PINNED to an immutable commit SHA — never @main: jsDelivr's branch-HEAD
// view lags per-file and purging doesn't fix it, whereas a commit SHA is served
// correctly + instantly. Bump HISTORICAL_CDN on every republish of
// wpg-parcel-history (rebuild the shards, push, copy the new SHA here).
const HISTORICAL_CDN =
  'https://cdn.jsdelivr.net/gh/jayschellenberg/wpg-parcel-history@a1e516f16fc7dc5ad12918c89eaed5d348e6ad76';

// The pinned revision, for the Data Status dialog's archive row.
export const HISTORICAL_PIN = HISTORICAL_CDN;

// Branch-HEAD index, used ONLY by the staleness backstop below (never for shard
// data — the data path pins a SHA precisely because jsDelivr's @main view lags).
// Same jsDelivr origin as the pin, so no CSP change.
const HISTORICAL_HEAD_INDEX =
  'https://cdn.jsdelivr.net/gh/jayschellenberg/wpg-parcel-history@main/index.json';

// Self-invalidating cache: a hard refresh does NOT clear IndexedDB, so a stale
// shard would otherwise persist for weeks. Every cache key embeds HIST_VER
// (derived from the pinned SHA), so bumping the SHA on republish changes every
// key and clients auto-refetch — no manual cache-version bumps, ever.
const HIST_VER = HISTORICAL_CDN.slice(-12);
const HISTORICAL_INDEX_TTL_MS = 24 * 60 * 60 * 1000;        // 1 day (discovery)
const HISTORICAL_LONG_TTL_MS  = 30 * 24 * 60 * 60 * 1000;   // 30 days (immutable within a SHA)

async function fetchHistJson(path) {
  try {
    const res = await fetch(`${HISTORICAL_CDN}/${path}`);
    if (!res.ok) return null;          // 404 (e.g. a neighbourhood with no shard) → null
    return await res.json();
  } catch { return null; }
}

async function fetchHistCached(path, key, ttlMs) {
  const cached = await idbReadCache(key, ttlMs).catch(() => null);
  if (cached) return cached;
  const data = await fetchHistJson(path);
  if (data) await idbWriteCache(key, data).catch(() => {});
  return data;
}

// Audit H-1 — silent-staleness backstop for the MANUAL pin. HISTORICAL_CDN is
// bumped by hand on every shard republish; forgetting it serves stale shards
// forever (the pin is immutable, and the scheduled-download email only *reminds*
// you to rebuild — nothing enforces it). Compare the pinned index's `generated`
// timestamp against branch-HEAD's and warn in the console when HEAD is strictly
// newer. jsDelivr's @main view can lag a few hours, so this is eventually-
// correct and NEVER a false alarm (it only fires when head > pin). Console-only
// ops signal — invisible to normal users. Alternative considered: patch the SHA
// into soda.js from the publish step, but the shard commit SHA doesn't exist
// until after that repo is committed, so a runtime check is the robust catch-all.
let _historicalStalenessChecked = false;

/** True only when both timestamps parse AND `head` is strictly newer than
 *  `pinned`. Pure + exported so the comparison logic is unit-tested. */
export function isHistoricalPinStale(pinnedGenerated, headGenerated) {
  const p = Date.parse(pinnedGenerated);
  const h = Date.parse(headGenerated);
  return Number.isFinite(p) && Number.isFinite(h) && h > p;
}

async function warnIfHistoricalPinStale(pinnedIndex) {
  if (_historicalStalenessChecked) return;          // once per session
  _historicalStalenessChecked = true;
  const pinnedGenerated = pinnedIndex?.generated;
  if (!pinnedGenerated) return;
  try {
    const res = await fetch(HISTORICAL_HEAD_INDEX, { cache: 'no-store' });
    if (!res.ok) return;
    const head = await res.json();
    if (isHistoricalPinStale(pinnedGenerated, head?.generated)) {
      console.warn(
        `[historical] wpg-parcel-history was republished (${head.generated}) but the app pin `
        + `is older (${pinnedGenerated}). Bump HISTORICAL_CDN in web/src/soda.js to the latest `
        + `commit SHA and redeploy, or the overlay keeps serving stale shards.`
      );
    }
  } catch { /* best-effort ops signal; network/parse failures are non-fatal */ }
}

/** Discovery index: which snapshots exist + each layer's source date. */
export async function fetchHistoricalIndex() {
  const idx = await fetchHistCached('index.json', `wpg_hist_${HIST_VER}_index`, HISTORICAL_INDEX_TTL_MS);
  warnIfHistoricalPinStale(idx);   // fire-and-forget staleness backstop (audit H-1)
  return idx;
}

/** A snapshot's manifest — provenance + per-neighbourhood counts. */
export function fetchHistoricalManifest(snap) {
  return fetchHistCached(`${snap}/manifest.json`, `wpg_hist_${HIST_VER}_man_${snap}`, HISTORICAL_LONG_TTL_MS);
}

/** Historical zoning now streams from the snapshot's tile archive, but the
 *  browser used to cache each snapshot's whole zoning.json (~12 MB) in
 *  IndexedDB under `wpg_hist_<ver>_<snap>_zoning`, and nothing evicts cache
 *  entries. Delete any such keys once per page load; fire-and-forget. */
let _histZoningPurged = false;
export async function purgeHistoricalZoningCache() {
  if (_histZoningPurged) return;
  _histZoningPurged = true;
  try {
    const db = await idbOpen();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const req = tx.objectStore(IDB_STORE).openKeyCursor();
      req.onsuccess = () => {
        const cur = req.result;
        if (!cur) return;
        const k = String(cur.key);
        if (k.startsWith('wpg_hist_') && k.endsWith('_zoning')) tx.objectStore(IDB_STORE).delete(cur.key);
        cur.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch { /* cache housekeeping only */ }
}

// One neighbourhood's assessment parcels as they stood on a snapshot date:
// the record and outline Property Search shows under an as-of date
// (lib/asOfSearch.js). About 2 MB apiece, so kept in memory for the session
// rather than in IndexedDB; a failed fetch is retried on the next search.
const histParcelShards = new Map();
export function fetchHistoricalParcelShard(snap, slug) {
  const key = `${snap}/${slug}`;
  if (!histParcelShards.has(key)) {
    const p = fetchHistJson(`${snap}/parcels/${slug}.json`);
    histParcelShards.set(key, p);
    p.then((fc) => { if (!fc) histParcelShards.delete(key); });
  }
  return histParcelShards.get(key);
}

/** Lineage for one neighbourhood. dir = 'lineage' (assessment, by roll_number) |
 *  'survey-lineage' (survey, by survey_id). Returns { events, by_roll |
 *  by_survey_id, ... }. */
export function fetchHistoricalLineage(dir, slug) {
  return fetchHistCached(`${dir}/${slug}.json`,
    `wpg_hist_${HIST_VER}_${dir}_${slug}`, HISTORICAL_LONG_TTL_MS);
}

/**
 * Fetch traffic-volume overlays:
 *   - midblock traffic counts joined onto road-network line geometry
 *   - permanent count stations as point markers using the latest 24h window
 *
 * Midblock counts are cached longer because the aggregate+join is the expensive
 * part and the underlying portable studies update slowly. Permanent stations
 * are fetched fresh so their 24h totals stay current.
 */
export async function fetchTrafficVolumes() {
  const [linesResult, stationsResult] = await Promise.allSettled([
    fetchTrafficVolumeLines(),
    fetchPermanentTrafficStations(),
  ]);

  if (linesResult.status === 'rejected' && stationsResult.status === 'rejected') {
    throw linesResult.reason || stationsResult.reason;
  }
  if (linesResult.status === 'rejected') {
    console.warn('traffic line overlay failed', linesResult.reason);
  }
  if (stationsResult.status === 'rejected') {
    console.warn('traffic station overlay failed', stationsResult.reason);
  }

  return {
    lines: linesResult.status === 'fulfilled' ? linesResult.value : featureCollection([]),
    stations: stationsResult.status === 'fulfilled' ? stationsResult.value : featureCollection([]),
  };
}

async function fetchTrafficVolumeLines() {
  try {
    const cached = await idbReadCache(TRAFFIC_CACHE_KEY, TRAFFIC_CACHE_TTL_MS);
    if (cached?.features) return cached;
  } catch (err) {
    console.warn('traffic cache read failed; rebuilding', err);
  }

  const [countRows, roadFc] = await Promise.all([
    fetchMidblockTrafficStudyRows(),
    fetchRoadNetwork(),
  ]);
  // Every study for every corridor is already in hand (the daily aggregate
  // is the whole dataset, 1997 onward), so the per-year history costs no
  // second fetch: group the studies by corridor, then by year.
  const corridorSeries = buildCorridorYearSeries(countRows);
  const latestRows = latestTrafficRowsByCorridor(countRows, corridorSeries);
  const roadIndex = buildRoadIndex(roadFc);
  const fc = featureCollection(buildTrafficLineFeatures(latestRows, roadIndex), {
    source: 'Midblock Traffic Counts + Road Network',
    generated_at: new Date().toISOString(),
  });

  idbWriteCache(TRAFFIC_CACHE_KEY, fc).catch((err) =>
    console.warn('traffic cache write failed', err)
  );
  return fc;
}

async function fetchMidblockTrafficStudyRows() {
  const params = new URLSearchParams({
    $select: [
      'study_id',
      'street',
      'street_from',
      'street_to',
      'location_description',
      'date_trunc_ymd(count_date)',
      'sum(count_15_minutes)',
      'count(*)',
    ].join(','),
    $group: 'study_id,street,street_from,street_to,location_description,date_trunc_ymd(count_date)',
    // Order by the FULL group key, newest-date first. Date alone is shared by
    // many studies, and this aggregate pages through >60k grouped rows —
    // $offset paging over a non-unique order can drop or duplicate rows
    // between pages (duplicates get SUMMED downstream, inflating volumes).
    // latestTrafficRowsByCorridor only needs date DESC as the leading key.
    $order: 'date_trunc_ymd_count_date DESC,study_id,street,street_from,street_to,location_description',
  });
  const { rows } = await fetchSodaRowsPaged(MIDBLOCK_TRAFFIC_COUNTS_URL, params, {
    label: 'Midblock traffic-count daily aggregate',
  });
  return aggregateMidblockStudyRows(rows);
}

function aggregateMidblockStudyRows(rows) {
  const byStudy = new Map();
  for (const row of rows) {
    const countDate = row.date_trunc_ymd_count_date || row.count_date;
    const key = [
      row.study_id,
      normalizeStreetName(row.street),
      normalizeStreetName(row.street_from),
      normalizeStreetName(row.street_to),
      row.location_description || '',
    ].join('|');
    if (!byStudy.has(key)) {
      byStudy.set(key, {
        study_id: row.study_id,
        street: row.street,
        street_from: row.street_from,
        street_to: row.street_to,
        location_description: row.location_description,
        min_count_date: countDate,
        max_count_date: countDate,
        sum_count_15_minutes: 0,
        count: 0,
        _dateSet: new Set(),
      });
    }
    const entry = byStudy.get(key);
    const total = Number(row.sum_count_15_minutes);
    if (Number.isFinite(total)) entry.sum_count_15_minutes += total;
    const intervals = Number(row.count);
    if (Number.isFinite(intervals)) entry.count += intervals;
    if (countDate) {
      entry._dateSet.add(countDate);
      if (!entry.min_count_date || Date.parse(countDate) < Date.parse(entry.min_count_date)) {
        entry.min_count_date = countDate;
      }
      if (!entry.max_count_date || Date.parse(countDate) > Date.parse(entry.max_count_date)) {
        entry.max_count_date = countDate;
      }
    }
  }

  return [...byStudy.values()].map((entry) => {
    const sample_day_count = entry._dateSet.size || 1;
    delete entry._dateSet;
    return { ...entry, sample_day_count };
  });
}

async function fetchRoadNetwork() {
  const params = new URLSearchParams({
    $select: 'segment_id,full_name,st_name,st_type,st_dir,from_right,to_right,from_left,to_left,type,the_geom',
    $order: 'segment_id',
  });
  return fetchSodaPaged(ROAD_NETWORK_URL, params, {
    label: 'Road network fetch',
  });
}

/**
 * Corridor key → per-year series ({year, avg, total, days, studies}[],
 * ascending) from the study-level aggregate rows. A study's year is the
 * year of its last count day (studies do not straddle New Year in
 * practice); its days are the distinct count dates, so a year that holds
 * two studies averages over both. From/to occasionally swap between
 * studies of one corridor, which trafficCorridorKey's sorted pair absorbs.
 */
function buildCorridorYearSeries(rows) {
  const entriesByKey = new Map();
  for (const row of rows) {
    const key = trafficCorridorKey(row);
    if (!key) continue;
    const year = new Date(row.max_count_date || row.min_count_date || '').getFullYear();
    if (!Number.isFinite(year)) continue;
    if (!entriesByKey.has(key)) entriesByKey.set(key, []);
    entriesByKey.get(key).push({
      year,
      total: Number(row.sum_count_15_minutes),
      days: trafficStudyDayCount(row),
      studies: 1,
    });
  }
  const out = new Map();
  for (const [key, entries] of entriesByKey) out.set(key, yearSeriesFromEntries(entries));
  return out;
}

function latestTrafficRowsByCorridor(rows, corridorSeries = new Map()) {
  const seen = new Set();
  const out = [];
  for (const row of rows) {
    const key = trafficCorridorKey(row);
    if (!key || seen.has(key)) continue;
    const avg = averageDailyVolume(row);
    if (!Number.isFinite(avg) || avg <= 0) continue;
    seen.add(key);
    row._avgDailyVolume = Math.round(avg);
    row._sampleDays = trafficStudyDayCount(row);
    row._series = corridorSeries.get(key) || [];
    out.push(row);
  }
  return out;
}

function buildTrafficLineFeatures(rows, roadIndex) {
  const bySegment = new Map();
  const endpointCache = new Map();

  for (const row of rows) {
    const features = buildTrafficCorridorFeatures(row, roadIndex, endpointCache);
    for (const feature of features) {
      const key = feature.properties.segment_id
        ? `segment:${feature.properties.segment_id}`
        : `study:${feature.properties.study_id}`;
      const existing = bySegment.get(key);
      if (!existing || newerTrafficFeature(feature, existing)) {
        bySegment.set(key, feature);
      }
    }
  }

  return [...bySegment.values()];
}

function buildTrafficCorridorFeatures(row, roadIndex, endpointCache) {
  const mainKey = normalizeStreetName(row.street);
  const mainGroup = roadIndex.get(mainKey);
  if (!mainGroup) return [];

  const fromPoint = findStreetCrossing(mainGroup, row.street_from, roadIndex, endpointCache);
  const toPoint = findStreetCrossing(mainGroup, row.street_to, roadIndex, endpointCache);
  if (!fromPoint || !toPoint || distanceSq(fromPoint, toPoint) < 1e-12) return [];

  const props = trafficLineProperties(row);
  const maxDist = corridorToleranceDeg(fromPoint, toPoint);
  const features = [];
  for (const roadFeature of mainGroup.features) {
    if (!roadFeatureWithinCorridor(roadFeature, fromPoint, toPoint, maxDist)) continue;
    features.push({
      type: 'Feature',
      geometry: roadFeature.geometry,
      properties: {
        ...props,
        segment_id: roadFeature.properties?.segment_id ?? null,
        road_name: roadFeature.properties?.full_name ?? row.street,
        match_type: 'road segment',
      },
    });
  }

  // Fallback: if the endpoints were found but no same-street segment midpoint
  // fell between them, draw a straight reference line. Rare, but better than
  // hiding a valid count because the road-network geometry is oddly split.
  if (!features.length) {
    features.push({
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: [fromPoint, toPoint] },
      properties: { ...props, segment_id: null, road_name: row.street, match_type: 'approximate corridor' },
    });
  }
  return features;
}

function trafficLineProperties(row) {
  const avg = row._avgDailyVolume;
  return {
    traffic_kind: 'midblock',
    study_id: row.study_id,
    street: row.street,
    street_from: row.street_from,
    street_to: row.street_to,
    location_description: row.location_description,
    avg_daily_volume: avg,
    volume_label: shortTrafficVolume(avg),
    volume_text: Number(avg).toLocaleString('en-US'),
    count_start: row.min_count_date,
    count_end: row.max_count_date,
    sample_days: row._sampleDays,
    interval_count: Number(row.count) || null,
    source_name: 'Midblock Traffic Counts',
    // History. A JSON string, because MapLibre flattens nested objects on
    // the way through a feature's properties anyway; parseSeries reads it
    // back in the popup. Growth wants at least two sample days at each
    // endpoint so a one-day study cannot set the trend.
    series: JSON.stringify(row._series || []),
    series_years: (row._series || []).length,
    latest_year: row._series?.length ? row._series[row._series.length - 1].year : null,
    growth_pct_yr: annualizedGrowth(row._series, { minDays: 2 })?.pct ?? null,
  };
}

function newerTrafficFeature(a, b) {
  const da = Date.parse(a.properties?.count_end || '');
  const db = Date.parse(b.properties?.count_end || '');
  if (Number.isFinite(da) && Number.isFinite(db) && da !== db) return da > db;
  return Number(a.properties?.avg_daily_volume || 0) > Number(b.properties?.avg_daily_volume || 0);
}

async function fetchPermanentTrafficStations() {
  const latestParams = new URLSearchParams({ $select: 'max(timestamp)' });
  const { rows: latestRows } = await fetchSodaRowsPaged(PERMANENT_TRAFFIC_COUNTS_URL, latestParams, {
    label: 'Permanent traffic station latest timestamp',
  });
  const latest = latestRows[0]?.max_timestamp;
  if (!latest) return featureCollection([]);

  const end = new Date(latest);
  const start = new Date(end.getTime() - (24 * 60 * 60 * 1000) + (15 * 60 * 1000));
  const where = `timestamp >= '${sodaDateTime(start)}' AND timestamp <= '${sodaDateTime(end)}'`;
  const params = new URLSearchParams({
    $select: 'site,location,min(timestamp),max(timestamp),sum(total),count(*)',
    $where: where,
    $group: 'site,location',
    $order: 'site',
  });
  const [{ rows }, seriesBySite] = await Promise.all([
    fetchSodaRowsPaged(PERMANENT_TRAFFIC_COUNTS_URL, params, {
      label: 'Permanent traffic station 24h aggregate',
    }),
    fetchStationYearSeries().catch((err) => {
      console.warn('traffic station history failed (non-fatal)', err);
      return new Map();
    }),
  ]);

  const features = rows
    .filter((row) => row.location?.coordinates?.length === 2)
    .map((row) => {
      const avg = Math.round(Number(row.sum_total) / Math.max(trafficSampleDays({
        min_count_date: row.min_timestamp,
        max_count_date: row.max_timestamp,
      }), 1));
      const series = seriesBySite.get(row.site) || [];
      // A station year is a true annual average only with near-complete
      // coverage; the growth endpoints hold to the same bar.
      const full = latestFullYear(series);
      return {
        type: 'Feature',
        geometry: row.location,
        properties: {
          traffic_kind: 'station',
          site: row.site,
          avg_daily_volume: avg,
          volume_label: shortTrafficVolume(avg),
          volume_text: Number(avg).toLocaleString('en-US'),
          count_start: row.min_timestamp,
          count_end: row.max_timestamp,
          interval_count: Number(row.count) || null,
          source_name: 'Permanent Count Station Traffic Counts',
          series: JSON.stringify(series),
          series_years: series.length,
          latest_year: series.length ? series[series.length - 1].year : null,
          aadt: full?.avg ?? null,
          aadt_year: full?.year ?? null,
          growth_pct_yr: annualizedGrowth(series, { minDays: FULL_YEAR_MIN_DAYS })?.pct ?? null,
        },
      };
    });
  return featureCollection(features, { source: 'Permanent Count Station Traffic Counts' });
}

/**
 * Site → per-year series for the permanent stations: one grouped query
 * over the whole dataset (eight sites since late 2019, ~60 rows), cached
 * for the traffic TTL. `days` is the distinct count dates, so
 * total / days is a daily average whatever the coverage; the caller
 * decides which years are complete enough to call AADT.
 */
async function fetchStationYearSeries() {
  try {
    const cached = await idbReadCache(TRAFFIC_STATION_SERIES_CACHE_KEY, TRAFFIC_CACHE_TTL_MS);
    if (Array.isArray(cached)) return new Map(cached);
  } catch (err) {
    console.warn('traffic station series cache read failed; refetching', err);
  }
  const params = new URLSearchParams({
    $select: 'site,date_extract_y(timestamp) AS yr,sum(total) AS total,count(distinct date_trunc_ymd(timestamp)) AS days',
    $group: 'site,yr',
    $order: 'site,yr',
  });
  const { rows } = await fetchSodaRowsPaged(PERMANENT_TRAFFIC_COUNTS_URL, params, {
    label: 'Permanent traffic station yearly series',
  });
  const entriesBySite = new Map();
  for (const row of rows) {
    if (!row.site) continue;
    if (!entriesBySite.has(row.site)) entriesBySite.set(row.site, []);
    entriesBySite.get(row.site).push({ year: row.yr, total: row.total, days: row.days, studies: 1 });
  }
  const out = new Map();
  for (const [site, entries] of entriesBySite) out.set(site, yearSeriesFromEntries(entries));
  idbWriteCache(TRAFFIC_STATION_SERIES_CACHE_KEY, [...out]).catch((err) =>
    console.warn('traffic station series cache write failed', err)
  );
  return out;
}

function buildRoadIndex(roadFc) {
  const index = new Map();
  for (const feature of roadFc.features || []) {
    if (!feature.geometry) continue;
    const segments = flattenLineSegments(feature);
    if (!segments.length) continue;
    const aliases = roadNameAliases(feature.properties || {});
    for (const key of aliases) {
      if (!key) continue;
      if (!index.has(key)) index.set(key, { key, features: [], segments: [] });
      const group = index.get(key);
      group.features.push(feature);
      for (const seg of segments) group.segments.push({ ...seg, feature });
    }
  }
  return index;
}

function roadNameAliases(p) {
  const aliases = new Set();
  aliases.add(normalizeStreetName(p.full_name));
  aliases.add(normalizeStreetName([p.st_name, p.st_type, p.st_dir].filter(Boolean).join(' ')));
  aliases.add(normalizeStreetName([p.st_name, p.st_type].filter(Boolean).join(' ')));
  aliases.add(normalizeStreetName(p.st_name));
  aliases.delete('');
  return aliases;
}

function findStreetCrossing(mainGroup, crossStreet, roadIndex, cache) {
  const crossKey = normalizeStreetName(crossStreet);
  if (!crossKey) return null;
  const cacheKey = `${mainGroup.key}|${crossKey}`;
  if (cache.has(cacheKey)) return cache.get(cacheKey);
  const crossGroup = roadIndex.get(crossKey);
  if (!crossGroup) {
    cache.set(cacheKey, null);
    return null;
  }

  let best = null;
  for (const mainSeg of mainGroup.segments) {
    for (const crossSeg of crossGroup.segments) {
      const intersectPoint = segmentIntersection(mainSeg.a, mainSeg.b, crossSeg.a, crossSeg.b);
      if (intersectPoint) {
        cache.set(cacheKey, intersectPoint);
        return intersectPoint;
      }
      const candidate = closestMainPointToSegment(mainSeg, crossSeg);
      if (!best || candidate.distSq < best.distSq) best = candidate;
    }
  }

  const snapLimit = 0.0012; // roughly 85m at Winnipeg latitude
  const point = best && best.distSq <= snapLimit * snapLimit ? best.point : null;
  cache.set(cacheKey, point);
  return point;
}

function roadFeatureWithinCorridor(feature, a, b, maxDist) {
  const center = featureCenter(feature);
  if (!center) return false;
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return false;
  const t = ((center[0] - a[0]) * dx + (center[1] - a[1]) * dy) / lenSq;
  if (t < -0.04 || t > 1.04) return false;
  const proj = [a[0] + dx * t, a[1] + dy * t];
  return Math.sqrt(distanceSq(center, proj)) <= maxDist;
}

function featureCenter(feature) {
  try {
    const [minLon, minLat, maxLon, maxLat] = bbox(feature);
    return [(minLon + maxLon) / 2, (minLat + maxLat) / 2];
  } catch {
    return null;
  }
}

function corridorToleranceDeg(a, b) {
  const len = Math.sqrt(distanceSq(a, b));
  return Math.min(0.01, Math.max(0.002, len * 0.18));
}

function flattenLineSegments(feature) {
  const geom = feature.geometry;
  const lines = [];
  if (geom.type === 'LineString') {
    lines.push(geom.coordinates);
  } else if (geom.type === 'MultiLineString') {
    lines.push(...geom.coordinates);
  }
  const segments = [];
  for (const line of lines) {
    for (let i = 0; i < line.length - 1; i++) {
      const a = line[i];
      const b = line[i + 1];
      if (Array.isArray(a) && Array.isArray(b)) segments.push({ a, b });
    }
  }
  return segments;
}

function segmentIntersection(a, b, c, d) {
  const x1 = a[0], y1 = a[1];
  const x2 = b[0], y2 = b[1];
  const x3 = c[0], y3 = c[1];
  const x4 = d[0], y4 = d[1];
  const denom = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4);
  if (Math.abs(denom) < 1e-14) return null;
  const px = ((x1 * y2 - y1 * x2) * (x3 - x4) - (x1 - x2) * (x3 * y4 - y3 * x4)) / denom;
  const py = ((x1 * y2 - y1 * x2) * (y3 - y4) - (y1 - y2) * (x3 * y4 - y3 * x4)) / denom;
  const eps = 1e-10;
  if (px < Math.min(x1, x2) - eps || px > Math.max(x1, x2) + eps) return null;
  if (py < Math.min(y1, y2) - eps || py > Math.max(y1, y2) + eps) return null;
  if (px < Math.min(x3, x4) - eps || px > Math.max(x3, x4) + eps) return null;
  if (py < Math.min(y3, y4) - eps || py > Math.max(y3, y4) + eps) return null;
  return [px, py];
}

function closestMainPointToSegment(mainSeg, crossSeg) {
  const candidates = [
    closestPointOnSegment(crossSeg.a, mainSeg.a, mainSeg.b),
    closestPointOnSegment(crossSeg.b, mainSeg.a, mainSeg.b),
    { point: mainSeg.a, distSq: distanceSq(mainSeg.a, closestPointOnSegment(mainSeg.a, crossSeg.a, crossSeg.b).point) },
    { point: mainSeg.b, distSq: distanceSq(mainSeg.b, closestPointOnSegment(mainSeg.b, crossSeg.a, crossSeg.b).point) },
  ];
  candidates[0].distSq = distanceSq(candidates[0].point, crossSeg.a);
  candidates[1].distSq = distanceSq(candidates[1].point, crossSeg.b);
  return candidates.sort((a, b) => a.distSq - b.distSq)[0];
}

function closestPointOnSegment(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return { point: a, distSq: distanceSq(p, a) };
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lenSq));
  const point = [a[0] + dx * t, a[1] + dy * t];
  return { point, distSq: distanceSq(p, point) };
}

function distanceSq(a, b) {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  return dx * dx + dy * dy;
}

function averageDailyVolume(row) {
  const total = Number(row.sum_count_15_minutes);
  const days = trafficStudyDayCount(row);
  return Number.isFinite(total) && days > 0 ? total / days : null;
}

function trafficStudyDayCount(row) {
  const days = Number(row.sample_day_count ?? row.count_distinct_count_date);
  if (Number.isFinite(days) && days > 0) return days;
  return trafficSampleDays(row);
}

function trafficSampleDays(row) {
  const start = Date.parse(row.min_count_date || row.min_timestamp || '');
  const end = Date.parse(row.max_count_date || row.max_timestamp || '');
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 1;
  const ms = Math.max(15 * 60 * 1000, end - start + 15 * 60 * 1000);
  return Math.round((ms / (24 * 60 * 60 * 1000)) * 100) / 100;
}

function trafficCorridorKey(row) {
  const street = normalizeStreetName(row.street);
  const a = normalizeStreetName(row.street_from);
  const b = normalizeStreetName(row.street_to);
  if (!street || !a || !b) return null;
  return `${street}|${[a, b].sort().join('|')}`;
}

const STREET_TYPE_ALIASES = {
  AVENUE: 'AVE',
  AV: 'AVE',
  BAY: 'BAY',
  BOULEVARD: 'BLVD',
  BVD: 'BLVD',
  CIRCLE: 'CIR',
  CLOSE: 'CL',
  CL: 'CL',
  CRESCENT: 'CRES',
  CRESC: 'CRES',
  COURT: 'CRT',
  CT: 'CRT',
  DRIVE: 'DR',
  HIGHWAY: 'HWY',
  LANE: 'LN',
  PARKWAY: 'PKWY',
  PLACE: 'PL',
  ROAD: 'RD',
  SAINT: 'ST',
  STREET: 'ST',
  TERRACE: 'TER',
  TRAIL: 'TRL',
  WAY: 'WY',
  WY: 'WY',
};

function normalizeStreetName(raw) {
  if (!raw) return '';
  return String(raw)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['’]/g, '')
    .replace(/&/g, ' AND ')
    .replace(/[^A-Za-z0-9]+/g, ' ')
    .trim()
    .toUpperCase()
    .split(/\s+/)
    .filter(Boolean)
    .map((token) => STREET_TYPE_ALIASES[token] || token)
    .join(' ');
}

function shortTrafficVolume(n) {
  const value = Number(n);
  if (!Number.isFinite(value)) return '';
  if (value >= 10000) return `${Math.round(value / 1000)}k`;
  if (value >= 1000) return `${Math.round(value / 100) / 10}k`;
  return String(Math.round(value));
}

function sodaDateTime(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
    + `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/**
 * Fetch the combined "Secondary Plans" overlay — the union of two
 * OurWinnipeg datasets per the City's own metadata definitions:
 *
 *   - OurWPG Precinct (xh28-4smq, 5 polygons) — "Precincts define the
 *     geographic boundaries of these plans" for new-community development.
 *     Each carries `precinct_name` ("B", "D", "S", "U", "V").
 *   - OurWPG Major Redevelopment Site (piz6-n3at, 11 polygons) —
 *     "Secondary plans to guide the area's transformation must be
 *     adopted by Council prior to development." Each carries
 *     `feature_name` (e.g. "Ravelston and Plessis", "Public Markets").
 *
 * Each feature is tagged with a `plan_kind` discriminator so popups +
 * labels can distinguish Precinct vs Major Redevelopment.
 */
export async function fetchSecondaryPlans() {
  const [precincts, redev] = await Promise.all([
    fetchAllAndCache('secondaryPlanPrecincts', SECONDARY_PLAN_PRECINCT_URL),
    fetchAllAndCache('secondaryPlanRedev',     SECONDARY_PLAN_REDEV_URL),
  ]);
  const features = [];
  for (const f of precincts.features) features.push(tagPlanKind(f, 'Precinct'));
  for (const f of redev.features)     features.push(tagPlanKind(f, 'Major Redevelopment'));
  return { type: 'FeatureCollection', features };
}

/** Stamp a `plan_kind` on each Secondary Plans feature so the layer
 *  paint expression can pick a colour and the popup can label it. */
function tagPlanKind(feature, kind) {
  feature.properties = feature.properties || {};
  feature.properties.plan_kind = kind;
  return feature;
}

/**
 * Fetch the Infill Area overlay: ONE feature collection carrying two
 * kinds of feature, told apart by `kind`, so a single source / toggle
 * drives both sets of layers.
 *
 *   kind 'outer'  the OurWinnipeg "Mature Community" boundary (5guk-f7xw,
 *                 Open Data, five polygons, no attributes) — the envelope
 *                 inside which the Residential Infill Guidelines apply.
 *   kind 'class'  the City's six-way split from the legacy Property Map
 *                 (Area 1 / Area 2, each plain, Airport PDO or Secondary
 *                 Plan), traced from the WMS raster at ~1 m by
 *                 web/scripts/build-infill-areas.py; properties `area`,
 *                 `variant`, `title`, `fill`, `line`.
 *
 * The split ships as a static asset; if it is missing (a fork that has
 * not run the trace) the overlay degrades to the outer boundary alone
 * rather than failing.
 */
export async function fetchInfillGuidelineArea() {
  const [outer, classes] = await Promise.all([
    fetchAllAndCache('infillGuideline', INFILL_GUIDELINE_URL),
    fetchStaticGeoJson('infillAreas', INFILL_AREAS_URL).catch((err) => {
      console.warn('Infill Guideline Area split unavailable; outer boundary only', err);
      return { type: 'FeatureCollection', features: [] };
    }),
  ]);
  const tag = (fc, kind) => (fc?.features ?? []).map((f) => ({
    ...f, properties: { ...(f.properties ?? {}), kind },
  }));
  return {
    type: 'FeatureCollection',
    features: [...tag(outer, 'outer'), ...tag(classes, 'class')],
  };
}

/** Named road segments touching a [w, s, e, n] box (the parcel report's
 *  street names; the whole network is not needed for one parcel). */
export async function fetchRoadsInBox([w, s, e, n]) {
  const ring = [[w, s], [e, s], [e, n], [w, n], [w, s]].map((c) => c.join(' ')).join(', ');
  const params = new URLSearchParams({
    $select: 'full_name,the_geom',
    $where: `intersects(the_geom, 'POLYGON((${ring}))')`,
    $limit: '1000',
  });
  const fc = await fetchSoda(`${ROAD_NETWORK_URL}?${params}`);
  return fc?.features || [];
}

/**
 * Fetch the OurWinnipeg Airport Area policy boundary (3nva-2f66) — one
 * polygon around Winnipeg James Armstrong Richardson International and
 * the lands its policies reach.
 *
 * Like the Mature Community boundary, this dataset publishes an `id`
 * and nothing else, so everything the overlay says about itself is
 * written into the app rather than read off a feature.
 */
export async function fetchAirportArea() {
  return fetchAllAndCache('airportArea', AIRPORT_AREA_URL);
}

/**
 * Fetch the Downtown Boundary (c26m-yeye), the CentrePlan 2050 plan area
 * (By-law 72/2024). One polygon with an `id` and nothing else, so the app
 * supplies the wording.
 */
export async function fetchDowntownBoundary() {
  return fetchAllAndCache('downtownBoundary', DOWNTOWN_BOUNDARY_URL);
}

/** The seven OurWinnipeg policy areas as one layer (lib/ourWpgAreas.js). */
export async function fetchOurWpgAreas() {
  const [downtown, mature, recent, newer, employment, airport, rural] = await Promise.all([
    fetchDowntownBoundary(),
    fetchAllAndCache('infillGuideline', INFILL_GUIDELINE_URL),
    fetchAllAndCache('recentCommunity', RECENT_COMMUNITY_URL),
    fetchAllAndCache('newCommunity', NEW_COMMUNITY_URL),
    fetchAllAndCache('employmentLands', EMPLOYMENT_LANDS_URL),
    fetchAirportArea(),
    fetchAllAndCache('ruralAgricultural', RURAL_AGRICULTURAL_URL),
  ]);
  return mergeOurWpgAreas({ downtown, mature, recent, new: newer, employment, airport, rural });
}

/**
 * Fetch the combined "Malls and Corridors" PDO overlay — the union of
 * three OurWinnipeg datasets:
 *
 *   - Regional Mixed Use Centre (wv32-jdtk) — the "Malls" half (e.g.
 *     Kenaston and McGillivray, Polo Park, etc.)
 *   - Urban Mixed Use Corridor (t4kh-5gtd) — neighbourhood-scale corridors
 *   - Regional Mixed Use Corridor (ahzi-uwu2) — citywide corridors
 *
 * Each feature is tagged with a `pdo_kind` property so popups + labels
 * can distinguish "Mall" / "Urban Corridor" / "Regional Corridor".
 */
export async function fetchMallsAndCorridors() {
  const [malls, urbanCorr, regionalCorr] = await Promise.all([
    fetchAllAndCache('mallsRegionalCentre',  MALLS_REGIONAL_CENTRE_URL),
    fetchAllAndCache('corridorsUrban',       CORRIDORS_URBAN_URL),
    fetchAllAndCache('corridorsRegional',    CORRIDORS_REGIONAL_URL),
  ]);
  const features = [];
  for (const f of malls.features)        features.push(tagPdoKind(f, 'Mall'));
  for (const f of urbanCorr.features)    features.push(tagPdoKind(f, 'Urban Corridor'));
  for (const f of regionalCorr.features) features.push(tagPdoKind(f, 'Regional Corridor'));
  return { type: 'FeatureCollection', features };
}

/**
 * Stamp a `pdo_kind` discriminator on a feature so the combined Malls
 * and Corridors layer can render different colours / popup labels per
 * sub-dataset. Mutates the properties in place.
 */
function tagPdoKind(feature, kind) {
  feature.properties = feature.properties || {};
  feature.properties.pdo_kind = kind;
  return feature;
}

// Static GeoJSON files generated by web/scripts/build-transit-geojson.mjs
// from the Winnipeg Transit GTFS feed. Re-run `npm run refresh:transit`
// to refresh the overlays; the public/*.geojson files are committed so
// deploys work without rebuilding.
const TRANSIT_ROUTES_URL = '/transit-routes.geojson';
const TRANSIT_STOPS_URL = '/transit-stops.geojson';
const NEIGHBOURHOODS_URL = '/wpg-neighbourhoods.geojson';
const NEIGHBOURHOOD_CLUSTERS_URL = '/wpg-neighbourhood-clusters.geojson';
// Winnipeg Zoning Schedule AC Map 2 — the 800 m frequent-transit
// walkshed. Not on Open Data; built from the City map API behind the
// legacy PP&D Property Map by web/scripts/build-walkshed-geojson.mjs
// (`npm run refresh:walkshed`, quarterly via r/refresh_assets.ps1).
const FREQUENT_TRANSIT_WALKSHED_URL = '/frequent-transit-walkshed.geojson';
// District Planners (six planning districts + planner contact), same
// builder and cadence as the walkshed.
const DISTRICT_PLANNERS_URL = '/district-planners.geojson';
// CentrePort Canada, City of Winnipeg part: outline from CentrePort's own
// interactive map (web/scripts/build-centreport-geojson.mjs,
// `npm run refresh:centreport`, by hand when CentrePort redraws it).
const CENTREPORT_URL = '/centreport-winnipeg.geojson';
// CentrePort's Rosser half: the Inland Port Special Planning Area
// (M.R. 48/2016), copied from the Manitoba app by the same script.
const CENTREPORT_ROSSER_URL = '/centreport-rosser-spa.geojson';
// Infill Guideline Area 1 / 2 (+ Airport PDO / Secondary Plan variants),
// traced from the legacy map's WMS raster by
// web/scripts/build-infill-areas.py (OSGeo4W python, quarterly).
const INFILL_AREAS_URL = '/infill-guideline-areas.geojson';

const STATIC_GEOJSON_CACHE = new Map();

async function fetchStaticGeoJson(key, url) {
  if (STATIC_GEOJSON_CACHE.has(key)) return STATIC_GEOJSON_CACHE.get(key);
  const promise = (async () => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
    return res.json();
  })();
  STATIC_GEOJSON_CACHE.set(key, promise);
  try {
    return await promise;
  } catch (err) {
    STATIC_GEOJSON_CACHE.delete(key);
    throw err;
  }
}

export async function fetchTransitRoutes() {
  return fetchStaticGeoJson('transitRoutes', TRANSIT_ROUTES_URL);
}

export async function fetchTransitStops() {
  return fetchStaticGeoJson('transitStops', TRANSIT_STOPS_URL);
}

export async function fetchNeighbourhoods() {
  return fetchStaticGeoJson('neighbourhoods', NEIGHBOURHOODS_URL);
}

export async function fetchNeighbourhoodClusters() {
  return fetchStaticGeoJson('neighbourhoodClusters', NEIGHBOURHOOD_CLUSTERS_URL);
}

/**
 * Fetch the Schedule AC Map 2 walkshed (one MultiPolygon: the land
 * within 800 m walking distance of frequent transit, where By-law
 * 59/2025's as-of-right infill rules allow a 4-storey, 39 ft 4-unit
 * dwelling in R1 / R2 / RMF-S).
 */
/**
 * Both halves of CentrePort as one FeatureCollection, each feature tagged
 * `part`: 'winnipeg' (CentrePort's own outline) or 'rosser' (the Inland
 * Port SPA). The Rosser half is optional: if it fails, Winnipeg still draws.
 */
export async function fetchCentrePort() {
  const [wpg, rosser] = await Promise.all([
    fetchStaticGeoJson('centrePort', CENTREPORT_URL),
    fetchStaticGeoJson('centrePortRosser', CENTREPORT_ROSSER_URL).catch((err) => {
      console.warn('CentrePort Rosser SPA outline unavailable', err);
      return null;
    }),
  ]);
  const tag = (fc, part) => (fc?.features || []).map((f) => ({ ...f, properties: { ...f.properties, part } }));
  return { type: 'FeatureCollection', features: [...tag(wpg, 'winnipeg'), ...tag(rosser, 'rosser')] };
}

export async function fetchFrequentTransitWalkshed() {
  return fetchStaticGeoJson('frequentTransitWalkshed', FREQUENT_TRANSIT_WALKSHED_URL);
}

/**
 * Fetch the six City planning districts, each with its district planner
 * (name, email, phone) as published on the legacy Property Map.
 */
export async function fetchDistrictPlanners() {
  return fetchStaticGeoJson('districtPlanners', DISTRICT_PLANNERS_URL);
}

// Session cache for the small whole-dataset overlay fetches above.
// Keyed by a short logical name so each helper above hits the same
// cache slot every call. Promises (not resolved FCs) are stored so
// concurrent callers share one in-flight request — important when a
// user mashes a toggle button before the first fetch completes.
const OVERLAY_CACHE = new Map();

// ---------- Zoning amendments (DMIS index + live Public Notices) ----------
//
// The adopted rezoning by-laws are an offline build (r/build_zoning_amendments.R
// scrapes the City's DMIS and places each on its parcels), committed as a
// static JSON. Pending rezonings come live from Public Notices, which the
// City keys by roll number. lib/zoningAmendments.js merges the two.
const ZONING_AMENDMENTS_URL = '/zoning-amendments.json';
const PUBLIC_NOTICES_URL = 'https://data.winnipeg.ca/resource/gnxp-9hpt.json';
const NOTICES_TTL_MS = 24 * 60 * 60 * 1000;

/** The committed by-law index, or null when it has not been built. */
export async function fetchZoningAmendments() {
  try {
    const res = await fetch(ZONING_AMENDMENTS_URL, { cache: 'no-cache' });
    return res.ok ? await res.json() : null;
  } catch { return null; }
}

/** Every rezoning-type Public Notice row (2025 on, roll-keyed), cached a day. */
export async function fetchRezoningNotices() {
  const key = 'rezoningNoticesV1';
  try {
    const cached = await idbReadCache(key, NOTICES_TTL_MS);
    if (Array.isArray(cached)) return cached;
  } catch { /* fall through to the fetch */ }
  const params = new URLSearchParams({
    $select: 'notice_id,notice_type,roll_number,address,description,in_date,meeting_date,decision,dmis_decision',
    $where: "notice_type in ('REZONING','SUBDIVISION AND REZONING','ZONING AGREEMENT AMENDMENT') AND roll_number IS NOT NULL",
    $order: 'in_date DESC',
  });
  const { rows } = await fetchSodaRowsPaged(PUBLIC_NOTICES_URL, params, { label: 'Public Notices rezonings' });
  idbWriteCache(key, rows).catch(() => {});
  return rows;
}

// ---------- Public Notices & Rezonings point layer ----------
//
// lib/publicNoticesLayer.js turns these into points. Notices carry their own
// City-supplied location, so unlike fetchRezoningNotices this does not need
// a roll number. By-laws are placed at Assessment Parcels centroids.
const ROLL_CENTROIDS_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const ROLL_CENTROID_BATCH = 150;

/** Every rezoning-type Public Notice with its location, cached a day. */
export async function fetchRezoningNoticePoints() {
  const key = 'rezoningNoticePointsV1';
  try {
    const cached = await idbReadCache(key, NOTICES_TTL_MS);
    if (Array.isArray(cached)) return cached;
  } catch { /* fall through to the fetch */ }
  const params = new URLSearchParams({
    $select: 'notice_id,notice_type,address,description,plain_language,in_date,meeting_date,order_date,decision,dmis_decision,report_plan_url,point,location',
    $where: "notice_type in ('REZONING','SUBDIVISION AND REZONING','ZONING AGREEMENT AMENDMENT')",
    $order: 'in_date DESC',
  });
  const { rows } = await fetchSodaRowsPaged(PUBLIC_NOTICES_URL, params, { label: 'Public Notices rezonings (points)' });
  idbWriteCache(key, rows).catch(() => {});
  return rows;
}

/**
 * roll → [lon, lat] from Assessment Parcels centroids, for the by-law
 * index's rolls. Batched `roll_number in (...)`; cached 30 days under the
 * index's build stamp so a rebuilt index refetches.
 */
export async function fetchRollCentroids(rolls, stamp = '') {
  const key = `rollCentroidsV1:${stamp}`;
  try {
    const cached = await idbReadCache(key, ROLL_CENTROIDS_TTL_MS);
    if (cached && typeof cached === 'object') return cached;
  } catch { /* fall through */ }
  const out = {};
  const list = [...new Set((rolls || []).map(String).filter((r) => /^\d+$/.test(r)))];
  for (let i = 0; i < list.length; i += ROLL_CENTROID_BATCH) {
    const chunk = list.slice(i, i + ROLL_CENTROID_BATCH);
    const params = new URLSearchParams({
      $select: 'roll_number,centroid_lat,centroid_lon',
      $where: `roll_number in (${chunk.map((r) => `'${r}'`).join(',')})`,
    });
    const { rows } = await fetchSodaRowsPaged(ASSESS_ROWS_URL, params, { label: 'By-law parcel centroids' });
    for (const r of rows) {
      const lon = Number(r.centroid_lon); const lat = Number(r.centroid_lat);
      if (r.roll_number && Number.isFinite(lon) && Number.isFinite(lat) && !out[r.roll_number]) out[r.roll_number] = [lon, lat];
    }
  }
  idbWriteCache(key, out).catch(() => {});
  return out;
}

// ---------- Contaminated-Sites Registry overlay -----------------
//
// Manitoba's Sustainable Development Contaminated Sites Registry
// publishes a CSV of every designated and impacted site in the
// province. The upstream URL doesn't set CORS headers, so we proxy
// it through `/proxy/contam-sites.csv` (vercel.json rewrite in prod;
// vite.config.js dev-server proxy locally). Filter to MUNICIPALITY=
// "Winnipeg" client-side since this is a Winnipeg-focused tool.
//
// Cache in IndexedDB for 7 days — the registry is updated
// occasionally but not daily, and refetching ~few-hundred-row CSV
// every page load is wasteful. Cache key is versioned so a future
// schema change can invalidate stale cache via key bump.
const CONTAM_CSV_URL    = '/proxy/contam-sites.csv';
const CONTAM_CACHE_KEY  = 'contamSitesV1';
const CONTAM_CACHE_TTL  = 7 * 24 * 60 * 60 * 1000;
let _contamPromise = null;

export async function fetchContaminatedSites() {
  if (_contamPromise) return _contamPromise;
  _contamPromise = (async () => {
    try {
      const cached = await idbReadCache(CONTAM_CACHE_KEY, CONTAM_CACHE_TTL);
      if (cached) return cached;
    } catch (err) {
      console.warn('IndexedDB read failed for contam sites; will fetch fresh', err);
    }
    const res = await fetch(CONTAM_CSV_URL, { credentials: 'omit' });
    if (!res.ok) throw new Error(`Contam sites fetch failed: ${res.status}`);
    const text = await res.text();
    const fc = csvToWinnipegFeatureCollection(text);
    idbWriteCache(CONTAM_CACHE_KEY, fc).catch((err) =>
      console.warn('IndexedDB write failed for contam sites', err)
    );
    return fc;
  })();
  _contamPromise.catch(() => { _contamPromise = null; });
  return _contamPromise;
}

// Tiny RFC-4180-ish CSV parser. Handles quoted fields, embedded
// commas, and "" escapes. Exported so the Sales Analysis tab can
// share one well-tested parser instead of the prior split-based
// fallback (the City exporter currently doesn't quote, but the
// audit's M3.6 recommended consolidating to a parser that survives
// the day it starts).
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') { inQuotes = false; }
      else { cur += c; }
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === ',') {
      row.push(cur);
      cur = '';
    } else if (c === '\n' || c === '\r') {
      // Handle \r\n, \n, and \r line endings. Skip the \n after \r.
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cur);
      cur = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else {
      cur += c;
    }
  }
  if (cur !== '' || row.length) {
    row.push(cur);
    rows.push(row);
  }
  return rows;
}

function csvToWinnipegFeatureCollection(text) {
  const rows = parseCsv(text);
  if (!rows.length) return featureCollection([]);
  const headers = rows[0].map((h) => h.trim());
  const idxMuni = headers.findIndex((h) => h.toUpperCase() === 'MUNICIPALITY');
  const idxLat  = headers.findIndex((h) => h.toUpperCase() === 'LATITUDE');
  const idxLon  = headers.findIndex((h) => h.toUpperCase() === 'LONGITUDE');
  const features = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (idxMuni < 0 || (r[idxMuni] || '').trim().toLowerCase() !== 'winnipeg') continue;
    const lat = Number(r[idxLat]);
    const lon = Number(r[idxLon]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const props = {};
    for (let j = 0; j < headers.length; j++) {
      props[headers[j]] = r[j] ?? '';
    }
    features.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [lon, lat] },
      properties: props,
    });
  }
  return featureCollection(features);
}

async function fetchAllAndCache(key, url) {
  if (OVERLAY_CACHE.has(key)) return OVERLAY_CACHE.get(key);
  const promise = (async () => {
    return fetchSodaPaged(url, new URLSearchParams(), {
      label: `Overlay fetch (${key})`,
    });
  })();
  OVERLAY_CACHE.set(key, promise);
  try {
    return await promise;
  } catch (err) {
    // Don't poison the cache with a rejected promise — let the next
    // toggle attempt re-fire the request.
    OVERLAY_CACHE.delete(key);
    throw err;
  }
}

/**
 * Fetch Survey Parcels that overlap the supplied Assessment Parcels. Used
 * to back-fill legal-description columns (lot/block/plan/description) for
 * an assessment-first search. Per-parcel within_box clauses keep each
 * query tight even when the assessment results are spread across the city
 * (e.g. an address search for "stock" matching both Woodstock and Stockdale).
 * The Survey Parcels geometry column is `location`, not `geometry`.
 */
export async function fetchSurveyOverlap(assessFc) {
  // `intersects`, not `within_box`. A survey lot is usually smaller than the
  // assessment parcel over it, which is why this direction looked safe — but
  // the River Lot and Outer Two Mile parcels the app explicitly supports are
  // enormous, and those are the ones that carry the legal description. On
  // Border St (Part Outer Two Mile St James) containment dropped a real survey
  // parcel for 4 of 12 rolls, blanking their Lot / Block / Plan columns.
  return fetchPerFeatureBboxIntersects({
    baseUrl: SURVEY_URL,
    geomColumn: 'location',
    select: null,
    dedupeKey: 'id',
    fc: assessFc,
  });
}

/**
 * For each assessment parcel, find every survey parcel whose geometry
 * actually intersects it. Returns rows shaped the same as
 * joinSurveyWithAssessment, so the table renderer can stay schema-agnostic:
 *   { survey: <Feature>|null, assess: <Feature> }
 * An assessment parcel with no legal-description match still produces one
 * row (with survey=null) so it isn't dropped from the table.
 */
export function joinAssessmentWithSurvey(assessFc, surveyFc, partialSurveyIds = null) {
  const rows = [];
  const nearSurvey = gridIndex(surveyFc.features, surveyKeys);
  for (const a of assessFc.features) {
    // A roll with no shape can't match any lot; flag it so the Lot cell
    // says so instead of looking unloaded.
    if (!a.geometry) (a.properties = a.properties || {})._noShape = true;
    let matches;
    try {
      matches = nearSurvey(assessKeys(a)).filter((s) => parcelsOverlap(s, a));
    } catch (err) {
      console.warn('join error; falling back to unmatched row', err);
      matches = [];
    }
    // One row per assessment parcel. When the assessment covers multiple
    // survey lots (400 Hargrave, schools, big commercial buildings) the
    // lot column collapses into ranges grouped by plan, with any partial
    // lots — those that span into another roll — broken out individually
    // and suffixed "(partial)".
    rows.push({
      survey: mergeSurveyFeatures(matches, partialSurveyIds),
      assess: a,
    });
  }
  return rows;
}

/**
 * Build one small within_box clause per feature in `fc`, OR them together,
 * batch the clauses so URLs stay well under typical length limits, fire the
 * batches in parallel, and merge+dedupe the responses. Returns a single
 * FeatureCollection.
 *
 * Why per-feature instead of one union bbox:
 *   A union bbox across geographically spread inputs (e.g. two neighbourhoods
 *   on opposite sides of the city) expands into a huge rectangle covering
 *   most of Winnipeg. The SODA $limit then gets consumed by intervening
 *   parcels and the ones we actually care about never come back. Per-feature
 *   clauses keep each polygon's search window tight.
 */
/**
 * Returns true if the assessment parcel's centroid (from its
 * centroid_lat / centroid_lon properties) lies inside the survey polygon.
 * Falls back to booleanIntersects when centroid coords are unavailable
 * so no row is silently dropped.
 */
function assessCentroidInSurvey(assessFeature, surveyFeature) {
  const lat = parseFloat(assessFeature.properties?.centroid_lat);
  const lon = parseFloat(assessFeature.properties?.centroid_lon);
  if (Number.isFinite(lat) && Number.isFinite(lon)) {
    return pointInBox(lon, lat, geomBbox(surveyFeature))
      && booleanPointInPolygon([lon, lat], surveyFeature);
  }
  // No centroid — fall back to full polygon intersection.
  return boxesOverlap(geomBbox(assessFeature), geomBbox(surveyFeature))
    && booleanIntersects(assessFeature, surveyFeature);
}

/**
 * Bbox-center fallback for survey polygons. The survey dataset has no
 * pre-computed centroid, but for the urban grid lots that fill most of the
 * city, the bbox center sits inside the polygon and is good enough for an
 * interior-overlap check. Used in the bidirectional join below.
 */
function surveyCenterInAssess(surveyFeature, assessFeature) {
  const [minX, minY, maxX, maxY] = geomBbox(surveyFeature);
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  return pointInBox(cx, cy, geomBbox(assessFeature))
    && booleanPointInPolygon([cx, cy], assessFeature);
}

// Bbox prefilter for the joins. They are all-pairs (computePartialSurveyIds
// on a Street Name = "Portage" search is thousands of lots × thousands of
// rolls), and turf recomputing a bbox and walking every ring per pair froze
// the tab for ~5 minutes. Each check below is the exact precondition of the
// turf call it guards, so matches are unchanged. Bboxes are cached per
// geometry object: fetched geometry is never mutated in place.
const bboxCache = new WeakMap();
function geomBbox(feature) {
  let b = bboxCache.get(feature.geometry);
  if (!b) {
    b = bbox(feature);
    bboxCache.set(feature.geometry, b);
  }
  return b;
}

function pointInBox(x, y, [minX, minY, maxX, maxY]) {
  return x >= minX && x <= maxX && y >= minY && y <= maxY;
}

function boxesOverlap(a, b) {
  return !(a[2] < b[0] || b[2] < a[0] || a[3] < b[1] || b[3] < a[1]);
}

// The boxes a parcel can be matched through: a survey lot only by its own
// bbox, a roll by its bbox and by its recorded centroid (which
// assessCentroidInSurvey tests against the lot's box, and which need not
// sit inside the roll's own box). Shapeless or unreadable → none.
function surveyKeys(s) {
  try { return s?.geometry ? [geomBbox(s)] : []; } catch { return []; }
}
function assessKeys(a) {
  const keys = surveyKeys(a);
  if (!keys.length) return keys;
  const lat = parseFloat(a.properties?.centroid_lat);
  const lon = parseFloat(a.properties?.centroid_lon);
  if (Number.isFinite(lat) && Number.isFinite(lon)) keys.push([lon, lat, lon, lat]);
  return keys;
}

/**
 * Uniform-grid index over `features` (boxes from `keysOf`). Returns
 * near(boxes) → the features whose boxes touch any of `boxes`, in their
 * original order. A superset of what parcelsOverlap can accept, so callers
 * still run it; the point is to stop the joins being all-pairs, which on a
 * 1037-roll Street Name = "Portage" search kept the tab frozen for a minute
 * in computePartialSurveyIds alone. ~200 m cells; a box spanning more
 * than GRID_MAX_CELLS (a huge park, or a test fixture in whole degrees)
 * skips the grid: indexed, it is a candidate for everything; as a query,
 * it scans every feature.
 */
const GRID_CELL = 0.002;
const GRID_MAX_CELLS = 1024;
function gridIndex(features, keysOf) {
  const cells = new Map();
  const everywhere = [];
  const cellRange = ([minX, minY, maxX, maxY]) => {
    if (![minX, minY, maxX, maxY].every(Number.isFinite)) return null;
    const r = [Math.floor(minX / GRID_CELL), Math.floor(minY / GRID_CELL),
      Math.floor(maxX / GRID_CELL), Math.floor(maxY / GRID_CELL)];
    r.huge = (r[2] - r[0] + 1) * (r[3] - r[1] + 1) > GRID_MAX_CELLS;
    return r;
  };
  features.forEach((f, i) => {
    for (const box of keysOf(f)) {
      const r = cellRange(box);
      if (!r) continue;
      if (r.huge) {
        if (everywhere[everywhere.length - 1] !== i) everywhere.push(i);
        continue;
      }
      for (let x = r[0]; x <= r[2]; x++) {
        for (let y = r[1]; y <= r[3]; y++) {
          const k = `${x},${y}`;
          const list = cells.get(k);
          if (!list) cells.set(k, [i]);
          else if (list[list.length - 1] !== i) list.push(i);
        }
      }
    }
  });
  return (boxes) => {
    const hit = new Set(everywhere);
    for (const box of boxes) {
      const r = cellRange(box);
      if (!r) continue;
      if (r.huge) return features;
      for (let x = r[0]; x <= r[2]; x++) {
        for (let y = r[1]; y <= r[3]; y++) {
          for (const i of cells.get(`${x},${y}`) || []) hit.add(i);
        }
      }
    }
    return [...hit].sort((a, b) => a - b).map((i) => features[i]);
  };
}

/**
 * Bidirectional containment check used by both joins. A pair matches if
 * either side's interior point sits inside the other polygon:
 *
 *   - Assessment centroid inside survey: handles the "many assessments per
 *     survey lot" case (e.g. duplex with two roll numbers on one lot).
 *   - Survey bbox center inside assessment: handles the "one assessment
 *     over many survey lots" case (e.g. 400 Hargrave is a single roll
 *     covering ~20 downtown lots — only one survey contains the assessment
 *     centroid, so the directional check used to lose the other 19).
 *
 * Symmetric check still rejects neighbouring-lot false matches because
 * neither centroid sits inside the *adjacent* parcel — the original bug
 * `booleanIntersects` triggered on shared edges, which both centroid checks
 * correctly avoid.
 *
 * A parcel with no shape (Socrata returns the odd `geometry: null`) overlaps
 * nothing. Without this guard turf throws on it, and one shapeless lot in a
 * big result (Street Name = "Portage") blanked every row's legal description.
 */
export function parcelsOverlap(surveyFeature, assessFeature) {
  if (!surveyFeature?.geometry || !assessFeature?.geometry) return false;
  return assessCentroidInSurvey(assessFeature, surveyFeature)
      || surveyCenterInAssess(surveyFeature, assessFeature);
}

/**
 * Collapse N survey features into a single synthetic feature. The Lot
 * column is the interesting one: surveys are grouped by (plan, block),
 * lots within a group are collapsed into numeric ranges where possible,
 * and when the merge spans multiple plans each group is annotated with
 * its plan code so the user can tell which lots belong where.
 *
 * Example output for 400 Hargrave (20 lots across two plans):
 *   "21-25, 68-75, 120-121 (Pl 129); 39, 41, 44-46 (Pl 24208)"
 *
 * `partialSurveyIds` is an optional Set of survey ids whose polygons span
 * multiple assessment parcels. Lots whose ids are in that Set are pulled
 * out of the range-collapsing step and listed individually with a
 * "(partial)" suffix so the appraiser can see at a glance that the lot is
 * split between rolls.
 *
 * Preserves the first feature's geometry and `_rowKey` so map-click →
 * row-scroll plumbing keeps working unchanged.
 */
export function mergeSurveyFeatures(features, partialSurveyIds = null) {
  if (features.length === 0) return null;
  const isPartial = (f) =>
    partialSurveyIds && partialSurveyIds.has(f.properties?.id);

  if (features.length === 1) {
    const f = features[0];
    if (!isPartial(f)) return f;
    // Single survey, but still partial (lot extends into another roll
    // outside this assessment). Suffix the lot value so it's marked.
    const p = f.properties || {};
    return {
      ...f,
      properties: {
        ...p,
        lot: p.lot != null && p.lot !== '' ? `${p.lot} (partial)` : p.lot,
      },
    };
  }

  // Group by (plan, block). Most multi-lot parcels are within one plan
  // (downtown buildings on Plan 129); cross-plan is rare but real
  // (400 Hargrave: Plan 129 + 24208).
  const groups = new Map();
  for (const f of features) {
    const p = f.properties || {};
    const key = `${p.plan || ''}|${p.block || ''}`;
    if (!groups.has(key)) {
      groups.set(key, { plan: p.plan || '', block: p.block || '', items: [] });
    }
    groups.get(key).items.push({ lot: p.lot, partial: isPartial(f) });
  }

  // Format each group, sort groups by plan for stable output.
  const sortedGroups = [...groups.values()].sort((a, b) =>
    String(a.plan).localeCompare(String(b.plan)));
  const groupStrings = [];
  for (const g of sortedGroups) {
    const fullLots    = g.items.filter((i) => !i.partial).map((i) => i.lot);
    const partialLots = g.items.filter((i) =>  i.partial).map((i) => i.lot);

    const parts = [];
    if (fullLots.length > 0) parts.push(formatLotList(fullLots));
    if (partialLots.length > 0) {
      const partialFmt = [...new Set(
        partialLots.filter((l) => l != null && l !== '').map(String)
      )]
        .sort(naturalLotCompare)
        .map((l) => `${l} (partial)`)
        .join(', ');
      parts.push(partialFmt);
    }
    let groupStr = parts.filter(Boolean).join(', ');
    // Annotate with plan code when the merge spans multiple plans.
    if (groups.size > 1 && g.plan) {
      groupStr = `${groupStr} (Pl ${g.plan})`;
    }
    if (groupStr) groupStrings.push(groupStr);
  }

  const ps = features.map((f) => f.properties || {});
  return {
    type: 'Feature',
    geometry: features[0].geometry,
    properties: {
      id: ps[0].id,
      lot:         groupStrings.join('; '),
      block:       joinSortedDistinct(ps.map((p) => p.block)),
      plan:        joinSortedDistinct(ps.map((p) => p.plan)),
      description: joinSortedDistinct(ps.map((p) => p.description)),
      _rowKey:     ps[0]._rowKey,
    },
  };
}

/**
 * Numeric range collapse for an array of lot values. "21,22,23,24,25" →
 * "21-25". "21,22,25,26" → "21-22, 25-26". Falls back to a sorted comma-
 * list if any lot is non-numeric (e.g. "RL10", "1/2"), since ranges
 * wouldn't be meaningful for those.
 */
function formatLotList(lots) {
  const cleaned = lots
    .filter((l) => l != null && l !== '')
    .map((l) => String(l));
  if (cleaned.length === 0) return '';
  const distinct = [...new Set(cleaned)];
  const allNumeric = distinct.every((l) => /^\d+$/.test(l));
  if (!allNumeric) {
    return distinct.sort(naturalLotCompare).join(', ');
  }
  const sorted = distinct.map(Number).sort((a, b) => a - b);
  const parts = [];
  let start = sorted[0];
  let end = sorted[0];
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] === end + 1) {
      end = sorted[i];
    } else {
      parts.push(start === end ? `${start}` : `${start}-${end}`);
      start = sorted[i];
      end = sorted[i];
    }
  }
  parts.push(start === end ? `${start}` : `${start}-${end}`);
  return parts.join(', ');
}

/** Numeric-aware comparator: "9" < "10" < "9A". */
function naturalLotCompare(a, b) {
  const na = Number(a);
  const nb = Number(b);
  if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
  return String(a).localeCompare(String(b));
}

/**
 * For each survey in `surveyFc`, count how many assessments in `assessFc`
 * its polygon overlaps. Returns the Set of survey ids whose count is >1
 * — those are surveys split across multiple assessment rolls.
 *
 * Caller is responsible for handing in an `assessFc` that's a complete
 * superset of overlapping assessments (e.g. via `fetchAssessmentOverlap`
 * keyed off `surveyFc`). If `assessFc` is just the search-result set, the
 * counts will under-report partials whose other half lives outside the
 * search.
 */
/**
 * Keep only the surveys whose polygon overlaps at least one assessment in
 * `assessFc`, AND stamp each kept survey's `_rowKey` to match the first
 * matching assessment's _rowKey. The row-key copy lets a map click on a
 * blue lot in the assessment-first flow scroll to the right (assessment-
 * keyed) row in the table. Mutates each kept feature's properties.
 */
export function filterMatchedSurveys(surveyFc, assessFc) {
  const features = [];
  const nearAssess = gridIndex(assessFc.features, assessKeys);
  for (const s of surveyFc.features) {
    const match = nearAssess(surveyKeys(s)).find((a) => parcelsOverlap(s, a));
    if (!match) continue;
    s.properties = s.properties || {};
    if (match.properties?._rowKey != null) {
      s.properties._rowKey = match.properties._rowKey;
    }
    features.push(s);
  }
  return { type: 'FeatureCollection', features };
}

/**
 * Mirror of filterMatchedSurveys for the legal flow. Each kept assessment
 * gets the first matching survey's `_rowKey` so clicking a red building
 * outline in legal flow scrolls to the (survey-keyed) row.
 */
export function filterMatchedAssessments(assessFc, surveyFc) {
  const features = [];
  const nearSurvey = gridIndex(surveyFc.features, surveyKeys);
  for (const a of assessFc.features) {
    const match = nearSurvey(assessKeys(a)).find((s) => parcelsOverlap(s, a));
    if (!match) continue;
    a.properties = a.properties || {};
    if (match.properties?._rowKey != null) {
      a.properties._rowKey = match.properties._rowKey;
    }
    features.push(a);
  }
  return { type: 'FeatureCollection', features };
}

export function computePartialSurveyIds(surveyFc, assessFc) {
  const partials = new Set();
  const nearAssess = gridIndex(assessFc.features, assessKeys);
  for (const s of surveyFc.features) {
    let count = 0;
    for (const a of nearAssess(surveyKeys(s))) {
      if (parcelsOverlap(s, a)) {
        count++;
        if (count > 1) break;
      }
    }
    if (count > 1) {
      const id = s.properties?.id;
      if (id != null) partials.add(id);
    }
  }
  return partials;
}

/**
 * Mirror of mergeSurveyFeatures for the assessment side, used by the
 * legal-description flow when one survey lot has multiple assessment
 * rolls on it (duplexes, condo splits). String fields are concatenated;
 * `assessed_land_area` is summed; centroid coords use the first parcel's
 * since an averaged centroid wouldn't be meaningful.
 */
function mergeAssessFeatures(features) {
  if (features.length === 0) return null;
  if (features.length === 1) return features[0];
  const ps = features.map((f) => f.properties || {});
  const totalArea = ps
    .map((p) => Number(p.assessed_land_area))
    .filter((n) => Number.isFinite(n))
    .reduce((a, b) => a + b, 0);
  return {
    type: 'Feature',
    geometry: features[0].geometry,
    properties: {
      roll_number:  joinDistinct(ps.map((p) => p.roll_number)),
      full_address: joinDistinct(ps.map((p) => p.full_address)),
      zoning:       joinSortedDistinct(ps.map((p) => p.zoning)),
      assessed_land_area: totalArea > 0 ? String(totalArea) : null,
      centroid_lat: ps[0].centroid_lat,
      centroid_lon: ps[0].centroid_lon,
      _rowKey: ps[0]._rowKey,
    },
  };
}

/** Distinct, sorted (numeric where possible), comma-joined. */
function joinSortedDistinct(values) {
  const cleaned = values
    .map((v) => (v == null ? '' : String(v).trim()))
    .filter((v) => v !== '');
  const distinct = [...new Set(cleaned)];
  const allNumeric = distinct.length > 0 && distinct.every((v) => /^-?\d+(\.\d+)?$/.test(v));
  distinct.sort(allNumeric
    ? (a, b) => Number(a) - Number(b)
    : (a, b) => a.localeCompare(b));
  return distinct.join(', ');
}

/** Distinct, original-order, comma-joined. Used when sort order has no
 *  natural meaning (e.g. roll numbers from different rolls of one lot). */
function joinDistinct(values) {
  const cleaned = values
    .map((v) => (v == null ? '' : String(v).trim()))
    .filter((v) => v !== '');
  return [...new Set(cleaned)].join(', ');
}

// ---------------------------------------------------------------------------
// Per-feature spatial unions.
//
// All three helpers below do the same thing — build one SoQL spatial clause
// per input feature, OR them in batches of 50, and dedupe the responses — and
// differ only in the clause. Which clause is NOT a style choice:
//
//   within_box(geom, box)     TRUE when geom is entirely INSIDE box.
//   intersects(geom, wkt)     TRUE when geom and wkt share any point.
//
// within_box therefore cannot answer "what covers this feature". It answers
// "what is small enough to fit near it", and silently returns fewer rows the
// larger the target geometry gets — no error, no warning, just a short list
// of the neighbours that happened to fit. Reach for it only when the target
// is genuinely smaller than the query box (address POINTS are the safe case);
// use intersects whenever the target may be bigger than the source.
// ---------------------------------------------------------------------------

/**
 * Shared engine: OR the supplied clauses in batches, AND in `extraWhere`,
 * and dedupe the merged features on `dedupeKey`.
 *
 * 50 clauses per request keeps the URL comfortably under 8 KB even with the
 * longest coordinate strings. Batches run in parallel so wall-clock time is
 * bounded by the slowest single call, not the sum.
 */
async function fetchClauseUnion({ baseUrl, select, dedupeKey, clauses, extraWhere = null, label }) {
  if (!clauses.length) {
    return { type: 'FeatureCollection', features: [] };
  }
  const BATCH = 50;
  const batches = [];
  for (let i = 0; i < clauses.length; i += BATCH) {
    batches.push(clauses.slice(i, i + BATCH));
  }

  const responses = await Promise.all(
    batches.map((group) => {
      const groupClause = group.join(' OR ');
      // When a caller supplies extra filters (e.g. roll/zoning constraints
      // riding along on an address-points lookup), AND them with the OR'd
      // spatial clauses so the result is still narrowed by the user's other
      // filters. Parens around the OR group keep precedence explicit.
      const where = extraWhere ? `(${groupClause}) AND ${extraWhere}` : groupClause;
      const params = new URLSearchParams({ $where: where });
      if (select) params.set('$select', select);
      if (dedupeKey) params.set('$order', dedupeKey);
      return fetchSodaPaged(baseUrl, params, { label });
    })
  );

  // The same feature legitimately comes back from several batches — a zoning
  // district covering two of the queried parcels, a parcel holding two of the
  // queried address points.
  const seen = new Set();
  const merged = [];
  const meta = mergeMeta(responses);
  for (const r of responses) {
    for (const feat of r.features) {
      const key = feat.properties?.[dedupeKey];
      if (key != null && seen.has(key)) continue;
      if (key != null) seen.add(key);
      merged.push(feat);
    }
  }
  return featureCollection(merged, meta);
}

/**
 * Each feature's bbox, padded by ~150 m, as [minLon, minLat, maxLon, maxLat].
 *
 * d4mq-wa44 carries ~59 rows with geometry:null (bus shelters, statutory
 * pipelines, some condo unit rolls — e.g. every unit of 238 Portage). turf's
 * bbox() returns ±Infinity for them, and one clause built from an Infinity
 * 400s the whole 50-feature batch, killing enrichment for every row in the
 * search. A geometry-less feature can't match anything spatially, so skip it
 * instead of letting it poison the batch.
 */
const PAD_DEG = 0.002;

function paddedBoxes(fc) {
  const out = [];
  for (const f of fc.features) {
    let bb;
    try { bb = bbox(f); } catch { continue; }
    if (!Array.isArray(bb) || !bb.every(Number.isFinite)) continue;
    const [minLon, minLat, maxLon, maxLat] = bb;
    out.push([minLon - PAD_DEG, minLat - PAD_DEG, maxLon + PAD_DEG, maxLat + PAD_DEG]);
  }
  return out;
}

/**
 * Features OVERLAPPING each input feature's padded bbox, however large they
 * are, and the only per-feature bbox form left — see the note above for why
 * the within_box counterpart was removed rather than kept for the safe cases.
 *
 * The rectangle is sent as WKT rather than the source polygon itself: a
 * parcel outline runs to hundreds of vertices and would blow the URL budget,
 * while five corners cost ~130 characters. That makes the result a superset
 * of the true overlaps — the same contract the bbox helper already has, and
 * callers already narrow it with an exact turf pass.
 */
async function fetchPerFeatureBboxIntersects({ baseUrl, geomColumn, select, dedupeKey, fc, extraWhere = null }) {
  const round = (n) => n.toFixed(6);
  const clauses = paddedBoxes(fc).map(([minLon, minLat, maxLon, maxLat]) => {
    const corners = [
      [minLon, minLat], [maxLon, minLat], [maxLon, maxLat], [minLon, maxLat], [minLon, minLat],
    ].map(([x, y]) => `${round(x)} ${round(y)}`).join(', ');
    return `intersects(${geomColumn},'POLYGON((${corners}))')`;
  });
  return fetchClauseUnion({
    baseUrl, select, dedupeKey, clauses, extraWhere,
    label: 'Spatial overlap query',
  });
}

/**
 * Features CONTAINING each input point — the exact point-in-polygon lookup.
 *
 * within_box cannot do this at all: a padded box around a point matches only
 * parcels smaller than the pad, which is precisely backwards. The box around
 * the 1393 BORDER ST address point returns 25 small McDermot Ave lots and not
 * roll 07560170500, the 288,252 sf warehouse parcel the point actually sits
 * in, so the address cross-reference reported no parcels found.
 *
 * Exact and server-side, so callers need no re-filter and no pad to guess.
 */
async function fetchPerPointIntersects({ baseUrl, geomColumn, select, dedupeKey, fc, extraWhere = null }) {
  const round = (n) => n.toFixed(8);
  const clauses = [];
  for (const f of fc.features) {
    const c = f.geometry?.coordinates;
    if (!Array.isArray(c) || c.length < 2 || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) {
      continue;
    }
    clauses.push(`intersects(${geomColumn},'POINT(${round(c[0])} ${round(c[1])})')`);
  }
  return fetchClauseUnion({
    baseUrl, select, dedupeKey, clauses, extraWhere,
    label: 'Address cross-reference query',
  });
}

// NOTE: the retry loop below was originally added in 559f4f8 and silently
// lost in the 1348c06 "simplify" pass — test/sodaNetwork.test.js now pins
// it. Don't remove it as cleanup: a search fires dozens of parallel paged
// calls and a single transient Socrata 5xx would fail the whole operation.
export async function fetchSoda(url, { retries = 2, retryDelayMs = 1200 } = {}) {
  const headers = APP_TOKEN ? { 'X-App-Token': APP_TOKEN } : {};
  let lastErr = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, { headers });
      if (res.ok) return await res.json();
      const body = await res.text();
      // 5xx is a Socrata-side blip — backend timeout, planner
      // crash, transient internal error like the "Internal error:
      // please include code <uuid>" message they return. Retry
      // once or twice with a short delay before bubbling up; most
      // of these clear within a couple seconds.
      // 4xx is our fault (bad query, missing token, etc.) — don't
      // retry, surface immediately so the user sees the real
      // problem.
      if (res.status >= 500 && attempt < retries) {
        lastErr = new Error(`SODA ${res.status}: ${body.slice(0, 200)}`);
        console.warn(`fetchSoda: retrying after ${res.status} (attempt ${attempt + 1}/${retries + 1})`);
        await new Promise((r) => setTimeout(r, retryDelayMs * (attempt + 1)));
        continue;
      }
      throw new Error(`SODA ${res.status}: ${body.slice(0, 200)}`);
    } catch (err) {
      // Network errors (fetch rejection) are also retryable — DNS
      // hiccup, flaky wifi, etc.
      const isNetworkError = err instanceof TypeError;
      if (isNetworkError && attempt < retries) {
        lastErr = err;
        console.warn(`fetchSoda: retrying after network error (attempt ${attempt + 1}/${retries + 1})`, err);
        await new Promise((r) => setTimeout(r, retryDelayMs * (attempt + 1)));
        continue;
      }
      throw err;
    }
  }
  throw lastErr || new Error('SODA: exhausted retries');
}

async function fetchSodaPaged(baseUrl, params, options = {}) {
  const { items: features, meta } = await fetchSodaItemsPaged({
    baseUrl,
    params,
    getItems: (page) => page?.features || [],
    ...options,
  });
  return featureCollection(features, meta);
}

async function fetchSodaRowsPaged(baseUrl, params, options = {}) {
  return fetchSodaItemsPaged({
    baseUrl,
    params,
    getItems: (page) => Array.isArray(page) ? page : [],
    ...options,
  });
}

async function fetchSodaItemsPaged({
  baseUrl,
  params,
  getItems,
  pageSize = SODA_PAGE_SIZE,
  maxRows = SODA_MAX_ROWS,
  allowTruncated = false,
  label = 'SODA query',
}) {
  const items = [];
  let offset = 0;
  let truncated = false;

  while (items.length < maxRows) {
    const pageLimit = Math.min(pageSize, maxRows - items.length);
    const pageParams = new URLSearchParams(params);
    pageParams.set('$limit', String(pageLimit));
    pageParams.set('$offset', String(offset));

    const page = await fetchSoda(`${baseUrl}?${pageParams}`);
    const pageItems = getItems(page);
    items.push(...pageItems);
    offset += pageItems.length;

    if (pageItems.length < pageLimit || pageItems.length === 0) {
      break;
    }
  }

  if (items.length >= maxRows) {
    const probeParams = new URLSearchParams(params);
    probeParams.set('$limit', '1');
    probeParams.set('$offset', String(offset));
    const probe = await fetchSoda(`${baseUrl}?${probeParams}`);
    truncated = getItems(probe).length > 0;
  }

  if (truncated && !allowTruncated) {
    throw new Error(`${label} exceeded ${maxRows.toLocaleString('en-US')} rows; refine your search.`);
  }

  return {
    items,
    rows: items,
    meta: truncated ? { truncated: true, limit: maxRows, label } : null,
  };
}

function featureCollection(features, meta = null) {
  const fc = { type: 'FeatureCollection', features };
  if (meta) fc.meta = meta;
  return fc;
}

function mergeMeta(fcs) {
  return fcs.some((fc) => fc?.meta?.truncated)
    ? { truncated: true }
    : null;
}

// SoQL string literal escape: double any single quotes.
function escapeSoql(s) {
  return String(s).replace(/'/g, "''");
}

// SoQL `LIKE` is case-sensitive and Winnipeg's data is stored in mixed
// case (e.g. `10 MONARCH MEWS`, `R1M - RES - S F - MEDIUM`). Wrap both
// the column and the search term in upper() so searches are
// case-insensitive — typing "monarch" matches "10 MONARCH MEWS".
function likeClause(column, value) {
  return `upper(${column}) like '%${escapeSoql(String(value).toUpperCase())}%'`;
}

/**
 * Build the SoQL clauses for the civic-address search inputs (range +
 * street name). Returns an array of clause strings (0-3 entries) that
 * the caller AND-joins with the rest of the where-clause.
 *
 * Schema notes (d4mq-wa44 + cam2-ii3u):
 *   - `street_number` is stored as a NUMBER type (not text) and is
 *     populated for ~100% of rows. Direct numeric comparison works,
 *     no `::number` cast needed.
 *   - `street_name` is uppercase text. Wrap user input in upper() for
 *     a case-insensitive substring match.
 *
 * Range semantics:
 *   - From and To both filled, equal       -> exact-number match
 *   - From and To both filled, To > From   -> closed range
 *   - From only                            -> open upper bound
 *   - To only                              -> open lower bound
 *   - Both empty                           -> no number filter
 */
export function buildAddressClauses({ addressFrom, addressTo, addressStreet, addressStreetExact }) {
  const out = [];
  const from = parseStreetNumber(addressFrom);
  const to   = parseStreetNumber(addressTo);
  if (from != null && to != null) {
    out.push(from === to
      ? `street_number = ${from}`
      : `street_number BETWEEN ${Math.min(from, to)} AND ${Math.max(from, to)}`);
  } else if (from != null) {
    out.push(`street_number >= ${from}`);
  } else if (to != null) {
    out.push(`street_number <= ${to}`);
  }
  if (addressStreet && String(addressStreet).trim()) {
    const sc = streetNameClause(addressStreet, !!addressStreetExact);
    if (sc) out.push(sc);
  }
  return out;
}

// Tokens dropped from the TAIL of a street query: the street type lives in a
// separate street_type column in both d4mq-wa44 and cam2-ii3u, so "PORTAGE
// AVENUE" / "MAIN ST" matched nothing before normalization. Built from the
// distinct street_type values observed on d4mq-wa44 plus the common
// abbreviations in STREET_TYPE_ALIASES. Dropping a token can only WIDEN a
// substring LIKE, never lose a match.
const STREET_QUERY_TYPE_TOKENS = new Set([
  ...Object.keys(STREET_TYPE_ALIASES),
  ...Object.values(STREET_TYPE_ALIASES),
  'AVENUE', 'STREET', 'DRIVE', 'ROAD', 'CRESCENT', 'BAY', 'BOULEVARD', 'PLACE',
  'WAY', 'COVE', 'HIGHWAY', 'LANE', 'COURT', 'TRAIL', 'GATE', 'ROW', 'CLOSE',
  'POINT', 'PATH', 'PARK', 'CIRCLE', 'GROVE', 'WALK', 'PARKWAY', 'TERRACE',
]);
// French generics lead the name in written St. Boniface addresses ("Rue
// Marion", "Boulevard Provencher") but street_name stores only the name
// ("MARION"; "DE LA CATHEDRALE" with street_type AVENUE) — drop them.
const STREET_QUERY_FRENCH_PREFIXES = new Set([
  'RUE', 'AVENUE', 'BOULEVARD', 'CHEMIN', 'PROMENADE', 'IMPASSE', 'ALLEE',
]);
// Street types by full word (the assessment roll's spelling) with the
// abbreviations people type and the Civic Addresses dataset (cam2-ii3u)
// stores: the roll says AVENUE, cam2 says AVE. A type clause matches every
// spelling so both datasets agree. Values checked against both datasets'
// distinct street_type lists, 2026-12-03.
export const STREET_TYPE_WORDS = {
  AVENUE: ['AVE', 'AV'], STREET: ['ST'], DRIVE: ['DR'], ROAD: ['RD'],
  CRESCENT: ['CRES', 'CRESC'], BAY: [], BOULEVARD: ['BLVD', 'BVD'], PLACE: ['PL'],
  WAY: ['WY'], COVE: ['CV'], HIGHWAY: ['HWY'], LANE: ['LN'], COURT: ['CRT', 'CT'],
  TRAIL: ['TRL'], GATE: [], ROW: [], CLOSE: ['CL'], POINT: ['PT'], PATH: [],
  PARK: ['PK'], CIRCLE: ['CIR'], GROVE: ['GRV'], WALK: [], PARKWAY: ['PKWY', 'PKY'],
  TERRACE: ['TERR', 'TER'], PROMENADE: ['PROM'], COMMON: [], CROSSING: ['CROSS'],
  BEND: [], SQUARE: ['SQ'], KEY: [], RIDGE: [], GARDENS: ['GDNS'], GARDEN: ['GDN'],
  RUN: [], ALLEY: [], MEWS: [], FREEWAY: ['FWY'], PASS: [], VISTA: [], HOLLOW: [],
};
const STREET_TYPE_CANON = new Map();
for (const [full, abbrs] of Object.entries(STREET_TYPE_WORDS)) {
  STREET_TYPE_CANON.set(full, full);
  for (const a of abbrs) STREET_TYPE_CANON.set(a, full);
}
/** 'AVE' / 'AVENUE' / 'AV' -> 'AVENUE'; null when not a street type. */
export function canonicalStreetType(token) {
  return STREET_TYPE_CANON.get(String(token ?? '').toUpperCase().replace(/\./g, '').trim()) || null;
}
/** Every spelling of one canonical type, for an IN (...) clause. */
export function streetTypeSpellings(full) {
  return [full, ...(STREET_TYPE_WORDS[full] || [])];
}

const STREET_QUERY_DIRECTIONS = new Set([
  'N', 'S', 'E', 'W', 'NORTH', 'SOUTH', 'EAST', 'WEST',
]);

/**
 * Case- and punctuation-folded form of a street name, matching exactly
 * what streetNameClause strips off the COLUMN — apostrophes and periods,
 * nothing else. Both sides of the comparison have to fold identically or
 * "ST MARY'S" and "ST MARYS" stop being the same street. Exported so the
 * typeahead (lib/streetSuggest.js) keys its list the same way.
 */
export function streetKey(raw) {
  return String(raw ?? '')
    .toUpperCase()
    .replace(/[.'’]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// Every street_name the assessment roll actually carries, in streetKey
// form. Populated as a side effect of fetchStreetNames(); null until then
// and null forever in node, where normalizeStreetQuery keeps its original
// behaviour. See the note in normalizeStreetQuery for what it is FOR.
let KNOWN_STREET_NAMES = null;

/**
 * Normalize a street-name query to the form the datasets store. The raw
 * input zeroed out for the most natural spellings — verified live:
 * "St. Mary's Rd", "St Marys", "Saint Marys Road", "Portage Ave", and
 * "Rue Marion" all returned 0 rows against 185-1,029 real parcels.
 *
 *  - strips . ' ’ (d4mq-wa44 stores "ST MARY'S", cam2-ii3u "ST MARYS" —
 *    the SoQL side strips the same chars so both spellings match both)
 *  - collapses whitespace
 *  - drops a leading French generic and a trailing direction/type token
 *  - expands leading SAINT → ST (dataset convention)
 *
 * Those rules only ever WIDEN the substring match — normalization can add
 * results but never hide one — with one deliberate exception, `known`.
 *
 * 56 street names on the roll END in a word this function reads as a
 * street type or a direction: ELM PARK, GOLDEN GATE, MIDDLE GATE, NORTH
 * POINT, LINDEN TERRACE, PARK EAST, WILDWOOD E. Truncating those turned
 * "PARK EAST" (237 parcels) into "PARK" and returned 2,686 parcels across
 * 47 different streets — a 17x over-return that reads as a successful
 * search. When `known` says the untruncated string is itself a street the
 * roll carries, the token stays. That narrows the result, but only ever
 * to the street the user actually named: nothing on PARK EAST is lost,
 * only the 46 other PARK-something streets that were never asked for.
 *
 * `known` defaults to whatever fetchStreetNames() has loaded, so a search
 * that runs before the list arrives — or in node, where nothing loads it
 * — behaves exactly as it always did, i.e. wider. Failing open is the
 * right direction for the same reason it is everywhere else here.
 */
export function normalizeStreetQuery(raw, known = KNOWN_STREET_NAMES) {
  return splitStreetQuery(raw, known).name;
}

/**
 * normalizeStreetQuery's name plus the street TYPE it dropped, as the
 * roll's full word: "Victoria Ave" -> { name: 'VICTORIA', type: 'AVENUE' }.
 * The type is what lets a search mean Victoria Avenue and not Victoria
 * Crescent (Jason, 2026-12-03). null when no type was typed, or when the
 * whole string is itself a street the roll carries (ELM PARK keeps PARK
 * as part of its name, not as a type).
 */
export function splitStreetQuery(raw, known = KNOWN_STREET_NAMES) {
  const s = streetKey(raw);
  if (!s) return { name: '', type: null };
  const tokens = s.split(' ');
  if (tokens.length > 1 && STREET_QUERY_FRENCH_PREFIXES.has(tokens[0])) tokens.shift();
  if (tokens[0] === 'SAINT') tokens[0] = 'ST';
  const isKnown = () => known != null && known.has(tokens.join(' '));
  if (isKnown()) return { name: tokens.join(' '), type: null };
  if (tokens.length > 1 && STREET_QUERY_DIRECTIONS.has(tokens[tokens.length - 1])) tokens.pop();
  if (isKnown()) return { name: tokens.join(' '), type: null };
  let type = null;
  if (tokens.length > 1 && STREET_QUERY_TYPE_TOKENS.has(tokens[tokens.length - 1])) {
    type = canonicalStreetType(tokens.pop());
  }
  return { name: tokens.join(' '), type };
}

const streetTypeClause = (full) => `upper(street_type) in (${streetTypeSpellings(full).map((t) => `'${t}'`).join(', ')})`;

/**
 * Punctuation-insensitive street_name match. Strips apostrophes and periods
 * from BOTH sides — the column via nested SoQL replace() (same pattern
 * zoningClause uses for hyphens; '''' is SoQL for a single-quote literal),
 * the input via normalizeStreetQuery. 143 street_name rows carry periods
 * and the two datasets disagree on apostrophes ("ST MARY'S" vs "ST MARYS").
 */
function streetNameClause(value, exact = false) {
  const column = `upper(replace(replace(street_name,'''',''),'.',''))`;
  // `exact` is set when the name was PICKED from the typeahead, so it is
  // the roll's own spelling and means that one street: CHARLES must not
  // also return ST CHARLES, which a substring LIKE always would. No
  // normalizeStreetQuery here — a picked name is never a typed "Ave".
  //
  // A pick can carry its type ("VICTORIA AVENUE", from the per-type rows).
  // Matched as either the whole string being the name (ELM PARK) or the
  // name plus that type, so it reads right whether or not the known-name
  // list has loaded yet (a link restored on a cold tab).
  if (exact) {
    const key = streetKey(value);
    if (!key) return null;
    const whole = `${column} = '${escapeSoql(key)}'`;
    const tokens = key.split(' ');
    const type = tokens.length > 1 ? canonicalStreetType(tokens[tokens.length - 1]) : null;
    if (!type) return whole;
    const rest = tokens.slice(0, -1).join(' ');
    return `(${whole} OR (${column} = '${escapeSoql(rest)}' AND ${streetTypeClause(type)}))`;
  }
  // Typed: "Victoria Ave" searches the VICTORIA names with type AVENUE.
  const { name, type } = splitStreetQuery(value);
  if (!name) return null;
  const like = `${column} like '%${escapeSoql(name)}%'`;
  return type ? `(${like} AND ${streetTypeClause(type)})` : like;
}

// Row endpoint for the assessment dataset. ASSESS_URL is the .geojson
// one, which would ship 245K polygons for a query that wants three text
// columns.
const ASSESS_ROWS_URL = 'https://data.winnipeg.ca/resource/d4mq-wa44.json';
const STREET_NAMES_CACHE_KEY = 'wpg-street-names-v1';
// Street names are a near-static vocabulary — a new subdivision adds a
// handful a year. A month between refetches keeps the typeahead instant
// on a cold tab without letting the list drift out of date for long.
const STREET_NAMES_TTL_MS = 30 * 24 * 60 * 60 * 1000;

let streetNamesPromise = null;

/**
 * Every street_name on the assessment roll, with its street type(s) and
 * parcel count — the vocabulary behind the Street Name typeahead.
 *
 * One grouped query, not a scan: `$group=street_name,street_type` returns
 * 4,374 rows (4,238 distinct names) for ~258 KB, against 245K parcels if
 * you asked for the rows. Sourced from the ASSESSMENT roll rather than
 * Civic Addresses on purpose — lib/streetSuggest.js's header has the
 * measurement, but short version: cam2-ii3u carries 115 street names with
 * no assessment parcel under them, and offering those would suggest
 * streets the search returns nothing for.
 *
 * Side effect: populates KNOWN_STREET_NAMES, which is what stops
 * normalizeStreetQuery truncating ELM PARK to ELM. That is deliberate
 * coupling — the list and the rule that consumes it should not be able to
 * load separately and disagree.
 *
 * Cached in localStorage for a month. A cache read that throws or parses
 * to junk just falls through to the network; a write that throws (quota,
 * private mode) is ignored, since the in-memory promise already covers
 * the session.
 */
export async function fetchStreetNames() {
  if (streetNamesPromise) return streetNamesPromise;
  streetNamesPromise = (async () => {
    const cached = readCachedStreetNames();
    if (cached) {
      rememberStreetNames(cached);
      return cached;
    }
    const params = new URLSearchParams({
      $select: 'street_name,street_type,count(*) AS n',
      $group: 'street_name,street_type',
      $limit: '8000',
    });
    const rows = await fetchSoda(`${ASSESS_ROWS_URL}?${params}`);
    const clean = (Array.isArray(rows) ? rows : [])
      .filter((r) => String(r?.street_name ?? '').trim())
      .map((r) => ({
        street_name: String(r.street_name).trim(),
        street_type: String(r.street_type ?? '').trim(),
        n: Number(r.n) || 0,
      }));
    rememberStreetNames(clean);
    writeCachedStreetNames(clean);
    return clean;
  })().catch((err) => {
    // Let the next caller try again rather than pinning the failure for
    // the rest of the session.
    streetNamesPromise = null;
    throw err;
  });
  return streetNamesPromise;
}

function rememberStreetNames(rows) {
  KNOWN_STREET_NAMES = new Set(rows.map((r) => streetKey(r.street_name)));
}

function readCachedStreetNames() {
  try {
    const raw = localStorage.getItem(STREET_NAMES_CACHE_KEY);
    if (!raw) return null;
    const { ts, rows } = JSON.parse(raw);
    if (!Array.isArray(rows) || !rows.length) return null;
    if (!(Date.now() - ts < STREET_NAMES_TTL_MS)) return null;
    return rows;
  } catch { return null; }
}

function writeCachedStreetNames(rows) {
  try {
    localStorage.setItem(STREET_NAMES_CACHE_KEY, JSON.stringify({ ts: Date.now(), rows }));
  } catch { /* quota or private mode — the session cache is enough */ }
}

/** Parse a From/To bound to a positive integer; null on empty/garbage.
 *  Accepts Winnipeg's unit-address form "3-456" (unit 3 at number 456) by
 *  taking the TRAILING number — street_number is a NUMBER column and the
 *  unit prefix lives in unit_number / full_address ("4-238 PORTAGE AVENUE"),
 *  so parseInt's old answer (3) searched the wrong block entirely. */
function parseStreetNumber(raw) {
  if (raw == null || raw === '') return null;
  const s = String(raw).trim();
  const unitForm = s.match(/^(\d+)\s*-\s*(\d+)$/);
  const n = unitForm ? parseInt(unitForm[2], 10) : parseInt(s, 10);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/**
 * Build the roll-number SoQL clause based on the user input. Two modes,
 * automatically detected from the input:
 *
 *  - Single value (no commas/whitespace separators)
 *      "300"            → `upper(roll_number) like '%300%'`
 *    Partial-match LIKE — historical behaviour, lets the user type a
 *    fragment like a street block.
 *
 *  - Comma-separated list (>= 2 tokens after splitting on
 *    comma/whitespace/semicolon/newline/tab)
 *      "1000001000, 03093017710, 13052686500"
 *      → `roll_number IN ('01000001000','03093017710','13052686500')`
 *    Exact multi-roll lookup. Each token is normalised via
 *    `normalizeRoll` — strips non-digits and pads to 11 chars — so
 *    pasted lists tolerate missing leading zeros and stray formatting
 *    (commas vs newlines from Excel, tabs from a CSV cell, etc.).
 *
 * Returns the SoQL clause string, or null when input is empty.
 */
/**
 * Split a roll field into its individual tokens. Delimiters: whitespace,
 * comma, semicolon, and ampersand — so a pasted "03031870000 & 3031865000"
 * (with or without spaces) lists both rolls. Exported shape is the array
 * so callers can count tokens without rebuilding the split rule.
 */
export function splitRollTokens(roll) {
  if (!roll) return [];
  return String(roll).split(/[\s,;&]+/).map((s) => s.trim()).filter(Boolean);
}

/**
 * Hard cap on one IN-list, protecting against blowing past Socrata's
 * URL/clause-length limits. Typical use is < 10 rolls; 500 is a
 * comfortable ceiling that still fits in one query. Lists longer than
 * this are CHUNKED by searchAssessmentParcels rather than truncated here.
 */
export const ROLL_IN_CAP = 500;

export function rollClause(roll) {
  if (!roll) return null;
  const tokens = splitRollTokens(roll);
  if (tokens.length <= 1) {
    return likeClause('roll_number', roll);
  }
  const normalised = tokens.map(normalizeRoll).filter(Boolean);
  if (normalised.length === 0) return null;
  const capped = normalised.slice(0, ROLL_IN_CAP);
  const inList = capped.map((r) => `'${escapeSoql(r)}'`).join(',');
  return `roll_number IN (${inList})`;
}

/**
 * Build the zoning SoQL clause. d4mq-wa44 stores zoning text without a
 * hyphen between the alpha prefix and the numeric/alpha suffix —
 * `R1M - RES - S F - MEDIUM`, `R2 - RES - TWO FAMILY`, etc. But the
 * area-weighted enrichment from dxrp-w6re populates the displayed
 * Zoning column with the *hyphenated* zone code (`R1-M`, `C2`, `PR1`,
 * `D-OS-DT`). So a user reading the table column and typing it back
 * would get zero results because the hyphens don't match.
 *
 * Strip hyphens from BOTH sides of the LIKE so `R1-M`, `R1M`, and
 * `R-1-M` all resolve the same. Uses SoQL's `replace(col, find, sub)`
 * — confirmed available on the Winnipeg Socrata instance.
 */
export function zoningClause(value) {
  if (!value) return null;
  const stripped = String(value).toUpperCase().replace(/-/g, '');
  if (!stripped) return null;
  return `upper(replace(zoning,'-','')) like '%${escapeSoql(stripped)}%'`;
}

/**
 * Property Search's PUCS filter (Jason, 2026-10-07). `codes` is the list
 * lib/pucs.js pucsFilterCodes() resolved from the drop-down. The column
 * holds "RESSD - DETACHED SINGLE DWELLING", so each code matches as a
 * prefix; every code is five letters, so none is a prefix of another.
 * SERVER-SIDE, like the water filter: a post-filter over the first page
 * would return "the RESMC ones among the first N", not all of them. Codes
 * are validated to letters/digits, so nothing user-typed reaches the SoQL.
 */
export function pucsClause(codes) {
  const clean = (Array.isArray(codes) ? codes : [])
    .map((c) => String(c).trim().toUpperCase())
    .filter((c) => /^[A-Z0-9]{2,8}$/.test(c));
  if (!clean.length) return null;
  const likes = clean.map((c) => `upper(property_use_code) like '${c}%'`);
  return likes.length === 1 ? likes[0] : `(${likes.join(' OR ')})`;
}

/**
 * Suite # clause against d4mq-wa44.unit_number. EXACT, not `like`: a
 * partial "1" would match every suite with a 1 in it, and suite 101 is on
 * nearly every apartment and condo building in the city. The column is
 * inconsistent about leading zeros ("001-817 ST MARY'S ROAD" beside
 * "1-480 CHALFONT ROAD") and this Socrata instance has no ltrim(), so the
 * zero-padded spellings are listed out instead.
 */
export function suiteClause(value) {
  const core = String(value ?? '').trim().toUpperCase().replace(/^#/, '').replace(/^0+(?=.)/, '');
  if (!core) return null;
  const spellings = [core, `0${core}`, `00${core}`, `000${core}`];
  return `upper(unit_number) IN (${spellings.map((s) => `'${escapeSoql(s)}'`).join(',')})`;
}

/**
 * Condo Unit clause against Survey Parcels (sjjm-nj47). A condominium
 * unit is its own survey parcel with lot "UNIT 38" (sometimes "Unit 38")
 * and description "Condominium"; the lot never carries a leading zero.
 * Exact on the number for the same reason as suiteClause. The user may
 * type "38" or "Unit 38".
 */
export function condoUnitClause(value) {
  const core = String(value ?? '').trim().toUpperCase()
    .replace(/^UNIT\s*/, '').replace(/^0+(?=.)/, '');
  if (!core) return null;
  return `upper(lot) = 'UNIT ${escapeSoql(core)}'`;
}

/**
 * Condo plan clause against Survey Parcels. The open data has no
 * condominium CORPORATION number (the WCC No.), so the Condo Corp box
 * searches by condominium plan, which identifies the same building. A
 * plan shows up two ways: each unit parcel carries it as `plan` beside
 * description "Condominium", and the underlying survey lot says
 * "Condominium Plan 43498" (sometimes after a prefix, "Part lot,
 * Condominium Plan 46972"). Both are returned, so the search shows the
 * units and the land under them. The description match is anchored on
 * the number's end so plan 4 does not match plan 41894.
 */
export function condoPlanClause(value) {
  const plan = String(value ?? '').trim().toUpperCase()
    .replace(/^(CONDO(MINIUM)?\s*)?(PLAN|CORP(ORATION)?)?\s*(NO\.?\s*)?#?\s*/, '');
  if (!plan) return null;
  const p = escapeSoql(plan);
  const desc = `upper(description) like '%CONDOMINIUM PLAN ${p}`;
  return `((upper(description) = 'CONDOMINIUM' AND upper(plan) = '${p}')`
    + ` OR ${desc}' OR ${desc},%' OR ${desc} %')`;
}

/**
 * Normalise a single roll-number token to its canonical 11-digit form.
 * Strips any non-digit characters (commas, dashes, spaces) then pads
 * with leading zeros so that "1000001000" and "01000001000" key the
 * same. Returns null when nothing's left after stripping.
 */
export function normalizeRoll(token) {
  const digits = String(token).replace(/[^0-9]/g, '');
  if (!digits) return null;
  return digits.length >= 11 ? digits : digits.padStart(11, '0');
}
