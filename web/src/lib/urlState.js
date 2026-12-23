/*
 * URL state encoding. Serializes a small, explicit set of form-state
 * keys into the browser's query string so a Winnipeg appraiser can
 * paste a session URL and the recipient lands on the same search,
 * overlay set, and sort order.
 *
 * Every parsed value runs through a validator that rejects
 * out-of-range / malformed input. Unknown query params are ignored.
 * Empty / default values aren't emitted so a fresh page load
 * produces a clean URL.
 *
 * The schema covers 30 keys:
 *   - 14 search inputs (lot, block, plan, desc, roll, addressFrom,
 *     addressTo, addressStreet, zoning, suite, condoUnit, condoPlan,
 *     duMode, duMin)
 *   - overlay toggles (survey, assess, allParcels, dwellingUnits, zoning,
 *     traffic, secondaryPlans, infill, mallsCorridors, transit,
 *     contam, dimensions, streets) — each a boolean
 *   - 1 neighbourhoods mode (3-state cycle: clusters / individual;
 *     omitted means off)
 *   - 2 sort (sortCol, sortDir)
 *   - 1 tab (property | sales) — Phase 7
 *   - 2 numbering: numberingToggle ("Number parcels", under the active
 *     tab's action row) and numberingOrder ("Entry order" beside it)
 *   - 1 subjectRoll (the sales-tab subject parcel) — Phase 7 fu2
 *
 * Map center/zoom/basemap are deliberately NOT encoded (the locked
 * Phase 8 decision was to keep URLs compact).
 */

const STRING_MAX = 200;

function cleanString(v) {
  if (typeof v !== 'string') return undefined;
  const trimmed = v.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > STRING_MAX) return undefined;
  return trimmed;
}

function cleanInt(min, max) {
  return (v) => {
    if (typeof v !== 'string') return undefined;
    const n = Number.parseInt(v, 10);
    if (!Number.isFinite(n)) return undefined;
    if (n < min || n > max) return undefined;
    return n;
  };
}

/**
 * A finite decimal inside [min, max], for the params that are distances
 * rather than counts. cleanInt would silently truncate "1.5" to 1, which
 * on a radius is not a rounding error — it is a different search.
 */
function cleanNumber(min, max) {
  return (v) => {
    if (typeof v !== 'string') return undefined;
    const n = Number.parseFloat(v);
    if (!Number.isFinite(n)) return undefined;
    if (n < min || n > max) return undefined;
    return n;
  };
}

function oneOf(allowed) {
  const set = new Set(allowed);
  return (v) => (typeof v === 'string' && set.has(v) ? v : undefined);
}

function cleanBool(v) {
  if (typeof v !== 'string') return undefined;
  if (v === '1' || v === 'true') return true;
  if (v === '0' || v === 'false') return false;
  return undefined;
}

function formatBool(b) {
  if (b === true) return '1';
  if (b === false) return '0';
  return null;
}

// Known data-col keys on the results table. sortCol is restricted to
// this set so a malformed URL can't push junk into the sort handler.
// Source of truth: lib/columnsRegistry.js — sortable === true.
import { SORTABLE_COLUMN_KEYS } from './columnsRegistry.js';
const SORT_COLS = SORTABLE_COLUMN_KEYS;

export const SCHEMA = {
  // --- Search inputs (14) ---
  lot:           { param: 'l',  validate: cleanString,            format: (v) => v },
  block:         { param: 'b',  validate: cleanString,            format: (v) => v },
  plan:          { param: 'p',  validate: cleanString,            format: (v) => v },
  desc:          { param: 'd',  validate: cleanString,            format: (v) => v },
  roll:          { param: 'r',  validate: cleanString,            format: (v) => v },
  addressFrom:   { param: 'af', validate: cleanString,            format: (v) => v },
  addressTo:     { param: 'at', validate: cleanString,            format: (v) => v },
  addressStreet: { param: 'as', validate: cleanString,            format: (v) => v },
  // Street was picked from the typeahead: match it exactly, not as a
  // substring (CHARLES without ST CHARLES).
  addressStreetExact: { param: 'ax', validate: cleanBool,         format: formatBool },
  zoning:        { param: 'z',  validate: cleanString,            format: (v) => v },
  pucs:          { param: 'pu', validate: cleanString,            format: (v) => v },
  suite:         { param: 'su', validate: cleanString,            format: (v) => v },
  condoUnit:     { param: 'cu', validate: cleanString,            format: (v) => v },
  condoPlan:     { param: 'cp', validate: cleanString,            format: (v) => v },
  duMode:        { param: 'du', validate: oneOf(['zero', 'min']), format: (v) => v },
  duMin:         { param: 'dn', validate: cleanInt(1, 9999),      format: (v) => String(v) },

  // --- Overlay toggles (18) + Multi-Family threshold ---
  // Each is a boolean; the caller-side captureState() only emits a
  // toggle when its current value differs from the page default
  // (assess starts ON; everything else starts OFF). That keeps
  // default-state URLs clean.
  surveyToggle:         { param: 'sv', validate: cleanBool, format: formatBool },
  assessToggle:         { param: 'av', validate: cleanBool, format: formatBool },
  allParcelsToggle:     { param: 'ap', validate: cleanBool, format: formatBool },
  allSurveyToggle:      { param: 'ay', validate: cleanBool, format: formatBool },
  dwellingUnitsToggle:  { param: 'dl', validate: cleanBool, format: formatBool },
  zoningToggle:         { param: 'zo', validate: cleanBool, format: formatBool },
  trafficToggle:        { param: 'tr', validate: cleanBool, format: formatBool },
  // Traffic source: the City flow map is the default (not emitted).
  trafficSource:        { param: 'ts', validate: oneOf(['flow-2023', 'flow-2022', 'flow-2019', 'flow-2018', 'flow-2015', 'flow-2012', 'flow-2009', 'flow-2008', 'change', 'counts']), format: (v) => v },
  secondaryPlansToggle: { param: 'sp', validate: cleanBool, format: formatBool },
  infillToggle:         { param: 'if', validate: cleanBool, format: formatBool },
  mallsCorridorsToggle: { param: 'mc', validate: cleanBool, format: formatBool },
  // `aa` was missing when the Airport Area overlay shipped, so main.js
  // captured the toggle and encodeState silently dropped it; the URL
  // never carried it. Added 2026-10-09 with the walkshed.
  airportToggle:        { param: 'aa', validate: cleanBool, format: formatBool },
  ourWpgToggle:         { param: 'ow', validate: cleanBool, format: formatBool },
  downtownToggle:       { param: 'db', validate: cleanBool, format: formatBool },
  transitWalkshedToggle: { param: 'ws', validate: cleanBool, format: formatBool },
  centrePortToggle:     { param: 'cpw', validate: cleanBool, format: formatBool },
  districtPlannersToggle: { param: 'dp', validate: cleanBool, format: formatBool },
  transitToggle:        { param: 'bt', validate: cleanBool, format: formatBool },
  contamToggle:         { param: 'cn', validate: cleanBool, format: formatBool },
  floodDfaToggle: { param: 'fd', validate: cleanBool, format: formatBool },
  floodSmaToggle: { param: 'fm', validate: cleanBool, format: formatBool },
  floodF200Toggle: { param: 'f2', validate: cleanBool, format: formatBool },
  floodHistToggle: { param: 'fh', validate: cleanBool, format: formatBool },
  floodCorridorToggle: { param: 'fc', validate: cleanBool, format: formatBool },
  unitLabelsToggle:     { param: 'ul', validate: cleanBool, format: formatBool },
  dimensionsToggle:     { param: 'dm', validate: cleanBool, format: formatBool },
  streetsToggle:        { param: 'st', validate: cleanBool, format: formatBool },
  mfToggle:             { param: 'mf', validate: cleanBool, format: formatBool },
  // Multi-Family threshold (floor 3, lib/multiFamily.js); emitted only off the default.
  mfMinDu:              { param: 'mn', validate: cleanInt(3, 9999), format: (v) => String(v) },
  // Public Notices & Rezonings point layer + its years-back window (default 5, not emitted).
  publicNoticesToggle:  { param: 'nz', validate: cleanBool, format: formatBool },
  publicNoticesYears:   { param: 'py', validate: oneOf(['1', '2', '3', '10', 'all']), format: (v) => v },
  // Which sources it draws (default both, not emitted).
  publicNoticesSource:  { param: 'ps', validate: oneOf(['notice', 'bylaw']), format: (v) => v },
  // By-law parcel-count range; blank (no limit) is not emitted.
  publicNoticesParcelsMin: { param: 'pa', validate: cleanInt(1, 9999), format: (v) => String(v) },
  publicNoticesParcelsMax: { param: 'pb', validate: cleanInt(1, 9999), format: (v) => String(v) },
  // New Plans overlay (survey plans registered since the oldest survey snapshot).
  newPlansToggle:       { param: 'np', validate: cleanBool, format: formatBool },
  // New Plans lot-count range; blank (no limit) is not emitted.
  newPlansLotsMin:      { param: 'nl', validate: cleanInt(1, 9999), format: (v) => String(v) },
  newPlansLotsMax:      { param: 'nx', validate: cleanInt(1, 9999), format: (v) => String(v) },
  // The New development section's shared years-back window (New Plans,
  // New Condos, Redevelopment Permits). Default 5, not emitted; '5' is still
  // accepted from links made when the default was all.
  newPlansYears:        { param: 'ny', validate: oneOf(['1', '2', '3', '5', '10', 'all']), format: (v) => v },
  // New Condos overlay + its type (default all, not emitted).
  newCondosToggle:      { param: 'nc', validate: cleanBool, format: formatBool },
  newCondosKind:        { param: 'ck', validate: oneOf(['apartment', 'townhouse']), format: (v) => v },

  // Redevelopment permits (New development) + which permits (default all)
  // and new-homes mode (default auto = fade in new subdivisions); defaults
  // are not emitted. ry= is the old per-overlay period, read only: main.js
  // applies it to the shared dropdown when a link has no ny=.
  redevToggle:          { param: 'rd', validate: cleanBool, format: formatBool },
  redevYears:           { param: 'ry', validate: oneOf(['3', '10']), format: (v) => v },
  // rk (demolitions / new construction) retired 2026-12-04; old links ignore it.
  redevFocus:           { param: 'rf', validate: oneOf(['res', 'multi-nonres', 'nonres']), format: (v) => v },
  redevArea:            { param: 'ra', validate: oneOf(['1', '2', 'cluster']), format: (v) => v },
  redevHomes:           { param: 'rh', validate: oneOf(['all', 'hide']), format: (v) => v },
  // Development Permits + which kinds (default all, not emitted).
  devPermitsToggle:     { param: 'dv', validate: cleanBool, format: formatBool },
  devPermitsShow:       { param: 'dw', validate: oneOf(['no-homes', 'use', 'multi', 'nonres']), format: (v) => v },
  // Historical Resources + which lists (default both, not emitted).
  heritageToggle:       { param: 'hr', validate: cleanBool, format: formatBool },
  heritageShow:         { param: 'hs', validate: oneOf(['listed']), format: (v) => v },

  // --- Neighbourhoods mode (1) ---
  neighbourhoodsMode: { param: 'nh', validate: oneOf(['clusters', 'individual']), format: (v) => v },

  // --- Zoning Changes pill (1): Off is the default and is not emitted ---
  zoningChangesMode: { param: 'zc', validate: oneOf(['show', 'filter']), format: (v) => v },

  // --- Sort (2) ---
  sortCol: { param: 'sc', validate: oneOf(SORT_COLS),       format: (v) => v },
  sortDir: { param: 'sd', validate: oneOf(['asc', 'desc']), format: (v) => v },

  // --- Tab (1, Phase 7) ---
  // captureUrlState should only emit `tab` when it differs from the
  // page default ('property') so a fresh load keeps a clean URL.
  tab: { param: 't', validate: oneOf(['property', 'sales']), format: (v) => v },

  // --- Number parcels (1) ---
  // The "Number parcels" checkbox (under the active tab's action row).
  // Worth a param because the numbers are what a shared link is usually
  // FOR — "look at #7" is meaningless if the recipient's map opens
  // unnumbered. Off by default, so captureState only emits it when on.
  numberingToggle: { param: 'nu', validate: cleanBool, format: formatBool },
  // "Entry order" beside it — number in the order the rolls were entered.
  // Same reasoning: "#3" in a shared link has to land on the same parcel
  // for the recipient, and that depends on the order rule as much as on
  // the toggle. Off by default, so only emitted when on.
  numberingOrder: { param: 'no', validate: cleanBool, format: formatBool },
  // "Locator: Pin" — a one-parcel result drawn as a pin instead of its
  // shape. Off by default, so only emitted when on.
  pinToggle: { param: 'pn', validate: cleanBool, format: formatBool },

  // --- Subject roll (1, Phase 7 follow-up 2) ---
  // The subject parcel against which loaded sales are compared
  // (powers the Dist km column + Sale/Asmt grouping). Plain string
  // so 10-digit and 11-digit forms both round-trip; main.js
  // normalizes via normalizeRoll() on read.
  subjectRoll: { param: 'sr', validate: cleanString, format: (v) => v },

  // --- N1 crosswalk filter (Sales tab) ---
  // 'any' is the default and never emitted; only the two narrowing
  // states are shareable.
  salesN1: { param: 'n1', validate: oneOf(['matched', 'unmatched']), format: (v) => v },

  // --- Radius from the subject parcel (Sales tab) ---
  // Kilometres, decimals allowed. Blank / 0 is "no limit" and is never
  // emitted, so the lower bound is the smallest meaningful radius rather
  // than 0. The upper bound is far past Winnipeg's ~30 km span — wide
  // enough never to reject something a user meant, tight enough that a
  // malformed URL can't smuggle an absurd number into the filter.
  salesRadiusKm: {
    param: 'rad',
    validate: cleanNumber(0.01, 500),
    format: (v) => {
      const n = Number(v);
      return Number.isFinite(n) && n > 0 ? String(n) : null;
    },
  },
};

const PARAM_TO_KEY = Object.fromEntries(
  Object.entries(SCHEMA).map(([key, def]) => [def.param, key])
);

/**
 * Encode a state object into a URL query string (no leading `?`).
 * Only keys present in SCHEMA with non-null format() output are
 * emitted; null/undefined/empty values are silently dropped so a
 * default state produces an empty string.
 */
export function encodeState(state) {
  if (!state || typeof state !== 'object') return '';
  const usp = new URLSearchParams();
  for (const [key, def] of Object.entries(SCHEMA)) {
    if (!(key in state)) continue;
    const v = state[key];
    // Treat null/undefined/'' as "not set" so the caller can use
    // them as the sentinel for "use default" without a separate
    // delete path.
    if (v == null || v === '') continue;
    const formatted = def.format(v);
    if (formatted == null || formatted === '') continue;
    usp.set(def.param, formatted);
  }
  return usp.toString();
}

/**
 * Decode a URL query string into a state object. Accepts either
 * the leading-`?` form or the bare param string. Each parsed value
 * goes through its schema validator; failures are silently dropped
 * so a malformed URL never throws.
 */
export function decodeState(search) {
  const result = {};
  if (search == null) return result;
  const raw = typeof search === 'string' ? search.replace(/^\?/, '') : '';
  if (!raw) return result;
  let usp;
  try { usp = new URLSearchParams(raw); }
  catch { return result; }
  for (const [param, value] of usp.entries()) {
    const key = PARAM_TO_KEY[param];
    if (!key) continue;
    const def = SCHEMA[key];
    const parsed = def.validate(value);
    if (parsed === undefined) continue;
    result[key] = parsed;
  }
  return result;
}
