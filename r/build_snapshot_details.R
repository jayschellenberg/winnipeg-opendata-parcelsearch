# build_snapshot_details.R
#
# The assessment fields the history shards leave out, one small file per
# neighbourhood per snapshot, for the site's assessment history (parcel card
# and Preliminary Report). Added 2027-01-01.
#
# The archived AssessmentParcels gpkgs hold about 70 fields; the display
# shards (build_historical_shards.R) keep nine. This adds, for every roll in
# a shard: the value, class and taxable status of each assessed portion, year
# built, living area, dwelling units, building type, and the proposed total
# where the City had one posted. The roll year and valuation date are the same
# for the whole city on a given day, so they sit once at the top of the file.
#
#   input : WpgSnapshots/<year>/AssessmentParcels_<YYYYMMDD>.gpkg (attributes)
#           wpg-parcel-history/<snapshot>/parcels/<SLUG>.json     (which rolls)
#   output: wpg-parcel-history/details/<snapshot>/<SLUG>.json
#
# Separate files, not more fields in the shards: the outlines, tiles and
# lineage stay as published. They live under details/ rather than inside the
# snapshot folder because sanitize_shards.R and verify_shards.R read every
# subfolder of a snapshot as polygons. Retiring a snapshot means removing
# details/<snapshot> too.
#
# File shape (read by web/src/lib/snapshotHistory.js):
#   { schema, snapshot, assessment_year, valuation_date, proposed_year,
#     proposed_date, absent: [...], fields: [...], rolls: { "<roll>": [ ... ] } }
# `classes` is [[class, status, value], ...]. A blank in the source is null.
#
# Every snapshot is checked before its files replace the old ones: each shard
# roll must be found in the source, and the class values must add up to the
# roll's total. A farm is listed twice, at market (FARM, "FARM VALUE NOT
# ASSESSED") and at the lower FARM USE VALUE: a taxable farm's total is the
# market figure alone, an exempt or grant farm's is the two together. So the
# sum may be right with or without the farm-use value.
#
#   Rscript r/build_snapshot_details.R                       # every snapshot
#   Rscript r/build_snapshot_details.R --snapshot 2027-01-01

suppressPackageStartupMessages({ library(sf); library(jsonlite) })

ARCHIVE_ROOT <- "D:/Dropbox/Appraisal/Web/WpgSnapshots"
OUTPUT_ROOT  <- "D:/Dropbox/ClaudeCode/WpgOpenData/wpg-parcel-history"
.SCRIPT_DIR <- local({
  fa <- grep("^--file=", commandArgs(trailingOnly = FALSE), value = TRUE)
  if (length(fa)) dirname(normalizePath(sub("^--file=", "", fa[1]))) else "."
})
source(file.path(.SCRIPT_DIR, "lib_helpers.R"))

args <- commandArgs(trailingOnly = TRUE)
only_snap <- if ("--snapshot" %in% args) args[match("--snapshot", args) + 1] else NA_character_

FIELDS <- c("classes", "year_built", "living_area", "dwelling_units", "building_type", "proposed_total")

blank_na <- function(x) { x <- trimws(as.character(x)); x[!nzchar(x)] <- NA; x }
# "22,422,000.00", "$492,000.00" and "622000" are all in the archive.
num <- function(x) suppressWarnings(as.numeric(gsub("[$, ]", "", blank_na(x))))
num_json <- function(x) ifelse(is.na(x), "null", format(x, scientific = FALSE, trim = TRUE, digits = 15))
str_json <- function(x) {
  u <- unique(x[!is.na(x)])
  q <- vapply(u, function(s) as.character(toJSON(s, auto_unbox = TRUE)), "")
  out <- unname(q[match(x, u)]); out[is.na(x)] <- "null"; out
}
# "04/01/2021 12:00:00 AM", "2023-04-01", "2025-04-01T05:00:00Z" -> YYYY-MM-DD.
iso_day <- function(x) {
  x <- blank_na(x)
  us <- grepl("^\\d{2}/\\d{2}/\\d{4}", x)
  ifelse(us, paste(substr(x, 7, 10), substr(x, 1, 2), substr(x, 4, 5), sep = "-"), substr(x, 1, 10))
}
# One value for the whole city, or stop: a mixed roll would be mislabelled.
single <- function(x, what) {
  u <- unique(x[!is.na(x)])
  if (length(u) > 1) stop(what, " is not uniform: ", paste(head(u, 5), collapse = ", "))
  if (length(u)) u else NA_character_
}

read_source <- function(f) {
  lyr <- sf::st_layers(f)$name[1]
  # From the table definition: st_read turns "Roll Number" into Roll.Number,
  # which SQLite would then read as a text constant, not a column.
  raw <- suppressWarnings(sf::st_read(f, quiet = TRUE,
    query = sprintf("SELECT name FROM pragma_table_info('%s')", lyr)))$name
  norm <- normalize_names(raw)
  want <- c("roll_number", "total_assessed_value", "assessment_date", "current_assessment_year",
            "year_built", "total_living_area", "dwelling_units", "building_type",
            "proposed_assessment_year", "proposed_assessment_date", "total_proposed_assessment_value",
            paste0("property_class_", 1:5), paste0("status_", 1:5), paste0("assessed_value_", 1:5))
  have <- intersect(want, norm)
  sel <- paste(sprintf('"%s" AS %s', raw[match(have, norm)], have), collapse = ", ")
  d <- suppressWarnings(sf::st_read(f, quiet = TRUE, query = sprintf('SELECT %s FROM "%s"', sel, lyr)))
  d <- as.data.frame(d)
  for (k in setdiff(want, have)) d[[k]] <- NA
  d <- d[!duplicated(d$roll_number), ]
  attr(d, "absent") <- setdiff(want, have)
  d
}

shard_rolls <- function(path) {
  txt <- readLines(path, warn = FALSE, encoding = "UTF-8")
  m <- regmatches(txt, regexpr('"roll_number": *"[^"]+"', txt))
  sub('.*"([^"]+)"$', "\\1", m)
}

build <- function(snap) {
  ymd <- gsub("-", "", snap)
  src <- file.path(ARCHIVE_ROOT, substr(snap, 1, 4), sprintf("AssessmentParcels_%s.gpkg", ymd))
  if (!file.exists(src)) stop("source missing: ", src)
  d <- read_source(src)
  n <- nrow(d)

  classes <- rep("", n); class_sum <- rep(0, n); farm_use <- rep(0, n)
  for (i in 1:5) {
    cl <- blank_na(d[[paste0("property_class_", i)]])
    v  <- num(d[[paste0("assessed_value_", i)]])
    has <- !is.na(cl)
    part <- sprintf("[%s,%s,%s]", str_json(cl), str_json(blank_na(d[[paste0("status_", i)]])), num_json(v))
    classes[has] <- paste0(classes[has], ifelse(nzchar(classes[has]), ",", ""), part[has])
    fu  <- has & cl %in% "FARM USE VALUE" & !is.na(v)
    adds <- has & !fu & !is.na(v)
    farm_use[fu] <- farm_use[fu] + v[fu]
    class_sum[adds] <- class_sum[adds] + v[adds]
  }
  total <- num(d$total_assessed_value)
  off <- sum(nzchar(classes) & !is.na(total) & abs(total - class_sum) > 1 &
               abs(total - class_sum - farm_use) > 1)
  if (off > 5) stop(snap, ": class values do not add up to the total on ", off, " rolls")

  row <- sprintf("[[%s],%s,%s,%s,%s,%s]", classes, num_json(num(d$year_built)), num_json(num(d$total_living_area)),
                 num_json(num(d$dwelling_units)), str_json(blank_na(d$building_type)),
                 num_json(num(d$total_proposed_assessment_value)))
  head_json <- as.character(toJSON(list(
    schema = 1, snapshot = snap,
    assessment_year = single(blank_na(d$current_assessment_year), "assessment year"),
    valuation_date  = single(iso_day(d$assessment_date), "valuation date"),
    proposed_year   = single(blank_na(d$proposed_assessment_year), "proposed year"),
    proposed_date   = single(iso_day(d$proposed_assessment_date), "proposed date"),
    source_file = basename(src),
    # Fields the City did not publish yet, so a blank is not read as a change.
    absent = I(intersect(c("year_built", "total_living_area", "dwelling_units", "building_type"), attr(d, "absent"))),
    fields = FIELDS
  ), auto_unbox = TRUE, na = "null"))

  shards <- list.files(file.path(OUTPUT_ROOT, snap, "parcels"), pattern = "\\.json$", full.names = TRUE)
  out_dir <- file.path(OUTPUT_ROOT, "details", snap)
  tmp_dir <- paste0(out_dir, ".tmpwrite")
  unlink(tmp_dir, recursive = TRUE); dir.create(tmp_dir, recursive = TRUE)
  written <- 0L
  for (s in shards) {
    rolls <- shard_rolls(s)
    at <- match(rolls, d$roll_number)
    if (anyNA(at)) stop(snap, "/", basename(s), ": ", sum(is.na(at)), " roll(s) not in the source")
    body <- paste(sprintf("%s:%s", str_json(rolls), row[at]), collapse = ",\n")
    con <- file(file.path(tmp_dir, basename(s)), "wb")
    writeLines(paste0(sub("\\}$", "", head_json), ',"rolls":{\n', body, "\n}}"), con, useBytes = TRUE)
    close(con)
    written <- written + length(rolls)
  }
  want <- read_json(file.path(OUTPUT_ROOT, snap, "manifest.json"))$layers$parcels$features
  if (written != want) stop(snap, ": wrote ", written, " rolls, manifest says ", want)
  unlink(out_dir, recursive = TRUE)
  if (!file.rename(tmp_dir, out_dir)) stop("rename failed: ", tmp_dir)
  mb <- sum(file.info(list.files(out_dir, full.names = TRUE))$size) / 1024^2
  cat(sprintf("  %s: %d rolls, %d files, %.1f MB; %s; class sums off on %d\n", snap, written, length(shards), mb,
              sub('.*("assessment_year".*),"source_file.*', "\\1", head_json), off))
}

snaps <- basename(list.dirs(OUTPUT_ROOT, recursive = FALSE))
snaps <- sort(snaps[grepl("^\\d{4}-\\d{2}-\\d{2}$", snaps)])
snaps <- snaps[dir.exists(file.path(OUTPUT_ROOT, snaps, "parcels"))]
if (!is.na(only_snap)) snaps <- intersect(snaps, only_snap)
if (!length(snaps)) stop("no snapshot to build")
cat("Snapshot details\n")
for (s in snaps) build(s)
cat("Done.\n")
