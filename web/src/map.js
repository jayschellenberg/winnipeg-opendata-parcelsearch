// MapLibre GL JS map setup with a self-hosted Protomaps (OpenStreetMap)
// vector basemap. No API key, no per-tile vendor quota: the whole street
// map is one .pmtiles archive on the same R2 bucket as the ortho years,
// styled in the browser by @protomaps/basemaps. (CARTO's raster tiles,
// used until 2026-09, started watermarking unkeyed requests and are being
// retired.)
//
// One GeoJSON source (`parcel-results`) is used for both search flows:
//   - Legal-description search pushes Survey Parcels geometry into it
//   - Roll-number search pushes Assessment Parcels geometry into it
// The hover popup figures out which schema the feature is carrying.

// Map hover on/off (the Hover pill beside Locator, Jason 2026-12-03). Off
// stands every hover popup down (parcels, neighbourhoods, planning areas)
// and the sale-group lift, exactly as an armed draw / measure tool does;
// clicks still open the parcel popup.
let hoverOff = false;
export function setMapHoverEnabled(on) { hoverOff = !on; }
export function isMapHoverEnabled() { return !hoverOff; }
const hoverStoodDown = () => hoverOff || isShapeDrawing() || isMeasuring();

import { DIMS_MIN_ZOOM, dimsSideFilter } from './lib/dimensionLabels.js';
import { addMlsAreaLayers, mlsAreaHtml } from './lib/mlsAreas.js';
import { addFloodLayers } from './lib/floodOverlay.js';
import { createClickPopup, POPUP_RANK } from './lib/clickPopup.js';
import { addUnitLabelLayers } from './lib/unitLabels.js';
import { loadMlsAreaLookup, mlsAreaAt } from './lib/mlsAreaLookup.js';
import { addMultiFamilyLayers, MF_MIN_DU } from './lib/multiFamily.js';
import maplibregl from 'maplibre-gl';
import { addLocateControl } from './lib/locateControl.js';
import { isPhone } from './lib/phoneMode.js';
// Bundle MapLibre's stylesheet through Vite instead of loading it from the
// unpkg CDN at runtime — removes a third-party request with no Subresource
// Integrity and keeps the Content-Security-Policy free of a CDN style origin.
import 'maplibre-gl/dist/maplibre-gl.css';
import { Protocol } from 'pmtiles';
import { fillMissingTiles } from './lib/missingTiles.js';
import { layers as protomapsLayers, namedFlavor } from '@protomaps/basemaps';
import bbox from '@turf/bbox';
import turfArea from '@turf/area';
import MapboxDraw from '@mapbox/mapbox-gl-draw';
import '@mapbox/mapbox-gl-draw/dist/mapbox-gl-draw.css';
import {
  addShapeLayers,
  initShapeDraw,
  shapeClickHandled,
  isShapeDrawing,
} from './drawShapes.js';
import { isMeasuring, setMeasuring } from './lib/measuring.js';
import { snapToFeatures, snappingModes, SNAP_VERTEX_PX } from './lib/parcelSnap.js';
import { ellipsoidArea, pathMetres } from './lib/measuredShape.js';
import { parseSeries, annualizedGrowth, formatGrowth, FULL_YEAR_MIN_DAYS } from './lib/trafficSeries.js';
import { amendmentLines } from './lib/zoningAmendments.js';
import { categoryColorExpression, noticePopupParts } from './lib/publicNoticesLayer.js';
import { redevColorExpression, redevPopupParts } from './lib/redevelopmentPermits.js';
import { devPermitColorExpression, devPermitPopupParts } from './lib/developmentPermits.js';
import { heritagePopupParts } from './lib/historicalResources.js';
import { flowPopupParts, bearingNear } from './lib/trafficFlowMap.js';
import { changePopupParts } from './lib/trafficChange.js';
import { ourWpgArea, ourWpgColorExpression } from './lib/ourWpgAreas.js';
import { newPlanPopupParts, windowColorExpression } from './lib/newPlans.js';
import { CONDO_YEAR_STOPS, newCondoLines, newCondoNote } from './lib/newCondos.js';

/**
 * True when a map TOOL already owns this click, so the layer handlers —
 * every popup and the row-scroll — must stand down. Two owners: the
 * measurement panel (every click is placing a vertex) and the shape-draw
 * tools (placing geometry, or toggling a committed shape's Include/Exclude).
 * MapLibre dispatches a click to EVERY layer handler under the point
 * independently — there is no propagation to stop — so without this gate a
 * vertex click also fires whatever sits beneath it.
 */
function clickOwnedByTool(map, e) {
  if (isMeasuring()) return true;
  return shapeClickHandled(map, e);
}

/** map.on('click', layer, fn) with the tool gate applied. Every layer click
 *  in the app goes through here, so a layer added later cannot forget it. */
/*
 * Neighbourhood-cluster picker — clicking a cluster toggles it in the Sales
 * Analysis cluster filter, the same gesture the Manitoba app's municipality
 * backdrop uses. The map drives the sidebar, rather than the other way
 * round, so a comp area can be chosen by pointing at it instead of by
 * finding one of 23 names in a list.
 *
 * `clusterPickerOwns(name)` is read by the layer's ordinary info popup so
 * the two never both fire; it answers false until wireClusterPicker runs,
 * which keeps the Property tab's behaviour exactly as it was.
 */
let clusterPickerOwns = () => false;

/*
 * Layers that count as A PROPERTY being under the cursor: the search
 * results, the sales-mode context fabric, and the citywide wash. Anything
 * belonging to the neighbourhood backdrop has to defer to these — they are
 * the subject of the map, and the backdrop is the paper it is drawn on.
 */
const PARCEL_CONTENT_LAYERS = ['parcel-fill', 'assess-context-fill', 'citywide-parcels-fill', 'citywide-survey-fill'];

/** Is any parcel layer drawn at this point? Honours layer visibility, so a
 *  hidden layer never counts. `except` skips layers by id. */
function parcelAt(map, point, except = []) {
  for (const id of PARCEL_CONTENT_LAYERS) {
    if (except.includes(id) || !map.getLayer(id)) continue;
    if (map.getLayoutProperty(id, 'visibility') === 'none') continue;
    if (map.queryRenderedFeatures(point, { layers: [id] }).length > 0) return true;
  }
  return false;
}

const CLUSTER_FILL = 'neighbourhood-clusters-fill';
const CLUSTER_SRC  = 'wpg-neighbourhood-clusters';
const CLUSTER_LABEL_SRC = 'wpg-neighbourhood-cluster-labels';

/**
 * Paint the filter's selection onto the cluster boundaries and names.
 *
 * Inverted on purpose: the state written is `off`, not `selected`.
 * Everything starts selected, so the common case is that NOTHING needs
 * marking — and a null selection (no filter) then has nothing to paint at
 * all rather than needing all 23 lit up to look normal. It also means a
 * cluster only ever changes appearance when it is genuinely excluded.
 *
 * Both sources are written, so a name fades with its boundary.
 *
 * Clears every feature-state first rather than diffing: 23 polygons is
 * nothing, and a diff would need the previous selection kept in sync
 * through reloads, tab switches and URL restores — three places it could
 * silently drift out of step with the picker it is supposed to mirror.
 *
 * @param {Set<string>|null} selected the clusters still in the filter;
 *   null means no filter, so nothing is faded.
 * @param {string[]} all every cluster on the map, needed because the ones
 *   to fade are the complement of `selected` and the filter only knows
 *   about clusters the loaded sales reach.
 */
export function setClusterSelection(map, selected, all) {
  if (!map?.getSource?.(CLUSTER_SRC)) return;
  for (const src of [CLUSTER_SRC, CLUSTER_LABEL_SRC]) {
    if (!map.getSource?.(src)) continue;
    try { map.removeFeatureState({ source: src }); } catch { /* source not ready */ }
  }
  // No filter: every boundary sits at its resting weight and nothing is
  // marked either way. This is the common case and it costs nothing.
  if (!selected) return;
  for (const name of all || []) {
    const state = selected.has(name) ? { on: true } : { off: true };
    for (const src of [CLUSTER_SRC, CLUSTER_LABEL_SRC]) {
      if (!map.getSource?.(src)) continue;
      try { map.setFeatureState({ source: src, id: String(name) }, state); }
      catch { /* a name with no polygon simply doesn't change */ }
    }
  }
}

/**
 * Wire click-to-toggle and hover on the cluster fill.
 *
 * `isArmed(name)` decides, per cluster, whether this picker takes the
 * click — the caller answers "yes" only on the Sales tab and only for a
 * cluster the loaded sales actually reach. `onToggle(name)` does the work.
 *
 * The picker stands down when a measurement or a draw tool owns the
 * pointer, and whenever a parcel or a sale is drawn at that point: these
 * boundaries are the lowest vector layer on the map and MapLibre fires
 * every layer's handler under the cursor, so a click aimed at a sale must
 * not also re-filter the whole comp set behind it.
 */
export function wireClusterPicker(map, onToggle, { isArmed } = {}) {
  clusterPickerOwns = (name) => {
    try { return Boolean(isArmed?.(name)); } catch { return false; }
  };
  const contentOwns = (point) => parcelAt(map, point);
  let hovered = null;
  const dropHover = () => {
    if (hovered != null) {
      try { map.setFeatureState({ source: CLUSTER_SRC, id: hovered }, { hover: false }); } catch { /* gone */ }
      hovered = null;
    }
  };
  map.on('mousemove', CLUSTER_FILL, (e) => {
    const name = e.features?.[0]?.properties?.cluster;
    if (name == null || !clusterPickerOwns(String(name)) || contentOwns(e.point)) { dropHover(); return; }
    if (hovered !== String(name)) {
      dropHover();
      hovered = String(name);
      try { map.setFeatureState({ source: CLUSTER_SRC, id: hovered }, { hover: true }); } catch { /* gone */ }
    }
  });
  map.on('mouseleave', CLUSTER_FILL, dropHover);
  // Through onLayerClick, not map.on, so the measure/draw gate runs exactly
  // once for this click. Calling clickOwnedByTool here as well would invoke
  // shapeClickHandled a SECOND time and flip a committed shape's
  // Include/Exclude twice on the one click.
  onLayerClick(map, CLUSTER_FILL, (e) => {
    const name = e.features?.[0]?.properties?.cluster;
    if (name == null || !clusterPickerOwns(String(name))) return;
    if (contentOwns(e.point)) return;
    onToggle?.(String(name));
  });
}

function onLayerClick(map, layerId, handler) {
  map.on('click', layerId, (e) => {
    if (clickOwnedByTool(map, e)) return;
    handler(e);
  });
}
import {
  CITYWIDE_PARCELS_LINE_STYLES,
  applyCitywideParcelsBasemapStyle,
} from './lib/citywideParcelsStyle.js';
import { formatDollars } from './lib/cells.js';
import { pucOverrideUrl } from './lib/links.js';
import { buildingLines, saleLines } from './lib/salePopupLines.js';
import { assessFillOpacity } from './lib/assessFillOpacity.js';
import { properCaseAddress } from './lib/addressFormat.js';
import { openPermitsDialog } from './permitsDialog.js';
import { parseCivicAddress, sameStreet } from './lib/ppdPermits.js';
import { fetchPermitsAtAddress } from './soda.js';
import { permitCounts, countLabel } from './lib/permitCounts.js';
import { reachHold } from './lib/hoverReach.js';
import { openSalesHistory, salesHistoryAvailable } from './salesHistoryDialog.js';
import { keptParcels } from './lib/keptParcels.js';

/** The subject parcel's colour: outline, marker, radius ring, legend. */
export const SUBJECT_RED = '#d32f2f';
// Kept parcels (sidebar cart) outline; matches .kept-tray in style.css.
export const KEPT_MAGENTA = '#c026d3';
import {
  INLINE_SLOT, badgeRadius, calloutOffset, inlineBadgeFits, solveCalloutSlots,
} from './lib/calloutPlacement.js';
import { obliqueViewerUrl } from './lib/obliqueCapture.js';

// mapbox-gl-draw was written against the Mapbox GL `mapboxgl-*` DOM
// class names; MapLibre uses `maplibregl-*`. Patch the lookup table
// before construction so the control mounts cleanly into MapLibre's
// control container (and inherits our `.maplibregl-ctrl-group` styling).
MapboxDraw.constants.classes.CANVAS         = 'maplibregl-canvas';
MapboxDraw.constants.classes.CONTROL_BASE   = 'maplibregl-ctrl';
MapboxDraw.constants.classes.CONTROL_PREFIX = 'maplibregl-ctrl-';
MapboxDraw.constants.classes.CONTROL_GROUP  = 'maplibregl-ctrl-group';
MapboxDraw.constants.classes.ATTRIBUTION    = 'maplibregl-ctrl-attrib';

// Register the pmtiles:// protocol so MapLibre can read vector tiles
// from a single .pmtiles archive.
// Idempotent — addProtocol() simply replaces if already registered.
maplibregl.addProtocol('pmtiles', fillMissingTiles(new Protocol().tile));

/**
 * Where the citywide-parcels archive is fetched from. Generated offline by
 * r/build_parcel_tiles.R + tippecanoe; see the REPLICATION_GUIDE.
 *
 * This is an absolute R2 origin, not a static asset beside the app, and the
 * distinction is a billing one. The archive is ~120 MB. Shipping it in
 * web/public/ meant Vite copied it into dist/ and Vercel stored a fresh copy
 * for EVERY retained deployment — at ~65 deploys/month that is ~8 GB/month of
 * deployment storage, which is what exhausted the 10 GB free tier in 2026-09.
 * R2 stores it once, and charges nothing for egress.
 *
 * Overridable via VITE_PARCEL_TILES_URL, the same escape hatch the ortho and
 * basemap archives above use — set it to '/parcels.pmtiles' in web/.env.local
 * to work against a local copy. Any host must support HTTP Range requests and
 * CORS, and an absolute origin must also appear in `connect-src` in
 * vercel.json's CSP.
 */
const PARCEL_TILES_URL =
  (() => { try { return import.meta.env.VITE_PARCEL_TILES_URL; } catch { return undefined; } })()
  || 'https://wpgmaps.jksmaps.com/wpg-assessment-parcels.pmtiles';

const CITYWIDE_PARCELS_URL = `pmtiles://${PARCEL_TILES_URL}`;

/** Where the archive is expected, for error messages and diagnostics. */
export function parcelTilesUrl() { return PARCEL_TILES_URL; }

// Streets basemap: a Manitoba cut of the Protomaps daily OSM build
// (https://docs.protomaps.com/basemaps/downloads), extracted with
// `pmtiles extract --bbox` and uploaded to the wpg-ortho R2 bucket next
// to the aerial years. Override for local work (e.g. the Protomaps demo
// planet archive) with VITE_BASEMAP_PMTILES_URL in web/.env.local.
const BASEMAP_PMTILES_URL =
  (() => { try { return import.meta.env.VITE_BASEMAP_PMTILES_URL; } catch { return undefined; } })()
  || 'https://wpgmaps.jksmaps.com/basemap-manitoba.pmtiles';

// The basemap's own layer stack, generated by @protomaps/basemaps for the
// "light" flavor (the closest match to the Positron look the app was
// designed on). Two adjustments:
//   - ids are prefixed `pm-` so none can collide with an app layer
//     (Protomaps ships plain ids like `water` and `buildings`);
//   - "Noto Sans Medium" becomes "Open Sans Semibold", because the glyph
//     server the app already uses (demotiles.maplibre.org) has no Medium
//     stack and a missing stack silently drops every label that uses it.
//     text-font can be an expression, hence the JSON round-trip.
// Every layer starts visible; the basemap menu flips the whole set via
// STREETS_LAYER_IDS.
const STREETS_LAYERS = protomapsLayers('protomaps', namedFlavor('light'), { lang: 'en' })
  .map((layer) => {
    const remapped = JSON.parse(
      JSON.stringify(layer).replaceAll('"Noto Sans Medium"', '"Open Sans Semibold"'),
    );
    return {
      ...remapped,
      id: `pm-${layer.id}`,
      layout: { ...(remapped.layout || {}), visibility: 'visible' },
    };
  });
export const STREETS_LAYER_IDS = STREETS_LAYERS.map((l) => l.id);

const WINNIPEG_CENTER = [-97.14, 49.89];

// Parcel-number badge colour, matched to the Manitoba app so a Winnipeg
// and a Manitoba exhibit sitting side by side in one report read as the
// same convention. Deep red, chosen to stay legible over both the cream
// streets basemap and the dark aerial imagery.
const PARCEL_NUM_COLOR = 'rgb(149, 18, 30)';

/*
 * Assessment-result highlight, matched to the Manitoba app so a Winnipeg
 * and a Manitoba exhibit read identically side by side in one report.
 *
 * Both values are shared by the dashed colour line and its solid black
 * underlay. The two MUST stay in lockstep: the underlay exists to show
 * through the dashes, so any width difference turns it into a casing
 * around the yellow instead of alternating with it.
 *
 * `groupHover` is set on every parcel of a multi-parcel sale when the
 * cursor enters any one of them, so a hovered transaction lifts as a
 * whole rather than one lot at a time.
 */
const ASSESS_LINE_WIDTH = [
  'case',
  ['boolean', ['feature-state', 'groupHover'], false],
  3.0,
  2.0,
];
// Fill opacity is resolved by lib/assessFillOpacity.js from the two
// overlay states that both need the yellow out of the way: Water
// Influence (opacity 0 — it repaints the same polygons) and Zoning:
// Shaded (a faint wash, so the district colours read through the result
// parcels instead of being swamped by the highlight). Module state here;
// setWaterInfluenceVisible / setZoningMode update it and re-apply.
const assessFillState = { waterOn: false, zoningShaded: false, zoningSelection: false };
// Zoning: Selection paints the result parcels in their district colour, so
// the fill has to be strong enough to read as that colour (the normal 30%
// yellow wash would tint every swatch toward the basemap).
const ASSESS_FILL_ZONE_SELECTION = 0.7;
function applyAssessFillOpacity(map) {
  if (!map.getLayer('assess-context-fill')) return;
  // The single-result pin stands in for the shape, so the fill stays out
  // of sight while it is up, whatever the overlays would otherwise want.
  let opacity;
  if (map._resultPinOn) opacity = 0;
  else if (assessFillState.zoningSelection && !assessFillState.waterOn) opacity = ASSESS_FILL_ZONE_SELECTION;
  else opacity = assessFillOpacity(assessFillState);
  map.setPaintProperty('assess-context-fill', 'fill-opacity', opacity);
}

// The result-parcel fill's normal colour: the sale category on a sale, the
// Manitoba yellow on everything else. Shared by the layer definition and
// setParcelZoneColoring's reset so the two cannot drift.
const ASSESS_FILL_COLOR = ['coalesce', ['get', '_catColor'], '#ffea00'];

/**
 * Zoning: Selection. Paint each result parcel in the colour of its own
 * zoning district (`zoning_top1`, the area-dominant code the enrichment
 * join stamps on), or restore the normal fill when `pairs` is empty/null.
 * `pairs` is a flat [code, colour, code, colour, ...] list built from
 * ZONING_PALETTE, so parcel colours match the legend swatches.
 */
export function setParcelZoneColoring(map, pairs) {
  const on = Array.isArray(pairs) && pairs.length >= 2;
  assessFillState.zoningSelection = on;
  if (!map.getLayer('assess-context-fill')) return;
  map.setPaintProperty('assess-context-fill', 'fill-color', on
    ? ['match', ['to-string', ['get', 'zoning_top1']], ...pairs, '#ffea00']
    : ASSESS_FILL_COLOR);
  applyAssessFillOpacity(map);
}

// Categorical fill colors keyed off the dataset's `map_colour` field. Values
// taken from a $group=map_colour query against dxrp-w6re — 13 categories
// covering ~99% of city zones, with a neutral grey fallback for anything
// that gets added later. Tuned to read clearly under a 0.4 alpha overlay.
// Exported so main.js can render the floating legend with matching swatches.
export const ZONING_PALETTE = [
  'Single Family Residential',  '#fff4a3',
  'Two Family Residential',     '#ffd9a0',
  'Multi-Family Residential',   '#f5b97d',
  'Commercial',                 '#f08d8d',
  'Parks and Recreation',       '#9ccc9c',
  'Industrial',                 '#b5b0cc',
  'Agricultural',               '#e0d596',
  'Rural Residential',          '#d9c8a3',
  'Multi-Use Sector',           '#c8a2c8',
  'Character Sector',           '#d2b5dc',
  'Downtown Living Sector',     '#ffab80',
  'Educational & Institutional','#a3c4e8',
  'Riverbank Sector',           '#99c5c5',
];

const TRAFFIC_VOLUME_VALUE = ['to-number', ['get', 'avg_daily_volume'], 0];
const TRAFFIC_COLOR_EXPR = [
  'interpolate',
  ['linear'],
  TRAFFIC_VOLUME_VALUE,
  0,     '#4f9d69',
  5000,  '#d6c94f',
  15000, '#e59a3d',
  30000, '#d45a43',
  60000, '#7b3f98',
];
const TRAFFIC_LINE_WIDTH_EXPR = [
  'interpolate',
  ['linear'],
  TRAFFIC_VOLUME_VALUE,
  0,     1.5,
  5000,  2.5,
  15000, 4,
  30000, 6,
  60000, 9,
];
const TRAFFIC_LINE_CASING_WIDTH_EXPR = [
  'interpolate',
  ['linear'],
  TRAFFIC_VOLUME_VALUE,
  0,     3.5,
  5000,  4.5,
  15000, 6,
  30000, 8,
  60000, 11,
];
const TRAFFIC_POINT_RADIUS_EXPR = [
  'interpolate',
  ['linear'],
  TRAFFIC_VOLUME_VALUE,
  0,     4,
  5000,  6,
  15000, 8,
  30000, 11,
  60000, 14,
];

const DWELLING_COUNT_EXPR = ['to-number', ['get', 'dwelling_unit_count'], 1];
const DWELLING_COLOR_EXPR = [
  'step', DWELLING_COUNT_EXPR,
  '#2563eb',
  5,  '#7c3aed',
  20, '#dc2626',
  50, '#7f1d1d',
];
const DWELLING_MULTI_RADIUS_EXPR = [
  'step', DWELLING_COUNT_EXPR,
  7,
  5,  9,
  20, 12,
  50, 15,
];
const DWELLING_LAYER_IDS = [
  'dwelling-units-single-label',
  'dwelling-units-multi-circle',
  'dwelling-units-multi-label',
  'dwelling-condo-circle',
  'dwelling-condo-label',
];

// Two basemap sources stacked under one style — only one is visible at a
// time. Lets the user flip between the default light street map and an
// Esri-hosted aerial without re-creating the map. Esri World Imagery is
// free for non-commercial / appraisal-research use and requires no key.
const BASEMAP_STYLE = {
  version: 8,
  // Public glyph server for symbol-layer text (zoning code labels).
  // demotiles.maplibre.org is MapLibre's official demo CDN and is the most
  // reliable free option. Available stacks include "Open Sans Semibold".
  glyphs: 'https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf',
  // Road shields, one-way arrows and POI icons for the Protomaps streets
  // layers. Copied from protomaps/basemaps-assets (sprites/v4/light) into
  // web/public/basemap-sprites/ so the deploy is self-contained. MapLibre
  // wants an absolute sprite URL.
  sprite: `${window.location.origin}/basemap-sprites/light`,
  sources: {
    protomaps: {
      type: 'vector',
      url: `pmtiles://${BASEMAP_PMTILES_URL}`,
      attribution:
        '<a href="https://protomaps.com">Protomaps</a> &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    },
    'esri-imagery': {
      type: 'raster',
      tiles: [
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      ],
      tileSize: 256,
      // Deepest tile level fetched; past it MapLibre stretches z19 tiles
      // (the Manitoba app's fix, 2026-11-25). Esri serves z20 beyond the
      // built-up city as grey "Map data not yet available" placeholders, and
      // with 256 px tiles on MapLibre's 512 px grid a camera at z19 already
      // asks for z20. The city itself has real z20-21, so satellite there is
      // a little softer past z19; the City aerials are the sharp close-up.
      maxzoom: 19,
      attribution:
        'Imagery &copy; Esri, Maxar, Earthstar Geographics, and the GIS User Community',
    },
    // Transparent reference overlays for imagery views. Satellite uses both
    // Esri transportation and place/boundary labels. City aerials use only the
    // place/boundary layer; their road overlay comes from Winnipeg's current
    // vector Road Network instead (loaded by main.js on aerial entry).
    'esri-transportation': {
      type: 'raster',
      tiles: [
        'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}',
      ],
      tileSize: 256,
      attribution: 'Transportation &copy; Esri',
    },
    'esri-reference': {
      type: 'raster',
      tiles: [
        'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
      ],
      tileSize: 256,
      attribution: 'Reference &copy; Esri',
    },
  },
  layers: [
    // Protomaps streets is the default. Satellite (imagery + the two
    // transparent label overlays) starts hidden; the basemap
    // toggle in the top-right swaps them in lockstep. Explicit
    // `visibility: 'visible' / 'none'` on every layer so
    // getLayoutProperty returns a real string on first click.
    ...STREETS_LAYERS,
    {
      id: 'esri-imagery',
      type: 'raster',
      source: 'esri-imagery',
      minzoom: 0,
      // The map's own max zoom. At 20 the layer switched off, so Satellite
      // went blank when zoomed right in (2026-11-25); the source's maxzoom
      // above stretches z19 tiles instead.
      maxzoom: 22,
      layout: { visibility: 'none' },
    },
    {
      id: 'esri-transportation',
      type: 'raster',
      source: 'esri-transportation',
      minzoom: 0,
      maxzoom: 20,
      layout: { visibility: 'none' },
    },
    {
      id: 'esri-reference',
      type: 'raster',
      source: 'esri-reference',
      minzoom: 0,
      maxzoom: 20,
      layout: { visibility: 'none' },
    },
  ],
};

// City of Winnipeg aerial ORTHO basemaps (7.5 cm; 20 cm in 2005 and 2009; year-stamped) as an optional
// THIRD basemap. Each year is built offline from the City's whole-city ECW
// mosaic (r/build_ortho_tiles.ps1) and hosted as its own raster PMTiles archive
// on Cloudflare R2 (one bucket, wpg-ortho-<year>.pmtiles). When the basemap
// control is on Aerial, a year picker switches between the years below.
//
// ORTHO_YEARS is NEWEST FIRST — the first entry is the default aerial year.
// Add a year: build + upload wpg-ortho-<year>.pmtiles to the bucket, then add
// the year here keeping the list newest-first (prepend a newer year, append an
// older one; same R2 host, so no vercel.json CSP change needed).
// Empty ⇒ the control stays a 2-state streets<->satellite toggle (ships inert).
//
// This list and the bucket are checked against each other quarterly by
// r/refresh_assets.ps1 (see r/lib_ortho.ps1), which emails if a year listed
// here has no archive — that year renders a BLANK basemap, silently — or if an
// archive exists that nobody listed. So forgetting either half of the two-step
// is noticed, but it is still two steps: don't rely on the check as the
// reminder.
const ORTHO_R2_BASE = 'https://wpgmaps.jksmaps.com';
export const ORTHO_YEARS = [2026, 2024, 2021, 2018, 2016, 2014, 2012, 2009, 2005];
// Archives stop at z20 unless listed here: the 20 cm years are built to z19.
// r/lib_ortho.ps1 reads this line too, for the quarterly zoom-range check.
const ORTHO_MAX_ZOOM = { 2009: 19, 2005: 19 };
export const ORTHO_YEAR = ORTHO_YEARS[0]; // newest; kept for single-year references
/** The MapLibre raster source for one aerial year; also used by the Compare
 *  Aerial Years panels (aerialCompareDialog.js). */
export function orthoSource(year) {
  return {
    type: 'raster',
    url: `pmtiles://${ORTHO_R2_BASE}/wpg-ortho-${year}.pmtiles`,
    tileSize: 256,
    // The archives span z12–z20 (z19 for the 20 cm years). Declare the range
    // so MapLibre overzooms the deepest tiles rather than requesting tiles
    // the pmtiles protocol answers with null (which blanks the layer), and
    // doesn't fetch below z12 — where the Esri imagery shows through.
    minzoom: 12,
    maxzoom: ORTHO_MAX_ZOOM[year] ?? 20,
    attribution: `Aerial imagery &copy; City of Winnipeg ${year}`,
  };
}
if (ORTHO_YEARS.length) {
  // Every ortho layer sits above the Esri imagery (which shows through beyond
  // the City extent / when overzoomed) and below the two transparent label
  // layers, so place + road names stay legible. Only one is ever visible.
  const insertAt = BASEMAP_STYLE.layers.findIndex((l) => l.id === 'esri-transportation');
  ORTHO_YEARS.forEach((year, i) => {
    BASEMAP_STYLE.sources[`ortho-${year}`] = orthoSource(year);
    BASEMAP_STYLE.layers.splice(insertAt < 0 ? BASEMAP_STYLE.layers.length : insertAt + i, 0, {
      id: `ortho-${year}`, type: 'raster', source: `ortho-${year}`, layout: { visibility: 'none' },
    });
  });
}

// mapbox-gl-draw style spec for the measurement tool. High-contrast
// orange (#ff4d00) reads cleanly on both the cream CARTO Positron
// streets basemap and the dark Esri imagery; white halo around each
// vertex keeps the click-targets visible. A single set of unfiltered
// styles per geometry kind avoids the active/inactive-filter
// rendering gap mapbox-gl-draw's default theme has on MapLibre 4.x.
const MEASURE_DRAW_COLOR = '#ff4d00';
const MEASURE_DRAW_STYLES = [
  {
    id: 'gl-draw-polygon-fill',
    type: 'fill',
    filter: ['all', ['==', '$type', 'Polygon']],
    paint: {
      'fill-color': MEASURE_DRAW_COLOR,
      'fill-outline-color': MEASURE_DRAW_COLOR,
      'fill-opacity': 0.18,
    },
  },
  {
    id: 'gl-draw-polygon-stroke',
    type: 'line',
    filter: ['all', ['==', '$type', 'Polygon']],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': MEASURE_DRAW_COLOR, 'line-width': 2 },
  },
  {
    id: 'gl-draw-line',
    type: 'line',
    filter: ['all', ['==', '$type', 'LineString']],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': MEASURE_DRAW_COLOR, 'line-width': 2 },
  },
  {
    id: 'gl-draw-vertex-halo',
    type: 'circle',
    filter: ['all', ['==', 'meta', 'vertex'], ['==', '$type', 'Point']],
    paint: {
      'circle-radius': 6,
      'circle-color': '#fff',
      'circle-stroke-width': 1,
      'circle-stroke-color': MEASURE_DRAW_COLOR,
    },
  },
  {
    id: 'gl-draw-vertex',
    type: 'circle',
    filter: ['all', ['==', 'meta', 'vertex'], ['==', '$type', 'Point']],
    paint: { 'circle-radius': 3.5, 'circle-color': MEASURE_DRAW_COLOR },
  },
  {
    id: 'gl-draw-midpoint',
    type: 'circle',
    filter: ['all', ['==', 'meta', 'midpoint'], ['==', '$type', 'Point']],
    paint: {
      'circle-radius': 3,
      'circle-color': MEASURE_DRAW_COLOR,
      'circle-opacity': 0.55,
    },
  },
];

export function initMap(container, { onFeatureClick, onBasemapChange, onLocate } = {}) {
  const map = new maplibregl.Map({
    container,
    style: BASEMAP_STYLE,
    center: WINNIPEG_CENTER,
    zoom: 11,
    attributionControl: { compact: true },
    // Keep the WebGL framebuffer readable so canvas.toDataURL() works
    // for the "Generate Static Map" feature. Small perf cost on
    // continuous interaction; fine for our scale.
    canvasContextAttributes: { preserveDrawingBuffer: true },
  });

  // Expose for debugging in any environment. Lets the dev console (or
  // the Chrome MCP) inspect the map source data, layers, and viewport
  // when troubleshooting why a search isn't highlighting expected
  // parcels. Harmless side effect — just a global reference.
  window._map = map;

  map.on('error', (e) => {
    console.error('[map error]', e?.error?.message || e, e);
  });

  // Half-step zoom buttons (ported from Manitoba): a whole level is too
  // coarse between "the block" and "the lot".
  map.addControl(new FineZoomControl(), 'top-right');
  // "Use my location": flies to the GPS fix, follows the user, and hands
  // the fix to main.js once so it can switch on the citywide parcel
  // fabric and tuck the phone sheet away.
  addLocateControl(map, { onLocated: onLocate });
  map.addControl(new BasemapMenuControl(onBasemapChange), 'top-right');
  // Distance / area measurement tool. mapbox-gl-draw owns the
  // in-progress geometry; MeasureControl wraps it in a small panel
  // with mode switches and a live readout. Explicit unfiltered
  // styles (above) sidestep the active/inactive split that breaks
  // vertex rendering on MapLibre 4.x with mapbox-gl-draw's default
  // theme.
  const measureSnap = new MeasureSnap(map);
  const measureDraw = new MapboxDraw({
    displayControlsDefault: false,
    controls: {},
    styles: MEASURE_DRAW_STYLES,
    modes: snappingModes(MapboxDraw.modes, {
      snap: (e) => measureSnap.at(e.point),
      project: (c) => map.project(c),
      show: (hit) => measureSnap.show(hit),
    }),
  });
  map.addControl(measureDraw);
  map.addControl(new MeasureControl(measureDraw, measureSnap), 'top-right');

  // Area-selection draw tools. Deliberately NOT sharing the MapboxDraw
  // instance above — the measure tool owns its modes/styles/deleteAll
  // lifecycle and has already broken once on a neighbouring control's
  // change. Wired here, before setupLayers registers the layer popup
  // handlers, so drawShapes' general click handler runs first and can
  // mark an event consumed (see shapeClickHandled).
  initShapeDraw(map);

  const ready = new Promise((resolve) => {
    // MapLibre 4.x's 'load' event is unreliable — the Manitoba sister app
    // saw "never fires after 15 s" in dev (REFACTOR_NOTES §6), and a
    // hidden/headless tab can defer it indefinitely. Waiting on 'load'
    // alone left every mapReady.then(...) (overlay toggles, search
    // rendering on the map) queued forever with no error. Race several
    // triggers + a poll + a loud 30 s failsafe; setupLayers runs exactly
    // once, and a thrown "Style is not done loading" re-arms so the next
    // trigger retries.
    let setupDone = false;
    // DO NOT gate this on map.isStyleLoaded(). That predicate is true only when
    // the style spec has parsed AND every source in it reports loaded, and the
    // ortho pmtiles archives are sources that can fail to load: they are
    // fetched from Cloudflare R2, and a CORS rejection, an offline machine or
    // an outage leaves them permanently un-loaded. isStyleLoaded() then never
    // becomes true, this poll returns early forever, and the app sits on its
    // nine base style layers with all sixty-odd overlays missing — no parcels,
    // no zoning, no search highlight. The 30 s failsafe below could not rescue
    // it either, because it re-armed on a throw and every subsequent poll tick
    // hit this same early return.
    //
    // Reproduced 2026-08-24 by serving dev on a port the R2 bucket's CORS
    // policy does not allow: style._loaded true, isStyleLoaded() false forever,
    // getStyle().layers.length stuck at 9. addSource/addLayer only require
    // style._loaded, so setupLayers() would have succeeded the whole time.
    //
    // So: just attempt it. setupLayers() throws "Style is not done loading"
    // while the style spec is still parsing, runSetup() catches that and
    // re-arms, and the poll retries — which is what the retry was always for.
    // A slow or dead BASEMAP source must not be able to withhold the app.
    const trySetup = () => {
      if (setupDone || !map.style) return;
      runSetup();
    };
    const runSetup = () => {
      if (setupDone) return;
      setupDone = true;
      try {
        setupLayers();
        map.off('load', trySetup);
        map.off('idle', trySetup);
        map.off('styledata', trySetup);
        resolve();
      } catch (err) {
        console.warn('[map] layer setup failed; retrying on next style event', err);
        setupDone = false;
      }
    };
    map.on('load', trySetup);
    map.on('idle', trySetup);
    map.on('styledata', trySetup);
    const poll = setInterval(() => {
      if (setupDone) { clearInterval(poll); return; }
      trySetup();
    }, 250);
    // At 30 s, warn and force one attempt — but KEEP POLLING.
    //
    // This used to clearInterval(poll) here, on the theory that "a later
    // style event can still rescue it". It cannot. The forced runSetup()
    // throws "Style is not done loading" while the style is still
    // resolving, which resets setupDone and leaves the retry entirely to
    // the 'load'/'idle'/'styledata' handlers — and those do not fire
    // again reliably once the map has settled. Killing the poll therefore
    // removed the only dependable retry.
    //
    // Observed on production: a cold load left the map with its 9 base
    // style layers and NOTHING else — no parcel fill, no zoning, no
    // overlays — because the ortho pmtiles archives each need a
    // header fetch from R2 before the style counts as loaded, which can
    // exceed 30 s. Firing 'styledata' by hand afterwards immediately
    // built all 69 layers, confirming the setup code was fine and only
    // the retry had been switched off.
    setTimeout(() => {
      if (setupDone) return;
      console.warn('[map] style not loaded after 30 s — forcing layer setup; polling continues until it succeeds');
      runSetup();
    }, 30000);
    // Hard stop, so a genuinely broken style can't poll forever.
    setTimeout(() => {
      if (setupDone) return;
      clearInterval(poll);
      console.error('[map] layer setup never succeeded after 5 min — the map will show the basemap only');
    }, 300000);

    function setupLayers() {
      // Zoning layer goes in first so it draws *under* the parcel highlight.
      // OurWinnipeg policy-area overlays — three independent toggleable
      // layers stacked beneath the parcel highlights. Each is a single
      // small dataset (5-24 polygons), fetched whole and cached on first
      // toggle. Drawn in this order: Secondary Plans → Infill →
      // Malls/Corridors so the most-specific (Malls/Corridors PDO) sits
      // on top of the broader policy areas underneath.

      // Secondary Plans — combined Precincts (5) + Major Redevelopment
      // Sites (11). Two `plan_kind` shades so the user can distinguish
      // new-community precincts from major-infill redevelopment areas.
      // Labels use precinct_name when present (Precincts), else
      // feature_name (Major Redev sites).
      // OurWinnipeg policy areas (lib/ourWpgAreas.js): city-wide, so it goes
      // under every other policy boundary.
      map.addSource('ourwpg-areas', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addLayer({
        id: 'ourwpg-areas-fill', type: 'fill', source: 'ourwpg-areas',
        layout: { visibility: 'none' },
        paint: { 'fill-color': ourWpgColorExpression(), 'fill-opacity': 0.28 },
      });
      map.addLayer({
        id: 'ourwpg-areas-line', type: 'line', source: 'ourwpg-areas',
        layout: { visibility: 'none' },
        paint: { 'line-color': ourWpgColorExpression(), 'line-width': 1.5 },
      });
      map.addSource('secondary-plans', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addLayer({
        id: 'secondary-plans-fill', type: 'fill', source: 'secondary-plans',
        layout: { visibility: 'none' },
        paint: {
          'fill-color': [
            'match', ['get', 'plan_kind'],
            'Precinct',            '#8e6cb3',
            'Major Redevelopment', '#c47bd6',
            '#a07ec5',
          ],
          'fill-opacity': 0.18,
        },
      });
      map.addLayer({
        id: 'secondary-plans-line', type: 'line', source: 'secondary-plans',
        layout: { visibility: 'none' },
        paint: {
          'line-color': [
            'match', ['get', 'plan_kind'],
            'Precinct',            '#5a3d8a',
            'Major Redevelopment', '#7a3a92',
            '#5a3d8a',
          ],
          // 4px, matching the other policy boundaries. These carry a
          // heavier fill than the infill/airport pair and so depend on
          // the outline less, but a single weight across all four is
          // what makes them read as one family of overlay.
          'line-width': 4,
        },
      });
      map.addLayer({
        id: 'secondary-plans-label', type: 'symbol', source: 'secondary-plans',
        layout: {
          visibility: 'none',
          'text-field': [
            'coalesce',
            ['get', 'precinct_name'],
            ['get', 'feature_name'],
            '',
          ],
          'text-font': ['Open Sans Semibold'],
          'text-size': 13,
          'symbol-placement': 'point',
          'text-max-width': 9,
          'text-allow-overlap': false,
        },
        paint: {
          'text-color': '#3d255e',
          'text-halo-color': '#ffffff',
          'text-halo-width': 1.8,
        },
      });

      // Infill Guideline Area. One source, two kinds of feature (see
      // fetchInfillGuidelineArea in soda.js): the OurWPG Mature
      // Community envelope (kind 'outer', dashed green line, faint
      // wash) and the City's six-way Area 1 / Area 2 split (kind
      // 'class'), filled in the City Property Map's own colours so a
      // reader who knows that map recognises them. The class fills sit
      // under the outer line so the envelope still reads on top.
      map.addSource('infill-guideline', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addLayer({
        id: 'infill-guideline-fill', type: 'fill', source: 'infill-guideline',
        filter: ['==', ['get', 'kind'], 'outer'],
        layout: { visibility: 'none' },
        paint: { 'fill-color': '#5aa05a', 'fill-opacity': 0.10 },
      });
      map.addLayer({
        id: 'infill-class-fill', type: 'fill', source: 'infill-guideline',
        filter: ['==', ['get', 'kind'], 'class'],
        layout: { visibility: 'none' },
        // Colour comes off the feature (`fill`, from the City's legend)
        // rather than a match expression, so the trace and the map
        // cannot disagree. Keep the swatches in style.css in step.
        paint: { 'fill-color': ['coalesce', ['get', 'fill'], '#eff452'], 'fill-opacity': 0.35 },
      });
      map.addLayer({
        id: 'infill-class-line', type: 'line', source: 'infill-guideline',
        filter: ['==', ['get', 'kind'], 'class'],
        layout: { visibility: 'none' },
        paint: { 'line-color': ['coalesce', ['get', 'line'], '#9d9a1a'], 'line-width': 1, 'line-opacity': 0.8 },
      });
      map.addLayer({
        id: 'infill-guideline-line', type: 'line', source: 'infill-guideline',
        filter: ['==', ['get', 'kind'], 'outer'],
        layout: { visibility: 'none' },
        // 4px rather than the 2.5 the other policy outlines use: with a
        // 10% fill these two boundaries are carried entirely by their
        // outline, and at 2.5 over the aerial basemaps the dashes were
        // lost in the imagery. Wide enough to read on the dark aerials
        // without turning into a band on the light streets map.
        paint: { 'line-color': '#2e5e2e', 'line-width': 4, 'line-dasharray': [2, 2] },
      });

      // Airport Area (OurWPG Airport Area) — one polygon, amber. Tighter
      // than the name suggests: roughly 4 x 3 km around the airport
      // lands themselves (bbox -97.267/49.889 to -97.211/49.917), not a
      // broad swathe of the northwest quadrant. Faint fill and a
      // long-dash outline match the infill boundary's treatment so the
      // two read as the same class of thing — policy boundary, not
      // parcel edge — while the dash pattern and colour keep them
      // apart when both are on.
      //
      // This is the OurWinnipeg/Complete Communities POLICY area. It is
      // not the Airport PDO (a zoning-by-law overlay) and not the
      // provincial Airport Vicinity Protection Area, which is the one
      // that actually restricts residential development by noise
      // proximity. The three are easy to conflate and the popup says so.
      map.addSource('airport-area', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addLayer({
        id: 'airport-area-fill', type: 'fill', source: 'airport-area',
        layout: { visibility: 'none' },
        paint: { 'fill-color': '#d89a3a', 'fill-opacity': 0.10 },
      });
      map.addLayer({
        id: 'airport-area-line', type: 'line', source: 'airport-area',
        layout: { visibility: 'none' },
        // 4px, matching infill-guideline-line — same reason, same fill
        // opacity. Keep the two in step: they are the pair of faint-fill
        // policy boundaries and should read as one convention.
        paint: { 'line-color': '#8a5a12', 'line-width': 4, 'line-dasharray': [6, 2] },
      });

      // Downtown Boundary (c26m-yeye): the CentrePlan 2050 plan area. Same
      // faint-fill, dashed-outline convention as the other policy
      // boundaries, in navy.
      map.addSource('downtown-boundary', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addLayer({
        id: 'downtown-boundary-fill', type: 'fill', source: 'downtown-boundary',
        layout: { visibility: 'none' },
        paint: { 'fill-color': '#1e40af', 'fill-opacity': 0.08 },
      });

      // CentrePort Canada, both halves (Jason, 2026-12-07): the City of
      // Winnipeg part from CentrePort's own interactive map, in teal (it
      // overlaps the Airport Area, so teal with a long dash keeps the two
      // apart), and the Rosser part, the Inland Port SPA (M.R. 48/2016),
      // in the Manitoba app's violet. web/scripts/build-centreport-geojson.mjs;
      // soda.fetchCentrePort tags each feature `part`.
      const cpColor = (wpg, rosser) => ['match', ['get', 'part'], 'rosser', rosser, wpg];
      map.addSource('centreport', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addLayer({
        id: 'centreport-fill', type: 'fill', source: 'centreport',
        layout: { visibility: 'none' },
        paint: { 'fill-color': cpColor('#0d9488', '#6d28d9'), 'fill-opacity': 0.10 },
      });
      map.addLayer({
        id: 'centreport-line', type: 'line', source: 'centreport',
        layout: { visibility: 'none' },
        paint: { 'line-color': cpColor('#0f766e', '#6d28d9'), 'line-width': 4, 'line-dasharray': [4, 2] },
      });

      // Malls and Corridors PDO (combined: Regional Mixed Use Centre +
      // Urban Mixed Use Corridor + Regional Mixed Use Corridor). Each
      // sub-kind gets its own colour via a `pdo_kind` match expression.
      map.addSource('malls-corridors', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addLayer({
        id: 'malls-corridors-fill', type: 'fill', source: 'malls-corridors',
        layout: { visibility: 'none' },
        paint: {
          'fill-color': [
            'match',
            ['get', 'pdo_kind'],
            'Mall',              '#2c8aa8',
            'Urban Corridor',    '#4fb3c7',
            'Regional Corridor', '#1f6680',
            '#5fa8b8',
          ],
          'fill-opacity': 0.22,
        },
      });
      map.addLayer({
        id: 'malls-corridors-line', type: 'line', source: 'malls-corridors',
        layout: { visibility: 'none' },
        paint: {
          'line-color': '#0e3848',
          // 4px, matching the other policy boundaries.
          //
          // NOT visually verified (Jason chose to ship without it). The
          // corridors are thin strips along arterials, so a 4px outline
          // on both sides takes up a real share of the polygon's width;
          // at low zoom they may read as solid lines rather than bands.
          // If they do, drop the corridors back to 2-3px and let colour
          // carry the family resemblance instead of weight — the malls
          // and the plan areas are large polygons and are unaffected
          // either way.
          'line-width': 4,
        },
      });

      // Schedule AC Map 2 — the 800 m frequent-transit walkshed from the
      // Winnipeg Zoning By-law (added by By-law 59/2025). One
      // MultiPolygon, shipped as static GeoJSON under /public by
      // web/scripts/build-walkshed-geojson.mjs. The colours are the
      // City's own from the legacy Property Map legend (fill #F9DBF4,
      // outline #E2A0F6) so a reader who has seen the City map
      // recognises it; the outline is darkened a step so it survives
      // the aerial basemaps, and dashed so it reads as a policy
      // boundary like infill / airport rather than a parcel edge.
      map.addSource('transit-walkshed', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addLayer({
        id: 'transit-walkshed-fill', type: 'fill', source: 'transit-walkshed',
        layout: { visibility: 'none' },
        paint: { 'fill-color': '#e2a0f6', 'fill-opacity': 0.18 },
      });
      map.addLayer({
        id: 'transit-walkshed-line', type: 'line', source: 'transit-walkshed',
        layout: { visibility: 'none' },
        // 4px like the other policy boundaries; short dash so it is
        // distinct from infill (2,2) and airport (6,2) when stacked.
        paint: { 'line-color': '#8a3fa8', 'line-width': 4, 'line-dasharray': [1, 1.5] },
      });

      // District Planners — the six City planning districts with the
      // planner's contact in the popup. Red outline as on the City map
      // (it draws no fill), plus a faint per-district tint so a click
      // target exists and the districts tell apart at a glance, and the
      // district name at the centroid.
      map.addSource('district-planners', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addLayer({
        id: 'district-planners-fill', type: 'fill', source: 'district-planners',
        layout: { visibility: 'none' },
        paint: {
          'fill-color': [
            'match', ['get', 'division'],
            '1', '#e07070',
            '2', '#e0a070',
            '3', '#c9b84a',
            '4', '#70b070',
            '5', '#7090d0',
            'DOWNTOWN', '#b070c0',
            '#999999',
          ],
          'fill-opacity': 0.10,
        },
      });
      map.addLayer({
        id: 'district-planners-line', type: 'line', source: 'district-planners',
        layout: { visibility: 'none' },
        paint: { 'line-color': '#c0392b', 'line-width': 2.5 },
      });
      map.addLayer({
        id: 'district-planners-label', type: 'symbol', source: 'district-planners',
        layout: {
          visibility: 'none',
          'text-field': ['get', 'name'],
          'text-font': ['Open Sans Semibold'],
          'text-size': 13,
          'symbol-placement': 'point',
          'text-max-width': 9,
          'text-allow-overlap': false,
        },
        paint: { 'text-color': '#7a1f14', 'text-halo-color': '#ffffff', 'text-halo-width': 1.8 },
      });

      // Transit overlays (routes + stops). Both source FCs ship as
      // static GeoJSON under /public, generated from the Winnipeg
      // Transit GTFS feed by web/scripts/build-transit-geojson.mjs.
      // Routes carry an official route_color property; stops carry
      // stop_code / stop_name / routes for the click popup.
      // Winnipeg Transit publishes its GTFS feed under the Open Data Commons
      // PDDL 1.0 (LICENCE file in the zip): no credit required, given anyway.
      const transitCredit = 'Transit: Winnipeg Transit GTFS (<a href="https://opendatacommons.org/licenses/pddl/" target="_blank" rel="noreferrer">PDDL</a>)';
      map.addSource('transit-routes', { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, attribution: transitCredit });
      map.addSource('transit-stops', { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, attribution: transitCredit });
      map.addLayer({
        id: 'transit-routes-line', type: 'line', source: 'transit-routes',
        layout: { visibility: 'none', 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': ['coalesce', ['get', 'route_color'], '#6b7280'],
          'line-width': [
            'interpolate', ['linear'], ['zoom'],
            10, 1.2,
            13, 2.0,
            16, 3.4,
            18, 4.4,
          ],
          'line-opacity': 0.85,
        },
      });
      // Route numbers along the lines (2026-12-21, for the Addenda Pack
      // transit map; on screen too whenever Transit is on), in the route's
      // own colour on a white halo. Shares the transit-routes source, so
      // setOverlayVisible switches it with the lines.
      map.addLayer({
        id: 'transit-routes-label', type: 'symbol', source: 'transit-routes',
        minzoom: 13,
        layout: {
          visibility: 'none',
          'symbol-placement': 'line',
          'symbol-spacing': 260,
          'text-field': ['get', 'route_short_name'],
          'text-font': ['Open Sans Semibold'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 13, 10, 16, 12.5],
          'text-keep-upright': true,
          'text-padding': 4,
        },
        paint: {
          'text-color': ['coalesce', ['get', 'route_color'], '#374151'],
          'text-halo-color': '#ffffff',
          'text-halo-width': 2,
        },
      });
      map.addLayer({
        id: 'transit-stops-halo', type: 'circle', source: 'transit-stops',
        layout: { visibility: 'none' },
        minzoom: 12,
        paint: {
          'circle-radius': [
            'interpolate', ['linear'], ['zoom'],
            12, 2.5,
            15, 4.0,
            18, 6.0,
          ],
          'circle-color': '#ffffff',
          'circle-opacity': 0.95,
          'circle-stroke-color': '#1f2937',
          'circle-stroke-width': 1,
        },
      });
      map.addLayer({
        id: 'transit-stops-circle', type: 'circle', source: 'transit-stops',
        layout: { visibility: 'none' },
        minzoom: 13,
        paint: {
          'circle-radius': [
            'interpolate', ['linear'], ['zoom'],
            13, 1.4,
            16, 2.4,
            18, 3.4,
          ],
          'circle-color': '#0064b1',
          'circle-opacity': 1,
        },
      });

      // Neighbourhood overlays — two source FCs ship as static
      // GeoJSON under /public, processed by
      // build-neighbourhoods-geojson.mjs. The user-facing button
      // cycles Off -> Clusters -> Neighbourhoods -> Off.
      map.addSource('wpg-neighbourhoods', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      // promoteId makes the cluster NAME the feature id, so feature-state
      // can be set straight from the filter's selection without keeping a
      // name -> index map in sync with every reload. The 23 names are
      // unique, which is what makes this safe.
      map.addSource('wpg-neighbourhood-clusters', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
        promoteId: 'cluster',
      });
      // Same promoteId as the polygons: the label points carry `cluster`
      // (buildLabelPointFc copies it), so the NAME can fade with its
      // boundary. Without this the outlines would dim on deselection while
      // the names stayed at full strength — the loudest thing on the layer
      // still shouting about a cluster that is no longer contributing.
      map.addSource('wpg-neighbourhood-cluster-labels', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
        promoteId: 'cluster',
      });
      map.addSource('wpg-neighbourhood-labels', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addLayer({
        id: 'neighbourhood-clusters-fill', type: 'fill', source: 'wpg-neighbourhood-clusters',
        layout: { visibility: 'none' },
        paint: {
          'fill-color': '#64748b',
          // This layer is ALWAYS on over the Sales tab, so its resting
          // state has to be a whisper — the sales and parcels inside it
          // are what is being read, and a tint strong enough to notice is
          // a tint strong enough to get in the way. Three states:
          //
          //   hover        — the only assertive one, so the cursor has
          //                  feedback that it is over something clickable
          //   selected     — the resting whisper (everything starts here)
          //   deselected   — fainter still: this cluster is contributing
          //                  no sales, and the map should say so quietly
          //                  rather than by disappearing, which would read
          //                  as a rendering failure.
          'fill-opacity': [
            'case',
            ['boolean', ['feature-state', 'hover'], false], 0.14,
            ['boolean', ['feature-state', 'off'], false], 0.015,
            0.05,
          ],
        },
      });
      map.addLayer({
        id: 'neighbourhood-clusters-line-casing', type: 'line', source: 'wpg-neighbourhood-clusters',
        layout: { visibility: 'none', 'line-join': 'round', 'line-cap': 'round' },
        // A white casing is what made these outlines pop off the basemap.
        // Kept, because without it the hairline disappears over dark
        // basemap features, but taken right down: its job now is
        // legibility, not emphasis.
        paint: {
          'line-color': '#ffffff',
          'line-width': 3.5,
          'line-opacity': [
            'case', ['boolean', ['feature-state', 'off'], false], 0.25, 0.45,
          ],
        },
      });
      map.addLayer({
        id: 'neighbourhood-clusters-line', type: 'line', source: 'wpg-neighbourhood-clusters',
        layout: { visibility: 'none', 'line-join': 'round' },
        paint: {
          // Slate rather than the old saturated blue: this is context, and
          // a coloured line competes with the zoning, transit and sale
          // colours that carry actual meaning.
          //
          // THREE states, not two. `on` is set only once a filter is
          // actually narrowing (see setClusterSelection), so:
          //
          //   no filter    — the resting line: dark slate at 2 px since
          //                  Jason asked for darker, thicker cluster lines
          //                  (2026-09-23); the old 1.3 px #94a3b8 hairline
          //                  was too faint to read
          //   on           — a filter is running and this one is IN it:
          //                  step up slightly, so what is still in play
          //                  reads at a glance
          //   off          — excluded: stay faint
          //
          // The resting and `on` weights are deliberately close. The point
          // is to notice the difference when scanning the city, not to
          // turn the backdrop into the loudest thing on the map again.
          'line-color': [
            'case',
            ['boolean', ['feature-state', 'off'], false], '#cbd5e1',
            ['boolean', ['feature-state', 'on'], false], '#1e293b',
            '#475569',
          ],
          'line-width': [
            'case',
            ['boolean', ['feature-state', 'off'], false], 0.8,
            ['boolean', ['feature-state', 'on'], false], 2.8,
            2,
          ],
          'line-opacity': [
            'case',
            ['boolean', ['feature-state', 'off'], false], 0.4,
            ['boolean', ['feature-state', 'on'], false], 0.95,
            0.85,
          ],
        },
      });
      map.addLayer({
        id: 'neighbourhood-clusters-label', type: 'symbol', source: 'wpg-neighbourhood-cluster-labels',
        layout: {
          visibility: 'none',
          'text-field': ['get', 'cluster'],
          // Still Semibold: the glyph server (demotiles.maplibre.org) is
          // only documented to carry that stack, and a missing fontstack
          // drops the labels silently rather than falling back. The weight
          // comes off through SIZE and COLOUR below instead — 23 names at
          // 20px in dark blue was the single loudest thing on a layer that
          // is now always on, and they are here to tell you where you are,
          // not to be read first.
          'text-font': ['Open Sans Semibold'],
          'text-size': [
            'interpolate', ['linear'], ['zoom'],
            9, 10,
            12, 13,
            15, 15,
          ],
          'text-anchor': 'center',
          'text-allow-overlap': false,
          'text-padding': 4,
          'symbol-placement': 'point',
        },
        paint: {
          // Darker to match the cluster lines (Jason, 2026-09-23): the old
          // #8a97a8 read washed out. Resting slate-700, in-filter slate-800,
          // excluded still faint.
          'text-color': [
            'case',
            ['boolean', ['feature-state', 'off'], false], '#cbd5e1',
            ['boolean', ['feature-state', 'on'], false], '#1e293b',
            '#334155',
          ],
          // A thinner, slightly see-through halo: enough to lift the name
          // off the street grid without the heavy white smear.
          'text-halo-color': 'rgba(255, 255, 255, 0.9)',
          'text-halo-width': 1.3,
        },
      });
      map.addLayer({
        id: 'neighbourhoods-fill', type: 'fill', source: 'wpg-neighbourhoods',
        layout: { visibility: 'none' },
        paint: { 'fill-color': '#0ea5e9', 'fill-opacity': 0.06 },
      });
      map.addLayer({
        id: 'neighbourhoods-line-casing', type: 'line', source: 'wpg-neighbourhoods',
        layout: { visibility: 'none', 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': '#ffffff', 'line-width': 3.5, 'line-opacity': 0.65 },
      });
      map.addLayer({
        id: 'neighbourhoods-line', type: 'line', source: 'wpg-neighbourhoods',
        layout: { visibility: 'none', 'line-join': 'round' },
        paint: { 'line-color': '#0369a1', 'line-width': 1.5, 'line-opacity': 0.9 },
      });
      map.addLayer({
        id: 'neighbourhoods-label', type: 'symbol', source: 'wpg-neighbourhood-labels',
        minzoom: 12,
        layout: {
          visibility: 'none',
          'text-field': ['get', 'name'],
          'text-font': ['Open Sans Semibold'],
          'text-size': [
            'interpolate', ['linear'], ['zoom'],
            12, 18,
            14, 22,
            17, 26,
          ],
          'text-anchor': 'center',
          'text-allow-overlap': false,
          'text-padding': 3,
          'symbol-placement': 'point',
        },
        paint: {
          'text-color': '#0c4a6e',
          'text-halo-color': '#ffffff',
          'text-halo-width': 2.5,
        },
      });

      // Source starts empty; main.js populates it when the user toggles
      // zoning on. `visibility: none` keeps it hidden until then.
      map.addSource('zoning', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
      map.addLayer({
        id: 'zoning-fill',
        type: 'fill',
        source: 'zoning',
        layout: { visibility: 'none' },
        paint: {
          'fill-color': [
            'match',
            ['get', 'map_colour'],
            ...ZONING_PALETTE,
            '#cccccc',
          ],
          'fill-opacity': 0.45,
          // Slightly darker outline so the per-zone fill colour
          // edges read cleanly at every basemap. Matches the
          // Manitoba sister app's zoning-fill outline.
          'fill-outline-color': '#444',
        },
      });
      // Zone boundaries. A thin grey line used to sit UNDER the citywide
      // parcel lines and looked just like them, so where one zone met the
      // next (RR5 against PR1) nothing on the map said so (Jason,
      // 2026-12-01). Now a heavier violet line, a colour no parcel,
      // result or subject layer uses, on a white casing so it also reads
      // over the aerials. setZoningMode lifts both above the parcel lines.
      map.addLayer({
        id: 'zoning-line-casing',
        type: 'line',
        source: 'zoning',
        layout: { visibility: 'none', 'line-join': 'round' },
        paint: {
          'line-color': '#ffffff',
          'line-width': ['interpolate', ['linear'], ['zoom'], 10, 2.5, 14, 4, 17, 6],
          'line-opacity': 0.7,
        },
      });
      map.addLayer({
        id: 'zoning-line',
        type: 'line',
        source: 'zoning',
        layout: { visibility: 'none', 'line-join': 'round' },
        paint: {
          'line-color': '#6d28d9',
          'line-width': ['interpolate', ['linear'], ['zoom'], 10, 1.2, 14, 2.2, 17, 3.5],
          'line-opacity': 0.95,
        },
      });
      // Downtown Boundary outline, here rather than beside its fill so the
      // zoning outlines do not bury it: the two are meant to be read together.
      map.addLayer({
        id: 'downtown-boundary-line', type: 'line', source: 'downtown-boundary',
        layout: { visibility: 'none' },
        paint: { 'line-color': '#1e3a8a', 'line-width': 4, 'line-dasharray': [6, 2] },
      });
      // Zoning code label, placed at the polygon centroid by default.
      // Filtered to codes ≤5 chars so long edge-cases (e.g. an unusual
      // overlay-district name) don't overflow the polygon. White halo
      // keeps the code legible regardless of the underlying fill colour.
      map.addLayer({
        id: 'zoning-label',
        type: 'symbol',
        source: 'zoning',
        layout: {
          visibility: 'none',
          'text-field': [
            'case',
            ['<=', ['length', ['coalesce', ['get', 'zoning'], '']], 5],
            ['get', 'zoning'],
            '',
          ],
          'text-font': ['Open Sans Semibold'],
          'text-size': 22,
          'text-allow-overlap': false,
          'text-ignore-placement': false,
          'symbol-placement': 'point',
        },
        paint: {
          'text-color': '#1a1a1a',
          'text-halo-color': '#ffffff',
          'text-halo-width': 2.8,
        },
      });

      // Winnipeg Streets — the City road-network centrelines (Open Data
      // "Road Network", ngsx-caav), as an optional reference overlay that works
      // over ANY basemap (streets / satellite / each aerial year). Source starts
      // empty; main.js populates it on first toggle. A dark casing + white core
      // reads on both the light street map and the dark imagery; street names
      // follow the line (symbol-placement:line) and appear from zoom 13.
      map.addSource('streets', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
      map.addLayer({
        id: 'streets-line-casing',
        type: 'line',
        source: 'streets',
        layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': 'rgba(26,42,74,0.5)',
          'line-width': ['interpolate', ['linear'], ['zoom'], 11, 1.8, 14, 3.4, 18, 9],
        },
      });
      map.addLayer({
        id: 'streets-line',
        type: 'line',
        source: 'streets',
        layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#ffffff',
          'line-width': ['interpolate', ['linear'], ['zoom'], 11, 0.7, 14, 1.7, 18, 5.5],
        },
      });
      map.addLayer({
        id: 'streets-label',
        type: 'symbol',
        source: 'streets',
        minzoom: 13,
        layout: {
          visibility: 'none',
          'symbol-placement': 'line',
          'text-field': ['coalesce', ['get', 'full_name'], ''],
          'text-font': ['Open Sans Semibold'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 13, 10.5, 18, 14],
          'symbol-spacing': 260,
          'text-max-angle': 40,
          'text-padding': 2,
          'text-allow-overlap': false,
          'text-ignore-placement': false,
        },
        paint: {
          'text-color': '#1a1a1a',
          'text-halo-color': '#ffffff',
          'text-halo-width': 2,
        },
      });

      // Citywide assessment parcels — every parcel (~245K) served as a
      // single PMTiles archive. Vector source so it's sharp at any zoom
      // and stays interactive (hover/click). Hidden by default; the
      // user toggles via "Show All Parcels". Drawn under the
      // search-result highlight so selected parcels (yellow fill)
      // visibly stand out against the citywide light-grey wash.
      // The archive is built offline by r/build_parcel_tiles.R; if it
      // hasn't been built yet the source request returns 404 and the
      // toggle handler surfaces a "tiles not built" message.
      map.addSource('citywide-parcels', {
        type: 'vector',
        url: CITYWIDE_PARCELS_URL,
        // The .pmtiles archive is built with --maximum-zoom=18 (see
        // r/build_parcel_tiles.R). Tell MapLibre that's the cap so it
        // overzooms level-18 tile data past z18 instead of trying to
        // fetch z19+ tiles that don't exist (protocol returns null →
        // entire layer goes blank when zoomed in past 18).
        maxzoom: 18,
      });
      // Citywide parcels intentionally render as line-only, no fill.
      // The pmtiles archive includes one feature per assessment record,
      // and condo buildings have many units that share a single building
      // polygon — at fill-opacity 0.06, 50 stacked condo units would
      // composite to ~95% opaque, producing the "dark blue chunks" the
      // user reported. Lines stack mathematically the same way but a
      // stacked 1px line just renders as a normal solid line. The
      // long-term fix lives in build_parcel_tiles.R: dedupe by
      // geometry before handing GeoJSON to tippecanoe so each unique
      // polygon ends up as one feature.
      // Invisible fill layer over the citywide-parcels source — captures
      // hover hits anywhere on a polygon body so the tooltip works even
      // when the cursor is well inside a parcel (the line layer alone
      // would only fire when the cursor lands exactly on a 1px line).
      // Standard MapLibre pattern: fill-opacity 0 still counts as
      // rendered for queryRenderedFeatures, just invisible.
      map.addLayer({
        id: 'citywide-parcels-fill',
        type: 'fill',
        source: 'citywide-parcels',
        'source-layer': 'parcels',
        layout: { visibility: 'none' },
        paint: {
          'fill-color': '#000',
          'fill-opacity': 0,
        },
      });

      map.addLayer({
        id: 'citywide-parcels-line',
        type: 'line',
        source: 'citywide-parcels',
        'source-layer': 'parcels',
        layout: { visibility: 'none' },
        // Initial paint = the Streets preset (Streets is the boot basemap).
        // The basemap menu re-paints on every switch via
        // applyCitywideParcelsBasemapStyle: light grey on Streets, white on
        // the aerials. The parcel fabric is pure supporting context —
        // visible enough to trace lot boundaries when you are looking for
        // it, invisible enough that zoning + sale highlights paint cleanly
        // on top. Colours match the Manitoba sister app's muni-parcels-line
        // exactly; the zoom ramps are Winnipeg-only and load-bearing (a flat
        // line is a citywide blackout below z14) — see
        // lib/citywideParcelsStyle.js for the full rationale.
        //
        // Original Winnipeg styling (kept here for a one-diff revert):
        //   'line-color': '#1d4ed8',   // Tailwind blue-700
        //   'line-width': 1.0,
        //   'line-opacity': 0.7,
        paint: { ...CITYWIDE_PARCELS_LINE_STYLES.light },
      });

      // Citywide-parcels label. Address is the primary identifier and
      // appears at zoom 16+; roll # joins it on a second line at
      // zoom 17+. Single symbol layer (not two) so address + roll are
      // a single collision unit — otherwise the roll's offset position
      // lands on adjacent parcels' address labels and cull-by-default
      // drops every roll. With one layer the pair appears or culls
      // together, which is what the user actually sees.
      //
      // Reads from the 'parcels-labels' source-layer (one Point per
      // parcel) rather than 'parcels' (polygons) so that each parcel
      // gets exactly one label feature regardless of how many vector
      // tiles its polygon spans. Without this split, MapLibre places
      // one label per tile-clipped polygon at different representative
      // points, and visually-non-colliding duplicates accumulate.
      // The 'parcels-labels' layer is built by r/build_parcel_tiles.R
      // via sf::st_point_on_surface() and ingested by tippecanoe as a
      // second named layer in the same .pmtiles archive.
      map.addLayer({
        id: 'citywide-parcels-label',
        type: 'symbol',
        source: 'citywide-parcels',
        'source-layer': 'parcels-labels',
        minzoom: 16,
        layout: {
          visibility: 'none',
          'text-field': [
            'step',
            ['zoom'],
            ['format', ['get', 'full_address'], {}],
            17,
            ['format',
              ['get', 'full_address'], {},
              '\n',
              ['get', 'roll_number'], { 'font-scale': 0.85, 'text-color': '#555' },
            ],
          ],
          'text-font': ['Open Sans Semibold'],
          'text-size': 10,
          'symbol-placement': 'point',
          'text-allow-overlap': false,
          'text-ignore-placement': false,
          'text-max-width': 8,
        },
        paint: {
          'text-color': '#1a1a1a',
          'text-halo-color': 'rgba(255,255,255,0.9)',
          'text-halo-width': 1.2,
        },
      });

      // Secondary overlay for the legal-flow context: when the user
      // searches by lot/block/plan, the primary highlight is the small
      // survey polygons, but the *containing* assessment parcels (the
      // building footprints) are useful to show too — otherwise a
      // 30m-wide lot inside a 130m-wide downtown building looks
      // disconnected from the building itself. Drawn as a faint orange
      // outline + light fill *under* the parcel-results layer so the
      // primary highlight stays on top.
      // promoteId lifts roll_number to the feature id at the SOURCE
      // level, which is what lets setFeatureState({source, id}) key into
      // a parcel by roll — required by the multi-parcel-sale group
      // highlight. Setting `id` on each GeoJSON Feature instead is not
      // reliably picked up after the source re-renders, so promoteId is
      // the canonical path. Roll is unique per drawn feature because
      // setParcels dedupes the map FC by geometry first.
      // Kept parcels (the sidebar cart): magenta outlines that stay on
      // the map while later searches run, so the set can be seen growing.
      // Added BEFORE every search-result layer so the current results
      // draw on top; magenta because no result, subject, category or
      // overlay colour uses it. Fed by setKeptData (main.js).
      map.addSource('kept', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addLayer({
        id: 'kept-fill',
        type: 'fill',
        source: 'kept',
        paint: { 'fill-color': KEPT_MAGENTA, 'fill-opacity': 0.12 },
      });
      map.addLayer({
        id: 'kept-line',
        type: 'line',
        source: 'kept',
        layout: { 'line-join': 'round' },
        paint: { 'line-color': KEPT_MAGENTA, 'line-width': 2.5, 'line-dasharray': [2, 1] },
      });

      map.addSource('assess-context', {
        type: 'geojson',
        promoteId: 'roll_number',
        data: { type: 'FeatureCollection', features: [] },
      });
      // Phase 6: explicit layout.visibility so getLayoutProperty
       // returns a real string. Visibility is data-driven (the source
       // starts empty), but having the property declared keeps the
       // basemap toggle's visibility queries on every layer
       // consistent.
      map.addLayer({
        id: 'assess-context-fill',
        type: 'fill',
        source: 'assess-context',
        layout: { visibility: 'visible' },
        // Yellow highlight (Mat. yellow-A400) lifted from the
        // Manitoba sister app so a selected assessment parcel
        // reads identically across both tools.
        //
        // The fill deliberately does NOT distinguish sale groups. A 30%
        // fill is the worst possible carrier for a subtle colour cue —
        // it dilutes toward whatever is beneath it, so the same hex
        // reads differently over cream basemap, dark tree cover and bare
        // soil, and the shift ends up looking like an artefact of the
        // imagery. The group cue lives entirely on the outline below,
        // which draws at 75% and stays true.
        paint: {
          // Category colour on a sale, the Manitoba yellow on everything
          // else. `coalesce` rather than a mode flag: only sale features
          // carry `_catColor`, so a Property Search result keeps the
          // yellow it has always had with no state to keep in sync.
          //
          // The note above still stands — a 30% fill is a poor carrier for
          // a SUBTLE cue. These are not subtle: five hues validated to
          // separate at all-pairs distance, with a legend and the hover
          // popup naming the category. What the note rules out is telling
          // sale GROUPS apart by fill, and that is still not attempted.
          'fill-color': ASSESS_FILL_COLOR,
          'fill-opacity': assessFillOpacity(assessFillState),
        },
      });
      // Solid black under-stroke for the selection outline. Sits directly
      // beneath assess-context-line at exactly the same width, so the
      // dashed yellow on top alternates with black through its gaps —
      // the "caution-tape" border that stays legible on the pale Voyager
      // basemap, where a plain yellow outline washes out. Matching the
      // width exactly is what stops the black peeking out as a casing.
      map.addLayer({
        id: 'assess-context-line-underlay',
        type: 'line',
        source: 'assess-context',
        layout: {
          visibility: 'visible',
          'line-cap': 'butt',
          'line-join': 'round',
        },
        paint: {
          'line-color': '#000000',
          'line-width': ASSESS_LINE_WIDTH,
          // Same 75% as the colour on top, so the black backing eases in
          // step rather than dominating.
          'line-opacity': 0.75,
        },
      });
      map.addLayer({
        id: 'assess-context-line',
        type: 'line',
        source: 'assess-context',
        // Dashed outline so the highlight reads as a "selection" rather
        // than competing with solid parcel-fabric lines. Equal dash/gap
        // ([3,3] in line-widths) so the black underlay shows through as
        // equal-length dashes.
        layout: {
          visibility: 'visible',
          'line-cap': 'butt',
          'line-join': 'round',
        },
        paint: {
          'line-color': [
            'case',
            // Multi-parcel sale (rows sharing an Instrument Number). The
            // ONLY thing that marks a group: the same hue as the single-
            // parcel yellow to within 0.1°, just ~17% less bright. Not a
            // second colour — the same colour, a shade down. Brightness
            // survives on a 2 px stroke where a small hue shift does not,
            // and the alternating black underlay gives the eye a fixed
            // reference to read the yellow against.
            ['>', ['to-number', ['coalesce', ['get', '_saleGroupSize'], 1]], 1],
            '#e6d300',
            '#ffea00',
          ],
          'line-width': ASSESS_LINE_WIDTH,
          'line-dasharray': [3, 3],
          'line-opacity': 0.75,
        },
      });

      // Radius ring (sales tab) — the "within N km of the subject"
      // boundary, drawn as a real polygon so it keeps meaning N km at
      // every zoom. A MapLibre `circle` layer could not do this job: its
      // radius is in screen pixels, so it would silently mean a different
      // distance each time the user zoomed.
      //
      // Added BEFORE the subject and result layers so it sits underneath
      // them. It is an annotation over the whole neighbourhood, and the
      // parcels and sales inside it are what is being read; a ring drawn
      // on top would cross them.
      map.addSource('subject-radius', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
      map.addLayer({
        id: 'subject-radius-fill',
        type: 'fill',
        source: 'subject-radius',
        paint: {
          // Barely there. The ring's job is to show WHERE the edge is;
          // shading its whole interior at any strength would tint every
          // comp inside the search — the opposite of helpful.
          'fill-color': SUBJECT_RED,
          'fill-opacity': 0.04,
        },
      });
      map.addLayer({
        id: 'subject-radius-line',
        type: 'line',
        source: 'subject-radius',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          // Dashed, and in the subject's own red: dashes read as "a
          // boundary I drew" rather than as a feature on the ground, and
          // the colour ties the ring to the parcel it is measured from.
          'line-color': SUBJECT_RED,
          'line-width': 2,
          'line-opacity': 0.85,
          'line-dasharray': [3, 2],
        },
      });

      // Subject parcel (sales tab) — separate source / layers so the
      // blue highlight stands out against the yellow sale-results
      // highlight. Drawn AFTER assess-context-line so the blue
      // outline reads on top even when the subject is itself one
      // of the loaded sales (an appraiser may legitimately set a
      // recent comp as the subject). Source stays empty until
      // runSalesAnalysis resolves a subject roll via
      // setSubjectData().
      map.addSource('subject', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
      // Subject RED, not blue (Jason, 2026-12-01): the old blue fill and
      // navy outline matched the Land category's blue, so a subject among
      // land sales read as one more result. Red is the usual subject colour
      // in an appraisal exhibit, no sale category uses it, and the Addenda
      // Pack already draws the subject's perimeter in it. A light wash, a
      // white halo under the line so it holds on the aerials, and a marker
      // (subject-point, below) because at city zoom the outline is a
      // sliver while the sales become dots.
      map.addLayer({
        id: 'subject-fill',
        type: 'fill',
        source: 'subject',
        paint: {
          'fill-color': SUBJECT_RED,
          'fill-opacity': 0.14,
        },
      });
      map.addLayer({
        id: 'subject-line-halo',
        type: 'line',
        source: 'subject',
        layout: { 'line-join': 'round' },
        paint: {
          'line-color': '#ffffff',
          'line-width': 6.5,
          'line-opacity': 0.9,
        },
      });
      map.addLayer({
        id: 'subject-line',
        type: 'line',
        source: 'subject',
        layout: { 'line-join': 'round' },
        paint: {
          'line-color': SUBJECT_RED,
          'line-width': 3.5,
        },
      });
      // Subject marker: a red dot and a "Subject" tag at the parcel's
      // middle, visible at every zoom. Fed by setSubjectData. Lifted to the
      // top of the stack there, so sale dots never cover it.
      map.addSource('subject-point', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
      map.addLayer({
        id: 'subject-point-circle',
        type: 'circle',
        source: 'subject-point',
        paint: {
          'circle-radius': 7,
          'circle-color': SUBJECT_RED,
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 2.5,
        },
      });
      map.addLayer({
        id: 'subject-point-label',
        type: 'symbol',
        source: 'subject-point',
        layout: {
          'text-field': 'Subject',
          'text-font': ['Open Sans Semibold'],
          'text-size': 13,
          'text-anchor': 'bottom',
          'text-offset': [0, -0.9],
          'text-allow-overlap': true,
          'text-ignore-placement': true,
        },
        paint: {
          'text-color': SUBJECT_RED,
          'text-halo-color': '#ffffff',
          'text-halo-width': 2,
        },
      });

      // Sale dots. At city zoom a parcel polygon is sub-pixel — Jason's
      // screenshot of a whole-city view showed the sales as hairline
      // slivers — so the same sales are ALSO published as points and drawn
      // as circles that do not shrink with the lot.
      //
      // Circles and shapes are the same sales, so only one may be visible
      // at a time: the circles fade out over z13–15 exactly as the
      // polygons become large enough to read. Opacity rather than a
      // min/max zoom pair so the handover is a crossfade instead of a pop.
      map.addSource('sales-points', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
      map.addLayer({
        id: 'sales-points-circle',
        type: 'circle',
        source: 'sales-points',
        paint: {
          'circle-color': ['coalesce', ['get', '_catColor'], '#8c8c8c'],
          // Big enough to find at z9 without merging into a blob where
          // sales cluster downtown.
          'circle-radius': [
            'interpolate', ['linear'], ['zoom'],
            9, 3.5,
            12, 5,
            14, 6.5,
          ],
          'circle-opacity': [
            'interpolate', ['linear'], ['zoom'],
            13, 0.9,
            15, 0,
          ],
          // A white ring is what keeps two adjacent dots readable as two,
          // and lifts any of the five hues off the basemap.
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': [
            'interpolate', ['linear'], ['zoom'],
            9, 0.8,
            13, 1.2,
          ],
          'circle-stroke-opacity': [
            'interpolate', ['linear'], ['zoom'],
            13, 0.9,
            15, 0,
          ],
        },
      });

      map.addSource('parcel-results', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
      map.addLayer({
        id: 'parcel-fill',
        type: 'fill',
        source: 'parcel-results',
        layout: { visibility: 'none' },
        paint: {
          'fill-color': '#4682b4',
          'fill-opacity': 0.4,
        },
      });
      map.addLayer({
        id: 'parcel-line',
        type: 'line',
        source: 'parcel-results',
        layout: { visibility: 'none' },
        paint: {
          'line-color': '#0b2566',
          'line-width': 2,
        },
      });

      // Traffic volumes. Midblock portable-count studies are joined to
      // road-network line geometry; permanent count stations render as
      // point markers. Hidden until main.js loads data and toggles the
      // group on. Drawn above parcels with a white casing so high-volume
      // streets remain readable on both streets and satellite basemaps.
      map.addSource('traffic-lines', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
      map.addLayer({
        id: 'traffic-lines-casing',
        type: 'line',
        source: 'traffic-lines',
        layout: {
          visibility: 'none',
          'line-cap': 'round',
          'line-join': 'round',
        },
        paint: {
          'line-color': 'rgba(255,255,255,0.92)',
          'line-width': TRAFFIC_LINE_CASING_WIDTH_EXPR,
          'line-opacity': 0.82,
        },
      });
      map.addLayer({
        id: 'traffic-lines',
        type: 'line',
        source: 'traffic-lines',
        layout: {
          visibility: 'none',
          'line-cap': 'round',
          'line-join': 'round',
        },
        paint: {
          // The change view carries its own colour; volumes use the ramp.
          'line-color': ['case', ['has', 'line_color'], ['to-color', ['get', 'line_color']], TRAFFIC_COLOR_EXPR],
          'line-width': TRAFFIC_LINE_WIDTH_EXPR,
          'line-opacity': 0.86,
        },
      });
      map.addLayer({
        id: 'traffic-lines-label',
        type: 'symbol',
        source: 'traffic-lines',
        minzoom: 12,
        layout: {
          visibility: 'none',
          'text-field': ['get', 'volume_label'],
          'text-font': ['Open Sans Semibold'],
          'text-size': 11,
          'symbol-placement': 'line-center',
          'text-allow-overlap': false,
          'text-ignore-placement': false,
        },
        paint: {
          'text-color': '#1a1a1a',
          'text-halo-color': '#ffffff',
          'text-halo-width': 1.5,
        },
      });
      map.addSource('traffic-stations', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
      map.addLayer({
        id: 'traffic-stations-circle',
        type: 'circle',
        source: 'traffic-stations',
        layout: { visibility: 'none' },
        paint: {
          'circle-color': TRAFFIC_COLOR_EXPR,
          'circle-radius': TRAFFIC_POINT_RADIUS_EXPR,
          'circle-opacity': 0.88,
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 2,
        },
      });
      map.addLayer({
        id: 'traffic-stations-label',
        type: 'symbol',
        source: 'traffic-stations',
        minzoom: 12,
        layout: {
          visibility: 'none',
          'text-field': ['get', 'volume_label'],
          'text-font': ['Open Sans Semibold'],
          'text-size': 11,
          'text-offset': [0, 1.4],
          'text-allow-overlap': false,
        },
        paint: {
          'text-color': '#1a1a1a',
          'text-halo-color': '#ffffff',
          'text-halo-width': 1.5,
        },
      });

      // Civic-address labels — every official address point inside a
      // result parcel, rendered as the full street address
      // ("1129 FIFE STREET") at the address's coordinates. Layered
      // above the parcel/zoning fills so labels read clearly, but
      // BELOW dimensions-label — on a survey-style exhibit the edge
      // dimension is the measurement being read, so it wins the
      // overlap. minzoom
      // keeps them out of the city-wide view where they'd be noise;
      // at zoom ≥ 16 they're typically meaningful. Falls back to the
      // bare street number if full_address is missing for some reason.
      map.addSource('civic-addresses', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
      map.addLayer({
        id: 'civic-addresses-label',
        type: 'symbol',
        source: 'civic-addresses',
        minzoom: 16,
        layout: {
          // Phase 6: explicit visibility so getLayoutProperty returns
          // a real string. Source-driven empty/populated is what
          // actually toggles the labels on screen.
          'visibility': 'visible',
          // House number on its own line, street below it ("1129" /
          // "FIFE STREET"), so a row of narrow lots is not a row of
          // one-line addresses wider than the lots. The break is
          // explicit: text-max-width's line balancing is as happy to
          // give "1129 FIFE" / "STREET". A number range stays together
          // ("21A - 21B" / "STREET"). Same split as mb-parcelsearch.
          'text-field': [
            'let', 'a', ['to-string', ['coalesce', ['get', 'full_address'], ['get', 'street_num'], '']],
            ['let', 'r', ['index-of', ' - ', ['var', 'a']],
              ['let', 'i', ['index-of', ' ', ['var', 'a'],
                ['case', ['>', ['var', 'r'], 0], ['+', ['var', 'r'], 3], 0]],
                ['case',
                  ['>', ['var', 'i'], 0],
                  ['concat',
                    ['slice', ['var', 'a'], 0, ['var', 'i']],
                    '\n',
                    ['slice', ['var', 'a'], ['+', ['var', 'i'], 1]]],
                  ['var', 'a']]]],
          ],
          'text-font': ['Open Sans Semibold'],
          'text-size': 11,
          'text-anchor': 'center',
          // Long street names still wrap below the number.
          'text-max-width': 8,
          'text-allow-overlap': false,
          'text-ignore-placement': false,
        },
        paint: {
          'text-color': '#1a1a1a',
          'text-halo-color': '#ffffff',
          'text-halo-width': 1.5,
        },
      });

      // Parcel-edge dimension labels. Source carries one Point per
      // property side, at its middle, with `length_label` pre-formatted
      // and `rot` laying the text along the side (looks like a survey
      // plat). Points rather than the sides themselves: the GeoJSON
      // source cuts lines at tile edges and line placement labelled every
      // piece, so a side crossing a tile edge showed its length twice.
      // minzoom 17 keeps the labels suppressed at city-wide views where
      // they'd just clutter the map.
      //
      // Added AFTER civic-addresses-label so the dimensions paint over
      // the address text rather than under it (Jason, 2026-09-21): a
      // lot front is often shorter than the address label sitting on
      // the same parcel, and the halo of the address was eating the
      // footage.
      map.addSource('dimensions', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
      map.addLayer({
        id: 'dimensions-label',
        type: 'symbol',
        source: 'dimensions',
        // Long sides from z14, every side from z17 (lib/dimensionLabels.js).
        minzoom: DIMS_MIN_ZOOM,
        filter: dimsSideFilter(),
        layout: {
          visibility: 'none',
          'text-field': ['get', 'length_label'],
          'text-font': ['Open Sans Semibold'],
          'text-size': 20,
          // Rotated with the map so the text lies along its side.
          // text-allow-overlap forces the label to render even when the
          // edge is shorter than the label width (typical for 40-50 ft
          // residential lot fronts at zoom 18). text-ignore-placement
          // keeps these labels from being suppressed by other symbol
          // layers (civic addresses), and the layer order above puts them
          // on top of those.
          'text-rotate': ['get', 'rot'],
          'text-rotation-alignment': 'map',
          'text-pitch-alignment': 'map',
          'text-allow-overlap': true,
          'text-ignore-placement': true,
        },
        paint: {
          // Tailwind blue-700, matching the citywide-parcels line layer
          // so dimensions read as part of the same "survey" visual
          // family. Halo bumped from 1.6 -> 2.8 to keep the white
          // outline proportional to the 2x text.
          'text-color': '#1d4ed8',
          'text-halo-color': '#ffffff',
          'text-halo-width': 2.8,
        },
      });

      // Dwelling units. Ordinary residential parcels reuse the existing
      // one-point-per-geometry parcels-labels tileset; condominium units use
      // a separate one-point-per-normalized-address source-layer generated by
      // build_parcel_tiles.R. Multi-unit locations appear earlier (z13+) and
      // receive collision priority; ordinary "1" labels wait until parcel
      // scale so the citywide view stays readable.
      const ordinaryFilter = ['==', ['get', 'dwelling_is_condo'], 0];
      const multiFilter = ['all', ordinaryFilter, ['>', DWELLING_COUNT_EXPR, 1]];
      map.addLayer({
        id: 'dwelling-units-multi-circle', type: 'circle', source: 'citywide-parcels',
        'source-layer': 'parcels-labels', minzoom: 13,
        filter: multiFilter,
        layout: { visibility: 'none' },
        paint: {
          'circle-radius': DWELLING_MULTI_RADIUS_EXPR,
          'circle-color': DWELLING_COLOR_EXPR,
          'circle-opacity': 0.86,
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 1.5,
        },
      });
      map.addLayer({
        id: 'dwelling-units-multi-label', type: 'symbol', source: 'citywide-parcels',
        'source-layer': 'parcels-labels', minzoom: 13,
        filter: multiFilter,
        layout: {
          visibility: 'none',
          'text-field': ['to-string', ['get', 'dwelling_unit_count']],
          'text-font': ['Open Sans Semibold'],
          'text-size': 11,
          'symbol-sort-key': ['-', 0, DWELLING_COUNT_EXPR],
          'text-allow-overlap': false,
          'text-ignore-placement': false,
        },
        paint: { 'text-color': '#ffffff', 'text-halo-color': 'rgba(0,0,0,0.25)', 'text-halo-width': 0.5 },
      });
      map.addLayer({
        id: 'dwelling-units-single-label', type: 'symbol', source: 'citywide-parcels',
        'source-layer': 'parcels-labels', minzoom: 16,
        filter: ['all', ordinaryFilter, ['==', DWELLING_COUNT_EXPR, 1]],
        layout: {
          visibility: 'none',
          'text-field': '1',
          'text-font': ['Open Sans Semibold'],
          'text-size': 10,
          'text-allow-overlap': false,
          'text-ignore-placement': false,
        },
        paint: { 'text-color': '#1d4ed8', 'text-halo-color': '#ffffff', 'text-halo-width': 1.5 },
      });
      map.addLayer({
        id: 'dwelling-condo-circle', type: 'circle', source: 'citywide-parcels',
        'source-layer': 'dwelling-condo-labels', minzoom: 13,
        layout: { visibility: 'none' },
        paint: {
          'circle-radius': DWELLING_MULTI_RADIUS_EXPR,
          'circle-color': DWELLING_COLOR_EXPR,
          'circle-opacity': 0.9,
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 1.5,
        },
      });
      map.addLayer({
        id: 'dwelling-condo-label', type: 'symbol', source: 'citywide-parcels',
        'source-layer': 'dwelling-condo-labels', minzoom: 13,
        layout: {
          visibility: 'none',
          'text-field': ['to-string', ['get', 'dwelling_unit_count']],
          'text-font': ['Open Sans Semibold'],
          'text-size': 11,
          'symbol-sort-key': ['-', 0, DWELLING_COUNT_EXPR],
          'text-allow-overlap': false,
          'text-ignore-placement': false,
        },
        paint: { 'text-color': '#ffffff', 'text-halo-color': 'rgba(0,0,0,0.25)', 'text-halo-width': 0.5 },
      });

      // Multi-Family overlay (lib/multiFamily.js): parcels with N+ dwelling
      // units, under the Dwelling Units circles so both can be on at once.
      addMultiFamilyLayers(map, MF_MIN_DU, 'dwelling-units-multi-circle');

      // Manitoba Contaminated Sites Registry overlay. Filtered to
      // Winnipeg sites only client-side. Circles colour-coded by
      // CSGroup status — red for Designated Contaminated, orange
      // for Designated Impacted, grey for anything else. Lazy-
      // loaded on first toggle (see fetchContaminatedSites in soda.js
      // and toggleContam in main.js).
      map.addSource('contam', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
        // OpenMB Information and Data Use Licence (gov.mb.ca/legal/copyright.html).
        attribution: 'Contaminated Sites Registry: Government of Manitoba, <a href="https://www.gov.mb.ca/legal/copyright.html" target="_blank" rel="noreferrer">OpenMB licence</a>',
      });
      map.addLayer({
        id: 'contam-circle',
        type: 'circle',
        source: 'contam',
        layout: { visibility: 'none' },
        paint: {
          'circle-radius': 6,
          'circle-color': [
            'match',
            ['get', 'CSGroup'],
            'Designated Contaminated Site', '#c0392b',
            'Designated Impacted Site',     '#e67e22',
            /* default */                    '#7f8c8d',
          ],
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 1,
          'circle-opacity': 0.9,
        },
      });

      // Public Notices & Rezonings (lib/publicNoticesLayer.js): adopted
      // DMIS rezoning by-laws and live rezoning Public Notices as points,
      // coloured by type, already cut to the chosen years by main.js.
      // Clustered below zoom 13 so a citywide view stays readable.
      map.addSource('public-notices', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
        cluster: true,
        clusterMaxZoom: 12,
        clusterRadius: 40,
      });
      map.addLayer({
        id: 'public-notices-cluster',
        type: 'circle',
        source: 'public-notices',
        filter: ['has', 'point_count'],
        layout: { visibility: 'none' },
        paint: {
          'circle-color': '#78350f',
          'circle-opacity': 0.8,
          'circle-radius': ['step', ['get', 'point_count'], 11, 10, 15, 50, 20],
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 1.5,
        },
      });
      map.addLayer({
        id: 'public-notices-cluster-count',
        type: 'symbol',
        source: 'public-notices',
        filter: ['has', 'point_count'],
        layout: {
          visibility: 'none',
          'text-field': ['get', 'point_count_abbreviated'],
          'text-size': 11,
          'text-font': ['Open Sans Semibold'],
          'text-allow-overlap': true,
        },
        paint: { 'text-color': '#ffffff' },
      });
      map.addLayer({
        id: 'public-notices-point',
        type: 'circle',
        source: 'public-notices',
        filter: ['!', ['has', 'point_count']],
        layout: { visibility: 'none' },
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 5, 16, 8],
          'circle-color': categoryColorExpression(),
          'circle-stroke-color': ['case', ['==', ['get', 'source'], 'notice'], '#111827', '#ffffff'],
          'circle-stroke-width': ['case', ['==', ['get', 'source'], 'notice'], 2, 1.25],
          'circle-opacity': 0.92,
        },
      });

      // Redevelopment permits (lib/redevelopmentPermits.js): new-construction
      // and demolition permits as points, cut to 3 / 5 / 10 years by main.js.
      // Clustered to zoom 11 only, so the area view (zoom 12+) shows every
      // dot. The subject's cluster outline and 1 km ring sit underneath.
      map.addSource('redev-area', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addLayer({
        id: 'redev-area-cluster',
        type: 'line',
        source: 'redev-area',
        filter: ['==', ['get', 'kind'], 'cluster'],
        layout: { visibility: 'none', 'line-join': 'round' },
        paint: { 'line-color': '#4c1d95', 'line-width': 2, 'line-dasharray': [3, 2], 'line-opacity': 0.8 },
      });
      map.addLayer({
        id: 'redev-area-ring',
        type: 'line',
        source: 'redev-area',
        filter: ['==', ['get', 'kind'], 'ring'],
        layout: { visibility: 'none' },
        paint: { 'line-color': '#111827', 'line-width': 1.5, 'line-opacity': 0.8 },
      });
      map.addSource('redev-permits', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
        cluster: true,
        clusterMaxZoom: 11,
        clusterRadius: 40,
      });
      map.addLayer({
        id: 'redev-permits-cluster',
        type: 'circle',
        source: 'redev-permits',
        filter: ['has', 'point_count'],
        layout: { visibility: 'none' },
        paint: {
          'circle-color': '#475569',
          'circle-opacity': 0.75,
          'circle-radius': ['step', ['get', 'point_count'], 11, 25, 15, 200, 20],
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 1.5,
        },
      });
      map.addLayer({
        id: 'redev-permits-cluster-count',
        type: 'symbol',
        source: 'redev-permits',
        filter: ['has', 'point_count'],
        layout: {
          visibility: 'none',
          'text-field': ['get', 'point_count_abbreviated'],
          'text-size': 11,
          'text-font': ['Open Sans Semibold'],
          'text-allow-overlap': true,
        },
        paint: { 'text-color': '#ffffff' },
      });
      // Size: multi-family scales with units created; everything else is
      // one size by kind. Faded = a new home in a developing subdivision.
      const redevSize = ['case',
        ['==', ['get', 'category'], 'new-multi'],
        ['step', ['coalesce', ['get', 'unitsCreated'], 0], 6, 20, 8, 60, 10, 150, 12],
        ['==', ['get', 'category'], 'new-nonres'], 6,
        ['==', ['get', 'category'], 'rebuild'], 5.5,
        ['==', ['get', 'faded'], 1], 3.5,
        5,
      ];
      map.addLayer({
        id: 'redev-permits-point',
        type: 'circle',
        source: 'redev-permits',
        filter: ['!', ['has', 'point_count']],
        layout: {
          visibility: 'none',
          // Faded homes underneath, teardowns and demolitions on top.
          'circle-sort-key': ['case', ['==', ['get', 'faded'], 1], 0,
            ['match', ['get', 'category'], 'rebuild', 4, 'demo', 3, 'new-multi', 2, 1]],
        },
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'],
            11, ['*', 0.7, redevSize], 16, ['*', 1.4, redevSize]],
          'circle-color': redevColorExpression(),
          'circle-opacity': ['case', ['==', ['get', 'faded'], 1], 0.3, 0.92],
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': ['case', ['==', ['get', 'faded'], 1], 0, 1.25],
        },
      });

      // Development Permits (lib/developmentPermits.js). A dark ring, where
      // Redevelopment Permits have a white one: approved, not yet building.
      // Clustered to zoom 11 like that layer.
      map.addSource('dev-permits', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
        cluster: true,
        clusterMaxZoom: 11,
        clusterRadius: 40,
      });
      map.addLayer({
        id: 'dev-permits-cluster',
        type: 'circle',
        source: 'dev-permits',
        filter: ['has', 'point_count'],
        layout: { visibility: 'none' },
        paint: {
          'circle-color': '#155e75',
          'circle-opacity': 0.75,
          'circle-radius': ['step', ['get', 'point_count'], 11, 25, 15, 200, 20],
          'circle-stroke-color': '#111827',
          'circle-stroke-width': 1.5,
        },
      });
      map.addLayer({
        id: 'dev-permits-cluster-count',
        type: 'symbol',
        source: 'dev-permits',
        filter: ['has', 'point_count'],
        layout: {
          visibility: 'none',
          'text-field': ['get', 'point_count_abbreviated'],
          'text-size': 11,
          'text-font': ['Open Sans Semibold'],
          'text-allow-overlap': true,
        },
        paint: { 'text-color': '#ffffff' },
      });
      const devPermitSize = ['case',
        ['==', ['get', 'kind'], 'multi'],
        ['step', ['coalesce', ['get', 'unitsCreated'], 0], 6, 20, 8, 60, 10, 150, 12],
        ['==', ['get', 'kind'], 'home'], 4.5,
        6,
      ];
      map.addLayer({
        id: 'dev-permits-point',
        type: 'circle',
        source: 'dev-permits',
        filter: ['!', ['has', 'point_count']],
        layout: {
          visibility: 'none',
          'circle-sort-key': ['match', ['get', 'kind'], 'use', 4, 'nonres', 3, 'multi', 2, 'other', 1, 0],
        },
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'],
            11, ['*', 0.7, devPermitSize], 16, ['*', 1.4, devPermitSize]],
          'circle-color': devPermitColorExpression(),
          'circle-opacity': 0.9,
          'circle-stroke-color': '#111827',
          'circle-stroke-width': 1.5,
        },
      });

      // Historical Resources (lib/historicalResources.js): solid = on the
      // protected list, hollow = commemorative, recognition only.
      map.addSource('heritage', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addLayer({
        id: 'heritage-point',
        type: 'circle',
        source: 'heritage',
        layout: {
          visibility: 'none',
          'circle-sort-key': ['case', ['==', ['get', 'kind'], 'listed'], 1, 0],
        },
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 3.5, 13, 6, 17, 10],
          'circle-color': ['case', ['==', ['get', 'kind'], 'listed'], '#713f12', '#ffffff'],
          'circle-stroke-color': ['case', ['==', ['get', 'kind'], 'listed'], '#ffffff', '#713f12'],
          'circle-stroke-width': ['case', ['==', ['get', 'kind'], 'listed'], 1.5, 2.5],
        },
      });

      // New Plans (lib/newPlans.js, public/new-plans.geojson): survey plans
      // registered since the oldest archived survey snapshot. Lot outlines
      // from zoom 13; a dot per plan below that so they can be found
      // citywide. Colour = the window the plan first appeared in.
      map.addSource('new-plans', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addSource('new-plans-points', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addLayer({
        id: 'new-plans-fill', type: 'fill', source: 'new-plans', minzoom: 13,
        layout: { visibility: 'none' },
        paint: { 'fill-color': '#059669', 'fill-opacity': 0.35 },
      });
      map.addLayer({
        id: 'new-plans-line', type: 'line', source: 'new-plans', minzoom: 13,
        layout: { visibility: 'none' },
        paint: { 'line-color': '#064e3b', 'line-width': 1.25 },
      });
      map.addLayer({
        id: 'new-plans-point', type: 'circle', source: 'new-plans-points', maxzoom: 13,
        layout: { visibility: 'none' },
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['get', 'lots'], 1, 4, 20, 7, 100, 11],
          'circle-color': '#059669',
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 1,
          'circle-opacity': 0.9,
        },
      });

      // New Condos (lib/newCondos.js, public/new-condos.geojson): one dot
      // per condo parcel whose units the assessor dates to 2016 or later.
      // Size = unit count; hue = apartments (blue) or row-house condos
      // (orange); shade = year built.
      map.addSource('new-condos', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addLayer({
        id: 'new-condos-point', type: 'circle', source: 'new-condos',
        layout: { visibility: 'none' },
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['get', 'units'], 3, 5, 50, 8, 200, 13],
          'circle-color': ['case', ['==', ['get', 'kind'], 'townhouse'],
            ['interpolate', ['linear'], ['get', 'year'], ...CONDO_YEAR_STOPS.townhouse.flat()],
            ['interpolate', ['linear'], ['get', 'year'], ...CONDO_YEAR_STOPS.apartment.flat()]],
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 1.5,
          'circle-opacity': 0.92,
        },
      });

      // MLS area boundaries (lib/mlsAreas.js, shared with the Manitoba app).
      addMlsAreaLayers(map);
      // Flood overlays and Unit Labels (ported from the Manitoba app). Flood
      // extents are large background washes, so they sit under the citywide
      // parcels and everything a search draws.
      addFloodLayers(map, { beforeId: 'citywide-parcels-fill' });
      addUnitLabelLayers(map, { footprintBeforeId: 'zoning-fill' });
      // Load the areas now, overlay on or off, so every parcel popup can
      // name its MLS area (lib/mlsAreaLookup.js).
      loadMlsAreaLookup();

      // Combined hover popup. Wherever the cursor is on the map, query
      // both the primary (parcel-fill) and the assessment-context layers
      // and build a single popup that shows whichever one(s) are under
      // the cursor. This way, when a small survey lot sits inside a
      // larger assessment parcel (legal flow), hovering anywhere on the
      // overlap area shows both blocks of info side-by-side — no more
      // guessing which colour is which.
      const popup = new maplibregl.Popup({
        className: 'hover-popup',
        closeButton: false,
        closeOnClick: false,
        // A little clear of the pointer, so the pointer is not already
        // inside the reach margin the moment the popup appears (which is
        // what let it cling to the wrong parcel; see reachHold).
        offset: 12,
      });
      // ---- Reachable hover popup ---------------------------------------
      // The popup used to follow the cursor and be rebuilt on every
      // mousemove, so it could be read but never clicked: any move toward
      // it either dragged it along or swapped it for the parcel the
      // pointer crossed on the way. Now (Jason, 2026-11-05):
      //   - within HOVER_REACH_PX of the popup it holds still and keeps
      //     its content for as long as the pointer stays that close
      //   - anywhere in the funnel between where it was placed and the
      //     popup (lib/hoverReach.js) it holds for HOVER_LINGER_MS, so a
      //     wobbly or diagonal path still arrives
      //   - outside both it behaves as before (follows, swaps
      //     instantly), so scanning across parcels stays immediate
      //   - leaving every parcel, or the map, keeps it HOVER_LINGER_MS
      //   - with the pointer on it, it stays until the pointer leaves
      // and it carries the click popup's action row (Copy Roll, GPS,
      // Permits), wired on every rebuild.
      const HOVER_LINGER_MS = 1000;
      const HOVER_REACH_PX = 32;
      // Results first (Jason, 2026-12-01). A result parcel within
      // RESULT_SNAP_PX of the pointer counts as under it, and a background
      // (citywide / survey) parcel has to stay under the pointer for
      // NON_RESULT_DWELL_MS before it replaces a result's popup, so
      // brushing a neighbour's edge no longer swaps the parcel you were
      // reading.
      const RESULT_SNAP_PX = 6;
      const NON_RESULT_DWELL_MS = 300;
      let hoverIsResult = false;   // is the shown popup a result parcel?
      let dwellTimer = null;
      let dwellHtml = '';
      const clearDwell = () => {
        if (dwellTimer) clearTimeout(dwellTimer);
        dwellTimer = null;
        dwellHtml = '';
      };
      let hoverHtml = '';       // what the popup is showing now
      let overPopup = false;
      let lingerTimer = null;
      let pendingHover = null;  // latest target seen while held
      let hoverOrigin = null;   // canvas point the popup was last placed at
      /** The popup's box in map-canvas pixels, or null when closed. */
      const popupCanvasRect = () => {
        const el = popup.isOpen() ? popup.getElement() : null;
        if (!el) return null;
        const r = el.getBoundingClientRect();
        const c = map.getCanvas().getBoundingClientRect();
        return { left: r.left - c.left, top: r.top - c.top, right: r.right - c.left, bottom: r.bottom - c.top };
      };
      const clearLinger = () => {
        if (lingerTimer) clearTimeout(lingerTimer);
        lingerTimer = null;
      };
      const hideHover = () => {
        clearLinger();
        clearDwell();
        hoverIsResult = false;
        pendingHover = null;
        hoverHtml = '';
        overPopup = false;
        popup.remove();
      };
      const fitHover = (lngLat) => {
        const content = popup.getElement()?.querySelector('.maplibregl-popup-content');
        if (!content) { popup.setLngLat(lngLat); return; }
        const pos = map.project(lngLat);
        const H = map.getCanvas().clientHeight;
        const W = map.getCanvas().clientWidth;
        const below = H - pos.y;
        content.style.maxHeight = `${Math.max(120, Math.max(below, pos.y) - 16)}px`;
        popup.options.anchor = `${below >= pos.y ? 'top' : 'bottom'}-${pos.x < W / 2 ? 'left' : 'right'}`;
        popup.setLngLat(lngLat);
      };
      const placeHover = ({ html, lngLat, geom, isResult = false }) => {
        clearDwell();
        hoverHtml = html;
        hoverIsResult = !!isResult;
        popup.setLngLat(lngLat).setHTML(html).addTo(map);
        const el = popup.getElement();
        // Fit inside the map, whose height varies with the layout: a tall
        // popup scrolls (style.css) instead of running past the map's edge
        // with its action row out of reach. MapLibre's auto-anchor puts it
        // below the point whenever it fits neither way, so the side is
        // picked here — whichever of above/below has more room — and the
        // height capped to that room. Popup has no setAnchor; options.
        // anchor is what its _update reads, and setLngLat re-runs it.
        fitHover(lngLat);
        // remove() discards the container, so a re-added popup has a
        // fresh element; the flag keeps one listener pair per element.
        if (el && !el.dataset.hoverWired) {
          el.dataset.hoverWired = '1';
          el.addEventListener('mouseenter', () => { overPopup = true; clearLinger(); });
          el.addEventListener('mouseleave', () => { overPopup = false; pendingHover = null; startLinger(); });
        }
        wireRollCopy(popup);
        wirePermitLinks(popup);
        wireCoordsCopy(popup, polygonBboxMidpoint(geom) ?? [lngLat.lng, lngLat.lat]);
      };
      function startLinger() {
        if (lingerTimer) return;
        lingerTimer = setTimeout(() => {
          lingerTimer = null;
          if (overPopup) return;
          const next = pendingHover;
          pendingHover = null;
          if (next) {
            placeHover(next);
            hoverOrigin = map.project(next.lngLat);
          } else { hoverHtml = ''; hoverIsResult = false; popup.remove(); }
        }, HOVER_LINGER_MS);
      }
      /** Route one mousemove: `next` is { html, lngLat, geom } for what is
       *  under the pointer, or null for nothing. */
      const hoverTo = (next, pt) => {
        if (overPopup) return;
        if (!popup.isOpen()) {
          clearLinger();
          clearDwell();
          pendingHover = null;
          if (next) { placeHover(next); hoverOrigin = pt; }
          return;
        }
        // Held only while the pointer is closing on the popup (reachHold);
        // hovering back onto the parcel you wanted lets go at once.
        const zone = reachHold(pt, popupCanvasRect(), hoverOrigin, { margin: HOVER_REACH_PX });
        if (next && next.html === hoverHtml) {
          // Same parcel: follow the cursor unless it is on its way over.
          clearLinger();
          clearDwell();
          pendingHover = null;
          if (zone === 'out') { fitHover(next.lngLat); hoverOrigin = pt; }
          return;
        }
        if (zone === 'out') {
          pendingHover = null;
          if (next) {
            clearLinger();
            // A background parcel only takes over from a result after a
            // short dwell; result-to-result and anything-to-result stay
            // instant, so scanning the comps is unchanged.
            if (hoverIsResult && !next.isResult) {
              if (dwellHtml !== next.html) {
                clearDwell();
                dwellHtml = next.html;
                dwellTimer = setTimeout(() => {
                  dwellTimer = null;
                  dwellHtml = '';
                  if (overPopup) return;
                  placeHover(next);
                  hoverOrigin = map.project(next.lngLat);
                }, NON_RESULT_DWELL_MS);
              }
              return;
            }
            placeHover(next);
            hoverOrigin = pt;
          } else {
            clearDwell();
            startLinger();   // off every parcel: linger, then close
          }
          return;
        }
        // On its way to the popup across another parcel (or bare map):
        // hold what is shown. Right beside it, hold for as long as the
        // pointer stays; further out in the funnel, for the linger time.
        clearDwell();
        pendingHover = next;
        if (zone === 'near') clearLinger();
        else startLinger();
      };
      // ---- Multi-parcel-sale group highlight -------------------------
      // Hovering any parcel of a sale lights up every parcel in the same
      // transaction (outline 2→3 px, fill 0.3→0.5) so an assembly reads
      // as one deal rather than several neighbouring lots. Driven by
      // `_saleGroupRollIds`, the JSON list of sibling rolls stamped in
      // lib/sales.js; a property search has no such stamp and no-ops.
      let activeGroupRolls = [];
      const clearGroupHover = () => {
        for (const id of activeGroupRolls) {
          map.setFeatureState({ source: 'assess-context', id }, { groupHover: false });
        }
        activeGroupRolls = [];
      };
      const setGroupHover = (rolls) => {
        if (!Array.isArray(rolls) || rolls.length === 0) { clearGroupHover(); return; }
        // No-op when the same group is already lit, so a mousemove across
        // one parcel doesn't churn feature-state on every pixel.
        if (activeGroupRolls.length === rolls.length
            && activeGroupRolls.every((v, i) => v === rolls[i])) return;
        clearGroupHover();
        for (const id of rolls) {
          if (id == null || id === '') continue;
          map.setFeatureState({ source: 'assess-context', id }, { groupHover: true });
          activeGroupRolls.push(id);
        }
      };
      // Leaving the canvas entirely fires no mousemove, so the last
      // hovered group would stay lit until the cursor came back.
      map.getCanvas().addEventListener('mouseout', clearGroupHover);
      // Exposed so the data setters can drop stale state when the result
      // set changes — a roll that reappears in a later search would
      // otherwise come back still lit from the previous one.
      map._clearGroupHover = clearGroupHover;
      /** Parse `_saleGroupRollIds` back to an array. MapLibre hands
       *  properties back as strings, and the value may already be an
       *  array when read straight off the source, so accept both. */
      const readSaleGroupRolls = (props) => {
        const raw = props?._saleGroupRollIds;
        if (raw == null) return null;
        if (Array.isArray(raw)) return raw.map(String);
        try {
          const parsed = JSON.parse(String(raw));
          return Array.isArray(parsed) ? parsed.map(String) : null;
        } catch { return null; }
      };

      map.on('mousemove', (e) => {
        if (!map.isStyleLoaded()) return;
        // Stand down while an area-selection tool is armed: the hover
        // popup would sit on top of the exact point being aimed at.
        if (hoverStoodDown()) {
          hideHover();
          clearGroupHover();
          return;
        }
        const dwellingHits = DWELLING_LAYER_IDS
          .filter((id) => map.getLayer(id))
          .flatMap((id) => map.queryRenderedFeatures(e.point, { layers: [id] }));
        if (dwellingHits.length) {
          map.getCanvas().style.cursor = 'pointer';
          hoverTo({ html: dwellingUnitHtml(dwellingHits[0].properties), lngLat: e.lngLat, geom: null, isResult: true }, e.point);
          return;
        }
        let primaryHits = map.getLayer('parcel-fill')
          ? map.queryRenderedFeatures(e.point, { layers: ['parcel-fill'] })
          : [];
        let contextHits = map.getLayer('assess-context-fill')
          ? map.queryRenderedFeatures(e.point, { layers: ['assess-context-fill'] })
          : [];
        // Snap: nothing from the results right under the pointer, but one
        // within RESULT_SNAP_PX: that one wins over whatever background
        // parcel the pointer has just strayed onto.
        if (!primaryHits.length && !contextHits.length) {
          const box = [[e.point.x - RESULT_SNAP_PX, e.point.y - RESULT_SNAP_PX],
            [e.point.x + RESULT_SNAP_PX, e.point.y + RESULT_SNAP_PX]];
          if (map.getLayer('parcel-fill')) primaryHits = map.queryRenderedFeatures(box, { layers: ['parcel-fill'] });
          if (map.getLayer('assess-context-fill')) contextHits = map.queryRenderedFeatures(box, { layers: ['assess-context-fill'] });
          // One parcel, not a mix of two: keep whichever layer answered.
          if (primaryHits.length && contextHits.length) contextHits = [];
        }
        const onResult = primaryHits.length > 0 || contextHits.length > 0;
        // Light the hovered parcel's whole sale group. Runs before the
        // early returns below so moving off a parcel onto an overlay
        // still clears it.
        setGroupHover(readSaleGroupRolls(contextHits[0]?.properties) || []);
        // Citywide-parcels-fill is consulted only when no search-result
        // layer matches. queryRenderedFeatures honours layer visibility,
        // so this is a no-op when Show All Parcels is off. Search results
        // win over citywide because the live SoDA data on results is
        // richer (e.g. address-enrichment + partial-lot flags).
        let citywideHits = [];
        let surveyLot = null;
        // Under an as-of date the one hover box off the results is the
        // as-of parcel's: what that land was THEN. Today's fabric and survey
        // tooltips stand down, so two boxes naming two rolls never show.
        // (A result row already carries the snapshot's record.)
        if (!primaryHits.length && !contextHits.length && historicalOn
            && map.getLayer('historical-parcels-fill')) {
          const asOfHit = map.queryRenderedFeatures(e.point, { layers: ['historical-parcels-fill'] })[0];
          if (asOfHit) {
            map.getCanvas().style.cursor = 'pointer';
            hoverTo({
              html: historicalParcelHtml(asOfHit.properties, historicalSnap ?? ''),
              lngLat: e.lngLat, geom: null, isResult: false,
            }, e.point);
            return;
          }
        }
        if (!primaryHits.length && !contextHits.length) {
          if (map.getLayer('citywide-parcels-fill')) {
            citywideHits = map.queryRenderedFeatures(e.point, { layers: ['citywide-parcels-fill'] });
          }
          // All Survey Parcels: the lot leads. With All Assessment Parcels
          // also on, the parcel under it follows as its own block — the
          // Survey-over-Assessment pair a legal-description search shows —
          // and the lot drops its stamped roll/address so they aren't said
          // twice.
          surveyLot = citywideSurveyAt(map, e.point);
          if (surveyLot && citywideHits.length) surveyLot._hideAsmt = true;
        }
        if (!primaryHits.length && !contextHits.length && !citywideHits.length && !surveyLot) {
          hoverTo(null, e.point);
          map.getCanvas().style.cursor = '';
          return;
        }
        map.getCanvas().style.cursor = 'pointer';
        const primaryProps = primaryHits[0]?.properties
          ?? surveyLot
          ?? (contextHits.length ? null : citywideHits[0]?.properties);
        const contextProps = contextHits[0]?.properties
          ?? (surveyLot ? citywideHits[0]?.properties : undefined);
        const hoverGeom = (primaryHits[0] ?? contextHits[0] ?? citywideHits[0])?.geometry;
        hoverTo({
          // MLS area from the parcel's own midpoint, not the pointer, so
          // the html stays identical while the pointer moves within one
          // parcel (hoverTo compares html to spot "same parcel").
          html: combinedPopupHtml(primaryProps, contextProps, {
            actions: true,
            point: polygonBboxMidpoint(hoverGeom) ?? [e.lngLat.lng, e.lngLat.lat],
          }),
          lngLat: e.lngLat,
          geom: hoverGeom,
          isResult: onResult,
        }, e.point);
      });
      map.on('mouseout', (e) => {
        map.getCanvas().style.cursor = '';
        // Moving onto the popup itself is not leaving: its mouseenter
        // takes over. Anything else lingers, then closes.
        const to = e.originalEvent?.relatedTarget;
        if (to && popup.getElement()?.contains(to)) return;
        pendingHover = null;
        clearDwell();
        if (popup.isOpen()) startLinger();
      });

      // Click a parcel → scroll the results table to the matching row AND
      // leave a popup behind. Both layers participate so a click on either
      // the blue lot or the red building outline lands on the row.
      //
      // The popup half used to be missing, and the row-scroll is exactly
      // what exposed it: clicking a result jumps the table below the map,
      // the cursor follows it off the canvas, and `map.on('mouseout')`
      // removes the hover popup on the way out — so the parcel you just
      // clicked to read about is the one whose details vanish
      // (Jason, 2026-08-24). Search results were the ONLY clickable
      // feature without a sticky popup of their own; citywide parcels,
      // dwelling units, contaminated sites, zoning, secondary plans and
      // transit stops all had one.
      //
      // Same content as the hover popup rather than a second format,
      // because it is the same parcel — this is the hover popup made to
      // stay put, not a new card. Content is recomputed from the layers
      // under the click (not from e.features) so a parcel hit in both
      // layers renders one combined block, identical to hover.
      const resultClickPopup = createClickPopup(maplibregl.Popup, map, { rank: POPUP_RANK.parcel });
      // Keep the sticky parcel popup inside the map and clear of the Find
      // box (2026-12-03). MapLibre's own placement only knows the map's
      // edges, and only by the popup's size: on a short map (browser zoom
      // leaves it 320px tall) the popup ran past the bottom edge, or sat
      // above the point and under the Find box with its title and roll cut
      // off. Left alone when the default placement already fits, so the
      // full-size map looks as it did. Same idea as fitHover below: pick
      // the side with more room, cap the height to it, scroll inside.
      const fitResultPopup = (lngLat) => {
        const el = resultClickPopup.getElement();
        const content = el?.querySelector('.maplibregl-popup-content');
        if (!content) return;
        const host = map.getContainer().getBoundingClientRect();
        const findEl = map.getContainer().parentElement?.querySelector('.map-address-search')
          ?? document.querySelector('.map-address-search');
        const find = findEl?.getBoundingClientRect();
        const hits = (a, b) => !!a && !!b && a.width > 0 && b.width > 0
          && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
        const now = content.getBoundingClientRect();
        const outside = now.top < host.top || now.bottom > host.bottom
          || now.left < host.left || now.right > host.right;
        if (!outside && !hits(now, find)) return;
        const pos = map.project(lngLat);
        const W = host.width;
        const H = host.height;
        const w = now.width;
        // Horizontal: centred on the point as MapLibre does, unless that
        // runs off an edge; then to whichever side of the point it fits.
        const sides = [['', pos.x - w / 2], ['-left', pos.x], ['-right', pos.x - w]];
        const [side, x0] = sides.find(([, x]) => x >= 0 && x + w <= W) ?? sides[0];
        // Room above stops at the Find box when the popup would sit under it.
        const fx0 = find ? find.left - host.left : 0;
        const fx1 = find ? find.right - host.left : 0;
        const underFind = !!find && find.width > 0 && x0 < fx1 + 6 && x0 + w > fx0 - 6;
        const ceiling = underFind ? find.bottom - host.top + 6 : 0;
        const above = pos.y - ceiling;
        const below = H - pos.y;
        const TIP = 14;                           // the popup's tip, plus a hair
        content.style.maxHeight = `${Math.max(96, Math.max(above, below) - TIP - 6)}px`;
        content.style.overflowY = 'auto';
        resultClickPopup.options.anchor = `${below >= above ? 'top' : 'bottom'}${side}`;
        resultClickPopup.setLngLat(lngLat);
      };
      const handleResultClick = (e) => {
        const key = e.features?.[0]?.properties?._rowKey;
        // Phone: the popup has no room on a 375px map, and the parcel's card
        // in the sheet is the detail surface. onFeatureClick answers true
        // when it found and revealed the card; otherwise (another page, a
        // parcel outside the results) the popup below still opens.
        if (isPhone() && key != null && onFeatureClick && onFeatureClick(key) === true) {
          hideHover();
          return;
        }
        // The sticky popup replaces the hover one; both at once would be
        // the same parcel twice.
        hideHover();
        if (key != null && onFeatureClick) onFeatureClick(key);

        const primaryHits = map.getLayer('parcel-fill')
          ? map.queryRenderedFeatures(e.point, { layers: ['parcel-fill'] })
          : [];
        const contextHits = map.getLayer('assess-context-fill')
          ? map.queryRenderedFeatures(e.point, { layers: ['assess-context-fill'] })
          : [];
        const primaryProps = primaryHits[0]?.properties ?? null;
        const contextProps = contextHits[0]?.properties;
        if (!primaryProps && !contextProps) return;
        const clickGeom = (primaryHits[0] ?? contextHits[0])?.geometry;
        resultClickPopup
          .setLngLat(e.lngLat)
          .setHTML(combinedPopupHtml(primaryProps, contextProps, {
            actions: true,
            point: polygonBboxMidpoint(clickGeom) ?? [e.lngLat.lng, e.lngLat.lat],
          }))
          .addTo(map);
        // The two copy links, wired only on THIS sticky popup. The hover
        // popup draws the same parcel through the same builder but never
        // gets an action row (see combinedPopupHtml) — a link the pointer
        // cannot reach without dismissing the thing it sits in is not a
        // link. Coordinates come off the rendered polygon, the same bbox
        // midpoint the citywide popup copies, so the two popups hand out
        // the same point for the same parcel; the click point is the
        // fallback for a geometry that renders empty.
        wireRollCopy(resultClickPopup);
        wirePermitLinks(resultClickPopup);
        const clickedGeom = primaryHits[0]?.geometry ?? contextHits[0]?.geometry;
        wireCoordsCopy(resultClickPopup,
          polygonBboxMidpoint(clickedGeom) ?? [e.lngLat.lng, e.lngLat.lat]);
        placeResultPopup(e.lngLat);
      };
      // Start from MapLibre's own placement, then fit. A popup placed for
      // an earlier click, or for the map's earlier size, carries that fit's
      // anchor and height.
      const placeResultPopup = (lngLat) => {
        const content = resultClickPopup.getElement()?.querySelector('.maplibregl-popup-content');
        if (content) { content.style.maxHeight = ''; content.style.overflowY = ''; }
        resultClickPopup.options.anchor = undefined;
        resultClickPopup.setLngLat(lngLat);
        fitResultPopup(lngLat);
      };
      // The same placement again whenever the map's CSS size changes while
      // the popup is open: browser zoom, a window resize, the layout going
      // to the phone sheet. Without it a popup opened at 100% kept that
      // placement at 250% and ended up under the Find box until it was
      // closed and reopened (2026-12-03). A frame later, so the Find box
      // and the map have their new layout when they are measured.
      let refitFrame = 0;
      map.on('resize', () => {
        if (!resultClickPopup.isOpen()) return;
        cancelAnimationFrame(refitFrame);
        refitFrame = requestAnimationFrame(() => {
          if (resultClickPopup.isOpen()) placeResultPopup(resultClickPopup.getLngLat());
        });
      });
      // Registered per layer, so a click where both overlap fires twice.
      // Harmless and deliberate: the second pass recomputes the identical
      // HTML at the identical position, and onFeatureClick was already
      // idempotent for the same reason before the popup existed.
      onLayerClick(map, 'parcel-fill', handleResultClick);
      onLayerClick(map, 'assess-context-fill', handleResultClick);

      // Click a citywide-parcels polygon → sticky popup with the
      // roll #, address, an Assessment-page link, and a GPS Coordinates
      // copy-to-clipboard action. Search-result clicks (parcel-fill
      // / assess-context-fill) take precedence — the citywide popup
      // is only for parcels NOT in the active search, since for
      // active-result parcels the row click + parcel-summary card
      // already handle the interaction.
      const citywideClickPopup = createClickPopup(maplibregl.Popup, map, { rank: POPUP_RANK.parcel });
      // One handler for the two layers that expose a NON-result parcel to a
      // click: the citywide wash, and the amber Zoning Changes fill, which is
      // its own hit target so a rezoned parcel opens its popup (by-law block
      // included) without All Assessment Parcels having to be on.
      const citywideClick = (layerId) => (e) => {
        if (map.getLayoutProperty(layerId, 'visibility') !== 'visible') return;
        // Search-result layer takes precedence.
        const overSearchResult =
             (map.getLayer('parcel-fill')          && map.queryRenderedFeatures(e.point, { layers: ['parcel-fill'] }).length > 0)
           || (map.getLayer('assess-context-fill')  && map.queryRenderedFeatures(e.point, { layers: ['assess-context-fill'] }).length > 0);
        const overDwelling = DWELLING_LAYER_IDS.some((id) =>
          map.getLayer(id) && map.queryRenderedFeatures(e.point, { layers: [id] }).length > 0
        );
        if (overSearchResult || overDwelling) return;
        const f = e.features?.[0];
        if (!f) return;
        const surveyLot = citywideSurveyAt(map, e.point);
        if (surveyLot) surveyLot._hideAsmt = true;   // the assessment block follows
        hideHover();
        // Compute the popup's coordinate-copy target from the actual
        // polygon (bbox midpoint is a stable approximation of centroid
        // that doesn't need turf). Falls back to the click point on
        // the rare case the rendered geometry is empty. The MLS area
        // line is looked up at the same point.
        const rendered = map.queryRenderedFeatures(e.point, { layers: [layerId] })[0];
        const center = polygonBboxMidpoint(rendered?.geometry)
          ?? [e.lngLat.lng, e.lngLat.lat];
        citywideClickPopup
          .setLngLat(e.lngLat)
          .setHTML((surveyLot
            ? `${surveyBlockHtml(surveyLot)}${POPUP_RULE}<strong style="color:#8a6500">Assessment Parcel</strong><br>${citywideParcelHtml(f.properties)}`
            : citywideParcelHtml(f.properties)) + mlsAreaLineHtml(center))
          .addTo(map);
        wireCoordsCopy(citywideClickPopup, center);
        wireRollCopy(citywideClickPopup);
        wirePermitLinks(citywideClickPopup);
      };
      onLayerClick(map, 'citywide-parcels-fill', citywideClick('citywide-parcels-fill'));
      onLayerClick(map, 'mf-fill', citywideClick('mf-fill'));
      // A survey lot clicked with All Assessment Parcels off (or with no
      // assessment parcel over it) never reaches citywideClick; give it the
      // lot alone, with its stamped roll(s) + address(es). Registered on the
      // map, not the layer: the survey layers are added lazily on first
      // toggle.
      map.on('click', (e) => {
        if (clickOwnedByTool(map, e)) return;
        const surveyLot = citywideSurveyAt(map, e.point);
        if (!surveyLot || parcelAt(map, e.point, ['citywide-survey-fill'])) return;
        citywideClickPopup.setLngLat(e.lngLat)
          .setHTML(surveyBlockHtml(surveyLot) + mlsAreaLineHtml([e.lngLat.lng, e.lngLat.lat]))
          .addTo(map);
      });
      onLayerClick(map, 'zoning-changes-citywide-fill', citywideClick('zoning-changes-citywide-fill'));

      const dwellingClickPopup = createClickPopup(maplibregl.Popup, map);
      const handleDwellingClick = (e) => {
        const feature = e.features?.[0];
        if (!feature) return;
        dwellingClickPopup
          .setLngLat(e.lngLat)
          .setHTML(dwellingUnitHtml(feature.properties, true))
          .addTo(map);
      };
      onLayerClick(map, 'dwelling-units-multi-circle', handleDwellingClick);
      onLayerClick(map, 'dwelling-units-single-label', handleDwellingClick);
      onLayerClick(map, 'dwelling-condo-circle', handleDwellingClick);

      // Click a contaminated-site circle → standalone popup with the
      // site name, address, status pill, and a link out to the
      // Manitoba registry page for that site.
      const contamPopup = createClickPopup(maplibregl.Popup, map);
      onLayerClick(map, 'contam-circle', (e) => {
        const p = e.features?.[0]?.properties;
        if (!p) return;
        contamPopup
          .setLngLat(e.lngLat)
          .setHTML(contamPopupHtml(p))
          .addTo(map);
      });
      map.on('mouseenter', 'contam-circle', () => {
        if (map.getLayoutProperty('contam-circle', 'visibility') === 'visible') {
          map.getCanvas().style.cursor = 'pointer';
        }
      });
      map.on('mouseleave', 'contam-circle', () => {
        map.getCanvas().style.cursor = '';
      });

      // Public Notices & Rezonings: a point opens its popup; a cluster
      // zooms in to split.
      const noticePopup = createClickPopup(maplibregl.Popup, map, { maxWidth: '340px' });
      onLayerClick(map, 'public-notices-point', (e) => {
        if (map.getLayoutProperty('public-notices-point', 'visibility') !== 'visible') return;
        const f = e.features?.[0];
        if (!f) return;
        noticePopup.setLngLat(f.geometry.coordinates).setHTML(publicNoticeHtml(f.properties)).addTo(map);
      });
      onLayerClick(map, 'public-notices-cluster', async (e) => {
        if (map.getLayoutProperty('public-notices-cluster', 'visibility') !== 'visible') return;
        const f = e.features?.[0];
        const id = f?.properties?.cluster_id;
        if (id == null) return;
        try {
          const zoom = await map.getSource('public-notices').getClusterExpansionZoom(id);
          map.easeTo({ center: f.geometry.coordinates, zoom });
        } catch { /* source replaced mid-click */ }
      });
      for (const id of ['public-notices-point', 'public-notices-cluster']) {
        map.on('mouseenter', id, () => {
          if (map.getLayoutProperty(id, 'visibility') === 'visible') map.getCanvas().style.cursor = 'pointer';
        });
        map.on('mouseleave', id, () => { map.getCanvas().style.cursor = ''; });
      }

      // Redevelopment permits: a point opens its popup; a cluster zooms in.
      const redevPopup = createClickPopup(maplibregl.Popup, map, { maxWidth: '320px' });
      onLayerClick(map, 'redev-permits-point', (e) => {
        if (map.getLayoutProperty('redev-permits-point', 'visibility') !== 'visible') return;
        const f = e.features?.[0];
        if (!f) return;
        redevPopup.setLngLat(f.geometry.coordinates).setHTML(redevPermitHtml(f.properties)).addTo(map);
      });
      onLayerClick(map, 'redev-permits-cluster', async (e) => {
        if (map.getLayoutProperty('redev-permits-cluster', 'visibility') !== 'visible') return;
        const f = e.features?.[0];
        const id = f?.properties?.cluster_id;
        if (id == null) return;
        try {
          const zoom = await map.getSource('redev-permits').getClusterExpansionZoom(id);
          map.easeTo({ center: f.geometry.coordinates, zoom });
        } catch { /* source replaced mid-click */ }
      });
      for (const id of ['redev-permits-point', 'redev-permits-cluster']) {
        map.on('mouseenter', id, () => {
          if (map.getLayoutProperty(id, 'visibility') === 'visible') map.getCanvas().style.cursor = 'pointer';
        });
        map.on('mouseleave', id, () => { map.getCanvas().style.cursor = ''; });
      }

      // Development Permits and Historical Resources: a point opens its
      // popup (every record at that exact point); a cluster zooms in.
      const devPermitPopup = createClickPopup(maplibregl.Popup, map, { maxWidth: '320px' });
      onLayerClick(map, 'dev-permits-point', (e) => {
        const at = featuresAtSamePoint(e.features);
        if (at.length) devPermitPopup.setLngLat(at[0].geometry.coordinates).setHTML(devPermitsHtml(at)).addTo(map);
      });
      onLayerClick(map, 'dev-permits-cluster', async (e) => {
        const f = e.features?.[0];
        const id = f?.properties?.cluster_id;
        if (id == null) return;
        try {
          const zoom = await map.getSource('dev-permits').getClusterExpansionZoom(id);
          map.easeTo({ center: f.geometry.coordinates, zoom });
        } catch { /* source replaced mid-click */ }
      });
      const heritagePopup = createClickPopup(maplibregl.Popup, map, { maxWidth: '340px' });
      onLayerClick(map, 'heritage-point', (e) => {
        const at = featuresAtSamePoint(e.features);
        if (at.length) heritagePopup.setLngLat(at[0].geometry.coordinates).setHTML(heritageHtml(at)).addTo(map);
      });
      for (const id of ['dev-permits-point', 'dev-permits-cluster', 'heritage-point']) {
        map.on('mouseenter', id, () => { map.getCanvas().style.cursor = 'pointer'; });
        map.on('mouseleave', id, () => { map.getCanvas().style.cursor = ''; });
      }

      // New Plans: click a plan (outline or dot) for its number and window.
      const newPlanPopup = createClickPopup(maplibregl.Popup, map, { maxWidth: '320px' });
      for (const id of ['new-plans-fill', 'new-plans-point']) {
        onLayerClick(map, id, (e) => {
          if (map.getLayoutProperty(id, 'visibility') !== 'visible') return;
          const p = e.features?.[0]?.properties;
          if (!p) return;
          newPlanPopup.setLngLat(e.lngLat).setHTML(newPlanHtml(p)).addTo(map);
        });
        map.on('mouseenter', id, () => {
          if (map.getLayoutProperty(id, 'visibility') === 'visible') map.getCanvas().style.cursor = 'pointer';
        });
        map.on('mouseleave', id, () => { map.getCanvas().style.cursor = ''; });
      }

      // New Condos: click a development for its type, year and unit count.
      const newCondoPopup = createClickPopup(maplibregl.Popup, map, { maxWidth: '320px' });
      onLayerClick(map, 'new-condos-point', (e) => {
        if (map.getLayoutProperty('new-condos-point', 'visibility') !== 'visible') return;
        const p = e.features?.[0]?.properties;
        if (!p) return;
        newCondoPopup.setLngLat(e.lngLat).setHTML(newCondoHtml(p)).addTo(map);
      });
      map.on('mouseenter', 'new-condos-point', () => {
        if (map.getLayoutProperty('new-condos-point', 'visibility') === 'visible') map.getCanvas().style.cursor = 'pointer';
      });
      map.on('mouseleave', 'new-condos-point', () => { map.getCanvas().style.cursor = ''; });

      // Click an MLS area -> its code and board.
      const mlsPopup = createClickPopup(maplibregl.Popup, map, { rank: POPUP_RANK.area });
      onLayerClick(map, 'mls-area-fill', (e) => {
        if (map.getLayoutProperty('mls-area-fill', 'visibility') !== 'visible') return;
        const p = e.features?.[0]?.properties;
        if (!p) return;
        mlsPopup.setLngLat(e.lngLat).setHTML(mlsAreaHtml(p)).addTo(map);
      });
      map.on('mouseenter', 'mls-area-fill', () => {
        if (map.getLayoutProperty('mls-area-fill', 'visibility') === 'visible') map.getCanvas().style.cursor = 'pointer';
      });
      map.on('mouseleave', 'mls-area-fill', () => { map.getCanvas().style.cursor = ''; });

// Click a zoning polygon → show a popup with the zone code and
      // description. Skipped when the zoning layer is hidden (clicks pass
      // through to whatever's underneath, including parcel-fill above it).
      const zoningPopup = createClickPopup(maplibregl.Popup, map, { rank: POPUP_RANK.area });
      onLayerClick(map, 'zoning-fill', (e) => {
        // Don't intercept the click if a parcel was also under it — let the
        // parcel handler win since that's the user's primary interest.
        const parcelHit = map.queryRenderedFeatures(e.point, { layers: ['parcel-fill'] });
        if (parcelHit.length > 0) return;
        const p = e.features?.[0]?.properties;
        if (!p) return;
        zoningPopup
          .setLngLat(e.lngLat)
          .setHTML(zoningPopupHtml(p))
          .addTo(map);
      });
      map.on('mouseenter', 'zoning-fill', () => {
        if (map.getLayoutProperty('zoning-fill', 'visibility') === 'visible') {
          map.getCanvas().style.cursor = 'help';
        }
      });
      map.on('mouseleave', 'zoning-fill', () => {
        map.getCanvas().style.cursor = '';
      });

      // Click popups for the OurWinnipeg overlays. Each defers to the
      // parcel-fill click first so a click that lands on both a parcel
      // and an overlay still scrolls the table to the parcel's row.
      const policyPopup = createClickPopup(maplibregl.Popup, map, { rank: POPUP_RANK.area });
      const policyClick = (htmlBuilder) => (e) => {
        const parcelHit = map.queryRenderedFeatures(e.point, { layers: ['parcel-fill'] });
        if (parcelHit.length > 0) return;
        const p = e.features?.[0]?.properties;
        if (!p) return;
        // The cluster picker owns this click when it is armed for this
        // cluster — see wireClusterPicker.
        if (p.cluster != null && clusterPickerOwns(String(p.cluster))) return;
        policyPopup.setLngLat(e.lngLat).setHTML(htmlBuilder(p)).addTo(map);
      };
      onLayerClick(map, 'secondary-plans-fill', policyClick((p) => {
        const kind = p.plan_kind ?? 'Secondary Plan';
        const name = p.precinct_name ?? p.feature_name ?? '';
        // Open Data only publishes 16 of the City's ~42 adopted secondary
        // plans (5 Precincts + 11 Major Redev Sites). The remaining
        // neighbourhood-area plans (Corydon-Osborne, CentrePlan 2050,
        // Osborne Village, etc.) aren't on Open Data as boundary data.
        // The popup links to the City's Long Range Planning index so
        // the user has a path to look up plans we can't render here.
        return `
          <div style="line-height:1.4;max-width:280px">
            <strong>Secondary Plan</strong> — ${escapeHtml(kind)}
            ${name ? `<br>${escapeHtml(name)}` : ''}
            <hr style="margin:6px 0;border:none;border-top:1px solid #ddd">
            <small>Open Data only publishes 16 of the City's ~42 adopted
            plans. <a href="https://winnipeg.ca/node/44825" target="_blank" rel="noreferrer">See full list →</a></small>
          </div>`;
      }));
      // The infill overlay carries no name field of its own (5guk-f7xw
      // publishes an `id` and nothing else), so the popup is the only
      // place the area can say what it is. The City's own definition is
      // quoted rather than paraphrased — "Mature Community" is a defined
      // term in OurWinnipeg, and an approximation of it would be the
      // kind of thing that ends up in a report.
      //
      // The limitation is stated rather than left to be discovered.
      // The City's own property map divides this envelope into six
      // categories — Infill Guideline Area 1 and Area 2, each with a
      // plain, an Airport PDO and a Secondary Plan variant — and Area 1
      // (predominantly R1) and Area 2 (predominantly R2) carry different
      // guidance. NONE of that split is published on Open Data: the full
      // OurWPG set there is Precinct / New / Mature / Recent Community,
      // Employment Lands, Rural Agricultural, Airport Area, Major
      // Redevelopment Site and the three mixed-use layers, with no
      // infill-guideline-area dataset among them. So this overlay is the
      // OUTER boundary only, and an appraiser reading "Infill Guidelines
      // apply" needs to know it does not tell them which area they are
      // in.
      // The class fill sits above the outer fill, so a click inside the
      // split lands here and says which Area applies; a click in the
      // envelope but outside any class (rare: the two sources disagree
      // by a lot or two at the edge) falls through to the outer handler.
      const INFILL_VARIANT_NOTE = {
        'Airport PDO': 'Also inside the Airport Planned Development Overlay of the Zoning By-law, whose height and use limits apply on top of the guidelines.',
        'Secondary Plan': 'Also covered by an adopted secondary plan, whose policies may modify the guidelines; check the plan for the site.',
      };
      onLayerClick(map, 'infill-class-fill', policyClick((p) => {
        const area = String(p.area ?? '');
        const variant = String(p.variant ?? 'Plain');
        const title = p.title ? escapeHtml(String(p.title)) : `Infill Guideline Area ${escapeHtml(area)}`;
        const zone = area === '1' ? 'predominantly single-family (R1) streets'
          : area === '2' ? 'predominantly two-family (R2) streets' : '';
        const note = INFILL_VARIANT_NOTE[variant];
        return `
        <div style="line-height:1.4;max-width:300px">
          <strong>${title}</strong><br>
          <em>Residential Infill Guidelines, Area ${escapeHtml(area)}</em>
          <hr style="margin:6px 0;border:none;border-top:1px solid #ddd">
          <small>${zone ? `Area ${escapeHtml(area)} guidelines apply: ${zone}.` : ''}
          ${note ? `<br><br>${escapeHtml(note)}` : ''}
          <br><br>
          <span style="color:#b45309">Traced from the City's map at about
          1 m.</span> Verify which area applies at the lot line on the
          <a href="https://legacy.winnipeg.ca/ppd/Mapping/PropertyMap/default.stm" target="_blank" rel="noreferrer">City's Property Map</a>.</small>
        </div>`;
      }));
      onLayerClick(map, 'infill-guideline-fill', policyClick(() => `
        <div style="line-height:1.4;max-width:300px">
          <strong>Infill Area</strong> — Mature Community<br>
          <em>Residential Infill Guidelines apply</em>
          <hr style="margin:6px 0;border:none;border-top:1px solid #ddd">
          <small>Winnipeg's earliest neighbourhoods, mostly planned before
          1950 — grid streets, public lanes, connected sidewalks. A subset
          of Established Neighbourhoods.
          <br><br>
          <span style="color:#b45309">Envelope only here.</span> This spot
          is inside the OurWinnipeg Mature Community boundary but outside
          every Infill Guideline Area class the City draws (Area 1 /
          Area 2 and their Airport PDO and Secondary Plan variants);
          check the
          <a href="https://legacy.winnipeg.ca/ppd/Mapping/PropertyMap/default.stm" target="_blank" rel="noreferrer">City's Property Map</a>
          for which one applies.</small>
        </div>`));
      // District Planners: the contact is the point of the layer.
      onLayerClick(map, 'district-planners-fill', policyClick((p) => {
        const emails = String(p.email ?? '').split(',').map((s) => s.trim()).filter(Boolean);
        const emailHtml = emails.map((e) => `<a href="mailto:${escapeHtml(e)}">${escapeHtml(e)}</a>`).join(', ');
        return `
        <div style="line-height:1.4;max-width:300px">
          <strong>${escapeHtml(String(p.name ?? 'Planning district'))}</strong><br>
          <em>District Planner</em>
          <hr style="margin:6px 0;border:none;border-top:1px solid #ddd">
          ${p.planner ? `${escapeHtml(String(p.planner))}<br>` : ''}
          ${emailHtml ? `${emailHtml}<br>` : ''}
          ${p.phone ? `${escapeHtml(String(p.phone))}<br>` : ''}
          <small>Planning, Property &amp; Development district as drawn on
          the City's Property Map; contacts as published there. See the
          <a href="https://www.winnipeg.ca/building-development/city-planning-design/find-district-planner" target="_blank" rel="noreferrer">find-a-district-planner page</a>
          if a contact has changed.</small>
        </div>`;
      }));
      onLayerClick(map, 'centreport-fill', policyClick((p) => (p.part === 'rosser' ? `
        <div style="line-height:1.4;max-width:300px">
          <strong>CentrePort Canada</strong><br>
          <em>RM of Rosser part: Inland Port Special Planning Area</em>
          <hr style="margin:6px 0;border:none;border-top:1px solid #ddd">
          <small>Zoning and development plan here are set by Manitoba
          Regulation 48/2016, not the Rosser by-law. Outline from the
          province's zoning layer.</small>
        </div>` : `
        <div style="line-height:1.4;max-width:300px">
          <strong>CentrePort Canada</strong><br>
          <em>City of Winnipeg part</em>
          <hr style="margin:6px 0;border:none;border-top:1px solid #ddd">
          <small>Canada's inland port and foreign trade zone. Inside
          Winnipeg the land is zoned under the Winnipeg Zoning By-law as
          usual. The Rosser part is the Inland Port Special Planning Area,
          zoned by Manitoba Regulation 48/2016 (see the Manitoba app).
          <br><br>
          <span style="color:#b45309">Outline from CentrePort Canada's
          interactive map, drawn by hand: approximate, not a legal
          boundary.</span>
          <a href="https://centreportcanada.ca/interactive-map/" target="_blank" rel="noreferrer">CentrePort map</a></small>
        </div>`)));
      // Same situation as the infill boundary: 3nva-2f66 publishes an
      // `id` and nothing else, so the popup carries the City's own
      // description of what the policy area is for.
      onLayerClick(map, 'airport-area-fill', policyClick(() => `
        <div style="line-height:1.4;max-width:300px">
          <strong>Airport Area</strong><br>
          <em>OurWinnipeg policy area</em>
          <hr style="margin:6px 0;border:none;border-top:1px solid #ddd">
          <small>Airport Area policies, in section F1 of Complete
          Communities 2.0, support the economic role of Winnipeg James
          Armstrong Richardson International Airport and the surrounding
          lands.
          <br><br>
          <span style="color:#b45309">Not</span> the two things it is
          easily confused with: the <strong>Airport PDO</strong> (a
          zoning overlay in the Winnipeg Zoning By-law) and the
          <strong>Airport Vicinity Protection Area</strong> (provincial,
          restricting residential development by proximity to the
          airport). Neither is mapped here.</small>
        </div>`));
      onLayerClick(map, 'ourwpg-areas-fill', policyClick((p) => `
        <div style="line-height:1.4;max-width:300px">
          <strong>${escapeHtml(p.label ?? '')}</strong><br>
          <em>OurWinnipeg policy area</em>
          <hr style="margin:6px 0;border:none;border-top:1px solid #ddd">
          <small>${escapeHtml(ourWpgArea(p.area)?.text ?? '')}
          <br><br>City policy, not zoning.</small>
        </div>`));
      // The zoning line was checked 2026-12-23 against dxrp-w6re on a ~60 m
      // grid: all four downtown sectors fall inside this boundary and no
      // other zoning district does.
      onLayerClick(map, 'downtown-boundary-fill', policyClick(() => `
        <div style="line-height:1.4;max-width:300px">
          <strong>Downtown Boundary</strong><br>
          <em>CentrePlan 2050 plan area (By-law 72/2024)</em>
          <hr style="margin:6px 0;border:none;border-top:1px solid #ddd">
          <small>Land inside is zoned in the downtown sectors (Character,
          Multi-Use, Downtown Living, Riverbank) under the Downtown Winnipeg
          Zoning By-law 100/2004, not the Winnipeg Zoning By-law 200/2006.
          Turn on Zoning for the sector.
          <br><br>
          <span style="color:#b45309">For a site on the line, confirm the
          zoning with the City.</span>
          <a href="https://dmis.winnipeg.ca/ViewByLaw?bylawId=8800&version=O" target="_blank" rel="noreferrer">By-law 72/2024</a></small>
        </div>`));
      onLayerClick(map, 'malls-corridors-fill', policyClick((p) => `
        <div style="line-height:1.4">
          <strong>${escapeHtml(p.pdo_kind ?? 'Malls and Corridors PDO')}</strong>
          ${p.feature_name ? `<br>${escapeHtml(p.feature_name)}` : ''}
        </div>`));
      // Schedule AC Map 2. The source publishes one feature with a name
      // and nothing else, so the popup carries what the by-law says the
      // shaded area means. Section numbers are Schedule AC's own
      // (By-law 59/2025, passed 26 June 2025).
      onLayerClick(map, 'transit-walkshed-fill', policyClick(() => `
        <div style="line-height:1.4;max-width:300px">
          <strong>Transit Walkshed</strong> — Zoning Schedule AC, Map 2<br>
          <em>Within 800 m walking distance of frequent transit</em>
          <hr style="margin:6px 0;border:none;border-top:1px solid #ddd">
          <small>Schedule AC (Development Requirements for Low Density
          Infill, By-law 59/2025) gives a lot located <strong>entirely</strong>
          inside this shaded area the most permissive infill rights:
          a <strong>4-storey, 39 ft</strong> 4-unit dwelling is permitted
          in R1, R2 and RMF-S (s. 15(1)(ii), 15.1), against 35 ft
          elsewhere.
          <br><br>
          <span style="color:#b45309">Lots only partly inside are
          excluded.</span> Boundary as drawn on the
          <a href="https://legacy.winnipeg.ca/ppd/Mapping/PropertyMap/default.stm" target="_blank" rel="noreferrer">City's Property Map</a>;
          confirm against
          <a href="https://clkapps.winnipeg.ca/DMIS/bylaw.asp?id=200-2006C" target="_blank" rel="noreferrer">By-law 200/2006</a>
          Schedule AC before relying on it.</small>
        </div>`));

      const transitPopup = createClickPopup(maplibregl.Popup, map);
      onLayerClick(map, 'transit-stops-circle', (e) => {
        const p = e.features?.[0]?.properties;
        if (!p) return;
        const code = p.stop_code ? escapeHtml(p.stop_code) : '';
        const name = p.stop_name ? escapeHtml(p.stop_name) : 'Bus stop';
        const routes = p.routes ? escapeHtml(p.routes) : '';
        const liveUrl = code
          ? `https://winnipegtransit.com/en/stop/${encodeURIComponent(p.stop_code)}/schedule/`
          : null;
        const html = `
          <div style="line-height:1.4;max-width:280px">
            <strong>${name}</strong>
            ${code ? `<br><small>Stop #${code}</small>` : ''}
            ${routes ? `<br><strong>Routes</strong> ${routes}` : ''}
            ${liveUrl ? `<br><a href="${liveUrl}" target="_blank" rel="noreferrer">Live arrivals ↗</a>` : ''}
          </div>`;
        transitPopup.setLngLat(e.lngLat).setHTML(html).addTo(map);
      });
      onLayerClick(map, 'transit-routes-line', (e) => {
        const parcelHit = map.queryRenderedFeatures(e.point, { layers: ['parcel-fill'] });
        if (parcelHit.length > 0) return;
        const p = e.features?.[0]?.properties;
        if (!p) return;
        const short = p.route_short_name ? escapeHtml(p.route_short_name) : '';
        const long = p.route_long_name ? escapeHtml(p.route_long_name) : '';
        const routeColor = safeCssColor(p.route_color);
        const swatch = routeColor
          ? `<span style="display:inline-block;width:14px;height:14px;background:${routeColor};border:1px solid #1f2937;border-radius:2px;vertical-align:middle;margin-right:6px"></span>`
          : '';
        transitPopup.setLngLat(e.lngLat).setHTML(`
          <div style="line-height:1.4;max-width:280px">
            ${swatch}<strong>${short ? `Route ${short}` : 'Transit route'}</strong>
            ${long ? `<br>${long}` : ''}
          </div>`).addTo(map);
      });
      for (const layerId of ['transit-stops-circle', 'transit-routes-line']) {
        map.on('mouseenter', layerId, () => {
          if (map.getLayoutProperty(layerId, 'visibility') === 'visible') {
            map.getCanvas().style.cursor = 'pointer';
          }
        });
        map.on('mouseleave', layerId, () => { map.getCanvas().style.cursor = ''; });
      }

      const hoodPopup = new maplibregl.Popup({ closeButton: true });
      // On the Sales tab a cluster click SELECTS rather than explains, so
      // the info popup stands down for exactly the clusters the picker will
      // accept. A cluster the loaded sales never reach is not one of those:
      // there the popup still fires, which is the honest answer to a click
      // that could not have filtered anything ("Cluster: Seven Oaks West,
      // 11 neighbourhoods") instead of a silent no-op the user reads as a
      // broken control.
      onLayerClick(map, 'neighbourhood-clusters-fill', policyClick((p) => {
        const list = p.neighbourhoods
          ? String(p.neighbourhoods).split(';').map((s) => escapeHtml(s.trim())).join(', ')
          : '';
        return `
          <div style="line-height:1.4;max-width:300px">
            <strong>Cluster:</strong> ${escapeHtml(p.cluster || '')}
            ${p.neighbourhood_count ? `<br><small>${escapeHtml(String(p.neighbourhood_count))} neighbourhoods</small>` : ''}
            ${list ? `<br><small style="color:#475569">${list}</small>` : ''}
          </div>`;
      }));
      onLayerClick(map, 'neighbourhoods-fill', policyClick((p) => `
        <div style="line-height:1.4;max-width:280px">
          <strong>Neighbourhood:</strong> ${escapeHtml(p.name || '')}
          ${p.cluster ? `<br><small>Cluster: ${escapeHtml(p.cluster)}</small>` : ''}
        </div>`));
      void hoodPopup;

      const hoodHoverPopup = new maplibregl.Popup({
        closeButton: false,
        closeOnClick: false,
        offset: 8,
        // MapLibre caps popups at 240px; the one-line nowrap label
        // (district + planner name) spills past the dark background
        // at that width, so let it grow to fit.
        maxWidth: 'none',
        className: 'hood-hover-popup hover-popup',
      });
      const hoodHoverHandler = (labelKey) => (e) => {
        if (hoverStoodDown()) {
          hoodHoverPopup.remove();
          return;
        }
        // A property under the cursor owns the hover (Jason, 2026-09-16).
        // These boundaries blanket the city and are the lowest vector layer
        // on the map, so without this the neighbourhood name tags along
        // beside — and sometimes on top of — the parcel popup the user is
        // actually reading.
        if (parcelAt(map, e.point)) {
          hoodHoverPopup.remove();
          return;
        }
        const layerId = e.features?.[0]?.layer?.id;
        if (!layerId || map.getLayoutProperty(layerId, 'visibility') !== 'visible') {
          hoodHoverPopup.remove();
          return;
        }
        const p = e.features?.[0]?.properties;
        if (!p) return;
        const label = p[labelKey];
        if (!label) return;
        hoodHoverPopup
          .setLngLat(e.lngLat)
          .setHTML(`<span class="hood-hover-label">${escapeHtml(String(label))}</span>`)
          .addTo(map);
      };
      // Infill Area hover. The overlay is five large polygons with no
      // labels of their own, so on hover it names itself — "what is this
      // green dashed thing" answered without a click. The `help` cursor
      // is the affordance that there is more in the click popup.
      map.on('mousemove', 'infill-guideline-fill', (e) => {
        if (hoverStoodDown()) { hoodHoverPopup.remove(); return; }
        if (parcelAt(map, e.point)) { hoodHoverPopup.remove(); return; }
        if (map.getLayoutProperty('infill-guideline-fill', 'visibility') !== 'visible') {
          hoodHoverPopup.remove();
          return;
        }
        hoodHoverPopup
          .setLngLat(e.lngLat)
          .setHTML('<span class="hood-hover-label">Infill Area — Mature Community</span>')
          .addTo(map);
      });
      map.on('mouseenter', 'infill-guideline-fill', () => {
        if (map.getLayoutProperty('infill-guideline-fill', 'visibility') !== 'visible') return;
        map.getCanvas().style.cursor = 'help';
      });
      map.on('mouseleave', 'infill-guideline-fill', () => {
        map.getCanvas().style.cursor = '';
        hoodHoverPopup.remove();
      });

      // Infill class hover — names the Area / variant under the cursor.
      map.on('mousemove', 'infill-class-fill', (e) => {
        if (hoverStoodDown()) { hoodHoverPopup.remove(); return; }
        if (parcelAt(map, e.point)) { hoodHoverPopup.remove(); return; }
        if (map.getLayoutProperty('infill-class-fill', 'visibility') !== 'visible') {
          hoodHoverPopup.remove();
          return;
        }
        const p = e.features?.[0]?.properties ?? {};
        const label = p.title ? String(p.title) : `Infill Guideline Area ${p.area ?? ''}`;
        hoodHoverPopup
          .setLngLat(e.lngLat)
          .setHTML(`<span class="hood-hover-label">${escapeHtml(label)}</span>`)
          .addTo(map);
      });
      map.on('mouseenter', 'infill-class-fill', () => {
        if (map.getLayoutProperty('infill-class-fill', 'visibility') !== 'visible') return;
        map.getCanvas().style.cursor = 'help';
      });
      map.on('mouseleave', 'infill-class-fill', () => {
        map.getCanvas().style.cursor = '';
        hoodHoverPopup.remove();
      });

      // District Planners hover — district name and planner.
      map.on('mousemove', 'district-planners-fill', (e) => {
        if (hoverStoodDown()) { hoodHoverPopup.remove(); return; }
        if (parcelAt(map, e.point)) { hoodHoverPopup.remove(); return; }
        if (map.getLayoutProperty('district-planners-fill', 'visibility') !== 'visible') {
          hoodHoverPopup.remove();
          return;
        }
        const p = e.features?.[0]?.properties ?? {};
        const label = [p.name, p.planner].filter(Boolean).map(String).join(' — ');
        if (!label) { hoodHoverPopup.remove(); return; }
        hoodHoverPopup
          .setLngLat(e.lngLat)
          .setHTML(`<span class="hood-hover-label">${escapeHtml(label)}</span>`)
          .addTo(map);
      });
      map.on('mouseenter', 'district-planners-fill', () => {
        if (map.getLayoutProperty('district-planners-fill', 'visibility') !== 'visible') return;
        map.getCanvas().style.cursor = 'help';
      });
      map.on('mouseleave', 'district-planners-fill', () => {
        map.getCanvas().style.cursor = '';
        hoodHoverPopup.remove();
      });

      // CentrePort hover — one unlabelled polygon, same as airport.
      map.on('mousemove', 'centreport-fill', (e) => {
        if (hoverStoodDown()) { hoodHoverPopup.remove(); return; }
        if (parcelAt(map, e.point)) { hoodHoverPopup.remove(); return; }
        if (map.getLayoutProperty('centreport-fill', 'visibility') !== 'visible') {
          hoodHoverPopup.remove();
          return;
        }
        const rosser = e.features?.[0]?.properties?.part === 'rosser';
        hoodHoverPopup
          .setLngLat(e.lngLat)
          .setHTML(`<span class="hood-hover-label">CentrePort Canada — ${rosser ? 'Rosser part (Inland Port SPA, M.R. 48/2016)' : 'City of Winnipeg part'}</span>`)
          .addTo(map);
      });
      map.on('mouseenter', 'centreport-fill', () => {
        if (map.getLayoutProperty('centreport-fill', 'visibility') !== 'visible') return;
        map.getCanvas().style.cursor = 'help';
      });
      map.on('mouseleave', 'centreport-fill', () => {
        map.getCanvas().style.cursor = '';
        hoodHoverPopup.remove();
      });

      // Airport Area hover — one unlabelled polygon, same as infill.
      map.on('mousemove', 'airport-area-fill', (e) => {
        if (hoverStoodDown()) { hoodHoverPopup.remove(); return; }
        if (parcelAt(map, e.point)) { hoodHoverPopup.remove(); return; }
        if (map.getLayoutProperty('airport-area-fill', 'visibility') !== 'visible') {
          hoodHoverPopup.remove();
          return;
        }
        hoodHoverPopup
          .setLngLat(e.lngLat)
          .setHTML('<span class="hood-hover-label">Airport Area — OurWinnipeg policy area</span>')
          .addTo(map);
      });
      map.on('mouseenter', 'airport-area-fill', () => {
        if (map.getLayoutProperty('airport-area-fill', 'visibility') !== 'visible') return;
        map.getCanvas().style.cursor = 'help';
      });
      map.on('mouseleave', 'airport-area-fill', () => {
        map.getCanvas().style.cursor = '';
        hoodHoverPopup.remove();
      });

      // OurWinnipeg areas hover: the area's name.
      map.on('mousemove', 'ourwpg-areas-fill', (e) => {
        const label = e.features?.[0]?.properties?.label;
        if (!label || hoverStoodDown() || parcelAt(map, e.point)) { hoodHoverPopup.remove(); return; }
        hoodHoverPopup.setLngLat(e.lngLat)
          .setHTML(`<span class="hood-hover-label">${escapeHtml(label)}</span>`)
          .addTo(map);
      });
      map.on('mouseenter', 'ourwpg-areas-fill', () => { map.getCanvas().style.cursor = 'help'; });
      map.on('mouseleave', 'ourwpg-areas-fill', () => {
        map.getCanvas().style.cursor = '';
        hoodHoverPopup.remove();
      });

      // Downtown Boundary hover — one unlabelled polygon, same as airport.
      map.on('mousemove', 'downtown-boundary-fill', (e) => {
        if (hoverStoodDown()) { hoodHoverPopup.remove(); return; }
        if (parcelAt(map, e.point)) { hoodHoverPopup.remove(); return; }
        if (map.getLayoutProperty('downtown-boundary-fill', 'visibility') !== 'visible') {
          hoodHoverPopup.remove();
          return;
        }
        hoodHoverPopup
          .setLngLat(e.lngLat)
          .setHTML('<span class="hood-hover-label">Downtown — CentrePlan 2050 plan area</span>')
          .addTo(map);
      });
      map.on('mouseenter', 'downtown-boundary-fill', () => {
        if (map.getLayoutProperty('downtown-boundary-fill', 'visibility') !== 'visible') return;
        map.getCanvas().style.cursor = 'help';
      });
      map.on('mouseleave', 'downtown-boundary-fill', () => {
        map.getCanvas().style.cursor = '';
        hoodHoverPopup.remove();
      });

      // Transit walkshed hover — one unlabelled MultiPolygon, same as
      // infill and airport.
      map.on('mousemove', 'transit-walkshed-fill', (e) => {
        if (hoverStoodDown()) { hoodHoverPopup.remove(); return; }
        if (parcelAt(map, e.point)) { hoodHoverPopup.remove(); return; }
        if (map.getLayoutProperty('transit-walkshed-fill', 'visibility') !== 'visible') {
          hoodHoverPopup.remove();
          return;
        }
        hoodHoverPopup
          .setLngLat(e.lngLat)
          .setHTML('<span class="hood-hover-label">Transit Walkshed — Zoning Schedule AC Map 2 (800 m)</span>')
          .addTo(map);
      });
      map.on('mouseenter', 'transit-walkshed-fill', () => {
        if (map.getLayoutProperty('transit-walkshed-fill', 'visibility') !== 'visible') return;
        map.getCanvas().style.cursor = 'help';
      });
      map.on('mouseleave', 'transit-walkshed-fill', () => {
        map.getCanvas().style.cursor = '';
        hoodHoverPopup.remove();
      });

      map.on('mousemove', 'neighbourhood-clusters-fill', hoodHoverHandler('cluster'));
      map.on('mousemove', 'neighbourhoods-fill', hoodHoverHandler('name'));
      for (const layerId of ['neighbourhood-clusters-fill', 'neighbourhoods-fill']) {
        // `help` says "this will explain itself"; `pointer` says "this will
        // do something". A cluster the picker is armed for does the second,
        // so the cursor has to change with it or the only affordance for
        // click-to-filter is knowing it exists.
        map.on('mouseenter', layerId, (e) => {
          if (map.getLayoutProperty(layerId, 'visibility') !== 'visible') return;
          const name = e.features?.[0]?.properties?.cluster;
          const armed = name != null && clusterPickerOwns(String(name));
          map.getCanvas().style.cursor = armed ? 'pointer' : 'help';
        });
        map.on('mouseleave', layerId, () => {
          map.getCanvas().style.cursor = '';
          hoodHoverPopup.remove();
        });
      }

      const trafficPopup = createClickPopup(maplibregl.Popup, map);
      let trafficClickSeq = 0;
      const trafficClick = (e) => {
        const f = e.features?.[0];
        const p = f?.properties;
        if (!p) return;
        // Counted on every click, not only flow ones: the popup stays open from
        // click to click, so a late history must not land on another line's.
        const seq = ++trafficClickSeq;
        trafficPopup.setLngLat(e.lngLat).setHTML(trafficPopupHtml(p)).addTo(map);
        // Flow map: fill in the same street in every year's map.
        if (p.traffic_kind !== 'flow' || !flowHistoryProvider) return;
        const at = [e.lngLat.lng, e.lngLat.lat];
        flowHistoryProvider(at, bearingNear(f.geometry, at))
          .then((history) => {
            if (seq === trafficClickSeq && trafficPopup.isOpen()) trafficPopup.setHTML(trafficPopupHtml(p, history));
          })
          .catch((err) => console.warn('traffic flow history failed', err));
      };
      onLayerClick(map, 'traffic-lines', trafficClick);
      onLayerClick(map, 'traffic-stations-circle', trafficClick);
      for (const layerId of ['traffic-lines', 'traffic-stations-circle']) {
        map.on('mouseenter', layerId, () => {
          if (map.getLayoutProperty(layerId, 'visibility') === 'visible') {
            map.getCanvas().style.cursor = 'help';
          }
        });
        map.on('mouseleave', layerId, () => {
          map.getCanvas().style.cursor = '';
        });
      }

      // ---------- Historical (as-of-date) overlay ----------
      // Two layers drawn over today's parcels from the wpg-parcel-history CDN
      // (pushed via setHistoricalData): assessment parcels (dashed amber, tinted
      // by size-change band) and survey lots (dashed violet). Added here, after
      // the live layers, so they render on top.
      try {
      // Zoning Changes (amber): every parcel with a known rezoning by-law or
      // a pending rezoning notice, citywide off the tile archive and again
      // on the search results, so the highlight survives either layer being
      // hidden. Both filter on the roll list setZoningAmendments installs;
      // an impossible filter keeps them empty until then.
      map.addLayer({
        id: 'zoning-changes-citywide-line', type: 'line',
        source: 'citywide-parcels', 'source-layer': 'parcels',
        layout: { visibility: 'none', 'line-join': 'round' },
        filter: ['==', ['get', 'roll_number'], '__none__'],
        paint: { 'line-color': '#d97706', 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1.2, 15, 2.2, 18, 3], 'line-opacity': 0.95 },
      });
      map.addLayer({
        id: 'zoning-changes-citywide-fill', type: 'fill',
        source: 'citywide-parcels', 'source-layer': 'parcels',
        layout: { visibility: 'none' },
        filter: ['==', ['get', 'roll_number'], '__none__'],
        paint: { 'fill-color': '#f59e0b', 'fill-opacity': 0.18 },
      }, 'zoning-changes-citywide-line');
      map.addLayer({
        id: 'zoning-changes-results-line', type: 'line', source: 'assess-context',
        layout: { visibility: 'none', 'line-join': 'round' },
        filter: ['==', ['get', 'roll_number'], '__none__'],
        paint: { 'line-color': '#d97706', 'line-width': 3, 'line-opacity': 0.95 },
      });

      // The parcel + survey layers are vector tiles, one archive per snapshot
      // (r/build_historical_tiles.R), added lazily by setHistoricalTileSnapshot
      // the first time a date is chosen — a vector source needs a real URL at
      // creation, and the URL is the snapshot. Click handlers below are
      // registered by layer id and take effect once the layers exist.

      // Click priority: an assessment-parcel click must take precedence over the
      // survey lot beneath it. Each layer defers to higher-priority historical
      // layers rendered under the same point.
      histClickPopup = createClickPopup(maplibregl.Popup, map, { rank: POPUP_RANK.parcel, maxWidth: '340px' });
      let histPopupToken = 0;
      // lineageKind: which archive file answers this layer ('lineage' by roll,
      // 'survey-lineage' by survey id), or null for zoning, which has none.
      // Open the popup for one feature's properties at a point.
      const openHistPopup = (lngLat, p, htmlFn, lineageKind = null, key = null) => {
        const snap = historicalSnap ?? '';
        const token = ++histPopupToken;
        histClickPopup.setLngLat(lngLat).setHTML(htmlFn(p, snap, null)).addTo(map);
        // Lineage arrives a beat later: the tiles carry the neighbourhood
        // slug, and the by-key lineage file for that neighbourhood is
        // fetched (once, then cached) and folded into the open popup. A
        // popup opened on another feature meanwhile keeps its own content.
        if (lineageKind && key && p._nbhd && historicalLineageProvider) {
          historicalLineageProvider(lineageKind, p._nbhd).then((byKey) => {
            const rec = byKey?.[key];
            if (!rec || token !== histPopupToken || !histClickPopup.isOpen()) return;
            histClickPopup.setHTML(htmlFn(p, snap, rec));
          }).catch(() => { /* lineage is a bonus; the popup already stands */ });
        }
      };
      const wireHist = (layerId, htmlFn, deferTo = [], lineageKind = null, keyOf = null) => {
        onLayerClick(map, layerId, (e) => {
          if (!map.getLayer(layerId) || map.getLayoutProperty(layerId, 'visibility') !== 'visible') return;
          for (const other of deferTo) {
            if (map.getLayer(other)
                && map.getLayoutProperty(other, 'visibility') === 'visible'
                && map.queryRenderedFeatures(e.point, { layers: [other] }).length > 0) return;
          }
          const p = e.features?.[0]?.properties;
          if (!p) return;
          openHistPopup(e.lngLat, p, htmlFn, lineageKind, keyOf ? keyOf(p) : null);
        });
        map.on('mouseenter', layerId, () => {
          if (map.getLayoutProperty(layerId, 'visibility') === 'visible') map.getCanvas().style.cursor = 'pointer';
        });
        map.on('mouseleave', layerId, () => { map.getCanvas().style.cursor = ''; });
      };
      wireHist('historical-parcels-fill', historicalParcelHtml, [], 'lineage',
        (p) => (p.roll_number != null && p.roll_number !== '' ? String(p.roll_number) : null));
      wireHist('historical-survey-fill',  historicalSurveyHtml, ['historical-parcels-fill'], 'survey-lineage',
        (p) => (p.survey_id != null && p.survey_id !== '' ? String(p.survey_id) : null));
      // Zoning fill sits beneath both lot layers — defer so a parcel/survey click wins.
      wireHist('historical-zoning-fill', historicalZoningHtml, ['historical-parcels-fill', 'historical-survey-fill']);
      } catch (e) {
        // The historical overlay is additive — never let a problem setting it
        // up prevent the base map from finishing load.
        console.warn('historical overlay layer setup failed:', e);
      }

      // Hybrid satellite: move the two Esri reference rasters
      // (transportation + place names) to the TOP of the layer
      // stack so they paint above any parcel / zoning / policy
      // overlays. Otherwise a zoning fill or sale highlight on
      // top of the satellite imagery would obscure street labels.
      // Order of moveLayer calls is important — the LAST call
      // wins, so transportation moves first and reference moves
      // last, putting place names on top.
      if (map.getLayer('esri-transportation')) map.moveLayer('esri-transportation');
      if (map.getLayer('esri-reference'))      map.moveLayer('esri-reference');

      const NEIGHBOURHOOD_TOP_LAYERS = [
        'neighbourhood-clusters-line-casing',
        'neighbourhood-clusters-line',
        'neighbourhood-clusters-label',
        'neighbourhoods-line-casing',
        'neighbourhoods-line',
        'neighbourhoods-label',
      ];
      for (const id of NEIGHBOURHOOD_TOP_LAYERS) {
        if (map.getLayer(id)) map.moveLayer(id);
      }

      // Water influence — result parcels repainted on the blue ramp
      // from lib/water.js (dark = frontage, pale = near water without
      // it). Drawn over the parcel layers, off by default.
      map.addLayer({
        id: 'water-influence-fill',
        type: 'fill',
        source: 'assess-context',
        layout: { visibility: 'none' },
        filter: ['has', '_waterColor'],
        paint: {
          'fill-color': ['get', '_waterColor'],
          'fill-opacity': 0.75,
        },
      });
      map.addLayer({
        id: 'water-influence-line',
        type: 'line',
        source: 'assess-context',
        layout: { visibility: 'none' },
        filter: ['has', '_waterColor'],
        paint: {
          'line-color': ['get', '_waterColor'],
          'line-width': 1.2,
        },
      });

      // ---- Parcel numbering (leader-line callouts) -------------------
      // When the "Number parcels" toggle is on and the result set has
      // more than one subject, main.js stamps a stable 1..N `_seq` on
      // each parcel (lib/parcelNumbering.js) and pushes them here. Each
      // numbered parcel gets a red badge OFFSET from its bbox midpoint
      // with a thin leader line pointing back to it, at a constant
      // screen size no matter the zoom — a number drawn INSIDE the
      // polygon would shrink below readable size on a typical city lot,
      // and a badge sitting ON the midpoint covered the civic-address /
      // roll labels that are anchored at the same point.
      //
      // Ported from the Manitoba app (mb-parcelsearch map.js + lib/
      // calloutPlacement.js). The leader geometry is screen-space: the
      // badge sits a pixel offset from the midpoint, re-projected on
      // every camera move (the 'move' handler + repositionParcelNumbers)
      // so the offset stays constant in pixels rather than growing with
      // zoom. That offset is per-badge, not shared — parcels close
      // together on screen would otherwise stack their badges on one
      // spot, so lib/calloutPlacement.js bumps the crowded ones outward
      // to clear space and the leader lines keep each number tied to its
      // parcel.
      //
      //   parcel-num-anchors — Point per numbered parcel at its midpoint
      //                        (static; drives the on-parcel dot).
      //   parcel-num-leaders — LineString midpoint→badge (recomputed on move).
      //   parcel-num-labels  — Point at the badge position (recomputed on move).
      //
      // GL layers rather than HTML markers, deliberately: they belong to
      // the WebGL canvas, so anything that reads map.getCanvas() for an
      // image export captures them. DOM markers would not be captured.
      map.addSource('parcel-num-anchors', { type: 'geojson', data: emptyFc() });
      map.addSource('parcel-num-leaders', { type: 'geojson', data: emptyFc() });
      map.addSource('parcel-num-labels',  { type: 'geojson', data: emptyFc() });
      // Per-map numbering state, so a second initMap (an offscreen export
      // map, say) never shares anchors with the visible one.
      map._parcelNumbers = {
        anchors: [],       // [{ key, lng, lat, seq, seqStr, radius }]
        visible: false,
        rafPending: false,
        // key -> candidate slot chosen by the last de-confliction pass.
        // Carried across frames so a bumped badge stays put while its
        // slot holds up, instead of re-shuffling on every camera nudge.
        slots: new Map(),
      };
      // Leader casing (white, wider) under a red hairline so the line
      // reads on both the pale streets basemap and aerial imagery.
      map.addLayer({
        id: 'parcel-num-leader-casing',
        type: 'line',
        source: 'parcel-num-leaders',
        layout: { visibility: 'none', 'line-cap': 'round' },
        paint: { 'line-color': '#ffffff', 'line-width': 3, 'line-opacity': 0.9 },
      });
      map.addLayer({
        id: 'parcel-num-leader',
        type: 'line',
        source: 'parcel-num-leaders',
        layout: { visibility: 'none', 'line-cap': 'round' },
        paint: { 'line-color': PARCEL_NUM_COLOR, 'line-width': 1.4 },
      });
      // Small dot on the parcel itself — the leader's anchor end, so a
      // tiny parcel is unmistakably tagged even when its badge is offset
      // away from it. Radius mirrored by ANCHOR_DOT_RADIUS in
      // lib/calloutPlacement.js.
      map.addLayer({
        id: 'parcel-num-anchor-dot',
        type: 'circle',
        source: 'parcel-num-anchors',
        layout: { visibility: 'none' },
        paint: {
          'circle-radius': 3,
          'circle-color': PARCEL_NUM_COLOR,
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 1.25,
        },
      });
      // Numbered badge — a filled red disc with a white number, ringed
      // white so it reads on both the light basemap and aerial imagery.
      // Grows a step at a time so 2- and 3-digit numbers still fit
      // inside the disc instead of spilling over the white ring.
      //
      // These radii and the stroke width are mirrored by badgeRadius() in
      // lib/calloutPlacement.js, which decides whether two callouts are
      // judged to collide — resize the badge here and you MUST resize it
      // there, or the de-confliction pass will measure the wrong disc.
      map.addLayer({
        id: 'parcel-num-badge',
        type: 'circle',
        source: 'parcel-num-labels',
        layout: { visibility: 'none' },
        paint: {
          'circle-radius': ['step', ['length', ['to-string', ['get', '_seq']]], 11, 2, 12.65, 3, 14.85],
          'circle-color': PARCEL_NUM_COLOR,
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 2.2,
        },
      });
      map.addLayer({
        id: 'parcel-num-text',
        type: 'symbol',
        source: 'parcel-num-labels',
        layout: {
          visibility: 'none',
          'text-field': ['get', '_seqStr'],
          'text-font': ['Open Sans Semibold'],
          'text-size': 14.3,
          // A number must ALWAYS draw. MapLibre's default collision
          // handling would silently cull a badge's digits where two
          // parcels sit close together, leaving a numberless red disc —
          // worse than an overlap, because it reads as a different mark.
          // The leader lines disambiguate any overlap that remains.
          'text-allow-overlap': true,
          'text-ignore-placement': true,
        },
        paint: {
          'text-color': '#ffffff',
          'text-halo-color': PARCEL_NUM_COLOR,
          'text-halo-width': 0.6,
        },
      });
      // Keep the badge offset in pixels constant across zoom levels by
      // re-projecting the leader + label positions whenever the camera
      // moves. rAF-throttled and gated on visibility so it costs nothing
      // when numbering is off (the common case).
      map.on('move', () => {
        const st = map._parcelNumbers;
        if (!st || !st.visible || st.anchors.length === 0 || st.rafPending) return;
        st.rafPending = true;
        requestAnimationFrame(() => {
          st.rafPending = false;
          repositionParcelNumbers(map);
        });
      });

      // The single-result locator pin (setResultPin). Above every parcel
      // and overlay layer, under only the drawn area-selection shapes. A GL
      // symbol, not a maplibregl.Marker, so Generate Map (which copies the
      // canvas) captures it — the same reason the number badges are GL.
      // The subject's perimeter on the Addenda Pack zoning map
      // (setSubjectPerimeter): red over a white halo so it reads on every
      // zone colour, with the Locator pin above it (the Manitoba app's,
      // ported 2026-11-25). Inserted under the number callouts, so a
      // numbered parcel's badge and leader sit on top of the red line
      // (Jason, 2026-11-30).
      map.addSource('subject-perimeter', { type: 'geojson', data: emptyFc() });
      const perimeterBefore = map.getLayer('parcel-num-leader-casing') ? 'parcel-num-leader-casing' : undefined;
      map.addLayer({
        id: 'subject-perimeter-halo', type: 'line', source: 'subject-perimeter',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': '#ffffff', 'line-width': 6, 'line-opacity': 0.95 },
      }, perimeterBefore);
      map.addLayer({
        id: 'subject-perimeter-line', type: 'line', source: 'subject-perimeter',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        // 3 px, from 1.5 (Jason, 2026-12-04): the hairline was lost on the
        // zoning colours.
        paint: { 'line-color': '#d32f2f', 'line-width': 3 },
      }, perimeterBefore);
      map.addImage('result-pin', resultPinImage(), { pixelRatio: 2 });
      map.addSource('result-pin', { type: 'geojson', data: emptyFc() });
      map.addLayer({
        id: 'result-pin', type: 'symbol', source: 'result-pin',
        layout: {
          'icon-image': 'result-pin',
          'icon-anchor': 'bottom',
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
        },
      });

      // Area-selection shapes go in LAST — after every overlay and
      // after the moveLayer reordering above — so a shape the user
      // just drew can never hide beneath a parcel or basemap-reference
      // layer.
      addShapeLayers(map);
    }
  });

  return { map, ready };
}

/**
 * Replace the map's highlighted parcels with the given FeatureCollection
 * and fit the viewport to them. If the FC is empty, reset to Winnipeg.
 * Accepts either Survey Parcels or Assessment Parcels features — the
 * single `parcel-results` source handles both.
 */
/**
 * Push both layers' data onto the map and fit to the union. Either FC can
 * be empty (e.g. a survey-by-plan search where nothing assessment-side
 * matched), in which case only the populated layer drives the bbox.
 */
export function showResults(
  map,
  surveyFc,
  assessFc = { type: 'FeatureCollection', features: [] },
  { fit = true } = {},
) {
  map.getSource('parcel-results').setData(surveyFc);
  clearAssessGroupState(map);
  map.getSource('assess-context').setData(assessFc);
  // `fit: false` is for re-renders driven by a drawn-shape area filter:
  // the shape was placed in the current viewport, so the narrowed set is
  // already on screen and re-framing (or, at zero results, snapping back
  // to the whole city) would only throw away the user's anchor.
  if (!fit) return;
  const allFeatures = [...surveyFc.features, ...assessFc.features];
  if (allFeatures.length === 0) {
    map.flyTo({ center: WINNIPEG_CENTER, zoom: 11 });
    return;
  }
  const combined = { type: 'FeatureCollection', features: allFeatures };
  const [minLon, minLat, maxLon, maxLat] = bbox(combined);
  map.fitBounds(
    [[minLon, minLat], [maxLon, maxLat]],
    { padding: 60, maxZoom: 18, duration: 800 }
  );
}

/**
 * Zoom + center the map on a single feature's bounds. Used when the user
 * clicks a row in the results table — the map flies to that parcel so
 * they can see exactly which highlight corresponds to the row.
 */
export function flyToFeature(map, feature) {
  if (!feature?.geometry) return;
  try {
    const [minLon, minLat, maxLon, maxLat] = bbox(feature);
    map.fitBounds(
      [[minLon, minLat], [maxLon, maxLat]],
      { padding: 80, maxZoom: 19, duration: 700 }
    );
  } catch (err) {
    console.warn('flyToFeature: bbox failed', err);
  }
}

/**
 * Push assessment-parcel polygons onto the secondary outline layer.
 * Used by the legal flow to show the building footprints that contain
 * the user's lot matches. Pass an empty FC to clear it.
 */
export function setAssessContext(map, fc) {
  const src = map.getSource('assess-context');
  if (!src) return;
  clearAssessGroupState(map);
  src.setData(fc);
}

/** Drop every feature-state on assess-context. Called before new data
 *  lands so a roll that appears in both the old and new result sets
 *  can't arrive still lit from the previous hover. */
function clearAssessGroupState(map) {
  if (typeof map._clearGroupHover === 'function') map._clearGroupHover();
  try { map.removeFeatureState({ source: 'assess-context' }); } catch { /* source not ready */ }
}

/**
 * Push the sales-tab subject parcel onto its dedicated map layer.
 * Pass an empty / null FC to clear the highlight. Drawn above the
 * yellow assess-context layer so the blue subject stays visible
 * even when the subject roll is itself one of the loaded sales.
 */
/** Kept parcels' outlines (lib/keptParcels.js toFeatureCollection). */
export function setKeptData(map, fc) {
  map.getSource('kept')?.setData(fc || { type: 'FeatureCollection', features: [] });
}

/**
 * The kept parcel last clicked in the tray (Jason, 2026-12-15): a solid
 * dark-magenta outline on a white casing over a stronger fill, so it
 * reads apart from the dashed kept outlines, the yellow results and the
 * red subject. Pass null to clear it. Its layers are made on first use
 * and lifted to the top on every call, so whatever was drawn since
 * (results, overlays) cannot hide it.
 *
 * `lines` (optional) open a small popup just above the parcel: the first
 * line bold (the address), the rest muted (roll, municipality). A click
 * on the map, or its ×, closes the popup but leaves the highlight;
 * clearing the highlight closes it.
 */
export const KEPT_FOCUS_IDS = ['kept-focus-fill', 'kept-focus-casing', 'kept-focus-line'];
let keptFocusPopup = null;
function keptFocusBox(lines) {
  const box = document.createElement('div');
  box.className = 'kept-focus-popup';
  lines.filter(Boolean).forEach((text, i) => {
    const el = document.createElement(i ? 'div' : 'strong');
    el.textContent = text;
    box.appendChild(el);
  });
  return box;
}
/**
 * Rewrite the open tray popup's lines (the subject was tagged, changed or
 * cleared, or a distance arrived) without moving the map. No-op when the
 * popup is closed: it then shows the new lines on the next tray click.
 */
export function updateKeptFocusLines(lines) {
  if (keptFocusPopup?.isOpen() && lines?.length) keptFocusPopup.setDOMContent(keptFocusBox(lines));
}
export function setKeptFocus(map, geometry, lines) {
  keptFocusPopup?.remove();
  keptFocusPopup = null;
  if (geometry && lines?.length) {
    try {
      const [minLon, , maxLon, maxLat] = bbox({ type: 'Feature', properties: {}, geometry });
      const box = keptFocusBox(lines);
      keptFocusPopup = new maplibregl.Popup({
        closeButton: true, closeOnClick: true, focusAfterOpen: false, anchor: 'bottom', offset: 6,
      })
        .setLngLat([(minLon + maxLon) / 2, maxLat])
        .setDOMContent(box)
        .addTo(map);
    } catch (err) {
      console.warn('setKeptFocus: popup failed', err);
    }
  }
  const data = {
    type: 'FeatureCollection',
    features: geometry ? [{ type: 'Feature', properties: {}, geometry }] : [],
  };
  const src = map.getSource('kept-focus');
  if (src) {
    src.setData(data);
  } else {
    if (!geometry) return;
    map.addSource('kept-focus', { type: 'geojson', data });
    map.addLayer({
      id: 'kept-focus-fill', type: 'fill', source: 'kept-focus',
      paint: { 'fill-color': KEPT_MAGENTA, 'fill-opacity': 0.28 },
    });
    map.addLayer({
      id: 'kept-focus-casing', type: 'line', source: 'kept-focus',
      layout: { 'line-join': 'round' },
      paint: { 'line-color': '#ffffff', 'line-width': 7, 'line-opacity': 0.9 },
    });
    map.addLayer({
      id: 'kept-focus-line', type: 'line', source: 'kept-focus',
      layout: { 'line-join': 'round' },
      paint: { 'line-color': '#86198f', 'line-width': 4 },
    });
  }
  if (geometry) for (const id of KEPT_FOCUS_IDS) if (map.getLayer(id)) map.moveLayer(id);
}

export function setSubjectData(map, fc) {
  const empty = { type: 'FeatureCollection', features: [] };
  const src = map.getSource('subject');
  if (src) src.setData(fc || empty);
  // The marker at each subject polygon's middle (bbox midpoint, as the
  // popups use), so the subject is findable at a zoom where its outline
  // is a sliver.
  const pts = (fc?.features || [])
    .map((f) => polygonBboxMidpoint(f.geometry))
    .filter(Boolean)
    .map((c) => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: c } }));
  const ptSrc = map.getSource('subject-point');
  if (ptSrc) ptSrc.setData(pts.length ? { type: 'FeatureCollection', features: pts } : empty);
  if (pts.length) {
    for (const id of ['subject-point-circle', 'subject-point-label']) {
      if (map.getLayer(id)) map.moveLayer(id);
    }
  }
}

/**
 * Push the "within N km of the subject" ring onto its own layer. Pass
 * null to clear it.
 *
 * Cleared rather than hidden, so there is one way for the ring to be
 * absent. A hidden-but-populated layer is how a stale 2 km ring survives
 * a change to 5 km and reappears later claiming the wrong distance.
 */
/**
 * Push the sale dots. Pass null to clear.
 *
 * Cleared rather than hidden, for the same reason the radius ring is: a
 * hidden-but-populated layer is how the PREVIOUS search's dots survive
 * and reappear over the next one.
 */
export function setSalesPointsData(map, fc) {
  const src = map.getSource('sales-points');
  if (src) src.setData(fc || { type: 'FeatureCollection', features: [] });
}

export function setSubjectRadiusData(map, fc) {
  const src = map.getSource('subject-radius');
  if (src) src.setData(fc || { type: 'FeatureCollection', features: [] });
}

/**
 * Push the numbered-parcel badges onto the map. `features` are the result
 * parcels; those carrying a `_seq` (stamped by main.js via
 * lib/parcelNumbering.js) get a callout anchored at their bounding-box
 * midpoint: an on-parcel dot, a leader line, and the numbered badge
 * offset in screen space (repositionParcelNumbers). The midpoints are
 * computed once here; the leader + badge positions are re-derived on
 * every camera move. Pass an empty / `_seq`-less set to clear.
 *
 * Badges are deduped by rounded position, lowest number winning. Two
 * things make that necessary rather than tidy: a condo building carries
 * one roll per unit over ONE footprint (635 Ballantrae has 52), and
 * setParcels already dedupes the drawn polygons by geometry hash. Without
 * this, 52 discs would stack on one polygon into an unreadable smear.
 * `_seq` grouping in parcelNumbering.js handles the repeat-sale and
 * multi-parcel-sale cases upstream; this catches same-footprint parcels,
 * which are a different relation entirely.
 */
export function setParcelNumberData(map, features) {
  const st = map._parcelNumbers;
  if (!st) return;
  const byPosition = new Map();
  for (const f of features || []) {
    const seq = f?.properties?._seq;
    if (seq == null) continue;
    const c = polygonBboxMidpoint(f.geometry);
    if (!c) continue;
    // ~0.1 m at this latitude — fine enough that two genuinely distinct
    // parcels never collapse, coarse enough to catch float drift between
    // copies of one footprint.
    const key = `${c[0].toFixed(6)},${c[1].toFixed(6)}`;
    const existing = byPosition.get(key);
    if (existing && existing.seq <= seq) continue;
    byPosition.set(key, { seq, coords: c, f });
  }
  // Placement order low→high: the de-confliction pass hands out slots
  // first-come, so the lowest numbers keep the canonical up-right
  // position and later ones give way.
  const anchors = [...byPosition.values()]
    .sort((a, b) => a.seq - b.seq)
    .map(({ seq, coords, f }, i) => {
      const seqStr = String(seq);
      // The parcel's rings and bbox, for the inline test (does the badge
      // fit inside the parcel on screen?), and how many lines its address
      // wraps to, which sets the height of the label the badge sits above.
      const rings = f.geometry.type === 'Polygon' ? f.geometry.coordinates : f.geometry.coordinates.flat();
      // Keyed by position in that order — stable for the life of a
      // result set, which is what lets a slot survive between frames.
      return {
        key: String(i), lng: coords[0], lat: coords[1], seq, seqStr, radius: badgeRadius(seqStr),
        rings, bbox: ringsBbox(rings), addressLines: addressLineCount(f.properties?.full_address),
      };
    });
  st.anchors = anchors;
  // A new result set is a new placement problem; don't carry slots over.
  st.slots = new Map();
  repositionParcelNumbers(map);
}

function ringsBbox(rings) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const ring of rings) {
    for (const [x, y] of ring) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  return [minX, minY, maxX, maxY];
}

// The parcel label (citywide-parcels-label): 10 px text, MapLibre's 1.2
// line height, wrapped at text-max-width 8 em (80 px). An address line
// holds about 13 characters of Open Sans Semibold at that size.
const PARCEL_LABEL_LINE_PX = 12;
const PARCEL_LABEL_CHARS_PER_LINE = 13;

function addressLineCount(address) {
  const n = String(address ?? '').trim().length;
  return Math.max(1, Math.min(3, Math.ceil(n / PARCEL_LABEL_CHARS_PER_LINE)));
}

// Inline badges (inside their own parcel, no leader): clearance in px
// between the disc and the parcel's edge, to take the inline spot and to
// keep it — the gap stops a badge flicking between inline and callout as
// the zoom crosses the threshold. LABEL_BADGE_GAP is the space between the
// badge and the top of the parcel label below it.
const INLINE_TAKE_MARGIN = 4;
const INLINE_KEEP_MARGIN = 1;
const LABEL_BADGE_GAP = 3;
// The callout's anchor dot: circle-radius 3 + 1.25 stroke on
// parcel-num-anchor-dot.
const ANCHOR_DOT_PX = 4.25;

/** True while the All Assessment Parcels labels are drawing — the layer
 *  is on and the camera is past its minzoom. */
function parcelLabelsShown(map) {
  const layer = map.getLayer('citywide-parcels-label');
  return !!layer && map.getLayoutProperty('citywide-parcels-label', 'visibility') === 'visible' &&
    map.getZoom() >= (layer.minzoom ?? 0);
}

/**
 * One parcel on screen, projected lazily: the bbox's four corners give
 * its screen size, a cheap reject for the many parcels too small to hold
 * a mark, so the rings are only projected for parcels big on screen.
 */
function parcelOnScreen(map, a) {
  let size = null;
  let ringsPx = null;
  return {
    size() {
      if (!size) {
        const [minX, minY, maxX, maxY] = a.bbox;
        const pts = [[minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY]].map((c) => map.project(c));
        const xs = pts.map((c) => c.x);
        const ys = pts.map((c) => c.y);
        size = [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
      }
      return size;
    },
    rings() {
      ringsPx ??= a.rings.map((ring) => ring.map((c) => {
        const q = map.project(c);
        return [q.x, q.y];
      }));
      return ringsPx;
    },
  };
}

/** True when a disc of radius r at (p.x, p.y + dy) sits inside the parcel. */
function discFitsParcel(view, p, dy, r, margin) {
  const [w, h] = view.size();
  if (w < 2 * (r + margin) || h < 2 * (r + margin)) return false;
  return inlineBadgeFits(view.rings(), p.x, p.y + dy, r, margin);
}

/** How far (px, negative = up) to lift something of radius r so it sits
 *  just above the parcel label — the address, with the roll number under
 *  it from zoom 17 — which is centred on the parcel. */
function aboveParcelLabel(a, zoom, r) {
  const lines = a.addressLines + (zoom >= 17 ? 1 : 0);
  return -((lines * PARCEL_LABEL_LINE_PX) / 2 + LABEL_BADGE_GAP + r);
}

/**
 * The inline offset for one anchor, or null when its badge does not fit
 * inside the parcel on screen. Centred just above the parcel label while
 * the labels draw, else centred on the parcel.
 */
function inlineOffset(a, p, view, { labelShown, zoom, margin, width, height }) {
  if (p.x < 0 || p.y < 0 || p.x > width || p.y > height) return null;
  const dy = labelShown ? aboveParcelLabel(a, zoom, a.radius) : 0;
  return discFitsParcel(view, p, dy, a.radius, margin) ? [0, dy] : null;
}

/**
 * A callout's anchor dot sits on the parcel label unless moved: lift it
 * just above the label when that spot is still inside the parcel, so the
 * address and roll read under the leader. Where it is not, the dot stays
 * centred, since a dot off its parcel would point at the neighbour.
 */
function calloutDotLift(a, p, view, { labelShown, zoom, width, height }) {
  if (!labelShown || p.x < 0 || p.y < 0 || p.x > width || p.y > height) return 0;
  const dy = aboveParcelLabel(a, zoom, ANCHOR_DOT_PX);
  return discFitsParcel(view, p, dy, ANCHOR_DOT_PX, 1) ? dy : 0;
}

/** Show or hide the numbered callouts (all five layers). Re-projects the
 *  leader/badge positions on show so they're correct immediately, before
 *  the next camera move. */
export function setParcelNumbersVisible(map, on) {
  const st = map._parcelNumbers;
  if (!st) return;
  st.visible = !!on;
  const vis = on ? 'visible' : 'none';
  for (const id of [
    'parcel-num-leader-casing', 'parcel-num-leader', 'parcel-num-anchor-dot',
    'parcel-num-badge', 'parcel-num-text',
  ]) {
    if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', vis);
  }
  repositionParcelNumbers(map);
}

/**
 * Recompute the leader lines and badge points from the stored anchors.
 * Each badge sits a pixel offset from its midpoint IN SCREEN SPACE:
 * project the midpoint to pixels, add the offset, un-project back to a
 * lng/lat for the badge, and draw the leader between the two. Doing this
 * per-move keeps the callout a constant size/offset at every zoom.
 *
 * The offset is per-badge, not shared: since the whole set is in pixel
 * space here, this is where the callouts get de-conflicted. Badges that
 * fit at the canonical up-right offset keep it; the rest are bumped
 * outward to a clear slot by lib/calloutPlacement.js. Feeding the last
 * pass's slots back in gives the solve hysteresis, so a bumped badge
 * holds position through a pan rather than hopping every frame. No-op
 * (and clears the sources) when hidden or empty.
 *
 * A parcel big enough on screen to hold its badge gets it INSIDE, just
 * above its label, with no leader or dot (Jason, 2026-10-22: the
 * callouts sat on the roll numbers in printed maps); the solver places
 * those first. Small parcels keep callouts, since there the leader is
 * what says which parcel is which; a callout's dot moves above the label
 * too wherever that is still inside the parcel (calloutDotLift).
 */
function repositionParcelNumbers(map) {
  const st = map._parcelNumbers;
  if (!st) return;
  const leaderSrc = map.getSource('parcel-num-leaders');
  const labelSrc = map.getSource('parcel-num-labels');
  const anchorSrc = map.getSource('parcel-num-anchors');
  if (!leaderSrc || !labelSrc || !anchorSrc) return;
  if (!st.visible || st.anchors.length === 0) {
    leaderSrc.setData(emptyFc());
    labelSrc.setData(emptyFc());
    anchorSrc.setData(emptyFc());
    return;
  }
  const canvas = map.getCanvas();
  const viewport = {
    width: canvas.clientWidth || canvas.width,
    height: canvas.clientHeight || canvas.height,
  };
  const labelShown = parcelLabelsShown(map);
  const zoom = map.getZoom();
  const projected = st.anchors.map((a) => {
    const pt = map.project([a.lng, a.lat]);
    const item = { key: a.key, x: pt.x, y: pt.y, r: a.radius };
    const view = parcelOnScreen(map, a);
    const margin = st.slots.get(a.key) === INLINE_SLOT ? INLINE_KEEP_MARGIN : INLINE_TAKE_MARGIN;
    const inline = inlineOffset(a, pt, view, { labelShown, zoom, margin, ...viewport });
    if (inline) item.inline = inline;
    // A callout's dot (and so its leader) starts above the parcel label.
    else item.y += calloutDotLift(a, pt, view, { labelShown, zoom, ...viewport });
    return item;
  });
  st.slots = solveCalloutSlots(projected, st.slots, viewport);
  const leaders = [];
  const labels = [];
  const dots = [];
  st.anchors.forEach((a, i) => {
    const p = projected[i];
    const isInline = st.slots.get(a.key) === INLINE_SLOT;
    const [dx, dy] = isInline ? p.inline : calloutOffset(st.slots.get(a.key));
    const lp = map.unproject([p.x + dx, p.y + dy]);
    // An inline badge sits inside its parcel: no leader, no dot.
    if (!isInline) {
      const dp = map.unproject([p.x, p.y]);
      leaders.push({
        type: 'Feature',
        properties: { _seq: a.seq },
        geometry: { type: 'LineString', coordinates: [[dp.lng, dp.lat], [lp.lng, lp.lat]] },
      });
      dots.push({
        type: 'Feature',
        properties: { _seq: a.seq },
        geometry: { type: 'Point', coordinates: [dp.lng, dp.lat] },
      });
    }
    labels.push({
      type: 'Feature',
      properties: { _seq: a.seq, _seqStr: a.seqStr },
      geometry: { type: 'Point', coordinates: [lp.lng, lp.lat] },
    });
  });
  leaderSrc.setData({ type: 'FeatureCollection', features: leaders });
  anchorSrc.setData({ type: 'FeatureCollection', features: dots });
  labelSrc.setData({ type: 'FeatureCollection', features: labels });
}

function emptyFc() { return { type: 'FeatureCollection', features: [] }; }

/**
 * Replace the zoning layer's source data./**
 * Replace the zoning layer's source data. Pass an empty FC to clear it.
 * Visibility is controlled separately by setZoningMode() so callers can
 * preload data while the layer is still hidden.
 */
export function setZoningData(map, fc) {
  const src = map.getSource('zoning');
  if (src) src.setData(fc);
}

/**
 * Set the zoning display mode without touching the data (cheap layout-only
 * flips). Three modes:
 *   'off'     — everything hidden.
 *   'shading' — coloured fill + district outlines + zone-code labels.
 *   'selection' — no district polygons at all; the caller paints the result
 *               parcels themselves by zone (setParcelZoneColoring).
 *   'labels'  — outlines + zone-code labels only, NO colour fill, so the zones
 *               read without the fill obscuring the basemap / parcels beneath.
 * Any mode but 'selection' restores the parcels' normal fill colour.
 */
export function setZoningMode(map, mode) {
  const fill = mode === 'shading' ? 'visible' : 'none';
  const lineLabel = mode === 'off' || mode === 'selection' ? 'none' : 'visible';
  if (mode !== 'selection') setParcelZoneColoring(map, null);
  if (map.getLayer('zoning-fill')) map.setLayoutProperty('zoning-fill', 'visibility', fill);
  for (const id of ['zoning-line-casing', 'zoning-line']) {
    if (!map.getLayer(id)) continue;
    map.setLayoutProperty(id, 'visibility', lineLabel);
    // Above the citywide parcel lines (which would otherwise hide the zone
    // edge under every lot line), below the results and the subject.
    if (lineLabel === 'visible' && map.getLayer('assess-context-fill')) map.moveLayer(id, 'assess-context-fill');
  }
  // The Downtown Boundary outline stays above the zone edges just raised.
  if (lineLabel === 'visible' && map.getLayer('downtown-boundary-line') && map.getLayer('assess-context-fill')) {
    map.moveLayer('downtown-boundary-line', 'assess-context-fill');
  }
  if (map.getLayer('zoning-label')) map.setLayoutProperty('zoning-label', 'visibility', lineLabel);
  // While the district colours are showing, the yellow result highlight
  // drops to a faint wash so the zoning shading reads through the subject
  // parcels. Labels-only and off restore the full highlight.
  assessFillState.zoningShaded = mode === 'shading';
  applyAssessFillOpacity(map);
}

/** Toggle the citywide-parcels vector overlay on/off. The PMTiles
 *  archive only fetches the tiles for the current viewport, so cost
 *  is bounded; turning the layer on instantly draws what's on screen.
 *  Promise-returning `probeCitywideParcels()` below lets the caller
 *  check whether the archive exists before flipping the toggle. */
/**
 * Show / hide the water-influence overlay.
 *
 * Painted from the `assess-context` source, not `parcel-results`: the
 * water verdict lives on the ASSESSMENT record, and in the
 * legal-description flow parcel-results holds survey lots that carry
 * none of it.
 *
 * While the overlay is on, `assess-context-fill` drops to opacity 0 —
 * NOT visibility 'none'. That fill is the hit-test layer for the hover
 * popup and the click-to-scroll-the-table handler; hiding it kills
 * both. Opacity 0 keeps the events alive while the water colours paint
 * unpolluted (the yellow highlight underneath tinted every ramp
 * colour).
 */
export function setWaterInfluenceVisible(map, visible) {
  const v = visible ? 'visible' : 'none';
  for (const id of ['water-influence-fill', 'water-influence-line']) {
    if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', v);
  }
  assessFillState.waterOn = !!visible;
  applyAssessFillOpacity(map);
}

export function setCitywideParcelsVisible(map, visible) {
  citywideParcelsWanted = !!visible;
  applyCitywideParcelsVisibility(map);
}

// Today's parcel fabric draws when All Assessment Parcels is on AND no
// as-of overlay is: under an as-of date the dashed as-of lots and their
// labels are the lot lines on screen, and today's grey ones under them
// would show two dates' boundaries at once.
function applyCitywideParcelsVisibility(map) {
  const v = citywideParcelsWanted && !historicalOn ? 'visible' : 'none';
  for (const id of ['citywide-parcels-fill', 'citywide-parcels-line', 'citywide-parcels-label']) {
    if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', v);
  }
  // The badges sit above the parcel labels only while those draw.
  repositionParcelNumbers(map);
}

// ---- All Survey Parcels ----------------------------------------------------
// Every current survey lot, full detail, from its own survey-only archive
// (r/build_survey_tiles.R, rebuilt with the citywide parcel tiles). Each lot
// is stamped at build time with the assessment roll(s) + address(es) on it
// (asmt_rolls / asmt_roll_count / asmt_addresses / asmt_address_count), so
// the popup names them without loading the assessment archive as well.
// Same host rules as PARCEL_TILES_URL above.
const SURVEY_TILES_URL =
  (() => { try { return import.meta.env.VITE_SURVEY_TILES_URL; } catch { return undefined; } })()
  || 'https://wpgmaps.jksmaps.com/wpg-survey-parcels.pmtiles';

/** Where the survey archive is expected, for the probe and error messages. */
export function surveyTilesUrl() { return SURVEY_TILES_URL; }

const SURVEY_TILE_SOURCE = 'citywide-survey';
const SURVEY_TILE_LAYERS = ['citywide-survey-fill', 'citywide-survey-line'];
// 263K lots: below this a 15 m lot is a couple of pixels wide and the
// overlay is a solid smear. The archive starts two zooms lower for slack.
export const CITYWIDE_SURVEY_MIN_ZOOM = 15;
let citywideSurveyOn = false;
// Build date from web/public/survey-pmtiles-meta.json, quoted in the popup.
let citywideSurveyBuilt = null;

function addCitywideSurveyLayers(map) {
  map.addSource(SURVEY_TILE_SOURCE, {
    type: 'vector', url: `pmtiles://${SURVEY_TILES_URL}`, minzoom: 13, maxzoom: 18,
  });
  // Above the grey assessment wash, under its address labels and every
  // search-result layer.
  const beforeId = map.getLayer('citywide-parcels-label') ? 'citywide-parcels-label' : undefined;
  map.addLayer({
    id: 'citywide-survey-fill', type: 'fill', source: SURVEY_TILE_SOURCE, 'source-layer': 'survey',
    minzoom: CITYWIDE_SURVEY_MIN_ZOOM,
    layout: { visibility: 'none' },
    paint: { 'fill-color': '#000', 'fill-opacity': 0 },   // hover hit target only
  }, beforeId);
  map.addLayer({
    id: 'citywide-survey-line', type: 'line', source: SURVEY_TILE_SOURCE, 'source-layer': 'survey',
    minzoom: CITYWIDE_SURVEY_MIN_ZOOM,
    layout: { visibility: 'none' },
    paint: {
      'line-color': '#2563eb',
      'line-width': ['interpolate', ['linear'], ['zoom'], 15, 0.7, 18, 1.4],
      'line-opacity': 0.75,
    },
  }, beforeId);
}

/** Show / hide All Survey Parcels; the source is added on first show. */
export function setCitywideSurveyVisible(map, visible, { built } = {}) {
  if (visible && !map.getSource(SURVEY_TILE_SOURCE)) addCitywideSurveyLayers(map);
  if (built) citywideSurveyBuilt = built;
  citywideSurveyOn = !!visible;
  const v = visible ? 'visible' : 'none';
  for (const id of SURVEY_TILE_LAYERS) {
    if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', v);
  }
}

/** The survey lot under `point` (All Survey Parcels on), stamped with the
 *  archive's build date for the popup; null when there is none. */
function citywideSurveyAt(map, point) {
  if (!citywideSurveyOn || !map.getLayer('citywide-survey-fill')) return null;
  const hit = map.queryRenderedFeatures(point, { layers: ['citywide-survey-fill'] })[0];
  return hit ? { ...hit.properties, _asOf: citywideSurveyBuilt } : null;
}

/** Toggle the derived dwelling-unit labels independently of parcel outlines. */
export function setDwellingUnitsVisible(map, visible) {
  const value = visible ? 'visible' : 'none';
  for (const id of DWELLING_LAYER_IDS) {
    if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', value);
  }
}

/**
 * Resolve true/false based on whether the .pmtiles archive can be
 * fetched. Used by the toggle handler to surface a "tiles not built"
 * hint instead of silently doing nothing when the asset is missing.
 * One-time check (the result doesn't change at runtime); cached.
 */
let _citywideTilesAvailable = null;
// Build date of the deployed .pmtiles, from the committed sidecar written by
// r/build_parcel_tiles.R. The tiles are a months-old snapshot (the deployed
// set predates the live table by ~2 months at audit time) and their tooltip
// attributes can disagree with live data — the popup says so. Null when the
// sidecar is missing (pre-sidecar tile builds): the popup just omits the line.
let _citywideBuiltDate = null;

// Console-only staleness backstop for the citywide tiles, in the same spirit
// as the historical-pin check in soda.js (audit H-1). The archive rebuilds on
// the 2nd of every month (WpgParcelTilesMonthly -> r/rebuild_tiles.ps1), so a
// healthy one is at most ~31 days old.
//
// This catches the one failure the server-side heartbeat in r/refresh_assets.ps1
// cannot: the scheduler machine being off, or every task disabled — no job runs
// to notice that no job ran. Here the signal comes from the deployed app, which
// only needs a visitor. Console-only, so normal users never see it.
//
// 60 days = two consecutive missed rebuilds. Anything tighter would cry wolf on
// a single run that merely started late (StartWhenAvailable defers to logon).
const TILE_STALE_DAYS = 60;
function warnIfTilesStale(builtDate) {
  const built = Date.parse(`${builtDate}T00:00:00Z`);
  if (!Number.isFinite(built)) return;
  const ageDays = Math.floor((Date.now() - built) / 86_400_000);
  if (ageDays > TILE_STALE_DAYS) {
    console.warn(
      `[citywide-parcels] tile archive is ${ageDays} days old (built ${builtDate}) — the `
      + `monthly rebuild has not published since. Check the WpgParcelTilesMonthly `
      + `scheduled task and r/rebuild_tiles.ps1; parcels created since then are missing `
      + `from Show All Parcels and Dwelling Units.`
    );
  }
}

export async function probeCitywideParcels() {
  if (_citywideTilesAvailable !== null) return _citywideTilesAvailable;
  try {
    // Read the first 16 bytes and check the PMTiles magic rather than
    // HEADing. Now that the archive lives on a separate origin, "the host
    // answers but ignores Range" is a real failure mode — and it is exactly
    // the capability every tile read depends on. A HEAD would pass and then
    // every tile would fail, leaving the toggle on and the map empty, which
    // reads as "no parcels here" instead of "the layer is broken".
    const res = await fetch(PARCEL_TILES_URL, { headers: { Range: 'bytes=0-15' } });
    if (!res.ok) {
      _citywideTilesAvailable = false;
    } else {
      const head = new Uint8Array(await res.arrayBuffer()).slice(0, 7);
      _citywideTilesAvailable = String.fromCharCode(...head) === 'PMTiles';
    }
  } catch {
    _citywideTilesAvailable = false;
  }
  if (_citywideTilesAvailable) {
    // Fire-and-forget: the popup can only open after the toggle (and this
    // probe) has run, so the date is in place by first click in practice.
    fetch('/parcels-pmtiles-meta.json')
      .then((r) => (r.ok ? r.json() : null))
      .then((meta) => {
        const d = meta?.built;
        if (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)) {
          _citywideBuiltDate = d;
          warnIfTilesStale(d);
        }
      })
      .catch(() => { /* sidecar optional */ });
  }
  return _citywideTilesAvailable;
}

/** Push data into the named OurWinnipeg overlay source. */
export function setOverlayData(map, sourceId, fc) {
  const src = map.getSource(sourceId);
  if (src) src.setData(fc);
}

/** Set line + station traffic-volume overlay data. */
export function setTrafficData(map, lineFc, stationFc) {
  const lineSrc = map.getSource('traffic-lines');
  const stationSrc = map.getSource('traffic-stations');
  if (lineSrc) lineSrc.setData(lineFc);
  if (stationSrc) stationSrc.setData(stationFc);
}

/** Toggle traffic line/station layers together. */
export function setTrafficVisible(map, visible) {
  const v = visible ? 'visible' : 'none';
  for (const id of [
    'traffic-lines-casing',
    'traffic-lines',
    'traffic-lines-label',
    'traffic-stations-circle',
    'traffic-stations-label',
  ]) {
    if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', v);
  }
}

/** Set / clear the civic-address Point feature collection. Each feature
 *  carries a `street_num` for the symbol-layer label. */
export function setCivicAddresses(map, fc) {
  const src = map.getSource('civic-addresses');
  if (src) src.setData(fc);
}

/** Set / clear the dimension-label LineString feature collection. */
export function setDimensions(map, fc) {
  const src = map.getSource('dimensions');
  if (src) src.setData(fc);
}

/** Toggle the dimension-label layer's visibility. */
export function setDimensionsVisible(map, visible) {
  if (map.getLayer('dimensions-label')) {
    map.setLayoutProperty('dimensions-label', 'visibility', visible ? 'visible' : 'none');
  }
}

/**
 * Toggle visibility on every layer that draws from the named overlay
 * source. Generic enough to handle the secondary-plans (3 layers:
 * fill/line/label), infill-guideline (2 layers), and malls-corridors
 * (2 layers) groups. Pass the source id; this finds every layer using
 * it and flips them in lockstep.
 */
export function setOverlayVisible(map, sourceId, visible) {
  const v = visible ? 'visible' : 'none';
  const layers = map.getStyle()?.layers || [];
  for (const layer of layers) {
    if (layer.source === sourceId) {
      map.setLayoutProperty(layer.id, 'visibility', v);
    }
  }
}

/** Push the parsed Manitoba Contaminated Sites Registry FC onto the
 *  map. Called by main.js after the lazy fetch resolves. */
export function setContamData(map, fc) {
  map.getSource('contam')?.setData(fc);
}

/** Toggle the contam-circle layer visibility. */
export function setContamVisible(map, visible) {
  const v = visible ? 'visible' : 'none';
  if (map.getLayer('contam-circle')) map.setLayoutProperty('contam-circle', 'visibility', v);
}

/** Push the year-cut Public Notices & Rezonings points onto the map. */
export function setPublicNoticesData(map, features) {
  map.getSource('public-notices')?.setData({ type: 'FeatureCollection', features: features || [] });
}

const PUBLIC_NOTICE_LAYERS = ['public-notices-cluster', 'public-notices-cluster-count', 'public-notices-point'];

/** Toggle the Public Notices & Rezonings layers. */
export function setPublicNoticesVisible(map, visible) {
  const v = visible ? 'visible' : 'none';
  for (const id of PUBLIC_NOTICE_LAYERS) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', v);
}

/** Push the period-cut redevelopment permit points onto the map. */
export function setRedevPermitsData(map, features) {
  map.getSource('redev-permits')?.setData({ type: 'FeatureCollection', features: features || [] });
}

/** The subject's cluster outline + ring (features with kind 'cluster' | 'ring'). */
export function setRedevAreaData(map, features) {
  map.getSource('redev-area')?.setData({ type: 'FeatureCollection', features: features || [] });
}

const REDEV_LAYERS = ['redev-area-cluster', 'redev-area-ring', 'redev-permits-cluster',
  'redev-permits-cluster-count', 'redev-permits-point'];

/** Toggle the redevelopment permit layers. */
export function setRedevPermitsVisible(map, visible) {
  const v = visible ? 'visible' : 'none';
  for (const id of REDEV_LAYERS) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', v);
}

/** Push the filtered Development Permits points onto the map. */
export function setDevPermitsData(map, features) {
  map.getSource('dev-permits')?.setData({ type: 'FeatureCollection', features: features || [] });
}

/** Push the filtered Historical Resources points onto the map. */
export function setHeritageData(map, features) {
  map.getSource('heritage')?.setData({ type: 'FeatureCollection', features: features || [] });
}

const NEW_PLAN_LAYERS = ['new-plans-fill', 'new-plans-line', 'new-plans-point'];

/** Push the New Plans outlines + label points and their window colours. */
export function setNewPlansData(map, fc, points, colors) {
  map.getSource('new-plans')?.setData(fc);
  map.getSource('new-plans-points')?.setData(points);
  const expr = windowColorExpression(colors);
  if (map.getLayer('new-plans-fill')) map.setPaintProperty('new-plans-fill', 'fill-color', expr);
  if (map.getLayer('new-plans-point')) map.setPaintProperty('new-plans-point', 'circle-color', expr);
}

/** Toggle the New Plans layers. */
export function setNewPlansVisible(map, visible) {
  const v = visible ? 'visible' : 'none';
  for (const id of NEW_PLAN_LAYERS) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', v);
}

/** Push the New Condos developments. */
export function setNewCondosData(map, fc) {
  map.getSource('new-condos')?.setData(fc);
}

/** Toggle the New Condos layer. */
export function setNewCondosVisible(map, visible) {
  if (map.getLayer('new-condos-point')) map.setLayoutProperty('new-condos-point', 'visibility', visible ? 'visible' : 'none');
}

/** Show 'all', or only 'apartment' or 'townhouse' developments. */
export function setNewCondosKind(map, kind) {
  if (!map.getLayer('new-condos-point')) return;
  map.setFilter('new-condos-point', kind === 'apartment' || kind === 'townhouse' ? ['==', ['get', 'kind'], kind] : null);
}

function newCondoHtml(p) {
  const rows = newCondoLines(p).map(([k, v]) => `${escapeHtml(k)}: ${escapeHtml(v)}`);
  const note = newCondoNote(p);
  return `<div style="max-width:300px;line-height:1.4"><strong>${escapeHtml(p.address)}</strong><br>${rows.join('<br>')}`
    + (note ? `<br><span style="color:#92400e">${escapeHtml(note)}</span>` : '')
    + '<br><span style="color:#666">Type is from PUCS; year is per assessment.</span></div>';
}

function newPlanHtml(p) {
  const { heading, lines } = newPlanPopupParts(p);
  return `<div style="max-width:300px;line-height:1.4"><strong>${escapeHtml(heading)}</strong><br>${lines.map(escapeHtml).join('<br>')}</div>`;
}

// Click-popup body for a Public Notices & Rezonings point.
function publicNoticeHtml(p) {
  const { heading, lines, links } = noticePopupParts(p);
  const out = [`<strong>${escapeHtml(heading)}</strong>`];
  for (const l of lines) out.push(escapeHtml(l));
  for (const { label, url } of links) {
    const safe = safeExternalUrl(url);
    if (safe) out.push(`<a href="${escapeHtml(safe)}" target="_blank" rel="noreferrer">${escapeHtml(label)}</a>`);
  }
  return `<div style="max-width:320px;line-height:1.4">${out.join('<br>')}</div>`;
}

function redevPermitHtml(p) {
  const { heading, lines } = redevPopupParts(p);
  const out = [`<strong>${escapeHtml(heading)}</strong>`];
  for (const l of lines) out.push(escapeHtml(l));
  return `<div style="max-width:300px;line-height:1.4">${out.join('<br>')}</div>`;
}

/** The clicked features that sit exactly where the top one does. */
function featuresAtSamePoint(features) {
  const top = features?.[0]?.geometry?.coordinates;
  if (!top) return [];
  return features.filter((f) => {
    const c = f.geometry?.coordinates;
    return c && Math.abs(c[0] - top[0]) < 1e-6 && Math.abs(c[1] - top[1]) < 1e-6;
  });
}

function stackedPopupHtml(blocks) {
  const head = blocks.length > 1 ? `<div class="stacked-popup-count">${blocks.length} records at this point</div>` : '';
  return `<div class="stacked-popup">${head}${blocks.join('<hr>')}</div>`;
}

function devPermitsHtml(features) {
  const sorted = [...features].sort((a, b) => String(b.properties.date).localeCompare(String(a.properties.date)));
  return stackedPopupHtml(sorted.map((f) => {
    const { heading, lines } = devPermitPopupParts(f.properties);
    return [`<strong>${escapeHtml(heading)}</strong>`, ...lines.map(escapeHtml)].join('<br>');
  }));
}

function heritageHtml(features) {
  return stackedPopupHtml(features.map((f) => {
    const p = heritagePopupParts(f.properties);
    const out = [
      `<strong>${escapeHtml(p.heading)}</strong>`,
      `<em>${escapeHtml(p.status)}</em>`,
      escapeHtml(p.effect),
      ...p.lines.map(escapeHtml),
    ];
    for (const { label, url } of p.links) {
      const safe = safeExternalUrl(url);
      if (safe) out.push(`<a href="${escapeHtml(safe)}" target="_blank" rel="noreferrer">${escapeHtml(label)}</a>`);
    }
    return out.join('<br>') + (p.protectedElements
      ? `<details><summary>Protected elements</summary><div class="protected-elements">${escapeHtml(p.protectedElements)}</div></details>`
      : '');
  }));
}

// Click-popup body for zoning polygons. Shows the zone code, the short
// category, and the long description (which is sometimes a useful sentence
// or two about what the district allows).
function zoningPopupHtml(p) {
  const lines = [];
  if (p.zoning) lines.push(`<strong>${escapeHtml(p.zoning)}</strong>`);
  if (p.short_description) lines.push(`<em>${escapeHtml(p.short_description)}</em>`);
  if (p.long_description) lines.push(escapeHtml(p.long_description));
  return `<div style="max-width:300px;line-height:1.35">${lines.join('<br>')}</div>`;
}

// Click-popup body for a HISTORICAL zoning polygon — the zoning detail plus an
// as-of-date header and the verify disclaimer shared by the other historical
// popups. `snap` is our own controlled YYYY-MM-DD string (no user input).
function historicalZoningHtml(p, snap) {
  const lines = [];
  if (snap) lines.push(`<strong>Zoning as of ${escapeHtml(snap)}</strong>`);
  if (p.zoning) lines.push(`Zone <strong>${escapeHtml(p.zoning)}</strong>`);
  if (p.short_description) lines.push(`<em>${escapeHtml(p.short_description)}</em>`);
  if (p.long_description) lines.push(escapeHtml(p.long_description));
  lines.push('<span style="color:#b45309">Verify against the current zoning by-law / map.</span>');
  return `<div style="max-width:320px;line-height:1.35">${lines.join('<br>')}</div>`;
}

// Click-popup body for a contaminated-site circle. Shows the operation
// name, address line, status pill colour-keyed to the circle, and a
// link out to the official Manitoba registry page for that site.
function contamPopupHtml(p) {
  const name = p['OPERATION NAME'] || p.OPRID || 'Contaminated site';
  const lines = [`<strong>${escapeHtml(name)}</strong>`];
  const addr = [p.ADDRESS, p.MUNICIPALITY].filter(Boolean).map(escapeHtml).join(', ');
  if (addr) lines.push(addr);
  const group = p.CSGroup || '';
  if (group) {
    const colour = group === 'Designated Contaminated Site' ? '#c0392b'
                : group === 'Designated Impacted Site'     ? '#e67e22'
                :                                            '#7f8c8d';
    lines.push(
      `<span style="display:inline-block;padding:1px 6px;border-radius:3px;`
      + `background:${colour};color:#fff;font-size:11px">${escapeHtml(group)}</span>`
    );
  }
  const url = safeExternalUrl(p.Link);
  if (url) {
    lines.push(`<a href="${escapeHtml(url)}" target="_blank" rel="noreferrer">Registry record</a>`);
  }
  if (p.OPRID) lines.push(`<small>Site ID: ${escapeHtml(p.OPRID)}</small>`);
  return `<div style="max-width:300px;line-height:1.4">${lines.join('<br>')}</div>`;
}

// Allow only http(s) URLs through to popup links — never javascript:,
// data:, vbscript:, etc. Returns null if the URL is malformed or uses
// any other scheme.
function safeExternalUrl(raw) {
  if (raw == null || raw === '') return null;
  try {
    const u = new URL(String(raw));
    return (u.protocol === 'http:' || u.protocol === 'https:') ? u.toString() : null;
  } catch {
    return null;
  }
}

function trafficPopupHtml(p, history = null) {
  if (p.traffic_kind === 'flow' || p.traffic_kind === 'change') {
    const change = p.traffic_kind === 'change';
    const { heading, lines, rows, growth, source } = change ? changePopupParts(p) : flowPopupParts(p, history);
    const out = [`<strong>${escapeHtml(heading)}</strong>`, ...lines.map(escapeHtml)];
    if (!history && !change) {
      out.push('<small>Loading other years…</small>');
    } else if (rows.length) {
      out.push('<table style="border-collapse:collapse;margin-top:2px">'
        + rows.map((r) => `<tr${r.current ? ' style="font-weight:600"' : ''}><td style="padding:0 10px 0 0">${r.year}</td>`
          + `<td style="text-align:right">${escapeHtml(r.text)}</td></tr>`).join('')
        + '</table>');
      if (growth) out.push(`Change ${escapeHtml(growth)}`);
    }
    out.push(`<small>${escapeHtml(source)}</small>`);
    return `<div style="max-width:300px;line-height:1.4">${out.join('<br>')}</div>`;
  }
  const isStation = p.traffic_kind === 'station';
  const title = isStation
    ? (p.site || 'Permanent count station')
    : (p.location_description || p.road_name || p.street || 'Traffic count');
  const lines = [`<strong>${escapeHtml(title)}</strong>`];
  if (p.avg_daily_volume) {
    lines.push(`24h avg volume: <strong>${Number(p.avg_daily_volume).toLocaleString('en-US')}</strong> vehicles/day`);
  }
  if (!isStation && p.street_from && p.street_to) {
    lines.push(`${escapeHtml(p.street_from)} to ${escapeHtml(p.street_to)}`);
  }
  if (p.count_start || p.count_end) {
    lines.push(`<small>Count window: ${escapeHtml(formatDate(p.count_start))} to ${escapeHtml(formatDate(p.count_end))}</small>`);
  }
  if (isStation && p.aadt) {
    lines.push(`AADT ${escapeHtml(String(p.aadt_year))}: <strong>${Number(p.aadt).toLocaleString('en-US')}</strong> vehicles/day`);
  }
  lines.push(trafficSeriesHtml(p, isStation));
  if (p.match_type) lines.push(`<small>Match: ${escapeHtml(p.match_type)}</small>`);
  if (p.source_name) lines.push(`<small>Source: ${escapeHtml(p.source_name)}</small>`);
  return `<div style="max-width:320px;line-height:1.4">${lines.filter(Boolean).join('<br>')}</div>`;
}

/**
 * The per-year history under a traffic popup: a compact table (year,
 * daily average, days sampled) plus the annualized growth between the
 * first and last defensible years. Stations use complete-coverage years
 * only; midblock corridors are 2–7 day tube studies, so the table says
 * "study avg" and growth needs two sample days at each end.
 */
function trafficSeriesHtml(p, isStation) {
  const series = parseSeries(p.series);
  if (!series.length) return '';
  const growth = annualizedGrowth(series, { minDays: isStation ? FULL_YEAR_MIN_DAYS : 2 });
  const rows = series.map((r) => {
    const partial = isStation && r.days < FULL_YEAR_MIN_DAYS;
    const note = isStation
      ? (partial ? ` <small style="color:#888">(${r.days} d, partial)</small>` : '')
      : ` <small style="color:#888">(${r.days} d${r.studies > 1 ? `, ${r.studies} studies` : ''})</small>`;
    return `<tr><td>${r.year}</td><td style="text-align:right">${Number(r.avg).toLocaleString('en-US')}</td><td>${note}</td></tr>`;
  });
  const head = isStation ? 'Annual average by year' : '24-h study average by year';
  const growthLine = growth
    ? `<div>Growth: <strong>${escapeHtml(formatGrowth(growth))}</strong></div>`
    : `<div><small style="color:#888">Growth: not enough years to say</small></div>`;
  const caveat = isStation
    ? ''
    : `<small style="color:#888">Portable studies of a few days each — season and study length move these as much as traffic does.</small>`;
  return `<details class="traffic-history" ${series.length <= 6 ? 'open' : ''}>`
    + `<summary><strong>${head}</strong> · ${series.length} year${series.length === 1 ? '' : 's'}</summary>`
    + `<table class="traffic-history-table"><tbody>${rows.join('')}</tbody></table>`
    + growthLine + caveat + `</details>`;
}

function formatDate(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleDateString('en-CA');
}

/**
 * Combined hover popup. Either or both of the property objects can be
 * undefined; whatever's present gets rendered with a "Survey" or
 * "Assessment" header so the user can always tell which colour they're
 * looking at — addresses the "I got mixed up which is which" feedback.
 *
 * `primary` is the feature on the parcel-fill layer (blue) — could be
 * either a survey or assessment depending on flow. We detect by looking
 * for a roll_number on the props.
 * `context` is the assess-context layer (red) — always assessment data.
 */
/**
 * Sticky click popup for a citywide-parcels feature (i.e. a parcel
 * NOT in the active search). Shows the roll # + full address, a
 * link out to the Winnipeg Assessment & Taxation page for that
 * roll, and a GPS Coordinates link that copies the polygon's centroid
 * (bbox midpoint) to the clipboard. Mirrors the Manitoba sister
 * app's muniParcelHtml — same action-row layout so users moving
 * between the two tools see the same UX.
 */
function citywideParcelHtml(p) {
  if (!p) return '';
  const roll = p.roll_number ? String(p.roll_number) : null;
  const address = p.full_address || null;
  const lines = [];
  if (roll) lines.push(`<strong>Roll #</strong> ${rollDetailLink(roll, `Open Roll ${roll} on the City assessment site`)}`);
  if (address) lines.push(escapeHtml(properCaseAddress(address)));
  lines.push(...useAndZoningLines(p));
  // Size sits between the use codes and the unit count, the same slot it
  // occupies in the hover popup, so the two popups read in one order:
  // what it is, how big, how many units, what it is worth.
  const size = parcelSizeLine(p);
  if (size) lines.push(size);
  if (p.dwelling_unit_count != null && p.dwelling_unit_count !== '') {
    lines.push(`<strong>Total dwelling units</strong> ${escapeHtml(formatDwellingCount(p.dwelling_unit_count))}`);
  }
  // Assessed value + year, then class + status: the same two lines, in the
  // same order, as the hover popup. All four fields (total_assessed_value,
  // current_assessment_year, property_class_1, status_1) were absent from
  // the tile build until 2026-08-24; the archive rebuilt that day carries
  // them, verified in the tile metadata's per-layer field list. They stay
  // written to degrade rather than assume, because that is what makes a
  // field addition safe to land before the rebuild that carries it.
  const asmt = assessmentLine(p);
  if (asmt) lines.push(asmt);
  const asmtClass = assessmentClassLine(p);
  if (asmtClass) lines.push(asmtClass);
  const zc = zoningChangesHtml(roll);
  if (zc) lines.push(zc.replace(/^<br>/, ''));
  const actions = [];
  if (roll) {
    const url = `https://assessment.winnipeg.ca/AsmtPub/english/propertydetails/details.aspx?pgLang=EN&isRealtySearch=true&RollNumber=${encodeURIComponent(roll)}`;
    actions.push(`<a href="${escapeHtml(url)}" target="_blank" rel="noreferrer">Assessment →</a>`);
    // Same link, same wording as the search-result popup: a parcel outside
    // the active search must not be the one place the roll cannot be copied.
    actions.push(rollCopyLink(roll, false));
  }
  actions.push(`<a href="#" class="parcel-coords-copy" role="button" title="Copy parcel centroid (lat, lng) to clipboard">GPS Coordinates</a>`);
  actions.push(OBLIQUE_LINK);
  if (actions.length) {
    lines.push(actions.join(' &nbsp;·&nbsp; '));
  }
  const permits = permitLinksHtml(address);
  if (permits) lines.push(permits);
  // Tiles are an offline-built snapshot, not live SODA data — date it so a
  // stale address/PUCS here isn't mistaken for the current record.
  if (_citywideBuiltDate) {
    lines.push(`<small style="color:#888">Tile snapshot as of ${escapeHtml(_citywideBuiltDate)} — search for live data</small>`);
  }
  return `<div style="max-width:280px;line-height:1.45;font-size:13px">${lines.join('<br>')}</div>`;
}

function formatDwellingCount(value) {
  const count = Number(value);
  return Number.isFinite(count) ? Math.round(count).toLocaleString('en-CA') : String(value ?? '');
}

function dwellingUnitHtml(p, includeSnapshot = false) {
  if (!p) return '';
  const lines = [
    `<strong>Total dwelling units</strong> ${escapeHtml(formatDwellingCount(p.dwelling_unit_count))}`,
  ];
  if (p.dwelling_group_address) lines.push(escapeHtml(p.dwelling_group_address));
  if (p.dwelling_pucs_codes) lines.push(`<em>${escapeHtml(p.dwelling_pucs_codes)}</em>`);
  const method = p.dwelling_count_method;
  const records = Number(p.dwelling_record_count);
  if (method === 'assessment_reported') {
    lines.push('<small>Assessment-reported count</small>');
  } else if (method === 'grouped_records' && Number.isFinite(records)) {
    lines.push(`<small>Grouped from ${records.toLocaleString('en-CA')} qualifying condominium assessment record${records === 1 ? '' : 's'}</small>`);
  } else if (method === 'default_one') {
    lines.push('<small>Defaulted to one qualifying residential parcel</small>');
  }
  if (includeSnapshot && _citywideBuiltDate) {
    lines.push(`<small style="color:#888">Tile snapshot as of ${escapeHtml(_citywideBuiltDate)} — search for live data</small>`);
  }
  return `<div style="max-width:300px;line-height:1.45;font-size:13px">${lines.join('<br>')}</div>`;
}

/**
 * Compute the midpoint of a (Multi)Polygon geometry's bounding box.
 * Stable, fast, no turf dependency. Returns [lng, lat] or null when
 * the geometry is missing / malformed.
 */
function polygonBboxMidpoint(geometry) {
  if (!geometry) return null;
  let minLng = Infinity, minLat = Infinity, maxLng = -Infinity, maxLat = -Infinity;
  function visit(coords) {
    if (typeof coords[0] === 'number') {
      const [lng, lat] = coords;
      if (Number.isFinite(lng) && Number.isFinite(lat)) {
        if (lng < minLng) minLng = lng;
        if (lng > maxLng) maxLng = lng;
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
      }
      return;
    }
    for (const c of coords) visit(c);
  }
  if (geometry.coordinates) visit(geometry.coordinates);
  if (!Number.isFinite(minLng)) return null;
  return [(minLng + maxLng) / 2, (minLat + maxLat) / 2];
}

/**
 * Turn a popup anchor into a copy-to-clipboard button, with brief
 * "Copied!" feedback in the link's own text.
 *
 * Shared by the GPS Coordinates and Copy Roll links (the Manitoba sister
 * app's wireCopyAnchor, ported) so the fallback below is written once. That
 * fallback is the whole reason to share rather than reimplement:
 * navigator.clipboard needs a secure context and is simply absent on an
 * http:// dev host, which is the one place nobody notices it missing.
 */
function wireCopyAnchor(anchor, text) {
  if (!anchor || !text) return;
  anchor.addEventListener('click', (ev) => {
    ev.preventDefault();
    const original = anchor.textContent;
    const onSuccess = () => {
      anchor.textContent = 'Copied!';
      setTimeout(() => { anchor.textContent = original; }, 1500);
    };
    const onFailure = () => { anchor.textContent = 'Copy failed'; };
    // execCommand is deprecated and still the only path that works where
    // the Clipboard API does not: it needs neither a secure context nor the
    // clipboard-write permission. Reached BOTH when navigator.clipboard is
    // absent (an http:// dev host) and when writeText REJECTS — an embedded
    // webview can report clipboard-write as denied even on localhost, and
    // the old code called that a failed copy without ever trying the path
    // that would have worked.
    const legacyCopy = () => {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(ta);
        if (ok) onSuccess(); else onFailure();
      } catch { onFailure(); }
    };
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(onSuccess, legacyCopy);
    } else {
      legacyCopy();
    }
  });
}

/**
 * After a popup with a `.parcel-coords-copy` anchor is mounted, wire its
 * click to copy "lat, lng" (six decimals) to the clipboard. Scoped to THIS
 * popup's element, so stacked popups from different layers each get their
 * own listener.
 */
function wireCoordsCopy(popup, lngLat) {
  if (!popup || !Array.isArray(lngLat)) return;
  const [lng, lat] = lngLat;
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return;
  wireCopyAnchor(
    popup.getElement?.()?.querySelector('.parcel-coords-copy'),
    `${lat.toFixed(6)}, ${lng.toFixed(6)}`,
  );
  // The oblique link rides on the same centroid, so it is pointed here
  // rather than in the HTML builders, which never see the geometry.
  const oblique = popup.getElement?.()?.querySelector('.parcel-oblique-link');
  if (oblique) oblique.href = obliqueViewerUrl(lat, lng);
}

// The City's 45-degree air photo viewer, opened on a parcel: linked, never
// embedded (lib/obliqueCapture.js has the URL and the reasons).
// rel="noreferrer" is load-bearing, not habit: the City page calls
// window.opener.PictometryReady() when it has an opener, which throws across
// origins and stops it before it draws the red centre cross that marks the
// parcel. No opener, no throw. The cost is a new tab per click.
const OBLIQUE_LINK = '<a href="#" class="parcel-oblique-link" target="_blank" rel="noreferrer"'
  + ' title="Open the City of Winnipeg 45-degree air photo viewer on this parcel">Eagleview 45° Air Photo ↗</a>';


/**
 * Wire every `.parcel-roll-copy` anchor in a mounted popup. The roll comes
 * off the anchor's own data-roll rather than being passed in, because the
 * popup HTML is the only thing that knows which parcels it drew — and a
 * click over two stacked rolls draws two links.
 */
/**
 * "Construction permits · Occupancy permits" for a civic address, or ''
 * when the address has no civic number (the permit searches need one).
 * Click popups only — the hover popup closes before a pointer can reach
 * it. wirePermitLinks makes them open the Permits dialog.
 */
function permitLinksHtml(fullAddress) {
  if (!parseCivicAddress(fullAddress)) return '';
  const a = escapeHtml(String(fullAddress));
  // The Construction and Demolition links get counts once the pointer has
  // settled (annotatePermitCounts): new buildings and demolitions at the
  // address, sheds and garages counted separately (Jason, 2026-12-01).
  return `<strong>Permits:</strong> <a href="#" class="parcel-permits-link parcel-count-link" role="button" data-permits="building" data-count="construction" data-address="${a}"`
    + ' title="Building and trade permits at this address (City PP&amp;D portal + open data)">Construction</a>'
    + ` &nbsp;·&nbsp; <a href="#" class="parcel-permits-link" role="button" data-permits="occupancy" data-address="${a}"`
    + ' title="Occupancy permits at this address (City PP&amp;D portal)">Occupancy</a>'
    + ` &nbsp;·&nbsp; <a href="#" class="parcel-permits-link parcel-count-link" role="button" data-permits="demolition" data-count="demolition" data-address="${a}"`
    + ' title="Demolition permits at this address (open data since 2010, sheds and garages included; the dialog also searches the City portal)">Demolition</a>';
}

/*
 * Open-data permits at one address, for the popup's counts: the same
 * per-address query the Permits dialog runs (soda.js
 * fetchPermitsAtAddress, every permit since 2010, accessory structures
 * included), trimmed to the parcel's own street type and direction.
 * Memoised per address for the session; a failure is forgotten so the
 * next popup retries.
 */
const PERMIT_COUNT_SETTLE_MS = 350;
const permitRowsByAddress = new Map();
function permitRowsAt(addr) {
  const key = `${addr.number}|${addr.name}|${addr.type}|${addr.direction}`;
  if (!permitRowsByAddress.has(key)) {
    const p = fetchPermitsAtAddress({ number: addr.number, name: addr.name })
      .then((rows) => rows.filter((r) => sameStreet(addr, r)))
      .catch((err) => { console.warn('Permit counts unavailable', err); permitRowsByAddress.delete(key); return null; });
    permitRowsByAddress.set(key, p);
  }
  return permitRowsByAddress.get(key);
}

/**
 * Fill in the counts on a popup's Construction / Demolition links. Waits
 * for the pointer to settle first: a hover popup is rebuilt on every
 * parcel crossed, and one request per parcel swept over would be waste.
 */
function annotatePermitCounts(anchors) {
  if (!anchors.length) return;
  const addr = parseCivicAddress(anchors[0].dataset.address);
  if (!addr) return;
  setTimeout(() => {
    if (!anchors.some((el) => el.isConnected)) return;
    permitRowsAt(addr).then((rows) => {
      if (!rows) return;
      const counts = permitCounts(rows);
      for (const el of anchors) {
        if (!el.isConnected) continue;
        const kind = el.dataset.count;
        const t = counts[kind];
        const word = kind === 'demolition' ? 'Demolition' : 'Construction';
        el.textContent = countLabel(word, t, { mainWord: kind === 'construction' ? 'new' : '' });
        el.classList.toggle('has-major', t.main > 0);
        el.classList.toggle('has-accessory', !t.main && t.accessory > 0);
        el.classList.toggle('no-permits', !t.main && !t.accessory);
        const what = kind === 'demolition' ? 'demolition' : 'new-construction';
        el.title = t.lines.length
          ? `${t.lines.join('\n')}\nOpen data since 2010. Click for every permit at this address.`
          : `No ${what} permit at this address in open data since 2010. Click to search the City portal too.`;
      }
    });
  }, PERMIT_COUNT_SETTLE_MS);
}

function wirePermitLinks(popup) {
  const links = [...(popup?.getElement?.()?.querySelectorAll('.parcel-permits-link') || [])];
  // A popup over stacked parcels can carry several addresses: one batch each.
  const byAddress = new Map();
  for (const anchor of links) {
    if (anchor.dataset.count) {
      const k = anchor.dataset.address;
      if (!byAddress.has(k)) byAddress.set(k, []);
      byAddress.get(k).push(anchor);
    }
    anchor.addEventListener('click', (e) => {
      e.preventDefault();
      openPermitsDialog({ full_address: anchor.dataset.address }, { focus: anchor.dataset.permits });
    });
  }
  for (const group of byAddress.values()) annotatePermitCounts(group);
}

function wireRollCopy(popup) {
  for (const anchor of popup?.getElement?.()?.querySelectorAll('.parcel-roll-copy') || []) {
    wireCopyAnchor(anchor, anchor.dataset.roll || '');
    addKeepLink(popup, anchor);
  }
  // Rides along here because every popup that wires Copy Roll draws the
  // Sales history link beside it.
  wireSalesHistory(popup);
}

/**
 * A "Keep" link beside each Copy Roll in a sticky popup: adds the parcel
 * to Kept parcels (the sidebar cart), so a neighbour can join the set
 * without a search of its own. Roll + address only; main.js fetches the
 * outline for the map. Every sticky popup with Copy Roll gets one.
 */
function addKeepLink(popup, copyAnchor) {
  const roll = copyAnchor.dataset.roll || '';
  if (!roll) return;
  const el = popup.getElement();
  const hist = [...el.querySelectorAll('.parcel-sales-history')].find((a) => a.dataset.roll === roll);
  const address = hist?.dataset.address || '';
  const keep = document.createElement('a');
  keep.href = '#';
  keep.className = 'parcel-keep';
  keep.setAttribute('role', 'button');
  const paint = () => {
    const kept = keptParcels.has(roll);
    keep.textContent = kept ? 'Kept ✓' : 'Keep';
    keep.classList.toggle('parcel-keep-done', kept);
    keep.title = kept
      ? `Roll ${roll} is in Kept parcels (sidebar). Click to take it out.`
      : `Add roll ${roll} to Kept parcels (sidebar), to map it together with other searches`;
  };
  paint();
  keep.addEventListener('click', (e) => {
    e.preventDefault();
    if (keptParcels.has(roll)) keptParcels.remove(roll);
    else keptParcels.add([{ roll, address }]);
    paint();
  });
  copyAnchor.after(document.createTextNode('  ·  '), keep);
}

/** Show and wire the popup's Sales history link where there are sales. */
function wireSalesHistory(popup) {
  for (const anchor of popup?.getElement?.()?.querySelectorAll('.parcel-sales-history') || []) {
    anchor.addEventListener('click', (e) => {
      e.preventDefault();
      const roll = anchor.dataset.roll;
      if (!roll) return;
      openSalesHistory({
        rolls: [roll],
        label: properCaseAddress(anchor.dataset.address) || `Roll ${roll}`,
      });
    });
    salesHistoryAvailable().then((ok) => {
      const wrap = anchor.closest('.parcel-sales-history-wrap');
      if (wrap && anchor.isConnected) wrap.hidden = !ok;
    });
  }
}

/**
 * The Property-Use-Code and Zoning pair, labelled and in that order.
 *
 * One helper returning BOTH lines, rather than two callers each pushing
 * their own, because the order is the point: actual use on top, legally
 * permitted use directly beneath, so a non-conforming parcel (RESSD on a
 * C2 lot) reads as a mismatch between adjacent lines instead of a
 * separate lookup. Two popups were maintaining that pairing by hand.
 *
 * Both carry an explicit "PUCS:" / "Zoning:" label. Without them the two
 * lines are a pair of bare code strings whose meaning you have to know
 * (Jason, 2026-08-24) — and on parcels where only one of the two is
 * published, the surviving line was genuinely ambiguous.
 *
 * Zoning source order matches the grid's Zoning column
 * (lib/columnsRegistry.js renders `zoning_top1 ?? zoning`), so the popup
 * and the table can never name different zones for one parcel:
 * zoning_top1 is the area-weighted intersection soda.js stamps once the
 * Zoning overlay has run, `zoning` the d4mq-wa44 primary code otherwise.
 * Tile features carry no zoning_top1 and fall through to `zoning`.
 *
 * Unlike the grid we do NOT run stripZoningCode — that exists to fit a
 * badge inside a table cell, while the popup has room for the full
 * published string ("R1M - RES - S F - MEDIUM"). 27,769 parcels publish
 * no zoning at all; those drop the line entirely rather than render an
 * empty one, same as every other field here.
 */
function useAndZoningLines(p) {
  const out = [];
  if (p?.property_use_code) {
    out.push(`<strong>PUCS:</strong> <em>${escapeHtml(p.property_use_code)}</em>`);
  }
  const zoning = p?.zoning_top1 ?? p?.zoning;
  if (zoning) {
    out.push(`<strong>Zoning:</strong> <em>${escapeHtml(zoning)}</em>`);
  }
  return out;
}

/**
 * "Size 5,400 sf (0.12 ac)" — assessed_land_area is in square feet on
 * d4mq-wa44. Both units on one line for appraisal sanity-checking at a
 * glance: square feet is how an urban lot is transacted, acres is how it
 * is compared to anything rural.
 *
 * Shared by the hover popup and the citywide click popup. It was inline
 * in the hover popup only, which is why the click popup silently had no
 * size line at all despite assessed_land_area having been in the tile
 * archive from the first build — the Manitoba sister app leads its popup
 * with Land Size, and this was the gap.
 */
function parcelSizeLine(p) {
  const sf = Number(p?.assessed_land_area);
  if (!Number.isFinite(sf) || sf <= 0) return null;
  const sfFmt = Math.round(sf).toLocaleString('en-US');
  const ac = (sf / 43560).toFixed(2);
  return `<strong>Size</strong> ${escapeHtml(sfFmt)} sf (${escapeHtml(ac)} ac)`;
}

/**
 * "Assessment (2026) $723,000" — the parcel's total assessed value with
 * the assessment year it belongs to, as one line. Shared by the hover
 * popup and the citywide click popup so the two can never disagree.
 *
 * The year is in parentheses on the value rather than on its own line
 * because the two are a single fact: a dollar figure with no year is
 * not usable for a comparison, and the pair reads the same way it does
 * in the Manitoba sister app's popup ("Assessment (2026)").
 *
 * Both halves degrade independently. total_assessed_value missing ⇒ no
 * line at all (an assessment line with no amount says nothing);
 * current_assessment_year missing ⇒ the amount still shows, unlabelled
 * by year. formatDollars already returns null for 0 / blank / negative,
 * which is the right call here — a $0 total is a data gap, not a
 * valuation.
 *
 * Both fields arrive as STRINGS from Socrata and are String-typed in the
 * tiles too, which is why the coercions here are not decorative.
 */
function assessmentLine(p) {
  const value = formatDollars(p?.total_assessed_value);
  if (!value) return null;
  const year = Number(p?.current_assessment_year);
  const yearLabel = Number.isFinite(year) && year > 0 ? ` (${year})` : '';
  return `<strong>Assessment${escapeHtml(yearLabel)}</strong> ${escapeHtml(value)}`;
}

/**
 * "RESIDENTIAL 1 · TAXABLE" — the parcel's assessment class and its
 * taxable status, as one line under the assessed value. Same pairing,
 * and the same middot separator, as the Manitoba sister app's popup.
 *
 * Deliberately independent of assessmentLine rather than folded into it:
 * a parcel can carry a class with no published value, and the class is
 * still worth stating on its own. Status is the half that earns the line
 * — ~5,500 of 245K parcels are EXEMPT / GRANT / SCHOOL EXEMPT rather
 * than TAXABLE, and an exempt comp is one you need to notice before you
 * lean on it. It is dropped when absent rather than shown as a bare
 * separator, so a parcel with a class and no status reads as just the
 * class.
 *
 * property_class_N / status_N are portioned: a roll can carry up to five
 * class/value/status triples. Only the first is shown, matching the
 * sales-tab class filter, which reads property_class_1 for the same
 * reason — the dominant portion is the one that describes the parcel.
 */
function assessmentClassLine(p) {
  const cls = p?.property_class_1 ? String(p.property_class_1).trim() : '';
  const status = p?.status_1 ? String(p.status_1).trim() : '';
  if (!cls && !status) return null;
  const text = [cls, status].filter(Boolean).join(' · ');
  return `<em>${escapeHtml(text)}</em>`;
}

/** One "MLS Area 1A" line for the parcel at [lng, lat]; '' until the areas
 *  have loaded, or for a point outside every area. Said once per popup,
 *  after the parcel block(s), since two stacked records share one spot. */
function mlsAreaLineHtml(point) {
  const a = mlsAreaAt(point);
  if (!a?.area) return '';
  return `<div title="${escapeHtml(a.board || '')}"><strong>MLS Area</strong> ${escapeHtml(a.area)}</div>`;
}

function combinedPopupHtml(primary, context, { actions: withActions = false, point = null } = {}) {
  const blocks = [];
  // Determine which schema `primary` is carrying.
  const primaryIsAssess = primary && (primary.roll_number != null || primary.full_address != null);
  const primaryIsSurvey = primary && !primaryIsAssess;

  if (primaryIsSurvey) blocks.push(surveyBlockHtml(primary));
  if (primaryIsAssess) {
    blocks.push(`<div><strong style="color:#8a6500">Assessment Parcel</strong><br>${popupHtml(primary)}</div>`);
  }
  // The context layer is always assessment-side. Only show separately
  // from primary to avoid duplicating the same parcel.
  if (context && (!primaryIsAssess || context.roll_number !== primary?.roll_number)) {
    blocks.push(`<div><strong style="color:#8a6500">Assessment Parcel</strong><br>${popupHtml(context)}</div>`);
  }
  const mls = point ? mlsAreaLineHtml(point) : '';
  if (mls && blocks.length) blocks[blocks.length - 1] += mls;
  // Copy Roll + GPS Coordinates, on the CLICK popup only (Jason,
  // 2026-09-16). Both are the plainest possible answer to "I need this
  // parcel in the other program": the roll goes into SABRE, N1 or the
  // City's own search, the coordinates into a report exhibit or a phone.
  //
  // `withActions` stays a parameter so a caller that does not wire the
  // anchors never draws them — an unwired `href="#"` scrolls the page
  // instead of copying anything. Since 2026-11-05 the hover popup is
  // reachable on purpose (it holds still while the pointer heads for it)
  // and wires them too; see placeHover in the mousemove block.
  //
  // When a click lands on two DIFFERENT rolls (a survey parcel over an
  // assessment one, or two stacked assessment records) each gets its own
  // labelled link. One "Copy Roll" that silently picks a winner is the
  // one outcome worth avoiding: the value is invisible until it is pasted
  // somewhere else, so a wrong one is not noticed until it matters.
  if (withActions) {
    const rolls = [...new Set(
      [primary, context]
        .map((p) => (p?.roll_number != null && p.roll_number !== '' ? String(p.roll_number) : null))
        .filter(Boolean)
    )];
    const actions = rolls.map((roll) => rollCopyLink(roll, rolls.length > 1));
    actions.push('<a href="#" class="parcel-coords-copy" role="button"'
      + ' title="Copy parcel centroid (lat, lng) to clipboard">GPS Coordinates</a>');
    actions.push(OBLIQUE_LINK);
    // A loaded SABRE sale gets a way into the use-code override tool, opened
    // on this exact sale. Only sales tab features carry _saleInstrument, so
    // the Property tab never shows it.
    const sale = [primary, context].find((p) => p?._saleInstrument);
    const fixUrl = sale && pucOverrideUrl(sale._saleRoll || sale.roll_number, sale._saleInstrument);
    if (fixUrl) {
      actions.push(`<a href="${escapeHtml(fixUrl)}" target="_blank" rel="noreferrer"`
        + ' title="Correct this sale’s SABRE use code in the local override tool'
        + ' (run wpg-puc-override.bat in mao-scrape first)">Override PUCS</a>');
    }
    // Permit links for the parcel's civic address (first assessment-side
    // record that has one). Survey lots carry no address, so a click on a
    // survey lot alone draws no permit line.
    const address = [primary, context].map((p) => p?.full_address).find((a) => a);
    const permits = permitLinksHtml(address);
    // Sales history for the parcel (Jason, 2026-12-01: the parcel card's
    // button was too hidden, the popup is where a parcel gets looked at).
    // Drawn hidden; wireSalesHistory shows it only where this browser has
    // sales to read (a SABRE archive or loaded sales). Its own line under
    // the link row, ruled off above so it stands out, and a rule before
    // Permits (Jason, 2026-12-01). The top rule is the div's own border, so
    // it hides with the link wherever there are no sales (public users).
    const histRoll = rolls[0];
    const hist = histRoll
      ? `<div class="parcel-sales-history-wrap" hidden style="margin-top:6px;padding-top:6px;border-top:1px solid #ddd"><a href="#" class="parcel-sales-history" role="button"`
        + ` data-roll="${escapeHtml(histRoll)}" data-address="${escapeHtml(String(address || ''))}"`
        + ' title="Every sale of this property in your SABRE archive, unfiltered (read locally)">Sales history</a></div>'
      : '';
    blocks.push(`<div style="margin-top:4px">${actions.join(' &nbsp;·&nbsp; ')}${hist}${permits ? `${POPUP_RULE}${permits}` : ''}</div>`);
  }
  return blocks.join(POPUP_RULE);
}

const POPUP_RULE = '<hr style="margin:6px 0;border:none;border-top:1px solid #ddd">';

/**
 * The roll(s) + address(es) r/build_survey_tiles.R stamps on each lot of the
 * All Survey Parcels archive: up to three rolls and two addresses, with the
 * full counts, so a 200-unit condo lot names a few and counts the rest.
 * Absent on search-result lots (live SODA) — those get no lines here.
 */
function surveyAssessmentLines(p) {
  if (p.asmt_roll_count == null) return [];
  const rollCount = Number(p.asmt_roll_count) || 0;
  if (!rollCount) return ['<small style="color:#888">No assessment roll on this lot</small>'];
  const more = (n, shown) => (n > shown ? ` <small>+ ${n - shown} more</small>` : '');
  const rolls = String(p.asmt_rolls ?? '').split(';').filter(Boolean);
  const out = [`<strong>Roll #</strong> ${rolls.map((r) => rollDetailLink(r, `Open Roll ${r} on the City assessment site`)).join(', ')}${more(rollCount, rolls.length)}`];
  const addrs = String(p.asmt_addresses ?? '').split(';').filter(Boolean);
  if (addrs.length) {
    out.push(`${addrs.map((a) => escapeHtml(properCaseAddress(a))).join(' / ')}${more(Number(p.asmt_address_count) || 0, addrs.length)}`);
  }
  return out;
}

function surveyBlockHtml(p) {
  return `<div><strong style="color:#0b2566">Survey Parcel</strong><br>${popupHtml(p)}</div>`;
}

/** The Copy Roll anchor. The roll rides on the anchor's own data-roll so
 *  the wiring never has to be told which parcel the popup drew. */
function rollCopyLink(roll, labelled) {
  const safe = escapeHtml(roll);
  return `<a href="#" class="parcel-roll-copy" role="button" data-roll="${safe}"`
    + ` title="Copy roll number ${safe} to the clipboard">Copy Roll${labelled ? ` ${safe}` : ''}</a>`;
}

// Render a hover-popup HTML block from whichever schema is present.
// Survey Parcels feature: has lot/block/plan/description.
// Assessment Parcels feature: has roll_number/full_address/zoning.
function popupHtml(p) {
  if (p.roll_number != null || p.full_address != null) {
    const lines = [];
    if (p.roll_number) lines.push(`<strong>Roll #</strong> ${rollDetailLink(p.roll_number, `Open Roll ${p.roll_number} on the City assessment site`)}`);
    if (p.full_address) lines.push(escapeHtml(properCaseAddress(p.full_address)));
    // A row Property Search answered for an as-of date (lib/asOfSearch.js):
    // said right under the identity lines, because the link above still
    // opens today's record.
    if (p._asOfOnly || p._asOfRow) {
      const now = p._asOfSuccessors
        ? ` Its land is inferred to be roll ${escapeHtml(String(p._asOfSuccessors))} now.` : '';
      lines.push(`<strong style="color:#b45309">Parcel as of ${escapeHtml(p._asOfSnapshot || 'the selected snapshot')}</strong>`
        + '<br><small style="color:#888">'
        + (p._asOfOnly ? `Roll since retired.${now} ` : '')
        + 'Address, zoning, size, assessed value, use and boundary are that date\u2019s record'
        + (p._asOfOnly ? '.' : '; the roll link opens today\u2019s assessment.')
        + ' Verify against by-law / title.</small>');
    }
    lines.push(...useAndZoningLines(p));
    const size = parcelSizeLine(p);
    if (size) lines.push(size);
    // What is standing on it, beside the size it stands on. Assessment
    // -record fields, so these show on both tabs; absent ones simply
    // don't appear.
    for (const { label, value } of buildingLines(p)) {
      lines.push(`<strong>${escapeHtml(label)}</strong> ${escapeHtml(value)}`);
    }
    // Dwelling units: dwelling_units is text-typed; coerce defensively.
    // Show even when 0 because vacant lot is a meaningful state.
    if (p.dwelling_units != null && p.dwelling_units !== '') {
      const du = Number(p.dwelling_units);
      if (Number.isFinite(du)) {
        lines.push(`<strong>Reported DU</strong> ${du}`);
      }
    }
    // Assessed value + its assessment year, in the same slot the Manitoba
    // sister app puts them: after zoning / size / DU, so the popup reads
    // description first, valuation last. Search-result features carry both
    // from the live SoDA query (ASSESS_SELECT in soda.js), citywide ones
    // from the tile archive since the 2026-08-24 rebuild.
    const asmt = assessmentLine(p);
    if (asmt) lines.push(asmt);
    const asmtClass = assessmentClassLine(p);
    if (asmtClass) lines.push(asmtClass);
    // The sale, last, for the same reason the assessment is late in the
    // list: the popup reads description first and money after it. Only
    // present on a parcel carrying a loaded sale, so the Property tab
    // never shows an empty heading. lib/salePopupLines.js picks $/Bldg SF
    // or the land pair off the corrected Category.
    for (const { label, value } of saleLines(p, formatDollars)) {
      lines.push(`<strong>${escapeHtml(label)}</strong> ${escapeHtml(value)}`);
    }
    // For multi-unit buildings (condos, strip malls) the same polygon
    // covers many roll numbers. dedupeByGeometryHash in main.js stamps
    // _unitCount on the representative feature so the popup can flag
    // the other units. Click scrolls to the representative's row;
    // other units are visible in the table for sort/scroll.
    const n = Number(p._unitCount);
    if (Number.isFinite(n) && n > 1) {
      lines.push(`<small>+ ${n - 1} more unit${n - 1 === 1 ? '' : 's'} at this location — see table for the full list</small>`);
    }
    return lines.join('<br>') + zoningChangesHtml(p.roll_number);
  }
  // Survey Parcels schema.
  const head = `<strong>Lot</strong> ${escapeHtml(p.lot ?? '')}`
    + `&nbsp;<strong>Block</strong> ${escapeHtml(p.block ?? '')}`
    + `&nbsp;<strong>Plan</strong> ${escapeHtml(p.plan ?? '')}`;
  const lines = [head];
  if (p.description) lines.push(escapeHtml(p.description));
  if (!p._hideAsmt) lines.push(...surveyAssessmentLines(p));
  // All Survey Parcels comes off an offline-built archive, not live SODA.
  if (p._asOf) lines.push(`<small style="color:#888">Survey tiles as of ${escapeHtml(p._asOf)} — search for live data</small>`);
  return lines.join('<br>');
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Validate a colour value before it goes into an inline `style` attribute.
// escapeHtml guards the HTML context but not the CSS context, so an
// API-supplied value like `red;background:url(http://x)` could otherwise be
// injected into the CSS. Accept only a hex colour (GTFS route_color is six
// hex digits, with or without a leading #) and normalise it; anything else
// returns '' so the caller drops the swatch.
function safeCssColor(value) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(String(value ?? '').trim());
  return m ? `#${m[1]}` : '';
}

/**
 * Custom MapLibre control: a basemap menu in the top-right gutter under the zoom
 * buttons. A trigger button shows the current basemap; hovering it (or tapping /
 * focusing it, for touch + keyboard) opens a dropdown listing every basemap —
 * Streets, each Aerial <year> newest-first, then Satellite — so any view is one
 * click away instead of cycling. Stateless about the basemap: it reads layer
 * visibility to know the current view and to highlight the active row.
 */
const BASEMAP_LABELS = { streets: 'Streets', satellite: 'Satellite', aerial: 'Aerial' };
class BasemapMenuControl {
  constructor(onChange) {
    this._onChange = onChange;
  }

  onAdd(map) {
    this._map = map;
    this._container = document.createElement('div');
    // Keeps .basemap-toggle for the shared top-right control look; .basemap-menu
    // layers the dropdown behaviour on top.
    this._container.className = 'maplibregl-ctrl maplibregl-ctrl-group basemap-toggle basemap-menu';

    // Flat list of selectable views: Streets, then Aerial years (newest first,
    // from ORTHO_YEARS), then Satellite. Each row's key matches what _currentKey
    // reports (the ortho layer id for aerials) and carries how to apply it.
    this._views = [
      { key: 'streets', label: BASEMAP_LABELS.streets, apply: () => this._set('streets') },
      ...ORTHO_YEARS.map((y) => ({ key: `ortho-${y}`, label: `Aerial ${y}`, apply: () => this._set('aerial', y) })),
      { key: 'satellite', label: BASEMAP_LABELS.satellite, apply: () => this._set('satellite') },
    ];

    // Trigger — shows the current view label (+ a CSS chevron).
    this._btn = document.createElement('button');
    this._btn.type = 'button';
    this._btn.className = 'basemap-menu-trigger';
    this._btn.setAttribute('aria-haspopup', 'true');
    this._btn.setAttribute('aria-expanded', 'false');
    this._labelEl = document.createElement('span');
    this._labelEl.className = 'basemap-menu-label';
    this._btn.appendChild(this._labelEl);
    this._btn.addEventListener('click', (e) => { e.stopPropagation(); this._toggle(); });
    this._container.appendChild(this._btn);

    // Dropdown — one row per view.
    this._list = document.createElement('div');
    this._list.className = 'basemap-menu-list';
    this._list.setAttribute('role', 'menu');
    for (const v of this._views) {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'basemap-menu-item';
      item.setAttribute('role', 'menuitem');
      item.textContent = v.label;
      item.dataset.key = v.key;
      item.addEventListener('click', (e) => { e.stopPropagation(); v.apply(); this._close(); });
      this._list.appendChild(item);
    }
    this._container.appendChild(this._list);

    // Open on hover / keyboard focus; close on leave (slightly delayed so the
    // pointer can cross the small gap into the list without it flickering shut),
    // on blur out of the control, on Escape, and on a tap/click elsewhere.
    this._container.addEventListener('mouseenter', () => this._open());
    this._container.addEventListener('mouseleave', () => this._scheduleClose());
    this._container.addEventListener('focusin', () => this._open());
    this._container.addEventListener('focusout', (e) => { if (!this._container.contains(e.relatedTarget)) this._close(); });
    this._container.addEventListener('keydown', (e) => { if (e.key === 'Escape') { this._close(); this._btn.focus(); } });
    this._onDocClick = (e) => { if (!this._container.contains(e.target)) this._close(); };
    document.addEventListener('click', this._onDocClick);

    this._render();
    return this._container;
  }
  _open() { clearTimeout(this._closeTimer); this._container.classList.add('open'); this._btn.setAttribute('aria-expanded', 'true'); }
  _close() { clearTimeout(this._closeTimer); this._container.classList.remove('open'); this._btn.setAttribute('aria-expanded', 'false'); }
  _scheduleClose() { clearTimeout(this._closeTimer); this._closeTimer = setTimeout(() => this._close(), 140); }
  _toggle() { this._container.classList.contains('open') ? this._close() : this._open(); }
  // Current view read from layer visibility, so it's right no matter how the
  // basemap was last changed. Each getLayoutProperty is guarded by getLayer so
  // this stays silent before the style loads — asking a non-existent layer for
  // its paint props fires a map 'error' event (it doesn't throw, so a try/catch
  // wouldn't help). Missing layers ⇒ nothing visible yet ⇒ the streets default.
  _currentKey() {
    const m = this._map;
    for (const y of ORTHO_YEARS) {
      const id = `ortho-${y}`;
      if (m.getLayer(id) && m.getLayoutProperty(id, 'visibility') === 'visible') return id;
    }
    if (m.getLayer('esri-imagery') && m.getLayoutProperty('esri-imagery', 'visibility') === 'visible') return 'satellite';
    return 'streets';
  }
  _set(state, year) {
    const m = this._map;
    const previousKey = this._currentKey();
    const previousState = previousKey.startsWith('ortho-') ? 'aerial' : previousKey;
    // Esri imagery backs both satellite and aerial (showing through beyond the
    // City ortho extent). Esri transportation belongs to Satellite only;
    // aerials instead use the sharper City road network. Esri place/boundary
    // labels remain useful on both imagery modes.
    const imagery = state === 'satellite' || state === 'aerial';
    for (const id of STREETS_LAYER_IDS) m.setLayoutProperty(id, 'visibility', state === 'streets' ? 'visible' : 'none');
    m.setLayoutProperty('esri-imagery',        'visibility', imagery ? 'visible' : 'none');
    m.setLayoutProperty('esri-transportation', 'visibility', state === 'satellite' ? 'visible' : 'none');
    m.setLayoutProperty('esri-reference',      'visibility', imagery ? 'visible' : 'none');
    // Exactly one ortho layer visible — the picked year, and only in aerial.
    for (const y of ORTHO_YEARS) {
      const id = `ortho-${y}`;
      if (m.getLayer(id)) m.setLayoutProperty(id, 'visibility', (state === 'aerial' && y === year) ? 'visible' : 'none');
    }
    // The citywide Assessment Parcels fabric re-calibrates to the new
    // ground: light grey over the Positron streets, white over imagery.
    applyCitywideParcelsBasemapStyle(m, ORTHO_YEARS.map((y) => `ortho-${y}`));
    this._render();
    if (this._onChange) {
      Promise.resolve(this._onChange({ state, year, previousState }))
        .catch((err) => console.warn('basemap change handler failed', err));
    }
  }
  _render() {
    const cur = this._currentKey();
    const curView = this._views.find((v) => v.key === cur) ?? this._views[0];
    this._labelEl.textContent = curView.label;
    this._btn.classList.toggle('active', cur !== 'streets');
    this._btn.title = `Basemap: ${curView.label}`;
    this._btn.setAttribute('aria-label', `Basemap: ${curView.label}. Open to choose another.`);
    for (const item of this._list.querySelectorAll('.basemap-menu-item')) {
      const on = item.dataset.key === cur;
      item.classList.toggle('active', on);
      item.setAttribute('aria-current', on ? 'true' : 'false');
    }
  }
  onRemove() {
    clearTimeout(this._closeTimer);
    if (this._onDocClick) document.removeEventListener('click', this._onDocClick);
    this._container.parentNode?.removeChild(this._container);
    this._map = null;
  }
}

/** The outlines Measure snaps to: every layer that draws an assessment parcel
 *  or survey lot. Zoning, street and neighbourhood lines are left out, or the
 *  pointer would jump between a lot line and a district line beside it. */
const SNAP_LINE_LAYERS = [
  'assess-context-line', 'parcel-line', 'citywide-parcels-line', 'citywide-survey-line',
  'kept-line', 'subject-line', 'historical-parcels-line', 'historical-survey-line',
];

/** Finds the parcel corner or line under the pointer (lib/parcelSnap.js) and
 *  marks it on the map before the click commits to it. Reads only what is
 *  drawn, so it can never snap to a line the user cannot see. */
class MeasureSnap {
  constructor(map) {
    this._map = map;
    this.enabled = true;
    this._shown = false;
    const el = document.createElement('div');
    el.className = 'measure-snap-marker';
    this._el = el;
    this._marker = new maplibregl.Marker({ element: el });
  }
  at(point) {
    if (!this.enabled) return null;
    const map = this._map;
    const layers = SNAP_LINE_LAYERS.filter((id) => map.getLayer(id));
    if (!layers.length) return null;
    const r = SNAP_VERTEX_PX;
    const hits = map.queryRenderedFeatures(
      [[point.x - r, point.y - r], [point.x + r, point.y + r]], { layers },
    );
    return snapToFeatures(point, hits.map((f) => {
      const t = f._vectorTileFeature;
      return { geometry: f.geometry, tile: t && { z: t._z, x: t._x, y: t._y } };
    }), { project: (c) => map.project(c), unproject: (p) => map.unproject(p) });
  }
  show(hit) {
    if (!hit) {
      if (this._shown) this._marker.remove();
      this._shown = false;
      return;
    }
    this._el.classList.toggle('is-corner', hit.kind === 'corner');
    this._marker.setLngLat([hit.lng, hit.lat]);
    if (!this._shown) this._marker.addTo(this._map);
    this._shown = true;
  }
}

/**
 * Distance / area measurement control. Sits in the top-right gutter
 * next to BasemapToggle. Opens a small panel with two mode buttons
 * (Distance / Area), a live readout, and Clear / Done actions.
 * Drawing is delegated to mapbox-gl-draw (compatible with MapLibre
 * after the class-name patch at the top of this file); we listen
 * for draw events and recompute length or area (lib/measuredShape.js)
 * on every render. Points snap to the parcel corners and lines on
 * screen (MeasureSnap); "Snap to parcel lines" turns that off.
 */
class MeasureControl {
  constructor(draw, snap) {
    this._draw = draw;
    this._snap = snap;
    this._mode = null;
  }
  onAdd(map) {
    this._map = map;
    this._container = document.createElement('div');
    this._container.className = 'maplibregl-ctrl maplibregl-ctrl-group measure-control';

    this._btn = document.createElement('button');
    this._btn.type = 'button';
    this._btn.title = 'Measure distance or area';
    this._btn.setAttribute('aria-label', 'Measure distance or area');
    this._btn.textContent = 'Measure';
    this._btn.addEventListener('click', () => this._togglePanel());
    this._container.appendChild(this._btn);

    this._panel = document.createElement('div');
    this._panel.className = 'measure-panel';
    this._panel.style.display = 'none';
    this._panel.innerHTML = `
      <div class="measure-modes">
        <button type="button" data-mode="distance">Distance</button>
        <button type="button" data-mode="area">Area</button>
      </div>
      <div class="measure-readout" aria-live="polite">Pick a mode to start.</div>
      <div class="measure-actions">
      <label class="measure-snap" title="Pulls each point onto the nearest parcel corner or line shown on the map. Turn on All Assessment Parcels or All Survey Parcels to snap to every lot in the city.">
        <input type="checkbox" checked> Snap to parcel lines
      </label>
        <button type="button" class="measure-clear">Clear</button>
        <button type="button" class="measure-done">Done</button>
      </div>
    `;
    this._container.appendChild(this._panel);

    this._panel.querySelectorAll('.measure-modes button').forEach((btn) => {
      btn.addEventListener('click', () => this._setMode(btn.dataset.mode));
    });
    this._panel.querySelector('.measure-clear').addEventListener('click', () => {
      // Re-running _setMode with the same mode is the cleanest reset:
      // deletes everything, re-enters the draw mode, and refreshes
      // the readout instructions.
      if (this._mode) {
        this._setMode(this._mode);
      } else {
        this._draw.deleteAll();
        this._setReadout('Pick a mode to start.');
      }
    });
    this._panel.querySelector('.measure-snap input').addEventListener('change', (e) => {
      this._snap.enabled = e.target.checked;
      this._snap.show(null);
    });
    this._panel.querySelector('.measure-done').addEventListener('click', () => this._close());

    const onChange = () => this._update();
    map.on('draw.create', onChange);
    map.on('draw.update', onChange);
    map.on('draw.render', onChange);
    map.on('draw.delete', onChange);

    return this._container;
  }
  _togglePanel() {
    const open = this._panel.style.display === 'none';
    if (open) {
      this._panel.style.display = 'block';
      this._btn.classList.add('active');
      // Every hover and click handler reads this through isMeasuring() to
      // stand down while the measurement owns the pointer — keep this call
      // and the one in _close() paired, or the map stays inert after the
      // panel closes.
      setMeasuring(true);
    } else {
      this._close();
    }
  }
  _close() {
    this._draw.deleteAll();
    setMeasuring(false);
    try { this._draw.changeMode('simple_select'); } catch { /* already simple_select */ }
    this._panel.style.display = 'none';
    this._btn.classList.remove('active');
    this._setMode(null, { skipModeChange: true });
    this._setReadout('Pick a mode to start.');
  }
  _setMode(mode, { skipModeChange = false } = {}) {
    this._mode = mode;
    this._panel.querySelectorAll('.measure-modes button').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mode === mode);
    });
    if (skipModeChange) return;
    this._draw.deleteAll();
    if (mode === 'distance') {
      this._draw.changeMode('draw_line_string');
      this._setReadout('Click to add points. Double-click to finish.');
    } else if (mode === 'area') {
      this._draw.changeMode('draw_polygon');
      this._setReadout('Click to add points. Double-click, or click the first point, to close.');
    }
  }
  _setReadout(html) {
    this._panel.querySelector('.measure-readout').innerHTML = html;
  }
  _update() {
    if (!this._mode) return;
    const data = this._draw.getAll();
    const f = data.features[0];
    if (!f) return;
    const g = f.geometry;
    if (this._mode === 'distance' && (g.type === 'LineString' || g.type === 'MultiLineString')) {
      const coords = g.type === 'LineString' ? g.coordinates : (g.coordinates[0] || []);
      if (!coords || coords.length < 2) return;
      const m  = pathMetres(coords);
      const km = m / 1000;
      const mi = km / 1.609344;
      const ft = m * 3.28084;
      this._setReadout(
        `<strong>Distance</strong>` +
        `${fmtNum(m, m < 10 ? 2 : 1)} m &nbsp;(${fmtNum(km, 3)} km)<br>` +
        `${fmtNum(ft, 0)} ft &nbsp;(${fmtNum(mi, 3)} mi)`
      );
    } else if (this._mode === 'area' && (g.type === 'Polygon' || g.type === 'MultiPolygon')) {
      const ring = g.type === 'Polygon' ? g.coordinates[0] : (g.coordinates[0]?.[0] || []);
      if (!ring || ring.length < 4) return;
      const sqm   = ellipsoidArea(turfArea(f), ring);
      const ha    = sqm / 10000;
      const sqft  = sqm * 10.7639104167;
      const acres = sqm / 4046.8564224;
      const perimM = pathMetres(ring);
      this._setReadout(
        `<strong>Area</strong>` +
        `${fmtNum(sqm, 0)} m² &nbsp;(${fmtNum(ha, 4)} ha)<br>` +
        `${fmtNum(sqft, 0)} sf &nbsp;(${fmtNum(acres, 3)} acres)<br>` +
        `Perimeter: ${fmtNum(perimM * 3.28084, 0)} ft &nbsp;(${fmtNum(perimM, 1)} m)`
      );
    }
  }
  onRemove() {
    this._container.parentNode?.removeChild(this._container);
    this._map = null;
  }
}

function fmtNum(n, decimals) {
  if (!Number.isFinite(n)) return '—';
  return n.toLocaleString('en-CA', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

// ---------- Historical (as-of-date) overlay — state, popups, exports ----------

// Snapshot date the historical layers currently show (YYYY-MM-DD) — read by the
// popups so each tooltip can state its as-of date.
let historicalSnap = null;
// Lineage by-key lookups for the loaded neighbourhood: assessment keyed by
// roll_number, survey keyed by id. Each entry = { type, confidence,
// predecessors[], successors[] }.

// Size-change colour ramp (shared by the parcel fill + line): major red, minor
// orange, gone grey, else historical amber. `_sizeBand` is stamped in main.js.
const HIST_SIZE_COLOR = ['match', ['get', '_sizeBand'],
  'major', '#dc2626', 'minor', '#ea580c', 'gone', '#6b7280', '#b45309'];

const HIST_TILE_SOURCE = 'historical-tiles';
const HIST_TILE_LAYERS = ['historical-zoning-fill', 'historical-zoning-line', 'historical-zoning-label',
                          'historical-parcels-fill', 'historical-parcels-line',
                          'historical-survey-fill', 'historical-survey-line',
                          'historical-parcels-label'];
let historicalTilesUrlLoaded = null;
// True while the as-of overlay is drawing. Today's parcel fabric and its
// labels (All Assessment Parcels) stand down for as long as it is, so the
// lot lines and labels on screen are one date's (applyCitywideParcelsVisibility),
// and the hover names the as-of parcel.
let historicalOn = false;
let citywideParcelsWanted = false;
// The archive floor is z11, but its z11 tiles are thinned to the 2 MB tile
// budget (--drop-densest-as-needed), which drops about a quarter of the zoning
// district pieces there. The overlay is meant to be read from z12
// (HISTORICAL_MIN_ZOOM in main.js), so zoning starts there rather than
// drawing a city with holes in it.
const HIST_ZONING_MIN_ZOOM = 12;

/** The layer the historical tile layers slot beneath: the hybrid-satellite
 *  reference rasters when present, else the neighbourhood lines that the
 *  setup moved to the top, else the top of the stack. Keeps the dashed lots
 *  above every live parcel/zoning layer but under labels. */
function historicalBeforeId(map) {
  for (const id of ['esri-transportation', 'esri-reference', 'neighbourhood-clusters-line-casing', 'neighbourhoods-line-casing']) {
    if (map.getLayer(id)) return id;
  }
  return undefined;
}

/**
 * The four tile-backed historical layers. Assessment parcels — fill + dashed
 * line coloured by `_sizeBand`, baked into the archive at build time against
 * that day's roll: major (|Δ|>25%) red, minor (>5%) orange, gone grey, else
 * amber. Survey lots — dashed violet (distinct from amber assessment + live
 * blue). Source-layer names come from the tippecanoe -L flags in
 * r/build_historical_tiles.R.
 */
function addHistoricalTileLayers(map, beforeId) {
  // Historical zoning (whole-city, as-of the snapshot) — source-layers
  // `zoning` + `zoning-labels`, present only in snapshots that carry zoning.
  // Added FIRST so it sits UNDER the dashed lots. Same map_colour palette and
  // styling as the live Zoning overlay. Labels read the one-point-per-district
  // layer: a symbol layer on the polygons would label once per tile spanned.
  map.addLayer({
    id: 'historical-zoning-fill', type: 'fill', source: HIST_TILE_SOURCE, 'source-layer': 'zoning',
    minzoom: HIST_ZONING_MIN_ZOOM,
    layout: { visibility: 'none' },
    paint: {
      'fill-color': ['match', ['get', 'map_colour'], ...ZONING_PALETTE, '#cccccc'],
      'fill-opacity': 0.45,
      'fill-outline-color': '#444',
    },
  }, beforeId);
  map.addLayer({
    id: 'historical-zoning-line', type: 'line', source: HIST_TILE_SOURCE, 'source-layer': 'zoning',
    minzoom: HIST_ZONING_MIN_ZOOM,
    layout: { visibility: 'none' },
    paint: { 'line-color': '#333', 'line-width': 0.6, 'line-opacity': 0.7 },
  }, beforeId);
  map.addLayer({
    id: 'historical-zoning-label', type: 'symbol', source: HIST_TILE_SOURCE, 'source-layer': 'zoning-labels',
    minzoom: HIST_ZONING_MIN_ZOOM,
    layout: {
      visibility: 'none',
      'text-field': ['case', ['<=', ['length', ['coalesce', ['get', 'zoning'], '']], 5], ['get', 'zoning'], ''],
      'text-font': ['Open Sans Semibold'], 'text-size': 22,
      'text-allow-overlap': false, 'text-ignore-placement': false,
    },
    paint: { 'text-color': '#1a1a1a', 'text-halo-color': '#ffffff', 'text-halo-width': 2.8 },
  }, beforeId);
  map.addLayer({
    id: 'historical-parcels-fill', type: 'fill', source: HIST_TILE_SOURCE, 'source-layer': 'parcels',
    layout: { visibility: 'none' },
    paint: {
      'fill-color': HIST_SIZE_COLOR,
      'fill-opacity': ['match', ['get', '_sizeBand'], 'major', 0.16, 'minor', 0.11, 0.06],
    },
  }, beforeId);
  map.addLayer({
    id: 'historical-parcels-line', type: 'line', source: HIST_TILE_SOURCE, 'source-layer': 'parcels',
    layout: { visibility: 'none' },
    paint: {
      'line-color': HIST_SIZE_COLOR,
      'line-width': ['match', ['get', '_sizeBand'], 'major', 2.6, 'minor', 2.2, 1.8],
      'line-opacity': 0.95,
      'line-dasharray': [3, 2],
    },
  }, beforeId);
  map.addLayer({
    id: 'historical-survey-fill', type: 'fill', source: HIST_TILE_SOURCE, 'source-layer': 'survey',
    layout: { visibility: 'none' },
    paint: { 'fill-color': '#7c3aed', 'fill-opacity': 0.05 },
  }, beforeId);
  map.addLayer({
    id: 'historical-survey-line', type: 'line', source: HIST_TILE_SOURCE, 'source-layer': 'survey',
    layout: { visibility: 'none' },
    paint: { 'line-color': '#7c3aed', 'line-width': 1.6, 'line-opacity': 0.9, 'line-dasharray': [2, 2] },
  }, beforeId);
  // Address and roll as the snapshot recorded them, in the overlay's
  // amber-brown: under an as-of date these replace today's parcel labels.
  // Read off the parcel polygons (the archive has no label points), so a lot
  // cut by a tile edge can be named on each side of it.
  map.addLayer({
    id: 'historical-parcels-label', type: 'symbol', source: HIST_TILE_SOURCE, 'source-layer': 'parcels',
    minzoom: 16,
    layout: {
      visibility: 'none',
      'text-field': ['step', ['zoom'],
        ['format', ['coalesce', ['get', 'full_address'], ''], {}],
        17,
        ['format', ['coalesce', ['get', 'full_address'], ''], {}, '\n',
          ['to-string', ['get', 'roll_number']], { 'font-scale': 0.85 }]],
      'text-font': ['Open Sans Semibold'],
      'text-size': 10,
      'symbol-placement': 'point',
      'text-allow-overlap': false,
      'text-ignore-placement': false,
      'text-max-width': 8,
    },
    paint: { 'text-color': '#92400e', 'text-halo-color': 'rgba(255,255,255,0.9)', 'text-halo-width': 1.2 },
  });
}

/**
 * Point the historical parcel/survey layers at one snapshot's tile archive.
 * `url` is the https archive URL (null clears the layers); `snap` is the
 * date the popups quote. Swapping snapshots replaces the source, since a
 * vector source's URL is fixed at creation; the layers come back hidden, so
 * the caller re-applies setHistoricalVisible.
 */
export function setHistoricalTileSnapshot(map, url, snap) {
  historicalSnap = snap ?? null;
  const pm = url ? `pmtiles://${url}` : null;
  if (map.getSource(HIST_TILE_SOURCE) && historicalTilesUrlLoaded === pm) return;
  for (const id of HIST_TILE_LAYERS) if (map.getLayer(id)) map.removeLayer(id);
  if (map.getSource(HIST_TILE_SOURCE)) map.removeSource(HIST_TILE_SOURCE);
  historicalTilesUrlLoaded = pm;
  if (!pm) return;
  map.addSource(HIST_TILE_SOURCE, { type: 'vector', url: pm, minzoom: 11, maxzoom: 18 });
  addHistoricalTileLayers(map, historicalBeforeId(map));
}

/**
 * How a click finds a parcel's or survey lot's lineage: an async
 * (kind, nbhdSlug) => by-key map, supplied by main.js (it owns the archive
 * fetchers). `kind` is 'lineage' or 'survey-lineage'; the map is keyed by
 * roll number or survey id. Tiles carry only the neighbourhood slug; the
 * lineage file for that neighbourhood is fetched on demand and cached.
 */
/** main.js supplies (lngLat, bearing) -> Promise<[{year, volume, exact}]>
 *  for the flow-map popup's year-by-year table. */
let flowHistoryProvider = null;
export function setFlowHistoryProvider(fn) {
  flowHistoryProvider = typeof fn === 'function' ? fn : null;
}

let historicalLineageProvider = null;
export function setHistoricalLineageProvider(fn) {
  historicalLineageProvider = typeof fn === 'function' ? fn : null;
}

// The historical click popup, created in setupLayers; module-level so hiding
// the overlay can close it — otherwise a popup quoting an as-of parcel sat
// open over a map that no longer showed the overlay (seen live, 2026-09-14).
let histClickPopup = null;

export function setHistoricalVisible(map, on) {
  const vis = on ? 'visible' : 'none';
  for (const id of ['historical-parcels-fill', 'historical-parcels-line',
                    'historical-survey-fill', 'historical-survey-line',
                    'historical-parcels-label']) {
    if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', vis);
  }
  historicalOn = !!on;
  applyCitywideParcelsVisibility(map);
  if (!on && histClickPopup?.isOpen()) histClickPopup.remove();
}

export function setHistoricalZoningVisible(map, on) {
  const vis = on ? 'visible' : 'none';
  for (const id of ['historical-zoning-fill', 'historical-zoning-line', 'historical-zoning-label']) {
    if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', vis);
  }
}

// ---------- Zoning Changes (amber) ----------
//
// The merged amendment index (lib/zoningAmendments.js buildAmendmentIndex):
// roll → entries. Installed once by main.js; the three amber layers filter
// on its roll list, and the assessment popups read it for their by-law
// block. Null until the pill is first turned on.
let zoningAmendmentsByRoll = null;
const ZONING_CHANGE_LAYERS = ['zoning-changes-citywide-fill', 'zoning-changes-citywide-line', 'zoning-changes-results-line'];

export function setZoningAmendments(map, index) {
  zoningAmendmentsByRoll = index?.byRoll || null;
  const rolls = index?.rolls || [];
  const filter = rolls.length
    ? ['in', ['to-string', ['get', 'roll_number']], ['literal', rolls]]
    : ['==', ['get', 'roll_number'], '__none__'];
  for (const id of ZONING_CHANGE_LAYERS) if (map.getLayer(id)) map.setFilter(id, filter);
}

export function setZoningChangesVisible(map, on) {
  const vis = on ? 'visible' : 'none';
  for (const id of ZONING_CHANGE_LAYERS) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', vis);
}

/** The by-law block for a parcel popup, or '' when the roll has none (or
 *  the index has not been loaded — the pill is what loads it). */
function zoningChangesHtml(roll) {
  if (!zoningAmendmentsByRoll || roll == null || roll === '') return '';
  const entries = zoningAmendmentsByRoll.get(String(roll));
  if (!entries?.length) return '';
  const rows = amendmentLines(entries).map((l) => {
    const label = l.url
      ? `<a href="${escapeHtml(l.url)}" target="_blank" rel="noreferrer">${escapeHtml(l.label)}</a>`
      : escapeHtml(l.label);
    return `<div${l.pending ? ' class="zc-pending"' : ''}>${label}${l.detail ? ` <small style="color:#888">${escapeHtml(l.detail)}</small>` : ''}</div>`;
  });
  return `<div class="zoning-changes-block"><strong style="color:#b45309">Zoning changes</strong>${rows.join('')}`
    + `<small style="color:#888">From the City's DMIS by-law list and Public Notices; placement by address or corner — verify against the by-law.</small></div>`;
}

// Assessment page for a roll, rebuilt from the roll against the City's canonical
// cert-valid host. The dataset's own detail_url points at winnipegassessment.com,
// whose HTTPS cert is mismatched (ERR_CERT_COMMON_NAME_INVALID) — so, like the
// rest of the app (assessmentUrl in main.js), we rebuild from roll_number.
// Resolves for any roll that still exists today; a since-removed roll just won't
// be found on the site.
function rollAssessmentUrl(roll) {
  if (roll == null || roll === '') return null;
  return 'https://assessment.winnipeg.ca/AsmtPub/english/propertydetails/details.aspx'
    + `?pgLang=EN&isRealtySearch=true&RollNumber=${encodeURIComponent(roll)}`;
}
function rollDetailLink(roll, title) {
  const url = rollAssessmentUrl(roll);
  const txt = escapeHtml(String(roll));
  return url
    ? `<a href="${url}" target="_blank" rel="noreferrer" title="${escapeHtml(title)}">${txt}</a>`
    : txt;
}

const fmtSqftHist = (v) => (Number.isFinite(Number(v))
  ? Math.round(Number(v)).toLocaleString('en-US') + ' sq ft' : '—');

function sizeChangeHtml(p) {
  const band = p._sizeBand;
  if (!band || band === 'same' || band === 'unknown') return '';
  const color = band === 'major' ? '#dc2626' : band === 'minor' ? '#ea580c' : '#6b7280';
  let body;
  if (band === 'gone') {
    body = 'roll not present in current data (removed / merged away)';
  } else {
    const d = Number(p._deltaPct);
    const sign = d > 0 ? '+' : '';
    body = `${fmtSqftHist(p._histArea)} → ${fmtSqftHist(p._curArea)} `
      + `(<strong>${sign}${Number.isFinite(d) ? d.toFixed(0) : '?'}%</strong>)`;
  }
  return `<div style="margin-top:5px;border-top:1px solid #eee;padding-top:4px">`
    + `<strong style="color:${color}">Size change</strong> ${body}`
    + `<br><small style="color:#888">Could be subdivision/consolidation, re-survey, or a simplification artifact — verify against the registered plan / title.</small></div>`;
}

// Lineage block. rec is one record from the neighbourhood's lineage file (by
// roll or by survey id), fetched on click by main.js; keyField is the JSON
// field on predecessor/successor entries ('roll' or 'survey_id'); linkSucc
// links successors to the current assessment page (only meaningful for
// assessment rolls).
function lineageHtml(rec, keyField, linkSucc) {
  if (!rec) return '';
  const list = (arr, max = 6, linked = false) => {
    if (!arr?.length) return '';
    const items = arr.slice(0, max).map((x) => {
      const v = String(x[keyField] ?? '');
      return linked ? rollDetailLink(v, `Open ${v} on winnipegassessment.com`) : escapeHtml(v);
    }).join(', ');
    return items + (arr.length > max ? ` <span style="color:#888">+${arr.length - max} more</span>` : '');
  };
  const conf = rec.confidence != null ? ` · conf ${escapeHtml(String(rec.confidence))}` : '';
  const rows = [];
  if (rec.predecessors?.length) rows.push(`<strong style="color:#888">← from</strong> ${list(rec.predecessors)}`);
  if (rec.successors?.length)   rows.push(`<strong style="color:#0d9488">→ became</strong> ${list(rec.successors, 6, linkSucc)}`);
  if (!rows.length) return '';
  return `<div style="margin-top:5px;border-top:1px solid #eee;padding-top:4px">`
    + `<strong style="color:#b45309">Lineage</strong> <span style="color:#888">(${escapeHtml(rec.type || '')}${conf})</span><br>`
    + rows.join('<br>')
    + `<br><small style="color:#888">Inferred from geometry overlap — verify against the registered plan / title.</small></div>`;
}

function historicalParcelHtml(p, snap, lineageRec = null) {
  const lines = [`<strong style="color:#b45309">Historical parcel${snap ? ` (${escapeHtml(snap)})` : ''}</strong>`];
  const roll = p.roll_number;
  if (roll != null && roll !== '') {
    const url = rollAssessmentUrl(roll);
    lines.push(`<strong>Roll #</strong> ` + (url
      ? `<a href="${url}" target="_blank" rel="noreferrer" title="Open Roll ${escapeHtml(String(roll))} on the City assessment site">${escapeHtml(String(roll))}</a>`
      : escapeHtml(String(roll))));
  }
  if (p.full_address)         lines.push(escapeHtml(properCaseAddress(p.full_address)));
  if (p.neighbourhood_area)   lines.push(`<em>${escapeHtml(p.neighbourhood_area)}</em>`);
  if (p.zoning)               lines.push(`<strong>Zoning</strong> ${escapeHtml(p.zoning)}`);
  if (p.assessed_land_area)   lines.push(`<strong>Land area</strong> ${fmtSqftHist(p.assessed_land_area)}`);
  if (p.total_assessed_value) lines.push(`<strong>Assessed</strong> $${escapeHtml(Number(p.total_assessed_value).toLocaleString('en-US'))}`);
  lines.push('<small style="color:#888">Display geometry simplified — verify boundary/area against the registered plan / title.</small>');
  return `<div class="parcel-popup">${lines.join('<br>')}${sizeChangeHtml(p)}${lineageHtml(lineageRec, 'roll', true)}</div>`;
}

function historicalSurveyHtml(p, snap, lineageRec = null) {
  const lines = [`<strong style="color:#7c3aed">Historical survey lot${snap ? ` (${escapeHtml(snap)})` : ''}</strong>`];
  const legal = [
    p.lot   ? `Lot ${escapeHtml(p.lot)}`     : '',
    p.block ? `Block ${escapeHtml(p.block)}` : '',
    p.plan  ? `Plan ${escapeHtml(p.plan)}`   : '',
  ].filter(Boolean).join(', ');
  if (legal)         lines.push(`<strong>${legal}</strong>`);
  if (p.description) lines.push(escapeHtml(p.description));
  lines.push('<small style="color:#888">Display geometry simplified — verify against the registered plan of survey / title.</small>');
  return `<div class="parcel-popup">${lines.join('<br>')}${lineageHtml(lineageRec, 'survey_id', false)}</div>`;
}

// ---------- Single-result locator pin ----------

/** The result-shape layers the pin replaces, and the opacity property each
 *  carries. assess-context-fill is handled by applyAssessFillOpacity. */
const PIN_HIDDEN_LAYERS = [
  ['parcel-fill', 'fill-opacity'],
  ['parcel-line', 'line-opacity'],
  ['assess-context-line-underlay', 'line-opacity'],
  ['assess-context-line', 'line-opacity'],
];

/**
 * A Google-Maps-style map pin (red teardrop, dark red dot), drawn on a
 * canvas at 2x so it stays crisp: 32 x 44 CSS px, the tip at bottom centre.
 * Drawn in code rather than loaded from a file, so it is ready synchronously
 * inside the style load and needs no asset.
 */
function resultPinImage() {
  const W = 32, H = 44, R = 2;
  const c = document.createElement('canvas');
  c.width = W * R;
  c.height = H * R;
  const g = c.getContext('2d');
  g.scale(R, R);
  const body = new Path2D('M16 1.5C8 1.5 1.5 7.9 1.5 15.8c0 10.6 12.6 24.4 14.5 26.5 1.9-2.1 14.5-15.9 14.5-26.5C30.5 7.9 24 1.5 16 1.5z');
  g.fillStyle = '#ea4335';
  g.fill(body);
  g.lineWidth = 1.5;
  g.strokeStyle = '#a52714';
  g.stroke(body);
  g.beginPath();
  g.arc(16, 15.5, 5.5, 0, 2 * Math.PI);
  g.fillStyle = '#7a0c0c';
  g.fill();
  const img = g.getImageData(0, 0, c.width, c.height);
  return { width: c.width, height: c.height, data: new Uint8Array(img.data.buffer) };
}

// ---- Community limits for the Addenda Pack neighbourhood map ------------

// The cluster map's outline maroon (lib/clusterMap.js HIGHLIGHT).
const CLUSTER_OUTLINE_RED = '#8c1c22';
const COMMUNITY_MASK_LAYERS = ['community-mask', 'community-cluster-halo', 'community-cluster-line', 'community-limits-halo', 'community-limits-dash'];

/**
 * Grey back everything OUTSIDE `maskFeature` (default `feature`; the
 * subject's neighbourhood cluster on the neighbourhood map) and redraw
 * `feature`'s limits (the subject's City neighbourhood) as a thin dashed
 * blue line on top of every other layer, or pass null to take it all away. Used only while the
 * Addenda Pack captures its neighbourhood map — the Manitoba app's rule
 * (Jason, 2026-10-08), where it keeps municipal limits readable under the
 * highways; here it shows the named neighbourhood. Added on demand, just
 * under the number callouts and the locator pin.
 */
export function setCommunityMask(map, feature, maskFeature = null) {
  for (const id of COMMUNITY_MASK_LAYERS) if (map.getLayer(id)) map.removeLayer(id);
  for (const id of ['community-mask', 'community-limits', 'community-cluster']) if (map.getSource(id)) map.removeSource(id);
  const g = feature?.geometry;
  if (!g || (g.type !== 'Polygon' && g.type !== 'MultiPolygon')) return;
  // The world with the mask's outer rings cut out as holes.
  const mg = (maskFeature?.geometry?.type === 'Polygon' || maskFeature?.geometry?.type === 'MultiPolygon') ? maskFeature.geometry : g;
  const holes = (mg.type === 'Polygon' ? [mg.coordinates] : mg.coordinates).map((poly) => poly[0]);
  const world = [[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]];
  map.addSource('community-mask', {
    type: 'geojson',
    data: { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [world, ...holes] } },
  });
  map.addSource('community-limits', { type: 'geojson', data: { type: 'Feature', properties: {}, geometry: g } });
  // Under the number callouts and the locator pin, so the subject's marker
  // stays the top layer; above the roads, parcels and everything else.
  const before = ['parcel-num-leader-casing', 'result-pin'].find((id) => map.getLayer(id));
  // Lightened from 0.22 (Jason, 2026-10-08).
  map.addLayer({
    id: 'community-mask', type: 'fill', source: 'community-mask',
    paint: { 'fill-color': '#5b6470', 'fill-opacity': 0.12 },
  }, before);
  map.addLayer({
    id: 'community-limits-halo', type: 'line', source: 'community-limits',
    paint: { 'line-color': '#ffffff', 'line-width': 3.5, 'line-opacity': 0.8 },
  }, before);
  // The dash array counts in line widths: [4.5, 2.25] at 2 px is a 9 px
  // dash and a 4.5 px gap.
  map.addLayer({
    id: 'community-limits-dash', type: 'line', source: 'community-limits',
    paint: { 'line-color': '#1d4ed8', 'line-width': 2, 'line-dasharray': [4.5, 2.25] },
  }, before);
  // A separate mask (the cluster) gets a solid outline, the cluster map's
  // dark red over a white halo, over the neighbourhood's dashes, so it runs
  // unbroken where the two share a border (Jason, 2026-12-04).
  if (mg !== g) {
    map.addSource('community-cluster', { type: 'geojson', data: { type: 'Feature', properties: {}, geometry: mg } });
    map.addLayer({
      id: 'community-cluster-halo', type: 'line', source: 'community-cluster',
      layout: { 'line-join': 'round' },
      paint: { 'line-color': '#ffffff', 'line-width': 5.5, 'line-opacity': 0.85 },
    }, before);
    map.addLayer({
      id: 'community-cluster-line', type: 'line', source: 'community-cluster',
      layout: { 'line-join': 'round' },
      paint: { 'line-color': CLUSTER_OUTLINE_RED, 'line-width': 3 },
    }, before);
  }
}

/**
 * Show the locator pins in place of the result parcels' shapes, or pass
 * null / [] to take them away and bring the shapes back. `points` is one
 * {lng, lat} or an array of them (one pin per cluster of a multi-parcel
 * result, lib/pinClusters.js — the Manitoba app's form). The shapes are
 * faded to 0 rather than hidden, so a click on a parcel still opens it;
 * their own opacities are kept and put back as they were.
 */
/** Draw (or, with null/empty, clear) a red perimeter round the subject
 *  parcels — used by the Addenda Pack zoning map, where the Locator pin
 *  alone left a split-zoned lot's extent unclear. */
export function setSubjectPerimeter(map, feats) {
  const src = map.getSource('subject-perimeter');
  if (!src) return;
  // Re-stack just under the number callouts every time, so the badges and
  // their leaders always sit on top of the red line (Jason, 2026-12-04).
  const above = ['parcel-num-leader-casing', 'result-pin'].find((id) => map.getLayer(id));
  for (const id of ['subject-perimeter-halo', 'subject-perimeter-line']) {
    if (map.getLayer(id)) map.moveLayer(id, above);
  }
  const features = (feats || []).filter((f) => f?.geometry)
    .map((f) => ({ type: 'Feature', properties: {}, geometry: f.geometry }));
  src.setData(features.length ? { type: 'FeatureCollection', features } : emptyFc());
}

export function setResultPin(map, points) {
  const src = map.getSource('result-pin');
  if (!src) return;
  const list = (Array.isArray(points) ? points : points ? [points] : [])
    .filter((p) => Number.isFinite(p?.lng) && Number.isFinite(p?.lat));
  const on = list.length > 0;
  src.setData(on ? {
    type: 'FeatureCollection',
    features: list.map((p) => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [p.lng, p.lat] } })),
  } : emptyFc());
  if (on === !!map._resultPinOn) return;
  if (on) {
    map._resultPinSaved = PIN_HIDDEN_LAYERS
      .filter(([id]) => map.getLayer(id))
      .map(([id, prop]) => [id, prop, map.getPaintProperty(id, prop)]);
    for (const [id, prop] of map._resultPinSaved) map.setPaintProperty(id, prop, 0);
  } else {
    for (const [id, prop, v] of map._resultPinSaved || []) map.setPaintProperty(id, prop, v ?? 1);
    map._resultPinSaved = null;
  }
  // The zoning code sits on the centroid, which is where the pin's tip
  // stands, so the pin would cover it. While the pin is up, hang the code
  // just below the tip instead.
  if (map.getLayer('zoning-label')) {
    map.setLayoutProperty('zoning-label', 'text-anchor', on ? 'top' : 'center');
    map.setLayoutProperty('zoning-label', 'text-offset', on ? [0, 0.3] : [0, 0]);
  }
  map._resultPinOn = on;
  applyAssessFillOpacity(map);
}

const FINE_ZOOM_STEP = 0.5;

/**
 * Zoom + / - buttons with a configurable step, replacing MapLibre's
 * NavigationControl (whose zoom step is fixed at ±1 and not exposed as
 * an option). Reuses the stock control's class names so it inherits the
 * native +/- icon styling and sits identically in the control stack;
 * only the per-click increment differs.
 *
 * Buttons disable at the map's min / max zoom, mirroring NavigationControl,
 * so a click at the limit isn't a silent no-op.
 */
class FineZoomControl {
  constructor({ step = FINE_ZOOM_STEP } = {}) {
    this._step = step;
    this._onZoom = () => this._updateDisabled();
  }

  onAdd(map) {
    this._map = map;
    this._container = document.createElement('div');
    this._container.className = 'maplibregl-ctrl maplibregl-ctrl-group';

    this._zoomIn = this._button('maplibregl-ctrl-zoom-in', 'Zoom in', () => this._zoomBy(this._step));
    this._zoomOut = this._button('maplibregl-ctrl-zoom-out', 'Zoom out', () => this._zoomBy(-this._step));
    this._container.appendChild(this._zoomIn);
    this._container.appendChild(this._zoomOut);

    map.on('zoom', this._onZoom);
    this._updateDisabled();
    return this._container;
  }

  onRemove() {
    this._map?.off('zoom', this._onZoom);
    this._container?.remove();
    this._map = undefined;
  }

  _button(cls, label, onClick) {
    const btn = document.createElement('button');
    btn.type = 'button';
    // Stock control class name (maplibregl-ctrl-zoom-in / -zoom-out) so
    // the glyph and hover styling come from MapLibre's own stylesheet.
    btn.className = cls;
    btn.title = label;
    btn.setAttribute('aria-label', label);
    // The stock control renders its glyph via this inner span's
    // background-image; reusing the class gives us the same + / - icon.
    const icon = document.createElement('span');
    icon.className = 'maplibregl-ctrl-icon';
    icon.setAttribute('aria-hidden', 'true');
    btn.appendChild(icon);
    btn.addEventListener('click', onClick);
    return btn;
  }

  _zoomBy(delta) {
    if (!this._map) return;
    // easeTo clamps to the map's min/max zoom on its own; the short
    // duration keeps the step feeling like a button press, not a fly-to.
    this._map.easeTo({ zoom: this._map.getZoom() + delta, duration: 200 });
  }

  _updateDisabled() {
    if (!this._map) return;
    const z = this._map.getZoom();
    // A tiny epsilon so floating-point drift at the exact limit doesn't
    // leave a button enabled that can't actually move.
    this._zoomIn.disabled = z >= this._map.getMaxZoom() - 1e-6;
    this._zoomOut.disabled = z <= this._map.getMinZoom() + 1e-6;
  }
}
