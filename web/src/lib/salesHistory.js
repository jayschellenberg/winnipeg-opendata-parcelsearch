/*
 * Sales history for one property — the rows behind the "Sales history"
 * dialog (salesHistoryDialog.js), opened from the parcel card on Property
 * Search and from the lookup box on Sales Analysis.
 *
 * WHY NOT THE SALES GRID. The grid is a comp search: every load resets
 * the shapes, the PUCS picks and the row cull, and a dozen filters (date,
 * price, size, vacant/improved, radius…) stand between the archive and
 * what shows. Looking up one property's history must neither cost the
 * user that search nor be silently trimmed by it, so the history is read
 * straight off the grouped sale records with no filter at all — a $1
 * family transfer included, because it is part of the property's story.
 *
 * Pure: takes the output of dedupAndGroupSales, returns plain objects.
 */

import { normalizeRoll } from './sales.js';

function addressOf(s) {
  const parts = [s.streetNumber, s.streetDirection, s.streetName]
    .map((v) => String(v ?? '').trim())
    .filter(Boolean);
  return parts.join(' ');
}

/** Totals over every parcel record of one transaction. */
function dealTotals(deal, want) {
  const byRoll = new Map();
  for (const d of deal) if (!byRoll.has(d.roll)) byRoll.set(d.roll, d);
  const recs = [...byRoll.values()]
    .sort((a, b) => (want.has(b.roll) ? 1 : 0) - (want.has(a.roll) ? 1 : 0));
  const addresses = [];
  let landSf = 0, landKnown = 0, livingArea = 0, livingKnown = 0;
  for (const d of recs) {
    const a = addressOf(d);
    if (a && !addresses.includes(a)) addresses.push(a);
    if (d.landSf > 0) { landSf += d.landSf; landKnown++; }
    if (d.livingArea > 0) { livingArea += d.livingArea; livingKnown++; }
  }
  return { rolls: recs.map((d) => d.roll), addresses, landSf, landKnown, livingArea, livingKnown };
}

/**
 * Every sale touching any of `rolls`, one entry per transaction
 * (Instrument Number), newest first; undated sales last.
 *
 * @param {{ sales: Array, groups?: Map<string, Array> }} data
 *   from dedupAndGroupSales
 * @param {string[]} rolls - any roll format; normalized to 11 digits
 * @returns {Array<{
 *   instrument: string, saleDate: string|null, salePrice: number,
 *   swornValue: number, rolls: string[], addresses: string[],
 *   unitLabel: string|null, dealParcels: number, dealRolls: string[],
 *   useCode: string|null, landSf: number, livingArea: number|null,
 *   yearBuilt: string|null, source: string|null, mlsNumber: string|null,
 *   n1Id: string|null, n1Instrument: string|null,
 *   deal: { rolls: string[], addresses: string[], landSf: number,
 *     landKnown: number, livingArea: number, livingKnown: number },
 * }>}
 *
 * `deal` covers EVERY parcel in the transaction, not only the ones looked
 * up (Jason, 2026-12-18): its rolls (the looked-up ones first), addresses,
 * and land and building area summed over the parcels, with how many of
 * them carry each figure.
 
 */
export function salesHistoryFor(data, rolls) {
  const want = new Set((rolls || []).map((r) => normalizeRoll(r)).filter(Boolean));
  if (!want.size || !data?.sales?.length) return [];
  const byInst = new Map();
  for (const s of data.sales) {
    if (!want.has(s.roll)) continue;
    let e = byInst.get(s.instrument);
    if (!e) {
      const deal = data.groups?.get(s.instrument) || [s];
      const dealRolls = [...new Set(deal.map((d) => d.roll))];
      e = {
        instrument: s.instrument,
        saleDate: s.saleDate || null,
        salePrice: s.salePrice || 0,
        swornValue: s.swornValue || 0,
        rolls: [],
        addresses: [],
        unitLabel: s.unitLabel || null,
        dealParcels: dealRolls.length,
        dealRolls,
        useCode: s.useCode || null,
        landSf: 0,
        livingArea: s.livingArea || null,
        yearBuilt: s.yearBuilt || null,
        source: s.source || null,
        mlsNumber: s.mlsNumber || null,
        n1Id: s.n1Id || null,
        n1Instrument: s.n1Instrument || null,
        deal: dealTotals(deal, want),
      };
      byInst.set(s.instrument, e);
    }
    if (!e.rolls.includes(s.roll)) e.rolls.push(s.roll);
    const addr = addressOf(s);
    if (addr && !e.addresses.includes(addr)) e.addresses.push(addr);
    e.landSf += s.landSf || 0;
    if (!e.livingArea && s.livingArea) e.livingArea = s.livingArea;
  }
  return [...byInst.values()].sort((a, b) => {
    if (!a.saleDate && !b.saleDate) return 0;
    if (!a.saleDate) return 1;
    if (!b.saleDate) return -1;
    return a.saleDate < b.saleDate ? 1 : a.saleDate > b.saleDate ? -1 : 0;
  });
}

/** Earliest and latest sale date in the data, for "searched X → Y". */
export function saleDateSpan(data) {
  let min = null;
  let max = null;
  for (const s of data?.sales || []) {
    const d = s.saleDate;
    if (!d) continue;
    if (min == null || d < min) min = d;
    if (max == null || d > max) max = d;
  }
  return { min, max };
}
