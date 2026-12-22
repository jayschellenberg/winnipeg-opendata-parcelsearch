// Compare Aerial Years: the pure half (lib/aerialCompare.js), plus the wires
// between the button, the dialog and main.js.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  spreadYears, parseSavedYears, toggleYear, gridShape, imageLayout, fitBox, creditLine, compareFileName,
  parseSwipeYears, pickSwipeYear, clampSplit, splitInImage, swipeImageLayout,
} from '../src/lib/aerialCompare.js';

const ALL = [2026, 2024, 2021, 2018, 2016, 2014, 2012, 2009, 2005];

const six = spreadYears(ALL, 6);
assert.equal(six.length, 6);
assert.equal(six[0], 2005, 'the oldest year is kept');
assert.equal(six[5], 2026, 'the newest year is kept');
assert.deepEqual(six, [...six].sort((a, b) => a - b), 'oldest first');
assert.deepEqual(spreadYears(ALL, 2), [2005, 2026]);
assert.deepEqual(spreadYears([2026, 2024], 6), [2024, 2026], 'fewer years than asked for');

assert.deepEqual(parseSavedYears('[2026,2005,2005]', ALL), [2005, 2026]);
assert.equal(parseSavedYears('[2026,1999]', ALL), null, 'one usable year is not a comparison');
assert.equal(parseSavedYears(null, ALL), null);
assert.equal(parseSavedYears('{bad', ALL), null);

assert.deepEqual(toggleYear([2005, 2026], 2014), [2005, 2014, 2026]);
assert.deepEqual(toggleYear([2005, 2014, 2026], 2014), [2005, 2026]);
assert.deepEqual(toggleYear([2005, 2026], 2026), [2005, 2026], 'never below two');

const shape = (n, narrow) => { const s = gridShape(n, narrow); return `${s.cols}x${s.rows}`; };
assert.deepEqual([2, 3, 4, 5, 6, 7, 8, 9].map((n) => shape(n)), ['2x1', '3x1', '2x2', '3x2', '3x2', '3x3', '3x3', '3x3']);
assert.deepEqual([2, 3, 4, 9].map((n) => shape(n, true)), ['1x2', '1x3', '2x2', '2x5']);

for (let n = 2; n <= 9; n += 1) {
  const l = imageLayout(n);
  assert.equal(l.width, 1950);
  assert.equal(l.height, n > 6 ? 1500 : 1050);
  assert.equal(l.panels.length, n);
  for (const [i, p] of l.panels.entries()) {
    assert.ok(p.x + p.w <= l.width && p.y + p.h <= l.gridH, `panel ${i} of ${n} stays off the edge and the credit`);
    for (const q of l.panels.slice(i + 1)) {
      assert.ok(p.x + p.w <= q.x || q.x + q.w <= p.x || p.y + p.h <= q.y || q.y + q.h <= p.y, `panels overlap at ${n}`);
    }
  }
}

assert.deepEqual(fitBox(1000, 1000, 2), { width: 1000, height: 500 });
assert.deepEqual(fitBox(1000, 200, 2), { width: 400, height: 200 });

assert.match(creditLine([2005, 2026], true), /© City of Winnipeg \(2005, 2026\)\. Red outline: current parcel boundary/);
assert.doesNotMatch(creditLine([2005, 2026], false), /outline/);
assert.equal(compareFileName('wpg-123-', [2005, 2026], '2026-12-22', 'png'), 'wpg-123-aerials-2005-2026-2026-12-22.png');

// Swipe Two Years.
assert.deepEqual(parseSwipeYears(null, ALL), { left: 2005, right: 2026 });
assert.deepEqual(parseSwipeYears('{"left":2021,"right":2012}', ALL), { left: 2021, right: 2012 });
assert.deepEqual(parseSwipeYears('{"left":2021,"right":2021}', ALL), { left: 2005, right: 2026 });
assert.deepEqual(parseSwipeYears('{"left":1999,"right":2021}', ALL), { left: 2005, right: 2026 });
assert.deepEqual(pickSwipeYear({ left: 2005, right: 2026 }, 'left', 2014), { left: 2014, right: 2026 });
assert.deepEqual(pickSwipeYear({ left: 2005, right: 2026 }, 'left', 2026), { left: 2026, right: 2005 }, 'same year swaps');
assert.deepEqual([-1, 0.3, 2, NaN].map(clampSplit), [0, 0.3, 1, 0.5]);
assert.equal(splitInImage(0.5, 800, 800, 1950), 975);
assert.equal(splitInImage(0.5, 800, 400, 1950), 975, 'the middle stays the middle when cropped');
assert.equal(splitInImage(0.1, 800, 400, 1950), 0, 'left of the crop: all right-hand year');
assert.equal(splitInImage(1, 800, 800, 1950), 1950);
const sw = swipeImageLayout();
assert.deepEqual([sw.width, sw.height, sw.panel.h + sw.footerH], [1950, 1050, 1050]);
assert.equal(compareFileName('wpg-', [2005, 2026], '2026-12-22', 'jpg', 'swipe'), 'wpg-swipe-2005-2026-2026-12-22.jpg');

// The wires.
const here = path.dirname(fileURLToPath(import.meta.url));
const read = (p) => readFileSync(path.join(here, '..', p), 'utf8');
const html = read('index.html');
const main = read('src/main.js');
for (const [prefix, file, wire] of [
  ['aerial-compare', 'src/aerialCompareDialog.js', 'wireAerialCompare'],
  ['aerial-swipe', 'src/aerialSwipeDialog.js', 'wireAerialSwipe'],
]) {
  const src = read(file);
  const ids = new Set([...src.matchAll(/\$\('([a-z-]+)'\)/g)].map((m) => m[1]));
  for (const x of ['copy', 'png', 'jpg', 'status']) ids.add(`${prefix}-${x}`);
  for (const m of src.matchAll(/\$\(`([a-z-]+)\$\{(?:side|s)\}`\)/g)) for (const s of ['left', 'right']) ids.add(m[1] + s);
  assert.ok(ids.size >= 10, `expected the ids of ${file}, found ${ids.size}`);
  for (const id of ids) assert.ok(html.includes(`id="${id}"`), `index.html has no #${id}`);
  assert.ok(main.includes(`${wire}(aerialYearsOptions)`), `main.js does not call ${wire}`);
}
// Present-day Esri imagery under an old year's label would mislead.
assert.doesNotMatch(read('src/aerialPanel.js'), /esri-imagery|arcgisonline/);

console.log('aerialCompare.test.js: all assertions passed');
