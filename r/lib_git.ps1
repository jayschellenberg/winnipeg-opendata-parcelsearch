# lib_git.ps1 -- bring a local branch up to date with origin before an
# unattended push.
#
# WHY THIS EXISTS. Unattended publish scripts commit into a working copy that also
# takes PR merges on GitHub; a plain push is then rejected (fetch first). Seen in
# the Manitoba parcel search on 2026-11-29. Kept in step with
# MBOpenData\mb-parcelsearch\git-sync-lib.ps1 (same function, same tests).
#
# Sync-GitBeforePush fetches origin and rebases the current branch onto
# origin/<branch> with --autostash (uncommitted edits in the working copy are
# set aside and put back). It reports failure, and the caller must NOT push,
# when:
#   - the fetch fails;
#   - the rebase conflicts (it is aborted: the local commit is kept, the
#     working copy is as it was);
#   - the rebase worked but putting the uncommitted edits back conflicted.
#     git exits 0 in that case and leaves conflict markers in the files (the
#     edits stay in `git stash list`), so it is checked for explicitly.
# A detached HEAD, or a branch that origin does not have yet, is reported as
# Ok with nothing done: there is nothing to rebase onto.
#
# Returns [pscustomobject] @{ Ok; Reason; Output } -- Output is git's text, for
# the caller's log. Tests: r/lib_git.tests.ps1 (run by web/test/gitSync.test.js).
#
# Push-GitWithRetry (below) wraps sync + push and retries when origin moves
# between the two. Prefer it over a bare Sync-GitBeforePush + `git push`.
#
# ASCII-only, Windows PowerShell 5.1 clean -- same constraints as the scripts.

function Sync-GitBeforePush {
  param([Parameter(Mandatory = $true)][string]$Repo, [string]$Remote = 'origin')
  # git writes progress to stderr; under a caller's 'Stop' that would throw.
  $ErrorActionPreference = 'Continue'
  $out = New-Object System.Collections.Generic.List[string]
  function Run([string[]]$gitArgs) {
    & git -C $Repo @gitArgs 2>&1 | ForEach-Object { $out.Add("$_") }
    return $LASTEXITCODE
  }
  function Result([bool]$ok, [string]$reason) {
    [pscustomobject]@{ Ok = $ok; Reason = $reason; Output = $out.ToArray() }
  }

  $branch = "$(& git -C $Repo branch --show-current 2>$null)".Trim()
  if (-not $branch) { return (Result $true 'detached HEAD -- nothing to sync') }

  if ((Run @('fetch', $Remote, $branch)) -ne 0) {
    # A branch origin does not have yet is not an error: nothing to rebase onto.
    & git -C $Repo ls-remote --exit-code --heads $Remote $branch 2>$null | Out-Null
    if ($LASTEXITCODE -eq 2) { return (Result $true "$Remote has no '$branch' yet -- nothing to sync") }
    return (Result $false "git fetch $Remote $branch failed in $Repo -- not pushed. Local commit kept.")
  }

  if ((Run @('rebase', '--autostash', "$Remote/$branch")) -ne 0) {
    Run @('rebase', '--abort') | Out-Null
    return (Result $false ("rebase onto $Remote/$branch conflicted in $Repo, so it was aborted -- not pushed. " +
      "The local commit is kept; rebase it by hand, then push."))
  }

  $unmerged = @(& git -C $Repo diff --name-only --diff-filter=U 2>$null)
  if ($unmerged.Count) {
    return (Result $false ("rebased onto $Remote/$branch in $Repo, but uncommitted edits conflicted when put back: " +
      "$($unmerged -join ', '). Not pushed. Fix the conflict markers in those files (the edits are also " +
      "kept in 'git stash list'), then push."))
  }
  return (Result $true "up to date with $Remote/$branch")
}

# Push-GitWithRetry -- sync, push, and if origin REJECTS the push because it
# moved in the meantime, sync again and retry.
#
# Sync-GitBeforePush closes most of the gap, but not all of it: a PR merged on
# GitHub between the fetch and the push (seconds apart, but the job runs at a
# fixed time every week) still gets "rejected ... fetch first". Only that kind
# of rejection is retried. Anything else -- auth, network, a protected branch,
# a hook -- fails at once: retrying would only delay the alert. A sync failure
# (rebase conflict, fetch failure) also stops at once, without pushing.
#
# -Ref is what gets pushed: HEAD (the current branch) by default; a caller that
# has always pushed a named branch (`git push origin main`) passes -Ref main.
#
# Returns the same shape as Sync-GitBeforePush: @{ Ok; Reason; Output }, with
# Output covering every sync and push attempt, for the caller's log.
# Kept in step with MBOpenData\mb-parcelsearch\git-sync-lib.ps1.
function Push-GitWithRetry {
  param([Parameter(Mandatory = $true)][string]$Repo, [string]$Remote = 'origin',
        [string]$Ref = 'HEAD', [int]$Attempts = 3, [int]$DelaySeconds = 5)
  $ErrorActionPreference = 'Continue'
  $out = New-Object System.Collections.Generic.List[string]
  $reason = ''
  for ($n = 1; $n -le $Attempts; $n++) {
    $s = Sync-GitBeforePush $Repo $Remote
    $s.Output | ForEach-Object { $out.Add($_) }
    if (-not $s.Ok) {
      return [pscustomobject]@{ Ok = $false; Reason = $s.Reason; Output = $out.ToArray() }
    }
    $push = @(& git -C $Repo push $Remote $Ref 2>&1 | ForEach-Object { "$_" })
    $code = $LASTEXITCODE
    $push | ForEach-Object { $out.Add($_) }
    if ($code -eq 0) {
      $note = if ($n -gt 1) { " (attempt $n of $Attempts)" } else { '' }
      return [pscustomobject]@{ Ok = $true; Reason = "pushed to $Remote$note"; Output = $out.ToArray() }
    }
    $text = $push -join "`n"
    # 'fetch first' / 'non-fast-forward': origin has commits we lack.
    # 'incorrect old value provided' / 'failed to update ref' / 'stale info' /
    # 'cannot lock ref': origin moved while this push was in flight (the first
    # is what git itself prints; the tests reproduce it with a pre-push hook).
    $raced = $text -match 'fetch first|non-fast-forward|incorrect old value|failed to update ref|stale info|cannot lock ref'
    if (-not $raced) {
      return [pscustomobject]@{ Ok = $false; Reason = "git push to $Remote failed in $Repo (exit $code) -- not a race with origin, so not retried. Local commit kept."; Output = $out.ToArray() }
    }
    $reason = "git push to $Remote was rejected $Attempts time(s) in $Repo because origin kept moving -- local commit kept; push by hand."
    if ($n -lt $Attempts) {
      $out.Add("push rejected because origin moved (attempt $n of $Attempts) -- syncing and retrying in $DelaySeconds s")
      Start-Sleep -Seconds $DelaySeconds
    }
  }
  return [pscustomobject]@{ Ok = $false; Reason = $reason; Output = $out.ToArray() }
}
