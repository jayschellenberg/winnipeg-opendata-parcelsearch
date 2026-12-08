// Tests for lib/keptParcels.js — the Kept parcels cart.
// What is worth locking: no duplicate rolls whatever format they arrive
// in, kept order preserved, a later Keep can fill in a missing outline,
// and only parcels with an outline reach the map layer.
import assert from 'node:assert/strict';
import { createKeptParcels } from '../src/lib/keptParcels.js';

const sq = (x) => ({ type: 'Polygon', coordinates: [[[x, 0], [x + 1, 0], [x + 1, 1], [x, 1], [x, 0]]] });

const cart = createKeptParcels();
let changes = 0;
cart.onChange(() => { changes += 1; });

assert.equal(cart.size, 0);
assert.equal(cart.add([{ roll: '13050266000', address: '622 SHERBROOK ST', geometry: sq(0) }]), 1);
// The same roll again, in Excel's dropped-zero spelling: not a new parcel.
assert.equal(cart.add([{ roll: '13050266000' }, { roll: 13050266000 }]), 0);
assert.equal(cart.size, 1);

// A popup Keep: roll and address first, no outline yet.
assert.equal(cart.add([{ roll: '9011000000', address: '216 LOGAN AVE' }]), 1);
assert.deepEqual(cart.rolls(), ['13050266000', '09011000000'], 'kept order, normalized rolls');
assert.deepEqual(cart.missingGeometry(), ['09011000000']);
assert.equal(cart.toFeatureCollection().features.length, 1, 'no outline, not drawn yet');

// The outline arrives: filled in place, still one entry, a change fired.
const before = changes;
assert.equal(cart.add([{ roll: '09011000000', geometry: sq(5) }]), 0);
assert.ok(changes > before, 'filling an outline is a change');
assert.deepEqual(cart.missingGeometry(), []);
const fc = cart.toFeatureCollection();
assert.equal(fc.features.length, 2);
assert.equal(fc.features[1].properties.roll_number, '09011000000');
assert.equal(fc.features[1].properties.full_address, '216 LOGAN AVE');

// Junk in, nothing kept.
assert.equal(cart.add([{ roll: '' }, { roll: null }, null]), 0);
assert.equal(cart.size, 2);

// Remove and clear.
assert.equal(cart.has('9011000000'), true);
assert.equal(cart.remove('9011000000'), true);
assert.equal(cart.remove('9011000000'), false);
assert.deepEqual(cart.rolls(), ['13050266000']);
const n = changes;
cart.clear();
assert.equal(cart.size, 0);
assert.equal(changes, n + 1);
cart.clear();
assert.equal(changes, n + 1, 'clearing an empty cart is not a change');

console.log('keptParcels.test.js: all assertions passed');
