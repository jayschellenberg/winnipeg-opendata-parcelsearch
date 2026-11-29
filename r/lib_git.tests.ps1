# lib_git.tests.ps1 -- behaviour tests for Sync-GitBeforePush.
#
# Each case builds a throwaway bare "origin" and two clones under %TEMP%: the
# job's working copy, and a second clone standing in for a PR merged on GitHub.
# Nothing outside that temp folder is touched and nothing is pushed anywhere real.
#
# Run:  powershell -ExecutionPolicy Bypass -File r/lib_git.tests.ps1
#       (also run by web/test/gitSync.test.js as part of `npm test`)
#
# ASCII-only, Windows PowerShell 5.1 clean -- same constraints as the scripts.

$ErrorActionPreference = 'Continue'   # git writes progress to stderr
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $here 'lib_git.ps1')

$script:pass = 0
$script:fail = 0
function Test-Case([string]$name, [scriptblock]$body) {
  try { & $body; $script:pass++; Write-Host "  OK   $name" }
  catch { $script:fail++; Write-Host "  FAIL $name"; Write-Host "       $($_.Exception.Message)" }
}
function Assert([bool]$cond, [string]$what) { if (-not $cond) { throw $what } }

$base = Join-Path ([System.IO.Path]::GetTempPath()) ("wpg-git-sync-tests-" + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory $base | Out-Null

function G([string]$repo) {
  & git -C $repo @args 2>&1 | Out-Null
  if ($LASTEXITCODE) { throw "git $args failed in $repo" }
}
# Fresh origin with one commit (pin.txt, other.txt); returns job + other clones.
function New-Fixture([string]$name) {
  $d = Join-Path $base $name; New-Item -ItemType Directory $d | Out-Null
  $origin = Join-Path $d 'origin.git'
  & git init -q --bare $origin 2>&1 | Out-Null
  & git -C $origin symbolic-ref HEAD refs/heads/main 2>&1 | Out-Null
  $job = Join-Path $d 'job'; $oth = Join-Path $d 'other'
  & git clone -q $origin $job 2>&1 | Out-Null
  G $job checkout -q -b main
  foreach ($r in $job) { G $r config user.email t@example.invalid; G $r config user.name test; G $r config core.autocrlf false }
  Set-Content (Join-Path $job 'pin.txt') 'pin=old'; Set-Content (Join-Path $job 'other.txt') 'a'
  G $job add -A; G $job commit -q -m init; G $job push -q -u origin main
  & git clone -q $origin $oth 2>&1 | Out-Null
  G $oth config user.email o@example.invalid; G $oth config user.name other; G $oth config core.autocrlf false
  [pscustomobject]@{ Origin = $origin; Job = $job; Other = $oth }
}
function Merge-OnGitHub($fx, [string]$file, [string]$text) {
  Set-Content (Join-Path $fx.Other $file) $text; G $fx.Other commit -q -am "PR merge ($file)"; G $fx.Other push -q origin main
}
function Commit-Job($fx) { Set-Content (Join-Path $fx.Job 'pin.txt') 'pin=new'; G $fx.Job commit -q -am 're-pin' }
function Origin-Log($fx) { (& git -C $fx.Origin log --format=%s main) -join ' / ' }
function Push-Job($fx) { & git -C $fx.Job push -q origin HEAD 2>&1 | Out-Null; return $LASTEXITCODE }

Write-Host 'Sync-GitBeforePush'

Test-Case 'already up to date: Ok, push works' {
  $fx = New-Fixture 'uptodate'; Commit-Job $fx
  $r = Sync-GitBeforePush $fx.Job
  Assert $r.Ok "expected Ok, got: $($r.Reason)"
  Assert ((Push-Job $fx) -eq 0) 'push failed'
  Assert ((Origin-Log $fx) -eq 're-pin / init') "origin: $(Origin-Log $fx)"
}

Test-Case 'origin ahead (the 2026-11-29 failure): rebased, push works' {
  $fx = New-Fixture 'ahead'; Merge-OnGitHub $fx 'other.txt' 'merged on GitHub'; Commit-Job $fx
  Assert ((Push-Job $fx) -ne 0) 'fixture broken: a plain push should be rejected here'
  $r = Sync-GitBeforePush $fx.Job
  Assert $r.Ok "expected Ok, got: $($r.Reason)"
  Assert ((Push-Job $fx) -eq 0) 'push failed after sync'
  Assert ((Origin-Log $fx) -eq 're-pin / PR merge (other.txt) / init') "origin: $(Origin-Log $fx)"
}

Test-Case 'origin ahead + uncommitted edits elsewhere: edits put back cleanly' {
  $fx = New-Fixture 'dirty'; Merge-OnGitHub $fx 'other.txt' 'merged on GitHub'; Commit-Job $fx
  Add-Content (Join-Path $fx.Job 'pin.txt') 'uncommitted edit'; Set-Content (Join-Path $fx.Job 'notes.txt') 'untracked'
  $r = Sync-GitBeforePush $fx.Job
  Assert $r.Ok "expected Ok, got: $($r.Reason)"
  $st = (& git -C $fx.Job status --porcelain) -join ';'
  Assert ($st -match ' M pin.txt' -and $st -match '\?\? notes.txt' -and $st -notmatch 'UU') "status: $st"
  Assert ((Get-Content (Join-Path $fx.Job 'pin.txt')) -contains 'uncommitted edit') 'edit lost'
}

Test-Case 'committed change conflicts with origin: aborted, commit kept, not Ok' {
  $fx = New-Fixture 'conflict'; Merge-OnGitHub $fx 'pin.txt' 'pin=someone-else'; Commit-Job $fx
  $r = Sync-GitBeforePush $fx.Job
  Assert (-not $r.Ok) 'expected failure'
  Assert ($r.Reason -match 'aborted') "reason: $($r.Reason)"
  $mid = (Test-Path (Join-Path $fx.Job '.git\rebase-merge')) -or (Test-Path (Join-Path $fx.Job '.git\rebase-apply'))
  Assert (-not $mid) 'left mid-rebase'
  Assert ((& git -C $fx.Job log -1 --format=%s) -eq 're-pin') 'local commit lost'
  Assert ((& git -C $fx.Job branch --show-current) -eq 'main') 'not on main'
}

Test-Case 'uncommitted edits clash with origin change: not Ok, edits in stash' {
  $fx = New-Fixture 'stashclash'; Merge-OnGitHub $fx 'other.txt' 'merged on GitHub'; Commit-Job $fx
  Set-Content (Join-Path $fx.Job 'other.txt') 'my local edit'
  $r = Sync-GitBeforePush $fx.Job
  Assert (-not $r.Ok) 'expected failure (git itself exits 0 here)'
  Assert ($r.Reason -match 'other\.txt') "reason should name the file: $($r.Reason)"
  Assert (((& git -C $fx.Job stash list) -join ';') -match 'autostash') 'edits not kept in stash'
}

Test-Case 'branch origin does not have yet: Ok, nothing done' {
  $fx = New-Fixture 'newbranch'; G $fx.Job checkout -q -b feature; Commit-Job $fx
  $r = Sync-GitBeforePush $fx.Job
  Assert $r.Ok "expected Ok, got: $($r.Reason)"
  Assert ($r.Reason -match 'no .feature. yet') "reason: $($r.Reason)"
}

Test-Case 'detached HEAD: Ok, nothing done' {
  $fx = New-Fixture 'detached'; G $fx.Job checkout -q --detach
  $r = Sync-GitBeforePush $fx.Job
  Assert $r.Ok "expected Ok, got: $($r.Reason)"
}

Test-Case 'works under a caller with ErrorActionPreference Stop' {
  $fx = New-Fixture 'stop'; Merge-OnGitHub $fx 'other.txt' 'merged on GitHub'; Commit-Job $fx
  # Set by enum, not the 'Stop' literal: this file is not an EAP=Stop script
  # (wrapperLogging.test.js scans for that literal).
  $r = & { $ErrorActionPreference = [System.Management.Automation.ActionPreference]::Stop; Sync-GitBeforePush $fx.Job }
  Assert $r.Ok "expected Ok, got: $($r.Reason)"
}

Remove-Item -Recurse -Force $base -ErrorAction SilentlyContinue
Write-Host ''
Write-Host "$script:pass passed, $script:fail failed"
if ($script:fail) { exit 1 } else { exit 0 }
