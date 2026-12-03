// Unit tests for lib/clusterMap.js — the Addenda Pack's Neighbourhood
// Cluster map.
//
// Run: cd web && node test/clusterMap.test.js

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  buildClusterBaseMap, clustersAt, clusterColour, clusterTitleLabel, labelLines, labelVariants, labelPoint, textWidth, COMMUNITY_COLOURS, WASH, LABEL_SIZES,
} from '../src/lib/clusterMap.js';
import { locateOnMap, placeCallout, estimateTextWidth, pinBox } from '../src/lib/locationMap.js';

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
assert.equal((base.svg.match(new RegExp(`fill-opacity="${WASH}"`, 'g')) || []).length, fc.features.length - 1, 'others washed');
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

// Labels (Jason, 2026-12-03): one font size on the whole map, no label on
// another, none under the subject's pin - wherever the subject is.
assert.deepEqual(labelVariants('Transcona'), [['Transcona']]);
assert.deepEqual(labelVariants('Point Douglas North'), [['Point Douglas', 'North'], ['Point', 'Douglas', 'North']]);
assert.ok(textWidth('Downtown East', 9, true) > textWidth('Downtown East', 9));
assert.ok(textWidth('ill', 9) < textWidth('WMW', 9));
const hits = (a, b) => Math.min(a[2], b[2]) > Math.max(a[0], b[0]) && Math.min(a[3], b[3]) > Math.max(a[1], b[1]);
const SUBJECTS = [null, ...CASES.map(([pt]) => pt), { lng: -97.1384, lat: 49.9010 }, { lng: -97.125, lat: 49.915 }, { lng: -97.20, lat: 49.93 }];
for (const pt of SUBJECTS) {
  const m = buildClusterBaseMap(fc, { highlight: pt ? clustersAt(fc, [pt]) : [], subject: pt ? [pt] : [] });
  const at = pt ? `${pt.lng},${pt.lat}` : 'no subject';
  assert.ok(LABEL_SIZES.includes(m.labelSize), `${at}: size ${m.labelSize}`);
  const sizes = new Set([...m.svg.matchAll(/font-size="([\d.]+)"/g)].map((x) => x[1]));
  assert.deepEqual([...sizes], [String(m.labelSize)], `${at}: one font size`);
  for (let i = 0; i < m.obstacles.length; i++) {
    for (let j = i + 1; j < m.obstacles.length; j++) {
      assert.ok(!hits(m.obstacles[i], m.obstacles[j]), `${at}: ${fc.features[i].properties.cluster} on ${fc.features[j].properties.cluster}`);
    }
    if (pt) assert.ok(!hits(m.obstacles[i], pinBox(m.project(pt.lng, pt.lat))), `${at}: ${fc.features[i].properties.cluster} under the pin`);
  }
  // The SUBJECT arrow crosses no label (Jason, 2026-12-03).
  if (pt) {
    const p = m.project(pt.lng, pt.lat);
    const pl = placeCallout(p, estimateTextWidth('SUBJECT') + 16, { map: m });
    const [t] = pl.tails;
    for (let k = 1; k < 40; k++) {
      const q = [t[0] + ((p[0] - t[0]) * k) / 40, t[1] + ((p[1] - t[1]) * k) / 40];
      const on = m.obstacles.findIndex((o) => q[0] > o[0] && q[0] < o[2] && q[1] > o[1] && q[1] < o[3]);
      assert.equal(on, -1, `${at}: arrow crosses ${on >= 0 && fc.features[on].properties.cluster}`);
    }
  }
}

console.log('clusterMap: all tests passed');
