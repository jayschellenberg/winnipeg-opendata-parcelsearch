// Snapshot value history for the Winnipeg report.
// Run: cd web && node test/snapshotValues.test.js
import assert from 'node:assert/strict';
import { parseValue, snapshotRows, neighbourhoodSlug, snapshotBarsSvg, snapshotSummary } from '../src/lib/snapshotValues.js';

let failed = 0;
const test = (name, fn) => { try { fn(); console.log(`  ✓ ${name}`); } catch (e) { failed++; console.log(`  ✗ ${name}\n    ${e.message}`); } };
console.log('snapshot values');

test('both value formats parse', () => {
  assert.equal(parseValue('22,422,000.00'), 22422000);
  assert.equal(parseValue('20363000'), 20363000);
  assert.equal(parseValue(''), null);
  assert.equal(parseValue('n/a'), null);
});

test('rows are oldest first, current last, with % change', () => {
  const rows = snapshotRows({
    '2026-07-01': { total_assessed_value: '21605000' },
    '2023-11-13': { total_assessed_value: '22,422,000.00' },
    '2025-02-26': { total_assessed_value: '20363000' },
  }, { total: 21605000, year: '2027' });
  assert.deepEqual(rows.map((r) => r.date), ['2023-11-13', '2025-02-26', '2026-07-01', 'current']);
  assert.ok(Math.abs(rows[1].pct - (-9.18)) < 0.01);
  assert.equal(rows[3].pct, 0);
  assert.equal(rows[3].label, 'Current (2027 roll)');
});

test('card chart: one bar per row, current bar darker, summary spans first to last', () => {
  const rows = snapshotRows({ '2023-06-01': { total_assessed_value: '400,000.00' }, '2024-06-01': { total_assessed_value: 400000 } }, { total: 450000, year: 2025 });
  const svg = snapshotBarsSvg(rows);
  assert.ok(svg.startsWith('<svg'));
  assert.equal((svg.match(/<rect/g) || []).length, 3);
  assert.equal((svg.match(/#1f5f8b/g) || []).length, 1);
  assert.ok(svg.includes('Snapshot 2023-06-01: $400,000'));
  assert.equal(snapshotBarsSvg([]), '');
  assert.equal(snapshotSummary(rows), '$400,000 (2023-06-01) to $450,000 today, +12.5%');
  assert.equal(snapshotSummary(rows.slice(0, 1)), '');
});

test('neighbourhood slug matches the shard names', () => {
  assert.equal(neighbourhoodSlug('CIVIC CENTRE'), 'CIVIC-CENTRE');
});

process.exit(failed ? 1 : 0);
