// The Addenda Pack transit map's legend: routes in the frame, in order.
//
// Run: cd web && node test/transitLegend.test.js

import assert from 'node:assert/strict';
import { lineTouchesBox, routeSortKey, routesInBounds, routeLabel, transitLegendRows } from '../src/lib/transitLegend.js';

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
}

const box = [-97.16, 49.89, -97.14, 49.91];
const route = (short, name, color, coordinates, type = 'LineString') => ({
  type: 'Feature',
  geometry: { type, coordinates },
  properties: { route_id: short, route_short_name: short, route_long_name: name, route_color: color },
});

console.log('transitLegend');

test('a vertex inside the box counts', () => {
  assert.equal(lineTouchesBox({ type: 'LineString', coordinates: [[-97.15, 49.90], [-97.0, 49.8]] }, box), true);
});

test('a segment crossing the box with both ends outside counts', () => {
  assert.equal(lineTouchesBox({ type: 'LineString', coordinates: [[-97.20, 49.90], [-97.10, 49.90]] }, box), true);
});

test('a line passing by the box does not', () => {
  assert.equal(lineTouchesBox({ type: 'LineString', coordinates: [[-97.20, 49.95], [-97.10, 49.95]] }, box), false);
});

test('MultiLineString parts are each checked', () => {
  assert.equal(lineTouchesBox({ type: 'MultiLineString', coordinates: [[[-98, 50], [-98.1, 50]], [[-97.15, 49.88], [-97.15, 49.92]]] }, box), true);
});

test('sort: BLUE, FX, F, D, then numbers in number order', () => {
  const order = ['336', 'D12', '22', 'F6', 'BLUE', 'FX3', '9', 'F5'];
  const sorted = [...order].sort((a, b) => {
    const ka = routeSortKey(a); const kb = routeSortKey(b);
    for (let i = 0; i < ka.length; i++) { if (ka[i] < kb[i]) return -1; if (ka[i] > kb[i]) return 1; }
    return 0;
  });
  assert.deepEqual(sorted, ['BLUE', 'FX3', 'F5', 'F6', 'D12', '9', '22', '336']);
});

test('routesInBounds keeps routes in the frame, once each, sorted', () => {
  const fc = {
    type: 'FeatureCollection',
    features: [
      route('22', 'Portage', '#052465', [[-97.17, 49.90], [-97.13, 49.90]]),
      route('F6', 'Osborne', '#00b262', [[-97.15, 49.89], [-97.15, 49.92]]),
      route('F6', 'Osborne', '#00b262', [[-97.15, 49.93], [-97.15, 49.95]]),
      route('336', 'Far away', '#6b7280', [[-97.30, 49.80], [-97.31, 49.81]]),
    ],
  };
  assert.deepEqual(routesInBounds(fc, box), [
    { short: 'F6', name: 'Osborne', color: '#00b262' },
    { short: '22', name: 'Portage', color: '#052465' },
  ]);
});

test('routesInBounds copes with an empty or missing collection', () => {
  assert.deepEqual(routesInBounds(null, box), []);
  assert.deepEqual(routesInBounds({ features: [] }, box), []);
});

test('routeLabel joins number and name, or gives the number alone', () => {
  assert.equal(routeLabel({ short: 'F6', name: 'Osborne' }), 'F6 Osborne');
  assert.equal(routeLabel({ short: 'BLUE', name: 'BLUE' }), 'BLUE');
  assert.equal(routeLabel({ short: '22', name: '' }), '22');
});

test('transitLegendRows: one row per route while they fit', () => {
  const routes = [{ short: 'F6', name: 'Osborne', color: '#0b6' }, { short: '22', name: 'Portage', color: '#025' }];
  assert.deepEqual(transitLegendRows(routes, 9), [
    { color: '#0b6', label: 'F6 Osborne' }, { color: '#025', label: '22 Portage' },
  ]);
});

test('transitLegendRows: past the cap, one row per colour with the numbers', () => {
  const routes = [
    { short: 'F5', name: 'a', color: '#0b6' }, { short: 'F6', name: 'b', color: '#0b6' },
    { short: 'D12', name: 'c', color: '#067' }, { short: '22', name: 'd', color: '#025' },
  ];
  assert.deepEqual(transitLegendRows(routes, 3), [
    { color: '#0b6', label: 'F5, F6' }, { color: '#067', label: 'D12' }, { color: '#025', label: '22' },
  ]);
});

console.log(`\n${passed} passed`);
