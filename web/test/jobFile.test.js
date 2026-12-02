// Tests for lib/jobFile.js (Save job / Open job, ported from the Manitoba
// app 2026-12-02) and its wiring in main.js. The Winnipeg rule that matters
// most: a job file never holds the sales, only a fingerprint and keys.
// Run: cd web && node test/jobFile.test.js
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  buildJob, parseJob, jobFileName, salesFingerprint, salesMatch, JOB_APP, JOB_VERSION,
} from '../src/lib/jobFile.js';
import { serializeCriteria, parseCriteria } from '../src/lib/searchCriteria.js';

let passed = 0;
let failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log(`  ✓ ${name}`); }
  catch (err) { failed++; console.log(`  ✗ ${name}\n    ${err.message}`); }
}
const mainJs = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
function fnBody(name) {
  const start = mainJs.search(new RegExp(`^(async )?function ${name}\\(`, 'm'));
  assert.ok(start >= 0, `main.js defines ${name}()`);
  let i = mainJs.indexOf(') {', start) + 2;
  let depth = 0;
  for (; i < mainJs.length; i++) {
    if (mainJs[i] === '{') depth++;
    else if (mainJs[i] === '}' && --depth === 0) break;
  }
  return mainJs.slice(start, i + 1);
}

// Synthetic: no real sale, roll or address.
const CSV = 'Roll,Instrument,Sale Date,Price\n99999999901,TEST001,2024-01-02,100000\n';
const CRITERIA = serializeCriteria({
  scalars: { subject_roll: '99999999901', radius_km: '2' }, flags: { nominal_sales: true }, lists: { zoning: ['R1-M'] }, meta: { savedAt: '2026-12-02' },
});

console.log('jobFile');

test('a job carries the criteria, keys and settings, and no sales', () => {
  const job = buildJob({
    savedAt: '2026-12-02T10:00:00Z', build: 'abc', name: 'Subject roll 99999999901',
    criteria: CRITERIA,
    sales: { name: 'export.csv', rows: 1, fingerprint: salesFingerprint(CSV) },
    grid: { sort: { col: 'roll', dir: 'desc' }, unticked: ['a:99999999901#TEST001|2024-01-02', 7] },
    tags: { comps: ['i:TEST001'], set1: [], set2: [], info: {} },
    reasons: { 'i:TEST001': 'Non-arm\'s length' },
    charts: { opts: { trim: true, effDate: '2026-06-30' }, workfileOff: ['chart:x'] },
  });
  assert.equal(job.app, JOB_APP);
  assert.equal(job.version, JOB_VERSION);
  assert.deepEqual(Object.keys(job.sales).sort(), ['fingerprint', 'name', 'rows']);
  assert.deepEqual(job.grid.unticked, ['a:99999999901#TEST001|2024-01-02'], 'non-string keys dropped');
  const text = JSON.stringify(job);
  assert.ok(!text.includes('TEST001,2024-01-02,100000'), 'no CSV row anywhere in the file');
  assert.ok(!text.includes('Sale Date,Price'), 'no CSV header either');
  const back = parseJob(text);
  assert.equal(back.criteria, CRITERIA);
  assert.equal(parseCriteria(back.criteria).scalars.subject_roll, '99999999901', 'the criteria are the saved-search format, unchanged');
  assert.deepEqual(back.grid.sort, { col: 'roll', dir: 'desc' });
  assert.equal(back.charts.opts.effDate, '2026-06-30');
});

test('buildJob refuses sales text; parseJob strips any it finds', () => {
  assert.throws(() => buildJob({ sales: { name: 'x.csv', text: CSV } }), /never holds the sales/);
  assert.throws(() => buildJob({ sales: { name: 'x.csv', rows: [] } }), /never holds the sales/);
  const hand = JSON.stringify({ app: JOB_APP, version: 1, sales: { name: 'x.csv', rows: 1, fingerprint: 'f', text: CSV } });
  const parsed = parseJob(hand);
  assert.deepEqual(Object.keys(parsed.sales).sort(), ['fingerprint', 'name', 'rows']);
  assert.ok(!JSON.stringify(parsed).includes('100000'));
});

test('parseJob refuses what it cannot apply, with a message a person can read', () => {
  assert.throws(() => parseJob('not json'), /not valid JSON/);
  assert.throws(() => parseJob('{"app":"other"}'), /not a Winnipeg Parcel Search job/);
  assert.throws(() => parseJob('{"app":"manitoba-parcelsearch-job","version":1}'), /Manitoba Parcel Search job file/);
  assert.throws(() => parseJob(`{"app":"${JOB_APP}","version":0}`), /no valid version/);
  assert.throws(() => parseJob(`{"app":"${JOB_APP}","version":${JOB_VERSION + 1}}`), /newer version/);
  const bare = parseJob(`{"app":"${JOB_APP}","version":1}`);
  assert.deepEqual(bare.grid, { sort: null, unticked: [] });
  assert.equal(bare.sales, null);
  assert.equal(bare.charts.opts, null);
});

test('the fingerprint tells the same file from another', () => {
  const f = salesFingerprint(CSV);
  assert.match(f, /^[0-9a-f]{8}-\d+$/);
  assert.equal(f, salesFingerprint(CSV));
  assert.notEqual(f, salesFingerprint(CSV.replace('100000', '100001')));
  assert.equal(salesMatch({ fingerprint: f }, { fingerprint: f }), 'same');
  assert.equal(salesMatch({ fingerprint: f }, { fingerprint: 'x' }), 'different');
  assert.equal(salesMatch({ fingerprint: f }, null), 'none');
  assert.equal(salesMatch(null, { fingerprint: f }), 'unknown');
});

test('file name: the subject roll, or "sales"', () => {
  assert.equal(jobFileName('99999999901', '2026-12-02'), 'wps-job-99999999901-2026-12-02.json');
  assert.equal(jobFileName('', '2026-12-02'), 'wps-job-sales-2026-12-02.json');
});

console.log('jobFile wiring (main.js / index.html)');

test('Save job writes the saved-search criteria and the sales FINGERPRINT, never the text', () => {
  const body = fnBody('saveJob');
  assert.ok(body.includes('criteria: serializeCriteria(collectCriteria())'));
  assert.ok(body.includes('sales: salesLoadedRef'));
  assert.ok(!/rememberUpload|parsed\.rows|\.text\b/.test(body), 'nothing from the sales text reaches the job');
  assert.ok(/salesLoadedRef = \{ name: label, rows: parsed\.rows\.length, fingerprint: salesFingerprint\(text\) \};/.test(mainJs));
});

test('an opened job pins its chart effective date and waits for its sales to restore the ticks', () => {
  const body = fnBody('openJob');
  assert.ok(body.includes('effDatePinned: !!job.charts.opts.effDate'));
  assert.ok(body.includes('applyCriteria(parseCriteria(job.criteria))'));
  assert.ok(body.includes('salesJobPending = pending'));
  const up = fnBody('handleSalesUpload');
  const run = up.indexOf('await runSalesAnalysis();');
  const restore = up.indexOf('restoreJobTicks(salesJobPending)');
  assert.ok(run >= 0 && restore > run, 'the ticks go on after the new sales are analysed');
  assert.ok(up.includes('salesJobPending = null'), 'once only');
});

test('the controls exist and the saved-search buttons are untouched', () => {
  for (const id of ['job-save', 'job-open', 'job-open-input', 'job-recent', 'criteria-save', 'criteria-load', 'criteria-file']) {
    assert.ok(html.includes(`id="${id}"`), `#${id}`);
  }
  assert.ok(mainJs.includes("getElementById('criteria-save')?.addEventListener('click', saveCriteria)"));
  assert.ok(mainJs.includes("getElementById('job-save')?.addEventListener('click', saveJob)"));
});

console.log(failed ? `\n${failed} failed` : `\n${passed} passed`);
process.exit(failed ? 1 : 0);
