// The popup layers reuse for every click (lib/clickPopup.js): clicking from
// one feature straight to another must leave the popup open on the second.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClickPopup } from '../src/lib/clickPopup.js';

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
