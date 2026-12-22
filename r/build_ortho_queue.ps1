# build_ortho_queue.ps1
#
# Rebuild several ortho years back to back with build_ortho_tiles.ps1, each in
# its own work folder D:\WpgOrtho\<year>. After a year builds, its master
# GeoTIFF and coverage outline go to the PRIVATE R2 bucket wpg-ortho-masters
# (rclone remote r2-masters) and its .pmtiles to staging/ in the public bucket
# wpg-ortho (remote r2), in the background while the next year builds; each
# local file is deleted only once R2 reports the same size. The app reads only
# wpg-ortho/wpg-ortho-<year>.pmtiles: going live is a server-side copy out of
# staging/ (no second copy of the tiles is kept anywhere).
#
#   r2-masters:wpg-ortho-masters/masters/wpg-ortho-<year>-3857.tif   -MasterClass
#   r2-masters:wpg-ortho-masters/coverage/wpg-ortho-<year>-coverage.geojson
#   r2:wpg-ortho/staging/wpg-ortho-<year>.pmtiles
#
# A year whose ECW has no embedded SRS is retried once with EPSG:26914 (UTM
# 14N); the build's coverage sanity check fails it if that lands tiles off
# Winnipeg. A failed year is logged and skipped, its files left in place.
# Before each year starts, the queue waits until D: has -MinFreeGB free.
#
# R2 Infrequent Access bills operations with no free tier, rounded UP to a
# whole million: the first IA write or read in a billing cycle (ours runs the
# 11th to the 10th) costs $9.00 + $0.90, and further ones that cycle cost
# nothing more. So masters default to STANDARD (chosen 2026-12-17: a few
# dollars a year more, no surprise charge when they are touched again).
#
#   pwsh -File r\build_ortho_queue.ps1
#   pwsh -File r\build_ortho_queue.ps1 -Years 2018,2016

param(
  [int[]]  $Years     = @(2024, 2026, 2021, 2018, 2016, 2014, 2012, 2009, 2005),
  [string] $Root      = 'D:\WpgOrtho',
  [string] $Remote    = 'r2-masters:wpg-ortho-masters',
  [string] $MasterClass = 'STANDARD',
  [string] $TilesRemote = 'r2:wpg-ortho/staging',
  [int]    $MinFreeGB = 90,
  [string] $Builder   = (Join-Path $PSScriptRoot 'build_ortho_tiles.ps1')
)
$ErrorActionPreference = 'Continue'
New-Item -ItemType Directory -Force -Path $Root | Out-Null
$summary = Join-Path $Root 'queue-summary.log'
function Note($m) { $line = "$(Get-Date -Format 'yyyy-MM-dd HH:mm')  $m"; Write-Host $line; Add-Content $summary $line }
function FreeGB { [math]::Round((Get-PSDrive (Split-Path $Root -Qualifier).TrimEnd(':')).Free / 1GB) }
$coverageDir = Join-Path $PSScriptRoot '..\web\public\ortho-coverage'

# 20-25 cm years: z19 holds all their detail; z20 would only upsample.
$resFor = @{ 2005 = 0.3; 2009 = 0.3 }

# Upload one file, compare sizes, delete the local copy only on a match.
$uploadJob = {
  param($local, $dest, $class, $summary)
  # --s3-no-check-bucket: the r2: key cannot create buckets, and a multipart
  # upload otherwise tries CreateBucket first and gets 403 (2026-12-18).
  $args2 = @('copyto', $local, $dest, '--s3-no-check-bucket', '--s3-upload-concurrency', '8', '--s3-chunk-size', '64M', '--retries', '5')
  if ($class) { $args2 += @('--s3-storage-class', $class) }
  rclone @args2 2>&1 | Out-Null
  $remote = (rclone lsjson $dest 2>$null | ConvertFrom-Json)
  $ok = $remote -and ($remote[0].Size -eq (Get-Item $local).Length)
  $stamp = Get-Date -Format 'yyyy-MM-dd HH:mm'
  if ($ok) { Remove-Item $local -Force; Add-Content $summary "$stamp  uploaded + deleted local: $dest" }
  else     { Add-Content $summary "$stamp  UPLOAD FAILED (local kept): $local -> $dest" }
}
$jobs = @()

foreach ($y in $Years) {
  while ((FreeGB) -lt $MinFreeGB) {
    Note "$y waiting: D: has $(FreeGB) GB free, need $MinFreeGB (uploads still running?)"
    Start-Sleep 600
  }
  $dir = Join-Path $Root $y
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  $log = Join-Path $dir "build-$y.log"
  $extra = @(); if ($resFor.ContainsKey($y)) { $extra = @('-TargetResM', $resFor[$y]) }
  Note "$y start ($dir, $(FreeGB) GB free)"
  pwsh -NoProfile -File $Builder -Year $y -WorkDir $dir @extra *>&1 | Tee-Object $log | Out-Null
  $code = $LASTEXITCODE
  if ($code -ne 0 -and (Select-String -Path $log -Pattern 'NO embedded SRS' -Quiet)) {
    Note "$y has no embedded SRS - retrying with EPSG:26914"
    pwsh -NoProfile -File $Builder -Year $y -WorkDir $dir -SourceSrs 'EPSG:26914' @extra *>&1 | Tee-Object -Append $log | Out-Null
    $code = $LASTEXITCODE
  }
  $master = Join-Path $dir "wpg-ortho-$y-3857.tif"
  $pm     = Join-Path $dir "wpg-ortho-$y.pmtiles"
  $cov    = Join-Path $coverageDir "wpg-ortho-$y-coverage.geojson"
  if ($code -eq 0 -and (Test-Path $pm) -and (Test-Path $master)) {
    Note "$y built: pmtiles $([math]::Round((Get-Item $pm).Length/1GB,2)) GB, master $([math]::Round((Get-Item $master).Length/1GB,2)) GB - uploading"
    rclone copyto $cov "$Remote/coverage/wpg-ortho-$y-coverage.geojson" 2>&1 | Out-Null
    $jobs += Start-Job $uploadJob -ArgumentList $pm,     "$TilesRemote/wpg-ortho-$y.pmtiles",         '',            $summary
    $jobs += Start-Job $uploadJob -ArgumentList $master, "$Remote/masters/wpg-ortho-$y-3857.tif",     $MasterClass,  $summary
  } else {
    Note "$y FAILED (exit $code) - see $log; its files are left in place"
  }
}
Note 'all builds done - waiting for uploads'
$jobs | Wait-Job | Out-Null
$jobs | Remove-Job
Note "queue done ($(FreeGB) GB free)"
