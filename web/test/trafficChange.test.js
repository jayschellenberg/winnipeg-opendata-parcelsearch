// lib/trafficChange.js — the cautious increase / decline / stable call.
// Run: cd web && node test/trafficChange.test.js
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  classifyChange, samplePoints, buildTrafficChange, changeLegendRows, changePopupParts, roughPct,
} from '../src/lib/trafficChange.js';
import { TRAFFIC_FLOW_YEARS, toTrafficFeatures, cleanTrafficSource, sourceYear } from '../src/lib/trafficFlowMap.js';

const rows = (o) => Object.entries(o).map(([y, v]) => ({ year: Number(y), volume: v, exact: true }));
const key = (o) => classifyChange(rows(o)).key;

// clear, consistent moves are called
assert.equal(key({ 2008: 20000, 2009: 20000, 2012: 21000, 2023: 27000, 2024: 28000 }), 'up');
assert.equal(key({ 2008: 20000, 2009: 20000, 2012: 19000, 2023: 14000, 2024: 13500 }), 'down');
// small moves are stable, either way
assert.equal(key({ 2008: 20000, 2009: 20000, 2023: 23000, 2024: 23500 }), 'stable');
assert.equal(key({ 2008: 20000, 2009: 20000, 2023: 17000, 2024: 16500 }), 'stable');
// a big percentage of a quiet street is stable
assert.equal(key({ 2008: 3000, 2009: 3000, 2023: 4000, 2024: 4200 }), 'stable');
// one odd year is not a trend
assert.equal(key({ 2008: 20000, 2009: 20000, 2023: 19000, 2024: 34000 }), 'stable');
assert.equal(key({ 2008: 20000, 2012: 30000, 2023: 31000, 2024: 29500 }), 'stable');
// 2022 is ignored
assert.equal(key({ 2008: 20000, 2009: 20000, 2022: 5000, 2023: 20000, 2024: 20000 }), 'stable');
// thin or estimated records are not called stable
assert.equal(key({ 2008: 20000, 2024: 30000 }), 'none');
assert.equal(key({ 2023: 20000, 2024: 30000 }), 'none');
assert.equal(classifyChange(rows({ 2008: 20000, 2023: 30000, 2024: 30000 }).map((r) => ({ ...r, exact: r.year !== 2008 }))).key, 'none');
assert.equal(classifyChange([]).key, 'none');

assert.equal(roughPct(33.4), '+35%');
assert.equal(roughPct(-21.9), '-20%');
assert.deepEqual(samplePoints({ type: 'LineString', coordinates: [[0, 0], [0, 4]] }), [[0, 1], [0, 2], [0, 3]]);
assert.deepEqual(samplePoints(null), []);

assert.equal(cleanTrafficSource('change'), 'change');
assert.equal(sourceYear('change'), null);

// the City's own maps
const byYear = Object.fromEntries(TRAFFIC_FLOW_YEARS.map((y) => [y, toTrafficFeatures(
  JSON.parse(fs.readFileSync(new URL(`../public/traffic-flow-${y}.geojson`, import.meta.url), 'utf8')))]));
const fc = buildTrafficChange(byYear);
assert.equal(fc.features.length, byYear[2024].features.length);
const n = Object.fromEntries(changeLegendRows(fc).map((r) => [r.key, r.count]));
console.log('  counts', n);
assert.ok(n.stable > n.up + n.down, 'stable is the common answer');
assert.ok(n.up > 0 && n.down > 0);
for (const f of fc.features) {
  const called = ['up', 'down'].includes(f.properties.change_key);
  assert.equal(f.properties.volume_label !== '', called);
  assert.ok(changePopupParts(f.properties).heading);
}
const { 2009: _gone, ...missing } = byYear;
assert.throws(() => buildTrafficChange(missing), /2009/);

console.log('trafficChange.test.js: all assertions passed');
