// The Sales Analysis filter waterfall (ported from the Manitoba app,
// 2026-12-02): counts in sales, not rows; a multi-parcel sale leaves at the
// step that removed its last parcel; the charts page receives it.
//
// Run: cd web && node test/salesWaterfall.test.js

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createSalesWaterfall, waterfallSaleId } from '../src/lib/salesWaterfall.js';

let passed = 0;
function test(name, fn) { fn(); passed += 1; console.log(`  ✓ ${name}`); }
const here = path.dirname(fileURLToPath(import.meta.url));
const src = (rel) => readFileSync(path.join(here, '..', rel), 'utf8');

const sale = (instrument, roll) => ({ instrument, roll });
const feat = (instrument) => ({ properties: { _saleInstrument: instrument } });

test('counts sales, and lists only the steps that removed one', () => {
  const wf = createSalesWaterfall(waterfallSaleId);
  const all = [sale('A', 1), sale('A', 2), sale('B', 3), sale('C', 4)];
  wf.start(all);
  wf.step('Sale date', all);
  wf.step('Street name', all.filter((s) => s.roll !== 1));   // A keeps a parcel
  wf.step('Sale price', all.filter((s) => s.instrument !== 'C'));
  assert.deepEqual(wf.result(), {
    loaded: 3, remaining: 2,
    steps: [{ label: 'Sale price', removed: 1, remaining: 2 }],
  });
});
test('a sale leaves at the step that removed its last parcel', () => {
  const wf = createSalesWaterfall(waterfallSaleId);
  wf.start([sale('A', 1), sale('A', 2), sale('B', 3)]);
  wf.step('Street name', [sale('A', 2), sale('B', 3)]);
  wf.step('Zoning', [feat('B')]);   // post-join features carry the id in properties
  assert.deepEqual(wf.result().steps, [{ label: 'Zoning', removed: 1, remaining: 1 }]);
});
test('no start, no waterfall; items without an id count once each', () => {
  const wf = createSalesWaterfall(waterfallSaleId);
  wf.step('x', []);
  assert.equal(wf.result(), null);
  wf.start([{}, {}]);
  assert.equal(wf.result().loaded, 2);
});
test('main.js records the chain and sends it to the charts page', () => {
  const main = src('src/main.js');
  assert.match(main, /const wf = createSalesWaterfall\(waterfallSaleId\);/);
  for (const label of ['Sale date', 'PUCS', 'Category', 'Zoning', 'Far-flung', 'Radius from subject']) {
    assert.ok(main.includes(`wf.step('${label}'`), `no waterfall step for ${label}`);
  }
  assert.match(main, /salesWaterfall = wf\.result\(\);/);
  assert.match(main, /waterfall: salesWaterfall/);
});

console.log(`\n${passed} passed`);
