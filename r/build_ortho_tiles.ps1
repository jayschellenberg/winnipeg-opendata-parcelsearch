# build_ortho_tiles.ps1
#
# Build a web basemap tileset from a City of Winnipeg aerial ORTHO year and
# emit a single PMTiles archive for the app's "Aerial <year>" basemap.
#
# Source: the City publishes each year's ortho as an ECW "Mosaic" (indexed by
# data.winnipeg.ca dataset sf35-zz6g) on Azure blob. Some years are one raw
# .ecw (2016-2021), some a .zip holding one ECW (2024), some a .zip of many
# corner-named ECW tiles (2026: 15 tiles, 96.5 GB). There is NO web tile
# service, so we tile it ourselves once per year.
#
# The City's ECWs are 3-band RGB with NO alpha: everything outside the photo
# coverage (an irregular shape, roughly the city limits plus a margin) is
# stored as WHITE pixels. Tiled as-is, that white paints over the Esri imagery
# the app draws underneath. So the build cuts the tiles to the photo's own
# outline and writes WebP tiles WITH alpha (since 2026-12-16; JPEG before).
#
# Pipeline (per year):
#   1. resolve the mosaic URL from the open-data index (or -Url)
#   2. MASTER: warp every source ECW into one EPSG:3857 GeoTIFF on the web
#      zoom grid (JPEG-in-TIFF, white where there is no photo). A zip is never
#      downloaded whole: each ECW member (plus its .prj/.eww/.aux.xml) is
#      pulled out of the REMOTE zip with `gdal vsi copy`, warped in, deleted.
#   3. COVERAGE: a 1.2 m/px copy of the master -> nearblack -white (only white
#      CONNECTED TO THE EDGE counts as fill, so white roofs stay) -> polygon,
#      pulled in by -InsetM so no white fringe survives -> GeoJSON (3857 for
#      the cut, 4326 copy into -CoverageDir for the app).
#   4. TILES: a cut VRT (-cutline coverage -dstalpha) snapped to the web tile
#      grid, tiled to WebP in parallel 40x40-tile blocks and merged by
#      mbtiles_merge.py (one gdalwarp/gdal_translate over the whole city
#      stalled on 2009, 2026-12-22); gdaladdo builds the lower zooms down to
#      z12; pmtiles convert.
#   The master is kept (the queue uploads it to R2 and deletes it): a rebuild
#   from it skips the download + the long warp.
#
# PREREQUISITES: OSGeo4W GDAL >= 3.11 with the ECW plugin (this script sources
# o4w_env.bat itself), go-pmtiles (..\..\tools\pmtiles.exe), and disk: about
# the largest source ECW + ~21 GB master + ~3x the final archive.
#
# Usage:
#   pwsh -File r\build_ortho_tiles.ps1 -Year 2024 -WorkDir D:\WpgOrtho\2024
#   ... -TargetResM 0.3      # 20-25 cm years (2005, 2009): z19 is enough

param(
  [int]    $Year        = 2024,
  [string] $Url         = '',                                   # override the auto-resolved mosaic URL
  [string] $SourceSrs   = '',                                   # assign source SRS when an ECW lacks one (2021: EPSG:26914 = UTM 14N)
  [double] $TargetResM  = 0.149,                                # 3857 m/px: 0.149 ~= z20, 0.3 ~= z19
  [int]    $WebpQuality = 80,
  [int]    $WhiteNear   = 15,                                   # nearblack -near: ECW is lossy, its white fill reads 250-255
  [double] $InsetM      = 3,                                    # pull the coverage edge in by this many 3857 m (~2 m on the ground)
  [string] $WorkDir     = 'D:\WpgOrtho',                        # scratch: OUTSIDE Dropbox + the git repo
  [string] $CoverageDir = (Join-Path $PSScriptRoot '..\web\public\ortho-coverage'),
  [string] $GdalBin     = 'C:\OSGeo4W\bin',
  [string] $PmtilesExe  = (Join-Path $PSScriptRoot '..\..\tools\pmtiles.exe'),
  [switch] $Force                                               # rebuild the master even if one exists
)
$ErrorActionPreference = 'Stop'
function Step($m) { Write-Host "`n=== $m === $(Get-Date -Format 'HH:mm')" -ForegroundColor Cyan }
function Exe($name) { Join-Path $GdalBin "$name.exe" }
function Check($what) { if ($LASTEXITCODE -ne 0) { throw "$what failed ($LASTEXITCODE)" } }

foreach ($t in 'gdal','gdalinfo','gdalwarp','gdaladdo','gdalsrsinfo','nearblack','ogr2ogr','ogrinfo') {
  if (-not (Test-Path (Exe $t))) { throw "missing tool: $(Exe $t)" }
}
if (-not (Test-Path $PmtilesExe)) { throw "missing tool: $PmtilesExe" }

# --- OSGeo4W environment (GDAL_DATA / PROJ_LIB / the ECW plugin path) ------
# The OSGeo4W environment puts its own python.exe first on PATH, which cannot
# start isolated (-I); resolve the system Python before loading it.
$Py = (Get-Command python -ErrorAction Stop).Source
$o4w = Join-Path $GdalBin 'o4w_env.bat'
if (Test-Path $o4w) {
  cmd /c "`"$o4w`" >nul 2>&1 && set" | ForEach-Object {
    if ($_ -match '^([^=]+)=(.*)$' -and $matches[1] -notmatch '^[=(]') {
      try { Set-Item -Path "Env:\$($matches[1])" -Value $matches[2] -ErrorAction Stop } catch {}
    }
  }
} else { Write-Warning "OSGeo4W env script not found at $o4w" }
if (-not ((& (Exe 'gdalinfo') --formats 2>&1) -match '(?i)\bECW\b')) {
  throw "GDAL has no ECW driver. Install once: C:\OSGeo4W\bin\osgeo4w-setup.exe -q -k -P gdal-ecw"
}

New-Item -ItemType Directory -Force -Path $WorkDir, $CoverageDir | Out-Null
$master  = Join-Path $WorkDir "wpg-ortho-$Year-3857.tif"
$cov3857 = Join-Path $WorkDir "wpg-ortho-$Year-coverage-3857.geojson"
$cov4326 = Join-Path $CoverageDir "wpg-ortho-$Year-coverage.geojson"
$mbt     = Join-Path $WorkDir "wpg-ortho-$Year.mbtiles"
$pm      = Join-Path $WorkDir "wpg-ortho-$Year.pmtiles"

# Web-mercator zoom grid. The MBTiles driver only accepts a resolution that is
# EXACTLY a zoom level; -tap aligns pixels to the global tile grid.
$res0    = 2 * [math]::PI * 6378137 / 256
$zoom    = [int][math]::Round([math]::Log($res0 / $TargetResM, 2))
$snapRes = $res0 / [math]::Pow(2, $zoom)
Write-Host "Year $Year  base zoom z$zoom  ($([math]::Round($snapRes,6)) m/px)  work: $WorkDir"

# --- 1. resolve the mosaic URL ---------------------------------------------
if (-not $Url) {
  Step "Resolve $Year ECW mosaic URL"
  $q = "https://data.winnipeg.ca/resource/sf35-zz6g.json?" +
       "`$where=year='$Year' AND format='ECW' AND type='Mosaic'&`$limit=1"
  # Links the catalogue gave before, used when data.winnipeg.ca is down (it
  # returned 503 on 2026-12-19). The blob store is separate and stays up.
  $known = @{
    2005 = 'https://wpgopendata.blob.core.windows.net/ortho-photos-2005/2005_CoW_25.ecw'
    2009 = 'https://wpgopendata.blob.core.windows.net/ortho-photos-2009/2009WinnipegUrban_20cm.ecw'
    2012 = 'https://wpgopendata.blob.core.windows.net/ortho-photos-2012/MBCWPG12-ECW-AREA-WIDE-10CM.ecw'
    2014 = 'https://wpgopendata.blob.core.windows.net/ortho-photos-2014/MBCWPG14_Delivery.ecw'
    2016 = 'https://wpgopendata.blob.core.windows.net/ortho-photos-2016/MBCWPG16_Delivery.ecw'
  }
  try {
    $row = Invoke-RestMethod -Uri $q -TimeoutSec 60
    if (-not $row -or -not $row[0].data_location.url) { throw "No ECW Mosaic for $Year in sf35-zz6g. Pass -Url." }
    $Url = $row[0].data_location.url
    Write-Host "  $($row[0].total_size)  $Url"
  } catch {
    if (-not $known.ContainsKey($Year)) { throw }
    $Url = $known[$Year]
    Write-Host "  catalogue unavailable ($($_.Exception.Message.Split("`n")[0].Substring(0, [math]::Min(60, $_.Exception.Message.Length)))); using known link $Url"
  }
}

# --- 2. master GeoTIFF -------------------------------------------------------
# Every source warps onto ONE fixed grid: a padded Winnipeg box in 4326,
# snapped to the zoom grid. Area with no photo stays white (INIT_DEST=255),
# which JPEG-in-TIFF stores in almost nothing.
$tifCo = @('-co','TILED=YES','-co','BIGTIFF=YES','-co','COMPRESS=JPEG','-co','PHOTOMETRIC=YCBCR','-co','JPEG_QUALITY=92')
# Cut one member out of the remote zip $Url with $parts parallel range
# downloads, each re-tried until its size is right, then inflate it locally.
function Get-ZipMember($e, $dest, [int]$parts) {
  $size = [long]$e.size; $start = [long]$e.offset
  $parts = [math]::Max(1, [math]::Min($parts, [math]::Ceiling($size / 64MB)))
  $chunk = [long][math]::Ceiling($size / $parts)
  $cut = "$dest.cut"
  $ranges = 0..($parts - 1) | ForEach-Object {
    $a = $start + $_ * $chunk; $b = [math]::Min($start + $size, $a + $chunk) - 1
    [pscustomobject]@{ File = "$cut.$_"; A = $a; B = $b; Len = $b - $a + 1 }
  }
  foreach ($try in 1..5) {
    $todo = @($ranges | Where-Object { -not (Test-Path $_.File) -or (Get-Item $_.File).Length -ne $_.Len })
    if (-not $todo) { break }
    if ($try -gt 1) { Write-Host "  retrying $($todo.Count) range(s) (try $try)" }
    $procs = $todo | ForEach-Object {
      Start-Process curl.exe -NoNewWindow -PassThru -ArgumentList @('-sS', '--retry', '5', '--retry-all-errors',
        '-r', "$($_.A)-$($_.B)", '-o', "`"$($_.File)`"", $Url)
    }
    $procs | Wait-Process
  }
  $bad = @($ranges | Where-Object { -not (Test-Path $_.File) -or (Get-Item $_.File).Length -ne $_.Len })
  if ($bad) { throw "download of $($e.name) failed: $($bad.Count) range(s) incomplete" }
  $out = [IO.File]::Create($cut)
  try { foreach ($r in $ranges) { $in = [IO.File]::OpenRead($r.File); $in.CopyTo($out, 16MB); $in.Close(); Remove-Item $r.File } }
  finally { $out.Close() }
  if ($e.stored) { Move-Item $cut $dest -Force }
  elseif ($e.deflated) {
    & $Py -I (Join-Path $PSScriptRoot 'zip_member_ranges.py') inflate $cut $dest $e.file_size $e.crc
    Check "inflate $($e.name)"; Remove-Item $cut
  } else { throw "$($e.name): unsupported zip compression" }
}

function Get-Srs($ecw) {
  if ($SourceSrs) { return @('-s_srs', $SourceSrs) }
  # 2005 and 2009 carry a placeholder engineering CRS ("LOCAL - (unsupported)")
  # that gdalsrsinfo accepts but cannot be reprojected: treat it as no SRS.
  $wkt = (& (Exe 'gdalsrsinfo') -o wkt $ecw 2>$null) -join ' '
  if ($LASTEXITCODE -ne 0 -or -not $wkt.Trim() -or $wkt -match 'ENGCRS|LOCAL_CS|LOCAL - \(unsupported\)') {
    throw "source $ecw has NO embedded SRS. Re-run with -SourceSrs (City ortho is UTM 14N = EPSG:26914)."
  }
  return @()
}
function Add-ToMaster($ecw, [bool]$first) {
  $srs = Get-Srs $ecw
  if ($first) {
    & (Exe 'gdalwarp') -overwrite -t_srs EPSG:3857 @srs `
        -te -97.40 49.68 -96.90 50.03 -te_srs EPSG:4326 -tr $snapRes $snapRes -tap `
        -r bilinear -b 1 -b 2 -b 3 -wo INIT_DEST=255 -of GTiff @tifCo `
        -multi -wo NUM_THREADS=ALL_CPUS -wm 2048 $ecw $master
  } else {
    # Updating the existing master: same grid, only this ECW's pixels change.
    & (Exe 'gdalwarp') @srs -r bilinear -b 1 -b 2 -b 3 `
        -multi -wo NUM_THREADS=ALL_CPUS -wm 2048 $ecw $master
  }
  Check "gdalwarp $ecw"
}

if ($Force -and (Test-Path $master)) { Remove-Item $master -Force }
if (Test-Path $master) {
  Step "Master exists - skipping download + warp"
  Write-Host "  $master  ($([math]::Round((Get-Item $master).Length/1GB,2)) GB)"
} else {
  $srcDir = Join-Path $WorkDir 'src'
  New-Item -ItemType Directory -Force -Path $srcDir | Out-Null
  if ($Url -match '\.zip($|\?)') {
    # One HTTP connection to the City's blob store tops out near 2.5 MB/s and
    # GDAL's /vsizip//vsicurl/ copy near 0.3 MB/s, so each member's bytes are
    # cut out of the zip with $Parts parallel curl range downloads, then
    # inflated locally with a size + CRC check (zip_member_ranges.py).
    Step "List ECW members of the remote zip"
    $helper = Join-Path $PSScriptRoot 'zip_member_ranges.py'
    $entries = (& $Py -I $helper $Url) | ConvertFrom-Json; Check 'zip_member_ranges.py'
    $members = @($entries | Where-Object { $_.name -match '(?i)\.ecw$' })
    if (-not $members) { throw "no .ecw inside $Url" }
    Write-Host "  $($members.Count) ECW member(s), $([math]::Round(($members | Measure-Object size -Sum).Sum/1GB,1)) GB compressed"
    $i = 0
    foreach ($e in $members) {
      $i++
      Step "Member $i/$($members.Count): $($e.name)  (pull from remote zip, warp into master)"
      $local = Join-Path $srcDir (Split-Path $e.name -Leaf)
      Get-ZipMember $e $local 8
      # Sidecars carry the SRS (.prj) and georeferencing; copy whichever exist.
      $stem = $e.name -replace '(?i)\.ecw$',''
      foreach ($side in @("$stem.prj","$stem.eww","$($e.name).aux.xml")) {
        $se = $entries | Where-Object { $_.name -eq $side } | Select-Object -First 1
        if ($se) { Get-ZipMember $se (Join-Path $srcDir (Split-Path $side -Leaf)) 1 }
      }
      Add-ToMaster $local ($i -eq 1)
      Get-ChildItem $srcDir -File | Remove-Item -Force
    }
  } else {
    Step "Download ECW"
    $local = Join-Path $srcDir "wpg-ortho-$Year.ecw"
    # One curl manages about 2.5 MB/s from the City blob store; pull the file
    # as 8 parallel ranges instead (same path as zip members, "stored").
    $len = [long]((& curl.exe -sSIL $Url | Select-String '(?i)^content-length:\s*(\d+)' | Select-Object -Last 1).Matches[0].Groups[1].Value)
    if ($len -le 0) { throw "could not read the size of $Url" }
    # A failed earlier run leaves its download in place: reuse it when the size matches.
    if ((Test-Path $local) -and (Get-Item $local).Length -eq $len) {
      Write-Host "  reusing $local (size matches)"
    } else {
      Get-ZipMember ([pscustomobject]@{ name = "wpg-ortho-$Year.ecw"; offset = 0; size = $len; stored = $true }) $local 8
    }
    Step "Warp ECW into master"
    Add-ToMaster $local $true
    Get-ChildItem $srcDir -File | Remove-Item -Force
  }
  Remove-Item $srcDir -Force -ErrorAction SilentlyContinue
  Write-Host "  master: $([math]::Round((Get-Item $master).Length/1GB,2)) GB"
}

# --- 3. coverage outline -----------------------------------------------------
Step "Coverage outline (1.2 m copy -> nearblack -white -> polygon, inset $InsetM m)"
$lo = Join-Path $WorkDir 'cov-lo.tif'; $loNb = Join-Path $WorkDir 'cov-lo-nb.tif'; $raw = Join-Path $WorkDir 'cov-raw.geojson'
Remove-Item $lo,$loNb,$raw,$cov3857 -Force -ErrorAction SilentlyContinue
$loRes = $res0 / [math]::Pow(2, 17)
& (Exe 'gdalwarp') -q -tr $loRes $loRes -tap -r average -wo INIT_DEST=255 -co COMPRESS=DEFLATE -co TILED=YES `
    -multi -wo NUM_THREADS=ALL_CPUS $master $lo; Check 'gdalwarp (coverage copy)'
& (Exe 'nearblack') -q -white -near $WhiteNear -nb 4 -setalpha -co COMPRESS=DEFLATE -co TILED=YES -o $loNb $lo; Check 'nearblack'
& (Exe 'gdal') raster polygonize -q -b 4 -f GeoJSON --output-layer cov $loNb $raw; Check 'gdal raster polygonize'
$sql = "SELECT ST_Union(ST_SimplifyPreserveTopology(ST_Buffer(geometry,-$InsetM),1)) AS geometry " +
       "FROM cov WHERE DN=255 AND ST_Area(geometry) > 2000"
& (Exe 'ogr2ogr') -f GeoJSON -dialect sqlite -sql $sql $cov3857 $raw; Check 'ogr2ogr (coverage)'
Remove-Item $cov4326 -Force -ErrorAction SilentlyContinue
& (Exe 'ogr2ogr') -f GeoJSON -t_srs EPSG:4326 -lco COORDINATE_PRECISION=6 -nln "wpg-ortho-$Year-coverage" $cov4326 $cov3857
Check 'ogr2ogr (coverage 4326)'
Remove-Item $lo,$loNb,$raw -Force
# Sanity: the outline must sit on Winnipeg and be city-sized. Catches a source
# whose SRS was missing or wrongly assigned (tiles would land elsewhere).
$ext = (& (Exe 'ogrinfo') -so -al $cov4326 | Select-String 'Extent:').Line
if ($ext -notmatch 'Extent: \(([-\d.]+), ([-\d.]+)\) - \(([-\d.]+), ([-\d.]+)\)') { throw "no extent for $cov4326" }
$x1,$y1,$x2,$y2 = [double]$matches[1],[double]$matches[2],[double]$matches[3],[double]$matches[4]
Write-Host "  coverage extent: $x1,$y1 - $x2,$y2  -> $cov4326"
if ($x1 -lt -97.6 -or $x2 -gt -96.7 -or $y1 -lt 49.5 -or $y2 -gt 50.2 -or ($x2-$x1) -lt 0.2 -or ($y2-$y1) -lt 0.15) {
  throw "coverage outline is not Winnipeg-shaped ($ext) - check the source SRS"
}

# --- 4. tiles ----------------------------------------------------------------
Step "Master -> MBTiles (WebP q$WebpQuality, cut to the coverage outline)"
Remove-Item $mbt -Force -ErrorAction SilentlyContinue
# The cut is a warped VRT whose corner is snapped outward to the web tile grid
# (256 px tiles from the 3857 origin). Blocks of $BlockTiles x $BlockTiles
# tiles are cut from it by gdal_translate, $TileJobs at a time, each into its
# own MBTiles, then merged (mbtiles_merge.py). Why not one call: on 2009
# (2026-12-21/22) gdalwarp straight to MBTiles stalled 15 h in its
# partial-tile cache, and one gdal_translate over the whole VRT sat on one core
# without writing a tile; small aligned windows of the same VRT write at once.
$BlockTiles = 40; $TileJobs = [math]::Max(2, [Environment]::ProcessorCount - 2)
$cutVrt = Join-Path $WorkDir "wpg-ortho-$Year-cut.vrt"
$cc = (& (Exe 'gdalinfo') -json $master | ConvertFrom-Json -AsHashtable).cornerCoordinates
$O = 20037508.342789244; $T = 256 * $snapRes
$gx0 = -$O + [math]::Floor(($cc.upperLeft[0] + $O) / $T) * $T
$gx1 = -$O + [math]::Ceiling(($cc.lowerRight[0] + $O) / $T) * $T
$gy1 =  $O - [math]::Floor(($O - $cc.upperLeft[1]) / $T) * $T
$gy0 =  $O - [math]::Ceiling(($O - $cc.lowerRight[1]) / $T) * $T
& (Exe 'gdalwarp') -overwrite -te $gx0 $gy0 $gx1 $gy1 -tr $snapRes $snapRes -r near `
    -cutline $cov3857 -dstalpha -of VRT -co BLOCKXSIZE=256 -co BLOCKYSIZE=256 `
    $master $cutVrt; Check 'gdalwarp (cut VRT)'
$W = [long][math]::Round(($gx1 - $gx0) / $snapRes); $H = [long][math]::Round(($gy1 - $gy0) / $snapRes)
$B = 256 * $BlockTiles
$partsDir = Join-Path $WorkDir 'parts'
Remove-Item $partsDir -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force -Path $partsDir | Out-Null
$blocks = foreach ($y0 in (0..([math]::Ceiling($H / $B) - 1))) {
  foreach ($x0 in (0..([math]::Ceiling($W / $B) - 1))) {
    [pscustomobject]@{ x = $x0 * $B; y = $y0 * $B
                       w = [math]::Min($B, $W - $x0 * $B); h = [math]::Min($B, $H - $y0 * $B)
                       out = Join-Path $partsDir ("p_{0:d3}_{1:d3}.mbtiles" -f $y0, $x0) }
  }
}
Write-Host "  $($blocks.Count) blocks of $BlockTiles x $BlockTiles tiles, $TileJobs at a time"
$gt = Exe 'gdal_translate'; $q = $WebpQuality
$fails = $blocks | ForEach-Object -ThrottleLimit $TileJobs -Parallel {
  $b = $_
  & $using:gt -q -srcwin $b.x $b.y $b.w $b.h -of MBTILES -co TILE_FORMAT=WEBP -co "QUALITY=$using:q" `
      $using:cutVrt $b.out 2>&1 | Out-Null
  if ($LASTEXITCODE -ne 0) { "$($b.x),$($b.y) exit $LASTEXITCODE" }
}
if ($fails) { throw "gdal_translate failed on $(@($fails).Count) block(s): $($fails | Select-Object -First 3)" }
$lon = { param($x) $x / $O * 180 }
$lat = { param($y) [math]::Atan([math]::Sinh($y / $O * [math]::PI)) * 180 / [math]::PI }
$bnds = '{0},{1},{2},{3}' -f (& $lon $gx0), (& $lat $gy0), (& $lon $gx1), (& $lat $gy1)
$parts = @(Get-ChildItem $partsDir -Filter *.mbtiles | Sort-Object Name | ForEach-Object FullName)
& $Py -I (Join-Path $PSScriptRoot 'mbtiles_merge.py') $mbt $bnds "wpg-ortho-$Year" @parts; Check 'mbtiles_merge.py'
Remove-Item $partsDir -Recurse -Force
Remove-Item $cutVrt -Force
Step "Overview pyramid (down to z12)"
$levels = @(1..($zoom - 12) | ForEach-Object { [int][math]::Pow(2, $_) })
& (Exe 'gdaladdo') -r average $mbt @levels; Check 'gdaladdo'
Write-Host "  MBTiles: $([math]::Round((Get-Item $mbt).Length/1GB,2)) GB"

Step "MBTiles -> PMTiles"
Remove-Item $pm -Force -ErrorAction SilentlyContinue
# On Windows go-pmtiles leaves its temp copy of the tiles behind (as big as the
# archive: nine years left 80 GB in %TEMP%, found 2027-01-01). Give it a folder
# of its own here and remove that, whether or not the convert worked.
$pmTmp = Join-Path $WorkDir 'pmtiles-tmp'
Remove-Item $pmTmp -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force -Path $pmTmp | Out-Null
try     { & $PmtilesExe convert $mbt $pm "--tmpdir=$pmTmp"; Check 'pmtiles convert' }
finally { Remove-Item $pmTmp -Recurse -Force -ErrorAction SilentlyContinue }
Remove-Item $mbt -Force
Write-Host "  PMTiles: $([math]::Round((Get-Item $pm).Length/1GB,2)) GB  -> $pm"
& $PmtilesExe show $pm 2>&1 | Select-String -Pattern 'tile type|min zoom|max zoom|bounds' | ForEach-Object { "    $_" }
Step "Done: $Year"
