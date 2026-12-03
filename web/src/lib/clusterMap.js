// Neighbourhood Cluster map: the City's 23 neighbourhood clusters, coloured
// by community area, with the subject's cluster outlined and the others
// washed out. It goes in the Addenda Pack straight after the Winnipeg
// location map (Jason, 2026-11-30).
//
// The colours follow the City's community-area map (the old "Community
// Areas" GIF): both clusters of a community area share one colour. That GIF
// is only 420 px wide, so the map is redrawn from
// public/wpg-neighbourhood-clusters.geojson instead. It comes out as vector
// SVG and stays sharp at print size.
//
// buildClusterBaseMap() returns an object shaped like a locationMap.js
// BASE_MAPS entry (svgUrl, width, height, scale, project, obstacles, label).
// renderLocationMap() then draws the title box, the SUBJECT callout and the
// pins exactly as it does on the Winnipeg map. locationMap.js is shared
// byte-identical with mb-parcelsearch, so this file adds to it and does not
// change it.
//
// Pure (no DOM): test/clusterMap.test.js runs it in node.

import { utm14, clusterOnMap, pinBox } from './locationMap.js';

/** Fill per community area, keyed by the cluster name's prefix. */
export const COMMUNITY_COLOURS = [
  ['Seven Oaks', '#f7a8d4'],
  ['Inkster', '#9a5a2a'],
  ['Point Douglas', '#e8312a'],
  ['River East', '#efe3bf'],
  ['Transcona', '#f7731f'],
  ['St. Boniface', '#b8ec9c'],
  ['St. Vital', '#2fbf3a'],
  ['Fort Garry', '#3f8fe6'],
  ['Assiniboine South', '#93cdf5'],
  ['St. James-Assiniboia', '#cdeffb'],
  ['Downtown', '#ffe94a'],
  ['River Heights', '#bdbdbd'],
];
const FALLBACK = '#dddddd';

export function clusterColour(name) {
  const hit = COMMUNITY_COLOURS.find(([prefix]) => String(name || '').startsWith(prefix));
  return hit ? hit[1] : FALLBACK;
}

const HIGHLIGHT = '#8c1c22';   // the callout's maroon, as on the location map
/** Opacity of the clusters that are not the subject's. 0.4 read as faded
 *  next to the City's map; 0.75 keeps the colours and still lets the
 *  subject's cluster stand out (Jason, 2026-12-03). */
export const WASH = 0.75;
const PAGE_W = 500;            // page points; scale 3 -> 1500 px, like the Winnipeg map
const MARGIN = 10;
/** Every label on a map is ONE size (Jason, 2026-12-03): the largest of
 *  these at which no two labels overlap. */
export const LABEL_SIZES = [9.5, 9, 8.5, 8, 7.5, 7];
const LINE = 1.16;             // line height, in font sizes
const LABEL_GAP = 1.5;         // clear space kept between two labels

/** The outer and inner rings of a Polygon or MultiPolygon, as lists of polygons. */
function polygonsOf(geom) {
  if (!geom) return [];
  if (geom.type === 'Polygon') return [geom.coordinates];
  if (geom.type === 'MultiPolygon') return geom.coordinates;
  return [];
}

function ringContains(ring, x, y) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function polygonContains(rings, x, y) {
  if (!rings.length || !ringContains(rings[0], x, y)) return false;
  for (let k = 1; k < rings.length; k++) if (ringContains(rings[k], x, y)) return false;
  return true;
}

/** Names of the clusters holding any of `points` ([{ lng, lat }]), in the
 *  order first hit, no repeats. */
export function clustersAt(fc, points) {
  const out = [];
  for (const pt of points || []) {
    if (!pt || !Number.isFinite(pt.lng) || !Number.isFinite(pt.lat)) continue;
    for (const f of fc?.features || []) {
      const name = f?.properties?.cluster;
      if (!name || out.includes(name)) continue;
      if (polygonsOf(f.geometry).some((rings) => polygonContains(rings, pt.lng, pt.lat))) {
        out.push(name);
        break;
      }
    }
  }
  return out;
}

/** The title's place name: "St. Vital North Neighbourhood Cluster" and so on. */
export function clusterTitleLabel(names) {
  if (names.length === 1) return `${names[0]} Neighbourhood Cluster`;
  if (names.length === 2) return `${names[0]} and ${names[1]} Neighbourhood Clusters`;
  return 'Winnipeg Neighbourhood Clusters';
}

/** A cluster name on two lines when long: split at the last space. */
export function labelLines(name) {
  const s = String(name || '');
  if (s.length <= 11) return [s];
  const at = s.lastIndexOf(' ');
  return at > 0 ? [s.slice(0, at), s.slice(at + 1)] : [s];
}

/** The ways a name may be set: labelLines() first, then (for three words
 *  or more) one word per line, which is what fits a narrow cluster. */
export function labelVariants(name) {
  const out = [labelLines(name)];
  const words = String(name || '').split(' ');
  if (words.length >= 3) {
    out.push([words.slice(0, -2).join(' '), words[words.length - 2], words[words.length - 1]]);
  }
  return out;
}

// Arial advance widths in ems, near enough to keep labels apart.
const NARROW = { ' ': 0.28, i: 0.22, j: 0.22, l: 0.22, I: 0.28, f: 0.28, t: 0.28, '.': 0.28, r: 0.33, '-': 0.33 };
const WIDE = { m: 0.83, w: 0.72, M: 0.83, W: 0.94 };
/** Width of `text` in page points at `size`. */
export function textWidth(text, size, bold = false) {
  let em = 0;
  for (const ch of String(text)) {
    em += NARROW[ch] ?? WIDE[ch] ?? (ch >= 'A' && ch <= 'Z' ? 0.7 : /[sckvxyz]/.test(ch) ? 0.5 : 0.556);
  }
  return em * size * (bold ? 1.08 : 1);
}

function distToSegment(px, py, [ax, ay], [bx, by]) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** The point inside page-space `rings` farthest from any edge: a coarse
 *  grid, then a finer one around the best cell (a light polylabel).
 *  Returns [x, y, distance to the nearest edge]. */
export function labelPoint(rings) {
  const outer = rings[0];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of outer) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const edgeDist = (x, y) => {
    let d = Infinity;
    for (const ring of rings) for (let i = 1; i < ring.length; i++) d = Math.min(d, distToSegment(x, y, ring[i - 1], ring[i]));
    return d;
  };
  let best = { d: -1, x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
  const search = (ax, ay, bx, by, n) => {
    for (let i = 0; i <= n; i++) {
      for (let j = 0; j <= n; j++) {
        const x = ax + ((bx - ax) * i) / n;
        const y = ay + ((by - ay) * j) / n;
        if (!polygonContains(rings, x, y)) continue;
        const d = edgeDist(x, y);
        if (d > best.d) best = { d, x, y };
      }
    }
  };
  search(x0, y0, x1, y1, 24);
  const cw = (x1 - x0) / 24;
  const ch = (y1 - y0) / 24;
  search(best.x - cw, best.y - ch, best.x + cw, best.y + ch, 10);
  return [best.x, best.y, Math.max(best.d, 0)];
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const r1 = (v) => Math.round(v * 10) / 10;

function ringPath(ring) {
  let d = '';
  let last = null;
  for (const [x, y] of ring) {
    const p = `${r1(x)},${r1(y)}`;
    if (p === last) continue;
    d += (d ? 'L' : 'M') + p;
    last = p;
  }
  return `${d}Z`;
}

function overlap(a, b, pad = 0) {
  const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]) + pad;
  const h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]) + pad;
  return w > 0 && h > 0 ? w * h : 0;
}

const REACH_X = 45;   // how far a label may sit from its cluster's middle point
const REACH_Y = 36;
const STEP = 2.5;     // candidate grid
const CELL = 2;       // inside/outside raster

/** Every spot the label of `item` could take at `size`, each with the cost
 *  it carries on its own: how much of it hangs outside the cluster, how far
 *  it is from the middle point, and a charge for the three-line setting. */
function candidatesFor(item, size) {
  const [ax, ay] = item.anchor;
  const seen = new Map();
  const inside = (x, y) => {
    const key = `${Math.round(x / CELL)},${Math.round(y / CELL)}`;
    if (!seen.has(key)) seen.set(key, polygonContains(item.rings, x, y));
    return seen.get(key);
  };
  const line = size * LINE;
  const out = [];
  labelVariants(item.name).forEach((lines, v) => {
    const w = Math.max(...lines.map((t) => textWidth(t, size, item.bold)));
    const h = lines.length * line;
    const nx = Math.max(2, Math.ceil(w / CELL));
    const ny = Math.max(2, Math.ceil(h / CELL));
    for (let dy = -REACH_Y; dy <= REACH_Y; dy += STEP) {
      for (let dx = -REACH_X; dx <= REACH_X; dx += STEP) {
        const x = ax + dx;
        const y = ay + dy;
        if ((dx || dy) && !inside(x, y)) continue;
        let outside = 0;
        for (let i = 0; i < nx; i++) {
          for (let j = 0; j < ny; j++) {
            if (!inside(x - w / 2 + (w * (i + 0.5)) / nx, y - h / 2 + (h * (j + 0.5)) / ny)) outside++;
          }
        }
        out.push({
          x, y, lines,
          box: [x - w / 2, y - h / 2, x + w / 2, y + h / 2],
          cost: (outside / (nx * ny)) * 120 + Math.hypot(dx, dy) * 0.3 + v * 40,
        });
      }
    }
  });
  return out;
}

/** Place every label at one `size`: tightest clusters first, then a few
 *  rounds in which each label moves again knowing where the others went.
 *  Returns { size, placed, clash } - clash is the label-on-label and
 *  label-on-pin area left over (0 when everything is clear). */
function solveLabels(items, pins, size) {
  const cands = items.map((it) => candidatesFor(it, size));
  const order = items.map((_, i) => i).sort((a, b) => items[a].room - items[b].room);
  const placed = new Array(items.length).fill(null);
  const clashOf = (c, i) => {
    let a = 0;
    for (let j = 0; j < placed.length; j++) if (j !== i && placed[j]) a += overlap(c.box, placed[j].box, LABEL_GAP);
    for (const p of pins) a += overlap(c.box, p, LABEL_GAP);
    return a;
  };
  for (let round = 0; round < 5; round++) {
    let moved = false;
    for (const i of order) {
      let best = null;
      let bestCost = Infinity;
      for (const c of cands[i]) {
        if (c.cost >= bestCost) continue;
        const cost = c.cost + clashOf(c, i) * 8;
        if (cost < bestCost) { best = c; bestCost = cost; }
      }
      if (best !== placed[i]) { placed[i] = best; moved = true; }
    }
    if (!moved) break;
  }
  let clash = 0;
  placed.forEach((c, i) => { clash += clashOf(c, i); });
  return { size, placed, clash };
}

/** The largest LABEL_SIZES size with no clash, or failing that the size
 *  that clashes least. */
function placeLabels(items, pins) {
  let best = null;
  for (const size of LABEL_SIZES) {
    const res = solveLabels(items, pins, size);
    if (res.clash < 0.5) return res;
    if (!best || res.clash < best.clash) best = res;
  }
  return best;
}

/**
 * A base map of the clusters in `fc`, for renderLocationMap(). `highlight`
 * is the subject's cluster names: they keep full colour and get a maroon
 * outline, and every other cluster is washed out. With no highlight, all
 * keep full colour. `subject` ([{ lng, lat }]) is where renderLocationMap()
 * will stand its pins, so the labels keep out from under them.
 */
export function buildClusterBaseMap(fc, { highlight = [], subject = [] } = {}) {
  const feats = (fc?.features || []).filter((f) => f?.properties?.cluster && polygonsOf(f.geometry).length);
  if (!feats.length) return null;

  // UTM 14N, then fit the clusters' extent to the page, north up.
  let e0 = Infinity, n0 = Infinity, e1 = -Infinity, n1 = -Infinity;
  const utm = feats.map((f) => polygonsOf(f.geometry).map((rings) => rings.map((ring) => ring.map(([lng, lat]) => {
    const [e, n] = utm14(lng, lat);
    e0 = Math.min(e0, e); n0 = Math.min(n0, n); e1 = Math.max(e1, e); n1 = Math.max(n1, n);
    return [e, n];
  }))));
  const k = (PAGE_W - 2 * MARGIN) / (e1 - e0);
  const height = Math.ceil((n1 - n0) * k + 2 * MARGIN);
  const toPage = ([e, n]) => [MARGIN + (e - e0) * k, MARGIN + (n1 - n) * k];
  const project = (lng, lat) => toPage(utm14(lng, lat));

  const lit = new Set(highlight);
  const shapes = [];
  const outlines = [];
  const items = [];
  feats.forEach((f, i) => {
    const name = f.properties.cluster;
    const polys = utm[i].map((rings) => rings.map((ring) => ring.map(toPage)));
    const d = polys.map((rings) => rings.map(ringPath).join('')).join('');
    const washed = lit.size && !lit.has(name);
    shapes.push(`<path d="${d}" fill="${clusterColour(name)}"${washed ? ` fill-opacity="${WASH}"` : ''} stroke="#4a4a4a" stroke-width="0.6" fill-rule="evenodd"/>`);
    if (lit.has(name)) outlines.push(`<path d="${d}" fill="none" stroke="${HIGHLIGHT}" stroke-width="2.6" stroke-linejoin="round" fill-rule="evenodd"/>`);
    // Label in the biggest piece.
    const rings = polys.reduce((a, b) => (span(b[0]) > span(a[0]) ? b : a));
    const [lx, ly, room] = labelPoint(rings);
    items.push({ name, rings, anchor: [lx, ly], room, bold: lit.has(name) });
  });

  // One size for every label, each moved off its neighbours and off the
  // subject's pins.
  const pins = clusterOnMap({ project, width: PAGE_W, height }, subject).map((c) => pinBox(c.main));
  const { size, placed } = placeLabels(items, pins);
  const line = size * LINE;
  const labels = [];
  const obstacles = [];
  placed.forEach((c, i) => {
    const top = c.y - ((c.lines.length - 1) * line) / 2;
    const tspans = c.lines.map((t, j) => `<tspan x="${r1(c.x)}" y="${r1(top + j * line)}">${esc(t)}</tspan>`).join('');
    const weight = items[i].bold ? 'bold' : 'normal';
    // A thin, half-clear halo: enough to lift the text off the darker
    // fills without a white blot around every name (Jason, 2026-12-03).
    labels.push(`<text font-family="Arial, Helvetica, sans-serif" font-size="${size}" font-weight="${weight}" text-anchor="middle" dominant-baseline="central" fill="#111" stroke="#fff" stroke-width="1.3" stroke-opacity="0.55" paint-order="stroke" stroke-linejoin="round">${tspans}</text>`);
    obstacles.push(c.box);
  });

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${PAGE_W}" height="${height}" viewBox="0 0 ${PAGE_W} ${height}">`
    + `<rect width="100%" height="100%" fill="#ffffff"/>${shapes.join('')}${outlines.join('')}${labels.join('')}</svg>`;
  return {
    id: 'clusters',
    label: clusterTitleLabel(highlight),
    svg,
    svgUrl: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
    width: PAGE_W,
    height,
    scale: 3,
    project,
    obstacles,
    labelSize: size,
  };
}

function span(ring) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const [x, y] of ring) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  return (x1 - x0) * (y1 - y0);
}
