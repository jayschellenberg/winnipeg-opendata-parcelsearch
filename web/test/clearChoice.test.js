// Tests for src/lib/clearChoice.js — the hand-over that carries the Kept
// parcels list across a "Clear search only" reload. What is worth locking:
// the list comes back in order, the outlines are not stored, and the
// stash is one use only.
//
// Run: cd web && node test/clearChoice.test.js

import assert from 'node:assert/strict';
import { createKeptParcels } from '../src/lib/keptParcels.js';
import { stashKept, restoreKept, KEPT_CARRY_KEY } from '../src/lib/clearChoice.js';

function fakeStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
  };
}
const sq = { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]] };

const ITEMS = [
  { roll: '13050266000', address: '622 SHERBROOK ST' },
  { roll: '09011000000', address: '216 LOGAN AVE' },
];

const store = fakeStorage();
const cart = createKeptParcels();

// Nothing kept: nothing stashed, nothing restored.
assert.equal(stashKept(store, cart), false);
assert.equal(restoreKept(store, createKeptParcels()), 0);

cart.add(ITEMS.map((it, i) => (i === 0 ? { ...it, geometry: sq } : it)));
assert.equal(cart.size, 2);
assert.equal(stashKept(store, cart), true);
assert.ok(!store.getItem(KEPT_CARRY_KEY).includes('Polygon'), 'outlines are not stashed');

const next = createKeptParcels();
let changes = 0;
next.onChange(() => { changes += 1; });
assert.equal(restoreKept(store, next), 2);
assert.equal(changes, 1, 'restoring is one change, so the tray paints once');
assert.deepEqual(next.list().map((p) => p.address), cart.list().map((p) => p.address), 'same parcels, same order');
assert.deepEqual(next.list().map((p) => p.roll), cart.list().map((p) => p.roll));
assert.equal(next.missingGeometry().length, 2, 'outlines are fetched again');

// One use: a second load finds nothing.
assert.equal(store.getItem(KEPT_CARRY_KEY), null);
assert.equal(restoreKept(store, createKeptParcels()), 0);

// A damaged entry is dropped, not thrown.
store.setItem(KEPT_CARRY_KEY, '{not json');
assert.equal(restoreKept(store, createKeptParcels()), 0);
assert.equal(store.getItem(KEPT_CARRY_KEY), null);

console.log('clearChoice.test.js: ok');
