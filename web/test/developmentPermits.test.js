// Run: cd web && node test/developmentPermits.test.js
import assert from 'node:assert/strict';
import {
  DEV_PERMIT_KINDS, cleanDevPermitShow, devPermitKind, devPermitFeatures, filterDevPermits, devPermitCounts,
  devPermitColorExpression, devPermitPopupParts,
} from '../src/lib/developmentPermits.js';

const HOUSE = 'Residential Single Family/Two family';
const base = { permit_type: 'Development Permits', sub_type: 'Non Residential', work_type: 'Permit', subcategory: 'NEW AND ADDITIONS',
  issue_date: '2026-06-01T00:00:00.000', point: { type: 'Point', coordinates: [-97.14, 49.89] } };
const row = (n, o = {}) => ({ ...base, permit_number: `26-${n} DP`, ...o });

assert.equal(devPermitKind(row(1)), 'nonres');
assert.equal(devPermitKind(row(1, { subcategory: 'CHANGE OF USE' })), 'use');
assert.equal(devPermitKind(row(1, { subcategory: undefined, work_type: 'Change of Use' })), 'use');
assert.equal(devPermitKind(row(1, { sub_type: 'Residential - Multi Family' })), 'multi');
assert.equal(devPermitKind(row(1, { dwelling_units_created: '156' })), 'multi', 'units beat a Non Residential label');
assert.equal(devPermitKind(row(1, { sub_type: HOUSE, dwelling_units_created: '2' })), 'home');
assert.equal(devPermitKind(row(1, { sub_type: 'Residential 1-2 family', subcategory: undefined })), 'home');
assert.equal(devPermitKind(row(1, { subcategory: undefined })), 'other');

const { features, unplaced } = devPermitFeatures([
  row(1, { street_number: '425', street_name: 'Osborne', street_type: 'ST', unit_number: '4', unit_type: 'Unit' }),
  row(1),                                                       // duplicate number
  row(2, { subcategory: 'ACCESSORY STRUCTURE' }),
  row(3, { permit_type: 'Mobile Signs' }),
  row(4, { permit_type: 'Residential Home Occupations' }),
  row(5, { point: undefined }),
  row(6, { sub_type: HOUSE, subcategory: 'CHANGE OF USE' }),
  row(7, { sub_type: 'Residential - Multi Family', dwelling_units_created: '131', issue_date: '2023-01-05T00:00:00.000' }),
]);
assert.equal(features.length, 3);
assert.equal(unplaced, 1);
assert.equal(features[0].properties.address, '425 Osborne ST, Unit 4');
assert.equal(features[0].properties.workType, null, "the filler work type 'Permit' is dropped");

const today = new Date(2026, 11, 23);
assert.equal(filterDevPermits(features, '5', 'all', today).length, 3);
assert.equal(filterDevPermits(features, '1', 'all', today).length, 2, 'the Within period cuts');
assert.equal(filterDevPermits(features, '5', 'no-homes', today).length, 2, "a house's change of use is dropped too");
assert.equal(filterDevPermits(features, '5', 'use', today).length, 1);
assert.equal(cleanDevPermitShow('junk'), 'all');
assert.deepEqual(devPermitCounts(features).multi, { n: 1, units: 131 });
assert.equal(devPermitColorExpression().length, 2 + DEV_PERMIT_KINDS.length * 2 + 1);
assert.ok(devPermitPopupParts(features[2].properties).lines.includes('131 units created'));
console.log('developmentPermits.test.js: all assertions passed');
