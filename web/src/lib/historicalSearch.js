/**
 * Historical (as-of-date) overlay — find a parcel in a snapshot by roll
 * number or address.
 *
 * The overlay's vector tiles cannot be searched: the browser only holds the
 * tiles in view. So r/build_historical_tiles.R writes, per snapshot, one
 * gzipped lookup beside the tile archive on R2:
 *
 *   wpg-hist-<snap>-search.json.gz
 *   { schema: 1, snapshot, count,
 *     rolls: [...sorted], addresses: [...], lon: [...], lat: [...] }
 *
 * Four parallel columns, one entry per assessment parcel as it stood on the
 * snapshot date; lon/lat is a point inside the parcel. The app fetches it the
 * first time a snapshot is searched and keeps it in memory.
 *
 * Pure (no DOM, no map) so the matching is unit-tested
 * (test/historicalSearch.test.js).
 */

import { DEFAULT_HISTORICAL_TILES_BASE } from './historicalTiles.js';

/** The lookup's file name for a snapshot. */
export function historicalSearchFile(snap) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(snap || ''))) return null;
  return `wpg-hist-${snap}-search.json.gz`;
}

/** Its URL: beside the tile archive unless a base is given. A base of "/"
 *  reads the copy in web/public (local dev, before a publish). */
export function historicalSearchUrl(base, snap) {
  const file = historicalSearchFile(snap);
  if (!file) return null;
  return `${String(base || DEFAULT_HISTORICAL_TILES_BASE).replace(/\/+$/, '')}/${file}`;
}

/**
 * Bytes -> parsed lookup, or null when they are not one. The file is stored
 * gzipped; a server that already inflated it (Content-Encoding) hands over
 * plain JSON, and a dev server's SPA fallback hands over index.html for a
 * file that is not there. All three arrive as a 200.
 */
export async function decodeHistoricalSearch(buffer) {
  let bytes = new Uint8Array(buffer);
  if (bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  }
  let raw;
  try { raw = JSON.parse(new TextDecoder().decode(bytes)); } catch { return null; }
  return buildHistoricalSearchIndex(raw);
}

/** Validate the four columns and attach the normalised addresses. */
export function buildHistoricalSearchIndex(raw) {
  const { rolls, addresses, lon, lat } = raw || {};
  if (!Array.isArray(rolls) || !Array.isArray(addresses) || !Array.isArray(lon) || !Array.isArray(lat)) return null;
  const n = rolls.length;
  if (!n || addresses.length !== n || lon.length !== n || lat.length !== n) return null;
  return {
    snapshot: raw.snapshot || null,
    count: n,
    rolls: rolls.map(String),
    addresses: addresses.map((a) => (a == null ? '' : String(a))),
    lon, lat,
    norm: null,          // built on the first address search
  };
}

// What people type for the street types the roll spells out in full, where
// the short form is not already a prefix of the long one (ST, AVE, DR, CRES
// and PL are).
const STREET_TYPE = {
  RD: 'ROAD', BLVD: 'BOULEVARD', HWY: 'HIGHWAY', CRT: 'COURT', CT: 'COURT',
  LN: 'LANE', PKWY: 'PARKWAY', TRL: 'TRAIL', SQ: 'SQUARE', BAY: 'BAY',
};

/** "2-74 Carlton St." -> "2 74 CARLTON ST" */
export function normalizeAddress(s) {
  return String(s ?? '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
}

/** Digits only (spaces and hyphens allowed), six or more: read as a roll. */
function rollDigits(query) {
  const q = String(query ?? '').trim();
  if (!/^[\d\s-]+$/.test(q)) return null;
  const digits = q.replace(/\D/g, '');
  return digits.length >= 6 ? digits : null;
}

/** First index in the sorted `rolls` that is >= `key`. */
function lowerBound(rolls, key) {
  let lo = 0, hi = rolls.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (rolls[mid] < key) lo = mid + 1; else hi = mid;
  }
  return lo;
}

const row = (index, i) => ({
  roll: index.rolls[i], address: index.addresses[i], lon: index.lon[i], lat: index.lat[i],
});

/**
 * Search one snapshot's lookup.
 *
 * A query of six or more digits is a roll number, matched as a prefix (the
 * full eleven digits is one parcel). Anything else is an address: every word
 * typed must start a word of the address, except a number, which must equal
 * one ("5 east gate" is not 55 East Gate). An exact address ranks first, then
 * addresses that begin with the query.
 *
 * Returns { kind: 'roll' | 'address' | 'none', matches: [{roll, address, lon,
 * lat}], total }: `matches` is capped at `limit`, `total` is how many matched.
 */
export function searchHistoricalIndex(index, query, limit = 8) {
  const empty = { kind: 'none', matches: [], total: 0 };
  if (!index) return empty;

  const digits = rollDigits(query);
  if (digits) {
    const start = lowerBound(index.rolls, digits);
    let end = start;
    while (end < index.rolls.length && index.rolls[end].startsWith(digits)) end++;
    if (end > start) {
      const matches = [];
      for (let i = start; i < end && matches.length < limit; i++) matches.push(row(index, i));
      return { kind: 'roll', matches, total: end - start };
    }
    // No roll starts that way: fall through, it may be a long civic number.
  }

  const qNorm = normalizeAddress(query);
  if (qNorm.length < 2) return empty;
  const tokens = qNorm.split(' ').map((t) => STREET_TYPE[t] || t);
  if (!index.norm) index.norm = index.addresses.map(normalizeAddress);
  const needles = tokens.map((t) => (/^\d+$/.test(t) ? ` ${t} ` : ` ${t}`));
  const qFull = tokens.join(' ');

  const hits = [];
  for (let i = 0; i < index.norm.length; i++) {
    const a = index.norm[i];
    if (!a) continue;
    const padded = ` ${a} `;
    let ok = true;
    for (const n of needles) { if (!padded.includes(n)) { ok = false; break; } }
    if (!ok) continue;
    hits.push({ i, rank: a === qFull ? 0 : a.startsWith(qFull) ? 1 : 2, len: a.length });
  }
  if (!hits.length) return empty;
  hits.sort((x, y) => x.rank - y.rank || x.len - y.len
    || index.norm[x.i].localeCompare(index.norm[y.i], 'en', { numeric: true }));
  return { kind: 'address', matches: hits.slice(0, limit).map((h) => row(index, h.i)), total: hits.length };
}
