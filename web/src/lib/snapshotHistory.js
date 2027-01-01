// One roll's assessed value at each wpg-parcel-history snapshot, for the
// preliminary report and the parcel card's history strip. The snapshots are
// one file per neighbourhood, so the roll's neighbourhood has to be known;
// search results do not carry it, and the card asks the City for it.

import { HISTORICAL_PIN, fetchHistoricalIndex, fetchSoda } from '../soda.js';
import { neighbourhoodSlug } from './snapshotValues.js';

const ASSESS_ROWS_URL = 'https://data.winnipeg.ca/resource/d4mq-wa44.json';

/** One roll's record out of a details file (r/build_snapshot_details.R), or null. */
export function detailsForRoll(file, roll) {
  const row = file?.rolls?.[roll];
  if (!row) return null;
  const rec = Object.fromEntries((file.fields || []).map((k, i) => [k, row[i] ?? null]));
  return {
    ...rec,
    assessment_year: file.assessment_year ?? null,
    valuation_date: file.valuation_date ?? null,
    proposed_year: file.proposed_year ?? null,
    proposed_date: file.proposed_date ?? null,
    absent: file.absent || [],
  };
}

async function fetchDetails(snap, slug, roll) {
  try {
    const res = await fetch(`${HISTORICAL_PIN}/details/${snap}/${slug}.json`);
    return res.ok ? detailsForRoll(await res.json(), roll) : null;
  } catch { return null; }
}

/**
 * { snapshotDate: properties } for the roll; {} when nothing is found. Each
 * record also carries `details` (roll year, valuation date, value by class,
 * building facts), or null where that file could not be read.
 */
export async function fetchRollSnapshots(roll, neighbourhood) {
  if (!roll || !neighbourhood) return {};
  const index = await fetchHistoricalIndex();
  const snaps = Object.entries(index?.snapshots || {})
    .filter(([, s]) => s?.layers?.parcels)
    .map(([id]) => id);
  const slug = neighbourhoodSlug(neighbourhood);
  const found = {};
  await Promise.all(snaps.map(async (snap) => {
    try {
      const details = fetchDetails(snap, slug, roll);
      const res = await fetch(`${HISTORICAL_PIN}/${snap}/parcels/${slug}.json`);
      if (!res.ok) return;
      const fc = await res.json();
      const f = (fc.features || []).find((x) => x.properties?.roll_number === roll);
      if (f) found[snap] = { ...f.properties, details: await details };
    } catch { /* a missing snapshot just leaves a gap */ }
  }));
  return found;
}

/** The roll's neighbourhood_area from the live assessment record, or ''. */
export async function fetchRollNeighbourhood(roll) {
  if (!roll) return '';
  const rows = await fetchSoda(`${ASSESS_ROWS_URL}?${new URLSearchParams({ roll_number: roll, $select: 'neighbourhood_area' })}`);
  return String(rows?.[0]?.neighbourhood_area ?? '').trim();
}
