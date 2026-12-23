// Unit tests for src/lib/urlState.js. Plain-node runner; run with
//   cd web && npm test
// or
//   node test/urlState.test.js
//
// Coverage: empty / malformed / out-of-range params, every schema
// type (string, oneOf, int, bool), round-trip, and schema-shape
// invariants. The schema is the single source of truth for what
// the URL encodes — these tests pin it.

import assert from 'node:assert/strict';
import { encodeState, decodeState, SCHEMA } from '../src/lib/urlState.js';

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

console.log('urlState');

// ---------- empty / blank ----------

test('decodeState — null returns empty object', () => {
  assert.deepEqual(decodeState(null), {});
});

test('decodeState — undefined returns empty object', () => {
  assert.deepEqual(decodeState(undefined), {});
});

test('decodeState — empty string returns empty object', () => {
  assert.deepEqual(decodeState(''), {});
});

test('decodeState — bare ? returns empty object', () => {
  assert.deepEqual(decodeState('?'), {});
});

test('encodeState — null state returns empty string', () => {
  assert.equal(encodeState(null), '');
});

test('encodeState — empty object returns empty string', () => {
  assert.equal(encodeState({}), '');
});

test('encodeState — only null/undefined values returns empty string', () => {
  assert.equal(encodeState({ roll: null, lot: undefined, addressFrom: '' }), '');
});

// ---------- happy-path encode + decode (search inputs) ----------

test('encodeState — single string field (lot)', () => {
  const out = encodeState({ lot: '21-25' });
  assert.equal(new URLSearchParams(out).get('l'), '21-25');
});

test('encodeState — every search input', () => {
  const out = encodeState({
    lot: '21', block: 'A', plan: '129', desc: 'PCL G',
    roll: '12082288000', addressFrom: '100', addressTo: '200',
    addressStreet: 'HARGRAVE', zoning: 'R1', duMode: 'min', duMin: 3,
    suite: '1203', condoUnit: '38', condoPlan: '43498',
  });
  const params = new URLSearchParams(out);
  assert.equal(params.get('l'),  '21');
  assert.equal(params.get('b'),  'A');
  assert.equal(params.get('p'),  '129');
  assert.equal(params.get('d'),  'PCL G');
  assert.equal(params.get('r'),  '12082288000');
  assert.equal(params.get('af'), '100');
  assert.equal(params.get('at'), '200');
  assert.equal(params.get('as'), 'HARGRAVE');
  assert.equal(params.get('z'),  'R1');
  assert.equal(params.get('du'), 'min');
  assert.equal(params.get('dn'), '3');
  assert.equal(params.get('su'), '1203');
  assert.equal(params.get('cu'), '38');
  assert.equal(params.get('cp'), '43498');
});

test('decodeState — every search input round-trip', () => {
  const result = decodeState('l=21&b=A&p=129&d=PCL+G&r=12082288000&af=100&at=200&as=HARGRAVE&z=R1&su=1203&cu=38&cp=43498&du=min&dn=3');
  assert.deepEqual(result, {
    lot: '21', block: 'A', plan: '129', desc: 'PCL G',
    roll: '12082288000', addressFrom: '100', addressTo: '200',
    addressStreet: 'HARGRAVE', zoning: 'R1', suite: '1203', condoUnit: '38',
    condoPlan: '43498', duMode: 'min', duMin: 3,
  });
});

test('decodeState — leading ? tolerated', () => {
  assert.deepEqual(decodeState('?r=123'), { roll: '123' });
});

test('decodeState — comma-separated roll list preserved', () => {
  assert.deepEqual(decodeState('r=12345,67890,11111'), { roll: '12345,67890,11111' });
});

// ---------- overlay toggles ----------

test('encodeState — toggle true emits 1', () => {
  const out = encodeState({ zoningToggle: true });
  assert.equal(new URLSearchParams(out).get('zo'), '1');
});

test('encodeState — toggle false emits 0', () => {
  const out = encodeState({ assessToggle: false });
  assert.equal(new URLSearchParams(out).get('av'), '0');
});

test('decodeState — toggle 1 parses to true', () => {
  assert.deepEqual(decodeState('zo=1'), { zoningToggle: true });
});

test('decodeState — toggle 0 parses to false', () => {
  assert.deepEqual(decodeState('av=0'), { assessToggle: false });
});

test('decodeState — toggle "true" / "false" tolerated', () => {
  assert.deepEqual(decodeState('zo=true&av=false'), {
    zoningToggle: true, assessToggle: false,
  });
});

test('decodeState — toggle non-boolean dropped', () => {
  assert.deepEqual(decodeState('zo=yes'), {});
  assert.deepEqual(decodeState('zo=2'),   {});
});

test('encodeState — every overlay toggle emits its short code', () => {
  const out = encodeState({
    surveyToggle: true,
    assessToggle: false,
    allParcelsToggle: true,
    allSurveyToggle: true,
    dwellingUnitsToggle: true,
    zoningToggle: true,
    trafficToggle: true,
    secondaryPlansToggle: true,
    infillToggle: true,
    mallsCorridorsToggle: true,
    transitToggle: true,
    contamToggle: true,
    dimensionsToggle: true,
  });
  const params = new URLSearchParams(out);
  assert.equal(params.get('sv'), '1');
  assert.equal(params.get('av'), '0');
  assert.equal(params.get('ap'), '1');
  assert.equal(params.get('ay'), '1');
  assert.equal(params.get('dl'), '1');
  assert.equal(params.get('zo'), '1');
  assert.equal(params.get('tr'), '1');
  assert.equal(params.get('sp'), '1');
  assert.equal(params.get('if'), '1');
  assert.equal(params.get('mc'), '1');
  assert.equal(params.get('bt'), '1');
  assert.equal(params.get('cn'), '1');
  assert.equal(params.get('dm'), '1');
});

// ---------- sort ----------

test('decodeState — sortCol + sortDir parsed', () => {
  assert.deepEqual(decodeState('sc=address&sd=desc'), { sortCol: 'address', sortDir: 'desc' });
});

test('decodeState — unknown sortCol dropped', () => {
  assert.deepEqual(decodeState('sc=junk&sd=asc'), { sortDir: 'asc' });
});

test('decodeState — bad sortDir dropped', () => {
  assert.deepEqual(decodeState('sc=roll&sd=sideways'), { sortCol: 'roll' });
});

test('encodeState — every valid sortCol round-trips', () => {
  const cols = [
    'lot', 'block', 'plan', 'desc', 'roll', 'address',
    'zoning', 'zoningPct', 'zoning2', 'area',
    'lat', 'lon', 'value', 'walk', 'flood',
    'saleDate', 'salePrice', 'pricePerSf', 'saleToAsmt',
    'dist', 'useCode', 'livingArea', 'yearBuilt',
    'instrument', 'propertyType', 'groupSize',
  ];
  for (const c of cols) {
    const decoded = decodeState(encodeState({ sortCol: c }));
    assert.deepEqual(decoded, { sortCol: c }, `sortCol=${c} failed`);
  }
});

// ---------- malformed / out-of-range / unknown ----------

test('decodeState — unknown param dropped', () => {
  assert.deepEqual(decodeState('xyz=value&r=12345'), { roll: '12345' });
});

test('decodeState — duMin out of range dropped', () => {
  assert.deepEqual(decodeState('du=min&dn=99999'),   { duMode: 'min' });
});

test('decodeState — duMin negative dropped', () => {
  assert.deepEqual(decodeState('du=min&dn=-1'),      { duMode: 'min' });
});

test('decodeState — duMin non-numeric dropped', () => {
  assert.deepEqual(decodeState('du=min&dn=abc'),     { duMode: 'min' });
});

test('decodeState — duMode rejects values outside [zero, min]', () => {
  assert.deepEqual(decodeState('du=any'), {});
});

test('decodeState — duMode zero accepted', () => {
  assert.deepEqual(decodeState('du=zero'), { duMode: 'zero' });
});

test('decodeState — string over 200 chars dropped', () => {
  const long = 'x'.repeat(201);
  assert.deepEqual(decodeState(`r=${long}`), {});
});

test('decodeState — string of exactly 200 chars kept', () => {
  const ok = 'x'.repeat(200);
  assert.deepEqual(decodeState(`r=${ok}`), { roll: ok });
});

test('decodeState — empty-string value treated as missing', () => {
  assert.deepEqual(decodeState('r=&l=21'), { lot: '21' });
});

test('decodeState — whitespace-only string dropped', () => {
  assert.deepEqual(decodeState('r=%20%20'), {});
});

test('decodeState — malformed URL query handled gracefully', () => {
  let threw = false;
  try { decodeState('r=%E0%A4'); } catch { threw = true; }
  assert.equal(threw, false);
});

// ---------- round-trip ----------

test('round-trip — full state survives encode + decode', () => {
  const state = {
    lot: '21-25', block: 'A', plan: '129', desc: 'PCL G',
    roll: '12082288000,12082288100',
    addressFrom: '100', addressTo: '200', addressStreet: 'HARGRAVE',
    zoning: 'R1', duMode: 'min', duMin: 5,
    surveyToggle: true,
    assessToggle: false,
    allParcelsToggle: true,
    allSurveyToggle: true,
    dwellingUnitsToggle: true,
    zoningToggle: true,
    trafficToggle: true,
    secondaryPlansToggle: true,
    infillToggle: true,
    mallsCorridorsToggle: true,
    transitToggle: true,
    contamToggle: true,
    dimensionsToggle: true,
    neighbourhoodsMode: 'individual',
    sortCol: 'address',
    sortDir: 'desc',
  };
  const encoded = encodeState(state);
  const decoded = decodeState(encoded);
  assert.deepEqual(decoded, state);
});

test('round-trip — empty state survives', () => {
  const encoded = encodeState({});
  assert.equal(encoded, '');
  assert.deepEqual(decodeState(encoded), {});
});

test('round-trip — partial state preserves only set keys', () => {
  const state = { roll: '12345', sortCol: 'area', sortDir: 'asc' };
  const encoded = encodeState(state);
  const decoded = decodeState(encoded);
  assert.deepEqual(decoded, state);
});

test('round-trip — special chars in address street encoded + decoded', () => {
  const state = { addressStreet: 'ROUGE BAY' };
  const encoded = encodeState(state);
  assert.ok(encoded.includes('%20') || encoded.includes('+'));
  const decoded = decodeState(encoded);
  assert.deepEqual(decoded, state);
});

test('encodeState — extra / unknown keys silently ignored', () => {
  const out = encodeState({ roll: '12345', nonsense: 'value', another: 42 });
  const params = new URLSearchParams(out);
  assert.equal(params.get('r'), '12345');
  assert.equal(params.size, 1);
});

// ---------- schema sanity ----------

test('SCHEMA — every entry has param, validate, format', () => {
  for (const [key, def] of Object.entries(SCHEMA)) {
    assert.ok(typeof def.param === 'string' && def.param.length > 0, `${key} missing param`);
    assert.ok(typeof def.validate === 'function', `${key} missing validate`);
    assert.ok(typeof def.format === 'function', `${key} missing format`);
  }
});

test('SCHEMA — param keys are unique', () => {
  const seen = new Set();
  for (const def of Object.values(SCHEMA)) {
    assert.ok(!seen.has(def.param), `Duplicate param key: ${def.param}`);
    seen.add(def.param);
  }
});

test('SCHEMA — has exactly 76 entries (16 inputs + 33 toggles + 1 development-permits kind + 1 heritage list + 1 traffic source + 1 Multi-Family threshold + 2 new-plans lot bounds + 1 new-development years + 1 new-condos kind + 2 public-notices parcel bounds + 1 public-notices years + 1 public-notices source + 1 redevelopment years (legacy) + 1 redevelopment focus + 1 redevelopment area + 1 redevelopment homes + 1 neighbourhoods-mode + 1 zoning-changes-mode + 2 sort + 1 tab + 2 numbering + 1 locator pin + 1 subjectRoll + 1 salesN1 + 1 salesRadiusKm)', () => {
  assert.equal(Object.keys(SCHEMA).length, 76);
});

test('encodeState / decodeState — Public Notices & Rezonings toggle and years round-trip (nz, py)', () => {
  const out = encodeState({ publicNoticesToggle: true, publicNoticesYears: '10' });
  const params = new URLSearchParams(out);
  assert.equal(params.get('nz'), '1');
  assert.equal(params.get('py'), '10');
  const back = decodeState(out);
  assert.equal(back.publicNoticesToggle, true);
  assert.equal(back.publicNoticesYears, '10');
  assert.equal(decodeState('py=7').publicNoticesYears, undefined);
  assert.equal(decodeState('ps=bylaw').publicNoticesSource, 'bylaw');
  assert.equal(decodeState('ps=both').publicNoticesSource, undefined);
  assert.equal(new URLSearchParams(encodeState({ publicNoticesSource: 'notice' })).get('ps'), 'notice');
  assert.equal(new URLSearchParams(encodeState({ newPlansToggle: true })).get('np'), '1');
  assert.equal(decodeState('np=1').newPlansToggle, true);
  const lots = new URLSearchParams(encodeState({ newPlansLotsMin: 2, newPlansLotsMax: 9 }));
  assert.equal(lots.get('nl'), '2');
  assert.equal(lots.get('nx'), '9');
  assert.equal(decodeState('nl=10&nx=0').newPlansLotsMin, 10);
  assert.equal(decodeState('nl=10&nx=0').newPlansLotsMax, undefined);
  const pp = new URLSearchParams(encodeState({ publicNoticesParcelsMin: 2, publicNoticesParcelsMax: 5 }));
  assert.equal(pp.get('pa'), '2');
  assert.equal(pp.get('pb'), '5');
  assert.equal(decodeState('pa=3').publicNoticesParcelsMin, 3);
  assert.equal(new URLSearchParams(encodeState({ newPlansYears: '1' })).get('ny'), '1');
  assert.equal(decodeState('ny=all').newPlansYears, 'all');
  assert.equal(decodeState('rf=multi-nonres').redevFocus, 'multi-nonres');
  assert.equal(decodeState('rf=junk').redevFocus, undefined);
  assert.equal(decodeState('ra=2').redevArea, '2');
  assert.equal(decodeState('ra=cluster-1').redevArea, undefined);
  assert.equal(decodeState('nc=1&ck=townhouse').newCondosKind, 'townhouse');
  assert.equal(decodeState('ny=5').newPlansYears, '5');
});

test('encodeState / decodeState — Development Permits and Historical Resources round-trip (dv, dw, hr, hs)', () => {
  const state = { devPermitsToggle: true, devPermitsShow: 'use', heritageToggle: true, heritageShow: 'listed' };
  assert.deepEqual(decodeState(encodeState(state)), state);
  assert.equal(decodeState('dw=all').devPermitsShow, undefined);
  assert.equal(decodeState('hs=both').heritageShow, undefined);
});

test('encodeState / decodeState — Airport Area, Downtown Boundary, Transit Walkshed, CentrePort and District Planners toggles round-trip (aa, db, ws, cpw, dp)', () => {
  // Regression: airportToggle was captured by main.js but absent from the
  // schema, so ?aa= never existed and the overlay did not survive a reload.
  const state = { airportToggle: true, ourWpgToggle: true, downtownToggle: true, transitWalkshedToggle: true, centrePortToggle: true, districtPlannersToggle: true };
  const out = encodeState(state);
  const params = new URLSearchParams(out);
  assert.equal(params.get('aa'), '1');
  assert.equal(params.get('ow'), '1');
  assert.equal(params.get('db'), '1');
  assert.equal(params.get('ws'), '1');
  assert.equal(params.get('cpw'), '1');
  assert.equal(params.get('dp'), '1');
  assert.deepEqual(decodeState(out), state);
});

test('decodeState — the PUCS filter round-trips', () => {
  assert.deepEqual(decodeState('pu=cat%3AMulti-Family'), { pucs: 'cat:Multi-Family' });
  assert.deepEqual(decodeState(encodeState({ pucs: 'code:RESMC' })), { pucs: 'code:RESMC' });
});

test('the retired rise param is no longer honoured', () => {
  // The Rise FILTER was removed (the Rise column stays), so an old shared
  // link carrying ?rise= must decode to nothing rather than to a key
  // applyUrlState no longer knows how to apply.
  assert.deepEqual(decodeState('?rise=low'), {});
  assert.deepEqual(decodeState('?rise=mid'), {});
});

test('numberingOrder ("Entry order") round-trips as the no param', () => {
  assert.equal(encodeState({ numberingOrder: true }), 'no=1');
  assert.deepEqual(decodeState('?no=1'), { numberingOrder: true });
  assert.deepEqual(decodeState('?no=0'), { numberingOrder: false });
  assert.deepEqual(decodeState('?no=maybe'), {});
  // Both numbering params together, in schema order.
  assert.equal(encodeState({ numberingToggle: true, numberingOrder: true }), 'nu=1&no=1');
});

test('numberingToggle round-trips as the nu param', () => {
  assert.equal(encodeState({ numberingToggle: true }), 'nu=1');
  assert.deepEqual(decodeState('?nu=1'), { numberingToggle: true });
  assert.deepEqual(decodeState('?nu=0'), { numberingToggle: false });
  assert.deepEqual(decodeState('?nu=maybe'), {});
});

test('pinToggle ("Locator: Pin") round-trips as the pn param', () => {
  assert.equal(encodeState({ pinToggle: true }), 'pn=1');
  assert.deepEqual(decodeState('?pn=1'), { pinToggle: true });
  assert.deepEqual(decodeState('?pn=maybe'), {});
});

// ---------- neighbourhoodsMode (3-state cycle) ----------

test('decodeState — neighbourhoodsMode=clusters accepted', () => {
  assert.deepEqual(decodeState('nh=clusters'), { neighbourhoodsMode: 'clusters' });
});

test('decodeState — neighbourhoodsMode=individual accepted', () => {
  assert.deepEqual(decodeState('nh=individual'), { neighbourhoodsMode: 'individual' });
});

test('decodeState — neighbourhoodsMode=off dropped (default state)', () => {
  assert.deepEqual(decodeState('nh=off'), {});
});

test('decodeState — neighbourhoodsMode=junk dropped', () => {
  assert.deepEqual(decodeState('nh=junk'), {});
});

test('round-trip — neighbourhoodsMode=clusters survives', () => {
  const state = { neighbourhoodsMode: 'clusters', roll: '12345' };
  assert.deepEqual(decodeState(encodeState(state)), state);
});

// ---------- subjectRoll (Phase 7 fu2) ----------

test('decodeState — subjectRoll accepted', () => {
  assert.deepEqual(decodeState('sr=12345678900'), { subjectRoll: '12345678900' });
});

test('decodeState — subjectRoll preserves 10-digit form (normalize is client-side)', () => {
  assert.deepEqual(decodeState('sr=6070731000'), { subjectRoll: '6070731000' });
});

test('round-trip — tab + subjectRoll together', () => {
  const state = { tab: 'sales', subjectRoll: '14030927000' };
  assert.deepEqual(decodeState(encodeState(state)), state);
});

// ---------- tab (Phase 7) ----------

test('decodeState — tab=sales accepted', () => {
  assert.deepEqual(decodeState('t=sales'), { tab: 'sales' });
});

test('decodeState — tab=property accepted', () => {
  assert.deepEqual(decodeState('t=property'), { tab: 'property' });
});

test('decodeState — tab=unknown dropped', () => {
  assert.deepEqual(decodeState('t=junk'), {});
});

test('round-trip — tab=sales survives', () => {
  const state = { tab: 'sales', roll: '12345' };
  assert.deepEqual(decodeState(encodeState(state)), state);
});

test('salesN1 — matched/unmatched round-trip; the default and garbage stay out', () => {
  assert.equal(new URLSearchParams(encodeState({ salesN1: 'unmatched' })).get('n1'), 'unmatched');
  assert.deepEqual(decodeState('n1=matched'), { salesN1: 'matched' });
  assert.deepEqual(decodeState('n1=bogus'), {});
  // 'any' is the default — never emitted, never accepted as state.
  assert.deepEqual(decodeState('n1=any'), {});
  assert.equal(encodeState({}), '');
});

console.log('');
console.log(`${passed}/${passed + failed} passed`);
if (failed > 0) process.exit(1);
