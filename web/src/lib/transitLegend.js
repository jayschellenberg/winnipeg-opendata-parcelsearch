/*
 * Which Winnipeg Transit routes run through the Addenda Pack transit map's
 * frame, in the order a reader looks for them, for the pack's README
 * listing. (The map had a route legend for a day; Jason dropped it
 * 2026-12-21: the numbers on the lines are enough.)
 *
 * Pure (no DOM, no map) so the tests can feed it a FeatureCollection and a
 * box.
 */

/** Liang-Barsky: whether the segment a-b touches the box [w, s, e, n]. */
function segmentTouchesBox([x0, y0], [x1, y1], [w, s, e, n]) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  let t0 = 0;
  let t1 = 1;
  const edges = [[-dx, x0 - w], [dx, e - x0], [-dy, y0 - s], [dy, n - y0]];
  for (const [p, q] of edges) {
    if (p === 0) {
      if (q < 0) return false;
    } else {
      const r = q / p;
      if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; }
      else { if (r < t0) return false; if (r < t1) t1 = r; }
    }
  }
  return true;
}

function linesOf(geom) {
  if (!geom) return [];
  if (geom.type === 'LineString') return [geom.coordinates];
  if (geom.type === 'MultiLineString') return geom.coordinates;
  return [];
}

/** Whether any part of a route's line runs through the box. A route that
 *  only crosses the frame between two far vertices still counts. */
export function lineTouchesBox(geom, box) {
  for (const line of linesOf(geom)) {
    for (let i = 0; i < line.length; i++) {
      const a = line[i];
      const b = line[i + 1] || a;
      if (segmentTouchesBox(a, b, box)) return true;
    }
  }
  return false;
}

/**
 * Sort key: rapid transit (BLUE) first, then the lettered routes (FX, F,
 * D), then the numbered ones in number order — the order Winnipeg
 * Transit's own route list runs.
 */
export function routeSortKey(shortName) {
  const s = String(shortName || '').trim().toUpperCase();
  const m = /^([A-Z]*)(\d*)$/.exec(s);
  if (!m) return [9, 0, s];
  const [, letters, digits] = m;
  const num = digits ? Number(digits) : 0;
  if (!digits) return [0, 0, s];
  const rank = { FX: 1, F: 2, D: 3, '': 4 }[letters] ?? 5;
  return [rank, num, s];
}

function compareKeys(a, b) {
  for (let i = 0; i < a.length; i++) {
    if (a[i] < b[i]) return -1;
    if (a[i] > b[i]) return 1;
  }
  return 0;
}

/**
 * The routes whose lines run through the box [w, s, e, n], one per route
 * (a route split over several features is listed once), sorted by
 * routeSortKey. Each is { short, name, color }.
 */
export function routesInBounds(fc, box) {
  const seen = new Map();
  for (const f of fc?.features || []) {
    const p = f?.properties || {};
    const short = String(p.route_short_name || p.route_id || '').trim();
    if (!short || seen.has(short)) continue;
    if (!lineTouchesBox(f.geometry, box)) continue;
    seen.set(short, {
      short,
      name: String(p.route_long_name || '').trim(),
      color: p.route_color || '#6b7280',
    });
  }
  return [...seen.values()].sort((a, b) => compareKeys(routeSortKey(a.short), routeSortKey(b.short)));
}
