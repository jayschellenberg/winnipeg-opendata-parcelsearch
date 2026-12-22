/**
 * Give MapLibre a clear picture where a raster archive has no tile.
 *
 * The aerial archives hold no tiles outside the City's photo. pmtiles answers
 * those requests with { data: null }, and MapLibre 4 then leaves the tile
 * "loading" for good: the map never goes idle, so at the city limits every
 * Capture Map, pack and Compare image waited out its timeout and warned that
 * the map was still loading (found 2026-12-22). A 1 x 1 transparent PNG
 * finishes the tile and draws nothing.
 */
const CLEAR_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mNgAAIAAAUAAen63NgAAAAASUVORK5CYII=';

/** Fresh bytes each time: a buffer handed to MapLibre may be transferred. */
export function clearTile() {
  return Uint8Array.from(atob(CLEAR_PNG), (c) => c.charCodeAt(0));
}

/** Wrap a pmtiles protocol handler. Vector archives answer a missing tile
 *  with empty bytes, not null, and pass through untouched, as do errors. */
export function fillMissingTiles(handler) {
  return async (...args) => {
    const res = await handler(...args);
    return res && res.data === null ? { ...res, data: clearTile() } : res;
  };
}
