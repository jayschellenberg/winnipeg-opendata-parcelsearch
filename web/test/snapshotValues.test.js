// Snapshot value history for the Winnipeg report.
// Run: cd web && node test/snapshotValues.test.js
import assert from 'node:assert/strict';
import { parseValue, snapshotRows, neighbourhoodSlug, snapshotBarsSvg, snapshotSummary, snapshotChanges, classText, proposedValues } from '../src/lib/snapshotValues.js';
import { detailsForRoll } from '../src/lib/snapshotHistory.js';
import { assessmentHistoryHtml } from '../src/report/assessmentHistory.js';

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

const rec = (o) => ({ total_assessed_value: o.total ?? '100', details: { classes: [['RESIDENTIAL 1', 'TAXABLE', 100]], year_built: 1950, living_area: 900, dwelling_units: 1, building_type: 'ONE STOREY', proposed_total: null, absent: [], ...o } });

test('rows carry the roll year and valuation date; missing details leave them null', () => {
  const rows = snapshotRows({ '2023-11-13': rec({ assessment_year: '2024', valuation_date: '2021-04-01' }), '2024-12-12': { total_assessed_value: '5', details: null } }, null);
  assert.deepEqual(rows.map((r) => [r.year, r.valued]), [['2024', '2021-04-01'], [null, null]]);
  assert.ok(snapshotBarsSvg(rows).includes('Snapshot 2023-11-13 (2024 roll)'));
});

test('changes: real ones listed, a field not yet published is not one', () => {
  const ch = snapshotChanges({
    '2023-11-13': rec({ dwelling_units: null, absent: ['dwelling_units'] }),
    '2024-03-15': rec({}),
    '2024-12-12': { total_assessed_value: '1', details: null },
    '2025-04-23': rec({ living_area: 1400, year_built: null }),
  });
  assert.deepEqual(ch, [
    { from: '2024-03-15', to: '2025-04-23', what: 'Year built', before: '1950', after: 'blank' },
    { from: '2024-03-15', to: '2025-04-23', what: 'Living area', before: '900 sf', after: '1,400 sf' },
  ]);
  assert.deepEqual(snapshotChanges({}), []);
});

test('classes compare in any order and $0 portions are ignored', () => {
  const a = { classes: [['OTHER', 'TAXABLE', 5], ['RESIDENTIAL 1', 'TAXABLE', 9]] };
  const b = { classes: [['RESIDENTIAL 1', 'TAXABLE', 8], ['OTHER', 'TAXABLE', 6], ['RESIDENTIAL 3', 'TAXABLE', 0]] };
  assert.equal(classText(a), 'Other, taxable; Residential 1, taxable');
  assert.equal(classText(b), classText(a));
});

test('a details row is read by field name', () => {
  const file = { assessment_year: '2024', valuation_date: '2021-04-01', proposed_year: '2025', fields: ['classes', 'year_built', 'proposed_total'], rolls: { 1: [[['OTHER', 'EXEMPT', 3]], 1990, 459000] } };
  const d = detailsForRoll(file, '1');
  assert.equal(d.year_built, 1990);
  assert.deepEqual(d.absent, []);
  assert.equal(detailsForRoll(file, '2'), null);
  assert.deepEqual(proposedValues({ '2024-03-15': { details: d } }), [{ date: '2024-03-15', year: '2025', valued: null, total: 459000 }]);
});

test('report block: values, split classes, changes, and no-change note', () => {
  const same = assessmentHistoryHtml({ '2023-11-13': rec({}), '2024-03-15': rec({}) }, { current: 100, currentYear: '2027' });
  assert.ok(same.includes('No change between snapshots'));
  assert.ok(!same.includes('by class'));
  const html = assessmentHistoryHtml({ '2023-11-13': rec({}), '2024-03-15': rec({ classes: [['RESIDENTIAL 1', 'TAXABLE', 60], ['OTHER', 'TAXABLE', 40]], building_type: '<b>' }) }, { current: 100, currentYear: '2027' });
  assert.ok(html.includes('Assessed value by class'));
  assert.ok(html.includes('2023-11-13 and 2024-03-15'));
  assert.ok(!html.includes('<b>'));
  const bare = assessmentHistoryHtml({ '2023-11-13': { total_assessed_value: '1' } }, { current: 100, currentYear: '2027' });
  assert.ok(bare && !bare.includes('No change between'));
  assert.equal(assessmentHistoryHtml({}, {}), '');
});

process.exit(failed ? 1 : 0);
