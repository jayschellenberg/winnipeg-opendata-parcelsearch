// The popup layers reuse for every click (lib/clickPopup.js): clicking from
// one feature straight to another must leave the popup open on the second.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClickPopup, POPUP_RANK } from '../src/lib/clickPopup.js';

// The two parts of MapLibre 4 that matter here: fire() walks a COPY of the
// listener list, and a closeOnClick popup listens from addTo to remove.
class FakeMap {
  listeners = [];
  on(type, fn) { this.listeners.push(fn); }
  off(type, fn) { this.listeners = this.listeners.filter((l) => l !== fn); }
  click(feature = null) { for (const fn of this.listeners.slice()) fn({ feature }); }
}
class FakePopup {
  constructor(options) { this.options = { closeOnClick: true, ...options }; }
  onClose = () => { this.remove(); };
  isOpen() { return !!this.map; }
  setHTML(html) { this.html = html; return this; }
  addTo(map) {
    if (this.map) this.remove();
    this.map = map;
    if (this.options.closeOnClick) map.on('click', this.onClose);
    return this;
  }
  remove() { this.map?.off('click', this.onClose); this.map = null; return this; }
}

const wire = (map, popup, layer = '') => map.on('click', (e) => {
  if (e.feature) popup.setHTML(layer + e.feature).addTo(map);
});

test('the fault: a plain reused popup is closed by the click that reopens it', () => {
  const map = new FakeMap();
  const popup = new FakePopup({ closeButton: true });
  wire(map, popup);
  map.click('A');
  map.click('B');
  assert.equal(popup.isOpen(), false);
});

test('feature to feature: the popup stays open and moves each time', () => {
  const map = new FakeMap();
  const popup = createClickPopup(FakePopup, map);
  wire(map, popup);
  for (const id of ['A', 'B', 'C']) {
    map.click(id);
    assert.equal(popup.isOpen(), true);
    assert.equal(popup.html, id);
  }
});

test('a click on empty map closes it, and it can open again', () => {
  const map = new FakeMap();
  const popup = createClickPopup(FakePopup, map);
  wire(map, popup);
  map.click('A');
  map.click();
  assert.equal(popup.isOpen(), false);
  map.click('B');
  assert.equal(popup.isOpen(), true);
});

test('overlapping layers sharing it: one popup, the last wired layer wins', () => {
  const map = new FakeMap();
  const popup = createClickPopup(FakePopup, map);
  wire(map, popup, 'area ');
  wire(map, popup, 'point ');
  map.click('A');
  map.click('B');
  assert.equal(popup.isOpen(), true);
  assert.equal(popup.html, 'point B');
});

test('options pass through; closeOnClick stays off', () => {
  const popup = createClickPopup(FakePopup, new FakeMap(), { maxWidth: '320px', closeOnClick: true });
  assert.deepEqual(popup.options, { closeButton: true, maxWidth: '320px', closeOnClick: false });
});

// Layers under one click, each with its own popup, in both wiring orders.
for (const order of [['area', 'parcel'], ['parcel', 'area'], ['parcel', 'feature'], ['area', 'parcel', 'feature']]) {
  test(`one popup per click, highest rank stays: ${order.join(' then ')}`, () => {
    const map = new FakeMap();
    const popups = order.map((k) => {
      const popup = createClickPopup(FakePopup, map, { rank: POPUP_RANK[k] });
      wire(map, popup, `${k} `);
      return popup;
    });
    const top = order.reduce((a, b) => (POPUP_RANK[b] > POPUP_RANK[a] ? b : a));
    for (const id of ['A', 'B']) {
      map.click(id);
      assert.deepEqual(popups.filter((p) => p.isOpen()).map((p) => p.html), [`${top} ${id}`]);
    }
    map.click();
    assert.equal(popups.some((p) => p.isOpen()), false);
  });
}

test('a popup left from the last click does not block a lower rank on the next', () => {
  const map = new FakeMap();
  const area = createClickPopup(FakePopup, map, { rank: POPUP_RANK.area });
  map.on('click', (e) => { if (e.feature) area.setHTML('area').addTo(map); });
  const point = createClickPopup(FakePopup, map);
  map.on('click', (e) => { if (e.feature === 'point') point.setHTML('point').addTo(map); });
  map.click('point');
  assert.deepEqual([area.isOpen(), point.isOpen()], [false, true]);
  map.click('elsewhere');
  assert.deepEqual([area.isOpen(), point.isOpen()], [true, false]);
});
