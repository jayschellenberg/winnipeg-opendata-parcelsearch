// lib/floodOverlay.js + the shipped flood files (ported from Manitoba).
//   node test/floodOverlay.test.js
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { FLOOD_GROUPS, floodZone } from '../src/lib/flood.js';
import { floodHtml, floodLegendRows, fetchFloodOverlay } from '../src/lib/floodOverlay.js';

const here = path.dirname(fileURLToPath(import.meta.url));
let passed = 0;
async function test(name, fn) { await fn(); passed++; console.log(`  ✓ ${name}`); }

await test('every group has a shipped file whose codes are known zones of that group', () => {
  assert.equal(FLOOD_GROUPS.length, 5);
  for (const g of FLOOD_GROUPS) {
    const fc = JSON.parse(readFileSync(path.join(here, '..', 'public', 'data', 'flood', g.file), 'utf8'));
    assert.ok(fc.features.length > 0, g.file);
    for (const f of fc.features) {
      const zone = floodZone(f.properties.code);
      assert.ok(zone, `${g.file}: unknown code ${f.properties.code}`);
      assert.equal(zone.group, g.key);
    }
  }
});

await test('popup names the zone and escapes the reach name', () => {
  const code = FLOOD_GROUPS[0].zones[0].code;
  const html = floodHtml({ code, Name: '<b>Red</b>' });
  assert.ok(html.includes(floodZone(code).label));
  assert.ok(html.includes('&lt;b&gt;Red&lt;/b&gt;'));
  assert.equal(floodHtml({ code: 'nope' }), '');
});

await test('legend lists only the groups switched on', () => {
  assert.deepEqual(floodLegendRows([]), []);
  const rows = floodLegendRows(['corridor']);
  assert.equal(rows.length, FLOOD_GROUPS.find((g) => g.key === 'corridor').zones.length);
  assert.ok(rows.every((r) => r.color && r.text));
});

await test('fetch rejects a missing or empty file', async () => {
  await assert.rejects(fetchFloodOverlay('dfa', async () => ({ ok: false, status: 404 })));
  await assert.rejects(fetchFloodOverlay('dfa', async () => ({ ok: true, json: async () => ({ features: [] }) })));
  await assert.rejects(fetchFloodOverlay('zzz'));
  const fc = await fetchFloodOverlay('dfa', async (u) => ({ ok: true, json: async () => ({ features: [{ u }] }) }));
  assert.equal(fc.features[0].u, '/data/flood/dfa.geojson');
});

console.log(`\n${passed} passed`);
