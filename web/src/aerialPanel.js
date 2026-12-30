/**
 * The parts Compare Aerial Years (aerialCompareDialog.js) and Swipe Two Years
 * (aerialSwipeDialog.js) share: a small map of one aerial year with the site
 * outlined, and the making of one report image from several of them.
 *
 * A panel holds ONLY its own year's photo. The main map shows Esri imagery
 * past the edge of the City's photo; here that would put present-day imagery
 * under an old year's label, so ground a year did not cover stays grey.
 */
import maplibregl from 'maplibre-gl';
import { orthoSource } from './map.js';
import { waitForMapIdle, MapRenderTimeoutError } from './lib/snapshotCapture.js';
import { haversineMeters, drawScaleBar, drawNorthArrow } from './lib/mapFurniture.js';

const NO_PHOTO_GREY = '#cbd2da';
const OUTLINE_RED = '#e11d2e';
const FONT = '-apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
const IDLE_TIMEOUT_MS = 15000;
const OUTLINE_LAYERS = ['site-halo', 'site-line'];

const $ = (id) => document.getElementById(id);

/** One year's photo with the site's outline. `camera` is { center, zoom }. */
export function createAerialMap(year, container, { camera, feats = [], outlined = true }) {
  const visibility = outlined ? 'visible' : 'none';
  const map = new maplibregl.Map({
    container,
    style: {
      version: 8,
      sources: {
        ortho: orthoSource(year),
        site: {
          type: 'geojson',
          data: {
            type: 'FeatureCollection',
            features: feats.map((f) => ({ type: 'Feature', properties: {}, geometry: f.geometry })),
          },
        },
      },
      layers: [
        { id: 'no-photo', type: 'background', paint: { 'background-color': NO_PHOTO_GREY } },
        { id: 'ortho', type: 'raster', source: 'ortho', paint: { 'raster-fade-duration': 0 } },
        {
          id: 'site-halo', type: 'line', source: 'site', layout: { 'line-join': 'round', visibility },
          paint: { 'line-color': '#ffffff', 'line-width': 5, 'line-opacity': 0.8 },
        },
        {
          id: 'site-line', type: 'line', source: 'site', layout: { 'line-join': 'round', visibility },
          paint: { 'line-color': OUTLINE_RED, 'line-width': 2.5 },
        },
      ],
    },
    center: camera.center,
    zoom: camera.zoom,
    minZoom: 11,        // the photos start here (z12 tiles at 256 px)
    maxZoom: 21,
    attributionControl: false,   // the dialog carries one credit line instead
    dragRotate: false,
    pitchWithRotate: false,
    touchPitch: false,
    canvasContextAttributes: { preserveDrawingBuffer: true }, // read back for the saved image
  });
  map.touchZoomRotate.disableRotation();
  map.keyboard.disableRotation();
  map.on('error', (e) => console.warn(`[aerial ${year}]`, e?.error?.message || e));
  return map;
}

export function setOutlineVisible(map, on) {
  const set = () => {
    for (const id of OUTLINE_LAYERS) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
  };
  if (map.getLayer('site-line')) set(); else map.once('load', set);
}

/** The camera that frames `bounds` with some of its surroundings. */
export function siteCamera(map, bounds) {
  const c = map.getContainer();
  const [x0, y0, x1, y1] = bounds;
  const cam = map.cameraForBounds([[x0, y0], [x1, y1]], {
    padding: Math.round(Math.min(c.clientWidth, c.clientHeight) * 0.2), maxZoom: 18.5,
  });
  return cam ? { center: cam.center, zoom: cam.zoom } : null;
}

// ---------- the saved image ----------

/** A white canvas of the image's size. */
export function blankImage({ width, height }) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingQuality = 'high';
  return { canvas, ctx };
}

/**
 * Draw a map sharp into the rectangle `r` of an image: its centre, cropped to
 * the rectangle's shape. `isAlive` says whether the map is still on screen
 * (the dialog may close part-way); `clipX` draws only from that x rightwards.
 * Resolves { late, metersPerPx, cropW }.
 */
export async function drawMapInto(ctx, map, r, { isAlive, clipX = null }) {
  const canvas = map.getCanvas();
  const prev = map.getPixelRatio();
  const cropW = Math.min(canvas.clientWidth, canvas.clientHeight * r.w / r.h);
  let late = false;
  try {
    map.setPixelRatio(Math.max(prev, r.w / cropW));
    try {
      await waitForMapIdle(map, IDLE_TIMEOUT_MS);
    } catch (err) {
      if (!(err instanceof MapRenderTimeoutError)) throw err;
      late = true;
    }
    const sw = cropW * (canvas.width / canvas.clientWidth);
    const sh = sw * r.h / r.w;
    ctx.save();
    if (clipX != null) {
      ctx.beginPath();
      ctx.rect(clipX, r.y, r.x + r.w - clipX, r.h);
      ctx.clip();
    }
    ctx.drawImage(canvas, (canvas.width - sw) / 2, (canvas.height - sh) / 2, sw, sh, r.x, r.y, r.w, r.h);
    ctx.restore();
    const c = map.project(map.getCenter());
    const a = map.unproject([c.x - 50, c.y]);
    const b = map.unproject([c.x + 50, c.y]);
    const metersPerPx = (haversineMeters([a.lng, a.lat], [b.lng, b.lat]) / 100) * (cropW / r.w);
    return { late, metersPerPx, cropW };
  } finally {
    // Closed part-way: the map is gone and has nothing to put back.
    if (isAlive()) map.setPixelRatio(prev);
  }
}

/** The year in a dark box; `right` hangs it from x leftwards. */
export function drawYear(ctx, year, x, y, { right = false } = {}) {
  ctx.textBaseline = 'middle';
  ctx.font = `700 30px ${FONT}`;
  const w = ctx.measureText(String(year)).width + 28;
  const x0 = right ? x - w : x;
  ctx.fillStyle = 'rgba(17, 24, 39, 0.88)';
  ctx.fillRect(x0, y, w, 44);
  ctx.fillStyle = '#ffffff';
  ctx.fillText(String(year), x0 + 14, y + 23);
}

export function drawScale(ctx, r, metersPerPx, share) {
  drawScaleBar(ctx, { x: r.x + 10, y: r.y + r.h - 10, metersPerPx, maxWidthPx: r.w * share, font: 18 });
}

export function drawNorth(ctx, cx, cy) {
  drawNorthArrow(ctx, { cx, cy, size: 68, bearing: 0 });
}

/** The credit strip along the bottom, shrunk to fit one line. */
export function drawCredit(ctx, text, { width, height, footerH }) {
  let size = 24;
  do { ctx.font = `${size}px ${FONT}`; size -= 1; } while (ctx.measureText(text).width > width - 20 && size > 12);
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#334155';
  ctx.fillText(text, 4, height - footerH / 2 + 2);
}

/**
 * The Copy image / Download PNG / Download JPG buttons and status line of a
 * dialog whose ids start with `prefix`. `compose` resolves { canvas, late };
 * `onBusy` holds the dialog's other controls still meanwhile. Returns
 * { isBusy, abandon, setStatus }; call abandon() when the dialog closes.
 */
export function wireImageButtons({ prefix, compose, fileName, saveBlob, onBusy }) {
  let busy = false;
  let reject = null;

  function setStatus(text, isError = false) {
    const el = $(`${prefix}-status`);
    el.textContent = text;
    el.classList.toggle('is-error', isError);
  }

  function setBusy(on) {
    busy = on;
    for (const id of ['copy', 'png', 'jpg']) $(`${prefix}-${id}`).disabled = on;
    onBusy(on);
  }

  async function imageBlob(mime, quality) {
    const closed = new Promise((_, rej) => { reject = () => rej(new Error('closed')); });
    setBusy(true);
    setStatus('Making the image…');
    try {
      const { canvas, late } = await Promise.race([compose(), closed]);
      const blob = await new Promise((resolve, rej) => {
        canvas.toBlob((b) => (b ? resolve(b) : rej(new Error('The image could not be encoded.'))), mime, quality);
      });
      setStatus(late ? 'A photo was still loading. Check the image, and make it again if part of it looks incomplete.' : '', late);
      return { blob, late };
    } catch (err) {
      setStatus(`The image could not be made: ${err?.message || err}`, true);
      throw err;
    } finally {
      reject = null;
      setBusy(false);
    }
  }

  $(`${prefix}-copy`).addEventListener('click', async () => {
    if (busy) return;
    let late = false;
    const made = imageBlob('image/png').then((r) => { late = r.late; return r.blob; });
    try {
      // The promise goes straight into ClipboardItem, so the write is
      // registered inside the click's user activation.
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': made })]);
      if (!late) setStatus('Image copied.');
    } catch (err) {
      console.warn('aerial image copy failed', err);
      const failed = await made.then(() => false, () => true);
      if (!failed) setStatus('The browser blocked the copy. Use Download instead.', true);
    }
  });
  for (const ext of ['png', 'jpg']) {
    $(`${prefix}-${ext}`).addEventListener('click', async () => {
      if (busy) return;
      const name = fileName(ext);
      try {
        const { blob } = await (ext === 'jpg' ? imageBlob('image/jpeg', 0.9) : imageBlob('image/png'));
        saveBlob(blob, name);
      } catch (err) { console.warn('aerial image download failed', err); }
    });
  }
  return { isBusy: () => busy, abandon: () => reject?.(), setStatus };
}
