// Unit tests for src/lib/mlsImport.js — translating an MLS export into
// the canonical sales schema. Plain-node runner.

import assert from 'node:assert/strict';
import {
  isMlsHeader, lincToRoll, isWinnipegRoll, parseMlsText, MLS_ONLY_COLUMNS,
} from '../src/lib/mlsImport.js';

let passed = 0;
let failed = 0;
function test(name, fn) {
  try { fn(); console.log(`  ✓ ${name}`); passed += 1; }
  catch (err) { console.error(`  ✗ ${name}\n    ${err.message}`); failed += 1; }
}

console.log('mlsImport');

const HEADER = 'LINC,Address,Status,DateSold,PriceSold,PriceList,PriceOrig,MLS,Type,BldgType,City,Style,YrBlt,SqFt,NumUnits,DOM,CDOM,StreetNumber,StreetName,StreetType,LotSF,SiteInfl';
const row = (o = {}) => {
  const d = {
    LINC: '008R000936000', Address: "689 St Mary's Road", Status: 'S',
    DateSold: '08-16-2026', PriceSold: '800000', PriceList: '899900', PriceOrig: '899900',
    MLS: '202615220', Type: 'Office Building for Sale', BldgType: 'Freestanding',
    City: 'Winnipeg', Style: '', YrBlt: '1960', SqFt: '1700', NumUnits: '',
    DOM: '47', CDOM: '47', StreetNumber: '689', StreetName: "St Mary's",
    StreetType: 'Road', LotSF: '5000', SiteInfl: 'Corner', ...o,
  };
  return HEADER.split(',').map((h) => {
    const v = String(d[h] ?? '');
    return /[",]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  }).join(',');
};
const csv = (...rows) => [HEADER, ...rows].join('\n');

test('isMlsHeader — LINC + DateSold together identify an MLS export', () => {
  assert.equal(isMlsHeader(HEADER.split(',')), true);
  assert.equal(isMlsHeader(['Parcel ID', 'Instrument Number', 'Sale Dates', 'Sold Price']), false);
  // Either alone is not enough to claim a file.
  assert.equal(isMlsHeader(['LINC', 'Something']), false);
  assert.equal(isMlsHeader([]), false);
});

test('lincToRoll — the roll is the last 11 digits', () => {
  // Verified against the assessment table: 689 St Mary's Road.
  assert.equal(lincToRoll('008R000936000'), '08000936000');
  assert.equal(lincToRoll('006R050602000'), '06050602000');
  assert.equal(lincToRoll(''), null);
  assert.equal(lincToRoll('123'), null, 'too short to be a roll');
  assert.equal(lincToRoll(null), null);
});

test('parseMlsText — maps onto the canonical schema the pipeline already reads', () => {
  const { rows } = parseMlsText(csv(row()));
  assert.equal(rows.length, 1);
  const r = rows[0];
  assert.equal(r['Parcel ID'], '08000936000');
  assert.equal(r['Sold Price'], '800000');
  assert.equal(r['Living Area'], '1700');
  assert.equal(r['Land Actual sqft'], '5000');
  assert.equal(r['Street Number'], '689');
  assert.equal(r.Source, 'MLS');
});

test('parseMlsText — dates normalize, and the offer date is kept separately', () => {
  const { rows } = parseMlsText(csv(row()));
  assert.equal(rows[0]['Sale Dates'], '2026-08-16');
  // Kept from the start so a row that later fuses onto a SABRE
  // registration date does not lose the market signal it arrived with.
  assert.equal(rows[0]['MLS Date'], '2026-08-16');
});

test('parseMlsText — the listing number becomes a non-colliding instrument', () => {
  const { rows } = parseMlsText(csv(row()));
  assert.equal(rows[0]['Instrument Number'], 'MLS-202615220');
  assert.equal(rows[0]['MLS #'], '202615220');
});

test('parseMlsText — non-Winnipeg rows are excluded and counted', () => {
  const { rows, skipped } = parseMlsText(csv(
    row(),
    row({ City: 'Headingley', LINC: '999R000111000', MLS: '1' }),
    row({ City: 'West St Paul', LINC: '999R000222000', MLS: '2' }),
  ));
  assert.equal(rows.length, 1);
  assert.equal(skipped.nonWinnipeg, 2, 'reported, not silently dropped');
});

test('parseMlsText — a row with no usable LINC is counted, not guessed at', () => {
  const { rows, skipped } = parseMlsText(csv(row(), row({ LINC: '', MLS: '9' })));
  assert.equal(rows.length, 1);
  assert.equal(skipped.noRoll, 1);
});

test('parseMlsText — anything not sold is left out', () => {
  const { rows, skipped } = parseMlsText(csv(row(), row({ Status: 'A', MLS: '3' })));
  assert.equal(rows.length, 1);
  assert.equal(skipped.unsold, 1);
});

test('parseMlsText — Business Only sales are dropped before the SABRE crosswalk, and counted', () => {
  // A business sale conveys no real estate: it must not fuse onto a SABRE
  // registration nor stand alone as a comp. "Business and Property" stays.
  const { rows, skipped } = parseMlsText(csv(
    row(),
    row({ Type: 'Business Only for Sale', MLS: '4' }),
    row({ Type: 'Business and Property for Sale', MLS: '5' }),
  ));
  assert.equal(rows.length, 2);
  assert.equal(skipped.businessOnly, 1);
  assert.ok(!rows.some((r) => r['MLS #'] === '4'));
});

test('isWinnipegRoll — the City rolls begin 01 to 14', () => {
  assert.equal(isWinnipegRoll('06050342000'), true);
  assert.equal(isWinnipegRoll('14096501100'), true);
  assert.equal(isWinnipegRoll('01003649000'), true);
  assert.equal(isWinnipegRoll('21094695000'), false, '2830 Wenzel: a rural roll');
  assert.equal(isWinnipegRoll('59000149063'), false, '0 Hallama: not a roll at all');
  assert.equal(isWinnipegRoll('00123456789'), false);
  assert.equal(isWinnipegRoll('6050342000'), false, 'unpadded is not this function job');
  assert.equal(isWinnipegRoll(null), false);
});

test('parseMlsText — "Winnipeg" rows whose LINC is not a Winnipeg roll are dropped and counted', () => {
  const { rows, skipped } = parseMlsText(csv(
    row(),
    row({ LINC: '121R094695000', MLS: '6' }),   // 2830 Wenzel
    row({ LINC: '8959000149063', MLS: '7' }),   // 0 Hallama
  ));
  assert.equal(rows.length, 1);
  assert.equal(skipped.notWinnipegRoll, 2);
});

test('parseMlsText — a roll placed by address takes in a row whose LINC has none', () => {
  // 364 Young St carries 8959000151677, which is not a roll.
  const rollByMls = new Map([['8', { roll: '13071459200', method: 'address' }],
                             ['9', { roll: '59000149063', method: 'map point' }]]);
  const { rows, skipped, placed } = parseMlsText(csv(
    row({ LINC: '8959000151677', MLS: '8' }),
    row({ LINC: '8959000149063', MLS: '9' }),    // a "placed" roll that is not a City roll
    row({ LINC: '121R094695000', MLS: '6' }),    // rural, nothing placed
  ), { rollByMls });
  assert.equal(placed, 1);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]['Parcel ID'], '13071459200');
  assert.equal(rows[0]['Roll Source'], 'placed by address');
  assert.equal(skipped.notWinnipegRoll, 2);
});

test('parseMlsText — a quoted cell containing commas survives intact', () => {
  const { rows } = parseMlsText(csv(row({ SiteInfl: 'Corner, High Traffic, Street Exposure' })));
  assert.equal(rows[0]['Site Influences'], 'Corner, High Traffic, Street Exposure');
});

test('MLS_ONLY_COLUMNS names every field SABRE has no home for', () => {
  const { rows } = parseMlsText(csv(row()));
  for (const c of ['MLS #', 'MLS Date', 'List Price', 'DOM']) {
    assert.ok(MLS_ONLY_COLUMNS.includes(c), c);
    assert.ok(c in rows[0], `${c} present on the parsed row`);
  }
});

test('parseMlsText — the residential export: slashed dates, StreetNum, listings skipped', () => {
  // Layout of the VL/VLWB (residential vacant land) export, 2026-11-27: MM/DD/YYYY dates,
  // StreetNum rather than StreetNumber, and expired/withdrawn/active rows alongside sales.
  const H = 'LINC,Address,Status,DateSold,PriceSold,PriceList,MLS,City,PropType,StreetNum,StreetName';
  const text = [H,
    '001R004287200,554 Berkley Street,S,11/02/2026,255000,249900,202626409,Winnipeg,VLWB,554,Berkley',
    '002R020449000,561 Oakview Avenue,X,,,239900,202626299,Winnipeg,VL,561,Oakview',
    '003R000000100,1 Test Road,W,,,100000,202600001,Winnipeg,VL,1,Test',
  ].join('\n');
  const { rows, skipped } = parseMlsText(text);
  assert.equal(rows.length, 1);
  assert.equal(skipped.unsold, 2, 'expired and withdrawn rows are not comps');
  assert.equal(rows[0]['Sale Dates'], '2026-11-02', 'MM/DD/YYYY becomes ISO');
  assert.equal(rows[0]['MLS Date'], '2026-11-02');
  assert.equal(rows[0]['Street Number'], '554');
});

console.log('');
console.log(`${passed}/${passed + failed} passed`);
if (failed > 0) process.exit(1);
