/**
 * Swipe Two Years dialog (2026-12-22): two City aerial years laid over each
 * other with a divider to drag, the left year on its left and the right year
 * on its right. The companion to Compare Aerial Years, for a close look at
 * one change. The two maps exist only while the dialog is open.
 *
 * The right-hand map sits on top, clipped at the divider. A clipped-away
 * part takes no clicks, so whichever photo is under the pointer pans, and
 * the other follows.
 */
import { ORTHO_YEARS } from './map.js';
import {
  createAerialMap, setOutlineVisible, siteCamera, blankImage, drawMapInto, drawYear,
  drawScale, drawNorth, drawCredit, wireImageButtons,
} from './aerialPanel.js';
import { localDateStamp } from './lib/mapFurniture.js';
import {
  SWIPE_YEARS_KEY, parseSwipeYears, pickSwipeYear, clampSplit, splitInImage,
  swipeImageLayout, fitBox, creditLine, compareFileName,
} from './lib/aerialCompare.js';

const $ = (id) => document.getElementById(id);
const SIDES = ['left', 'right'];

let deps = null;
let image = null;
let years = null;           // { left, right }
let site = null;
let camera = null;
let split = 0.5;            // the divider, as a share of the width
const maps = {};            // left / right
let syncing = false;

/** Same options as wireAerialCompare. */
export function wireAerialSwipe(options) {
  deps = options;
  const modal = $('aerial-swipe-modal');
  const btn = $('aerial-swipe-btn');
  if (!modal || !btn) return;
  btn.addEventListener('click', open);
  modal.addEventListener('close', teardown);
  for (const el of modal.querySelectorAll('[data-close]')) el.addEventListener('click', () => modal.close());
  modal.addEventListener('click', (e) => { if (e.target === modal) modal.close(); });
  for (const side of SIDES) {
    $(`aerial-swipe-${side}`).addEventListener('change', (e) => chooseYear(side, Number(e.target.value)));
  }
  $('aerial-swipe-site').addEventListener('click', frameSite);
  $('aerial-swipe-view').addEventListener('click', () => moveBoth(deps.getView()));
  $('aerial-swipe-outline').addEventListener('change', (e) => {
    for (const side of SIDES) setOutlineVisible(maps[side], e.target.checked);
  });
  wireDivider($('aerial-swipe-divider'));
  image = wireImageButtons({
    prefix: 'aerial-swipe',
    compose: composeImage,
    fileName: (ext) => compareFileName(deps.fileStem(), [years.left, years.right].sort((a, b) => a - b), localDateStamp(), ext, 'swipe'),
    saveBlob: deps.saveBlob,
    onBusy: (on) => {
      $('aerial-swipe-frame').classList.toggle('is-busy', on);
      for (const side of SIDES) $(`aerial-swipe-${side}`).disabled = on;
      $('aerial-swipe-view').disabled = on;
      $('aerial-swipe-site').disabled = on || !site;
      $('aerial-swipe-outline').disabled = on || !site;
    },
  });
  window.addEventListener('resize', () => { if (modal.open) layoutFrame(); });
}

function open() {
  let saved = null;
  try { saved = localStorage.getItem(SWIPE_YEARS_KEY); } catch { /* private mode */ }
  years = parseSwipeYears(saved, ORTHO_YEARS);
  site = deps.getSite();
  camera = deps.getView();
  $('aerial-swipe-label').textContent = site?.label
    || 'Current map view. Search for a property (or click a result row) to outline it.';
  $('aerial-swipe-site').disabled = !site;
  $('aerial-swipe-outline').disabled = !site;
  image.setStatus('');
  $('aerial-swipe-modal').showModal();
  renderYears();
  setSplit(0.5);
  layoutFrame();
  for (const side of SIDES) addMap(side);
  if (site) frameSite();
  $('aerial-swipe-divider').focus({ preventScroll: true });
}

function teardown() {
  image.abandon();
  for (const side of SIDES) dropMap(side);
}

function dropMap(side) {
  maps[side]?.remove();
  delete maps[side];
}

function addMap(side) {
  const map = createAerialMap(years[side], $(`aerial-swipe-map-${side}`), {
    camera, feats: site?.feats, outlined: $('aerial-swipe-outline').checked,
  });
  maps[side] = map;
  map.on('move', () => {
    if (syncing) return;
    moveBoth({ center: map.getCenter(), zoom: map.getZoom() }, map);
  });
}

function moveBoth(cam, except = null) {
  camera = cam;
  syncing = true;
  try {
    for (const side of SIDES) if (maps[side] && maps[side] !== except) maps[side].jumpTo(cam);
  } finally { syncing = false; }
}

function frameSite() {
  const cam = site?.bounds && maps.left ? siteCamera(maps.left, site.bounds) : null;
  if (cam) moveBoth(cam);
}

function renderYears() {
  for (const side of SIDES) {
    const sel = $(`aerial-swipe-${side}`);
    if (!sel.options.length) {
      for (const y of [...ORTHO_YEARS].sort((a, b) => a - b)) sel.add(new Option(String(y), String(y)));
    }
    sel.value = String(years[side]);
    $(`aerial-swipe-badge-${side}`).textContent = years[side];
  }
}

/** Picking the year already on the other side swaps the two. */
function chooseYear(side, year) {
  const was = years;
  years = pickSwipeYear(years, side, year);
  try { localStorage.setItem(SWIPE_YEARS_KEY, JSON.stringify(years)); } catch { /* private mode */ }
  renderYears();
  for (const s of SIDES) if (was[s] !== years[s]) { dropMap(s); addMap(s); }
}

/** Give the frame the saved image's shape; a phone uses all the room. */
function layoutFrame() {
  const frame = $('aerial-swipe-frame');
  const stage = frame.parentElement;
  const img = swipeImageLayout();
  const box = window.innerWidth < 640
    ? { width: stage.clientWidth, height: stage.clientHeight }
    : fitBox(stage.clientWidth, stage.clientHeight, img.panel.w / img.panel.h);
  frame.style.width = `${box.width}px`;
  frame.style.height = `${box.height}px`;
  for (const side of SIDES) maps[side]?.resize();
}

// ---------- the divider ----------

function setSplit(value) {
  split = clampSplit(value);
  $('aerial-swipe-frame').style.setProperty('--split', `${split * 100}%`);
  $('aerial-swipe-divider').setAttribute('aria-valuenow', String(Math.round(split * 100)));
}

function wireDivider(handle) {
  const frame = $('aerial-swipe-frame');
  handle.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    // Keep the grab point under the pointer rather than jumping the line to it.
    const box = frame.getBoundingClientRect();
    const grab = e.clientX - (box.left + split * box.width);
    handle.setPointerCapture(e.pointerId);
    const move = (ev) => setSplit((ev.clientX - grab - box.left) / box.width);
    const end = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  });
  handle.addEventListener('keydown', (e) => {
    const step = e.shiftKey ? 0.1 : 0.02;
    const to = { ArrowLeft: split - step, ArrowRight: split + step, Home: 0, End: 1 }[e.key];
    if (to === undefined || image.isBusy()) return;
    e.preventDefault();
    setSplit(to);
  });
}

// ---------- the saved image ----------

/** The view as it stands, divider included. */
async function composeImage() {
  const img = swipeImageLayout();
  const r = img.panel;
  const { canvas, ctx } = blankImage(img);
  const { left, right } = maps;
  const el = left.getContainer();
  const cropW = Math.min(el.clientWidth, el.clientHeight * r.w / r.h);
  const x = splitInImage(split, el.clientWidth, cropW, r.w);
  // In turn, not together: the right photo must land on top of the left.
  const a = await drawMapInto(ctx, left, r, { isAlive: () => maps.left === left });
  const b = await drawMapInto(ctx, right, r, { isAlive: () => maps.right === right, clipX: x });
  if (x > 0 && x < r.w) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x - 3, 0, 6, r.h);
  }
  // A year swiped right out of the picture gets no label.
  if (x > 0) drawYear(ctx, years.left, 10, 10);
  if (x < r.w) drawYear(ctx, years.right, r.w - 10, 10, { right: true });
  drawScale(ctx, r, a.metersPerPx, 0.2);
  drawNorth(ctx, r.w - 44, r.h - 44);
  const shown = [...(x > 0 ? [years.left] : []), ...(x < r.w ? [years.right] : [])];
  drawCredit(ctx, creditLine(shown, !!site && $('aerial-swipe-outline').checked), img);
  return { canvas, late: a.late || b.late };
}
