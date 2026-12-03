/**
 * New Condos: condominium developments whose units the assessor dates to
 * 2016 or later, one point per condo parcel, split into apartments and
 * row-house condos (townhouses).
 *
 * Built offline by scripts/build-new-condos.mjs into
 * public/new-condos.geojson; drawn by the New Condos overlay in map.js. The
 * grouping lives here so it is unit-tested (test/newCondos.test.js).
 *
 * WHY THIS AND NOT MANITOBA'S "NEW CONDOS". Manitoba finds new condos from
 * the assessed-value history. Winnipeg has none, but every condo unit roll
 * carries the assessor's `year_built` and the condo corporation's parcel
 * (`gisid`): every unit of a development sits on the same shared parcel. So
 * units group into developments exactly, by parcel.
 *
 * Apartment or townhouse is the assessor's own property use code:
 * CNAPT (condo apartment) or CNRES (condo residential: row-house and
 * bare-land condos). Some CNAPT developments number their units 1, 2, 3
 * rather than by floor (101, 201); they may be stacked townhouses or small
 * walk-ups. They stay apartments, as the City codes them, and carry
 * `low_numbers: 1` so the popup can say so.
 */

export const NEW_CONDO_SINCE = 2016;
/** A development needs at least this many unit rolls to be drawn. */
export const MIN_UNITS = 3;

const round6 = (n) => Math.round(n * 1e6) / 1e6;

/** 'apartment' (CNAPT), 'townhouse' (CNRES) or '' for any other code. */
export function condoKind(useCode) {
  const c = String(useCode ?? '').trim().toUpperCase();
  if (c.startsWith('CNAPT')) return 'apartment';
  if (c.startsWith('CNRES')) return 'townhouse';
  return '';
}

/**
 * A unit's building address: the civic address without its unit prefix.
 * Same rules as normalize_civic_address in r/lib_dwelling_units.R.
 * Returns '' when there is no usable civic address.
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

/** The unit prefix of "201-1355 LEE BOULEVARD" ('201'), or ''. */
function unitPrefix(value) {
  const m = /^([A-Z0-9]+)\s*-\s*[0-9]+\s/.exec(String(value ?? '').toUpperCase().trim());
  return m ? m[1] : '';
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

/** The value most items carry; ties go to the smaller (or earlier) one. */
function mode(values) {
  const c = new Map();
  for (const v of values) c.set(v, (c.get(v) || 0) + 1);
  let best = null; let n = 0;
  for (const [v, k] of c) if (k > n || (k === n && v < best)) { best = v; n = k; }
  return best;
}

/**
 * The development's label from its units' building addresses: the one
 * address they share ("99 TEST STREET"); a number range on one street when
 * each unit has its own ("101–117 TEST CRESCENT"); else the commonest street
 * and how many others ("TEST CRESCENT and 1 other street").
 */
export function developmentLabel(addresses) {
  const list = addresses.filter(Boolean);
  if (!list.length) return '';
  const uniq = [...new Set(list)];
  if (uniq.length === 1) return uniq[0];
  const parts = uniq.map((a) => {
    const m = /^(\d+)[A-Z]?\s+(.+)$/.exec(a);
    return m ? { n: Number(m[1]), street: m[2] } : { n: NaN, street: a };
  });
  const streets = new Set(parts.map((p) => p.street));
  if (streets.size === 1) {
    const ns = parts.map((p) => p.n).filter(Number.isFinite);
    const street = parts[0].street;
    if (!ns.length) return street;
    const lo = Math.min(...ns); const hi = Math.max(...ns);
    return lo === hi ? `${lo} ${street}` : `${lo}–${hi} ${street}`;
  }
  const top = mode(parts.map((p) => p.street));
  const others = streets.size - 1;
  return `${top} and ${others} other street${others === 1 ? '' : 's'}`;
}

/**
 * Group unit rows ({ roll_number, full_address, property_use_code, gisid,
 * year_built, centroid_lat, centroid_lon, total_living_area }) into one
 * feature per condo parcel and kind. Units without a known kind, a year or
 * a centroid are skipped; a unit with no parcel id falls back to its
 * building address. Developments under `minUnits` units are dropped.
 * Sorted by year, kind, then label, so the output file is stable.
 */
export function groupCondoDevelopments(rows, { since = NEW_CONDO_SINCE, minUnits = MIN_UNITS } = {}) {
  const groups = new Map();
  const seen = new Set();
  for (const r of rows || []) {
    const kind = condoKind(r.property_use_code);
    const year = num(r.year_built);
    const lat = num(r.centroid_lat);
    const lon = num(r.centroid_lon);
    if (!kind || !Number.isFinite(year) || year < since || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const roll = String(r.roll_number ?? '');
    if (roll) { if (seen.has(roll)) continue; seen.add(roll); }
    const addr = buildingAddress(r.full_address);
    const parcel = String(r.gisid ?? '').trim();
    if (!parcel && !addr) continue;
    const key = `${kind}|${parcel ? `p:${parcel}` : `a:${addr}`}`;
    let g = groups.get(key);
    if (!g) { g = { kind, years: [], lat: 0, lon: 0, areas: [], addrs: [], prefixes: [] }; groups.set(key, g); }
    g.years.push(year);
    g.lat += lat; g.lon += lon;
    g.addrs.push(addr);
    g.prefixes.push(unitPrefix(r.full_address));
    const sf = num(r.total_living_area);
    if (Number.isFinite(sf) && sf > 0) g.areas.push(sf);
  }
  const out = [];
  for (const g of groups.values()) {
    const units = g.years.length;
    if (units < minUnits) continue;
    const props = {
      kind: g.kind,
      address: developmentLabel(g.addrs),
      units,
      year: mode(g.years),
      year_min: Math.min(...g.years),
      year_max: Math.max(...g.years),
      median_sf: median(g.areas),
    };
    if (g.kind === 'apartment') {
      // Floor-numbered units (101, 201...) read as an apartment building;
      // mostly 1, 2, 3 may be stacked townhouses or a small walk-up.
      const numeric = g.prefixes.filter((p) => /^\d+$/.test(p)).map(Number);
      if (numeric.length && numeric.filter((n) => n >= 100).length / numeric.length < 0.8) props.low_numbers = 1;
    }
    out.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [round6(g.lon / units), round6(g.lat / units)] },
      properties: props,
    });
  }
  out.sort((a, b) => a.properties.year - b.properties.year
    || a.properties.kind.localeCompare(b.properties.kind)
    || a.properties.address.localeCompare(b.properties.address));
  return out;
}

/**
 * The New development Within dropdown ('1'...'10' or 'all') as the first
 * year built that is kept. Year built is a year, not a date, so "within 3
 * years" in December 2026 keeps 2023 onward. null = no cut.
 */
export function condoSinceYear(years, today = new Date()) {
  const n = Number(years);
  if (!Number.isFinite(n) || n <= 0) return null;
  return today.getFullYear() - n;
}

/**
 * Developments with units dated within the period: kept when their newest
 * units (year_max) reach the cutoff year, so a phased project that is still
 * adding units stays on the map.
 */
export function filterCondosByYears(fc, years, today = new Date()) {
  const since = condoSinceYear(years, today);
  const features = (fc?.features || []).filter((f) => since == null
    || Number(f?.properties?.year_max ?? f?.properties?.year) >= since);
  return { type: 'FeatureCollection', features };
}

/** Year ramps for the dots, one hue per kind: older pale, newest dark. */
export const CONDO_YEAR_STOPS = {
  apartment: [[2016, '#c6dbef'], [2019, '#6baed6'], [2022, '#2171b5'], [2025, '#08306b']],
  townhouse: [[2016, '#fdd0a2'], [2019, '#fd8d3c'], [2022, '#d94801'], [2025, '#7f2704']],
};

export const CONDO_KIND_LABEL = {
  apartment: 'Condo apartments',
  townhouse: 'Row-house condos (townhouses)',
};

/** Popup lines for one development (plain text; map.js escapes them). */
export function newCondoLines(p) {
  const years = p.year_min === p.year_max ? String(p.year) : `${p.year} (units dated ${p.year_min}–${p.year_max})`;
  const lines = [
    ['Type', CONDO_KIND_LABEL[p.kind] || 'Condo'],
    ['Built', years],
    ['Units', String(p.units)],
  ];
  if (p.median_sf) lines.push(['Median unit', `${Number(p.median_sf).toLocaleString('en-CA')} sf`]);
  return lines;
}

/** A caution for the popup, or ''. */
export function newCondoNote(p) {
  if (Number(p.low_numbers) === 1) {
    return 'Units are numbered 1, 2, 3 rather than by floor: this may be stacked townhouses or a small walk-up. The City codes it as a condo apartment.';
  }
  return '';
}
