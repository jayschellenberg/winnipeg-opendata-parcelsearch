// Unit tests for lib/pricePick.js: one price -> the Sale Price Min / Max.
// Run: cd web && node test/pricePick.test.js
import assert from 'node:assert/strict';
import { parsePriceText, priceAround, initPricePick } from '../src/lib/pricePick.js';

assert.equal(parsePriceText('$350,000'), 350000);
assert.equal(parsePriceText(' 350000 '), 350000);
assert.equal(parsePriceText('1250.50'), 1250.5);
for (const bad of ['', null, undefined, '0', '-5', 'abc', '350k', '1.2.3']) assert.equal(parsePriceText(bad), null, String(bad));

assert.deepEqual(priceAround(350000, 0), { min: 350000, max: 350000 });
assert.deepEqual(priceAround(350000, 5), { min: 332500, max: 367500 });
assert.deepEqual(priceAround(350000, 10), { min: 315000, max: 385000 }); // no float spill to 385001
assert.deepEqual(priceAround(99999, 5), { min: 94999, max: 104999 });

// Wiring, on minimal stand-ins for the DOM elements.
class El extends EventTarget {
  constructor(pct) {
    super();
    this.value = ''; this.dataset = { pricePct: pct }; this.on = false; this.focused = false;
    this.classList = { toggle: (_c, on) => { this.on = on; } };
  }
  setAttribute() {}
  focus() { this.focused = true; }
}
const price = new El(), low = new El(), high = new El();
const buttons = ['0', '5', '10'].map((p) => new El(p));
const fire = (el, t) => el.dispatchEvent(new Event(t));
const active = () => buttons.findIndex((b) => b.on);
const seen = [];
low.addEventListener('input', () => seen.push([low.value, high.value]));
initPricePick({ price, low, high, buttons });

fire(buttons[1], 'click');                       // no price yet
assert.ok(price.focused);
assert.equal(low.value, '');

price.value = '$350,000';
fire(buttons[1], 'click');
assert.deepEqual([low.value, high.value, active()], ['332500', '367500', 1]);
assert.deepEqual(seen.at(-1), ['332500', '367500'], 'both set before the event');

price.value = '200000'; fire(price, 'change');   // keeps ±5%
assert.deepEqual([low.value, high.value], ['190000', '210000']);

high.value = '250000'; fire(high, 'input');      // hand-edited range wins
assert.equal(active(), -1);
price.value = '300000'; fire(price, 'change');   // and is not overwritten
assert.equal(high.value, '250000');

fire(buttons[0], 'click');
assert.deepEqual([low.value, high.value, active()], ['300000', '300000', 0]);
low.value = ''; fire(low, 'input');              // Clear search: one box at a time
high.value = ''; fire(high, 'input');
assert.deepEqual([price.value, active()], ['', -1]);

console.log('pricePick.test.js: all assertions passed');
