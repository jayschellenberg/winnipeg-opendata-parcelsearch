# Flood layer coverage for Winnipeg: findings

Review date: 2026-12-14. Findings only; no code or data was changed.

## Short answer

The project holds both provincial Designated Flood Areas (DFAs). Neither is the
flood zone that regulates most of Winnipeg. Inside the city the regulated zones
are the Designated Floodway Area and the Designated Floodway Fringe Area, and
the project does not have them. No public map or GIS copy of those zones was
found online.

## What the project has

Files in `web/public/data/flood/`, copied from the Manitoba app.

| Layer | Source | Reaches inside Winnipeg? |
|---|---|---|
| Red River Valley DFA | Province, Water Resources Administration Act s.17 | Only St. Norbert south of the floodway inlet (Turnbull Drive / Red River Drive area) |
| Lower Red River DFA | Province, same Act | No. It starts at the city's north boundary |
| 1-in-200 year flood extent, 13 reaches | Province | The same St. Norbert area, plus the Lower Assiniboine at the west edge |
| 1997, 2009, 2011 flood extents | Province | South edge only |
| Red River Valley Special Management Area | Province, Planning Act | Not checked against the city boundary; its extent spans the city |
| Waterway corridors, 107 m rivers and 76 m creeks | Derived from OpenStreetMap, per the City's Waterway By-law | Yes, city-wide |

How the "inside Winnipeg" column was checked: point queries against the
Province's live DFA and 1-in-200 services. Turnbull Drive and Red River Drive
(St. Norbert) returned Red River Valley DFA and the Red River Basin 1-in-200
reach. Downtown, North Kildonan at the river, and St. Norbert north of the
inlet returned nothing from either layer.

The statement seen in another appraisal report is accurate: Manitoba has two
DFAs, the Red River Valley DFA south of Winnipeg (established June 1979) and
the Lower Red River DFA north of Winnipeg (established September 2011).

## What is missing

### Designated Floodway Area and Floodway Fringe Area

- Set under The City of Winnipeg Charter by the Designated Floodway Fringe Area
  Regulation, Man. Reg. 266/91. The City enforces it.
- Floodway area: no construction except public service works (Charter
  s.158(2) and (3)).
- Floodway fringe area: structures must meet floodproofing criteria tied to the
  Flood Protection Level.
- Section 3 of the regulation defines both areas as those shown on the Interim
  Flood Risk Maps designated February 15, 1980, under the Canada-Manitoba Flood
  Damage Reduction Agreements, "including any amendments thereto", filed at the
  Province's water branch head office in Winnipeg.
- Schedules A, B and C on the City's site are permit forms. The "Schedule
  Illustrations" PDF is three building cross-sections. None of them is a map.
- A 2004 City filing says the same maps also show the primary line of defence
  (primary dikes) and the Flood Protection Level at intervals along the rivers.
  It gives the Flood Protection Level as the 160-year spring flood plus two
  feet of freeboard, equal to 27.8 ft at James Avenue.

### Primary dike line

Not in the project. The Province's Manitoba Dikes service returns only the
Floodway West Dike and the Grand Pointe community dike near the city, not the
City's primary dikes.

## Where the 1980 maps were looked for

No scan or GIS copy was found in any of these:

- City of Winnipeg open data catalogue (searches: flood, floodway, dike, flood
  protection, riverbank, waterway). Only river level and water quality datasets.
- ArcGIS Online, public search and the Manitoba Government organization.
- Open Canada catalogue.
- Two extended web searches.

Where a copy does exist:

- The Province. A provincial paper says the Flood Damage Reduction Program maps
  are available on request. Development Review: mitwaterreview@gov.mb.ca,
  204-945-2121.
- The City. wwd-floodprotection@winnipeg.ca confirms Flood Protection Levels
  and floodway requirements per property.
- Manitoba Legislative Library. It catalogues the 1981 "City of Winnipeg and
  additional zone: interim flood risk mapping study" with the folded 1980 map
  in its back pocket. This is the original and would not show later amendments.

Per-address answer: the City's Development Policy Search takes one address at a
time and requires ticking a disclaimer. The form was not submitted, so it is
not confirmed that its results name the floodway or fringe.

## Smaller points

- **DFA source vintage.** `_meta.json` cites the Manitoba Land Initiative
  shapefiles, which stopped updating in February 2022. The Province now
  publishes a live "Manitoba Designated Flood Areas" service (data last edited
  2025-04-02). Its overall extent matches the project's copy exactly. The
  boundaries were not compared vertex by vertex.
- **Empty reach.** The Little Saskatchewan River feature in
  `flood-1in200.geojson` has no geometry. The Province's service has it.
- **Wording.** `src/lib/floodOverlay.js` and the README say the flood files
  "already cover Winnipeg". Given the table above, that overstates it.
- **No per-parcel flood result.** The Winnipeg app has map overlays and a link
  out to flood.jksmaps.com only.

## Options not taken

1. Request the maps from the City or the Province, or scan the library copy,
   then georeference and digitize a screening layer.
2. Run the City's Development Policy Search for parcels near the rivers and
   stamp each one. Needs a test of a few addresses first.
3. Stopgap: a per-parcel link to the Development Policy Search and a legend
   note that the DFA layers do not regulate inside the city.

## Sources

- Designated Floodway Fringe Area Regulation, M.R. 266/91:
  https://web2.gov.mb.ca/laws/regs/current/266-91.php?lang=en
- Floodway Fringe Area Regulation, City of Winnipeg:
  https://www.winnipeg.ca/building-development/city-planning-design/floodway-fringe-area-regulation
- Designated Flood Areas, Province of Manitoba:
  https://www.gov.mb.ca/mti/wms/permit/designated.html
- City of Winnipeg Flood Protection Infrastructure, 2004 filing:
  https://www.gov.mb.ca/sd/eal/registries/4967floodway/supp/section11.pdf
- Interim flood risk mapping study, Manitoba Legislative Library:
  https://legislativelibrary.mb.catalogue.libraries.coop/eg/opac/record/108544811
- Flood hazard maps in Manitoba: present status and future provincial plans:
  https://nrc-publications.canada.ca/eng/view/ft/?id=00442140-e349-4911-908e-0e091aff5f8c
- Manitoba Designated Flood Areas service:
  https://services.arcgis.com/mMUesHYPkXjaFGfS/arcgis/rest/services/DFA_final/FeatureServer
- Manitoba 1 in 200 Flood Extent Layer:
  https://services.arcgis.com/mMUesHYPkXjaFGfS/arcgis/rest/services/Manitoba_1_in_200_Flood_Layer_v2/FeatureServer
- Manitoba Dikes service:
  https://services.arcgis.com/mMUesHYPkXjaFGfS/arcgis/rest/services/Manitoba_Dikes/FeatureServer
- Development Policy Search:
  https://ppdportal.winnipeg.ca/Permits/PropertyPermitSearch/DevelopmentPolicySearch.jsp
