// Tests for lib/newCondos.js (the New Condo Apartments overlay) and its
// wiring. Synthetic addresses and rolls only.
// Run: cd web && node test/newCondos.test.js
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  buildingAddress, groupCondoBuildings, newCondoLines, NEW_CONDO_SINCE, MIN_UNITS,
} from '../src/lib/newCondos.js';

let passed = 0;
let failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log(`  ✓ ${name}`); }
  catch (err) { failed++; console.log(`  ✗ ${name}\n    ${err.message}`); }
}
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const mainJs = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
const mapJs = readFileSync(new URL('../src/map.js', import.meta.url), 'utf8');
const gitignore = readFileSync(new URL('../../.gitignore', import.meta.url), 'utf8');

const unit = (roll, addr, year, lat = 49.9, lon = -97.1, sf = 900) => ({
  roll_number: roll, full_address: addr, year_built: String(year),
  centroid_lat: String(lat), centroid_lon: String(lon), total_living_area: String(sf),
});

console.log('newCondos');

test('the unit prefix comes off; the civic number stays', () => {
  assert.equal(buildingAddress('201-1355 TEST BOULEVARD'), '1355 TEST BOULEVARD');
  assert.equal(buildingAddress('PH18-635 TEST AVENUE'), '635 TEST AVENUE');
  assert.equal(buildingAddress('  unit 4, 10  test  street '), '10 TEST STREET');
  assert.equal(buildingAddress('# 7 22 TEST ROAD'), '22 TEST ROAD');
  assert.equal(buildingAddress('1355 TEST BOULEVARD'), '1355 TEST BOULEVARD');
  assert.equal(buildingAddress('0 TEST ROAD'), '', 'placeholder addresses never group');
  assert.equal(buildingAddress(''), '');
});

test('units group into one building at their mean centroid', () => {
  const rows = [
    unit('90000000001', '101-1 TEST STREET', 2020, 49.9, -97.1, 800),
    unit('90000000002', '102-1 TEST STREET', 2020, 49.9, -97.1, 1000),
    unit('90000000003', '103-1 TEST STREET', 2021, 49.9, -97.1, 1200),
    unit('90000000004', '201-9 TEST AVENUE', 2017, 49.8, -97.2),
    unit('90000000005', '202-9 TEST AVENUE', 2017, 49.8, -97.2),
  ];
  const fs = groupCondoBuildings(rows);
  assert.equal(fs.length, 1, `buildings under ${MIN_UNITS} units are dropped`);
  const p = fs[0].properties;
  assert.deepEqual(fs[0].geometry.coordinates, [-97.1, 49.9]);
  assert.equal(p.address, '1 TEST STREET');
  assert.equal(p.units, 3);
  assert.equal(p.year, 2020, 'the year most units carry');
  assert.equal(p.year_min, 2020);
  assert.equal(p.year_max, 2021);
  assert.equal(p.median_sf, 1000);
});

test('old, undated, unplaced and repeated units are left out', () => {
  const rows = [
    unit('90000000011', '1-5 TEST LANE', NEW_CONDO_SINCE - 1),
    unit('90000000012', '2-5 TEST LANE', NEW_CONDO_SINCE),
    unit('90000000013', '3-5 TEST LANE', NEW_CONDO_SINCE),
    unit('90000000013', '3-5 TEST LANE', NEW_CONDO_SINCE),
    { ...unit('90000000014', '4-5 TEST LANE', NEW_CONDO_SINCE), year_built: '' },
    { ...unit('90000000015', '5-5 TEST LANE', NEW_CONDO_SINCE), centroid_lat: '' },
  ];
  assert.equal(groupCondoBuildings(rows).length, 0, 'only two good units remain');
  assert.equal(groupCondoBuildings(rows, { minUnits: 2 })[0].properties.units, 2);
});

test('output is sorted by year then address (stable builds)', () => {
  const rows = [];
  for (const [a, y] of [['B', 2022], ['A', 2022], ['C', 2018]]) {
    for (let i = 1; i <= 3; i++) rows.push(unit(`9${a.charCodeAt(0)}${i}`, `${i}-1 ${a} STREET`, y));
  }
  assert.deepEqual(groupCondoBuildings(rows).map((f) => f.properties.address), ['1 C STREET', '1 A STREET', '1 B STREET']);
});

test('popup lines say the year span only when units differ', () => {
  assert.deepEqual(newCondoLines({ year: 2020, year_min: 2020, year_max: 2020, units: 40, median_sf: 950 }),
    [['Built', '2020'], ['Condo units', '40'], ['Median unit', '950 sf']]);
  assert.equal(newCondoLines({ year: 2020, year_min: 2019, year_max: 2021, units: 5 })[0][1], '2020 (units dated 2019–2021)');
});

console.log('newCondos wiring');

test('toggle, layers, legend and data file are wired', () => {
  assert.match(html, /<button id="new-condos-toggle"[^>]*data-layer-set="planning"/);
  assert.ok(html.includes('id="new-condos-legend"'));
  assert.ok(mainJs.includes("fetch('/new-condos.geojson'"));
  assert.ok(/export function setNewCondosData\(/.test(mapJs));
  assert.ok(/export function setNewCondosVisible\(/.test(mapJs));
  assert.ok(gitignore.includes('!web/public/new-condos.geojson'), 'the data file is not ignored');
});

console.log(failed ? `\n${failed} failed` : `\n${passed} passed`);
process.exit(failed ? 1 : 0);
