// lib/csvExtras.js: Key fields, provenance lines, source note.
//   node test/csvExtras.test.js
import assert from 'node:assert/strict';
import { KEY_SALES_COLUMNS, keyColumnIndexes, pickColumns, provenanceCsvLines, sourceNote } from '../src/lib/csvExtras.js';
import { csvSchemaForMode } from '../src/lib/columnsRegistry.js';

let passed = 0;
function test(name, fn) { fn(); passed++; console.log(`  ✓ ${name}`); }

test('every key column is a real sales CSV header', () => {
  const { headers } = csvSchemaForMode('sales', { numbering: true });
  const { idx, missing } = keyColumnIndexes(headers);
  assert.deepEqual(missing, []);
  assert.equal(idx.length, KEY_SALES_COLUMNS.length);
  // Header order is kept, whatever order the list is written in.
  assert.deepEqual([...idx].sort((a, b) => a - b), idx);
});

test('an unnumbered export simply has no # column', () => {
  const { headers } = csvSchemaForMode('sales', { numbering: false });
  const { idx, missing } = keyColumnIndexes(headers);
  assert.deepEqual(missing, []);
  assert.equal(idx.length, KEY_SALES_COLUMNS.length - 1);
});

test('pickColumns keeps the chosen cells in order', () => {
  assert.deepEqual(pickColumns(['a', 'b', 'c', 'd'], [0, 2]), ['a', 'c']);
});

test('provenance lines: every row is a comment, then one blank row', () => {
  const lines = provenanceCsvLines({ generated: '2026-12-02 14:03', mode: 'sales', rows: 12, culled: 2, scope: 'key', build: 'abc1234' });
  assert.equal(lines.at(-1), '');
  assert.ok(lines.slice(0, -1).every((l) => l.startsWith('# ')));
  assert.ok(lines.includes('# View: Sales analysis; 12 rows (2 unticked rows left out)'));
  assert.ok(lines.includes('# Columns: Key fields'));
  assert.ok(lines.some((l) => l.includes('d4mq-wa44')));
  const prop = provenanceCsvLines({ generated: 'x', mode: 'property', rows: 1 });
  assert.ok(prop.includes('# View: Property search; 1 row'));
  assert.ok(!prop.some((l) => l.startsWith('# Columns') || l.startsWith('# Sales') || l.startsWith('# App build')));
  // No as-of rows: nothing about a snapshot. With them: the view, and the
  // exception to "as published on the date above", are stated.
  assert.ok(!prop.some((l) => /Record As Of|as of/.test(l)));
  const asOf = provenanceCsvLines({ generated: 'x', mode: 'property', rows: 2, asOf: '2024-12-12' });
  assert.ok(asOf.includes('# View: Property search as of 2024-12-12; 2 rows'));
  assert.ok(asOf.some((l) => l.startsWith('# Except rows with a Record As Of date')));
  assert.ok(asOf.slice(0, -1).every((l) => l.startsWith('# ')));
});

test('source note names the parcel and the date', () => {
  assert.equal(sourceNote({ roll: '12001234500', address: '123 Main St', date: '2026-12-02' }),
    'Parcel data reviewed using City of Winnipeg Open Data (Assessment Parcels, Survey Parcels, Zoning By-law Parcels) through Winnipeg Parcel Search on 2026-12-02. Roll 12001234500, 123 Main St.');
  assert.ok(!sourceNote({ date: '2026-12-02' }).includes('Roll'));
});

console.log(`\n${passed} passed`);
