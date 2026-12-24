/*
 * The popups map layers reuse for every click.
 *
 * MapLibre's own closeOnClick cannot be used for that. It adds its listener
 * when the popup opens, so it runs AFTER the layer handlers, and Evented
 * copies the listener list before it starts: clicking straight from one
 * feature to the next reopened the popup in the handler, then the old
 * listener, still in the queue for that click, closed it again.
 *
 * Here one close listener per map is added with the first popup. Create that
 * popup BEFORE wiring any layer click handler: every click then closes what
 * is open first, and a handler that has something to show opens its popup.
 *
 * One popup per click (2026-12-24). Layers with separate popups can sit
 * under the same click (a parcel inside a neighbourhood), and each handler
 * opens its own. `rank` picks the one that stays: the higher rank, or the
 * later handler when they are equal.
 *
 * Started as a copy of the Manitoba app's file; the ranks are Winnipeg's.
 */
export const POPUP_RANK = {
  area: 1,      // backdrops: neighbourhoods, plans, zoning, MLS areas, flood
  parcel: 2,    // the lot under the click, today's or historical
  feature: 3,   // a point, line or outline drawn over the parcels
};

const popupsByMap = new WeakMap();

export function createClickPopup(Popup, map, { rank = POPUP_RANK.feature, ...options } = {}) {
  let popups = popupsByMap.get(map);
  if (!popups) {
    popups = new Map();   // popup -> rank
    popupsByMap.set(map, popups);
    map.on('click', () => { for (const p of popups.keys()) p.remove(); });
  }
  const popup = new Popup({ closeButton: true, ...options, closeOnClick: false });
  const addTo = popup.addTo;
  popup.addTo = function addRanked(target) {
    const others = [...popups].filter(([p]) => p !== popup && p.isOpen());
    if (others.some(([, r]) => r > rank)) return popup.remove();
    for (const [p] of others) p.remove();
    return addTo.call(popup, target);
  };
  popups.set(popup, rank);
  return popup;
}
