/*
 * Counts behind the map popup's "Construction" and "Demolition" links.
 *
 * Read from every open-data building permit at the address (it4w-cpf4,
 * since 2010: the same rows the Permits dialog shows), so sheds, garages
 * and other accessory structures COUNT here, reported apart from the main
 * buildings (Jason, 2026-12-01). The Sales grid's Demo and Built columns
 * still leave them out on purpose: a shed coming down does not make a sale
 * a teardown, and a new garage does not make a vacant lot improved.
 *
 * Pure. Rows are raw it4w-cpf4 objects.
 */

export const ACCESSORY = 'Accessory Structures';

export function isAccessoryPermit(r) {
  return String(r?.permit_type || '').trim() === ACCESSORY;
}

/** Demolish, or Demolition / Construct (a rebuild is a demolition too). */
export function isDemolitionRow(r) {
  return /demoli/i.test(String(r?.work_type || ''));
}

/** Construct New, or Demolition / Construct (a rebuild builds too). */
export function isNewConstructionRow(r) {
  const w = String(r?.work_type || '');
  return /construct new/i.test(w) || /demolition\s*\/\s*construct/i.test(w);
}

function tally(rows) {
  const main = rows.filter((r) => !isAccessoryPermit(r));
  const acc = rows.filter(isAccessoryPermit);
  const line = (r) => [
    String(r.issue_date || '').slice(0, 10),
    r.permit_number,
    r.work_type,
    r.permit_type,
    r.sub_type,
  ].filter(Boolean).join(' · ');
  const byDateDesc = (a, b) => String(b.issue_date || '').localeCompare(String(a.issue_date || ''));
  return {
    main: main.length,
    accessory: acc.length,
    lines: rows.slice().sort(byDateDesc).map(line),
  };
}

/**
 * @param {Array} rows - it4w-cpf4 rows at one address
 * @returns {{ demolition: {main, accessory, lines}, construction: {main, accessory, lines} }}
 */
export function permitCounts(rows) {
  const list = Array.isArray(rows) ? rows : [];
  return {
    demolition: tally(list.filter(isDemolitionRow)),
    construction: tally(list.filter(isNewConstructionRow)),
  };
}

/**
 * Link text for one tally: "Demolition (1)", "Demolition (1 + 2 shed/garage)",
 * "Demolition (2 shed/garage)", or "Demolition: none".
 */
export function countLabel(word, t, { mainWord = '' } = {}) {
  if (!t || (!t.main && !t.accessory)) return `${word}: none`;
  const acc = t.accessory ? `${t.accessory} shed/garage` : '';
  const main = t.main ? `${t.main}${mainWord ? ` ${mainWord}` : ''}` : '';
  return `${word} (${[main, acc].filter(Boolean).join(' + ')})`;
}
