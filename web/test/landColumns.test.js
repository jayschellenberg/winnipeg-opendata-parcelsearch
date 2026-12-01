// Vacant Land Only column view (lib/columns.js): the land rates lead and
// everything else keeps registry order; other views are untouched.
import assert from 'node:assert/strict';
import { COLUMNS } from '../src/lib/columnsRegistry.js';
import { LAND_FRONT, orderColumns, PRESETS } from '../src/lib/columns.js';

const keys = new Set(COLUMNS.map((c) => c.key));
for (const k of LAND_FRONT) assert.ok(keys.has(k), `LAND_FRONT key ${k} is a real column`);

const land = orderColumns(COLUMNS, 'salesLand').map((c) => c.key);
assert.deepEqual(land.slice(0, LAND_FRONT.length), LAND_FRONT);
assert.equal(land.length, COLUMNS.length);
const rest = COLUMNS.map((c) => c.key).filter((k) => !LAND_FRONT.includes(k));
assert.deepEqual(land.slice(LAND_FRONT.length), rest, 'the rest keep registry order');
// $/Lot SF, Acres, $/Acre within the first ten cells
for (const k of ['pricePerSf', 'saleAcres', 'pricePerAcre']) assert.ok(land.indexOf(k) < 10, k);

// general and property views are registry order, the same array
assert.equal(orderColumns(COLUMNS, 'sales'), COLUMNS);
assert.equal(orderColumns(COLUMNS, 'property'), COLUMNS);

// the land default hides the building columns
assert.ok(!PRESETS['Land Sales'].has('livingArea'));
assert.ok(!PRESETS['Land Sales'].has('yearBuilt'));

console.log('landColumns.test.js: all assertions passed');
