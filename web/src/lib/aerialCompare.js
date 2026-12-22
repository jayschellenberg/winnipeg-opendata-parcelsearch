/**
 * Compare Aerial Years: the same site across the City's aerial years, as a
 * grid of linked maps (2026-12-22). This half is pure (years, grid shape,
 * image layout, wording) and tested in test/aerialCompare.test.js; the
 * dialog and its maps are in aerialCompareDialog.js.
 */

export const MIN_YEARS = 2;
export const COMPARE_YEARS_KEY = 'wpg-compare-years';

/** `count` years spread evenly over `all`, oldest first, both ends kept. */
export function spreadYears(all, count) {
  const asc = [...new Set(all)].sort((a, b) => a - b);
  if (asc.length <= count) return asc;
  if (count < 2) return asc.slice(-1);
  const out = new Set();
  for (let i = 0; i < count; i += 1) out.add(asc[Math.round((i * (asc.length - 1)) / (count - 1))]);
  return [...out];
}

/** A remembered choice (JSON text), cut to the years on offer; null when it
 *  is missing, unreadable or leaves too few to compare. */
export function parseSavedYears(text, all) {
  let list;
  try { list = JSON.parse(text); } catch { return null; }
  if (!Array.isArray(list)) return null;
  const years = [...new Set(list)].filter((y) => all.includes(y)).sort((a, b) => a - b);
  return years.length >= MIN_YEARS ? years : null;
}

/** `years` with `year` switched on or off, oldest first. Taking one away at
 *  the minimum changes nothing. */
export function toggleYear(years, year) {
  if (!years.includes(year)) return [...years, year].sort((a, b) => a - b);
  return years.length > MIN_YEARS ? years.filter((y) => y !== year) : years;
}

/** Columns and rows for `n` panels; `narrow` is a phone. */
export function gridShape(n, narrow = false) {
  const max = narrow ? 2 : 3;
  let cols = Math.min(n, max);
  if (n === 4 || (narrow && n <= 3)) cols = narrow && n <= 3 ? 1 : 2;
  return { cols, rows: Math.ceil(n / cols) };
}

export const IMAGE_W = 1950;
const GAP = 8;
const FOOTER = 46;

/** The saved image: 1950 px wide (6.5 in at 300 dpi), 1050 tall for one or
 *  two rows and 1500 for three, with a credit strip along the bottom. */
export function imageLayout(n) {
  const { cols, rows } = gridShape(n);
  const width = IMAGE_W;
  const height = rows > 2 ? 1500 : 1050;
  const gridH = height - FOOTER;
  const w = Math.floor((width - GAP * (cols - 1)) / cols);
  const h = Math.floor((gridH - GAP * (rows - 1)) / rows);
  const panels = Array.from({ length: n }, (_, i) => ({
    x: (i % cols) * (w + GAP), y: Math.floor(i / cols) * (h + GAP), w, h,
  }));
  return { width, height, gridH, footerH: FOOTER, cols, rows, panels };
}

/** The largest box of `ratio` (w / h) inside the room available. */
export function fitBox(availW, availH, ratio) {
  const w = Math.max(0, Math.min(availW, availH * ratio));
  return { width: Math.floor(w), height: Math.floor(w / ratio) };
}

/** The credit under the image. The outline is today's parcel, which matters
 *  on an old photo of land since subdivided, so it says so. */
export function creditLine(years, outlined) {
  return `Aerial imagery © City of Winnipeg (${years.join(', ')}).`
    + (outlined ? ' Red outline: current parcel boundary.' : '');
}

/** "aerials-2005-2026-2026-12-22.png", after the packs' file stem. */
export function compareFileName(stem, years, stamp, ext) {
  return `${stem}aerials-${years[0]}-${years[years.length - 1]}-${stamp}.${ext}`;
}
