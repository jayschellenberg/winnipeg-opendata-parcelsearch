#!/usr/bin/env node
/*
 * build-new-condos.mjs
 * ---------------------------------------------------------------
 * Builds web/public/new-condos.geojson: condominium apartment buildings
 * whose units the assessor dates to 2016 or later, one point per building.
 * The "New Condo Apartments" overlay draws it (lib/newCondos.js groups).
 *
 * Source: Assessment Parcels d4mq-wa44, rolls with property use CNAPT
 * (condo apartment unit) and year_built >= 2016. Each unit roll carries its
 * building's civic address behind a unit prefix and the building's centroid,
 * so units group into buildings exactly. Row-house condos (CNRES) are not
 * included: see lib/newCondos.js.
 *
 * Public City open data only. Cadence: quarterly, with the other assets.
 * npm:     npm run refresh:new-condos
 * --------------------------------------------------------------- */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeStable } from './stableWrite.mjs';
import { groupCondoBuildings, NEW_CONDO_SINCE, MIN_UNITS } from '../src/lib/newCondos.js';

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
  const where = `starts_with(property_use_code,'CNAPT') AND year_built >= ${NEW_CONDO_SINCE}`;
  const select = 'roll_number,full_address,year_built,centroid_lat,centroid_lon,total_living_area';
  const q = (extra) => `${ASSESS}?$where=${encodeURIComponent(where)}${extra}`;
  const want = Number((await getJson(q('&$select=count(*)')))[0]?.count || 0);
  const rows = [];
  // Ordered paging: unordered SODA pages drop and repeat rows.
  for (let off = 0; off < want; off += PAGE) {
    rows.push(...await getJson(q(`&$select=${select}&$order=roll_number&$limit=${PAGE}&$offset=${off}`)));
  }
  if (rows.length !== want) throw new Error(`read ${rows.length} of ${want} unit rolls`);
  if (want < 1000) throw new Error(`only ${want} unit rolls — refusing to build`);
  const features = groupCondoBuildings(rows);
  const today = new Date().toISOString().slice(0, 10);
  const units = features.reduce((s, f) => s + f.properties.units, 0);
  await writeStable(OUT, {
    type: 'FeatureCollection',
    _meta: {
      generated_at: today,
      source: ASSESS,
      since: NEW_CONDO_SINCE,
      min_units: MIN_UNITS,
      unit_rolls: want,
      unit_rolls_grouped: units,
      note: 'CNAPT unit rolls with year_built >= since, grouped by building civic address. Row-house condos (CNRES) not included.',
    },
    features,
  });
  log(`${want} unit rolls → ${features.length} buildings (${units} units) → ${path.relative(process.cwd(), OUT)}`);
}

main().catch((err) => { console.error('[new-condos] FAILED:', err.message); process.exit(1); });
