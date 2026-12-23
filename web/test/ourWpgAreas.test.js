// lib/ourWpgAreas.js — the seven OurWinnipeg designations as one layer.
// Run: cd web && node test/ourWpgAreas.test.js
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { OURWPG_AREAS, ourWpgArea, mergeOurWpgAreas, ourWpgColorExpression } from '../src/lib/ourWpgAreas.js';

const poly = { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] };
const all = Object.fromEntries(OURWPG_AREAS.map((a) => [a.key, { features: [{ geometry: poly, properties: { id: '1' } }, { geometry: null }] }]));
const fc = mergeOurWpgAreas(all);
assert.equal(fc.features.length, 7, 'features without a shape are dropped');
assert.deepEqual(fc.features.map((f) => f.properties.area), OURWPG_AREAS.map((a) => a.key));
assert.deepEqual(all.mature.features[0].properties, { id: '1' }, 'the cached source is not changed');
assert.throws(() => mergeOurWpgAreas({ ...all, employment: { features: [] } }), /Employment Lands/);
assert.throws(() => mergeOurWpgAreas(null));
assert.equal(ourWpgArea('airport').label, 'Airport Area');
assert.equal(ourWpgArea('x'), null);
assert.equal(new Set(OURWPG_AREAS.map((a) => a.color)).size, 7);
assert.equal(ourWpgColorExpression().length, 2 + 7 * 2 + 1);

// the legend is markup, so it must keep the same names and colours
const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const legend = html.slice(html.indexOf('id="ourwpg-legend"'));
const rows = [...legend.slice(0, legend.indexOf('</ul>')).matchAll(/background:(#[0-9a-f]{6})[^>]*><\/span>([^<]+)<\/li>/g)].map((m) => [m[1], m[2]]);
assert.deepEqual(rows, OURWPG_AREAS.map((a) => [a.color, a.label]));

console.log('ourWpgAreas.test.js: all assertions passed');
