// CSV export extras, ported from the Manitoba app (2026-12-02): the
// Key fields / Full details choice, the provenance lines at the top of
// the file, and the source note for a report footnote. Pure; tested in
// test/csvExtras.test.js.

/**
 * The sales columns an appraiser works from. Names are the CSV headers in
 * lib/columnsRegistry.js; test/csvExtras.test.js fails if one is renamed
 * there and not here. Full details writes every column instead.
 */
export const KEY_SALES_COLUMNS = Object.freeze([
  '#', 'Roll Number', 'Full Address', 'Sale Date', 'PUCS', 'Use', 'Category',
  'N1 ID', 'Sale Price', '$/Bldg SF', 'Living Area', 'Year Built',
  'Dwelling Units', 'Lot Size (sf)', 'Group #', 'Cluster', 'Zoning (sale)',
  '$/Lot SF', 'Group SF', 'Acres', '$/Acre', 'Sale/Asmt %', 'Dist (km)',
  'Instrument', 'Water', 'Total Assessed Value', 'Assessment Year',
  'Lat', 'Lon',
]);

/** Positions of the wanted headers, in header order, plus any not found. */
export function keyColumnIndexes(headers, wanted = KEY_SALES_COLUMNS) {
  const want = new Set(wanted);
  const idx = [];
  (headers || []).forEach((h, i) => { if (want.has(h)) idx.push(i); });
  const have = new Set(headers || []);
  // '#' is only in the export when the set is numbered: not a miss.
  const missing = [...want].filter((h) => !have.has(h) && h !== '#');
  return { idx, missing };
}

export function pickColumns(row, idx) {
  return idx.map((i) => row[i]);
}

/** The datasets every export draws on. Ids are City of Winnipeg Open Data. */
export const EXPORT_SOURCES = Object.freeze([
  { id: 'd4mq-wa44', label: 'Assessment Parcels' },
  { id: 'sjjm-nj47', label: 'Survey Parcels' },
  { id: 'dxrp-w6re', label: 'Zoning By-law Parcels' },
]);

const sourceList = () => EXPORT_SOURCES.map((s) => `${s.label} (${s.id})`).join(', ');

/**
 * The "#" lines written above the header row, ending in a blank row.
 * Each element is one row; the caller CSV-quotes it.
 *
 * @param {object} o
 * @param {string} o.generated   local date and time
 * @param {'sales'|'property'} o.mode
 * @param {number} o.rows        rows written
 * @param {number} [o.culled]    unticked rows left out
 * @param {'key'|'full'} [o.scope]
 * @param {string} [o.build]     app build stamp
 * @param {boolean} [o.single]   an Export Selected file
 * @param {string} [o.asOf]      Historical snapshot date(s) of the rows that
 *                               carry a Record As Of value, when any do
 */
export function provenanceCsvLines(o = {}) {
  const lines = [
    '# Winnipeg Parcel Search export',
    `# Generated: ${o.generated || ''}`,
    `# View: ${o.single ? 'Selected parcel' : o.mode === 'sales' ? 'Sales analysis' : 'Property search'}${o.asOf ? ` as of ${o.asOf}` : ''}; ${o.rows ?? 0} row${o.rows === 1 ? '' : 's'}`
      + (o.culled ? ` (${o.culled} unticked row${o.culled === 1 ? '' : 's'} left out)` : ''),
  ];
  if (o.mode === 'sales' && !o.single) lines.push(`# Columns: ${o.scope === 'key' ? 'Key fields' : 'Full details'}`);
  lines.push(`# Parcel data: City of Winnipeg Open Data (data.winnipeg.ca): ${sourceList()}, as published on the date above`);
  if (o.asOf) {
    // Without this the line above claims today's data for rows that are not.
    lines.push("# Except rows with a Record As Of date: their address, zoning, lot size, assessed value and property use are from the Historical snapshot of that date (wpg-parcel-history). Their other columns are today's.");
    lines.push("# The Assessment URL opens today's record, which a roll retired since may no longer have.");
  }
  if (o.mode === 'sales') lines.push('# Sales: the sales file loaded into this browser by the user; prices and dates are as recorded there');
  if (o.build) lines.push(`# App build: ${o.build}`);
  lines.push('# Open data is provided as is. Confirm areas, zoning and assessed values against the source before relying on them.');
  lines.push('');
  return lines;
}

/** One sentence for a report footnote or workfile note. */
export function sourceNote({ roll, address, date } = {}) {
  const what = [roll ? `Roll ${roll}` : '', address || ''].filter(Boolean).join(', ');
  return `Parcel data reviewed using City of Winnipeg Open Data (${EXPORT_SOURCES.map((s) => s.label).join(', ')}) through Winnipeg Parcel Search on ${date || ''}.`
    + (what ? ` ${what}.` : '');
}
