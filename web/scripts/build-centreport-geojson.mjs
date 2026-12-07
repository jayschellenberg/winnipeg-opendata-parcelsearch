#!/usr/bin/env node
/*
 * build-centreport-geojson.mjs
 * ---------------------------------------------------------------
 * Writes web/public/centreport-winnipeg.geojson: the City of Winnipeg
 * part of CentrePort Canada, for the Planning > CentrePort overlay
 * (Jason, 2026-12-07). The Manitoba app draws the Rosser part, the
 * Inland Port Special Planning Area (M.R. 48/2016), from the provincial
 * zoning layer; Winnipeg's part is zoned under the Winnipeg Zoning By-law
 * and has no special planning area, so no zoning or open-data layer
 * carries its outline.
 *
 * SOURCE. CentrePort Canada's own interactive map
 * (centreportcanada.ca/interactive-map/) embeds each region as inline
 * Google Maps paths: `RelishRegionMapVars[<id>] = [[{lat, lng}, ...]]`,
 * with the region's name in a `data-region="<id>"` legend row. The region
 * named "City of Winnipeg" is the outline used here. It was drawn by hand
 * on Google Maps for a marketing map (36 vertices), so it is an outline,
 * not a legal boundary: it follows roads and the city limit only roughly.
 * Checked 2026-12-07: no CentrePort dataset on Winnipeg Open Data, the
 * Manitoba geoportal or ArcGIS Online.
 *
 * BOTH HALVES IN BOTH APPS (Jason, 2026-12-07). Each app draws the other
 * app's half too. This script also
 *   - copies the Rosser half, the Manitoba app's
 *     web/public/special-planning-areas.geojson (Inland Port SPA, built by
 *     its r/build_special_planning_areas.R), here as
 *     centreport-rosser-spa.geojson, and
 *   - writes the Winnipeg outline into the Manitoba app's web/public too.
 * The Manitoba repo is found as a sibling under the ClaudeCode tree
 * (MBOpenData/mb-parcelsearch), relative to this script, so no drive letter
 * is hard-coded. If it is not there, both steps are skipped with a note.
 * Commit both repos after a run that changed anything.
 *
 * REFRESH. Not scheduled: the outline changes only if CentrePort redraws
 * it, and the Rosser half only if the province re-cuts the SPA. Writes go through stableWrite, so an unchanged outline leaves the
 * file and git untouched. A region that is missing, or lands outside
 * Winnipeg, throws and writes nothing.
 *
 *   Manually:  cd web && npm run refresh:centreport
 * --------------------------------------------------------------- */

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeStable } from './stableWrite.mjs';

const PAGE_URL = 'https://centreportcanada.ca/interactive-map/';
const REGION_NAME = 'City of Winnipeg';
const OUT_FILE = 'centreport-winnipeg.geojson';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(SCRIPT_DIR, '..', 'public');
// ParcelSearch/web/scripts -> ClaudeCode/MBOpenData/mb-parcelsearch/web/public
const MB_PUBLIC_DIR = path.join(SCRIPT_DIR, '..', '..', '..', '..', 'MBOpenData', 'mb-parcelsearch', 'web', 'public');
const ROSSER_IN = 'special-planning-areas.geojson';
const ROSSER_OUT = 'centreport-rosser-spa.geojson';

// Every vertex must land in greater Winnipeg's northwest quadrant or the
// page has changed shape under us.
const SANE = { minLon: -97.45, maxLon: -97.1, minLat: 49.8, maxLat: 50.05 };

const decodeEntities = (s) => s
  .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'")
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>');

/** {id: name} for every legend row on the page. */
export function regionNames(html) {
  const out = {};
  const re = /data-region="(\d+)"[^>]*>\s*<div class="text">([^<]*)</g;
  for (const m of html.matchAll(re)) out[m[1]] = decodeEntities(m[2]).replace(/\s+/g, ' ').trim();
  return out;
}

/** {id: [[{lat, lng}, ...], ...]} for every region on the page. */
export function regionPaths(html) {
  const out = {};
  const re = /RelishRegionMapVars\[(\d+)\]\s*=\s*(\[\[.*?\]\]);/g;
  for (const m of html.matchAll(re)) out[m[1]] = JSON.parse(m[2]);
  return out;
}

/** One region's paths as a GeoJSON Polygon / MultiPolygon geometry. */
export function pathsToGeometry(paths) {
  const rings = paths.map((ring) => {
    const pts = ring.map((p) => [Number(p.lng.toFixed(6)), Number(p.lat.toFixed(6))]);
    const [f, l] = [pts[0], pts[pts.length - 1]];
    if (f[0] !== l[0] || f[1] !== l[1]) pts.push([...f]);
    return pts;
  });
  return rings.length === 1
    ? { type: 'Polygon', coordinates: [rings[0]] }
    : { type: 'MultiPolygon', coordinates: rings.map((r) => [r]) };
}

async function main() {
  const res = await fetch(PAGE_URL, { headers: { 'User-Agent': 'Mozilla/5.0 (parcel-search build script)' } });
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${PAGE_URL}`);
  const html = await res.text();
  const names = regionNames(html);
  const paths = regionPaths(html);
  const id = Object.keys(names).find((k) => names[k] === REGION_NAME);
  if (!id || !paths[id]) {
    throw new Error(`No "${REGION_NAME}" region on ${PAGE_URL} (regions: ${Object.values(names).join(', ')})`);
  }
  const geometry = pathsToGeometry(paths[id]);
  const flat = geometry.type === 'Polygon' ? geometry.coordinates.flat() : geometry.coordinates.flat(2);
  for (const [lon, lat] of flat) {
    if (lon < SANE.minLon || lon > SANE.maxLon || lat < SANE.minLat || lat > SANE.maxLat) {
      throw new Error(`Vertex ${lon},${lat} is outside Winnipeg; not writing ${OUT_FILE}`);
    }
  }
  const fc = {
    type: 'FeatureCollection',
    features: [{
      type: 'Feature',
      properties: {
        name: 'CentrePort Canada — City of Winnipeg',
        source: 'CentrePort Canada interactive map (centreportcanada.ca/interactive-map/), region "City of Winnipeg"',
      },
      geometry,
    }],
  };
  const out = path.join(PUBLIC_DIR, OUT_FILE);
  const { reason } = await writeStable(out, fc);
  console.log(`${OUT_FILE}: ${flat.length} vertices (${reason})`);

  if (!existsSync(MB_PUBLIC_DIR)) {
    console.log(`Manitoba app not found at ${MB_PUBLIC_DIR}; skipped the Rosser copy and the Manitoba copy of ${OUT_FILE}`);
    return;
  }
  const mb = await writeStable(path.join(MB_PUBLIC_DIR, OUT_FILE), fc);
  console.log(`Manitoba app ${OUT_FILE}: ${mb.reason}`);
  const rosser = JSON.parse(readFileSync(path.join(MB_PUBLIC_DIR, ROSSER_IN), 'utf8'));
  if (!rosser?.features?.length) throw new Error(`${ROSSER_IN} in the Manitoba app has no features`);
  const r = await writeStable(path.join(PUBLIC_DIR, ROSSER_OUT), rosser);
  console.log(`${ROSSER_OUT}: ${rosser.features.length} feature(s) from the Manitoba app (${r.reason})`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => { console.error(err.message || err); process.exit(1); });
}
