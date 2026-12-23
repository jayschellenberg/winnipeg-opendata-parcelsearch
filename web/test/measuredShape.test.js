// Unit tests for lib/measuredShape.js, against PROJ's geodesic figures
// (pyproj Geod, WGS84) for roll 61400 in Springfield.
// Run: cd web && node test/measuredShape.test.js

import assert from 'node:assert/strict';
import turfArea from '@turf/area';
import { ellipsoidArea, pathMetres } from '../src/lib/measuredShape.js';

const ring = [[-96.9211796, 49.8921675], [-96.9211998, 49.8875246], [-96.9112763, 49.8875131],
  [-96.9112503, 49.8926468], [-96.9175321, 49.8922615], [-96.9211796, 49.8921675]];

const sqm = ellipsoidArea(turfArea({ type: 'Polygon', coordinates: [ring] }), ring);
assert.ok(Math.abs(sqm / 4046.8564224 - 95.0188) < 0.002, `acres ${sqm / 4046.8564224}`);
assert.ok(Math.abs(pathMetres(ring) - 2516.274) < 0.01, `perimeter ${pathMetres(ring)}`);
assert.ok(Math.abs(pathMetres(ring.slice(1, 3)) - 713.1325) < 0.005, 'south side');
assert.equal(pathMetres([[0, 50]]), 0);

console.log('measuredShape.test.js: all assertions passed');
