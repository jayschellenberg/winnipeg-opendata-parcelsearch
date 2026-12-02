// Tests for the comparable tags (ported from the Manitoba app, 2026-12-02):
// keying on the instrument number (rolls + date as the fallback), the three
// ordered lists and their numbering, storage hygiene, and the source
// contracts that keep the grid and the charts page keying a sale alike.
//
// Run: cd web && node test/compTags.test.js

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  emptyTags, normalizeTags, saleTagKey, toggleTag, removeTag, moveTag, clearTags,
  tagNumber, tagLabel, tagDescriptions, tagRollText, normalizeReasons, COMP_TAGS_KEY, EXCL_REASONS_KEY,
} from '../src/lib/compTags.js';

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
}
const here = path.dirname(fileURLToPath(import.meta.url));
function code(rel) {
  return readFileSync(path.join(here, '..', rel), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
}

const sale = (rolls, y, m, d, extra = {}) => ({ saleId: Math.random(), rolls, dateMs: new Date(y, m - 1, d).getTime(), ...extra });

console.log('keys');
test('Winnipeg keys a sale on its instrument, whatever its date or rolls', () => {
  const a = { instrument: ' 4521877 ', rolls: ['13090165700'], dateMs: new Date(2024, 2, 9).getTime() };
  assert.equal(saleTagKey(a), 'i:4521877');
  assert.equal(saleTagKey({ ...a, dateMs: new Date(2024, 2, 20).getTime() }), 'i:4521877',
    'SABRE can give one instrument two dates: the key must not split it');
  assert.equal(saleTagKey({ ...a, rolls: ['13090165800'] }), 'i:4521877', 'every parcel of the transaction shares one key');
});
test('storage keys are Winnipeg’s own, not Manitoba’s', () => {
  assert.match(COMP_TAGS_KEY, /^wps_/);
  assert.match(EXCL_REASONS_KEY, /^wps_/);
});
test('a remembered roll names an instrument tag whose sale is not loaded', () => {
  let t = toggleTag(emptyTags(), 'comps', 'i:99', { instrument: '99', rolls: ['12345678900'], address: '1 MAIN ST' });
  assert.equal(tagRollText(t, 'i:99'), '12345678900');
  assert.equal(tagRollText(t, '5+6@2024-01-01'), '5, 6');
  t = normalizeTags(JSON.parse(JSON.stringify(t)));
  assert.equal(t.info['i:99'].roll, '12345678900', 'the roll survives storage');
});
test('reasons: junk dropped, text trimmed and capped', () => {
  assert.deepEqual(normalizeReasons({ 'i:1': '  Outlier ', 'i:2': '', 'i:3': 7, '': 'x' }), { 'i:1': 'Outlier' });
  assert.equal(normalizeReasons({ k: 'x'.repeat(300) }).k.length, 200);
});
test('rolls sorted + local date, independent of the sale id', () => {
  const a = sale(['123400.000', '99.000'], 2024, 3, 9);
  const b = { ...a, saleId: 'renumbered' };
  assert.equal(saleTagKey(a), '123400+99@2024-03-09');
  assert.equal(saleTagKey(a), saleTagKey(b));
});
test('one roll, one spelling: "100.000", "100" and "0100" key alike', () => {
  const k = (rolls) => saleTagKey({ rolls, dateMs: new Date(2024, 0, 15).getTime() });
  assert.equal(k(['100.000']), '100@2024-01-15');
  assert.equal(k(['100']), k(['100.000']));
  assert.equal(k(['0100.0']), k(['100']));
  assert.equal(k(['3200.100']), '3200.1@2024-01-15', 'a real fraction is kept');
  assert.notEqual(k(['3200.100']), k(['3200']));
  assert.equal(k(['A-17 ']), 'A-17@2024-01-15', 'a non-numeric roll is kept as written');
});
test('same rolls on another date is another sale', () => {
  assert.notEqual(saleTagKey(sale(['1.000'], 2024, 3, 9)), saleTagKey(sale(['1.000'], 2025, 3, 9)));
});
test('no roll, no key', () => {
  assert.equal(saleTagKey({ rolls: [] }), null);
  assert.equal(saleTagKey(null), null);
});
test('falls back to the raw date text', () => {
  assert.equal(saleTagKey({ rolls: ['5'], dateMs: null, dateText: ' Mar 2024 ' }), '5@Mar 2024');
});

console.log('lists');
const A = sale(['1'], 2024, 1, 1, { address: '1 A St', muni: 'TACHE (RM)' });
const B = sale(['2'], 2024, 1, 2);
const C = sale(['3'], 2024, 1, 3);
const [ka, kb, kc] = [A, B, C].map(saleTagKey);
test('toggling appends in order, numbers follow the order', () => {
  let t = emptyTags();
  t = toggleTag(t, 'comps', ka, A);
  t = toggleTag(t, 'comps', kb, B);
  assert.deepEqual(t.comps, [ka, kb]);
  assert.equal(tagNumber(t, 'comps', kb), 2);
  assert.equal(t.info[ka].address, '1 A St');
  t = toggleTag(t, 'comps', ka);
  assert.deepEqual(t.comps, [kb]);
  assert.equal(tagNumber(t, 'comps', kb), 1, 'removing #1 renumbers the rest');
  assert.equal(t.info[ka], undefined, 'info is pruned with the last tag');
});
test('move swaps neighbours and stops at the ends', () => {
  let t = emptyTags();
  for (const k of [ka, kb, kc]) t = toggleTag(t, 'comps', k);
  t = moveTag(t, 'comps', kc, -1);
  assert.deepEqual(t.comps, [ka, kc, kb]);
  assert.deepEqual(moveTag(t, 'comps', ka, -1).comps, t.comps);
  assert.deepEqual(moveTag(t, 'comps', kb, 1).comps, t.comps);
});
test('labels: comp number wins, then L1-n, then L2-n', () => {
  let t = emptyTags();
  t = toggleTag(t, 'set1', ka);
  t = toggleTag(t, 'set2', kb);
  t = toggleTag(t, 'set2', kc);
  assert.equal(tagLabel(t, ka), 'L1-1');
  assert.equal(tagLabel(t, kc), 'L2-2');
  t = toggleTag(t, 'comps', ka);
  assert.equal(tagLabel(t, ka), '1');
  assert.deepEqual(tagDescriptions(t, ka), ['Comp #1', 'Land Set 1 #1']);
  assert.equal(tagLabel(t, 'nobody@2024-01-01'), null);
  assert.equal(tagLabel(t, null), null);
});
test('remove and clear', () => {
  let t = emptyTags();
  t = toggleTag(t, 'comps', ka, A);
  t = toggleTag(t, 'set1', kb, B);
  assert.deepEqual(removeTag(t, 'comps', ka).comps, []);
  assert.deepEqual(clearTags(t, 'set1').set1, []);
  assert.deepEqual(clearTags(t, 'set1').comps, [ka]);
  assert.deepEqual(clearTags(t), emptyTags());
});
test('storage junk normalises to a clean state', () => {
  assert.deepEqual(normalizeTags(null), emptyTags());
  assert.deepEqual(normalizeTags('x'), emptyTags());
  const t = normalizeTags({ comps: [ka, ka, 3, '', kb], set1: 'nope', info: { [ka]: { address: 7 } } });
  assert.deepEqual(t.comps, [ka, kb]);
  assert.deepEqual(t.set1, []);
  assert.equal(t.info[ka].address, '7');
});


console.log('grid contracts (Winnipeg)');
const { saleRecordsFromRows, saleTagInput } = await import('../src/lib/salesCharts.js');
test('the grid and the charts page key a sale identically', () => {
  const props = [
    { _saleInstrument: '4521877', _saleDate: '2024-03-09', roll_number: '13090165700', _salePrice: 250000, _pricePerSf: 5 },
    { _saleInstrument: '4521877', _saleDate: '2024-03-21', roll_number: '13090165800', _salePrice: 250000, _pricePerSf: 5 },
    { _saleInstrument: '5011223', _saleDate: '2025-06-15', roll_number: '04000123400', _salePrice: 90000, _pricePerSf: 9 },
  ];
  const records = saleRecordsFromRows(props.map((p) => ({ assess: { properties: p } })));
  assert.equal(records.length, 2, 'one record per instrument');
  for (const p of props) {
    const fromGrid = saleTagKey(saleTagInput(p));
    assert.ok(records.some((r) => r.tagKey === fromGrid), `no chart record keyed ${fromGrid}`);
  }
});
test('main.js: the star toggles the comp tag; right-click / Alt-click opens the Land Set menu', () => {
  const main = code('src/main.js');
  assert.match(main, /saveCompTags\(toggleTag\(compTags, 'comps', key, rec\)\)/);
  assert.match(main, /if \(e\.altKey\) \{ openTagMenu\(btn, key, rec\); return; \}/);
  assert.match(main, /\$tbody\.addEventListener\('contextmenu'/);
  assert.match(main, /btn\.textContent = \(n \? `★\$\{n\}` : '☆'\)/);
  assert.match(main, /if \(e\.key === COMP_TAGS_KEY\) \{\s*compTags = readCompTags\(\);/);
  assert.match(main, /r\.assess\.properties\._compKey = rowCompKey\(r\);/);
});
test('main.js: unticking a sale on the Sales tab asks for the reason', () => {
  const main = code('src/main.js');
  assert.match(main, /if \(!box\.checked && box\.dataset\.compKey && document\.body\.classList\.contains\('sales-mode'\)\) \{\s*openReasonPrompt\(box, box\.dataset\.compKey\);/);
  assert.match(main, /if \(save\) saveExclReason\(key, input\.value\)/);
});
test('the registry: a sales-only comp column whose CSV is the tag text, and the tick box carries the key', () => {
  const reg = code('src/lib/columnsRegistry.js');
  assert.match(reg, /key: 'comp',\s+header: '★',\s+mode: 'sales'/);
  assert.match(reg, /csv: \{ header: 'Comp Tag', extract: \(a\) => compTagText\(a\._compKey\) \}/);
  assert.match(reg, /if \(a\?\._compKey\) box\.dataset\.compKey = String\(a\._compKey\);/);
});
test('the unmatched drawer: markup, the dropped rows and the no-live-match sales, cleared by a property search', () => {
  const html = readFileSync(path.join(here, '..', 'index.html'), 'utf8');
  assert.match(html, /<details id="unmatched-panel" class="unmatched-panel" hidden>/);
  assert.match(html, /id="unmatched-download"/);
  const main = code('src/main.js');
  assert.match(main, /renderUnmatchedPanel\(unmatchedSaleRecords\(finalFeatures\)\);/);
  assert.match(main, /const out = \[\.\.\.\(salesData\?\.droppedRows \|\| \[\]\)\];/);
  assert.match(main, /deselectedRowKeys = new Set\(\);\s*renderUnmatchedPanel\(\[\]\);/);
});

test('a bare ISO sale date is remembered as that local day, not the UTC evening before', () => {
  const rec = saleTagInput({ _saleInstrument: '1', _saleDate: '2025-01-15', roll_number: '1' });
  const t = toggleTag(emptyTags(), 'comps', saleTagKey(rec), rec);
  assert.equal(t.info['i:1'].date, '2025-01-15');
});

console.log('dropped rows (lib/sales.js)');
const { dedupAndGroupSales } = await import('../src/lib/sales.js');
test('a row with no Parcel ID or no Instrument Number is listed with its reason', () => {
  const out = dedupAndGroupSales([
    { 'Parcel ID': '', 'Instrument Number': '111', 'Sale Dates': '2024-01-02', 'Sold Price': '5', 'Street Number': '1', 'Street Name': 'MAIN ST' },
    { 'Parcel ID': '13090165700', 'Instrument Number': ' ', 'Sale Dates': '2024-01-03', 'Sold Price': '6' },
  ]);
  assert.equal(out.dropped, 2);
  assert.deepEqual(out.droppedRows.map((r) => r.reason), ['No Parcel ID in the CSV row', 'No Instrument Number in the CSV row']);
  assert.equal(out.droppedRows[0].address, '1 MAIN ST');
  assert.equal(out.droppedRows[1].roll, '13090165700');
});

console.log(`
${passed} passed`);
