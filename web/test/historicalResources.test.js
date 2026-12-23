// Run: cd web && node test/historicalResources.test.js
import assert from 'node:assert/strict';
import {
  cleanHeritageShow, cleanGrade, reportUrl, heritageFeatures, filterHeritage, heritageCounts, heritagePopupParts,
} from '../src/lib/historicalResources.js';

const pt = (lon = -97.14, lat = 49.89) => ({ type: 'Point', coordinates: [lon, lat] });
const rows = [
  { sub_code: 'List of Historical Resources', street_number: '301', street_name: 'Vaughan Street', historical_name: 'Y.M.C.A.',
    construction_date: '1911', date_listed: '1985-09-16T00:00:00.000', grade: 'II', point: pt(),
    condition_1: 'exterior', condition_2: 'interior', long_report_url: 'https://x.net/reports\\Vaughan-301-long.pdf' },
  { sub_code: 'Commemorative List', street_number: '0', street_name: 'Portage Avenue', historical_name: 'Pillars', grade: 'N/A', point: pt(-97.2) },
  { sub_code: 'List of Historical Resources', street_name: 'Cornish Avenue', historical_name: 'Gates' },
  { sub_code: 'Something new', point: pt() },
];

const { features, unplaced } = heritageFeatures(rows);
assert.equal(features.length, 2, 'unknown lists are not drawn as either kind');
assert.equal(unplaced, 1);
assert.deepEqual(heritageCounts(features), { listed: 1, commemorative: 1 });
assert.equal(features[0].properties.protectedElements, 'exterior\n\ninterior');
assert.equal(features[0].properties.longReport, 'https://x.net/reports/Vaughan-301-long.pdf', 'backslash fixed');
assert.equal(features[1].properties.address, 'Portage Avenue', 'street number 0 is a filler');
assert.equal(features[1].properties.grade, null);

assert.equal(cleanGrade('Grade II'), 'II');
assert.equal(cleanGrade('iii'), 'III');
assert.equal(cleanGrade('IV'), null);
assert.equal(reportUrl(null), null);
assert.equal(cleanHeritageShow('LISTED'), 'listed');
assert.equal(cleanHeritageShow('junk'), 'both');
assert.equal(filterHeritage(features, 'listed').length, 1);
assert.equal(filterHeritage(features, 'both').length, 2);

const listed = heritagePopupParts(features[0].properties);
assert.match(listed.effect, /Protected from demolition/);
assert.ok(listed.lines.some((l) => l.startsWith('Grade II')));
assert.equal(listed.links.length, 1);
const comm = heritagePopupParts(features[1].properties);
assert.doesNotMatch(comm.effect, /Protected/, 'a commemorative entry never reads as protected');
console.log('historicalResources.test.js: all assertions passed');
