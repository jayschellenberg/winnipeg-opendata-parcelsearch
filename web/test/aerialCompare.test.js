// Compare Aerial Years: the pure half (lib/aerialCompare.js), plus the wires
// between the button, the dialog and main.js.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  spreadYears, parseSavedYears, toggleYear, gridShape, imageLayout, fitBox, creditLine, compareFileName,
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

// The wires.
const here = path.dirname(fileURLToPath(import.meta.url));
const read = (p) => readFileSync(path.join(here, '..', p), 'utf8');
const html = read('index.html');
const dialog = read('src/aerialCompareDialog.js');
const ids = new Set([...dialog.matchAll(/\$\('(aerial-compare-[a-z]+)'\)/g)].map((m) => m[1]));
for (const x of ['copy', 'png', 'jpg']) ids.add(`aerial-compare-${x}`);
assert.ok(ids.size >= 10, `expected the dialog's ids, found ${ids.size}`);
for (const id of ids) assert.ok(html.includes(`id="${id}"`), `index.html has no #${id}`);
assert.match(read('src/main.js'), /wireAerialCompare\(\{/);
// Present-day Esri imagery under an old year's label would mislead.
assert.doesNotMatch(dialog, /esri-imagery|arcgisonline/);

console.log('aerialCompare.test.js: all assertions passed');
