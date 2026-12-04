// The Addenda Pack neighbourhood map's frame (Winnipeg only).
import { haversineMeters } from './mapFurniture.js';

/**
 * Bounds ([[w, s], [e, n]]) of exactly `aspect` (width / height) that span
 * `outer`'s width (a bbox, padded by `padFrac`) — the Addenda Pack
 * neighbourhood map, framed across its whole cluster (Jason, 2026-12-04).
 * When `outer` is taller than that frame its north and south ends are
 * cropped: the frame slides along it to keep `keep` (the subject's own
 * neighbourhood bbox) inside, else centres on `keep` when even that is
 * too tall. A wide `outer` gets its full height, with width to spare.
 */
export function wideFrameBounds(outer, { keep = null, aspect = 1950 / 1050, padFrac = 0.04, minWidthM = 0 } = {}) {
  const [minX, minY, maxX, maxY] = outer;
  const midLat = (minY + maxY) / 2;
  const midLng = (minX + maxX) / 2;
  const mPerDegLng = haversineMeters([0, midLat], [1, midLat]);
  const mPerDegLat = haversineMeters([0, midLat - 0.5], [0, midLat + 0.5]);
  const widthM = Math.max((maxX - minX) * mPerDegLng * (1 + padFrac), minWidthM);
  const heightM = widthM / aspect;
  const halfW = widthM / 2 / mPerDegLng;
  const halfH = heightM / 2 / mPerDegLat;
  let cy = midLat;
  const padH = ((maxY - minY) / 2) * padFrac;
  if ((maxY - minY) / 2 + padH > halfH && keep) {
    // A margin so the kept neighbourhood is not flush with the frame edge.
    const m = halfH * 0.04;
    const kS = keep[1] - m;
    const kN = keep[3] + m;
    if (kN - kS > 2 * halfH) cy = (kS + kN) / 2;
    else {
      // Stay inside the cluster where the frame can, then pull it over the
      // kept neighbourhood.
      cy = Math.min(Math.max(cy, minY - padH + halfH), maxY + padH - halfH);
      cy = Math.min(Math.max(cy, kN - halfH), kS + halfH);
    }
  }
  return [[midLng - halfW, cy - halfH], [midLng + halfW, cy + halfH]];
}
