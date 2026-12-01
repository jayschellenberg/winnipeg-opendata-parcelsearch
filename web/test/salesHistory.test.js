// Tests for lib/salesHistory.js — the Sales history dialog's rows.
// The rule worth locking: the history is UNFILTERED and one row per
// transaction, newest first, with a multi-parcel deal reported as such.
import assert from 'node:assert/strict';
import { dedupAndGroupSales } from '../src/lib/sales.js';
import { salesHistoryFor, saleDateSpan } from '../src/lib/salesHistory.js';

const row = (o) => ({
  'Parcel ID': o.roll, 'Instrument Number': o.inst, 'Sale Dates': o.date,
  'Sold Price': o.price, 'Land Actual sqft': o.land ?? '5000',
  'Street Number': o.no ?? '10', 'Street Name': o.street ?? 'MAIN ST',
  ...(o.extra || {}),
});

const data = dedupAndGroupSales([
  row({ roll: '13088432000', inst: 'A1', date: '2015-03-01', price: '250000' }),
  row({ roll: '13088432000', inst: 'B2', date: '2021-06-15', price: '1' }),
  row({ roll: '13088432000', inst: 'C3', date: '2024-01-10', price: '900000' }),
  row({ roll: '13088433000', inst: 'C3', date: '2024-01-10', price: '900000', no: '12' }),
  row({ roll: '9999999000', inst: 'Z9', date: '2023-01-01', price: '5' }),
]);

// newest first, $1 transfer kept, other parcel excluded
const h = salesHistoryFor(data, ['13088432000']);
assert.deepEqual(h.map((e) => e.instrument), ['C3', 'B2', 'A1']);
assert.equal(h[1].salePrice, 1);

// a 2-parcel deal is one row that says so
assert.equal(h[0].dealParcels, 2);
assert.deepEqual(h[0].dealRolls.sort(), ['13088432000', '13088433000']);
assert.deepEqual(h[0].rolls, ['13088432000']);

// both rolls of the deal asked for = still one row, both addresses
const both = salesHistoryFor(data, ['13088432000', '13088433000']);
assert.equal(both.filter((e) => e.instrument === 'C3').length, 1);
assert.equal(both[0].addresses.length, 2);
assert.equal(both[0].landSf, 10000);

// roll format is normalized (10-digit, dashes)
assert.equal(salesHistoryFor(data, ['09999999000']).length, 1);
assert.equal(salesHistoryFor(data, ['9999999000']).length, 1);

// nothing asked / nothing loaded
assert.deepEqual(salesHistoryFor(data, []), []);
assert.deepEqual(salesHistoryFor(null, ['13088432000']), []);

assert.deepEqual(saleDateSpan(data), { min: '2015-03-01', max: '2024-01-10' });

console.log('salesHistory.test.js: all assertions passed');
