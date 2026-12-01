// lib/permitCounts.js: the map popup's Construction / Demolition counts.
// Sheds and garages count, but apart from the main buildings.
import assert from 'node:assert/strict';
import { permitCounts, countLabel, isDemolitionRow, isNewConstructionRow } from '../src/lib/permitCounts.js';

const rows = [
  { issue_date: '2025-01-10T00:00:00.000', permit_number: '24-1 HO', work_type: 'Demolish', permit_type: 'Housing', sub_type: 'SFD' },
  { issue_date: '2023-05-01T00:00:00.000', permit_number: '23-2 AS', work_type: 'Demolish', permit_type: 'Accessory Structures' },
  { issue_date: '2024-02-01T00:00:00.000', permit_number: '24-3 AS', work_type: 'Construct New', permit_type: 'Accessory Structures' },
  { issue_date: '2022-02-01T00:00:00.000', permit_number: '22-4 HO', work_type: 'Demolition / Construct', permit_type: 'Housing' },
  { issue_date: '2021-02-01T00:00:00.000', permit_number: '21-5 HO', work_type: 'Alter', permit_type: 'Housing' },
];
const c = permitCounts(rows);
assert.deepEqual([c.demolition.main, c.demolition.accessory], [2, 1]);
assert.deepEqual([c.construction.main, c.construction.accessory], [1, 1]);
assert.ok(c.demolition.lines[0].startsWith('2025-01-10'), 'newest first');
assert.ok(!isDemolitionRow(rows[4]) && !isNewConstructionRow(rows[4]), 'alterations are neither');

assert.equal(countLabel('Demolition', c.demolition), 'Demolition (2 + 1 shed/garage)');
assert.equal(countLabel('Construction', c.construction, { mainWord: 'new' }), 'Construction (1 new + 1 shed/garage)');
assert.equal(countLabel('Demolition', { main: 0, accessory: 2 }), 'Demolition (2 shed/garage)');
assert.equal(countLabel('Demolition', permitCounts([]).demolition), 'Demolition: none');
assert.deepEqual(permitCounts(null).demolition.main, 0);

console.log('permitCounts.test.js: all assertions passed');
