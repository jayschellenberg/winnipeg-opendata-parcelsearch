/*
 * Sales history dialog — every sale on one property, from the local
 * SABRE archive, with no comp-search filter applied.
 *
 * Two ways in:
 *   - the parcel card's "Sales history" button (Property Search or a
 *     Sales row): opened with the card's roll, runs at once;
 *   - the Sales Analysis "Address or roll #" lookup box: opened with
 *     whatever was typed, resolved the same way Import list resolves a
 *     row (lib/parcelListParse.js + lib/parcelListResolve.js).
 *
 * WHERE THE SALES COME FROM. The connected SABRE database first — the
 * whole archive, so the history is not cut by whatever date range the
 * last comp search used. It is merged and grouped once and cached until
 * the archive changes. With no database connected, the sales currently
 * loaded on the Sales tab (a one-off CSV) are used instead, and the
 * status line says so and gives their date span. Nothing is fetched
 * over the network except the address → roll lookup, and the sale data
 * itself never leaves the browser (it is subscriber data).
 *
 * The Sales grid is deliberately left alone (see lib/salesHistory.js):
 * a lookup must not cost the user their comp search.
 */

import { salesHistoryFor, saleDateSpan } from './lib/salesHistory.js';
import { parseParcelList } from './lib/parcelListParse.js';
import { resolveParcelList } from './lib/parcelListResolve.js';
import { parseSalesText } from './lib/salesImport.js';
import { dedupAndGroupSales, normalizeRoll } from './lib/sales.js';
import { salesDbAvailable, describeImport, buildMergedCsv } from './lib/salesStore.js';
import { properCaseAddress } from './lib/addressFormat.js';
import { appendN1Links } from './lib/n1Link.js';
import { assessmentUrl } from './lib/links.js';

const $ = (id) => document.getElementById(id);

let wired = false;
let runId = 0;
let hooks = { getLoadedSales: () => null, onFilterGrid: null };
let currentRolls = [];
// The grouped archive, keyed by what describeImport says about it so a
// Reload (new files, new rows) invalidates it.
let archiveCache = { key: null, data: null };

const money = (v) => (v ? `$${Math.round(v).toLocaleString('en-CA')}` : '$0');
const num = (v) => (v ? Math.round(v).toLocaleString('en-CA') : '—');

function setStatus(msg) { $('sales-history-status').textContent = msg || ''; }

/** True when there is anything to look in: an archive or loaded sales. */
export async function salesHistoryAvailable(getLoadedSales = hooks.getLoadedSales) {
  if (getLoadedSales?.()?.sales?.length) return true;
  if (!salesDbAvailable()) return false;
  const info = await describeImport().catch(() => ({ present: false }));
  return !!info.present;
}

async function loadSource() {
  if (salesDbAvailable()) {
    const info = await describeImport().catch(() => ({ present: false }));
    if (info.present) {
      const key = `${info.files}|${info.rows}|${info.newestFileMs}|${info.imported_at}`;
      if (archiveCache.key !== key) {
        const payload = await buildMergedCsv();
        if (payload) {
          const parsed = parseSalesText(payload.text);
          archiveCache = { key, data: dedupAndGroupSales(parsed.rows) };
        }
      }
      if (archiveCache.data) {
        return { data: archiveCache.data, label: 'SABRE archive' };
      }
    }
  }
  const loaded = hooks.getLoadedSales?.();
  if (loaded?.sales?.length) return { data: loaded, label: 'the sales loaded on the Sales tab' };
  return null;
}

/** Address text or roll → { rolls, note } or { choices } / { error }. */
async function resolveQuery(text) {
  const parsed = parseParcelList(text);
  const row = parsed.rows[0];
  if (!row || row.kind === 'unparseable') {
    return { error: 'Couldn’t read that as an address or a roll number.' };
  }
  if (row.kind === 'roll') {
    const roll = normalizeRoll(row.roll);
    return roll ? { rolls: [roll], label: `Roll ${roll}` } : { error: 'That roll number isn’t valid.' };
  }
  const res = await resolveParcelList([row]);
  const r = res.rows[0];
  if (!r || !r.matches?.length) {
    return { error: `No parcel found for “${text}”.` };
  }
  if (r.status === 'ambiguous' || r.matches.length > 1) {
    return { choices: r.matches };
  }
  const m = r.matches[0];
  return { rolls: [m.roll], label: properCaseAddress(m.address) || `Roll ${m.roll}` };
}

function renderChoices(matches) {
  const $c = $('sales-history-choices');
  $c.textContent = '';
  if (!matches?.length) { $c.hidden = true; return; }
  const p = document.createElement('span');
  p.textContent = 'Several parcels match — pick one, or ';
  $c.appendChild(p);
  const all = document.createElement('button');
  all.type = 'button';
  all.className = 'sales-modal-btn';
  all.textContent = `all ${matches.length}`;
  all.addEventListener('click', () => showFor(matches.map((m) => m.roll), `${matches.length} parcels`));
  $c.appendChild(all);
  for (const m of matches) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'sales-modal-btn';
    b.textContent = `${properCaseAddress(m.address) || '(no address)'} · ${m.roll}`;
    b.addEventListener('click', () => showFor([m.roll], properCaseAddress(m.address) || `Roll ${m.roll}`));
    $c.appendChild(b);
  }
  $c.hidden = false;
}

/**
 * SABRE's Sworn Value, red where it differs from the price (Jason,
 * 2026-12-18) — a $0/$1 transfer with a real sworn value, or a sale whose
 * declared value is not its consideration. Blank where SABRE has none
 * (N1-only and MLS-only sales carry no sworn value).
 */
function fillSwornCell(td, e) {
  if (!(e.swornValue > 0)) { td.textContent = '—'; return; }
  td.textContent = money(e.swornValue);
  if (Math.round(e.swornValue) !== Math.round(e.salePrice || 0)) {
    td.className = 'sales-history-sworn-diff';
    td.title = `Sworn value ${money(e.swornValue)} differs from the price ${money(e.salePrice)}.`;
  }
}

/**
 * The title instrument. N1-only and MLS-only sales carry a synthetic key
 * (N1-<id>, MLS-<n>) in place of one: show N1's own Book/Page instrument
 * where it has one, otherwise a dash, never the key.
 */
function fillInstrumentCell(td, e) {
  const inst = String(e.instrument || '');
  if (!/^(N1|MLS)-/i.test(inst)) { td.textContent = inst || '—'; return; }
  td.textContent = e.n1Instrument || '—';
  td.title = inst.startsWith('N1-')
    ? (e.n1Instrument
      ? 'Not in your SABRE archive — instrument from the N1 record (Book/Page).'
      : 'Not in your SABRE archive, and the N1 record has no instrument (Book/Page).')
    : 'An MLS listing with no SABRE record — no instrument.';
}

/** Each roll links to its record on assessment.winnipeg.ca (Jason, 2026-12-18). */
function fillRollCell(td, rolls, looked = null) {
  rolls.forEach((roll, i) => {
    if (i) td.append(', ');
    const mark = looked && looked.has(roll);
    const url = assessmentUrl({ roll_number: roll });
    if (!url) { td.append(String(roll)); return; }
    const a = document.createElement('a');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noreferrer';
    a.title = `Open Roll ${roll} on the City of Winnipeg assessment site`;
    a.textContent = roll;
    if (mark) a.className = 'sales-history-roll-looked';
    td.appendChild(a);
  });
  if (!rolls.length) td.textContent = '—';
}

/**
 * Land or building area for the row: on a multi-parcel sale, the total over
 * every parcel in the deal (Jason, 2026-12-18), saying how many parcels the
 * total covers when some carry no figure.
 */
function fillAreaCell(td, e, kind) {
  const d = e.deal;
  if (!(e.dealParcels > 1) || !d) {
    td.textContent = num(kind === 'land' ? e.landSf : e.livingArea);
    return;
  }
  const total = kind === 'land' ? d.landSf : d.livingArea;
  const known = kind === 'land' ? d.landKnown : d.livingKnown;
  const n = d.rolls.length;
  const what = kind === 'land' ? 'land area' : 'building area';
  if (!(total > 0)) {
    td.textContent = '—';
    td.title = `None of the ${n} parcels has a ${what} in SABRE.`;
    return;
  }
  td.textContent = num(total) + (known < n ? ` (${known} of ${n})` : '');
  td.title = known < n
    ? `${known === 1 ? `Only 1 of the ${n} parcels in this sale has a ${what} in SABRE` : `Total ${what} of the ${known} parcels that carry one`}; ${n - known} of the ${n} have none in SABRE.`
    : `Total ${what} of all ${n} parcels in this sale.`;
}

function renderRows(entries) {
  const $body = $('sales-history-rows');
  $body.textContent = '';
  for (const e of entries) {
    const tr = document.createElement('tr');
    const price = money(e.salePrice);
    const multi = e.dealParcels > 1 && e.deal;
    // A multi-parcel sale lists every parcel's address and roll, not only
    // the ones looked up (those come first, their rolls in bold).
    const addr = (multi ? e.deal.addresses : e.addresses).map((a) => properCaseAddress(a) || a).join('; ')
      + (e.unitLabel ? ` · unit ${e.unitLabel}` : '');
    const deal = multi ? `${e.dealParcels} parcels` : 'single';
    const cells = [
      e.saleDate || '—', price, 'sworn', addr || '—', e.rolls.join(', '), deal,
      e.useCode || '—', num(e.landSf), num(e.livingArea), e.yearBuilt || '—', 'inst',
    ];
    cells.forEach((c, i) => {
      const td = document.createElement('td');
      if (i === 2) fillSwornCell(td, e);
      else if (i === 4) fillRollCell(td, multi ? e.deal.rolls : e.rolls, multi ? new Set(e.rolls) : null);
      else if (i === 7) fillAreaCell(td, e, 'land');
      else if (i === 8) fillAreaCell(td, e, 'bldg');
      else if (i === 10) fillInstrumentCell(td, e);
      else td.textContent = c;
      tr.appendChild(td);
    });
    // N1 ID: each id links to its Report Writer record (new tab).
    const n1Td = document.createElement('td');
    appendN1Links(document, n1Td, e.n1Id);
    tr.appendChild(n1Td);
    if (e.dealParcels > 1) {
      tr.title = `One transaction covering ${e.dealParcels} parcels — the price is for all of them, and Land sf and Bldg sf are their totals.`;
    }
    $body.appendChild(tr);
  }
}

async function showFor(rolls, label) {
  const my = ++runId;
  currentRolls = rolls.slice();
  renderChoices(null);
  renderRows([]);
  $('sales-history-title').textContent = label ? `Sales history — ${label}` : 'Sales history';
  setStatus('Reading the sales archive…');
  let src;
  try {
    src = await loadSource();
  } catch (err) {
    if (my !== runId) return;
    setStatus(`Couldn’t read the sales archive: ${err?.message || err}`);
    return;
  }
  if (my !== runId) return;
  if (!src) {
    setStatus('No sales data here. Connect the SABRE export folder on the Sales Analysis tab first — it stays on this device.');
    $('sales-history-filter-grid').hidden = true;
    return;
  }
  const entries = salesHistoryFor(src.data, rolls);
  renderRows(entries);
  const span = saleDateSpan(src.data);
  const spanText = span.min ? ` (${span.min} → ${span.max})` : '';
  setStatus(entries.length
    ? `${entries.length} sale${entries.length === 1 ? '' : 's'} in ${src.label}${spanText}.`
    : `No sales for this property in ${src.label}${spanText}.`);
  const loaded = hooks.getLoadedSales?.();
  $('sales-history-filter-grid').hidden = !(hooks.onFilterGrid && loaded?.sales?.length && entries.length);
}

async function runQuery(text) {
  const q = String(text || '').trim();
  if (!q) { setStatus('Enter an address or a roll number.'); return; }
  const my = ++runId;
  renderChoices(null);
  renderRows([]);
  setStatus('Finding the parcel…');
  let r;
  try {
    r = await resolveQuery(q);
  } catch (err) {
    if (my !== runId) return;
    setStatus(`Lookup failed: ${err?.message || err}`);
    return;
  }
  if (my !== runId) return;
  if (r.error) { setStatus(r.error); return; }
  if (r.choices) {
    setStatus('');
    renderChoices(r.choices);
    return;
  }
  await showFor(r.rolls, r.label);
}

function wire() {
  if (wired) return;
  wired = true;
  $('sales-history-close').addEventListener('click', () => $('sales-history-modal').close());
  $('sales-history-form').addEventListener('submit', (e) => {
    e.preventDefault();
    runQuery($('sales-history-query').value);
  });
  $('sales-history-filter-grid').addEventListener('click', () => {
    if (!currentRolls.length || !hooks.onFilterGrid) return;
    $('sales-history-modal').close();
    hooks.onFilterGrid(currentRolls.slice());
  });
}

/**
 * @param {Object} h
 * @param {() => ({sales: Array, groups: Map}|null)} h.getLoadedSales
 *   the Sales tab's current data, the fallback source
 * @param {(rolls: string[]) => void} [h.onFilterGrid] narrow the Sales
 *   grid to these rolls (the Import list filter)
 */
export function initSalesHistory(h = {}) {
  hooks = { ...hooks, ...h };
}

/**
 * Building area by roll from the SABRE sales the user holds locally —
 * the Property Search fallback for rolls whose assessment record has no
 * floor area (commercial and industrial rolls carry none). Per roll, the
 * most recent sale with a Living Area > 0; SABRE's per-roll figure, so a
 * multi-parcel deal does not hand every parcel the deal's total.
 * Read-only and local: nothing leaves the browser. Resolves to an empty
 * Map when there is no archive and no loaded sales.
 *
 * @param {string[]} rolls
 * @returns {Promise<Map<string, {area: number, saleDate: string|null}>>}
 *   keyed by the 11-digit normalized roll
 */
export async function sabreLivingAreaByRoll(rolls) {
  const out = new Map();
  const want = new Set((rolls || []).map((r) => normalizeRoll(r)).filter(Boolean));
  if (!want.size) return out;
  const src = await loadSource().catch(() => null);
  for (const s of src?.data?.sales || []) {
    if (!want.has(s.roll) || !(Number(s.livingArea) > 0)) continue;
    const prev = out.get(s.roll);
    const date = s.saleDate || null;
    if (!prev || (date && (!prev.saleDate || date > prev.saleDate))) {
      out.set(s.roll, { area: Number(s.livingArea), saleDate: date });
    }
  }
  return out;
}

/**
 * Open the dialog. Pass `rolls` (from the parcel card) to run at once,
 * or `query` (typed text) to resolve it first. Neither = empty form.
 */
export function openSalesHistory({ rolls = null, query = '', label = '' } = {}) {
  const $modal = $('sales-history-modal');
  if (!$modal) return;
  wire();
  if (!$modal.open) $modal.showModal();
  const $q = $('sales-history-query');
  if (rolls?.length) {
    $q.value = rolls.length === 1 ? rolls[0] : '';
    showFor(rolls, label);
  } else if (query) {
    $q.value = query;
    runQuery(query);
  } else {
    $q.value = '';
    $('sales-history-title').textContent = 'Sales history';
    renderChoices(null);
    renderRows([]);
    setStatus('');
    $q.focus();
  }
}
