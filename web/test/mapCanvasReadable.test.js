// MapLibre 5 reads preserveDrawingBuffer only inside canvasContextAttributes.
// At the top level of the Map options (its place up to v4) it is ignored
// without a warning, and every saved or printed map picture comes out blank.
//
// Run: cd web && node test/mapCanvasReadable.test.js

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const src = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
let readable = 0;
for (const file of fs.readdirSync(src, { recursive: true }).filter((f) => f.endsWith('.js'))) {
  for (const line of fs.readFileSync(path.join(src, file), 'utf8').split('\n')) {
    if (/^\s*(\/\/|\*)/.test(line) || !line.includes('preserveDrawingBuffer:')) continue;
    assert.match(line, /canvasContextAttributes: \{[^}]*preserveDrawingBuffer: true/, `${file}: ${line.trim()}`);
    readable += 1;
  }
}
assert.equal(readable, 4, 'maps whose picture is saved or printed');
console.log('mapCanvasReadable.test.js: all assertions passed');
