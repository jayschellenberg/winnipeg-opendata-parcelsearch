# import_csv_snapshot.R
#
# Bring an OLD City of Winnipeg "Assessment Parcels" CSV export (the Open Data
# portal's CSV download, with the parcel outline as WKT in a `Geometry`
# column) into the WpgSnapshots archive as a canonical dated GeoPackage, so
# the historical pipeline can build a snapshot from it. For captures that
# predate the scheduled gpkg downloads and survive only as a CSV saved with a
# job. The 2023-11-13 snapshot came into the archive the same way.
#
#   Rscript r/import_csv_snapshot.R <path-to.csv> <YYYYMMDD>
#
# Refuses a CSV that a spreadsheet has been through, because that damage is
# silent: Excel drops the roll number's leading zero and cuts any cell at
# 32,767 characters, which truncates the outline of a large parcel. Checks:
# every roll is 11 digits and unique, and every non-empty outline is a closed
# (MULTI)POLYGON.
#
# Writes <archive>/<year>/AssessmentParcels_<YYYYMMDD>.gpkg (never overwrites)
# with the CSV's modified time, plus a starter sidecar holding `converted_from`
# (the CSV's name, size and sha256). Run r/archive_snapshot.R afterwards: its
# backfill completes the sidecar and keeps `converted_from`.
#
# Column names come out as R's make.names() of the CSV header ("Roll.Number"),
# the same as the 2023 file; the shard and lineage builders normalise them.

suppressPackageStartupMessages({ library(sf); library(jsonlite) })

ARCHIVE_ROOT <- "D:/Dropbox/Appraisal/Web/WpgSnapshots"

args <- commandArgs(trailingOnly = TRUE)
if (length(args) != 2 || !grepl("^\\d{8}$", args[2])) stop("usage: Rscript r/import_csv_snapshot.R <path-to.csv> <YYYYMMDD>")
csv <- args[1]; ymd <- args[2]
if (!file.exists(csv)) stop("no such file: ", csv)

dest_dir <- file.path(ARCHIVE_ROOT, substr(ymd, 1, 4))
dest     <- file.path(dest_dir, paste0("AssessmentParcels_", ymd, ".gpkg"))
if (file.exists(dest)) stop("already archived, not overwriting: ", dest)

cat("Reading", basename(csv), "...\n")
# Read as a plain table of text first, so the checks see exactly what the
# file holds (a geometry-aware read would hide a truncated outline as an
# empty one), then parse the outlines.
d <- as.data.frame(sf::st_read(csv, quiet = TRUE, stringsAsFactors = FALSE, options = "AUTODETECT_TYPE=NO"))
d <- d[, !grepl("^(X|field_\\d+)(\\.\\d+)?$", names(d)), drop = FALSE]   # unnamed trailing columns a spreadsheet adds
if (is.null(d$Geometry)) stop("no 'Geometry' column: this is not a CSV export with outlines")
roll <- d$Roll.Number
if (is.null(roll)) stop("no 'Roll Number' column")
bad_roll <- sum(!grepl("^\\d{11}$", roll))
if (bad_roll) stop(bad_roll, " roll number(s) are not 11 digits: the CSV has been through a spreadsheet (leading zeros lost). Find an untouched copy.")
if (anyDuplicated(roll)) stop(sum(duplicated(roll)), " duplicated roll number(s)")
wkt <- d$Geometry
d$Geometry <- NULL
has_wkt <- nzchar(trimws(wkt))
bad_wkt <- sum(has_wkt & !grepl("^(MULTI)?POLYGON \\(.*\\)\\)\\s*$", wkt))
if (bad_wkt) stop(bad_wkt, " outline(s) are not a closed polygon: cells were truncated (a spreadsheet's 32,767-character limit). Find an untouched copy.")

wkt[!has_wkt] <- "MULTIPOLYGON EMPTY"
geom <- sf::st_cast(sf::st_as_sfc(wkt, crs = 4326), "MULTIPOLYGON")
g <- sf::st_sf(d, geometry = geom)
empty <- sf::st_is_empty(g)
if (sum(!empty) != sum(has_wkt)) stop("parsed ", sum(!empty), " outlines but the CSV holds ", sum(has_wkt))
cat(sprintf("  %d parcels, %d with an outline, %d without (kept, as in the gpkg downloads)\n",
            nrow(g), sum(!empty), sum(empty)))

dir.create(dest_dir, showWarnings = FALSE, recursive = TRUE)
tmp <- sub("\\.gpkg$", ".tmpwrite.gpkg", dest)
if (file.exists(tmp)) file.remove(tmp)
sf::st_write(g, tmp, layer = "assessment_parcels", quiet = TRUE)
back <- sf::st_layers(tmp)$features[1]
if (!identical(as.integer(back), nrow(g))) { file.remove(tmp); stop("wrote ", back, " features, expected ", nrow(g)) }
if (!file.rename(tmp, dest)) stop("rename failed: ", tmp)
# The capture was retrieved when the CSV was saved, not today.
Sys.setFileTime(dest, file.info(csv)$mtime)

jsonlite::write_json(list(
  converted_from = list(
    file         = basename(csv),
    format       = "City of Winnipeg Open Data CSV export (WKT Geometry column)",
    bytes        = as.numeric(file.info(csv)$size),
    sha256       = digest::digest(file = csv, algo = "sha256"),
    csv_modified = format(file.info(csv)$mtime, "%Y-%m-%dT%H:%M:%S%z"),
    converted_at = format(Sys.time(), "%Y-%m-%dT%H:%M:%S%z"),
    converter    = "r/import_csv_snapshot.R"
  )
), paste0(dest, ".meta.json"), auto_unbox = TRUE, pretty = TRUE)
cat(sprintf("  -> %s (%.1f MB)\nNow run: Rscript r/archive_snapshot.R\n", dest, file.info(dest)$size / 1024^2))
