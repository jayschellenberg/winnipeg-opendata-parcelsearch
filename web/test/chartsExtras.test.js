// The Charts window extras ported from the Manitoba app (2026-12-02):
// time adjustment, the trim, Table view, the Comparables map and comp
// table, the panels (Comparables, Excluded records, Filter waterfall) and
// the work file. The maths is tested in salesCharts / salesWaterfall /
// workFile tests; this pins the wiring in charts/main.js and charts.html,
// which no unit test can reach without sales data.
// Run: cd web && node test/chartsExtras.test.js
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const js = readFileSync(new URL('../src/charts/main.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../charts.html', import.meta.url), 'utf8');

let failed = 0;
let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log(`  ✓ ${name}`); }
  catch (err) { failed++; console.log(`  ✗ ${name}\n    ${err.message}`); }
}

/** Body of a top-level `function name(`, brace-balanced. */
function fnBody(name) {
  const start = js.search(new RegExp(`^(async )?function ${name}\\(`, 'm'));
  assert.ok(start >= 0, `charts/main.js defines ${name}()`);
  let i = js.indexOf(') {', start) + 2;
  let depth = 0;
  for (; i < js.length; i++) {
    if (js[i] === '{') depth++;
    else if (js[i] === '}' && --depth === 0) break;
  }
  return js.slice(start, i + 1);
}

console.log('chartsExtras');

test('every element the page looks up by id is in charts.html (or built at run time)', () => {
  const built = new Set(['comps-panel', 'excl-panel', 'excl-reason-list', 'waterfall-panel']);
  const ids = [...js.matchAll(/getElementById\('([^']+)'\)/g)].map((m) => m[1]);
  assert.ok(ids.length > 20);
  for (const id of ids) {
    if (built.has(id)) continue;
    assert.ok(html.includes(`id="${id}"`), `charts.html has #${id}`);
  }
});

test('render() holds the chart grid in place around the redraw', () => {
  const body = fnBody('render');
  assert.ok(body.includes('drawAll()'), 'render is the wrapper round the redraw');
  assert.ok(body.includes('window.scrollBy(0, drift)'), 'the grid stays where it was in the window');
});

test('the redraw resets the per-measure analysis, counts its own filters and draws the panels', () => {
  const body = fnBody('drawAll');
  assert.ok(body.includes('analysisCache = new Map()'), 'a stale trim or trend never outlives a render');
  assert.ok(body.includes('pageCounts = {'), 'counts for the waterfall');
  assert.ok(body.includes('renderPanels()'));
  assert.ok(body.indexOf('renderPanels()') < body.indexOf('if (!received)'), 'panels drawn before the empty-state return');
});

test('the main window\'s filter waterfall is taken from the message', () => {
  assert.ok(/waterfall = msg\.waterfall \|\| null;/.test(js));
});

test('the trim is the CMS page\'s only; the ADF Overview shows every sale', () => {
  assert.ok(js.includes("const trimOn = () => opts.trim && page === 'cms';"));
});

test('the Comparables map tab is on the CMS page, beside the comp table', () => {
  const body = fnBody('mapTabs');
  const cms = body.indexOf("if (page === 'cms')");
  const comp = body.indexOf("tabs.push(['Comparables'");
  assert.ok(cms >= 0 && comp > cms, 'in the CMS branch');
  assert.ok(body.includes('compTableCard(rows)'));
});

test('map points carry the comp number as their label', () => {
  assert.ok(fnBody('pointsFc').includes('label: tagOf(r)'));
});

test('Table view and the panels write cells with textContent, never innerHTML (addresses come from the CSV)', () => {
  for (const name of ['tableViewSection', 'compTableCard', 'renderCompsPanel', 'renderExclPanel', 'renderWaterfallPanel']) {
    assert.ok(!fnBody(name).includes('innerHTML'), `${name} has no innerHTML`);
  }
});

test('the excluded panel never redraws under a reason being typed', () => {
  const body = fnBody('renderExclPanel');
  assert.ok(body.indexOf('det.contains(active)') < body.indexOf("body.textContent = ''"));
});

test('tags and reasons follow the grid through the storage event', () => {
  assert.ok(/e\.key === COMP_TAGS_KEY\) \{ tags = readTags\(\); render\(\); \}/.test(js));
  assert.ok(/e\.key === EXCL_REASONS_KEY\) \{ reasons = readReasons\(\);/.test(js));
});

test('the effective date is not persisted unless pinned', () => {
  const body = fnBody('readOpts');
  assert.ok(body.includes('if (raw.effDatePinned'), 'a stale date never looks deliberate');
});

test('the Water tab and map: flag-based, on both pages', () => {
  assert.ok(js.includes('function extraChartTabs(rows) { return waterCharts(rows); }'));
  assert.ok(fnBody('mapTabs').includes("tabs.push(['Water'"));
  const body = fnBody('waterCharts');
  for (const want of ['waterPremium(', 'pairedSales(', 'WATER_GROUPS', 'boxCard(']) assert.ok(body.includes(want), want);
  // No distance or flood chart: Winnipeg has neither per sale.
  assert.ok(!/distFt|flood/i.test(body));
  // Water tables reach the work file as tables, not blank PNGs.
  assert.ok(fnBody('workItems').includes('if (c.tableModel)'));
});

test('the main window sends the water field with each chart row', () => {
  const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const at = main.indexOf('function publishSalesToCharts(');
  const body = main.slice(at, at + 6000);
  assert.ok(body.includes('property_influences: p.property_influences'));
  assert.ok(body.includes('_waterLoaded: p._waterLoaded'));
});

test('a dot click excludes the sale through the grid; shift-click tags it', () => {
  const body = fnBody('onDotClick');
  assert.ok(body.includes("toggleSaleTag(rec, 'comps')"), 'shift-click is the comp tag');
  assert.ok(body.includes('setSalesExcluded([rec], rec.selected)'), 'a plain click toggles the tick');
  const send = fnBody('setSalesExcluded');
  assert.ok(send.includes('if ($freeze.checked) return;'), 'off while frozen');
  assert.ok(send.includes("type: 'set-excluded'"), 'the grid owns the selection');
  const mainJs = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.ok(mainJs.includes("e.data?.type === 'set-excluded'"), 'the main window listens');
  assert.ok(mainJs.includes('_selKey: rowSelKey(r),'), 'each chart row carries its grid key');
});

test('rates are $/Lot SF and $/Bldg SF, not $/Acre', () => {
  assert.ok(js.includes("title: '$/Lot SF'"));
  assert.ok(js.includes("title: '$/Bldg SF'"));
  assert.ok(!/\$\/Acre/.test(fnBody('compTableModel')));
});

console.log(failed ? `\n${failed} failed` : `\n${passed} passed`);
process.exit(failed ? 1 : 0);
