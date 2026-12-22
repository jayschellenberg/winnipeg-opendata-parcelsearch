/*
 * The Addenda Pack transit map's legend: which Winnipeg Transit routes run
 * through the frame, in the order a reader looks for them.
 *
 * Pure (no DOM, no map) so the tests can feed it a FeatureCollection and a
 * box. main.js asks routesInBounds for the frame's routes and writes the
 * rows into #transit-legend, which lib/mapLegend.js then draws into the
 * capture like any other on-screen legend.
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

/** A legend row's text: "F6 Osborne - Main", or the number alone when the
 *  feed gives no name, or one that only repeats the number. */
export function routeLabel({ short, name }) {
  return name && name !== short ? `${short} ${name}` : short;
}

/** Past this many routes the legend lists one row per route colour (the
 *  agency colours mark the network tier) instead of one per route: 18
 *  routes near Spence ran to "+9 more" and pushed the stop row out. */
export const TRANSIT_LEGEND_MAX_ROUTE_ROWS = 9;

/**
 * The legend's route rows, { color, label }: one per route with its name
 * when they fit, else one per colour listing the route numbers
 * ("F5, F6, F7, F8"), in routesInBounds order.
 */
export function transitLegendRows(routes, maxRows = TRANSIT_LEGEND_MAX_ROUTE_ROWS) {
  if (routes.length <= maxRows) return routes.map((r) => ({ color: r.color, label: routeLabel(r) }));
  const byColor = new Map();
  for (const r of routes) {
    if (!byColor.has(r.color)) byColor.set(r.color, []);
    byColor.get(r.color).push(r.short);
  }
  return [...byColor].map(([color, shorts]) => ({ color, label: shorts.join(', ') }));
}
