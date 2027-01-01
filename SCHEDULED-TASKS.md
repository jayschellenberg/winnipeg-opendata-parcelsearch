# Scheduled tasks — WpgOpenData\ParcelSearch

Three Windows Task Scheduler tasks keep the Winnipeg parcel-search site's data and tiles
current. Live settings verified against Task Scheduler on 2026-09-20.

Fast path for a rebuilt PC: `D:\Dropbox\ClaudeCode\_scheduled-tasks\restore-all.ps1`.
Master index: `D:\Dropbox\ClaudeCode\SCHEDULED-TASKS.md`. Broader setup is in `README.md`.

## Prerequisites on a new PC

- **Folder at the same path:** `D:\Dropbox\ClaudeCode\WpgOpenData\ParcelSearch`, a git clone on branch `main` with push credentials for `origin` (Vercel deploys from `main`).
- **Windows PowerShell 5.1**; scripts are ASCII-only for that reason.
- **R** on PATH or at `C:\Program Files\R\R-4.6.1\bin\Rscript.exe` (pinned fallback), packages digest dplyr httr2 jsonlite sf xml2.
- **WSL** with `tippecanoe` installed inside the distro (`wsl tippecanoe --version` must work).
- **gh CLI** authenticated with push and release rights on `jayschellenberg/winnipeg-opendata-parcelsearch` (release tag `parcels-pmtiles`).
- **rclone** on PATH with remote `r2` configured (Cloudflare R2 bucket `wpg-ortho`).
- **Folders:** staging `D:\wpg-tile-staging` (same volume, outside Dropbox) and archive `D:\Dropbox\Appraisal\Web\WpgSnapshots`.
- **Job clone:** `D:\wpg-jobs\ParcelSearch`, a second clone that only WpgParcelTilesMonthly uses. `r\setup_schedule.ps1` creates it (via `r\run_scheduled_job.ps1 -SetupOnly`); don't do feature work in it.
- **Email credential:** a Windows Credential Manager generic credential named `WpgScheduleMail` (username = Gmail address, password = Gmail app password) plus the `CredentialManager` PowerShell module installed under 5.1 (`Install-Module CredentialManager -Scope CurrentUser -Force`). Setup steps are in the header of `r\lib_mail.ps1`. This is a different alert path from the MBOpenData projects.
- **ntfy topics:** `wpgps-parcel-tiles-jks`, `wpgps-asset-refresh-jks`, `wpgps-semiannual-download-jks`.
- Optional env: `SODA_APP_TOKEN` (Socrata rate limits), `WPG_KEEP_MIN_MONTHS`, `WPG_ONLY`.

## The tasks

| Task | Schedule | Runs |
|---|---|---|
| WpgOpenDataSemiAnnualDownload | 1 Jan and 1 Jul 03:00 | `r\scheduled_download.ps1` |
| WpgAssetRefreshQuarterly | 1 Jan, Apr, Jul, Oct 03:30 | `r\refresh_assets.ps1` |
| WpgParcelTilesMonthly | 2nd of every month 03:00 | `D:\wpg-jobs\ParcelSearch\r\run_scheduled_job.ps1 -Job rebuild_tiles` |

WpgParcelTilesMonthly runs from its own clone, not this folder: since 2026-11-02, when a
session left this checkout on a feature branch overnight and the 03:00 run refused. The
launcher brings the clone up to `origin/main` and then runs `r\rebuild_tiles.ps1` there, so
the branch this folder is on no longer matters to it.

All three: `powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File <script>`,
no working directory, LogonType S4U, RunLevel Limited, 6 h limit, StartWhenAvailable,
**WakeToRun on**, restart twice at 30 min intervals, not allowed on battery.

## Recreate

One registrar creates all three with `schtasks /Create ... /F` and then `Set-ScheduledTask`
for settings and the S4U principal. Run it from an **elevated** prompt; an unelevated run
downgrades the tasks to Interactive and the verdict block says so.

```powershell
cd D:\Dropbox\ClaudeCode\WpgOpenData\ParcelSearch
powershell -ExecutionPolicy Bypass -File r\setup_schedule.ps1
Get-ScheduledTask -TaskName 'Wpg*' | Select TaskName, @{n='Logon';e={$_.Principal.LogonType}}
```

Then prove the alert path and gh from an S4U context (elevated prompt):
`powershell -ExecutionPolicy Bypass -File r\test_s4u_alert.ps1`. An interactive
`r\refresh_assets.ps1 -TestAlert` only proves the wiring for a logged-on session.

## Per-task notes

**WpgOpenDataSemiAnnualDownload.** Downloads every layer in `r\wpg_datasets.R` via
paginated SODA and archives it with provenance into WpgSnapshots. The only job that stores
history. Ends by emailing a "shard rebuild pending" reminder for the manual
`build_historical_shards.R` then `verify_shards.R` steps. Last ran 2027-01-01
(10 layers, clean); next is 2027-07-01. Ten archive-only extras were added that
day (vacant building orders, City-owned parcels, short-term rentals, heritage list,
downtown boundary, the other OurWinnipeg areas): lists the City overwrites. If only
extras fail, the core layers are still archived and the closing message says so.

**WpgAssetRefreshQuarterly.** Heartbeats (all three tasks still S4U, newest snapshot
covers the last capture, tiles under 45 days old, release asset SHA matches `origin/main`,
ortho years vs R2), then regenerates transit and neighbourhood GeoJSON and the
legacy-map layers (these three are fatal: a failure commits nothing), then, each
non-fatal, the infill-area trace (OSGeo4W Python), the DMIS zoning-amendment index
(`Rscript r/build_zoning_amendments.R --refresh`) and New Plans
(`npm run refresh:new-plans`, which reads the history repo's survey shards from
raw.githubusercontent.com and live Survey Parcels). Commits and pushes the changed
assets in one commit. Delete the `git push` line for commit-only.

New Plans dates each new survey plan to the window it first appeared in and keeps
those windows in `web/public/new-plans.geojson`. Plans found on a run get the window
(previous run, today), so a skipped or failed quarter only widens the next window;
do not hand-edit or delete the file, or every plan falls back to the coarse
snapshot windows.

**WpgParcelTilesMonthly.** Renamed from WpgParcelTilesBiMonthly on 2026-09-24, when it moved from even months to every month; `r\setup_schedule.ps1` deletes the old task if it finds it. Rebuilds the citywide parcel and All Survey Parcels archives every month; the historical per-snapshot archives (step 7) still rebuild on even months only. Fetches parcels live, tiles via WSL tippecanoe, publishes to
the GitHub release with a staged swap, copies to R2 and verifies size, pushes the meta and
sha files. Then (Step 9, non-fatal) reruns `npm run refresh:legacy-map` and commits
`district-planners.geojson` / `frequent-transit-walkshed.geojson` if they changed, so
district planner names stay within a month of the City's legacy Property Map.
Day 2 so it never contends with the 1 January / 1 July download. Preflight
fails fast if Rscript, tippecanoe, gh or rclone is missing.

## Alerting

Each script calls `Send-FailureMail` (email via the `WpgScheduleMail` credential plus ntfy)
and drops a `FAILED-*.txt` or `STALE-*.txt` marker in the archive folder.

**Verified under S4U on 2026-09-21:** email, ntfy and `gh auth status` all succeeded from
a temporary S4U task (`r\test_s4u_alert.ps1`, which runs `r\s4u_probe.ps1`). Re-run that
script from an elevated prompt after any rebuild, password change, or gh re-login; it
creates a throwaway task, runs the alert test and gh check inside it, prints a verdict and
deletes the task. Nothing else runs.

## Known drift

None between registrar and live tasks.

## Cloud routine (not Task Scheduler)

**Legacy Winnipeg Property Map - monthly new-layer check** runs in Claude Code's
cloud routines (https://claude.ai/code/routines, id `trig_014CWeBskqpQLdewEDofkoYd`),
1st of each month 07:00 Winnipeg (cron `0 13 1 * *` UTC), model claude-opus-5-5,
no connectors. It clones this repo, re-reads the legend of
https://legacy.winnipeg.ca/ppd/Mapping/PropertyMap/default.stm (the `legendlayer`
tree in JS/aerialmap.js), diffs it against `docs/legacy-property-map-layers.json`,
and when layers were added or removed opens a PR that updates that baseline and
describes each new layer (mapapi id, metadata, Open Data match, how to wire it the
way `web/scripts/build-legacy-map-geojson.mjs` does). No change, no PR. It needs
nothing on this PC; created 2026-10-09.
