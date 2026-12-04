// lib/wideFrame.js -- the neighbourhood map's frame.
// Run: cd web && node test/wideFrame.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wideFrameBounds } from '../src/lib/wideFrame.js';
import { haversineMeters } from '../src/lib/mapFurniture.js';

test('wideFrameBounds spans a tall cluster\'s width and keeps the neighbourhood in frame', () => {
  // Downtown East: 3.3 km wide, 4.8 km tall; Logan-C.P.R. at its north end.
  const cluster = [-97.1714, 49.8737, -97.1257, 49.9168];
  const logan = [-97.1700, 49.9000, -97.1350, 49.9140];
  const [[w, s], [e, n]] = wideFrameBounds(cluster, { keep: logan, aspect: 1950 / 1050 });
  assert.ok(w < cluster[0] && e > cluster[2], 'the cluster\'s width is cut');
  assert.ok(n - s < cluster[3] - cluster[1], 'the frame was not cropped top and bottom');
  assert.ok(s <= logan[1] && n >= logan[3], 'the subject neighbourhood falls off the frame');
  assert.ok(n <= cluster[3] + 0.002, 'the frame strays far past the cluster');
  const midLat = (s + n) / 2;
  const aspect = haversineMeters([w, midLat], [e, midLat]) / haversineMeters([w, s], [w, n]);
  assert.ok(Math.abs(aspect - 1950 / 1050) < 0.01, `aspect ${aspect}`);
});

test('wideFrameBounds gives a wide cluster its full height', () => {
  const cluster = [-97.30, 49.85, -97.20, 49.87];
  const [[, s], [, n]] = wideFrameBounds(cluster, { aspect: 1950 / 1050 });
  assert.ok(s < cluster[1] && n > cluster[3]);
});
