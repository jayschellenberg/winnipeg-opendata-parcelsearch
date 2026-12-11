import assert from 'node:assert/strict';
import { n1EditUrl, appendN1Links, N1_EDIT_URL_BASE } from '../src/lib/n1Link.js';

// Minimal DOM stub: enough for appendN1Links.
function el(tag) {
  return { tag, children: [], attrs: {}, appendChild(c) { this.children.push(c); return c; } };
}
const doc = {
  createElement: (t) => el(t),
  createTextNode: (text) => ({ tag: '#text', textContent: text }),
};
const render = (v) => { const p = el('td'); appendN1Links(doc, p, v); return p.children; };

assert.equal(n1EditUrl('9105'), `${N1_EDIT_URL_BASE}9105`);
assert.equal(n1EditUrl(' 9105 '), `${N1_EDIT_URL_BASE}9105`);
assert.equal(n1EditUrl(9105), `${N1_EDIT_URL_BASE}9105`);
assert.equal(n1EditUrl('91a'), null);
assert.equal(n1EditUrl('javascript:alert(1)'), null);
assert.equal(n1EditUrl(''), null);
assert.equal(n1EditUrl(null), null);

// empty -> em dash, no link
let c = render('');
assert.equal(c.length, 1);
assert.equal(c[0].textContent, '—');
assert.equal(render(null)[0].textContent, '—');

// single id -> one link opening in a new tab
c = render('9105');
assert.equal(c.length, 1);
assert.equal(c[0].tag, 'a');
assert.equal(c[0].href, `${N1_EDIT_URL_BASE}9105`);
assert.equal(c[0].target, '_blank');
assert.equal(c[0].rel, 'noreferrer');
assert.equal(c[0].textContent, '9105');

// two ids -> two links with a separator
c = render('19035; 19036');
assert.deepEqual(c.map((n) => n.tag), ['a', '#text', 'a']);
assert.equal(c[2].href, `${N1_EDIT_URL_BASE}19036`);
assert.equal(c[1].textContent, '; ');

// non-numeric fragment stays plain text
c = render('19035; abc');
assert.deepEqual(c.map((n) => n.tag), ['a', '#text', '#text']);
assert.equal(c[2].textContent, 'abc');

console.log('n1Link tests passed');
