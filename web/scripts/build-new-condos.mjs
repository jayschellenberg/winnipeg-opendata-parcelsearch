#!/usr/bin/env node
/*
 * build-new-condos.mjs
 * ---------------------------------------------------------------
 * Builds web/public/new-condos.geojson: condominium developments whose
 * units the assessor dates to 2016 or later, one point per condo parcel,
 * split into condo apartments and row-house condos (townhouses). The
 * "New Condos" overlay draws it (lib/newCondos.js groups).
 *
 * Source: Assessment Parcels d4mq-wa44, unit rolls with property use CNAPT
 * (condo apartment) or CNRES (condo residential: row-house / bare-land)
 * and year_built >= 2016. Every unit of a development sits on the condo
 * corporation's shared parcel (`gisid`), so units group exactly by parcel.
 *
 * Public City open data only. Cadence: quarterly, with the other assets.
 * npm:     npm run refresh:new-condos
 * --------------------------------------------------------------- */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeStable } from './stableWrite.mjs';
import { groupCondoDevelopments, NEW_CONDO_SINCE, MIN_UNITS } from '../src/lib/newCondos.js';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(SCRIPT_DIR, '..', 'public', 'new-condos.geojson');
const ASSESS = 'https://data.winnipeg.ca/resource/d4mq-wa44.json';
const PAGE = 5000;

const log = (...a) => console.log('[new-condos]', ...a);

async function getJson(url, tries = 6) {
  for (let i = 1; ; i++) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (err) {
      if (i >= tries) throw new Error(`${url}: ${err.message}`, { cause: err });
      await new Promise((r) => setTimeout(r, 1000 * 2 ** i));
    }
  }
}

async function main() {
  const where = `(starts_with(property_use_code,'CNAPT') OR starts_with(property_use_code,'CNRES')) AND year_built >= ${NEW_CONDO_SINCE}`;
  const select = 'roll_number,full_address,property_use_code,gisid,year_built,centroid_lat,centroid_lon,total_living_area';
  const q = (extra) => `${ASSESS}?$where=${encodeURIComponent(where)}${extra}`;
  const want = Number((await getJson(q('&$select=count(*)')))[0]?.count || 0);
  const rows = [];
  // Ordered paging: unordered SODA pages drop and repeat rows.
  for (let off = 0; off < want; off += PAGE) {
    rows.push(...await getJson(q(`&$select=${select}&$order=roll_number&$limit=${PAGE}&$offset=${off}`)));
  }
  if (rows.length !== want) throw new Error(`read ${rows.length} of ${want} unit rolls`);
  if (want < 2000) throw new Error(`only ${want} unit rolls — refusing to build`);
  const features = groupCondoDevelopments(rows);
  const today = new Date().toISOString().slice(0, 10);
  const tally = (kind) => {
    const fs = features.filter((f) => f.properties.kind === kind);
    return { developments: fs.length, units: fs.reduce((s, f) => s + f.properties.units, 0) };
  };
  const apartment = tally('apartment');
  const townhouse = tally('townhouse');
  await writeStable(OUT, {
    type: 'FeatureCollection',
    _meta: {
      generated_at: today,
      source: ASSESS,
      since: NEW_CONDO_SINCE,
      min_units: MIN_UNITS,
      unit_rolls: want,
      apartment,
      townhouse,
      note: 'CNAPT (apartment) and CNRES (row-house) condo unit rolls with year_built >= since, grouped by condo parcel (gisid).',
    },
    features,
  });
  log(`${want} unit rolls → apartments ${apartment.developments} (${apartment.units} units), `
    + `townhouses ${townhouse.developments} (${townhouse.units} units) → ${path.relative(process.cwd(), OUT)}`);
}

main().catch((err) => { console.error('[new-condos] FAILED:', err.message); process.exit(1); });
