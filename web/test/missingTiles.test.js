// Tiles outside a raster archive must finish loading (lib/missingTiles.js).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { clearTile, fillMissingTiles } from '../src/lib/missingTiles.js';

const wrap = (data) => fillMissingTiles(async () => ({ data, cacheControl: 'x' }));
const filled = await wrap(null)();
assert.equal(filled.cacheControl, 'x');
assert.deepEqual([...filled.data.slice(1, 4)], [...Buffer.from('PNG')]);

// One RGBA pixel, fully clear.
const png = Buffer.from(clearTile());
assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20), png[25]], [1, 1, 6]);
const at = png.indexOf('IDAT');
assert.deepEqual([...inflateSync(png.subarray(at + 4, at + 4 + png.readUInt32BE(at - 4)))], [0, 0, 0, 0, 0]);
assert.notEqual(clearTile().buffer, clearTile().buffer, 'fresh bytes each time');

const tile = new Uint8Array([1, 2]);
assert.equal((await wrap(tile)()).data, tile, 'a real tile passes through');
const empty = new Uint8Array();
assert.equal((await wrap(empty)()).data, empty, 'an empty vector tile passes through');
await assert.rejects(fillMissingTiles(async () => { throw new Error('offline'); })(), /offline/);

assert.match(readFileSync(new URL('../src/map.js', import.meta.url), 'utf8'),
  /addProtocol\('pmtiles', fillMissingTiles\(/);
console.log('missingTiles.test.js: all assertions passed');
