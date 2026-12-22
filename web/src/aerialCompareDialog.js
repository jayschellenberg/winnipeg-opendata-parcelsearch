/**
 * Compare Aerial Years dialog: one small map per City aerial year, all
 * showing the same ground. Panning or zooming one moves the rest, and the
 * pointer is marked at the same spot in each. Copy / Download give one image
 * for a report. Opened from the sidebar; main.js hands in the site.
 *
 * The maps and the image drawing are in aerialPanel.js, shared with Swipe
 * Two Years (aerialSwipeDialog.js).
 *
 * The maps exist only while the dialog is open: each is a WebGL context and
 * browsers allow about 16 per page (nine panels plus the main map fit).
 */
import { ORTHO_YEARS } from './map.js';
import {
  createAerialMap, setOutlineVisible, siteCamera, blankImage, drawMapInto, drawYear,
  drawScale, drawNorth, drawCredit, wireImageButtons,
} from './aerialPanel.js';
import { localDateStamp } from './lib/mapFurniture.js';
import {
  MIN_YEARS, COMPARE_YEARS_KEY, spreadYears, parseSavedYears, toggleYear, gridShape,
  imageLayout, fitBox, creditLine, compareFileName,
} from './lib/aerialCompare.js';

const $ = (id) => document.getElementById(id);
const isNarrow = () => window.innerWidth < 640;

let deps = null;
let image = null;           // the Copy / Download buttons
let years = [];
let site = null;            // { feats, bounds, label } or null
let camera = null;          // { center, zoom } shared by every panel
const panels = new Map();   // year -> { el, map, dot }
let syncing = false;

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
  image = wireImageButtons({
    prefix: 'aerial-compare',
    compose: composeImage,
    fileName: (ext) => compareFileName(deps.fileStem(), years, localDateStamp(), ext),
    saveBlob: deps.saveBlob,
    onBusy: (on) => {
      $('aerial-compare-grid').classList.toggle('is-busy', on);
      $('aerial-compare-site').disabled = on || !site;
      $('aerial-compare-outline').disabled = on || !site;
      $('aerial-compare-view').disabled = on;
      renderChips();
    },
  });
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
  image.setStatus('');
  $('aerial-compare-modal').showModal();
  renderChips();
  syncPanels();
  if (site) frameSite();
}

function teardown() {
  image.abandon();
  for (const p of panels.values()) p.map.remove();
  panels.clear();
  $('aerial-compare-grid').replaceChildren();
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
    b.disabled = image.isBusy() || (on && atMin);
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
  const map = createAerialMap(year, container, {
    camera, feats: site?.feats, outlined: $('aerial-compare-outline').checked,
  });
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

function applyOutline() {
  for (const { map } of panels.values()) setOutlineVisible(map, $('aerial-compare-outline').checked);
}

function moveAll(cam) {
  camera = cam;
  syncing = true;
  try { for (const p of panels.values()) p.map.jumpTo(cam); } finally { syncing = false; }
}

function frameSite() {
  const first = panels.values().next().value?.map;
  const cam = first && site?.bounds ? siteCamera(first, site.bounds) : null;
  if (cam) moveAll(cam);
}

/** Every panel drawn sharp onto one canvas, with years, scale and credit. */
async function composeImage() {
  const img = imageLayout(years.length);
  const { canvas, ctx } = blankImage(img);
  const drawn = await Promise.all(years.map((y, i) => {
    const { map } = panels.get(y);
    return drawMapInto(ctx, map, img.panels[i], { isAlive: () => panels.get(y)?.map === map });
  }));
  years.forEach((y, i) => drawYear(ctx, y, img.panels[i].x + 10, img.panels[i].y + 10));
  // One scale bar and one arrow: every panel shares them.
  const r0 = img.panels[0];
  drawScale(ctx, r0, drawn[0].metersPerPx, 0.35);
  drawNorth(ctx, r0.x + r0.w - 44, r0.y + 44);
  drawCredit(ctx, creditLine(years, !!site && $('aerial-compare-outline').checked), img);
  return { canvas, late: drawn.some((d) => d.late) };
}
