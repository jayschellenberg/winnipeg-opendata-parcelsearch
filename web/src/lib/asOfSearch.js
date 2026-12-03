/**
 * Historical (as-of-date) overlay — Property Search answers for the snapshot.
 *
 * With Historical on, a roll or address search is about the "As of" date:
 * rolls and addresses the snapshot has and today's roll does not are found,
 * rolls created since are left out, and every row shows what the snapshot
 * recorded (address, zoning, land area, assessed value, property use and
 * outline) in place of today's record.
 *
 * Two sources, both built per snapshot by the R pipeline:
 *   - the citywide lookup (lib/historicalSearch.js: roll, address and a point
 *     inside every assessment parcel) says WHICH rolls existed and matches a
 *     search against them;
 *   - the per-neighbourhood parcel shards in wpg-parcel-history
 *     (<snap>/parcels/<SLUG>.json) carry each roll's record and outline.
 *
 * Pure (GeoJSON and plain objects in and out) so it is unit-tested
 * (test/asOfSearch.test.js). Fetching, and finding the neighbourhood a point
 * falls in, belong to main.js.
 */

import { normalizeAddress } from './historicalSearch.js';

const digitsOf = (v) => String(v ?? '').replace(/\D/g, '');

/** Index of `roll` in the lookup's sorted rolls, or -1. */
export function indexOfRoll(index, roll) {
  const rolls = index?.rolls;
  const key = String(roll ?? '');
  if (!rolls || !key) return -1;
  let lo = 0, hi = rolls.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (rolls[mid] < key) lo = mid + 1; else hi = mid;
  }
  return rolls[lo] === key ? lo : -1;
}

/** The lookup's point for a roll: { lon, lat }, or null. */
export function pointOfRoll(index, roll) {
  const i = indexOfRoll(index, roll);
  return i < 0 ? null : { lon: index.lon[i], lat: index.lat[i] };
}

/**
 * Rolls of a result set the snapshot does not hold: created after the
 * "As of" date. Returns them in the order given, once each.
 */
export function rollsNotInSnapshot(index, rolls) {
  if (!index) return [];
  const out = [];
  const seen = new Set();
  for (const r of rolls || []) {
    const roll = String(r ?? '');
    if (!roll || seen.has(roll)) continue;
    seen.add(roll);
    if (indexOfRoll(index, roll) < 0) out.push(roll);
  }
  return out;
}

// What people type for the street types the roll spells out in full; a short
// form that is already a prefix of the long one (ST, AVE, DR) needs no entry
// because street words are matched as word prefixes.
const STREET_TYPE = {
  RD: 'ROAD', BLVD: 'BOULEVARD', HWY: 'HIGHWAY', CRT: 'COURT', CT: 'COURT',
  LN: 'LANE', PKWY: 'PARKWAY', TRL: 'TRAIL', SQ: 'SQUARE',
};

const streetNumber = (v) => {
  const m = String(v ?? '').trim().match(/^\d+/);
  return m ? Number(m[0]) : null;
};

/**
 * Parcels the search matches in the snapshot's lookup that today's search
 * did not return.
 *
 * Rolls: a single roll typed is matched the way the live search matches it
 * (anywhere in the number, six digits or more so a stray "12" does not sweep
 * the city); a list of rolls is matched exactly. Address: the From / To
 * numbers follow the live search's rules (equal = that number, both = closed
 * range, one alone = open-ended) against the address's leading number, and
 * every word of the street must start a word of the address.
 *
 * Roll and address together must both match, as in the live search.
 *
 * @param {object} index  lib/historicalSearch.js lookup
 * @param {{rolls?: string[], addressFrom?: string, addressTo?: string,
 *          addressStreet?: string}} criteria
 * @param {Iterable<string>} haveRolls  rolls today's search returned
 * @returns {{hits: {roll, address, lon, lat}[], total: number}}
 *   `hits` capped at `limit`; `total` is how many matched.
 */
export function snapshotOnlyHits(index, criteria = {}, haveRolls = [], { limit = 200 } = {}) {
  const none = { hits: [], total: 0 };
  if (!index) return none;
  const tokens = (criteria.rolls || []).map(digitsOf).filter(Boolean);
  const from = streetNumber(criteria.addressFrom);
  const to = streetNumber(criteria.addressTo);
  const streetWords = normalizeAddress(criteria.addressStreet).split(' ').filter(Boolean)
    .map((t) => STREET_TYPE[t] || t);
  const hasAddress = from != null || to != null || streetWords.length > 0;
  if (!tokens.length && !hasAddress) return none;
  if (tokens.length === 1 && tokens[0].length < 6 && !hasAddress) return none;

  const have = new Set([...haveRolls].map(String));
  const exact = tokens.length > 1 ? new Set(tokens) : null;
  const rollOk = (roll) => {
    if (!tokens.length) return true;
    return exact ? exact.has(roll) : roll.includes(tokens[0]);
  };
  const numberOk = (n) => {
    if (from == null && to == null) return true;
    if (n == null) return false;
    if (from != null && to != null) return n >= Math.min(from, to) && n <= Math.max(from, to);
    return from != null ? n >= from : n <= to;
  };
  const needles = streetWords.map((t) => ` ${t}`);

  const candidates = [];
  if (exact && !hasAddress) {
    for (const t of exact) { const i = indexOfRoll(index, t); if (i >= 0) candidates.push(i); }
    candidates.sort((a, b) => a - b);
  }
  if (hasAddress && !index.norm) index.norm = index.addresses.map(normalizeAddress);

  const hits = [];
  let total = 0;
  const consider = (i) => {
    const roll = index.rolls[i];
    if (have.has(roll) || !rollOk(roll)) return;
    if (hasAddress) {
      const a = index.norm[i];
      if (!a) return;
      // The number is the address's leading one; the street words are looked
      // for after it, so "5" as a street word cannot match the civic number.
      const m = a.match(/^(\d+)\s*(.*)$/);
      if (!numberOk(m ? Number(m[1]) : null)) return;
      const rest = ` ${m ? m[2] : a}`;
      for (const n of needles) if (!rest.includes(n)) return;
    }
    total++;
    if (hits.length < limit) {
      hits.push({ roll, address: index.addresses[i], lon: index.lon[i], lat: index.lat[i] });
    }
  };
  if (exact && !hasAddress) candidates.forEach(consider);
  else for (let i = 0; i < index.rolls.length; i++) consider(i);
  return { hits, total };
}

/** roll -> the shard feature holding it, across the shards handed in. */
export function indexShardsByRoll(shards) {
  const out = new Map();
  for (const fc of shards || []) {
    for (const f of fc?.features || []) {
      const roll = f?.properties?.roll_number;
      if (roll != null && roll !== '' && !out.has(String(roll))) out.set(String(roll), f);
    }
  }
  return out;
}

// What a snapshot row says about a parcel on its date. The roll's link is not
// here: the City's assessment site only ever shows today's record.
const SNAPSHOT_RECORD_FIELDS = ['full_address', 'zoning', 'assessed_land_area', 'total_assessed_value', 'property_use_code'];
// Derived from today's record or today's zoning layer; they would contradict
// the snapshot's values if left on an as-of row.
const TODAY_DERIVED_FIELDS = ['zoning_top1', 'zoning_top2', 'zoning_top1_pct', 'zoning_top2_pct', 'current_assessment_year'];

const NUMERIC_FIELDS = new Set(['assessed_land_area', 'total_assessed_value']);
// The older snapshots wrote their figures as text with thousands separators
// ("10,133", "346,000.00"); the grid and the comparison both want numbers.
const snapshotValue = (field, v) => {
  if (v == null || v === '' || !NUMERIC_FIELDS.has(field)) return v ?? null;
  const n = Number(String(v).replace(/,/g, ''));
  return Number.isFinite(n) ? n : v;
};

const sameValue = (field, a, b) => {
  if (NUMERIC_FIELDS.has(field)) {
    const x = Number(a), y = Number(b);
    if (a != null && b != null && Number.isFinite(x) && Number.isFinite(y)) return x === y;
  }
  return String(a ?? '').trim().toUpperCase() === String(b ?? '').trim().toUpperCase();
};

/**
 * Give each result parcel the snapshot's record and outline in place of
 * today's.
 *
 * Matched features are copies, with:
 *   `_asOfRow`       true: the record fields and outline are the snapshot's
 *   `_asOfSnapshot`  the snapshot date
 *   `_today`         today's values of the fields that differ, for the hover
 * `todayAddress(props)` gives the address to compare against (the live
 * search folds every civic address on the parcel into full_address; the
 * assessment record's own is the first). Rows the shards do not hold, and
 * rows that are already the snapshot's own (`_asOfOnly`), pass through.
 *
 * @returns {{fc: object, applied: number, missing: string[]}}
 *   `missing` lists the rolls no shard held.
 */
export function applySnapshotRecord(fc, shardByRoll, { snapshot = null, todayAddress = null } = {}) {
  const features = fc?.features || [];
  if (!features.length || !shardByRoll?.size) return { fc, applied: 0, missing: [] };
  let applied = 0;
  const missing = [];
  const out = features.map((f) => {
    const p = f?.properties;
    if (!p || p._asOfOnly) return f;
    const rec = shardByRoll.get(String(p.roll_number ?? ''));
    if (!rec) { if (p.roll_number) missing.push(String(p.roll_number)); return f; }
    applied++;
    const props = { ...p, _asOfRow: true, _asOfSnapshot: snapshot || null };
    const today = {};
    for (const field of SNAPSHOT_RECORD_FIELDS) {
      const then = snapshotValue(field, rec.properties?.[field]);
      const now = field === 'full_address' && todayAddress ? todayAddress(p) : p[field];
      if (!sameValue(field, then, now)) today[field] = now ?? null;
      props[field] = then;
    }
    for (const field of TODAY_DERIVED_FIELDS) delete props[field];
    if (Object.keys(today).length) props._today = today;
    return { ...f, geometry: rec.geometry || f.geometry, properties: props };
  });
  return applied ? { fc: { ...fc, features: out }, applied, missing } : { fc, applied: 0, missing };
}

/**
 * A result feature for a roll only the snapshot has (retired since), from
 * its shard feature. `lineage` is the neighbourhood lineage file's record
 * for the roll, when there is one: its successors are the rolls inferred to
 * have taken the land.
 */
export function snapshotOnlyFeature(shardFeature, { snapshot = null, lineage = null } = {}) {
  const p = shardFeature?.properties;
  if (!p || !shardFeature.geometry) return null;
  const props = {
    ...p,
    _asOfOnly: true,
    _asOfRetired: true,
    _asOfSnapshot: snapshot || null,
    _rowKey: `a:${p.roll_number}`,
  };
  const successors = (lineage?.successors || []).map((s) => String(s?.roll ?? '')).filter(Boolean);
  if (successors.length) props._asOfSuccessors = [...new Set(successors)].join(', ');
  for (const field of NUMERIC_FIELDS) props[field] = snapshotValue(field, p[field]);
  // The shard's link is a nested { url }; the grid builds its own from the roll.
  delete props.detail_url;
  return { type: 'Feature', geometry: shardFeature.geometry, properties: props };
}

/** "2 found only in the 2024-12-12 snapshot, roll since retired" or ''. */
export function snapshotOnlyNote(features, snap) {
  const n = (features || []).filter((f) => f?.properties?._asOfOnly).length;
  return n ? `${n} found only in the ${snap} snapshot, roll since retired` : '';
}

/** "3 left out, created after 2024-12-12 (roll a, b, c)" or ''. */
export function createdSinceNote(rolls, snap) {
  const n = rolls?.length || 0;
  if (!n) return '';
  return `${n} left out, created after ${snap} (roll ${rolls.slice(0, 3).join(', ')}${n > 3 ? ` +${n - 3} more` : ''})`;
}
