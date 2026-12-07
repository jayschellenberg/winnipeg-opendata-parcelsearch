// Pack image format: PNG -> JPG renaming and README rewrite (the encoder
// itself needs a browser canvas and is not exercised here).

import assert from 'node:assert';
import { jpgName, jpgReadme, packFilesAs } from '../src/lib/packImageFormat.js';

const enc = new TextEncoder();
const dec = new TextDecoder();

assert.equal(jpgName('3-subject-aerial.png'), '3-subject-aerial.jpg');
assert.equal(jpgName('A.PNG'), 'A.jpg');
assert.equal(jpgName('README.txt'), 'README.txt');
assert.equal(jpgReadme('1-location-map.png   Winnipeg\r\n  -*.png  Roll 1'), '1-location-map.jpg   Winnipeg\r\n  -*.jpg  Roll 1');
assert.equal(jpgReadme('pngish text'), 'pngish text');

const files = [
  { name: '1-location-map.png', data: enc.encode('PNG1') },
  { name: '2-subject-aerial.png', data: enc.encode('PNG2') },
  { name: 'README.txt', data: enc.encode('1-location-map.png  x\r\n2-subject-aerial.png  y') },
];
const fake = async (b) => enc.encode(`JPG:${dec.decode(b)}`);

assert.strictEqual(await packFilesAs(files, 'png', fake), files, 'PNG leaves the pack as built');
const out = await packFilesAs(files, 'jpg', fake);
assert.deepEqual(out.map((f) => f.name), ['1-location-map.jpg', '2-subject-aerial.jpg', 'README.txt']);
assert.equal(dec.decode(out[1].data), 'JPG:PNG2');
assert.equal(dec.decode(out[2].data), '1-location-map.jpg  x\r\n2-subject-aerial.jpg  y');
assert.equal(dec.decode(files[0].data), 'PNG1', 'the built files are not changed');

console.log('packImageFormat: all tests passed');
