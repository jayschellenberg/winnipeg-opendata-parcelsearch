// Tests for the recent-jobs list (ported from the Manitoba app, 2026-12-02):
// the pure ordering and cap, the job identity, and that a browser without
// IndexedDB degrades to an empty list rather than throwing (node has no
// IndexedDB, which is exactly that case).
//
// Run: cd web && node test/recentJobs.test.js

import assert from 'node:assert/strict';
import {
  orderAndCap, recentJobId, RECENT_JOBS_CAP, recentJobsAvailable, listRecentJobs, getRecentJob, addRecentJob,
} from '../src/lib/recentJobs.js';

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
}

await test('newest-used first, capped, and the rest handed back to delete', () => {
  const recs = Array.from({ length: 11 }, (_, i) => ({ id: `j${i}`, usedAt: `2026-10-${String(i + 1).padStart(2, '0')}T00:00:00Z` }));
  const { keep, drop } = orderAndCap(recs);
  assert.equal(RECENT_JOBS_CAP, 8);
  assert.deepEqual(keep.map((r) => r.id), ['j10', 'j9', 'j8', 'j7', 'j6', 'j5', 'j4', 'j3']);
  assert.deepEqual(drop.map((r) => r.id).sort(), ['j0', 'j1', 'j2']);
  assert.deepEqual(orderAndCap([null, { usedAt: 'x' }]).keep, [], 'records without an id are ignored');
});
await test('a reopened job keeps its identity (saved time + name)', () => {
  assert.equal(recentJobId({ savedAt: '2026-10-07T12:00:00Z', name: 'Subject roll 300' }), '2026-10-07T12:00:00Z|Subject roll 300');
  assert.equal(recentJobId({}), '|');
});
await test('no IndexedDB: an empty list, never a throw', async () => {
  assert.equal(recentJobsAvailable(), false);
  assert.deepEqual(await listRecentJobs(), []);
  assert.equal(await getRecentJob('x'), null);
  await addRecentJob({ name: 'a', savedAt: 'b' }, '{}');
});
console.log(`\n${passed} passed`);
