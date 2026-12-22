/**
 * Compare Aerial Years dialog: one small map per City aerial year, all
 * showing the same ground. Panning or zooming one moves the rest, and the
 * pointer is marked at the same spot in each. Copy / Download give one image
 * for a report. Opened from the sidebar; main.js hands in the site.
 *
 * A panel holds ONLY its own year's photo. The main map shows Esri imagery
 * past the edge of the City's photo; here that would put present-day imagery
 * under an old year's label, so ground a year did not cover stays grey.
 *
 * The maps exist only while the dialog is open: each is a WebGL context and
 * browsers allow about 16 per page (nine panels plus the main map fit).
 */
import maplibregl from 'maplibre-gl';
import { ORTHO_YEARS, orthoSource } from './map.js';
import { waitForMapIdle, MapRenderTimeoutError } from './lib/snapshotCapture.js';
import { haversineMeters, drawScaleBar, drawNorthArrow, localDateStamp } from './lib/mapFurniture.js';
import {
  MIN_YEARS, COMPARE_YEARS_KEY, spreadYears, parseSavedYears, toggleYear, gridShape,
  imageLayout, fitBox, creditLine, compareFileName,
} from './lib/aerialCompare.js';

const NO_PHOTO_GREY = '#cbd2da';
const OUTLINE_RED = '#e11d2e';
const FONT = '-apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
const IDLE_TIMEOUT_MS = 15000;

const $ = (id) => document.getElementById(id);
const isNarrow = () => window.innerWidth < 640;

let deps = null;
let years = [];
let site = null;            // { feats, bounds, label } or null
let camera = null;          // { center, zoom } shared by every panel
const panels = new Map();   // year -> { el, map, dot }
let syncing = false;
let busy = false;
let abandonImage = null;   // rejects the image being made when the dialog closes

/**
 * @param {{ getSite: () => object|null, getView: () => {center, zoom},
 *           fileStem: () => string, saveBlob: (blob: Blob, name: string) => void }} options
 */
export function wireAerialCompare(options) {
  deps = options;
  const modal = $('aerial-compare-modal');
  const btn = $('aerial-compare-btn');
  if (!modal || !btn) return;
  btn.addEventListener('click', open);
  modal.addEventListener('close', teardown);
  for (const el of modal.querySelectorAll('[data-close]')) el.addEventListener('click', () => modal.close());
  modal.addEventListener('click', (e) => { if (e.target === modal) modal.close(); });
  $('aerial-compare-site').addEventListener('click', () => { frameSite(); });
  $('aerial-compare-view').addEventListener('click', () => { moveAll(deps.getView()); });
  $('aerial-compare-outline').addEventListener('change', applyOutline);
  $('aerial-compare-copy').addEventListener('click', copyImage);
  $('aerial-compare-png').addEventListener('click', () => download('png'));
  $('aerial-compare-jpg').addEventListener('click', () => download('jpg'));
  window.addEventListener('resize', () => { if (modal.open) layoutGrid(); });
}

function open() {
  let saved = null;
  try { saved = parseSavedYears(localStorage.getItem(COMPARE_YEARS_KEY), ORTHO_YEARS); } catch { /* private mode */ }
  years = saved || spreadYears(ORTHO_YEARS, isNarrow() ? 2 : 6);
  site = deps.getSite();
  camera = deps.getView();
  $('aerial-compare-label').textContent = site?.label
    || 'Current map view. Search for a property (or click a result row) to outline it.';
  $('aerial-compare-site').disabled = !site;
  $('aerial-compare-outline').disabled = !site;
  setStatus('');
  $('aerial-compare-modal').showModal();
  renderChips();
  syncPanels();
  if (site) frameSite();
}

function teardown() {
  abandonImage?.();
  for (const p of panels.values()) p.map.remove();
  panels.clear();
  $('aerial-compare-grid').replaceChildren();
}

function setStatus(text, isError = false) {
  const el = $('aerial-compare-status');
  el.textContent = text;
  el.classList.toggle('is-error', isError);
}

function renderChips() {
  const atMin = years.length <= MIN_YEARS;
  $('aerial-compare-years').replaceChildren(...[...ORTHO_YEARS].sort((a, b) => a - b).map((y) => {
    const on = years.includes(y);
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'aerial-compare-chip';
    b.textContent = y;
    b.setAttribute('aria-pressed', String(on));
    b.disabled = busy || (on && atMin);
    if (on && atMin) b.title = 'At least two years are needed to compare.';
    b.addEventListener('click', () => {
      years = toggleYear(years, y);
      try { localStorage.setItem(COMPARE_YEARS_KEY, JSON.stringify(years)); } catch { /* private mode */ }
      renderChips();
      syncPanels();
      [...$('aerial-compare-years').children].find((c) => c.textContent === String(y))?.focus();
    });
    return b;
  }));
}

/** Size the grid so each panel has the saved image's shape. */
function layoutGrid() {
  const grid = $('aerial-compare-grid');
  const { cols, rows } = gridShape(years.length, isNarrow());
  grid.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
  grid.style.gridTemplateRows = `repeat(${rows}, minmax(0, 1fr))`;
  const stage = grid.parentElement;
  if (isNarrow()) {
    grid.style.width = '100%';
    grid.style.height = `${stage.clientHeight}px`;
  } else {
    const img = imageLayout(years.length);
    const box = fitBox(stage.clientWidth, stage.clientHeight, img.width / img.gridH);
    grid.style.width = `${box.width}px`;
    grid.style.height = `${box.height}px`;
  }
  for (const p of panels.values()) p.map.resize();
}

/** Bring the panels into line with `years`, keeping the ones already up. */
function syncPanels() {
  const grid = $('aerial-compare-grid');
  for (const [y, p] of panels) {
    if (years.includes(y)) continue;
    p.map.remove();
    p.el.remove();
    panels.delete(y);
  }
  const fresh = [];
  years.forEach((y, i) => {
    let el = panels.get(y)?.el;
    if (!el) {
      el = document.createElement('div');
      el.className = 'aerial-compare-panel';
      el.setAttribute('role', 'group');
      el.setAttribute('aria-label', `Aerial ${y}`);
      const canvasHost = document.createElement('div');
      canvasHost.className = 'aerial-compare-map';
      const badge = document.createElement('span');
      badge.className = 'aerial-compare-badge';
      badge.textContent = y;
      const dot = document.createElement('span');
      dot.className = 'aerial-compare-dot';
      dot.hidden = true;
      el.append(canvasHost, badge, dot);
      fresh.push({ y, el, canvasHost, dot });
    }
    if (grid.children[i] !== el) grid.insertBefore(el, grid.children[i] || null);
  });
  layoutGrid();
  // Only now do the new panels have a size for their maps to take.
  for (const { y, el, canvasHost, dot } of fresh) panels.set(y, { el, dot, map: makeMap(y, canvasHost) });
}

function makeMap(year, container) {
  const outlined = $('aerial-compare-outline').checked;
  const visibility = outlined ? 'visible' : 'none';
  const map = new maplibregl.Map({
    container,
    style: {
      version: 8,
      sources: {
        ortho: orthoSource(year),
        site: { type: 'geojson', data: siteOutline() },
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
    attributionControl: false,   // one credit line under the grid instead
    dragRotate: false,
    pitchWithRotate: false,
    touchPitch: false,
    preserveDrawingBuffer: true, // read back for the saved image
  });
  map.touchZoomRotate.disableRotation();
  map.keyboard.disableRotation();
  map.on('error', (e) => console.warn(`[compare ${year}]`, e?.error?.message || e));
  map.on('move', () => {
    if (syncing) return;
    camera = { center: map.getCenter(), zoom: map.getZoom() };
    syncing = true;
    try {
      for (const p of panels.values()) if (p.map !== map) p.map.jumpTo(camera);
    } finally { syncing = false; }
  });
  // Every panel is the same size on the same ground, so the same pixel is
  // the same place.
  map.on('mousemove', (e) => {
    for (const p of panels.values()) {
      p.dot.hidden = p.map === map;
      p.dot.style.transform = `translate(${e.point.x}px, ${e.point.y}px)`;
    }
  });
  map.on('mouseout', () => { for (const p of panels.values()) p.dot.hidden = true; });
  return map;
}

function siteOutline() {
  return {
    type: 'FeatureCollection',
    features: (site?.feats || []).map((f) => ({ type: 'Feature', properties: {}, geometry: f.geometry })),
  };
}

function applyOutline() {
  const visibility = $('aerial-compare-outline').checked ? 'visible' : 'none';
  for (const { map } of panels.values()) {
    const set = () => { for (const id of ['site-halo', 'site-line']) map.setLayoutProperty(id, 'visibility', visibility); };
    if (map.getLayer('site-line')) set(); else map.once('load', set);
  }
}

function moveAll(cam) {
  camera = cam;
  syncing = true;
  try { for (const p of panels.values()) p.map.jumpTo(cam); } finally { syncing = false; }
}

/** Frame the site with some of its surroundings. */
function frameSite() {
  const first = panels.values().next().value?.map;
  if (!first || !site?.bounds) return;
  const c = first.getContainer();
  const [x0, y0, x1, y1] = site.bounds;
  const cam = first.cameraForBounds([[x0, y0], [x1, y1]], {
    padding: Math.round(Math.min(c.clientWidth, c.clientHeight) * 0.2), maxZoom: 18.5,
  });
  if (cam) moveAll({ center: cam.center, zoom: cam.zoom });
}

// ---------- the saved image ----------

/** Every panel drawn sharp onto one canvas, with years, scale and credit. */
async function composeImage() {
  const img = imageLayout(years.length);
  const out = document.createElement('canvas');
  out.width = img.width;
  out.height = img.height;
  const ctx = out.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.imageSmoothingQuality = 'high';
  let late = false;
  let metersPerPx = NaN;
  await Promise.all(years.map(async (y, i) => {
    const { map } = panels.get(y);
    const r = img.panels[i];
    const canvas = map.getCanvas();
    const prev = map.getPixelRatio();
    // The panel's centre, cropped to the image panel's shape.
    const cropW = Math.min(canvas.clientWidth, canvas.clientHeight * r.w / r.h);
    try {
      map.setPixelRatio(Math.max(prev, r.w / cropW));
      try {
        await waitForMapIdle(map, IDLE_TIMEOUT_MS);
      } catch (err) {
        if (!(err instanceof MapRenderTimeoutError)) throw err;
        late = true;
      }
      const k = canvas.width / canvas.clientWidth;
      const sw = cropW * k;
      const sh = sw * r.h / r.w;
      ctx.drawImage(canvas, (canvas.width - sw) / 2, (canvas.height - sh) / 2, sw, sh, r.x, r.y, r.w, r.h);
      if (i === 0) {
        const c = map.project(map.getCenter());
        const a = map.unproject([c.x - 50, c.y]);
        const b = map.unproject([c.x + 50, c.y]);
        metersPerPx = (haversineMeters([a.lng, a.lat], [b.lng, b.lat]) / 100) * (cropW / r.w);
      }
    } finally {
      // Closed part-way: the map is gone and has nothing to put back.
      if (panels.get(y)?.map === map) map.setPixelRatio(prev);
    }
  }));

  ctx.textBaseline = 'middle';
  years.forEach((y, i) => {
    const r = img.panels[i];
    ctx.font = `700 30px ${FONT}`;
    const w = ctx.measureText(String(y)).width + 28;
    ctx.fillStyle = 'rgba(17, 24, 39, 0.88)';
    ctx.fillRect(r.x + 10, r.y + 10, w, 44);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(String(y), r.x + 24, r.y + 33);
  });
  // One scale bar and one arrow: every panel shares them.
  const r0 = img.panels[0];
  drawScaleBar(ctx, { x: r0.x + 10, y: r0.y + r0.h - 10, metersPerPx, maxWidthPx: r0.w * 0.35, font: 18 });
  drawNorthArrow(ctx, { cx: r0.x + r0.w - 44, cy: r0.y + 44, size: 68, bearing: 0 });
  const credit = creditLine(years, outlineShown());
  let size = 24;
  do { ctx.font = `${size}px ${FONT}`; size -= 1; } while (ctx.measureText(credit).width > out.width - 20 && size > 12);
  ctx.fillStyle = '#334155';
  ctx.fillText(credit, 4, img.height - img.footerH / 2 + 2);
  return { canvas: out, late };
}

function outlineShown() {
  return !!site && $('aerial-compare-outline').checked;
}

/** Build the image with the controls held still; resolves to a Blob. */
async function imageBlob(mime, quality) {
  if (busy) throw new Error('An image is already being made.');
  busy = true;
  setBusyUi(true);
  setStatus('Making the image…');
  const closed = new Promise((_, reject) => { abandonImage = () => reject(new Error('closed')); });
  try {
    const { canvas, late } = await Promise.race([composeImage(), closed]);
    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('The image could not be encoded.'))), mime, quality);
    });
    setStatus(late ? 'A photo was still loading. Check the image, and make it again if a panel looks incomplete.' : '', late);
    return { blob, late };
  } catch (err) {
    setStatus(`The image could not be made: ${err?.message || err}`, true);
    throw err;
  } finally {
    abandonImage = null;
    busy = false;
    setBusyUi(false);
  }
}

function setBusyUi(on) {
  $('aerial-compare-grid').classList.toggle('is-busy', on);
  for (const id of ['copy', 'png', 'jpg']) $(`aerial-compare-${id}`).disabled = on;
  $('aerial-compare-site').disabled = on || !site;
  $('aerial-compare-outline').disabled = on || !site;
  $('aerial-compare-view').disabled = on;
  renderChips();
}

async function copyImage() {
  if (busy) return;
  let late = false;
  const made = imageBlob('image/png').then((r) => { late = r.late; return r.blob; });
  try {
    // The promise goes straight into ClipboardItem, so the write is
    // registered inside the click's user activation.
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': made })]);
    if (!late) setStatus('Image copied.');
  } catch (err) {
    console.warn('compare copy failed', err);
    const failed = await made.then(() => false, () => true);
    if (!failed) setStatus('The browser blocked the copy. Use Download instead.', true);
  }
}

async function download(ext) {
  if (busy) return;
  const name = compareFileName(deps.fileStem(), years, localDateStamp(), ext);
  try {
    const { blob } = await (ext === 'jpg' ? imageBlob('image/jpeg', 0.9) : imageBlob('image/png'));
    deps.saveBlob(blob, name);
  } catch (err) { console.warn('compare download failed', err); }
}
