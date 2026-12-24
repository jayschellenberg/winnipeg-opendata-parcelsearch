/**
 * Flood overlays on the map (ported from the Manitoba app, 2026-12-02).
 *
 * lib/flood.js is the Manitoba module, copied unchanged: the zones, their
 * colours and the five toggle groups. This file is the Winnipeg map side:
 * the sources and layers, the click popup, and the fetch of the built
 * files in public/data/flood/ (copied from the Manitoba app, which builds
 * them from the MBFloodMapping project; they already cover Winnipeg).
 *
 * Screening layers only: simplified for display, not a flood determination.
 */
import maplibregl from 'maplibre-gl';
import { FLOOD_GROUPS, floodColorStops, floodZone } from './flood.js';
import { createClickPopup, POPUP_RANK } from './clickPopup.js';

const GROUP_BY_KEY = new Map(FLOOD_GROUPS.map((g) => [g.key, g]));
const emptyFc = () => ({ type: 'FeatureCollection', features: [] });
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Popup text for one flood polygon. '' when the code is not a known zone. */
export function floodHtml(p) {
  const zone = floodZone(p?.code);
  if (!zone) return '';
  const reach = String(p?.Name ?? '').trim();
  const lines = [
    `<strong>${esc(zone.label)}</strong>`,
    reach ? esc(reach) : '',
    `<em>${esc(zone.kind)} — ${esc(zone.authority)}</em>`,
    '<span style="color:#666">Screening layer, simplified for display. Not a survey or flood determination.</span>',
  ];
  return `<div style="max-width:260px;line-height:1.45;font-size:12px">${lines.filter(Boolean).join('<br>')}</div>`;
}

/** Add the five (hidden) flood groups beneath `beforeId`. */
export function addFloodLayers(map, { beforeId } = {}) {
  const before = beforeId && map.getLayer(beforeId) ? beforeId : undefined;
  const popup = createClickPopup(maplibregl.Popup, map, { rank: POPUP_RANK.area });
  for (const group of FLOOD_GROUPS) {
    if (map.getSource(group.source)) continue;
    map.addSource(group.source, { type: 'geojson', data: emptyFc() });
    map.addLayer({
      id: group.fill,
      type: 'fill',
      source: group.source,
      layout: { visibility: 'none' },
      paint: {
        'fill-color': ['match', ['get', 'code'], ...floodColorStops(), '#999999'],
        'fill-opacity': group.opacity,
      },
    }, before);
    map.addLayer({
      id: group.line,
      type: 'line',
      source: group.source,
      layout: { visibility: 'none', 'line-join': 'round' },
      paint: {
        'line-color': ['match', ['get', 'code'], ...floodColorStops(), '#999999'],
        'line-width': ['interpolate', ['linear'], ['zoom'], 5, 0.9, 9, 1.6, 13, 2.4],
        'line-opacity': 0.85,
      },
    }, before);
    // Where extents overlap the click returns the layer on top, so the
    // popup names that layer rather than the parcel's whole flood picture.
    map.on('click', group.fill, (e) => {
      if (map.getLayoutProperty(group.fill, 'visibility') !== 'visible') return;
      const html = floodHtml(e.features?.[0]?.properties);
      if (html) popup.setLngLat(e.lngLat).setHTML(html).addTo(map);
    });
  }
}

export function setFloodData(map, key, fc) {
  const group = GROUP_BY_KEY.get(key);
  map.getSource(group?.source)?.setData(fc);
}

export function setFloodVisible(map, key, visible) {
  const group = GROUP_BY_KEY.get(key);
  if (!group) return;
  for (const id of [group.fill, group.line]) {
    if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', visible ? 'visible' : 'none');
  }
}

/** The built file for one group. Rejects on a missing or empty file. */
export async function fetchFloodOverlay(key, fetchImpl = fetch) {
  const group = GROUP_BY_KEY.get(key);
  if (!group) throw new Error(`unknown flood group ${key}`);
  const res = await fetchImpl(`/data/flood/${group.file}`);
  if (!res.ok) throw new Error(`flood overlay ${group.file}: HTTP ${res.status}`);
  const fc = await res.json();
  if (!Array.isArray(fc?.features) || fc.features.length === 0) throw new Error(`flood overlay ${group.file} is empty`);
  return fc;
}

/** Legend rows for the groups that are switched on: [{color, text}]. */
export function floodLegendRows(activeKeys) {
  const on = new Set(activeKeys || []);
  return FLOOD_GROUPS.filter((g) => on.has(g.key))
    .flatMap((g) => g.zones)
    .map((z) => ({ color: z.color, text: `${z.short} — ${z.kind.toLowerCase()}` }));
}
