# Winnipeg Parcel Search

Status: Active | Next: on a real job, look at History on the parcel card and the assessment history in the Preliminary Report (roll year, valuation date, value by class, and what the City's record changed between snapshots, 2027-01-01); after the quick-click roll fix deploys, type a roll, click Search at once and check only that parcel comes back (2026-12-30); with a click popup open, click straight to another feature and check the popup moves there (2026-12-24, deployed), and that one click opens one popup: point or line first, then parcel, then background area (2026-12-24, deployed); on a real job, press Copy for Word on the Preliminary Report, paste into the report and check it reads well (2026-12-24, deployed); on a real job, print the Preliminary Report once and look at the pages; on a real job, open the Preliminary Report and read its new Site checks table, and try Planning > OurWinnipeg Areas (2026-12-23); on a real job, try the new layers: Reference > Traffic > Change over time (is the 20% cut-off right?), Planning > Downtown Boundary (which zoning by-law applies), Planning > New development > Development Permits (changes of use, multi-family, non-residential) and Reference > Historical Resources (solid = protected, hollow = commemorative) (2026-12-23); on the map, open Measure with All Assessment Parcels or All Survey Parcels on and check points snap to lot corners and lines for Distance and Area (2026-12-23); try Compare Aerial Years (2 to 9 years side by side) and Swipe Two Years (one draggable divider) on a real job (sidebar, under Addenda Pack; Copy image into Word confirmed 2026-12-22); on Sales Analysis, type one price in "or Around" under Sale date (moved out of Additional Filters 2026-12-22), pick ±5% and Search, and check no whole-archive warning appears and the sales look right (same as Manitoba, 2026-12-22); build an Addenda Pack on a real job and check the new transit map and the reworded walkshed legend (8th map: routes numbered along the lines, stops, walkshed shading, no route legend; about 1.6 km across, 2026-12-21, deployed); reconnect the SABRE folder on Sales to load the 2018-2019 regular exports (folder renamed to date-range names like 20180101-20180131.csv, 2026-12-21); then on Sales, check 330 Numeracy (instrument 5736684) now shows 9,021 land sf, not 5,772, and its $/Lot SF drops to match (a roll's different land figures on one sale are now summed: 6 subdivision-lot sales, 2026-12-18); open Sales history on a multi-parcel sale (e.g. roll 09010478010, instrument 5379701, 53 Jette) and check Roll lists every parcel with the looked-up one in bold, and Land sf / Bldg sf are totals over the deal ("(1 of 3)" when only some parcels carry the figure; 2026-12-18); reconnect the SABRE folder (restamped 2026-12-18) and open Sales history on 749 Henry Ave (roll 13096117300): its pre-2020 N1-only sales should show the address and land sf, and the Instrument column a dash instead of N1-2791; check the new Sworn column shows red where it differs from Price, and that the table has no horizontal scroll bar; open Sales history and check each Roll is a link that opens that roll on the City assessment site (2026-12-18); check the shorter buttons (30px, as in the Manitoba app) read well across the sidebar, and that nothing needs Save job / Open job (hidden 2026-12-17, code kept); after a few weeks of visits, read the traffic in Vercel Web Analytics (turned on 2026-12-17, script tag in web/index.html) to size an Amplify Montreal move; on Sales, use the new Area row (◯ Radius, ▭ Rectangle, ⬠ Polygon) to draw an area, press Search and check the count line reads "(area filter)" with only the sales inside; the Sales history box now reads "roll # or address" with a 🔍 Search button (2026-12-17, deployed); click a parcel in the Kept parcels tray and check the map moves to it, outlines it in solid dark magenta and opens a popup with its address, roll and (with a ◎ subject tagged) its distance from the subject (named by address), which a map click closes (2026-12-15, deployed); tag a kept parcel as the subject with ◎ and check the distances (tray and the new Property Search Dist (km) column after Show all), the red subject on the map and the Sales Analysis subject roll following it (2026-12-14, deployed); keep two parcels, press Clear and check the new "Clear what?" choice (search only, or search and kept parcels; 2026-12-14, deployed); the site now lives at https://wpg.jksmaps.com (R2 bucket at wpgmaps.jksmaps.com; the vercel.app address still works, 2026-12-12); open Sales history on a property with an N1 match and check the new N1 ID column: each ID opens that record in Report Writer in a new tab (2026-12-11, deployed); download an Addenda Pack and a Capture Map on a multi-roll job and check the file names (up to two rolls, then et-al: wpg-<roll>_<roll>-et-al-addenda-<date>.zip, wpg-<roll>_<roll>-et-al-map-<date>.png, 2026-12-10); try Kept parcels on a real job (also Keep from a sale popup in Sales Analysis: the tray now sits above Map Layers, outside the tabs, and Show all switches to Property Search, 2026-12-08; 📌 Keep beside Search or in a map popup, magenta only on kept parcels outside the current search, Show all maps the set in the regular shading; this visit only, 2026-12-08); search a sold commercial roll in Property Search and check Living Area fills from the SABRE archive (marked †, tooltip gives the sale date; 2026-12-08); build an Addenda Pack and check the new Save as JPG (under 1 MB, default) / PNG choice in the review window (2026-12-07); try Planning > CentrePort (Winnipeg part in teal plus the Rosser Inland Port SPA in violet, 2026-12-07) on a real job; glance at the reordered Tools menu (Housing/Data Portal, Winnipeg Permits, Postal Code Lookup, Route Optimizer, 2026-12-04); check the Addenda Pack neighbourhood map (whole cluster in the wide frame, greyed outside it, pins when the subject is too small to see) and the thicker red zoning perimeter on a real job; try the street-type typeahead (Victoria Avenue vs Crescent: one row per type, typed "Ave" narrows the search), the compact 30px search boxes and the one-line Hover / Number / Pins row (Hover off by default) and the New development section (one Within dropdown for New Plans, New Condos and Redevelopment Permits) and the permits' new Focus (all / residential / commercial + multi / commercial only) and Area (cluster + 1 km / 1 km / 2 km / cluster) dropdowns on a commercial and a mature-area job on a real job; check the 2026-12-03 design fixes on a real job (Sales tab scoping, one status banner, zoom, the new Tools and Data top-bar menus) and the relabelled cluster map in an Addenda Pack; try Property Search with Historical on (as-of answers), the second-pass Manitoba ports and the New Condos layer on a real job | Blocked: none | Updated: 2027-01-01

A free, client-only parcel-research tool for City of Winnipeg properties, built
for commercial-appraisal workflows.

**Live:** https://wpg.jksmaps.com/

Search parcels by legal description (Lot / Block / Plan) or by roll number,
civic address, zoning, and dwelling-unit count; see survey lots and assessment
parcels together on a MapLibre map (street, satellite, or City aerial basemaps, nine years from 2005 to 2026); toggle ~25 overlays (citywide
zoning, traffic volumes (the City's Traffic Flow Maps for 2008-2024 (nine years), newest by
default, with each street's history in the popup; or the live count studies; see
tools/traffic-flow), transit, OurWinnipeg policy areas, the Downtown Boundary, contaminated
sites, heritage buildings (Historical Resources), neighbourhoods, parcel dimensions, MLS areas, rezoning by-laws and
notices, and a New development section: newly registered survey plans, new condos, and
redevelopment permits (City Open Data new-construction and demolition permits, filterable to
demolitions or new construction, with a teardown-rebuild flag and a summary card for the
subject's neighbourhood cluster and a 1 km ring), and development permits, all cut by one shared Within 1/2/3/5/10
years / All dropdown); browse **historical as-of-date
parcels** with inferred lineage and size-change highlighting, where Property
Search answers for the as-of date (rolls since retired are found, rolls created
since are left out, rows show the snapshot's record); analyse
comparable sales from SABRE exports (drop a file, paste a block, or connect a
folder as a local sales database); build a parcel set one address search at
a time with **Kept parcels** and map it together; export results to CSV.

There is no server, database, or login. The browser queries the
[City of Winnipeg Open Data](https://data.winnipeg.ca) Socrata API live on
every search; heavier citywide overlays are cached in IndexedDB. Historical
snapshots stream as one whole-city PMTiles archive per date from R2 (built
by `r/build_historical_tiles.R` from the companion
[wpg-parcel-history](https://github.com/jayschellenberg/wpg-parcel-history)
data repo, which still serves the lineage and as-of zoning files via CDN).
Tiles cannot be searched, so the same script writes a search lookup per
snapshot beside its archive (`wpg-hist-<date>-search.json.gz`: roll, address
and a point for every assessment parcel; `web/src/lib/historicalSearch.js`);
`Rscript r/build_historical_tiles.R --search-only --publish` rebuilds and
uploads the lookups alone.

**Property Search with Historical on** (`web/src/lib/asOfSearch.js`, since
2026-12-02; it replaced the separate Find as of that date box). A roll or
address search is answered for the "As of" date:

- Rolls today's roll returns that the snapshot lacks are left out, and the
  count line says how many and which ("created after <date>").
- Rolls and addresses only the snapshot has are added as rows marked "roll
  since retired", with the rolls inferred to have taken the land in the hover.
- Every row shows the snapshot's address, zoning, lot size, assessed value,
  property use and outline, read from the neighbourhood parcel shards in
  wpg-parcel-history. The Roll Number cell carries an "(as of <date>)" tag
  whose hover lists today's values where they differ; lot / block / plan and
  description cells are marked "(today)". The CSV gains a **Record As Of**
  column; when any row carries one, the file's header says which columns
  are the snapshot's and the file name gets `asof-<date>`.
- Turning Historical on or off, or changing the date, re-runs the search in
  the grid.
- On the map the as-of lot lines and labels (address + roll) stand in for
  today's, and hovering any as-of parcel shows its record.

Limits: the 2025-03-14 snapshot has survey parcels only, so searches there show
today's records and say so. Legal (lot / block / plan) searches are always
today's. A result spread over more than 12 neighbourhoods keeps today's records
(with a note) instead of loading that many shards. Successor rolls are inferred
lineage, not a City record. The roll link always opens today's assessment.

## Quickstart

```bash
cd web
npm ci
npm run dev      # http://localhost:5173 — live data on every search
npm test         # plain-Node unit tests (no framework)
npm run build    # production bundle in web/dist
```

Deploys are automatic: every push to `main` rebuilds on Vercel
([vercel.json](vercel.json)); CI runs the test suite + a build on every push.

## Repository layout

| Path | Contents |
|---|---|
| `web/src/` | The app — `main.js` (UI wiring), `soda.js` (all SODA queries/joins), `map.js` (MapLibre layers), `lib/` (reusable modules) |
| `web/test/` | Unit tests, run by `npm test` |
| `web/scripts/` | Builders for the committed static overlays (transit GTFS, neighbourhoods, legacy Property Map layers, infill areas, new survey plans) |
| `web/public/` | Static GeoJSON overlays. `parcels.pmtiles` (citywide parcel polygons z8–z18, address labels, and derived dwelling-unit totals; ~100 MB) is not in git — deploys fetch it from the `parcels-pmtiles` GitHub release (see vercel.json); keep a local copy for dev. Rebuilt and republished automatically every month (see [Data freshness](#data-freshness)). |
| `r/` | Offline R/PowerShell pipeline: scheduled Open Data downloads, provenance-stamped snapshot archive, historical shard + lineage builders, citywide-parcels, per-snapshot historical, and aerial-ortho PMTiles builds (see [City aerial photos](#city-aerial-photos)), the DMIS zoning-amendment scrape |
| `tools/` | Standalone command-line tools, outside the web build. `address_aliases.py` — civic-address aliases for a property, Winnipeg or Manitoba (see [Address aliases](#address-aliases)). Python stdlib only, no dependencies. |
| `extras/` | Early experiments kept for reference |

## Phone layout

Below 768px the page is map-first. `lib/phoneMode.js` sets `body.phone` from
a `matchMedia` query and everything narrow-screen hangs off that one class:

- **The top bar is fixed and compact.** The nav (Manitoba portal, Data Status,
  Data sources) folds behind a menu button; Hide / Expand map and the draw
  tools are hidden, because the phone map is always full-screen.
- **The map fills the viewport** under the bar. The in-map address search
  narrows to leave room for the MapLibre controls, and legends are lifted
  above the sheet by its current height (hidden when the sheet is full).
- **The sidebar is a bottom sheet** with three snap states: *peek* (handle
  and tab strip only), *half* (the search form, the default) and *full*.
  Tap the grab bar to cycle, or drag the bar or the tab strip
  (`lib/sheetDrag.js`, which works in transform space so a 100-row table
  inside the sheet never re-lays-out per pointer move).
- **Results move into the sheet.** `#results-wrap` is relocated, not
  duplicated, so every handle `main.js` captured at boot stays live; it goes
  back to its exact workspace position when the viewport widens. A fresh
  result set lifts a peeked sheet to half (`ensureSheetVisible` in
  `renderTable`, keyed on a new row array so a sort or numbering toggle
  does not).

The CSS is keyed on `body.phone` rather than a bare media query so the JS
that moves the results and resizes the map and the CSS that lays them out
cannot disagree about which mode is on. `test/phoneShell.test.js` reads all
five pieces (markup, the two modules, the `main.js` call, the CSS) and
asserts they name the same ids, classes and breakpoint, with comments
stripped, so no piece can ship unwired. The two modules are shared verbatim
with the Manitoba app; the same test diffs them against that checkout when
it is present.

Two Winnipeg-only phone rules sit at the end of `style.css`: the From # /
To # fields share the row (their 80px desktop slots clipped "From #" at the
16px phone font), and the results header and its pinned first column stack
beneath the tab strip instead of painting over it as the table scrolls under.

## Traffic: Change over time

Added 2026-12-23. Reference → **Traffic**, Source → **Change over time**
colours each segment of the 2024 flow map as a clear increase (blue), clear
decline (orange), stable (grey) or not enough counts (pale). URL: `ts=change`.
Rules in `lib/trafficChange.js`, tested in `test/trafficChange.test.js`.

Slow to call a change on purpose: Jason asked for stable rather than a
definite increase or decline when changes are small. The figures are noisy
(from the 2022 to the 2023 map half the streets moved more than 11%), and he
also asked that no trend rest on one very high or very low count. So the view
compares each period's middle value (median), 2008/2009/2012/2015 against
2022/2023/2024, and calls a change only when all of these hold:

- the middle values differ by 20% or more (`MIN_PCT`);
- and by 1,500 vehicles a day or more (`MIN_VEHICLES`);
- and both still hold with any one count left out;
- and, where the early period is a single count, a different 2018 or 2019
  count is within 20% of it.

A figure the City reprinted on the next map counts once. Only figures printed
on the City maps count. Result: 12 up, 25 down, 333 stable, 43 not enough
counts. Tested by halving, then raising by 60%, each count on each street in
turn: a stable street became a false trend 5% of the time and no trend
reversed; the first version, which compared averages (46 up, 62 down), did so
21% of the time. The session chose the numbers; they are constants to change.

## OurWinnipeg policy areas layer

Added 2026-12-23. Planning → **OurWinnipeg Areas** colours the seven policy
areas from the City's open data: Downtown, Mature, Recent and New Communities,
Employment Lands, Airport Area, Rural and Agricultural. City policy, not
zoning. About 1% of the city is in none of them. URL: `ow=1`. Names, colours
and text are in `lib/ourWpgAreas.js`; the layer fails as a whole if any of the
City's sets does not load, so a missing area never looks like empty land.

## Parcel report

`report.html?roll=<roll>`, opened from the parcel summary card. Extended
2026-12-23 with a **Site checks** table near the top (OurWinnipeg area,
secondary plan, centres and corridors, infill guidelines, transit walkshed,
CentrePort, by-laws, notices, flood, waterway, heritage, contaminated sites,
development permits, traffic) and sections for flood, heritage, traffic and
development permits. Rules in `lib/siteChecks.js`, distances in
`lib/siteGeometry.js` (measured from the parcel edge), tested in
`test/siteChecks.test.js`.

- Each check reads Applies, Clear or Not checked. Data that did not load is
  Not checked, never Clear.
- **Secondary plan** is never Clear: the City's map data has only some plans.
- **1-in-200-year flood** is never Clear: Manitoba's layer reaches only a strip
  along the Assiniboine at the west edge of the city.
- **Traffic** lists counted streets within 50 m, busiest first. A newest count
  over 2.2 times apart from the street's other years (and by 4,000 vehicles)
  is marked "Check this count", is not the headline, and shows no trend.
  Example: Arlington St reads 7,700 on the 2024 map because its bridge closed
  in November 2023. King St by City Hall used to carry Main Street's count;
  the traffic files were corrected 2026-12-23 (tools/traffic-flow/README.md).
- `lib/reportData.js`, `lib/siteGeometry.js` and `report/report.css` are shared
  byte for byte with the Manitoba app.
- **Copy for Word** (2026-12-24, `report/copyWord.js`, shared): the toolbar button copies the
  whole report; Copy beside a heading copies that section, or the map. Pasted headings are
  bold text, not heading styles, so a table of contents is not touched. Rows that are only an
  "Open" link are left out. Checked in desktop Word, pictures included.
- **Printing** (2026-12-23): sections run on across pages, but rows, charts and
  the census table are not split; each page's footer has the property, the date
  and the page number. The map is not saved as a picture until it has drawn (a
  tab that is not in front draws nothing). A source that does not answer in 20
  seconds reads Not checked (`settle`), and a report printed before it has
  finished loading says "This copy is incomplete."

## Downtown Boundary layer

Added 2026-12-23. Planning → **Downtown Boundary** draws the CentrePlan 2050
plan area (By-law 72/2024; Open Data `c26m-yeye`, one polygon). Checked that
day against the zoning polygons (`dxrp-w6re`) on a ~60 m grid: the four
downtown sectors (M, C, D, R) all fall inside it and no other district does,
so it marks where the Downtown Zoning By-law 100/2004 applies instead of
200/2006. Its outline is drawn above the zoning edges. URL: `db`.

**Real-time traffic feed (`bh78-7qpb`) looked at and not added** (2026-12-23):
20 stations, starting 2026-05-21, marked by the City as not reviewed for
validity. Too short for a trend. The Traffic layer's flow maps (2008 to
2024) are the long-run source: 332 of the 413 segments on the 2024 map have
printed figures from 2008 or 2009 through 2024. Worth another look once the
feed has two or more full years.

## Development Permits and Historical Resources layers

Added 2026-12-23. Both read City Open Data live, cached a week in the browser.

**Development Permits** (Planning → New development; `w842-cdeb`, issued since
2022-11-14; `lib/developmentPermits.js`). Approval of a use or siting under
the zoning by-law, normally ahead of the building permit. Signs, home
occupations and accessory structures are left out. Kinds: change of use,
multi-family (by sub-type, or 3+ units created), non-residential, house /
duplex, and "type not given" where the City has no subcategory. The City
groups new buildings and additions together, so the layer does too. **Show**
narrows the kinds; the section's **Within** sets the period. A project can
also be in Redevelopment Permits: never add the two counts. URL: `dv`, `dw`.

**Historical Resources** (Reference → Housing and buildings; `ptpx-kgiu`;
`lib/historicalResources.js`). Solid dot = List of Historical Resources:
protected from demolition, heritage permit needed to alter protected
elements (per https://winnipeg.ca/node/36878, read 2026-12-23). Hollow dot =
Commemorative List, for which the City states no restriction. The popup gives
grade, listing date, protected elements and the City's PDF reports. Not in
the data: the Nominated List, heritage conservation districts, provincial and
federal designations, so no dot does not prove no protection. 17 records
have no City location and are not drawn. URL: `hr`, `hs`.

Dots at the same point open as one popup listing every record there.

## Public Notices & Rezonings layer

Planning → **Public Notices & Rezonings** draws one point per rezoning item,
coloured by type, with a **Show** dropdown (Both / Notices only / Rezonings
only) and a **Within** dropdown (1 / 2 / 3 / 5 / 10 years or
all; default 5, counted back from today). Click a point for the by-law or
notice and its DMIS link; clusters below zoom 13 zoom in on click.

- **Adopted by-laws** come from `web/public/zoning-amendments.json` (the DMIS
  scrape, `r/build_zoning_amendments.R`; 1997 on). A by-law becomes one
  point at the mean of its parcels' Assessment Parcels centroids, fetched by
  roll and cached 30 days per index build. Text and area amendments, and
  by-laws not placed on a parcel, are not drawn. Corner-placed ones say so.
- **Notices** are live Public Notices (`gnxp-9hpt`) of type REZONING,
  SUBDIVISION AND REZONING and ZONING AGREEMENT AMENDMENT (2025 on), at the
  City's own location, cached a day. Variances, conditional uses and appeals
  are left out on purpose.

The cut uses the by-law's passed date (else effective date, else the year
in its number) and the notice's filing date. Separate from the Zoning
Changes pill, which highlights parcels and fills the Rezoned column. URL
params: `nz=1` (on), `py=<years>`, `ps=notice|bylaw` (Show; both is the default),
`pa` / `pb` (Parcels min / max). **Parcels** min / max filters adopted by-laws by
the number of assessment parcels they were placed on; notices are always shown,
because the City ties each notice to one roll even when it covers a whole
subdivision phase. Code: `web/src/lib/publicNoticesLayer.js`.

## New Plans layer

Planning → **New Plans** shows survey plans registered since 14 March 2025,
the oldest archived survey snapshot: completed subdivisions, which no City
source dates directly (DMIS lists a subdivision only when it carries a
rezoning by-law; Survey Parcels `sjjm-nj47` has lot / block / plan but no
date).

`web/scripts/build-new-plans.mjs` (`npm run refresh:new-plans`) diffs plan
numbers: the archived survey snapshots in wpg-parcel-history (read from
raw.githubusercontent.com at the commit `HISTORICAL_CDN` pins; jsDelivr
refuses uncached files from that repo, which is over its 50 MB limit)
against today's Survey Parcels. A plan absent from the baseline is new, and
is dated to the window it first appeared in: between two snapshots, or
between the last build and today. The output `web/public/new-plans.geojson`
keeps each plan's window across rebuilds, so the quarterly
`r/refresh_assets.ps1` run (non-fatal there) dates later plans to about a
quarter.

On the map: lot outlines from zoom 13, a dot per plan below that, coloured
by window (darker = newer). Grey plans are numbered below the baseline's
highest plan: registered earlier and added to the City data late, not new
registrations. A new plan can also be a consolidation or re-survey; the data
does not say which. **Lots** min / max inputs under the button cut the layer
by lot count (blank = no limit; 2 to 2 = lot splits). **Within** (1 / 2 / 3 / 5 /
10 years / all; default all) keeps plans whose window ends after the cutoff;
a window that straddles the cutoff is kept whole and the legend says so.
Until narrower windows accumulate, short cutoffs keep most plans. URL params
`np=1`, `nl=<min>`, `nx=<max>`, `ny=<years>`. Code: `web/src/lib/newPlans.js`.

## Ported from the Manitoba app (December 2026)

Features the Manitoba Parcel Search had and this app lacked, brought across
on 2026-12-02 so the two stay in step. Each keeps its Manitoba behaviour
except where the City's data differs, noted below.

- **Refine filters** (Sales tab, Additional filters): `$/Lot SF` range
  (Manitoba's `$/Acre`, in the city's unit), Parcels per sale
  (Single / Multi), Condo (Only / Exclude, read from the assessor's `CN`
  use codes across the whole sale) and Max Sale/Asmt (a percentage here;
  a sale with no assessment stays). Each is named in the Additional filters
  badge and on the count line, and saved with the search criteria.
  Manitoba's building-value threshold is not ported: the City publishes no
  land / building split, and Vacant / Improved already reads the use code.
  Unlike Manitoba, the Sale/Asmt cap applies to every sale, not only
  vacant ones. `lib/salesFilters.js` (tested).
- **Outlier highlight**: a sale whose `$/Lot SF` is more than two standard
  deviations from the mean of the sales shown gets an orange row. Each
  sale counts once, however many parcels it has.
- **Flood overlays** (Map layers, Flood): Designated Flood Areas, the
  Special Management Area, the 1-in-200 extent, historical flood extents
  and the City's waterway corridors, with a legend and a click popup. The
  files in `web/public/data/flood/` are copies of the Manitoba app's, which
  builds them from the MBFloodMapping project; re-copy them when that
  rebuilds. `.gitignore` ignores `*.geojson`, with an exception for this
  folder: without it the files stay off GitHub, CI fails and the live
  overlays 404 (both happened on 2026-12-02). Screening layers, not a flood determination. `lib/flood.js`
  (the Manitoba file, unchanged) and `lib/floodOverlay.js` (tested).
- **Unit Labels**: Esri Canada unit numbers and building footprints
  (`lib/unitLabels.js`, the Manitoba file). The CSP in `vercel.json` allows
  `tiles.arcgis.com` for it.
- **Aerial Pack**: one close-up aerial per parcel, or per sale on the
  Sales tab (all the sale's parcels on one image), up to 60 at a time. Built
  by the Parcel Pack's machinery, so it uses the newest City aerial and the
  same review pop-up.
- **Compare Aerial Years** (2026-12-22, this app only): the same site in 2
  to 9 of the City's aerial years, oldest first, in panels that pan and zoom
  together. Copy / PNG / JPG give one image 1950 px wide with years, scale
  bar, north arrow and credit. The site is the Addenda Pack's subject, else
  the map view. A panel shows only its own year's photo: ground outside it is
  grey, never Esri's present-day imagery under an old year's label.
  `aerialCompareDialog.js`, `lib/aerialCompare.js` (tested).
- **Swipe Two Years** (2026-12-22, this app only), beside it: two aerial
  years over each other with a divider to drag (or the arrow keys). Picking
  the year already on the other side swaps them. The image is saved with the
  divider where it stands. `aerialSwipeDialog.js`; the maps and image drawing
  both views use are in `aerialPanel.js`.
- **Tiles outside the aerials** (2026-12-22): `lib/missingTiles.js` answers
  them with a clear picture. Without it MapLibre never finishes loading at
  the city limits, and every capture there waits out its timeout.
- **History strip** on the parcel card: the roll's total assessed value at
  each parcel-history snapshot and today, as bars, with the change, then what
  the City's record changed between snapshots (class and status, year built,
  living area, dwelling units, building type; 2027-01-01). The City publishes
  no land and building split, so the bars are not split as Manitoba's are.
  The Preliminary Report adds roll year, valuation date and value by class.
  `lib/snapshotValues.js`, `lib/snapshotHistory.js`; the fields come from
  `details/<date>/` in wpg-parcel-history (`r/build_snapshot_details.R`).
- **CSV extras**: provenance lines at the top of every export (what, when,
  which datasets, which build); Key fields / Full details for sales exports
  (Full details stays the default); Export Selected and Copy Source Note
  on the parcel card. `lib/csvExtras.js` (tested).
- **Half-step zoom buttons** and **Ctrl+K** (jump to the search field).

Looked at and not ported: the draggable map / table divider (switched off
in Manitoba itself) and "Jump to parcel in list" (clicking a parcel here
already scrolls the table to its row).

### Second pass (branch `mb-sync-charts-comps`, 2026-12-02)

- **Comp workflow in the Sales grid.** A ★ column: click to make a sale the
  next numbered comp, right-click or Alt-click for Land Set 1 / 2 or to
  remove it. Unticking a sale asks for a reason (suggestions or free text).
  An unmatched-sales drawer under the count line lists every CSV sale that
  did not reach the grid, with the reason, and downloads them as a CSV.
  Differences: a tag is keyed on the sale's instrument number (Manitoba keys
  on rolls plus date), and the star is the comp tag only; Winnipeg has no
  parcel favourites, so there is no separate star store, "Number starred" or
  Route Starred. `lib/compTags.js` (tested).
- **Charts window extras.** An analysis bar: effective date, time adjustment
  (the fitted log trend, applied only when significant, or a stated rate),
  a percentile trim on the CMS page (trimmed sales drawn hollow) and Table
  view (every sale with its status and C / L1 / L2 tag buttons). A
  Comparables map tab on the CMS page with numbered comps beside an editable
  comp table (title, comments, value indicators, Copy table). Total price and
  Per lot chart tabs. Three panels under the charts: Comparables (reorder,
  remove, clear), Excluded records (reasons editable), and the Filter
  waterfall (every main-window filter in order, counted in sales, then the
  charts page's own options and the trim). The Work file button downloads a
  zip: `summary.html`, `cms.csv`, `comps.csv`, `excluded.csv`, the Land Set
  CSVs, and a PNG per chart and map ticked. Rates are $/Lot SF and $/Bldg SF.
  Differences: the work file offers only the maps on screen (pick another map
  tab to include its maps), where Manitoba renders every map tab off screen;
  and the existing $/Acre size-curve chart stays as it was.
  `lib/salesCharts.js`, `lib/salesWaterfall.js`, `lib/workFile.js` (tested).
- **Charts Water tab and Water map.** Flag-based, from the assessors' own
  `property_influences`: Waterfront (any parcel in the sale is ADJACENT),
  Near water (INFLUENCE only), No water (checked, none). Box plots by group
  and by water body, rate by size with a trend per group, a summary table,
  the size-controlled premium regression with its 95% range, and paired
  sales. Not ported: Manitoba's charts by water class, by distance to water
  and by flood status, since Winnipeg has two classes only, no distance and
  no flood stamp per parcel. A sale whose roll was fetched without the field
  is unknown and left out, never counted as no water. `lib/salesWater.js`
  (Manitoba's statistics with its tests).
- **Save job / Open job** (Sales tab, beside Save search) with a recent-jobs
  list. One `.json` file: the search criteria (the same YAML as Save search,
  which still works as before), the sort, the unticked rows, the comps and
  Land Sets, the exclusion reasons and the charts settings (the effective
  date is pinned when a job opens). Difference: the job never holds the
  sales. It records the sales file's name, row count and a fingerprint;
  the unticked rows come back when that file is loaded again, and the count
  line says how many matched and warns if the file is a different one. The
  keys still name sales (roll, instrument, date), so keep job files as
  privately as a CSV export. `lib/jobFile.js`, `lib/recentJobs.js` (tested).

**Stopped: New Multi-Family.** Checked against the City's data on
2026-12-02 and not built, because it cannot be done honestly:

- Manitoba finds new multi-family from 20 years of assessed building value.
  Winnipeg publishes no land / building split and no value history, and the
  wpg-parcel-history snapshots run only from 2023-11-13 to 2026-07-01, with
  the 2025 general reassessment inside that span, so a value jump separates
  construction from revaluation only after March 2025. The assessor's
  `year_built` would be a better signal, but rental apartments (RESAP, 1,902
  rolls), RESMB and CNCMP carry it on no roll at all, and rental apartments
  are what this layer is mostly for.

A New Multi-Family layer could come from the City's building-permit
records instead of the roll; not built.

**New Condos, built differently** (Planning → **New Condos**, 2026-12-02).
Manitoba's layer reads the value history; Winnipeg's uses the assessor's
`year_built`, which every condo unit roll carries. One dot per condominium
development whose units are dated 2016 or later: CNAPT (condo apartment)
and CNRES (condo residential: row-house and bare-land) unit rolls from
Assessment Parcels (`d4mq-wa44`), grouped by the condo corporation's shared
parcel (`gisid`), 3+ units. Grouping by parcel is exact: every unit of a
development sits on it, including row-house units that each have their own
civic address (an earlier note here said those could not be grouped; that
was wrong). It also splits two buildings that share one civic address.

Apartments are blue and row-house condos (townhouses) orange, by the City's
own use code, with a Type picker to show one or both; darker is newer and
size is the unit count. The popup gives the address (or the number range
when each unit has its own), type, year (and the span when units differ),
unit count and median unit size. Apartment sites whose units are numbered
1, 2, 3 rather than by floor may be stacked townhouses or small walk-ups;
they stay apartments, as the City codes them, and their popup says so.
The 2026-12-02 build: 4,759 unit rolls, 61 apartment developments (3,150
units, 14 with the numbering note) and 49 townhouse developments (1,599
units). Rental apartments are not included (no `year_built` on their
rolls). Built offline by `scripts/build-new-condos.mjs`
(`npm run refresh:new-condos`) into `public/new-condos.geojson`, rebuilt by
the quarterly asset refresh; not in the URL state. `lib/newCondos.js`
(tested).

## Measure tool

**Measure** (top right of the map) reads distance, or area with perimeter. Snapping and ellipsoid sizes came from the Manitoba app on 2026-12-23.

- **Snapping** (on by default, "Snap to parcel lines" turns it off): each point pulls to the nearest parcel corner within 12 px, else the nearest lot line within 10 px. A square marker shows a corner, a round one a line. It snaps only to assessment and survey outlines on screen, so turn on **All Assessment Parcels** or **All Survey Parcels** to reach every lot. Logic: `web/src/lib/parcelSnap.js`, the same file as Manitoba's; fix both.
- Double-click finishes; clicking the first point also closes an area. Dragging a point of a finished shape snaps too.
- Lengths and areas are on the WGS84 ellipsoid (`web/src/lib/measuredShape.js`). Before, Measure used a sphere and read areas about 0.34% small.
- Checked on one residential lot at zoom 18: corners within 3 mm of the City's polygon, 4,823 sf measured against 4,821 on the City's record.

## Address aliases

A parcel carries many civic addresses; the assessment roll records one. Roll
07560170500 is **1347 Border Street** to `d4mq-wa44` and to
winnipegassessment.com, but the same lot is also 1361 / 1377 / 1381 / 1385 /
1393 Border St and 1860–1872 Notre Dame Ave. Those aliases exist in open data
only as address points in `cam2-ii3u`, which carries no roll number, so the
two have to be joined spatially. The app does it in both directions:

- **Alias in, parcel out.** An address search cross-references `cam2-ii3u` and
  finds the parcel each matching point sits in, so searching 1393 Border St
  returns the 1347 Border Street roll.
- **Parcel in, aliases out.** Every result's Full Address is enriched with
  each civic address point inside its polygon, so a parcel found by roll or
  legal description still reads as the one recognised from an address search.

The **first** entry is the assessment record's own address and the only one
winnipegassessment.com can be searched by; hovering a multi-address cell says
so and lists the rest.

Addresses are shown in **Proper Case** — "1636 McCreary Road", not the
CAPITALS both datasets publish. Display only: every key, dedupe and lookup
still runs on the raw uppercase, so casing can never decide whether two
entries are the same address. `properCaseAddress` in
[`lib/addressFormat.js`](web/src/lib/addressFormat.js) keeps directionals
(`AVE E`), ordinals (`3rd`), unit and civic numbers, and the Mc streets
(McPhillips, McDermot) out of a blanket capitalize-each-word, and leaves any
word a source had already cased alone. The map's own parcel LABELS stay
uppercase — a MapLibre style expression has no case function.

[`tools/address_aliases.py`](tools/address_aliases.py) answers the same question
from the command line, for Winnipeg and (with `--mb`) for the rest of Manitoba —
see [tools/ADDRESS_ALIASES.md](tools/ADDRESS_ALIASES.md). It is a standalone
stdlib script, not part of the web build.

### The within_box trap

SoQL has two spatial predicates and they are not interchangeable:

    within_box(geom, box)    true when geom is entirely INSIDE box
    intersects(geom, wkt)    true when geom and wkt share any point

`within_box` cannot answer "what covers this feature". It answers "what is
small enough to fit near it", and it fails **silently and in proportion to the
target's size** — no error, just a short list of the neighbours that happened
to fit. Every spatial join in the app was built on it, and all four were wrong:

- **Address cross-reference.** A padded box around an address point matches
  only parcels smaller than the pad — precisely backwards. The box around the
  1393 Border St point returned 25 small McDermot Ave lots and not the 288,252
  sf warehouse parcel the point sits inside, so the search reported no parcels
  found. Now `intersects(geometry, POINT(...))`, which is exact.
- **Zoning overlap** (`fetchZoningOverlap`, cold-cache branch). A zoning
  district is far larger than the lot it governs, so the query returned the
  small neighbouring districts and dropped the governing one, leaving the
  area-weighted `Zoning %` / `Zoning 2` columns blank. Measured against the
  exact answer (`intersects` on each parcel's own polygon): **26 of 26** Border
  St parcels lost their district, as did 9 of 10 lots on Fieldstone Bay, while
  Osborne St lost none — mature-area districts are small enough to fit the box,
  which is why it went unnoticed. A citywide sample put it near a quarter of
  parcels. Now `intersects` against each parcel's padded bbox rectangle: five
  corners of WKT rather than a parcel outline's hundreds of vertices, giving a
  superset that `enrichAssessmentZoning` already narrows with an exact turf
  pass.
- **Survey → assessment** (`fetchAssessmentOverlap`), the legal-description
  flow. An assessment parcel routinely consolidates several survey lots, so it
  is bigger than the lot searched from. Searching Plan 2930 returned 220 rows
  of which **20 had no roll number, no address and no assessed value** — blank
  rows in the results table. It also disabled partial-lot detection, which asks
  this same question about every parcel a survey lot touches. Now 0 blank rows
  on the same search.
- **Assessment → survey** (`fetchSurveyOverlap`), back-filling Lot / Block /
  Plan. This direction looked safe because a survey lot is usually smaller than
  the assessment parcel over it — except for the River Lot and Outer Two Mile
  parcels the app explicitly supports, which are enormous and are exactly the
  ones carrying the legal description. Containment dropped a real survey parcel
  for 4 of 12 Border St rolls.
- **Viewport → current assessment** (`fetchCurrentAssessmentInBbox`), which
  feeds the historical overlay's gone/retired detection. A parcel larger than
  the box is not contained by it, comes back missing, and is painted grey as a
  roll that no longer exists. On a bbox drawn inside the Border St warehouse
  the old query returned **zero rows** where 19 parcels really overlap — every
  one of them a false "gone". The `complete` guard cannot catch this: nothing
  was truncated, the predicate simply excluded them. Its week-long cache key
  moved to `wpg_curasmt3_` so rows written by the old query aren't served past
  the fix.

The zoning one stayed invisible because the warm path was right.
`fetchZoningOverlap` prefers the citywide IndexedDB cache and filters it
in-process with a true bbox *overlap* test, so the columns filled in correctly
once the Zoning overlay had been toggled once — and only then. The same search
gave different answers on a first visit and a second.

`within_box` now appears exactly once in `soda.js`, in
`fetchAddressPointsForParcels`, where the target is an address POINT and
containment is the same question as intersection. The per-feature helpers share
one batching engine and differ only in the clause they build:
`fetchPerFeatureBboxIntersects` (size-blind overlap against a bbox rectangle)
and `fetchPerPointIntersects` (exact point-in-polygon). `sodaNetwork.test.js`
pins the predicate each join asks for, because a regression here reports no
error and no empty result — just quietly fewer rows.

## Importing a list of addresses

**Import list…** — on the Property Search sidebar, and again beside *Paste
data…* on Sales Analysis — takes a pasted block or a CSV/TSV of civic
addresses, resolves each to an assessment parcel, and maps the lot.
Roll numbers work in the same list, and the two can be mixed.

One modal serves both tabs, because the parsing and the lookup are the same
job; only what happens on confirm differs.

- **Property Search** loads the resolved rolls into the Roll # field and
  runs an ordinary search. The imported list is not a mode: the grid, the
  map layers, CSV export and **Entry order** numbering all behave exactly
  as they do for a roll list typed by hand, and Entry order numbers the
  parcels in the sequence the list was written.
- **Sales Analysis** treats the list as a comp *selection*. It narrows the
  sales already loaded to those parcels, pre-join, and does not supply sale
  data of its own — every price and date still comes from SABRE. A pill
  above the filters says how many parcels are selected; its × clears it.

Three things are load-bearing:

- **The address column is found, not declared.** There is no schema to
  alias onto, so every column is parsed and the one yielding the most
  recognizable addresses wins. That is also what handles the comma inside
  an address: tokenizing `330 Selkirk Ave, Winnipeg, MB` gives three cells,
  of which only the first parses, so the locality cells are dropped as the
  noise they are. A real CSV with the address in column 3 lands on column 3
  for the same reason. Extra columns are ignored.
- **Nothing is mapped before it is shown.** Resolution always stops at a
  review screen listing each row beside the address the City actually
  matched. An address list is the kind of input that is quietly wrong — a
  typo that drops a comp, a condo address that is really eight rolls, a
  street that resolved to a different one — and none of those announce
  themselves. A row matching several rolls says so; a row whose loose
  `like` matches span two street names is reported **ambiguous** rather
  than guessed at.
- **A missed address gets a second lookup, not a shrug.** Addresses the
  assessment roll does not carry are re-tried against the City's civic
  address dataset and resolved by containment, which is what finds 440
  Hargrave on the parcel assessed as 400 Hargrave. It runs only on the
  remainder, so a clean list never pays for it, and it is capped — beyond
  the cap the rows are reported unmatched and the notice says why.

A **Sample CSV** link — beside the modal's file picker, and on its own line
under the Import list button in both sidebars — downloads
[`sample-parcel-list.csv`](web/public/sample-parcel-list.csv) — nine rows
covering every shape the importer accepts: an address with the city and
province, one without, one carrying a postal code, a full 11-digit roll,
one with the leading zero Excel dropped, one written with dashes, a side
door (440 Hargrave, assessed as 400 Hargrave), and punctuation-heavy and
French street names. Its `Comp` and `Notes` columns are there to be
ignored, which demonstrates that rule while letting the file document
itself. Every row resolves against the live assessment roll, and
`test/parcelListParse.test.js` reads the real file rather than a copy, so
the sample cannot drift into one that no longer parses.

Parsing is only half of it. A parcel the City renumbers or re-addresses
would leave its row parsing perfectly while matching nothing — a stale
sample teaching a shape that no longer works, which no offline test can
see. `npm run check:sample` resolves every row against the live roll and
fails naming any that no longer land; a monthly workflow
(`.github/workflows/sample-list-check.yml`) runs it so that turns into a
notification rather than a user's bug report. It is deliberately NOT part
of `npm test`, which stays offline and must never fail because someone
else's server had a bad minute.

The last five imports are kept in `localStorage` and offered as a
**Recent** dropdown, so a comp list can be reloaded after a Clear without
finding the file again. The TEXT is cached, not just the name — a browser
keeps no standing handle to a file picked from disk, so replaying the
stored text is the only way a recent entry can actually reload anything.
Picking one goes straight to the review screen; the × forgets them all.

On Property Search the import button shares a row with the numbering pill.
The pill asks for exactly what its label and three segments need and does
not shrink; the button takes the rest, which lands it around half the row.
Sizing the two as fixed percentages did not work: the segments were being
STRETCHED to fill a 50% slot, and that — not a shortage of room — was what
left no space for the pill's label. Two labels are shortened for that row
only, via `data-short` and `::after`, so the Sales tab's full-width copy
and the accessibility tree still read `Numbering:` and `By roll #`.

**Export CSV** sits at the foot of the sidebar under Generate Map — both
ways of getting results out of the app in one place, rather than an output
action in the row that starts a search.

Lists longer than the 500-entry SoQL `IN` cap are split across queries and
merged, with every other filter carried on each chunk. Before the importer
existed no UI could produce such a list; `rollClause` truncated at the cap
instead, which would have made the tail of a big import vanish while the
search still reported success.

Parsing lives in [`lib/parcelListParse.js`](web/src/lib/parcelListParse.js)
and resolution in [`lib/parcelListResolve.js`](web/src/lib/parcelListResolve.js).
Both are pure — the resolver takes its fetchers by injection — so the whole
decision tree is unit tested with no network.

## Kept parcels

Import list wants the whole list up front. **Kept parcels** (2026-12-08) is
for building the same set one search at a time, when each parcel is easiest
found by its own civic address (216 Logan Ave, then 618 Main Street):

1. Search an address, then click **📌 Keep**, between Search and Clear. It
   adds the search's ticked rows (all of them unless some were unticked).
   It is greyed out until a Property Search has results, reads **Kept ✓**
   once they are all kept, and is off while Sales Analysis results show
   (keep a sale from its map popup instead).
2. Search the next address and Keep it too. To add a neighbour without a
   search of its own, click it on the map: the click popup has a **Keep**
   link beside Copy Roll (on a result, on a citywide parcel and on a sale in
   Sales Analysis). It reads
   **Kept ✓** for a parcel already kept, and clicking it again takes the
   parcel out.
3. The **Kept parcels** box above Map Layers lists them (address and
   roll, × to remove one), with **Show all**, **Copy rolls** (joined by
   `|`) and **Clear**. It sits outside the two tabs (moved there
   2026-12-08, as in the Manitoba port), so a Keep from a sale popup in
   Sales Analysis shows there too.
4. **Show all** switches to Property Search, loads the kept rolls into the Roll # field and runs one
   search through the same path Import list uses
   (`applyImportedRollList`), so the grid, totals, Entry-order numbering,
   CSV export and Addenda Pack see an ordinary multi-roll result.

**Go to a kept parcel** (2026-12-15). Click a parcel in the box (anywhere on
its row but ◎ and ×), or Tab to its address and press Enter: the map zooms to
it, outlines it in solid dark magenta on a white edge over a stronger fill
(drawn above every other layer), marks its row with a magenta bar, and opens a
small popup just above it: the address, the roll, and with a subject tagged
its distance, e.g. "0.91 km from the subject, 216 Logan Ave" ("Subject
property" on the subject itself; plain "km from the subject" when the subject
has no civic address). A click on the map or the popup's × closes the popup
but leaves the highlight; clicking another kept parcel moves both, and the
parcel leaving the box clears them. An open popup follows the subject being
tagged, changed or cleared. A parcel still "(address pending)" has no outline
yet, so its click does nothing until the outline arrives.

**Subject and distances** (2026-12-14). ◎ on a row tags that parcel as the
subject property: the box lists it first and the rest nearest to farthest,
each with its straight-line distance, centre to centre; the subject is drawn
in the subject red; it becomes the Sales Analysis subject roll (and a subject roll set there
that is kept tags it here); and after Show all the grid gains a
**Dist (km)** column. Click ◎ again to drop the tag.

**Clear what?** (2026-12-14). With kept parcels in the box, **Clear** asks
first: **Clear search only** (the kept list is carried across the reset),
**Clear search and kept parcels**, or Cancel.

On the map, a kept parcel **outside** the current results is drawn with a
magenta dashed outline and a light magenta wash, under the results, so the
set can be seen growing while later searches run. A kept parcel that **is**
in the current results keeps the regular results shading, which means that
after Show all, when every kept parcel is a result, there is no magenta at
all (Jason, 2026-12-08: the magenta over yellow read as a second style).

**This visit only.** The cart is held in memory, never in `localStorage` or
a job file; a reload empties it, so the browser asks before a reload or a
tab close while it is not empty. A new search does not touch it; only Clear
or removing every parcel does.

A popup Keep arrives as a roll alone (the popup has no outline worth
trusting: vector-tile geometry is clipped at tile edges). The tray shows it
as "(address pending)" until `searchAssessmentParcelsByRolls` returns its
address and outline, normally within a second.

The cart lives in [`lib/keptParcels.js`](web/src/lib/keptParcels.js): pure,
with no duplicate rolls whatever spelling they arrive in (Excel's dropped
leading zero included), kept order preserved, and a later Keep filling in a
missing outline rather than adding a second entry
(`test/keptParcels.test.js`). One shared instance is imported by `main.js`
(tray, Keep button, layer, outline fetch) and `map.js` (the popup link).

## Property Search columns

**Default set.** Quick lookup is roll, address, PUCS, **Living Area**, DU,
lot size, water and assessment. A browser's own column choices are saved
and win over the default, so a change to the default reaches existing users
only through the one-time `PROPERTY_ONCE` tags in
[`lib/columns.js`](web/src/lib/columns.js): each tag runs once per browser,
after which the user's own ticks stick. A tag that has shipped is never
edited or removed. When a column has to be put back for sets that dropped
it after its `add:` tag already ran, a new `readd:` tag does it (the same
add, under a tag the browser has not seen): 2026-12-08 added `add:livingArea`,
`readd:pucs` and `readd:dwellingUnits`.

**Living Area** is the building's floor area in square feet, from the first
of these that has one:

1. the sales CSV's own figure, on a sales row (Sales Analysis);
2. the assessment record's `total_living_area`;
3. in Property Search only, the most recent SABRE sale of that roll with a
   Living Area, from the local sales archive (or the sales loaded on the
   Sales tab). Marked **†**, with the sale date in the tooltip.

About 22,000 of the roll's ~245,000 rolls carry no floor area, mostly
commercial and industrial ones, which is what the SABRE step is for. It never overrides an assessment figure. It is SABRE's per-roll
figure, so a parcel in a multi-parcel deal does not get the whole deal's
area. The lookup (`sabreLivingAreaByRoll` in
[`salesHistoryDialog.js`](web/src/salesHistoryDialog.js), on the Sales
history dialog's cached archive) is local: nothing leaves the browser. The
grid draws at once and redraws when it returns; a result over 5,000 rows
skips it. Sorting follows the same three-step order. The Sales tab's
building-size filter does not use step 3, which is never stamped on a
sales row.

## Sales Analysis

Winnipeg publishes no sales dataset, so sales always arrive from the user: a
SABRE **SoldPropertyListing** export dropped on the sales tab, a block pasted
out of SABRE or a spreadsheet, or the **SABRE sales database** — a folder of
exports connected once and cached locally.

That data is a paid subscription product, so it is never hosted or uploaded.
The database lives in IndexedDB (`wpg-parcel-sales`) behind a File System
Access directory handle, which is what lets a new export dropped into the
folder be noticed on the next visit rather than re-imported by hand. Chrome
and Edge support the handle; Firefox and Safari fall back to a manual folder
pick, which works without the auto-refresh. Firm users connect the shared
`AppMarketData\SalesData\Winnipeg` folder (the on-page hint says so). A
mistaken pick of `AppMarketData` or `SalesData` still works, because `src/lib/appMarketData.js` steps down
to `Winnipeg` before the handle is saved. Its coverage is shown only in the
sales panel's own Coverage dialog — never in Data Status, which is public.

Two things about the merge are load-bearing:

- Exports are manual pulls capped near 500 records, so their date windows
  overlap and the same sale row arrives in several files. Duplicate rows are
  dropped across files by an exact full-row match (with the date cell
  normalized first — SABRE exported one month in two date formats).
- **SABRE repeats a building's area on every row rather than splitting it.**
  It writes one row per suite and puts the WHOLE building's Living Area on
  each: 397 HORACE carries 1,950 sf three times, and the City's assessment
  record says the building is 1,950 sf. Summing every row matched that record
  on 0 of the 168 multi-row sales that carry one. But 355 of 889 multi-row
  sales DO carry genuinely different areas, and those are real sections that
  must still add up — so `dedupAndGroupSales` sums the DISTINCT areas, which
  matches on 156 of 168. It also collapses SABRE's blank-`Zoning` twin rows,
  which used to report 609 sales at exactly 2.00x their true floor area and
  so halve every `$/Bldg SF`.
- Files are recognised by their **header**, not their filename, so a renamed
  export still imports and a stray CSV in the folder is ignored and counted.

**Sales history for one property.** A **Sales history** link on the map
popup's action row (beside Copy Roll), the parcel card's button, and the **Address or roll #** box at
the top of the Sales tab open a dialog listing every sale of that property in
the SABRE archive, newest first, one row per transaction. It deliberately
bypasses the grid: a comp search's filters (dates, price, vacant/improved,
radius…) would silently trim a property's history, and every grid load resets
shapes and picks, so a lookup would cost the user their search. Nothing is
filtered, so $0/$1 transfers show, and a multi-parcel deal says so (its price
is the whole deal's). With no archive connected it reads the sales loaded on
the tab and says so; the card button hides where there is neither. *Filter
Sales grid to this property* applies the Import list filter when the user
does want it in the grid. Rows: [`lib/salesHistory.js`](web/src/lib/salesHistory.js);
dialog: [`salesHistoryDialog.js`](web/src/salesHistoryDialog.js).

**Columns follow the Sales type.** *Vacant Land Only* switches the grid to
a land column set of its own (default: the Land Sales preset) and moves
`$/Lot SF`, Acres and `$/Acre` up beside Sale Price; any other Sales type
uses the general set in registry order. Each set remembers its own gear
changes, so switching back and forth costs neither. The headers are moved,
not rebuilt, because their sort handlers are wired once at init
(`orderColumns` / `setSalesView` in [`lib/columns.js`](web/src/lib/columns.js)).
CSV export keeps the registry order.

**Permit counts on the map popup.** The popup's Permits row reads
*Construction · Occupancy · Demolition*, and once the pointer settles
(350 ms, so sweeping across parcels fires nothing) Construction and
Demolition show counts from every open-data permit at the address since
2010: the same per-address query the Permits dialog runs. Sheds, garages and
other accessory structures are counted but reported apart
(`Demolition (1 + 2 shed/garage)`). The Sales grid's Demo and Built columns
still leave accessory structures out on purpose: a shed coming down does not
make a sale a teardown. Demolition opens the Permits dialog filtered to
demolition permits. Counting: [`lib/permitCounts.js`](web/src/lib/permitCounts.js).

**The subject is red.** Outline on a white halo, a light red wash, a
*Subject* marker at the parcel's middle that stays visible at every zoom, the
radius ring in the same red, and a *Subject* row in the Sales-by-category
legend (so a capture says which outline it is). It used to be blue, the same
blue as the Land category, and read as one more result.

**Hover favours the results.** A result parcel within 6 px of the pointer
counts as under it; a background (citywide or survey) parcel has to stay under
the pointer 300 ms before it replaces a result's popup; and the popup holds
still only while the pointer is actually closing on it (`reachHold` in
[`lib/hoverReach.js`](web/src/lib/hoverReach.js)), so moving back onto the
parcel you wanted lets go of a neighbour at once. The popup also sits 12 px
clear of the pointer.

**Rates.** `$/Lot SF` prices the dirt; `$/Bldg SF` prices the improvement
(Living Area from the export, else the live record — withheld on a
vacant-coded sale, since the live record describes the parcel today and
a lot that sold bare then got built on would otherwise report a
confident, fictional building rate).

The land denominator is SABRE's `Land Actual sqft` — the area at the time of
sale — falling back to the assessment record's `assessed_land_area` where
SABRE's is missing or implausibly small, and withheld entirely where neither
is usable. 41 records carry an area under 100 sf, most of them literally 1,
and they are not tiny parcels: their prices are ordinary and the roll gives
them 2,460–8,217 sf. Dividing by the placeholder printed rates up to
$615,000/sf, which left the median alone but destroyed every trend the charts
fit. A rate computed on anything other than the row's own figure is marked
with a ⚠ rather than substituted silently. Acres is derived from that same
denominator (÷ 43,560), the City publishing area in square feet only, and joins
`$/Acre` and `$/Lot` — the latter being the consideration split across
the parcels in the transaction, which is what prices a building lot in a
multi-lot deal. Every rate uses the same group-total denominator, so an
assembly is rated as one deal.

**Was a building standing?** The assessment use code describes a parcel as
it was last assessed, not as it stood the day it sold, so a comp set built on
the code alone inherits that error in both directions. Three instruments
answer, strongest first, each consulted only where the one before it said
nothing: a City **building permit** matched by address (6,238 findings), the
assessment roll's own **year built** (34), and **SABRE's** own record (27) —
which is the only one that can speak for a parcel whose roll has since been
retired, and 71 of those 72 rolls are gone from the live assessment data too.
The **Built** column names which instrument spoke, because a dated permit is
evidence about the transaction while the other two are later snapshots read
backwards.

A fourth pass holds verdicts BACK rather than making them. Where the price
works out below $50 per building square foot — the 5th percentile of ordinary
improved sales, against a $174 median — the market paid nothing for the
building, which is what a teardown is: the sale bought the lot and a
demolition bill. Those 6 sales stay in the Land set with a
`⚠ Building, priced as land` mark instead of being reclassified out of it. A
permit verdict is never overruled this way. And where the roll has been
retired and nothing can answer at all, the column reads `not verified` rather
than going blank — 73 sales, still counted as Land, but checked by nothing.

The **Charts** button opens [charts.html](web/charts.html) in a second
tab, laid out like the R land dashboard: two pages, map tabs on top and
chart tabs below.

- **ADF Overview** — every sale the search returned, ticked or not: the
  near market. Map tabs: *Price & year*, *Isovalue* (price per unit smoothed
  over location; 15 sales minimum, blank beyond the sales) and *Location
  effect* (the effect of location on price net of size, sale date, zoning and
  use, beside its 95% band; 150 sales minimum; cells whose band includes zero
  are drawn faded).
- **CMS Charts** — the sales ticked in the grid: the comparable set.
  Map tab: *Price & year*.

Both pages carry the land charts (`$/Lot SF` over time, `$/Acre` and `$/Lot`
against lot size, `$/Lot SF` by distance from the subject) or the building
charts, plus *Sales by year*, *Distributions* and *Sale/Assessment* (against
the current roll, not the roll at the sale). Over-time charts state a percent
per year with its 95% range, fitted on log price; a trend the sales cannot
tell from zero is called "no measurable trend" and drawn dashed, and the
isovalue map adjusts for time only when the trend is measurable.

When a subject roll is set, the page shows a **subject panel** (its lot,
building, year built and how it sits against the sales), a pin on every map,
reference lines at its size and year on the scatters, and its reading on the
isovalue and location-effect maps. Every chart and map has a **PNG** button
that saves a 1950 × 1050 exhibit (maps are redrawn at that shape).

The fits run in a worker (`src/workers/locationMaps.worker.js`) on
`lib/spatialSmooth.js`, a penalised thin-plate spline held to an mgcv fit by
`test/spatialSmooth.test.js`; `lib/locationMaps.js` is the same file the
Manitoba app uses.

The page holds no data of its own — the app broadcasts the filtered set
(every row, with whether it is ticked, plus the subject) over a
`BroadcastChannel` and the page redraws, so the charts track the
sidebar filters live (hence Freeze). It defaults to land sales — which now
means the grid's evidence-corrected **Category**, so the two can never disagree
about what land is — and to EXCLUDING already-built sales, vacant-coded lots
that in fact carried a finished house when they changed hands. Roughly half
the vacant-coded sales in the archive are those, and they clear about 3x a
genuine lot per square foot, so leaving them in dragged every land trendline
upward. The header reports the count either way round.
A chart point is a SALE, not a grid row: a three-parcel assembly is one
transaction, and three points would triple its weight in every
trendline. The renderer is hand-rolled SVG because the CSP is
`script-src 'self'` — no CDN chart library can load.

**N1 cross-reference.** Sales carry an optional `N1 ID` column, stamped by an
offline crosswalk rather than matched in the browser (the same division of
labour the Manitoba app uses). The grid shows it and the sales tab filters
Any / Matched / Unmatched, shareable as `?n1=`. Blank is the useful state:
unmatched rows are the queue of sales still to be entered into N1. The filter
is row-level, so a multi-parcel sale matched on only some of its rolls shows
exactly the rows that still need doing. A CSV with no N1 ID column reads as
entirely unmatched, which is the truth.

**The panel has two halves, and the Search button is the line between them.**
Everything ABOVE it decides what a search FETCHES -- the sale date range, the
sale price, the vacant / improved cut and the nominal-transfer toggle.
Everything BELOW it re-filters what is already loaded and costs nothing: neighbourhood, category,
PUCS, class, zoning and the Additional filters. A horizontal rule makes the
split visible rather than something to infer from which controls happen to be
slow.

Vacant / improved moved above the line because it is the cut that most
changes what a search COSTS. Every sale it removes is an assessment record
never requested and a row never drawn.

SALE PRICE sits under Sale date, outside Additional Filters (Jason,
2026-12-22), so the Additional Filters badge does not list it; the count line
says how many sales it hid. The "or Around" row (`lib/pricePick.js`, Exact /
±5% / ±10%) only fills Min and Max, which stay the only inputs a search reads.
A Search with a price set skips the whole-archive warning, as one with dates
does. The Manitoba app holds an identical `pricePick.js`: change both.

WHICH FILTERS CUT BEFORE THE FETCH. Sale date, PUCS, sale price, lot size,
street name, N1 and vacant / improved all narrow the sale list before a single
`d4mq-wa44` request goes out. Category, neighbourhood, class, zoning, year
built, building size, far-flung and the subject radius run AFTER the join,
because each reads something that does not exist until the live record is in
hand.

Year built and building size are post-join even though the export usually
carries both, and that is a deliberate choice rather than an oversight (an
earlier pass cut them early and was reverted, Jason 2026-09-16). They read a
dual source — the export's value when it has one, the live record otherwise —
so only the join has their second half; and they are the two an appraiser
TUNES, nudging a bound while watching the count. Cutting them before the fetch
would put a network round trip behind every nudge, making the common case
slower to save time only on the first run.

Vacant / improved does this WITHOUT changing which sales you see, which is the
part that needed care. `saleUseCodeOf` falls back to the live record's
`property_use_code` when an export row has none, so judging purely on the
export would quietly drop sales the join could have classified -- a narrowing
disguised as an optimisation. So `csvGroupVacancy` decides a sale group only
when EVERY member carries its own Par Use Code and returns null otherwise;
`passesPreJoinVacantFilter` FAILS OPEN on null, and the post-join check remains
the authority. The cut can only remove rows that check would have removed
anyway, and a test asserts the two agree on every decidable group. The count
line reports both halves together, so a run that dropped 3,000 sales before the
fetch does not report "3 hidden".

WHAT IS STILL FULL-COST. Search always merges and parses the WHOLE archive out
of IndexedDB before any filter runs -- the pre-fetch cuts save the
`d4mq-wa44` round trip and the row draw, not the CSV read. On a large archive
that parse is the floor on how fast a Search can be.

Search is disabled, not hidden, until the SABRE folder is connected: the row
keeps its shape and the button says why it is unavailable.

**Where, not what: neighbourhood and radius.** Two location filters narrow a
comp set the way an appraiser actually reasons about one.

The **Any neighbourhood** picker lists the City's neighbourhood CLUSTERS (Fort
Garry South, Point Douglas North, Transcona ...) present in the loaded sales,
each with its count. The label says "neighbourhood" because that is what these
areas are called out loud; the code, the data and the grid's **Cluster** column
keep the precise word, since each of the 23 groups about ten of the City's 235
actual neighbourhoods. The CSV export header stays `Cluster` too -- renaming an
exported header breaks whatever downstream already reads it.

A parcel's cluster comes from a point-in-polygon of its centroid against
`public/wpg-neighbourhoods.geojson`, never from the assessment record's
`neighbourhood_area` -- that field is truncated to 20 characters, so a name join
leaves ~13,000 parcels unmatched and gains a new casualty every time the City
truncates something differently. Parcels the lookup cannot place (no centroid,
or a centroid outside every neighbourhood -- city-edge parcels genuinely exist)
collect under a named `(no cluster)` option, tickable like any other, so they
can never drop out of a search unseen.

TWO FALLBACKS fill that bucket in before it is shown (2026-09-16), because the
235 neighbourhoods do not tile the city: rail corridors, river lots, road
allowances and the city edge all leave slivers a centroid can land in.

  - a centroid inside no polygon takes the cluster whose BOUNDARY is nearest,
    capped at 1 km. Boundary, not centroid and not nearest vertex: a centroid
    test hands a sliver between two long neighbourhoods to whichever is
    rounder, and a vertex test overestimates along a straight run, where the
    nearest point of a 400 m segment is usually in its middle.
  - a sale with NO centroid at all -- its roll matched no live record -- is
    placed from the export's own street address through the civic-address
    layer (`cam2-ii3u`). One request per STREET rather than per sale, with the
    house numbers matched off the front of `full_address`, and capped at 40
    streets a run: this is a nicety, not the analysis.

What neither fallback can place lands in one of TWO named, tickable buckets,
split apart on 2026-09-16 because one label was answering two different
questions and telling them apart meant inspecting the rows:

  - `(outside Winnipeg)` -- a real coordinate further from every
    neighbourhood than the cap. In practice an MLS row for an out-of-town
    property, so bad data identifies itself on import.
  - `(no cluster)` -- nothing to place it with at all.

Neither is auto-assigned to the nearest Winnipeg cluster, and that is what
the cap is FOR: an out-of-town comp wearing a local label reads as a local
comp, and nothing on the row would contradict it. Neither fallback marks its
result as inferred -- Jason's call; a placement is a placement.

The boundaries are ALWAYS DRAWN on the Sales Analysis tab, the way the Manitoba
app always draws its municipality boundaries on its own Sales tab, and they are
a control rather than decoration: **everything starts selected, and clicking a
neighbourhood switches it OFF** -- its sales leave the grid and its outline and
name fade back. Clicking it again brings it back. That is exactly what unticking
and re-ticking its box in the picker does, deliberately: the map and the popover
are one control with one state, so neither can show a picture the other would
read differently.

Because it is always on, the layer's resting state is a whisper -- a slate
hairline, a barely-there fill and small grey names. There are THREE weights,
not two: at rest (nothing filtering) every boundary sits at that hairline; once
a filter is actually narrowing, the neighbourhoods still IN it step up slightly
so what is in play reads at a glance, while the excluded ones go fainter still
rather than disappearing, which would read as a rendering failure. Resting and
stepped-up are deliberately close -- the point is to notice the difference while
scanning the city, not to make the backdrop the loudest thing on the map again.
Hover is the only assertive state, so the cursor has feedback. The fill never
carries the state strongly: a cluster is a big polygon with the sales and
parcels being read inside it, and a tint strong enough to notice is a tint
strong enough to get in the way.

The neighbourhood name that follows the cursor stands down whenever a parcel is
drawn under it, so it never tags along beside the parcel popup you are actually
reading.

Clicking the last selected neighbourhood off leaves NOTHING selected and
therefore no results, the same state unticking every box reaches, and the count
line says so and names the way back. Selecting every one on offer collapses to
"Any neighbourhood", which is invisible because all-selected and no-filter show
the same rows.

The picker is armed only on the Sales tab and only for a neighbourhood the
loaded sales actually reach. On the Property tab, and for one with no sales in
the set, a click still opens the layer's ordinary info popup naming the cluster
and its neighbourhoods -- an honest answer beats a silent no-op that reads as a
broken control. The cursor says which you will get (`pointer` vs `help`). A
click also stands down wherever a parcel or sale is drawn on top, since these
boundaries are the lowest vector layer on the map and a click aimed at a sale
must not re-filter the whole comp set behind it.

Visibility has two owners that cooperate rather than overwrite: the Map Layers
**Neighbourhoods** button (Off / Clusters / Neighbourhoods, both levels,
everywhere) and the Sales tab's always-on backdrop. Cycling the button to Off
while on the Sales tab therefore leaves the boundaries up -- hiding the thing you
are meant to be clicking would be the bug. Both paths load through one function,
so the 23 names the fade needs are filled in whichever way the data arrives. The
235 individual neighbourhoods stay entirely the button's business; they are
reference, not a control.

The **radius** field beside the subject roll keeps only sales within N km of
the subject, measured centroid to centroid -- the same figure the **Dist (km)**
column shows, so the filter and the column can never disagree about how far
away a comp is. Decimals work; blank or 0 is off; the boundary is inclusive.
With no subject roll set the radius is IGNORED rather than applied, and says
so beside the input and on the count line: every row would otherwise fail for
want of a distance and the empty grid would read as "no comps nearby" when
what happened is that nothing said where "nearby" was. A sale whose roll found
no live record has no centroid and is excluded while the radius is set --
missing is excluded, the same rule the size and street filters follow.
Shareable as `?rad=`, and both filters report what they removed on the count
line above the table.

Both are row-level, like Category, Class and Zoning and unlike the group
properties (lot size, vacancy, far-flung). Where a parcel sits is a fact about
the PARCEL, not about the transaction, and it is what the Cluster and Dist
cells on that row show -- so filtering row-level keeps the filter and the grid
saying the same thing. A multi-parcel sale straddling a cluster boundary can
show some of its rows and not others; judging it per group would instead leave
rows on screen that visibly contradict the filter that kept them.

**PUCS names.** The PUCS picker lists each Par Use Code with the City's own
name for it (`RESSD` / Detached Single Dwelling), from the same table
`lib/pucs.js` feeds the **Use** column. 57 bare five-letter codes is not a list
anyone can choose from, and the appraiser is looking for a use, not a
mnemonic. Codes the table has never seen render bare rather than vanishing.

**PUCS counts.** The number beside each code is what picking it would
actually get you: it is tallied from the sale list every OTHER filter has
already left, including **Category** and **Neighbourhood** (Jason,
2026-09-16). Those two are post-join -- a sale's category is only final after
the permit pass and its cluster after the centroid lookup -- so their verdicts
are cached per sale as each search completes and read back when the counts are
built. A sale no search has fetched yet has no verdict and is counted, which
makes the numbers an upper bound on a cold cache and exact once the archive
has been searched once. Every code stays on the list at zero rather than
vanishing, so a count can never take away an option you need in order to tick
it back.

**Year built and building size.** Two range boxes above the Charts button,
outside the Additional-filters disclosure because they are everyday cuts rather
than tune-later ones. Both read the SAME dual source their columns do -- the
export's value when it has one, the live assessment record otherwise -- so a row
visibly showing 1962 can never go missing from a 1950-1970 search. A
multi-section sale is tested on its OLDEST year, the figure `lib/sales.js`
already computes for the Year Built column's sort. Missing is excluded once
either is set, which for building size includes every vacant lot; the count line
names how many each removed. They are deliberately NOT in the disclosure's
warning badge: that badge exists to flag filters the collapsed disclosure
HIDES, and these are in plain sight.

**Sales on the map: dots at city zoom, parcels up close.** At a whole-city
view a lot is sub-pixel, so the sales also publish as POINTS and draw as
circles that do not shrink with the parcel. The circles fade out over z13-15
exactly as the polygons become large enough to read, so there is one symbol
per sale at any zoom.

Both carry the same colour, by appraisal CATEGORY, and the assignment follows
whatever the search left rather than a fixed scheme. It is STICKY: a category
keeps its colour for as long as it is on screen. That is the rule that makes
the map readable -- if ticking one more category re-dealt the others, every
colour would mean something different from one click to the next.

FIVE colours plus a neutral grey, and the number is measured rather than
chosen. A map is an all-pairs case (any two categories can sit side by side),
so every pair must separate, and every colour must also stay inside a
lightness band and above a chroma floor. Run through the dataviz validator at
`--pairs all`: thirteen colours fails at normal-vision deltaE 7.1 (red vs
orange), six fails at 14.4 (brown vs orange), five passes at 18+ with the
worst CVD pair at 7.7 -- legal because the hover names the category and the
exact Par Use Code, and the legend lists every colour in use. Green is absent
on purpose: every failing pair at six involved it, and dropping it is what
bought the fifth slot. Past five, categories share the grey and the legend
says which. The polygon fill falls back to the Manitoba yellow wherever there
is no category, so a Property Search result is untouched.

**What the parcel popup says.** Hover or click a parcel and the popup carries,
beyond the roll / address / use / zoning / size block: **Year Built** and
**Living Area** off the assessment record, on both tabs; and for a parcel with a
loaded sale, its **Sale Date**, **Sale Price** and the rate that suits it --
**$/Bldg SF** for anything improved, **$/Lot SF** and **$/Acre** when the
corrected Category is Land. Hover and click share one builder
(`combinedPopupHtml`), so the two can never drift apart.

**Keep** sits beside Copy Roll in every click popup that has one: see
[Kept parcels](#kept-parcels).

**Copy Roll / GPS Coordinates.** The CLICK popup ends in two copy links, on
both tabs and on a citywide parcel outside the search: **Copy Roll** puts the
roll number on the clipboard (for SABRE, N1, or the City's own search) and
**GPS Coordinates** puts the parcel centroid there as `lat, lng`. Both flip to
"Copied!" for a moment to confirm. A click over two different rolls draws one
labelled link per roll rather than picking a winner silently -- a copied value
is invisible until it is pasted somewhere else, so a wrong one is not noticed
until it matters. The HOVER popup carries neither, a deliberate divergence from
Manitoba (which emits the markup in both and wires only the sticky one): the
pointer can leave the canvas and enter the hover popup here, and an unwired
`href="#"` is a link that scrolls the page instead of copying. `wireCopyAnchor`
falls back to `execCommand` both when the Clipboard API is missing and when it
REJECTS -- an embedded webview can report clipboard-write as denied even on
localhost.

Every figure is READ from what lib/sales.js already computed for the columns of
the same name, never recomputed. That matters more than it looks: the group-sum
rules behind those numbers (multi-parcel land totals, the vacant-group guard on
$/Bldg SF, the assembly corrections) exist in one place, and a popup doing its
own division would be a second implementation destined to disagree. It also
means a figure the grid withholds -- a mixed sale's land rates, say -- is
withheld here for free. The rules are unit-tested in
`lib/salePopupLines.js` / `test/salePopupLines.test.js`, which is also why they
live outside map.js: that file pulls in maplibre, turf and mapbox-gl-draw and
cannot be loaded under node.

**Rise (storey band).** Neither SABRE nor the assessment roll says how
tall an apartment or office building is — `building_type` is only filled
for houses and `number_floors_condo` only for condo suites — so the
**Rise** column and the Rise filter come from an offline lookup,
`public/rise-lookup.json`, built by `WpgOpenData/RESAPStoreys`. That
pipeline derives storeys for every RESAP/RESAM and CMOFF/CMOMC/CMOGV/CMFBK
parcel in the roll from OpenStreetMap `building:levels`, Overture Maps
building heights, and a model on assessed value, land area, units and
zoning where neither exists; the cell tooltip names the storey count and
which of those spoke. Apartments band at 1–3 (low-rise / garden) vs 4+;
offices at 1–4 / 5–9 / 10+. Because the lookup covers parcels rather than
sales, a sale in a new export classifies as soon as it is imported. The Rise FILTER was
retired on 2026-09-16 (with its `?rise=` param); the COLUMN and the lookup
behind it stay. Rebuild the lookup after a new parcel snapshot:

```bash
python RESAPStoreys/build_resap_storeys.py --group apartment && python RESAPStoreys/build_resap_storeys.py --group office && python RESAPStoreys/build_rise_lookup.py
```

## Addenda Pack transit map

Added 2026-12-21 (Jason: "option 3", at the scale of his Sherbrook and
Bannatyne example). After the zoning map, the pack adds `transit-map.png`:

- Streets basemap about **1.6 km across** (`ADDENDA_TRANSIT_MIN_M`), the
  subject with the Locator pin when its shape would be too small to see.
- Winnipeg Transit **routes** in the agency's GTFS colours, with the route
  number written along each line (`transit-routes-label` in `map.js`, also
  on screen whenever Transit is on, from zoom 13), and the **stops**.
- The **frequent-transit walkshed** (Zoning Schedule AC, Map 2) shading.
- **No route legend** (Jason, 2026-12-21: the routes and stops on the map are
  enough); only the walkshed legend, which reads "Frequent-Transit Walkshed /
  Within 800 m walk of frequent transit / Zoning By-law 200/2006, Schedule AC,
  Map 2" (option B, 2026-12-21; the same legend on screen and in every capture). The routes in the frame are still named
  in the pack's README.txt listing (`web/src/lib/transitLegend.js`).

The walkshed is the City's own shape (map API feature set 18787, "WalkShed
800m"), rebuilt quarterly. Checked 2026-12-21: the published file matched the
live City layer vertex for vertex, and 831 Sherbrook St (roll 13061540000)
lies wholly inside it, about 400 m from the nearest edge.

Zoning and All Assessment Parcels are off for this map; Transit, the walkshed,
zoning and the parcel wash are all put back as they were afterwards. If the
routes cannot load, the map is left out and README.txt in the ZIP says so.

## City aerial photos

Nine City of Winnipeg years are in the basemap menu, Compare Aerial Years and
Swipe Two Years. The City publishes them as ECW downloads, not as a tile
service, so each year is tiled once here and served from R2. All nine were
rebuilt between 2026-12-16 and 2026-12-22.

| Year | Closest zoom | Archive on R2 | Master on R2 |
|---|---|---|---|
| 2026 | z20 | 14.3 GB | 24.0 GB |
| 2024 | z20 | 12.9 GB | 22.2 GB |
| 2021 | z20 | 12.8 GB | 22.4 GB |
| 2018 | z20 | 10.9 GB | 20.3 GB |
| 2016 | z20 | 9.4 GB | 18.6 GB |
| 2014 | z20 | 8.9 GB | 18.5 GB |
| 2012 | z20 | 12.2 GB | 22.2 GB |
| 2009 (20 cm) | z19 | 2.5 GB | 5.2 GB |
| 2005 (20 cm) | z19 | 2.3 GB | 4.9 GB |

- **Archive**: `wpg-ortho/wpg-ortho-<year>.pmtiles`, the public file the app
  reads. WebP tiles, z12 up.
- **Master**: the reprojected GeoTIFF, in the private bucket
  `wpg-ortho-masters` with the photo's outline. A rebuild from it skips the
  City download and the long reprojection.

**At the city limits.** The City's files store everything outside the photo as
white, which used to show as a white band over the Esri imagery beneath. The
build now cuts each year to its photo's own outline and makes the rest
transparent, so the main map runs on into Esri imagery. Tiles wholly outside
are not in the archive at all; `lib/missingTiles.js` answers for those.

### Adding a year

Needs PowerShell 7, OSGeo4W GDAL with the ECW plugin, `rclone` with the `r2`
and `r2-masters` remotes, and at least 90 GB free outside Dropbox. The full
years took about 12 to 20 hours each, the 20 cm years 3 to 4.

1. Build it. The queue finds the City's download, builds, uploads the tiles to
   `staging/` and the master to the private bucket, and deletes each local
   copy once R2 reports the same size:

   ```powershell
   pwsh -File r\build_ortho_queue.ps1 -Years 2028
   ```

   Progress is in `queue-summary.log` in the work folder (`-Root`, default
   `D:\WpgOrtho`).
2. Check the staged file: tile type `webp`, bounds over Winnipeg (about
   -97.35 to -96.95, 49.7 to 50.0).

   ```powershell
   ..\tools\pmtiles.exe show https://wpgmaps.jksmaps.com/staging/wpg-ortho-2028.pmtiles
   ```
3. Make it live. This copies within R2 and **replaces** any archive already
   there for that year. Confirm the two sizes match, then delete the staged
   copy.

   ```powershell
   rclone copyto r2:wpg-ortho/staging/wpg-ortho-2028.pmtiles r2:wpg-ortho/wpg-ortho-2028.pmtiles --s3-no-check-bucket
   ```
4. Add the year to `ORTHO_YEARS` in `web/src/map.js`, newest first, and to
   `ORTHO_MAX_ZOOM` if it stops at z19. The menu and both comparison views
   read that list. Run `r\test_ortho.ps1`, then deploy.

To rebuild from a master, download it to the year's work folder under its own
name (`wpg-ortho-<year>-3857.tif`) and run `r\build_ortho_tiles.ps1 -Year
<year> -WorkDir <folder>`, adding `-TargetResM 0.3` for 2005 and 2009. That
script builds only; it uploads nothing.

What the builds ran into:

- 2021 and 2005 carry no coordinate system, and 2009 only a local one. The queue retries such a
  year with `-SourceSrs EPSG:26914` (UTM 14N) by itself.
- 2026 is a 96.5 GB zip. Its parts are pulled out of the remote file one at a
  time, so the zip is never stored whole.
- `data.winnipeg.ca` can be down (503 on 2026-12-19) while the photo store is
  up. The builder keeps known links for the older years; otherwise pass `-Url`.
- Tiling the whole city in one GDAL call stalled on 2009, so the builder works
  in 40 x 40 tile blocks and `r/mbtiles_merge.py` joins them.
- Upload in R2's Standard class. Infrequent Access bills a large minimum the
  first time a file is touched in a billing cycle.

## Data freshness

The **Data Status** dialog in the top bar is the in-app view of everything
below: published artifact vintages, the historical archive and its pinned
CDN revision, the aerial-ortho years, and each Socrata dataset's own
last-update stamp (fetched when the dialog opens, filled in per service so
one dead endpoint reads "unavailable" rather than blocking the rest). A
banner appears under the top bar when the citywide parcel tiles pass 60 days
— two missed monthly rebuilds — and turns red past a year. It is the one
alarm that fires from the deployed app rather than the scheduler machine, so
it still works when the machine that runs the jobs is off.

Search results are always live — every search queries the Socrata API
directly. The build-time artifacts below are the parts that can age, so each
has a schedule and an alarm. All three jobs are registered by
`r/setup_schedule.ps1`, **which must be run from an elevated prompt**: it
registers them with an S4U principal so they run whether or not anyone is
logged on. `schtasks` alone can only create an Interactive task, and an
Interactive task does not run at a logon screen — it does not fail, it waits,
and no alert is possible because the job that would send it never starts. Run
unelevated, the registrar silently leaves them Interactive; it reads the
principal back and says loudly which one it got.

| Job | When | Rebuilds | Stores history? |
|---|---|---|---|
| `WpgParcelTilesMonthly` | 2nd of each month, 03:00 | `parcels.pmtiles` — the Show All Parcels / Dwelling Units overlays. Fetches d4mq-wa44 live, tiles via WSL tippecanoe, publishes the release asset, commits the checksum, auto-deploys. Then `wpg-survey-parcels.pmtiles` (All Survey Parcels), on even months the historical per-snapshot archives, and the District Planners / Transit Walkshed GeoJSON from the legacy Property Map (planner names change). | No |
| `WpgOpenDataSemiAnnualDownload` | Jan 1 + Jul 1, 03:00 | Downloads the `r/wpg_datasets.R` layers into the WpgSnapshots archive. | **Yes** — the only job that does |
| `WpgAssetRefreshQuarterly` | Jan/Apr/Jul/Oct 1, 03:30 | Transit + neighbourhood GeoJSON, the legacy-map layers, the infill-area trace, the DMIS zoning-amendment index (`zoning-amendments.json`), New Plans (`new-plans.geojson`) and New Condos (`new-condos.geojson`); runs the staleness heartbeats. | No; New Plans carries its own first-seen windows forward |

Tiles refresh on their own faster cadence than the snapshot archive on
purpose: the overlay should track the current roll, while history stays
sparse and deliberate.

**Storage stays flat.** The tile jobs overwrite their archives in place
(R2, the GitHub release, which keeps one `parcels-previous-*` copy, and the
single `_pmtiles_rollback` copy). They also delete their GeoJSON scratch.
Once an upload is verified on R2, the survey and historical builders delete
their local archive copies; pass `--keep-local` for local dev. The monthly
job trims `_download_logs` to a year. Snapshot retention runs after each
semi-annual download (`r/prune_snapshots.R --apply`). It keeps about one
capture per 6 months, and never deletes the newest capture of a dataset or
any file a published `wpg-parcel-history` manifest names as its source.

The archive spans **z8–z18**, and the floor is measured against the camera,
not guessed from the parcels. It was z13 on the reasoning that a city lot is
sub-pixel below that — true, and beside the point. The map opens at zoom 11
and "reset view" returns to zoom 11, so at the extent every session starts in
there were no tiles to draw: toggling **All Assessment Parcels** relabelled
the button to "Hide All Assessment Parcels" and rendered nothing at all.
Search results were affected too — `fitBounds` lands below z13 for 133 of the
4,239 street names in `d4mq-wa44` on a 900×520 map pane (318 on a small one),
including MAIN, PORTAGE, PEMBINA, ST MARY'S, HENDERSON and GRANT. The
whole-city extent fits at z8.33–z10.10 depending on pane, which is where the
floor comes from. `r/test_tippecanoe.R` asserts the floor still covers the
app's opening zoom and cross-checks that zoom against `map.js`, so the two
cannot drift apart again. Re-measure before raising it.

Three independent alarms cover a job that stops running, since a failed job
emails for itself but a job that never starts cannot:

- Each job alerts on failure over **two channels** — email, and an ntfy.sh
  push to its own topic (`wpgps-parcel-tiles-jks`,
  `wpgps-asset-refresh-jks`, `wpgps-semiannual-download-jks`) — and drops a
  dated `FAILED-*.txt` marker at the archive root. Two channels because one is
  one silent failure away from none: the email rides on a Gmail app password,
  and the day that is revoked a single-channel setup goes quiet exactly when it
  matters. Every send logs an `ALERT CHANNELS:` line recording what each
  channel did.

  The `-jks` topic suffix is load-bearing, not decoration. ntfy's anonymous
  publish answers HTTP 200 for *any* topic string, subscribed or not, so a
  plausible-looking variant reports success forever and reaches nobody. These
  are the exact strings to subscribe to in the ntfy app. Prove the wiring
  rather than reading it:

  ```bash
  powershell -ExecutionPolicy Bypass -File r
ebuild_tiles.ps1 -TestAlert
  ```

  Each of the three jobs carries the same switch; it sends one alert and exits
  without touching anything else.
- The quarterly job checks all three tasks are still `LogonType=S4U` and alerts
  if one has drifted back to Interactive — which is what re-running the
  registrar unelevated does. Its honest limit: it runs inside one of those same
  tasks, so it catches drift, not a total outage.
- The quarterly job verifies the archive actually contains the most recent
  scheduled capture (Jan 1 / Jul 1, plus 21 days of grace) and that the
  published tiles are under 45 days old, emailing and writing a
  `STALE-*.txt` marker when either trips. It checks against the schedule
  rather than a fixed age so an off-cycle capture can't shrink the margin
  below one missed run.
- The quarterly job also checks the release is **servable** — that the asset
  exists, is finalised, and its SHA-256 equals the committed checksum. That
  is the only property the deploy actually tests, and it is independent of
  the age checks: on 2026-08-05 a failed publish emptied the release while
  the committed sidecar stayed perfectly fresh.
- The deployed app itself warns in the browser console when the tile sidecar
  is over 60 days old — the only signal that survives the scheduler machine
  being off entirely.
- The quarterly job also cross-checks the aerial-ortho years the app offers
  (`ORTHO_YEARS` in `web/src/map.js`) against the archives actually on R2, in
  both directions: a listed year with no archive renders a blank basemap with
  no error, and an archive nobody listed is 2–14 GB that no one can see. It also checks
  each archive's zoom range (z12–20, or z19 for the 20 cm years 2005 and 2009,
  `ORTHO_MAX_ZOOM`).
- The tile rebuild emails when the City publishes a residential property-use
  code nobody has classified. Every `CN*`/`RES*` code must appear in either
  the counted set or `DWELLING_REVIEWED_EXCLUSIONS` in
  [lib_dwelling_units.R](r/lib_dwelling_units.R); anything in neither is
  reported, because an unclassified code drops its parcels from dwelling-unit
  totals with no visible symptom.

To rebuild and publish tiles by hand, **from the repository root** (the path
is relative; the script itself is working-directory independent, so a full
path works from anywhere):

```bash
powershell -ExecutionPolicy Bypass -File r\rebuild_tiles.ps1
```

Publishing never deletes the live release asset before its replacement is
uploaded and digest-verified: the new archive goes up under a staging name,
and the swap is two metadata renames ([lib_gh.ps1](r/lib_gh.ps1)). Do **not**
publish by hand with `gh release upload --clobber` — it deletes first, so a
failed upload leaves the release with no asset and every deploy silently
loses the overlay. `r/test_gh_publish.ps1` exercises the real upload, verify,
and swap against scratch asset names on the live release.

### Why the archive is served from Vercel and not object storage

Reviewed 2026-08-24, after the Manitoba sister project moved its equivalent
archive to Cloudflare R2. The answer here is different, and the numbers are
why. Re-measure before revisiting; do not port the Manitoba decision across.

`scripts/fetch-pmtiles.mjs` pulls the archive into `web/public/` during the
Vercel build, Vite copies `public/` into `dist/`, so the whole file ships in
every deploy. That sounds like the thing to fix. Measured, it mostly is not:

| | Vercel (today) | R2 public domain |
|---|---|---|
| Range request | `206`, `Accept-Ranges: bytes` | `206`, `Accept-Ranges: bytes` |
| Warm 16 KB read | **193 ms**, `X-Vercel-Cache: HIT` | 368 ms, no `Cache-Control` at all |
| Egress | billed | free |

And egress barely exists: a full session — cold load at z11, toggle the
overlay on, jump to downtown at z15 — pulled **80 KB in 7 range requests**
from the 99 MB archive. The file is big; nobody downloads it. R2's zero-egress
advantage is worth approximately nothing at this scale, and the public
`r2.dev` domain is measurably slower and sets no cache policy.

Manitoba's case was not this case. That archive is 509 MB of province-wide
parcels, past what belongs in a deploy pipeline at all. Winnipeg's is 99 MB of
one city.

Moving would also cost something Manitoba never had: the SHA-256 of the
published archive is pinned in `web/scripts/parcels.pmtiles.sha256`, committed
to git, and verified before the bytes are written — so a swapped or tampered
release asset cannot reach users. Serving straight from a bucket drops that
check unless it is rebuilt, and it would mean rebuilding the publish path that
the 2026-08-05 incident hardened.

**What would change the answer:** archive size, and it has started moving.
Lowering the tile zoom floor to z8 took the archive from 99.4 MB to
**116.5 MB**. That is still comfortably inside the 60–150 MB sanity band in
`r/build_parcel_tiles.R`, and a GitHub release asset may be up to 2 GB, so
nothing is at a limit — but the headroom is no longer generous, and the next
thing that adds a zoom level or a tile property spends it. The pinch point
when it arrives will be the GitHub publish, not Vercel, and R2 is where the
archive of record should then live.

Re-run the two measurements above at that point rather than assuming they
still hold: the session-egress number in particular is what makes Vercel the
cheaper option today, and it is a property of how people use the overlay, not
of the file.

If it ever moves: the `wpg-ortho` bucket is already reachable (the nine aerial
archives live there), its origin is already in `connect-src` in
[vercel.json](vercel.json), and its CORS policy already exposes
`content-range`, which PMTiles cannot work without. One gap to fix first,
which already affects the aerial basemap: `AllowedOrigins` covers production
and `http://localhost:5173` only, so **branch previews are not allowed** and
the aerial basemap silently fails on them. Add
`https://*-jks-consulting-inc.vercel.app` in the Cloudflare dashboard under
R2 → `wpg-ortho` → Settings → CORS Policy. Note also that
`http://127.0.0.1:5173` is a different origin to CORS and is *not* allowed —
start the dev server on `localhost`.

**Public address (since 2026-12-12):** the site reads everything in `wpg-ortho`
(aerial years, `basemap-manitoba.pmtiles`, `wpg-assessment-parcels.pmtiles`,
`wpg-survey-parcels.pmtiles`, `wpg-hist-<date>.pmtiles`) from the bucket's
custom domain `https://wpgmaps.jksmaps.com` (named `wpg.jksmaps.com` on
the morning of 2026-12-12; that name moved to this site itself), not the old
`https://pub-f351b204f73e4b2287acad946d79681c.r2.dev` development URL, which
Cloudflare rate-limits and says is not for production. The `r2.dev` URL stays
switched on, because already-rendered appraisal reports link to it. Uploads
are unchanged (S3 API / wrangler against the bucket name). On the free plan
Cloudflare does not CDN-cache these files (over its 512 MB per-file limit for
some), so expect the same latency as before, without the rate limit.

**Site address (since 2026-12-12):** `https://wpg.jksmaps.com` (a CNAME to
Vercel in Cloudflare DNS, DNS only). `winnipeg-opendata-parcelsearch.vercel.app`
keeps working, with no redirect, because past emails and reports link to it.
The bucket's CORS `AllowedOrigins` lists both, so a new site address needs a
CORS entry before it will draw the map.

**Streets basemap stays the Manitoba cut (decided 2026-12-12).** The Manitoba
app switched to `basemap-north-america.pmtiles` (Canada + US, on `mb-ortho` /
`maps.jksmaps.com`) so US streets draw. This app did not: everything here is
inside the city, the Manitoba cut already reaches ~55 km past every provincial
border, the North America file's bigger index costs an extra request or two on
first view of an area, and using it would add a second host to `connect-src`.
Revisit only if the app grows features outside Manitoba; the switch is the
default URL in `web/src/map.js` and `web/src/charts/chartMap.js` plus
`https://maps.jksmaps.com` in `connect-src` ([vercel.json](vercel.json)).

## Documentation

- This README — feature-by-feature notes, newest additions included
  ([Kept parcels](#kept-parcels), [Property Search
  columns](#property-search-columns)).
- **[SESSION-HANDOFF-2026-11-04.md](SESSION-HANDOFF-2026-11-04.md)** — the
  current resume point: the Public Notices & Rezonings and New Plans layers,
  their filters, the sidebar icon / layout changes, and what is still open.
  The previous three ([09-18](SESSION-HANDOFF-2026-09-18.md),
  [09-16](SESSION-HANDOFF-2026-09-16.md),
  [08-22](SESSION-HANDOFF-2026-08-22.md)) stay beside it; anything older sits
  in `.claude/`, which is gitignored, so those are local-only history rather
  than part of the repo.
- **[REPLICATION_GUIDE.md](REPLICATION_GUIDE.md)** — the deep doc: full
  architecture, every solved bug, SoQL reference, and a checklist for porting
  the tool to another jurisdiction.
- **[REFACTOR_NOTES.md](REFACTOR_NOTES.md)** and
  **[WINNIPEG_PORT_KICKOFF.md](WINNIPEG_PORT_KICKOFF.md)** — imported
  reference from the Manitoba (non-Winnipeg) sister app this tool was ported
  from. They describe *that* repo's files; keep them for porting context, not
  as a map of this codebase.

## Data sources & attribution

Parcel, zoning, address, traffic, and policy-area data: City of Winnipeg Open
Data Portal, under the
[Open Government Licence – Winnipeg](https://data.winnipeg.ca/open-data-licence).
Transit overlays are derived from the Winnipeg Transit GTFS feed.
Three overlays are not on Open Data and come from the City map API behind the
[PP&D Property Map](https://legacy.winnipeg.ca/ppd/Mapping/PropertyMap/default.stm)
(© City of Winnipeg): Transit Walkshed (Winnipeg Zoning Schedule AC Map 2)
and District Planners by `web/scripts/build-legacy-map-geojson.mjs`, rebuilt
monthly with the parcel tiles (the planner names change as staff move),
and, rebuilt quarterly, the Infill Guideline Area 1 / 2 split (WMS-only there) traced from the
raster by `web/scripts/build-infill-areas.py` under the OSGeo4W Python, so it
is approximate to about one metre.
Rezoning by-laws: the City's
[DMIS](https://dmis.winnipeg.ca/) amending Land Development by-law list,
scraped quarterly by `r/build_zoning_amendments.R`; rezoning notices: Open Data
Public Notices (`gnxp-9hpt`). New Plans: survey plan numbers diffed between the
archived [wpg-parcel-history](https://github.com/jayschellenberg/wpg-parcel-history)
survey snapshots and live Survey Parcels (`sjjm-nj47`).
Environmentally tracked sites: Manitoba Contaminated/Impacted Sites Registry.
Streets basemap © OpenStreetMap contributors, via Protomaps; satellite imagery © Esri and partners; aerial ortho imagery © City of Winnipeg (Open Government Licence – Winnipeg).

## Disclaimer

This is a research aid, not an authoritative record. Parcel boundaries,
dimensions, zoning, and historical lineage are derived from open data (and,
for historical layers, simplified display geometry + geometric inference) —
verify against the registered plan, certificate of title, and the zoning
by-law before relying on them.

## License

[MIT](LICENSE) © Jason Schellenberg
