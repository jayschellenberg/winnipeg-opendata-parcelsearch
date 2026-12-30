// The Roll # chip input (lib/chipInput.js): a roll typed just before Search
// is clicked must be part of that search.
//
// There is no jsdom in this project, so the stub below implements only the
// DOM calls initChipInput makes. Same harness as the Manitoba app's test.
//
// Run: cd web && node test/chipInput.test.js

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const results = [];
function test(name, fn) {
  try {
    fn();
    results.push({ name, status: 'pass' });
    console.log(`  ✓ ${name}`);
  } catch (err) {
    results.push({ name, status: 'fail', err });
    console.log(`  ✗ ${name}\n    ${err.message}`);
  }
}

// ---- minimal DOM ---------------------------------------------------------

function makeEl(tag = 'div') {
  return {
    tagName: String(tag).toUpperCase(),
    className: '',
    textContent: '',
    innerHTML: '',
    title: '',
    dataset: {},
    children: [],
    parent: null,
    _on: {},
    addEventListener(type, fn) { (this._on[type] ||= []).push(fn); },
    dispatchEvent(ev) { for (const fn of this._on[ev.type] || []) fn(ev); return !ev.defaultPrevented; },
    setAttribute() {},
    focus() {},
    appendChild(c) { c.parent = this; this.children.push(c); return c; },
    insertBefore(c, ref) {
      c.parent = this;
      const i = this.children.indexOf(ref);
      this.children.splice(i < 0 ? this.children.length : i, 0, c);
      return c;
    },
    remove() {
      if (!this.parent) return;
      const i = this.parent.children.indexOf(this);
      if (i >= 0) this.parent.children.splice(i, 1);
      this.parent = null;
    },
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
    querySelectorAll(sel) {
      const want = String(sel).replace(/^\./, '');
      const hit = [];
      const walk = (node) => {
        for (const c of node.children) {
          if (String(c.className).split(/\s+/).includes(want)) hit.push(c);
          walk(c);
        }
      };
      walk(this);
      return hit;
    },
  };
}

function makeTextInput() {
  const el = makeEl('input');
  el.value = '';
  el.className = 'chip-input-text';
  return el;
}

// ---- harness -------------------------------------------------------------

globalThis.Event = class { constructor(type) { this.type = type; } };
globalThis.setTimeout = globalThis.setTimeout || ((fn) => fn());

async function setup() {
  const wrapper = makeEl('div');
  wrapper.className = 'chip-input';
  wrapper.dataset.target = 'roll';

  const hidden = makeEl('input');
  hidden.value = '';

  const textInput = makeTextInput();
  wrapper.appendChild(textInput);

  globalThis.document = {
    getElementById: (id) => (id === 'roll' ? hidden : null),
    createElement: (tag) => makeEl(tag),
  };

  const { initChipInput } = await import('../src/lib/chipInput.js');
  const ok = initChipInput(wrapper);
  assert.equal(ok, true, 'initChipInput should accept the stub markup');

  return {
    hidden,
    textInput,
    chips() { return wrapper.querySelectorAll('.chip-text').map((c) => c.textContent); },
    reset() {
      for (const b of wrapper.querySelectorAll('.chip-remove')) {
        b.dispatchEvent({ type: 'click', stopPropagation() {} });
      }
      textInput.value = '';
    },
  };
}

const h = await setup();

console.log('\nSearch clicked straight after typing');

// The blur commit waits 50 ms. A click landing sooner used to search without
// the roll and return the whole municipality or city.
test('chip-input:commit takes the half-typed roll at once', () => {
  h.reset();
  h.textInput.value = '65400';
  h.hidden.dispatchEvent(new Event('chip-input:commit'));
  assert.equal(h.hidden.value, '65400');
  assert.deepEqual(h.chips(), ['65400']);
  assert.equal(h.textInput.value, '');
});

test('chip-input:commit with nothing typed leaves the rolls alone', () => {
  h.reset();
  h.textInput.value = '65400';
  h.hidden.dispatchEvent(new Event('chip-input:commit'));
  h.hidden.dispatchEvent(new Event('chip-input:commit'));
  assert.equal(h.hidden.value, '65400');
});

test('the Search button commits the typed roll before it searches', () => {
  const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.match(main, /\$search\.addEventListener\('click', \(\) => \{\s*\$roll\??\.dispatchEvent\(new Event\('chip-input:commit'\)\);\s*runSearch\(\);\s*\}\);/);
});

const failed = results.filter((r) => r.status === 'fail');
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length) process.exit(1);
