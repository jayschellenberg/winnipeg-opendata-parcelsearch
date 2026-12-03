// Unit tests for the pure query-clause + geometry-join helpers in
// src/soda.js. Plain-node runner; run with
//   cd web && npm test
// or
//   node test/soda.test.js
//
// These are characterization tests: they pin the behaviour of the
// functions that define search correctness so a refactor or "simplify"
// pass can't silently change them — the way commit 1348c06 silently
// removed fetchSoda's retry loop.

import assert from 'node:assert/strict';
import {
  parcelsOverlap,
  joinSurveyWithAssessment,
  joinAssessmentWithSurvey,
  filterMatchedSurveys,
  filterMatchedAssessments,
  computePartialSurveyIds,
  mergeSurveyFeatures,
  rollClause,
  normalizeRoll,
  buildAddressClauses,
  normalizeStreetQuery,
  zoningClause,
  suiteClause,
  condoUnitClause,
  condoPlanClause,
  isUsableCitywideFc,
} from '../src/soda.js';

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

console.log('soda');

// ---------- fixtures ----------

// Axis-aligned square polygon Feature: lower-left corner (minLon, minLat),
// side length `size` in degrees.
function square(minLon, minLat, size, properties = {}) {
  return {
    type: 'Feature',
    properties,
    geometry: {
      type: 'Polygon',
      coordinates: [[
        [minLon, minLat],
        [minLon + size, minLat],
        [minLon + size, minLat + size],
        [minLon, minLat + size],
        [minLon, minLat],
      ]],
    },
  };
}

function surveyFeat(id, lot, block, plan, description = '') {
  return square(0, 0, 1, { id, lot, block, plan, description });
}

// ---------- parcelsOverlap ----------

test('parcelsOverlap — assessment centroid inside survey (duplex case) → true', () => {
  const survey = square(0, 0, 10);
  const assess = square(2, 2, 2, { centroid_lat: 3, centroid_lon: 3 });
  assert.equal(parcelsOverlap(survey, assess), true);
});

test('parcelsOverlap — survey bbox center inside assessment (downtown case) → true', () => {
  // Small lot inside a big building footprint whose own centroid sits
  // elsewhere in the footprint (NOT inside this lot) — only the
  // survey-center-in-assessment direction can match.
  const survey = square(2, 2, 2);
  const assess = square(0, 0, 10, { centroid_lat: 8, centroid_lon: 8 });
  assert.equal(parcelsOverlap(survey, assess), true);
});

test('parcelsOverlap — adjacent parcels sharing an edge → false (the booleanIntersects bug)', () => {
  const survey = square(0, 0, 2);
  const assess = square(2, 0, 2, { centroid_lat: 1, centroid_lon: 3 });
  assert.equal(parcelsOverlap(survey, assess), false);
});

test('parcelsOverlap — missing centroid props falls back to polygon intersection', () => {
  const survey = square(2, 2, 2);
  const containing = square(0, 0, 10);   // no centroid_lat / centroid_lon
  const disjoint = square(20, 20, 2);    // no centroid_lat / centroid_lon
  assert.equal(parcelsOverlap(survey, containing), true);
  assert.equal(parcelsOverlap(survey, disjoint), false);
});

test('parcelsOverlap — centroid prop outside the roll footprint still matches by centroid', () => {
  // The bbox prefilter must test the centroid against the SURVEY box, not
  // require the two polygons' boxes to overlap.
  const survey = square(20, 20, 2);
  const assess = square(0, 0, 2, { centroid_lat: 21, centroid_lon: 21 });
  assert.equal(parcelsOverlap(survey, assess), true);
});

// ---------- mergeSurveyFeatures ----------

test('mergeSurveyFeatures — empty → null; single non-partial passes through unchanged', () => {
  assert.equal(mergeSurveyFeatures([]), null);
  const f = surveyFeat(1, '7', '2', '129');
  assert.equal(mergeSurveyFeatures([f]), f);
});

test('mergeSurveyFeatures — single partial lot gets "(partial)" suffix without mutating the input', () => {
  const f = surveyFeat(1, '7', '2', '129');
  const merged = mergeSurveyFeatures([f], new Set([1]));
  assert.equal(merged.properties.lot, '7 (partial)');
  assert.equal(f.properties.lot, '7');
});

test('mergeSurveyFeatures — sequential numeric lots collapse into ranges', () => {
  const fs = ['21', '22', '23', '25'].map((lot, i) => surveyFeat(i, lot, '1', '129'));
  const merged = mergeSurveyFeatures(fs);
  assert.equal(merged.properties.lot, '21-23, 25');
  assert.equal(merged.properties.plan, '129');
  assert.equal(merged.properties.block, '1');
});

test('mergeSurveyFeatures — multi-plan merge annotates each group with its plan', () => {
  const fs = [
    surveyFeat(1, '21', '1', '129'),
    surveyFeat(2, '22', '1', '129'),
    surveyFeat(3, '39', '1', '24208'),
    surveyFeat(4, '41', '1', '24208'),
  ];
  const merged = mergeSurveyFeatures(fs);
  assert.equal(merged.properties.lot, '21-22 (Pl 129); 39, 41 (Pl 24208)');
  assert.equal(merged.properties.plan, '129, 24208');
});

test('mergeSurveyFeatures — partial lots are broken out of ranges individually', () => {
  const fs = [
    surveyFeat(1, '21', '1', '129'),
    surveyFeat(2, '22', '1', '129'),
    surveyFeat(3, '23', '1', '129'),
  ];
  const merged = mergeSurveyFeatures(fs, new Set([3]));
  assert.equal(merged.properties.lot, '21-22, 23 (partial)');
});

test('mergeSurveyFeatures — non-numeric lots fall back to a natural-sorted list', () => {
  const fs = [
    surveyFeat(1, 'RL10', '', '40'),
    surveyFeat(2, '2', '', '40'),
  ];
  const merged = mergeSurveyFeatures(fs);
  assert.equal(merged.properties.lot, '2, RL10');
});

// ---------- rollClause ----------

test('rollClause — empty input → null', () => {
  assert.equal(rollClause(''), null);
  assert.equal(rollClause(null), null);
});

test('rollClause — single token keeps the historical partial-LIKE behaviour', () => {
  assert.equal(rollClause('300'), "upper(roll_number) like '%300%'");
});

test('rollClause — single token escapes SoQL single quotes', () => {
  assert.equal(rollClause("O'B"), "upper(roll_number) like '%O''B%'");
});

test('rollClause — multi-token list → exact IN with 11-digit zero-padding', () => {
  assert.equal(
    rollClause('1000001000, 3093017710'),
    "roll_number IN ('01000001000','03093017710')"
  );
});

test('rollClause — tolerates tabs / newlines / semicolons as separators', () => {
  assert.equal(
    rollClause('1000001000\t3093017710;13052686500\n2000002000'),
    "roll_number IN ('01000001000','03093017710','13052686500','02000002000')"
  );
});

test('rollClause — ampersand delimiter (with or without spaces) lists both rolls', () => {
  assert.equal(
    rollClause('03031870000 & 3031865000'),
    "roll_number IN ('03031870000','03031865000')"
  );
  assert.equal(
    rollClause('03031870000&3031865000'),
    "roll_number IN ('03031870000','03031865000')"
  );
});

test('rollClause — multi-token input with no digits anywhere → null', () => {
  assert.equal(rollClause('abc, def'), null);
});

test('rollClause — hard cap at 500 rolls', () => {
  const rolls = Array.from({ length: 501 }, (_, i) => String(10000000000 + i));
  const clause = rollClause(rolls.join(','));
  const quoted = (clause.match(/'/g) || []).length / 2;
  assert.equal(quoted, 500);
});

// ---------- normalizeRoll ----------

test('normalizeRoll — pads 10-digit rolls to the 11-digit canonical form', () => {
  assert.equal(normalizeRoll('6070731000'), '06070731000');
});

test('normalizeRoll — strips formatting before padding', () => {
  assert.equal(normalizeRoll('01-000-001-000'), '01000001000');
});

test('normalizeRoll — 11+ digit values pass through unchanged', () => {
  assert.equal(normalizeRoll('13052686500'), '13052686500');
  assert.equal(normalizeRoll('130526865001'), '130526865001');
});

test('normalizeRoll — no digits → null', () => {
  assert.equal(normalizeRoll('abc'), null);
  assert.equal(normalizeRoll(''), null);
});

// ---------- buildAddressClauses ----------

test('buildAddressClauses — equal From and To → exact street_number match', () => {
  assert.deepEqual(
    buildAddressClauses({ addressFrom: '100', addressTo: '100', addressStreet: '' }),
    ['street_number = 100']
  );
});

test('buildAddressClauses — From < To → closed range', () => {
  assert.deepEqual(
    buildAddressClauses({ addressFrom: '100', addressTo: '200', addressStreet: '' }),
    ['street_number BETWEEN 100 AND 200']
  );
});

test('buildAddressClauses — reversed bounds are normalised to min..max', () => {
  assert.deepEqual(
    buildAddressClauses({ addressFrom: '200', addressTo: '100', addressStreet: '' }),
    ['street_number BETWEEN 100 AND 200']
  );
});

test('buildAddressClauses — open-ended bounds', () => {
  assert.deepEqual(
    buildAddressClauses({ addressFrom: '100', addressTo: '', addressStreet: '' }),
    ['street_number >= 100']
  );
  assert.deepEqual(
    buildAddressClauses({ addressFrom: '', addressTo: '200', addressStreet: '' }),
    ['street_number <= 200']
  );
});

// The column side strips apostrophes + periods via nested SoQL replace()
// (d4mq-wa44 stores "ST MARY'S", cam2-ii3u "ST MARYS", 143 rows carry
// periods) so punctuation variants match both datasets.
const STREET_COL = "upper(replace(replace(street_name,'''',''),'.',''))";

test('buildAddressClauses — street match is punctuation-insensitive on both sides', () => {
  assert.deepEqual(
    buildAddressClauses({ addressFrom: '', addressTo: '', addressStreet: "O'Brien" }),
    [`${STREET_COL} like '%OBRIEN%'`]
  );
});

test('buildAddressClauses — a picked street matches exactly, not as a substring', () => {
  // CHARLES picked from the typeahead must not also return ST CHARLES.
  assert.deepEqual(
    buildAddressClauses({ addressStreet: 'CHARLES', addressStreetExact: true }),
    [`${STREET_COL} = 'CHARLES'`]
  );
  // Exact keeps the name whole (no trailing-type truncation) and folds
  // punctuation the same way the column does.
  assert.deepEqual(
    buildAddressClauses({ addressStreet: "ST MARY'S", addressStreetExact: true }),
    [`${STREET_COL} = 'ST MARYS'`]
  );
  // A name ending in a type word reads either way: the whole name (ELM
  // PARK) or the name plus that type, whichever the roll has.
  assert.deepEqual(
    buildAddressClauses({ addressStreet: 'ELM PARK', addressStreetExact: true }),
    [`(${STREET_COL} = 'ELM PARK' OR (${STREET_COL} = 'ELM' AND upper(street_type) in ('PARK', 'PK')))`]
  );
});

test('buildAddressClauses — a street type narrows to that type, in both datasets spellings', () => {
  // Picked from the per-type rows.
  assert.deepEqual(
    buildAddressClauses({ addressStreet: 'VICTORIA AVENUE', addressStreetExact: true }),
    [`(${STREET_COL} = 'VICTORIA AVENUE' OR (${STREET_COL} = 'VICTORIA' AND upper(street_type) in ('AVENUE', 'AVE', 'AV')))`]
  );
  // Typed, abbreviated.
  assert.deepEqual(
    buildAddressClauses({ addressStreet: 'Victoria Cres' }),
    [`(${STREET_COL} like '%VICTORIA%' AND upper(street_type) in ('CRESCENT', 'CRES', 'CRESC'))`]
  );
  // No type typed: every type, as before.
  assert.deepEqual(buildAddressClauses({ addressStreet: 'Victoria' }), [`${STREET_COL} like '%VICTORIA%'`]);
});

test('buildAddressClauses — number + street compose; garbage numbers are ignored', () => {
  assert.deepEqual(
    buildAddressClauses({ addressFrom: '12', addressTo: '', addressStreet: 'Main' }),
    ['street_number >= 12', `${STREET_COL} like '%MAIN%'`]
  );
  assert.deepEqual(
    buildAddressClauses({ addressFrom: 'abc', addressTo: '-5', addressStreet: '' }),
    []
  );
});

test('buildAddressClauses — unit-address form "3-456" searches street number 456, not 3', () => {
  // Winnipeg unit addresses read "3-456 Main St"; street_number is the
  // trailing part (the unit lives in unit_number / full_address). parseInt
  // used to answer 3 and search the wrong block entirely.
  assert.deepEqual(
    buildAddressClauses({ addressFrom: '3-456', addressTo: '', addressStreet: '' }),
    ['street_number >= 456']
  );
  assert.deepEqual(
    buildAddressClauses({ addressFrom: '3-456', addressTo: '3-456', addressStreet: '' }),
    ['street_number = 456']
  );
});

// ---------- normalizeStreetQuery ----------
// Every input in this matrix returned 0 rows against the live API before
// normalization (audit F4) despite matching 185-1,029 real parcels. Each
// rule only widens the substring LIKE, so normalization can never hide a
// match that the raw input would have found.

test('normalizeStreetQuery — the audit zero-result matrix now normalizes to matchable names', () => {
  assert.equal(normalizeStreetQuery("St. Mary's Rd"), 'ST MARYS');
  assert.equal(normalizeStreetQuery("St Mary's"), 'ST MARYS');
  assert.equal(normalizeStreetQuery('St Marys'), 'ST MARYS');
  assert.equal(normalizeStreetQuery('Saint Marys Road'), 'ST MARYS');
  assert.equal(normalizeStreetQuery('Portage Ave'), 'PORTAGE');
  assert.equal(normalizeStreetQuery('Portage Avenue'), 'PORTAGE');
  assert.equal(normalizeStreetQuery('Portage Ave E'), 'PORTAGE');
  assert.equal(normalizeStreetQuery("ST  MARY'S"), 'ST MARYS');   // doubled space
});

test('normalizeStreetQuery — French generics lead the written name but not street_name', () => {
  assert.equal(normalizeStreetQuery('Rue Marion'), 'MARION');
  assert.equal(normalizeStreetQuery('Boulevard Provencher'), 'PROVENCHER');
  assert.equal(normalizeStreetQuery('Avenue de la Cathedrale'), 'DE LA CATHEDRALE');
});

test('normalizeStreetQuery — single-token inputs are never stripped to nothing', () => {
  assert.equal(normalizeStreetQuery('Grove'), 'GROVE');     // type word as a name
  assert.equal(normalizeStreetQuery('Avenue'), 'AVENUE');   // lone generic stays
  assert.equal(normalizeStreetQuery('  '), '');
});

// ---------- normalizeStreetQuery: the known-name guard ----------
// 56 street names on the roll END in a word the rules above read as a
// street type or a direction. Measured against d4mq-wa44 on 2026-08-20:
// truncating "PARK EAST" (237 parcels) to "PARK" returned 2,686 parcels
// across 47 streets, "ELM PARK" (105) returned 1,260 across 17. The guard
// is the ONLY rule here that narrows rather than widens, so it fires only
// when the untruncated string is a name the roll actually carries — and
// only ever removes streets the user did not name.
const KNOWN = new Set(['PARK EAST', 'ELM PARK', 'MIDDLE GATE', 'WILDWOOD E', 'PARK', 'ELM', 'MAIN']);

test('normalizeStreetQuery — a known name keeps its trailing type word', () => {
  assert.equal(normalizeStreetQuery('Park East', KNOWN), 'PARK EAST');
  assert.equal(normalizeStreetQuery('Elm Park', KNOWN), 'ELM PARK');
  assert.equal(normalizeStreetQuery('Middle Gate', KNOWN), 'MIDDLE GATE');
  assert.equal(normalizeStreetQuery('Wildwood E', KNOWN), 'WILDWOOD E');
});

test('normalizeStreetQuery — an UNknown trailing type is still dropped', () => {
  // The widening rules are untouched for everything that is not a real
  // street name, which is the overwhelming majority of what gets typed.
  assert.equal(normalizeStreetQuery('Main St', KNOWN), 'MAIN');
  assert.equal(normalizeStreetQuery('Portage Ave', KNOWN), 'PORTAGE');
  assert.equal(normalizeStreetQuery('Elm Street', KNOWN), 'ELM');
});

test('normalizeStreetQuery — the guard checks again after the direction drop', () => {
  // "ELM PARK DRIVE" is not itself a name, so DRIVE goes; what is left
  // IS one, and must not lose PARK as well.
  assert.equal(normalizeStreetQuery('Elm Park Drive', KNOWN), 'ELM PARK');
  assert.equal(normalizeStreetQuery('Park East Drive', KNOWN), 'PARK EAST');
});

test('normalizeStreetQuery — no known-name list means the old, wider behaviour', () => {
  // The list loads lazily from the network. A search that runs before it
  // arrives has to behave exactly as it always did rather than half-way.
  assert.equal(normalizeStreetQuery('Park East'), 'PARK');
  assert.equal(normalizeStreetQuery('Park East', null), 'PARK');
  assert.equal(normalizeStreetQuery('Elm Park', new Set()), 'ELM');
});

test('normalizeStreetQuery — the guard folds punctuation the same way the set does', () => {
  const known = new Set(["ST MARYS"]);
  assert.equal(normalizeStreetQuery("St. Mary's", known), 'ST MARYS');
});

// ---------- zoningClause ----------

test('zoningClause — hyphen-insensitive on both sides of the LIKE', () => {
  assert.equal(zoningClause('R1-M'), "upper(replace(zoning,'-','')) like '%R1M%'");
  assert.equal(zoningClause('r1m'), "upper(replace(zoning,'-','')) like '%R1M%'");
});

test('zoningClause — empty / hyphen-only input → null', () => {
  assert.equal(zoningClause(''), null);
  assert.equal(zoningClause(null), null);
  assert.equal(zoningClause('--'), null);
});

// ---------- condo unit join ----------

// A condo unit's survey polygon sits at the edge of the complex footprint,
// away from the complex centroid every unit roll shares (1010 Wilkes).
function condoFixture() {
  const roll = (n, unit) => square(0, 0, 10, {
    roll_number: n, unit_number: unit, centroid_lat: 5, centroid_lon: 5,
  });
  return {
    assessFc: { type: 'FeatureCollection', features: [
      roll('complex', undefined), roll('r1', '1'), roll('r38', '038'), roll('r39', '39'),
    ] },
    unit: (lot) => square(8, 9, 3, { id: 7, lot, plan: '43498', description: 'Condominium' }),
  };
}

test('joinSurveyWithAssessment — condo UNIT lot picks the roll with that suite', () => {
  const { assessFc, unit } = condoFixture();
  const rows = joinSurveyWithAssessment({ type: 'FeatureCollection', features: [unit('UNIT 38')] }, assessFc);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].assess.properties.roll_number, 'r38');
});

test('joinSurveyWithAssessment — condo UNIT with no matching suite falls back to the centroid join', () => {
  const { assessFc, unit } = condoFixture();
  const rows = joinSurveyWithAssessment({ type: 'FeatureCollection', features: [unit('UNIT 77')] }, assessFc);
  assert.equal(rows[0].assess, null);
});

// ---------- shapeless parcels (geometry: null) ----------

// Socrata hands back the odd parcel with `geometry: null`. Measured on a
// Street Name = "Portage" search: one shapeless survey lot made turf throw
// inside parcelsOverlap, which blanked the legal column for every row (the
// per-row catch swallowed it once per assessment) and then escaped from
// filterMatchedSurveys, leaving the count line on "loading legal
// descriptions…" forever.
function shapeless(properties = {}) {
  return { type: 'Feature', properties, geometry: null };
}
const fc = (features) => ({ type: 'FeatureCollection', features });

test('parcelsOverlap — a feature with no geometry never overlaps (and never throws)', () => {
  const assess = square(2, 2, 2, { centroid_lat: 3, centroid_lon: 3 });
  const assessNoCentroid = square(2, 2, 2);
  assert.equal(parcelsOverlap(shapeless(), assess), false);
  assert.equal(parcelsOverlap(shapeless(), assessNoCentroid), false);
  assert.equal(parcelsOverlap(square(0, 0, 10), shapeless({ centroid_lat: 3, centroid_lon: 3 })), false);
  assert.equal(parcelsOverlap(square(0, 0, 10), shapeless()), false);
});

test('joinAssessmentWithSurvey — one shapeless survey lot does not blank the other rows', () => {
  const assess = square(0, 0, 10, { roll_number: 'r1', centroid_lat: 5, centroid_lon: 5 });
  const lot = square(4, 4, 2, { id: 1, lot: '7', block: '2', plan: '129' });
  const rows = joinAssessmentWithSurvey(fc([assess]), fc([shapeless({ id: 2, lot: '8' }), lot]));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].survey?.properties.lot, '7');
});

test('joinAssessmentWithSurvey — a shapeless roll is flagged _noShape; a shaped one is not', () => {
  const assess = square(0, 0, 10, { roll_number: 'r1', centroid_lat: 5, centroid_lon: 5 });
  const rows = joinAssessmentWithSurvey(fc([shapeless({ roll_number: 'r0' }), assess]), fc([square(4, 4, 2, { id: 1, lot: '7' })]));
  assert.equal(rows[0].assess.properties._noShape, true);
  assert.equal(rows[0].survey, null);
  assert.equal(rows[1].assess.properties._noShape, undefined);
});

test('joinSurveyWithAssessment — a shapeless survey lot or roll keeps the rest of the join', () => {
  const assess = square(0, 0, 10, { roll_number: 'r1', unit_number: '38', centroid_lat: 5, centroid_lon: 5 });
  const lot = square(4, 4, 2, { id: 1, lot: '7' });
  const rows = joinSurveyWithAssessment(
    fc([shapeless({ id: 2, lot: 'UNIT 38' }), lot]),
    fc([shapeless({ roll_number: 'r0', unit_number: '38' }), assess]),
  );
  assert.equal(rows.length, 2);
  assert.equal(rows[0].assess, null);
  assert.equal(rows[1].assess?.properties.roll_number, 'r1');
});

test('filterMatched* / computePartialSurveyIds — skip shapeless features instead of throwing', () => {
  const assess = square(0, 0, 10, { roll_number: 'r1', _rowKey: 'a', centroid_lat: 5, centroid_lon: 5 });
  const lot = square(4, 4, 2, { id: 1, _rowKey: 's' });
  const surveys = fc([shapeless({ id: 2 }), lot]);
  const assesses = fc([shapeless({ roll_number: 'r0' }), assess]);
  assert.deepEqual(filterMatchedSurveys(surveys, assesses).features, [lot]);
  assert.deepEqual(filterMatchedAssessments(assesses, surveys).features, [assess]);
  assert.equal(computePartialSurveyIds(surveys, assesses).size, 0);
});

// ---------- grid index matches brute force at city scale ----------

// The joins look up candidates in a ~200 m grid instead of testing every
// pair. Lots and rolls here are city-sized (tens of metres) and scattered
// across a few grid cells, with rolls straddling lots, centroids recorded
// outside their own footprint, and one shapeless roll, so every candidate
// rule is exercised. The indexed result must equal plain parcelsOverlap.
test('joins — grid-indexed matches equal brute-force parcelsOverlap', () => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const at = (x, y, w, h, properties) => {
    const f = square(x, y, 1, properties);
    f.geometry.coordinates[0] = [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]];
    return f;
  };
  const X0 = -97.15, Y0 = 49.88;
  const surveys = [];
  for (let i = 0; i < 300; i++) {
    surveys.push(at(X0 + rnd() * 0.006, Y0 + rnd() * 0.006, 0.0002 + rnd() * 0.0004, 0.0002 + rnd() * 0.0004,
      { id: i, lot: String(i), plan: '1', _rowKey: `s${i}` }));
  }
  const assesses = [];
  for (let i = 0; i < 300; i++) {
    const x = X0 + rnd() * 0.006, y = Y0 + rnd() * 0.006;
    const w = 0.0002 + rnd() * 0.003, h = 0.0002 + rnd() * 0.001;
    const props = { roll_number: `r${i}`, _rowKey: `a${i}` };
    if (i % 3 === 0) { props.centroid_lon = x + w / 2; props.centroid_lat = y + h / 2; }
    if (i % 3 === 1) { props.centroid_lon = X0 + rnd() * 0.006; props.centroid_lat = Y0 + rnd() * 0.006; }
    assesses.push(at(x, y, w, h, props));
  }
  assesses.push(shapeless({ roll_number: 'rX' }));
  const sFc = fc(surveys), aFc = fc(assesses);

  const rows = joinAssessmentWithSurvey(aFc, sFc);
  rows.forEach(({ survey, assess }) => {
    const want = mergeSurveyFeatures(surveys.filter((s) => parcelsOverlap(s, assess)));
    assert.deepEqual(survey?.properties ?? null, want?.properties ?? null, assess.properties.roll_number);
  });
  const legal = joinSurveyWithAssessment(sFc, aFc);
  legal.forEach(({ survey, assess }, i) => {
    const hits = assesses.filter((a) => parcelsOverlap(surveys[i], a));
    assert.equal(assess?.properties.roll_number ?? null,
      hits.length ? hits.map((a) => a.properties.roll_number).join(', ') : null, `lot ${i}`);
    assert.equal(survey.properties.id, i);
  });
  const wantPartials = surveys.filter((s) => assesses.filter((a) => parcelsOverlap(s, a)).length > 1).map((s) => s.properties.id);
  assert.deepEqual([...computePartialSurveyIds(sFc, aFc)].sort((a, b) => a - b), wantPartials);
  assert.ok(wantPartials.length > 5, 'fixture should produce partial lots');
  assert.ok(rows.filter((r) => r.survey).length > 50, 'fixture should produce matches');
});

// ---------- suite / condo clauses ----------

test('suiteClause — exact, leading zeros listed out, case-insensitive', () => {
  const want = "upper(unit_number) IN ('1','01','001','0001')";
  assert.equal(suiteClause('1'), want);
  assert.equal(suiteClause('001'), want);
  assert.equal(suiteClause(' #1 '), want);
  assert.equal(suiteClause('12a'), "upper(unit_number) IN ('12A','012A','0012A','00012A')");
  assert.equal(suiteClause('0'), "upper(unit_number) IN ('0','00','000','0000')");
  assert.equal(suiteClause(''), null);
  assert.equal(suiteClause(null), null);
});

test('condoUnitClause — "38" and "Unit 038" both mean lot UNIT 38', () => {
  assert.equal(condoUnitClause('38'), "upper(lot) = 'UNIT 38'");
  assert.equal(condoUnitClause('Unit 038'), "upper(lot) = 'UNIT 38'");
  assert.equal(condoUnitClause('unit'), null);
  assert.equal(condoUnitClause(''), null);
});

test('condoPlanClause — unit rows by plan + lots described by the plan, anchored', () => {
  const c = condoPlanClause('43498');
  assert.ok(c.includes("upper(description) = 'CONDOMINIUM' AND upper(plan) = '43498'"));
  assert.ok(c.includes("like '%CONDOMINIUM PLAN 43498'"));
  assert.ok(c.includes("like '%CONDOMINIUM PLAN 43498,%'"));
  // Anchored: no open-ended '%CONDOMINIUM PLAN 43498%' that would let
  // plan 4 match plan 41894.
  assert.ok(!c.includes("PLAN 43498%'"));
  assert.equal(condoPlanClause('Condo Plan 43498'), c);
  assert.equal(condoPlanClause('Condominium Plan No. 43498'), c);
  assert.equal(condoPlanClause('Condo Corp #43498'), c);
  assert.equal(condoPlanClause(''), null);
});

// A citywide overlay that comes back empty means a stale dataset id, not a
// legitimate "no matches" — Socrata answers an unknown-but-well-formed
// resource with 200 and an empty page. The return value gates the IndexedDB
// write, so getting it wrong caches the emptiness for a week.
function captureWarn(fn) {
  const original = console.warn;
  const calls = [];
  console.warn = (...args) => calls.push(args.join(' '));
  try { return { result: fn(), calls }; } finally { console.warn = original; }
}

test('isUsableCitywideFc — a populated collection is usable and silent', () => {
  const { result, calls } = captureWarn(() =>
    isUsableCitywideFc({ type: 'FeatureCollection', features: [{}, {}] }, 'Streets', 'u'));
  assert.equal(result, true);
  assert.equal(calls.length, 0);
});

test('isUsableCitywideFc — empty / missing / null all warn and block caching', () => {
  for (const fc of [{ type: 'FeatureCollection', features: [] }, {}, null, undefined]) {
    const { result, calls } = captureWarn(() => isUsableCitywideFc(fc, 'Streets', 'ngsx-caav'));
    assert.equal(result, false, `expected ${JSON.stringify(fc)} to be unusable`);
    assert.equal(calls.length, 1);
    assert.match(calls[0], /0 features/);
  }
});

test('isUsableCitywideFc — the warning names the layer and the resource', () => {
  const { calls } = captureWarn(() =>
    isUsableCitywideFc(null, 'Winnipeg streets', 'https://data.winnipeg.ca/resource/ngsx-caav.geojson'));
  assert.match(calls[0], /Winnipeg streets/);
  assert.match(calls[0], /ngsx-caav/);
});

console.log('');
console.log(`${passed}/${passed + failed} passed`);
if (failed > 0) process.exit(1);
