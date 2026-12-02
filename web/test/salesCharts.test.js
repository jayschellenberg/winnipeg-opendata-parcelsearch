// Unit tests for src/lib/salesCharts.js — the maths behind the
// land-sales charts. Plain-node runner; run with `npm test` or
// `node test/salesCharts.test.js`.

import assert from 'node:assert/strict';
import {
  isLandUseCode, saleRecordsFromRows, fitLinear, niceScale,
  dotRadius, median, annualTrendPct,
} from '../src/lib/salesCharts.js';

let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
    passed += 1;
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${err.message}`);
    failed += 1;
  }
}

console.log('salesCharts');

test('isLandUseCode — the V prefix, plus CNVAC', () => {
  for (const c of ['VRES1', 'VCOMM', 'VINDU', 'VAGRI', 'VAPRK', 'VRES2', 'CNVAC', 'vcomm']) {
    assert.equal(isLandUseCode(c), true, c);
  }
  assert.equal(isLandUseCode('VNEW9'), true, 'a future V-code counts without a code change');
  assert.equal(isLandUseCode('RESMC'), false);
  assert.equal(isLandUseCode('CNRES'), false);
  assert.equal(isLandUseCode(''), false);
  assert.equal(isLandUseCode(null), false);
});

function row(p) {
  return { assess: { properties: { _saleInstrument: 'I1', _salePrice: 100000, _saleDate: '2026-01-15', ...p } } };
}

test('isLandUseCode — the live roll publishes "CODE - NAME", and that must still match', () => {
  // The V-prefix test survived the suffixed form by accident; the CNVAC
  // equality test did not, so a condo-vacant sale carrying the live
  // roll's own string silently dropped off the land charts.
  assert.equal(isLandUseCode('CNVAC - CONDO VACANT'), true);
  assert.equal(isLandUseCode('VRES1 - VACANT RESIDENTIAL 1'), true);
  assert.equal(isLandUseCode('RESSD - DETACHED SINGLE DWELLING'), false);
});

test('saleRecordsFromRows — isLand follows the permit-corrected category', () => {
  // The charts and the grid must not disagree about what land is. The
  // category carries two things the raw code cannot: an already-built
  // sale is no longer Land, and a teardown — an improved-coded sale that
  // in fact bought a lot — now is.
  const [built] = saleRecordsFromRows([row({
    _saleInstrument: 'B', _saleUseCode: 'VRES1', _saleCategory: 'Residential',
  })]);
  assert.equal(built.isLand, false, 'a vacant code re-categorised out of Land is not land');

  const [teardown] = saleRecordsFromRows([row({
    _saleInstrument: 'T', _saleUseCode: 'RESSD', _saleCategory: 'Land',
  })]);
  assert.equal(teardown.isLand, true, 'a teardown IS a land sale whatever the use code says');

  // A payload from a tab opened before the category shipped has no
  // _saleCategory at all; it must still classify rather than go blank.
  const [legacy] = saleRecordsFromRows([row({ _saleInstrument: 'L', _saleUseCode: 'VCOMM' })]);
  assert.equal(legacy.isLand, true, 'falls back to the use code');
});

test('saleRecordsFromRows — one point per SALE, not per parcel', () => {
  // A three-parcel assembly is one transaction; charting it three times
  // would triple its weight in every trendline.
  const recs = saleRecordsFromRows([
    row({ _saleInstrument: 'A', roll_number: '1' }),
    row({ _saleInstrument: 'A', roll_number: '2' }),
    row({ _saleInstrument: 'A', roll_number: '3' }),
    row({ _saleInstrument: 'B', roll_number: '4' }),
  ]);
  assert.equal(recs.length, 2);
  assert.deepEqual(recs.map((r) => r.instrument).sort(), ['A', 'B']);
});

test('saleRecordsFromRows — sales with no usable price are dropped', () => {
  const recs = saleRecordsFromRows([
    row({ _saleInstrument: 'A', _salePrice: null }),
    row({ _saleInstrument: 'B', _salePrice: 0 }),
    row({ _saleInstrument: 'C', _salePrice: 250000 }),
  ]);
  assert.deepEqual(recs.map((r) => r.instrument), ['C']);
});

test('saleRecordsFromRows — carries the land metrics and the land verdict', () => {
  const [r] = saleRecordsFromRows([row({
    _salePrice: 200000, _saleAcres: 0.5, _pricePerSf: 10,
    _pricePerAcre: 400000, _pricePerLot: 100000,
    _saleUseCode: 'VCOMM', _saleGroupSize: 2, _farFlung: true,
  })]);
  assert.equal(r.acres, 0.5);
  assert.equal(r.pricePerAcre, 400000);
  assert.equal(r.pricePerLot, 100000);
  assert.equal(r.lots, 2);
  assert.equal(r.isLand, true);
  assert.equal(r.farFlung, true);
  // landSf is recovered from price ÷ $/sf, so the size axis works
  // without the raw figure being re-sent.
  assert.equal(r.landSf, 20000);
});

test('saleRecordsFromRows — the already-built verdict rides through to the charts', () => {
  // Land charts drop these by default: a vacant use code with a
  // new-build permit closed well before the sale is a finished house,
  // and its $/lot-sf is a house rate that drags the land trend upward.
  const [built] = saleRecordsFromRows([row({ _saleUseCode: 'VRES1', _buildVerdict: 'already-built' })]);
  assert.equal(built.alreadyBuilt, true);

  // Construction that STARTED at or after the sale means the sale
  // itself bought bare land — a genuine comp, which stays.
  const [after] = saleRecordsFromRows([row({ _saleUseCode: 'VRES1', _buildVerdict: 'land-then-built' })]);
  assert.equal(after.alreadyBuilt, false);

  // No permit evidence loaded at all must not read as "built".
  const [none] = saleRecordsFromRows([row({ _saleUseCode: 'VRES1' })]);
  assert.equal(none.alreadyBuilt, false);
});

test('saleRecordsFromRows — an unparseable date leaves date null, not NaN', () => {
  const [r] = saleRecordsFromRows([row({ _saleDate: 'pending' })]);
  assert.equal(r.date, null);
});

test('fitLinear — recovers a known line exactly', () => {
  const fit = fitLinear([{ x: 0, y: 1 }, { x: 1, y: 3 }, { x: 2, y: 5 }]);
  assert.equal(fit.slope, 2);
  assert.equal(fit.intercept, 1);
  assert.equal(fit.r2, 1);
  assert.equal(fit.predict(3), 7);
});

test('fitLinear — refuses a fit it cannot make', () => {
  assert.equal(fitLinear([]), null);
  assert.equal(fitLinear([{ x: 1, y: 1 }]), null, 'one point is not a trend');
  assert.equal(fitLinear([{ x: 5, y: 1 }, { x: 5, y: 9 }]), null, 'no x-variance is one date, not a trend');
  assert.equal(fitLinear([{ x: 1, y: NaN }, { x: 2, y: 3 }]), null, 'non-finite points are dropped first');
});

test('fitLinear — r2 reports a poor fit as poor', () => {
  const fit = fitLinear([{ x: 0, y: 5 }, { x: 1, y: 1 }, { x: 2, y: 6 }, { x: 3, y: 2 }]);
  assert.ok(fit.r2 < 0.3, `expected a weak fit, got r2=${fit.r2}`);
});

test('niceScale — round bounds that contain the data', () => {
  const s = niceScale(3, 87);
  assert.ok(s.min <= 3 && s.max >= 87);
  assert.ok(s.ticks.length >= 2);
  assert.equal(s.ticks[0], s.min);
  assert.equal(s.ticks.at(-1), s.max);
});

test('niceScale — a flat series still gets a usable range', () => {
  const s = niceScale(50, 50);
  assert.ok(s.max > s.min, 'zero span would divide by zero when plotting');
});

test('niceScale — non-finite input degrades instead of throwing', () => {
  const s = niceScale(NaN, 10);
  assert.ok(Number.isFinite(s.min) && Number.isFinite(s.max));
});

test('dotRadius shrinks as the set grows', () => {
  assert.ok(dotRadius(10) > dotRadius(100));
  assert.ok(dotRadius(100) > dotRadius(500));
});

test('median — odd, even, and empty', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.equal(median([]), null);
  assert.equal(median([1, NaN, 3]), 2, 'non-finite values are ignored');
});

test('annualTrendPct — slope per ms becomes a readable %/yr', () => {
  const YEAR = 365.25 * 24 * 60 * 60 * 1000;
  // +$10/sf per year against a $100 median = +10%/yr.
  const pct = annualTrendPct({ slope: 10 / YEAR }, 100);
  assert.ok(Math.abs(pct - 10) < 1e-6, `got ${pct}`);
  assert.equal(annualTrendPct(null, 100), null);
  assert.equal(annualTrendPct({ slope: 1 }, 0), null, 'no median means no percentage');
});

console.log('');
// --- time adjustment and trim (ported from Manitoba, 2026-12-02) ---
const SC = await import('../src/lib/salesCharts.js');
const DAY = 86400000;
test('timeAdjustLog carries a value by exp(slope × days); a missing date leaves it nominal', () => {
  const per = Math.log(1.1) / 365;   // +10% a year
  const v = SC.timeAdjustLog(100, 0, per, 365 * DAY);
  assert.ok(Math.abs(v - 110) < 1e-9);
  assert.equal(SC.timeAdjustLog(100, NaN, per, 365 * DAY), 100);
  assert.equal(SC.timeAdjustLog(0, 0, per, DAY), null);
});
test('logTrend exposes its slope per day, so the trend it draws is the one applied', () => {
  const pts = [0, 365, 730, 1095].map((d, i) => ({ x: d * DAY, y: 100 * 1.05 ** i * (i % 2 ? 1.001 : 0.999) }));
  const lt = SC.logTrend(pts);
  assert.ok(Math.abs(Math.exp(lt.perDay * 365) - 1 - lt.pctPerYear) < 1e-12);
});
test('a stated rate: "5" and "0.05" agree; blank and zero mean none; clamped at zero', () => {
  assert.equal(SC.normalizeOverrideRate('5'), 0.05);
  assert.equal(SC.normalizeOverrideRate(0.05), 0.05);
  assert.equal(SC.normalizeOverrideRate(''), null);
  assert.equal(SC.normalizeOverrideRate('0'), null);
  assert.ok(Math.abs(SC.timeAdjustStated(100, 0, 0.05, 365 * DAY) - 105) < 1e-9);
  assert.equal(SC.timeAdjustStated(100, 0, -0.5, 4 * 365 * DAY), 0);
});
test('quantile7 matches R type 7', () => {
  assert.equal(SC.quantile7([1, 2, 3, 4], 0.5), 2.5);
  assert.equal(SC.quantile7([10, 20, 30, 40, 50], 0.05), 12);
  assert.equal(SC.quantile7([], 0.5), null);
});
test('percentileTrim: by instrument, on the nominal field, off below six sales', () => {
  const recs = [1, 2, 3, 4, 5, 6, 7, 8, 9, 100].map((v, i) => ({ instrument: `I${i}`, pricePerSf: v }));
  const t = SC.percentileTrim(recs, 'pricePerSf', 5, 95);
  assert.equal(t.applied, true);
  assert.equal(t.removed, 2, 'one off each end');
  assert.ok(!t.keep.has('I0') && !t.keep.has('I9'));
  const few = SC.percentileTrim(recs.slice(0, 5), 'pricePerSf', 5, 95);
  assert.equal(few.applied, false);
  assert.equal(few.keep.size, 5);
  assert.equal(SC.percentileTrim(recs, 'pricePerSf', 90, 10).applied, false, 'a band that is not a band');
});

console.log(`${passed}/${passed + failed} passed`);
if (failed > 0) process.exit(1);

// --- the Water tab's inputs (2026-12-02) ---------------------------------
{
  const row = (roll, influences, loaded = true) => ({ assess: { properties: {
    roll_number: roll, _saleInstrument: 'W1', _saleDate: '2024-05-01', _salePrice: 100000, _pricePerSf: 10,
    property_influences: influences, _waterLoaded: loaded,
  } } });
  const recs = saleRecordsFromRows([row('1', 'PARK'), row('2', 'RED RIVER ADJACENT')]);
  assert.equal(recs.length, 1, 'still one point per sale');
  assert.deepEqual(recs[0].waters, ['PARK', 'RED RIVER ADJACENT'], 'every member parcel\'s water field');
  assert.equal(recs[0].waterLoaded, true);
  const partial = saleRecordsFromRows([row('1', undefined, true), row('2', undefined, false)]);
  assert.equal(partial[0].waterLoaded, false, 'one unfetched member makes the sale unknown');
  console.log('  ✓ saleRecordsFromRows: water field from every member, loaded only if all were');
}
