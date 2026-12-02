/**
 * New Condo Apartments: condominium apartment buildings whose units the
 * assessor dates to 2016 or later, one point per building.
 *
 * Built offline by scripts/build-new-condos.mjs into
 * public/new-condos.geojson; drawn by the New Condo Apartments overlay in
 * map.js. The grouping lives here so it is unit-tested
 * (test/newCondos.test.js).
 *
 * WHY THIS AND NOT MANITOBA'S "NEW CONDOS". Manitoba finds new condos from
 * the assessed-value history. Winnipeg has none, but every condo unit roll
 * carries the assessor's `year_built`, and apartment-condo units (CNAPT)
 * share their building's civic address behind a unit prefix
 * ("201-1355 LEE BOULEVARD"), so units group into buildings exactly.
 * Row-house condos (CNRES) each have their own civic address and nothing in
 * the City's data ties them to a development, so they are left out rather
 * than guessed at. See README, "Stopped: New Multi-Family and New Condos".
 */

export const NEW_CONDO_SINCE = 2016;
/** A building needs at least this many unit rolls to be drawn. */
export const MIN_UNITS = 3;

const round6 = (n) => Math.round(n * 1e6) / 1e6;

/**
 * A unit's building address: the civic address without its unit prefix.
 * Same rules as normalize_civic_address in r/lib_dwelling_units.R.
 * Returns '' when there is no usable civic address (never grouped).
 */
export function buildingAddress(value) {
  let a = String(value ?? '').toUpperCase().trim().replace(/\s+/g, ' ');
  a = a.replace(/^(?:UNIT|SUITE|STE)\s+[^ ,#-]+[, ]+/, '');
  a = a.replace(/^#\s*[^ ,#-]+[, ]+/, '');
  a = a.replace(/^[A-Z0-9]+\s*-\s*(?=[0-9]+\s)/, '');
  a = a.replace(/\s+/g, ' ').trim();
  if (!a || /^0(?:\s|$)/.test(a)) return '';
  return a;
}

const num = (v) => {
  if (v == null || String(v).trim() === '') return NaN;
  const n = Number(v);
  return Number.isFinite(n) ? n : NaN;
};

function median(xs) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
}

/** The year most units carry (ties go to the earlier year). */
function modeYear(years) {
  const c = new Map();
  for (const y of years) c.set(y, (c.get(y) || 0) + 1);
  let best = null; let n = 0;
  for (const [y, k] of c) if (k > n || (k === n && y < best)) { best = y; n = k; }
  return best;
}

/**
 * Group unit rows ({ roll_number, full_address, year_built, centroid_lat,
 * centroid_lon, total_living_area }) into building features. Units without
 * a year, a centroid or a civic address are skipped; buildings with fewer
 * than `minUnits` units are dropped. Sorted by year, then address, so the
 * output file is stable between builds.
 */
export function groupCondoBuildings(rows, { since = NEW_CONDO_SINCE, minUnits = MIN_UNITS } = {}) {
  const byAddr = new Map();
  for (const r of rows || []) {
    const year = num(r.year_built);
    const lat = num(r.centroid_lat);
    const lon = num(r.centroid_lon);
    const addr = buildingAddress(r.full_address);
    if (!addr || !Number.isFinite(year) || year < since || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    let g = byAddr.get(addr);
    if (!g) { g = { addr, years: [], lat: 0, lon: 0, areas: [], rolls: new Set() }; byAddr.set(addr, g); }
    const roll = String(r.roll_number ?? '');
    if (roll && g.rolls.has(roll)) continue;
    if (roll) g.rolls.add(roll);
    g.years.push(year);
    g.lat += lat; g.lon += lon;
    const sf = num(r.total_living_area);
    if (Number.isFinite(sf) && sf > 0) g.areas.push(sf);
  }
  const out = [];
  for (const g of byAddr.values()) {
    const units = g.years.length;
    if (units < minUnits) continue;
    out.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [round6(g.lon / units), round6(g.lat / units)] },
      properties: {
        address: g.addr,
        units,
        year: modeYear(g.years),
        year_min: Math.min(...g.years),
        year_max: Math.max(...g.years),
        median_sf: median(g.areas),
      },
    });
  }
  out.sort((a, b) => a.properties.year - b.properties.year
    || a.properties.address.localeCompare(b.properties.address));
  return out;
}

/** Year ramp for the dots: older (2016) pale, newest dark. */
export const CONDO_YEAR_STOPS = [
  [2016, '#c6dbef'], [2019, '#6baed6'], [2022, '#2171b5'], [2025, '#08306b'],
];

/** Popup lines for one building (plain text; map.js escapes them). */
export function newCondoLines(p) {
  const years = p.year_min === p.year_max ? String(p.year) : `${p.year} (units dated ${p.year_min}–${p.year_max})`;
  const lines = [
    ['Built', years],
    ['Condo units', String(p.units)],
  ];
  if (p.median_sf) lines.push(['Median unit', `${Number(p.median_sf).toLocaleString('en-CA')} sf`]);
  return lines;
}
