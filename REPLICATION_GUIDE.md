# Parcel Search Tool — Replication Guide

This document explains how to build the same parcel-search tool for a different jurisdiction (e.g. Manitoba Open Data, another Canadian municipality). It covers the full architecture, every non-obvious decision, every bug already solved, and the exact checklist of files and lines to change.

---

## Table of Contents

1. [What the tool does](#1-what-the-tool-does)
2. [Architecture overview](#2-architecture-overview)
3. [Repository structure](#3-repository-structure)
4. [Step 0 — Probe the new data source](#4-step-0--probe-the-new-data-source)
5. [Step 1 — Adapt `soda.js` (the data layer)](#5-step-1--adapt-sodajs-the-data-layer)
6. [Step 2 — Adapt `index.html` (search inputs + table columns)](#6-step-2--adapt-indexhtml-search-inputs--table-columns)
7. [Step 3 — Adapt `main.js` (UI wiring + table render)](#7-step-3--adapt-mainjs-ui-wiring--table-render)
8. [Step 4 — Adapt `map.js` (popup labels + colour palette)](#8-step-4--adapt-mapjs-popup-labels--colour-palette)
9. [Step 5 — Deploy to Vercel](#9-step-5--deploy-to-vercel)
10. [Bugs and gotchas already solved](#10-bugs-and-gotchas-already-solved)
11. [SoQL quick reference](#11-soql-quick-reference)
12. [Non-Socrata portals](#12-non-socrata-portals)
13. [Local dev workflow](#13-local-dev-workflow)

---

## 1. What the tool does

- **Legal-description search** (Lot / Block / Plan / Description): queries a **Survey Parcels** dataset, then back-fills Roll # / Address / Zoning / DU / Total Assessed Value by spatially joining an **Assessment Parcels** dataset.
- **Assessment-first search** (Roll # / Address / Zoning / DU mode): queries the Assessment Parcels dataset *and* (optionally) cross-references a **Civic Addresses** dataset so that searching by any of a parcel's official addresses surfaces the parcel even if it's not the primary assessment address. Survey Parcels are then back-filled to populate the legal-description columns.
- A **DU (dwelling-units) filter** ANDs into the assessment query to find vacant lots (`= 0`) or multi-unit buildings (`>= N`). The text-typed `dwelling_units` column is cast with SoQL `::number` to compare numerically.
- Every search supports **two map layers**: blue = survey lots, red = assessment parcels. Assessment parcels are visible by default; survey lots start hidden and can be toggled on when the legal-lot outlines are useful. The two often differ — one assessment can span many survey lots, and one survey lot can be split between rolls.
- The Address column on each row is enriched with **every civic address** falling inside the parcel polygon (so a parcel with primary "400 Hargrave" but an additional civic address "440 Hargrave" displays both, and is searchable from either direction).
- The Zoning column shows the **top-1 area-weighted** zoning code (via `@turf/intersect` + `@turf/area`), with separate columns for coverage % and the second-largest zone (when ≥ 1%). Reveals zoning splits that the Assessment dataset's single primary `zoning` text hides.
- The Assess-{year} column shows total assessed value as a clickable link into the City's assessment portal (`winnipegassessment.com`). The header year is dynamically stamped from the most-common `current_assessment_year` in the result set.
- Six **toggleable map overlays**: citywide Zoning (cached in IndexedDB for 7 days), Traffic Volumes (24-hour average count-study corridors + permanent stations), Secondary Plans (combined Precincts + Major Redev Sites), Infill Guideline Area (Mature Communities), Malls and Corridors PDO (combined Regional Centres + Urban + Regional Corridors), and Lot Dimensions (survey-edge feet labels at zoom ≥ 17).
- A **Streets → Satellite → Aerial 2024 basemap cycle** in the map's top-right gutter: Esri World Imagery (no API key), plus an optional City-of-Winnipeg 7.5 cm aerial ortho self-hosted as raster PMTiles on Cloudflare R2 (see §8.7).
- A **Screenshot Map** button captures the current view as a PNG with attribution composited, for dropping into reports.
- **Floating zoning and traffic legends** appear on the map only when those overlays are on.
- Results table is fully sortable; supports **CSV export**, **map-click → row scroll**, **row click → map fly-to-parcel**, **combined hover popup** for overlapping layers, and **Walkscore + Flood** external-link columns.
- The page uses a **fixed-width left sidebar** (320 px sticky) holding all controls grouped into Search and Map-overlay sections, plus a responsive 16:9 map area above the results table; below 980 px it collapses to a single column.

---

## 2. Architecture overview

```
Browser
  │
  ├─ index.html          Static shell: inputs, map div, results table, explainer
  ├─ src/main.js         UI wiring — reads inputs, calls soda.js, renders table+map
  ├─ src/soda.js         API client — every SODA/SoQL query lives here
  ├─ src/map.js          MapLibre GL setup, parcel layers, zoning + traffic
  │                      overlays, hover/click popups, fly-to-feature
  └─ src/style.css       All CSS
        │
        │   fetch (GeoJSON, CORS open)
        ▼
  data.winnipeg.ca  ←── swap this for the new jurisdiction's endpoint
  Socrata SODA API
  sjjm-nj47   Survey Parcels      (legal lots — Lot/Block/Plan)
  d4mq-wa44   Assessment Parcels  (rolls — civic address, zoning, area, value)
  cam2-ii3u   Addresses           (every civic-address point — multi-address xref)
  dxrp-w6re   Zoning By-law       (citywide overlay + area-weighted top-2 analysis)
  xh28-4smq   OurWPG Precinct     (Secondary Plans overlay — new-community precincts)
  piz6-n3at   OurWPG Major Redev  (Secondary Plans overlay — major-infill sites)
  5guk-f7xw   OurWPG Mature Comm  (Infill Guideline Area overlay)
  wv32-jdtk   OurWPG Reg Mix Use Centre   ┐
  t4kh-5gtd   OurWPG Urban Mix Use Corr   ├ Malls and Corridors PDO overlay
  ahzi-uwu2   OurWPG Reg Mix Use Corr     ┘
  buvf-b9wp   Midblock Traffic Counts     (15-minute counts, no geometry)
  46sc-6jrs   Permanent Count Stations    (15-minute counts with point geometry)
  ngsx-caav   Road Network                (street centerline geometry)
                              │
                              ▼
              ┌───────────────────────────┐
              │  IndexedDB (`wpsCache`)   │
              │  zoning, 7-day TTL;       │
              │  traffic lines, 30-day TTL │
              └───────────────────────────┘
```

**No server, no database, no auth.** Vercel just serves the Vite bundle. All search data is queried by the browser on every search. Citywide zoning and matched midblock traffic lines are cached across sessions because those whole-city overlays are heavier than parcel searches.

A typical search fires multiple SODA calls in parallel and merges them client-side:

1. **Attribute query** — Survey Parcels by Lot/Block/Plan, or Assessment Parcels by Roll/Address/Zoning + DU mode (`dwelling_units::number = 0` or `>= N`). User-facing searches cap at 1,000 rows and carry truncation metadata when more rows exist.
2. **Address cross-reference** (when the address field is filled) — Civic Addresses dataset, find parcels containing each matching address point. This path uses the same 1,000-row user-facing cap and truncation metadata.
3. **Spatial enrichment** — per-feature `within_box` queries against the *other* parcel dataset (assessment-side for legal flow, survey-side for assessment flow). Batched 50 clauses per request, paged with `$limit` + `$offset`, and run in parallel.
4. **Civic-address enrichment** — per-parcel `within_box` against the Addresses dataset, attaching the full civic-address list to each result. Enrichment pages through all matching address points.
5. **Top-2 zoning enrichment** — for each parcel, intersects its polygon against zoning polygons (cache-warm: from IndexedDB; cache-cold: paged per-parcel `within_box`) and computes top-2 area-weighted coverage with `@turf/intersect` + `@turf/area`.
6. **Partial-lot detection** (assessment flow) — counts how many assessments overlap each survey lot; lots overlapping >1 are flagged "(partial)".
7. **Citywide zoning overlay** (toggled on demand) — pages through all 18K zoning polygons, caches the FeatureCollection in IndexedDB for 7 days, and shares one in-flight fetch across concurrent toggles. Subsequent toggles read from disk.
8. **Policy-area overlays** (Secondary Plans / Infill / Malls and Corridors) — small whole-citywide datasets (5–24 polygons each) fetched whole on first toggle and memoised in-memory for the session.
9. **Traffic-volume overlay** (toggled on demand) — aggregates Midblock Traffic Counts by study corridor, keeps the latest study per corridor, matches attribute-only count rows onto Road Network centerlines, and caches the line FeatureCollection in IndexedDB for 30 days. Permanent count stations are fetched fresh and aggregated over their latest complete 24-hour window.

All parcel-side spatial filters use `within_box` with a 150 m bbox pad (because Socrata's `within_box` requires *containment*, not intersection — see [Bug 10.2](#102-within_box-uses-containment-not-intersection)). Client-side `booleanPointInPolygon` then re-checks every match to eliminate false positives. The bidirectional `parcelsOverlap` check (assessment-centroid-in-survey OR survey-bbox-center-in-assessment) handles both 1:N and N:1 alignment cases.

SODA paging is centralized in `fetchSodaPaged` / `fetchSodaRowsPaged`. Internal enrichment and overlay queries page until Socrata returns a short page; if an unexpected internal query would exceed the high safety cap, it throws instead of silently accepting partial data. The 1,000-row user-search cap is intentional: the UI reports "Showing first N..." when `meta.truncated` is present so users know to refine broad searches.

**Dependencies** (`web/package.json`):

- `maplibre-gl` + `@protomaps/basemaps` + `pmtiles` — the map (self-hosted Protomaps/OSM vector streets + Esri World Imagery + an optional City aerial-ortho PMTiles raster basemap, no API keys)
- `@turf/bbox` — bounding boxes
- `@turf/boolean-intersects` — defensive fallback when centroid coords are missing
- `@turf/boolean-point-in-polygon` — primary client-side join primitive
- `@turf/intersect`, `@turf/area` — area-weighted top-2 zoning analysis (note: turf v7 changed the `intersect` API — see [Bug 10.11](#1011-turfintersect-v7-changed-its-api))

---

## 3. Repository structure

```
repo-root/
├── vercel.json            Build config: points Vercel at web/
├── README.md              User-facing summary + live URL
├── REPLICATION_GUIDE.md   This document
├── REFACTOR_NOTES.md      Imported MB porting reference — describes files in the SISTER repo, not here
├── WINNIPEG_PORT_KICKOFF.md  Same — imported reference, not a map of this codebase
├── AUDIT-2026-06-10.md    Self-audit + improvement plan (untracked in git)
├── .github/workflows/     CI: npm ci, lint, test, build on every push/PR
├── Dockerfile.tippecanoe  Modern Felt-fork tippecanoe build (for r/build_parcel_tiles.R)
├── r/                     Offline pipeline: scheduled downloads, snapshot archive,
│                          historical shard + lineage builders, PMTiles build
│   ├── lib_helpers.R         shared helpers (slugify, neighbourhood bin, read_layer_repair)
│   ├── lib_mail.ps1          failure-email helper (Windows Credential Manager)
│   ├── wpg_datasets.R        single dataset registry (URLs + layer names)
│   ├── download_parcels.R    paginated SODA download → dated .gpkg
│   ├── archive_snapshot.R    → WpgSnapshots/<year>/ with .meta.json provenance
│   ├── build_historical_shards.R   per-neighbourhood JSON shards + slug-parity fixture
│   ├── build_snapshot_details.R   class split, building facts, roll dates per snapshot
│   ├── build_lineage.R       inferred lineage between consecutive snapshots
│   ├── build_parcel_tiles.R  → web/public/parcels.pmtiles via tippecanoe
│   ├── build_historical_tiles.R  → one wpg-hist-<date>.pmtiles per snapshot (§8.7.1)
│   ├── build_survey_tiles.R  → wpg-survey-parcels.pmtiles, All Survey Parcels (§8.7.1a)
│   ├── sanitize_shards.R / verify_shards.R   post-build sanity
│   ├── scheduled_download.ps1 / refresh_assets.ps1 / setup_schedule.ps1   Task Scheduler glue
└── web/
    ├── index.html
    ├── package.json       deps + scripts (dev / build / test / lint / fetch:pmtiles)
    ├── vite.config.js
    ├── eslint.config.js   minimal flat config (eslint:recommended)
    ├── public/            static assets (transit, neighbourhoods).
    │                      parcels.pmtiles is NOT in git — fetched from the
    │                      `parcels-pmtiles` GitHub release on build.
    ├── scripts/           build/refresh scripts (fetch-pmtiles, build-transit-geojson, …)
    ├── test/              plain-Node unit tests, 69 files, all run by `npm test`
    │                      (no framework: each is a script that exits non-zero)
    └── src/
        ├── main.js        entry: search flows, table, sales tab, historical overlay
        ├── map.js         MapLibre setup + all layer config
        ├── soda.js        SODA queries, paging, IndexedDB caching, joins
        ├── charts/        the second-tab Sales Charts page: main.js (ADF / CMS
        │                  pages, hand-rolled SVG — the CSP is script-src
        │                  'self', so no CDN chart library loads) and
        │                  chartMap.js (its MapLibre maps)
        ├── workers/       locationMaps.worker.js (isovalue / location fits)
        ├── style.css
        └── lib/           72 pure modules (+ tailwind.css). DOM coupling is
                           confined to cells.js, and only inside function
                           bodies, so the rest import straight into plain node
                           — which is how the sales pipeline is replayed
                           offline against the real archive:
             sales in    salesDbMerge, salesImport, salesPasteImport, mlsImport
             sales model sales, salesStore, salesFilters, salesCharts
             evidence    permitEvidence (permit / roll / SABRE verdicts), pucs
                         (appraisal category)
             table       columns, columnsRegistry, cells, format, multiSelectFilter
             geo         clusters, water, shapeFilter, mapLegend, parcelNumbering
             ui          chipInput, infoIcon, tabs, urlState, streetSuggest,
                         datePresets, dataStatus, staleness, sizeChange,
                         addressFormat, links, delimitedRows, chartRender
             charts      spatialSmooth, locationMaps, pngExport
                         (salesCharts carries logTrend)
```

`vercel.json`:
```json
{
  "buildCommand": "cd web && npm ci && npm run fetch:pmtiles && npm run build",
  "outputDirectory": "web/dist",
  "framework": "vite"
}
```

The build uses `npm ci` (strict-lockfile install) and runs `fetch:pmtiles`
to pull the approximately 96 MB citywide tile archive from the rolling
`parcels-pmtiles` GitHub release. The archive contains parcel polygons,
one-per-parcel address labels, and derived dwelling-unit totals (including
one normalized-address centroid per condominium group), and is too large to
keep in git history. Before publishing a rebuild, run
`Rscript r/test_dwelling_units.R`; after uploading it, refresh
`web/scripts/parcels.pmtiles.sha256`. The fetch is best-effort: a failure logs
and disables the citywide overlay for that deploy instead of failing the build.

---

## 4. Step 0 — Probe the new data source

### 4.1 Does the portal use Socrata?

Look for a Socrata logo or `/resource/` in dataset URLs. Socrata powers most Canadian municipal open-data portals (Winnipeg, Calgary, Edmonton, etc.). If you see URLs like:

```
https://data.example.ca/resource/xxxx-xxxx.geojson
```

you have Socrata and everything in this guide applies directly. Manitoba Open Data (`opendata.gov.mb.ca`) is **not** Socrata — see [Section 12](#12-non-socrata-portals).

### 4.2 Find the core and optional datasets

| Winnipeg dataset | Required? | What it provides |
|---|---|---|
| Survey Parcels (`sjjm-nj47`) | yes | Lot / Block / Plan / Description + polygon geometry |
| Assessment Parcels (`d4mq-wa44`) | yes | Roll #, civic address, zoning, area, centroid + polygon geometry |
| Addresses (`cam2-ii3u`) | optional | Every official civic address with point geometry. Without it, multi-address parcels are only findable by their primary address. |
| Zoning By-law Parcels (`dxrp-w6re`) | optional | Coloured zoning overlay. The tool still works without it; just delete the toggle button and the related code. |
| Traffic Counts (`buvf-b9wp`, `46sc-6jrs`) | optional | 15-minute vehicle counts. Midblock rows provide corridor attributes but no geometry; permanent station rows include point geometry. |
| Road Network (`ngsx-caav`) | optional | Street centerline geometry used to draw midblock traffic count corridors. Needed only if the traffic-count dataset lacks line geometry. |

If the new jurisdiction collapses Survey + Assessment into one dataset, the two-flow architecture simplifies to one flow and you can delete the cross-side enrichment.

### 4.3 Confirm the field names

Fetch one row with all columns:

```
https://data.example.ca/resource/DATASET-ID.json?$limit=1
```

For Winnipeg's Assessment Parcels the relevant columns are:
`roll_number, full_address, zoning, centroid_lat, centroid_lon, assessed_land_area, geometry, ...`

### 4.4 Confirm geometry column names (they vary across datasets!)

Socrata GeoJSON endpoints embed geometry, but the **column name used in `within_box(...)`** can differ per dataset. In Winnipeg:

- `location` — Survey Parcels (multipolygon), Civic Addresses (point)
- `geometry` — Assessment Parcels (multipolygon), Zoning By-law (polygon)
- `point` — Civic Addresses also has a Point-typed `point` column (we use this one for the address xref because it's unambiguous)

To find the right name, hit the dataset metadata:

```
https://data.example.ca/api/views/DATASET-ID.json
```

and look for fields with `renderTypeName: "multipolygon"` / `"point"`. The `fieldName` is what goes in `within_box(fieldName, ...)`.

### 4.5 Test a SoQL query in your browser

```
https://data.example.ca/resource/DATASET-ID.geojson
  ?$where=upper(lot) like '%50%' AND upper(block) like '%RL%'
  &$limit=5
```

Confirm you get a GeoJSON FeatureCollection with polygon geometry. If you get a 200 with `{"error":true}`, the column names are wrong.

### 4.6 Check CORS

Open DevTools → Network and look for `Access-Control-Allow-Origin: *` on a response. Socrata always sets this. Non-Socrata portals sometimes don't — if missing, you'll need a Vercel Edge Function as a proxy (~10 lines).

---

## 5. Step 1 — Adapt `soda.js` (the data layer)

This is the only file that knows about the data source. Everything downstream is generic.

### 5.1 Swap the base URLs and dataset IDs

```js
const SURVEY_URL    = 'https://data.example.ca/resource/AAAA-AAAA.geojson';
const ASSESS_URL    = 'https://data.example.ca/resource/BBBB-BBBB.geojson';
const ADDRESSES_URL = 'https://data.example.ca/resource/CCCC-CCCC.json';   // optional
const ZONING_URL    = 'https://data.example.ca/resource/DDDD-DDDD.geojson'; // optional
const MIDBLOCK_TRAFFIC_COUNTS_URL = 'https://data.example.ca/resource/EEEE-EEEE.json';   // optional
const PERMANENT_TRAFFIC_COUNTS_URL = 'https://data.example.ca/resource/FFFF-FFFF.json';  // optional
const ROAD_NETWORK_URL = 'https://data.example.ca/resource/GGGG-GGGG.geojson';           // optional
```

The Addresses URL uses `.json` (not `.geojson`) because the dataset typically has multiple geometry columns and we want to be explicit about which one to interpret as the point. `searchAddresses` builds GeoJSON features manually from the `point` column.

Traffic-count datasets often need the same split: use `.json` for attribute-only count tables and `.geojson` for the street centerline geometry. If the new jurisdiction publishes count lines with geometry already attached, you can delete the Road Network matching code and style the count-line FeatureCollection directly.

### 5.2 Update `searchSurveyParcels` field names

```js
export async function searchSurveyParcels({ plan, lot, block, desc }) {
  const clauses = [];
  if (plan)  clauses.push(likeClause('plan', plan));    // ← the column name in the new dataset
  if (lot)   clauses.push(likeClause('lot', lot));
  if (block) clauses.push(likeClause('block', block));
  if (desc)  clauses.push(likeClause('description', desc));
  // ...
}
```

If the new dataset uses different column names (e.g. `lot_number` instead of `lot`), just change the string in `likeClause('lot_number', lot)`.

### 5.3 Update `searchAssessmentParcels` field names + `$select`

```js
export async function searchAssessmentParcels({ roll, address, zoning }) {
  const clauses = [];
  if (roll)    clauses.push(likeClause('roll_number', roll));
  if (address) clauses.push(likeClause('full_address', address));
  if (zoning)  clauses.push(likeClause('zoning', zoning));
  // ...
  const params = new URLSearchParams({
    $where: clauses.join(' AND '),
    $select: 'roll_number,full_address,zoning,centroid_lat,centroid_lon,assessed_land_area,geometry',
    $order: 'full_address',
  });
  return fetchSodaPaged(ASSESS_URL, params, {
    pageSize: USER_SEARCH_LIMIT,
    maxRows: USER_SEARCH_LIMIT,
    allowTruncated: true,
    label: 'Assessment parcel search',
  });
}
```

Use `allowTruncated: true` only where accepting a deliberate user-facing cap is OK and the UI can tell the user the count was capped. For enrichment and overlay queries, leave truncation disallowed so a too-broad internal query fails loudly instead of returning partial joins.

### 5.4 Update `fetchAssessmentOverlap` and `fetchSurveyOverlap`

```js
export async function fetchAssessmentOverlap(surveyFc) {
  return fetchPerFeatureBboxUnion({
    baseUrl: ASSESS_URL,
    geomColumn: 'geometry',   // ← the SoQL column name for the assessment polygon
    select: 'roll_number,full_address,zoning,centroid_lat,centroid_lon,assessed_land_area,geometry',
    dedupeKey: 'roll_number',
    fc: surveyFc,
  });
}

export async function fetchSurveyOverlap(assessFc) {
  return fetchPerFeatureBboxUnion({
    baseUrl: SURVEY_URL,
    geomColumn: 'location',   // ← Winnipeg calls survey geometry 'location'
    select: null,             // null = all columns
    dedupeKey: 'id',
    fc: assessFc,
  });
}
```

### 5.5 Update the address cross-reference (if the new portal has an addresses dataset)

```js
export async function searchAddresses({ address }) {
  if (!address) return { type: 'FeatureCollection', features: [] };
  const params = new URLSearchParams({
    $where: likeClause('full_address', address),  // ← address column
    $select: 'full_address,point',                // ← geometry column = 'point'
    $order: 'full_address',
  });
  const { rows, meta } = await fetchSodaRowsPaged(ADDRESSES_URL, params, {
    pageSize: USER_SEARCH_LIMIT,
    maxRows: USER_SEARCH_LIMIT,
    allowTruncated: true,
    label: 'Civic address search',
  });
  // ... builds GeoJSON Point features manually and attaches meta
}
```

`searchAddressesAndFindParcels` and `fetchAssessmentByAddressPoints` then chain the points through a per-point `within_box` to find the containing assessment. **Skip this entirely if no addresses dataset is available** — `searchAssessmentParcelsExpanded` falls back to the direct query alone when `address` is empty, so the assessment-first flow still works without the xref.

### 5.6 Update the civic-address enrichment

`enrichAssessmentAddresses` mutates each parcel's `full_address` to a comma-joined list of every civic address inside its polygon (primary first, others alphabetical). Wrapping every external call in try/catch is critical — civic enrichment is non-essential and must never block the primary search results from rendering. Failures degrade gracefully to "primary address only".

### 5.7 Update `fetchZoningOverlap` (if zoning is wanted)

```js
export async function fetchZoningOverlap(parcelFc) {
  return fetchPerFeatureBboxUnion({
    baseUrl: ZONING_URL,
    geomColumn: 'location',   // ← Winnipeg's zoning geometry column
    select: 'id,zoning,short_description,long_description,map_colour,location',
    dedupeKey: 'id',
    fc: parcelFc,
  });
}
```

The categorical fill colour in `map.js` is driven by the `map_colour` field — if your dataset has different category names, update the `ZONING_PALETTE` array there to match.

### 5.8 Update or remove the traffic overlay

Winnipeg's midblock traffic counts are not map features. They are 15-minute count rows with `street`, `street_from`, `street_to`, `study_id`, and `count_date`; the web app groups those rows into study corridors, computes a 24-hour average, then finds matching Road Network segments by normalized street/cross-street names.

For another jurisdiction, first decide which shape you have:

- **Count rows already have line geometry:** fetch the latest counts, normalize the volume property to `avg_daily_volume`, and call `setTrafficData(map, lines, stations)`.
- **Count rows have point geometry:** render them like the permanent station layer, or snap them to the nearest street segment if line styling matters.
- **Count rows have only road/cross-street names:** keep the Winnipeg pattern, but replace `normalizeStreetName`, `roadNameAliases`, and the corridor-matching helpers with rules that match the local road-network attributes.

Treat traffic volumes as contextual planning data. They are observed count-study averages unless the source dataset explicitly says they are modeled AADT/annualized volumes.

### 5.9 Keep these unchanged

- `fetchSodaPaged` / `fetchSodaRowsPaged` — generic `$limit` + `$offset` paging helpers. They return truncation metadata only when the caller opts into an intentional cap.
- `fetchPerFeatureBboxUnion` — generic batching/parallel/dedupe helper, takes `{ baseUrl, geomColumn, select, dedupeKey, fc, extraWhere }` and pages each batch. **Don't modify** unless the new portal has a different spatial-query syntax (see [Section 12](#12-non-socrata-portals)).
- `parcelsOverlap`, `assessCentroidInSurvey`, `surveyCenterInAssess` — bidirectional client-side overlap check. The bidirectional logic correctly handles both 1-survey-many-assessments (duplexes) and 1-assessment-many-surveys (downtown buildings) cases.
- `mergeSurveyFeatures`, `mergeAssessFeatures` — collapse multiple matching features per row into a single synthetic feature with grouped lots, range-collapsed numbers (`21-25, 68-75`), plan-grouped breakdowns when more than one plan is involved (`21-25 (Pl 129); 39-46 (Pl 24208)`), and `(partial)` suffixes for split lots.
- `computePartialSurveyIds`, `filterMatchedSurveys`, `filterMatchedAssessments` — used by main.js to drive the dual-layer map render and partial detection.
- `likeClause` — the case-insensitive wrap (`upper(col) LIKE '%VAL%'`). Critical (see [Bug 10.1](#101-like-is-case-sensitive)).
- `escapeSoql` — doubles single quotes per SoQL spec.

---

## 6. Step 2 — Adapt `index.html` (search inputs + table columns)

### 6.1 Search inputs

Each input has:

- An `id` that `main.js` reads
- A `size` attribute controlling visual width (in characters)
- A `placeholder` shown when empty
- A `<span class="tip">` sibling shown on focus as a tooltip

```html
<span class="field">
  <input id="lot" type="text" size="12" placeholder="Lot" />
  <span class="tip">Lot (or River Lot or Section)</span>
</span>
```

Change the `id`, `placeholder`, and `.tip` text to match the new jurisdiction's terminology (e.g. "Concession" / "Range" for Ontario surveys).

### 6.2 Table columns

```html
<thead>
  <tr>
    <th data-col="lot">Lot</th>
    <th data-col="block">Block</th>
    <th data-col="plan">Plan</th>
    <th data-col="desc">Description</th>
    <th data-col="roll">Roll Number</th>
    <th data-col="address">Full Address</th>
    <th data-col="zoning">Zoning</th>
    <th data-col="area">Lot Size (sf)</th>
    <th data-col="lat">Lat</th>
    <th data-col="lon">Lon</th>
  </tr>
</thead>
```

Each `data-col` attribute drives the click-to-sort behaviour in `main.js`. The column order must match `renderTable`'s cell-append order; if you add or remove columns, update both files plus the `SORT_KEYS` map and the `exportCsv` header list.

### 6.3 Top-of-page explainer

```html
<details class="explainer" open>
  <summary>What's the difference between Survey and Assessment parcels?</summary>
  <div class="explainer-body">...</div>
</details>
```

Tailor the wording to the new jurisdiction's parcel types. The legend pills inside use `.legend-pill.survey` / `.legend-pill.assess` colour classes from `style.css`.

### 6.4 Layer-toggle and overlay buttons

```html
<button id="survey-toggle" type="button" class="secondary" aria-pressed="false">Show Survey</button>
<button id="assess-toggle" type="button" class="secondary active" aria-pressed="true">Hide Assessment</button>
<button id="zoning-toggle" type="button" class="secondary" aria-pressed="false">Show Zoning</button>
<button id="traffic-toggle" type="button" class="secondary" aria-pressed="false">Show Traffic</button>
<button id="static-map-btn" type="button" class="secondary">Screenshot Map</button>
```

Drop the zoning or traffic button if the new jurisdiction doesn't have that dataset. The `active` class and `aria-pressed` value should match the MapLibre layer visibility you initialize in `map.js`.

**Icons.** A button's icon goes in a `data-icon` attribute (`<button id="dimensions-toggle" data-icon="📏">Dimensions*</button>`), drawn by `button[data-icon]::before` in `style.css`, never in the label text. Most toggles rewrite their own label (`Hide Dimensions*`, `Searching…`, `Loading...`), and an emoji typed into the label is lost the first time that happens; this is how Search used to lose its 🔍. Add an icon only where it adds no line to the label in either state at 1024 px and up; the long labels (All Assessment Parcels, Environmentally Tracked Sites, Current Winnipeg Streets …) have none for that reason.

**Grid.** The Map Layers groups are two-column grids (`minmax(0, 1fr)` columns). A filter field under a toggle (`<label class="overlay-select-field overlay-field-wide">`) spans the full row; in a single cell its select shrinks to one character and a min / max pair forces the other column past the sidebar edge. The short DU ≥ and As of fields are the exception: they sit in the cell beside their button.

### 6.5 Map legend

```html
<div id="map">
  <div id="zoning-legend" class="map-legend zoning-legend" hidden>
    <strong>Zoning</strong>
    <ul></ul>
  </div>
  <div id="traffic-legend" class="map-legend traffic-legend" hidden>
    <strong>24h Traffic</strong>
    <ul>
      <li><span class="line-swatch traffic-low"></span>&lt;5k</li>
      <li><span class="line-swatch traffic-med"></span>5k-15k</li>
      <li><span class="line-swatch traffic-high"></span>15k-30k</li>
      <li><span class="line-swatch traffic-vhigh"></span>30k-60k</li>
      <li><span class="line-swatch traffic-extreme"></span>60k+</li>
    </ul>
  </div>
</div>
```

Positioned on the map by `style.css`. `main.js` populates/toggles the zoning legend when zoning is on and toggles the traffic legend when traffic is on; the parcel-layer colours are explained in the sidebar instead of a separate map legend.

---

## 7. Step 3 — Adapt `main.js` (UI wiring + table render)

### 7.1 Input element bindings

```js
const $lot     = document.getElementById('lot');
const $block   = document.getElementById('block');
const $plan    = document.getElementById('plan');
const $desc    = document.getElementById('desc');
const $roll    = document.getElementById('roll');
const $address = document.getElementById('address');
const $zoning  = document.getElementById('zoning');
```

Add/remove variables here if the new form has different fields.

### 7.2 Which flow runs

```js
const anyLegal  = inputs.lot || inputs.block || inputs.plan || inputs.desc;
const anyAssess = inputs.roll || inputs.address || inputs.zoning;

if (anyAssess) {
  await runAssessmentSearch(inputs);
} else {
  await runLegalSearch(inputs);
}
```

If the new jurisdiction has only one combined dataset, delete one flow and always call the other.

### 7.3 `setParcels(surveyFc, assessFc)` — both layers always

```js
function setParcels(surveyFc, assessFc = EMPTY_FC) {
  // Pushes both FeatureCollections into the map (blue + red layers),
  // fits to the union of both, and toggles the floating legend.
}
```

Both flows now call `setParcels` with both FCs:

- Legal flow: `setParcels(surveyFc, filterMatchedAssessments(assessFc, surveyFc))`
- Assessment flow: `setParcels(filterMatchedSurveys(surveyFc, assessFc), assessFc)`

The `filterMatched*` helpers also stamp `_rowKey` on the secondary layer so a click on either colour scrolls to the matching table row.

### 7.4 `renderTable` — cell order

```js
tr.appendChild(td(s.lot));
tr.appendChild(td(s.block));
tr.appendChild(td(s.plan));
tr.appendChild(td(s.description));
tr.appendChild(td(a.roll_number));
tr.appendChild(td(a.full_address));
tr.appendChild(td(a.zoning));
tr.appendChild(td(formatArea(a.assessed_land_area), 'num'));
tr.appendChild(td(formatCoord(a.centroid_lat), 'num'));
tr.appendChild(td(formatCoord(a.centroid_lon), 'num'));
```

`s` = survey-side properties (possibly merged via `mergeSurveyFeatures`), `a` = assessment-side. Change the property names to match the new dataset's column names.

### 7.5 `SORT_KEYS` — sortable columns

```js
const SORT_KEYS = {
  lot:     (r) => numOrStr(r.survey?.properties?.lot),
  block:   (r) => strKey(r.survey?.properties?.block),
  plan:    (r) => numOrStr(r.survey?.properties?.plan),
  desc:    (r) => strKey(r.survey?.properties?.description),
  roll:    (r) => strKey(r.assess?.properties?.roll_number),
  address: (r) => strKey(r.assess?.properties?.full_address),
  zoning:  (r) => strKey(r.assess?.properties?.zoning),
  area:    (r) => finiteOrNeg(r.assess?.properties?.assessed_land_area),
  lat:     (r) => finiteOrNeg(r.assess?.properties?.centroid_lat),
  lon:     (r) => finiteOrNeg(r.assess?.properties?.centroid_lon),
};
```

Each key matches a `data-col` attribute in `index.html`. Update both files together when you change columns.

### 7.6 `exportCsv` — column list

```js
const header = [
  'Lot', 'Block', 'Plan', 'Description',
  'Roll Number', 'Full Address', 'Zoning',
  'Lot Size (sf)', 'Lat', 'Lon',
];
// ...
lines.push([
  s.lot, s.block, s.plan, s.description,
  a.roll_number, a.full_address, a.zoning,
  a.assessed_land_area ?? '',
  a.centroid_lat ?? '',
  a.centroid_lon ?? '',
].map(csvCell).join(','));
```

Update both lists in lockstep with `renderTable` and `SORT_KEYS`.

### 7.7 `tagFeatures` — row-key scheme

```js
function tagFeatures(fc, side) {
  for (const f of fc.features) {
    const p = f.properties || (f.properties = {});
    if (side === 'survey') {
      p._rowKey = p.id != null ? `s:${p.id}` : null;
    } else {
      p._rowKey = p.roll_number != null ? `a:${p.roll_number}` : null;
    }
  }
}
```

Change `p.id` and `p.roll_number` to the unique-identifier columns of the new datasets. These must be stable string or numeric values — they correlate map clicks with table rows. The `filterMatched*` helpers in `soda.js` then propagate these keys to the cross-side layer so clicks on either colour land on the same row.

### 7.8 `formatArea`

```js
function formatArea(v) {
  if (v == null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n).toLocaleString('en-US');
}
```

Winnipeg's `assessed_land_area` is in **square feet** as a plain integer string. If the new jurisdiction stores area in square metres, either convert (`n * 10.764`) or change the column header to `Lot Size (m²)`.

### 7.9 `clearAll = window.location.reload()`

The Clear button does a full page reload. Earlier versions tried soft resets (clearing inputs, table, map, sort state, in-flight requests one by one) and accumulated subtle drift bugs. A reload is the bulletproof reset.

### 7.10 Overlay toggles

Heavy overlays are lazy-loaded when a user asks for them. The traffic overlay follows the zoning pattern: bind the button, flip layer visibility immediately, fetch data on first enable, then keep it in the map source for instant re-toggles.

```js
$trafficToggle.addEventListener('click', toggleTraffic);

async function toggleTraffic() {
  trafficEnabled = !trafficEnabled;
  setTrafficVisible(map, trafficEnabled);
  $trafficLegend.hidden = !trafficEnabled;
  if (trafficEnabled && !trafficLoaded) {
    const { lines, stations } = await fetchTrafficVolumes();
    setTrafficData(map, lines, stations);
    trafficLoaded = true;
  }
}
```

If you remove a source overlay, remove all four pieces together: the HTML button/legend, the imported data helper, the MapLibre source/layers, and the toggle handler state in `main.js`.

---

## 8. Step 4 — Adapt `map.js` (popup labels + colour palette)

### 8.1 Layer order (bottom to top)

```
zoning-fill, zoning-line, zoning-label   (optional zoning overlay)
traffic-lines-casing, traffic-lines      (optional traffic-volume overlay)
traffic-stations-circle                  (optional permanent count stations)
assess-context-fill, assess-context-line  (red — assessment parcels)
parcel-fill, parcel-line                  (blue — survey parcels)
traffic-lines-label, traffic-stations-label
```

Smaller polygons (surveys) sit above assessment fills so they don't get obscured by the bigger red footprints. Traffic lines are drawn above parcels with a white casing so volume corridors stay readable on both streets and satellite basemaps; labels sit above the linework.

### 8.2 Combined hover popup

A single `mousemove` handler queries both `parcel-fill` and `assess-context-fill` at the cursor point. If both are under the cursor (the common case in the legal flow), the popup shows both blocks of info side-by-side under coloured headers. `combinedPopupHtml` detects which schema the primary feature carries by looking for `roll_number` or `full_address`.

Update the property names in `popupHtml` to match your new datasets' columns.

### 8.3 Click handlers

Both `parcel-fill` and `assess-context-fill` have a click handler that scrolls the table to `feature.properties._rowKey`. Both layers carry `_rowKey` after `filterMatched*` stamps them.

### 8.4 Zoning overlay

If the new portal has a zoning dataset, update `ZONING_PALETTE` to match the dataset's `map_colour` (or equivalent) categories:

```js
const ZONING_PALETTE = [
  'Single Family Residential',  '#fff4a3',
  'Two Family Residential',     '#ffd9a0',
  // ...
];
```

The MapLibre `match` expression in `zoning-fill`'s paint uses these. Adjust the labels list (`zoning-label` symbol layer) by changing the `text-field` filter — currently codes ≤5 chars are shown; tweak per how long zoning codes typically are in the new jurisdiction.

If the dataset uses a different "category" attribute name (not `map_colour`), update the `['get', 'map_colour']` reference in the layer paint and the `popupHtml` for zoning popups.

### 8.5 Traffic overlay

Traffic styling is driven by a numeric `avg_daily_volume` property on both line and station features. `TRAFFIC_COLOR_EXPR`, `TRAFFIC_LINE_WIDTH_EXPR`, and `TRAFFIC_POINT_RADIUS_EXPR` in `map.js` use MapLibre interpolation expressions so higher-volume corridors read heavier at a glance.

Update the breakpoints and legend labels together if the new source uses a different scale:

```js
const TRAFFIC_COLOR_EXPR = [
  'interpolate', ['linear'], ['coalesce', ['to-number', ['get', 'avg_daily_volume']], 0],
  0, '#2ca25f',
  5000, '#f0c419',
  15000, '#f28e2b',
  30000, '#d7191c',
  60000, '#7b3294',
];
```

The click popup reads `traffic_kind`, `volume_text`, `street`, `from_street`, `to_street`, and count-date properties. If your source uses different names, either normalize them in `soda.js` or update `trafficPopupHtml`.

### 8.6 Colour theme

```
survey  fill: #4682b4  (steel blue)   line: #0b2566 (deep navy)   2px solid
assess  fill: #b22222  (firebrick)    line: #690000 (very dark red) 3px solid
```

Pick high-contrast complementary colours. Keep one cool and one warm so they read as obviously different. Update the `.swatch.survey`, `.swatch.assess`, `.legend-pill.survey`, `.legend-pill.assess` rules in `style.css` to match.

### 8.7 Aerial ortho basemap (optional)

An optional **third basemap** — the City of Winnipeg's whole-city aerial ortho
(7.5 cm, year-stamped) — alongside Streets and Satellite. The City publishes
each year's ortho only as a single ~15 GB ECW mosaic (indexed by open-data
dataset `sf35-zz6g`); there is **no web tile service**, so the tool tiles it
once per year and self-hosts the result.

**Web wiring** (`map.js`): gated on one constant, `ORTHO_PMTILES_URL` — empty ⇒
the control stays a 2-state Streets⇄Satellite toggle; set ⇒ it becomes a
3-state cycle. When set, an `ortho-wpg` raster source (`url: pmtiles://<R2 URL>`,
`minzoom: 12, maxzoom: 20`) is spliced **between** `esri-imagery` and the Esri
label layers, so Esri imagery shows through beyond the City extent / below z12
and road + place labels stay legible over the ortho. `ORTHO_YEAR` stamps the
button label and attribution.

**Build** (`r/build_ortho_tiles.ps1`, run under **PowerShell 7**, not 5.1):
resolves the year's ECW mosaic URL, downloads + unzips it, `gdalwarp`s ECW →
EPSG:3857 MBTiles (JPEG), builds the overview pyramid (`gdaladdo`), and
`pmtiles convert`s to `wpg-ortho-<year>.pmtiles`. Full city is ~3–4 h and needs
OSGeo4W GDAL with the ECW plugin + ~50 GB scratch. 2024 output: 16.5 GB, z12–20.

**Hosting — Cloudflare R2** (egress is free, so serving is ≈$0/mo):

1. One bucket (`wpg-ortho`) holds every year as `wpg-ortho-<year>.pmtiles`.
2. Enable the bucket's **Public Development URL** (`https://pub-<hash>.r2.dev`).
3. Add a **CORS policy** — `AllowedMethods [GET, HEAD]`, `AllowedHeaders
   [range, …]`, `AllowedOrigins` = the deployed site + `http://localhost:5173`.
   The `Range` header is mandatory: PMTiles reads tiles via HTTP range requests.
4. `rclone copy` the file up (S3 API, an **Account** R2 API token; multipart
   handles the 16 GB).
5. Pin `ORTHO_PMTILES_URL` to `<public URL>/wpg-ortho-<year>.pmtiles` and add the
   R2 host to `connect-src` in `vercel.json` (tiles are fetched via `fetch()`
   under the page CSP — `img-src` is not involved).

**Add a later year** (e.g. 2026) reuses all of the above: `build_ortho_tiles.ps1
-Year 2026` → `rclone copy` into the same bucket → bump the filename +
`ORTHO_YEAR`. One bucket, per-year files.

**Build gotchas** (each cost real time the first run):

- **MBTiles needs an *exact* web-mercator zoom resolution.** `gdalwarp -of
  MBTILES -tr 0.149` (approx z20) fails with *"Could not find an appropriate
  zoom level that matches raster pixel size."* Snap `-tr` to the zoom's exact
  m/px (`res0 / 2^round(log2(res0/target))`) + `-tap`; the script does this.
- **OSGeo4W's `proj.db` can be stale vs its GDAL.** A GDAL nightly (PROJ 9.x,
  layout ≥ 4) reading a 2021 `proj.db` (layout 1) fails *every* reprojection
  (*"…DATABASE.LAYOUT.VERSION.MINOR = 1 … a number >= 4 is expected"*). Fix:
  copy a modern `proj.db` (e.g. from R's `sf`/`terra`) over
  `C:\OSGeo4W\share\proj\proj.db` (back up the old one first).
- **Run the script under pwsh 7.** Windows PowerShell 5.1's parser rejects the
  `&` in the SoQL query URL string and won't even parse the file.
- **Unzip the ECW with .NET `ZipFile`, not Windows `tar`** — bsdtar reports the
  ~15 GB ZIP64 as *"Damaged Zip archive"* (a streaming-reader limit); the
  archive is fine.
- **You can't confirm the render headlessly** ([Bug 10.10](#1010-document-visibility-blocks-maplibre-tile-loading)).
  Verify instead with an in-page range `fetch()` of the R2 URL from the deployed
  origin — a `206` + `PMTiles` magic bytes exercises CSP + CORS + R2 at once.

---

### 8.7.1 Historical (as-of-date) tile archives

The Historical overlay used to fetch per-neighbourhood GeoJSON shards from
the wpg-parcel-history CDN, which capped a view at ~25 neighbourhoods and
needed an Area picker. It now streams **one whole-city PMTiles archive per
snapshot**, built by `r/build_historical_tiles.R` from those same shards
(so the geometry is identical) and served from the `wpg-ortho` R2 bucket as
`wpg-hist-<YYYY-MM-DD>.pmtiles`. Layers are `parcels` and `survey` (source-
layer names are read by `map.js`); each parcel carries the size-change band
vs the roll of the build day (`_sizeBand`, `_histArea`, `_curArea`,
`_deltaPct` — the same rules as `web/src/lib/sizeChange.js`) and `_nbhd`,
the neighbourhood slug a click uses to fetch that neighbourhood's lineage
file. Lineage and the whole-city as-of zoning still come from the CDN pin
in `soda.js`; only the two heavy polygon layers moved.

```
Rscript r/build_historical_tiles.R                      # every snapshot in index.json
Rscript r/build_historical_tiles.R --snapshot 2026-07-01
Rscript r/build_historical_tiles.R --publish            # build, then rclone to R2 + size verify
```

Each run rewrites the committed sidecar `web/public/historical-tiles-meta.json`
(built date, per-snapshot file/bytes/sha256/feature counts/size-change
summary); the app reads it for the count line and the Data Status dialog,
and range-probes the archive before switching the source so a snapshot with
no published archive says so instead of drawing nothing. Rebuild after a
shard republish (new snapshot) **and** periodically anyway, because the
size-change bands go stale as today's roll moves: the monthly
`WpgParcelTilesMonthly` job (`r/rebuild_tiles.ps1`) runs
`r/publish_historical_tiles.ps1` on even months as its non-fatal step 7 after the citywide
archive has been pushed, and leaves a `FAILED-historical-tiles-<date>.txt`
marker in the archive folder if that step fails. Flags mirror
`lib_tippecanoe.R` with `--minimum-zoom=11` (the overlay draws from z12).
Local dev: `VITE_HISTORICAL_TILES_BASE=http://localhost:5173` serves the
archives straight out of `web/public/` (they are gitignored). A publish
deletes the local copy once R2 is verified, so build with `--keep-local` first.

### 8.7.1a All Survey Parcels archive

The **All Survey Parcels** toggle draws every current survey lot from its own
survey-only archive, `wpg-survey-parcels.pmtiles` on the `wpg-ortho` R2
bucket, built by `r/build_survey_tiles.R`. The build fetches Survey Parcels
(`sjjm-nj47`) and Assessment Parcels (`d4mq-wa44`, roll + address +
geometry), both reconciled against the API count, and stamps each lot with
the rolls standing on it. The match is interior points both ways, the same
test as `parcelsOverlap` in `soda.js`, so shared edges never count. Lot
fields: `survey_id`, `plan`, `lot`, `block`, `description`, and `asmt_rolls`
/ `asmt_addresses` (up to 3 / 2, `;`-joined) with `asmt_roll_count` /
`asmt_address_count`. The `asmt_` prefix is load-bearing: `popupHtml` treats
any feature with a `roll_number` as an assessment parcel. There is one
source-layer, `survey`, at z13-z18, and the app draws it from z15.

```
Rscript r/build_survey_tiles.R              # build only
Rscript r/build_survey_tiles.R --publish    # build, then rclone to R2 + size verify
powershell -File r/publish_survey_tiles.ps1 # build + publish + commit/push the sidecar
```

The committed sidecar `web/public/survey-pmtiles-meta.json` holds the build
date (quoted in the popup), feature counts and sha256, and the Data Status
dialog shows it. The build takes ~20-30 min, so run it detached. The
monthly job runs `publish_survey_tiles.ps1` as its non-fatal step 8, and
a failure leaves a `FAILED-survey-tiles-<date>.txt` marker. Local dev: set
`VITE_SURVEY_TILES_URL=/wpg-survey-parcels.pmtiles` to use the gitignored
local build. A `--publish` deletes the local copy after the R2 check, so
pass `--keep-local` to keep it.

---

### 8.7.2 Zoning amendments — the DMIS by-law scrape

The City publishes no parcel-keyed zoning-amendment history (the zoning
polygon dataset carries no by-law field; Public Notices lists rezonings
only from 2025 on). The **Zoning Changes** pill under Planning therefore
reads a committed index, `web/public/zoning-amendments.json`, built by
`r/build_zoning_amendments.R` from the City's Decision Making Information
System: every amending Land Development by-law since 1997 (~850, one HTML
page each — subject, DAZ file number, date passed, effective date, parent
by-law), cached under `WpgSnapshots/dmis/` so re-runs never re-hit DMIS.
Site-specific by-laws ("Rezoning: 923 Dorchester Avenue", "Zoning Change:
…", "Plan of Subdivision and Rezoning: …") are placed on parcels in three
tiers, recorded as `confidence`:

| tier | how | typical |
|---|---|---|
| `address` | civic address(es) or a range in the subject → Civic Addresses `cam2-ii3u` → point-in-polygon on `d4mq-wa44` | most |
| `corner` | "southeast corner of X and Y" → Road Network `ngsx-caav` centrelines intersected → parcels within 25 m, quadrant applied | ~100 |
| `correction` | "Correction to By-law No. N/YYYY" inherits N/YYYY's parcels | ~20 |

Everything else — text amendments, PDOs, secondary plans, procedures —
goes to `nonParcel` (listed under the pill, linked to DMIS); site-specific
subjects no rule could place go to `unresolved` (listed too, and to
`WpgSnapshots/dmis/review.csv`). Pending rezonings come live from Public
Notices (`gnxp-9hpt`, roll-keyed) and are merged in the browser by
`lib/zoningAmendments.js`. Show paints matching parcels amber (citywide
off the tile archive, and on the results); Filter keeps only those rows;
the popup and the Rezoned column carry the by-law, DAZ, date and a link.

```
Rscript r/build_zoning_amendments.R            # cached pages, live geocoding
Rscript r/build_zoning_amendments.R --refresh  # refetch the list first
```

The quarterly `WpgAssetRefreshQuarterly` job runs it with `--refresh`
(non-fatal) and commits the JSON with the other static assets. Coverage is
partial by nature — the Data Status dialog reports how many by-laws were
placed and how many were not.

### 8.7.3 Public Notices & Rezonings — the point layer

The same by-law index, drawn as points instead of parcel highlights
(`lib/publicNoticesLayer.js`, Planning → Public Notices & Rezonings):

- **By-laws** become one point each, at the mean of their parcels'
  Assessment Parcels centroids (`fetchRollCentroids` in `soda.js`, batched
  `roll_number in (…)`, cached 30 days under the index's `generated`
  stamp). A 40-lot subdivision is one dot, and its popup says how many
  parcels it covers. Text / area amendments and unplaced by-laws are not
  drawn.
- **Notices** are live Public Notices of type REZONING, SUBDIVISION AND
  REZONING and ZONING AGREEMENT AMENDMENT, at the City's own `point`
  (`fetchRezoningNoticePoints`, cached a day). Variances, conditional uses
  and appeals are left out on purpose.
- **Filters**, all client-side over the loaded features: Show (both /
  notices / by-laws), Within (1–10 years or all; by-law passed date, else
  effective date, else the year in its number; notice filing date), and
  Parcels min / max. The parcel range applies to by-laws only: the City ties
  every notice to one roll even when it covers a whole subdivision phase, so
  a notice has no count, and it always passes.

URL params `nz`, `py`, `ps`, `pa`, `pb`. Kept separate from the Zoning
Changes pill, which highlights parcels and drives the Rezoned column.

### 8.7.4 New Plans — dating subdivisions by survey-plan diff

Nothing the City publishes dates a plain subdivision: DMIS lists one only
when it carries a rezoning by-law, Public Notices has no plain-subdivision
type, and Survey Parcels has lot / block / plan but no date. A newly
registered plan does show up in Survey Parcels as a plan number that was not
there before, so `web/scripts/build-new-plans.mjs` diffs plan numbers:

1. Every plan in each archived **survey** snapshot of wpg-parcel-history
   (`<snap>/survey/<NEIGHBOURHOOD>.json`; today 2025-03-14 and 2026-07-01;
   the older snapshots hold assessment parcels only). The oldest is the
   baseline. Read from **raw.githubusercontent.com** at the commit
   `HISTORICAL_CDN` pins: jsDelivr answers 403 "Package size exceeded the
   configured limit of 50 MB" for any uncached file from that repo.
2. Today's plans from Survey Parcels (`$group=plan`).
3. A plan absent from the baseline is new, dated to the first window it
   appears in: between two snapshots, else (previous build, today). Plans
   already in the previous `new-plans.geojson` keep their window, so each
   quarterly run narrows only the newest plans.
4. Plans numbered below the baseline's highest ordinary plan (under 100000)
   are flagged `late`: registered earlier, added to the City data later.
5. Lots of each new plan, fetched live, merged into one MultiPolygon per
   plan, Douglas-Peucker simplified to about 0.5 m (the first build was
   9.7 MB unsimplified; 275 KB after).

`lib/newPlans.js` holds the window, late-flag, simplification and filter
rules (unit-tested). The overlay draws lot outlines from z13 and a dot per
plan below that, coloured by window, late plans grey; Lots min / max and a
Within dropdown filter it (`nl`, `nx`, `ny`). A window that straddles the
Within cutoff is kept whole, so short cutoffs keep most plans until narrower
windows build up. A new plan can be a subdivision, a consolidation or a
re-survey; the data does not say which.

---

### 8.8 Streets basemap — Protomaps, self-hosted

The default **Streets** basemap is a Manitoba cut of the Protomaps daily
OpenStreetMap build, served as one `basemap-manitoba.pmtiles` archive from the
same `wpg-ortho` R2 bucket as the aerial years (so the CORS policy and the
`connect-src` entry from §8.7 already cover it). `map.js` builds the layer
stack in the browser from the `@protomaps/basemaps` npm package (light
flavor, ids prefixed `pm-`, one font remapped to a stack the demotiles glyph
server carries); the sprite sheet is checked in under
`web/public/basemap-sprites/`. No API key and no vendor tile quota. This
replaced CARTO's raster Positron tiles in 2026-09, when CARTO began
watermarking unkeyed requests and announced the raster service's retirement.

`BASEMAP_PMTILES_URL` in `map.js` hard-codes the public R2 URL;
`VITE_BASEMAP_PMTILES_URL` in `web/.env.local` overrides it for local work
(the Protomaps demo planet, `https://demo-bucket.protomaps.com/v4.pmtiles`,
is a slow but handy stand-in).

**Rebuild is automated from the Manitoba sister repo.** `mb-parcelsearch\rebuild-basemap.ps1`
re-cuts the archive from the newest Protomaps daily build and publishes it to
**both** buckets (`r2-mb:mb-ortho` and this app's `r2:wpg-ortho`) with a
staged upload-then-swap, a tileset schema gate, `pmtiles verify`, a size band
and a public range probe; it is scheduled there as
`mb-parcelsearch-basemap-refresh` (Jan 2 / Jul 2) with a daily dead-man
watchdog (`basemap-staleness-check.ps1`) reading the published
`basemap-manitoba.meta.json` sidecar on both hosts. Full write-up:
`mb-parcelsearch\MAINTENANCE.md` §7b. By hand, from that repo:

```
powershell -ExecutionPolicy Bypass -File rebuild-basemap.ps1 -Publish
```

First build (2026-08-31 planet): 3 min 21 s, 234 range requests, 1.09 GB,
z0–15; MapLibre overzooms the z15 vector tiles cleanly to z20. The bbox
(`-102.5,48.5,-88.5,60.5`) is Manitoba plus a margin so neighbouring
provinces/states draw at province-wide zooms. If Protomaps bumps its tileset
major version (v4 today), `@protomaps/basemaps` must move in step in **both**
web trees — its `layers()` are written against the tileset schema — and the
rebuild script refuses such a build until `$ExpectedTilesetMajor` is bumped
alongside.

## 9. Step 5 — Deploy to Vercel

1. Push the repo to GitHub (public or private — both work on the free Hobby tier).
2. Go to `vercel.com/new`, import the repo.
3. Vercel reads `vercel.json` at the root and auto-configures the build.
4. Every `git push` to `main` triggers an automatic redeploy.

**Optional Socrata app token** (raises the anonymous rate limit from 1,000 to 100,000 requests/hour):

1. Register free at `https://data.example.ca/profile/edit/developer_settings`
2. Add `VITE_SODA_APP_TOKEN=<token>` in Vercel Project Settings → Environment Variables
3. Redeploy

`soda.js` already reads `import.meta.env.VITE_SODA_APP_TOKEN` — no code change.

---

## 10. Bugs and gotchas already solved

These are real bugs hit during development. They will likely recur with any Socrata-based parcel dataset.

### 10.1 `LIKE` is case-sensitive

**Symptom:** Searching `monarch` returns no results even though `10 MONARCH MEWS` exists.

**Root cause:** SoQL `LIKE` is case-sensitive. Data is often stored uppercase.

**Fix (`likeClause`):**
```js
function likeClause(column, value) {
  return `upper(${column}) like '%${escapeSoql(String(value).toUpperCase())}%'`;
}
```

### 10.2 `within_box` uses containment, not intersection

**Symptom:** A search for a small lot inside a much larger assessment parcel finds the lot but not the assessment, even though the lot clearly sits inside it.

**Root cause:** Socrata's `within_box(geom, ...)` returns only rows whose geometry is **fully contained** in the query box. A 100m-wide assessment parcel containing a 30m lot will *not* fit inside a tight bounding box around the lot.

**Fix:** Pad each per-feature bbox by 0.002° (~150m) on every side before the `within_box` call. The client-side `parcelsOverlap` then re-checks every match to eliminate false positives.

```js
const PAD_DEG = 0.002;
return `within_box(${geomColumn},${round(maxLat + PAD_DEG)},${round(minLon - PAD_DEG)},${round(minLat - PAD_DEG)},${round(maxLon + PAD_DEG)})`;
```

If the new jurisdiction has bigger parcels (e.g. industrial or rural), bump the pad. Wider pad = more candidates fetched but no false matches because of the client-side filter.

### 10.3 Spatially-spread searches hit the `$limit` before reaching the targets

**Symptom:** Searching for an address that matches two distant neighbourhoods (e.g. "Woodstock" *and* "Stockdale") returns results from both, but legal descriptions are blank for both.

**Root cause:** A single union bbox across spread results covers a huge area; `within_box` returns parcels in between and `$limit` runs out before the relevant ones.

**Fix:** One small `within_box` per feature, OR'd together, batched 50 per request, run in parallel via `Promise.all`, and page each batched query with `$limit` + `$offset`. Each clause's bbox is tiny (just that one parcel ± 150m), and paging prevents a valid large batch from stopping at the first page.

### 10.3a Fixed `$limit` values silently truncate broad queries

**Symptom:** Broad direct searches, address cross-reference searches, or large enrichment batches return the first page only. The map/table look plausible, but data is incomplete.

**Root cause:** Socrata returns up to the requested `$limit`; it does not warn the caller that more rows exist. A hard-coded `$limit=1000` or `$limit=5000` is a cap, not a complete fetch.

**Fix:** Route every Socrata read through `fetchSodaPaged` or `fetchSodaRowsPaged`. User-facing searches use `USER_SEARCH_LIMIT = 1000`, opt into `allowTruncated: true`, and return `meta.truncated` so the UI can say "Showing first N...". Internal enrichment and overlay calls keep `allowTruncated` false; if they exceed the high safety cap, the query throws instead of returning partial data.

### 10.3b Traffic-count tables may not be map layers

**Symptom:** The traffic dataset has counts by road segment or intersection, but the map cannot render it because rows have no geometry column.

**Root cause:** Traffic programs often publish count observations as tabular study records (`street`, `street_from`, `street_to`, `count_date`, `count_15_minutes`) rather than GIS features. Socrata can aggregate the counts, but it cannot invent line geometry.

**Fix:** Pair the count table with a road-network centerline dataset. Aggregate counts by study/corridor, normalize street names on both datasets, find centerline segments between the two cross streets, and store a derived FeatureCollection for display. Cache the derived line overlay because the matching work is more expensive than ordinary parcel lookups.

Also inspect the time fields before computing daily volume. Winnipeg's `count_date` is date-only even though each row is a 15-minute interval, so the app groups by `count_date` and divides by the number of distinct study dates. Do not infer sample days from `max(count_date) - min(count_date)` unless the field includes real interval timestamps.

### 10.4 `booleanIntersects` triggers on shared edges

**Symptom:** A search for a single lot returns 5+ neighbouring addresses because adjacent parcels share boundary edges.

**Root cause:** `@turf/boolean-intersects` returns true for any shared point — including edge touches. Two parcels sharing a property line both register as "intersecting".

**Fix:** Check **centroid-in-polygon** instead. Specifically, `parcelsOverlap` is bidirectional:

```js
function parcelsOverlap(s, a) {
  return assessCentroidInSurvey(a, s)         // assessment centroid inside survey
      || surveyCenterInAssess(s, a);          // survey bbox center inside assessment
}
```

Both directions covered because:
- "Many surveys per assessment" (a downtown building over 20 lots): each survey's center is inside the assessment polygon → all 20 match.
- "Many assessments per survey" (a duplex split into 2 rolls): each assessment centroid is inside the same survey → both match.
- Adjacent parcels (no real overlap) fail both checks because neither centroid sits inside the *other* polygon.

### 10.5 Topology errors in turf.js

**Symptom:** Console shows `parcelsOverlap error; falling back to unmatched row`. Some rows have no enrichment.

**Root cause:** Some parcel geometries in the wild have self-intersections or other topology problems that crash turf.js.

**Fix:** Wrap the join in try/catch. The row still appears in the table; it just shows `—` in the unmatched columns.

### 10.6 Multi-address parcels look like missing data when reverse-searched

**Symptom:** Searching by Plan number that the user knows is part of "440 Hargrave" — the result row shows "400 HARGRAVE STREET" only, and the user can't tell it's the same parcel they previously found via "440 Hargrave".

**Root cause:** Assessment dataset stores only one primary address per parcel. The Addresses dataset (cam2-ii3u in Winnipeg) has every official address. Without enrichment, secondary addresses are invisible to the user.

**Fix:** `enrichAssessmentAddresses` does a per-parcel `within_box` against the Addresses dataset and rewrites `parcel.full_address` to a comma-joined list (primary first, others alphabetical). So the row now reads "400 HARGRAVE STREET, 440 HARGRAVE ST" — recognizable from any search direction.

### 10.7 Address enrichment failure must not block table render

**Symptom:** A search appears to succeed (correct count, table briefly shows survey-only rows) but the assess columns stay empty forever.

**Root cause:** An exception inside the address-enrichment helper unwound the async chain before `renderTable(joinSurveyWithAssessment(...))` could run.

**Fix:** Wrap the enrichment call site in try/catch *and* wrap each per-parcel iteration inside the helper. The user always gets at least the primary address; enrichment failures degrade gracefully.

### 10.8 Multi-lot parcels need plan-grouped lot lists

**Symptom:** A roll covering 20 lots across two plans displays one row per lot, repeating the same roll/address 20 times.

**Fix:** Both join functions collapse to one row per parcel with `mergeSurveyFeatures` / `mergeAssessFeatures`. The Lot column groups lots by plan and range-collapses sequential numbers:

```
"21-25, 68-75, 120-121 (Pl 129); 39, 41, 44-46 (Pl 24208)"
```

Single-plan merges drop the plan annotation. Non-numeric lots (RL10, fractional, etc.) fall back to a sorted comma-list since ranges aren't meaningful.

### 10.9 Partial-lot detection needs an extra fetch in the assessment flow

**Symptom:** A survey lot split between two assessment rolls (a duplex with two rolls) doesn't get flagged "(partial)" when searched by Roll #.

**Root cause:** In the assessment-first flow, `surveyFc` is the back-fill set — only surveys near the result parcels. To know whether a survey *also* extends into another assessment outside the search results, we need a separate query against the *full* assessment dataset.

**Fix:** After the join renders, fire an extra `fetchAssessmentOverlap(surveyFc)` and run `computePartialSurveyIds` on the result. Re-render the table with the partial flags applied. Non-fatal — failure leaves the table unmarked but otherwise fine.

### 10.10 Document visibility blocks MapLibre tile loading

**Symptom:** Map appears empty when loaded in headless / hidden-tab contexts.

**Root cause:** MapLibre defers tile loading when `document.visibilityState === 'hidden'`. The `map.on('load')` event never fires, so any code waiting on `mapReady` queues forever.

**Fix:** This is a benign quirk of how the map behaves in non-visible tabs. Real users don't hit it. For Chrome MCP / automated testing, override `document.visibilityState` before search.

### 10.11 `@turf/intersect` v7 changed its API

**Symptom:** Top-2 area-weighted zoning columns silently stay empty even though the zoning fetch is succeeding and parcels are being passed in correctly.

**Root cause:** `@turf/intersect` v6 took two Feature args: `intersect(poly1, poly2)`. v7 changed the signature to take a single FeatureCollection of two features: `intersect({ type: 'FeatureCollection', features: [poly1, poly2] })`. Calling the v6 form on v7 means the second arg gets read as `options` instead of as the second polygon, so the function returns null on every call.

**Fix:** wrap both features into a FeatureCollection per the v7 contract:
```js
const inter = intersect({ type: 'FeatureCollection', features: [parcel, zone] });
```

### 10.12 localStorage quota too small for citywide overlays — use IndexedDB

**Symptom:** localStorage write throws `QuotaExceededError` when caching the citywide zoning dataset (~13.5 MB gzipped, ~42 MB parsed).

**Root cause:** localStorage's hard limit is typically 5 MB per origin. Large GeoJSON FeatureCollections won't fit.

**Fix:** Use IndexedDB. Browser quotas are typically several hundred MB, and the structured-clone storage handles GeoJSON FeatureCollections directly — no JSON-stringify round-trip:

```js
const req = indexedDB.open('wpsCache', 1);
req.onupgradeneeded = () => req.result.createObjectStore('cache');
// ...
store.put({ v: featureCollection, t: Date.now() }, 'cityZoning');
```

Wrap the read in a TTL check (`Date.now() - entry.t > ttlMs ? null : entry.v`) so stale data refreshes after the cache window expires.

### 10.13 Concurrent toggle clicks fire duplicate citywide fetches

**Symptom:** User mashes the Show Zoning toggle button before the first 10–15 s fetch completes; multiple identical requests fly off in parallel.

**Fix:** Memoise the in-flight fetch as a module-scoped Promise. Concurrent callers all `await` the same Promise; only one network round-trip happens. Clear the memoised slot on rejection so a later attempt can retry:

```js
let _cityZoningPromise = null;
export async function fetchCityZoning() {
  if (_cityZoningPromise) return _cityZoningPromise;
  _cityZoningPromise = (async () => { /* fetch + cache */ })();
  _cityZoningPromise.catch(() => { _cityZoningPromise = null; });
  return _cityZoningPromise;
}
```

### 10.14 Dimension labels missing on shared/short edges

**Symptom:** Toggling Show Dimensions in dense residential blocks: some lots show their 120 ft depth but skip their 40-50 ft frontage, even though the polygon clearly has labellable front edges.

**Root causes:** two compounding issues —

1. Adjacent survey lots share their side edges, so each shared edge gets emitted twice (once per lot iterating its outer ring). MapLibre's collision detection then drops one of the duplicate stacked labels arbitrarily.
2. With `symbol-placement: 'line-center'`, MapLibre skips placing a label when it judges the line shorter than the rendered text. A 40 ft edge at zoom 18 measures ~25 px on screen; "40 ft" in 10 px Open Sans Semibold is ~30 px wide. So the label gets dropped silently.

**Fix:** dedupe edges with a canonical key + force-show:

```js
const seenEdges = new Set();
// ...
const key = canonicalEdgeKey(a, b);  // sort+round endpoints
if (seenEdges.has(key)) continue;
seenEdges.add(key);
// emit LineString feature
```

```js
// in the symbol layer paint config:
'text-allow-overlap': true,
'text-ignore-placement': true,
```

### 10.15 Static map PNG capture returns blank canvas

**Symptom:** `canvas.toDataURL()` returns `data:image/png;base64,iVBORw0...AAAA` — header valid but pixel data is all-transparent.

**Root cause:** WebGL clears the framebuffer between frames by default. By the time `toDataURL()` runs, the rendered pixels are gone.

**Fix:** opt in to a preserved framebuffer at map construction time:

```js
const map = new maplibregl.Map({
  // ...
  canvasContextAttributes: { preserveDrawingBuffer: true }, // MapLibre 5; ignored at the top level
});
```

Small perf cost on continuous interaction; fine at the scale of an appraisal-research tool. Also wait for `map.on('idle', ...)` before reading pixels to ensure no half-loaded tiles are caught mid-frame.

---

## 11. SoQL quick reference

| Operation | SoQL syntax |
|---|---|
| Partial text match (case-sensitive) | `column like '%value%'` |
| Partial text match (case-insensitive) | `upper(column) like '%VALUE%'` |
| Exact match | `column = 'value'` |
| Multiple AND conditions | `clause1 AND clause2` |
| Multiple OR conditions | `clause1 OR clause2` |
| Spatial containment | `within_box(geom_col, nwLat, nwLon, seLat, seLon)` |
| Spatial intersection (where supported) | `intersects(geom_col, 'POINT(lon lat)')` |
| Select specific columns | `$select=col1,col2,col3` |
| Order by column | `$order=col_name` (use with paging so page boundaries are stable) |
| Page size / row limit | `$limit=5000` (request page size; exact allowed values vary by portal and endpoint) |
| Pagination offset | `$offset=5000` (fetch the next page after the first 5,000 rows) |
| **Multi-value exact match** | `column IN ('val1','val2','val3')` |
| GeoJSON output | Replace `.json` with `.geojson` in the resource URL |
| Escape a single quote | Double it: `O''Brien` |

`within_box` argument order: **NW corner first** (max lat, min lon), then **SE corner** (min lat, max lon).

Socrata also supports `intersects(geom, wkt)` for true geometry intersection — useful as a fallback when the bbox-pad approach doesn't fit a particular query. The Winnipeg datasets accept it; not all Socrata instances do, so test before relying on it.

---

## 11a. Multi-roll lookup pattern

A common appraisal-research workflow is *"highlight these specific N parcels on the map"* — paste a comma-separated roll-number list from a spreadsheet and have the tool exact-match each, populate the table, and zoom the map. The Winnipeg implementation overloads the existing single Roll # input field rather than adding a separate textarea: behaviour is automatic based on whether the input contains separators.

### Detection logic

```js
function rollClause(roll) {
  if (!roll) return null;
  // Split on comma, semicolon, whitespace, newline, tab — covers Excel-cell
  // pastes (tab-delimited), CSV cell pastes (commas), and hand-typed lists.
  const tokens = String(roll).split(/[\s,;]+/).map(s => s.trim()).filter(Boolean);
  if (tokens.length <= 1) {
    // Single value — preserve the historical partial-LIKE behaviour
    return likeClause('roll_number', roll);
  }
  // Multi-value — exact match each, with the input normalised
  const normalised = tokens.map(normalizeRoll).filter(Boolean);
  if (normalised.length === 0) return null;
  const capped = normalised.slice(0, 500);  // URL/clause-length safety
  const inList = capped.map(r => `'${escapeSoql(r)}'`).join(',');
  return `roll_number IN (${inList})`;
}
```

### Input normalisation

Pasted lists from a spreadsheet often have inconsistent formatting — leading-zero stripped numbers, embedded dashes, padding spaces. The normalizer absorbs all of that:

```js
function normalizeRoll(token) {
  const digits = String(token).replace(/[^0-9]/g, '');
  if (!digits) return null;
  return digits.length >= 11 ? digits : digits.padStart(11, '0');
}
```

So `"1000001000"` and `"01-000-001-000"` both normalise to `01000001000`. The `>= 11` branch leaves longer-than-canonical values alone in case the new jurisdiction uses 12-digit rolls or composite keys.

### Why `IN (…)` not multiple `OR`-joined `=`s

```sql
roll_number IN ('A','B','C')          -- good: one parsed clause
roll_number = 'A' OR roll_number = 'B' OR roll_number = 'C'   -- works but wordy
```

Both produce the same result set, but `IN` is shorter (fewer chars in the URL) and more readable in a debugger / network tab. For 500 rolls the difference is roughly 2× URL size.

### Cap on list length

Socrata accepts arbitrarily long `IN` clauses up to the URL-length limit (typically ~8 KB for a GET). 500 rolls × ~15 chars each + quoting ≈ 7.5 KB — comfortably under. Beyond that you'd need to batch into multiple queries with `Promise.all` and merge by roll number, the same pattern `fetchPerFeatureBboxUnion` uses for spatial OR'd batches. Typical appraisal use is < 10 rolls, so the single-query path covers nearly every real session.

### Adapting to a new jurisdiction

Three things need updating:

1. **The column name**. Replace `roll_number` with whatever the new dataset's unique-identifier column is (`assessment_roll`, `parcel_id`, `pin`, etc.). Same column on both branches of the rollClause if-else.
2. **The normaliser**. If the new jurisdiction's IDs aren't fixed-width digit strings, simplify to `String(token).trim()` and skip the `padStart`. If they have a different canonical length (e.g. 14 digits in Manitoba), bump the `11` to `14`.
3. **The placeholder text** on the input — make it clear that paste-list input is supported (e.g. `"Roll # (contains, or comma-separated list)"`).

The detection logic itself (split-on-separators, single = LIKE, many = IN) is generic and translates verbatim. The same pattern works for any column where users want both fuzzy single-value search and exact multi-value lookup — e.g. a property-ID column, a permit-number column, or a parcel-PIN column.

### Other filters compose normally

When the multi-roll list is filled alongside other filters (e.g. roll list + zoning text), they AND together at the SoQL level — no special-casing needed. So pasting 5 rolls AND typing "R1" in zoning returns only those 5 rolls that also have R1 zoning. Useful for narrowing a hand-curated comp set.

---

## 12. Non-Socrata portals

If the new jurisdiction does not use Socrata, the architecture stays the same but `soda.js` needs to be rewritten for the new API.

### ArcGIS Open Data / ArcGIS REST

Many provincial and federal portals use Esri's ArcGIS REST API. The equivalent of `within_box` is a spatial query:

```
/query?geometry={"xmin":-97.19,"ymin":49.88,"xmax":-97.18,"ymax":49.89,"spatialReference":{"wkid":4326}}
      &geometryType=esriGeometryEnvelope
      &spatialRel=esriSpatialRelIntersects
      &outFields=*
      &f=geojson
```

Key differences from Socrata:

- `esriSpatialRelIntersects` tests intersection, not containment — **no padding needed** ([Bug 10.2](#102-within_box-uses-containment-not-intersection) doesn't apply).
- Attribute queries use SQL-ish syntax: `where=UPPER(LOT) LIKE '%50%'`
- CORS varies; some ArcGIS services need a proxy.
- Pagination uses `resultOffset` + `resultRecordCount` instead of `$offset` + `$limit`.

### CKAN (e.g. Manitoba Open Data)

CKAN is a data catalogue, not a query engine. Datasets are usually downloadable files (GeoJSON, CSV, Shapefile). If the data is only available as a file download, the live-query approach doesn't work — you'd need to:

- Pre-process and host the data yourself (PMTiles is a good static-hostable option for vector tiles), **or**
- Run spatial queries against your own PostGIS instance via a serverless function.

For Manitoba specifically, check whether each dataset offers a Datastore API endpoint (gives SQL-ish querying via CKAN's Datastore extension) — if so, the architecture can stay live-query.

---

## 13. Local dev workflow

```bash
cd web
npm install
npm run dev    # http://localhost:5173 — queries live data on every search
```

Vite's hot-module reload means CSS and JS changes appear instantly. The map requires internet to load basemap tiles.

To inspect SODA responses directly in the browser:

```
https://data.example.ca/resource/DATASET-ID.geojson
  ?$where=upper(lot) like '%50%' AND upper(block) like '%RL%'
  &$limit=5
```

To see all fields on a dataset:

```
https://data.example.ca/resource/DATASET-ID.json?$limit=1
```

To read dataset metadata (find geometry column names, data types):

```
https://data.example.ca/api/views/DATASET-ID.json
```

To test a `within_box` query:

```
https://data.example.ca/resource/DATASET-ID.json
  ?$where=within_box(geometry,49.900,-97.150,49.895,-97.145)
  &$limit=10
```

The deployed app exposes `window._map` for runtime inspection — handy for confirming layer state, source contents, and zoom level when troubleshooting on the live site.
