// Tests for lib/newCondos.js (the New Condos overlay: apartments and
// row-house condos) and its wiring. Synthetic addresses and rolls only.
// Run: cd web && node test/newCondos.test.js
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  buildingAddress, condoKind, developmentLabel, groupCondoDevelopments, newCondoLines, newCondoNote,
  NEW_CONDO_SINCE, MIN_UNITS, condoSinceYear, filterCondosByYears,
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

const APT = 'CNAPT - CONDO APARTMENT';
const ROW = 'CNRES - CONDO RESIDENTIAL';
const unit = (roll, addr, year, { code = APT, gisid = '1', lat = 49.9, lon = -97.1, sf = 900 } = {}) => ({
  roll_number: roll, full_address: addr, property_use_code: code, gisid, year_built: String(year),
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

test('the kind is the assessor\'s use code', () => {
  assert.equal(condoKind(APT), 'apartment');
  assert.equal(condoKind(ROW), 'townhouse');
  assert.equal(condoKind('CNCMP - CONDO COMMERCIAL'), '');
  assert.equal(condoKind(''), '');
});

test('development label: shared address, number range, or street count', () => {
  assert.equal(developmentLabel(['99 TEST STREET', '99 TEST STREET']), '99 TEST STREET');
  assert.equal(developmentLabel(['117 TEST CRESCENT', '101 TEST CRESCENT', '105 TEST CRESCENT']), '101–117 TEST CRESCENT');
  assert.equal(developmentLabel(['1 A STREET', '3 A STREET', '2 B STREET']), 'A STREET and 1 other street');
  assert.equal(developmentLabel(['', '']), '');
});

test('units group by condo parcel, one development per parcel and kind', () => {
  const rows = [
    unit('90000000001', '101-1 TEST STREET', 2020, { gisid: 'P1', sf: 800 }),
    unit('90000000002', '102-1 TEST STREET', 2020, { gisid: 'P1', sf: 1000 }),
    unit('90000000003', '201-1 TEST STREET', 2021, { gisid: 'P1', sf: 1200 }),
    // Same civic address, another building on its own parcel.
    unit('90000000004', '101-1 TEST STREET', 2022, { gisid: 'P2', lat: 49.8, lon: -97.2 }),
    unit('90000000005', '102-1 TEST STREET', 2022, { gisid: 'P2', lat: 49.8, lon: -97.2 }),
    unit('90000000006', '103-1 TEST STREET', 2022, { gisid: 'P2', lat: 49.8, lon: -97.2 }),
    // Row-house condos: each with its own civic address, one shared parcel.
    unit('90000000011', '101 TEST CRESCENT', 2019, { code: ROW, gisid: 'P3' }),
    unit('90000000012', '103 TEST CRESCENT', 2019, { code: ROW, gisid: 'P3' }),
    unit('90000000013', '105 TEST CRESCENT', 2019, { code: ROW, gisid: 'P3' }),
  ];
  const fs = groupCondoDevelopments(rows);
  assert.equal(fs.length, 3);
  const [row, a1, a2] = fs;
  assert.equal(row.properties.kind, 'townhouse');
  assert.equal(row.properties.address, '101–105 TEST CRESCENT');
  assert.equal(row.properties.low_numbers, undefined, 'only apartments carry the numbering note');
  assert.equal(a1.properties.kind, 'apartment');
  assert.equal(a1.properties.address, '1 TEST STREET');
  assert.equal(a1.properties.units, 3);
  assert.equal(a1.properties.year, 2020, 'the year most units carry');
  assert.equal(a1.properties.year_max, 2021);
  assert.equal(a1.properties.median_sf, 1000);
  assert.deepEqual(a1.geometry.coordinates, [-97.1, 49.9]);
  assert.equal(a2.properties.year, 2022, 'the second building at the same address is its own point');
  assert.deepEqual(a2.geometry.coordinates, [-97.2, 49.8]);
});

test('apartments numbered 1, 2, 3 are flagged, not relabelled', () => {
  const rows = [1, 2, 3, 4].map((n) => unit(`9000000002${n}`, `${n}-50 TEST AVENUE`, 2018, { gisid: 'P4' }));
  const [f] = groupCondoDevelopments(rows);
  assert.equal(f.properties.kind, 'apartment');
  assert.equal(f.properties.low_numbers, 1);
  assert.match(newCondoNote(f.properties), /stacked townhouses/);
  assert.equal(newCondoNote({ kind: 'apartment' }), '');
});

test('old, undated, unplaced, other-code and repeated units are left out', () => {
  const rows = [
    unit('90000000031', '1-5 TEST LANE', NEW_CONDO_SINCE - 1, { gisid: 'P5' }),
    unit('90000000032', '2-5 TEST LANE', NEW_CONDO_SINCE, { gisid: 'P5' }),
    unit('90000000033', '3-5 TEST LANE', NEW_CONDO_SINCE, { gisid: 'P5' }),
    unit('90000000033', '3-5 TEST LANE', NEW_CONDO_SINCE, { gisid: 'P5' }),
    { ...unit('90000000034', '4-5 TEST LANE', NEW_CONDO_SINCE, { gisid: 'P5' }), year_built: '' },
    { ...unit('90000000035', '5-5 TEST LANE', NEW_CONDO_SINCE, { gisid: 'P5' }), centroid_lat: '' },
    unit('90000000036', '6-5 TEST LANE', NEW_CONDO_SINCE, { gisid: 'P5', code: 'CNCMP - CONDO COMMERCIAL' }),
  ];
  assert.equal(groupCondoDevelopments(rows).length, 0, `two good units, under ${MIN_UNITS}`);
  assert.equal(groupCondoDevelopments(rows, { minUnits: 2 })[0].properties.units, 2);
});

test('a unit with no parcel id falls back to its building address', () => {
  const rows = [1, 2, 3].map((n) => unit(`9000000004${n}`, `${n}01-7 TEST WAY`, 2017, { gisid: '' }));
  assert.equal(groupCondoDevelopments(rows)[0].properties.units, 3);
});

test('popup lines name the type and say the year span only when units differ', () => {
  assert.deepEqual(newCondoLines({ kind: 'townhouse', year: 2020, year_min: 2020, year_max: 2020, units: 40, median_sf: 950 }),
    [['Type', 'Row-house condos (townhouses)'], ['Built', '2020'], ['Units', '40'], ['Median unit', '950 sf']]);
  assert.equal(newCondoLines({ kind: 'apartment', year: 2020, year_min: 2019, year_max: 2021, units: 5 })[1][1], '2020 (units dated 2019–2021)');
});

test('Within years cuts by the newest units, all keeps everything', () => {
  const today = new Date(2026, 11, 3);
  assert.equal(condoSinceYear('3', today), 2023);
  assert.equal(condoSinceYear('all', today), null);
  const f = (year, year_max) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [0, 0] }, properties: { year, year_max } });
  const fc = { type: 'FeatureCollection', features: [f(2018, 2018), f(2021, 2024), f(2025, 2025)] };
  assert.equal(filterCondosByYears(fc, '3', today).features.length, 2, 'phased project with 2024 units stays');
  assert.equal(filterCondosByYears(fc, '1', today).features.length, 1);
  assert.equal(filterCondosByYears(fc, 'all', today).features.length, 3);
});

console.log('newCondos wiring');

test('toggle, kind filter, layers, legend and data file are wired', () => {
  assert.match(html, /<button id="new-condos-toggle"[^>]*data-layer-set="planning"/);
  assert.ok(html.includes('id="new-condos-kind"'));
  assert.ok(html.includes('id="new-condos-legend"'));
  assert.ok(mainJs.includes("fetch('/new-condos.geojson'"));
  assert.ok(/export function setNewCondosData\(/.test(mapJs));
  assert.ok(/export function setNewCondosVisible\(/.test(mapJs));
  assert.ok(/export function setNewCondosKind\(/.test(mapJs));
  assert.ok(gitignore.includes('!web/public/new-condos.geojson'), 'the data file is not ignored');
});

console.log(failed ? `\n${failed} failed` : `\n${passed} passed`);
process.exit(failed ? 1 : 0);
