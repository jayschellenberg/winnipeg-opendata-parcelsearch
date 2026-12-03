// Pure DOM-constructor + value-formatter helpers used by lib/columnsRegistry
// to render results-table cells. Extracted from main.js for Stage B so the
// registry can declare each column's `render(a, s) => Node` directly without
// dragging main.js's DOM-coupled imports into the Node-side test surface.
//
// These are PURE in two senses:
//   - No module-scope DOM access (only inside function bodies). The Node
//     test imports the registry without touching `document` at module init.
//   - No reach into main.js state. Pass in what you need.

import { assessmentUrl } from './links.js';
import { addressListTooltip, properCaseAddress, collapseAddressList } from './addressFormat.js';

/** Default empty-cell content — keeps a single source of truth. */
const EMPTY = '—';        // em-dash

/**
 * Basic <td>. Empty / null values render as an em-dash with the `empty`
 * class. Optional className gets added to the td (typically 'num').
 */
export function td(value, className) {
  const el = document.createElement('td');
  if (value == null || value === '') {
    el.textContent = EMPTY;
    el.classList.add('empty');
  } else {
    el.textContent = value;
  }
  addClasses(el, className);
  return el;
}

/**
 * Lot cell for a roll whose parcel has no shape in the City data
 * (Socrata `geometry: null`). No survey lot can be matched to it, so
 * say why instead of leaving a bare em-dash that reads as "not loaded".
 */
export function noShapeTd() {
  const el = document.createElement('td');
  el.textContent = 'no shape';
  el.title = 'This roll has no parcel shape in the City data, so no legal lot can be matched to it.';
  el.classList.add('empty');
  return el;
}

/**
 * Add one or more space-separated classes. `classList.add` THROWS on a
 * multi-token string ("num sworn-mismatch"), which is easy to hit as
 * soon as a column composes a base class with a conditional modifier —
 * and it throws mid-render, taking the whole table down rather than
 * degrading to an unstyled cell.
 */
function addClasses(el, className) {
  if (!className) return;
  for (const c of String(className).trim().split(/\s+/)) {
    if (c) el.classList.add(c);
  }
}

/**
 * <td> wrapping a pill-style categorical badge.  badgeClass is the
 * modifier (e.g. 'badge-zoning'); a base 'badge' class is added.
 * extraTdClass lets the caller add a num / left-align class to the td.
 */
export function badgeTd(value, badgeClass, extraTdClass) {
  const el = document.createElement('td');
  addClasses(el, extraTdClass);
  if (value == null || value === '') {
    el.textContent = EMPTY;
    el.classList.add('empty');
    return el;
  }
  const span = document.createElement('span');
  span.className = `badge ${badgeClass}`;
  span.textContent = String(value);
  el.appendChild(span);
  return el;
}

/**
 * Map a Property Type string to the matching badge-pt-* CSS modifier.
 * Unknown values fall back to the base pill (no colour family).
 */
/**
 * The colour-family modifier for a Property Type, with no base class.
 * Split out so a second badge can borrow the same colour: the PUCS badge
 * is tinted by its row's property type, so PUCS and Property Type read
 * as one green/amber/blue signal per row rather than a coloured chip
 * beside a permanently grey one.
 */
export function propertyTypeBadgeModifier(value) {
  if (!value) return '';
  const v = String(value).trim().toLowerCase();
  if (v === 'residential') return 'badge-pt-residential';
  if (v === 'industrial')  return 'badge-pt-industrial';
  if (v === 'commercial')  return 'badge-pt-commercial';
  return '';
}

export function propertyTypeBadgeClass(value) {
  const mod = propertyTypeBadgeModifier(value);
  return mod ? `badge-property-type ${mod}` : 'badge-property-type';
}

/** The PUCS badge's classes: its own base plus the row's property-type
 *  colour, so the two chips agree. Falls back to plain slate when the
 *  row has no property type (a property search, or a blank CSV cell). */
export function pucsBadgeClass(propertyType) {
  const mod = propertyTypeBadgeModifier(propertyType);
  return mod ? `badge-pucs ${mod}` : 'badge-pucs';
}

/**
 * <td> that truncates long values to maxChars with an ellipsis and shows
 * the full string on hover. Used for multi-lot merges and multi-address
 * parcels. Cursor changes to `help` so the truncation is discoverable.
 */
export function truncatedTd(value, maxChars, className) {
  const el = document.createElement('td');
  if (value == null || value === '') {
    el.textContent = EMPTY;
    el.classList.add('empty');
    return el;
  }
  const str = String(value);
  if (str.length > maxChars) {
    el.textContent = str.slice(0, maxChars) + '…';
    el.title = str;
    el.style.cursor = 'help';
  } else {
    el.textContent = str;
  }
  addClasses(el, className);
  return el;
}

/**
 * The Full Address cell. Same truncation as truncatedTd, plus a hover that
 * names which of a multi-address parcel's addresses is the assessment
 * record's own — the only one the City's own search can find. A single-
 * address parcel behaves exactly like truncatedTd.
 *
 * The CELL text is collapsed per street — "511 & 513 Selkirk Ave" rather
 * than "511 Selkirk Avenue, 513 Selkirk Ave" — matching the map label for
 * the same parcel, so the grid and the exhibit say the same thing.
 *
 * The HOVER is deliberately built from the UNCOLLAPSED list, not from
 * what the cell shows. Two reasons, and both matter:
 *
 *   - Collapsing sorts civic numbers ascending, which can move the
 *     assessment record's own address out of first position. The tooltip
 *     is the thing that names which address the City's search will find,
 *     so it has to read the list that still carries that ordering.
 *   - Once the cell reads "511 & 513", the individual addresses are no
 *     longer on screen anywhere else. The hover is now the only place
 *     they appear, which makes it more load-bearing than before, not
 *     less.
 *
 * Both strings are cased by the same properCaseAddress, so the cell and
 * its hover can never disagree about spelling.
 */
export function addressTd(value, maxChars, className) {
  // Cased for reading here, at the last possible moment: the raw capitals
  // are what every key, dedupe and lookup upstream runs on.
  const full = properCaseAddress(value);
  const el = truncatedTd(collapseAddressList(full), maxChars, className);
  const tip = addressListTooltip(full);
  if (tip) {
    el.title = tip;
    el.style.cursor = 'help';
  }
  return el;
}

/**
 * <td> containing an external link. Falls back to an em-dash when no URL
 * can be built. Click is stopPropagation'd so the row's click-to-fly
 * handler doesn't also fire.
 */
export function linkTd(url, label) {
  const el = document.createElement('td');
  if (!url) {
    el.textContent = EMPTY;
    el.classList.add('empty');
    return el;
  }
  const a = document.createElement('a');
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.textContent = label;
  a.addEventListener('click', (e) => e.stopPropagation());
  el.appendChild(a);
  return el;
}

/**
 * What a roll's link opens under an as-of date, for its hover; '' when the
 * row is today's. winnipegassessment.com only ever shows today's record, and
 * has none for a roll that has been retired.
 */
export function asOfLinkTitle(props) {
  if (props?._asOfOnly) return 'The link goes to the City assessment site, which may no longer have this roll: it has been retired.';
  if (props?._asOfRow) return 'The link opens TODAY’S assessment on winnipegassessment.com, not the as-of record.';
  return '';
}

const AS_OF_AMBER = '#b45309';
const smallTag = (text, title) => {
  const tag = document.createElement('small');
  tag.textContent = text;
  tag.title = title;
  tag.style.color = AS_OF_AMBER;
  tag.style.cursor = 'help';
  return tag;
};

/**
 * Tag a Roll Number cell "(as of <date>)" when its row shows a snapshot's
 * record: a roll taken from the snapshot alone (`_asOfOnly`), or a current
 * roll shown as the snapshot recorded it (`_asOfRow`). The hover says which
 * fields are that date's, what today's roll reads instead, and where the
 * link goes. A row that is today's comes back untouched.
 */
export function asOfRollTd(cell, props) {
  if (!props?._asOfOnly && !props?._asOfRow) return cell;
  const snap = props._asOfSnapshot || 'the snapshot date';
  const link = cell.querySelector('a');
  if (link) link.title = asOfLinkTitle(props);
  const lines = [];
  if (props._asOfOnly) {
    lines.push(`Roll since retired${props._asOfSuccessors
      ? `; its land is inferred to be roll ${props._asOfSuccessors} now (verify against the registered plan / title)` : ''}.`);
    lines.push(`Address, zoning, lot size, assessed value, property use and outline are as recorded on ${snap}.`);
  } else {
    lines.push(`Address, zoning, lot size, assessed value, property use and outline are as recorded on ${snap}.`
      + ' Lot / block / plan, dwelling units and the other columns are today’s.');
    const t = props._today || {};
    const now = [];
    if ('full_address' in t) now.push(`address ${t.full_address || 'blank'}`);
    if ('zoning' in t) now.push(`zoning ${t.zoning || 'blank'}`);
    if ('assessed_land_area' in t) now.push(`lot size ${t.assessed_land_area ? `${Number(t.assessed_land_area).toLocaleString('en-US')} sf` : 'blank'}`);
    if ('total_assessed_value' in t) now.push(`assessed ${formatDollars(t.total_assessed_value) || 'blank'}`);
    if ('property_use_code' in t) now.push(`use ${t.property_use_code || 'blank'}`);
    lines.push(now.length ? `Today: ${now.join('; ')}.` : 'Today’s roll reads the same.');
  }
  if (link) lines.push(asOfLinkTitle(props));
  cell.appendChild(smallTag(` (as of ${props._asOfSnapshot || 'snapshot'})`, lines.join('\n')));
  return cell;
}

/** Mark a cell that stays today's (the survey lot, block, plan and
 *  description) on a row that is otherwise a snapshot's record. */
export function markTodayOnAsOfRow(cell, props) {
  if (!props?._asOfOnly && !props?._asOfRow) return cell;
  if (!cell.textContent || cell.classList.contains('empty')) return cell;
  cell.appendChild(smallTag(' (today)',
    `From today’s survey parcels under the ${props._asOfSnapshot || 'as-of'} outline, not the snapshot’s record.`));
  return cell;
}

/**
 * The Assessment column's <td>: a clickable dollar total linking to the
 * parcel's record on winnipegassessment.com. Plain dollars when no link
 * can be built; em-dash when even the dollar amount is missing.
 */
export function assessmentTd(props) {
  const el = document.createElement('td');
  el.classList.add('num');
  const formatted = formatDollars(props?.total_assessed_value);
  if (!formatted) {
    el.textContent = EMPTY;
    el.classList.add('empty');
    return el;
  }
  const url = assessmentUrl(props);
  if (!url) {
    el.textContent = formatted;
    return el;
  }
  const a = document.createElement('a');
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.textContent = formatted;
  a.title = (props._asOfRow || props._asOfOnly)
    ? `Assessed value as of ${props._asOfSnapshot || 'the snapshot'}. ${asOfLinkTitle(props)}`
    : `Open Roll ${props.roll_number} on winnipegassessment.com`;
  a.addEventListener('click', (e) => e.stopPropagation());
  el.appendChild(a);
  return el;
}

/** "$723,000". null on bad input. */
export function formatDollars(v) {
  if (v == null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return null;
  return '$' + Math.round(n).toLocaleString('en-US');
}

/**
 * Area-weighted-zoning coverage % for the table cell. Whole-percent
 * precision keeps the column narrow; sub-1% values are suppressed
 * (those are digitization slivers, not real coverage).
 */
export function formatPct(v) {
  if (v == null) return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 1) return null;
  return `${Math.round(n)}%`;
}

/**
 * "Zoning 2" cell text. Combines code + % so the user can see both at a
 * glance without an extra column dedicated to the secondary %. Returns
 * null when there's no top-2.
 */
export function formatZone2(code, pct) {
  if (!code) return null;
  if (pct == null) return code;
  return `${code} (${Math.round(pct)}%)`;
}

/** 6-decimal lat/lon (~10 cm at Winnipeg latitude). null on bad input. */
export function formatCoord(v) {
  if (v == null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return n.toFixed(6);
}

/** Distance in km, 2 decimals. Used by the sales-mode Dist column. */
export function formatDist(km) {
  if (km == null) return null;
  const n = Number(km);
  if (!Number.isFinite(n) || n < 0) return null;
  return n.toFixed(2);
}

/**
 * Strip the verbose suffix off d4mq-wa44 zoning text.  Fallback values
 * like "R1M - RES - S F - MEDIUM" reduce to "R1M"; clean dxrp-w6re top-1
 * codes ("R1-M", "C2", "PR1") pass through unchanged.
 */
export function stripZoningCode(value) {
  if (value == null || value === '') return value;
  return String(value).split(' - ')[0].trim();
}
