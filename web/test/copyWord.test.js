// report/copyWord.js: the report page re-written as Word-friendly HTML.
// Shared with the Manitoba app (same file there); reportShared.test.js checks the module matches.
//
// Run: cd web && node test/copyWord.test.js

import assert from 'node:assert/strict';
import { toWord, fitWidth, MAX_IMG_PX } from '../src/report/copyWord.js';

// Just enough of a DOM for the writer: tag, attributes, children.
const T = (s) => ({ nodeType: 3, textContent: s, childNodes: [] });
const E = (name, attrs, ...children) => {
  const childNodes = children.map((c) => (typeof c === 'string' ? T(c) : c));
  return {
    nodeType: 1, tagName: name, hidden: !!attrs?.hidden, childNodes,
    getAttribute: (k) => attrs?.[k] ?? null,
    get textContent() { return childNodes.map((c) => c.textContent).join(''); },
  };
};
let failed = 0;
const test = (name, fn) => { try { fn(); console.log(`  ✓ ${name}`); } catch (e) { failed++; console.log(`  ✗ ${name}\n    ${e.message}`); } };

test('headings are bold text, never heading styles, and carry no button text', () => {
  const { html, text } = toWord([E('SECTION', {}, E('H2', {}, 'Zoning', E('BUTTON', {}, 'Copy')), E('P', {}, 'x'))]);
  assert.ok(!/<h\d/i.test(html));
  assert.match(html, /<b>Zoning<\/b>/);
  assert.equal(text, 'Zoning\nx');
});
test('a label list becomes a two-column table; an "Open" link row is dropped', () => {
  const { html, text } = toWord([E('DL', {},
    E('DT', {}, 'Roll'), E('DD', {}, '123'),
    E('DT', {}, 'MAO report'), E('DD', {}, E('A', { href: 'https://x.ca/' }, 'Open')),
    E('DT', {}, 'By-laws'), E('DD', {}, 'A', E('BR'), 'B'))]);
  assert.equal(text, 'Roll\t123\nBy-laws\tA; B');
  assert.equal((html.match(/<tr>/g) || []).length, 2);
  assert.match(html, /A<br>B/);
});
test('tables keep header, bold and empty cells; census numbers sit right', () => {
  const t = (cls) => E('TABLE', { class: cls }, E('THEAD', {}, E('TR', {}, E('TH', {}), E('TH', {}, 'Result'))),
    E('TBODY', {}, E('TR', {}, E('TD', {}, 'Flood'), E('TD', {}, E('STRONG', {}, 'Not checked')))));
  const a = toWord([t('rp-table')]);
  assert.match(a.html, /background:#f2f2f2"><p style="margin:0[^>]*><b>Result<\/b>/);
  assert.match(a.html, /<b>&nbsp;<\/b>/);
  assert.match(a.html, /<b>Not checked<\/b>/);
  assert.ok(!a.html.includes('text-align:right'));
  assert.equal(a.text, '\tResult\nFlood\tNot checked'.trim());
  assert.match(toWord([t('rp-table rp-census')]).html, /align="right"/);
});
test('hidden parts, the loading line and an undrawn map are left out', () => {
  assert.equal(toWord([E('SECTION', { hidden: true }, E('P', {}, 'x')), E('P', { class: 'rp-status' }, 'Loading'),
    E('DIV', { class: 'rp-map' }, E('P', {}, 'x'))]).text, '');
});
test('text is escaped and only web links stay links', () => {
  const { html } = toWord([E('P', {}, 'A & B <C>', E('A', { href: 'javascript:x' }, 'j'), E('A', { href: 'https://a.ca/?x=1&y=2' }, 'k'))]);
  assert.match(html, /A &amp; B &lt;C&gt;j<a href="https:\/\/a\.ca\/\?x=1&amp;y=2">k<\/a>/);
});
test('pictures appear only when drawn, and fit the page', () => {
  const img = E('IMG', { alt: 'Aerial' });
  assert.ok(!toWord([img]).html.includes('<img'));
  assert.match(toWord([img], new Map([[img, { src: 'data:x', w: 624, h: 300 }]])).html, /<img src="data:x" width="624" height="300" alt="Aerial">/);
  assert.deepEqual(fitWidth(1248, 600), { w: MAX_IMG_PX, h: 300 });
  assert.deepEqual(fitWidth(100, 50), { w: 100, h: 50 });
});

process.exit(failed ? 1 : 0);
