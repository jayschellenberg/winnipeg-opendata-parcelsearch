// Unattended git pushes: run r/lib_git.tests.ps1 as part of `npm test`, and
// pin that every push in the publish scripts rebases onto origin first.
//
// WHY THIS EXISTS. A plain push from a working copy that is behind origin (a
// PR merged on GitHub since the last pull) is rejected, and the deploy does
// not happen -- the Manitoba parcel search hit exactly that on 2026-11-29.
// The publish scripts below push through Push-GitWithRetry (r/lib_git.ps1),
// which rebases onto origin first and, if origin moves between that and the
// push, rebases again and retries; this checks no bare `git push` comes back.
// rebuild_tiles.ps1 and publish_survey_tiles.ps1 have their own pull --rebase
// retry loops and are not covered here.
//
// Run: cd web && node test/gitSync.test.js

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.join(here, '..', '..');

const results = [];
function test(name, fn) {
  try { fn(); results.push(1); console.log(`  ✓ ${name}`); }
  catch (err) { results.push(0); console.log(`  ✗ ${name}\n    ${err.message}`); }
}

/** Strip PowerShell comments (unquoted # to end of line): prose about a push is not a push. */
function stripPsComments(text) {
  return text.split('\n').map((line) => {
    let quote = null;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (quote) {
        if (c === '`') { i++; continue; }
        if (c === quote) quote = null;
        continue;
      }
      if (c === '"' || c === "'") { quote = c; continue; }
      if (c === '#') return line.slice(0, i);
    }
    return line;
  }).join('\n');
}

const SCRIPTS = ['r/publish_historical_tiles.ps1', 'r/refresh_assets.ps1'];
const PUSH = /&\s*git\b[^\n]*\spush\b/g;
const RETRY_PUSH = /Push-GitWithRetry\s+\$/g;

for (const name of SCRIPTS) {
  const src = stripPsComments(fs.readFileSync(path.join(repo, name), 'utf8'));

  test(`${name} dot-sources lib_git.ps1`, () => {
    assert.match(src, /\.\s+\(Join-Path\s+\$PSScriptRoot\s+'lib_git\.ps1'\)/,
      `${name} must dot-source the shared sync helper`);
  });

  test(`${name}: every push goes through Push-GitWithRetry`, () => {
    for (const m of src.matchAll(PUSH)) {
      const line = src.slice(0, m.index).split('\n').length;
      assert.fail(`${name}:${line} is a bare git push -- use Push-GitWithRetry so it syncs and retries`);
    }
    assert.equal([...src.matchAll(RETRY_PUSH)].length, 1,
      `${name}: expected one Push-GitWithRetry call -- has the push moved?`);
  });
}

test('r/lib_git.tests.ps1 passes', () => {
  const res = spawnSync('powershell.exe',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(repo, 'r', 'lib_git.tests.ps1')],
    { encoding: 'utf8' });
  if (res.error && res.error.code === 'ENOENT') {
    console.log('    (powershell.exe not available -- PowerShell suite not run)');
    return;
  }
  assert.equal(res.status, 0, `r/lib_git.tests.ps1 failed:\n${res.stdout}\n${res.stderr}`);
});

const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
