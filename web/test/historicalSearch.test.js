// lib/historicalSearch.js — the Historical overlay's find-in-snapshot lookup:
// file naming, decoding, and roll / address matching.
// Run: cd web && node test/historicalSearch.test.js
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { DEFAULT_HISTORICAL_TILES_BASE } from '../src/lib/historicalTiles.js';
import {
  historicalSearchFile, historicalSearchUrl, decodeHistoricalSearch,
  buildHistoricalSearchIndex, normalizeAddress, searchHistoricalIndex,
} from '../src/lib/historicalSearch.js';

let failed = 0;
async function test(name, fn) {
  try { await fn(); console.log(`  ✓ ${name}`); }
  catch (err) { failed++; console.log(`  ✗ ${name}\n    ${err.message}`); }
}

// Sorted by roll, as the builder writes it.
const RAW = {
  schema: 1, snapshot: '2023-11-13', count: 8,
  rolls: ['03052795100', '12097608600', '12097623600', '12097623700', '12097638900', '12097648300', '12097691600', '13088432000'],
  addresses: ['', '2-74 CARLTON STREET', '5 EAST GATE', '55 EAST GATE', '1189 PARKER AVENUE', 'EAST GATE', '15 CONSERVATORY DRIVE', '330 SELKIRK ROAD'],
  lon: [-97.14, -97.15, -97.16, -97.17, -97.18, -97.19, -97.2, -97.21],
  lat: [49.81, 49.82, 49.83, 49.84, 49.85, 49.86, 49.87, 49.88],
};
const index = buildHistoricalSearchIndex(RAW);
const rolls = (res) => res.matches.map((m) => m.roll);

console.log('historicalSearch');

await test('the lookup is named by snapshot date and sits beside the tile archive', () => {
  assert.equal(historicalSearchFile('2023-11-13'), 'wpg-hist-2023-11-13-search.json.gz');
  assert.equal(historicalSearchFile('latest'), null);
  assert.equal(historicalSearchUrl('', '2023-11-13'), `${DEFAULT_HISTORICAL_TILES_BASE}/wpg-hist-2023-11-13-search.json.gz`);
  assert.equal(historicalSearchUrl('/', '2023-11-13'), '/wpg-hist-2023-11-13-search.json.gz');
  assert.equal(historicalSearchUrl('https://x.example/', 'nope'), null);
});

await test('a gzipped lookup, a plain one, and a page that is not one', async () => {
  const json = Buffer.from(JSON.stringify(RAW));
  const fromGz = await decodeHistoricalSearch(gzipSync(json));
  assert.equal(fromGz.count, 8);
  assert.equal(fromGz.snapshot, '2023-11-13');
  const plain = await decodeHistoricalSearch(json);
  assert.equal(plain.rolls[0], '03052795100');
  assert.equal(await decodeHistoricalSearch(Buffer.from('<!doctype html><html></html>')), null);
});

await test('columns of unequal length are refused', () => {
  assert.equal(buildHistoricalSearchIndex({ ...RAW, lat: [1] }), null);
  assert.equal(buildHistoricalSearchIndex({ rolls: [] }), null);
  assert.equal(buildHistoricalSearchIndex(null), null);
});

await test('a full roll number finds its one parcel, with its point', () => {
  const res = searchHistoricalIndex(index, '12097623600');
  assert.equal(res.kind, 'roll');
  assert.deepEqual(res.matches, [{ roll: '12097623600', address: '5 EAST GATE', lon: -97.16, lat: 49.83 }]);
});

await test('a roll prefix lists every roll that starts with it; spaces and hyphens are ignored', () => {
  assert.deepEqual(rolls(searchHistoricalIndex(index, '120976')),
    ['12097608600', '12097623600', '12097623700', '12097638900', '12097648300', '12097691600']);
  assert.deepEqual(rolls(searchHistoricalIndex(index, '1209 762-3')), ['12097623600', '12097623700']);
  const capped = searchHistoricalIndex(index, '120976', 2);
  assert.equal(capped.matches.length, 2);
  assert.equal(capped.total, 6);
});

await test('a roll that is not in the snapshot matches nothing', () => {
  const res = searchHistoricalIndex(index, '12097649500');
  assert.equal(res.kind, 'none');
  assert.equal(res.total, 0);
});

await test('a parcel with no address is still found by roll', () => {
  assert.deepEqual(rolls(searchHistoricalIndex(index, '030527')), ['03052795100']);
});

await test('an address: the exact one first, a house number must match whole', () => {
  const res = searchHistoricalIndex(index, '5 east gate');
  assert.equal(res.kind, 'address');
  assert.deepEqual(rolls(res), ['12097623600']);          // not 55 East Gate
  assert.deepEqual(rolls(searchHistoricalIndex(index, 'east gate')),
    ['12097648300', '12097623600', '12097623700']);        // exact, then by length
});

await test('words match by prefix, and short street types are spelled out', () => {
  assert.deepEqual(rolls(searchHistoricalIndex(index, '1189 parker ave')), ['12097638900']);
  assert.deepEqual(rolls(searchHistoricalIndex(index, '330 Selkirk Rd.')), ['13088432000']);
  assert.deepEqual(rolls(searchHistoricalIndex(index, 'conserv')), ['12097691600']);
});

await test('a unit address is found by its civic number', () => {
  assert.equal(normalizeAddress('2-74 Carlton St.'), '2 74 CARLTON ST');
  assert.deepEqual(rolls(searchHistoricalIndex(index, '74 carlton')), ['12097608600']);
});

await test('too little to go on returns nothing', () => {
  assert.equal(searchHistoricalIndex(index, 'e').kind, 'none');
  assert.equal(searchHistoricalIndex(index, '').kind, 'none');
  assert.equal(searchHistoricalIndex(null, '5 east gate').kind, 'none');
});

console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
