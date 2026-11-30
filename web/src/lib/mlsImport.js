/*
 * MLS export → the canonical sales schema.
 *
 * MLS shares nothing with a SABRE export but the subject matter: a
 * different header for every field, a roll number encoded inside a LINC
 * string, and a sale date that means something else. Rather than bend
 * the SABRE alias table around it, this module translates an MLS file
 * into exactly the canonical rows lib/salesImport.js already produces,
 * so everything downstream — the roll join, the grid, the charts, the
 * permit evidence — works on MLS sales without knowing they are MLS.
 *
 * THE DATE IS NOT THE SAME DATE. MLS `DateSold` is the firm/accepted
 * offer; SABRE's `Sale Dates` is registration. Across Jason's archive
 * the two sources never once agree on a date for the same transaction,
 * yet the prices match exactly — MLS runs three to eight weeks earlier.
 * Both are kept: the registration date is the sale, and the offer date
 * is the market signal that a time-adjustment actually wants. See
 * collapseCrossSource in salesDbMerge.js.
 *
 * Pure — no DOM, no network.
 */

import { tokenizeRows } from './delimitedRows.js';
import { normalizeHeader } from './salesImport.js';

/** MLS header → canonical column. Everything not listed is dropped. */
const MLS_TO_CANONICAL = {
  linc: 'Parcel ID',
  datesold: 'Sale Dates',
  pricesold: 'Sold Price',
  streetnumber: 'Street Number',
  streetnum: 'Street Number', // the residential (VL/VLWB) export's name for it
  streetname: 'Street Name',
  sqft: 'Living Area',
  yrblt: 'Year Built',
  lotsf: 'Land Actual sqft',
  numunits: 'Number of Unit',
  // MLS-only columns, canonical names of their own.
  mls: 'MLS #',
  pricelist: 'List Price',
  priceorig: 'Orig Price',
  dom: 'DOM',
  cdom: 'CDOM',
  bldgtype: 'Bldg Type',
  style: 'Style',
  siteinfl: 'Site Influences',
  type: 'Property Type',
};

/** Columns this module adds that a SABRE export never has. */
export const MLS_ONLY_COLUMNS = [
  'MLS #', 'MLS Date', 'List Price', 'Orig Price', 'DOM', 'CDOM',
  'Bldg Type', 'Style', 'Site Influences',
];

/** Does this header row look like an MLS export rather than SABRE? */
export function isMlsHeader(cells) {
  const seen = new Set((cells || []).map((c) => normalizeHeader(c)));
  // LINC + DateSold together are unique to MLS; either alone is not
  // enough to claim a file.
  return seen.has('linc') && seen.has('datesold');
}

/**
 * The 11-digit roll inside an MLS LINC.
 *
 * LINC is `<muni><R><roll>` — "008R000936000" is roll 08000936000 at
 * 689 St Mary's Road, confirmed against the assessment table. Taking
 * the last 11 digits drops the municipality prefix and the padding in
 * one step. Rows with no LINC (about a fifth of the file) yield null
 * and are reported rather than guessed at.
 */
export function lincToRoll(linc) {
  const digits = String(linc ?? '').replace(/[^0-9]/g, '');
  return digits.length >= 11 ? digits.slice(-11) : null;
}

/**
 * Is this an 11-digit City of Winnipeg roll?
 *
 * Every roll on the City's assessment table begins 01-14 (checked against
 * d4mq-wa44 on 2026-11-30: fourteen prefixes, nothing else). The MLS
 * export's City column is not enough on its own: it says "Winnipeg" for
 * rural properties too -- 2830 Wenzel St carries LINC 121R094695000, a
 * rural municipality's roll, and 0 Hallama Dr carries 8959000149063, which
 * is not a roll at all (323 rows share that 8959... form). Taken as the
 * last 11 digits, those read as rolls 21094695000 and 59000149063, which
 * no Winnipeg parcel has, so they rode into the archive as sales with no
 * assessment record behind them.
 */
export function isWinnipegRoll(roll) {
  const m = /^(\d{2})\d{9}$/.exec(String(roll ?? ''));
  if (!m) return false;
  const area = Number(m[1]);
  return area >= 1 && area <= 14;
}

/** MM-DD-YYYY or MM/DD/YYYY → ISO. The commercial export writes dashes,
 *  the residential (VL/VLWB) export slashes; left as-is a slashed date
 *  never sorts or groups by year with the ISO SABRE dates. */
function isoDate(v) {
  const m = String(v ?? '').trim().match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (!m) return String(v ?? '').trim();
  const p2 = (n) => String(n).padStart(2, '0');
  return `${m[3]}-${p2(m[1])}-${p2(m[2])}`;
}

/**
 * Parse an MLS export into canonical sales rows.
 *
 * Winnipeg only, by decision: the export is pulled on a 20 km radius
 * and picks up West St Paul, Springfield, Headingley and others, none
 * of which exist in the City's assessment table and none of which can
 * therefore join anything here. They are counted, not silently dropped.
 *
 * @param {string} text raw CSV
 * @param {{rollByMls?: Map<string, {roll: string, method?: string}>}} [opts] rolls placed
 *   by address for rows whose LINC holds no Winnipeg roll (mao-scrape wpg_mls_rolls.R)
 * @returns {{rows: object[], skipped: {nonWinnipeg: number, noRoll: number, unsold: number, businessOnly: number, notWinnipegRoll: number}, placed: number}}
 */
/** Excel writes a byte-order mark on these exports; left in place it
 *  rides along on the first header cell and LINC is never recognised. */
function stripBom(s) {
  return s.charCodeAt(0) === 0xFEFF ? s.slice(1) : s;
}

export function parseMlsText(text, { rollByMls } = {}) {
  // Excel writes a BOM on these exports; it would otherwise ride along
  // on the first header cell and stop LINC being recognised.
  const rows = tokenizeRows(stripBom(String(text ?? '')), ',');
  const header = (rows[0] || []).map((c) => String(c ?? '').trim());
  const canonicalByIndex = header.map((h) => MLS_TO_CANONICAL[normalizeHeader(h)] || null);
  const idxOf = (name) => header.findIndex((h) => normalizeHeader(h) === name);
  const iCity = idxOf('city');
  const iStatus = idxOf('status');

  const out = [];
  const skipped = { nonWinnipeg: 0, noRoll: 0, unsold: 0, businessOnly: 0, notWinnipegRoll: 0 };
  let placed = 0;
  for (let i = 1; i < rows.length; i++) {
    const cells = rows[i];
    if (!cells || cells.every((c) => String(c ?? '').trim() === '')) continue;

    // Sold only. The export is sales-only today, but a status column
    // that ever carries a listing must not become a comp.
    if (iStatus >= 0) {
      const st = String(cells[iStatus] ?? '').trim().toUpperCase();
      if (st && st !== 'S') { skipped.unsold++; continue; }
    }
    if (iCity >= 0) {
      const city = String(cells[iCity] ?? '').trim().toUpperCase();
      if (city && city !== 'WINNIPEG') { skipped.nonWinnipeg++; continue; }
    }

    const row = {};
    for (let j = 0; j < canonicalByIndex.length; j++) {
      const key = canonicalByIndex[j];
      if (!key) continue;
      row[key] = String(cells[j] ?? '').trim();
    }

    // "Business Only for Sale" conveys a business, not the real estate
    // (54 Watt Street: an auto body shop at $82,000). It is not a
    // property sale, so it must neither fuse onto a SABRE registration in
    // collapseCrossSource -- lending that deal its price and date -- nor
    // stand alone as a comp. Dropped here, before the crosswalk, and
    // counted (Jason, 2026-11-30).
    if (/^\s*business only\b/i.test(row['Property Type'] || '')) { skipped.businessOnly++; continue; }

    let roll = lincToRoll(row['Parcel ID']);
    if (!roll || !isWinnipegRoll(roll)) {
      // No Winnipeg roll in the LINC. A roll found for this MLS number by
      // address or map point (mao-scrape wpg_mls_rolls.R, handed in as
      // rollByMls) places it; it is marked so nobody mistakes it for one
      // MLS supplied. Without one the row is left out, as before.
      const hit = rollByMls?.get?.(String(row['MLS #'] ?? '').trim());
      if (hit && isWinnipegRoll(hit.roll)) {
        roll = hit.roll;
        row['Roll Source'] = `placed by ${hit.method || 'address'}`;
        placed++;
      } else if (!roll) { skipped.noRoll++; continue; }
      else {
        // Labelled Winnipeg, but the LINC is a rural roll or no roll at all.
        skipped.notWinnipegRoll++; continue;
      }
    }
    row['Parcel ID'] = roll;

    const sold = isoDate(row['Sale Dates']);
    row['Sale Dates'] = sold;
    // The offer date is kept in its own column from the start, so a row
    // that later collapses onto a SABRE registration date does not lose
    // the market signal it arrived with.
    row['MLS Date'] = sold;
    // An MLS listing number identifies the transaction the way a Land
    // Titles instrument does on the SABRE side; prefixed so the two can
    // never collide in the (roll, instrument) key.
    row['Instrument Number'] = row['MLS #'] ? `MLS-${row['MLS #']}` : '';
    row['Source'] = 'MLS';
    out.push(row);
  }
  return { rows: out, skipped, placed };
}
