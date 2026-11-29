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
