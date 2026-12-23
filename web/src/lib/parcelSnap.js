/*
 * Snapping for the Measure tool: pull the pointer onto a parcel corner or
 * lot line, the way the public Manitoba Assessment map does. The Manitoba
 * app holds the same file (ported from there 2026-12-23); fix both.
 *
 * Pure geometry plus thin wrappers around mapbox-gl-draw's modes. Nothing
 * here imports maplibre or draw, so it loads under node for the tests; map.js
 * passes in the map's own project / unproject and the stock draw modes.
 *
 * TILE EDGES. Parcels come back from queryRenderedFeatures clipped to the
 * tile that carried them, plus a small buffer. The clip leaves straight edges
 * and corners along the buffer's rim that are not lot lines. Each tile's own
 * box is what tells them apart: everything the rim adds lies outside it, and
 * whatever really lies out there is drawn by the neighbouring tile. So a
 * corner counts only inside its tile's box, and an edge only if it reaches in.
 *
 * Tippecanoe also adds a point where a lot line crosses the box itself, so a
 * corner ON the box edge does not count either (roll 61400 in Springfield
 * snapped 3.5 m up its west line to one, 2026-12-23). A true corner that
 * happens to sit there still catches as a line.
 */

/** Screen distance within which a corner wins, in CSS px. */
export const SNAP_VERTEX_PX = 12;
/** Screen distance within which a lot line wins when no corner is near. */
export const SNAP_EDGE_PX = 10;
/** Two clicks this close along a snapped line are one double-click. */
const REPEAT_CLICK_PX = 5;

const EPS = 1e-9; // degrees, about 0.1 mm: rounding only

/** Lng/lat box of tile z/x/y, or null when the feature carries no tile. */
export function tileBox(tile) {
  if (!tile || ![tile.z, tile.x, tile.y].every(Number.isFinite)) return null;
  const n = 2 ** tile.z;
  const lat = (y) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI;
  return {
    w: (tile.x / n) * 360 - 180,
    e: ((tile.x + 1) / n) * 360 - 180,
    n: lat(tile.y),
    s: lat(tile.y + 1),
  };
}

/** Strictly inside the box, by more than one step of a 4096-step tile grid. */
const insideBox = (c, b) => {
  if (!b) return true;
  const mx = (b.e - b.w) / 4096;
  const my = (b.n - b.s) / 4096;
  return c[0] > b.w + mx && c[0] < b.e - mx && c[1] > b.s + my && c[1] < b.n - my;
};

/** Both ends beyond the same side: the edge never enters the box. */
const missesBox = (a, c, b) => Boolean(b) && (
  (a[0] < b.w - EPS && c[0] < b.w - EPS) || (a[0] > b.e + EPS && c[0] > b.e + EPS)
  || (a[1] < b.s - EPS && c[1] < b.s - EPS) || (a[1] > b.n + EPS && c[1] > b.n + EPS));

/** Every line of positions in a geometry (rings and paths alike). */
function pathsOf(g) {
  switch (g?.type) {
    case 'LineString': return [g.coordinates];
    case 'MultiLineString':
    case 'Polygon': return g.coordinates;
    case 'MultiPolygon': return g.coordinates.flat();
    default: return [];
  }
}

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * Nearest corner within SNAP_VERTEX_PX, else nearest point on a lot line
 * within SNAP_EDGE_PX, else null. A corner always beats a line, or the line
 * running into it would hold the pointer just short of it.
 *
 * @param {{x:number,y:number}} point  pointer, in screen px
 * @param {Array<{geometry:object, tile?:{z:number,x:number,y:number}}>} features
 * @param {{project:Function, unproject:Function}} proj
 *        project([lng,lat]) → {x,y}; unproject([x,y]) → {lng,lat}
 * @returns {{lng:number, lat:number, kind:'corner'|'line'}|null}
 */
export function snapToFeatures(point, features, { project, unproject }) {
  let corner = null;
  let cornerPx = SNAP_VERTEX_PX;
  let line = null;
  let linePx = SNAP_EDGE_PX;
  for (const f of features || []) {
    const box = tileBox(f.tile);
    for (const path of pathsOf(f.geometry)) {
      let prev = null;
      let prevPx = null;
      for (const c of path) {
        const px = project(c);
        const d = dist(px, point);
        if (d <= cornerPx && insideBox(c, box)) {
          if (!corner || d < cornerPx) corner = c;
          cornerPx = d;
        }
        if (prev && !missesBox(prev, c, box)) {
          const dx = px.x - prevPx.x;
          const dy = px.y - prevPx.y;
          const len2 = dx * dx + dy * dy;
          if (len2 > 0) {
            const t = Math.max(0, Math.min(1,
              ((point.x - prevPx.x) * dx + (point.y - prevPx.y) * dy) / len2));
            const at = { x: prevPx.x + t * dx, y: prevPx.y + t * dy };
            const dl = dist(at, point);
            if (dl <= linePx) { linePx = dl; line = at; }
          }
        }
        prev = c;
        prevPx = px;
      }
    }
  }
  if (corner) return { lng: corner[0], lat: corner[1], kind: 'corner' };
  if (!line) return null;
  const ll = unproject([line.x, line.y]);
  return { lng: ll.lng, lat: ll.lat, kind: 'line' };
}

/** The event with its position moved. A derived object, never a mutation:
 *  the same event goes on to every other map listener. */
const eventAt = (e, lngLat) => Object.create(e, { lngLat: { value: lngLat, enumerable: true } });

/**
 * mapbox-gl-draw's modes with the pointer snapped before the stock handler
 * sees it, so finishing, Escape and rendering stay the library's own.
 *
 * @param {object} modes  MapboxDraw.modes
 * @param {object} o
 * @param {(e:object) => ({lng,lat,kind}|null)} o.snap  parcel snap for an event
 * @param {(lngLat:[number,number]) => {x,y}} o.project
 * @param {(hit:object|null) => void} o.show  draw / hide the snap marker
 */
export function snappingModes(modes, { snap, project, show }) {
  const wrap = (base, placedOf) => {
    // The shape's own first corner closes an area even off any lot line.
    const target = (state, e, closes) => {
      const placed = placedOf(state);
      if (closes && placed.length >= 3 && dist(project(placed[0]), e.point) <= SNAP_VERTEX_PX) {
        const hit = snap(e);
        const first = placed[0];
        // A different parcel corner nearer the pointer is a point to add.
        if (hit?.kind !== 'corner'
          || dist(project([hit.lng, hit.lat]), e.point) >= dist(project(first), e.point)) {
          return { lng: first[0], lat: first[1], kind: 'corner', closes: true };
        }
        return hit;
      }
      return snap(e);
    };
    const closes = base === modes.draw_polygon;
    const click = function (state, e) {
      const hit = target(state, e, closes);
      // The first point of a shape can only be a point. Right after Clear the
      // old shape is still on the map for a frame or two, and the stock
      // handler took a click on one of its corners for "finish".
      if (!placedOf(state).length) {
        return base.clickAnywhere.call(this, state,
          hit ? eventAt(e, { lng: hit.lng, lat: hit.lat }) : e);
      }
      if (!hit) return base.onClick.call(this, state, e);
      if (hit.closes) return base.clickOnVertex.call(this, state, e);
      // A double-click that slides a pixel along a line would otherwise add
      // a second point there instead of finishing.
      const last = placedOf(state).at(-1);
      const repeat = last && dist(project(last), project([hit.lng, hit.lat])) <= REPEAT_CLICK_PX;
      const at = repeat ? { lng: last[0], lat: last[1] } : { lng: hit.lng, lat: hit.lat };
      return base.onClick.call(this, state, eventAt(e, at));
    };
    return {
      ...base,
      onMouseMove(state, e) {
        const hit = target(state, e, closes);
        show(hit);
        base.onMouseMove.call(this, state, hit ? eventAt(e, { lng: hit.lng, lat: hit.lat }) : e);
      },
      onMouseOut() { show(null); },
      onClick: click,
      onTap: click,
      onStop(state) {
        show(null);
        base.onStop.call(this, state);
      },
    };
  };

  const direct = modes.direct_select;
  return {
    ...modes,
    draw_line_string: wrap(modes.draw_line_string,
      (s) => s.line.coordinates.slice(0, s.currentVertexPosition)),
    draw_polygon: wrap(modes.draw_polygon,
      (s) => (s.polygon.coordinates[0] || []).slice(0, s.currentVertexPosition)),
    // Dragging one corner of a finished shape snaps too.
    direct_select: {
      ...direct,
      dragVertex(state, e, delta) {
        const hit = state.selectedCoordPaths.length === 1 ? snap(e) : null;
        show(hit);
        if (hit) state.feature.updateCoordinate(state.selectedCoordPaths[0], hit.lng, hit.lat);
        else if (state.selectedCoordPaths.length === 1) {
          // Follow the pointer itself: after a snap, adding deltas would
          // leave the corner trailing it by the distance snapped.
          state.feature.updateCoordinate(state.selectedCoordPaths[0], e.lngLat.lng, e.lngLat.lat);
        } else direct.dragVertex.call(this, state, e, delta);
      },
      onMouseUp(state, e) {
        show(null);
        direct.onMouseUp.call(this, state, e);
      },
      onStop(state) {
        show(null);
        direct.onStop.call(this, state);
      },
    },
  };
}
