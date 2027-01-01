# scheduled_download.ps1
#
# Semi-annual unattended job: download every City of Winnipeg Open Data layer
# in the r/wpg_datasets.R registry (20 today: zoning, assessment parcels,
# survey parcels, addresses, the OurWinnipeg policy areas, and archive-only
# lists the City overwrites in place, such as vacant building orders) via
# paginated SODA, archive them into WpgSnapshots with provenance, then remove
# the repo-dir copies that are now archived. Registered as a Windows Scheduled
# Task by r/setup_schedule.ps1. Logs to WpgSnapshots\_download_logs\.
#
# Run manually any time:  powershell -ExecutionPolicy Bypass -File r\scheduled_download.ps1

param(
    # Send one alert through both channels and exit, changing nothing else.
    # This is the ONLY way to prove alerts reach a human: ntfy's anonymous
    # publish answers HTTP 200 for any topic string, subscribed or not, so a
    # wrong topic is indistinguishable from a right one in the logs.
    [switch]$TestAlert
)

$ErrorActionPreference = 'Continue'
$repo        = 'D:\Dropbox\ClaudeCode\WpgOpenData\ParcelSearch'
$archiveRoot = 'D:\Dropbox\Appraisal\Web\WpgSnapshots'

# PATH lookup first; the pinned fallback matches the currently installed R
# (checked 2026-07: R-4.6.1). If both miss, Fail() below fires loudly.
$rscript = (Get-Command Rscript.exe -ErrorAction SilentlyContinue).Source
if (-not $rscript) { $rscript = 'C:\Program Files\R\R-4.6.1\bin\Rscript.exe' }

$logDir = Join-Path $archiveRoot '_download_logs'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$log = Join-Path $logDir ("download_{0}.log" -f (Get-Date -Format 'yyyyMMdd_HHmmss'))
function Log($m) { ('{0}  {1}' -f (Get-Date -Format 's'), $m) | Tee-Object -FilePath $log -Append | Out-Null; Write-Output $m }

# Failure-email helper (best-effort; tolerant of missing setup).
. (Join-Path $PSScriptRoot 'lib_mail.ps1')

# ntfy topic for this job. The -jks suffix is the convention across these
# projects and it is load-bearing, not decoration: this exact string is what
# gets subscribed in the ntfy app, and ntfy's anonymous publish answers HTTP
# 200 for ANY topic -- so a merely-plausible variant reports success forever
# while reaching nobody. Prove the wiring with -TestAlert, never by reading it.
$WpgNtfyTopic = 'wpgps-semiannual-download-jks'

if ($TestAlert) {
  Send-FailureMail `
    -Subject 'Wpg Open Data: TEST - semi-annual download alerts' `
    -Body ("Test alert from scheduled_download.ps1 on $env:COMPUTERNAME at $(Get-Date -Format s).`n" +
           "If this reached you, semi-annual download failure alerts are wired up.`n" +
           "ntfy topic: wpgps-semiannual-download-jks") `
    -Topic $WpgNtfyTopic | Tee-Object -FilePath $log -Append | Out-Null
  $a = $global:WpgLastAlert
  Log ("TestAlert: email={0} push={1} topic={2} verified={3}" -f `
       $a.Emailed, $a.Pushed, $a.Topic, $a.Delivered)
  # Exit non-zero when NEITHER channel worked, so a human running this in a
  # pipeline notices instead of reading past it.
  if ($a.Emailed -or $a.Pushed) { exit 0 } else { exit 1 }
}



# Loud failure: write a dated FAILED marker at the archive root (where it's
# seen in normal file browsing), send an email with the log tail, skip the
# destructive cleanup step, exit 1. The run is unattended twice a year -
# a quiet failure costs a snapshot.
function Fail($why) {
  Log "FAILED: $why - skipping cleanup; repo-dir downloads left in place."
  $marker = Join-Path $archiveRoot ("FAILED-download-{0}.txt" -f (Get-Date -Format 'yyyy-MM-dd'))
  @("$(Get-Date -Format 's')  scheduled_download.ps1 failed", "Reason: $why", "Log: $log") |
    Set-Content -Path $marker
  $tail = ''
  try { $tail = (Get-Content $log -Tail 60 -ErrorAction Stop) -join "`n" } catch {}
  $body = "Reason: $why`n`nFull log: $log`n`nLast 60 lines:`n$tail"
  Send-FailureMail -Subject "Wpg Open Data: scheduled_download FAILED" -Body $body -Topic $WpgNtfyTopic | Tee-Object -FilePath $log -Append | Out-Null
  exit 1
}

Log '=== Winnipeg Open Data download + archive ==='
if (-not (Test-Path $rscript)) { Fail "Rscript not found at $rscript" }

Log 'Step 1/3: download_parcels.R (paginated)'
& $rscript (Join-Path $repo 'r\download_parcels.R') *>> $log
$dlExit = $LASTEXITCODE
$extrasNote = ''
if ($dlExit -eq 3) {
  # Only archive-only extras failed; the core layers are complete. Archive
  # them and report the gap in the closing message.
  $extrasLine = (Select-String -Path $log -Pattern 'EXTRAS FAILED: .*' | Select-Object -Last 1).Matches[0].Value
  $extrasNote = "$extrasLine. Rerun r\scheduled_download.ps1 today to fill the gap; finished layers are skipped."
  Log $extrasNote
} elseif ($dlExit -ne 0) { Fail "download_parcels.R exited $dlExit" }

Log 'Step 2/3: archive_snapshot.R (file into WpgSnapshots + provenance)'
& $rscript (Join-Path $repo 'r\archive_snapshot.R') *>> $log
if ($LASTEXITCODE -ne 0) { Fail "archive_snapshot.R exited $LASTEXITCODE" }

Log 'Step 3/3: clean repo-dir downloads now safely archived'
Get-ChildItem $repo -File |
  Where-Object { $_.Name -match '^[A-Za-z][A-Za-z0-9]*_\d{8}\.gpkg$' } |
  ForEach-Object {
    # An archived copy in a real year folder (not a _partial/_superseded/_-dir),
    # byte-size-identical to the repo copy - existence alone isn't proof the
    # copy completed.
    $archived = Get-ChildItem -Recurse -File -Filter $_.Name $archiveRoot -ErrorAction SilentlyContinue |
                Where-Object { $_.DirectoryName -notmatch '\\_' } | Select-Object -First 1
    if ($archived -and $archived.Length -eq $_.Length) {
      Remove-Item $_.FullName -Force -ErrorAction SilentlyContinue; Log "cleaned $($_.Name)"
    } elseif ($archived) {
      Log "kept $($_.Name) (archived copy size mismatch: archive $($archived.Length) vs repo $($_.Length) bytes)"
    } else {
      Log "kept $($_.Name) (no archived copy found)"
    }
  }

# Step 4 (non-fatal): retention. Deletes extra captures closer than ~5 months
# to a kept one, never the newest capture or a published history source (see
# r/prune_snapshots.R). Non-fatal: the new capture is already archived, and a
# prune problem must not be reported as a failed download.
Log 'Step 4: prune_snapshots.R --apply (retention: ~1 capture per 6 months)'
& $rscript (Join-Path $repo 'r\prune_snapshots.R') --apply *>> $log
if ($LASTEXITCODE -ne 0) { Log "  prune exited $LASTEXITCODE - nothing is lost by skipping it; rerun: Rscript r\prune_snapshots.R --apply" }

# A clean run supersedes any earlier FAILED marker.
Get-ChildItem $archiveRoot -File -Filter 'FAILED-download-*.txt' -ErrorAction SilentlyContinue |
  ForEach-Object { Remove-Item $_.FullName -Force -ErrorAction SilentlyContinue; Log "cleared stale marker $($_.Name)" }

# Success reminder: archiving is automatic, but the app's historical overlay
# stays on its pinned CDN snapshot until the shard pipeline is re-run and the
# SHA re-pinned. Twice a year, so nudge by email too (best-effort).
$reminder = @(
  $(if ($extrasNote) { $extrasNote } else { 'The semi-annual snapshot download + archive completed cleanly.' }),
  '',
  'REMINDER: the app still serves its previously pinned historical snapshot.',
  'To advance the historical overlay to this capture, run the shard pipeline:',
  '  1. Rscript r\build_historical_shards.R --year <year of new snapshot>',
  '  2. Rscript r\sanitize_shards.R',
  '  3. Rscript r\build_lineage.R  and  Rscript r\build_snapshot_details.R',
  '  4. Rscript r\build_historical_shards.R --index-only',
  '  5. Rscript r\verify_shards.R   (must pass before publishing)',
  '  6. commit + push wpg-parcel-history, then pin the new commit SHA in',
  '     web/src/soda.js (HISTORICAL_CDN), npm run build, commit + push.',
  '  7. Build and upload its map tiles BEFORE pushing the new pin:',
  '     Rscript r\build_historical_tiles.R --snapshot <date> --publish',
  '     and commit web/public/historical-tiles-meta.json with the pin.',
  '  8. Keep the site at two snapshots a year (Jason, 2026-12-02). RETIRE any',
  '     capture that lands off the January 1 / July 1 cycle: git rm its folder',
  '     and its details\<date> folder in wpg-parcel-history, move its WpgSnapshots gpkgs into a _retired',
  '     folder, rerun steps 3-6, drop it from historical-tiles-meta.json and,',
  '     once the site is live without it, delete its wpg-hist-<date>* objects',
  '     from R2.',
  '(The retention prune never deletes a capture a published history',
  'snapshot names as its source; see r\prune_snapshots.R.)',
  '',
  'NOT part of this reminder: the citywide PARCEL TILES. They rebuild and',
  'deploy themselves on the 2nd of every month - including tomorrow -',
  'via WpgParcelTilesMonthly -> r\rebuild_tiles.ps1. Do not rebuild them',
  'by hand just because a snapshot landed; the historical shards above are',
  'the only thing this capture still needs from you.',
  '',
  "Log: $log"
) -join "`n"
Log 'REMINDER: snapshot archived - run the historical shard rebuild to advance the app (see email / script header).'
$subject = 'Wpg Open Data: semi-annual snapshot archived - shard rebuild pending'
if ($extrasNote) { $subject += ' (some extra lists FAILED)' }
Send-FailureMail -Subject $subject -Body $reminder -Topic $WpgNtfyTopic |
  Tee-Object -FilePath $log -Append | Out-Null
Log '=== done ==='
