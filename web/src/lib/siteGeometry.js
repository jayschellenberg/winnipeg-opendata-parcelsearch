/**
 * SHARED FILE: byte-identical in the Winnipeg and Manitoba parcel apps.
 * Geometry for the parcel report: how much of a parcel an area covers, and
 * how far things are from the parcel's edge (not its centre: on a large site
 * the two can differ by hundreds of metres). Pure.
 */
import area from '@turf/area';
import intersect from '@turf/intersect';
import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import { bboxOf } from './reportData.js';

const isPoly = (g) => g?.type === 'Polygon' || g?.type === 'MultiPolygon';
const overlaps = (a, b) => a && b && a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];
const feature = (geometry) => ({ type: 'Feature', properties: {}, geometry });

/** Percent of the parcel's area inside the polygons, 0 to 100. */
export function coveragePct(parcel, features) {
  const box = bboxOf(parcel?.geometry);
  const total = isPoly(parcel?.geometry) ? area(parcel) : 0;
  if (!total) return 0;
  let covered = 0;
  for (const f of features || []) {
    if (!isPoly(f?.geometry) || !overlaps(box, bboxOf(f.geometry))) continue;
    const hit = intersect({ type: 'FeatureCollection', features: [feature(parcel.geometry), feature(f.geometry)] });
    if (hit) covered += area(hit);
  }
  return Math.min(100, (covered / total) * 100);
}

/** Every run of coordinates in a geometry. */
function paths(g) {
  if (!g) return [];
  if (g.type === 'Point') return [[g.coordinates]];
  if (g.type === 'MultiPoint') return g.coordinates.map((c) => [c]);
  if (g.type === 'LineString') return [g.coordinates];
  if (g.type === 'Polygon' || g.type === 'MultiLineString') return g.coordinates;
  if (g.type === 'MultiPolygon') return g.coordinates.flat();
  return [];
}

/** Closest point on segment ab to p, all in metres. */
function onSegment(p, a, b) {
  const dx = b[0] - a[0]; const dy = b[1] - a[1];
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len)) : 0;
  return [a[0] + t * dx, a[1] + t * dy];
}

function crosses(a, b, c, d) {
  const side = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  return side(a, b, c) !== side(a, b, d) && side(c, d, a) !== side(c, d, b);
}

/**
 * Distance in metres from the parcel to a geometry, with the geometry's
 * closest point: { m, at: [lon, lat] }. 0 when they touch. Null when either
 * is empty. A point also works in place of the parcel.
 */
export function distanceToParcel(parcel, geometry) {
  const own = paths(parcel?.geometry);
  const other = paths(geometry);
  if (!own.length || !other.length || !other[0].length) return null;
  const [lon0, lat0] = own[0][0];
  const kx = 111320 * Math.cos((lat0 * Math.PI) / 180);
  const ky = 110574;
  const m = (c) => [(c[0] - lon0) * kx, (c[1] - lat0) * ky];
  const back = (p) => [p[0] / kx + lon0, p[1] / ky + lat0];

  for (const run of other) {
    for (const c of run) if (isPoly(parcel.geometry) && booleanPointInPolygon(c, parcel)) return { m: 0, at: c };
  }
  if (isPoly(geometry) && booleanPointInPolygon(own[0][0], feature(geometry))) return { m: 0, at: own[0][0] };

  const ownM = own.map((r) => r.map(m));
  let best = { d: Infinity, p: null };
  const take = (p, q, at) => {
    const d = Math.hypot(p[0] - q[0], p[1] - q[1]);
    if (d < best.d) best = { d, p: at };
  };
  for (const run of other) {
    const r = run.map(m);
    for (let i = 0; i < r.length; i++) {
      const a = r[i]; const b = r[i + 1] || r[i];
      if (r.length > 1 && i === r.length - 1) break;
      for (const o of ownM) {
        for (let j = 0; j < Math.max(1, o.length - 1); j++) {
          const c = o[j]; const d = o[j + 1] || c;
          if (r.length > 1 && crosses(a, b, c, d)) return { m: 0, at: back(onSegment(c, a, b)) };
          take(a, onSegment(a, c, d), a);
          take(b, onSegment(b, c, d), b);
          const onC = onSegment(c, a, b); take(c, onC, onC);
          const onD = onSegment(d, a, b); take(d, onD, onD);
        }
      }
    }
  }
  return Number.isFinite(best.d) ? { m: best.d, at: back(best.p) } : null;
}

/** Features within `maxM` of the parcel's edge, nearest first, with _m and _at. */
export function nearParcel(parcel, features, maxM) {
  const box = bboxOf(parcel?.geometry);
  if (!box) return [];
  const padY = maxM / 110574; const padX = padY / Math.cos((box[1] * Math.PI) / 180);
  const wide = [box[0] - padX, box[1] - padY, box[2] + padX, box[3] + padY];
  return (features || [])
    .filter((f) => overlaps(wide, bboxOf(f?.geometry)))
    .map((f) => { const d = distanceToParcel(parcel, f.geometry); return d && d.m <= maxM ? { ...f, _m: d.m, _at: d.at } : null; })
    .filter(Boolean)
    .sort((a, b) => a._m - b._m);
}
