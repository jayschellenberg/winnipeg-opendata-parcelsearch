// Unit tests for src/lib/asOfSearch.js: Property Search under an as-of date.
//
// Run: cd web && node test/asOfSearch.test.js

import assert from 'node:assert/strict';
import { buildHistoricalSearchIndex } from '../src/lib/historicalSearch.js';
import {
  indexOfRoll, pointOfRoll, rollsNotInSnapshot, snapshotOnlyHits, indexShardsByRoll,
  applySnapshotRecord, snapshotOnlyFeature, snapshotOnlyNote, createdSinceNote,
} from '../src/lib/asOfSearch.js';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log(`  ✓ ${name}`); }
  catch (err) { failed++; console.log(`  ✗ ${name}\n    ${err.message}`); }
}

const index = buildHistoricalSearchIndex({
  snapshot: '2024-12-12',
  rolls: ['01000000100', '01000000200', '01000000300', '02000000100', '02000000200'],
  addresses: ['332 TENTH STREET', '338 TENTH STREET', '5 EAST GATE', '55 EAST GATE', null],
  lon: [-97.1, -97.2, -97.3, -97.4, -97.5],
  lat: [49.1, 49.2, 49.3, 49.4, 49.5],
});

const sq = (x, y, s) => ({ type: 'Polygon', coordinates: [[[x, y], [x + s, y], [x + s, y + s], [x, y + s], [x, y]]] });
const feat = (props, geometry = sq(0, 0, 1)) => ({ type: 'Feature', geometry, properties: props });

console.log('asOfSearch.js');

test('a roll is found by binary search, with its point', () => {
  assert.equal(indexOfRoll(index, '01000000300'), 2);
  assert.equal(indexOfRoll(index, '01000000250'), -1);
  assert.equal(indexOfRoll(null, '01000000300'), -1);
  assert.deepEqual(pointOfRoll(index, '02000000100'), { lon: -97.4, lat: 49.4 });
  assert.equal(pointOfRoll(index, '99'), null);
});

test('rolls the snapshot does not hold were created since', () => {
  assert.deepEqual(rollsNotInSnapshot(index, ['01000000100', '09000000900', '09000000900', '09000000800']),
    ['09000000900', '09000000800']);
  assert.deepEqual(rollsNotInSnapshot(null, ['1']), []);
});

test('a roll list matches exactly and skips what today returned', () => {
  const r = snapshotOnlyHits(index, { rolls: ['01000000100', '01000000200', '0100000030'] }, ['01000000100']);
  assert.deepEqual(r.hits.map((h) => h.roll), ['01000000200']);
  assert.equal(r.total, 1);
});

test('one roll matches anywhere in the number, six digits or more', () => {
  assert.deepEqual(snapshotOnlyHits(index, { rolls: ['0200000'] }).hits.map((h) => h.roll),
    ['02000000100', '02000000200']);
  assert.equal(snapshotOnlyHits(index, { rolls: ['02'] }).total, 0);
});

test('address: number rules follow the live search', () => {
  const rolls = (c) => snapshotOnlyHits(index, c).hits.map((h) => h.roll);
  assert.deepEqual(rolls({ addressFrom: '338', addressTo: '338', addressStreet: 'tenth' }), ['01000000200']);
  assert.deepEqual(rolls({ addressFrom: '330', addressTo: '340', addressStreet: 'Tenth St' }), ['01000000100', '01000000200']);
  assert.deepEqual(rolls({ addressFrom: '335', addressStreet: 'TENTH' }), ['01000000200']);
  assert.deepEqual(rolls({ addressTo: '335', addressStreet: 'TENTH' }), ['01000000100']);
});

test('address: street words start words, the number is not a street word', () => {
  const rolls = (c) => snapshotOnlyHits(index, c).hits.map((h) => h.roll);
  assert.deepEqual(rolls({ addressStreet: 'east gate' }), ['01000000300', '02000000100']);
  assert.deepEqual(rolls({ addressFrom: '5', addressTo: '5', addressStreet: 'east gate' }), ['01000000300']);
  assert.deepEqual(rolls({ addressStreet: 'gate east' }), ['01000000300', '02000000100']);
  assert.deepEqual(rolls({ addressStreet: 'ast' }), []);
});

test('roll and address must both match; nothing typed finds nothing; the cap counts', () => {
  assert.deepEqual(snapshotOnlyHits(index, { rolls: ['02000000100'], addressStreet: 'tenth' }).hits, []);
  assert.deepEqual(snapshotOnlyHits(index, {}), { hits: [], total: 0 });
  const r = snapshotOnlyHits(index, { addressStreet: 'e' }, [], { limit: 1 });
  assert.equal(r.hits.length, 1);
  assert.equal(r.total, 2);
});

test('the snapshot record and outline replace today’s on a copy', () => {
  const live = { type: 'FeatureCollection', features: [feat({
    roll_number: '01000000200', full_address: '338 Tenth Street, 340 Tenth Street', zoning: 'C2',
    zoning_top1: 'C2', assessed_land_area: 9000, total_assessed_value: '74900',
    property_use_code: 'VACANT', current_assessment_year: '2027', dwelling_units: 0, _rowKey: 'a:01000000200',
  }, sq(0, 0, 3))] };
  const shard = { features: [feat({
    roll_number: '01000000200', full_address: '332 TENTH STREET', zoning: 'R2', assessed_land_area: '3,000',
    total_assessed_value: '155,900.00', property_use_code: 'VACANT', neighbourhood_area: 'X',
  }, sq(0, 0, 1))] };
  const r = applySnapshotRecord(live, indexShardsByRoll([shard]), {
    snapshot: '2024-12-12', todayAddress: (p) => p.full_address.split(',')[0],
  });
  assert.equal(r.applied, 1);
  const p = r.fc.features[0].properties;
  assert.equal(p.full_address, '332 TENTH STREET');
  assert.equal(p.zoning, 'R2');
  assert.equal(p.zoning_top1, undefined);
  assert.equal(p.current_assessment_year, undefined);
  assert.equal(p.total_assessed_value, 155900);
  assert.equal(p.assessed_land_area, 3000);
  assert.equal(p.dwelling_units, 0);
  assert.equal(p._asOfRow, true);
  assert.equal(p._asOfSnapshot, '2024-12-12');
  assert.deepEqual(p._today, { full_address: '338 Tenth Street', zoning: 'C2', assessed_land_area: 9000, total_assessed_value: '74900' });
  assert.deepEqual(r.fc.features[0].geometry, sq(0, 0, 1));
  assert.equal(live.features[0].properties.zoning, 'C2');
});

test('an unchanged roll carries no _today; a roll no shard holds is reported', () => {
  const live = { type: 'FeatureCollection', features: [
    feat({ roll_number: '1', full_address: '1 A ST', zoning: 'R1', assessed_land_area: '500', total_assessed_value: 10, property_use_code: 'X' }),
    feat({ roll_number: '2' }),
    feat({ roll_number: '3', _asOfOnly: true }),
  ] };
  const shard = { features: [feat({ roll_number: '1', full_address: '1 a st', zoning: 'R1', assessed_land_area: '500', total_assessed_value: '10.00', property_use_code: 'X' })] };
  const r = applySnapshotRecord(live, indexShardsByRoll([shard]), { snapshot: 's' });
  assert.equal(r.applied, 1);
  assert.equal(r.fc.features[0].properties._today, undefined);
  assert.deepEqual(r.missing, ['2']);
  assert.equal(r.fc.features[2], live.features[2]);
  assert.equal(applySnapshotRecord(live, new Map()).applied, 0);
});

test('a retired roll becomes a row of its own, with inferred successors', () => {
  const f = snapshotOnlyFeature(feat({ roll_number: '9', full_address: '9 B ST', assessed_land_area: '10,133', detail_url: { url: 'x' } }), {
    snapshot: '2024-12-12', lineage: { successors: [{ roll: '10' }, { roll: '11' }, { roll: '10' }] },
  });
  assert.equal(f.properties._asOfOnly, true);
  assert.equal(f.properties.assessed_land_area, 10133);
  assert.equal(f.properties._asOfRetired, true);
  assert.equal(f.properties._rowKey, 'a:9');
  assert.equal(f.properties._asOfSuccessors, '10, 11');
  assert.equal(f.properties.detail_url, undefined);
  assert.equal(snapshotOnlyFeature(null), null);
});

test('status-line notes', () => {
  assert.equal(snapshotOnlyNote([feat({ _asOfOnly: true }), feat({})], '2024-12-12'),
    '1 found only in the 2024-12-12 snapshot, roll since retired');
  assert.equal(snapshotOnlyNote([feat({})], 's'), '');
  assert.equal(createdSinceNote(['a', 'b', 'c', 'd'], '2024-12-12'), '4 left out, created after 2024-12-12 (roll a, b, c +1 more)');
  assert.equal(createdSinceNote([], 's'), '');
});

console.log(`\n${passed}/${passed + failed} passed`);
if (failed) process.exit(1);
