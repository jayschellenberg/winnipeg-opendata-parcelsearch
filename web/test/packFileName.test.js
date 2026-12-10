// Pack and Capture Map file names: up to two rolls, then "et-al".
//
// Run: cd web && node test/packFileName.test.js

import assert from 'node:assert/strict';
import { packFileStem } from '../src/lib/packFileName.js';

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
}

const f = (roll) => ({ properties: { roll_number: roll } });

test('no subject gives the bare prefix', () => {
  assert.equal(packFileStem([]), 'wpg-');
  assert.equal(packFileStem(null), 'wpg-');
  assert.equal(packFileStem([f(''), f(null)]), 'wpg-');
});

test('one roll', () => {
  assert.equal(packFileStem([f('13090283000')]), 'wpg-13090283000-');
});

test('two rolls are both named, sorted and de-duplicated', () => {
  assert.equal(packFileStem([f('13090285000'), f('13090281000'), f('13090285000')]),
    'wpg-13090281000_13090285000-');
});

test('more than two rolls: the first two, then et-al', () => {
  const rolls = ['5', '4', '3'].map((n) => f(`1309028${n}000`));
  assert.equal(packFileStem(rolls), 'wpg-13090283000_13090284000-et-al-');
});

test('characters a file name cannot hold are dropped', () => {
  assert.equal(packFileStem([f(' 1309/0283:000 ')]), 'wpg-13090283000-');
});

console.log(`\npackFileName: ${passed} passed`);
