// Unit tests for lib/parcelSnap.js: the Measure tool's snap to parcel lines.
// Run: cd web && node test/parcelSnap.test.js

import assert from 'node:assert/strict';
import { snapToFeatures, snappingModes, tileBox } from '../src/lib/parcelSnap.js';

// 1 degree = 1000 px, y down: plain numbers to reason about.
const project = ([lng, lat]) => ({ x: lng * 1000, y: -lat * 1000 });
const unproject = ([x, y]) => ({ lng: x / 1000, lat: -y / 1000 });
const proj = { project, unproject };
const square = { geometry: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]] } };
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b}`);

// ---- corner, line, neither ---------------------------------------------
{
  assert.deepEqual(snapToFeatures({ x: 1008, y: 5 }, [square], proj), { lng: 1, lat: 0, kind: 'corner' });
  // Nearer the line (2 px) than the corner (11 px): the corner still wins.
  assert.equal(snapToFeatures({ x: 989, y: 2 }, [square], proj).kind, 'corner');
  const onLine = snapToFeatures({ x: 500, y: 7 }, [square], proj);
  assert.equal(onLine.kind, 'line');
  near(onLine.lng, 0.5); near(onLine.lat, 0);
  assert.equal(snapToFeatures({ x: 500, y: -500 }, [square], proj), null, 'mid-parcel stays free');
  assert.equal(snapToFeatures({ x: 500, y: 11 }, [square], proj), null, 'beyond the line tolerance');
  assert.equal(snapToFeatures({ x: 0, y: 0 }, [], proj), null);
}

// ---- nearest corner of several; multipolygons and lines read too --------
{
  const other = { geometry: { type: 'MultiPolygon', coordinates: [[[[1.01, 0], [2, 0], [2, 1], [1.01, 0]]]] } };
  assert.equal(snapToFeatures({ x: 1008, y: 0 }, [square, other], proj).lng, 1.01);
  const path = { geometry: { type: 'LineString', coordinates: [[3, 0], [4, 0]] } };
  assert.equal(snapToFeatures({ x: 3500, y: 0 }, [path], proj).kind, 'line');
  assert.equal(snapToFeatures({ x: 0, y: 0 }, [{ geometry: { type: 'Point', coordinates: [0, 0] } }], proj), null);
}

// ---- tile clip rim is not a lot line -----------------------------------
{
  const tile = { z: 0, x: 0, y: 0 };
  const b = tileBox(tile);
  near(b.w, -180); near(b.e, 180);
  // A parcel running off the east side, cut at 180.5 by the tile buffer.
  const clipped = { tile, geometry: { type: 'Polygon', coordinates: [[[179, 0], [180.5, 0], [180.5, 1], [179, 1], [179, 0]]] } };
  assert.equal(snapToFeatures({ x: 180500, y: -500 }, [clipped], proj), null, 'cut edge ignored');
  assert.notEqual(snapToFeatures({ x: 180500, y: 0 }, [clipped], proj)?.kind, 'corner', 'cut corner ignored');
  assert.equal(snapToFeatures({ x: 179500, y: 3 }, [clipped], proj).kind, 'line', 'the real edge still snaps');
  assert.equal(snapToFeatures({ x: 179000, y: 0 }, [clipped], proj).kind, 'corner');
  // The point tippecanoe adds where a lot line crosses the tile edge: the
  // line holds there, but it is not a corner.
  const crossing = { tile, geometry: { type: 'LineString', coordinates: [[179, 0], [180, 0], [180.5, 0]] } };
  assert.equal(snapToFeatures({ x: 180000, y: 2 }, [crossing], proj).kind, 'line');
}

// ---- draw modes: position handed on, and finishing ----------------------
{
  const calls = [];
  const base = {
    onClick(s, e) { calls.push(['click', e.lngLat.lng, e.lngLat.lat]); },
    onMouseMove(s, e) { calls.push(['move', e.lngLat.lng, e.lngLat.lat]); },
    clickAnywhere(s, e) { calls.push(['first', e.lngLat.lng, e.lngLat.lat]); },
    clickOnVertex() { calls.push(['finish']); },
    onStop() { calls.push(['stop']); },
  };
  const polygon = { ...base };
  const shown = [];
  let hit = null;
  const m = snappingModes(
    { draw_line_string: base, draw_polygon: polygon, direct_select: { onStop() {}, onMouseUp() {}, dragVertex() {} } },
    { snap: () => hit, project, show: (h) => shown.push(h) },
  );
  const ev = (lng, lat) => ({ lngLat: { lng, lat }, point: project([lng, lat]) });

  const state = { line: { coordinates: [] }, currentVertexPosition: 0 };
  hit = { lng: 1, lat: 0, kind: 'corner' };
  const e = ev(1.005, 0);
  m.draw_line_string.onMouseMove(state, e);
  m.draw_line_string.onClick(state, e);
  assert.deepEqual(calls, [['move', 1, 0], ['first', 1, 0]],
    'the first click always places a point, whatever old shape is under it');
  assert.equal(e.lngLat.lng, 1.005, 'the shared event is not altered');
  assert.equal(shown.at(-1), hit);

  // Second click of a double-click slides 2 px along a line: same point.
  state.line.coordinates = [[1, 0], [1, 0]]; state.currentVertexPosition = 1;
  hit = { lng: 1.002, lat: 0, kind: 'line' };
  m.draw_line_string.onTap(state, ev(1.002, 0.005));
  assert.deepEqual(calls.at(-1), ['click', 1, 0]);

  // Nothing near: the pointer passes through untouched.
  hit = null;
  m.draw_line_string.onClick(state, ev(7, 7));
  assert.deepEqual(calls.at(-1), ['click', 7, 7]);

  // Clicking near the first corner closes an area, but only from 3 points.
  const area = { polygon: { coordinates: [[[0, 0], [1, 0], [1, 1], [9, 9]]] }, currentVertexPosition: 2 };
  m.draw_polygon.onClick(area, ev(0.01, 0));
  assert.equal(calls.at(-1)[0], 'click');
  area.currentVertexPosition = 3;
  m.draw_polygon.onClick(area, ev(0.01, 0));
  assert.deepEqual(calls.at(-1), ['finish']);
  // Another parcel's corner right under the pointer is a point, not a close.
  hit = { lng: 0.01, lat: 0, kind: 'corner' };
  m.draw_polygon.onClick(area, ev(0.01, 0));
  assert.deepEqual(calls.at(-1), ['click', 0.01, 0]);

  m.draw_polygon.onStop(area);
  assert.equal(shown.at(-1), null, 'marker goes when drawing stops');
  assert.deepEqual(calls.at(-1), ['stop']);

  // Dragging a finished corner lands on the snap, then follows the pointer.
  const moved = [];
  const drag = { selectedCoordPaths: ['0.1'], feature: { updateCoordinate: (...a) => moved.push(a) } };
  hit = { lng: 2, lat: 2, kind: 'corner' };
  m.direct_select.dragVertex(drag, ev(2.004, 2), {});
  hit = null;
  m.direct_select.dragVertex(drag, ev(3, 3), {});
  assert.deepEqual(moved, [['0.1', 2, 2], ['0.1', 3, 3]]);
}

console.log('parcelSnap.test.js: all assertions passed');
