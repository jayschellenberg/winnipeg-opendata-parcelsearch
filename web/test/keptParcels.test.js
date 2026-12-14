// Tests for lib/keptParcels.js — the Kept parcels cart.
// What is worth locking: no duplicate rolls whatever format they arrive
// in, kept order preserved, a later Keep can fill in a missing outline,
// and only parcels with an outline reach the map layer.
import assert from 'node:assert/strict';
import { createKeptParcels, keptBboxMid, keptDistKm } from '../src/lib/keptParcels.js';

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

// ---------- Subject and distances ----------
const at = (x, y) => ({ type: 'Polygon', coordinates: [[[x, y], [x + 0.002, y], [x + 0.002, y + 0.002], [x, y + 0.002], [x, y]]] });
assert.deepEqual(keptBboxMid(at(-97, 49.9)).map((n) => +n.toFixed(3)), [-96.999, 49.901]);
assert.equal(keptBboxMid(null), null);
// One degree of latitude is about 111 km.
assert.ok(Math.abs(keptDistKm([-97, 49], [-97, 50]) - 111.19) < 0.1);
assert.equal(keptDistKm(null, [-97, 50]), null);

const mk = (roll, x, y) => ({ roll, address: `${roll} ST`, geometry: at(x, y) });
const s = createKeptParcels();
s.add([mk('11111111111', -97.0, 49.9), mk('22222222222', -97.3, 49.9), mk('33333333333', -97.1, 49.9)]);
const order = () => s.ordered().map((o) => o.item.roll);
assert.deepEqual(order(), ['11111111111', '22222222222', '33333333333'], 'no subject: the order kept');
assert.ok(s.ordered().every((o) => o.distKm === null && !o.isSubject));

let tagChanges = 0;
s.onChange(() => { tagChanges += 1; });
assert.equal(s.setSubject('11111111111'), true);
assert.equal(s.setSubject('11111111111'), false, 'tagging the subject again changes nothing');
assert.equal(tagChanges, 1);
assert.deepEqual(order(), ['11111111111', '33333333333', '22222222222'], 'subject first, then nearest to farthest');
const [subj, near, far] = s.ordered();
assert.equal(subj.isSubject, true);
assert.equal(subj.distKm, null);
assert.ok(near.distKm > 6 && near.distKm < 8, `0.1 degree of longitude at 49.9 N is about 7 km, got ${near.distKm}`);
assert.ok(far.distKm > near.distKm * 2.9);
assert.equal(s.isSubject('11111111111'), true);
assert.equal(s.isSubject('22222222222'), false);

// A parcel with no outline yet has no distance and sorts last.
s.add([{ ...mk('44444444444', 0, 0), geometry: null }]);
assert.equal(s.ordered().at(-1).distKm, null);
assert.equal(s.ordered().at(-1).item.roll, '44444444444');

// A parcel that is not kept cannot be the subject.
assert.equal(s.setSubject('99999'), true, 'clears the tag');
assert.equal(s.subject(), null);
s.setSubject('33333333333');
assert.equal(s.subject().roll, '33333333333');
// Removing the subject, or clearing the list, drops the tag.
s.remove('33333333333');
assert.equal(s.subject(), null);
assert.deepEqual(order(), ['11111111111', '22222222222', '44444444444'], 'back to the order kept');
s.setSubject('22222222222');
assert.equal(s.setSubject(''), true);
s.setSubject('22222222222');
s.clear();
assert.equal(s.subject(), null);

// The record's own centroid wins over the outline's middle.
const c2 = createKeptParcels();
c2.add([{ roll: '11111111111', geometry: at(-97, 49.9) }, { roll: '22222222222', geometry: at(-97, 49.9), centroid: [-97.1, 49.9] }]);
c2.setSubject('11111111111');
assert.ok(c2.ordered()[1].distKm > 5, 'measured to the supplied centroid, not the identical outline');

console.log('keptParcels.test.js: all assertions passed');
