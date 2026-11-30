// Unit tests for lib/clusterMap.js — the Addenda Pack's Neighbourhood
// Cluster map.
//
// Run: cd web && node test/clusterMap.test.js

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  buildClusterBaseMap, clustersAt, clusterColour, clusterTitleLabel, labelLines, labelPoint, COMMUNITY_COLOURS,
} from '../src/lib/clusterMap.js';
import { locateOnMap, placeCallout, estimateTextWidth } from '../src/lib/locationMap.js';

const dir = path.dirname(fileURLToPath(import.meta.url));
const fc = JSON.parse(readFileSync(path.join(dir, '../public/wpg-neighbourhood-clusters.geojson'), 'utf8'));

// Every cluster gets a community-area colour, never the fallback.
for (const f of fc.features) {
  const name = f.properties.cluster;
  assert.ok(COMMUNITY_COLOURS.some(([p]) => name.startsWith(p)), `no colour for ${name}`);
}
assert.equal(clusterColour('Nowhere'), '#dddddd');

// Known points land in the right cluster.
const CASES = [
  [{ lng: -97.1384, lat: 49.8951 }, 'Downtown'],          // Portage & Main area
  [{ lng: -96.9800, lat: 49.8950 }, 'Transcona'],
  [{ lng: -97.1050, lat: 49.8180 }, 'St. Vital'],
];
for (const [pt, prefix] of CASES) {
  const hit = clustersAt(fc, [pt]);
  assert.equal(hit.length, 1, `one cluster at ${pt.lng},${pt.lat}`);
  assert.ok(hit[0].startsWith(prefix), `${pt.lng},${pt.lat}: got ${hit[0]}, want ${prefix}…`);
}
assert.deepEqual(clustersAt(fc, [{ lng: -90, lat: 40 }]), []);
// Two points in one cluster report it once.
assert.equal(clustersAt(fc, [CASES[1][0], { lng: -96.981, lat: 49.896 }]).length, 1);

assert.equal(clusterTitleLabel(['St. Vital North']), 'St. Vital North Neighbourhood Cluster');
assert.equal(clusterTitleLabel(['A', 'B']), 'A and B Neighbourhood Clusters');
assert.equal(clusterTitleLabel([]), 'Winnipeg Neighbourhood Clusters');
assert.deepEqual(labelLines('Transcona'), ['Transcona']);
assert.deepEqual(labelLines('St. James-Assiniboia West'), ['St. James-Assiniboia', 'West']);

// The label point is inside a concave shape, not at its bbox middle.
const L = [[[0, 0], [10, 0], [10, 2], [2, 2], [2, 10], [0, 10], [0, 0]]];
const [lx, ly] = labelPoint(L);
assert.ok((lx <= 2 && ly <= 10) || (ly <= 2 && lx <= 10), `L label at ${lx},${ly}`);

// The base map: page-shaped, highlight outlined, others washed.
const sv = clustersAt(fc, [CASES[2][0]]);
const base = buildClusterBaseMap(fc, { highlight: sv });
assert.equal(base.width, 500);
assert.ok(base.height > 300 && base.height < 700, `height ${base.height}`);
assert.equal(base.label, `${sv[0]} Neighbourhood Cluster`);
assert.equal((base.svg.match(/stroke="#8c1c22"/g) || []).length, 1, 'one outline');
assert.equal((base.svg.match(/fill-opacity="0.4"/g) || []).length, fc.features.length - 1, 'others washed');
assert.equal((base.svg.match(/<text /g) || []).length, fc.features.length, 'one label each');
assert.equal(base.obstacles.length, fc.features.length);
assert.ok(base.svgUrl.startsWith('data:image/svg+xml'));
// No highlight: nothing washed.
assert.ok(!buildClusterBaseMap(fc).svg.includes('fill-opacity'));

// It works as a locationMap.js base map: the subject is on the page and a
// callout fits.
const where = locateOnMap(base, CASES[2][0].lng, CASES[2][0].lat);
assert.ok(where && !where.inset, 'subject on the cluster page');
const placed = placeCallout(where.main, estimateTextWidth('SUBJECT') + 16, { map: base });
assert.ok(placed, 'callout placed');

console.log('clusterMap: all tests passed');
