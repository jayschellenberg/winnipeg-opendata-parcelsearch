# wpg_datasets.R
#
# Single source of truth for the City of Winnipeg Open Data layers that get
# periodically downloaded + archived. Sourced by both r/download_parcels.R (the
# download list) and r/archive_snapshot.R (source patterns + provenance), so the
# two can't drift. Each entry: a download `name` (used in the dated filename
# "<name>_YYYYMMDD.gpkg"), the SODA `resource` id, the gpkg `layer` name, and a
# human `label` for the provenance sidecar.
#
# `extra = TRUE` marks a dataset that is archived only, not shown on the site.
# A failed extra is reported but never stops the core layers being archived
# (r/download_parcels.R exits 3, which r/scheduled_download.ps1 treats as
# "carry on, then say so").

WPG_DATASETS <- list(
  # --- Parcel / zoning / address core (sharded or archived for history) ---
  list(name = "Zoning",            resource = "dxrp-w6re", layer = "zoning",
       label = "City of Winnipeg — Zoning"),
  list(name = "AssessmentParcels", resource = "d4mq-wa44", layer = "assessment_parcels",
       label = "City of Winnipeg — Map of Assessment Parcels"),
  list(name = "SurveyParcels",     resource = "sjjm-nj47", layer = "survey_parcels",
       label = "City of Winnipeg — Map of Survey Parcels"),
  list(name = "Addresses",         resource = "cam2-ii3u", layer = "addresses",
       label = "City of Winnipeg — Addresses"),

  # --- OurWinnipeg policy areas (the Winnipeg "dev-plan" analog) ---
  list(name = "SecondaryPlanPrecinct", resource = "xh28-4smq", layer = "secondary_plan_precinct",
       label = "City of Winnipeg — OurWinnipeg Precinct (Secondary Plan)"),
  list(name = "SecondaryPlanRedev",    resource = "piz6-n3at", layer = "secondary_plan_redev",
       label = "City of Winnipeg — OurWinnipeg Major Redevelopment Site"),
  list(name = "InfillGuideline",       resource = "5guk-f7xw", layer = "infill_guideline",
       label = "City of Winnipeg — OurWinnipeg Mature Community (Infill Guideline)"),
  list(name = "MallsRegionalCentre",   resource = "wv32-jdtk", layer = "malls_regional_centre",
       label = "City of Winnipeg — OurWinnipeg Regional Mixed Use Centre"),
  list(name = "CorridorsUrban",        resource = "t4kh-5gtd", layer = "corridors_urban",
       label = "City of Winnipeg — OurWinnipeg Urban Mixed Use Corridor"),
  list(name = "CorridorsRegional",     resource = "ahzi-uwu2", layer = "corridors_regional",
       label = "City of Winnipeg — OurWinnipeg Regional Mixed Use Corridor"),

  # --- Archived only (Jason, 2027-01-01): lists the City overwrites in place,
  # so a past state cannot be recovered later. ---
  list(name = "VacantBuildingOrders", resource = "qe3f-4r3j", layer = "vacant_building_orders", extra = TRUE,
       label = "City of Winnipeg — Active Vacant Building By-law Compliance Orders"),
  list(name = "CityOwnedParcels",     resource = "55p4-e5t9", layer = "city_owned_parcels", extra = TRUE,
       label = "City of Winnipeg — PPD City Owned Parcels"),
  list(name = "ShortTermRentals",     resource = "74hr-f8ai", layer = "short_term_rentals", extra = TRUE,
       label = "City of Winnipeg — Short Term Rental Accommodations"),
  list(name = "HistoricalResources",  resource = "ptpx-kgiu", layer = "historical_resources", extra = TRUE,
       label = "City of Winnipeg — Historical Resources"),
  list(name = "DowntownBoundary",     resource = "c26m-yeye", layer = "downtown_boundary", extra = TRUE,
       label = "City of Winnipeg — Downtown Boundary (CentrePlan 2050)"),
  list(name = "OurWpgAirportArea",    resource = "3nva-2f66", layer = "ourwpg_airport_area", extra = TRUE,
       label = "City of Winnipeg — OurWinnipeg Airport Area"),
  list(name = "OurWpgNewCommunity",   resource = "xkjt-v43a", layer = "ourwpg_new_community", extra = TRUE,
       label = "City of Winnipeg — OurWinnipeg New Community"),
  list(name = "OurWpgRecentCommunity", resource = "pmhu-s9aj", layer = "ourwpg_recent_community", extra = TRUE,
       label = "City of Winnipeg — OurWinnipeg Recent Community"),
  list(name = "OurWpgEmploymentLands", resource = "a9rt-buw5", layer = "ourwpg_employment_lands", extra = TRUE,
       label = "City of Winnipeg — OurWinnipeg Employment Lands"),
  list(name = "OurWpgRuralAgricultural", resource = "2h9x-q656", layer = "ourwpg_rural_agricultural", extra = TRUE,
       label = "City of Winnipeg — OurWinnipeg Rural Agricultural")
)

wpg_source_url <- function(resource) sprintf("https://data.winnipeg.ca/resource/%s", resource)
