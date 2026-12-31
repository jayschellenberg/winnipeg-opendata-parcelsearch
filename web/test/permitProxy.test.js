// The permit lookup forwards only the City pages the Permits dialog uses,
// in production (vercel.json) and in the dev server (vite.config.js).
//
// Run: cd web && node test/permitProxy.test.js

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const { rewrites } = JSON.parse(read('../../vercel.json'));
const ppd = rewrites.filter((r) => r.source.startsWith('/proxy/ppd'));
assert.equal(ppd.length, 1);
assert.equal(ppd[0].destination, 'https://ppdportal.winnipeg.ca/Permits/:search/:page.jsp');

const prod = new RegExp(`^${ppd[0].source.replace(/:\w+\(/g, '(').replace('.jsp', '\\.jsp')}$`);
const devKey = read('../vite.config.js').match(/'(\^\/proxy\/ppd\/[^']+)'/)?.[1];
assert.ok(devKey, 'the dev server rule was not found');
const dev = new RegExp(devKey.replace(/\\\\/g, '\\'));

for (const [path, allowed] of [
  ['PropertyPermitSearch/Proc.jsp', true],
  ['PropertyPermitSearch/Results.jsp', true],
  ['PropertyPermitSearch/WinnipegAddress.jsp', true],
  ['OccupancyPermitSearch/AddressSelect.jsp', true],
  ['OccupancyPermitSearch/Results.jsp', true],
  ['OccupancyPermitSearch/WinnipegAddress.jsp', true],
  ['', false],
  ['PropertyPermitSearch/', false],
  ['PropertyPermitSearch/Start.jsp', false],
  ['PropertyPermitSearch/Results.jsp/more', false],
  ['PropertyPermitSearch/x/Results.jsp', false],
  ['Other/Results.jsp', false],
]) {
  assert.equal(prod.test(`/proxy/ppd/${path}`), allowed, `vercel.json: ${path}`);
  assert.equal(dev.test(`/proxy/ppd/${path}`), allowed, `vite.config.js: ${path}`);
}

console.log('permitProxy.test.js: all assertions passed');
