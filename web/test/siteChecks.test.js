// lib/siteGeometry.js + lib/siteChecks.js — the parcel report's checks.
// The rule that matters most: data that did not load never reads as clear.
// Run: cd web && node test/siteChecks.test.js
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as C from '../src/lib/siteChecks.js';
import { coveragePct, distanceToParcel, nearParcel } from '../src/lib/siteGeometry.js';
import { fetchAllTrafficFlow, TRAFFIC_FLOW_YEARS, toTrafficFeatures } from '../src/lib/trafficFlowMap.js';
import { buildTrafficChange } from '../src/lib/trafficChange.js';

// a parcel about 72 m x 111 m; box(x0, y0, x1, y1) is in parcel widths
const X = -97.14; const Y = 49.89; const W = 0.001;
const box = (a, b, c, d, properties = {}) => ({ type: 'Feature', properties, geometry: { type: 'Polygon', coordinates: [[[a, b], [c, b], [c, d], [a, d], [a, b]].map(([x, y]) => [X + x * W, Y + y * W])] } });
const line = (pts, properties = {}) => ({ type: 'Feature', properties, geometry: { type: 'LineString', coordinates: pts.map(([x, y]) => [X + x * W, Y + y * W]) } });
const point = (x, y, properties = {}) => ({ type: 'Feature', properties, geometry: { type: 'Point', coordinates: [X + x * W, Y + y * W] } });
const fc = (...features) => ({ type: 'FeatureCollection', features });
const parcel = box(0, 0, 1, 1);

// geometry
assert.ok(Math.abs(coveragePct(parcel, [box(-1, -1, 0.25, 2)]) - 25) < 0.5);
assert.equal(coveragePct(parcel, [box(3, 3, 4, 4)]), 0);
assert.ok(coveragePct(parcel, [box(-1, -1, 2, 2)]) > 99.9);
assert.equal(coveragePct(parcel, []), 0);
assert.equal(distanceToParcel(parcel, point(0.5, 0.5).geometry).m, 0);
assert.equal(distanceToParcel(parcel, line([[-1, 0.5], [2, 0.5]]).geometry).m, 0, 'a line crossing with no vertex inside');
assert.equal(distanceToParcel(parcel, box(-5, -5, 5, 5).geometry).m, 0, 'inside a bigger area');
const d = distanceToParcel(parcel, line([[2, -5], [2, 5]]).geometry);
assert.ok(Math.abs(d.m - 71.7) < 1, `edge distance ${d.m}`);
assert.equal(distanceToParcel(parcel, null), null);
assert.deepEqual(nearParcel(parcel, [point(3, 0), point(1.2, 0.5), point(9, 9)], 200).map((f) => Math.round(f._m)), [14, 143]);

// not loaded is unknown, everywhere
const missing = [
  C.boundaryCheck('x', parcel, undefined, { inside: '' }), C.ourWpgCheck(parcel, undefined), C.secondaryPlanCheck(parcel, undefined),
  C.infillCheck(parcel, undefined), C.corridorCheck(parcel, undefined), ...C.floodChecks(parcel, {}), ...C.floodChecks(parcel, undefined),
  C.heritageFindings(parcel, undefined).check, C.devPermitFindings(parcel, undefined).check, C.trafficFindings(parcel, undefined).check,
  C.countCheck('x', undefined, { none: '', some: () => '' }),
];
for (const c of missing) assert.equal(c.state, 'unknown', c.label);

// boundaries
const at = (f) => C.boundaryCheck('x', parcel, fc(f), { inside: 'Yes.' });
assert.deepEqual([at(box(-1, -1, 2, 2)).state, at(box(-1, -1, 2, 2)).text], ['applies', 'Inside. Yes.']);
assert.equal(at(box(-1, -1, 0.4, 2)).text, 'Partly inside (40% of the parcel). Yes.');
assert.equal(at(box(-1, -1, 0.005, 2)).state, 'clear', 'a sliver is two maps not lining up');
assert.match(at(box(1.1, 0, 2, 1)).text, /within 30 m/);
assert.equal(at(box(5, 5, 6, 6)).text, 'Outside.');

// zoning by-law
assert.match(C.zoningBylaw(parcel, fc(box(-1, -1, 2, 2))).name, /100\/2004/);
assert.equal(C.zoningBylaw(parcel, fc(box(5, 5, 6, 6))).name, 'Zoning (By-law 200/2006)');
assert.match(C.zoningBylaw(parcel, fc(box(-1, -1, 0.5, 2))).note, /Confirm/);
assert.match(C.zoningBylaw(parcel, undefined).note, /did not load/);

// planning areas
assert.match(C.ourWpgCheck(parcel, fc(box(-1, -1, 2, 2, { area: 'employment' }))).text, /^Employment Lands\. Land for employment growth/);
assert.equal(C.ourWpgCheck(parcel, fc(box(-1, -1, 0.3, 2, { area: 'rural' }), box(0.3, -1, 2, 2, { area: 'new' }))).text,
  'New Community (70% of the parcel); Rural and Agricultural (30% of the parcel).');
assert.match(C.secondaryPlanCheck(parcel, fc(box(-1, -1, 2, 2, { plan_kind: 'Precinct', precinct_name: 'B' }))).text, /^Precinct B\./);
assert.equal(C.secondaryPlanCheck(parcel, fc()).state, 'unknown', 'an incomplete list cannot clear a site');
assert.equal(C.secondaryPlanCheck(parcel, fc(), fc(box(-1, -1, 2, 2, { variant: 'Secondary Plan' }))).state, 'applies');
const outer = box(-1, -1, 2, 2, { kind: 'outer' });
assert.match(C.infillCheck(parcel, fc(outer, box(-1, -1, 2, 2, { kind: 'class', title: 'Infill Guideline Area 1' }))).text, /^Infill Guideline Area 1\./);
assert.match(C.infillCheck(parcel, fc(outer)).text, /no guideline area/);
assert.equal(C.corridorCheck(parcel, fc(line([[1.2, -1], [1.2, 2]], { pdo_kind: 'Urban Corridor' }))).text, 'Urban Mixed Use Corridor within 50 m.');
assert.equal(C.corridorCheck(parcel, fc(line([[4, -1], [4, 2]], { pdo_kind: 'Urban Corridor' }))).state, 'clear');

// flood
const [dfa, f200Check, hist, water] = C.floodChecks(parcel, { dfa: fc(box(5, 5, 6, 6, { code: 'RRVDFA' })), hist: fc(box(-1, -1, 0.5, 2, { code: 'FL1997' })) });
assert.deepEqual([dfa.state, hist.state, water.state], ['clear', 'applies', 'unknown']);
assert.match(hist.text, /1997 .*50%/);
assert.equal(f200Check.state, 'unknown');
const f200At = (f) => C.floodChecks(parcel, { f200: fc(f) })[1];
assert.equal(f200At(box(-1, -1, 2, 2, { code: 'F200' })).state, 'applies');
assert.equal(f200At(box(5, 5, 6, 6, { code: 'F200' })).state, 'unknown', 'off the 1-in-200 layer is not clear');

// addresses
assert.ok(C.sameAddress('225 Main Street', { number: '225', name: 'MAIN' }));
assert.ok(!C.sameAddress('1225 Main Street', { number: '225', name: 'MAIN' }));
assert.ok(!C.sameAddress('225 Mainland Street', { number: '225', name: 'MAIN' }));
assert.ok(!C.sameAddress('225 Main Street', { number: '', name: 'MAIN' }));

// heritage: on site by point or by address; the list decides the wording
const h = C.heritageFindings(parcel, [point(1.1, 0.5, { kind: 'listed', address: '225 Main Street' }), point(1.2, 0.5, { kind: 'listed', address: '9 Other St' })], { number: 225, name: 'Main' });
assert.deepEqual([h.check.state, h.onSite.length, h.near.length], ['applies', 1, 1]);
assert.match(h.check.text, /protected list/);
assert.match(C.heritageFindings(parcel, [point(0.5, 0.5, { kind: 'commemorative' })], {}).check.text, /Commemorative/);
assert.match(C.heritageFindings(parcel, [], {}).check.text, /leaves out nominated/);

// development permits: all on site; near ones recent and without houses
const dp = (x, date, extra = {}) => point(x, 0.5, { date, home: 0, kind: 'use', ...extra });
const dev = C.devPermitFindings(parcel, [dp(0.5, '2022-12-01'), dp(0.6, '2025-01-01', { home: 1 }), dp(3, '2026-01-01'), dp(3, '2022-12-01'), dp(3, '2026-01-01', { home: 1 }), dp(99, '2026-01-01')], {}, new Date(2026, 11, 23));
assert.deepEqual([dev.onSite.length, dev.near.length], [2, 1]);
assert.match(dev.check.text, /latest 2025-01-01/);

// traffic: names come from the road running the same way
const flow = line([[1.3, -2], [1.3, 3]], { avg_daily_volume: 30400 });
const roads = [line([[1.0, 0.5], [2, 0.5]], { full_name: 'Cross St' }), line([[1.32, -2], [1.32, 3]], { full_name: 'Main St' })];
assert.equal(C.trafficFindings(parcel, [flow], roads).streets[0].name, 'Main St');
assert.match(C.trafficFindings(parcel, [flow], roads).check.text, /^Main St: 30,400/);
assert.equal(C.trafficFindings(parcel, [flow], undefined).streets[0].name, null);
assert.equal(C.trafficFindings(parcel, [], []).check.state, 'clear');
// King St by City Hall: Main Street's number on the wrong street
const king = JSON.stringify([[2012, 18700], [2015, 18700], [2018, 14400], [2022, 13100], [2024, 57000]].map(([year, volume]) => ({ year, volume, exact: true })));
const both = C.trafficFindings(parcel, [line([[1.1, -2], [1.1, 3]], { avg_daily_volume: 57000, history: king }), flow], roads);
assert.deepEqual(both.streets.map((s) => s.odd), [true, false]);
assert.match(both.check.text, /30,400/, 'an odd count is not the headline');

// the shipped flood files: what the note says about them is true
const pub = (f) => JSON.parse(fs.readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8'));
const hoods = pub('wpg-neighbourhoods.geojson').features;
const f200 = pub('data/flood/flood-1in200.geojson').features;
const sma = pub('data/flood/sma.geojson').features;
assert.deepEqual(hoods.filter((n) => coveragePct(n, f200) > 0).map((n) => n.properties.name).sort(), ['Assiniboia Downs', 'Glendale', 'River West Park']);
for (const n of hoods) {
  assert.ok(coveragePct(n, sma) > 99, `${n.properties.name}: not wholly in the Special Management Area`);
}

// the real traffic maps, one parcel beside Portage Avenue
assert.equal(typeof fetchAllTrafficFlow, 'function');
const lines = buildTrafficChange(Object.fromEntries(TRAFFIC_FLOW_YEARS.map((y) => [y, toTrafficFeatures(pub(`traffic-flow-${y}.geojson`))]))).features;
assert.ok(lines.length > 400);

console.log('siteChecks.test.js: all assertions passed');
