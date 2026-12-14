// Single source of truth for the results-table columns.
//
// Stage B of the column-registry refactor (audit M3.3 follow-up): adds the
// per-column `render(a, s) => Node` so main.js's renderTable can build cells
// declaratively, AND `buildThead()` so index.html ships an empty <thead> that
// main.js populates from the registry at init time. With both, drift between
// thead/renderTable/SORT_KEYS/exportCsv/SORT_COLS is structurally impossible:
// adding a column is now ONE edit here.
//
// Test surface unchanged: test/columnsRegistry.test.js still validates
// SORT_KEYS coverage, PRESETS reference, csvSchemaForMode behaviour, and
// gains a guard that every entry carries a callable render function.
//
// DOM-coupling lives in lib/cells.js — its functions only touch `document`
// inside their bodies, so this file remains importable in plain Node.

import { formatSqFt, formatAcres } from './format.js';
import { assessmentUrl, walkscoreUrl, floodToolUrl } from './links.js';
import {
  td, badgeTd, truncatedTd, addressTd, linkTd, assessmentTd, noShapeTd, asOfRollTd, markTodayOnAsOfRow,
  formatDollars, formatPct, formatZone2, formatCoord, formatDist,
  stripZoningCode, propertyTypeBadgeClass, pucsBadgeClass,
} from './cells.js';
import {
  waterOf, waterLoaded, waterColor, waterCellText, waterTooltip, waterCsvCells,
} from './water.js';
import { pucsName, pucsCode, pucsCategory, shownSaleUseCode, UNCLASSIFIED_CATEGORY } from './pucs.js';
import { assessmentPerDu } from './assessmentRates.js';
import { properCaseAddress } from './addressFormat.js';

/**
 * New-construction verdict on a vacant-coded sale.
 *
 * "Already built" is the finding — a sale the roll calls land that in
 * fact carried a finished house — so it takes the alarm styling. The
 * land-then-built case agrees with the use code and stays quiet, but is
 * still shown, because knowing a lot WAS verified as bare at sale is
 * worth as much to a land comp set as knowing it wasn't.
 *
 * The third state is an ABSENCE, and it earns a mark of its own. A
 * blank cell here otherwise says the same thing on a sale the roll
 * positively confirms bare and on one where the roll has been retired
 * and no instrument could speak at all — 73 of those, and they sit in
 * Land looking exactly like vetted comps. "not verified" is quiet
 * because it is not a finding; it is the honest report of a question
 * nobody could answer.
 */
function builtTd(a) {
  const verdict = a._buildVerdict;
  if (!verdict) {
    if (!a._buildUnjudged) return td(null);
    const cell = td('not verified', 'demo-confirms');
    if (a._buildUnjudgedTitle) cell.title = a._buildUnjudgedTitle;
    return cell;
  }
  // A building was found and the verdict was HELD BACK because the price
  // says the market paid nothing for it. The row is still in the Land
  // set, which is exactly why it needs the alarm rather than the quiet
  // styling: it is a land comp with a building on it, and it is the one
  // row in the set an appraiser has to look at before using.
  const cell = verdict === 'already-built'
    ? td('⚠ Already built', 'demo-teardown')
    : verdict === 'built-priced-as-land'
    ? td('⚠ Building, priced as land', 'demo-teardown')
    : td('land → built', 'demo-confirms');
  if (a._buildTitle) cell.title = a._buildTitle;
  return cell;
}

/**
 * Demolition-permit verdict.
 *
 * A teardown is the finding worth interrupting for — an improved-coded
 * sale that was really a land deal — so it gets the emphasis and the
 * "before"/"after" detail. The confirms-vacant case is real evidence
 * too, but it only agrees with what the use code already said, so it
 * stays quiet and does not compete for attention.
 */
function demoTd(a) {
  const verdict = a._demoVerdict;
  if (!verdict) return td(null);
  const side = a._demoSide === 'before' ? 'before' : 'after';
  const cell = verdict === 'teardown'
    ? td(`⚠ Teardown (${side})`, 'demo-teardown')
    : td(`confirms vacant (${side})`, 'demo-confirms');
  if (a._demoTitle) cell.title = a._demoTitle;
  return cell;
}

/**
 * $/Lot SF, with a ⚠ span appended when the sale is far-flung — its own
 * parcels lie farther apart than the threshold, so the blended rate is
 * not a local comparable. The badge only appears while the Far-Flung
 * threshold is set; marking never removes anything on its own.
 */
function farFlungTd(a) {
  const cell = td(formatDollars(a._pricePerSf), 'num');
  // Land-area caveat rides on the same cell as far-flung, because both
  // say the same kind of thing: this rate is real arithmetic on a
  // denominator you should look at before quoting it. Either SABRE's
  // land area was a placeholder and the assessment record's was used
  // instead, or the two disagree by more than 10%.
  if (a._landDisagree) {
    const mark = document.createElement('span');
    mark.className = 'far-flung-badge';
    mark.textContent = ' ⚠ sf';
    mark.title = a._landTitle || 'The land area behind this rate is uncertain.';
    cell.appendChild(mark);
    cell.classList.remove('empty');
  }
  if (!a._farFlung) return cell;
  const span = Number(a._saleGroupSpanKm);
  const badge = document.createElement('span');
  badge.className = 'far-flung-badge';
  badge.textContent = Number.isFinite(span) ? ` ⚠ ${Math.round(span)} km` : ' ⚠';
  badge.title = Number.isFinite(span)
    ? `Far-flung sale: this transaction's parcels span ${Math.round(span)} km, so the blended $/Lot SF is not a local comparable.`
    : "Far-flung sale: this transaction's parcels are widely separated.";
  cell.appendChild(badge);
  cell.classList.remove('empty');
  return cell;
}

/**
 * Water cell: a colour dot plus the water body, with the full verdict
 * in the tooltip.
 *
 * A parcel with no water reads as the ordinary empty dash rather than
 * "No water noted" — 97% of the roll has no water influence, and a
 * default-visible column repeating that on every row is noise. The
 * grid therefore never asserts absence, which is the safe direction:
 * it cannot claim a check it didn't run. The checked-and-none vs
 * never-checked distinction is preserved where it can actually be
 * used — the CSV export, which pivots on it.
 */
function waterTd(a) {
  const w = waterOf(a);
  if (!w) return td(null);
  const cell = document.createElement('td');
  cell.title = waterTooltip(w);
  const dot = document.createElement('span');
  dot.className = 'water-dot';
  dot.style.background = waterColor(w);
  cell.appendChild(dot);
  cell.appendChild(document.createTextNode(waterCellText(w)));
  return cell;
}

/**
 * Floor area: the sales CSV's value when present, else the live record,
 * else the latest SABRE sale for the roll from the local archive
 * (`_sabreLivingArea`, stamped by Property Search only — the assessment
 * roll carries no floor area on commercial and industrial rolls).
 */
function livingAreaOf(a) {
  const sale = Number(a?._saleLivingArea);
  if (Number.isFinite(sale) && sale > 0) return sale;
  const live = Number(a?.total_living_area);
  if (Number.isFinite(live) && live > 0) return live;
  const sabre = Number(a?._sabreLivingArea);
  return Number.isFinite(sabre) && sabre > 0 ? sabre : null;
}

/** Living Area cell; says so (dagger + tooltip) when the figure is SABRE's. */
function livingAreaTd(a) {
  const area = livingAreaOf(a);
  const fromArchive = area != null
    && !(Number(a?._saleLivingArea) > 0) && !(Number(a?.total_living_area) > 0);
  if (!fromArchive) return td(formatSqFt(area), 'num');
  const cell = td(`${formatSqFt(area)} †`, 'num');
  cell.title = `No floor area on the assessment record — from the SABRE sale`
    + `${a._sabreLivingAreaDate ? ` of ${a._sabreLivingAreaDate}` : ''} in your local sales archive`;
  return cell;
}

/** Year built: same dual source. */
function yearBuiltOf(a) {
  return a?._saleYearBuilt || a?.year_built || null;
}

/**
 * The map badge number. Read from whichever side of the row carries it:
 * main.js stamps `_seq` on the assessment feature when there is one and
 * the survey feature otherwise, so a legal-description search (which can
 * return a survey lot with no assessment match) still numbers.
 */
function seqOf(a, s) {
  const v = a?._seq ?? s?._seq;
  return v != null ? String(v) : null;
}

/**
 * The row-selection checkbox cell. `_selKey` is stamped on both of a
 * row's feature property objects by main.js renderTable before the cells
 * are built, so the box can name the row it governs; main.js sets the
 * checked state after render and listens for `change` on the tbody. The
 * click stops propagating so ticking a box does not also fly the map to
 * the row (the <tr> click handler).
 */
function selectTd(a, s) {
  const el = document.createElement('td');
  const key = a?._selKey ?? s?._selKey;
  if (key == null || key === '') return el;
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.className = 'row-select';
  box.checked = true;
  box.dataset.selKey = String(key);
  // The sale's comp-tag key, so an untick in Sales Analysis can ask for the
  // exclusion reason (main.js openReasonPrompt). Absent on property rows.
  if (a?._compKey) box.dataset.compKey = String(a._compKey);
  box.title = 'Show this row on the map, in the CSV export and in the charts. Unticking hides it from all three for this session.';
  box.addEventListener('click', (e) => e.stopPropagation());
  el.appendChild(box);
  return el;
}

/**
 * The comparable star (ported from the Manitoba app, 2026-12-02). The cell
 * only carries the sale's comp-tag key (`_compKey`, stamped by main.js
 * beside `_selKey`); main.js paints the star, its number and any Land Set
 * places, and owns the clicks through one delegated listener.
 */
function compTd(a) {
  const el = document.createElement('td');
  if (!a?._compKey) return el;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'comp-star';
  btn.dataset.compKey = String(a._compKey);
  btn.textContent = '☆';
  el.appendChild(btn);
  return el;
}

// "Comp #2 · Land Set 1 #1" for the CSV's Comp Tag column. main.js
// supplies the reader, since the tags live in its (and the charts page's)
// storage, not here.
let compTagText = () => '';
export function setCompTagText(fn) { compTagText = typeof fn === 'function' ? fn : () => ''; }

/**
 * Cell classes for the Sale Price / Sworn pair. When the two figures
 * disagree the Sold Price is not what the property changed hands for —
 * SABRE writes a nominal amount on a non-arms-length transfer and puts
 * the real figure in Sworn Value — so both cells are tinted together.
 * Tinting only one would leave it ambiguous which number is the odd one.
 */
function swornCellClass(a) {
  return a?._saleSwornMismatch ? 'num sworn-mismatch' : 'num';
}

// Per-column entry:
//   key          stable identifier (data-col attribute, sort key, URL param)
//   header       <th> text content
//   mode         'always' | 'sales' | 'property' (drives the .sales-only /
//                .property-only thead class; 'property' = Property Search
//                only, hidden while a sales set is loaded)
//   sortable     true → entry contributes to SORTABLE_COLUMN_KEYS
//   theadClass   optional extra class string for the <th>
//                (e.g. 'subj-col' for the sales-mode Dist column)
//   theadTitle   optional hover tooltip on the <th>
//   theadId      optional id attribute (only used by 'value' so renderTable
//                can rewrite the header to "Assess-<year>" dynamically)
//   render       (a, s) => Node — builds the <td> for one row
//                  a = row.assess?.properties || {}
//                  s = row.survey?.properties || {}
//                Must touch `document` only via lib/cells helpers so the
//                Node test can structurally import without a DOM.
//   csv          { header, extract } or [{header,extract},…] — same
//                contract as Stage A, drives exportCsv per mode.

export const COLUMNS = [
  // Order is authoritative: drives <thead> emission, renderTable cell order,
  // CSV column order, and SORT_COLS list order.

  // The map badge number. First column so it reads as a row label rather
  // than a data field. Unlike every other column its visibility is NOT
  // governed by the column presets — `seq-col` is a display:none CSS rule
  // keyed off body.numbering-on, so the "Number parcels" toggle is the
  // single switch for both the badges and this column. `seq` is still
  // listed in every preset (lib/columns.js) so a preset can't fight the
  // toggle by marking it col-hidden underneath.
  { key: 'seq',          header: '#',             mode: 'always', sortable: true,
    theadClass: 'seq-col',
    theadTitle: 'Map number. Parcels are numbered 1..N by roll number; a multi-parcel sale and a repeat sale of the same parcel each carry ONE number. Turn on with "Number parcels" under the Search buttons; "Entry order" beside it numbers in the order the rolls were entered.',
    render: (a, s) => td(seqOf(a, s), 'num'),
    csv: { header: '#', extract: (a, s) => seqOf(a, s) } },

  // Row selection (the Manitoba pattern, 2026-09-13). Every row arrives
  // ticked; unticking hides it from the map, the CSV export and the charts
  // for this session while the row stays on the grid, dimmed. The tick
  // state itself lives in main.js (deselectedRowKeys) and is applied after
  // render; this cell only carries the row's key. No CSV column: the
  // export drops unticked rows instead of describing them. Ungoverned by
  // the column picker (lib/columns.js UNGOVERNED) and not sortable.
  { key: 'select',       header: '',              mode: 'always', sortable: false,
    theadClass: 'sel-col', theadId: 'select-all-th',
    theadTitle: 'Show/hide rows. Every row starts ticked; unticking hides it from the map, the CSV export and the charts for this session. Use the box in this header to tick or untick every row at once.',
    render: (a, s) => selectTd(a, s),
    csv: [] },

  // The comparable star: starring a sale makes it the next numbered comp
  // (★1, ★2…), the numbers the Sales Charts page shows and reorders;
  // right-click (or Alt-click) adds it to Land Set 1 or 2. Kept in this
  // browser (lib/compTags.js) and in a saved job file. Ungoverned by the
  // column picker, like the tick box beside it.
  { key: 'comp',         header: '★',             mode: 'sales',  sortable: false,
    theadClass: 'comp-col',
    theadTitle: 'Comparables. Star a sale to make it the next numbered comp (★1, ★2…) — the same numbers the Sales Charts page shows and lets you reorder. Right-click (or Alt-click) a star for Land Set 1 and 2. Kept in this browser and in a saved job.',
    render: (a) => compTd(a),
    csv: { header: 'Comp Tag', extract: (a) => compTagText(a._compKey) } },

  { key: 'roll',         header: 'Roll Number',   mode: 'always', sortable: true,
    render: (a) => asOfRollTd(linkTd(assessmentUrl(a), a.roll_number), a),
    // Record As Of: blank on a row that is today's record. A date means the
    // row's address, zoning, lot size, assessed value, property use and
    // outline are that snapshot's (Historical on); the rest is today's.
    csv: [
      { header: 'Roll Number', extract: (a) => a.roll_number },
      { header: 'Record As Of', extract: (a) => a._asOfSnapshot ?? '' },
    ] },

  // Every civic address on the parcel, not just the assessment record's
  // own — the cross-reference against cam2-ii3u finds the side doors and
  // alias numbers a large site carries. The first entry is the assessment
  // record's, which is the only one winnipegassessment.com indexes; the
  // hover says so, because the flat comma list can't.
  { key: 'address',      header: 'Full Address',  mode: 'always', sortable: true,
    theadTitle: 'Every civic address that falls inside the parcel (assessment record first, then the '
      + 'City address dataset). The first is the only one winnipegassessment.com can be searched by — '
      + 'hover a multi-address cell to see the split.',
    render: (a) => addressTd(a.full_address, 40),
    csv: { header: 'Full Address', extract: (a) => properCaseAddress(a.full_address) } },

  // The parcel's CURRENT Par Use Code, from the City's assessment roll
  // (property_use_code, "RESSD - DETACHED SINGLE DWELLING"). Property Search
  // only: the sales tab's PUCS column (useCode, below) is the code SABRE
  // recorded AT THE SALE, which can differ, so the two are kept apart rather
  // than one silently falling back to the other. Default-visible in Property
  // Search (Jason, 2026-10-07). Badge tinted by the code's category, plain
  // name on hover — the same look as the sales column.
  { key: 'pucs',         header: 'PUCS',          mode: 'property', sortable: true,
    theadTitle: 'Par Use Code — the City assessment roll’s current use code for the parcel (e.g. RESSD, RESMC, CMRRE). '
      + 'Hover a cell for the code’s plain name.',
    render: (a) => {
      const code = pucsCode(a.property_use_code);
      const cell = badgeTd(code || null, pucsBadgeClass(pucsCategory(code)));
      const name = pucsName(code);
      if (name) cell.title = `${code} — ${name}`;
      else if (a.property_use_code) cell.title = String(a.property_use_code);
      return cell;
    },
    csv: [
      { header: 'PUCS', extract: (a) => pucsCode(a.property_use_code) },
      { header: 'Use', extract: (a) => pucsName(a.property_use_code) || a.property_use_code },
    ] },

  { key: 'saleDate',     header: 'Sale Date',     mode: 'sales',  sortable: true,
    theadTitle: 'Sale date from the uploaded CSV. ⚠ date: SABRE gives this instrument more than one date '
      + '(across its parcels, or two copies of one record), so the true date needs review against title.',
    render: (a) => {
      const cell = td(a._saleDate || null);
      // Same ⚠ badge as the land-area caveat: shown, never silently fixed.
      if (a._saleDateFlag) {
        const mark = document.createElement('span');
        mark.className = 'far-flung-badge';
        mark.textContent = ' ⚠ date';
        mark.title = a._saleDateTitle || 'SABRE gives this sale more than one date.';
        cell.appendChild(mark);
        cell.classList.remove('empty');
      }
      return cell;
    },
    csv: [
      { header: 'Sale Date', extract: (a) => a._saleDate },
      { header: 'Sale Date Flag', extract: (a) => (a._saleDateFlag ? a._saleDateTitle : '') },
    ] },

  // Distance from the Kept parcels subject (Jason, 2026-12-14): Property
  // Search's answer to the sales-mode Dist column further down. Shown only
  // while a kept parcel is tagged the subject (`kept-subj-col`, a
  // display:none rule keyed off body.kept-subject), so like `seq` it is
  // outside the column picker (lib/columns.js UNGOVERNED). main.js stamps
  // _keptDist (stampKeptDistances). No CSV column, by choice. It sits
  // AFTER the first seven cells because style.css aligns those by position.
  { key: 'keptDist',     header: 'Dist (km)',     mode: 'property', sortable: true,
    theadClass: 'kept-subj-col',
    theadTitle: 'Straight-line distance from the subject property tagged in Kept parcels, centre to centre (km). The subject itself reads 0.00.',
    render: (a) => td(formatDist(a._keptDist), 'num'),
    csv: [] },

  // PUCS. The code is what SABRE gives us and what fits a badge, but
  // "RESMC" reads as nothing on its own, so the plain name rides on the
  // tooltip and goes out in its own CSV column. Names come from the
  // City's own published labels — see lib/pucs.js.
  { key: 'useCode',      header: 'PUCS',          mode: 'sales',  sortable: true,
    theadTitle: 'Par Use Code — Winnipeg property assessment use code (e.g. RESMC, RESRH, INWWH, CMRRE). '
      + 'Hover a cell for the code’s plain name; see Category for the grouping it rolls up into.',
    render: (a) => {
      // MLS-only and N1 sales carry no code of their own; those show the
      // parcel's current roll code, marked so it is not read as SABRE's.
      const { code, fromRoll } = shownSaleUseCode(a);
      const cell = badgeTd(code || null, pucsBadgeClass(a._salePropertyType));
      const name = pucsName(code);
      if (name) cell.title = `${code} — ${name}`;
      if (fromRoll) {
        const badge = cell.firstElementChild || cell;
        badge.classList.add('badge-from-roll');
        cell.title = `${cell.title || code}
`
          + `From the CURRENT assessment roll — this sale (${a._source || 'not SABRE'}) carries no use code `
          + `of its own, and the parcel may have changed since it sold.`;
      }
      // A manual correction reads as one at a glance, and the tooltip says
      // what SABRE had and why it was changed.
      if (a._pucOverride) {
        const badge = cell.firstElementChild || cell;
        badge.textContent += '*';
        cell.title = `${cell.title || String(a._saleUseCode).toUpperCase()}
`
          + `Overridden — SABRE had ${a._saleUseCodeSabre || '(blank)'}: ${a._pucOverride}`;
      }
      return cell;
    },
    csv: [
      { header: 'PUCS', extract: (a) => shownSaleUseCode(a).code },
      { header: 'PUCS Source', extract: (a) => {
        const { code, fromRoll } = shownSaleUseCode(a);
        return code ? (fromRoll ? 'Current roll' : 'Sale') : '';
      } },
    ] },

  { key: 'useCodeName',  header: 'Use',           mode: 'sales',  sortable: true,
    theadTitle: 'What the Par Use Code means, in words — “Detached Single Dwelling”, “Multifamily Conversion”, '
      + '“Vehicle Service Related”. Taken from the City’s own published label for the code.',
    render: (a) => td(pucsName(shownSaleUseCode(a).code) || null),
    csv: { header: 'Use', extract: (a) => pucsName(shownSaleUseCode(a).code) } },

  // Category. The grouping a comp search runs on, and the one column here
  // the roll alone cannot produce: a vacant-coded sale that already had a
  // finished house on it reads Residential, not Land, because the permit
  // record says so. See saleCategory in lib/pucs.js.
  { key: 'category',     header: 'Category',      mode: 'sales',  sortable: true,
    theadTitle: 'Appraisal category, derived from the Par Use Code and then corrected by the permit record: '
      + 'a vacant-coded sale whose building was finished 6+ months before it sold takes the category of what actually stood there, '
      + 'and an improved sale with a demolition permit beside it becomes Land. '
      + 'Surface parking counts as Land; condos group by underlying use rather than by tenure. '
      + '“(unclassified)” means a use code this app has not been taught — not that the sale is unusable.',
    // Coalesced the same way the filter does, or the column would render
    // blank for exactly the rows the picker lists as "(unclassified)" —
    // and a blank cell reads as "no data" rather than "a code we have not
    // been taught", which is the distinction the bucket exists to make.
    render: (a) => badgeTd(a._saleCategory || UNCLASSIFIED_CATEGORY, 'badge-category'),
    csv: { header: 'Category', extract: (a) => a._saleCategory || UNCLASSIFIED_CATEGORY } },

  // The head of the grid is the comp itself, in the order it is read
  // (Jason, 2026-09-16): what it is (Category), whether it is already in
  // N1, what it sold for, and the rate that follows. Sworn rides with Sale
  // Price rather than being sorted away from it — the two are one figure
  // and its contradiction, and the nominal-transfer flag is worthless if it
  // sits off-screen from the price it contradicts.
  { key: 'n1Id',         header: 'N1 ID',         mode: 'sales',  sortable: true,
    theadTitle: 'Narrative1 comp-database ID from the offline SABRE crosswalk. '
      + 'Blank = not matched to an N1 record yet (or the CSV carries no N1 ID '
      + 'column) — filter to Unmatched under Additional filters to work the '
      + 'data-entry queue.',
    render: (a) => td(a._n1Id != null ? String(a._n1Id) : null, 'num'),
    csv: { header: 'N1 ID', extract: (a) => a._n1Id } },

  { key: 'salePrice',    header: 'Sale Price',    mode: 'sales',  sortable: true,
    theadTitle: 'Sold price from the uploaded CSV',
    render: (a) => td(formatDollars(a._salePrice), swornCellClass(a)),
    csv: { header: 'Sale Price', extract: (a) => a._salePrice } },

  { key: 'swornValue',   header: 'Sworn',         mode: 'sales',  sortable: true,
    theadTitle: 'Sworn (declared land-transfer) value from the CSV. Normally equals the Sale Price; where it does not — a $1 sale price against a large sworn value — the transfer is non-arms-length. Never substituted into Sale Price.',
    render: (a) => td(formatDollars(a._saleSwornValue), swornCellClass(a)),
    csv: { header: 'Sworn Value', extract: (a) => a._saleSwornValue } },

  { key: 'pricePerBldgSf', header: '$/Bldg SF',   mode: 'sales',  sortable: true,
    theadTitle: 'Sale price ÷ building area (Living Area from the export, else the live record). For multi-parcel sales, divides by the group total. Blank on vacant land, which has no building to rate.',
    render: (a) => td(formatDollars(a._pricePerBldgSf), 'num'),
    csv: { header: '$/Bldg SF', extract: (a) => a._pricePerBldgSf } },

  // Living Area and Year Built are dual-source: the sales CSV value when
  // there is one, otherwise the live assessment record. That makes them
  // usable in a plain property search (where no CSV exists) without a
  // second near-identical pair of columns.
  { key: 'livingArea',   header: 'Living Area',   mode: 'always', sortable: true,
    theadTitle: 'Building floor area in square feet — from the sales CSV when loaded, otherwise the assessment record. '
      + 'In Property Search, a roll the assessment gives no area (commercial, industrial) falls back to its latest SABRE sale '
      + 'from your local sales archive, marked †.',
    render: (a) => livingAreaTd(a),
    csv: { header: 'Living Area', extract: (a) => livingAreaOf(a) } },

  { key: 'yearBuilt',    header: 'Year Built',    mode: 'always', sortable: true,
    theadTitle: "Year built — from the sales CSV when loaded (oldest across the parcel's building components), otherwise the assessment record",
    render: (a) => td(yearBuiltOf(a)),
    csv: { header: 'Year Built', extract: (a) => yearBuiltOf(a) } },

  { key: 'dwellingUnits', header: 'DU',           mode: 'always', sortable: true,
    theadTitle: 'Dwelling units on the parcel (assessment record). 0 = vacant lot.',
    render: (a) => td(a.dwelling_units != null ? String(a.dwelling_units) : null, 'num'),
    csv: { header: 'Dwelling Units', extract: (a) => a.dwelling_units } },

  { key: 'area',         header: 'Lot Size (sf)', mode: 'always', sortable: true,
    render: (a) => td(formatSqFt(a.assessed_land_area), 'num'),
    csv: { header: 'Lot Size (sf)', extract: (a) => a.assessed_land_area } },

  { key: 'groupSize',    header: 'Group #',       mode: 'sales',  sortable: true,
    theadTitle: 'Number of parcels in the same sale (1 = single-parcel sale). Multi-parcel sales aggregate $/Lot SF and Sale/Asmt across the group.',
    render: (a) => td(a._saleGroupSize != null ? String(a._saleGroupSize) : null, 'num'),
    csv: { header: 'Group #', extract: (a) => a._saleGroupSize } },

  // Units. HOW MANY suite labels the sale carries, not the largest one.
  // Reading the largest as a total reported unit 103 of 255 PEGUIS as a
  // 103-unit property and topped out at 4,201; counting them is right on
  // 80% against the City's own dwelling_units, and right again on most of
  // the rest, where the roll has since been demolished to 0 and SABRE
  // holds the historical answer. See unitLabelsOf in lib/sales.js.
  { key: 'numUnits',     header: 'Units',         mode: 'sales',  sortable: true,
    theadTitle: 'How many units the sale covers — counted from the distinct "Number of Unit" labels on its component rows, '
      + 'so six rows labelled 1..6 is a six-unit sale and a single row labelled 103 is one unit. '
      + 'From the SALE, not the roll, so it still reads correctly on a building since demolished. '
      + 'Blank where SABRE labelled no unit; see DU for what the assessment record says the parcel holds today.',
    render: (a) => {
      const cell = td(a._saleNumUnits != null ? String(a._saleNumUnits) : null, 'num');
      if (a._saleUnitLabel) cell.title = `SABRE labels the unit(s) sold: ${a._saleUnitLabel}`;
      return cell;
    },
    csv: { header: 'Units', extract: (a) => a._saleNumUnits } },

  { key: 'unitLabel',    header: 'Unit #',        mode: 'sales',  sortable: true,
    theadTitle: 'The unit that sold, as SABRE labels it — "504B", "G-H", "103". A suite identifier, not a count; '
      + 'see Units for how many dwelling units are on the parcel. Blank on a sale SABRE did not label.',
    render: (a) => td(a._saleUnitLabel || null),
    csv: { header: 'Unit #', extract: (a) => a._saleUnitLabel } },

  { key: 'demo',         header: 'Demo',          mode: 'sales',  sortable: true,
    theadTitle: 'Demolition permit within two years either side of the sale (City Building Permits, matched by address). '
      + 'TEARDOWN means the use code says there was a building — the price bought the lot and a demolition bill, so treat it as a LAND sale, not an improved comp. '
      + 'Confirms on an already-vacant sale is only corroboration. Blank means no permit found, which is not proof there was none.',
    render: (a) => demoTd(a),
    csv: { header: 'Demo', extract: (a) => (a._demoVerdict === 'teardown' ? 'TEARDOWN' : a._demoVerdict === 'confirms-vacant' ? 'confirms vacant' : '') } },

  { key: 'demoDate',     header: 'Demo Date',     mode: 'sales',  sortable: true,
    theadTitle: 'Issue date of the demolition permit nearest this sale, within two years either side.',
    render: (a) => td(a._demoDate || null, 'num'),
    csv: { header: 'Demo Date', extract: (a) => a._demoDate } },

  { key: 'source',       header: 'Source',        mode: 'sales',  sortable: true,
    theadTitle: 'Which export this sale came from. SABRE+MLS means both reported it and the merge fused them into one row — SABRE’s registration date, plus everything MLS knows that SABRE has no column for.',
    render: (a) => td(a._source || null),
    csv: { header: 'Source', extract: (a) => a._source } },

  { key: 'mlsDate',      header: 'MLS Date',      mode: 'sales',  sortable: true,
    theadTitle: 'MLS DateSold — the firm/accepted-offer date. Deliberately kept beside the Sale Date rather than replacing it: SABRE records REGISTRATION, and across this archive the offer runs three to eight weeks earlier. The offer date is the market signal; the registration date is the transaction.',
    render: (a) => td(a._mlsDate || null, 'num'),
    csv: { header: 'MLS Date', extract: (a) => a._mlsDate } },

  { key: 'mlsNumber',    header: 'MLS #',         mode: 'sales',  sortable: true,
    theadTitle: 'MLS listing number',
    render: (a) => td(a._mlsNumber || null, 'num'),
    csv: { header: 'MLS #', extract: (a) => a._mlsNumber } },

  { key: 'listPrice',    header: 'List Price',    mode: 'sales',  sortable: true,
    theadTitle: 'Asking price at the time of sale (MLS PriceList). Against the sold price this is the negotiation room.',
    render: (a) => td(formatDollars(a._listPrice), 'num'),
    csv: { header: 'List Price', extract: (a) => a._listPrice } },

  { key: 'origPrice',    header: 'Orig Price',    mode: 'sales',  sortable: true,
    theadTitle: 'Original asking price when first listed (MLS PriceOrig). Where it exceeds List Price the property was reduced before it sold.',
    render: (a) => td(formatDollars(a._origPrice), 'num'),
    csv: { header: 'Orig Price', extract: (a) => a._origPrice } },

  { key: 'dom',          header: 'DOM',           mode: 'sales',  sortable: true,
    theadTitle: 'Days on market (MLS). Direct evidence of exposure period, which an appraisal report normally has to state.',
    render: (a) => td(a._dom != null ? String(a._dom) : null, 'num'),
    csv: { header: 'DOM', extract: (a) => a._dom } },

  { key: 'bldgType',     header: 'Bldg Type',     mode: 'sales',  sortable: true,
    theadTitle: 'Building type as described on the listing (MLS BldgType)',
    render: (a) => truncatedTd(a._bldgType, 20),
    csv: { header: 'Bldg Type', extract: (a) => a._bldgType } },

  { key: 'style',        header: 'Style',         mode: 'sales',  sortable: true,
    theadTitle: 'Building style as described on the listing (MLS Style)',
    render: (a) => truncatedTd(a._style, 16),
    csv: { header: 'Style', extract: (a) => a._style } },

  { key: 'siteInfl',     header: 'Site Infl.',    mode: 'sales',  sortable: true,
    theadTitle: 'Site influences from the listing — corner, high traffic, street exposure and so on. Qualitative comparability factors SABRE does not record.',
    render: (a) => truncatedTd(a._siteInfl, 24),
    csv: { header: 'Site Influences', extract: (a) => a._siteInfl } },

  { key: 'built',        header: 'Built',         mode: 'sales',  sortable: true,
    theadTitle: 'Was a building standing on a VACANT-coded sale? Three instruments, strongest first: a new-construction permit (City Building Permits, matched by address), then the assessment roll\'s own year built, then SABRE\'s. '
      + 'ALREADY BUILT means the building predates the sale, so the house was finished when the lot changed hands — the sale is an IMPROVED sale the roll had not caught up with, and its rate is not a land rate. '
      + 'Land → built means construction started at or after the sale, which confirms the sale itself bought bare land. '
      + 'BUILDING, PRICED AS LAND means one of the two inferred instruments found a building but the price works out below $50 per building square foot — the 5th percentile of ordinary improved sales — so the market paid nothing for it. That is a teardown, and the sale STAYS in Land rather than being reclassified out of it. A permit verdict is never overruled this way. '
      + 'NOT VERIFIED means the roll has been retired and none of the three could answer — the sale is still counted as Land, but nothing has checked it. Improved-coded sales are not judged here: every house has a build permit.',
    render: (a) => builtTd(a),
    csv: { header: 'Built', extract: (a) => (a._buildVerdict === 'already-built' ? 'ALREADY BUILT' : a._buildVerdict === 'built-priced-as-land' ? 'BUILDING, PRICED AS LAND' : a._buildVerdict === 'land-then-built' ? 'land then built' : a._buildUnjudged ? 'not verified' : '') } },

  { key: 'builtDate',    header: 'Built Date',    mode: 'sales',  sortable: true,
    theadTitle: 'Issue date of the new-construction permit nearest this sale.',
    render: (a) => td(a._buildDate || null, 'num'),
    csv: { header: 'Built Date', extract: (a) => a._buildDate } },

  { key: 'cluster',      header: 'Cluster',       mode: 'sales',  sortable: true,
    theadTitle: 'City neighbourhood cluster containing the parcel centroid (23 clusters over 235 neighbourhoods). Derived geometrically, not from the truncated neighbourhood_area field.',
    render: (a) => truncatedTd(a._cluster, 22),
    csv: { header: 'Cluster', extract: (a) => a._cluster } },

  { key: 'saleZoning',   header: 'Zoning (sale)', mode: 'sales',  sortable: true,
    theadTitle: 'Zoning as recorded on the sale record, which can differ from the parcel’s current zoning',
    render: (a) => td(a._saleZoning || null),
    csv: { header: 'Zoning (sale)', extract: (a) => a._saleZoning } },

  { key: 'pricePerSf',   header: '$/Lot SF',      mode: 'sales',  sortable: true,
    theadTitle: 'Sale price ÷ Land Actual sqft. For multi-parcel sales, divides by the group total land.',
    // The far-flung warning rides on THIS cell rather than a group-size
    // column, because the blended rate is the figure a scattered
    // portfolio sale invalidates — and it is the number an appraiser
    // would otherwise lift straight into a comp set.
    render: (a) => farFlungTd(a),
    csv: { header: '$/Lot SF', extract: (a) => a._pricePerSf } },

  // Group SF — the same group land total as Acres, in square feet: the
  // denominator behind $/Lot SF, readable beside its rate. One figure
  // (`_saleLandSf`) feeds both this and Acres, so they can never drift.
  { key: 'saleLandSf',   header: 'Group SF',      mode: 'sales',  sortable: true,
    theadTitle: 'Total land square footage of EVERY parcel in this sale (Land Actual sqft, group total) — the denominator behind $/Lot SF. On a single-parcel sale it is that parcel\'s land. Blank when no usable land area exists for the sale.',
    render: (a) => td(formatSqFt(a._saleLandSf), 'num'),
    csv: { header: 'Group SF', extract: (a) => (Number.isFinite(a._saleLandSf) ? Math.round(a._saleLandSf) : a._saleLandSf) } },

  { key: 'saleAcres',    header: 'Acres',         mode: 'sales',  sortable: true,
    theadTitle: 'Land area in acres, derived from Land Actual sqft (÷ 43,560). For multi-parcel sales, the group total.',
    render: (a) => td(formatAcres(a._saleAcres), 'num'),
    csv: { header: 'Acres', extract: (a) => a._saleAcres } },

  { key: 'pricePerAcre', header: '$/Acre',        mode: 'sales',  sortable: true,
    theadTitle: 'Sale price ÷ acres. For multi-parcel sales, divides by the group total land.',
    render: (a) => td(formatDollars(a._pricePerAcre), 'num'),
    csv: { header: '$/Acre', extract: (a) => a._pricePerAcre } },

  { key: 'pricePerLot',  header: '$/Lot',         mode: 'sales',  sortable: true,
    theadTitle: 'Sale price ÷ number of parcels in the transaction — what one lot fetched in a multi-lot deal. Equals the sale price on a single-parcel sale.',
    render: (a) => td(formatDollars(a._pricePerLot), 'num'),
    csv: { header: '$/Lot', extract: (a) => a._pricePerLot } },

  { key: 'saleToAsmt',   header: 'Sale/Asmt',     mode: 'sales',  sortable: true,
    theadTitle: 'Sale price ÷ total assessed value (latest year)',
    render: (a) => td(formatPct(a._saleToAsmt), 'num'),
    csv: { header: 'Sale/Asmt %', extract: (a) => a._saleToAsmt } },

  { key: 'dist',         header: 'Dist (km)',     mode: 'sales',  sortable: true,
    theadClass: 'subj-col',
    theadTitle: 'Centroid-to-centroid distance from the subject parcel (km). Set a subject roll in the Sales Analysis tab to populate.',
    render: (a) => td(formatDist(a._dist), 'num'),
    csv: { header: 'Dist (km)', extract: (a) => a._dist } },

  { key: 'instrument',   header: 'Instrument',    mode: 'sales',  sortable: true,
    theadTitle: 'Land Titles instrument number for the transaction',
    render: (a) => td(a._saleInstrument || null),
    csv: { header: 'Instrument', extract: (a) => a._saleInstrument } },

  // Rise, Property Type, Building and Rooms sit here, past the rates:
  // they describe the THING rather than the deal, and the head of the grid
  // is for the deal (Jason, 2026-09-16). Rise leads them because it is the
  // sub-type an apartment or office comp search narrows on.

  // Rise. The storey band of an apartment or office parcel, from the
  // offline RESAPStoreys lookup (OpenStreetMap levels, Overture heights,
  // a model where neither exists) — the sub-type neither SABRE nor the
  // roll can supply. Blank on every other use, and blank with a tooltip
  // on an apartment/office the lookup does not carry. See lib/riseLookup.js.
  { key: 'rise',         header: 'Rise',          mode: 'sales',  sortable: true,
    theadTitle: 'Storey band for apartment (RESAP/RESAM) and office (CMOFF/CMOMC/CMOGV/CMFBK) sales, from the offline RESAPStoreys lookup. '
      + 'Apartments: Low-rise / garden = 1–3 storeys, Mid/high-rise = 4+. Offices: Low-rise 1–4, Mid-rise 5–9, High-rise 10+. '
      + 'Hover a cell for the storey count and its source (OpenStreetMap, Overture Maps height, or a model estimate). '
      + 'Blank = not an apartment or office, or a parcel the lookup does not carry.',
    render: (a) => {
      const cell = td(a._rise || null);
      if (a._riseTitle) cell.title = a._riseTitle;
      return cell;
    },
    csv: { header: 'Rise', extract: (a) => a._rise } },

  { key: 'propertyType', header: 'Property Type', mode: 'sales',  sortable: true,
    theadTitle: 'High-level property type from the CSV (Residential / Industrial / Commercial)',
    render: (a) => badgeTd(a._salePropertyType || null, propertyTypeBadgeClass(a._salePropertyType)),
    csv: { header: 'Property Type', extract: (a) => a._salePropertyType } },

  { key: 'buildingType', header: 'Building',      mode: 'always', sortable: true,
    theadTitle: 'Building type from the assessment record (ONE STOREY, TWO STOREY, BUNGALOW…)',
    render: (a) => truncatedTd(a.building_type, 18),
    csv: { header: 'Building Type', extract: (a) => a.building_type } },

  { key: 'rooms',        header: 'Rooms',         mode: 'always', sortable: true,
    theadTitle: 'Room count from the assessment record',
    render: (a) => td(a.rooms != null ? String(a.rooms) : null, 'num'),
    csv: { header: 'Rooms', extract: (a) => a.rooms } },

  { key: 'lot',          header: 'Lot',           mode: 'always', sortable: true,
    // _noShape is stamped by joinAssessmentWithSurvey on a roll with no
    // geometry: the lot is unknowable, not still loading.
    render: (a, s) => (a._noShape && s.lot == null ? noShapeTd() : markTodayOnAsOfRow(truncatedTd(s.lot, 10), a)),
    csv: { header: 'Lot', extract: (_a, s) => s.lot } },

  { key: 'block',        header: 'Block',         mode: 'always', sortable: true,
    render: (a, s) => markTodayOnAsOfRow(td(s.block), a),
    csv: { header: 'Block', extract: (_a, s) => s.block } },

  { key: 'plan',         header: 'Plan',          mode: 'always', sortable: true,
    render: (a, s) => markTodayOnAsOfRow(td(s.plan), a),
    csv: { header: 'Plan', extract: (_a, s) => s.plan } },

  { key: 'desc',         header: 'Description',   mode: 'always', sortable: true,
    render: (a, s) => markTodayOnAsOfRow(td(s.description), a),
    csv: { header: 'Description', extract: (_a, s) => s.description } },

  { key: 'zoning',       header: 'Zoning',        mode: 'always', sortable: true,
    theadTitle: 'Top zoning code by area-weighted polygon intersection',
    render: (a) => badgeTd(stripZoningCode(a.zoning_top1 ?? a.zoning), 'badge-zoning'),
    csv: { header: 'Zoning', extract: (a) => a.zoning_top1 ?? a.zoning ?? '' } },

  { key: 'zoningPct',    header: '%',             mode: 'always', sortable: true,
    theadTitle: 'Coverage % of the top zoning district',
    render: (a) => td(formatPct(a.zoning_top1_pct), 'num'),
    csv: { header: 'Zoning %', extract: (a) => a.zoning_top1_pct } },

  { key: 'zoning2',      header: 'Zoning 2',      mode: 'always', sortable: true,
    theadTitle: 'Second-most-coverage zoning district (when ≥1%)',
    render: (a) => td(formatZone2(a.zoning_top2, a.zoning_top2_pct)),
    csv: [
      { header: 'Zoning 2',   extract: (a) => a.zoning_top2 },
      { header: 'Zoning 2 %', extract: (a) => a.zoning_top2_pct },
    ] },

  // Zoning amendments on this parcel: adopted rezoning by-laws (DMIS, via
  // r/build_zoning_amendments.R) and pending Public Notices. main.js stamps
  // `_zoningChanges` (the cell text) and `_zoningChangesYear` (the newest
  // year, for sorting) on each row from the index; blank = none known.
  { key: 'zoningChanges', header: 'Rezoned',     mode: 'always', sortable: true,
    theadTitle: 'Zoning by-law amendments affecting this parcel: adopted rezoning by-laws (from the City\'s DMIS, 1997 on, placed by address or street corner) and pending rezoning notices (Public Notices, 2025 on). Newest first. Turn on the Zoning Changes pill under Planning to highlight these parcels on the map or keep only them in the grid. Blank = none known; coverage is partial (see Data Status).',
    render: (a) => td(a._zoningChanges || null),
    csv: { header: 'Zoning amendments', extract: (a) => a._zoningChanges } },

  // Water influence, straight off the City's own property_influences
  // field. Three states — a classified verdict, an explicit "no water
  // noted" once we've actually looked, and blank when we haven't — so
  // the cell never claims a check it didn't run. See lib/water.js.
  { key: 'water',        header: 'Water',         mode: 'always', sortable: true,
    theadTitle: 'Water influence from the City assessment record. Dark = adjacent (frontage), pale = near water without frontage. An assessor\'s classification, not a measured distance.',
    render: (a) => waterTd(a),
    csv: [
      { header: 'Water',       extract: (a) => waterCsvCells(waterOf(a), waterLoaded(a))[0] },
      { header: 'Water Class', extract: (a) => waterCsvCells(waterOf(a), waterLoaded(a))[1] },
      { header: 'Water Body',  extract: (a) => waterCsvCells(waterOf(a), waterLoaded(a))[2] },
      { header: 'Water Type',  extract: (a) => waterCsvCells(waterOf(a), waterLoaded(a))[3] },
    ] },

  { key: 'value',        header: 'Assessment',    mode: 'always', sortable: true,
    theadId: 'value-header',
    theadTitle: "Click any value to open the parcel's record on winnipegassessment.com",
    render: (a) => assessmentTd(a),
    csv: [
      { header: 'Total Assessed Value', extract: (a) => a.total_assessed_value },
      { header: 'Assessment Year',      extract: (a) => a.current_assessment_year },
      { header: 'Assessment URL',       extract: (a) => assessmentUrl(a) },
    ] },

  // Assessed value per dwelling unit (Jason, 2026-10-07) — screening multi-
  // family and checking assessment equity without a spreadsheet. Blank when
  // the roll records no dwelling units. Same arithmetic as the Manitoba
  // app (lib/assessmentRates.js, shared). Gear-only: not in any default.
  { key: 'perDu',        header: 'Asmt $/DU',     mode: 'always', sortable: true,
    theadTitle: 'Assessment divided by dwelling units — the assessed value per unit, for screening multi-family '
      + 'and checking assessment equity. Blank when the roll records no dwelling units.',
    render: (a) => td(formatDollars(assessmentPerDu(a.total_assessed_value, a.dwelling_units)), 'num'),
    csv: { header: 'Asmt $/DU', extract: (a) => assessmentPerDu(a.total_assessed_value, a.dwelling_units) } },

  // walk/flood are link-only columns. They keep sortable: true to preserve
  // the existing UI affordance (click-to-sort never errors), even though
  // SORT_KEYS treats them as alphabetical-by-address placeholders.
  { key: 'walk',         header: 'Walkscore',     mode: 'always', sortable: true,
    theadTitle: 'Open this address on walkscore.com',
    render: (a) => linkTd(walkscoreUrl(a.full_address), 'Walk'),
    csv: { header: 'Walkscore URL', extract: (a) => walkscoreUrl(a.full_address) } },

  { key: 'flood',        header: 'Flood',         mode: 'always', sortable: true,
    theadTitle: 'Run this parcel through the Manitoba flood-screening tool',
    render: (a) => linkTd(floodToolUrl(a), 'Flood'),
    csv: { header: 'Flood URL', extract: (a) => floodToolUrl(a) } },

  { key: 'lat',          header: 'Lat',           mode: 'always', sortable: true,
    render: (a) => td(formatCoord(a.centroid_lat), 'num'),
    csv: { header: 'Lat', extract: (a) => a.centroid_lat } },

  { key: 'lon',          header: 'Lon',           mode: 'always', sortable: true,
    render: (a) => td(formatCoord(a.centroid_lon), 'num'),
    csv: { header: 'Lon', extract: (a) => a.centroid_lon } },
];

export const COLUMN_KEYS = COLUMNS.map((c) => c.key);

/** Keys that are valid sort targets (drives urlState.js SORT_COLS). */
export const SORTABLE_COLUMN_KEYS = COLUMNS.filter((c) => c.sortable).map((c) => c.key);

/** Columns emitted by exportCsv for a given mode ('property' | 'sales'). */
export function columnsForMode(mode) {
  return COLUMNS.filter((c) => c.mode === 'always'
    || (mode === 'sales' && c.mode === 'sales')
    || (mode !== 'sales' && c.mode === 'property'));
}

/**
 * Build the CSV header + row extractors for the given mode. Each entry in
 * `cells` is (assess, survey) => raw value. Headers and cells line up 1:1
 * (a column declaring `csv: [...]` contributes N matching entries to both).
 *
 * `numbering` mirrors the "Number parcels" toggle. It defaults to false so
 * the export keeps the schema it has always had; the `#` column joins only
 * when the user has actually numbered the set, where it is the join key
 * between the spreadsheet and the map exhibit.
 */
export function csvSchemaForMode(mode, { numbering = false } = {}) {
  const headers = [];
  const cells = [];
  for (const col of columnsForMode(mode)) {
    if (col.key === 'seq' && !numbering) continue;
    const entries = Array.isArray(col.csv) ? col.csv : [col.csv];
    for (const { header, extract } of entries) {
      headers.push(header);
      cells.push(extract);
    }
  }
  return { headers, cells };
}

/**
 * Populate the supplied (empty) <thead><tr> element from the registry.
 * Idempotent — clears existing children first, so a later schema change
 * (re-import / HMR) replaces the row cleanly. Called once at main.js init.
 *
 * Class composition: every column carries `data-col` (column key) plus
 *  - 'sales-only'  when mode === 'sales'  (body.sales-mode CSS rule shows them)
 *  - any extras declared in theadClass     ('subj-col' on Dist)
 * Pass-throughs: theadTitle → title attr; theadId → id attr.
 */
/**
 * The conditional classes a column's cells carry — 'sales-only' for
 * sales-mode columns, plus any `theadClass` extra ('subj-col' on Dist).
 *
 * BOTH the <th> and the <td> must get these, which is the whole reason
 * this is a shared function. The CSS rules behind them
 * (`body:not(.sales-mode) .sales-only`, `body:not(.subject-set)
 * .subj-col`) are `display: none`, so applying them to only one of the
 * two makes that column's header and its cells disagree about how many
 * boxes exist — and every column after it renders one place off from
 * its heading. That shipped: with a sales CSV loaded and no subject
 * roll set, Dist's header was hidden while its cells were not, so the
 * Instrument value appeared under the Lot heading, zoning under %, and
 * so on down the row.
 *
 * Note this is invisible to applyVisibility() in lib/columns.js, which
 * toggles `col-hidden` on the th and td at the same CHILD index and so
 * stays aligned regardless — the bug only bites for a column that
 * applyVisibility considers visible while a CSS class hides its header.
 */
export function columnCellClasses(col) {
  const classes = [];
  if (col.mode === 'sales')    classes.push('sales-only');
  if (col.mode === 'property') classes.push('property-only');
  if (col.theadClass)          classes.push(col.theadClass);
  return classes;
}

export function buildThead(tr) {
  if (!tr) return;
  while (tr.firstChild) tr.removeChild(tr.firstChild);
  for (const col of COLUMNS) {
    const th = document.createElement('th');
    th.dataset.col = col.key;
    const classes = columnCellClasses(col);
    if (classes.length)       th.className = classes.join(' ');
    if (col.theadTitle)       th.title = col.theadTitle;
    if (col.theadId)          th.id    = col.theadId;
    th.textContent = col.header;
    tr.appendChild(th);
  }
}
