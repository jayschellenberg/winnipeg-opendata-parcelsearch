// The front of the Addenda / Parcel / Aerial Pack zip names and the Capture
// Map download: "wpg-<roll>_<roll>-", then the caller adds e.g.
// "addenda-2026-12-10.zip".
//
// Up to MAX_ROLLS rolls are named; with more, the first MAX_ROLLS are
// followed by "et-al" (2026-12-10: "for more than 2 rolls, cut it off and
// say et al"), so the name stays short whatever the job size.

export const MAX_ROLLS = 2;

/** "wpg-" plus the sorted, distinct roll numbers of `feats`, plus "-". */
export function packFileStem(feats) {
  const rolls = [...new Set((feats || [])
    .map((f) => String(f?.properties?.roll_number ?? '').trim()
      .replace(/[^0-9A-Za-z-]+/g, ''))
    .filter(Boolean))].sort();
  if (!rolls.length) return 'wpg-';
  const head = rolls.slice(0, MAX_ROLLS).join('_');
  return `wpg-${head}${rolls.length > MAX_ROLLS ? '-et-al' : ''}-`;
}
