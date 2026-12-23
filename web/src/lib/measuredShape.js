/*
 * Length and area of a drawn shape on the WGS84 ellipsoid, for the Measure
 * tool.
 *
 * Turf works on a sphere of mean radius. At Manitoba's latitudes that reads
 * east-west distances about 0.3% short and areas about 0.34% small: roll
 * 61400 in Springfield measured 94.72 acres corner to corner against 95.02
 * on the ellipsoid (2026-12-23). Harmless on a hand-placed point, not once
 * points snap to the lot corners. The Manitoba app holds the same maths.
 */

/** WGS84 metres per degree of latitude / longitude at latitude `latDeg`. */
function metresPerDegree(latDeg) {
  const p = (latDeg * Math.PI) / 180;
  return {
    lat: 111132.92 - 559.82 * Math.cos(2 * p) + 1.175 * Math.cos(4 * p),
    lon: 111412.84 * Math.cos(p) - 93.5 * Math.cos(3 * p),
  };
}

/** Turf's sphere, needed to undo it. */
const SPHERE_M_PER_DEG = (Math.PI / 180) * 6371008.8;

/** Length in metres along positions, each segment at its own mid-latitude. */
export function pathMetres(coords) {
  let sum = 0;
  for (let i = 1; i < coords.length; i++) {
    const [x1, y1] = coords[i - 1];
    const [x2, y2] = coords[i];
    const k = metresPerDegree((y1 + y2) / 2);
    sum += Math.hypot((x2 - x1) * k.lon, (y2 - y1) * k.lat);
  }
  return sum;
}

/** A spherical (turf) area in square metres, corrected to the ellipsoid at
 *  the ring's middle latitude. */
export function ellipsoidArea(sphericalSqM, ring) {
  const lats = ring.map((c) => c[1]);
  const mid = (Math.min(...lats) + Math.max(...lats)) / 2;
  const k = metresPerDegree(mid);
  const sphere = SPHERE_M_PER_DEG ** 2 * Math.cos((mid * Math.PI) / 180);
  return sphericalSqM * ((k.lat * k.lon) / sphere);
}
