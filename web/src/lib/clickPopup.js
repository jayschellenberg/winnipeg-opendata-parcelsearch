/*
 * One popup that a map layer (or a group of overlapping layers) reuses for
 * every click.
 *
 * MapLibre's own closeOnClick cannot be used for that. It adds its listener
 * when the popup opens, so it runs AFTER the layer handlers, and Evented
 * copies the listener list before it starts: clicking straight from one
 * feature to the next reopened the popup in the handler, then the old
 * listener, still in the queue for that click, closed it again.
 *
 * Here the close listener is added once, when the popup is created. Create
 * the popup BEFORE wiring its layer click handlers: every click then closes
 * it first, and a handler that has something to show opens it again.
 */
export function createClickPopup(Popup, map, options = {}) {
  const popup = new Popup({ closeButton: true, ...options, closeOnClick: false });
  map.on('click', () => { popup.remove(); });
  return popup;
}
