// One roll's assessed value at each wpg-parcel-history snapshot, for the
// preliminary report and the parcel card's history strip. The snapshots are
// one file per neighbourhood, so the roll's neighbourhood has to be known;
// search results do not carry it, and the card asks the City for it.

import { HISTORICAL_PIN, fetchHistoricalIndex, fetchSoda } from '../soda.js';
import { neighbourhoodSlug } from './snapshotValues.js';

const ASSESS_ROWS_URL = 'https://data.winnipeg.ca/resource/d4mq-wa44.json';

/** { snapshotDate: properties } for the roll; {} when nothing is found. */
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
      const res = await fetch(`${HISTORICAL_PIN}/${snap}/parcels/${slug}.json`);
      if (!res.ok) return;
      const fc = await res.json();
      const f = (fc.features || []).find((x) => x.properties?.roll_number === roll);
      if (f) found[snap] = f.properties;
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
