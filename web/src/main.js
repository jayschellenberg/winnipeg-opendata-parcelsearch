// Entry point. Wires the seven search inputs, the map, and the results table.
//
// Two search flows:
//
//   Legal-description flow (any of Lot/Block/Plan/Description filled,
//   and no assessment-side field filled):
//     1. Live query Survey Parcels (soda.searchSurveyParcels).
//     2. Immediately render survey results to the map and a placeholder
//        table so the user sees something right away.
//     3. In parallel, fetch Assessment Parcels inside the result bbox and
//        join them to the survey parcels via turf.js.
//     4. Re-render the table with the enriched columns (Roll / Address /
//        Zoning).
//     → Map shows Survey Parcels geometry.
//
//   Assessment-first flow (any of Roll # / Address / Zoning filled):
//     1. Live query Assessment Parcels (soda.searchAssessmentParcels) —
//        any provided roll/address/zoning filters are ANDed together.
//     2. Immediately render assessment results to the map and a table
//        with the roll/address/zoning columns filled in.
//     3. In parallel, fetch Survey Parcels inside the result bbox and
//        join them so the lot/block/plan/description columns can be
//        back-filled.
//     4. Re-render the table.
//     → Map shows Assessment Parcels geometry.
//
// If any assessment-side field is filled, the assessment-first flow wins
// and the legal-description fields are ignored — it's the more specific
// query and the two datasets don't share attribute columns so they can't
// be combined in one SoQL where-clause.

import { fetchMlsAreas, setMlsAreasData, setMlsAreasVisible } from './lib/mlsAreas.js';
import { FLOOD_GROUPS } from './lib/flood.js';
import { keyColumnIndexes, pickColumns, provenanceCsvLines, sourceNote } from './lib/csvExtras.js';
import { snapshotRows, snapshotBarsSvg, snapshotSummary, snapshotChanges } from './lib/snapshotValues.js';
import { fetchRollSnapshots, fetchRollNeighbourhood } from './lib/snapshotHistory.js';
import { fetchFloodOverlay, setFloodData, setFloodVisible, floodLegendRows } from './lib/floodOverlay.js';
import { setUnitLabelsVisible } from './lib/unitLabels.js';
import {
  MF_MIN_DU, clampMinDu as clampMfMinDu, mfLegendSteps, setMultiFamilyVisible, setMultiFamilyMinDu,
} from './lib/multiFamily.js';
import './lib/tailwind.css';
import { initChipInput } from './lib/chipInput.js';
import { initInfoIcons } from './lib/infoIcon.js';
import {
  initColumns, applyVisibility as applyColumnVisibility, setMode as setColumnMode,
  setSalesView as setColumnSalesView, orderColumns,
} from './lib/columns.js';
import { formatSqFt } from './lib/format.js';
import { encodeState, decodeState } from './lib/urlState.js';
import { initSidebarTabs, setActiveTab, onTabChange, getActiveTab } from './lib/tabs.js';
// Phone mode: map-first shell + bottom sheet below 768px.
import { initPhoneMode, ensureSheetVisible, isPhone, revealResultCard, setSheetState } from './lib/phoneMode.js';
import { presetRange } from './lib/datePresets.js';
import { initPricePick } from './lib/pricePick.js';
import { readMapLegends, layoutMapLegends, paintMapLegends } from './lib/mapLegend.js';
import {
  buildPermitIndex, findNearestPermit, demoVerdict, describeDemoPermit,
  buildVerdict, describeBuildPermit,
  rollBuildVerdict, describeRollBuilt,
  sabreBuildVerdict, describeSabreBuilt,
  pricedAsLand, describePricedAsLand,
} from './lib/permitEvidence.js';
import { yieldToPaint } from './lib/yieldToPaint.js';
import { judgedVerdict, judgedAssembly, saleJudgement } from './lib/saleJudgements.js';
import { loadRiseLookup, stampRise } from './lib/riseLookup.js';
import { initDataStatusDialog, initStalenessBanner } from './dataStatusDialog.js';
import { initSalesDbPanel } from './salesDbPanel.js';
import { keptParcels, keptBboxMid, keptDistKm } from './lib/keptParcels.js';
import { askClearChoice, stashKept, restoreKept } from './lib/clearChoice.js';
import { initSalesHistory, openSalesHistory, salesHistoryAvailable, sabreLivingAreaByRoll } from './salesHistoryDialog.js';
import bbox from '@turf/bbox';
import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import {
  searchSurveyParcels,
  fetchAssessmentOverlap,
  joinSurveyWithAssessment,
  searchAssessmentParcels,
  searchAssessmentParcelsByRolls,
  fetchDemoPermits,
  fetchBuildPermits,
  searchAssessmentParcelsExpanded,
  fetchStreetNames,
  suggestCivicAddresses,
  fetchSurveyOverlap,
  joinAssessmentWithSurvey,
  fetchCityZoning,
  computePartialSurveyIds,
  enrichAssessmentAddresses,
  enrichAssessmentZoning,
  filterMatchedSurveys,
  filterMatchedAssessments,
  fetchSecondaryPlans,
  fetchInfillGuidelineArea,
  fetchAirportArea,
  fetchDowntownBoundary,
  fetchOurWpgAreas,
  fetchFrequentTransitWalkshed,
  fetchCentrePort,
  fetchDistrictPlanners,
  fetchMallsAndCorridors,
  fetchTrafficVolumes,
  fetchContaminatedSites,
  fetchTransitRoutes,
  fetchTransitStops,
  fetchNeighbourhoods,
  fetchNeighbourhoodClusters,
  fetchWinnipegStreets,
  fetchHistoricalIndex,
  fetchHistoricalLineage,
  fetchHistoricalParcelShard,
  splitRollTokens,
  purgeHistoricalZoningCache,
  fetchZoningAmendments,
  fetchRezoningNotices,
  fetchRezoningNoticePoints,
  fetchRedevelopmentPermits,
  fetchDevelopmentPermits,
  fetchHistoricalResources,
  fetchRollCentroids,
  searchAddresses,
  parcelsOverlap,
} from './soda.js';
import { buildTrafficChange, changeLegendRows } from './lib/trafficChange.js';
import { buildDimensionLabels } from './lib/dimensionLabels.js';
import { historicalTilesUrl, sizeChangeSummaryText } from './lib/historicalTiles.js';
import { historicalSearchUrl, decodeHistoricalSearch } from './lib/historicalSearch.js';
import {
  pointOfRoll, rollsNotInSnapshot, snapshotOnlyHits, indexShardsByRoll, applySnapshotRecord,
  snapshotOnlyFeature, snapshotOnlyNote, createdSinceNote,
} from './lib/asOfSearch.js';
import { historicalSlugify } from './lib/historicalSlug.js';
import {
  ZONING_CHANGE_MODES, buildAmendmentIndex, amendmentCellText, latestAmendmentYear, dmisRecordUrl,
} from './lib/zoningAmendments.js';
import {
  NOTICE_CATEGORIES, DEFAULT_NOTICE_YEARS, cleanNoticeYears, noticeFeatures, bylawFeatures, bylawRolls,
  filterByYears, categoryCounts, DEFAULT_NOTICE_SOURCE, cleanNoticeSource, filterBySource,
  filterByParcels, parcelRangeLabel, noticeCutoff,
} from './lib/publicNoticesLayer.js';
import {
  newPlanPoints, planWindowList, windowColors, LATE_PLAN_COLOR, cleanLotBound, filterByLots, filterByCutoff,
} from './lib/newPlans.js';
import {
  initMap, showResults, setZoningData, setZoningMode, setParcelZoneColoring, flyToFeature,
  setOverlayData, setOverlayVisible, ZONING_PALETTE, setCivicAddresses,
  setDimensions, setDimensionsVisible, setTrafficData, setTrafficVisible,
  setCitywideParcelsVisible, setCitywideSurveyVisible, CITYWIDE_SURVEY_MIN_ZOOM, surveyTilesUrl, setDwellingUnitsVisible, probeCitywideParcels, parcelTilesUrl,
  setContamData, setContamVisible, setWaterInfluenceVisible,
  setSubjectData, setSubjectRadiusData, setSalesPointsData, SUBJECT_RED, setKeptData, setKeptFocus, updateKeptFocusLines,
  setParcelNumberData, setParcelNumbersVisible, setResultPin, setSubjectPerimeter, setCommunityMask,
  setHistoricalTileSnapshot, setHistoricalVisible, setHistoricalLineageProvider,
  setHistoricalZoningVisible,
  setZoningAmendments, setZoningChangesVisible,
  setPublicNoticesData, setPublicNoticesVisible,
  setRedevPermitsData, setRedevPermitsVisible, setRedevAreaData, setFlowHistoryProvider,
  setDevPermitsData, setHeritageData,
  setNewPlansData, setNewPlansVisible, setMapHoverEnabled, setNewCondosData, setNewCondosVisible, setNewCondosKind,
  setClusterSelection, wireClusterPicker,
} from './map.js';
import {
  getShapes as getMapShapes,
  resetShapesSilently,
  onShapesChanged,
} from './drawShapes.js';
// Aliased: main.js already has its own featureCentroid for the sales-tab
// subject distance, which returns a [lon, lat] ARRAY from the
// centroid_lat/lon properties only. The shape-filter pair returns
// {lng, lat} and reads real geometry — different contracts, kept apart.
import {
  passesShapeFilter,
  featureCentroid as shapeFeatureCentroid,
  rowCentroid as shapeRowCentroid,
} from './lib/shapeFilter.js';
import { parseSalesText, describeHeaderProblem } from './lib/salesImport.js';
import { initSalesPasteImport } from './lib/salesPasteImport.js';
import { showLocationMapPanel } from './lib/locationMapPanel.js';
import { waitForMapIdle, MapRenderTimeoutError } from './lib/snapshotCapture.js';
import { BASE_MAPS, locateOnMap, renderLocationMap, clusterOnMap } from './lib/locationMap.js';
import { buildClusterBaseMap, clustersAt } from './lib/clusterMap.js';
import { routesInBounds } from './lib/transitLegend.js';
import { haversineMeters, drawScaleBar, drawNorthArrow, framedBounds, frameWidthM, localDateStamp } from './lib/mapFurniture.js';
import { suggestMerges, applyMerges, packBaseName, uniqueName, boxGapMeters } from './lib/parcelPackGroups.js';
import { buildStoreZip } from './lib/zipStore.js';
import { packFilesAs, pngBytesToJpeg, jpgName } from './lib/packImageFormat.js';
import { clusterPinPoints } from './lib/pinClusters.js';
import { assessmentPerDu } from './lib/assessmentRates.js';
import { initParcelListImport } from './lib/parcelListImport.js';
import {
  buildClusterIndex, clusterForFeature, clusterForPoint, nearestCluster, clusterForPointOrNearest,
} from './lib/clusters.js';
import {
  REDEV_CATEGORIES, DEFAULT_REDEV_HOMES, DEFAULT_REDEV_FOCUS, DEFAULT_REDEV_AREA, cleanRedevYears, cleanRedevHomes,
  cleanRedevFocus, cleanRedevArea, redevAreaParts, redevFocusGroups, redevFocusCategories, redevFetchSince, permitEvents, developingNeighbourhoods, redevFeatures, filterRedev, summariseRedev,
  redevSummaryText, distanceKm as redevDistanceKm,
} from './lib/redevelopmentPermits.js';
import {
  DEV_PERMIT_KINDS, DEFAULT_DEV_PERMIT_SHOW, cleanDevPermitShow, devPermitFeatures, filterDevPermits, devPermitCounts,
} from './lib/developmentPermits.js';
import {
  HERITAGE_KINDS, DEFAULT_HERITAGE_SHOW, cleanHeritageShow, heritageFeatures, filterHeritage, heritageCounts,
} from './lib/historicalResources.js';
import { filterCondosByYears, condoSinceYear, NEW_CONDO_SINCE } from './lib/newCondos.js';
import { createMultiSelectFilter } from './lib/multiSelectFilter.js';
import { createStreetSuggest, buildStreetIndex, isExactStreetPick } from './lib/streetSuggest.js';
import { createMapAddressSearch } from './lib/mapAddressSearch.js';
import {
  parseBound, passesSizeFilter, normalizeStreetQuery, passesStreetFilter,
  passesPriceFilter,
  saleZoningCodes, passesZoningFilter,
  groupSaleType, passesSaleTypeFilter, isVacantUseCode, isLandSetUseCode, saleUseCodeOf,
  resolveMixedSales,
  groupSpreadKm, isFarFlung,
  passesClusterFilter,
  saleClusterOf, OUTSIDE_CITY_CLUSTER,
  parseRadiusKm,
  passesRadiusFilter,
  csvGroupSaleType, passesPreJoinSaleTypeFilter,
  saleBuildingSf, saleYearBuilt, passesRange,
  condoSaleGroups, passesCondoFilter, passesGroupSizeFilter, passesSaleToAsmtCap,
  rateOutlierBounds,
} from './lib/salesFilters.js';
import {
  assignCategoryColors, colorForSlot, legendRows,
} from './lib/categoryColors.js';
import { radiusCircleFc } from './lib/radiusCircle.js';
import {
  DEFAULT_TRAFFIC_SOURCE, cleanTrafficSource, sourceYear, fetchTrafficFlow, fetchAllTrafficFlow, flowHistory,
} from './lib/trafficFlowMap.js';
import { waterOf, waterLoaded, waterColor, waterSortRank } from './lib/water.js';
import { normalizeRoll, dedupAndGroupSales, buildSaleFeatures, saleKey } from './lib/sales.js';
import { createSalesWaterfall, waterfallSaleId } from './lib/salesWaterfall.js';
import {
  saleCategory, pucsName, pucsCode, PUCS_CATEGORY_ORDER, UNCLASSIFIED_CATEGORY,
  pucsFilterOptions, pucsFilterCodes, pucsFilterLabel, shownSaleUseCode,
} from './lib/pucs.js';
import { assessmentUrl } from './lib/links.js';   // walkscoreUrl/floodToolUrl used only inside registry render functions now
import { properCaseAddress } from './lib/addressFormat.js';
import { COLUMNS, csvSchemaForMode, buildThead, columnCellClasses, setCompTagText } from './lib/columnsRegistry.js';
import {
  COMP_TAGS_KEY, EXCL_REASONS_KEY, EXCLUSION_REASONS, normalizeTags, normalizeReasons, saleTagKey,
  toggleTag, tagNumber, tagDescriptions,
} from './lib/compTags.js';
import { saleTagInput } from './lib/salesCharts.js';
import { assignParcelSeq, clearParcelSeq } from './lib/parcelNumbering.js';
import { PILL_SPECS, modeFromChecked, checkedFromMode } from './lib/pillBinding.js';
import { salesFilterChips, salesFilterChipText } from './lib/salesFilterChips.js';
import {
  serializeCriteria, parseCriteria, describeCriteria,
  SCALAR_FIELDS, LIST_FIELDS, FLAG_FIELDS,
} from './lib/searchCriteria.js';
import { buildJob, parseJob, jobFileName, salesFingerprint, salesMatch } from './lib/jobFile.js';
import { packFileStem } from './lib/packFileName.js';
import {
  addRecentJob, listRecentJobs, getRecentJob, clearRecentJobs, recentJobsAvailable,
} from './lib/recentJobs.js';
// Cell-value formatters still used by the parcel-summary card (not table cells).
// The DOM constructors td/badgeTd/linkTd/etc are consumed inside the registry
// render functions and never need to be imported here.
import { stripZoningCode, formatPct, formatDollars, formatCoord } from './lib/cells.js';
import { openPermitsDialog } from './permitsDialog.js';
import { showBuildStamp, buildStampText } from './lib/buildStamp.js';
import {
  obliqueViewerUrl, viewerWindowFeatures, grabDisplayFrame, captureErrorMessage,
  surfaceWarning, heldForSubject, obliqueFileBase, obliqueListingNote, OBLIQUE_CREDIT,
} from './lib/obliqueCapture.js';
import { wireAerialCompare } from './aerialCompareDialog.js';
import { wireAerialSwipe } from './aerialSwipeDialog.js';
// The commit + build time after the title, to tell which build Vercel serves.
showBuildStamp();

const $lot = document.getElementById('lot');
const $block = document.getElementById('block');
const $plan = document.getElementById('plan');
const $desc = document.getElementById('desc');
const $roll = document.getElementById('roll');
const $addressFrom = document.getElementById('address-from');
const $addressTo = document.getElementById('address-to');
const $addressStreet = document.getElementById('address-street');
const $zoning = document.getElementById('zoning');
// Property use (PUCS) filter — a drop-down of whole categories and single
// codes, built from lib/pucs.js so it can never offer a code the filter
// cannot resolve (Jason, 2026-10-07).
const $pucsFilter = document.getElementById('pucs-filter');
if ($pucsFilter) {
  for (const { group, options } of pucsFilterOptions()) {
    const og = document.createElement('optgroup');
    og.label = group;
    for (const { value, label } of options) og.appendChild(new Option(label, value));
    $pucsFilter.appendChild(og);
  }
}
const $suite = document.getElementById('suite');
const $condoUnit = document.getElementById('condo-unit');
const $condoPlan = document.getElementById('condo-plan');
const $duMode = document.getElementById('du-mode');
const $waterFront = document.getElementById('water-front');
const $waterNear  = document.getElementById('water-near');
const $duMin = document.getElementById('du-min');
const $search = document.getElementById('search');
const $clear = document.getElementById('clear');
const $export = document.getElementById('export');
// The Sales tab's own Export button. A second element rather than a moved
// one so the Property tab's action row is untouched; both drive the same
// exportCsv, which already picks its schema off body.sales-mode.
const $salesExport = document.getElementById('sales-export');
const $zoningToggle = document.getElementById('zoning-toggle');
const $trafficToggle = document.getElementById('traffic-toggle');
const $surveyToggle = document.getElementById('survey-toggle');
const $assessToggle = document.getElementById('assess-toggle');
const $secondaryPlansToggle = document.getElementById('secondary-plans-toggle');
const $infillToggle         = document.getElementById('infill-toggle');
const $airportToggle        = document.getElementById('airport-toggle');
const $ourWpgToggle         = document.getElementById('ourwpg-toggle');
const $downtownToggle       = document.getElementById('downtown-toggle');
const $transitWalkshedToggle = document.getElementById('transit-walkshed-toggle');
const $centrePortToggle     = document.getElementById('centreport-toggle');
const $districtPlannersToggle = document.getElementById('district-planners-toggle');
const $mallsCorridorsToggle = document.getElementById('malls-corridors-toggle');
const $dimensionsToggle     = document.getElementById('dimensions-toggle');
const $allParcelsToggle     = document.getElementById('all-parcels-toggle');
const $allSurveyToggle      = document.getElementById('all-survey-toggle');
const $dwellingUnitsToggle  = document.getElementById('dwelling-units-toggle');
const $mfToggle             = document.getElementById('mf-toggle');
const $mfMinDu              = document.getElementById('mf-min-du');
const $mfLegend             = document.getElementById('mf-legend');
const $contamToggle         = document.getElementById('contam-toggle');
const $publicNoticesToggle  = document.getElementById('public-notices-toggle');
const $redevToggle          = document.getElementById('redev-toggle');
const $redevFocus           = document.getElementById('redev-focus');
const $redevArea            = document.getElementById('redev-area');
const $redevHomes           = document.getElementById('redev-homes');
const $devPermitsToggle     = document.getElementById('dev-permits-toggle');
const $devPermitsShow       = document.getElementById('dev-permits-show');
const $heritageToggle       = document.getElementById('heritage-toggle');
const $heritageShow         = document.getElementById('heritage-show');
const $publicNoticesYears   = document.getElementById('public-notices-years');
const $publicNoticesSource  = document.getElementById('public-notices-source');
const $publicNoticesParcelsMin = document.getElementById('public-notices-parcels-min');
const $publicNoticesParcelsMax = document.getElementById('public-notices-parcels-max');
const $newPlansToggle       = document.getElementById('new-plans-toggle');
const $newCondosToggle      = document.getElementById('new-condos-toggle');
const $newCondosKind        = document.getElementById('new-condos-kind');
const $newPlansLotsMin      = document.getElementById('new-plans-lots-min');
const $newPlansLotsMax      = document.getElementById('new-plans-lots-max');
const $newPlansYears        = document.getElementById('new-plans-years');
const $mlsToggle            = document.getElementById('mls-toggle');
const $floodDfaToggle = document.getElementById('flood-dfa-toggle');
const $floodSmaToggle = document.getElementById('flood-sma-toggle');
const $floodF200Toggle = document.getElementById('flood-f200-toggle');
const $floodHistToggle = document.getElementById('flood-hist-toggle');
const $floodCorridorToggle = document.getElementById('flood-corridor-toggle');
const $unitLabelsToggle     = document.getElementById('unit-labels-toggle');
const $floodLegend          = document.getElementById('flood-legend');
// Flood groups whose file has been fetched this session. A Set, not a
// flag per group: the five toggles share one handler.
const floodLoaded = new Set();
const FLOOD_BUTTONS = { dfa: $floodDfaToggle, sma: $floodSmaToggle, f200: $floodF200Toggle, hist: $floodHistToggle, corridor: $floodCorridorToggle };
const $transitToggle        = document.getElementById('transit-toggle');
const $neighbourhoodsToggle = document.getElementById('neighbourhoods-toggle');
const $streetsToggle        = document.getElementById('streets-toggle');
const $count = document.getElementById('count');
const $tbody = document.querySelector('#results tbody');

// Populate the (empty) #results thead row from the column registry.
// MUST run before the sort-handler wiring loop below (which calls
// querySelectorAll('#results th[data-col]')) — otherwise no handlers
// would be attached to the dynamically-built ths.
buildThead(document.querySelector('#results thead tr'));
wireRowSelection();   // header tick-all + delegated row boxes (needs the thead)
wireCompStars();      // the comp star column's clicks and tag menu
wireRollSummary();    // toolbar: total land area + Copy rolls (joined by |)

const $mapEl = document.getElementById('map');
const $staticMapBtn = document.getElementById('static-map-btn');
// The Capture Map panel: preview + Include legend + Copy / Download.
const $captureModal      = document.getElementById('map-capture-modal');
const $captureImg        = document.getElementById('map-capture-img');
const $captureNote       = document.getElementById('map-capture-note');
const $captureLegend     = document.getElementById('map-capture-legend');
const $captureCopy       = document.getElementById('map-capture-copy');
const $captureDownload   = document.getElementById('map-capture-download');
const $captureDownloadJpg = document.getElementById('map-capture-download-jpg');
const CAPTURE_LEGEND_KEY = 'wpgps.captureLegend';
const $captureFurniture  = document.getElementById('map-capture-furniture');
const CAPTURE_FURNITURE_KEY = 'wpgps.captureFurniture';
const $addendaPackBtn    = document.getElementById('addenda-pack-btn');
// The Location Map pop-up: lib/locationMapPanel.js renders into its body.
const $locationMapModal  = document.getElementById('location-map-modal');
const $locationMapOutput = document.getElementById('location-map-output');
// Every Capture Map image is exactly this size: 6.5 x 3.5 in at 300 dpi, the
// same as the Sales Charts PNGs and the Manitoba app (Jason, 2026-10-07). The
// on-screen map is the same shape, and the capture redraws it at a higher
// pixel ratio rather than upscaling, so a small laptop map still gives a
// sharp full-size image.
const CAPTURE_W = 1950;
const CAPTURE_H = 1050;
// The raw (legend-free, credit-free) frame of the last capture, kept so the
// panel's "Include legend" box can recompose without re-shooting the map.
let captureFrame = null;
// True while a capture is composing. Declared up here because
// updateLegendAvailability() runs at init, well before generateStaticMap's
// definition further down. The capture button is disabled for the duration
// so a second click (or Alt+C) can't start one on top of the first.
let captureInFlight = false;
// Parcel Pack run state (see the Parcel Pack section). Declared up here
// because renderCount -> updateParcelPackButton can run during init.
let parcelPackRunning = false;
let parcelPackAbort = false;
// How long a capture waits for the map to go idle before shooting the frame
// that is on screen. 'idle' never fires while any source is stuck loading,
// so an unbounded wait hangs the button; waitForMapIdle counts visible time.
const STATIC_MAP_IDLE_TIMEOUT_MS = 6000;
const $zoningLegend = document.getElementById('zoning-legend');
const $infillLegend = document.getElementById('infill-legend');
const $airportLegend = document.getElementById('airport-legend');
const $ourWpgLegend = document.getElementById('ourwpg-legend');
const $downtownLegend = document.getElementById('downtown-legend');
const $transitWalkshedLegend = document.getElementById('transit-walkshed-legend');
const $centrePortLegend = document.getElementById('centreport-legend');
const $trafficLegend = document.getElementById('traffic-legend');
const $trafficSource = document.getElementById('traffic-source');
const $historicalToggle = document.getElementById('historical-toggle');
const $historicalDate   = document.getElementById('historical-date');
const $historicalBanner = document.getElementById('historical-banner');
const $numberingToggle  = document.getElementById('numbering-toggle');
const $numberingRow     = document.getElementById('numbering-row');
const $numberingOrderToggle = document.getElementById('numbering-order-toggle');
const $numberingOrderLabel  = document.getElementById('numbering-order-label');
const $pinToggle        = document.getElementById('pin-toggle');
const $pinRow           = document.getElementById('pin-row');
const $locatorPillRow   = document.getElementById('locator-pill-row');
const $hoverToggle      = document.getElementById('hover-toggle');

const EMPTY_FC = { type: 'FeatureCollection', features: [] };

// Most recent table rows, kept around for CSV export. When a drawn-shape
// area filter is active this holds the NARROWED set — export, sort and
// the map all follow the table.
let currentRows = [];

// The unfiltered row set most recently handed to renderTable. Erasing a
// shape re-runs the filter against this instead of re-searching, and a
// search/enrichment re-render that lands while shapes are drawn narrows
// consistently because renderTable is the single funnel.
let fullRows = [];

// ---------- Row selection (Manitoba pattern, ported 2026-09-14) ----------
//
// Opt-OUT and transient: every row arrives ticked, and unticking one drops
// it from the map, the CSV export and the charts for THIS session only. The
// row stays on the grid, dimmed and struck through, because a culled comp
// you cannot see is a comp you cannot put back. Nothing is persisted and
// nothing rides in the URL — a cull belongs to the job in front of you,
// and a remembered exclusion is the silent-row-dropping bug the far-flung
// exclusion turned out to be in the Manitoba app (2026-09-13).
//
// Keyed per ROW, not per parcel: a parcel that sold twice is two comps and
// must be cullable one at a time, so the key carries the sale instrument.
let deselectedRowKeys = new Set();

/** Identity of one grid row: the assessment roll plus which of its sales
 *  this is (instrument, then date, as the tie-break); a survey-only row
 *  keys on the survey id. '' when neither side can be named. */
function rowSelKey(row) {
  const a = row?.assess?.properties;
  const s = row?.survey?.properties;
  if (a?.roll_number != null && a.roll_number !== '') {
    return `a:${a.roll_number}#${a._saleInstrument ?? ''}|${a._saleDate ?? ''}`;
  }
  if (s?.id != null) return `s:${s.id}`;
  return '';
}

/** Stamp `_selKey` on BOTH of a row's feature property objects, so the
 *  registry's select cell can name the row and setParcels can filter the
 *  survey and assessment features alike. Runs over the whole set, not just
 *  the drawn rows. */
function stampRowSelKeys(rows) {
  for (const r of rows || []) {
    const key = rowSelKey(r);
    if (r?.assess?.properties) {
      r.assess.properties._selKey = key;
      // The comp star's key (lib/compTags.js): the sale's instrument. '' on
      // a property row, which then draws no star.
      r.assess.properties._compKey = rowCompKey(r);
    }
    if (r?.survey?.properties) r.survey.properties._selKey = key;
  }
}

function rowIsSelected(row) {
  const key = rowSelKey(row);
  return !key || !deselectedRowKeys.has(key);
}

/** How many of `rows` (default: the current rows) are culled. Computed,
 *  never stored, so it cannot disagree with the boxes on screen. */
function deselectedCount(rows) {
  if (deselectedRowKeys.size === 0) return 0;
  return (rows || currentRows).filter((r) => !rowIsSelected(r)).length;
}

/** Drop culled features from a FeatureCollection. Keeps any feature that
 *  carries no `_selKey` (a set that was never rendered) so a missing stamp
 *  fails open rather than blanking the map. */
function filterFcBySelection(fc) {
  if (deselectedRowKeys.size === 0 || !fc?.features?.length) return fc;
  return {
    ...fc,
    features: fc.features.filter((f) => {
      const k = f?.properties?._selKey;
      return !k || !deselectedRowKeys.has(k);
    }),
  };
}

/** The "· N unticked, hidden from …" clause both count lines append. */
function selectionSuffix() {
  const culled = deselectedCount(currentRows);
  if (culled === 0) return '';
  const where = document.body.classList.contains('sales-mode') ? 'map/export/charts' : 'map/export';
  return ` · ${culled} unticked, hidden from ${where}`;
}

/**
 * Warn before an action that will silently carry fewer rows than the grid
 * shows. Returns true to proceed. Asked on the user-initiated export and
 * the Charts button only — the further a cull travels, the more places a
 * number can quietly change.
 */
function confirmCulledExport(culled, total, what) {
  const rowWord = culled === 1 ? 'row is' : 'rows are';
  return window.confirm(
    `${culled} of ${total} ${rowWord} unticked and will be EXCLUDED from this ${what}.\n\n`
    + 'Tick them back on in the grid first if you want them included.\n\n'
    + 'Continue without them?',
  );
}

// ---------- Comparables, Land Sets and exclusion reasons ----------
//
// Ported from the Manitoba app (2026-12-02). The star IS the numbered comp:
// starring a sale makes it the next comparable (★1, ★2…), unstarring takes it
// off and renumbers the rest; right-click or Alt-click opens a menu that adds
// it to Land Set 1 or 2 as well. An untick in Sales Analysis asks (optionally)
// why the sale is out. Both stores are lib/compTags.js's localStorage keys,
// shared with the Sales Charts page, which shows the numbers, reorders them
// and lists the reasons; each page follows the other through the storage
// event.
//
// WINNIPEG DIFFERENCE: Manitoba stars a PARCEL (a favourites set that also
// drives a starred-only export and Route Starred) and keeps it in step with
// the sale's comp tag. Winnipeg has neither of those, so the star here is
// the comp tag alone: one store, nothing to keep in step, and no "Number
// starred" button for stars made before the two were joined. A tag is keyed
// on the sale's instrument number (lib/compTags.js says why).
function readCompTags() {
  try { return normalizeTags(JSON.parse(localStorage.getItem(COMP_TAGS_KEY) || 'null')); } catch { return normalizeTags(null); }
}
function readExclReasons() {
  try { return normalizeReasons(JSON.parse(localStorage.getItem(EXCL_REASONS_KEY) || 'null')); } catch { return {}; }
}
let compTags = readCompTags();
let exclReasons = readExclReasons();
function saveCompTags(next) {
  compTags = next;
  try { localStorage.setItem(COMP_TAGS_KEY, JSON.stringify(next)); } catch { /* private mode */ }
  repaintStars();
}
function saveExclReason(key, text) {
  const t = String(text ?? '').trim().slice(0, 200);
  exclReasons = { ...exclReasons };
  if (t) exclReasons[key] = t; else delete exclReasons[key];
  try { localStorage.setItem(EXCL_REASONS_KEY, JSON.stringify(exclReasons)); } catch { /* private mode */ }
}
/** The comp-tag key of a grid row's sale; '' off the Sales tab. */
function rowCompKey(row) {
  const a = row?.assess?.properties;
  if (!a || !a._saleInstrument) return '';
  return saleTagKey(saleTagInput(a)) || '';
}
/** The facts a tag remembers, for listing it once its sale is filtered out. */
function rowCompRec(row) {
  return saleTagInput(row?.assess?.properties || {});
}
/** "Comp #2 · Land Set 1 #1" — the CSV's Comp Tag column. */
setCompTagText((key) => (key ? tagDescriptions(compTags, key).join(' · ') : ''));

/** Draw one star from the tags: ★3 for the third comp, ☆ otherwise, with any Land Set places after. */
function paintStar(btn) {
  const key = btn.dataset.compKey;
  const n = tagNumber(compTags, 'comps', key);
  const sets = [['set1', 'L1'], ['set2', 'L2']]
    .map(([list, short]) => { const k = tagNumber(compTags, list, key); return k ? `${short}-${k}` : null; })
    .filter(Boolean);
  btn.textContent = (n ? `★${n}` : '☆') + (sets.length ? ` ${sets.join(' ')}` : '');
  btn.classList.toggle('active', !!n);
  btn.classList.toggle('in-set', !n && sets.length > 0);
  btn.setAttribute('aria-pressed', String(!!n));
  const tags = tagDescriptions(compTags, key);
  btn.title = `${tags.length ? `${tags.join(' · ')} — ` : ''}`
    + (n ? 'Click to remove from the comparables.' : 'Star — make this sale the next numbered comparable (shown on the Sales Charts too).')
    + ' Right-click (or Alt-click) for Land Sets.';
  btn.closest('tr')?.classList.toggle('starred', !!n);
}
function repaintStars() {
  for (const el of document.querySelectorAll('#results button.comp-star')) paintStar(el);
}

/** Tooltip for a row's tick box: the exclusion reason once it is unticked. */
function paintSelectBox(box) {
  const reason = !box.checked && box.dataset.compKey ? exclReasons[box.dataset.compKey] : '';
  box.title = reason
    ? `Excluded: ${reason}. Tick to include this sale again.`
    : 'Show this row on the map, in the CSV export and in the charts. Unticking hides it from all three for this session.';
}

/**
 * The grid's tag menu: Comparable, Land Set 1 and Land Set 2 for one sale,
 * each a toggle that says what a click will do. Escape or a click elsewhere
 * closes it.
 */
let tagMenu = null;
function closeTagMenu() {
  if (!tagMenu) return;
  document.removeEventListener('pointerdown', tagMenu.onDoc, true);
  document.removeEventListener('keydown', tagMenu.onKey, true);
  tagMenu.el.remove();
  tagMenu = null;
}
function openTagMenu(anchor, key, rec) {
  closeTagMenu();
  const el = document.createElement('div');
  el.className = 'tag-menu';
  el.setAttribute('role', 'menu');
  for (const [list, name] of [['comps', 'Comparable'], ['set1', 'Land Set 1'], ['set2', 'Land Set 2']]) {
    const n = tagNumber(compTags, list, key);
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', 'menuitemcheckbox');
    b.setAttribute('aria-checked', String(!!n));
    b.className = n ? 'is-on' : '';
    b.textContent = n ? `✓ ${name} #${n} — remove` : `Add as ${name} #${compTags[list].length + 1}`;
    b.addEventListener('click', () => {
      saveCompTags(toggleTag(compTags, list, key, rec));
      closeTagMenu();
    });
    el.appendChild(b);
  }
  document.body.appendChild(el);
  const r = anchor.getBoundingClientRect();
  el.style.left = `${Math.max(8, Math.min(window.innerWidth - el.offsetWidth - 8, r.left))}px`;
  el.style.top = `${Math.max(8, Math.min(window.innerHeight - el.offsetHeight - 8, r.bottom + 4))}px`;
  const onDoc = (ev) => { if (!el.contains(ev.target)) closeTagMenu(); };
  const onKey = (ev) => { if (ev.key === 'Escape') { ev.preventDefault(); closeTagMenu(); anchor.focus(); } };
  tagMenu = { el, onDoc, onKey };
  document.addEventListener('pointerdown', onDoc, true);
  document.addEventListener('keydown', onKey, true);
  el.querySelector('button')?.focus();
}

/** The grid row a star or a tick box belongs to, from its row key. */
function gridRowOf(el) {
  const key = el?.dataset?.compKey;
  if (!key) return null;
  return currentRows.find((r) => r.assess?.properties?._compKey === key) || null;
}

/**
 * The exclusion-reason popover beside an unticked box: a suggestion or free
 * text, Enter or Save to keep it, Escape or Skip to leave it blank. Clicking
 * away keeps whatever was typed. Either way the row stays unticked — the
 * reason is optional.
 */
let reasonPrompt = null;
function closeReasonPrompt(save) {
  if (!reasonPrompt) return;
  const { el, input, key, box, onDoc } = reasonPrompt;
  reasonPrompt = null;
  document.removeEventListener('pointerdown', onDoc, true);
  if (save) saveExclReason(key, input.value);
  el.remove();
  paintSelectBox(box);
}
function openReasonPrompt(box, key) {
  closeReasonPrompt(true);
  const el = document.createElement('div');
  el.className = 'excl-reason-pop';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', 'Why exclude this sale?');
  const label = document.createElement('label');
  label.textContent = 'Why exclude this sale? (optional)';
  const input = document.createElement('input');
  input.type = 'text';
  input.maxLength = 200;
  input.placeholder = 'Pick or type a reason';
  input.value = exclReasons[key] || '';
  const listId = 'excl-reason-suggestions';
  if (!document.getElementById(listId)) {
    const dl = document.createElement('datalist');
    dl.id = listId;
    for (const r of EXCLUSION_REASONS) {
      const o = document.createElement('option');
      o.value = r;
      dl.appendChild(o);
    }
    document.body.appendChild(dl);
  }
  input.setAttribute('list', listId);
  label.appendChild(input);
  const actions = document.createElement('div');
  actions.className = 'excl-reason-actions';
  const skip = document.createElement('button');
  skip.type = 'button';
  skip.textContent = 'Skip';
  const save = document.createElement('button');
  save.type = 'button';
  save.className = 'primary';
  save.textContent = 'Save';
  actions.append(skip, save);
  el.append(label, actions);
  document.body.appendChild(el);
  const r = box.getBoundingClientRect();
  el.style.left = `${Math.max(8, Math.min(window.innerWidth - el.offsetWidth - 8, r.right + 8))}px`;
  el.style.top = `${Math.max(8, Math.min(window.innerHeight - el.offsetHeight - 8, r.top - 6))}px`;
  const onDoc = (ev) => { if (!el.contains(ev.target)) closeReasonPrompt(true); };
  reasonPrompt = { el, input, key, box, onDoc };
  document.addEventListener('pointerdown', onDoc, true);
  skip.addEventListener('click', () => closeReasonPrompt(false));
  save.addEventListener('click', () => closeReasonPrompt(true));
  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') { ev.preventDefault(); closeReasonPrompt(true); }
    else if (ev.key === 'Escape') { ev.preventDefault(); closeReasonPrompt(false); }
  });
  input.focus();
}

/** Star clicks and the tag menu, for every row present and future. */
function wireCompStars() {
  $tbody.addEventListener('click', (e) => {
    const btn = e.target instanceof Element ? e.target.closest('button.comp-star') : null;
    if (!btn) return;
    e.stopPropagation();   // the <tr> click would fly the map
    const key = btn.dataset.compKey;
    const rec = rowCompRec(gridRowOf(btn));
    if (e.altKey) { openTagMenu(btn, key, rec); return; }
    saveCompTags(toggleTag(compTags, 'comps', key, rec));
  });
  $tbody.addEventListener('contextmenu', (e) => {
    const btn = e.target instanceof Element ? e.target.closest('button.comp-star') : null;
    if (!btn) return;
    e.preventDefault();
    e.stopPropagation();
    openTagMenu(btn, btn.dataset.compKey, rowCompRec(gridRowOf(btn)));
  });
}

window.addEventListener('storage', (e) => {
  if (e.key === COMP_TAGS_KEY) {
    compTags = readCompTags();
    repaintStars();
  } else if (e.key === EXCL_REASONS_KEY) {
    exclReasons = readExclReasons();
    for (const box of document.querySelectorAll('#results input.row-select')) paintSelectBox(box);
  }
});

/**
 * The unmatched-sales drawer under the Sales Analysis count (ported from the
 * Manitoba app, 2026-12-02): every sale in the CSV that did not reach the
 * analysis whole, with the reason, and a CSV of them. Two Winnipeg buckets:
 * a row with no Parcel ID or Instrument Number (never grouped, never shown),
 * and a sale whose roll is not on the live assessment roll (d4mq-wa44) —
 * still on the grid, but with no parcel to draw or assessment to compare.
 * Manitoba's own buckets (blank or unrecognised municipality, roll not in
 * Roll_Entry) do not arise here. Held in the DOM only; an empty list hides it.
 */
function renderUnmatchedPanel(list) {
  const $panel = document.getElementById('unmatched-panel');
  const $summary = $panel?.querySelector('.unmatched-summary');
  const $body = $panel?.querySelector('.unmatched-table tbody');
  const $download = document.getElementById('unmatched-download');
  if (!$panel || !$summary || !$body || !$download) return;
  if (!list || !list.length) {
    $panel.hidden = true;
    $body.textContent = '';
    return;
  }
  $summary.textContent = `${list.length} unmatched sale record${list.length === 1 ? '' : 's'} — click to expand`;
  $body.textContent = '';
  for (const u of list) {
    const tr = document.createElement('tr');
    for (const v of [u.roll, u.instrument, u.saleDate, u.price, u.address, u.reason]) {
      const td = document.createElement('td');
      td.textContent = v ?? '';
      tr.appendChild(td);
    }
    $body.appendChild(tr);
  }
  $panel.hidden = false;
  $download.onclick = () => downloadUnmatchedCsv(list);
}

function downloadUnmatchedCsv(list) {
  if (!Array.isArray(list) || !list.length) return;
  const lines = [['Roll Number', 'Instrument Number', 'Sale Date', 'Sold Price', 'Address', 'Reason'].map(csvCell).join(',')];
  for (const u of list) lines.push([u.roll, u.instrument, u.saleDate, u.price, u.address, u.reason].map(csvCell).join(','));
  downloadLocationBlob(new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' }),
    `winnipeg-unmatched-sales-${nowStamp()}.csv`);
}

/** The drawer's rows for the sales just built: the dropped CSV rows, then
 *  the sales whose roll has no live record. */
function unmatchedSaleRecords(finalFeatures) {
  const out = [...(salesData?.droppedRows || [])];
  for (const f of finalFeatures || []) {
    const p = f.properties || {};
    if (!p._noLiveMatch) continue;
    out.push({
      roll: p._saleRoll || p.roll_number || '',
      instrument: p._saleInstrument || '',
      saleDate: p._saleDate || '',
      price: p._salePrice != null ? String(p._salePrice) : '',
      address: [p._saleStreetNumber, p._saleStreetName].filter(Boolean).join(' '),
      reason: 'Roll not on the live assessment roll (d4mq-wa44): no parcel to map, no assessment to compare',
    });
  }
  return out;
}

// Counts behind the "· X of Y shown (area filter)" clause setCount appends.
let shapeShown = 0;
let shapeTotal = 0;
// "Number parcels" (under the active tab's action row). `numberingOn` is
// the user's choice; `numberable` is whether the current result set has
// more than one numbered subject. Numbers only appear when both hold — a
// lone "1" on a single parcel is noise, and the checkbox itself stays
// hidden until it would do something.
let numberingOn = false;
let numberable = false;
// "Locator: Pin" — Google-style pins in place of the parcel shapes, which
// vanish at the cluster or city zoom. Since 2026-11-25 (the Manitoba app's
// form) it covers several parcels too: one pin per group of parcels that sit
// together (lib/pinClusters.js), so a two-lot subject at city zoom reads as
// one pin. `pinOn` is the user's choice (kept while hidden, like
// numberingOn); `pinPoints` are the pins for the parcels on the map ([] when
// there are none), and `pinFeatureCount` how many parcels they stand for.
let pinOn = false;
let pinPoints = [];
let pinFeatureCount = 0;
// "Entry order" beside it — number in the order the rolls were ENTERED
// rather than by roll number. Opt-in, and only offered when the result
// set on screen came from an entered list: the Roll # chips (property) or
// the pasted / uploaded rows (sales). Each side keeps its own
// `{ byRoll, rollCount }` so a sales filter re-run after a property search
// still numbers the sales set in its own order; enteredRollOrder() picks
// by mode. Like numberingOn, the choice survives while it is hidden.
let numberingEntryOrder = false;
let propertyRollOrder = null;
let salesRollOrder = null;
// Unfiltered FCs most recently pushed through setParcels, so a shape
// change can re-narrow them without re-searching.
let lastFullSurveyFc = { type: 'FeatureCollection', features: [] };
let lastFullAssessFc = { type: 'FeatureCollection', features: [] };
// Count messages WITHOUT the area-filter clause, so a shape change can
// re-render each line without the caller handing the base text back.
// Declared up here rather than beside setCount/setSalesCount because
// wireSalesTab() calls setSalesCount during module evaluation — a `let`
// further down the file is still in its temporal dead zone at that point.
let lastCountBase = '';
let lastSalesCountBase = '';
let lastSalesCountError = false;
// Recent sales uploads — see the Recent-uploads section further down.
// Up here for the same temporal-dead-zone reason: wireSalesTab() calls
// populateRecentUploads() during module evaluation.
const RECENT_STORAGE_KEY = 'wpg_recent_sales_csvs_v1';
const RECENT_CAP = 5;

// Map of row key -> feature for the table-row → map-fly handler. The key
// is the same string we put on data-row-key (e.g. "a:13052686500"); the
// feature we fly to is whichever side has geometry that's most useful
// (assessment if available, else survey). Cleared on every renderTable.
const rowFeatureMap = new Map();
// The parcel whose table row was last clicked — what the Location Map
// points at, ahead of the whole result set. Per-result: cleared with
// rowFeatureMap on every renderTable.
let locationMapRowFeature = null;
// Location Map choices (callout text, side) — a display preference that
// carries across searches.
let locationMapState = { label: 'SUBJECT', direction: 'auto', base: 'winnipeg' };

// Zoning overlay state. `zoningMode` cycles 'off' -> 'shading' -> 'selection'
// -> 'labels' -> 'off' via the Zoning button ('selection' is skipped when no
// ticked result parcel carries a zone code). Deferred sales-mode zoning enrichment reads
// `lastFullAssessFc` (the unfiltered parcel FC most recently pushed through
// setParcels) so it can fetch zones for the current results without
// re-running the search.
let zoningMode = 'off';
// Category -> sorted zone codes from the citywide layer, kept once
// refreshZoning has it so the legend can be rebuilt on every selection change.
let zoningCodesByCat = null;
let lastSurveyFc = { type: 'FeatureCollection', features: [] };
// The assessment parcels drawn with lastSurveyFc. The Dimensions overlay
// groups survey lots by the property they fall in.
let lastDimAssessFc = { type: 'FeatureCollection', features: [] };
let trafficEnabled = false;
let trafficLoaded = false;
let contamEnabled = false;
let contamLoaded = false;
// Public Notices & Rezonings: all features (uncut) once loaded, and the
// in-flight load so quick clicks share one fetch.
let newPlansEnabled = false;
let newPlansLoaded = false;
let newCondosEnabled = false;
let newCondosLoaded = false;
let publicNoticesEnabled = false;
// Redevelopment permits: all features (ten years, uncut) once loaded.
let redevEnabled = false;
let redevAll = null;
let redevLoad = null;
// Development Permits and Historical Resources: { features, unplaced } once
// loaded, uncut; the dropdowns only re-filter.
let devPermitsEnabled = false;
let devPermitsAll = null;
let heritageEnabled = false;
let heritageAll = null;
let publicNoticesAll = null;
let publicNoticesLoad = null;
let mlsEnabled = false;
let mlsLoaded = false;
let transitEnabled = false;
let transitLoaded = false;
let streetsEnabled = false;
let streetsLoaded = false;
let streetsAutoManaged = false;
let streetsBeforeAerial = false;
let neighbourhoodsMode = 'off';
// Zoning Changes pill: the user's mode (a preference, survives searches),
// the merged amendment index once loaded, and the in-flight load so two
// quick clicks share one fetch. Declared up here because applyUrlState
// runs at init, before the pill's own wiring block further down.
let zoningChangesMode = 'off';
let zoningAmendmentsIndex = null;
let zoningAmendmentsLoad = null;
let neighbourhoodsLoaded = { clusters: false, individual: false };

// Phase 8 TDZ audit: these three were previously declared mid-file
// next to their toggle handlers. Hoisted up here so the Phase 8 (2/2)
// applyUrlState() can synchronously click any toggle button at init
// without tripping a Cannot access 'X' before initialization throw.
const policyOverlayState = {
  secondaryPlans: { enabled: false, loaded: false },
  infill:         { enabled: false, loaded: false },
  airport:        { enabled: false, loaded: false },
  ourWpg:         { enabled: false, loaded: false },
  downtown:       { enabled: false, loaded: false },
  transitWalkshed: { enabled: false, loaded: false },
  centrePort:     { enabled: false, loaded: false },
  districtPlanners: { enabled: false, loaded: false },
  mallsCorridors: { enabled: false, loaded: false },
};

/**
 * Generic toggle for the OurWinnipeg policy-area overlays. Each is a
 * small whole-citywide dataset fetched once and cached for the
 * session — see fetchAllAndCache in soda.js — so toggling on/off after
 * the first hit is instant.
 *
 * `name` is one of 'secondaryPlans' / 'infill' / 'airport' / 'mallsCorridors'.
 *
 * Declared up here with policyOverlayState, not beside togglePolicyOverlay:
 * applyUrlState() clicks these toggles at init, long before a mid-file
 * const is initialized, and togglePolicyOverlay is async, so the TDZ throw
 * became a silently rejected promise and ?sp=1 / ?if=1 / ?mc=1 did
 * nothing. The button and legend lookups are arrow functions and the
 * fetchers are imports, so nothing here is read before it exists.
 */
const POLICY_OVERLAY_CONFIG = {
  secondaryPlans: {
    btn:    () => $secondaryPlansToggle,
    src:    'secondary-plans',
    fetch:  fetchSecondaryPlans,
    label:  'Secondary Plans',
  },
  infill: {
    btn:    () => $infillToggle,
    src:    'infill-guideline',
    fetch:  fetchInfillGuidelineArea,
    label:  'Infill Area',
    // Needs a legend: the six City classes are unlabelled fills and the
    // outer boundary (5guk-f7xw) publishes an `id` and nothing else, so
    // nothing on the map names itself the way secondary-plans do.
    legend: () => $infillLegend,
  },
  airport: {
    btn:    () => $airportToggle,
    src:    'airport-area',
    fetch:  fetchAirportArea,
    label:  'Airport Area',
    // Same reason as infill: 3nva-2f66 publishes an `id` and nothing
    // else, so one unlabelled polygon needs the legend to name it.
    legend: () => $airportLegend,
  },
  ourWpg: {
    btn:    () => $ourWpgToggle,
    src:    'ourwpg-areas',
    fetch:  fetchOurWpgAreas,
    label:  'OurWinnipeg Areas',
    legend: () => $ourWpgLegend,
  },
  downtown: {
    btn:    () => $downtownToggle,
    src:    'downtown-boundary',
    fetch:  fetchDowntownBoundary,
    label:  'Downtown Boundary',
    // c26m-yeye publishes an `id` and nothing else.
    legend: () => $downtownLegend,
  },
  transitWalkshed: {
    btn:    () => $transitWalkshedToggle,
    src:    'transit-walkshed',
    fetch:  fetchFrequentTransitWalkshed,
    label:  'Transit Walkshed',
    // One unlabelled MultiPolygon (Zoning Schedule AC Map 2), so like
    // infill and airport it needs the legend to say what it is and
    // what being inside it buys.
    legend: () => $transitWalkshedLegend,
  },
  // CentrePort Canada, City of Winnipeg part: one unlabelled polygon from
  // CentrePort's own map, so the legend names it and carries the caveat.
  centrePort: {
    btn:    () => $centrePortToggle,
    src:    'centreport',
    fetch:  fetchCentrePort,
    label:  'CentrePort',
    legend: () => $centrePortLegend,
  },
  // Reference, not Planning, but the same shape of overlay: one static
  // GeoJSON, fetched once, toggled by source. Named on the map by its
  // own label layer, so no legend.
  districtPlanners: {
    btn:    () => $districtPlannersToggle,
    src:    'district-planners',
    fetch:  fetchDistrictPlanners,
    label:  'District Planners',
  },
  mallsCorridors: {
    btn:    () => $mallsCorridorsToggle,
    src:    'malls-corridors',
    fetch:  fetchMallsAndCorridors,
    label:  'Malls/Corridors',
  },
};
let dimensionsEnabled = false;
let citywideParcelsEnabled = false;
let citywideSurveyEnabled = false;
let dwellingUnitsEnabled = false;
let mfEnabled = false;

// ---------- Column sort ----------

let currentSort = { col: 'roll', dir: 'asc' };

// Maps each data-col key to a function that extracts a comparable value from
// a row. Strings lower-cased; numbers use -Infinity so nulls sort last.
const SORT_KEYS = {
  // Map badge number. Rows in one numbered group share a value, so the
  // secondary ordering inside a group is whatever sortRows falls back to.
  seq:     (r) => finiteOrNeg(r.assess?.properties?._seq ?? r.survey?.properties?._seq),
  lot:     (r) => numOrStr(r.survey?.properties?.lot),
  block:   (r) => strKey(r.survey?.properties?.block),
  plan:    (r) => numOrStr(r.survey?.properties?.plan),
  desc:    (r) => strKey(r.survey?.properties?.description),
  roll:    (r) => strKey(r.assess?.properties?.roll_number),
  address: (r) => strKey(r.assess?.properties?.full_address),
  zoning:    (r) => strKey(r.assess?.properties?.zoning_top1 ?? r.assess?.properties?.zoning),
  zoningPct: (r) => finiteOrNeg(r.assess?.properties?.zoning_top1_pct),
  zoningChanges: (r) => finiteOrNeg(r.assess?.properties?._zoningChangesYear),
  zoning2:   (r) => strKey(r.assess?.properties?.zoning_top2),
  area:    (r) => finiteOrNeg(r.assess?.properties?.assessed_land_area),
  lat:     (r) => finiteOrNeg(r.assess?.properties?.centroid_lat),
  lon:     (r) => finiteOrNeg(r.assess?.properties?.centroid_lon),
  value:   (r) => finiteOrNeg(r.assess?.properties?.total_assessed_value),
  perDu:   (r) => finiteOrNeg(assessmentPerDu(r.assess?.properties?.total_assessed_value, r.assess?.properties?.dwelling_units)),
  // Walkscore + Flood are link-only columns; they don't sort meaningfully.
  // Use the raw address as a placeholder key so click-to-sort doesn't error.
  walk:    (r) => strKey(r.assess?.properties?.full_address),
  flood:   (r) => strKey(r.assess?.properties?.full_address),
  // Phase 7 sales-mode sortable columns.
  saleDate:     (r) => strKey(r.assess?.properties?._saleDate),
  salePrice:    (r) => finiteOrNeg(r.assess?.properties?._salePrice),
  pricePerSf:   (r) => finiteOrNeg(r.assess?.properties?._pricePerSf),
  saleToAsmt:   (r) => finiteOrNeg(r.assess?.properties?._saleToAsmt),
  dist:         (r) => finiteOrNeg(r.assess?.properties?._dist),
  keptDist:     (r) => finiteOrNeg(r.assess?.properties?._keptDist),
  useCode:      (r) => strKey(shownSaleUseCode(r.assess?.properties).code),
  livingArea:   (r) => {
    const p = r.assess?.properties;
    const pos = (v) => (Number(v) > 0 ? Number(v) : null);
    return finiteOrNeg(pos(p?._saleLivingArea) ?? pos(p?.total_living_area) ?? pos(p?._sabreLivingArea));
  },
  // Sort on the NUMERIC year, never the display string: a multi-section
  // sale shows "1911, 1913, 1954", and sorting that as text puts 1911
  // beside 1913 but "900" after "1911".
  yearBuilt:    (r) => numOrStr(r.assess?.properties?._saleYearBuiltNumeric
                                ?? r.assess?.properties?._saleYearBuilt
                                ?? r.assess?.properties?.year_built),
  buildingType:  (r) => strKey(r.assess?.properties?.building_type),
  rooms:         (r) => finiteOrNeg(r.assess?.properties?.rooms),
  dwellingUnits: (r) => finiteOrNeg(r.assess?.properties?.dwelling_units),
  instrument:   (r) => strKey(r.assess?.properties?._saleInstrument),
  propertyType: (r) => strKey(r.assess?.properties?._salePropertyType),
  groupSize:    (r) => finiteOrNeg(r.assess?.properties?._saleGroupSize),
  water:        (r) => waterSortRank(waterOf(r.assess?.properties), waterLoaded(r.assess?.properties)),
  cluster:      (r) => strKey(r.assess?.properties?._cluster),
  swornValue:   (r) => finiteOrNeg(r.assess?.properties?._saleSwornValue),
  category:     (r) => strKey(r.assess?.properties?._saleCategory),
  // Sorts by the NAME, which is what the column shows — sorting the
  // plain-language column by its underlying code would move rows into
  // an order the reader cannot see a reason for.
  useCodeName:  (r) => strKey(pucsName(shownSaleUseCode(r.assess?.properties).code)),
  // Property Search PUCS: the current roll's code, as the badge shows it.
  pucs:         (r) => strKey(pucsCode(r.assess?.properties?.property_use_code)),
  numUnits:     (r) => finiteOrNeg(r.assess?.properties?._saleNumUnits),
  unitLabel:    (r) => strKey(r.assess?.properties?._saleUnitLabel),
  saleZoning:   (r) => strKey(r.assess?.properties?._saleZoning),
  n1Id:         (r) => numOrStr(r.assess?.properties?._n1Id),
  // Rank, not label text: low, mid, high, then unclassified.
  rise:         (r) => strKey(r.assess?.properties?._riseSortKey ?? '9'),
  saleLandSf:   (r) => finiteOrNeg(r.assess?.properties?._saleLandSf),
  saleAcres:    (r) => finiteOrNeg(r.assess?.properties?._saleAcres),
  pricePerBldgSf: (r) => finiteOrNeg(r.assess?.properties?._pricePerBldgSf),
  // Rank, not text: teardown first, then confirms-vacant, then the
  // unflagged majority — so one click on Demo brings the finding up.
  demo:         (r) => {
    const v = r.assess?.properties?._demoVerdict;
    return v === 'teardown' ? '0' : v === 'confirms-vacant' ? '1' : '2';
  },
  demoDate:     (r) => strKey(r.assess?.properties?._demoDate),
  built:        (r) => {
    const v = r.assess?.properties?._buildVerdict;
    return v === 'already-built' ? '0' : v === 'land-then-built' ? '1' : '2';
  },
  builtDate:    (r) => strKey(r.assess?.properties?._buildDate),
  source:       (r) => strKey(r.assess?.properties?._source),
  mlsDate:      (r) => strKey(r.assess?.properties?._mlsDate),
  mlsNumber:    (r) => numOrStr(r.assess?.properties?._mlsNumber),
  listPrice:    (r) => finiteOrNeg(r.assess?.properties?._listPrice),
  origPrice:    (r) => finiteOrNeg(r.assess?.properties?._origPrice),
  dom:          (r) => finiteOrNeg(r.assess?.properties?._dom),
  bldgType:     (r) => strKey(r.assess?.properties?._bldgType),
  style:        (r) => strKey(r.assess?.properties?._style),
  siteInfl:     (r) => strKey(r.assess?.properties?._siteInfl),
  pricePerAcre: (r) => finiteOrNeg(r.assess?.properties?._pricePerAcre),
  pricePerLot:  (r) => finiteOrNeg(r.assess?.properties?._pricePerLot),
};

// Numeric-smart string key: if the value looks like a number, compare it
// numerically so "9" < "10" instead of "9" > "10" (lexicographic pitfall).
function numOrStr(v) {
  if (v == null || v === '') return '\uffff'; // sort blanks last
  const n = Number(v);
  return Number.isFinite(n) ? n : String(v).toLowerCase();
}

function strKey(v) {
  return (v == null || v === '') ? '\uffff' : String(v).toLowerCase();
}

function finiteOrNeg(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : -Infinity;
}

function sortRows(rows) {
  const { col, dir } = currentSort;
  const key = SORT_KEYS[col];
  if (!key) return rows;
  const mul = dir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const ka = key(a);
    const kb = key(b);
    // Always push blanks/nulls to the end regardless of sort direction.
    const aBlank = ka === '\uffff' || ka === -Infinity;
    const bBlank = kb === '\uffff' || kb === -Infinity;
    if (aBlank && bBlank) return 0;
    if (aBlank) return 1;
    if (bBlank) return -1;
    if (ka < kb) return -mul;
    if (ka > kb) return mul;
    return 0;
  });
}

// Update aria-sort and visual indicator on all sortable headers.
function updateSortIndicators() {
  for (const th of document.querySelectorAll('#results th[data-col]')) {
    if (th.dataset.col === currentSort.col) {
      th.setAttribute('aria-sort', currentSort.dir === 'asc' ? 'ascending' : 'descending');
    } else {
      th.removeAttribute('aria-sort');
    }
  }
}

const { map, ready: mapReady } = initMap($mapEl, {
  onFeatureClick: scrollToRow,
  onBasemapChange,
  onLocate: handleLocate,
});

// Kept parcels: sidebar tray, results-bar Keep, map outlines. After
// initMap, because the tray paints the kept outlines through mapReady.
let keepBtnPainter = null;
/** The subject and position the grid's Dist (km) column was last drawn
 *  for, so syncKeptDistColumn redraws only when it moved. */
let keptDistSig = '';
/** Whether refreshKeptLayer last put the kept subject on the map's subject
 *  layer, so it clears only what it drew. */
let keptSubjectDrawn = false;
/** Set by clearAll once the user has chosen what Clear does with the kept
 *  list, so the reload it then makes is not met by "Leave site?". */
let keptUnloadOk = false;
wireKeptParcels();

// "Use my location" (lib/locateControl.js) hands the GPS fix here once per
// press, after the map has settled on it. The phone use case is finding
// an address nearby, so: switch on All Assessment Parcels so the fabric
// and its civic labels draw around the dot, and peek the sheet so the
// map has the screen. Nothing opens.
async function handleLocate() {
  // Sheet first: the archive probe inside the toggle can take a moment,
  // and the map should be showing while it does.
  if (isPhone()) setSheetState('peek');
  if (!citywideParcelsEnabled) await toggleCitywideParcels();
}
if (import.meta.env?.DEV) window.__handleLocate = handleLocate;   // dev-only handle for driving it without GPS

$search.addEventListener('click', () => {
  $roll.dispatchEvent(new Event('chip-input:commit'));
  runSearch();
});
$clear.addEventListener('click', clearAll);

// The topbar title is the app's home button: everything Clear does, landing
// on Property Search. setActiveTab writes the remembered tab, so the reload
// in clearAll comes back on Property Search even from the Sales tab.
const $topbarHome = document.getElementById('topbar-home');
function goHome() {
  // The tab switch waits for clearAll's kept-parcels question, so Cancel
  // there leaves the page exactly as it was.
  clearAll(() => setActiveTab('property', { skipFocus: true }));
}
$topbarHome?.addEventListener('click', goHome);
$topbarHome?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); goHome(); }
});
$export.addEventListener('click', exportCsv);
$salesExport?.addEventListener('click', exportCsv);
document.getElementById('criteria-save')?.addEventListener('click', saveCriteria);
document.getElementById('criteria-load')?.addEventListener('click', () => {
  document.getElementById('criteria-file')?.click();
});
document.getElementById('criteria-file')?.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  // Reset the input so re-picking the SAME file fires 'change' again —
  // reloading the search you just loaded is a reasonable thing to want.
  e.target.value = '';
  if (!file) return;
  try {
    await loadCriteriaText(await file.text(), file.name);
  } catch (err) {
    console.warn('Search load failed:', err);
    setSalesCount(`Couldn't read ${file.name}: ${err.message || 'unknown error'}.`, true);
  }
});
$zoningToggle.addEventListener('click', toggleZoning);
$trafficToggle.addEventListener('click', toggleTraffic);
if ($trafficSource) $trafficSource.addEventListener('change', onTrafficSourceChange);
$surveyToggle.addEventListener('click', () => toggleLayer('survey'));
$assessToggle.addEventListener('click', () => toggleLayer('assess'));
$secondaryPlansToggle.addEventListener('click', () => togglePolicyOverlay('secondaryPlans'));
$infillToggle.addEventListener('click',         () => togglePolicyOverlay('infill'));
$airportToggle.addEventListener('click',        () => togglePolicyOverlay('airport'));
$ourWpgToggle.addEventListener('click',         () => togglePolicyOverlay('ourWpg'));
$downtownToggle.addEventListener('click',       () => togglePolicyOverlay('downtown'));
$transitWalkshedToggle.addEventListener('click', () => togglePolicyOverlay('transitWalkshed'));
$centrePortToggle.addEventListener('click', () => togglePolicyOverlay('centrePort'));
$districtPlannersToggle.addEventListener('click', () => togglePolicyOverlay('districtPlanners'));
$mallsCorridorsToggle.addEventListener('click', () => togglePolicyOverlay('mallsCorridors'));
$dimensionsToggle.addEventListener('click', toggleDimensions);
$allParcelsToggle.addEventListener('click', toggleCitywideParcels);
if ($allSurveyToggle) $allSurveyToggle.addEventListener('click', toggleCitywideSurvey);
if ($dwellingUnitsToggle) $dwellingUnitsToggle.addEventListener('click', toggleDwellingUnits);
if ($mfToggle) $mfToggle.addEventListener('click', toggleMultiFamily);
if ($mfMinDu) $mfMinDu.addEventListener('change', onMfMinDuChange);
if ($contamToggle) $contamToggle.addEventListener('click', toggleContam);
if ($publicNoticesToggle) $publicNoticesToggle.addEventListener('click', togglePublicNotices);
if ($publicNoticesYears) $publicNoticesYears.addEventListener('change', onPublicNoticesFilterChange);
if ($publicNoticesSource) $publicNoticesSource.addEventListener('change', onPublicNoticesFilterChange);
for (const el of [$publicNoticesParcelsMin, $publicNoticesParcelsMax]) if (el) el.addEventListener('change', onPublicNoticesParcelsChange);
if ($newPlansToggle) $newPlansToggle.addEventListener('click', toggleNewPlans);
if ($newCondosToggle) $newCondosToggle.addEventListener('click', toggleNewCondos);
if ($newCondosKind) $newCondosKind.addEventListener('change', () => setNewCondosKind(map, $newCondosKind.value));
if ($newCondosKind) $newCondosKind.addEventListener('change', queueUrlWrite);
if ($redevToggle) $redevToggle.addEventListener('click', toggleRedev);
if ($devPermitsToggle) $devPermitsToggle.addEventListener('click', toggleDevPermits);
if ($devPermitsShow) $devPermitsShow.addEventListener('change', () => { queueUrlWrite(); applyDevPermits(); });
if ($heritageToggle) $heritageToggle.addEventListener('click', toggleHeritage);
if ($heritageShow) $heritageShow.addEventListener('change', () => { queueUrlWrite(); applyHeritage(); });
for (const el of [$redevFocus, $redevArea, $redevHomes]) if (el) el.addEventListener('change', () => { queueUrlWrite(); refreshRedev(); });
for (const el of [$newPlansLotsMin, $newPlansLotsMax]) if (el) el.addEventListener('change', onNewPlansLotsChange);
// The New development Within dropdown drives all four layers.
if ($newPlansYears) $newPlansYears.addEventListener('change', () => { onNewPlansLotsChange(); applyNewCondosYears(); refreshRedev(); applyDevPermits(); });
if ($mlsToggle) $mlsToggle.addEventListener('click', toggleMls);
$floodDfaToggle?.addEventListener('click', () => toggleFlood('dfa'));
$floodSmaToggle?.addEventListener('click', () => toggleFlood('sma'));
$floodF200Toggle?.addEventListener('click', () => toggleFlood('f200'));
$floodHistToggle?.addEventListener('click', () => toggleFlood('hist'));
$floodCorridorToggle?.addEventListener('click', () => toggleFlood('corridor'));
$unitLabelsToggle?.addEventListener('click', toggleUnitLabels);
if ($transitToggle) $transitToggle.addEventListener('click', toggleTransit);
if ($neighbourhoodsToggle) $neighbourhoodsToggle.addEventListener('click', cycleNeighbourhoods);
if ($streetsToggle) $streetsToggle.addEventListener('click', toggleStreets);
document.getElementById('water-toggle')?.addEventListener('click', toggleWaterOverlay);
// "Number parcels". No re-render: `_seq` is already stamped and the "#"
// cells are already in the DOM — the body class is what reveals them, so
// flipping the checkbox is a class toggle plus a map visibility call.
if ($numberingToggle) {
  $numberingToggle.addEventListener('change', () => {
    numberingOn = $numberingToggle.checked;
    const active = numberingOn && numberable;
    document.body.classList.toggle('numbering-on', active);
    mapReady.then(() => setParcelNumbersVisible(map, active));
    queueUrlWrite();
  });
}
// Map hover on/off: a browser preference (localStorage), not search state.
// Off by default (Jason, 2026-12-03); on only once ticked ('0' = not off).
const HOVER_OFF_KEY = 'wpg.mapHoverOff';
if ($hoverToggle) {
  try { $hoverToggle.checked = localStorage.getItem(HOVER_OFF_KEY) === '0'; } catch { /* storage blocked */ }
  setMapHoverEnabled($hoverToggle.checked);
  $hoverToggle.addEventListener('change', () => {
    setMapHoverEnabled($hoverToggle.checked);
    try { localStorage.setItem(HOVER_OFF_KEY, $hoverToggle.checked ? '0' : '1'); } catch { /* storage blocked */ }
  });
}
if ($pinToggle) {
  $pinToggle.addEventListener('change', () => {
    pinOn = $pinToggle.checked;
    mapReady.then(() => setResultPin(map, pinOn ? pinPoints : null));
    queueUrlWrite();
  });
}
// "Entry order". renderTable re-stamps `_seq` from scratch (assignParcelSeq
// re-derives its order every call), so this is the one place a live set is
// deliberately renumbered; the badges and the "#" cells follow.
if ($numberingOrderToggle) {
  $numberingOrderToggle.addEventListener('change', () => {
    numberingEntryOrder = $numberingOrderToggle.checked;
    if (fullRows.length > 0) renderTable(fullRows);
    queueUrlWrite();
  });
}
/**
 * Segmented pills as views of hidden checkboxes — the Manitoba app's
 * bindBackedPill. Water Proximity (Off / Waterfront / Near water / Both),
 * Numbering (Off / By roll # / Entry order), Flagged (Keep / Exclude) and
 * Nominal sales (Include / Exclude).
 *
 * The original <input type="checkbox"> elements stay in the DOM, hidden,
 * and remain the source of truth: every handler (the water SoQL filter
 * read at search time, the numbering change handlers above, the sales
 * re-run, the URL-state writer) keeps reading them unchanged. A pill is a
 * VIEW: clicking a segment sets the backing boxes to that mode's pattern
 * (lib/pillBinding.js) and fires `change` on the ones that flipped — all
 * boxes are set BEFORE any event fires, so a handler that reads its
 * sibling sees the settled state. Any `change` on a backing box repaints
 * the pill, so a programmatic `.checked =` followed by a change event, or
 * a user-driven one, can never leave the pill stale. Programmatic sets
 * WITHOUT an event (applyUrlState's numbering restore) call the painter
 * in `pillPainters` directly.
 */
const pillPainters = {};
function bindBackedPill(pillEl, spec) {
  const inputs = spec.inputs.map((id) => document.getElementById(id));
  const paint = () => {
    const mode = modeFromChecked(spec, inputs.map((el) => !!el?.checked));
    for (const b of pillEl.querySelectorAll('.mode-btn')) {
      const on = b.dataset.mode === mode;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  };
  pillEl.addEventListener('click', (e) => {
    const btn = e.target?.closest?.('.mode-btn');
    if (!btn || !pillEl.contains(btn)) return;
    const want = checkedFromMode(spec, btn.dataset.mode);
    const flipped = [];
    inputs.forEach((el, i) => {
      if (el && el.checked !== !!want[i]) { el.checked = !!want[i]; flipped.push(el); }
    });
    paint();
    for (const el of flipped) el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  for (const el of inputs) el?.addEventListener('change', paint);
  paint();
  return paint;
}
for (const pillEl of document.querySelectorAll('.mode-pill[data-pill]')) {
  const spec = PILL_SPECS[pillEl.dataset.pill];
  if (spec) pillPainters[pillEl.dataset.pill] = bindBackedPill(pillEl, spec);
}

// ---------- Zoning Changes pill (Off / Show / Filter) ----------
//
// Off: nothing. Show: the amber layers (citywide off the tile archive, and
// again on the results) light every parcel with an adopted rezoning by-law
// (DMIS, via r/build_zoning_amendments.R → /zoning-amendments.json) or a
// pending rezoning notice (Public Notices, live); the popup and the Rezoned
// column carry the detail. Filter: Show, plus the grid keeps only those
// rows. The index loads on the first non-Off click and stays for the
// session; the two lists under the pill (text / area amendments, and
// by-laws that could not be placed) are the "record the rest somewhere".
async function ensureZoningAmendments() {
  if (zoningAmendmentsIndex) return zoningAmendmentsIndex;
  if (!zoningAmendmentsLoad) {
    zoningAmendmentsLoad = (async () => {
      const [json, notices] = await Promise.all([
        fetchZoningAmendments(),
        fetchRezoningNotices().catch((e) => { console.warn('rezoning notices failed (non-fatal)', e); return []; }),
      ]);
      const index = buildAmendmentIndex(json, notices);
      zoningAmendmentsIndex = index;
      await mapReady;
      setZoningAmendments(map, index);
      renderZoningChangeLists(index, !!json);
      return index;
    })();
  }
  return zoningAmendmentsLoad;
}

function paintZoningChangesPill() {
  for (const b of document.querySelectorAll('.zoning-changes-pill .mode-btn')) {
    const on = b.dataset.mode === zoningChangesMode;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
}

async function setZoningChangesMode(mode, { fromUrl = false } = {}) {
  if (!ZONING_CHANGE_MODES.includes(mode)) mode = 'off';
  const prev = zoningChangesMode;
  zoningChangesMode = mode;
  paintZoningChangesPill();
  const $lists = document.getElementById('zoning-changes-lists');
  if ($lists) $lists.hidden = mode === 'off';
  // A restore from the shared URL runs at init, before the URL writer's own
  // state exists (its `let` sits further down); the value came from the URL
  // anyway, so there is nothing to write back.
  if (!fromUrl) queueUrlWrite();
  if (mode === 'off') {
    mapReady.then(() => setZoningChangesVisible(map, false));
    if (prev === 'filter' && fullRows.length > 0) renderTable(fullRows);   // lift the filter
    refreshCount();
    return;
  }
  await ensureZoningAmendments();
  if (zoningChangesMode === 'off') return;   // flipped back off while loading
  setZoningChangesVisible(map, true);
  if (fullRows.length > 0) renderTable(fullRows);   // stamps the column; applies Filter
  refreshCount();
}

/** Stamp the Rezoned cell text + newest year on each row from the index. */
function stampZoningChanges(rows) {
  const by = zoningAmendmentsIndex?.byRoll;
  for (const r of rows || []) {
    const p = r?.assess?.properties;
    if (!p) continue;
    const entries = by ? by.get(String(p.roll_number ?? '')) : null;
    if (entries?.length) {
      p._zoningChanges = amendmentCellText(entries);
      p._zoningChangesYear = latestAmendmentYear(entries);
    } else {
      delete p._zoningChanges;
      delete p._zoningChangesYear;
    }
  }
}
const rowHasZoningChange = (r) => !!r?.assess?.properties?._zoningChanges;

/** The "· Zoning Changes filter: N of M" clause on the count lines. */
function zoningChangesSuffix() {
  if (zoningChangesMode !== 'filter' || !fullRows.length) return '';
  return ` · Zoning Changes filter: ${currentRows.length} of ${fullRows.length} with a known amendment`;
}

function renderZoningChangeLists(index, built) {
  const $np  = document.getElementById('zoning-changes-nonparcel');
  const $un  = document.getElementById('zoning-changes-unresolved');
  const $nps = document.getElementById('zoning-changes-nonparcel-summary');
  const $uns = document.getElementById('zoning-changes-unresolved-summary');
  if (!$np || !$un) return;
  const li = (text, url) => {
    const el = document.createElement('li');
    if (url) {
      const a = document.createElement('a');
      a.href = url; a.target = '_blank'; a.rel = 'noreferrer'; a.textContent = text;
      el.appendChild(a);
    } else {
      el.textContent = text;
    }
    return el;
  };
  $np.textContent = '';
  $un.textContent = '';
  const np = [...index.nonParcel].sort((a, b) => String(b.passed || '').localeCompare(String(a.passed || '')));
  for (const e of np) $np.appendChild(li(`${e.bylaw} · ${e.passed || 'n.d.'} · ${e.subject}`, dmisRecordUrl(e)));
  for (const e of index.unresolved) $un.appendChild(li(`${e.bylaw} · ${e.subject} — ${e.reason}`, dmisRecordUrl(e)));
  if ($nps) {
    $nps.textContent = built
      ? `Text & area amendments (${np.length}) — citywide or area-wide, not mapped`
      : 'Zoning amendments index not built yet (r/build_zoning_amendments.R)';
  }
  if ($uns) $uns.textContent = `By-laws not placed on a parcel (${index.unresolved.length})`;
}

document.querySelector('.zoning-changes-pill')?.addEventListener('click', (e) => {
  const btn = e.target?.closest?.('.mode-btn');
  if (!btn) return;
  setZoningChangesMode(btn.dataset.mode);
});

if ($staticMapBtn) {
  $staticMapBtn.addEventListener('click', () => {
    generateStaticMap().then(openCapturePanel).catch(showCaptureError);
  });
}
if ($addendaPackBtn) {
  $addendaPackBtn.addEventListener('click', () => {
    buildAddendaPack().catch((err) => {
      console.error('addenda pack failed', err);
      window.alert(`Addenda pack failed: ${err?.message || err}`);
    });
  });
}
wireCapturePanel();
wireParcelPack();
wireObliqueCapture();
const aerialYearsOptions = {
  // The Addenda Pack's subject, so the site is the same one everywhere.
  // Framed on its main cluster; every subject parcel is outlined.
  getSite: () => {
    const s = addendaSubjectFeatures();
    if (!s?.specific) return null;
    const bounds = bboxOfFeatures(s.feats);
    return bounds ? { feats: s.all || s.feats, bounds, label: obliqueSubjectLabel(s) } : null;
  },
  getView: () => ({ center: map.getCenter(), zoom: map.getZoom() }),
  fileStem: () => {
    const s = addendaSubjectFeatures();
    return packFileStem(s?.specific ? (s.all || s.feats) : []);
  },
  saveBlob: downloadLocationBlob,
};
wireAerialCompare(aerialYearsOptions);
wireAerialSwipe(aerialYearsOptions);
wirePackReview();
if ($locationMapModal) {
  for (const el of $locationMapModal.querySelectorAll('[data-close]')) {
    el.addEventListener('click', () => $locationMapModal.close());
  }
  $locationMapModal.addEventListener('click', (e) => { if (e.target === $locationMapModal) $locationMapModal.close(); });
}
// Alt+C: copy the current map view to the clipboard, no panel. e.code so a
// non-QWERTY layout still finds it; skipped while a dialog is open.
document.addEventListener('keydown', (e) => {
  // Ctrl/Cmd+K: jump to the active tab's first search field (ported from
  // Manitoba). On a phone the sheet is raised first so the field is seen.
  if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.code === 'KeyK'
      && !document.querySelector('dialog[open]')) {
    e.preventDefault();
    ensureSheetVisible();
    setActiveTab(getActiveTab(), { skipFocus: false });
    return;
  }
  if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.code === 'KeyC'
      && !document.querySelector('dialog[open]')) {
    e.preventDefault();
    copyMapToClipboard();
  }
});
const $locationMapBtn = document.getElementById('location-map-btn');
const LOCATION_MAP_LABEL = $locationMapBtn?.textContent || 'Location Map';
if ($locationMapBtn) {
  $locationMapBtn.addEventListener('click', () => generateLocationMap());
}
// Historical (as-of-date) overlay: a date picker feeds the toggle, which loads
// the parcel + survey shards (and lineage) for the neighbourhoods in the current
// map view from the wpg-parcel-history CDN — and reloads them as you pan/zoom.
if ($historicalToggle) $historicalToggle.addEventListener('click', () => toggleHistorical());
if ($historicalDate)   $historicalDate.addEventListener('change', onHistoricalDateChange);
initHistoricalControls();
// Lineage for a clicked historical parcel / lot: the tiles carry only the
// neighbourhood slug; the archive's per-neighbourhood lineage file answers
// by roll or survey id (fetched on demand, cached by soda.js).
setHistoricalLineageProvider(async (kind, slug) => {
  const j = await fetchHistoricalLineage(kind, slug);
  return kind === 'lineage' ? j?.by_roll : j?.by_survey_id;
});
// Tab-into-To auto-fill: when the user types a number in From and
// then focuses To (by Tab or click), pre-fill To with the same value
// and select it. Default behaviour for typing a single number is
// thus "exact match"; the user can immediately type to overwrite for
// a range, or clear for an open upper bound. Matches the MB tool.
$addressTo.addEventListener('focus', () => {
  if ($addressTo.value === '' && $addressFrom.value.trim() !== '') {
    $addressTo.value = $addressFrom.value.trim();
    // Defer .select() so it runs after the focus event finishes
    // claiming the field — without the timeout some browsers
    // re-collapse the selection on the trailing focus tick.
    setTimeout(() => $addressTo.select(), 0);
  }
});
// Editing From later keeps To in step while To is still a copy of the old
// From (the exact-match default above), so changing the number needs no
// Clear first. A To the user typed as a range end is left alone. The old
// value is taken on focus as well, since a restore / Clear / map lookup
// sets the fields without an input event.
let addressFromBefore = $addressFrom.value.trim();
$addressFrom.addEventListener('focus', () => { addressFromBefore = $addressFrom.value.trim(); });
$addressFrom.addEventListener('input', () => {
  const from = $addressFrom.value.trim();
  if ($addressTo.value.trim() !== '' && $addressTo.value.trim() === addressFromBefore) {
    $addressTo.value = from;
  }
  addressFromBefore = from;
});

// Phase 5: #roll is a chip-input now; the chip wrapper handles its
// own Enter (commit chip) and forwards Enter-on-empty to runSearch
// via the onEnterEmpty callback below. Every other input still binds
// keydown directly so a stray Enter runs the search.
//
// $addressStreet is NOT in this list: its typeahead owns Enter, because
// Enter there has to mean "take the highlighted street AND search" and
// the accept must land before the search reads the field. Two listeners
// on one element would have fired in registration order and searched the
// half-typed text. createStreetSuggest calls runSearch itself, below.
for (const el of [$lot, $block, $plan, $desc, $condoUnit, $condoPlan, $suite, $addressFrom, $addressTo, $zoning, $duMin]) {
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') runSearch();
  });
}

// Predictive street-name list on the Street Name field. The vocabulary
// is the assessment roll's own street_name column (soda.fetchStreetNames),
// fetched once on the first focus and cached in localStorage for a month
// — so the first keystroke of a session pays ~258 KB and nothing after
// that pays anything. Loading it also teaches normalizeStreetQuery which
// names are real, which is what stops "ELM PARK" searching as "ELM".
createStreetSuggest({
  inputId: 'address-street',
  listId: 'address-street-suggest',
  loadIndex: () => fetchStreetNames().then(buildStreetIndex),
  onSearch: () => runSearch(),
});

// The map's address box. Picking a suggestion writes the three sidebar
// address controls and runs the ordinary search, so the sidebar always
// shows what was actually searched and the URL state stays shareable.
// Any legal-description fields left over from a previous search are
// cleared: mixing them with an address would search the intersection and
// return nothing, which would read as "that address doesn't exist".
createMapAddressSearch({
  inputId: 'map-address-input',
  listId: 'map-address-list',
  fetchAddresses: (q) => suggestCivicAddresses(q),
  onPick: ({ from, to, street }) => {
    for (const el of [$lot, $block, $plan, $desc, $condoUnit, $condoPlan, $suite]) el.value = '';
    $addressFrom.value = from;
    $addressTo.value = to;
    $addressStreet.value = street;
    for (const el of [$addressFrom, $addressTo, $addressStreet]) {
      // main.js hangs the URL-state writer off 'input', and setting
      // .value in script fires nothing.
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
    // A picked address names one street, so match it exactly, the same as
    // a Street Name pick. Set AFTER the 'input' events, which the typeahead
    // reads as typing and clears it on; the URL write is rAF-deferred, so
    // it still sees this.
    $addressStreet.dataset.exactStreet = street;
    runSearch();
  },
});

// Phase 7: sidebar tabs (Property Search + Sales Analysis). The
// tab strip + panels live in index.html; tabs.js wires arrow-key
// navigation, ARIA, focus, and localStorage persistence. Always
// boots on Property Search regardless of stored value.
//
// initSidebarTabs runs BEFORE applyUrlState so the latter can call
// setActiveTab('sales') to honour a shared ?t=sales URL.
initSidebarTabs();
// Phone mode (body.phone below 768px). The map container changes size
// when the mode flips — full viewport on a phone, 16:9 pane on desktop —
// so MapLibre has to recompute its canvas each way. The Hide / Expand
// map preferences still apply their classes; the body.phone CSS simply
// outranks them while the phone layout is on.
initPhoneMode({ onChange: () => { mapReady.then(() => map.resize()); } });

// Phase 8: apply the URL's decoded state to the inputs + toggles
// before initChipInput runs. The chip module renders chips from
// the hidden #roll.value at init time, so the value has to land
// first; toggle clicks fire here too (they run their bookkeeping
// + any associated network fetches, restoring the captured view).
applyUrlState(decodeState(location.search));

// Wire chip input on the Roll # field (initChipInput resolves the
// hidden input via data-target="roll", so soda.js's rollClause still
// reads the canonical comma-separated string).
const $rollChip = document.querySelector('.chip-input[data-target="roll"]');
if ($rollChip) initChipInput($rollChip, { onEnterEmpty: () => runSearch() });

// Typing a roll # and tabbing out clears the civic-address row (Jason,
// 2026-10-06): a roll is the whole lookup, and a leftover street number or
// name would AND against it and return nothing. Only a freshly TYPED roll
// triggers it — tabbing through a field whose chips are already set leaves
// an address the user may have entered on purpose. `change` only: an
// `input` on Street Name would reopen its suggestion list.
$rollChip?.querySelector('.chip-input-text')?.addEventListener('keydown', (e) => {
  if (e.key !== 'Tab' || !e.target.value.trim()) return;
  for (const el of [$addressFrom, $addressTo, $addressStreet]) {
    if (!el || !el.value) continue;
    el.value = '';
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }
});

// Walk every .field > .tip and turn it into an info-icon popover.
initInfoIcons();

// Column-visibility gear + presets dropdown above the results
// table. The default-visible set (Quick lookup preset) applies on
// first load; subsequent changes persist to localStorage.
initColumns();
// Tab switches refresh the URL state (tab=sales / no t= for the
// default property tab).
onTabChange(() => queueUrlWrite());

// The numbering row (Number parcels / Entry order) sits under the active
// tab's action row and MOVES with the tab rather than being copied into
// both panels, so there is one checkbox state and no syncing — the
// Manitoba app's placeMapOptionsRow pattern.
function placeNumberingRow(tab) {
  // The one map-options row (#pin-row: Hover, Numbering, Locator) moves;
  // #numbering-row is a group inside it.
  if (!$pinRow) return;
  const panel = document.querySelector(`.sidebar-tab-panel[data-tab="${tab}"]`);
  if (!panel) return;
  // Each panel marks where the row belongs (on its own line under Search /
  // Clear). Falling back to "after the first action row" keeps the old
  // behaviour for any panel that has not declared a slot.
  const slot = panel.querySelector('[data-numbering-slot]');
  if (slot) {
    if ($pinRow.parentElement !== slot) slot.appendChild($pinRow);
  } else {
    const actionRow = panel.querySelector(':scope > .action-row');
    if (actionRow && actionRow.nextElementSibling !== $pinRow) {
      actionRow.insertAdjacentElement('afterend', $pinRow);
    }
  }
}
onTabChange(placeNumberingRow);
placeNumberingRow(getActiveTab());

// ---------- Additional Searches badge ----------
// The Manitoba app's pattern: a chip in the collapsed group's <summary>
// naming every criterion set inside it, so a forgotten Zoning or DU filter
// can't quietly narrow a search while the group is closed.

/** One entry per active advanced criterion: short label + full detail. */
function advancedFilterChips() {
  const chips = [];
  const text = [
    [$suite, 'Condo Suite #'], [$condoUnit, 'Condo Legal Unit'],
    [$condoPlan, 'Condo Corp #'], [$zoning, 'Zoning'],
    [$lot, 'Lot'], [$block, 'Block'], [$plan, 'Plan'],
    [$desc, 'Description'],
  ];
  for (const [el, label] of text) {
    const v = el?.value.trim() || '';
    if (v) chips.push({ label, detail: `${label}: ${v}` });
  }
  const duMode = $duMode?.value || '';
  if (duMode === 'zero') {
    chips.push({ label: '0 DU', detail: 'Dwelling units: 0 only (vacant / non-residential)' });
  } else if (duMode === 'min') {
    const n = parseInt($duMin?.value ?? '', 10);
    chips.push(Number.isFinite(n) && n > 0
      ? { label: `DU ≥ ${n}`, detail: `Dwelling units: at least ${n}` }
      : { label: 'Min DU', detail: 'Dwelling units: minimum set, no count entered yet' });
  }
  const pucsLabel = pucsFilterLabel($pucsFilter?.value);
  if (pucsLabel) {
    const opt = $pucsFilter.selectedOptions?.[0];
    chips.push({ label: pucsLabel, detail: `Property use: ${opt ? opt.textContent : pucsLabel}` });
  }
  const front = !!$waterFront?.checked;
  const near = !!$waterNear?.checked;
  if (front && near) chips.push({ label: 'Water', detail: 'Water proximity: waterfront or near water' });
  else if (front) chips.push({ label: 'Waterfront', detail: 'Water proximity: waterfront only' });
  else if (near) chips.push({ label: 'Near water', detail: 'Water proximity: near water only' });
  return chips;
}

function renderAdvancedFilterBadge() {
  const badge = document.getElementById('advanced-filters-badge');
  if (!badge) return;
  const chips = advancedFilterChips();
  if (chips.length === 0) {
    badge.hidden = true;
    badge.textContent = '';
    badge.removeAttribute('title');
    return;
  }
  badge.hidden = false;
  badge.textContent = chips.map((c) => c.label).join(' · ');
  badge.title = `${chips.length} additional search criteri${chips.length === 1 ? 'on' : 'a'} set — ${chips.map((c) => c.detail).join('; ')}`;
}

// Delegated so every control in the group is covered. `input` catches
// typing; `change` catches the DU select / Min # and the water pill, whose
// backing checkboxes fire a bubbling change when a segment is clicked.
const $advancedFiltersGroup = document.querySelector('details.additional-searches');
$advancedFiltersGroup?.addEventListener('input', renderAdvancedFilterBadge);
$advancedFiltersGroup?.addEventListener('change', renderAdvancedFilterBadge);
renderAdvancedFilterBadge();

// Wire the Sales Analysis tab — dropzone, subject roll, sentinel
// filter. The CSV is parsed entirely client-side; no upload.
wireSalesTab();

// ---------- "Additional filters" active-filter warning (Sales Analysis) ----------
//
// The disclosure is collapsed by default, so a filter set inside it can
// drop comps with nothing on screen to say so (the Manitoba pattern,
// 2026-09-05). Two places say so now, both fed by lib/salesFilterChips.js:
// a warning badge in the disclosure's summary, visible open or closed,
// naming each control that is set; and a note on the sales count line
// (renderSalesCount), where the eye is when the results look thin.
function readSalesFilterState() {
  const v = (id) => document.getElementById(id)?.value;
  return {
    sizeLow: v('sales-size-low'),
    sizeHigh: v('sales-size-high'),
    streetName: v('sales-street-name'),
    farFlungKm: v('far-flung-km'),
    farFlungExclude: !!document.getElementById('far-flung-exclude')?.checked,
    n1: v('sales-n1-filter'),
    ppsfLow: v('sales-ppsf-low'),
    ppsfHigh: v('sales-ppsf-high'),
    groupSize: v('sales-groupsize-filter'),
    condo: v('sales-condo-filter'),
    saleAsmtMax: v('sale-asmt-max'),

  };
}

/** Repaint the summary badge; returns the chips so the count line can reuse them. */
function renderSalesFiltersBadge() {
  const badge = document.getElementById('sales-filters-badge');
  const chips = salesFilterChips(readSalesFilterState());
  if (!badge) return chips;
  if (chips.length === 0) {
    badge.hidden = true;
    badge.textContent = '';
    badge.removeAttribute('title');
    return chips;
  }
  badge.hidden = false;
  badge.textContent = `⚠ ${salesFilterChipText(chips)}`;
  badge.title = `${chips.length} additional filter${chips.length === 1 ? '' : 's'} set — `
    + chips.map((c) => c.detail).join('; ');
  return chips;
}

/** The "· ⚠ Additional filters: …" clause the sales count line appends. */
function additionalFiltersSuffix() {
  const chips = renderSalesFiltersBadge();
  return chips.length ? ` · ⚠ Additional filters: ${salesFilterChipText(chips)}` : '';
}

// Delegated so every control in the disclosure is covered — the text and
// number inputs (`input`), the selects (`change`) and the Flagged pill,
// whose segments only ever `click`. Keeps the badge honest before any
// sales are loaded too, when runSalesAnalysis's early return would
// otherwise leave it stale.
{
  const group = document.querySelector('details.more-filters.sales-filters');
  for (const evt of ['input', 'change', 'click']) {
    group?.addEventListener(evt, () => { renderSalesFiltersBadge(); renderSalesCount(); });
  }
  renderSalesFiltersBadge();
}

// Topbar Data Status dialog + the tile-staleness banner. Lazy: the
// dialog fetches nothing until first opened; the banner costs one
// ~500-byte same-origin fetch at init.
initDataStatusDialog();
initStalenessBanner();

// Legend-in-image tick: reveal it only while a legend is on screen.
updateLegendAvailability();
if ($mapEl) {
  new MutationObserver(updateLegendAvailability).observe($mapEl, {
    subtree: true, attributes: true, attributeFilter: ['hidden', 'style', 'class'],
  });
}

// SABRE sales database panel. onLoad hands the merged archive to the
// same pipeline as a file drop; remember=false keeps the multi-file
// merge out of the localStorage Recent-uploads cache — it already
// lives in IndexedDB, and recents are a 5-slot quota-bound cache.
initSalesDbPanel({
  onLoad: (payload) => handleSalesUpload(payload, false),
  setStatus: (m) => setSalesCount(m),
  getDateWindow: () => ({
    from: document.getElementById('sales-date-from')?.value || '',
    to: document.getElementById('sales-date-to')?.value || '',
  }),
  getPriceWindow: () => ({
    min: document.getElementById('sales-price-low')?.value || '',
    max: document.getElementById('sales-price-high')?.value || '',
  }),
});

// One sale price -> Min / Max. lib/pricePick.js.
const syncPricePick = initPricePick({
  price: document.getElementById('sales-price-around'),
  low: document.getElementById('sales-price-low'),
  high: document.getElementById('sales-price-high'),
  buttons: document.querySelectorAll('[data-price-pct]'),
});

// Wire the parcel-summary close button. The card is populated on
// row click below; the X dismisses without clearing the results.
const $parcelSummary = document.getElementById('parcel-summary');
// The assessment record the card is showing, for its Permits button.
let parcelSummaryRecord = null;
document.getElementById('ps-open-permits')?.addEventListener('click', () => {
  openPermitsDialog(parcelSummaryRecord);
});
// Sales history: the card's roll, every sale in the local SABRE archive.
// The Sales tab's lookup box opens the same dialog for a typed address.
document.getElementById('ps-sales-history')?.addEventListener('click', () => {
  const roll = parcelSummaryRecord?.roll_number;
  if (!roll) return;
  openSalesHistory({
    rolls: [String(roll)],
    label: properCaseAddress(parcelSummaryRecord?.full_address) || `Roll ${roll}`,
  });
});
document.getElementById('sales-history-lookup')?.addEventListener('submit', (e) => {
  e.preventDefault();
  const $in = document.getElementById('sales-history-lookup-input');
  openSalesHistory({ query: $in?.value || '' });
});
const $psClose = document.getElementById('ps-close');
if ($psClose && $parcelSummary) {
  $psClose.addEventListener('click', () => { $parcelSummary.hidden = true; refreshRedev(); });
}

// Hide-map toggle. Adds .map-collapsed to the workspace so the
// .map-pane drops out of layout, while expand lets the map take the
// viewport height. Both choices persist to localStorage. Restoring or
// expanding the map needs a deferred map.resize() so MapLibre recomputes
// the canvas dimensions.
const MAP_HIDE_KEY = 'wps_map_collapsed_v1';
const MAP_EXPAND_KEY = 'wps_map_expanded_v1';
const $workspaceEl = document.getElementById('workspace');
const $mapToggleBtn = document.getElementById('map-toggle-btn');
const $mapToggleLabel = $mapToggleBtn?.querySelector('.map-toggle-label');
const $mapExpandBtn = document.getElementById('map-expand-btn');
const $mapExpandLabel = $mapExpandBtn?.querySelector('.map-expand-label');
function applyMapCollapsed(collapsed) {
  if (!$workspaceEl || !$mapToggleBtn) return;
  if (collapsed && $workspaceEl.classList.contains('map-expanded')) {
    applyMapExpanded(false);
  }
  $workspaceEl.classList.toggle('map-collapsed', collapsed);
  $mapToggleBtn.setAttribute('aria-pressed', String(collapsed));
  if ($mapToggleLabel) $mapToggleLabel.textContent = collapsed ? 'Show map' : 'Hide map';
  if (!collapsed) {
    mapReady.then(() => map.resize());
  }
  try { localStorage.setItem(MAP_HIDE_KEY, collapsed ? '1' : '0'); } catch { /* ignore */ }
}
function applyMapExpanded(expanded) {
  if (!$workspaceEl || !$mapExpandBtn) return;
  if (expanded && $workspaceEl.classList.contains('map-collapsed')) {
    applyMapCollapsed(false);
  }
  $workspaceEl.classList.toggle('map-expanded', expanded);
  $mapExpandBtn.setAttribute('aria-pressed', String(expanded));
  if ($mapExpandLabel) $mapExpandLabel.textContent = expanded ? 'Restore map' : 'Expand map';
  mapReady.then(() => map.resize());
  try { localStorage.setItem(MAP_EXPAND_KEY, expanded ? '1' : '0'); } catch { /* ignore */ }
}
if ($mapToggleBtn) {
  $mapToggleBtn.addEventListener('click', () => {
    const next = !$workspaceEl?.classList.contains('map-collapsed');
    applyMapCollapsed(next);
  });
  try {
    if (localStorage.getItem(MAP_HIDE_KEY) === '1') applyMapCollapsed(true);
  } catch { /* ignore */ }
}
if ($mapExpandBtn) {
  $mapExpandBtn.addEventListener('click', () => {
    const next = !$workspaceEl?.classList.contains('map-expanded');
    applyMapExpanded(next);
  });
  try {
    if (localStorage.getItem(MAP_EXPAND_KEY) === '1') applyMapExpanded(true);
  } catch { /* ignore */ }
}

// Empty-state visible on initial load (before any search). renderTable
// hides it once results land, clearAll re-shows it.
const $resultsEmpty = document.getElementById('results-empty');
function showEmptyState(on) {
  if ($resultsEmpty) $resultsEmpty.hidden = !on;
}
showEmptyState(true);

// The "Min #" input only matters when Min DU is selected. Disable it
// otherwise so users can't type a value that has no effect, and
// pre-fill 1 when switching to Min DU so the filter activates immediately.
$duMode.addEventListener('change', () => {
  const enableMin = $duMode.value === 'min';
  $duMin.disabled = !enableMin;
  if (!enableMin) $duMin.value = '';
  if (enableMin && !$duMin.value) $duMin.value = '1';
});

setExportEnabled(false);
updateSortIndicators();
buildZoningLegend();

// ---------- Phase 8 URL state (encode/decode/apply) ----------
//
// Read schema fields from the current UI into a plain state
// object. Toggles are only emitted when their state differs from
// the page default (assess defaults ON; everything else OFF), which
// keeps default-state URLs clean.
function captureUrlState() {
  const s = {};
  const v = (el) => (el ? String(el.value || '').trim() : '');
  if (v($lot))           s.lot           = v($lot);
  if (v($block))         s.block         = v($block);
  if (v($plan))          s.plan          = v($plan);
  if (v($desc))          s.desc          = v($desc);
  if (v($roll))          s.roll          = v($roll);
  if (v($addressFrom))   s.addressFrom   = v($addressFrom);
  if (v($addressTo))     s.addressTo     = v($addressTo);
  if (v($addressStreet)) s.addressStreet = v($addressStreet);
  if (isExactStreetPick($addressStreet)) s.addressStreetExact = true;
  if (v($zoning))        s.zoning        = v($zoning);
  if (v($pucsFilter))    s.pucs          = v($pucsFilter);
  if (v($suite))         s.suite         = v($suite);
  if (v($condoUnit))     s.condoUnit     = v($condoUnit);
  if (v($condoPlan))     s.condoPlan     = v($condoPlan);
  if (v($duMode))        s.duMode        = v($duMode);
  const duMinNum = Number.parseInt(v($duMin), 10);
  if (Number.isFinite(duMinNum) && duMinNum >= 1) s.duMin = duMinNum;
  const mfMin = clampMfMinDu(v($mfMinDu));
  if (mfMin !== MF_MIN_DU) s.mfMinDu = mfMin;
  const pnYears = cleanNoticeYears($publicNoticesYears?.value);
  if (pnYears !== DEFAULT_NOTICE_YEARS) s.publicNoticesYears = pnYears;
  const pnSource = cleanNoticeSource($publicNoticesSource?.value);
  if (pnSource !== DEFAULT_NOTICE_SOURCE) s.publicNoticesSource = pnSource;
  const tSource = cleanTrafficSource($trafficSource?.value);
  if (tSource !== DEFAULT_TRAFFIC_SOURCE) s.trafficSource = tSource;
  const rdFocus = cleanRedevFocus($redevFocus?.value);
  if (rdFocus !== DEFAULT_REDEV_FOCUS) s.redevFocus = rdFocus;
  const rdArea = cleanRedevArea($redevArea?.value);
  if (rdArea !== DEFAULT_REDEV_AREA) s.redevArea = rdArea;
  const ncKind = String($newCondosKind?.value || 'all');
  if (ncKind !== 'all') s.newCondosKind = ncKind;
  const rdHomes = cleanRedevHomes($redevHomes?.value);
  if (rdHomes !== DEFAULT_REDEV_HOMES) s.redevHomes = rdHomes;
  const dvShow = cleanDevPermitShow($devPermitsShow?.value);
  if (dvShow !== DEFAULT_DEV_PERMIT_SHOW) s.devPermitsShow = dvShow;
  const hrShow = cleanHeritageShow($heritageShow?.value);
  if (hrShow !== DEFAULT_HERITAGE_SHOW) s.heritageShow = hrShow;
  const npMin = cleanLotBound($newPlansLotsMin?.value);
  const npMax = cleanLotBound($newPlansLotsMax?.value);
  if (npMin != null) s.newPlansLotsMin = npMin;
  const npYears = newPlansYearsValue();
  if (npYears !== NEW_DEV_DEFAULT_YEARS) s.newPlansYears = npYears;
  const ppMin = cleanLotBound($publicNoticesParcelsMin?.value);
  const ppMax = cleanLotBound($publicNoticesParcelsMax?.value);
  if (ppMin != null) s.publicNoticesParcelsMin = ppMin;
  if (ppMax != null) s.publicNoticesParcelsMax = ppMax;
  if (npMax != null) s.newPlansLotsMax = npMax;

  // Toggle defaults: assess is the only one that ships ON.
  const defaults = {
    surveyToggle: false, assessToggle: true, allParcelsToggle: false, allSurveyToggle: false, dwellingUnitsToggle: false, mfToggle: false,
    zoningToggle: false, trafficToggle: false,
    secondaryPlansToggle: false, infillToggle: false, mallsCorridorsToggle: false,
    airportToggle: false, ourWpgToggle: false, downtownToggle: false, transitWalkshedToggle: false, centrePortToggle: false, districtPlannersToggle: false,
    transitToggle: false, contamToggle: false, mlsToggle: false, dimensionsToggle: false,
    floodDfaToggle: false, floodSmaToggle: false, floodF200Toggle: false, floodHistToggle: false, floodCorridorToggle: false, unitLabelsToggle: false,
    streetsToggle: false, publicNoticesToggle: false, newPlansToggle: false, newCondosToggle: false, redevToggle: false,
    devPermitsToggle: false, heritageToggle: false,
  };
  const buttons = {
    surveyToggle: $surveyToggle, assessToggle: $assessToggle,
    allParcelsToggle: $allParcelsToggle, allSurveyToggle: $allSurveyToggle, dwellingUnitsToggle: $dwellingUnitsToggle, mfToggle: $mfToggle, zoningToggle: $zoningToggle,
    trafficToggle: $trafficToggle,
    secondaryPlansToggle: $secondaryPlansToggle,
    infillToggle: $infillToggle, mallsCorridorsToggle: $mallsCorridorsToggle,
    airportToggle: $airportToggle, ourWpgToggle: $ourWpgToggle, downtownToggle: $downtownToggle, transitWalkshedToggle: $transitWalkshedToggle, centrePortToggle: $centrePortToggle,
    districtPlannersToggle: $districtPlannersToggle,
    transitToggle: $transitToggle,
    contamToggle: $contamToggle, mlsToggle: $mlsToggle, dimensionsToggle: $dimensionsToggle,
    floodDfaToggle: $floodDfaToggle, floodSmaToggle: $floodSmaToggle, floodF200Toggle: $floodF200Toggle, floodHistToggle: $floodHistToggle, floodCorridorToggle: $floodCorridorToggle, unitLabelsToggle: $unitLabelsToggle,
    streetsToggle: $streetsToggle, publicNoticesToggle: $publicNoticesToggle,
    newPlansToggle: $newPlansToggle, newCondosToggle: $newCondosToggle, redevToggle: $redevToggle,
    devPermitsToggle: $devPermitsToggle, heritageToggle: $heritageToggle,
  };
  for (const [key, btn] of Object.entries(buttons)) {
    if (!btn) continue;
    const on = btn.getAttribute('aria-pressed') === 'true';
    if (on !== defaults[key]) s[key] = on;
  }

  const neighbourhoodMode = $neighbourhoodsToggle?.dataset?.mode || neighbourhoodsMode;
  if (neighbourhoodMode === 'clusters' || neighbourhoodMode === 'individual') {
    s.neighbourhoodsMode = neighbourhoodMode;
  }
  if (zoningChangesMode === 'show' || zoningChangesMode === 'filter') {
    s.zoningChangesMode = zoningChangesMode;
  }

  // "Number parcels" — emit the user's CHOICE, not whether it's currently
  // in effect. `numberable` depends on a result set the recipient hasn't
  // run yet; dropping the param because this page happens to show one
  // parcel would strip the setting out of a shared link.
  if (numberingOn) s.numberingToggle = true;
  if (numberingEntryOrder) s.numberingOrder = true;
  if (pinOn) s.pinToggle = true;

  if (currentSort?.col) s.sortCol = currentSort.col;
  if (currentSort?.dir) s.sortDir = currentSort.dir;

  // Tab: only emit when on the Sales Analysis tab; Property is
  // the page default and stays out of the URL.
  const salesPanel = document.getElementById('tab-panel-sales');
  if (salesPanel && !salesPanel.hidden) s.tab = 'sales';

  // Subject roll (Sales tab). Emit whatever the user typed — the
  // normalize step happens on read in runSalesAnalysis so 10- or
  // 11-digit shareable URLs both work.
  const subjectRollEl = document.getElementById('subject-roll');
  const subjectRollVal = (subjectRollEl?.value || '').trim();
  if (subjectRollVal) s.subjectRoll = subjectRollVal;

  // Radius from the subject (Sales tab). Blank / 0 is the default and
  // stays out of the URL. Emitted whatever the subject roll is doing —
  // the same reasoning as "Number parcels": a shared link must carry the
  // setting the sender typed, not whether it happened to be in effect.
  const radiusVal = (document.getElementById('sales-radius-km')?.value || '').trim();
  if (radiusVal !== '' && Number(radiusVal) > 0) s.salesRadiusKm = radiusVal;

  // N1 crosswalk filter (Sales tab). 'any' is the default and stays
  // out of the URL.
  const n1Val = document.getElementById('sales-n1-filter')?.value;
  if (n1Val === 'matched' || n1Val === 'unmatched') s.salesN1 = n1Val;

  return s;
}

// Apply a decoded state object to the UI. Inputs get assigned
// synchronously; toggles are flipped by clicking the button so each
// underlying handler runs its full bookkeeping (aria-pressed, button
// label, source fetch, etc.).
function applyUrlState(state) {
  if (!state || Object.keys(state).length === 0) return;
  if ('lot' in state)           $lot.value           = state.lot;
  if ('block' in state)         $block.value         = state.block;
  if ('plan' in state)          $plan.value          = state.plan;
  if ('desc' in state)          $desc.value          = state.desc;
  if ('roll' in state)          $roll.value          = state.roll;
  if ('addressFrom' in state)   $addressFrom.value   = state.addressFrom;
  if ('addressTo' in state)     $addressTo.value     = state.addressTo;
  if ('addressStreet' in state) $addressStreet.value = state.addressStreet;
  if (state.addressStreetExact && state.addressStreet) $addressStreet.dataset.exactStreet = state.addressStreet;
  if ('zoning' in state)        $zoning.value        = state.zoning;
  // Only a value the drop-down actually offers; a stale or hand-edited URL
  // leaves the filter off rather than selecting nothing visible.
  if ('pucs' in state && $pucsFilter && pucsFilterCodes(state.pucs).length) $pucsFilter.value = state.pucs;
  if ('suite' in state)         $suite.value         = state.suite;
  if ('condoUnit' in state)     $condoUnit.value     = state.condoUnit;
  if ('condoPlan' in state)     $condoPlan.value     = state.condoPlan;
  if ('duMode' in state) {
    $duMode.value = state.duMode;
    $duMode.dispatchEvent(new Event('change'));
  }
  if ('duMin' in state) $duMin.value = String(state.duMin);
  if ('publicNoticesYears' in state && $publicNoticesYears) {
    $publicNoticesYears.value = cleanNoticeYears(state.publicNoticesYears);
  }
  if ('publicNoticesParcelsMin' in state && $publicNoticesParcelsMin) $publicNoticesParcelsMin.value = String(state.publicNoticesParcelsMin);
  if ('publicNoticesParcelsMax' in state && $publicNoticesParcelsMax) $publicNoticesParcelsMax.value = String(state.publicNoticesParcelsMax);
  if ('newPlansYears' in state && $newPlansYears) $newPlansYears.value = state.newPlansYears;
  if ('newPlansLotsMin' in state && $newPlansLotsMin) $newPlansLotsMin.value = String(state.newPlansLotsMin);
  if ('newPlansLotsMax' in state && $newPlansLotsMax) $newPlansLotsMax.value = String(state.newPlansLotsMax);
  if ('trafficSource' in state && $trafficSource) $trafficSource.value = cleanTrafficSource(state.trafficSource);
  // Links from before the shared Within dropdown carried the permits'
  // own period (ry=); it applies when the link has no New development one.
  if ('redevYears' in state && !('newPlansYears' in state) && $newPlansYears) $newPlansYears.value = cleanRedevYears(state.redevYears);
  if ('redevFocus' in state && $redevFocus) $redevFocus.value = cleanRedevFocus(state.redevFocus);
  if ('redevArea' in state && $redevArea) $redevArea.value = cleanRedevArea(state.redevArea);
  if ('newCondosKind' in state && $newCondosKind) $newCondosKind.value = state.newCondosKind;
  if ('redevHomes' in state && $redevHomes) $redevHomes.value = cleanRedevHomes(state.redevHomes);
  if ('devPermitsShow' in state && $devPermitsShow) $devPermitsShow.value = cleanDevPermitShow(state.devPermitsShow);
  if ('heritageShow' in state && $heritageShow) $heritageShow.value = cleanHeritageShow(state.heritageShow);
  if ('publicNoticesSource' in state && $publicNoticesSource) {
    $publicNoticesSource.value = cleanNoticeSource(state.publicNoticesSource);
  }
  if ('mfMinDu' in state && $mfMinDu) {
    $mfMinDu.value = String(state.mfMinDu);
    $mfMinDu.dispatchEvent(new Event('change'));
  }

  const toggles = {
    surveyToggle: $surveyToggle, assessToggle: $assessToggle,
    allParcelsToggle: $allParcelsToggle, allSurveyToggle: $allSurveyToggle, dwellingUnitsToggle: $dwellingUnitsToggle, mfToggle: $mfToggle, zoningToggle: $zoningToggle,
    trafficToggle: $trafficToggle,
    secondaryPlansToggle: $secondaryPlansToggle,
    infillToggle: $infillToggle, mallsCorridorsToggle: $mallsCorridorsToggle,
    airportToggle: $airportToggle, ourWpgToggle: $ourWpgToggle, downtownToggle: $downtownToggle, transitWalkshedToggle: $transitWalkshedToggle, centrePortToggle: $centrePortToggle,
    districtPlannersToggle: $districtPlannersToggle,
    transitToggle: $transitToggle,
    contamToggle: $contamToggle, mlsToggle: $mlsToggle, dimensionsToggle: $dimensionsToggle,
    floodDfaToggle: $floodDfaToggle, floodSmaToggle: $floodSmaToggle, floodF200Toggle: $floodF200Toggle, floodHistToggle: $floodHistToggle, floodCorridorToggle: $floodCorridorToggle, unitLabelsToggle: $unitLabelsToggle,
    streetsToggle: $streetsToggle, publicNoticesToggle: $publicNoticesToggle,
    newPlansToggle: $newPlansToggle, newCondosToggle: $newCondosToggle, redevToggle: $redevToggle,
    devPermitsToggle: $devPermitsToggle, heritageToggle: $heritageToggle,
  };
  for (const [key, btn] of Object.entries(toggles)) {
    if (!btn || !(key in state)) continue;
    const cur = btn.getAttribute('aria-pressed') === 'true';
    if (cur !== state[key]) btn.click();
  }

  if (state.neighbourhoodsMode === 'clusters' || state.neighbourhoodsMode === 'individual') {
    setNeighbourhoodsMode(state.neighbourhoodsMode);
  }
  if (state.zoningChangesMode === 'show' || state.zoningChangesMode === 'filter') {
    setZoningChangesMode(state.zoningChangesMode, { fromUrl: true });
  }

  // Numbering: set the flag and the checkbox directly rather than
  // .click()ing it. There is no result set yet at this point in init, so
  // the change handler would only toggle a body class that the first
  // renderTable recomputes anyway — and clicking would fire an extra URL
  // write mid-restore.
  if ('numberingOrder' in state) {
    numberingEntryOrder = !!state.numberingOrder;
    if ($numberingOrderToggle) $numberingOrderToggle.checked = numberingEntryOrder;
  }
  if ('numberingToggle' in state) {
    numberingOn = !!state.numberingToggle;
    if ($numberingToggle) $numberingToggle.checked = numberingOn;
  }
  // The boxes were set without a change event, so repaint the pill by hand.
  if ('numberingOrder' in state || 'numberingToggle' in state) pillPainters.numbering?.();
  if ('pinToggle' in state) {
    pinOn = !!state.pinToggle;
    if ($pinToggle) $pinToggle.checked = pinOn;
    pillPainters.locator?.();
  }

  if (state.sortCol) {
    currentSort = { col: state.sortCol, dir: state.sortDir === 'desc' ? 'desc' : 'asc' };
    updateSortIndicators();
  }

  if (state.tab && (state.tab === 'sales' || state.tab === 'property')) {
    // skipFocus so a shared URL doesn't yank focus to the dropzone.
    setActiveTab(state.tab, { skipFocus: true });
  }

  if ('subjectRoll' in state) {
    const sr = document.getElementById('subject-roll');
    if (sr) sr.value = String(state.subjectRoll);
    // chipInput hasn't bound to #subject-roll yet at this point in
    // module init — it picks up the value when wireSalesTab runs
    // later. No need to dispatch a render event.
  }

  if ('salesRadiusKm' in state) {
    const el = document.getElementById('sales-radius-km');
    if (el) el.value = String(state.salesRadiusKm);
  }

  if ('salesN1' in state) {
    const el = document.getElementById('sales-n1-filter');
    if (el) el.value = state.salesN1;
  }

}

// rAF-coalesced replaceState. A rapid sequence of edits collapses
// into a single history write so typing in an input doesn't spam
// browser history.
let urlWritePending = false;
function writeUrlStateNow() {
  try {
    const qs = encodeState(captureUrlState());
    const url = qs ? `${location.pathname}?${qs}` : location.pathname;
    history.replaceState(null, '', url);
  } catch (err) {
    console.warn('URL state write failed (non-fatal):', err);
  }
}

function queueUrlWrite() {
  if (urlWritePending) return;
  urlWritePending = true;
  requestAnimationFrame(() => {
    urlWritePending = false;
    writeUrlStateNow();
  });
}

// Hook every relevant input + button so each edit refreshes the URL.
// Inputs fire 'input' on every keystroke; selects fire 'change'.
for (const el of [$lot, $block, $plan, $desc, $condoUnit, $condoPlan, $suite, $addressFrom, $addressTo, $addressStreet, $zoning, $duMin]) {
  if (el) el.addEventListener('input', queueUrlWrite);
}
if ($duMode) $duMode.addEventListener('change', queueUrlWrite);
if ($pucsFilter) $pucsFilter.addEventListener('change', queueUrlWrite);
// #roll is a hidden input wrapped by chipInput; the chip module
// dispatches 'input' on the hidden input when chips change, so the
// same listener catches it.
if ($roll) $roll.addEventListener('input', queueUrlWrite);
// Every overlay toggle button — extra listener runs after the
// toggle handler so it sees the post-flip aria-pressed value.
for (const btn of [
  $surveyToggle, $assessToggle, $allParcelsToggle, $allSurveyToggle, $dwellingUnitsToggle, $mfToggle,
  $zoningToggle, $trafficToggle,
  $secondaryPlansToggle, $infillToggle, $mallsCorridorsToggle, $airportToggle, $ourWpgToggle, $downtownToggle,
  $transitWalkshedToggle, $centrePortToggle, $districtPlannersToggle,
  $transitToggle,
  $neighbourhoodsToggle,
  $streetsToggle,
  $contamToggle, $mlsToggle, $dimensionsToggle,
  $floodDfaToggle, $floodSmaToggle, $floodF200Toggle, $floodHistToggle, $floodCorridorToggle, $unitLabelsToggle,
  $publicNoticesToggle, $newPlansToggle, $newCondosToggle, $redevToggle, $devPermitsToggle, $heritageToggle,
]) {
  if (btn) btn.addEventListener('click', queueUrlWrite);
}
if ($publicNoticesYears) $publicNoticesYears.addEventListener('change', queueUrlWrite);
if ($publicNoticesSource) $publicNoticesSource.addEventListener('change', queueUrlWrite);

// Wire sortable column headers.
const SORTABLE_KEYS = new Set(COLUMNS.filter((c) => c.sortable).map((c) => c.key));
for (const th of document.querySelectorAll('#results th[data-col]')) {
  th.addEventListener('click', () => {
    const col = th.dataset.col;
    if (!SORTABLE_KEYS.has(col)) return;   // the select column is not a sort target
    if (currentSort.col === col) {
      currentSort.dir = currentSort.dir === 'asc' ? 'desc' : 'asc';
    } else {
      currentSort = { col, dir: 'asc' };
    }
    updateSortIndicators();
    // Re-render from the UNFILTERED set: renderTable re-applies any
    // drawn-shape filter itself, and handing it currentRows (already
    // narrowed) would bake the narrowing in permanently.
    if (fullRows.length > 0) renderTable(fullRows);
    queueUrlWrite();
  });
}

// The initial decode + apply happens earlier (before initChipInput)
// so the chip module sees the URL-state $roll.value at init time.
// Search-input listeners attached above will start writing back to
// the URL on the user's next edit.

// Bumped by every run that replaces the displayed result set: a Property
// Search (runSearch) and a sales analysis (runSalesAnalysis, which every
// sales upload and sidebar filter goes through). Each run takes its own
// generation before its first await.
let searchGeneration = 0;
/** True once a newer search or sales run has started since `gen` was
 *  taken. Every async stage of a search checks this after each await and
 *  stops cold. Without it a slow earlier search finishing after a newer one
 *  overwrote the newer table and map with its own parcels: Enter in any
 *  field starts a search while one is running (setBusy only locks the
 *  Search button), and a 1,000-parcel search landing 5 s after a single
 *  roll put the 1,000 back with its own status line. A superseded run must
 *  not touch the status line or the busy state either: those belong to the
 *  search that replaced it. Ported from the Manitoba app (PR #196). */
function searchSuperseded(gen) { return gen !== searchGeneration; }

async function runSearch() {
  // Taken before the first await: see searchSuperseded().
  const gen = ++searchGeneration;
  // A stale include shape from a previous area would filter the new
  // results down to nothing, so every fresh Search erases the drawn
  // shapes. Silent: this run repopulates the table itself, and an emit
  // here would re-filter the outgoing result set on the way out.
  resetShapesSilently();
  // Row culling belongs to the result set it was done on. Carrying it into
  // the next search would hide rows the user never looked at. Not
  // persisted anywhere, so this is the whole reset.
  deselectedRowKeys = new Set();
  // The unmatched-sales drawer describes a sales CSV, not this search.
  renderUnmatchedPanel([]);
  // Entry order for "Number parcels": the Roll # chips, as entered. An
  // address / legal search leaves this null, which hides the checkbox.
  propertyRollOrder = buildEnteredRollOrder($roll.value);
  // Property Search flips the body out of sales mode + restores the
  // property-mode column-visibility set (Quick lookup default or
  // whatever the user has persisted for property mode).
  document.body.classList.remove('sales-mode');
  document.body.classList.remove('subject-set');
  setColumnMode('property');
  // Clear the sales-tab subject highlight when switching to a
  // property search so the blue parcel doesn't linger on the map. The
  // radius ring goes with it: a ring with no subject on screen is a
  // circle drawn around nothing.
  mapReady.then(() => {
    setSubjectData(map, null);
    setSubjectRadiusData(map, null);
    // The sale dots go with them: a property search is not a sale set, and
    // leaving them would put the last comp search's colours over it.
    setSalesPointsData(map, null);
  });
  categoryColorSlots = new Map();
  renderCategoryLegend();
  const inputs = {
    lot: $lot.value.trim(),
    block: $block.value.trim(),
    plan: $plan.value.trim(),
    desc: $desc.value.trim(),
    roll: $roll.value.trim(),
    addressFrom:   $addressFrom.value.trim(),
    addressTo:     $addressTo.value.trim(),
    addressStreet: $addressStreet.value.trim(),
    addressStreetExact: isExactStreetPick($addressStreet),
    zoning: $zoning.value.trim(),
    suite: $suite.value.trim(),
    condoUnit: $condoUnit.value.trim(),
    condoPlan: $condoPlan.value.trim(),
    // DU filter: 'zero' = vacant lots only, 'min' = ≥ N units, '' = no filter.
    // The minimum is captured separately so it persists across mode swaps.
    duMode: $duMode.value,
    duMin: parseInt($duMin.value, 10) || null,
    // Water influence. Either box on its own is a real query — the
    // whole point is that frontage and near-water are different
    // markets — so each counts as an assessment-side filter and can
    // drive a search with no other field filled.
    waterfront: !!$waterFront?.checked,
    nearWater:  !!$waterNear?.checked,
    // Property use: the PUCS codes the drop-down selects ([] = no filter).
    // Like water, a real query on its own.
    pucs: pucsFilterCodes($pucsFilter?.value),
  };

  const anyLegal = inputs.lot || inputs.block || inputs.plan || inputs.desc
    || inputs.condoUnit || inputs.condoPlan;
  const anyDu = inputs.duMode === 'zero' || (inputs.duMode === 'min' && inputs.duMin > 0);
  const anyAddress = inputs.addressFrom || inputs.addressTo || inputs.addressStreet;
  const anyWater = inputs.waterfront || inputs.nearWater;
  const anyPucs = inputs.pucs.length > 0;
  const anyAssess = inputs.roll || anyAddress || inputs.zoning || inputs.suite || anyDu || anyWater || anyPucs;

  if (!anyLegal && !anyAssess) {
    setCount('Enter at least one search field.');
    clearTable();
    setParcels(EMPTY_FC);
    return;
  }

  setBusy(true);
  setCount('Searching…');
  clearTable();
  // After clearTable (which drops it): this result set is a Property Search,
  // so Historical being switched on, off or to another date re-runs it.
  propertySearchShown = true;
  // Clear both layers + civic-address labels from any previous search;
  // each flow repopulates them as data arrives.
  setParcels(EMPTY_FC, EMPTY_FC);
  mapReady.then(() => setCivicAddresses(map, EMPTY_FC));

  try {
    if (anyAssess) {
      await runAssessmentSearch(inputs, gen);
    } else {
      await runLegalSearch(inputs, gen);
    }
  } finally {
    // A superseded run leaves both to the search that replaced it: its
    // own finally clears the button and turns the fabric on for ITS set.
    if (!searchSuperseded(gen)) {
      setBusy(false);
      // In finally, not after the awaits: a late step (the legal-description
      // join) can throw after the parcels are already on the grid, and those
      // results still deserve the fabric under them. The function's own
      // "found anything" check keeps an empty or failed search from turning
      // it on.
      autoEnableCitywideParcels();
    }
  }
}

/**
 * Turn All Assessment Parcels on after a search lands, so the results sit
 * on the grey citywide parcel wash by default (Jason, 2026-10-07; the same
 * default as the Manitoba app's Assessment Parcels). Property Search only.
 * Only when the search found something: both result sets are emptied at
 * the start of every search, so a non-empty one means this search's
 * results. Goes through the layer's own toggle so its button state stays
 * honest, and is not awaited, so the tiles load behind the finished
 * results. One citywide PMTiles archive, so unlike Manitoba there is no
 * per-area fetch to cap.
 */
function autoEnableCitywideParcels() {
  if (getActiveTab() !== 'property') return;
  if (citywideParcelsEnabled || !$allParcelsToggle) return;
  const found = (lastFullAssessFc?.features?.length || 0) + (lastFullSurveyFc?.features?.length || 0);
  if (found === 0) return;
  toggleCitywideParcels()
    .catch((err) => console.warn('auto All Assessment Parcels failed', err));
}

/**
 * Load a resolved list of rolls into the Property Search form and run it.
 *
 * The list becomes an ordinary Roll # search — the same hidden #roll input
 * a typed chip list writes to — rather than a display mode of its own.
 * That is the whole integration: everything downstream (the grid, the map
 * layers, CSV export, and the Entry-order numbering that reads the roll
 * list back in the order it was entered) already knows how to handle it.
 *
 * EVERY OTHER SEARCH FIELD IS CLEARED FIRST. Search ANDs its filters, so a
 * street name or zoning code left over from the previous search would
 * quietly cut the imported list down — the user would see 3 of their 40
 * addresses on the map with nothing saying why. Clearing is the only
 * behaviour that makes the result mean what the list says.
 */
function applyImportedRollList(rolls, stats = null, noun = 'imported') {
  if (!rolls?.length) return;
  for (const el of [$lot, $block, $plan, $desc, $condoUnit, $condoPlan, $suite, $addressFrom, $addressTo, $addressStreet, $zoning]) {
    if (el) el.value = '';
  }
  if ($duMode) $duMode.value = '';
  if ($pucsFilter) $pucsFilter.value = '';
  if ($waterFront) $waterFront.checked = false;
  if ($waterNear) $waterNear.checked = false;
  // Set without events, so repaint the water pill and the badge by hand.
  pillPainters.water?.();
  renderAdvancedFilterBadge();
  $roll.value = rolls.join(',');
  // The chip module holds its list as internal state seeded at init, so
  // setting .value alone would move the search while the chips on screen
  // went on showing the old roll. This is the event it listens for.
  $roll.dispatchEvent(new Event('chip-input:reseed'));
  setActiveTab('property', { skipFocus: true });
  const dropped = stats && stats.rows > stats.selected
    ? ` (${stats.rows - stats.selected} of ${stats.rows} rows not included)`
    : '';
  setCount(`Searching ${rolls.length} ${noun} parcel${rolls.length === 1 ? '' : 's'}${dropped}…`);
  return runSearch();
}

/** Paint the Sales tab's imported-list pill from salesListFilter. */
function renderSalesListFilter() {
  const $pill = document.getElementById('sales-list-filter');
  const $label = document.getElementById('sales-list-filter-label');
  if (!$pill) return;
  if (!salesListFilter) { $pill.hidden = true; return; }
  if ($label) $label.textContent = salesListFilter.label;
  $pill.hidden = false;
}

// ---------- Map / zoning helpers ----------

/**
 * Push a parcel FC onto the map and remember it. The remembered FC lets
 * the zoning toggle refresh without re-running the search. Triggers a
 * zoning refresh if the layer is currently enabled.
 */
/**
 * Stamp `_waterColor` on each feature so the water-influence layers can
 * paint straight off a data-driven `['get', '_waterColor']` expression.
 * A MapLibre `match` over the raw property_influences string could not
 * do this: the field is multi-valued, so the colour depends on parsing
 * it, which only lib/water.js does.
 */
function stampWaterColors(fc) {
  for (const f of fc?.features || []) {
    const c = waterColor(waterOf(f.properties));
    if (c) f.properties._waterColor = c;
    else delete f.properties?._waterColor;
  }
  return fc;
}

function setParcels(surveyFc, assessFc = EMPTY_FC, { fit = true } = {}) {
  stampWaterColors(surveyFc);
  stampWaterColors(assessFc);
  // Remember what was handed in BEFORE the area filter narrows it, so
  // erasing a shape can restore the full set without a re-search.
  lastFullSurveyFc = surveyFc;
  lastFullAssessFc = assessFc;
  const shapes = getMapShapes();
  if (shapes.length > 0) {
    surveyFc = filterFcByShapes(surveyFc, shapes);
    assessFc = filterFcByShapes(assessFc, shapes);
  }
  // Drop culled rows BEFORE the per-parcel dedupe, not after. A parcel that
  // sold twice contributes two features here; unticking ONE of those sales
  // must not remove the parcel while its other sale is still on the grid.
  // Filtering first and deduping second gives that for free: the parcel
  // survives as long as any of its rows is still ticked. The survey side is
  // filtered too, so an unticked joined row leaves the map (and the
  // dimensions overlay, which reads lastSurveyFc below) entirely.
  surveyFc = filterFcBySelection(surveyFc);
  assessFc = filterFcBySelection(assessFc);
  // Stash the survey FC separately so the dimensions overlay can tie
  // its edge labels to the legal-lot polygons only — assessment-parcel
  // edges describe building footprints, which aren't useful as "lot
  // dimensions" in the appraisal sense.
  lastSurveyFc = surveyFc;
  // Dedupe assess-side polygons by geometry before pushing to the map.
  // Condo buildings (e.g. 635 Ballantrae has 52 units) carry one
  // assessment roll per unit, all with the same building footprint.
  // Without dedupe, 52 stacked translucent fills render as solid dark
  // red and clicking the polygon scrolls the table to whichever unit
  // MapLibre happened to return first — confusing UX. Dedupe the MAP
  // (so the polygon is drawn once) while the TABLE keeps every row.
  const mapAssessFc = dedupeByGeometryHash(assessFc);
  lastDimAssessFc = mapAssessFc;
  // Parcels on the map: offer the locator pins, one per group. Taken from
  // the drawn set (area filter and unticked rows already out, condo units
  // deduped), so a culled parcel takes its pin away. The survey lots stand
  // in when a flow drew no assessment parcels.
  const pinFeats = (mapAssessFc.features?.length ? mapAssessFc.features : surveyFc.features || [])
    .filter((f) => f?.geometry);
  pinFeatureCount = pinFeats.length;
  pinPoints = pinFeats.length === 1
    ? [shapeFeatureCentroid(pinFeats[0])].filter(Boolean)
    : clusterPinPoints(pinFeats);
  if ($locatorPillRow) $locatorPillRow.hidden = !pinPoints.length;
  mapReady.then(() => {
    showResults(map, surveyFc, mapAssessFc, { fit });
    setResultPin(map, pinOn ? pinPoints : null);
    refreshZoning();
    refreshDimensions();
  });
}

// ---------- Drawn-shape area filter ----------
//
// Radius / rectangle / polygon shapes drawn on the map (drawShapes.js)
// narrow the rendered result set: table, map highlight, count line and
// CSV export together. Shapes never re-query — they filter what the
// search already returned — so erasing one restores the full set with
// no network round-trip.
//
// Membership is tested on the parcel CENTROID (see lib/shapeFilter.js);
// a row with no placeable centroid fails once any shape exists rather
// than leaking into an area-narrowed comp set.

function filterFcByShapes(fc, shapes) {
  return {
    ...fc,
    features: (fc?.features || []).filter(
      (f) => passesShapeFilter(shapeFeatureCentroid(f), shapes)
    ),
  };
}

/** " · 12 of 340 shown (area filter)" — appended by setCount /
 *  setSalesCount so a filter the user can forget they drew, on a map
 *  they may have panned away from, can never silently empty the grid. */
function shapeFilterSuffix() {
  if (getMapShapes().length === 0) return '';
  return ` · ${shapeShown} of ${shapeTotal} parcels shown (area filter)`;
}

/**
 * Re-run the area filter after a shape is committed, flipped
 * include↔exclude, or erased. Re-renders from the remembered full sets,
 * so no search re-runs.
 *
 * Deliberately does NOT re-fit the map (a divergence from the Manitoba
 * app): the shape was just drawn in the current viewport, so the
 * narrowed set is by definition already on screen, and moving the map
 * out from under someone mid-draw — especially while they are about to
 * cut an exclude hole — is worse than leaving it put. That also gives
 * the zero-result case the right behaviour for free: the viewport keeps
 * its geographic anchor while the count line reads "0 of N".
 */
function refilterByShapes() {
  renderTable(fullRows);
  setParcels(lastFullSurveyFc, lastFullAssessFc, { fit: false });
  refreshCount();
}

onShapesChanged(refilterByShapes);

// The Sales tab's Area row (2026-12-17) arms the same toolbar tools, so there
// is one drawing state machine and the toolbar's active state stays right.
for (const b of document.querySelectorAll('[data-area-tool]')) {
  b.addEventListener('click', () => document.getElementById(`shape-tool-${b.dataset.areaTool}`)?.click());
}

/**
 * Toggle the survey-blue or assessment-red highlights on the map.
 * Lets the user simplify the view when both layers are too busy
 * (especially downtown where 50+ parcels overlap).
 *
 * `which` is 'survey' or 'assess'. Each toggle flips the corresponding
 * pair of fill+line layers on the underlying map source.
 */
function toggleLayer(which) {
  const btn = which === 'survey' ? $surveyToggle : $assessToggle;
  const fillId = which === 'survey' ? 'parcel-fill' : 'assess-context-fill';
  const lineId = which === 'survey' ? 'parcel-line' : 'assess-context-line';
  const wasActive = btn.classList.contains('active');
  const nowVisible = !wasActive;
  btn.classList.toggle('active', nowVisible);
  btn.setAttribute('aria-pressed', String(nowVisible));
  // The label stays put; the pressed (dark) state says whether the layer
  // is on, the same contract as every other overlay button. "Hide
  // Assessment Results" used to read as a third parcel layer beside All
  // Assessment Parcels rather than as this one's on state (Jason, 2026-09-14).
  mapReady.then(() => {
    const v = nowVisible ? 'visible' : 'none';
    if (map.getLayer(fillId)) map.setLayoutProperty(fillId, 'visibility', v);
    if (map.getLayer(lineId)) map.setLayoutProperty(lineId, 'visibility', v);
  });
}

/**
 * 3-state cycler for the Zoning button: off -> shading (coloured fill) ->
 * labels (zone codes + outlines, no fill) -> off. The citywide zoning data is
 * fetched once on the first activation (off -> shading) and reused for the
 * label state and re-toggles; the colour legend only shows in shading mode.
 */
const ZONING_LABELS = { off: 'Zoning', shading: 'Zoning: Shaded', selection: 'Zoning: Selection', labels: 'Zoning: Labels' };
async function toggleZoning() {
  // Selection (the Manitoba portal's "selected only" state) needs ticked
  // result parcels with a zone code joined on; without them the cycle goes
  // straight from Shaded to Labels rather than landing on an empty map.
  let next;
  if (zoningMode === 'off') next = 'shading';
  else if (zoningMode === 'shading') next = selectedZoneCodes({ top1Only: true }).size ? 'selection' : 'labels';
  else if (zoningMode === 'selection') next = 'labels';
  else next = 'off';
  const wasOff = zoningMode === 'off';
  zoningMode = next;
  const on = next !== 'off';
  $zoningToggle.setAttribute('aria-pressed', String(on));
  $zoningToggle.classList.toggle('active', on);
  $zoningToggle.dataset.mode = next;
  await mapReady;
  setZoningMode(map, next);
  // The colour legend is only meaningful when colour is on the map.
  if ($zoningLegend) $zoningLegend.hidden = next !== 'shading' && next !== 'selection';
  if (!on) { $zoningToggle.textContent = ZONING_LABELS.off; return; }
  // Later states reuse the already-loaded data; no fetch.
  if (!wasOff) {
    $zoningToggle.textContent = ZONING_LABELS[next];
    refreshZoningForSelection();
    return;
  }
  // First activation (off -> shading): fetch the citywide zoning. Cold
  // IndexedDB cache is ~10-15s; subsequent toggles read from disk in ms.
  $zoningToggle.disabled = true;
  $zoningToggle.textContent = 'Loading zoning…';
  try {
    await refreshZoning();
    // Phase 7 deferred zoning enrichment: a CSV upload doesn't run
    // enrichAssessmentZoning eagerly (would block 10+s on a cold multi-parcel
    // load). When the user turns Zoning on, enrich the current sales FC +
    // re-render so the % / Zoning 2 columns fill in.
    if (document.body.classList.contains('sales-mode')
        && lastFullAssessFc?.features?.length
        && salesData) {
      try {
        // Enrich the UNFILTERED sales FC. Reading lastParcelFc here
        // would pick up an active area filter's narrowed set, and
        // erasing the shape afterwards would come back short.
        const enriched = await enrichAssessmentZoning(lastFullAssessFc);
        if (enriched?.features) {
          const rows = enriched.features.map((f) => ({ assess: f, survey: null }));
          renderTable(rows);
          setParcels(EMPTY_FC, enriched, { fit: false });
          refreshCount();
        }
      } catch (zErr) {
        console.warn('Sales zoning enrichment failed (non-fatal):', zErr);
      }
    }
    $zoningToggle.textContent = ZONING_LABELS[zoningMode];
  } catch (err) {
    console.warn('zoning toggle failed', err);
    // Roll the toggle back to off so the user can retry.
    zoningMode = 'off';
    $zoningToggle.classList.remove('active');
    $zoningToggle.setAttribute('aria-pressed', 'false');
    $zoningToggle.dataset.mode = 'off';
    $zoningToggle.textContent = ZONING_LABELS.off;
    setZoningMode(map, 'off');
    if ($zoningLegend) $zoningLegend.hidden = true;
  } finally {
    $zoningToggle.disabled = false;
  }
}

// Manitoba Contaminated Sites Registry overlay. Lazy-fetches the
// CSV (filtered to Winnipeg) on first toggle, then caches the FC
// in IndexedDB for 7 days. Toggle is purely a layer-visibility flip
// after the first load. Mirrors the toggleTraffic pattern.
// Flood overlays (ported from the Manitoba app). Each group is a static
// same-origin file fetched on first toggle, then a visibility flip. The
// button's own aria-pressed is the state.
async function toggleFlood(key) {
  const btn = FLOOD_BUTTONS[key];
  if (!btn) return;
  const label = FLOOD_GROUPS.find((g) => g.key === key)?.label || 'Flood';
  const on = btn.getAttribute('aria-pressed') !== 'true';
  const paint = (v) => {
    btn.setAttribute('aria-pressed', String(v));
    btn.classList.toggle('active', v);
    renderFloodLegend();
  };
  paint(on);
  await mapReady;
  if (on && !floodLoaded.has(key)) {
    const text = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Loading...';
    try {
      setFloodData(map, key, await fetchFloodOverlay(key));
      floodLoaded.add(key);
    } catch (err) {
      console.warn(`${label} overlay failed`, err);
      paint(false);
      setFloodVisible(map, key, false);
      return;
    } finally {
      btn.disabled = false;
      btn.textContent = text;
    }
  }
  setFloodVisible(map, key, btn.getAttribute('aria-pressed') === 'true');
}

function renderFloodLegend() {
  if (!$floodLegend) return;
  const active = Object.entries(FLOOD_BUTTONS)
    .filter(([, b]) => b?.getAttribute('aria-pressed') === 'true').map(([k]) => k);
  const rows = floodLegendRows(active);
  $floodLegend.replaceChildren();
  $floodLegend.hidden = rows.length === 0;
  if (!rows.length) return;
  const title = document.createElement('strong');
  title.textContent = 'Flood zones';
  const ul = document.createElement('ul');
  for (const r of rows) {
    const li = document.createElement('li');
    const sw = document.createElement('span');
    sw.className = 'swatch';
    sw.style.background = r.color;
    li.append(sw, document.createTextNode(r.text));
    ul.appendChild(li);
  }
  $floodLegend.append(title, ul);
}

// Unit Labels (ported from the Manitoba app): Esri Canada unit numbers and
// building footprints. Vector tiles, nothing to fetch.
async function toggleUnitLabels() {
  const on = $unitLabelsToggle.getAttribute('aria-pressed') !== 'true';
  $unitLabelsToggle.setAttribute('aria-pressed', String(on));
  $unitLabelsToggle.classList.toggle('active', on);
  await mapReady;
  setUnitLabelsVisible(map, on);
}

// MLS Areas overlay (lib/mlsAreas.js, shared with the Manitoba app): a
// static same-origin file fetched on first toggle, then a visibility flip.
async function toggleMls() {
  mlsEnabled = !mlsEnabled;
  $mlsToggle.setAttribute('aria-pressed', String(mlsEnabled));
  $mlsToggle.classList.toggle('active', mlsEnabled);
  await mapReady;
  setMlsAreasVisible(map, mlsEnabled);
  if (!mlsEnabled || mlsLoaded) return;
  $mlsToggle.disabled = true;
  $mlsToggle.textContent = 'Loading...';
  try {
    setMlsAreasData(map, await fetchMlsAreas());
    mlsLoaded = true;
  } catch (err) {
    console.warn('MLS areas overlay failed', err);
    mlsEnabled = false;
    $mlsToggle.classList.remove('active');
    $mlsToggle.setAttribute('aria-pressed', 'false');
    setMlsAreasVisible(map, false);
  } finally {
    $mlsToggle.disabled = false;
    $mlsToggle.textContent = 'MLS Areas';
  }
}

// Public Notices & Rezonings (lib/publicNoticesLayer.js): adopted DMIS
// rezoning by-laws (zoning-amendments.json, one point per by-law at the
// centre of its parcels' Assessment centroids) plus live rezoning-type
// Public Notices at the City's own location. Everything loads once; the
// years dropdown only re-cuts the loaded features.
async function ensurePublicNotices() {
  if (publicNoticesAll) return publicNoticesAll;
  if (!publicNoticesLoad) {
    publicNoticesLoad = (async () => {
      const [json, rows] = await Promise.all([
        fetchZoningAmendments(),
        fetchRezoningNoticePoints().catch((e) => { console.warn('rezoning notice points failed (non-fatal)', e); return []; }),
      ]);
      let bylaws = { features: [], unplaced: 0 };
      if (json) {
        try {
          const centroids = await fetchRollCentroids(bylawRolls(json), json.generated || '');
          bylaws = bylawFeatures(json, centroids);
        } catch (e) { console.warn('by-law centroids failed (non-fatal)', e); }
      }
      const notices = noticeFeatures(rows);
      if (!json && !rows.length) throw new Error('no Public Notices or by-law data');
      publicNoticesAll = {
        features: [...bylaws.features, ...notices.features],
        unplaced: { bylaw: bylaws.unplaced, notice: notices.unplaced },
        hasBylaws: !!json,
      };
      return publicNoticesAll;
    })();
    publicNoticesLoad.catch(() => { publicNoticesLoad = null; });
  }
  return publicNoticesLoad;
}

function renderPublicNoticesLegend(shown, years, source = 'both') {
  const $legend = document.getElementById('public-notices-legend');
  const $rows = document.getElementById('public-notices-legend-rows');
  const $title = document.getElementById('public-notices-legend-title');
  const $note = document.getElementById('public-notices-legend-note');
  if (!$legend || !$rows) return;
  $legend.hidden = !publicNoticesEnabled;
  if (!publicNoticesEnabled) return;
  const counts = categoryCounts(shown);
  if ($title) {
    const what = source === 'notice' ? 'Rezoning notices' : source === 'bylaw' ? 'Adopted rezonings' : 'Public Notices & Rezonings';
    $title.textContent = `${what} — ${years === 'all' ? 'all years' : `last ${years} yr${years === '1' ? '' : 's'}`}`;
  }
  $rows.replaceChildren(...NOTICE_CATEGORIES.filter((c) => counts[c.key] > 0).map((c) => {
    const li = document.createElement('li');
    const sw = document.createElement('span');
    sw.className = 'swatch';
    sw.style.backgroundColor = c.color;
    li.append(sw, `${c.label} (${counts[c.key]})`);
    return li;
  }));
  if ($note) {
    const bits = [];
    const range = parcelRangeLabel($publicNoticesParcelsMin?.value, $publicNoticesParcelsMax?.value);
    if (range && source !== 'notice') bits.push(`By-laws on ${range}; notices have no parcel count and are all shown.`);
    if (!shown.length) bits.push(range ? 'Nothing in this period and parcel range.' : 'Nothing in this period.');
    if (source !== 'notice') bits.push('By-laws: City DMIS, 1997 on.');
    if (source !== 'bylaw') bits.push('Notices: Open Data, 2025 on.');
    const u = publicNoticesAll?.unplaced || {};
    const unplaced = (source !== 'notice' ? u.bylaw || 0 : 0) + (source !== 'bylaw' ? u.notice || 0 : 0);
    if (unplaced) bits.push(`${unplaced} could not be placed.`);
    if (publicNoticesAll && !publicNoticesAll.hasBylaws && source !== 'notice') bits.push('By-law index not built — notices only.');
    $note.textContent = bits.join(' ');
  }
}

function applyPublicNoticesYears() {
  if (!publicNoticesAll) return;
  const years = cleanNoticeYears($publicNoticesYears?.value);
  const source = cleanNoticeSource($publicNoticesSource?.value);
  const shown = filterByParcels(
    filterBySource(filterByYears(publicNoticesAll.features, years), source),
    $publicNoticesParcelsMin?.value, $publicNoticesParcelsMax?.value,
  );
  setPublicNoticesData(map, shown);
  renderPublicNoticesLegend(shown, years, source);
}

function onPublicNoticesFilterChange() {
  if (publicNoticesEnabled) applyPublicNoticesYears();
}

function onPublicNoticesParcelsChange() {
  for (const el of [$publicNoticesParcelsMin, $publicNoticesParcelsMax]) {
    if (el && el.value !== '' && cleanLotBound(el.value) == null) el.value = '';   // junk → no limit
  }
  queueUrlWrite();
  onPublicNoticesFilterChange();
}

async function togglePublicNotices() {
  publicNoticesEnabled = !publicNoticesEnabled;
  $publicNoticesToggle.setAttribute('aria-pressed', String(publicNoticesEnabled));
  $publicNoticesToggle.classList.toggle('active', publicNoticesEnabled);
  await mapReady;
  setPublicNoticesVisible(map, publicNoticesEnabled);
  if (!publicNoticesEnabled) { renderPublicNoticesLegend([], ''); return; }
  if (!publicNoticesAll) {
    $publicNoticesToggle.disabled = true;
    $publicNoticesToggle.textContent = 'Loading...';
    try {
      await ensurePublicNotices();
    } catch (err) {
      console.warn('Public Notices & Rezonings overlay failed', err);
      publicNoticesEnabled = false;
      $publicNoticesToggle.classList.remove('active');
      $publicNoticesToggle.setAttribute('aria-pressed', 'false');
      setPublicNoticesVisible(map, false);
    } finally {
      $publicNoticesToggle.disabled = false;
      $publicNoticesToggle.textContent = 'Public Notices & Rezonings';
    }
    if (!publicNoticesEnabled) { renderPublicNoticesLegend([], ''); return; }
  }
  applyPublicNoticesYears();
}

// Redevelopment permits (lib/redevelopmentPermits.js, Reference group):
// Construct New + Demolish permits for ten years load once; the period and
// new-homes dropdowns only re-cut them. The card summarises the subject's
// neighbourhood cluster and a 1 km ring. The subject is the parcel on the
// summary card when it is open, else the centre of the results when they
// sit close together (a citywide zoning search has no single subject).
const REDEV_RESULTS_SPREAD_KM = 2;

async function ensureRedev() {
  if (redevAll) return redevAll;
  if (!redevLoad) {
    redevLoad = (async () => {
      const rows = await fetchRedevelopmentPermits(redevFetchSince());
      const { events, unplaced } = permitEvents(rows);
      if (!events.length) throw new Error('no redevelopment permits returned');
      const developing = developingNeighbourhoods(events);
      redevAll = { features: redevFeatures(events, developing), unplaced };
      return redevAll;
    })();
    redevLoad.catch(() => { redevLoad = null; });
  }
  return redevLoad;
}

/** {pt: [lon, lat], label} for the summary, or {reason} when there is none. */
function redevSubject() {
  const a = parcelSummaryRecord;
  if ($parcelSummary && !$parcelSummary.hidden && a) {
    const lat = Number(a.centroid_lat);
    const lon = Number(a.centroid_lon);
    if (Number.isFinite(lat) && Number.isFinite(lon) && lat && lon) {
      return { pt: [lon, lat], label: properCaseAddress(a.full_address) || (a.roll_number ? `Roll ${a.roll_number}` : 'Selected parcel') };
    }
  }
  const pts = [];
  for (const r of currentRows || []) {
    const c = shapeRowCentroid(r);
    if (c && Number.isFinite(c.lng) && Number.isFinite(c.lat)) pts.push([c.lng, c.lat]);
  }
  if (!pts.length) return { reason: 'Search for a property, or click a result, to summarise its area.' };
  const mid = [pts.reduce((t, p) => t + p[0], 0) / pts.length, pts.reduce((t, p) => t + p[1], 0) / pts.length];
  if (pts.some((p) => redevDistanceKm(mid, p) > REDEV_RESULTS_SPREAD_KM)) {
    return { reason: 'The results are spread out; click one result to summarise its area.' };
  }
  const label = pts.length === 1
    ? (properCaseAddress(currentRows[0]?.assess?.properties?.full_address) || 'the result')
    : `centre of ${pts.length} results`;
  return { pt: mid, label };
}

let redevSummaryTextCache = '';

function renderRedevCard(shown, years, subject, clusterName, summary, radiusKm = null) {
  const $legend = document.getElementById('redev-legend');
  const $rows = document.getElementById('redev-legend-rows');
  const $title = document.getElementById('redev-legend-title');
  const $summary = document.getElementById('redev-summary');
  const $note = document.getElementById('redev-legend-note');
  if (!$legend || !$rows) return;
  $legend.hidden = !redevEnabled;
  if (!redevEnabled) return;
  const homes = cleanRedevHomes($redevHomes?.value);
  const focus = cleanRedevFocus($redevFocus?.value);
  const groups = redevFocusGroups(focus);
  // New homes is only a choice when houses are in the focus.
  if ($redevHomes) $redevHomes.disabled = !groups.has('home');
  const focusLabel = {
    all: 'Redevelopment permits', res: 'Residential permits',
    'multi-nonres': 'Commercial + multi-family permits', nonres: 'Commercial / other permits',
  }[focus];
  if ($title) $title.textContent = `${focusLabel} — ${years === 'all' ? `since ${redevFetchSince().slice(0, 4)}` : `last ${years} year${years === '1' ? '' : 's'}`}`;
  $rows.replaceChildren(...redevFocusCategories(focus).map((c) => {
    const li = document.createElement('li');
    const dot = document.createElement('span');
    dot.className = 'redev-dot';
    dot.style.backgroundColor = c.color;
    li.append(dot, c.label);
    return li;
  }));
  // New-subdivision rows only matter where there are some: a mature area
  // (none in the cluster or the ring) drops them from legend and table.
  const subdivisionCount = summary
    ? (summary.cluster?.newHomeDeveloping || 0) + (summary.ring?.newHomeDeveloping || 0)
    : null;
  const showSubdivision = homes === 'auto' && subdivisionCount !== 0 && groups.has('home');
  if (showSubdivision) {
    const li = document.createElement('li');
    const dot = document.createElement('span');
    dot.className = 'redev-dot faded';
    dot.style.backgroundColor = REDEV_CATEGORIES.find((c) => c.key === 'new-home').color;
    li.append(dot, 'New home, new subdivision');
    $rows.append(li);
  }

  redevSummaryTextCache = '';
  if ($summary) {
    $summary.replaceChildren();
    if (!subject?.pt) {
      const p = document.createElement('p');
      p.className = 'redev-subject';
      p.textContent = subject?.reason || '';
      $summary.append(p);
    } else {
      const { cluster, ring } = summary;
      const p = document.createElement('p');
      p.className = 'redev-subject';
      p.textContent = `Around ${subject.label}${clusterName ? ` · ${clusterName} cluster` : ''}`;
      $summary.append(p);
      const cols = [cluster ? 'Cluster' : null, ring ? `${radiusKm} km` : null].filter(Boolean);
      const sets = [cluster, ring].filter(Boolean);
      const table = document.createElement('table');
      const head = document.createElement('thead');
      head.innerHTML = '<tr><th></th></tr>';
      for (const c of cols) { const th = document.createElement('th'); th.textContent = c; head.firstChild.append(th); }
      table.append(head);
      const body = document.createElement('tbody');
      const fmt = (n) => Number(n || 0).toLocaleString('en-CA');
      const homesIn = groups.has('home');
      const multiIn = groups.has('multi');
      const rowsDef = [
        ['Teardown rebuilds', (c) => c.rebuild],
        ['Demolitions, not rebuilt', (c) => c.demo],
        ...(homesIn ? [['New homes', (c) => c.newHome]] : []),
        ...(showSubdivision ? [['in new subdivisions', (c) => c.newHomeDeveloping, 'redev-sub']] : []),
        ...(multiIn ? [['Multi-family projects', (c) => c.newMulti], ['units', (c) => c.multiUnits, 'redev-sub']] : []),
        ...(groups.has('nonres') ? [['Commercial / other', (c) => c.newNonres]] : []),
        ...(homesIn || multiIn ? [['Net dwelling units', (c) => (c.net > 0 ? `+${fmt(c.net)}` : fmt(c.net)), null, 'redev-net']] : []),
      ];
      for (const [label, get, cls, rowCls] of rowsDef) {
        const tr = document.createElement('tr');
        if (rowCls) tr.className = rowCls;
        const td0 = document.createElement('td');
        td0.textContent = label;
        if (cls) td0.className = cls;
        tr.append(td0);
        for (const c of sets) {
          const td = document.createElement('td');
          const v = get(c);
          td.textContent = typeof v === 'string' ? v : fmt(v);
          tr.append(td);
        }
        body.append(tr);
      }
      table.append(body);
      $summary.append(table);
      // Demolitions + rebuilds by year, for the cluster (else the ring):
      // is the turnover recent or tailing off?
      const yearsOf = (cluster || ring).byYear;
      const ys = Object.keys(yearsOf).sort();
      if (ys.length) {
        const line = document.createElement('p');
        line.className = 'redev-years-line';
        line.textContent = `Demolitions by year (${cluster ? 'cluster' : `${radiusKm} km`}): `
          + ys.map((y) => `${y} ${yearsOf[y].demo + yearsOf[y].rebuild}`).join(' · ');
        $summary.append(line);
      }
      redevSummaryTextCache = redevSummaryText(summary, { clusterName, years, radiusKm, focus });
      const actions = document.createElement('div');
      actions.className = 'redev-actions';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'secondary';
      btn.textContent = 'Copy summary';
      btn.title = redevSummaryTextCache;
      const done = document.createElement('span');
      done.className = 'redev-copied';
      btn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(redevSummaryTextCache);
          done.textContent = 'Copied';
        } catch {
          done.textContent = 'Copy failed';
        }
        setTimeout(() => { done.textContent = ''; }, 1800);
      });
      actions.append(btn, done);
      $summary.append(actions);
    }
  }
  if ($note) {
    const bits = [`${shown.length.toLocaleString('en-CA')} permits citywide.`];
    if (homes === 'hide') bits.push('New homes in new subdivisions hidden and not counted.');
    bits.push('City Open Data building permits, sheds and garages excluded.');
    if (redevAll?.unplaced) bits.push(`${redevAll.unplaced} without a location not shown.`);
    $note.textContent = bits.join(' ');
  }
}

async function applyRedev() {
  if (!redevAll || !redevEnabled) return;
  const years = cleanRedevYears(newPlansYearsValue());
  const homes = cleanRedevHomes($redevHomes?.value);
  const shown = filterRedev(redevAll.features, years, homes, new Date(), $redevFocus?.value);
  const { cluster: wantCluster, radiusKm } = redevAreaParts($redevArea?.value);
  setRedevPermitsData(map, shown);
  const subject = redevSubject();
  let clusterName = null;
  let clusterPolygons = [];
  if (subject.pt && wantCluster) {
    try {
      const index = await clusterIndex();
      clusterName = clusterForPointOrNearest(index, subject.pt[0], subject.pt[1], 1) || null;
      if (clusterName) clusterPolygons = index.filter((e) => e.cluster === clusterName).map((e) => e.feature);
    } catch (err) {
      console.warn('neighbourhood clusters failed (redevelopment card shows the ring only)', err);
    }
  }
  if (!redevEnabled) return;   // switched off while the clusters loaded
  const summary = subject.pt
    ? summariseRedev(shown, { subject: subject.pt, clusterPolygons, radiusKm })
    : null;
  const area = [];
  for (const f of clusterPolygons) area.push({ type: 'Feature', geometry: f.geometry, properties: { kind: 'cluster' } });
  const ring = subject.pt && radiusKm ? radiusCircleFc(subject.pt, radiusKm) : null;
  for (const f of ring?.features || []) area.push({ ...f, properties: { ...f.properties, kind: 'ring' } });
  setRedevAreaData(map, area);
  renderRedevCard(shown, years, subject, clusterName, summary, radiusKm);
}

// Called whenever the subject can have changed (results, parcel card) or
// a dropdown moved. Cheap when the overlay is off.
let redevRefreshQueued = false;
function refreshRedev() {
  if (!redevEnabled || !redevAll || redevRefreshQueued) return;
  redevRefreshQueued = true;
  setTimeout(() => {
    redevRefreshQueued = false;
    applyRedev().catch((err) => console.warn('redevelopment refresh failed', err));
  }, 0);
}

async function toggleRedev() {
  redevEnabled = !redevEnabled;
  $redevToggle.setAttribute('aria-pressed', String(redevEnabled));
  $redevToggle.classList.toggle('active', redevEnabled);
  await mapReady;
  setRedevPermitsVisible(map, redevEnabled);
  if (!redevEnabled) { renderRedevCard([], '', null, null, null); return; }
  if (!redevAll) {
    $redevToggle.disabled = true;
    $redevToggle.textContent = 'Loading...';
    try {
      await ensureRedev();
    } catch (err) {
      console.warn('Redevelopment permits overlay failed', err);
      redevEnabled = false;
      $redevToggle.classList.remove('active');
      $redevToggle.setAttribute('aria-pressed', 'false');
      setRedevPermitsVisible(map, false);
    } finally {
      $redevToggle.disabled = false;
      $redevToggle.textContent = 'Redevelopment Permits';
    }
    if (!redevEnabled) { renderRedevCard([], '', null, null, null); return; }
  }
  await applyRedev();
}

/** Legend rows: a dot (styled by `paint`) and its text. */
function fillDotLegend($rows, items) {
  $rows.replaceChildren(...items.map(({ text, paint }) => {
    const li = document.createElement('li');
    const dot = document.createElement('span');
    dot.className = 'swatch point-dot';
    paint(dot.style);
    li.append(dot, text);
    return li;
  }));
}

/**
 * Flip a lazily loaded point overlay: button state, first-time fetch with
 * 'Loading...', and back to off if the fetch fails. Returns whether it ended
 * up on.
 */
async function flipPointOverlay({ btn, label, on, setOn, source, loaded, load }) {
  const paint = (v) => {
    setOn(v);
    btn.setAttribute('aria-pressed', String(v));
    btn.classList.toggle('active', v);
  };
  paint(on);
  await mapReady;
  if (on && !loaded()) {
    btn.disabled = true;
    btn.textContent = 'Loading...';
    try {
      await load();
    } catch (err) {
      console.warn(`${label} overlay failed`, err);
      paint(false);
      on = false;
      queueUrlWrite();
    } finally {
      btn.disabled = false;
      btn.textContent = label;
    }
  }
  setOverlayVisible(map, source, on);
  return on;
}

// Development Permits (lib/developmentPermits.js, New development): cut by
// the section's Within dropdown and its own Show.
async function toggleDevPermits() {
  await flipPointOverlay({
    btn: $devPermitsToggle, label: 'Development Permits', on: !devPermitsEnabled,
    setOn: (v) => { devPermitsEnabled = v; },
    source: 'dev-permits',
    loaded: () => devPermitsAll,
    load: async () => {
      const all = devPermitFeatures(await fetchDevelopmentPermits());
      if (!all.features.length) throw new Error('no development permits returned');
      devPermitsAll = all;
    },
  });
  applyDevPermits();
}

function applyDevPermits() {
  const $legend = document.getElementById('dev-permits-legend');
  if ($legend) $legend.hidden = !(devPermitsEnabled && devPermitsAll);
  if (!devPermitsEnabled || !devPermitsAll) return;
  const years = newPlansYearsValue();
  const shown = filterDevPermits(devPermitsAll.features, years, $devPermitsShow?.value);
  setDevPermitsData(map, shown);
  if (!$legend) return;
  const counts = devPermitCounts(shown);
  document.getElementById('dev-permits-legend-title').textContent =
    `Development permits — ${['5', '10', 'all'].includes(years) ? 'since Nov 2022' : `last ${years} year${years === '1' ? '' : 's'}`}`;
  fillDotLegend(document.getElementById('dev-permits-legend-rows'), DEV_PERMIT_KINDS.filter((k) => counts[k.key].n).map((k) => {
    const { n, units } = counts[k.key];
    const tail = k.key === 'multi' && units ? `, ${units.toLocaleString('en-CA')} units` : '';
    return {
      text: `${k.label} (${n.toLocaleString('en-CA')}${tail})`,
      paint: (s) => { s.backgroundColor = k.color; s.borderColor = '#111827'; },
    };
  }));
  const bits = [];
  if (!shown.length) bits.push('Nothing in this period.');
  bits.push('Citywide counts. Approved use or siting, not construction; a project can also be in Redevelopment Permits.');
  if (devPermitsAll.unplaced) bits.push(`${devPermitsAll.unplaced} without a location not shown.`);
  document.getElementById('dev-permits-legend-note').textContent = bits.join(' ');
}

// Historical Resources (lib/historicalResources.js, Reference group).
async function toggleHeritage() {
  await flipPointOverlay({
    btn: $heritageToggle, label: 'Historical Resources', on: !heritageEnabled,
    setOn: (v) => { heritageEnabled = v; },
    source: 'heritage',
    loaded: () => heritageAll,
    load: async () => {
      const all = heritageFeatures(await fetchHistoricalResources());
      if (!all.features.length) throw new Error('no historical resources returned');
      heritageAll = all;
    },
  });
  applyHeritage();
}

function applyHeritage() {
  const $legend = document.getElementById('heritage-legend');
  if ($legend) $legend.hidden = !(heritageEnabled && heritageAll);
  if (!heritageEnabled || !heritageAll) return;
  const shown = filterHeritage(heritageAll.features, $heritageShow?.value);
  setHeritageData(map, shown);
  if (!$legend) return;
  const counts = heritageCounts(shown);
  fillDotLegend(document.getElementById('heritage-legend-rows'), HERITAGE_KINDS.filter((k) => counts[k.key]).map((k) => ({
    text: `${k.label} (${counts[k.key]})`,
    paint: (s) => { s.backgroundColor = k.key === 'listed' ? '#713f12' : '#ffffff'; s.borderColor = '#713f12'; },
  })));
  document.getElementById('heritage-legend-note').textContent = heritageAll.unplaced
    ? `${heritageAll.unplaced} records without a location (mostly gates and pillars) not shown.` : '';
}

// New Plans (lib/newPlans.js): survey plans that were not in the oldest
// archived survey snapshot, from the static public/new-plans.geojson built
// by scripts/build-new-plans.mjs. Fetched on first toggle, then a
// visibility flip.
// The New Plans years dropdown: '1'…'10' or 'all' (the default here, unlike
// Public Notices, because coverage only starts at the 2025-03-14 snapshot).
// Since the shared dropdown (2026-12-03) it is the whole New development
// section's period, default 5 years: New Plans data starts 2025-03-14, so
// 5 years is all of it.
const NEW_DEV_DEFAULT_YEARS = '5';
function newPlansYearsValue() {
  const v = String($newPlansYears?.value || NEW_DEV_DEFAULT_YEARS);
  return ['1', '2', '3', '5', '10', 'all'].includes(v) ? v : NEW_DEV_DEFAULT_YEARS;
}

// The loaded plans cut to the Within dropdown and the Lots min / max inputs.
// `straddling` = plans kept because their window straddles the cutoff.
function newPlansShown() {
  const years = newPlansYearsValue();
  const { fc, straddling } = filterByCutoff(newPlansFc, years === 'all' ? null : noticeCutoff(years));
  return { shown: filterByLots(fc, $newPlansLotsMin?.value, $newPlansLotsMax?.value), straddling };
}

function applyNewPlansData() {
  if (!newPlansFc) return;
  const { shown, straddling } = newPlansShown();
  // Colours come from every plan, so a window keeps its shade when the
  // lot filter empties another one.
  setNewPlansData(map, shown, newPlanPoints(shown), windowColors(planWindowList(newPlansFc)));
  renderNewPlansLegend(shown, straddling);
}

async function onNewPlansLotsChange() {
  for (const el of [$newPlansLotsMin, $newPlansLotsMax]) {
    if (!el) continue;
    const v = cleanLotBound(el.value);
    if (el.value !== '' && v == null) el.value = '';   // junk / out of range → no limit
  }
  queueUrlWrite();
  if (!newPlansLoaded) return;
  await mapReady;
  applyNewPlansData();
}

function renderNewPlansLegend(fc, straddling = 0) {
  const $legend = document.getElementById('new-plans-legend');
  const $rows = document.getElementById('new-plans-legend-rows');
  if (!$legend || !$rows) return;
  $legend.hidden = !newPlansEnabled;
  if (!newPlansEnabled || !fc) return;
  const list = planWindowList(fc);
  const colors = windowColors(planWindowList(newPlansFc || fc));
  const late = (fc.features || []).filter((f) => Number(f?.properties?.late) === 1).length;
  const row = (color, text) => {
    const li = document.createElement('li');
    const sw = document.createElement('span');
    sw.className = 'swatch';
    sw.style.backgroundColor = color;
    li.append(sw, text);
    return li;
  };
  const lo = cleanLotBound($newPlansLotsMin?.value);
  const hi = cleanLotBound($newPlansLotsMax?.value);
  const range = lo == null && hi == null ? null
    : lo != null && hi != null ? (lo === hi ? `${lo} lot${lo === 1 ? '' : 's'}` : `${Math.min(lo, hi)}–${Math.max(lo, hi)} lots`)
      : lo != null ? `${lo}+ lots` : `up to ${hi} lots`;
  const years = newPlansYearsValue();
  const shownWhat = [years === 'all' ? null : `last ${years} yr${years === '1' ? '' : 's'}`, range].filter(Boolean).join(', ');
  const empty = document.createElement('li');
  empty.textContent = 'No plans in this period and lot range.';
  const straddle = years !== 'all' && straddling
    ? [Object.assign(document.createElement('li'), {
      textContent: `Includes plans whose window straddles the cutoff (dated to a window, not a day).`,
    })]
    : [];
  $rows.replaceChildren(
    ...(shownWhat ? [Object.assign(document.createElement('li'), { textContent: `Showing ${shownWhat}` })] : []),
    ...list.slice().reverse().map((w) => row(colors.get(w.key), `${w.after} → ${w.by} (${w.count})`)),
    ...(late ? [row(LATE_PLAN_COLOR, `Older plan added late (${late})`)] : []),
    ...(fc.features?.length ? [] : [empty]),
    ...straddle,
  );
}

let newPlansFc = null;
async function toggleNewPlans() {
  newPlansEnabled = !newPlansEnabled;
  $newPlansToggle.setAttribute('aria-pressed', String(newPlansEnabled));
  $newPlansToggle.classList.toggle('active', newPlansEnabled);
  await mapReady;
  setNewPlansVisible(map, newPlansEnabled);
  if (newPlansEnabled && !newPlansLoaded) {
    $newPlansToggle.disabled = true;
    $newPlansToggle.textContent = 'Loading...';
    try {
      const res = await fetch('/new-plans.geojson', { cache: 'no-cache' });
      if (!res.ok) throw new Error(`new-plans.geojson: ${res.status}`);
      newPlansFc = await res.json();
      newPlansLoaded = true;
    } catch (err) {
      console.warn('New Plans overlay failed', err);
      newPlansEnabled = false;
      $newPlansToggle.classList.remove('active');
      $newPlansToggle.setAttribute('aria-pressed', 'false');
      setNewPlansVisible(map, false);
    } finally {
      $newPlansToggle.disabled = false;
      $newPlansToggle.textContent = 'New Plans';
    }
  }
  if (newPlansLoaded) applyNewPlansData(); else renderNewPlansLegend(null);
}

// New Condos (lib/newCondos.js): condo developments whose units the
// assessor dates to 2016 or later, apartments and row-house condos apart,
// from the static public/new-condos.geojson built by
// scripts/build-new-condos.mjs. Fetched on first toggle, then cut to the
// New development Within dropdown by year built.
let newCondosFc = null;
function applyNewCondosYears() {
  if (!newCondosFc) return;
  const years = newPlansYearsValue();
  const shown = filterCondosByYears(newCondosFc, years);
  setNewCondosData(map, shown);
  const $title = document.getElementById('new-condos-legend-title');
  if ($title) {
    const since = condoSinceYear(years);
    $title.textContent = `New Condos (year built${since != null && since > NEW_CONDO_SINCE ? `, ${since} on` : ''})`;
  }
}

async function toggleNewCondos() {
  newCondosEnabled = !newCondosEnabled;
  $newCondosToggle.setAttribute('aria-pressed', String(newCondosEnabled));
  $newCondosToggle.classList.toggle('active', newCondosEnabled);
  await mapReady;
  setNewCondosVisible(map, newCondosEnabled);
  const $legend = document.getElementById('new-condos-legend');
  if ($legend) $legend.hidden = !newCondosEnabled;
  if (!newCondosEnabled || newCondosLoaded) return;
  $newCondosToggle.disabled = true;
  $newCondosToggle.textContent = 'Loading...';
  try {
    const res = await fetch('/new-condos.geojson', { cache: 'no-cache' });
    if (!res.ok) throw new Error(`new-condos.geojson: ${res.status}`);
    newCondosFc = await res.json();
    applyNewCondosYears();
    setNewCondosKind(map, $newCondosKind?.value || 'all');
    newCondosLoaded = true;
  } catch (err) {
    console.warn('New Condos failed to load', err);
    newCondosEnabled = false;
    $newCondosToggle.classList.remove('active');
    $newCondosToggle.setAttribute('aria-pressed', 'false');
    setNewCondosVisible(map, false);
    if ($legend) $legend.hidden = true;
  } finally {
    $newCondosToggle.disabled = false;
    $newCondosToggle.textContent = 'New Condos';
  }
}

async function toggleContam() {
  contamEnabled = !contamEnabled;
  $contamToggle.setAttribute('aria-pressed', String(contamEnabled));
  $contamToggle.classList.toggle('active', contamEnabled);
  await mapReady;
  setContamVisible(map, contamEnabled);

  if (contamEnabled) {
    if (contamLoaded) {
      $contamToggle.textContent = 'Environmentally Tracked Sites';
      return;
    }
    $contamToggle.disabled = true;
    $contamToggle.textContent = 'Loading...';
    try {
      const fc = await fetchContaminatedSites();
      setContamData(map, fc);
      contamLoaded = true;
      $contamToggle.textContent = 'Environmentally Tracked Sites';
    } catch (err) {
      console.warn('contaminated-sites overlay failed', err);
      contamEnabled = false;
      $contamToggle.classList.remove('active');
      $contamToggle.setAttribute('aria-pressed', 'false');
      $contamToggle.textContent = 'Environmentally Tracked Sites';
      setContamVisible(map, false);
    } finally {
      $contamToggle.disabled = false;
    }
  } else {
    $contamToggle.textContent = 'Environmentally Tracked Sites';
  }
}

// Traffic has three sources (Source dropdown under the button):
//   flow   — the City's yearly Traffic Flow Map (lib/trafficFlowMap.js): one
//            year, every major street, a static file. The default.
//   change — those yearly maps compared, 2008-2015 with 2022-2024
//            (lib/trafficChange.js): increase, decline or stable.
//   counts — the live midblock count studies + permanent stations
//            (soda.js fetchTrafficVolumes): each block at its latest study,
//            with history in the popup; slow to build the first time.
// Each source loads once per page; switching only swaps the data.
const trafficData = {};

async function loadTrafficSource(source) {
  if (trafficData[source]) return trafficData[source];
  if (source === 'change') {
    trafficData[source] = {
      lines: buildTrafficChange(await fetchAllTrafficFlow()),
      stations: { type: 'FeatureCollection', features: [] },
    };
    return trafficData[source];
  }
  const year = sourceYear(source);
  trafficData[source] = year
    ? { lines: await fetchTrafficFlow(year), stations: { type: 'FeatureCollection', features: [] } }
    : await fetchTrafficVolumes();
  return trafficData[source];
}

// A flow-map popup lists the same street in every year's map; the years
// load on the first such click (about 300 KB each, then cached).
setFlowHistoryProvider(async (lngLat, bearing) => flowHistory(await fetchAllTrafficFlow(), lngLat, bearing));

function trafficLegendTitle(source, { lines, stations }) {
  if (source === 'change') return 'Traffic change · 2008–2015 to 2022–2024';
  const year = sourceYear(source);
  if (year) return `24h Traffic · City flow map ${year}`;
  // Corridors show their latest study; stations their latest complete year.
  const years = [...(lines.features || []), ...(stations.features || [])]
    .map((f) => Number(f.properties?.latest_year))
    .filter((y) => Number.isFinite(y));
  return years.length ? `24h Traffic · counts to ${Math.max(...years)}` : '24h Traffic · count studies';
}

/** The volume key, or the change key with its counts. One list whose rows
 *  are swapped: the image export reads every row, hidden or not. */
let trafficVolumeRows = null;
function fillTrafficLegend(source, { lines }) {
  const change = source === 'change';
  const rows = document.getElementById('traffic-legend-rows');
  const note = document.getElementById('traffic-legend-note');
  if (!rows || !note) return;
  trafficVolumeRows ??= [...rows.children];
  note.hidden = !change;
  if (!change) { rows.replaceChildren(...trafficVolumeRows); return; }
  rows.replaceChildren(...changeLegendRows(lines).map((r) => {
    const li = document.createElement('li');
    const sw = document.createElement('span');
    sw.className = 'line-swatch';
    sw.style.background = r.color;
    li.append(sw, `${r.label} (${r.count})`);
    return li;
  }));
}

async function showTrafficSource() {
  const source = cleanTrafficSource($trafficSource?.value);
  // The Source dropdown stays live: the counts can take minutes to build,
  // and switching back to the flow map must not wait for them. A load that
  // finishes after the source changed is dropped below.
  $trafficToggle.disabled = true;
  $trafficToggle.textContent = source === 'counts' ? 'Loading counts...' : 'Loading traffic...';
  try {
    const data = await loadTrafficSource(source);
    if (!trafficEnabled || cleanTrafficSource($trafficSource?.value) !== source) return;
    setTrafficData(map, data.lines, data.stations);
    // The title rides into the Map w/Legend export, so it names the source.
    const title = $trafficLegend?.querySelector('strong');
    if (title) title.textContent = trafficLegendTitle(source, data);
    fillTrafficLegend(source, data);
    trafficLoaded = true;
  } catch (err) {
    console.warn('traffic overlay failed', err);
    trafficEnabled = false;
    $trafficToggle.classList.remove('active');
    $trafficToggle.setAttribute('aria-pressed', 'false');
    setTrafficVisible(map, false);
    if ($trafficLegend) $trafficLegend.hidden = true;
  } finally {
    $trafficToggle.disabled = false;
    $trafficToggle.textContent = 'Traffic';
  }
}

async function toggleTraffic() {
  trafficEnabled = !trafficEnabled;
  $trafficToggle.setAttribute('aria-pressed', String(trafficEnabled));
  $trafficToggle.classList.toggle('active', trafficEnabled);
  await mapReady;
  setTrafficVisible(map, trafficEnabled);
  if ($trafficLegend) $trafficLegend.hidden = !trafficEnabled;
  if (!trafficEnabled) {
    $trafficToggle.textContent = 'Traffic';
    return;
  }
  await showTrafficSource();
}

async function onTrafficSourceChange() {
  queueUrlWrite();
  if (!trafficEnabled) return;
  await mapReady;
  await showTrafficSource();
}

/**
 * Combined Transit toggle. Two static GeoJSON sources (routes + stops)
 * are shipped under web/public and loaded together on first use; after
 * that this is just a visibility flip.
 */
async function toggleTransit() {
  if (!$transitToggle) return;
  transitEnabled = !transitEnabled;
  $transitToggle.setAttribute('aria-pressed', String(transitEnabled));
  $transitToggle.classList.toggle('active', transitEnabled);
  await mapReady;
  setOverlayVisible(map, 'transit-routes', transitEnabled);
  setOverlayVisible(map, 'transit-stops', transitEnabled);

  if (transitEnabled) {
    if (transitLoaded) {
      $transitToggle.textContent = 'Transit';
      return;
    }
    $transitToggle.disabled = true;
    $transitToggle.textContent = 'Loading...';
    try {
      const [routesFc, stopsFc] = await Promise.all([
        fetchTransitRoutes(),
        fetchTransitStops(),
      ]);
      setOverlayData(map, 'transit-routes', routesFc);
      setOverlayData(map, 'transit-stops', stopsFc);
      transitLoaded = true;
      $transitToggle.textContent = 'Transit';
    } catch (err) {
      console.warn('transit overlay failed', err);
      transitEnabled = false;
      $transitToggle.classList.remove('active');
      $transitToggle.setAttribute('aria-pressed', 'false');
      $transitToggle.textContent = 'Transit';
      setOverlayVisible(map, 'transit-routes', false);
      setOverlayVisible(map, 'transit-stops', false);
    } finally {
      $transitToggle.disabled = false;
    }
  } else {
    $transitToggle.textContent = 'Transit';
  }
}

// Winnipeg Streets overlay — current City road-network centrelines + names.
// Entering a City aerial automatically enables it and leaving restores the
// user's prior state. The button remains a manual override, including a clean
// imagery view. Switching between aerial years does not reset that override.
async function setStreetsEnabled(enabled) {
  if (!$streetsToggle) return;
  streetsEnabled = enabled;
  $streetsToggle.setAttribute('aria-pressed', String(streetsEnabled));
  $streetsToggle.classList.toggle('active', streetsEnabled);
  $streetsToggle.textContent = 'Current Winnipeg Streets';
  await mapReady;
  setOverlayVisible(map, 'streets', streetsEnabled);

  if (streetsEnabled) {
    if (streetsLoaded) return;
    $streetsToggle.disabled = true;
    $streetsToggle.textContent = 'Loading...';
    try {
      const fc = await fetchWinnipegStreets();
      setOverlayData(map, 'streets', fc);
      streetsLoaded = true;
      // A basemap switch or manual click may have changed the desired state
      // while the network request was running.
      setOverlayVisible(map, 'streets', streetsEnabled);
    } catch (err) {
      console.warn('streets overlay failed', err);
      streetsEnabled = false;
      streetsAutoManaged = false;
      $streetsToggle.classList.remove('active');
      $streetsToggle.setAttribute('aria-pressed', 'false');
      setOverlayVisible(map, 'streets', false);
    } finally {
      $streetsToggle.disabled = false;
      $streetsToggle.textContent = 'Current Winnipeg Streets';
    }
  }
}

let waterOverlayEnabled = false;
/**
 * Water-influence overlay toggle.
 *
 * OFF by default and it never auto-arms — not even when the waterfront
 * search filters are ticked. Painting the map without being asked takes
 * control away from the user; if the button is hard to find, that is a
 * discoverability problem to fix in the button, not by seizing the map.
 */
function toggleWaterOverlay() {
  waterOverlayEnabled = !waterOverlayEnabled;
  const btn = document.getElementById('water-toggle');
  if (btn) {
    btn.classList.toggle('active', waterOverlayEnabled);
    btn.setAttribute('aria-pressed', String(waterOverlayEnabled));
    btn.textContent = 'Water Influence';
  }
  mapReady.then(() => setWaterInfluenceVisible(map, waterOverlayEnabled));
}

async function toggleStreets() {
  streetsAutoManaged = false;
  await setStreetsEnabled(!streetsEnabled);
}

async function onBasemapChange({ state, previousState }) {
  if (state === 'aerial' && previousState !== 'aerial') {
    streetsBeforeAerial = streetsEnabled;
    streetsAutoManaged = true;
    await setStreetsEnabled(true);
  } else if (state !== 'aerial' && previousState === 'aerial' && streetsAutoManaged) {
    const restore = streetsBeforeAerial;
    streetsAutoManaged = false;
    await setStreetsEnabled(restore);
  }
}

// ---------- Neighbourhoods 3-state cycler ----------

const NEIGHBOURHOOD_CLUSTER_LAYERS = [
  'neighbourhood-clusters-fill',
  'neighbourhood-clusters-line-casing',
  'neighbourhood-clusters-line',
  'neighbourhood-clusters-label',
];
const NEIGHBOURHOOD_INDIVIDUAL_LAYERS = [
  'neighbourhoods-fill',
  'neighbourhoods-line-casing',
  'neighbourhoods-line',
  'neighbourhoods-label',
];

function polygonRingCentroid(ring) {
  let sumX = 0, sumY = 0, twoArea = 0;
  const n = ring.length - 1;
  for (let i = 0; i < n; i++) {
    const x1 = ring[i][0], y1 = ring[i][1];
    const x2 = ring[i + 1][0], y2 = ring[i + 1][1];
    const cross = x1 * y2 - x2 * y1;
    twoArea += cross;
    sumX += (x1 + x2) * cross;
    sumY += (y1 + y2) * cross;
  }
  if (Math.abs(twoArea) < 1e-12) {
    let mx = 0, my = 0;
    for (let i = 0; i < n; i++) { mx += ring[i][0]; my += ring[i][1]; }
    return [mx / n, my / n];
  }
  const factor = 1 / (3 * twoArea);
  return [sumX * factor, sumY * factor];
}

function buildLabelPointFc(polygonFc, labelKey) {
  if (!polygonFc || !Array.isArray(polygonFc.features)) {
    return { type: 'FeatureCollection', features: [] };
  }
  const features = [];
  for (const f of polygonFc.features) {
    const geom = f.geometry;
    if (!geom) continue;
    let outerRing = null;
    if (geom.type === 'Polygon') {
      outerRing = geom.coordinates?.[0];
    } else if (geom.type === 'MultiPolygon') {
      let bestArea = -Infinity, bestRing = null;
      for (const poly of geom.coordinates) {
        const ring = poly?.[0];
        if (!ring || ring.length < 4) continue;
        let twoArea = 0;
        for (let i = 0, m = ring.length - 1; i < m; i++) {
          twoArea += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
        }
        const area = Math.abs(twoArea);
        if (area > bestArea) { bestArea = area; bestRing = ring; }
      }
      outerRing = bestRing;
    }
    if (!outerRing || outerRing.length < 4) continue;
    const [lon, lat] = polygonRingCentroid(outerRing);
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
    features.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [lon, lat] },
      properties: { [labelKey]: f.properties?.[labelKey] ?? '' },
    });
  }
  return { type: 'FeatureCollection', features };
}

function setNeighbourhoodLayerVisibility(layerIds, visible) {
  const v = visible ? 'visible' : 'none';
  for (const id of layerIds) {
    if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', v);
  }
}

/*
 * The cluster outlines have TWO owners now, and they must not fight.
 *
 *   - the Map Layers "Neighbourhoods" button, which cycles Off ->
 *     Clusters -> Neighbourhoods and governs both levels everywhere;
 *   - the Sales Analysis tab, where the clusters are the filter's own
 *     selection surface and are therefore always drawn, exactly the way
 *     the Manitoba app always draws its municipality boundaries on its
 *     Sales tab.
 *
 * So visibility is computed from both rather than assigned by whichever
 * ran last. Without this, cycling the button to Off while on the Sales tab
 * would hide the thing the user is meant to be clicking, and switching
 * tabs would silently undo a Clusters selection the button had made.
 *
 * Only the CLUSTER level is forced. The 235 individual neighbourhoods stay
 * entirely the button's business — they are reference, not a control.
 */
let salesClusterBackdrop = false;

function applyNeighbourhoodVisibility() {
  setNeighbourhoodLayerVisibility(
    NEIGHBOURHOOD_CLUSTER_LAYERS,
    neighbourhoodsMode === 'clusters' || salesClusterBackdrop,
  );
  setNeighbourhoodLayerVisibility(
    NEIGHBOURHOOD_INDIVIDUAL_LAYERS,
    neighbourhoodsMode === 'individual',
  );
}

/*
 * The colour each sale CATEGORY currently holds on the map. Kept between
 * runs so the assignment can be sticky — see assignCategoryColors: a
 * filter change must not repaint categories that are still on screen.
 */
let categoryColorSlots = new Map();

/**
 * Colour the sales, publish them as points, and rebuild the legend.
 *
 * Points as well as polygons because at city zoom a lot is sub-pixel: the
 * dots are the same sales at a size that does not depend on the parcel.
 * map.js crossfades between them over z13–15.
 *
 * Returns nothing; stamps `_catColor` on each feature, which is what both
 * the circle layer and the polygon fill read.
 */
function paintSalesByCategory(features) {
  // Present categories in the fixed vocabulary order, so the same search
  // assigns the same colours whichever order the rows happened to arrive.
  const seen = new Set(features.map((f) => saleCategoryOf(f)));
  const present = [...PUCS_CATEGORY_ORDER, UNCLASSIFIED_CATEGORY].filter((c) => seen.has(c));
  for (const c of seen) if (!present.includes(c)) present.push(c);

  categoryColorSlots = assignCategoryColors(present, categoryColorSlots);

  const points = [];
  for (const f of features) {
    const colour = colorForSlot(categoryColorSlots.get(saleCategoryOf(f)));
    f.properties._catColor = colour;
    const c = featureCentroid(f);
    if (!c) continue;
    points.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: c },
      // Only what the circle layer paints with. The popup comes off the
      // polygon underneath, so the dot carries no attributes of its own.
      properties: { _catColor: colour },
    });
  }
  mapReady.then(() => setSalesPointsData(map, { type: 'FeatureCollection', features: points }));
  renderCategoryLegend();
}

/** The map legend for the current colour assignment. Hidden when nothing
 *  is coloured — an empty legend box is worse than none. */
function renderCategoryLegend() {
  const box = document.getElementById('sales-category-legend');
  const rows = document.getElementById('sales-category-legend-rows');
  if (!box || !rows) return;
  const list = document.body.classList.contains('sales-mode')
    ? legendRows(categoryColorSlots) : [];
  rows.textContent = '';
  for (const r of list) {
    const row = document.createElement('div');
    row.className = 'map-legend-row';
    const sw = document.createElement('span');
    sw.className = 'map-legend-swatch';
    sw.style.background = r.color;
    const label = document.createElement('span');
    label.className = 'map-legend-label';
    label.textContent = r.label;
    row.appendChild(sw);
    row.appendChild(label);
    rows.appendChild(row);
  }
  // The subject, last, as an outlined red swatch like the parcel itself, so
  // a capture says which outline is the subject (runSalesAnalysis re-renders
  // this once the subject roll resolves).
  const subject = document.body.classList.contains('sales-mode')
    && document.body.classList.contains('subject-set');
  if (subject) {
    const row = document.createElement('div');
    row.className = 'map-legend-row map-legend-subject';
    const sw = document.createElement('span');
    sw.className = 'map-legend-swatch map-legend-swatch-subject';
    sw.style.background = SUBJECT_RED;
    const label = document.createElement('span');
    label.className = 'map-legend-label';
    label.textContent = 'Subject';
    row.appendChild(sw);
    row.appendChild(label);
    rows.appendChild(row);
  }
  box.hidden = list.length === 0 && !subject;
}

/*
 * Every cluster ON THE MAP, which is not the same list as the picker's
 * options: the picker only knows the clusters the loaded sales reach.
 * The map has to fade the COMPLEMENT of the selection, so it needs the
 * full catalogue — otherwise a cluster with no sales would be
 * indistinguishable from one the user deliberately switched off.
 */
let allClusterNames = [];

/** Fetch the 23 cluster polygons + their label points once. Shares the
 *  `neighbourhoodsLoaded` latch with the toggle, so whichever asks first
 *  pays and the other gets it free. */
async function ensureClusterOverlayData() {
  if (neighbourhoodsLoaded.clusters) return true;
  const fc = await fetchNeighbourhoodClusters();
  setOverlayData(map, 'wpg-neighbourhood-clusters', fc);
  setOverlayData(map, 'wpg-neighbourhood-cluster-labels', buildLabelPointFc(fc, 'cluster'));
  allClusterNames = (fc?.features || [])
    .map((f) => f?.properties?.cluster)
    .filter((n) => typeof n === 'string' && n !== '');
  neighbourhoodsLoaded.clusters = true;
  return true;
}

/** Repaint the map's cluster outlines and names from the picker's
 *  selection. Deselected clusters fade; a null selection fades nothing. */
function paintClusterSelection() {
  mapReady.then(() => setClusterSelection(map, clusterFilter.getSelected(), allClusterNames));
}

/**
 * Turn the always-on cluster backdrop on for the Sales tab and off
 * everywhere else.
 *
 * Non-fatal on a fetch failure: the Sales tab still works without the
 * boundaries — the picker in the sidebar is unaffected — so a missing
 * geojson costs the map affordance and nothing else.
 */
async function syncClusterBackdrop(tab) {
  const on = tab === 'sales';
  salesClusterBackdrop = on;
  await mapReady;
  if (on) {
    try { await ensureClusterOverlayData(); }
    catch (err) { console.warn('cluster backdrop fetch failed (map picker unavailable):', err); }
  }
  applyNeighbourhoodVisibility();
  if (on) paintClusterSelection();
}

function renderNeighbourhoodButton() {
  if (!$neighbourhoodsToggle) return;
  $neighbourhoodsToggle.dataset.mode = neighbourhoodsMode;
  if (neighbourhoodsMode === 'off') {
    $neighbourhoodsToggle.textContent = 'Neighbourhoods';
    $neighbourhoodsToggle.classList.remove('active');
    $neighbourhoodsToggle.setAttribute('aria-pressed', 'false');
  } else if (neighbourhoodsMode === 'clusters') {
    $neighbourhoodsToggle.textContent = 'Clusters';
    $neighbourhoodsToggle.classList.add('active');
    $neighbourhoodsToggle.setAttribute('aria-pressed', 'true');
  } else {
    $neighbourhoodsToggle.textContent = 'Neighbourhoods';
    $neighbourhoodsToggle.classList.add('active');
    $neighbourhoodsToggle.setAttribute('aria-pressed', 'true');
  }
}

async function cycleNeighbourhoods() {
  if (!$neighbourhoodsToggle) return;
  const next = neighbourhoodsMode === 'off'
    ? 'clusters'
    : neighbourhoodsMode === 'clusters'
      ? 'individual'
      : 'off';
  await setNeighbourhoodsMode(next);
  writeUrlStateNow();
}

async function setNeighbourhoodsMode(mode) {
  if (!$neighbourhoodsToggle) return;
  if (mode !== 'off' && mode !== 'clusters' && mode !== 'individual') mode = 'off';
  neighbourhoodsMode = mode;
  renderNeighbourhoodButton();
  await mapReady;

  applyNeighbourhoodVisibility();

  if (mode === 'off') return;

  const fetchKey = mode === 'clusters' ? 'clusters' : 'individual';
  if (neighbourhoodsLoaded[fetchKey]) return;
  $neighbourhoodsToggle.disabled = true;
  const restoreLabel = $neighbourhoodsToggle.textContent;
  $neighbourhoodsToggle.textContent = 'Loading...';
  try {
    if (mode === 'clusters') {
      // Through the shared loader, NOT a second copy of the same three
      // lines. The duplicate used to set the loaded latch without filling
      // allClusterNames, so turning Clusters on from the Map Layers button
      // BEFORE visiting the Sales tab left the catalogue empty -- the
      // backdrop then short-circuited on the latch, and deselecting a
      // neighbourhood filtered the grid while nothing on the map faded.
      await ensureClusterOverlayData();
    } else {
      const fc = await fetchNeighbourhoods();
      setOverlayData(map, 'wpg-neighbourhoods', fc);
      setOverlayData(map, 'wpg-neighbourhood-labels',
        buildLabelPointFc(fc, 'name'));
    }
    neighbourhoodsLoaded[fetchKey] = true;
    $neighbourhoodsToggle.textContent = restoreLabel;
  } catch (err) {
    console.warn(`neighbourhoods (${mode}) fetch failed`, err);
    neighbourhoodsMode = 'off';
    renderNeighbourhoodButton();
    // Through applyNeighbourhoodVisibility, so a failed INDIVIDUAL fetch
    // cannot take the Sales tab's cluster backdrop down with it.
    applyNeighbourhoodVisibility();
  } finally {
    $neighbourhoodsToggle.disabled = false;
  }
}

/**
 * Fetch the citywide zoning layer (cached for 7 days in IndexedDB) and
 * push it into the map source. No-op when the toggle is off. Failures
 * are logged and re-thrown so toggleZoning can roll back the button
 * state.
 */
async function refreshZoning() {
  if (zoningMode === 'off') return;
  const zoningFc = await fetchCityZoning();
  setZoningData(map, zoningFc);
  // Now that the real codes are in hand, re-render the legend with the
  // C1/C2/R1-M... list under each colour band.
  zoningCodesByCat = zoningCodesByCategory(zoningFc);
  refreshZoningForSelection();
}

/**
 * Zone codes of the ticked result rows (the same set the map and export
 * carry). `zoning_top1` is the area-dominant district from the enrichment
 * join; `zoning_top2` is added for the legend highlight, since a parcel
 * straddling two districts sits in both. The Selection paint uses top-1
 * only: one parcel, one colour.
 */
function selectedZoneCodes({ top1Only = false } = {}) {
  const out = new Set();
  const keys = top1Only ? ['zoning_top1'] : ['zoning_top1', 'zoning_top2'];
  for (const r of currentRows || []) {
    if (!rowIsSelected(r)) continue;
    const a = r.assess?.properties;
    if (!a) continue;
    for (const k of keys) {
      const c = a[k] != null ? String(a[k]).trim() : '';
      if (c) out.add(c);
    }
  }
  return out;
}

/**
 * Bring the zoning legend (and, in Selection, the parcel colouring) in line
 * with the current results and ticks. Runs from renderCount, which fires on
 * every new result set, selection change and area filter. Shaded / Labels:
 * the full legend with the selected parcels' zones bold and boxed (the
 * Manitoba legend-subject look). Selection: only those zones, and the
 * parcels painted in their district colour.
 */
function refreshZoningForSelection() {
  if (zoningMode === 'off' || !zoningCodesByCat) return;
  const highlight = selectedZoneCodes();
  if (zoningMode !== 'selection') {
    buildZoningLegend(zoningCodesByCat, { highlight });
    return;
  }
  const paintCodes = selectedZoneCodes({ top1Only: true });
  const colorByCat = new Map();
  for (let i = 0; i < ZONING_PALETTE.length; i += 2) colorByCat.set(ZONING_PALETTE[i], ZONING_PALETTE[i + 1]);
  const pairs = [];
  const listed = new Map();
  for (const [cat, codes] of zoningCodesByCat) {
    const mine = codes.filter((c) => highlight.has(c));
    if (mine.length) listed.set(cat, mine);
    const color = colorByCat.get(cat);
    if (!color) continue;
    for (const c of codes) if (paintCodes.has(c)) pairs.push(c, color);
  }
  mapReady.then(() => setParcelZoneColoring(map, pairs));
  buildZoningLegend(listed, { onlyListed: true, highlight: new Set() });
}

// POLICY_OVERLAY_CONFIG is hoisted to the top of the module beside
// policyOverlayState, for the same TDZ reason.

// ---------- Parcel-edge dimensions toggle ----------
// policyOverlayState + dimensionsEnabled hoisted to the top of the
// module (Phase 8 TDZ audit).

/**
 * Flip the dimension-label layer on or off. When enabling, recompute
 * labels from the current parcel set (survey + assess) and push them
 * into the dimensions source. The labels are LineStrings — one per
 * polygon edge — so MapLibre's symbol-placement:'line' rotates each
 * label along its edge automatically (looks like a survey plat).
 */
async function toggleDimensions() {
  dimensionsEnabled = !dimensionsEnabled;
  $dimensionsToggle.setAttribute('aria-pressed', String(dimensionsEnabled));
  $dimensionsToggle.classList.toggle('active', dimensionsEnabled);
  $dimensionsToggle.textContent = 'Dimensions*';
  await mapReady;
  setDimensionsVisible(map, dimensionsEnabled);
  if (dimensionsEnabled) refreshDimensions();
}

/** Recompute and push the dimension-label FC. Called when the toggle
 *  flips on AND whenever the parcel set changes (via setParcels).
 *  Tied to survey lots only — the legal-lot dimensions are what an
 *  appraiser cares about ("33 ft × 120 ft"). Assessment polygons
 *  describe building footprints / aggregations, so their edges aren't
 *  meaningful as "lot dimensions". The lots ARE grouped by assessment
 *  parcel, though, so a property of several lots is labelled as one
 *  site (lib/dimensionLabels.js). */
function refreshDimensions() {
  if (!dimensionsEnabled) return;
  const fc = buildDimensionLabels(lastSurveyFc, dimensionGroupOf(lastSurveyFc, lastDimAssessFc));
  mapReady.then(() => setDimensions(map, fc));
}

/**
 * Which property each survey lot belongs to, for merging dimensions: the
 * roll of the one assessment parcel it overlaps (the same test the table
 * join uses). A lot that overlaps none, or more than one — a partial lot
 * split between rolls — keeps its own dimensions.
 */
function dimensionGroupOf(surveyFc, assessFc) {
  const boxes = (assessFc?.features || []).map((a) => {
    try { return bbox(a); } catch { return null; }
  });
  return (f, i) => {
    let sb;
    try { sb = bbox(f); } catch { return `lot:${i}`; }
    let hit = null;
    for (let j = 0; j < boxes.length; j++) {
      const b = boxes[j];
      if (!b || b[0] > sb[2] || b[2] < sb[0] || b[1] > sb[3] || b[3] < sb[1]) continue;
      let overlaps = false;
      try { overlaps = parcelsOverlap(f, assessFc.features[j]); } catch { /* treat as no overlap */ }
      if (!overlaps) continue;
      if (hit !== null) return `lot:${i}`;   // partial lot
      hit = j;
    }
    return hit === null ? `lot:${i}` : `prop:${hit}`;
  };
}

/**
 * Collect the zone CODES that actually occur under each colour
 * category, so the legend can say "Commercial — C1, C2, C3, C4, CMU"
 * instead of leaving the reader to guess which band a C2 parcel falls
 * in. Derived from the loaded citywide FC rather than hard-coded: the
 * by-law gains and retires codes (TOD and RMU are recent), and a
 * hard-coded list would quietly go stale while still looking right.
 *
 * Codes longer than 5 chars are dropped for the same reason the
 * zoning-label layer filters them — they're overlay-district oddities,
 * not districts an appraiser is scanning the legend for.
 */
function zoningCodesByCategory(fc) {
  const byCat = new Map();
  for (const f of fc?.features || []) {
    const cat = f?.properties?.map_colour;
    const code = f?.properties?.zoning;
    if (!cat || !code || code.length > 5) continue;
    if (!byCat.has(cat)) byCat.set(cat, new Set());
    byCat.get(cat).add(code);
  }
  const out = new Map();
  for (const [cat, codes] of byCat) {
    out.set(cat, [...codes].sort((a, b) => a.localeCompare(b, 'en', { numeric: true })));
  }
  return out;
}

/**
 * Populate the floating zoning legend's <ul> from the same palette
 * map.js uses to colour the zoning fill layer. Run once at startup —
 * the citywide layer always covers all 13 categories so we don't have
 * to recompute on viewport changes. Visibility is flipped by the
 * toggleZoning handler.
 *
 * `codesByCategory` (optional) is the Map from zoningCodesByCategory;
 * when present each row gains a second line listing that category's
 * zone codes. The startup call has no data yet and renders names only
 * — refreshZoning re-runs this once the citywide FC has landed, which
 * is always before the legend can be shown (it only appears in
 * shading mode, and shading mode is what triggers the fetch).
 *
 * `onlyListed` drops the categories `codesByCategory` does not hold — the
 * Addenda Pack's zoning map lists just the zones in its frame, since the
 * full 13-row list covered a third of the image and ran off its edge.
 */
function buildZoningLegend(codesByCategory, { onlyListed = false, highlight = selectedZoneCodes() } = {}) {
  if (!$zoningLegend || !ZONING_PALETTE) return;
  const ul = $zoningLegend.querySelector('ul');
  if (!ul) return;
  ul.innerHTML = '';
  for (let i = 0; i < ZONING_PALETTE.length; i += 2) {
    const name = ZONING_PALETTE[i];
    const color = ZONING_PALETTE[i + 1];
    if (onlyListed && !codesByCategory?.has(name)) continue;
    const li = document.createElement('li');
    const codesHere = codesByCategory?.get(name) || [];
    // The selected parcels' zones: row bold and boxed, the matching codes
    // bold within it (the Manitoba legend-subject look).
    if (highlight?.size && codesHere.some((c) => highlight.has(c))) {
      li.classList.add('legend-subject');
      li.dataset.subject = '1';
    }
    const sw = document.createElement('span');
    sw.className = 'swatch';
    sw.style.background = color;
    li.appendChild(sw);
    const text = document.createElement('span');
    text.className = 'zl-text';
    const label = document.createElement('span');
    label.className = 'zl-name';
    label.textContent = name;
    text.appendChild(label);
    const codes = codesByCategory?.get(name);
    if (codes?.length) {
      // Real separator rather than CSS-only spacing: lib/mapLegend.js
      // scrapes li.textContent to redraw this legend into the Generate
      // Map PNG, where the two lines collapse into one row. Without a
      // character between them the export would read
      // "CommercialC1, C2, ...". Hidden on screen (.zl-sep), where the
      // line break already separates them and a trailing dash would
      // just dangle off the category name.
      const sep = document.createElement('span');
      sep.className = 'zl-sep';
      sep.textContent = ' — ';
      text.appendChild(sep);
      const codeEl = document.createElement('span');
      codeEl.className = 'zl-codes';
      codes.forEach((c, idx) => {
        if (idx) codeEl.appendChild(document.createTextNode(', '));
        if (highlight?.has(c)) {
          const b = document.createElement('b');
          b.textContent = c;
          codeEl.appendChild(b);
        } else {
          codeEl.appendChild(document.createTextNode(c));
        }
      });
      text.appendChild(codeEl);
    }
    li.appendChild(text);
    ul.appendChild(li);
  }
}

/**
 * Dedupe a FeatureCollection by geometry hash. Designed for the
 * map-render side of the assessment flow where multi-unit buildings
 * (condo towers, strip malls) carry one roll per unit — all with the
 * same polygon. The TABLE wants every row, but the MAP wants the
 * polygon drawn once.
 *
 * Each kept feature is decorated with `_unitCount` (≥1) and
 * `_unitAddresses` (top-N comma-joined) so the hover popup can show
 * "PH18-635 BALLANTRAE DRIVE +51 more units" instead of pretending
 * there's only one unit there. The original `_rowKey` carries
 * through (first-seen wins) so clicking the polygon still scrolls
 * the table to a real row.
 */
function dedupeByGeometryHash(fc) {
  if (!fc?.features?.length) {
    return { type: 'FeatureCollection', features: [] };
  }
  const seen = new Map();
  for (const f of fc.features) {
    const key = geometryHash(f);
    if (!key) continue;
    const existing = seen.get(key);
    if (existing) {
      existing.properties._unitCount = (existing.properties._unitCount || 1) + 1;
      const addr = f.properties?.full_address;
      if (addr && existing.properties._unitAddresses.length < 5) {
        existing.properties._unitAddresses.push(addr);
      }
    } else {
      // Clone so we don't mutate the original table-side feature.
      const clone = {
        ...f,
        properties: {
          ...f.properties,
          _unitCount: 1,
          _unitAddresses: f.properties?.full_address ? [f.properties.full_address] : [],
        },
      };
      seen.set(key, clone);
    }
  }
  return { type: 'FeatureCollection', features: [...seen.values()] };
}

/** Geometry hash for a Polygon/MultiPolygon feature. Uses the bbox
 *  rounded to 6 dp (~10 cm) so near-identical condo footprints
 *  collapse to one key without false positives between separate
 *  buildings. */
function geometryHash(f) {
  try {
    const [minLon, minLat, maxLon, maxLat] = bbox(f);
    if (![minLon, minLat, maxLon, maxLat].every(Number.isFinite)) return null;
    return `${minLon.toFixed(6)},${minLat.toFixed(6)},${maxLon.toFixed(6)},${maxLat.toFixed(6)}`;
  } catch { return null; }
}

async function togglePolicyOverlay(name) {
  const cfg = POLICY_OVERLAY_CONFIG[name];
  const state = policyOverlayState[name];
  if (!cfg || !state) return;
  state.enabled = !state.enabled;
  const btn = cfg.btn();
  btn.textContent = cfg.label;   // one name, on or off; aria-pressed carries the state
  btn.setAttribute('aria-pressed', String(state.enabled));
  btn.classList.toggle('active', state.enabled);
  // Before the await, not after: the legend is a DOM concern that
  // belongs with the button state, and `await mapReady` can be a long
  // wait (or never resolve at all if the style fails to load). Pinning
  // it after would leave the button reading "Hide Infill Area" over a
  // map with nothing explaining the overlay.
  setPolicyLegendVisible(cfg, state.enabled);
  await mapReady;
  setOverlayVisible(map, cfg.src, state.enabled);
  if (state.enabled && !state.loaded) {
    btn.disabled = true;
    try {
      const fc = await cfg.fetch();
      setOverlayData(map, cfg.src, fc);
      state.loaded = true;
    } catch (err) {
      console.warn(`${name} fetch failed`, err);
      // Roll back the toggle so the user can retry.
      state.enabled = false;
      btn.textContent = cfg.label;
      btn.setAttribute('aria-pressed', 'false');
      btn.classList.remove('active');
      setOverlayVisible(map, cfg.src, false);
      // The legend has to come back down with the layer, or a failed
      // fetch leaves a box on the map explaining an overlay that is not
      // there.
      setPolicyLegendVisible(cfg, false);
    } finally {
      btn.disabled = false;
    }
  }
}

/** Show or hide a policy overlay's legend box, for the overlays that
 *  have one. A config without `legend` is a no-op. */
function setPolicyLegendVisible(cfg, visible) {
  const el = cfg.legend?.();
  if (el) el.hidden = !visible;
}

/**
 * Toggle the citywide-parcels PMTiles overlay. Different from the
 * policy overlays — there's no GeoJSON to fetch up front; MapLibre
 * pulls vector tiles for whatever's in the viewport on demand. The
 * only thing this handler manages is layer visibility, plus an
 * up-front probe to surface a "tiles not built" message when the
 * .pmtiles archive isn't deployed yet (a fresh fork that hasn't run
 * the offline build pipeline).
 */
// citywideParcelsEnabled hoisted to the top (Phase 8 TDZ audit).
async function toggleCitywideParcels() {
  await mapReady;
  // Probe once on the first toggle attempt — bypasses if already
  // confirmed available.
  const available = await probeCitywideParcels();
  if (!available) {
    setCount(
      `Show All Parcels: tile archive unreachable at ${parcelTilesUrl()}. `
      + 'Rebuild and republish with r/rebuild_tiles.ps1 -Publish.'
    );
    return;
  }
  citywideParcelsEnabled = !citywideParcelsEnabled;
  $allParcelsToggle.textContent = 'All Assessment Parcels';
  $allParcelsToggle.setAttribute('aria-pressed', String(citywideParcelsEnabled));
  $allParcelsToggle.classList.toggle('active', citywideParcelsEnabled);
  setCitywideParcelsVisible(map, citywideParcelsEnabled);
}

/**
 * Toggle All Survey Parcels: every current survey lot, from the survey-only
 * archive r/build_survey_tiles.R publishes (see setCitywideSurveyVisible in
 * map.js). The committed sidecar dates it for the popup.
 */
async function toggleCitywideSurvey() {
  await mapReady;
  if (!citywideSurveyEnabled) {
    const [ok, meta] = await Promise.all([
      probeHistoricalTiles(surveyTilesUrl()),
      fetch('/survey-pmtiles-meta.json').then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]);
    if (!ok) {
      setCount(`All Survey Parcels: tile archive unreachable at ${surveyTilesUrl()}. `
        + 'Build and publish it with r/publish_survey_tiles.ps1.');
      return;
    }
    const built = /^\d{4}-\d{2}-\d{2}$/.test(meta?.built ?? '') ? meta.built : null;
    setCitywideSurveyVisible(map, true, { built });
    citywideSurveyEnabled = true;
    if (map.getZoom() < CITYWIDE_SURVEY_MIN_ZOOM) {
      setCount('All Survey Parcels — zoom in to street level to see the lots.');
    }
  } else {
    setCitywideSurveyVisible(map, false);
    citywideSurveyEnabled = false;
  }
  $allSurveyToggle.textContent = 'All Survey Parcels';
  $allSurveyToggle.setAttribute('aria-pressed', String(citywideSurveyEnabled));
  $allSurveyToggle.classList.toggle('active', citywideSurveyEnabled);
}

/** Toggle derived dwelling-unit totals from the citywide PMTiles archive. */
async function toggleDwellingUnits() {
  await mapReady;
  const available = await probeCitywideParcels();
  if (!available) {
    setCount(
      `Dwelling Units: tile archive unreachable at ${parcelTilesUrl()}. `
      + 'Rebuild and republish with r/rebuild_tiles.ps1 -Publish.'
    );
    return;
  }
  dwellingUnitsEnabled = !dwellingUnitsEnabled;
  $dwellingUnitsToggle.textContent = 'Dwelling Units';
  $dwellingUnitsToggle.setAttribute('aria-pressed', String(dwellingUnitsEnabled));
  $dwellingUnitsToggle.classList.toggle('active', dwellingUnitsEnabled);
  setDwellingUnitsVisible(map, dwellingUnitsEnabled);
}

/**
 * Toggle the Multi-Family overlay: parcels with at least the DU threshold of
 * dwelling units, shaded by unit count. A filter over the same citywide
 * archive as Dwelling Units, so it has the same reachability check.
 */
async function toggleMultiFamily() {
  await mapReady;
  if (!mfEnabled && !(await probeCitywideParcels())) {
    setCount(
      `Multi-Family: tile archive unreachable at ${parcelTilesUrl()}. `
      + 'Rebuild and republish with r/rebuild_tiles.ps1 -Publish.'
    );
    return;
  }
  mfEnabled = !mfEnabled;
  $mfToggle.textContent = 'Multi-Family';
  $mfToggle.setAttribute('aria-pressed', String(mfEnabled));
  $mfToggle.classList.toggle('active', mfEnabled);
  setMultiFamilyMinDu(map, clampMfMinDu($mfMinDu?.value));
  setMultiFamilyVisible(map, mfEnabled);
  renderMfLegend();
}

/** DU ≥ box: clamp to the floor, refilter the layers and the legend. */
async function onMfMinDuChange() {
  const min = clampMfMinDu($mfMinDu.value);
  if (String(min) !== $mfMinDu.value) $mfMinDu.value = String(min);
  await mapReady;
  setMultiFamilyMinDu(map, min);
  renderMfLegend();
  queueUrlWrite();
}

function renderMfLegend() {
  if (!$mfLegend) return;
  $mfLegend.hidden = !mfEnabled;
  if (!mfEnabled) return;
  const min = clampMfMinDu($mfMinDu?.value);
  const rows = mfLegendSteps(min)
    .map((b) => `<li><span class="swatch" style="background:${b.color}"></span>${b.label} DU</li>`)
    .join('');
  $mfLegend.innerHTML = `<strong>Multi-family, ${min}+ dwelling units</strong><ul>${rows}</ul>`;
}

// ---------- Legal-description flow ----------

async function runLegalSearch(inputs, gen) {
  let surveyFc;
  try {
    surveyFc = await searchSurveyParcels(inputs);
  } catch (err) {
    if (searchSuperseded(gen)) return;
    console.error(err);
    setCount(`Search failed: ${err.message}`);
    return;
  }
  if (searchSuperseded(gen)) return;

  const n = surveyFc.features.length;
  if (n === 0) {
    setCount('No parcels found.');
    showEmptyState(false); // the banner is the result; "search to begin" would contradict it
    setParcels(EMPTY_FC, EMPTY_FC);
    return;
  }

  // Stamp a row key onto each feature so clicking on the map can jump
  // straight to the corresponding row in the table. In this flow the map
  // is drawn from Survey Parcels, so we key on survey.id.
  tagFeatures(surveyFc, 'survey');

  const countMsg = parcelCountMsg(n, surveyFc);
  setCount(`${countMsg} · loading roll numbers…`);

  // Show survey-only rows in the table immediately. Assessment overlay
  // is empty until the next async step fetches it.
  renderTable(surveyFc.features.map((f) => ({ survey: f, assess: null })));
  setParcels(surveyFc, EMPTY_FC);

  // Enrichment: Assessment Parcels inside the survey bbox.
  let assessFc;
  try {
    assessFc = await fetchAssessmentOverlap(surveyFc);
  } catch (err) {
    if (searchSuperseded(gen)) return;
    console.error(err);
    setCount(`${countMsg} · enrichment failed: ${err.message}`);
    return;
  }
  if (searchSuperseded(gen)) return;

  // Enrich each assessment with its full civic-address list (e.g. so a
  // multi-address parcel reads "400 HARGRAVE STREET, 440 HARGRAVE ST"
  // and is recognizable from any direction the user might search).
  // Wrapped so any unexpected failure is non-fatal — on failure parcels
  // keep their primary address only, but the join + render still runs.
  let civicAddresses = EMPTY_FC;
  try {
    ({ addresses: civicAddresses } = await enrichAssessmentAddresses(assessFc));
  } catch (err) {
    console.warn('address enrichment threw, continuing without it', err);
  }
  if (searchSuperseded(gen)) return;
  // Area-weighted top-2 zoning fills zoning_top1 / zoning_top2 +
  // their coverage %s. Non-fatal — on failure parcels keep their
  // original `zoning` text only.
  try {
    await enrichAssessmentZoning(assessFc);
  } catch (err) {
    console.warn('zoning enrichment threw, continuing without it', err);
  }
  if (searchSuperseded(gen)) return;

  const rows = joinSurveyWithAssessment(surveyFc, assessFc);
  renderTable(rows);
  mapReady.then(() => setCivicAddresses(map, civicAddresses));
  // Push BOTH layers to the map so the user sees survey lots (blue) AND
  // the assessment parcels (red) that contain them. Assess side is
  // narrowed to those actually overlapping the survey results — the
  // raw assessFc from fetchAssessmentOverlap is a bbox-padded superset.
  const matchedAssessFc = filterMatchedAssessments(assessFc, surveyFc);
  setParcels(surveyFc, matchedAssessFc);
  // A legal-description search is answered from today's survey lots, which
  // no snapshot can stand in for; say so rather than let the banner imply it.
  setCount(countMsg + (historicalActive
    ? ` · today's lots and records: a legal-description search is not answered as of ${historicalSnap}.` : ''));
}

// ---------- Assessment-first flow (Roll # / Address / Zoning) ----------

async function runAssessmentSearch(inputs, gen) {
  let assessFc, civicAddresses = EMPTY_FC;
  try {
    ({ parcels: assessFc, addresses: civicAddresses } =
      await searchAssessmentParcelsExpanded(inputs));
  } catch (err) {
    if (searchSuperseded(gen)) return;
    console.error(err);
    setCount(`Search failed: ${err.message}`);
    return;
  }
  if (searchSuperseded(gen)) return;

  // Under an as-of date the search answers for that date (asOfAssessment).
  const asOf = await asOfAssessment(assessFc, inputs, gen);
  if (!asOf) return;                       // superseded while the snapshot loaded
  assessFc = asOf.fc;
  // Today's civic-address points do not belong on as-of parcels.
  if (asOf.applied) civicAddresses = EMPTY_FC;
  const asOfNote = asOf.notes.length ? ` (${asOf.notes.join('; ')})` : '';

  const n = assessFc.features.length;
  // For a multi-roll paste, surface a "(X of N requested rolls not
  // found)" hint when fewer parcels came back than rolls input. Without
  // this the missing rolls would silently disappear (e.g. exempt
  // properties, stale clipboard data) and the user wouldn't know.
  const requestedRolls = countRollList(inputs.roll);
  // Rolls left out as created since the as-of date were found; their own
  // note reports them, so they are not also counted as "not found".
  const unfound = requestedRolls - n - asOf.createdSince;
  const missingHint = requestedRolls > 1 && unfound > 0
    ? ` (${unfound} of ${requestedRolls} requested roll${requestedRolls === 1 ? '' : 's'} not found)`
    : '';

  if (n === 0) {
    setCount(asOf.active
      ? `No parcels found as of ${asOf.snap}.${missingHint}${asOfNote} Turn Historical off to search today’s roll.`
      : `No parcels found.${missingHint}`);
    showEmptyState(false); // the banner is the result; "search to begin" would contradict it
    setParcels(EMPTY_FC, EMPTY_FC);
    return;
  }

  // Stamp a row key onto each feature so clicking on the map can jump
  // straight to the matching row. In this flow the map is drawn from
  // Assessment Parcels, so we key on assess.roll_number.
  tagFeatures(assessFc, 'assess');

  const countMsg = parcelCountMsg(n, assessFc) + missingHint + asOfNote
    + (asOf.applied ? ` Shown as of ${asOf.snap}: verify against by-law / title.` : '');
  setCount(`${countMsg} · loading legal descriptions…`);

  // Show assessment-only rows in the table immediately. Map renders the
  // assessment polygons in red; survey overlay (blue) populates after the
  // back-fill fetch finishes below.
  renderTable(assessFc.features.map((f) => ({ survey: null, assess: f })));
  setParcels(EMPTY_FC, assessFc);

  // Enrichment: Survey Parcels inside the assessment bbox, back-filling
  // the lot/block/plan/description columns.
  let surveyFc;
  try {
    surveyFc = await fetchSurveyOverlap(assessFc);
  } catch (err) {
    if (searchSuperseded(gen)) return;
    console.error(err);
    setCount(`${countMsg} · legal-description lookup failed: ${err.message}`);
    return;
  }
  if (searchSuperseded(gen)) return;

  // First render: legal descriptions filled in, partial markers not yet.
  renderTable(joinAssessmentWithSurvey(assessFc, surveyFc));
  // Now that we have surveyFc, push the matched survey polygons onto
  // the blue layer so the user sees every legal lot that falls inside
  // the address/roll/zoning result — not just the assessment polygon.
  const matchedSurveyFc = filterMatchedSurveys(surveyFc, assessFc);
  setParcels(matchedSurveyFc, assessFc);
  mapReady.then(() => setCivicAddresses(map, civicAddresses));
  setCount(`${countMsg} · checking partial lots…`);

  // Partial detection: a survey lot is "partial" if its polygon overlaps
  // multiple assessment parcels. The search results only contain parcels
  // matching the user's text — so to detect partials whose other half
  // lives outside the search, we need a separate fetch of every assessment
  // overlapping each survey. Non-fatal: on failure, the table just stays
  // unmarked and the user still sees the legal descriptions.
  try {
    const allOverlapAssess = await fetchAssessmentOverlap(surveyFc);
    if (searchSuperseded(gen)) return;
    const partialSurveyIds = computePartialSurveyIds(surveyFc, allOverlapAssess);
    renderTable(joinAssessmentWithSurvey(assessFc, surveyFc, partialSurveyIds));
  } catch (err) {
    console.warn('partial-lot detection failed', err);
  }
  if (searchSuperseded(gen)) return;
  setCount(countMsg);
}

/**
 * Property Search under an as-of date: make an assessment result set answer
 * for the snapshot (lib/asOfSearch.js).
 *
 *   1. Rolls created after the date are left out.
 *   2. For a plain roll / address search, parcels the snapshot matches and
 *      today's search did not are added: still-current rolls (the address
 *      read differently then) as ordinary rows, retired rolls as rows of
 *      their own.
 *   3. Every row takes the snapshot's record and outline, read from the
 *      neighbourhood parcel files of that snapshot.
 *
 * Returns { fc, notes, active, applied, createdSince, snap }, or null when a
 * newer search superseded this one. `active` = Historical is on; `applied` =
 * the rows are the snapshot's. With Historical off the result set comes
 * straight back. Every failure degrades to today's records with a note
 * saying so: a search must never fail because the snapshot did not load.
 */
async function asOfAssessment(assessFc, inputs, gen) {
  const snap = historicalSnap;
  const out = { fc: assessFc, notes: [], active: false, applied: false, createdSince: 0, snap };
  if (!historicalActive || !snap) return out;
  out.active = true;
  if (!historicalIndexCache?.snapshots?.[snap]?.layers?.parcels) {
    out.notes.push(`today’s records: the ${snap} snapshot has no assessment parcels`);
    return out;
  }
  setCount(`Checking the ${snap} snapshot…`);
  const index = await loadHistoricalSearchIndex(snap);
  if (searchSuperseded(gen)) return null;
  if (!index) {
    out.notes.push(`today’s records: the ${snap} parcel list did not load`);
    return out;
  }
  const rollOf = (f) => String(f?.properties?.roll_number ?? '');
  let features = (assessFc.features || []).slice();

  const since = rollsNotInSnapshot(index, features.map(rollOf));
  if (since.length) {
    const drop = new Set(since);
    features = features.filter((f) => !drop.has(rollOf(f)));
    out.createdSince = since.length;
    out.notes.push(createdSinceNote(since, snap));
  }

  // The snapshot can answer a roll or an address; it cannot answer a zoning,
  // suite, dwelling-unit, water or property-use filter, so those searches
  // keep to the rolls today's search found.
  const plain = !(inputs.zoning || inputs.suite || inputs.duMode === 'zero'
    || (inputs.duMode === 'min' && inputs.duMin > 0) || inputs.waterfront || inputs.nearWater
    || inputs.pucs?.length);
  let retired = [];
  if (plain) {
    const { hits, total } = snapshotOnlyHits(index, {
      rolls: splitRollTokens(inputs.roll),
      addressFrom: inputs.addressFrom, addressTo: inputs.addressTo, addressStreet: inputs.addressStreet,
    }, features.map(rollOf).concat(since), { limit: AS_OF_EXTRA_ROWS });
    if (hits.length) {
      // Which of them are still on today's roll (so their address read
      // differently then)? Those join as ordinary rows; the rest are retired.
      let live = EMPTY_FC;
      try { live = await searchAssessmentParcelsByRolls(hits.map((h) => h.roll)); }
      catch (err) { console.warn('[historical] live lookup of snapshot matches failed', err); }
      if (searchSuperseded(gen)) return null;
      const liveRolls = new Set((live.features || []).map(rollOf));
      features.push(...(live.features || []));
      retired = hits.filter((h) => !liveRolls.has(h.roll));
      if (total > hits.length) {
        out.notes.push(`${(total - hits.length).toLocaleString('en-US')} more snapshot matches not shown: narrow the search`);
      }
    }
  }
  out.fc = { type: 'FeatureCollection', features };
  if (!features.length && !retired.length) return out;

  // Each roll's record is in its neighbourhood's file for that snapshot; the
  // lookup's point says which neighbourhood.
  const hoods = await fetchNeighbourhoods().catch(() => null);
  if (searchSuperseded(gen)) return null;
  const slugOf = (roll) => {
    const pt = pointOfRoll(index, roll);
    if (!pt || !hoods) return null;
    const hit = (hoods.features || []).find((h) => h?.geometry && booleanPointInPolygon([pt.lon, pt.lat], h));
    return hit?.properties?.name ? historicalSlugify(hit.properties.name) : null;
  };
  const slugByRoll = new Map();
  for (const roll of [...features.map(rollOf), ...retired.map((h) => h.roll)]) {
    if (roll && !slugByRoll.has(roll)) slugByRoll.set(roll, slugOf(roll));
  }
  const slugs = [...new Set([...slugByRoll.values()].filter(Boolean))];
  if (slugs.length > AS_OF_MAX_NEIGHBOURHOODS) {
    out.notes.push(`today’s records: the results span ${slugs.length} neighbourhoods, too many to load as of ${snap}; narrow the search`);
    return out;
  }
  setCount(`Loading the ${snap} record for ${slugByRoll.size.toLocaleString('en-US')} parcel${slugByRoll.size === 1 ? '' : 's'}…`);
  const shards = await Promise.all(slugs.map((s) => fetchHistoricalParcelShard(snap, s)));
  if (searchSuperseded(gen)) return null;
  const byRoll = indexShardsByRoll(shards.filter(Boolean));
  if (!byRoll.size) {
    out.notes.push(`today’s records: the ${snap} parcel files did not load`);
    return out;
  }
  const swapped = applySnapshotRecord(out.fc, byRoll, {
    snapshot: snap,
    // The live search folds every civic address on the parcel into
    // full_address; the assessment record's own is the first.
    todayAddress: (p) => String(p.full_address ?? '').split(',')[0].trim(),
  });
  features = swapped.fc.features.slice();
  if (swapped.missing.length) {
    out.notes.push(`${swapped.missing.length} shown as today’s record, not found in the ${snap} neighbourhood file`);
  }
  if (retired.length) {
    // The lineage file names the rolls inferred to have taken a retired
    // roll's land. A bonus: the row stands without it.
    const lineage = new Map();
    await Promise.all([...new Set(retired.map((h) => slugByRoll.get(h.roll)).filter(Boolean))].map(async (s) => {
      const j = await fetchHistoricalLineage('lineage', s).catch(() => null);
      if (j?.by_roll) lineage.set(s, j.by_roll);
    }));
    if (searchSuperseded(gen)) return null;
    for (const h of retired) {
      const f = snapshotOnlyFeature(byRoll.get(h.roll), {
        snapshot: snap, lineage: lineage.get(slugByRoll.get(h.roll))?.[h.roll] || null,
      });
      if (f) features.push(f);
    }
    const only = snapshotOnlyNote(features, snap);
    if (only) out.notes.push(only);
  }
  out.fc = { type: 'FeatureCollection', features };
  out.applied = true;
  return out;
}

// ---------- Historical (as-of-date) overlay ----------

// Most rows a search may take from the snapshot alone, and most neighbourhood
// parcel files (about 2 MB each) one search may load for the as-of records.
const AS_OF_EXTRA_ROWS = 100;
const AS_OF_MAX_NEIGHBOURHOODS = 12;
// True while the grid holds a Property Search's results (set by runSearch,
// dropped by clearTable, so a sales result set never counts).
let propertySearchShown = false;

let historicalActive = false;
let historicalIndexCache = null;
let historicalSnap = null;          // snapshot date currently driving the overlay
// Monotonic load id: each load captures its own; a later load (a date change or
// a pan/zoom mid-load) increments it, so a slower earlier response detects it's
// been superseded and skips rendering — prevents an out-of-order overwrite where
// the map shows the previous view's parcels while a newer view is in flight.
let historicalLoadId = 0;

// The overlay draws from this zoom (the tile archives carry z11+, one below,
// for camera slack). Only the count line's hint reads it now: the tiles
// stream whatever is in view, so there is no per-view fetch to guard.
const HISTORICAL_MIN_ZOOM = 12;

// The committed sidecar r/build_historical_tiles.R writes: built date and,
// per snapshot, the archive file, feature counts and the size-change summary
// it baked against that day's roll.
let historicalTilesMeta = null;
async function fetchHistoricalTilesMeta() {
  if (historicalTilesMeta) return historicalTilesMeta;
  try {
    const r = await fetch('/historical-tiles-meta.json', { cache: 'no-cache' });
    historicalTilesMeta = r.ok ? await r.json() : {};
  } catch { historicalTilesMeta = {}; }
  return historicalTilesMeta;
}

/** 16-byte range probe, like the citywide archive's: is the snapshot's
 *  tile archive actually published? A missing archive would otherwise be
 *  a silent blank overlay. */
async function probeHistoricalTiles(url) {
  try { const r = await fetch(url, { headers: { Range: 'bytes=0-15' } }); return r.ok; } catch { return false; }
}

// Populate the date picker. Snapshots come from the archive index; each date
// is tagged with the layers it carries.
// defaults to "Map view", in which the overlay follows the map viewport; pick a
// cluster to load + frame that whole area instead.
async function initHistoricalControls() {
  if (!$historicalDate) return;
  const idx = await fetchHistoricalIndex().catch(() => null);
  historicalIndexCache = idx;
  const snaps = idx?.snapshots
    ? Object.keys(idx.snapshots).filter((s) => /^\d{4}-\d{2}-\d{2}$/.test(s)).sort().reverse()
    : [];
  if (!snaps.length) { console.warn('[historical] no snapshots in index — overlay unavailable.'); return; }

  // Date picker, grouped by year, tagged with which layers each date carries.
  $historicalDate.innerHTML = '';
  let curYear = null, grp = null;
  for (const s of snaps) {
    const yr = s.slice(0, 4);
    if (yr !== curYear) { grp = document.createElement('optgroup'); grp.label = yr; $historicalDate.appendChild(grp); curYear = yr; }
    const layers = idx.snapshots[s]?.layers || {};
    const tags = [];
    if (layers.parcels) tags.push('assessment');
    if (layers.survey)  tags.push('survey');
    if (layers.zoning)  tags.push('zoning');
    const opt = document.createElement('option');
    opt.value = s;
    opt.textContent = tags.length ? `${s} (${tags.join(' + ')})` : s;
    grp.appendChild(opt);
  }

  if ($historicalToggle) $historicalToggle.disabled = false;
}

// Re-load when the user picks a different snapshot date while active (keeps the
// current Area / viewport mode). Zoning rides along inside loadHistorical.
function onHistoricalDateChange() {
  if (historicalActive && $historicalDate?.value) {
    historicalSnap = $historicalDate.value;
    loadHistorical(historicalSnap).then(rerunSearchForAsOf);
  }
}

/**
 * Re-run the Property Search on screen after Historical was switched on,
 * off or to another date. The rows are that date's record (which rolls
 * existed, what they read), so a result set left from the other state
 * would mix two dates in one grid. Only a Property Search: a sales result
 * set is not a search of the roll.
 */
function rerunSearchForAsOf() {
  if (!propertySearchShown) return;
  if (document.body.classList.contains('sales-mode')) return;
  runSearch();
}


async function toggleHistorical() {
  if (!$historicalToggle) return;
  await mapReady;
  if (historicalActive) { deactivateHistorical(); rerunSearchForAsOf(); return; }
  const snap = $historicalDate?.value;
  if (!snap) { setCount('Historical: no snapshots available.'); return; }
  // Turn the mode on first so the pan/zoom handler is live even if the user is
  // currently zoomed out (the load will just prompt them to zoom in).
  historicalActive = true;
  historicalSnap = snap;
  $historicalToggle.classList.add('active');
  $historicalToggle.setAttribute('aria-pressed', 'true');
  await loadHistorical(snap);
  rerunSearchForAsOf();
}

function deactivateHistorical() {
  historicalActive = false;
  historicalSnap = null;
  mapReady.then(() => { setHistoricalVisible(map, false); setHistoricalZoningVisible(map, false); });
  if ($historicalToggle) {
    $historicalToggle.classList.remove('active');
    $historicalToggle.setAttribute('aria-pressed', 'false');
    $historicalToggle.textContent = 'Historical';
  }
  if ($historicalBanner) $historicalBanner.hidden = true;
}

// Hide the overlay + banner without leaving the mode (used when the view has no
// data or is zoomed too far out; a subsequent pan/zoom can reload).
function clearHistoricalView() {
  setHistoricalVisible(map, false);
  setHistoricalZoningVisible(map, false);
  if ($historicalBanner) $historicalBanner.hidden = true;
}

// Point the overlay at snapshot `snap`: swap the tile source (which carries
// the lots and, when the snapshot has it, the as-of zoning), then the banner
// and the count line. Called on toggle-on and on a date change. No Area, no zoom
// guard, no per-view fetch: the archive streams whatever is in view, and the
// size-change bands were baked in when it was built.
async function loadHistorical(snap) {
  if (!$historicalToggle || !snap) return;
  const myId = ++historicalLoadId;
  purgeHistoricalZoningCache();   // drop the pre-tiles zoning.json cache entry (once per page)
  $historicalToggle.disabled = true;
  $historicalToggle.textContent = 'Loading…';
  try {
    await mapReady;
    const url = historicalTilesUrl(import.meta.env.VITE_HISTORICAL_TILES_BASE, snap);
    const [meta, ok] = await Promise.all([
      fetchHistoricalTilesMeta(),
      url ? probeHistoricalTiles(url) : Promise.resolve(false),
    ]);
    if (myId !== historicalLoadId) return;             // superseded by a newer date pick
    if (!ok) {
      clearHistoricalView();
      setCount(`Historical: no tile archive published for ${snap} yet (r/build_historical_tiles.R --publish).`);
      return;
    }
    setHistoricalTileSnapshot(map, url, snap);
    setHistoricalVisible(map, true);
    const entry = meta?.snapshots?.[snap];
    const layers = entry?.layers || {};
    // As-of zoning under the dashed lots (auto-on with the overlay). It rides
    // in the same archive, so what decides it is the build record for THAT
    // archive (historical-tiles-meta.json), not the archive index: an archive
    // built before zoning was tiled has no zoning source-layer to show.
    setHistoricalZoningVisible(map, !!layers.zoning);
    updateHistoricalBanner(snap);
    const bits = [];
    if (layers.parcels) bits.push(`${Number(layers.parcels).toLocaleString('en-US')} assessment parcels`);
    if (layers.survey)  bits.push(`${Number(layers.survey).toLocaleString('en-US')} survey lots`);
    const zoomHint = map.getZoom() < HISTORICAL_MIN_ZOOM ? ` Zoom in to ${HISTORICAL_MIN_ZOOM} or closer to see them.` : '';
    const change = sizeChangeSummaryText(entry);
    setCount(`Historical as of ${snap} — ${bits.join(' + ') || 'tile archive'} citywide, dashed in place of today's lots.${zoomHint} Hover or click one for its as-of details; Search answers for this date.${change ? ' ' + change : ''} Verify against by-law / title.`);
  } catch (err) {
    console.warn('historical load failed', err);
    if (myId === historicalLoadId) {
      setCount('Historical: load failed.');
      deactivateHistorical();
    }
  } finally {
    // Only the most-recent load owns the toggle button's state.
    if (myId === historicalLoadId) {
      $historicalToggle.disabled = false;
      $historicalToggle.textContent = 'Historical';
    }
  }
}

function updateHistoricalBanner(snap) {
  if (!$historicalBanner) return;
  const layers = historicalIndexCache?.snapshots?.[snap]?.layers || {};
  const parts = [];
  if (layers.parcels) parts.push(`Assessment ${layers.parcels.source_date || snap}`);
  if (layers.survey)  parts.push(`Survey ${layers.survey.source_date || snap}`);
  const stale = historicalIsStale();
  $historicalBanner.classList.toggle('is-stale', stale);
  // snap + source dates are our own controlled YYYY-MM-DD strings (no user input).
  $historicalBanner.innerHTML =
    `HISTORICAL as of ${snap}${parts.length ? ' · ' + parts.join(' · ') : ''}`
    + ' · <span class="hb-verify">verify vs by-law / title</span>'
    + (stale ? '<span class="hb-stale-tag">archive &gt; 12 mo old</span>' : '');
  $historicalBanner.hidden = false;
}

// ---------- Historical: the snapshot's parcel list ----------
//
// The tiles only hold what is in view, so Property Search under an as-of
// date (asOfAssessment) reads the snapshot's lookup file: every roll, its
// address and a point inside it (lib/historicalSearch.js). Fetched once per
// snapshot and kept for the session.

const histSearchIndexes = new Map();     // snap -> Promise<index | null>
function loadHistoricalSearchIndex(snap) {
  if (!histSearchIndexes.has(snap)) {
    const url = historicalSearchUrl(
      import.meta.env.VITE_HISTORICAL_SEARCH_BASE || import.meta.env.VITE_HISTORICAL_TILES_BASE, snap);
    const p = (async () => {
      const r = await fetch(url);
      if (!r.ok) return null;
      return decodeHistoricalSearch(await r.arrayBuffer());
    })().catch((err) => { console.warn('[historical] search lookup failed', err); return null; });
    histSearchIndexes.set(snap, p);
    // A failed fetch should be retried on the next search, not remembered.
    p.then((idx) => { if (!idx) histSearchIndexes.delete(snap); });
  }
  return histSearchIndexes.get(snap);
}

function historicalIsStale() {
  const snaps = historicalIndexCache?.snapshots;
  const keys = snaps ? Object.keys(snaps).filter((s) => /^\d{4}-\d{2}-\d{2}$/.test(s)) : [];
  if (!keys.length) return false;
  const newest = keys.sort().reverse()[0];
  return (Date.now() - Date.parse(newest)) > 365 * 24 * 60 * 60 * 1000;
}

// ---------- UI helpers ----------

function setCount(text) {
  lastCountBase = text;
  renderCount();
}

function renderCount() {
  updateParcelPackButton();
  refreshZoningForSelection();
  updateRollSummary();
  // Culled rows are stated, always: the grid still lists them (dimmed), so
  // without this clause the map and the export would be quietly narrower
  // than the row count sitting right next to them.
  const text = lastCountBase ? lastCountBase + shapeFilterSuffix() + zoningChangesSuffix() + selectionSuffix() : lastCountBase;
  $count.textContent = text;
  // Phase 5: mirror the same message into the prominent status bar
  // above the results table. Hidden when text is empty so a fresh
  // load doesn't show an empty pill.
  // Not on Sales Analysis while the grid holds no sales: there the bar is
  // the sales tab's (renderSalesCount), so a Property Search count does not
  // sit above a tab it does not describe.
  if (!salesTabOwnsStatusBar()) paintStatusBar(text);
}

/** Sales Analysis is showing and the grid holds no sales: the property
 *  result set is still loaded, but this tab does not present it. */
function salesTabOwnsStatusBar() {
  return getActiveTab() === 'sales' && !document.body.classList.contains('sales-mode');
}

/**
 * Write the one status bar above the results table. It keeps its box when
 * empty (.is-empty hides it with visibility, not display) so a message
 * arriving or clearing never moves the table. A class rather than the
 * `hidden` attribute: Tailwind's [hidden] rule is !important.
 */
function paintStatusBar(text) {
  const bar = document.getElementById('results-status');
  if (!bar) return null;
  bar.textContent = text || '';
  bar.classList.toggle('is-empty', !text);
  return bar;
}

// Tab scope (2026-12-03). The grid and the map are shared by both tabs, so
// after a Property Search the Sales Analysis tab used to show that search's
// count, rolls summary and rows as if they were sales. body.tab-sales lets
// style.css hide them until sales are loaded (body.sales-mode); the result
// set itself is untouched, so going back to Property Search shows it again.
function syncTabScope(tab) {
  document.body.classList.toggle('tab-sales', tab === 'sales');
  document.getElementById('results-status')?.classList.remove('results-status-error', 'results-status-busy');
  renderCount();
  renderSalesCount();
}
onTabChange(syncTabScope);
// A ?t=sales link can select the tab before this line runs; the count
// renderers are not safe to call this early, the class is.
document.body.classList.toggle('tab-sales', getActiveTab() === 'sales');

// ---------- Roll summary (toolbar) ----------
// Distinct roll numbers among the rows the grid shows AND has ticked (the
// same set the map and the export carry), their total assessed land area,
// and a Copy rolls button. Deduped on roll so a survey-first search, which
// can list one assessment parcel against several lots, counts its land once.

function rollSummaryRows() {
  const seen = new Map();
  for (const r of currentRows) {
    if (!rowIsSelected(r)) continue;
    const a = r.assess?.properties;
    const roll = a?.roll_number != null ? String(a.roll_number).trim() : '';
    if (!roll || seen.has(roll)) continue;
    seen.set(roll, {
      land: Number(a.assessed_land_area),
      du: Number(a.dwelling_units),
      value: Number(a.total_assessed_value),
    });
  }
  return seen;
}

function updateRollSummary() {
  const box = document.getElementById('roll-summary');
  const text = document.getElementById('roll-summary-text');
  if (!box || !text) return;
  const rolls = rollSummaryRows();
  keepBtnPainter?.();
  if (rolls.size === 0) {
    box.hidden = true;
    return;
  }
  let sf = 0;
  let missing = 0;
  let du = 0;
  let value = 0;
  for (const v of rolls.values()) {
    if (Number.isFinite(v.land) && v.land > 0) sf += v.land;
    else missing += 1;
    if (Number.isFinite(v.du) && v.du > 0) du += v.du;
    if (Number.isFinite(v.value) && v.value > 0) value += v.value;
  }
  const n = rolls.size;
  const parts = [`${n} roll${n === 1 ? '' : 's'}`];
  // Two decimals on acres: the shared formatAcres rounds to one, which
  // turns a typical 18,000 sf assembly into "0.4 ac".
  const ac = (sf / 43560).toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (sf > 0) parts.push(`land ${formatSqFt(sf)} sf (${ac} ac)`);
  if (missing > 0) parts.push(`${missing} without land area`);
  // Dwelling units and total assessed value of the same rolls (Jason,
  // 2026-11-25). Each roll carries its own, so condo units add up properly.
  parts.push(`${du.toLocaleString('en-CA')} DU`);
  if (value > 0) parts.push(`assessed ${formatDollars(value)}`);
  text.textContent = parts.join(' · ');
  text.title = missing > 0
    ? `Total of the assessed land area for ${n - missing} of ${n} rolls; ${missing} carry no land area in the assessment data.`
    : `Total assessed land area of the ${n} distinct rolls in the ticked rows.`;
  text.title += ' Dwelling units and assessed value are the totals of the same rolls.';
  box.hidden = false;
}

// ---------- Kept parcels ----------
// A cart built up one search at a time (lib/keptParcels.js has the why).
// Keep in the results bar adds the ticked rows, with their outlines; Keep
// in a map popup adds a roll alone and the outline is fetched here. The
// tray lists them; Show all runs them as one Roll # search, the same path
// Import list takes. This visit only, so a reload asks first.

/**
 * Draw the kept outlines, minus any kept parcel that is in the current
 * results: there it already has the results' own shading, and the
 * magenta on top read as a second, different style (Jason, 2026-12-08).
 * So magenta marks only kept parcels OUTSIDE this search, and after
 * Show all, when every kept parcel is a result, there is none.
 */
function refreshKeptLayer() {
  const shown = new Set();
  for (const r of fullRows) {
    const roll = normalizeRoll(r.assess?.properties?.roll_number);
    if (roll) shown.add(roll);
  }
  const subj = keptParcels.subject();
  const fc = keptParcels.toFeatureCollection();
  fc.features = fc.features.filter((f) => !shown.has(f.properties.roll_number)
    && f.properties.roll_number !== subj?.roll);
  // The kept subject wears the subject red (Jason, 2026-12-14), in the
  // results or not. In Sales Analysis the analysis draws the subject
  // itself, from the same roll, so this leaves that layer alone there.
  const sales = document.body.classList.contains('sales-mode');
  const subjFc = subj?.geometry
    ? { type: 'FeatureCollection', features: [{
      type: 'Feature',
      properties: { roll_number: subj.roll, full_address: subj.address },
      geometry: subj.geometry,
    }] }
    : null;
  mapReady.then(() => {
    setKeptData(map, fc);
    if (!sales && (subjFc || keptSubjectDrawn)) setSubjectData(map, subjFc);
    if (!sales) keptSubjectDrawn = !!subjFc;
  });
}

/**
 * Stamp each row's distance from the Kept parcels subject (the grid's
 * Dist (km) column in Property Search), or clear it when no subject is
 * tagged. Same two points the tray measures between, so the grid and the
 * tray agree to the digit.
 */
function stampKeptDistances(rows) {
  const from = keptParcels.subjectPoint();
  for (const r of rows || []) {
    const a = r.assess?.properties;
    if (!a) continue;
    if (!from) { delete a._keptDist; continue; }
    const to = keptCentroid(a) || keptBboxMid(r.assess.geometry);
    const km = keptDistKm(from, to);
    if (km == null) delete a._keptDist; else a._keptDist = km;
  }
}

/**
 * Show or hide the grid's Dist (km) column with the kept subject, and
 * redraw a Property Search grid when the subject (or its position)
 * changed. A sales grid is left alone: the column is property-only.
 */
function syncKeptDistColumn() {
  const from = keptParcels.subjectPoint();
  const sig = from ? `${keptParcels.subject().roll}@${from[0]},${from[1]}` : '';
  document.body.classList.toggle('kept-subject', !!from);
  if (sig === keptDistSig) return;
  keptDistSig = sig;
  if (fullRows.length > 0 && !document.body.classList.contains('sales-mode')) renderTable(fullRows);
}

/** [lon, lat] from an assessment record's own centroid fields, or null. */
function keptCentroid(props) {
  const lat = Number(props?.centroid_lat);
  const lon = Number(props?.centroid_lon);
  return Number.isFinite(lat) && Number.isFinite(lon) && (lat || lon) ? [lon, lat] : null;
}

/** Put a roll (or '') in the Sales Analysis subject box, as if typed. */
function setSalesSubjectRoll(roll) {
  const el = document.getElementById('subject-roll');
  if (!el || normalizeRoll(el.value) === (roll || '')) return;
  el.value = roll || '';
  el.dispatchEvent(new Event('chip-input:reseed'));
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

/** Kilometres for the tray: metres-precise when close, coarser far away. */
function formatKeptKm(km) {
  return km < 10 ? km.toFixed(2) : km < 100 ? km.toFixed(1) : String(Math.round(km));
}

function wireKeptParcels() {
  const $tray = document.getElementById('kept-tray');
  const $title = document.getElementById('kept-tray-title');
  const $list = document.getElementById('kept-tray-list');
  const $keep = document.getElementById('roll-keep-btn');

  const paintKeepBtn = () => {
    if (!$keep) return;
    const rolls = [...rollSummaryRows().keys()];
    const fresh = rolls.filter((r) => !keptParcels.has(r)).length;
    // Nothing to keep until a Property Search has results; and a set
    // already kept says so rather than offering to keep it again.
    const sales = document.body.classList.contains('sales-mode');
    $keep.disabled = sales || fresh === 0;
    $keep.textContent = rolls.length && !fresh && !sales ? 'Kept ✓' : `Keep${fresh > 1 ? ` ${fresh}` : ''}`;
    $keep.title = sales
      ? "Keep adds Property Search results. In Sales Analysis, use Keep in a sale's map popup."
      : "Add this search's ticked parcels to Kept parcels, so the next search can be mapped together with them";
  };
  // updateRollSummary calls this so the button follows the ticked rows.
  keepBtnPainter = paintKeepBtn;

  const $subjHint = document.getElementById('kept-tray-subject-hint');
  // The kept parcel last clicked in the tray, highlighted on the map until
  // another is clicked or it leaves the tray (setKeptFocus in map.js).
  let focusKey = '';
  const paintTray = () => {
    const items = keptParcels.ordered();
    const hasSubject = !!keptParcels.subject();
    // Named in the popup's distance line (blank without an address).
    const subjAddr = hasSubject
      ? (properCaseAddress(keptParcels.subject().address) || keptParcels.subject().address || '') : '';
    if ($tray) $tray.hidden = items.length === 0;
    if ($title) $title.textContent = `Kept parcels (${items.length})`;
    if ($subjHint) {
      $subjHint.hidden = items.length < 2;
      $subjHint.textContent = hasSubject
        ? 'Distances are straight-line from the subject, centre to centre.'
        : 'Click ◎ on a parcel to make it the subject and see how far the others are from it.';
    }
    if (focusKey && !keptParcels.has(focusKey)) {
      focusKey = '';
      mapReady.then(() => setKeptFocus(map, null));
    }
    if ($list) {
      $list.textContent = '';
      for (const { item: p, isSubject, distKm } of items) {
        const li = document.createElement('li');
        if (isSubject) li.className = 'kept-tray-is-subject';
        const addr = document.createElement('span');
        addr.className = 'kept-tray-addr';
        addr.textContent = properCaseAddress(p.address) || p.address || '(address pending)';
        addr.title = addr.textContent;
        const tag = document.createElement('button');
        tag.type = 'button';
        tag.className = 'kept-tray-subject-btn';
        tag.textContent = '◎';
        tag.setAttribute('aria-pressed', String(isSubject));
        tag.setAttribute('aria-label', isSubject
          ? `${addr.textContent} is the subject property. Click to remove the tag.`
          : `Make ${addr.textContent} the subject property`);
        tag.title = isSubject
          ? 'This is the subject property. Click to remove the tag.'
          : 'Make this the subject property: the other kept parcels show their distance from it, and it becomes the Sales Analysis subject roll';
        tag.addEventListener('click', () => {
          keptParcels.setSubject(isSubject ? '' : p.roll);
          setSalesSubjectRoll(isSubject ? '' : p.roll);
        });
        const dist = document.createElement('span');
        dist.className = 'kept-tray-dist';
        if (isSubject) {
          dist.textContent = 'Subject';
        } else if (hasSubject) {
          dist.textContent = distKm == null ? '…' : `${formatKeptKm(distKm)} km`;
          dist.title = distKm == null
            ? 'Waiting for this parcel\'s position'
            : 'Straight-line distance from the subject property, centre to centre';
        }
        const roll = document.createElement('span');
        roll.className = 'kept-tray-roll';
        roll.textContent = p.roll;
        const x = document.createElement('button');
        x.type = 'button';
        x.className = 'kept-tray-remove';
        x.textContent = '×';
        x.title = `Remove ${addr.textContent} from Kept parcels`;
        x.addEventListener('click', () => keptParcels.remove(p.roll));
        // The popup's lines: address, roll, and with a subject tagged, how far
        // this parcel is from it (the same figure the tray shows).
        const popupLines = () => [
          addr.textContent,
          `Roll ${p.roll}`,
          isSubject ? 'Subject property'
            : hasSubject && distKm != null
              ? `${formatKeptKm(distKm)} km from the subject${subjAddr ? `, ${subjAddr}` : ''}` : '',
        ];
        // Click a row (not its ◎ or ×) to move the map to that parcel
        // (Jason, 2026-12-15). Before its outline arrives there is nowhere to go.
        const goTo = () => {
          if (!p.geometry) return;
          focusKey = p.roll;
          mapReady.then(() => {
            setKeptFocus(map, p.geometry, popupLines());
            flyToFeature(map, { type: 'Feature', geometry: p.geometry });
          });
          for (const el of $list.querySelectorAll('.kept-tray-focused')) el.classList.remove('kept-tray-focused');
          li.classList.add('kept-tray-focused');
        };
        li.classList.add('kept-tray-goto');
        if (p.roll === focusKey) {
          li.classList.add('kept-tray-focused');
          updateKeptFocusLines(popupLines());
        }
        li.addEventListener('click', (e) => { if (!e.target.closest('button')) goTo(); });
        addr.tabIndex = 0;
        addr.setAttribute('role', 'button');
        addr.title = `${addr.textContent}: click to show on the map`;
        addr.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); goTo(); }
        });
        li.append(tag, addr, dist, roll, x);
        $list.appendChild(li);
      }
    }
    refreshKeptLayer();
    paintKeepBtn();
    syncKeptDistColumn();
  };

  // Outlines (and addresses) for popup Keeps, which arrive as a roll alone.
  let fetching = false;
  const fillMissing = async () => {
    if (fetching) return;
    const need = keptParcels.missingGeometry();
    if (!need.length) return;
    fetching = true;
    try {
      const fc = await searchAssessmentParcelsByRolls(need);
      keptParcels.add((fc?.features || []).map((f) => ({
        roll: f.properties?.roll_number,
        address: f.properties?.full_address,
        geometry: f.geometry,
        centroid: keptCentroid(f.properties),
      })));
    } catch (err) {
      console.warn('Kept parcels: outline lookup failed', err);
    } finally {
      fetching = false;
    }
    // Anything kept while that was in flight.
    const still = keptParcels.missingGeometry().filter((r) => !need.includes(r));
    if (still.length) fillMissing();
  };

  keptParcels.onChange(() => { paintTray(); fillMissing(); });

  // One subject for the visit: a Sales Analysis subject roll that is a kept
  // parcel is the kept subject too, whichever side it was set on. The box
  // being emptied, or pointed at a roll that is not kept, drops the tag.
  const followSalesSubject = () => {
    const roll = normalizeRoll((document.getElementById('subject-roll')?.value || '').trim());
    keptParcels.setSubject(roll && keptParcels.has(roll) ? roll : '');
  };
  document.getElementById('subject-roll')?.addEventListener('input', followSalesSubject);
  // A parcel kept AFTER it was entered as the subject roll picks the tag up.
  keptParcels.onChange(() => { if (!keptParcels.subject()) followSalesSubject(); });

  $keep?.addEventListener('click', () => {
    const add = [];
    const seen = new Set();
    for (const r of currentRows) {
      if (!rowIsSelected(r)) continue;
      const a = r.assess?.properties;
      const roll = a?.roll_number != null ? String(a.roll_number).trim() : '';
      if (!roll || seen.has(roll)) continue;
      seen.add(roll);
      add.push({ roll, address: a.full_address, geometry: r.assess?.geometry || null, centroid: keptCentroid(a) });
    }
    keptParcels.add(add);
  });

  document.getElementById('kept-show-all')?.addEventListener('click', () => {
    const rolls = keptParcels.rolls();
    if (!rolls.length) return;
    // The tray sits outside the tabs, so Show all can come from Sales
    // Analysis (a sale-popup Keep); the set is a Property Search.
    if (getActiveTab() !== 'property') setActiveTab('property', { skipFocus: true });
    applyImportedRollList(rolls, null, 'kept');
  });
  document.getElementById('kept-clear')?.addEventListener('click', () => {
    if (keptParcels.size > 1 && !confirm(`Clear all ${keptParcels.size} kept parcels?`)) return;
    keptParcels.clear();
  });
  const $copy = document.getElementById('kept-copy');
  $copy?.addEventListener('click', async () => {
    const text = keptParcels.rolls().join('|');
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      $copy.textContent = 'Copied ✓';
    } catch {
      $copy.textContent = 'Copy failed';
    }
    setTimeout(() => { $copy.textContent = 'Copy rolls'; }, 1400);
  });

  // This visit only: a reload or tab close would silently lose the list.
  // Not for Clear's own reload: clearAll has already asked (keptUnloadOk).
  window.addEventListener('beforeunload', (e) => {
    if (keptUnloadOk || keptParcels.size === 0) return;
    e.preventDefault();
    e.returnValue = '';
  });

  // A list carried across a "Clear search only" reload (lib/clearChoice.js).
  // The add fires onChange, which paints the tray and fetches the outlines.
  if (!restoreKept(sessionStorage, keptParcels)) paintTray();
}

function wireRollSummary() {
  const btn = document.getElementById('roll-copy-btn');
  if (!btn) return;
  btn.addEventListener('click', () => {
    const rolls = [...rollSummaryRows().keys()];
    if (!rolls.length) return;
    const textOut = rolls.join('|');
    const flash = (msg) => {
      btn.textContent = msg;
      setTimeout(() => { btn.textContent = 'Copy rolls'; }, 1400);
    };
    const legacy = () => {
      const ta = document.createElement('textarea');
      ta.value = textOut;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      let ok;
      try { ok = document.execCommand('copy'); } catch { ok = false; }
      ta.remove();
      flash(ok ? `Copied ${rolls.length}` : 'Copy failed');
    };
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(textOut).then(() => flash(`Copied ${rolls.length}`), legacy);
    } else {
      legacy();
    }
  });
}

/** Re-render both count lines against the current shape state. */
function refreshCount() {
  renderCount();
  renderSalesCount();
}

function parcelCountMsg(n, fc) {
  return fc?.meta?.truncated
    ? `Showing first ${n} parcels (limit reached — refine your search)`
    : `${n} parcel${n === 1 ? '' : 's'} found`;
}

/**
 * Count how many distinct roll-number tokens the user pasted into the
 * Roll # field. Mirrors the split logic in soda.js's rollClause(). When
 * the token count is ≤ 1, the field is in single-value LIKE mode and
 * we don't bother with the multi-roll "not found" UX.
 */
function countRollList(roll) {
  if (!roll) return 0;
  const tokens = String(roll).split(/[\s,;&]+/).map((s) => s.trim()).filter(Boolean);
  return tokens.length;
}

function setBusy(busy) {
  $search.disabled = busy;
  $search.textContent = busy ? 'Searching…' : 'Search';
}

/**
 * Clear with parcels in the Kept list asks first: the search alone, or the
 * kept list too (Jason, 2026-12-14). "Search only" stashes the list for
 * the reload to pick up again (lib/clearChoice.js). False = cancelled.
 * With nothing kept there is nothing to ask.
 */
async function confirmClearWithKept() {
  if (keptParcels.size === 0) return true;
  const choice = await askClearChoice(keptParcels.size);
  if (!choice) return false;
  if (choice === 'search') stashKept(sessionStorage, keptParcels);
  keptUnloadOk = true;
  return true;
}

/** Wipe every search input, the count, the table, and the map overlay,
 *  returning the page to its initial state so the user can start a new
 *  search without manually emptying seven fields. */
/** Hard-reset the page. A full reload guarantees every piece of state —
 *  inputs, table, sort, map zoom, zoning toggle/data, partial markers,
 *  pending in-flight requests — goes back to first-load. Soft resets had
 *  drift bugs where stale state could leak through; a reload sidesteps
 *  the whole class of issue. */
async function clearAll(beforeReload) {
  if (!(await confirmClearWithKept())) return;
  if (typeof beforeReload === 'function') beforeReload();
  // Navigate to the bare URL (no query string) and reload so URL-
  // state-driven values (roll #, sort, toggles, subject roll, etc.)
  // don't re-populate. Without the pathname rewrite, applyUrlState
  // would re-apply whatever was in ?r=...&zo=1&... on next load.
  window.location.href = window.location.pathname;
}

function clearTable() {
  $tbody.innerHTML = '';
  currentRows = [];
  fullRows = [];
  shapeShown = 0;
  shapeTotal = 0;
  setExportEnabled(false);
  propertySearchShown = false;
  showEmptyState(true);
  if ($parcelSummary) $parcelSummary.hidden = true;
  // Drop the badges with the rows. The checkbox keeps its state — it
  // just goes back into hiding until the next multi-parcel result set —
  // so a user who numbered one search doesn't have to re-tick for the
  // next one.
  numberable = false;
  if ($numberingRow) $numberingRow.hidden = true;
  pinPoints = [];
  pinFeatureCount = 0;
  if ($locatorPillRow) $locatorPillRow.hidden = true;
  document.body.classList.remove('numbering-on');
  mapReady.then(() => {
    setParcelNumberData(map, []);
    setParcelNumbersVisible(map, false);
    setResultPin(map, null);
  });
}

// ---------- Parcel numbering ----------
//
// The "Number parcels" toggle stamps a stable 1..N on the result set,
// shown as a red badge on each parcel and in the grid's "#" column, so a
// map exhibit and a comp table can be read against each other. The
// numbering rules (roll order; one number per subject, where a
// multi-parcel sale and a repeat sale of one parcel are each ONE subject)
// live in lib/parcelNumbering.js; drawing lives in map.js. This is the
// "when".

/** The geometry/property-bearing feature for a row. Assessment side when
 *  there is one — it's what the map draws and what carries the sale
 *  fields — falling back to the survey lot for a legal-description search
 *  that found no assessment match. */
function rowFeature(r) {
  return r?.assess || r?.survey || null;
}

/**
 * Assign numbers over `fullRows`, push badges for `shownRows`, and sync
 * the toggle's own visibility.
 *
 * Numbering runs over the FULL set, never the shown one. A drawn-shape
 * area filter narrows what is displayed; re-deriving numbers from the
 * narrowed set would renumber every parcel the moment a shape is drawn,
 * moved or erased, and #4 in a report would stop meaning one parcel.
 * assignParcelSeq derives its own roll order, so calling it on every
 * render is idempotent — re-sorting the grid can't shift the numbers
 * either.
 *
 * Badges, by contrast, follow the SHOWN set: a parcel filtered out of the
 * table shouldn't still be tagged on the map. It keeps its number for
 * when the shape is erased.
 */
/**
 * Build the roll → entered-position map behind "Entry order". `list` is
 * either the Roll # field's comma string or an array of rolls (the sales
 * rows, in CSV order). Keyed by the canonical 11-digit roll so a typed
 * "1003547800" matches its live "01003547800". First appearance wins, so a
 * repeat-sold parcel keeps the position of its first row. Returns null
 * for an empty list; `rollCount` distinguishes one roll (no meaningful
 * order) from a real list.
 */
function buildEnteredRollOrder(list) {
  const tokens = Array.isArray(list) ? list : String(list ?? '').split(/[\s,;&]+/);
  const byRoll = new Map();
  for (const t of tokens) {
    const roll = normalizeRoll(t);
    if (roll && !byRoll.has(roll)) byRoll.set(roll, byRoll.size);
  }
  return byRoll.size ? { byRoll, rollCount: byRoll.size } : null;
}

/** The entered order for the result set on screen — the sales rows in
 *  sales mode, the Roll # chips otherwise. */
function enteredRollOrder() {
  return document.body.classList.contains('sales-mode') ? salesRollOrder : propertyRollOrder;
}

/** The rollOrder to number by right now — null unless "Entry order" is
 *  on AND there is a real order (two or more entered rolls) to follow.
 *  The `rollCount > 1` test mirrors the checkbox's own visibility rule in
 *  applyParcelNumbering, so what is applied never disagrees with what is
 *  on offer. */
function activeRollOrder() {
  if (!numberingEntryOrder) return null;
  const order = enteredRollOrder();
  return (order?.rollCount ?? 0) > 1 ? order.byRoll : null;
}

function applyParcelNumbering(fullRows, shownRows) {
  const all = fullRows.map(rowFeature).filter(Boolean);
  assignParcelSeq(all, { rollOrder: activeRollOrder() });
  // Count SUBJECTS, not rows. Five rows that are all one repeat-sold
  // parcel collapse to a single number, and numbering that set would put
  // a solitary "1" on the map while claiming to have numbered something.
  const subjects = new Set(all.map((f) => f.properties._seq)).size;
  numberable = subjects > 1;
  if (!numberable) clearParcelSeq(all);

  if ($numberingRow) $numberingRow.hidden = !numberable;
  // "Entry order" only when there IS an entry order — an entered list
  // naming more than one roll. An address or legal-description search has
  // none, so the checkbox stays out of the way rather than sitting there
  // as a no-op. The choice itself is kept (activeRollOrder ignores it
  // while unavailable), so it is still in force for the next pasted list.
  const orderAvail = numberable && (enteredRollOrder()?.rollCount ?? 0) > 1;
  if ($numberingOrderLabel) $numberingOrderLabel.hidden = !orderAvail;
  const active = numberingOn && numberable;
  document.body.classList.toggle('numbering-on', active);

  // The locator pins are placed in setParcels, from what the map draws.

  const shownFeatures = numberable ? shownRows.map(rowFeature).filter(Boolean) : [];
  mapReady.then(() => {
    setParcelNumberData(map, shownFeatures);
    setParcelNumbersVisible(map, active);
  });
}

/**
 * Render `rows` into the results table. This is the single funnel for
 * the drawn-shape area filter: the argument is always the FULL set for
 * the current search, and any active shapes narrow it here. That way a
 * late enrichment re-render (address back-fill, partial-lot detection)
 * landing while shapes are drawn stays narrowed, and erasing a shape
 * restores the full set from `fullRows` with no re-search.
 */
/**
 * How many rows the table will actually build. See the comment at the
 * row loop: this caps DRAWING only, never the analysis.
 */
const TABLE_DRAW_CAP = 2000;

/** Rows the last render left undrawn, for the count line to own up to. */
let drawCapped = 0;

/**
 * Property Search: give rolls whose assessment record has no floor area
 * (commercial, industrial) the Living Area of their latest SABRE sale,
 * from the user's local sales archive. Async: the grid draws at once and
 * redraws once if anything was filled. Sales mode is left alone — its
 * rows already carry the sale's own area. Capped so a city-wide result
 * does not hold up on an archive merge for nothing.
 */
let sabreAreaRun = 0;
async function stampSabreLivingArea(rows) {
  const run = ++sabreAreaRun;
  if (document.body.classList.contains('sales-mode')) return;
  if (!rows.length || rows.length > 5000) return;
  const need = rows.filter((r) => {
    const p = r.assess?.properties;
    return p && !(Number(p.total_living_area) > 0) && p._sabreLivingArea === undefined;
  });
  if (!need.length) return;
  let byRoll;
  try {
    if (!(await salesHistoryAvailable())) return;
    byRoll = await sabreLivingAreaByRoll(need.map((r) => r.assess.properties.roll_number));
  } catch { return; }
  if (run !== sabreAreaRun || fullRows !== rows) return;
  let filled = 0;
  for (const r of need) {
    const p = r.assess.properties;
    const hit = byRoll.get(normalizeRoll(p.roll_number));
    p._sabreLivingArea = hit ? hit.area : null;
    p._sabreLivingAreaDate = hit ? hit.saleDate : null;
    if (hit) filled++;
  }
  if (filled) renderTable(fullRows);
}

function renderTable(rows) {
  // A new result set on a phone: the sheet may be peeked down to show the
  // map, and results that land under a 64px strip look like no results at
  // all. Re-renders hand fullRows back in (a numbering or filter toggle,
  // a sort), so only a fresh array counts. No-op on desktop.
  const isNewResultSet = rows !== fullRows;
  fullRows = rows;
  if (isNewResultSet && rows.length) ensureSheetVisible();
  const shapes = getMapShapes();
  const shownByShape = shapes.length > 0
    ? rows.filter((r) => passesShapeFilter(shapeRowCentroid(r), shapes))
    : rows;
  // Zoning Changes: stamp the Rezoned cell on every row (blank when the
  // index is not loaded), then in Filter mode keep only the rows with one.
  stampZoningChanges(rows);
  stampKeptDistances(rows);
  const shown = zoningChangesMode === 'filter' ? shownByShape.filter(rowHasZoningChange) : shownByShape;
  shapeShown = shown.length;
  shapeTotal = rows.length;
  $tbody.innerHTML = '';
  currentRows = shown;
  if (isNewResultSet) stampSabreLivingArea(rows);
  if (isNewResultSet) refreshKeptLayer();
  updateRollSummary();
  refreshRedev();
  rowFeatureMap.clear();
  locationMapRowFeature = null;
  showEmptyState(shown.length === 0);
  // Must precede sortRows: `seq` is a sortable column, so the key has to
  // exist before the comparator can read it.
  applyParcelNumbering(rows, shown);
  // Row-selection keys on every row (drawn or capped) BEFORE the cells are
  // built: the registry's select cell reads `_selKey`, and setParcels
  // filters the map features by it.
  stampRowSelKeys(rows);
  const sorted = sortRows(shown);
  // Stamp the dominant assessment year onto the column header so it
  // reads "Assess-2026" (or whatever year the source data carries).
  // Falls back to plain "Assessment" when the data lacks the field.
  const valueHeader = document.getElementById('value-header');
  if (valueHeader) {
    const years = shown
      .map((r) => r.assess?.properties?.current_assessment_year)
      .filter(Boolean);
    if (years.length) {
      const counts = new Map();
      for (const y of years) counts.set(y, (counts.get(y) || 0) + 1);
      const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
      valueHeader.textContent = top ? `Assess-${top}` : 'Assessment';
      // Say what the suffix is: the heading changes with the data, and
      // "Assess-2027" alone does not say it is the assessment year.
      if (top) {
        valueHeader.dataset.baseTitle ??= valueHeader.title || '';
        valueHeader.title = `Assessed value for the ${top} assessment year (the year in the heading). ${valueHeader.dataset.baseTitle}`.trim();
      }
    } else {
      valueHeader.textContent = 'Assessment';
    }
  }
  // Outlier highlight (ported from Manitoba): a sale whose $/Lot SF is more
  // than two standard deviations from the mean of everything shown. Each
  // sale counts once, however many parcels it has. Property rows carry no
  // rate, so the bounds come back null and nothing is marked.
  const outlierBounds = (() => {
    const bySale = new Map();
    for (const r of shown) {
      const ap = r.assess?.properties;
      if (ap?._pricePerSf != null) bySale.set(String(ap._saleInstrument ?? bySale.size), ap._pricePerSf);
    }
    return rateOutlierBounds([...bySale.values()]);
  })();
  const frag = document.createDocumentFragment();
  for (let sortedIdx = 0; sortedIdx < sorted.length; sortedIdx++) {
    // Draw cap. One <tr> per row with no virtualization means a full
    // archive load is 18,000 rows x ~25 columns — roughly 450,000 DOM
    // nodes — and the tab locks for seconds. ONLY THE DRAWING IS CAPPED:
    // currentRows (and therefore the CSV export), the charts broadcast
    // and every count above are computed over the whole set, so no
    // figure that could reach a report changes. Jason’s call.
    // `break`, not slice(), so the group-position lookups below still
    // index the full sorted array and a capped row’s neighbour is read
    // correctly.
    if (sortedIdx >= TABLE_DRAW_CAP) break;
    const row = sorted[sortedIdx];
    // Either side can be null depending on the flow, so optional-chain both.
    const s = row.survey?.properties || {};
    const a = row.assess?.properties || {};
    const tr = document.createElement('tr');
    // Link the row back to whichever feature is drawn on the map in the
    // current flow. `_rowKey` is stamped on by tagFeatures() before render.
    const key = s._rowKey ?? a._rowKey;
    if (key != null) {
      tr.dataset.rowKey = String(key);
      // Track the geometry-bearing feature for this row so a click can
      // fly the map there. Prefer the assessment feature (the building
      // outline is more recognizable than a small survey lot).
      const flyFeature = (row.assess && row.assess.geometry)
        ? row.assess
        : (row.survey && row.survey.geometry ? row.survey : null);
      if (flyFeature) rowFeatureMap.set(String(key), flyFeature);
    }
    tr.classList.add('clickable');
    // Sale Price and Sworn disagree — a non-arms-length transfer. Marked
    // on the ROW as well as the two cells so it's findable while
    // scrolling, without having to scan those two columns.
    if (a._saleSwornMismatch) {
      tr.classList.add('sworn-mismatch-row');
      tr.title = 'Sale Price and Sworn Value disagree — the sold price is not what this property changed hands for. Click to zoom map to this parcel.';
    } else {
      tr.title = 'Click to zoom map to this parcel';
    }
    tr.addEventListener('click', () => {
      const f = rowFeatureMap.get(tr.dataset.rowKey);
      if (f) locationMapRowFeature = f;
      if (f) mapReady.then(() => flyToFeature(map, f));
      // Phase 5: also populate the parcel-summary card above the
      // table. Closure captures the row's properties so we don't
      // have to reach back into rows[].
      showParcelSummary(a, s);
    });
    // Multi-parcel-sale grouping. When two or more rows in the
    // CURRENT sort order share an Instrument Number, stamp
    // first/middle/last/solo so the table can visually connect
    // them via the data-group-pos CSS in style.css. `solo` =
    // group has >1 parcel but sort order broke the run.
    const inst = a._saleInstrument;
    const gsize = Number(a._saleGroupSize) || 0;
    if (inst && gsize > 1) {
      const prevInst = sortedIdx > 0
        ? sorted[sortedIdx - 1].assess?.properties?._saleInstrument : null;
      const nextInst = sortedIdx < sorted.length - 1
        ? sorted[sortedIdx + 1].assess?.properties?._saleInstrument : null;
      const prevSame = prevInst === inst;
      const nextSame = nextInst === inst;
      let pos;
      if (!prevSame && nextSame) pos = 'first';
      else if (prevSame && nextSame) pos = 'middle';
      else if (prevSame && !nextSame) pos = 'last';
      else pos = 'solo';
      tr.dataset.groupPos = pos;
      tr.dataset.groupSize = String(gsize);
    }
    // Cell construction is fully registry-driven: each column declares its
    // render(a, s) => Node in lib/columnsRegistry.js, and we append in the
    // registry's declared order — same order as buildThead emits the <th>s,
    // so a column can't drift between its header and its cells. Adding a
    // column is now ONE edit (in the registry); the columnsRegistry test
    // additionally fails CI if SORT_KEYS / PRESETS lose track.
    // In the active view's order (lib/columns.js orderColumns): the
    // registry's, except Vacant Land Only, which leads with the land
    // rates. applyOrder() in columns.js moves the <th>s to match.
    for (const col of orderColumns(COLUMNS)) {
      const cell = col.render(a, s);
      // Same data-col + conditional classes the <th> carries. Without
      // this the `.sales-only` / `.subj-col` display:none rules hide a
      // heading while its cells stay put, and every column after it
      // renders one place off. See columnCellClasses.
      cell.dataset.col = col.key;
      for (const cls of columnCellClasses(col)) cell.classList.add(cls);
      tr.appendChild(cell);
    }
    if (outlierBounds && a._pricePerSf != null
      && (a._pricePerSf < outlierBounds.lo || a._pricePerSf > outlierBounds.hi)) {
      tr.classList.add('outlier');
      tr.title = `Outlier: $/Lot SF is more than 2 standard deviations from the mean of the sales shown ($${outlierBounds.mean.toFixed(2)}).`;
    }
    // Row selection: the registry cell ships ticked; the state is ours.
    if (!rowIsSelected(row)) {
      tr.classList.add('deselected');
      const box = tr.querySelector('input.row-select');
      if (box) box.checked = false;
    }
    // The comp star and the exclusion reason, from their stores.
    const star = tr.querySelector('button.comp-star');
    if (star) paintStar(star);
    const selBox = tr.querySelector('input.row-select');
    if (selBox) paintSelectBox(selBox);
    frag.appendChild(tr);
  }
  $tbody.appendChild(frag);
  drawCapped = Math.max(0, sorted.length - TABLE_DRAW_CAP);
  setExportEnabled(shown.length > 0);
  // Phase 5: reapply column visibility so newly-built rows pick up
  // the user's hidden-column choices.
  applyColumnVisibility();
  // The header tick reflects the whole result set, so it has to be
  // recomputed whenever the set changes — a filter that removes the only
  // unticked row should leave the header solidly checked, not stuck
  // indeterminate.
  syncSelectAllBox();
}

/**
 * The header checkbox: tick all / untick all across the WHOLE current set,
 * not the drawn page — a cull that silently stopped at the draw cap would
 * be worse than no button at all. Indeterminate when mixed, so the header
 * reports the real state instead of implying "none" whenever one row is off.
 */
function syncSelectAllBox() {
  const box = document.getElementById('select-all-rows');
  if (!box) return;
  const total = currentRows.length;
  const culled = deselectedCount(currentRows);
  box.checked = total > 0 && culled === 0;
  box.indeterminate = culled > 0 && culled < total;
  box.title = culled > 0
    ? `${culled} of ${total} rows unticked — tick to restore all`
    : 'Untick to hide every row from the map, export and charts';
}

/** Re-push the map, the charts and the count lines from the current rows.
 *  All three read the selection themselves, so this is "look again". */
function applySelectionEverywhere() {
  if (fullRows.length > 0) {
    // Re-frame on the parcels that are still ticked (Jason, 2026-10-10):
    // culling the far end of a street should bring the rest back to the
    // centre. Only while something is still ticked — an empty highlight
    // would fly the camera back to the whole city, which throws away the
    // user's place for no gain.
    const anyTicked = deselectedCount(currentRows) < currentRows.length;
    setParcels(lastFullSurveyFc, lastFullAssessFc, { fit: anyTicked });
  }
  if (document.body.classList.contains('sales-mode')) publishSalesToCharts(fullRows);
  refreshCount();
}

/**
 * A dot clicked on the Sales Charts page (2026-12-14, as in the Manitoba
 * app): untick, or re-tick, that sale's rows here. The charts tab sends the
 * row keys it was given, and only keys that name a row on the grid right now
 * are acted on: a message from a tab still showing an older result set must
 * not cull rows it never saw.
 */
function applyChartsExclusion(msg) {
  if (!Array.isArray(msg?.keys) || typeof msg.excluded !== 'boolean') return;
  const live = new Set(currentRows.map(rowSelKey).filter(Boolean));
  const keys = msg.keys.filter((k) => typeof k === 'string' && live.has(k));
  if (!keys.length) return;
  for (const k of keys) {
    if (msg.excluded) deselectedRowKeys.add(k);
    else deselectedRowKeys.delete(k);
  }
  if (fullRows.length > 0) renderTable(fullRows);
  applySelectionEverywhere();
  syncSelectAllBox();
}

function wireRowSelection() {
  // The header box is injected here rather than declared in the registry
  // (whose thead is text-only), into the <th> the registry ids for it.
  const th = document.getElementById('select-all-th');
  if (th && !document.getElementById('select-all-rows')) {
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.id = 'select-all-rows';
    box.checked = true;
    box.setAttribute('aria-label', 'Tick or untick every row');
    // The <th> is a sort target; without this a tick would also re-sort.
    box.addEventListener('click', (e) => e.stopPropagation());
    box.addEventListener('change', () => {
      if (box.checked) {
        deselectedRowKeys = new Set();
      } else {
        for (const r of currentRows) {
          const key = rowSelKey(r);
          if (key) deselectedRowKeys.add(key);
        }
      }
      // Every visible checkbox and row class has to follow, and there can
      // be hundreds — a re-render is cheaper to reason about than walking
      // the DOM. renderTable re-syncs the header box itself.
      if (fullRows.length > 0) renderTable(fullRows);
      applySelectionEverywhere();
    });
    th.appendChild(box);
  }
  // One delegated listener for every row box, present and future.
  $tbody.addEventListener('change', (e) => {
    const box = e.target;
    if (!(box instanceof HTMLInputElement) || !box.classList.contains('row-select')) return;
    const key = box.dataset.selKey;
    if (!key) return;
    if (box.checked) deselectedRowKeys.delete(key);
    else deselectedRowKeys.add(key);
    box.closest('tr')?.classList.toggle('deselected', !box.checked);
    paintSelectBox(box);
    // An untick on the Sales tab asks why (optional); the reason travels
    // with the comp tags to the charts page, the work file and a job file.
    if (!box.checked && box.dataset.compKey && document.body.classList.contains('sales-mode')) {
      openReasonPrompt(box, box.dataset.compKey);
    }
    applySelectionEverywhere();
    syncSelectAllBox();
  });
}

// Phase 5: populate the parcel-summary card from a clicked row's
// assessment + survey property objects. Hidden card -> visible;
// verify-this checklist persists per-roll to localStorage.
// The card's History row (ported from the Manitoba card): the roll's total
// assessed value at each semi-annual snapshot and today, as a strip of
// bars, then what the record changed (class, status, year built, living area,
// dwelling units, building type). Two small fetches per parcel (its neighbourhood, then that
// neighbourhood's snapshot files, which the browser caches); the row stays
// hidden when there is nothing to compare or the card has moved on.
async function fillSummaryAssessmentHistory(a) {
  const $row = document.getElementById('ps-asmt-hist-row');
  const $dd = document.getElementById('ps-asmt-hist');
  if (!$row || !$dd) return;
  $row.hidden = true;
  $dd.replaceChildren();
  const roll = a?.roll_number;
  if (!roll) return;
  try {
    const found = await fetchRollSnapshots(roll, await fetchRollNeighbourhood(roll));
    if (parcelSummaryRecord !== a) return;
    const rows = snapshotRows(found, { total: a.total_assessed_value, year: a.current_assessment_year });
    if (rows.length < 2) return;
    $dd.innerHTML = snapshotBarsSvg(rows, { width: 220, height: 36 });
    const note = document.createElement('div');
    note.className = 'ps-hist-note';
    note.textContent = snapshotSummary(rows);
    $dd.appendChild(note);
    // What the record itself changed between snapshots (2027-01-01).
    for (const c of snapshotChanges(found)) {
      const line = document.createElement('div');
      line.className = 'ps-hist-note';
      line.textContent = `${c.what}: ${c.before} → ${c.after}`;
      line.title = `Changed between the ${c.from} and ${c.to} snapshots`;
      const when = document.createElement('span');
      when.textContent = ` (by ${c.to})`;
      line.appendChild(when);
      $dd.appendChild(line);
    }
    $row.hidden = false;
  } catch (err) {
    console.warn('assessment history strip failed', err);
  }
}

function showParcelSummary(a, s) {
  if (!$parcelSummary) return;
  const roll = a?.roll_number ?? s?.roll_number ?? '';
  parcelSummaryRecord = a ?? null;
  const $title    = document.getElementById('ps-roll');
  const $address  = document.getElementById('ps-address');
  const $area     = document.getElementById('ps-area');
  const $zoning   = document.getElementById('ps-zoning');
  const $asmt     = document.getElementById('ps-asmt');
  const $coords   = document.getElementById('ps-coords');
  if ($title)   $title.textContent   = roll ? `Roll ${roll}` : 'Selected parcel';
  if ($address) $address.textContent = properCaseAddress(a?.full_address) || '—';
  if ($area)    $area.textContent    = formatSqFt(a?.assessed_land_area) ? `${formatSqFt(a?.assessed_land_area)} sf` : '—';
  if ($zoning) {
    const code = stripZoningCode(a?.zoning_top1 ?? a?.zoning);
    const pct  = formatPct(a?.zoning_top1_pct);
    $zoning.textContent = code ? (pct ? `${code} (${pct})` : code) : '—';
  }
  if ($asmt) {
    const dollars = formatDollars(a?.total_assessed_value);
    const year = a?.current_assessment_year;
    $asmt.textContent = dollars ? (year ? `${dollars} · ${year}` : dollars) : '—';
  }
  if ($coords) {
    const lat = formatCoord(a?.centroid_lat);
    const lon = formatCoord(a?.centroid_lon);
    $coords.textContent = (lat && lon) ? `${lat}, ${lon}` : '—';
  }

  // Open-Assessment action: rebuild the URL from the roll # (the
  // other three action links are static and live in index.html).
  const $openAsmt = document.getElementById('ps-open-assessment');
  if ($openAsmt) {
    const url = assessmentUrl(a);
    if (url) {
      $openAsmt.href = url;
      $openAsmt.removeAttribute('aria-disabled');
    } else {
      $openAsmt.href = '#';
      $openAsmt.setAttribute('aria-disabled', 'true');
    }
  }
  // Preliminary Report: report.html builds a printable one-pager for the roll.
  const $report = document.getElementById('ps-report');
  if ($report) {
    $report.hidden = !roll;
    if (roll) $report.href = `./report.html?${new URLSearchParams({ roll })}`;
  }
  // Sales history shows only where there is sales data to read (the
  // SABRE archive is per-browser and subscriber-only). Async: IndexedDB.
  const $hist = document.getElementById('ps-sales-history');
  if ($hist) {
    $hist.hidden = true;
    if (roll) {
      salesHistoryAvailable(() => salesData).then((ok) => {
        if (parcelSummaryRecord === (a ?? null)) $hist.hidden = !ok;
      });
    }
  }

  fillSummaryAssessmentHistory(a);

  // Verify-this checklist: restore the saved ticks for this roll,
  // and persist on change. Storage key includes the roll so each
  // parcel has its own state.
  if (roll) {
    const storageKey = `wps_verify_v1:${roll}`;
    let saved = {};
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) saved = JSON.parse(raw) || {};
    } catch { /* ignore */ }
    const checks = document.querySelectorAll('#ps-verify-list input[type="checkbox"]');
    for (const cb of checks) {
      const k = cb.dataset.key;
      cb.checked = !!saved[k];
      cb.onchange = () => {
        saved[k] = cb.checked;
        try {
          localStorage.setItem(storageKey, JSON.stringify(saved));
          pruneVerifyKeys(VERIFY_KEYS_MAX);
        } catch { /* ignore */ }
      };
    }
  }

  $parcelSummary.hidden = false;
  refreshRedev();
}

/**
 * Stamp a stable `_rowKey` property onto each feature in `fc`, so that:
 *  - the map layer carries it through to mouse events (vector tiles flatten
 *    properties, but GeoJSON sources preserve them as-is)
 *  - renderTable() can read it off the same property objects and wire a
 *    matching `data-row-key` onto each <tr>
 *
 * `side` is 'survey' or 'assess' depending on which dataset is being drawn.
 */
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

/** Click-on-map handler: scroll the matching row into view and flash it. */
function scrollToRow(key) {
  // Phone: the table is hidden and the parcel's card is the row. True when
  // the card was found and revealed; map.js falls back to its popup on false.
  if (isPhone()) return revealResultCard(key);
  const tr = $tbody.querySelector(`tr[data-row-key="${cssEscape(String(key))}"]`);
  if (!tr) return false;
  tr.scrollIntoView({ behavior: 'smooth', block: 'center' });
  for (const prev of $tbody.querySelectorAll('tr.row-highlight')) {
    prev.classList.remove('row-highlight');
  }
  // Force-restart the CSS animation if the same row is re-clicked: remove
  // the class, force a reflow, then add it again.
  tr.classList.remove('row-highlight');
  void tr.offsetWidth;
  tr.classList.add('row-highlight');
  return true;
}

// Minimal CSS.escape polyfill — just enough to handle the characters we
// put into row keys (digits, colons, hyphens).
function cssEscape(s) {
  if (window.CSS && CSS.escape) return CSS.escape(s);
  return s.replace(/["\\]/g, '\\$&');
}

// ---------- CSV export ----------

function setExportEnabled(enabled) {
  $export.disabled = !enabled;
  if ($salesExport) $salesExport.disabled = !enabled;
}

// Which columns a sales export writes (ported from Manitoba). Remembered
// per browser; Full details is the default because that is what this
// button has always written.
const EXPORT_SCOPE_KEY = 'wps-export-scope';
function exportScope() {
  const el = document.getElementById('export-scope');
  return el?.value === 'key' ? 'key' : 'full';
}
{
  const el = document.getElementById('export-scope');
  if (el) {
    try { if (localStorage.getItem(EXPORT_SCOPE_KEY) === 'key') el.value = 'key'; } catch { /* storage off */ }
    el.addEventListener('change', () => {
      try { localStorage.setItem(EXPORT_SCOPE_KEY, exportScope()); } catch { /* storage off */ }
    });
  }
}

/**
 * Write the CSV. With no argument (or a click event) it exports the ticked
 * rows of the grid; with an array it exports exactly those rows, which is
 * how the parcel card's Export Selected writes one parcel.
 */
function exportCsv(explicitRows) {
  const single = Array.isArray(explicitRows);
  if (!single && !currentRows.length) return;
  // Unticked rows leave the spreadsheet. Say so BEFORE writing the file —
  // an export that silently holds fewer rows than the grid shows is the
  // failure shape row selection could otherwise introduce, and the
  // recipient of the CSV has no way to notice.
  const culled = single ? 0 : deselectedCount(currentRows);
  if (culled > 0 && !confirmCulledExport(culled, currentRows.length, 'CSV export')) return;
  const exportRows = single ? explicitRows : currentRows.filter(rowIsSelected);
  if (!exportRows.length) return;
  // Schema + row extractors come from the columns registry — drives the
  // header order and adds the sales-mode columns to the export when sales
  // mode is active (closes the gap audit finding M5).
  const mode = document.body.classList.contains('sales-mode') ? 'sales' : 'property';
  // The "#" column joins the export only when the set is actually
  // numbered — that's when it's the key tying the spreadsheet to the map
  // exhibit. Otherwise the export keeps the schema it has always had.
  const { headers, cells } = csvSchemaForMode(mode, { numbering: !single && numberingOn && numberable });
  // Key fields: sales exports of the grid only. One parcel always gets
  // every column.
  const scope = mode === 'sales' && !single ? exportScope() : 'full';
  const keep = scope === 'key' ? keyColumnIndexes(headers).idx : null;
  const shape = (row) => (keep ? pickColumns(row, keep) : row);
  const stamp = typeof __APP_COMMIT__ !== 'undefined'
    ? buildStampText(__APP_COMMIT__, typeof __APP_BUILD_TIME__ !== 'undefined' ? __APP_BUILD_TIME__ : null).text
    : '';
  // Provenance first: what the file is, when it was made and from what,
  // so a CSV found in a workfile a year on still says where it came from.
  // Rows a Historical search answered for its date say so in the header
  // and the file name, not only in their Record As Of column.
  const asOf = [...new Set(exportRows.map((r) => r.assess?.properties?._asOfSnapshot).filter(Boolean))].sort().join(', ');
  const lines = provenanceCsvLines({
    generated: `${today()} ${new Date().toTimeString().slice(0, 5)}`, mode, rows: exportRows.length, culled, scope, single, asOf,
    build: stamp && stamp !== 'dev' ? stamp : '',
  }).map(csvCell);
  lines.push(shape(headers).map(csvCell).join(','));
  for (const row of exportRows) {
    const s = row.survey?.properties || {};
    const a = row.assess?.properties || {};
    lines.push(shape(cells.map((extract) => extract(a, s) ?? '')).map(csvCell).join(','));
  }
  // BOM so Excel picks up UTF-8 correctly.
  const blob = new Blob(['\ufeff' + lines.join('\r\n')], {
    type: 'text/csv;charset=utf-8;',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const roll = single ? (exportRows[0]?.assess?.properties?.roll_number || '') : '';
  const asOfTag = asOf ? `asof-${asOf.replace(/, /g, '+')}-` : '';
  a.download = single && roll ? `winnipeg-parcel-${roll}-${asOfTag}${nowStamp()}.csv` : `winnipeg-parcels-${asOfTag}${nowStamp()}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// Parcel card: Export Selected and Copy Source Note (ported from Manitoba).
// The card's record is matched back to its grid row so the export carries
// the survey side too; a parcel no longer in the grid exports on its own.
document.getElementById('ps-export-selected')?.addEventListener('click', () => {
  const a = parcelSummaryRecord;
  if (!a) return;
  const row = currentRows.find((r) => r.assess?.properties === a) || { assess: { properties: a }, survey: null };
  exportCsv([row]);
});
document.getElementById('ps-copy-source')?.addEventListener('click', async (e) => {
  const a = parcelSummaryRecord;
  if (!a) return;
  const btn = e.currentTarget;
  const text = sourceNote({ roll: a.roll_number, address: properCaseAddress(a.full_address), date: today() });
  try {
    await navigator.clipboard.writeText(text);
    btn.textContent = 'Copied';
  } catch {
    btn.textContent = 'Copy failed';
  }
  setTimeout(() => { btn.textContent = 'Copy Source Note'; }, 1500);
});

function csvCell(value) {
  if (value == null) return '';
  let s = String(value);
  // Defuse spreadsheet formula injection: a leading =, +, -, @, or control
  // char (tab/CR/LF) makes Excel/Sheets treat the cell as a formula. Values
  // here come from the public SODA API and from the user's uploaded sales
  // CSV, so neutralise any such cell by prefixing a single quote before
  // RFC-4180 quoting. See OWASP "CSV Injection".
  if (/^[=+\-@\t\r]/.test(s)) {
    s = `'${s}`;
  }
  // Quote if the value contains a comma, quote, CR, or LF. Inside quotes,
  // double any embedded quotes per RFC 4180.
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function today() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * Date AND time, for the CSV export's filename (Jason, 2026-09-16).
 *
 * A date alone means every export of the day lands as "…(1).csv",
 * "…(2).csv" in Downloads, in an order that says nothing about which
 * filter produced which file. Local time, to the second — two exports a
 * minute apart is ordinary when the second one is the same comp set with
 * one bound nudged, so minutes are not enough to keep them apart.
 */
function nowStamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${today()}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

// The Verify-this checklist writes one `wps_verify_v1:<roll>` key per parcel
// ever opened and never removed them. Public roll numbers only, so it's
// harmless, but bound the growth: keep at most VERIFY_KEYS_MAX, evicting the
// oldest (localStorage preserves insertion order) when the cap is exceeded.
const VERIFY_KEYS_MAX = 1000;
const VERIFY_KEY_PREFIX = 'wps_verify_v1:';

function pruneVerifyKeys(max) {
  try {
    const keys = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(VERIFY_KEY_PREFIX)) keys.push(k);
    }
    for (let i = 0; i < keys.length - max; i++) localStorage.removeItem(keys[i]);
  } catch { /* ignore */ }
}

// td / badgeTd / propertyTypeBadgeClass / truncatedTd / stripZoningCode
// moved to lib/cells.js — the registry's render functions are now their
// only callers. stripZoningCode is also imported above for the parcel
// summary card.

/**
 * The far-flung tally that sits outside the Additional-filters
 * disclosure. Silent when nothing is flagged: a permanent "none
 * flagged" beside a control the user can't see would be noise that
 * trains the eye to skip it. Counted by distinct SALE, not by row — a
 * 14-parcel portfolio sale is one sale, and saying 14 would badly
 * overstate what is being set aside.
 */
/**
 * The line under the radius input. Speaks only when the radius is set,
 * and says one of two things:
 *
 *   - it CAN'T run, because no subject roll resolved to a centroid. The
 *     row count would otherwise be indistinguishable from an ordinary
 *     full result set, and the user would go on believing their comps
 *     were within 2 km of anything.
 *   - it IS running, and how many sales it removed. Same reason the
 *     far-flung tally exists: a filter that quietly shrinks a comp set
 *     has to account for itself where the eye already is.
 *
 * Silent when the radius is off, and silent when it is on and removing
 * nothing — a filter that isn't doing anything shouldn't be talking.
 */
function updateRadiusNote(radiusKm, hasSubject, hiddenCount) {
  const el = document.getElementById('sales-radius-note');
  if (!el) return;
  if (radiusKm == null) {
    el.hidden = true;
    el.textContent = '';
    return;
  }
  if (!hasSubject) {
    el.hidden = false;
    el.textContent = '⚠ Ignored — enter a subject roll # above to measure from.';
    return;
  }
  if (!hiddenCount) {
    el.hidden = true;
    el.textContent = '';
    return;
  }
  el.hidden = false;
  el.textContent = `${hiddenCount.toLocaleString('en-CA')} sale${hiddenCount === 1 ? '' : 's'} `
    + `beyond ${radiusKm} km hidden.`;
}

function updateFarFlungCount(sales, thresholdKm, excluding) {
  const el = document.getElementById('far-flung-count');
  if (!el) return;
  if (!thresholdKm || !sales) {
    el.textContent = '';
    el.classList.remove('has-flagged');
    el.removeAttribute('title');
    return;
  }
  const verb = excluding ? 'excluded' : 'flagged';
  el.textContent = `⚠ Far-Flung: ${sales} sale${sales === 1 ? '' : 's'} ${verb}`;
  el.classList.add('has-flagged');
  el.title = excluding
    ? `Sales whose own parcels lie more than ${thresholdKm} km apart are being REMOVED from the table, map and export. Change the threshold or untick Exclude under Additional filters.`
    : `Sales whose own parcels lie more than ${thresholdKm} km apart are marked with a ⚠ on $/Lot SF. Nothing is removed unless you tick Exclude under Additional filters.`;
}

/*
 * Live link to the land-sales charts tab (charts.html).
 *
 * The charts page holds no data: it asks for the current set on open
 * and we re-publish on every sales render, so the scatter tracks the
 * sidebar filters. Only the fields the charts actually read are sent —
 * a projection, not the whole feature — because the full joined
 * features carry geometry and would be an order of magnitude larger to
 * structured-clone on every keystroke of a filter.
 */
const CHARTS_CHANNEL = 'wps-sales-charts';
let chartsChannel = null;
let lastChartRows = [];
// The subject parcel's facts for the charts page (2026-11-01): its pin,
// reference lines and readings. null when no subject roll is set.
let lastChartSubject = null;

/** The subject feature's chart facts, or null. */
function chartSubjectOf(f) {
  if (!f) return null;
  const p = f.properties || {};
  const c = featureCentroid(f);
  const num = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null);
  const yb = Number(p.year_built);
  return {
    roll: p.roll_number || '',
    address: p.full_address || '',
    lng: c ? c[0] : null,
    lat: c ? c[1] : null,
    landSf: num(p.assessed_land_area),
    bldgSf: num(p.total_living_area),
    yearBuilt: Number.isFinite(yb) && yb >= 1700 && yb <= 2200 ? yb : null,
    zoning: p.zoning || '',
    useCode: p.property_use_code || '',
    asmt: num(p.total_assessed_value),
  };
}

function chartsBus() {
  if (chartsChannel || typeof BroadcastChannel === 'undefined') return chartsChannel;
  chartsChannel = new BroadcastChannel(CHARTS_CHANNEL);
  // A tab opened after the grid was populated has no broadcast coming,
  // so it asks; answer with whatever we last rendered.
  chartsChannel.addEventListener('message', (e) => {
    if (e.data?.type === 'request') {
      chartsChannel.postMessage({ type: 'sales', rows: lastChartRows, subject: lastChartSubject, waterfall: salesWaterfall });
    } else if (e.data?.type === 'set-excluded') {
      applyChartsExclusion(e.data);
    }
  });
  return chartsChannel;
}

function publishSalesToCharts(rows) {
  // EVERY row goes over, culled ones flagged (2026-11-01): the charts tab's
  // ADF Overview page charts every sale the search returned, its CMS page
  // only the ticked ones -- so the charts, the map and the export still agree
  // about which sales are the comparables.
  lastChartRows = (rows || []).map((r) => {
    const p = r.assess?.properties || {};
    const c = featureCentroid(r.assess);
    return {
      assess: {
        properties: {
          _selected: rowIsSelected(r),
          // The row's key, so a dot clicked on a chart can name its rows back.
          _selKey: rowSelKey(r),
          // The parcel's centroid, for the ADF page's maps.
          _lng: c ? c[0] : null,
          _lat: c ? c[1] : null,
          total_assessed_value: p.total_assessed_value,
          _saleToAsmt: p._saleToAsmt,
          roll_number: p.roll_number,
          full_address: p.full_address,
          _saleInstrument: p._saleInstrument,
          _saleDate: p._saleDate,
          _salePrice: p._salePrice,
          _saleAcres: p._saleAcres,
          _pricePerSf: p._pricePerSf,
          _pricePerAcre: p._pricePerAcre,
          _pricePerLot: p._pricePerLot,
          // The building side, for the Buildings charts. The payload is a
          // WHITELIST — a field not named here simply is not on the other
          // tab, which is how the building charts came up empty the first
          // time they were wired.
          _pricePerBldgSf: p._pricePerBldgSf,
          _saleLivingArea: p._saleLivingArea,
          _saleYearBuiltNumeric: p._saleYearBuiltNumeric,
          year_built: p.year_built,
          _saleUseCode: p._saleUseCode,
          property_use_code: p.property_use_code,
          _saleZoning: p._saleZoning,
          zoning: p.zoning,
          _saleGroupSize: p._saleGroupSize,
          _dist: p._dist,
          _farFlung: p._farFlung,
          // The charts' Water tab (ported from the Manitoba app, 2026-12-02).
          property_influences: p.property_influences,
          _waterLoaded: p._waterLoaded,
          _buildVerdict: p._buildVerdict,
          _demoVerdict: p._demoVerdict,
          // The permit-corrected category, so the charts and the grid
          // cannot disagree about what "land" is. Without it the charts
          // re-derive land from the raw use code and a teardown — an
          // improved-coded sale that in fact bought a lot — can never
          // appear on a land chart.
          _saleCategory: p._saleCategory,
        },
      },
    };
  });
  try { chartsBus()?.postMessage({ type: 'sales', rows: lastChartRows, subject: lastChartSubject, waterfall: salesWaterfall }); } catch { /* no receiver */ }
}

/** Whether any map legend is showing right now. */
function anyLegendVisible() {
  if (!$mapEl) return false;
  return [...$mapEl.querySelectorAll('.map-legend')]
    .some((el) => !el.hidden && el.offsetParent !== null);
}

/**
 * Enable the Capture Map panel's "Include legend" box only while a legend
 * is on screen. Watching the map pane for hidden/style flips beats hooking
 * each of the dozen overlay handlers — one observer cannot be forgotten
 * when a new overlay is added.
 *
 * The tick is only re-read from storage when availability FLIPS (or the
 * panel opens, `sync`). This runs from the map pane's MutationObserver, and
 * a mouse click on the box itself fires that observer between the click and
 * its 'change' event — re-ticking from storage there silently undid every
 * untick (found in the Manitoba app, 2026-10-07).
 */
function updateLegendAvailability({ sync = false } = {}) {
  if (!$captureLegend) return;
  const has = anyLegendVisible();
  const flipped = $captureLegend.disabled !== !has;
  $captureLegend.disabled = !has;
  if (sync || flipped) $captureLegend.checked = has && captureLegendWanted();
  $captureLegend.closest('label')?.setAttribute('title', has
    ? "Draw the map's visible legends into the image, stacked bottom-right above the credit line — the same corner they sit in on screen."
    : 'No legend on screen to include — turn on an overlay that has one (zoning, traffic, neighbourhoods).');
}

/**
 * Where the Location Map's SUBJECT arrow points: the parcel whose row was
 * last clicked, else the middle of the whole result set. Returns
 * { lng, lat, note } or null when nothing is loaded; `note` says which, so
 * a multi-parcel set pointing at its middle is never mistaken for one
 * property's location.
 */
function resolveLocationMapSubject() {
  if (locationMapRowFeature?.geometry) {
    const c = shapeFeatureCentroid(locationMapRowFeature);
    if (c) return { ...c, note: 'the selected parcel' };
  }
  const fc = lastFullAssessFc?.features?.length ? lastFullAssessFc : lastFullSurveyFc;
  const feats = (fc?.features || []).filter((f) => f?.geometry);
  if (feats.length === 0) return null;
  const [minX, minY, maxX, maxY] = bbox({ type: 'FeatureCollection', features: feats });
  if (![minX, minY, maxX, maxY].every(Number.isFinite)) return null;
  return {
    lng: (minX + maxX) / 2,
    lat: (minY + maxY) / 2,
    note: feats.length === 1 ? 'the search result' : `the middle of all ${feats.length} result parcels`,
  };
}

/** Save an in-memory Blob under `filename`. */
function downloadLocationBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/**
 * Location Map: the Winnipeg map with a SUBJECT callout at the searched
 * property, rendered as a PNG in a pop-up with Copy / Download, the same
 * shape as the Capture Map panel (lib/locationMapPanel.js, shared with the
 * Manitoba app, renders the panel body unchanged). A downtown property gets
 * one box between the downtown circle and the inset, with an arrow to each.
 */
async function generateLocationMap() {
  if (!$locationMapModal || !$locationMapOutput) return;
  const subject = resolveLocationMapSubject();
  $locationMapOutput.innerHTML = '';
  if (!subject) {
    $locationMapOutput.innerHTML = '<p class="static-map-hint">Search for a property first — the location map points at the search result.</p>';
    if (!$locationMapModal.open) $locationMapModal.showModal();
    return;
  }
  const btn = $locationMapBtn;
  if (btn) { btn.disabled = true; btn.textContent = 'Rendering…'; }
  try {
    await showLocationMapPanel({
      container: $locationMapOutput,
      subject,
      maps: ['winnipeg'],
      state: locationMapState,
      onState: (next) => { locationMapState = next; },
      download: downloadLocationBlob,
    });
    if (!$locationMapModal.open) $locationMapModal.showModal();
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = LOCATION_MAP_LABEL; }
  }
}

// ---------- Eagleview 45° air photo ----------
//
// The City's oblique viewer is another site's page, so the app cannot read
// it; the user shares the viewer tab through the browser's own prompt and one
// frame is kept (lib/obliqueCapture.js). Photos are held in memory, tagged
// with the point they were taken for, and the Addenda Pack picks up the ones
// taken for its subject. Nothing is stored: a reload drops them.

const heldObliques = [];
let obliqueSeq = 0;
let obliqueBusy = false;

/** The property a photo is taken for: its centre ([lng, lat]) and a label.
 *  The Addenda Pack's own subject, so a photo and a pack agree on it. */
function obliqueSubject() {
  const subject = addendaSubjectFeatures();
  if (!subject?.specific) return null;
  return { centre: obliqueSubjectCentre(subject), label: obliqueSubjectLabel(subject) };
}

function obliqueSubjectCentre(subject) {
  if (subject.feats.length === 1) return addendaFeatureCentre(subject.feats[0]);
  const b = bboxOfFeatures(subject.feats);
  return b ? [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2] : null;
}

function obliqueSubjectLabel(subject) {
  const p = subject.feats[0]?.properties || {};
  const one = p.full_address ? properCaseAddress(p.full_address) : (p.roll_number ? `Roll ${p.roll_number}` : '');
  if (subject.feats.length === 1) return one || subject.note;
  return one ? `${one} and ${subject.feats.length - 1} more` : subject.note;
}

function wireObliqueCapture() {
  const btn = document.getElementById('oblique-btn');
  const modal = document.getElementById('oblique-modal');
  if (!btn || !modal) return;
  btn.addEventListener('click', () => {
    setObliqueStatus('');
    renderObliqueDialog();
    if (!modal.open) modal.showModal();
  });
  for (const el of modal.querySelectorAll('[data-close]')) el.addEventListener('click', () => modal.close());
  modal.addEventListener('click', (e) => { if (e.target === modal) modal.close(); });
  document.getElementById('oblique-open')?.addEventListener('click', openObliqueViewer);
  document.getElementById('oblique-capture')?.addEventListener('click', captureOblique);
}

function setObliqueStatus(text, isError = false) {
  const el = document.getElementById('oblique-status');
  if (!el) return;
  el.textContent = text;
  el.classList.toggle('is-error', !!isError);
}

function openObliqueViewer() {
  const subject = obliqueSubject();
  if (!subject?.centre) { renderObliqueDialog(); return; }
  const [lng, lat] = subject.centre;
  // noopener: window.open returns null whether or not it opened, so there is
  // nothing to test for a blocked pop-up; the status line says where to look.
  window.open(obliqueViewerUrl(lat, lng), '_blank', viewerWindowFeatures());
  setObliqueStatus('Viewer opened in its own window. Frame the view there, then come back and Capture.');
}

async function captureOblique() {
  if (obliqueBusy) return;
  const subject = obliqueSubject();
  if (!subject?.centre) { renderObliqueDialog(); return; }
  const btn = document.getElementById('oblique-capture');
  obliqueBusy = true;
  if (btn) btn.disabled = true;
  setObliqueStatus('Choose the viewer under “Chrome Tab” in the share prompt…');
  try {
    const { canvas, surface, width, height, trimmed } = await grabDisplayFrame();
    const bytes = await blobBytes(await canvasToBlob(canvas));
    heldObliques.push({
      id: ++obliqueSeq,
      bytes,
      url: URL.createObjectURL(new Blob([bytes], { type: 'image/png' })),
      width,
      height,
      surface,
      centre: subject.centre,
      label: subject.label,
      capturedAt: `${localDateStamp()} ${new Date().toTimeString().slice(0, 5)}`,
    });
    const warn = surfaceWarning(surface);
    setObliqueStatus(warn || `Captured ${width} × ${height} px${trimmed ? ', scroll bars trimmed' : ''}. It will go into the next Addenda Pack for ${subject.label}.`, !!warn);
  } catch (err) {
    const msg = captureErrorMessage(err);
    if (msg) console.warn('45° air photo capture failed', err);
    setObliqueStatus(msg || 'Nothing captured.', !!msg);
  } finally {
    obliqueBusy = false;
    renderObliqueDialog();
  }
}

function removeOblique(id) {
  const i = heldObliques.findIndex((h) => h.id === id);
  if (i < 0) return;
  URL.revokeObjectURL(heldObliques[i].url);
  heldObliques.splice(i, 1);
  renderObliqueDialog();
}

/** Redraw the window and the sidebar button's count from heldObliques. */
function renderObliqueDialog() {
  const subject = obliqueSubject();
  const mine = subject?.centre ? heldForSubject(heldObliques, subject.centre, haversineMeters) : [];
  const btn = document.getElementById('oblique-btn');
  if (btn) btn.textContent = `🦅 45° Air Photo${heldObliques.length ? ` (${heldObliques.length})` : ''}`;
  const subjectEl = document.getElementById('oblique-subject');
  if (subjectEl) {
    subjectEl.textContent = subject?.centre
      ? `Property: ${subject.label}.`
      : 'Search for a property first (with several results, click the parcel’s row). To just look, use the Eagleview link in any parcel pop-up.';
  }
  const ready = !!subject?.centre;
  const openBtn = document.getElementById('oblique-open');
  const capBtn = document.getElementById('oblique-capture');
  if (openBtn) openBtn.disabled = !ready;
  if (capBtn) capBtn.disabled = !ready || obliqueBusy;
  const sum = document.getElementById('oblique-summary');
  if (sum) {
    sum.textContent = heldObliques.length
      ? `${heldObliques.length} held${ready ? ` · ${mine.length} for this property` : ''}`
      : '';
  }
  const grid = document.getElementById('oblique-grid');
  if (!grid) return;
  grid.replaceChildren();
  for (const h of heldObliques) {
    const card = document.createElement('figure');
    card.className = 'pack-review-card';
    if (!mine.includes(h)) card.classList.add('is-other');
    const thumb = document.createElement('a');
    thumb.className = 'pack-review-thumb';
    thumb.href = h.url;
    thumb.target = '_blank';
    thumb.rel = 'noopener';
    thumb.title = 'Open full size';
    const img = document.createElement('img');
    img.src = h.url;
    img.alt = `45° air photo of ${h.label}`;
    thumb.appendChild(img);
    const cap = document.createElement('figcaption');
    const name = document.createElement('span');
    name.className = 'pack-review-name';
    name.textContent = `${h.label} · ${h.capturedAt} · ${h.width} × ${h.height}`
      + (mine.includes(h) ? '' : ' · other property, not in this pack');
    cap.appendChild(name);
    const dl = document.createElement('button');
    dl.type = 'button';
    dl.className = 'sales-modal-btn pack-review-dl';
    dl.textContent = 'Download';
    dl.addEventListener('click', () => downloadLocationBlob(
      new Blob([h.bytes], { type: 'image/png' }), `eagleview-45-air-photo-${h.capturedAt.replace(/[: ]/g, '-')}.png`));
    const rm = document.createElement('button');
    rm.type = 'button';
    rm.className = 'sales-modal-btn pack-review-dl';
    rm.textContent = 'Remove';
    rm.addEventListener('click', () => removeOblique(h.id));
    cap.append(dl, rm);
    card.append(thumb, cap);
    grid.appendChild(card);
  }
}

// ---------- Addenda Pack ----------
//
// One click, one ZIP of the standard report addenda maps for the current
// search (Jason, 2026-10-07; renamed from "Exhibit Pack" 2026-10-08, as in
// the Manitoba app): the Winnipeg location map, the neighbourhood cluster
// map (2026-11-30, lib/clusterMap.js), a neighbourhood map, an
// aerial of the subject, a zoning map, a transit map (routes, stops and the
// frequent-transit walkshed, 2026-12-21) and — with more than one parcel — a
// map of the whole result set. Every map is a Capture Map image with credit,
// scale bar and north arrow; the legend follows the Capture Map panel's
// remembered choice, except on the zoning map, which always carries it.
// Built by driving the live map (basemap menu, camera, the Locator /
// Numbering / Dimensions / Zoning / All Assessment Parcels switches) and
// putting all of it back afterwards.
//
// Per map, the Manitoba app's rules (Jason, 2026-10-08) less its section
// grid and highways: the location map carries the "Subject Property
// Location within Winnipeg" title box. The neighbourhood and zoning maps
// mark a lone subject with the Locator pin; when the search holds several
// parcels they keep the shapes and number them instead. The neighbourhood
// map shows its whole cluster (6.5 x 3.5 in, like the rest, Jason
// 2026-12-04), greyed outside it, pins a subject too small to see at that
// scale, names the City neighbourhood top-left and
// leaves All Assessment Parcels off. The aerial carries Dimensions.

// How wide each framed view is at least, in metres — city-block scale.
// Slightly tighter on the community, by the same 75% as the Manitoba
// app's 6 km -> 4.5 km (Jason, 2026-10-08).
const ADDENDA_NEIGHBOURHOOD_MIN_M = 1125;
// The City has one zoning by-law; the open-data layer carries no number.
const ADDENDA_ZONING_LABEL = 'Zoning Map — By-law 200/2006';
// Most result parcels the neighbourhood and zoning maps will number.
const ADDENDA_NUMBER_MAX = 25;
// Several results with none picked make one subject when there are at most
// ADDENDA_GROUP_MAX of them — a property assessed under more than one roll
// (Jason, 2026-10-13). When they are spread out, the close-up maps frame only
// the main cluster: the largest parcel and the others within
// ADDENDA_GROUP_SPAN_M of it, and the rest go on the results map (the
// Manitoba app's rule, ported 2026-11-25; Manitoba spans 2 km for farms).
const ADDENDA_GROUP_MAX = 10;
const ADDENDA_GROUP_SPAN_M = 500;

/** The neighbourhood cluster `hood` belongs to (its `cluster` property,
 *  matched in wpg-neighbourhood-clusters.geojson), or null. */
async function addendaCluster(hood) {
  const name = String(hood?.properties?.cluster || '').trim();
  if (!name) return null;
  try {
    const fc = await fetchNeighbourhoodClusters();
    return (fc?.features || []).find((f) => f?.geometry && f.properties?.cluster === name) || null;
  } catch (err) {
    console.warn('addenda pack: cluster lookup failed', err);
    return null;
  }
}
const ADDENDA_AERIAL_MIN_M = 120;
// Wide aerial, close-up aerial and site map, as in the Manitoba pack
// (2026-11-25). The wide aerial is at least ADDENDA_AERIAL_CONTEXT times the
// close-up's width, so a big parcel still gets a wider setting shot.
const ADDENDA_AERIAL_CONTEXT = 2.25;
const ADDENDA_AERIAL_PAD = 0.35;
// The close-up aerial and the site map share one frame: the subject and the
// lots adjoining it. The Parcel Pack uses the same frame per parcel.
const ADDENDA_CLOSE_PAD = 0.2;
const ADDENDA_CLOSE_MIN_M = 90;
const ADDENDA_ZONING_MIN_M = 500;
// The transit map: about 1.6 km across, the scale of Jason's example
// (2026-12-21: Sherbrook at Bannatyne, Tecumseh to Isabel), wide enough
// for the stops a tenant would walk to and the routes past them.
const ADDENDA_TRANSIT_MIN_M = 1600;
const ADDENDA_TRANSIT_LABEL = 'Transit — Routes, Stops and Frequent-Transit Walkshed';
const ADDENDA_RESULTS_MIN_M = 400;

// A subject narrower than this many pixels across on a 1950 px map reads
// as a speck: the neighbourhood map pins it instead.
const ADDENDA_MIN_SHAPE_PX = 30;

/** Whether the subject (bbox) would be under ADDENDA_MIN_SHAPE_PX across
 *  on a CAPTURE_W-wide map fitted to `bounds`. */
function addendaShapesTooSmall(box, bounds) {
  const midLat = (box[1] + box[3]) / 2;
  const sizeM = Math.max(
    haversineMeters([box[0], midLat], [box[2], midLat]),
    haversineMeters([box[0], box[1]], [box[0], box[3]]));
  return sizeM / frameWidthM(bounds, CAPTURE_W / CAPTURE_H) * CAPTURE_W < ADDENDA_MIN_SHAPE_PX;
}

/** Every result parcel with a shape (assessment, else survey). */
function addendaResultFeatures() {
  const fc = lastFullAssessFc?.features?.length ? lastFullAssessFc : lastFullSurveyFc;
  return (fc?.features || []).filter((f) => f?.geometry);
}

/**
 * The parcel the pack is about: the row last clicked (the Location Map's
 * subject too), else the search's only result. `specific` is false when
 * there are several results and none was picked — the neighbourhood and
 * aerial maps are then left out rather than framed on a scattered set.
 */
function addendaSubjectFeatures() {
  if (locationMapRowFeature?.geometry) return { feats: [locationMapRowFeature], note: 'the selected parcel', specific: true };
  const feats = addendaResultFeatures();
  if (!feats.length) return null;
  if (feats.length === 1) return { feats, note: 'the search result', specific: true };
  // A small set of results is the subject as a group. `all` is every
  // parcel; `feats` is the main cluster, largest parcel first (the
  // neighbourhood, aerial, site and zoning maps).
  if (feats.length <= ADDENDA_GROUP_MAX) {
    const main = addendaMainCluster(feats);
    const split = main.length < feats.length;
    return {
      feats: main,
      all: feats,
      note: split
        ? `${main.length === 1 ? 'the largest' : `the main ${main.length}`} of the ${feats.length} subject parcels`
        : `the ${feats.length} subject parcels`,
      specific: true,
      group: true,
      split,
    };
  }
  return { feats, note: `all ${feats.length} result parcels`, specific: false };
}

/** Does `box` ([minX, minY, maxX, maxY], degrees) fit within
 *  ADDENDA_GROUP_SPAN_M both ways? */
function addendaBoxFitsSpan(box) {
  if (!box) return false;
  const midLat = (box[1] + box[3]) / 2;
  return haversineMeters([box[0], midLat], [box[2], midLat]) <= ADDENDA_GROUP_SPAN_M
    && haversineMeters([box[0], box[1]], [box[0], box[3]]) <= ADDENDA_GROUP_SPAN_M;
}

/** A parcel's centre: the assessment centroid, else its bbox middle. */
function addendaFeatureCentre(f) {
  const p = f?.properties || {};
  const pt = [Number(p.centroid_lon), Number(p.centroid_lat)];
  if (pt.every(Number.isFinite)) return pt;
  const b = bboxOfFeatures([f]);
  return b ? [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2] : null;
}

/** Land area used to pick the largest parcel: the assessed land area, else
 *  the bbox's footprint (a rough stand-in, only for ranking). */
function addendaFeatureSize(f) {
  const sf = Number(f?.properties?.assessed_land_area);
  if (Number.isFinite(sf) && sf > 0) return sf;
  const b = bboxOfFeatures([f]);
  if (!b) return 0;
  const midLat = (b[1] + b[3]) / 2;
  return haversineMeters([b[0], midLat], [b[2], midLat]) * haversineMeters([b[0], b[1]], [b[0], b[3]]) * 10.7639;
}

/** A group subject's main cluster: the largest parcel, then the others
 *  nearest it for as long as the lot still fits ADDENDA_GROUP_SPAN_M either
 *  way. The largest comes first, so it names the neighbourhood. */
function addendaMainCluster(feats) {
  const largest = feats.reduce((a, b) => (addendaFeatureSize(b) > addendaFeatureSize(a) ? b : a));
  const c0 = addendaFeatureCentre(largest);
  const others = feats.filter((f) => f !== largest).map((f) => {
    const c = addendaFeatureCentre(f);
    return { f, d: c0 && c ? haversineMeters(c0, c) : Infinity };
  }).sort((a, b) => a.d - b.d);
  const main = [largest];
  for (const { f, d } of others) {
    if (Number.isFinite(d) && addendaBoxFitsSpan(bboxOfFeatures([...main, f]))) main.push(f);
  }
  return main;
}

/** [minX, minY, maxX, maxY] over several features; null when unusable. */
function bboxOfFeatures(feats) {
  const b = bbox({ type: 'FeatureCollection', features: feats });
  return b.every(Number.isFinite) ? b : null;
}

/** The basemap menu's active view, and a way to pick one by its key. The
 *  menu items are clicked rather than the layers flipped directly so the
 *  menu's label and its own side effects (the citywide parcels restyle)
 *  stay in step. */
function currentBasemapKey() {
  return document.querySelector('.basemap-menu-item.active')?.dataset.key || 'streets';
}
function setBasemapByKey(key) {
  const item = document.querySelector(`.basemap-menu-item[data-key="${key}"]`);
  if (item && !item.classList.contains('active')) item.click();
}
/** The sharpest imagery on offer: the newest City aerial (listed newest
 *  first in the menu), else Esri satellite. */
function addendaAerialKey() {
  return document.querySelector('.basemap-menu-item[data-key^="ortho-"]')?.dataset.key || 'satellite';
}

async function blobBytes(blob) {
  return new Uint8Array(await blob.arrayBuffer());
}

/** Frame the live map on `bounds` with `basemap`, north-up, and capture it.
 *  `size` overrides the frame size (the taller neighbourhood map);
 *  `cornerLabel` boxes a name top-left; `prepare` runs once the camera is
 *  where the capture will be. */
async function captureAddendaView(bounds, basemap, { withLegend, size = null, cornerLabel = '', cornerScale = 1, prepare = null, scaleNote = '' }) {
  setBasemapByKey(basemap);
  map.jumpTo({ bearing: 0, pitch: 0 });
  // Fit the bounds inside the part of the pane the capture crops out, not
  // the whole pane: a taller frame than the pane's own shape loses its
  // sides to the crop, and with them the context the framing asked for.
  const w = size?.width || CAPTURE_W;
  const h = size?.height || CAPTURE_H;
  const canvas = map.getCanvas();
  const cssW = canvas.clientWidth;
  const cssH = canvas.clientHeight;
  const cropW = Math.min(cssW, cssH * w / h);
  const cropH = cropW * h / w;
  const padX = Math.max(0, (cssW - cropW) / 2);
  const padY = Math.max(0, (cssH - cropH) / 2);
  map.fitBounds(bounds, { padding: { left: padX, right: padX, top: padY, bottom: padY }, animate: false });
  if (prepare) prepare();
  const capture = await generateStaticMap(size || undefined);
  if (scaleNote) capture.scaleNote = scaleNote;
  const out = composeWithAttribution(capture.frame, { withLegend, furniture: capture });
  if (cornerLabel) drawCornerLabel(out, cornerLabel, cornerScale);
  return { bytes: await blobBytes(await canvasToBlob(out)), stale: capture.staleFrame };
}

/** The zoning polygons whose extent touches the current map view. */
function zoningInView(fc) {
  const b = map.getBounds();
  const [w, s, e, n] = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()];
  return {
    type: 'FeatureCollection',
    features: (fc?.features || []).filter((f) => {
      try {
        const [minX, minY, maxX, maxY] = bbox(f);
        return minX <= e && maxX >= w && minY <= n && maxY >= s;
      } catch { return false; }
    }),
  };
}

/** A bold boxed label in the top-left corner of a composed map — the
 *  corner the credit, legend, scale bar and north arrow all leave free. */
function drawCornerLabel(canvas, text, scale = 1) {
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  // 33 px on a 1950 px map (about 8 pt printed at 6.5 in); `scale`
  // enlarges it, as on the neighbourhood map.
  const fontSize = Math.max(14, Math.round(w * 0.017 * scale));
  const pad = Math.round(w * 0.008);
  const padX = Math.round(fontSize * 0.6);
  const padY = Math.round(fontSize * 0.4);
  ctx.font = `600 ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif`;
  const boxW = Math.ceil(ctx.measureText(text).width + padX * 2);
  const boxH = fontSize + padY * 2;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
  ctx.fillRect(pad, pad, boxW, boxH);
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.35)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(pad + 0.75, pad + 0.75, boxW - 1.5, boxH - 1.5);
  ctx.fillStyle = '#1a1a1a';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText(text, pad + padX, pad + boxH / 2);
}

/** The City neighbourhood the subject's centre sits in, as
 *  { name, feature }; name '' and feature null when none does (or the
 *  boundaries could not be loaded). */
async function addendaNeighbourhood(feat) {
  try {
    const p = feat?.properties || {};
    let pt = [Number(p.centroid_lon), Number(p.centroid_lat)];
    if (!pt.every(Number.isFinite)) {
      const b = bbox(feat);
      pt = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
    }
    const fc = await fetchNeighbourhoods();
    const hit = (fc?.features || []).find((f) => f?.geometry && booleanPointInPolygon(pt, f));
    return { name: String(hit?.properties?.name || '').trim(), feature: hit || null };
  } catch (err) {
    console.warn('addenda pack: neighbourhood lookup failed', err);
    return { name: '', feature: null };
  }
}

/** Switch the result-parcel marks for one addenda map: the Locator pin, the
 *  number callouts, the side-length labels. */
async function setAddendaMarks({ pin, numbers, dims }) {
  setResultPin(map, pin ? pinPoints : null);
  setParcelNumbersVisible(map, numbers);
  if (dimensionsEnabled !== dims) await toggleDimensions();
}

/** Click the Zoning button round its off -> shading -> labels cycle until it
 *  reads `mode`. False when it never got there (the fetch failed). */
async function cycleZoningTo(mode) {
  for (let i = 0; i < 4 && zoningMode !== mode; i++) await toggleZoning();
  return zoningMode === mode;
}

/** All Assessment Parcels (the citywide grey wash) on or off. */
async function setCitywideParcels(on) {
  if (citywideParcelsEnabled !== on) await toggleCitywideParcels();
}

/** The Winnipeg Transit routes running through the current view, for the
 *  pack listing (the map itself carries no route legend: the numbers on
 *  the lines are enough, Jason 2026-12-21). */
function transitRoutesInView(routesFc) {
  const b = map.getBounds();
  return routesInBounds(routesFc, [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]);
}

async function buildAddendaPack() {
  const btn = $addendaPackBtn;
  if (!btn || btn.disabled || captureInFlight || parcelPackRunning) return;
  const subject = addendaSubjectFeatures();
  const subjectBox = subject && bboxOfFeatures(subject.feats);
  if (!subjectBox) {
    window.alert('Search for a property first — the addenda pack is built around the search result.');
    return;
  }
  await mapReady;
  const label = btn.innerHTML;
  btn.disabled = true;
  const camera = { center: map.getCenter(), zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() };
  const basemap = currentBasemapKey();
  const aerialKey = addendaAerialKey();
  // The user's own marks, zoning and parcel wash, put back in the finally.
  const userMarks = { pin: !!map._resultPinOn, numbers: !!map._parcelNumbers?.visible, dims: dimensionsEnabled };
  const zoningWas = zoningMode;
  const citywideWas = citywideParcelsEnabled;
  const withLegend = captureLegendWanted() && anyLegendVisible();
  const allFeats = addendaResultFeatures();
  // The neighbourhood and zoning maps' marks: the Locator pin on a lone
  // parcel, and on a group too when Locator: Pin is on (one pin per cluster,
  // as in the Manitoba pack); otherwise numbered shapes when the map holds
  // several and Number parcels is on (Jason, 2026-10-22: off means off in
  // the pack too) — up to ADDENDA_NUMBER_MAX. Past that the callouts bury
  // the map, so the shapes go unnumbered.
  const locatorMarks = pinFeatureCount === 1 || (pinOn && pinPoints.length)
    ? { pin: true, numbers: false, dims: false }
    : { pin: false, numbers: numberingOn && numberable && allFeats.length <= ADDENDA_NUMBER_MAX, dims: false };
  const neighbourhoodsWas = neighbourhoodsMode;
  const transitWas = transitEnabled;
  const walkshedWas = policyOverlayState.transitWalkshed.enabled;
  // A grouped subject that is the whole result set is already framed by the
  // aerial and zoning maps, so it gets no separate results map; a split one
  // does, since the close-ups leave the outlying parcels out.
  const wantResults = allFeats.length > 1 && (!subject.group || subject.split);
  const total = 2 + (subject.specific ? 6 : 0) + (wantResults ? 1 : 0);
  let n = 0;
  const step = (what) => { btn.textContent = `Addenda ${++n}/${total}: ${what}…`; };
  const files = [];
  const listing = [];
  const stale = [];
  const notes = [];
  // Files are numbered in the order they go in, so a pack that leaves the
  // subject views out still reads 1, 2 rather than 1, 5.
  const add = (base, bytes, what, wasStale = false) => {
    const name = `${files.length + 1}-${base}`;
    files.push({ name, data: bytes });
    listing.push(`${name.padEnd(28)}${what}`);
    if (wasStale) stale.push(name);
  };
  try {
    // Location map — the Winnipeg map with the SUBJECT callout and title.
    step('location map');
    // A group subject's location map points at every parcel: one arrow per
    // cluster (lib/locationMap.js clusterOnMap), as in the Manitoba pack, so
    // a spread-out set is not marked by one arrow at the empty middle.
    // `loc` is then the middle of the main cluster.
    const locPoints = subject.group
      ? subject.all.map(addendaFeatureCentre).filter(Boolean).map(([lng, lat]) => ({ lng, lat }))
      : null;
    const loc = subject.group
      ? (() => { const [lng, lat] = [(subjectBox[0] + subjectBox[2]) / 2, (subjectBox[1] + subjectBox[3]) / 2]; return { lng, lat, note: subject.note }; })()
      : resolveLocationMapSubject();
    const arrowNote = () => {
      if (!locPoints) return `arrow at ${loc.note}`;
      const cl = clusterOnMap(BASE_MAPS.winnipeg, locPoints);
      const shown = cl.reduce((acc, c) => acc + c.count, 0);
      const off = locPoints.length - shown;
      return (cl.length > 1
        ? `arrows at ${cl.length} groups of the ${shown} subject parcels`
        : `arrow at the ${shown} subject parcel${shown === 1 ? '' : 's'}`)
        + (off ? ` (${off} off this map)` : '');
    };
    const onMap = loc && (locPoints
      ? clusterOnMap(BASE_MAPS.winnipeg, locPoints).length > 0
      : locateOnMap(BASE_MAPS.winnipeg, loc.lng, loc.lat));
    if (onMap) {
      const canvas = await renderLocationMap({
        map: BASE_MAPS.winnipeg, lng: loc.lng, lat: loc.lat, points: locPoints,
        label: locationMapState.label, direction: locationMapState.direction, title: true,
      });
      if (canvas) {
        add('location-map.png', await blobBytes(await canvasToBlob(canvas)),
          `Winnipeg location map, ${arrowNote()}`);
      }
    }
    // Neighbourhood cluster map — the 23 clusters coloured by community
    // area, the subject's outlined and the rest washed out, with the same
    // SUBJECT callout and title box as the location map (Jason, 2026-11-30).
    step('neighbourhood cluster map');
    if (loc) {
      try {
        const clusterFc = await fetchNeighbourhoodClusters();
        const subject = locPoints || [{ lng: loc.lng, lat: loc.lat }];
        const names = clustersAt(clusterFc, subject);
        const base = buildClusterBaseMap(clusterFc, { highlight: names, subject });
        const canvas = base && await renderLocationMap({
          map: base, lng: loc.lng, lat: loc.lat, points: locPoints,
          label: locationMapState.label, direction: locationMapState.direction, title: true,
        });
        if (canvas) {
          add('cluster-map.png', await blobBytes(await canvasToBlob(canvas)),
            names.length ? `Neighbourhood cluster map, ${names.join(' and ')} outlined` : 'Neighbourhood cluster map (subject outside the clusters)');
        }
      } catch (err) {
        console.warn('addenda pack: cluster map failed', err);
        notes.push('The neighbourhood cluster map was left out: the cluster boundaries could not be loaded.');
      }
    }
    if (subject.specific) {
      // Pins on these maps: the ones for the framed parcels (a split
      // subject's outliers are off the frame).
      const framedPins = subject.feats.length > 1 ? clusterPinPoints(subject.feats).length : 1;
      const marked = locatorMarks.pin ? (framedPins > 1 ? `, ${framedPins} locator pins` : ', locator pin') : locatorMarks.numbers ? ', parcels numbered' : '';
      // Neighbourhood — streets, the whole parent cluster in the wide frame,
      // the neighbourhood named top-left, no parcel wash.
      step('neighbourhood');
      await setCitywideParcels(false);
      const { name: hoodName, feature: hoodFeature } = await addendaNeighbourhood(subject.feats[0]);
      // The individual neighbourhood boundaries on, framed on the whole
      // parent cluster (Jason, 2026-10-08; the entire cluster in view,
      // 2026-12-04).
      await setNeighbourhoodsMode('individual');
      const cluster = await addendaCluster(hoodFeature);
      // Light grey outside the cluster, the subject's neighbourhood dashed
      // on top (2026-12-04; was grey outside the neighbourhood).
      setCommunityMask(map, hoodFeature, cluster);
      const hoodBounds = cluster
        ? framedBounds(bbox(cluster), { padFrac: 0.04, minWidthM: ADDENDA_NEIGHBOURHOOD_MIN_M })
        : framedBounds(subjectBox, { padFrac: 0.1, minWidthM: ADDENDA_NEIGHBOURHOOD_MIN_M });
      // At a cluster's scale the subject's shapes can shrink to a speck:
      // then it gets the Locator pins instead (Jason, 2026-12-04).
      const hoodMarks = addendaShapesTooSmall(subjectBox, hoodBounds) && pinPoints.length
        ? { pin: true, numbers: false, dims: false }
        : locatorMarks;
      await setAddendaMarks(hoodMarks);
      const hoodMarked = hoodMarks === locatorMarks ? marked
        : (pinPoints.length > 1 ? `, ${pinPoints.length} locator pins` : ', locator pin');
      const hood = await captureAddendaView(hoodBounds, 'streets',
        // The neighbourhood label 1.5x the others: 50 px, about 12 pt printed.
        { withLegend, cornerLabel: hoodName, cornerScale: 1.5 });
      add('neighbourhood-map.png', hood.bytes,
        `Streets, ${subject.note}${hoodName ? ` in ${hoodName}` : ''}`
        + `${cluster ? `, framed on the ${cluster.properties.cluster} cluster` : ''}${hoodMarked}, `
        + `${CAPTURE_W} x ${CAPTURE_H} px`,
        hood.stale);
      await setAddendaMarks(locatorMarks);
      setCommunityMask(map, null);
      await setNeighbourhoodsMode(neighbourhoodsWas);
      await setCitywideParcels(citywideWas);
      // Aerials — the newest City aerial (else satellite) twice, as in the
      // Manitoba pack: a wider one for the setting, then a close-up of the
      // subject and the lots beside it. Neither carries dimensions; the site
      // map below does.
      step('aerial');
      await setAddendaMarks({ pin: false, numbers: userMarks.numbers, dims: false });
      const closeBounds = framedBounds(subjectBox, { padFrac: ADDENDA_CLOSE_PAD, minWidthM: ADDENDA_CLOSE_MIN_M });
      const wideMinM = Math.max(ADDENDA_AERIAL_MIN_M,
        (ADDENDA_AERIAL_CONTEXT * frameWidthM(closeBounds)) / (1 + ADDENDA_AERIAL_PAD));
      const aerialName = aerialKey.startsWith('ortho-') ? `City of Winnipeg aerial ${aerialKey.slice(6)}` : 'Satellite imagery';
      const aerial = await captureAddendaView(
        framedBounds(subjectBox, { padFrac: ADDENDA_AERIAL_PAD, minWidthM: wideMinM }), aerialKey,
        { withLegend, cornerLabel: 'Aerial View (Subject Highlighted)' });
      add('subject-aerial.png', aerial.bytes, `${aerialName} of ${subject.note}`, aerial.stale);
      step('close-up aerial');
      const aerialClose = await captureAddendaView(closeBounds, aerialKey,
        { withLegend, cornerLabel: 'Aerial View — Close-up (Subject Highlighted)' });
      add('subject-aerial-close.png', aerialClose.bytes,
        `${aerialName}, close-up of ${subject.note} and the adjoining lots`, aerialClose.stale);
      // Site map — streets with All Assessment Parcels on, the close-up's
      // frame, and the subject's sides labelled.
      step('site map');
      await setAddendaMarks({ pin: false, numbers: userMarks.numbers, dims: true });
      await setCitywideParcels(true);
      try {
        const site = await captureAddendaView(closeBounds, 'streets',
          { withLegend, cornerLabel: 'Site Map — Assessment Parcels',
            scaleNote: 'Not a legal survey - site dimensions are approximate' });
        add('site-parcel-map.png', site.bytes,
          `Streets and assessment parcels around ${subject.note}, with dimensions`, site.stale);
      } finally {
        await setCitywideParcels(citywideWas);
      }
      // Zoning — streets with the shaded zoning districts and their legend
      // whatever the Capture Map panel says, cut to the categories in the
      // frame (the full 13 rows covered a third of the image).
      step('zoning');
      if (await cycleZoningTo('shading')) {
        await setAddendaMarks(locatorMarks);
        const cityZoning = await fetchCityZoning();
        // The subject's outline in red, so a split-zoned lot's extent reads
        // against the district colours (as in the Manitoba pack).
        setSubjectPerimeter(map, subject.feats);
        try {
          const zoning = await captureAddendaView(
            framedBounds(subjectBox, { padFrac: 0.2, minWidthM: ADDENDA_ZONING_MIN_M }), 'streets',
            { withLegend: true, cornerLabel: ADDENDA_ZONING_LABEL,
              prepare: () => buildZoningLegend(zoningCodesByCategory(zoningInView(cityZoning)),
                { onlyListed: true, highlight: subjectZoneCodes(subject.feats) }) });
          add('zoning-map.png', zoning.bytes, `Zoning around ${subject.note}${marked}`, zoning.stale);
        } finally {
          setSubjectPerimeter(map, null);
          buildZoningLegend(zoningCodesByCategory(cityZoning));
        }
      } else {
        notes.push('The zoning map was left out: the City zoning layer could not be loaded.');
      }
      await cycleZoningTo(zoningWas);
      // Transit — streets with Winnipeg Transit's routes (numbered along the
      // lines) and stops, and the Schedule AC Map 2 frequent-transit
      // walkshed, about 1.6 km across (Jason, 2026-12-21, "option 3"; no
      // route legend, the numbers on the lines are enough). Zoning and the
      // parcel wash off, so the route colours read.
      step('transit');
      if (!transitEnabled) await toggleTransit();
      if (transitEnabled) {
        if (!policyOverlayState.transitWalkshed.enabled) await togglePolicyOverlay('transitWalkshed');
        const walkshedOn = policyOverlayState.transitWalkshed.enabled;
        await cycleZoningTo('off');
        await setCitywideParcels(false);
        const transitBounds = framedBounds(subjectBox, { padFrac: 0.2, minWidthM: ADDENDA_TRANSIT_MIN_M });
        const transitMarks = addendaShapesTooSmall(subjectBox, transitBounds) && pinPoints.length
          ? { pin: true, numbers: false, dims: false }
          : locatorMarks;
        await setAddendaMarks(transitMarks);
        const routesFc = await fetchTransitRoutes();
        let routes = [];
        // The walkshed legend stays: it says what the shading is.
        const transit = await captureAddendaView(transitBounds, 'streets',
          { withLegend: true, cornerLabel: ADDENDA_TRANSIT_LABEL,
            prepare: () => { routes = transitRoutesInView(routesFc); } });
        add('transit-map.png', transit.bytes,
          `Transit around ${subject.note}: ${routes.length ? `routes ${routes.map((r) => r.short).join(', ')}` : 'no routes in the frame'}, `
          + `stops${walkshedOn ? ', frequent-transit walkshed' : ''}`,
          transit.stale);
        if (!walkshedOn) notes.push('The transit map has no walkshed shading: the Schedule AC Map 2 layer could not be loaded.');
        if (!routes.length) notes.push(`No Winnipeg Transit route runs within the transit map's frame (about ${(ADDENDA_TRANSIT_MIN_M / 1000).toFixed(1)} km across).`);
        await setCitywideParcels(citywideWas);
        await cycleZoningTo(zoningWas);
      } else {
        notes.push('The transit map was left out: the Winnipeg Transit routes could not be loaded.');
      }
    }
    // 45° air photos captured for this subject (the Eagleview window). Held
    // photos taken for another property stay out, and the README says so.
    if (subject.specific) {
      const mine = heldForSubject(heldObliques, obliqueSubjectCentre(subject), haversineMeters);
      mine.forEach((h, i) => add(obliqueFileBase(i, mine.length), h.bytes, obliqueListingNote(h)));
      if (mine.length) notes.push(...OBLIQUE_CREDIT);
      const others = heldObliques.length - mine.length;
      if (others) {
        notes.push(`${others} held 45-degree air photo${others === 1 ? ' was' : 's were'} left out: taken for a different property.`);
      }
    }
    // Results — every result parcel, when there is more than one, marked
    // the way the user has them.
    if (wantResults) {
      step('results');
      await setAddendaMarks(userMarks);
      const results = await captureAddendaView(
        framedBounds(bboxOfFeatures(allFeats), { padFrac: 0.08, minWidthM: ADDENDA_RESULTS_MIN_M }), 'streets', { withLegend });
      add('results-map.png', results.bytes,
        `All ${allFeats.length} result parcels${numberingOn ? ', numbered as in the grid' : ''}`, results.stale);
    }
  } finally {
    // Put the user's map back exactly as it was, whatever happened above.
    if (zoningMode !== zoningWas) await cycleZoningTo(zoningWas).catch(() => {});
    if (policyOverlayState.transitWalkshed.enabled !== walkshedWas) await togglePolicyOverlay('transitWalkshed').catch(() => {});
    if (transitEnabled !== transitWas) await toggleTransit().catch(() => {});
    setCommunityMask(map, null);
    setSubjectPerimeter(map, null);
    if (neighbourhoodsMode !== neighbourhoodsWas) await setNeighbourhoodsMode(neighbourhoodsWas).catch(() => {});
    await setCitywideParcels(citywideWas).catch(() => {});
    await setAddendaMarks(userMarks).catch(() => {});
    setBasemapByKey(basemap);
    map.jumpTo(camera);
    btn.disabled = false;
    btn.innerHTML = label;
  }
  const attribEl = $mapEl.querySelector('.maplibregl-ctrl-attrib-inner') || $mapEl.querySelector('.maplibregl-ctrl-attrib');
  const credit = attribEl ? attribEl.innerText.replace(/\s+/g, ' ').trim() : '';
  const stamp = localDateStamp();
  const readme = [
    `Winnipeg Parcel Search — addenda pack, ${stamp}`,
    '',
    ...listing,
    '',
    `The maps after the location map are ${CAPTURE_W} x ${CAPTURE_H} px (6.5 x 3.5 in at 300 dpi), with a scale bar`,
    '(measured at the map centre) and a north arrow.',
    ...notes,
    ...(subject.split
      ? [`The ${subject.all.length} subject parcels are spread out: the neighbourhood, aerial, site and zoning maps show`,
        `${subject.note} (within ${ADDENDA_GROUP_SPAN_M} m of the largest), and the results map shows all of them.`] : []),
    ...(!subject.specific
      ? ['No single subject was picked, so the neighbourhood, aerial and zoning maps were left out.',
        'Click a parcel row in the grid and build the pack again to include them.'] : []),
    ...(wantResults && !numberingOn
      ? ['Tip: turn on "Number parcels" before building the pack to number the results map.'] : []),
    ...(stale.length ? ['', `Still loading when captured (rebuild if a layer looks incomplete): ${stale.join(', ')}`] : []),
    ...(credit ? ['', `Map data: ${credit}`] : []),
    '',
  ].join('\r\n');
  files.push({ name: 'README.txt', data: new TextEncoder().encode(readme) });
  openPackReview({
    title: 'Addenda Pack',
    files,
    zipName: `${packFileStem(subject.specific ? (subject.all || subject.feats) : [])}addenda-${stamp}.zip`,
    stale,
  });
}

/** The subject's zone codes (area-dominant and second zone), for the
 *  zoning map's legend highlight — Manitoba's subject rows. */
function subjectZoneCodes(feats) {
  const out = new Set();
  for (const f of feats || []) {
    for (const k of ['zoning_top1', 'zoning_top2']) {
      const c = f?.properties?.[k] != null ? String(f.properties[k]).trim() : '';
      if (c) out.add(c);
    }
  }
  return out;
}

// ---------- Parcel Pack ----------
//
// Ported from the Manitoba app (2026-11-25). Three close-up maps of EACH
// result parcel, for multi-parcel jobs: a site map (streets and All
// Assessment Parcels, that parcel highlighted), the same map with its
// dimensions, and an aerial (the newest City aerial, else satellite). The
// Addenda Pack maps the subject as a whole; this is its per-parcel partner.
//
// A sliver beside a large lot is not worth three maps of its own, so with
// more than one subject a dialog first lists them, each with a "Map with"
// choice. Small parcels beside a much larger one start out merged into it
// (lib/parcelPackGroups.js); any choice can be changed, and choices are
// remembered for the session.
//
// Built like the Addenda Pack: the live map is driven and put back after.

const PARCEL_PACK_LABEL = '🧩 Parcel Pack (ZIP)';
// Most subjects one pack will map. Each is three captures (about 5 s) and
// some 3 MB of PNG, all held in memory until the ZIP is built.
const PARCEL_PACK_MAX = 40;
const PARCEL_PACK_TITLE_ON = 'Close-up maps of EACH parcel, for multi-parcel jobs. Three maps per parcel: '
  + 'a site map (streets and assessment parcels, that parcel highlighted), the same map with its dimensions, '
  + 'and an aerial (newest City aerial). 1950 × 1050 PNG with credit, scale bar and north arrow, framed on the parcel and '
  + 'the lots next to it. A list opens first, where a small parcel can be put on another parcel\'s maps. '
  + 'Use it with the Addenda Pack, which maps the subject as a whole (location, neighbourhood, zoning, '
  + 'aerials) but has no close-up of each parcel.';
const PARCEL_PACK_TITLE_OFF = 'Multi-parcel searches only: needs two or more parcels in the results. '
  + 'For a single parcel, the Addenda Pack\'s close-up aerial and site map already cover these maps.';
// How many other parcels each "Map with" list offers, nearest first.
const PARCEL_PACK_NEAREST = 12;
/** The dialog's choices this session: frame id -> target frame id, or ''
 *  for "own maps". A frame absent from here takes the suggestion. */
const parcelPackChoices = new Map();

/** The pack's subjects before any merging: one per distinct footprint among
 *  the ticked, shown rows (condo units share one), each with a polygon. */
function parcelPackFrames() {
  const byGeom = new Map();
  for (const r of currentRows || []) {
    if (!rowIsSelected(r)) continue;
    const f = r.assess?.geometry ? r.assess : null;
    if (!f || !/Polygon$/.test(f.geometry.type || '')) continue;
    const key = JSON.stringify(f.geometry.coordinates);
    if (!byGeom.has(key)) byGeom.set(key, []);
    const members = byGeom.get(key);
    const roll = String(f.properties?.roll_number ?? '');
    if (!members.some((m) => String(m.properties?.roll_number ?? '') === roll)) members.push(f);
  }
  return [...byGeom.values()].map((members) => {
    const rolls = members.map((f) => String(f.properties?.roll_number ?? '').trim() || '?');
    const sf = members.reduce((acc, f) => {
      const v = Number(f.properties?.assessed_land_area);
      return Number.isFinite(v) && v > 0 ? acc + v : acc;
    }, 0);
    return {
      id: rolls.slice().sort().join('_'),
      members,
      label: rolls.length > 3 ? `${rolls.slice(0, 3).join(', ')} +${rolls.length - 3}` : rolls.join(', '),
      address: String(members[0]?.properties?.full_address || '').trim(),
      // Condo units repeat the whole lot's land area; count it once.
      acres: sf > 0 ? (members.length > 1 ? Number(members[0].properties?.assessed_land_area) || sf : sf) / 43560 : null,
      box: bboxOfFeatures(members),
    };
  });
}

// ---------- Aerial Pack ----------
//
// Ported from the Manitoba app (2026-12-02): one close-up aerial per result,
// for a comparables addendum. A property search gets one image per parcel;
// a sales search gets one per SALE, every parcel of the sale on the same
// image. Built by the Parcel Pack's own machinery (runParcelPack with
// aerialOnly), so framing, credit, scale bar and the review pop-up match.
const AERIAL_PACK_LABEL = '🛰️ Aerial Pack (ZIP)';
// One capture each, but an aerial PNG runs to several MB and all are held
// in memory until the ZIP is built.
const AERIAL_PACK_MAX = 60;
const AERIAL_PACK_TITLE_ON = 'One close-up aerial per result: per parcel for a property search, per sale '
  + '(all its parcels on one image) for a sales search. Newest City aerial, else satellite; 1950 × 1050 PNG with '
  + 'credit, scale bar and north arrow, the parcel highlighted. Unticked rows are left out.';
const AERIAL_PACK_TITLE_OFF = 'Needs at least one result with a parcel outline. Search for properties or load sales first.';

/** The Aerial Pack's subjects: arrays of assessment features, one per image. */
function aerialPackSets() {
  if (!document.body.classList.contains('sales-mode')) return parcelPackFrames().map((f) => f.members);
  const bySale = new Map();
  for (const r of currentRows || []) {
    if (!rowIsSelected(r)) continue;
    const f = r.assess?.geometry ? r.assess : null;
    if (!f || !/Polygon$/.test(f.geometry.type || '')) continue;
    const key = String(f.properties?._saleInstrument ?? f.properties?.roll_number ?? '');
    if (!bySale.has(key)) bySale.set(key, []);
    const members = bySale.get(key);
    const roll = String(f.properties?.roll_number ?? '');
    if (!members.some((m) => String(m.properties?.roll_number ?? '') === roll)) members.push(f);
  }
  return [...bySale.values()];
}

function updateAerialPackButton() {
  const btn = document.getElementById('aerial-pack-btn');
  if (!btn || parcelPackRunning) return;
  const off = aerialPackSets().length < 1;
  btn.disabled = off;
  btn.classList.toggle('is-empty', off);
  btn.title = off ? AERIAL_PACK_TITLE_OFF : AERIAL_PACK_TITLE_ON;
}

function handleAerialPack() {
  if (parcelPackRunning) { parcelPackAbort = true; return; } // second click cancels
  if (captureInFlight || $addendaPackBtn?.disabled) return;
  const sets = aerialPackSets();
  if (!sets.length) return;
  if (sets.length > AERIAL_PACK_MAX) {
    window.alert(`The aerial pack builds up to ${AERIAL_PACK_MAX} images at a time and there are ${sets.length} in the results. `
      + 'Narrow the search, or untick rows in the grid, and try again.');
    return;
  }
  runParcelPack(sets, { aerialOnly: true }).catch(parcelPackFailed);
}

function updateParcelPackButton() {
  updateAerialPackButton();
  const btn = document.getElementById('parcel-pack-btn');
  if (!btn || parcelPackRunning) return;
  const off = parcelPackFrames().length < 2;
  btn.disabled = off;
  btn.classList.toggle('is-empty', off);
  btn.title = off ? PARCEL_PACK_TITLE_OFF : PARCEL_PACK_TITLE_ON;
}

function wireParcelPack() {
  const btn = document.getElementById('parcel-pack-btn');
  const modal = document.getElementById('parcel-pack-modal');
  if (btn) btn.addEventListener('click', handleParcelPack);
  document.getElementById('aerial-pack-btn')?.addEventListener('click', handleAerialPack);
  if (modal) {
    for (const el of modal.querySelectorAll('[data-close]')) el.addEventListener('click', () => modal.close());
    modal.addEventListener('click', (e) => { if (e.target === modal) modal.close(); });
  }
}

function handleParcelPack() {
  if (parcelPackRunning) { parcelPackAbort = true; return; } // second click cancels
  if (captureInFlight || $addendaPackBtn?.disabled) return;
  const frames = parcelPackFrames();
  if (!frames.length) {
    window.alert('Search for properties or import a parcel list first — the parcel pack maps each result parcel.');
    return;
  }
  if (frames.length > PARCEL_PACK_MAX) {
    window.alert(`The parcel pack maps up to ${PARCEL_PACK_MAX} parcels at a time (three maps each) and there are ${frames.length} in the results. `
      + 'Narrow the search, or untick rows in the grid, and try again.');
    return;
  }
  const modal = document.getElementById('parcel-pack-modal');
  if (frames.length === 1 || !modal) {
    runParcelPack(frames.map((f) => f.members)).catch(parcelPackFailed);
    return;
  }
  openParcelPackDialog(frames);
}

function parcelPackFailed(err) {
  console.error('parcel pack failed', err);
  window.alert(`Parcel pack failed: ${err?.message || err}`);
}

/** The effective choice for each frame: the user's, else the suggestion. */
function parcelPackMerges(frames, suggested) {
  const ids = new Set(frames.map((f) => f.id));
  const out = new Map();
  for (const f of frames) {
    const pick = parcelPackChoices.has(f.id) ? parcelPackChoices.get(f.id) : suggested.get(f.id);
    if (pick && ids.has(pick)) out.set(f.id, pick);
  }
  return out;
}

function openParcelPackDialog(frames) {
  const modal = document.getElementById('parcel-pack-modal');
  const rows = document.getElementById('parcel-pack-rows');
  const sum = document.getElementById('parcel-pack-summary');
  const build = document.getElementById('parcel-pack-build');
  const suggested = suggestMerges(frames);
  const fmtArea = (ac) => (Number.isFinite(ac)
    ? `${formatSqFt(ac * 43560)} sf (${ac < 10 ? ac.toFixed(2) : ac.toFixed(1)} ac)` : '');
  const summarise = () => {
    const sets = applyMerges(frames, parcelPackMerges(frames, suggested)).length;
    sum.textContent = `${frames.length} parcels → ${sets} set${sets === 1 ? '' : 's'} of maps, ${sets * 3} images.`;
  };
  rows.replaceChildren();
  const merges = parcelPackMerges(frames, suggested);
  for (const f of frames) {
    const tr = document.createElement('tr');
    const cell = (text, cls) => { const td = document.createElement('td'); td.textContent = text; if (cls) td.className = cls; tr.appendChild(td); return td; };
    cell(f.label);
    cell(f.address);
    cell(fmtArea(f.acres), 'num');
    const sel = document.createElement('select');
    sel.setAttribute('aria-label', `Map roll ${f.label} with`);
    sel.add(new Option('Its own maps', ''));
    const picked = merges.get(f.id) || '';
    const nearest = frames.filter((o) => o !== f)
      .map((o) => ({ o, gap: boxGapMeters(f.box, o.box) }))
      .sort((a, b) => a.gap - b.gap)
      .filter(({ o }, i) => i < PARCEL_PACK_NEAREST || o.id === picked);
    for (const { o: other } of nearest) {
      sel.add(new Option(`With ${other.label}${other.address ? ` (${other.address})` : ''}`, other.id));
    }
    sel.value = picked;
    const note = document.createElement('span');
    note.className = 'parcel-pack-suggested';
    const showNote = () => { note.textContent = sel.value && sel.value === suggested.get(f.id) ? 'suggested: small, beside it' : ''; };
    showNote();
    sel.addEventListener('change', () => {
      parcelPackChoices.set(f.id, sel.value);
      showNote();
      summarise();
    });
    const td = cell('');
    td.append(sel, note);
    rows.appendChild(tr);
  }
  summarise();
  build.onclick = () => {
    modal.close();
    runParcelPack(applyMerges(frames, parcelPackMerges(frames, suggested))).catch(parcelPackFailed);
  };
  if (!modal.open) modal.showModal();
  build.focus();
}

/** The legal lots under `members`: the survey parcels of the current result
 *  that overlap them, so the dimensions describe that parcel only. */
function surveyLotsFor(members) {
  const out = [];
  const boxes = members.map((m) => { try { return bbox(m); } catch { return null; } });
  for (const s of lastFullSurveyFc?.features || []) {
    if (!s?.geometry) continue;
    let sb;
    try { sb = bbox(s); } catch { continue; }
    const hit = members.some((m, j) => {
      const b = boxes[j];
      if (!b || b[0] > sb[2] || b[2] < sb[0] || b[1] > sb[3] || b[3] < sb[1]) return false;
      try { return parcelsOverlap(s, m); } catch { return false; }
    });
    if (hit) out.push(s);
  }
  return { type: 'FeatureCollection', features: out };
}

/** Capture the three maps for each member list and download the ZIP. */
async function runParcelPack(sets, { aerialOnly = false } = {}) {
  const btn = document.getElementById(aerialOnly ? 'aerial-pack-btn' : 'parcel-pack-btn');
  if (!btn || parcelPackRunning || captureInFlight || !sets.length) return;
  const packName = aerialOnly ? 'Aerial Pack' : 'Parcel Pack';
  parcelPackRunning = true;
  parcelPackAbort = false;
  btn.textContent = `${packName}: starting…`;
  if ($addendaPackBtn) $addendaPackBtn.disabled = true;
  await mapReady;
  const camera = { center: map.getCenter(), zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() };
  const basemap = currentBasemapKey();
  const aerialKey = addendaAerialKey();
  const userMarks = { pin: !!map._resultPinOn, numbers: !!map._parcelNumbers?.visible, dims: dimensionsEnabled };
  const citywideWas = citywideParcelsEnabled;
  const zoningWas = zoningMode;
  const withLegend = captureLegendWanted() && anyLegendVisible();
  const total = sets.length * (aerialOnly ? 1 : 3);
  let n = 0;
  const step = () => {
    if (parcelPackAbort) throw new DOMException('Parcel pack cancelled', 'AbortError');
    btn.textContent = `${packName} ${++n}/${total}… (click to cancel)`;
  };
  // One subject on the map at a time: its parcels are the only highlight
  // and the only ones dimensioned.
  const setSubject = (s) => {
    showResults(map, s.lots, { type: 'FeatureCollection', features: s.members }, { fit: false });
    setDimensions(map, buildDimensionLabels(s.lots, dimensionGroupOf(s.lots, { type: 'FeatureCollection', features: s.members })));
  };
  const used = new Set();
  const subjects = sets.map((members) => ({
    members,
    lots: surveyLotsFor(members),
    base: uniqueName(packBaseName(members), used),
    bounds: framedBounds(bboxOfFeatures(members), { padFrac: ADDENDA_CLOSE_PAD, minWidthM: ADDENDA_CLOSE_MIN_M }),
    files: [],
  }));
  const stale = [];
  const keep = (s, suffix, shot) => {
    const name = `${s.base}-${suffix}.png`;
    s.files.push({ name, data: shot.bytes });
    if (shot.stale) stale.push(name);
  };
  let cancelled = false;
  try {
    // Streets first for every subject, then the aerial for every subject:
    // two basemap changes for the whole pack instead of two per parcel.
    await setAddendaMarks({ pin: false, numbers: false, dims: false });
    if (zoningMode !== 'off') await cycleZoningTo('off');
    if (!aerialOnly) {
      await setCitywideParcels(true);
      for (const s of subjects) {
        step();
        setSubject(s);
        setDimensionsVisible(map, false);
        keep(s, 'site-map', await captureAddendaView(s.bounds, 'streets',
          { withLegend, cornerLabel: 'Site Map — Assessment Parcels' }));
        step();
        setDimensionsVisible(map, true);
        keep(s, 'site-map-dimensions', await captureAddendaView(s.bounds, 'streets',
          { withLegend, cornerLabel: 'Site Map — Assessment Parcels',
            scaleNote: 'Not a legal survey - site dimensions are approximate' }));
      }
      setDimensionsVisible(map, false);
      await setCitywideParcels(citywideWas);
    }
    for (const s of subjects) {
      step();
      setSubject(s);
      keep(s, aerialOnly ? 'aerial' : 'aerial-close', await captureAddendaView(s.bounds, aerialKey,
        { withLegend, cornerLabel: 'Aerial View — Close-up (Subject Highlighted)' }));
    }
  } catch (err) {
    if (err?.name !== 'AbortError') throw err;
    cancelled = true;
  } finally {
    // Put the user's map back exactly as it was, whatever happened above.
    await setCitywideParcels(citywideWas).catch(() => {});
    if (zoningMode !== zoningWas) await cycleZoningTo(zoningWas).catch(() => {});
    setDimensionsVisible(map, false);
    setParcels(lastFullSurveyFc, lastFullAssessFc, { fit: false });
    await setAddendaMarks(userMarks).catch(() => {});
    if (dimensionsEnabled) { setDimensionsVisible(map, true); refreshDimensions(); }
    setBasemapByKey(basemap);
    map.jumpTo(camera);
    parcelPackRunning = false;
    parcelPackAbort = false;
    if ($addendaPackBtn) $addendaPackBtn.disabled = false;
    btn.innerHTML = aerialOnly ? AERIAL_PACK_LABEL : PARCEL_PACK_LABEL;
    updateParcelPackButton();
  }
  if (cancelled) { setCount(`${packName} cancelled.`); return; }
  const attribEl = $mapEl.querySelector('.maplibregl-ctrl-attrib-inner') || $mapEl.querySelector('.maplibregl-ctrl-attrib');
  const credit = attribEl ? attribEl.innerText.replace(/\s+/g, ' ').trim() : '';
  const stamp = localDateStamp();
  const aerialName = aerialKey.startsWith('ortho-') ? `City of Winnipeg aerial ${aerialKey.slice(6)}` : 'Satellite imagery';
  const describe = (s) => {
    const rolls = [...new Set(s.members.map((f) => String(f.properties?.roll_number ?? '').trim() || '?'))];
    const addr = [...new Set(s.members.map((f) => String(f.properties?.full_address || '').trim()).filter(Boolean))];
    return `${`${s.base}-*.png`.padEnd(30)}Roll${rolls.length > 1 ? 's' : ''} ${rolls.join(', ')}`
      + `${addr.length ? `, ${addr.slice(0, 3).join('; ')}` : ''}`
      + `${rolls.length > 1 ? ` (${rolls.length} parcels on one set of maps)` : ''}`;
  };
  const readme = aerialOnly ? [
    `Winnipeg Parcel Search — aerial pack, ${stamp}`,
    '',
    `${subjects.length} aerial${subjects.length === 1 ? '' : 's'}, one per ${document.body.classList.contains('sales-mode') ? 'sale (every parcel of the sale on one image)' : 'parcel'}:`,
    `  -aerial.png   ${aerialName}, close-up, the parcel${document.body.classList.contains('sales-mode') ? 's' : ''} highlighted`,
    '',
    ...subjects.map(describe).map((l) => l.replace('-*.png', '-aerial.png')),
    '',
    `Every image is ${CAPTURE_W} x ${CAPTURE_H} px (6.5 x 3.5 in at 300 dpi) with a scale bar (measured at the map centre)`,
    'and a north arrow.',
    ...(stale.length ? ['', `Still loading when captured (rebuild if the imagery looks incomplete): ${stale.join(', ')}`] : []),
    ...(credit ? ['', `Map data: ${credit}`] : []),
    '',
  ].join('\r\n') : [
    `Winnipeg Parcel Search — parcel pack, ${stamp}`,
    '',
    `${subjects.length} set${subjects.length === 1 ? '' : 's'} of three maps, each framed on its parcel and the lots adjoining it:`,
    '  -site-map.png             Streets and assessment parcels, the parcel highlighted',
    '  -site-map-dimensions.png  The same map with the parcel\'s side lengths (approximate; not a legal survey)',
    `  -aerial-close.png         ${aerialName}, close-up, the parcel highlighted`,
    '',
    ...subjects.map(describe),
    '',
    `Every map is ${CAPTURE_W} x ${CAPTURE_H} px (6.5 x 3.5 in at 300 dpi) with a scale bar (measured at the map centre)`,
    'and a north arrow.',
    ...(stale.length ? ['', `Still loading when captured (rebuild if a layer looks incomplete): ${stale.join(', ')}`] : []),
    ...(credit ? ['', `Map data: ${credit}`] : []),
    '',
  ].join('\r\n');
  const files = subjects.flatMap((s) => s.files);
  files.push({ name: 'README.txt', data: new TextEncoder().encode(readme) });
  const zipName = `${packFileStem(sets.flat())}${aerialOnly ? 'aerial' : 'parcel'}-pack-${stamp}.zip`;
  openPackReview({ title: packName, files, zipName, stale });
  setCount(aerialOnly
    ? `Built ${total} aerial${total === 1 ? '' : 's'}: review them in the pop-up, then download.`
    : `Built ${total} parcel pack maps (${subjects.length} parcel set${subjects.length === 1 ? '' : 's'}): review them in the pop-up, then download.`);
}

// ---------- Pack review ----------
//
// Both packs open here instead of saving the ZIP straight away (Jason,
// 2026-11-25): a thumbnail of every map, so a blank or half-loaded one is
// caught before it reaches a report, with Download all (ZIP) as the main
// action and a Download on each map for when only one is wanted. Clicking a
// thumbnail shows it full size. The ZIP is built only when asked for; the
// object URLs are released when the window closes.

function openPackReview({ title, files, zipName, stale = [] }) {
  const modal = document.getElementById('pack-review-modal');
  if (!modal) {
    packFilesAs(files, packFormat()).then((out) => downloadLocationBlob(buildStoreZip(out), zipName));
    return;
  }
  const grid = document.getElementById('pack-review-grid');
  const sum = document.getElementById('pack-review-summary');
  const zoom = document.getElementById('pack-review-zoom');
  const zoomImg = document.getElementById('pack-review-zoom-img');
  const zoomCap = document.getElementById('pack-review-zoom-cap');
  const allBtn = document.getElementById('pack-review-all');
  document.getElementById('pack-review-title').firstChild.textContent = `${title} `;
  document.getElementById('pack-review-zip').textContent = zipName;
  const staleSet = new Set(stale);
  const images = files.filter((f) => /\.png$/i.test(f.name));
  const urls = [];
  grid.replaceChildren();
  for (const f of images) {
    const url = URL.createObjectURL(new Blob([f.data], { type: 'image/png' }));
    urls.push(url);
    const card = document.createElement('figure');
    card.className = 'pack-review-card';
    if (staleSet.has(f.name)) card.classList.add('is-stale');
    const thumb = document.createElement('button');
    thumb.type = 'button';
    thumb.className = 'pack-review-thumb';
    thumb.title = 'Show full size';
    const img = document.createElement('img');
    img.src = url;
    img.alt = f.name;
    img.loading = 'lazy';
    thumb.appendChild(img);
    thumb.addEventListener('click', () => {
      zoomImg.src = url;
      zoomCap.textContent = f.name;
      zoom.hidden = false;
    });
    const cap = document.createElement('figcaption');
    const name = document.createElement('span');
    name.className = 'pack-review-name';
    name.textContent = f.name;
    cap.appendChild(name);
    if (staleSet.has(f.name)) {
      const warn = document.createElement('span');
      warn.className = 'pack-review-warn';
      warn.textContent = 'may be incomplete';
      warn.title = 'A layer was still loading when this map was captured. Check it, and rebuild the pack if it looks wrong.';
      cap.appendChild(warn);
    }
    const dl = document.createElement('button');
    dl.type = 'button';
    dl.className = 'sales-modal-btn pack-review-dl';
    dl.textContent = 'Download';
    dl.addEventListener('click', () => packBusy(dl, async () => {
      if (packFormat() === 'jpg') {
        downloadLocationBlob(new Blob([await pngBytesToJpeg(f.data)], { type: 'image/jpeg' }), jpgName(f.name));
      } else {
        downloadLocationBlob(new Blob([f.data], { type: 'image/png' }), f.name);
      }
    }));
    cap.appendChild(dl);
    card.append(thumb, cap);
    grid.appendChild(card);
  }
  const mb = files.reduce((n, f) => n + (f.data?.length || 0), 0) / 1048576;
  sum.textContent = `${images.length} map${images.length === 1 ? '' : 's'}, ${mb.toFixed(1)} MB as PNG`
    + (stale.length ? ` · ${stale.length} may be incomplete` : '');
  allBtn.onclick = () => packBusy(allBtn, async () => {
    downloadLocationBlob(buildStoreZip(await packFilesAs(files, packFormat())), zipName);
  });
  zoom.hidden = true;
  zoom.onclick = () => { zoom.hidden = true; };
  const release = () => {
    for (const u of urls) URL.revokeObjectURL(u);
    grid.replaceChildren();
    zoomImg.removeAttribute('src');
    modal.removeEventListener('close', release);
  };
  modal.addEventListener('close', release);
  if (!modal.open) modal.showModal();
  allBtn.focus();
}

// JPG (each map under 1 MB) or PNG for the pack downloads; remembered.
const PACK_FORMAT_KEY = 'wpg.packImageFormat';
function packFormat() {
  const sel = document.getElementById('pack-review-format');
  return sel?.value === 'png' ? 'png' : 'jpg';
}

/** Run a download that may take a few seconds (JPEG encoding), the button
 *  disabled and saying so meanwhile. */
async function packBusy(btn, fn) {
  if (btn.disabled) return;
  const text = btn.textContent;
  btn.disabled = true;
  if (packFormat() === 'jpg') btn.textContent = 'Converting…';
  try {
    await fn();
  } catch (err) {
    console.error('pack download failed', err);
    alert(`Could not save: ${err?.message || err}`);
  } finally {
    btn.disabled = false;
    btn.textContent = text;
  }
}

function wirePackReview() {
  const modal = document.getElementById('pack-review-modal');
  if (!modal) return;
  const fmt = document.getElementById('pack-review-format');
  if (fmt) {
    try { if (localStorage.getItem(PACK_FORMAT_KEY) === 'png') fmt.value = 'png'; } catch { /* private mode */ }
    fmt.addEventListener('change', () => {
      try { localStorage.setItem(PACK_FORMAT_KEY, fmt.value); } catch { /* private mode */ }
    });
  }
  for (const el of modal.querySelectorAll('[data-close]')) el.addEventListener('click', () => modal.close());
  // Escape closes the full-size view first, then the window.
  modal.addEventListener('cancel', (e) => {
    const zoom = document.getElementById('pack-review-zoom');
    if (zoom && !zoom.hidden) { e.preventDefault(); zoom.hidden = true; }
  });
}

/**
 * Capture the current map view as an exact CAPTURE_W x CAPTURE_H frame.
 *
 * The map is redrawn at whatever pixel ratio makes its 1950:1050 window
 * CAPTURE_W device pixels wide, so the image has a fixed size however small
 * the map is on screen — labels and line widths scale with it, so the image
 * looks like the screen, just sharper. The ratio is put back in `finally`.
 * The on-screen map is already 1950:1050; the centre crop only bites when
 * the map is expanded (or on a phone), where the pane has another shape.
 *
 * The map was created with preserveDrawingBuffer:true, which keeps the
 * framebuffer readable after the frame so drawImage() reads real pixels.
 *
 * Resolves { frame, staleFrame }; the panel / Alt+C path composes the credit
 * and legend on top. Rejects when a capture is already running.
 *
 * `width` / `height` override the frame size for an Addenda Pack map of
 * another shape (the taller neighbourhood map); the crop takes that shape.
 */
async function generateStaticMap({ width = CAPTURE_W, height = CAPTURE_H } = {}) {
  await mapReady;
  if (captureInFlight) throw new Error('A map capture is already running.');
  const btn = $staticMapBtn;
  const wasDisabled = btn ? btn.disabled : false;
  const originalLabel = btn?.innerHTML;
  captureInFlight = true;
  if (btn) { btn.disabled = true; btn.textContent = 'Capturing…'; }
  const canvas = map.getCanvas();
  const prevRatio = map.getPixelRatio();
  try {
    const cssW = canvas.clientWidth;
    const cssH = canvas.clientHeight;
    const cropCssW = Math.min(cssW, cssH * width / height);
    // Never drop below the screen's own ratio: on a high-DPI screen the
    // map may already have more pixels than the export needs, and the
    // downscale below then only sharpens it.
    map.setPixelRatio(Math.max(prevRatio, width / cropCssW));
    map.triggerRepaint();
    // BOUNDED. 'idle' only fires once every source has finished loading,
    // so one overlay tile that never resolves means it never fires at all;
    // the old bare `new Promise` + map.on('idle') wait hung the button on
    // "Capturing…" with captureInFlight stuck true. A timeout is NOT fatal:
    // preserveDrawingBuffer keeps the last rendered frame readable, and
    // capturing it beats refusing to; the panel says a layer may be partial.
    let staleFrame = false;
    try {
      await waitForMapIdle(map, STATIC_MAP_IDLE_TIMEOUT_MS);
    } catch (err) {
      if (!(err instanceof MapRenderTimeoutError)) throw err;
      staleFrame = true;
      console.warn('static map: map never went idle, capturing current frame', err);
    }
    const sw = canvas.width;
    const sh = canvas.height;
    const cropW = Math.min(sw, sh * width / height);
    const cropH = cropW * height / width;
    const frame = document.createElement('canvas');
    frame.width = width;
    frame.height = height;
    const fctx = frame.getContext('2d');
    fctx.imageSmoothingQuality = 'high';
    fctx.drawImage(canvas, (sw - cropW) / 2, (sh - cropH) / 2, cropW, cropH, 0, 0, width, height);
    // Ground resolution of the frame, for the scale bar: the true distance
    // between two CSS points either side of the map centre, scaled to frame
    // pixels. Measured, not derived from the zoom, so it holds whatever the
    // projection or tile size. A pitched (tilted) map has no single scale,
    // so it gets none rather than a wrong one.
    let metersPerPx = NaN;
    if (map.getPitch() <= 1) {
      const c = map.project(map.getCenter());
      const a = map.unproject([c.x - 50, c.y]);
      const b = map.unproject([c.x + 50, c.y]);
      metersPerPx = (haversineMeters([a.lng, a.lat], [b.lng, b.lat]) / 100) * (cropCssW / width);
    }
    return { frame, staleFrame, metersPerPx, bearing: map.getBearing() };
  } finally {
    map.setPixelRatio(prevRatio);
    captureInFlight = false;
    if (btn) { btn.disabled = wasDisabled; btn.innerHTML = originalLabel; }
  }
}

/** The legend box's remembered choice; on unless the user turned it off. */
function captureLegendWanted() {
  try { return localStorage.getItem(CAPTURE_LEGEND_KEY) !== '0'; } catch { return true; }
}

/** The scale-bar / north-arrow box's remembered choice; on by default. */
function captureFurnitureWanted() {
  try { return localStorage.getItem(CAPTURE_FURNITURE_KEY) !== '0'; } catch { return true; }
}

/** The composed image for the current frame + legend / furniture choices. */
function composedCapture() {
  if (!captureFrame) return null;
  const withLegend = !!$captureLegend && !$captureLegend.disabled && $captureLegend.checked;
  const furniture = ($captureFurniture ? $captureFurniture.checked : captureFurnitureWanted()) ? captureFrame : null;
  return composeWithAttribution(captureFrame.frame, { withLegend, furniture });
}

function canvasToBlob(canvas, mime = 'image/png', quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('image encode failed'))), mime, quality);
  });
}

/** Re-draw the panel preview from the stored frame (legend box changed). */
async function refreshCapturePreview() {
  const out = composedCapture();
  if (!out || !$captureImg) return;
  const blob = await canvasToBlob(out);
  if ($captureImg.src) URL.revokeObjectURL($captureImg.src);
  $captureImg.src = URL.createObjectURL(blob);
}

/** Show a finished capture in the Copy / Download panel. */
async function openCapturePanel(capture) {
  if (!$captureModal) return;
  captureFrame = capture;
  updateLegendAvailability({ sync: true });
  if ($captureNote) {
    $captureNote.hidden = !capture.staleFrame;
    $captureNote.textContent = 'The map was still loading — close and capture again if a layer looks incomplete.';
  }
  await refreshCapturePreview();
  if (!$captureModal.open) $captureModal.showModal();
  $captureCopy?.focus();
}

function showCaptureError(err) {
  console.error('static map capture failed', err);
  if (captureInFlight) return;
  window.alert('Map capture failed — try toggling the satellite basemap and re-trying. If it persists, check the browser console.');
}

/** "wpg-map-YYYY-MM-DD" for the download, in local time. */
function captureFilename(ext) {
  // Named like the Addenda Pack: the subject's rolls when there is one
  // (a picked row, or a small set of results), else just "wpg-map-<date>".
  let subject = null;
  try { subject = addendaSubjectFeatures(); } catch { /* no results yet */ }
  const stem = packFileStem(subject?.specific ? (subject.all || subject.feats) : []);
  return `${stem}map-${localDateStamp()}.${ext}`;
}

/** Brief label swap on a button to confirm an action. */
function flashButton(btn, text) {
  if (!btn) return;
  const original = btn.dataset.label || btn.textContent;
  btn.dataset.label = original;
  btn.textContent = text;
  clearTimeout(btn._flashTimer);
  btn._flashTimer = setTimeout(() => { btn.textContent = original; }, 1800);
}

/** Small confirmation over the map, for Alt+C (which opens no panel). */
function mapToast(text) {
  const pane = $mapEl?.closest('.map-pane') || $mapEl;
  if (!pane) return;
  let el = pane.querySelector('.map-capture-toast');
  if (!el) {
    el = document.createElement('div');
    el.className = 'map-capture-toast';
    el.setAttribute('role', 'status');
    pane.appendChild(el);
  }
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(el._timer);
  el._timer = setTimeout(() => el.classList.remove('show'), 2200);
}

function wireCapturePanel() {
  if (!$captureModal) return;
  if ($captureLegend) {
    $captureLegend.checked = captureLegendWanted();
    $captureLegend.addEventListener('change', () => {
      try { localStorage.setItem(CAPTURE_LEGEND_KEY, $captureLegend.checked ? '1' : '0'); } catch { /* private mode */ }
      refreshCapturePreview().catch((err) => console.error('capture preview failed', err));
    });
  }
  if ($captureFurniture) {
    $captureFurniture.checked = captureFurnitureWanted();
    $captureFurniture.addEventListener('change', () => {
      try { localStorage.setItem(CAPTURE_FURNITURE_KEY, $captureFurniture.checked ? '1' : '0'); } catch { /* private mode */ }
      refreshCapturePreview().catch((err) => console.error('capture preview failed', err));
    });
  }
  $captureCopy?.addEventListener('click', async () => {
    const out = composedCapture();
    if (!out) return;
    try {
      // The Blob PROMISE goes straight into ClipboardItem, so the write is
      // registered inside the click's user activation.
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': canvasToBlob(out) })]);
      flashButton($captureCopy, 'Copied ✓');
    } catch (err) {
      console.warn('map capture copy failed', err);
      flashButton($captureCopy, 'Copy blocked — use Download');
    }
  });
  $captureDownload?.addEventListener('click', async () => {
    const out = composedCapture();
    if (out) downloadLocationBlob(await canvasToBlob(out), captureFilename('png'));
  });
  $captureDownloadJpg?.addEventListener('click', async () => {
    const out = composedCapture();
    if (out) downloadLocationBlob(await canvasToBlob(out, 'image/jpeg', 0.9), captureFilename('jpg'));
  });
  for (const el of $captureModal.querySelectorAll('[data-close]')) {
    el.addEventListener('click', () => $captureModal.close());
  }
  // Click on the backdrop closes it too.
  $captureModal.addEventListener('click', (e) => { if (e.target === $captureModal) $captureModal.close(); });
}

/**
 * Alt+C: capture and copy straight to the clipboard, no panel. Uses the
 * legend box's remembered choice. ClipboardItem takes the Blob promise so
 * the write is registered inside the keypress's user activation; the
 * capture itself takes a second or two.
 */
function copyMapToClipboard() {
  if (captureInFlight) return;
  const blob = generateStaticMap().then(async (capture) => {
    captureFrame = capture;
    const withLegend = captureLegendWanted() && anyLegendVisible();
    const furniture = captureFurnitureWanted() ? capture : null;
    const out = composeWithAttribution(capture.frame, { withLegend, furniture });
    return canvasToBlob(out);
  });
  mapToast('Capturing map…');
  navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
    .then(() => mapToast(`Map copied — ${CAPTURE_W} × ${CAPTURE_H} px`))
    .catch((err) => {
      console.warn('Alt+C map copy failed', err);
      mapToast('Copy failed — use 📸 Capture Map instead');
    });
}

/**
 * Burn the live attribution (and, when asked, the visible legends) into a
 * copy of a captured map frame. Pulls the live MapLibre attribution string
 * so the pill stays in sync with whichever sources/overlays are visible
 * (basemap + zoning + survey + assess) without us having to enumerate them.
 *
 * `frame` is the CAPTURE_W x CAPTURE_H frame generateStaticMap() cropped out
 * of the map canvas. It is left untouched so the panel's "Include legend"
 * box can recompose from it. Returns a new canvas of the same size.
 *
 * `furniture` is the capture record ({ metersPerPx, bearing }) when the
 * scale bar and north arrow are wanted, else null.
 */
function composeWithAttribution(frame, { withLegend = false, furniture = null } = {}) {
  const w = frame.width;
  const h = frame.height;
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const ctx = out.getContext('2d');
  // White backing: the JPEG download has no alpha, so any transparent pixel
  // would otherwise encode as black.
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(frame, 0, 0);

  const attribEl = $mapEl.querySelector('.maplibregl-ctrl-attrib-inner') ||
                   $mapEl.querySelector('.maplibregl-ctrl-attrib');
  let text = attribEl ? attribEl.innerText.replace(/\s+/g, ' ').trim() : '';
  if (!text) text = '© OpenStreetMap © CARTO';

  // Sized from the image width (the image is always CAPTURE_W wide), so the
  // credit and legend keep their proportion to the map — the same rule as
  // the Manitoba app.
  const fontSize = Math.max(11, Math.round(w * 0.011));
  ctx.font = `${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif`;
  ctx.textBaseline = 'middle';
  const maxWidth = Math.floor(w * 0.85);
  const lines = wrapToWidth(ctx, text, maxWidth);
  const padX = 8;
  const padY = 5;
  const lineHeight = Math.round(fontSize * 1.25);
  const blockH = lines.length * lineHeight + padY * 2 - (lineHeight - fontSize);
  let blockW = 0;
  for (const line of lines) blockW = Math.max(blockW, ctx.measureText(line).width);
  blockW = Math.ceil(blockW + padX * 2);
  const x0 = w - blockW - 6;
  const y0 = h - blockH - 6;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
  ctx.fillRect(x0, y0, blockW, blockH);
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.15)';
  ctx.lineWidth = 1;
  ctx.strokeRect(x0 + 0.5, y0 + 0.5, blockW - 1, blockH - 1);
  ctx.fillStyle = '#1a1a1a';
  for (let i = 0; i < lines.length; i++) {
    const yMid = y0 + padY + i * lineHeight + Math.round(fontSize / 2);
    ctx.fillText(lines[i], x0 + padX, yMid);
  }

  // Legend, when asked for (the Map w/Legend button): stacked upward from
  // just above the credit pill, in the same bottom-right corner it
  // occupies on screen. Drawn last so it sits over the map; the image
  // keeps its dimensions.
  if (withLegend) {
    const legends = readMapLegends($mapEl, (el) => getComputedStyle(el));
    if (legends.length) {
      // The legend gets its own, larger type than the credit line — at the
      // credit's 11px the zoning bands were unreadable in a report exhibit
      // (Jason, 2026-09-23).
      const legendFont = Math.round(fontSize * 1.35);
      const measure = (t, bold) => {
        ctx.font = `${bold ? '600 ' : ''}${legendFont}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif`;
        return ctx.measureText(t).width;
      };
      const boxes = layoutMapLegends(legends, {
        width: w, height: h, bottomY: y0 - 6, fontSize: legendFont, measureText: measure,
      });
      paintMapLegends(ctx, boxes, legendFont);
    }
  }
  // Scale bar bottom-left, north arrow top-right: the corners the credit,
  // the legend and the on-screen controls leave free (lib/mapFurniture.js).
  if (furniture) drawCaptureFurniture(ctx, w, h, fontSize, furniture);
  return out;
}

/** Scale bar + north arrow for a composed capture. */
/** One line of italic text in a white pill, its bottom-left corner at
 *  (x, y), styled like the scale bar's pill. Returns the pill's height. */
function drawScaleNote(ctx, { x, y, text, font }) {
  const fs = Math.max(11, Math.round(font));
  const padX = Math.round(fs * 0.6);
  const padY = Math.round(fs * 0.4);
  ctx.save();
  ctx.font = `italic ${fs}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif`;
  const w = Math.ceil(ctx.measureText(text).width + padX * 2);
  const h = fs + padY * 2;
  const x0 = Math.round(x);
  const y0 = Math.round(y - h);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
  ctx.fillRect(x0, y0, w, h);
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.15)';
  ctx.lineWidth = 1;
  ctx.strokeRect(x0 + 0.5, y0 + 0.5, w - 1, h - 1);
  ctx.fillStyle = '#1a1a1a';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText(text, x0 + padX, y0 + h / 2);
  ctx.restore();
  return h;
}

function drawCaptureFurniture(ctx, w, h, fontSize, { metersPerPx, bearing, scaleNote = '' }) {
  const pad = Math.round(w * 0.008);
  // An optional note (the aerial's survey disclaimer) sits under the scale
  // bar in its own pill, and the bar moves up to make room for it.
  const noteH = scaleNote ? drawScaleNote(ctx, { x: pad, y: h - pad, text: scaleNote, font: fontSize }) : 0;
  const barBottom = noteH ? h - pad - noteH - Math.round(pad / 2) : h - pad;
  drawScaleBar(ctx, { x: pad, y: barBottom, metersPerPx, maxWidthPx: w * 0.2, font: fontSize });
  const size = Math.round(w * 0.042);
  drawNorthArrow(ctx, { cx: w - pad - size / 2, cy: pad + size / 2, size, bearing });
}

/** Greedy word-wrap on a 2D canvas context. */
function wrapToWidth(ctx, text, maxWidth) {
  const words = text.split(/\s+/);
  const lines = [];
  let line = '';
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      line = candidate;
    } else {
      if (line) lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

// linkTd / assessmentTd / formatDollars / formatPct / formatZone2 /
// formatCoord / formatDist all moved to lib/cells.js — the registry's
// render functions are now their only callers. Cell-value formatters
// still used by showParcelSummary (formatDollars, formatPct, formatCoord)
// are re-imported from cells.js at the top of this file.
// assessmentUrl, walkscoreUrl, floodToolUrl live in lib/links.js so
// lib/columnsRegistry.js can use them without dragging main.js's DOM
// imports into Node-side tests.

// formatSqFt is imported from lib/format.js — assessment land area uses
// the same en-CA formatter (`1,234`) as the Sales Analysis tab.

// ===============================================================
// Phase 7 — Sales Analysis tab
// ===============================================================
//
// CSV upload + dedup + group flow. Phase 7 (1/2) parses + dedups
// + groups and reports the counts in the sidebar. Phase 7 (2/2)
// fetches live d4mq-wa44 data for every distinct roll, renders
// sales-mode columns, applies the sentinel + subject-distance
// filters, and defers zoning enrichment to the Zoning overlay
// toggle.

// Module-scope sales state. salesData stays null until the user
// drops a CSV. The shape is:
//   { sales: SaleRecord[], rolls: Set<string>, groups: Map<inst, SaleRecord[]> }
let salesData = null;
// The loaded sales file's fingerprint (lib/jobFile.js), for Save job, and an
// opened job's unticked rows waiting for its sales to be loaded.
let salesLoadedRef = null;
let salesJobPending = null;
// The last sales run's filter waterfall (lib/salesWaterfall.js), for the
// charts page. Replaced by every run.
let salesWaterfall = null;

/*
 * Post-join verdicts by sale key: what the last completed search decided a
 * sale's category and neighbourhood were.
 *
 * It exists for ONE job — letting the PUCS counts reflect the Category and
 * Neighbourhood pickers (Jason, 2026-09-16). Both of those are post-join:
 * they read the permit record and the parcel centroid, neither of which
 * exists until the roll has been fetched. The PUCS options, by contrast,
 * are tallied pre-join, before the fetch that would produce those verdicts
 * — so without a cache the number beside a code could only ever describe
 * the whole archive, and narrowing to Land in St Boniface left every count
 * unchanged.
 *
 * ACCUMULATES rather than being replaced each run, and that is the point: a
 * sale the PUCS filter excluded this time was never re-fetched, so the only
 * verdict anyone has for it is the one an earlier, wider run recorded. A
 * verdict never expires while the archive is loaded because it does not
 * depend on any filter. Cleared when a new CSV replaces the archive, since
 * the keys then describe sales that are gone.
 */
const saleVerdictCache = new Map();

// The PUCS and assessment-class multi-selects own their own selection
// state — see pucsFilter / classFilter below and lib/multiSelectFilter.js
// for the tri-state (null = no filter / Set = those only / empty Set =
// show nothing). Both are reset on every fresh CSV.

// Concurrent runSalesAnalysis calls (e.g. user rapid-clicking PUCS
// checkboxes) only let the most recent run mutate the DOM: each takes a
// generation from the shared searchGeneration counter (declared beside
// runSearch) and aborts once a newer sales run OR a Property Search has
// started. Sharing the counter is what stops a slow property search from
// landing on top of a freshly loaded sale set, and vice versa.
// Active imported-list filter on the Sales tab, or null. `{ rolls: Set,
// label: string }`. Deliberately NOT cleared when a new CSV loads: the
// list is the user's comp selection and survives swapping the sales
// source under it — the pill stays on screen saying so, and the × is the
// one way it goes away.
let salesListFilter = null;
// Parsed /rise-lookup.json (lib/riseLookup.js), fetched once on the first
// sales run; null while unavailable.
let riseLookup = null;

// The required-column list now lives in lib/salesImport.js alongside the
// header aliases that satisfy it, so the schema and the vocabulary that
// maps onto it can't drift apart. describeHeaderProblem() turns a
// failure into the message shown in the sidebar status.

// normalizeRoll + dedupAndGroupSales live in lib/sales.js (pure, tested
// in test/sales.test.js); imported at the top of this file.

function wireSalesTab() {
  const $dropzone = document.getElementById('sales-dropzone');
  const $fileInput = document.getElementById('sales-file-input');
  if (!$dropzone || !$fileInput) return;

  // Click anywhere in the dropzone -> open the native file picker.
  // Enter / Space when the dropzone is focused does the same.
  function openPicker() { $fileInput.click(); }
  $dropzone.addEventListener('click', openPicker);
  $dropzone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      openPicker();
    }
  });

  $fileInput.addEventListener('change', () => {
    const file = $fileInput.files?.[0];
    if (file) loadSalesFile(file);
    // Reset so re-selecting the same file re-fires change.
    $fileInput.value = '';
  });

  // Drag + drop. dragover must preventDefault for the drop to fire.
  $dropzone.addEventListener('dragenter', (e) => {
    e.preventDefault(); $dropzone.classList.add('drag-over');
  });
  $dropzone.addEventListener('dragover', (e) => {
    e.preventDefault(); e.dataTransfer.dropEffect = 'copy';
  });
  $dropzone.addEventListener('dragleave', (e) => {
    if (e.target === $dropzone) $dropzone.classList.remove('drag-over');
  });
  $dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    $dropzone.classList.remove('drag-over');
    const file = e.dataTransfer?.files?.[0];
    if (file) loadSalesFile(file);
  });

  // "Paste data…" — opens the single-step paste modal. Its Load button
  // hands { name, text } to the same pipeline the dropzone feeds, then
  // hops to the Sales tab so the user lands on the result.
  const salesImportModal = initSalesPasteImport({
    onSubmit: async ({ name, text }) => {
      await handleSalesUpload({ name, text });
      setActiveTab('sales', { skipFocus: true });
    },
  });
  document.getElementById('sales-import-trigger')
    ?.addEventListener('click', () => salesImportModal.open());

  // "Import list…" — the shared address/roll importer. One modal, two
  // roles, decided by the `mode` it is opened with:
  //
  //   property  the confirmed rolls become a Roll # search. Nothing here
  //             is a new display mode — the list is loaded into the same
  //             hidden #roll input a typed chip list writes to, so the
  //             grid, the map, Entry-order numbering and CSV export all
  //             behave exactly as they do for a search the user typed.
  //
  //   sales     the confirmed rolls become a pre-join filter over the
  //             sales already loaded (see runSalesAnalysis).
  const parcelListModal = initParcelListImport({
    onConfirm: async ({ mode, rolls, stats }) => {
      if (!rolls.length) return;
      if (mode === 'sales') {
        salesListFilter = {
          rolls: new Set(rolls),
          label: `${rolls.length} parcel${rolls.length === 1 ? '' : 's'} from imported list`,
        };
        renderSalesListFilter();
        setActiveTab('sales', { skipFocus: true });
        await runSalesAnalysis();
        return;
      }
      applyImportedRollList(rolls, stats);
    },
  });
  document.getElementById('parcel-list-trigger')
    ?.addEventListener('click', () => parcelListModal.open({ mode: 'property' }));
  document.getElementById('parcel-list-trigger-sales')
    ?.addEventListener('click', () => parcelListModal.open({ mode: 'sales' }));
  // The Sales history dialog's "Filter Sales grid to this property":
  // the same pre-join list filter Import list sets.
  initSalesHistory({
    getLoadedSales: () => salesData,
    onFilterGrid: async (rolls) => {
      salesListFilter = {
        rolls: new Set(rolls),
        label: `${rolls.length} parcel${rolls.length === 1 ? '' : 's'} from Sales history`,
      };
      renderSalesListFilter();
      setActiveTab('sales', { skipFocus: true });
      await runSalesAnalysis();
    },
  });
  document.getElementById('sales-list-filter-clear')
    ?.addEventListener('click', async () => {
      salesListFilter = null;
      renderSalesListFilter();
      await runSalesAnalysis();
    });

  // Recent uploads — picker + Forget-all. Picking an entry replays the
  // cached text; `remember: false` because it is already cached and a
  // replay shouldn't reshuffle the list under the user's cursor.
  const $recentSelect = document.getElementById('recent-uploads-select');
  const $recentClear  = document.getElementById('recent-uploads-clear');
  if ($recentSelect) {
    $recentSelect.addEventListener('change', async () => {
      const name = $recentSelect.value;
      $recentSelect.value = '';
      if (!name) return;
      const entry = loadRecentUploads().find((e) => e.name === name);
      if (!entry) return;
      await handleSalesUpload({ name: entry.name, text: entry.text }, false);
    });
  }
  if ($recentClear) {
    $recentClear.addEventListener('click', () => {
      saveRecentUploads([]);
      populateRecentUploads();
    });
  }
  populateRecentUploads();

  // Subject-roll chip input. Same lib as #roll; hidden input
  // #subject-roll holds the canonical value. Re-runs the analysis
  // on change so the Dist column populates / clears.
  const $subjectRollChip = document.querySelector('.chip-input[data-target="subject-roll"]');
  if ($subjectRollChip) initChipInput($subjectRollChip);
  const $subjectRoll = document.getElementById('subject-roll');
  if ($subjectRoll) {
    $subjectRoll.addEventListener('input', () => {
      queueUrlWrite();
      if (salesData) runSalesAnalysis();
    });
  }

  // Hide-sentinels toggle. Re-runs the analysis to apply / remove
  // the $0/$1 filter.
  const $hideSentinels = document.getElementById('sales-hide-sentinels');
  if ($hideSentinels) {
    $hideSentinels.addEventListener('change', () => {
      if (salesData) runSalesAnalysis();
    });
  }

  // Sale-date range. Either bound can stay empty for an open-ended
  // filter. Re-runs the analysis on every change.
  const $dateFrom = document.getElementById('sales-date-from');
  const $dateTo   = document.getElementById('sales-date-to');
  if ($dateFrom) {
    $dateFrom.addEventListener('change', () => { if (salesData) runSalesAnalysis(); });
  }
  if ($dateTo) {
    $dateTo.addEventListener('change', () => { if (salesData) runSalesAnalysis(); });
  }

  // Date-preset pills. Fill the pickers, flash them so the change is
  // visible, then dispatch 'change' — the pickers' own listeners above
  // do the rest (Winnipeg's date inputs commit on change, not input).
  const flashDates = () => {
    for (const el of [$dateFrom, $dateTo]) {
      if (!el) continue;
      el.classList.remove('just-set');
      void el.offsetWidth;   // restart the animation
      el.classList.add('just-set');
    }
  };
  for (const btn of document.querySelectorAll('.date-presets .date-preset-btn')) {
    btn.addEventListener('click', () => {
      if (!$dateFrom || !$dateTo) return;
      if (btn.dataset.clear === '1') {
        $dateFrom.value = '';
        $dateTo.value = '';
      } else {
        const { from, to } = presetRange(parseInt(btn.dataset.months || '0', 10));
        $dateFrom.value = from;
        $dateTo.value = to;
      }
      flashDates();
      $dateFrom.dispatchEvent(new Event('change', { bubbles: true }));
      $dateTo.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }

  // Sale/Asmt cap, vacant/improved, and the far-flung pair. All re-run
  // the analysis; the far-flung km field listens on 'input' too so the
  // tally tracks as you type rather than only on blur.
  for (const id of ['vacant-improved', 'far-flung-exclude', 'far-flung-km',
    'sales-groupsize-filter', 'sales-condo-filter', 'sale-asmt-max']) {
    const el = document.getElementById(id);
    if (!el) continue;
    el.addEventListener('change', () => { if (salesData) runSalesAnalysis(); });
    if (id === 'far-flung-km') {
      el.addEventListener('input', () => { if (salesData) runSalesAnalysis(); });
    }
  }

  // Radius from the subject. 'input' as well as 'change' so the set
  // narrows as you type, like the far-flung threshold it sits closest to
  // in spirit — and shareable via ?rad=.
  const $radiusKm = document.getElementById('sales-radius-km');
  if ($radiusKm) {
    for (const evt of ['input', 'change']) {
      $radiusKm.addEventListener(evt, () => {
        queueUrlWrite();
        if (salesData) runSalesAnalysis();
      });
    }
  }

  // Charts. A named window target so repeated clicks reuse the one
  // tab rather than littering a dozen identical ones.
  document.getElementById('charts-open')?.addEventListener('click', () => {
    // Same warning as the CSV export, for the same reason: the charts read
    // the ticked rows only, so a cull moves the medians and the scatter
    // without saying so. Asked here rather than on every republish —
    // publishSalesToCharts also runs on ordinary re-renders.
    const culled = deselectedCount(currentRows);
    if (culled > 0 && !confirmCulledExport(culled, currentRows.length, 'chart')) return;
    chartsBus();   // ensure we're listening before the tab asks
    window.open('charts.html', 'wps-sales-charts');
  });

  // N1 crosswalk filter (Additional filters). Shareable via ?n1=.
  const $n1Filter = document.getElementById('sales-n1-filter');
  if ($n1Filter) {
    $n1Filter.addEventListener('change', () => {
      queueUrlWrite();
      if (salesData) runSalesAnalysis();
    });
  }

  // Lot-size range + street name. 'input' rather than 'change' so the
  // set narrows as you type — these two are the filters you tune by
  // watching the count, unlike the date pickers which commit once.
  // Debounced, because each run re-joins against the live records.
  const $sizeLow  = document.getElementById('sales-size-low');
  const $sizeHigh = document.getElementById('sales-size-high');
  const $street   = document.getElementById('sales-street-name');
  const $priceLow  = document.getElementById('sales-price-low');
  const $priceHigh = document.getElementById('sales-price-high');
  let filterTimer = null;
  const rerunSoon = () => {
    if (!salesData) return;
    clearTimeout(filterTimer);
    filterTimer = setTimeout(() => runSalesAnalysis(), 300);
  };
  const $yearLow  = document.getElementById('sales-year-low');
  const $yearHigh = document.getElementById('sales-year-high');
  const $bldgLow  = document.getElementById('sales-bldg-low');
  const $bldgHigh = document.getElementById('sales-bldg-high');
  for (const el of [$sizeLow, $sizeHigh, $street, $priceLow, $priceHigh,
    $yearLow, $yearHigh, $bldgLow, $bldgHigh,
    document.getElementById('sales-ppsf-low'), document.getElementById('sales-ppsf-high')]) {
    if (el) el.addEventListener('input', rerunSoon);
  }

  // Clear — the same hard reset the Property tab uses. A soft clear
  // would have to unwind the loaded CSV, both multi-selects, every
  // range input, the subject roll, the map layers and the column mode;
  // a reload of the bare URL cannot leave a corner of that behind.
  const $salesClear = document.getElementById('sales-clear');
  if ($salesClear) $salesClear.addEventListener('click', clearAll);

  setSalesCount('');
}

/*
 * Sales-tab multi-select filters. Both use the same controller
 * (lib/multiSelectFilter.js); they differ only in where their values
 * come from:
 *
 *   PUCS   — off the pasted CSV rows, so the list is known before any
 *            network call and is rebuilt on upload.
 *   Class  — off the LIVE assessment record (property_class_1); the
 *            SABRE export carries no class column, so the list can only
 *            be built after the roll lookup and is therefore rebuilt
 *            from each run's joined results.
 */

const pucsFilter = createMultiSelectFilter({
  btnId: 'pucs-filter-btn',
  popoverId: 'pucs-filter-popover',
  label: 'PUCS',
  // The City's own name for each code, beside the code. A list of 57
  // five-letter codes is not a list anyone can choose from: the appraiser
  // is looking for "Detached Single Dwelling", and RESSD is only how the
  // export spells it. The code stays first so it still matches the grid
  // at a glance. lib/pucs.js returns '' for a code it has never seen, and
  // that option simply renders bare rather than vanishing.
  describe: (code) => pucsName(code) || '',
  onChange: () => runSalesAnalysis(),
});

const classFilter = createMultiSelectFilter({
  btnId: 'class-filter-btn',
  popoverId: 'class-filter-popover',
  label: 'class',
  onChange: () => runSalesAnalysis(),
});

// Zoning — like Class, this can only be built after the join, because
// half its vocabulary (the parcel's CURRENT zoning) comes from the live
// record. Unlike Class it has a second source that IS in the CSV, so the
// list is never empty: see saleZoningCodes in lib/salesFilters.js.
const zoningFilter = createMultiSelectFilter({
  btnId: 'zoning-filter-btn',
  popoverId: 'zoning-filter-popover',
  label: 'zoning',
  onChange: () => runSalesAnalysis(),
});

// Category — the grouping a comp search actually starts from. Built after
// the join and after the permit pass, because the permit record is what
// moves a vacant-coded sale that already had a house on it out of Land.
// Explicit order (Land first) rather than alphabetical: this is a fixed
// vocabulary with a natural reading order, and sorting it would bury Land
// between Infrastructure and Mixed-Use.
const categoryFilter = createMultiSelectFilter({
  btnId: 'category-filter-btn',
  popoverId: 'category-filter-popover',
  label: 'category',
  order: [...PUCS_CATEGORY_ORDER, UNCLASSIFIED_CATEGORY],
  onChange: () => runSalesAnalysis(),
});

// Neighbourhood cluster — WHERE, rather than what. Built after the join
// for the same reason Class is: the cluster comes off the parcel centroid
// on the live record, so it does not exist until the roll lookup has
// resolved and lib/clusters.js has placed it.
//
// No explicit order: the cluster names are a flat vocabulary of ~23 with
// no natural reading order, so alphabetical is exactly right — and it is
// how an appraiser scans for one by name. (no cluster) falls to the end
// on its own, the bracket sorting after every letter.
const clusterFilter = createMultiSelectFilter({
  btnId: 'cluster-filter-btn',
  popoverId: 'cluster-filter-popover',
  // "Neighbourhood" in the UI, `cluster` everywhere in the code and in the
  // data (Jason, 2026-09-16). The City's own name for these 23 areas is
  // neighbourhood CLUSTER — each groups about ten of the 235 actual
  // neighbourhoods — but nobody says "cluster" out loud, so the label
  // follows the user and the identifiers follow the source data. The grid
  // column and the CSV header stay "Cluster" deliberately: renaming an
  // exported header breaks whatever downstream already reads it.
  label: 'neighbourhood',
  // Paint BEFORE the re-run, not after: runSalesAnalysis awaits the live
  // fetch, and the map should follow the click immediately rather than a
  // few seconds later when the grid catches up.
  onChange: () => { paintClusterSelection(); runSalesAnalysis(); },
});

/**
 * Rebuild the cluster options from the joined, cluster-stamped set.
 *
 * Tallied BEFORE the cluster filter narrows anything, the same rule the
 * other pickers follow — counting its own output would shrink the list on
 * every change and the user could never tick a cluster back on.
 */
function rebuildClusterFilter(features) {
  const counts = new Map();
  for (const f of features) {
    const c = saleClusterOf(f);
    counts.set(c, (counts.get(c) || 0) + 1);
  }
  clusterFilter.setOptions(counts);
  // A new CSV can drop a cluster the old selection named; setOptions
  // reconciles that away, so the map has to be repainted from what
  // survived rather than from what was clicked.
  paintClusterSelection();
}

/*
 * Click a cluster on the map to add or remove it from the filter — the
 * Manitoba municipality gesture, ported. Pointing at an area is how an
 * appraiser thinks about a comp search; finding one of 23 names in a
 * popover is not.
 *
 * Armed only on the Sales tab, and only for a cluster the loaded sales
 * actually reach. Both halves matter: on the Property tab the clusters are
 * reference and a click should still explain them, and a cluster with no
 * sales in the set has nothing to filter, so the layer's ordinary info
 * popup answers instead of the click doing nothing at all.
 *
 * (no cluster) is deliberately unreachable this way — it is the bucket for
 * parcels that fall outside every polygon, so there is no polygon to click.
 * It stays tickable in the popover.
 */
mapReady.then(() => {
  wireClusterPicker(map, (name) => clusterFilter.toggleValue(name), {
    isArmed: (name) => getActiveTab() === 'sales' && clusterFilter.hasOption(name),
  });
  onTabChange(syncClusterBackdrop);
  syncClusterBackdrop(getActiveTab());
});

/**
 * Rebuild the category options from the joined, permit-corrected set.
 *
 * Tallied from the set BEFORE the category filter narrows it, for the
 * same reason as Class: counting the filtered set would shrink the
 * option list on every change and the user could never tick back what
 * they unticked.
 */
function rebuildCategoryFilter(features) {
  const counts = new Map();
  for (const f of features) {
    const c = saleCategoryOf(f);
    counts.set(c, (counts.get(c) || 0) + 1);
  }
  categoryFilter.setOptions(counts);
}

/**
 * A sale's category, as the filter and the column both read it.
 *
 * Falls back to a named bucket rather than blank when lib/pucs.js has
 * never seen the code: a code the City adds later must be VISIBLE and
 * tickable, because the alternative is that those sales quietly fail
 * every category filter and drop out of comp searches unnoticed.
 */
function saleCategoryOf(f) {
  return f?.properties?._saleCategory || UNCLASSIFIED_CATEGORY;
}

/**
 * Rebuild the PUCS options. Counts are per SALE, not per raw row — dedup
 * has already collapsed component rows.
 *
 * `narrowed` is the sale list after every OTHER pre-join filter has run
 * (date, price, lot size, street, N1, vacant/improved), so the number
 * beside each code is what picking it would actually get you. Choosing
 * Improved Only used to leave VRES1 sitting there at 13,529 — a count
 * from a set the user had already excluded (Jason, 2026-09-16).
 *
 * The Category and Neighbourhood pickers narrow it too, even though both
 * are post-join — their verdicts come from saleVerdictCache, and
 * passesCachedCategoryAndCluster says what happens to a sale no run has
 * judged yet. Same reasoning as the pre-join cuts: a count taken from a set
 * the user has already excluded is a wrong number, and Land / St Boniface
 * is the cut an appraiser makes FIRST.
 *
 * EVERY code the CSV carries stays on the list even at zero, and that is
 * the part that makes this safe. Tallying a picker from a narrowed set is
 * ordinarily how you build a list the user cannot tick back out of:
 * options vanish, reconcileSelection drops them, and the selection
 * silently widens. Seeding every code at 0 first means the option list is
 * identical run to run — only the numbers move — so nothing can vanish
 * and no selection can be dropped. Zero rows render dimmed.
 *
 * Called with no argument (on upload) it counts the whole CSV, which is
 * the right answer before any filter has run.
 */
function rebuildPucsFilter(narrowed) {
  const counts = new Map();
  for (const s of salesData?.sales || []) counts.set(s.useCode || '(blank)', 0);
  for (const s of narrowed || salesData?.sales || []) {
    if (!passesCachedCategoryAndCluster(s)) continue;
    const k = s.useCode || '(blank)';
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  pucsFilter.setOptions(counts);
}

/**
 * Does this raw sale survive the Category and Neighbourhood pickers?
 *
 * Both are post-join, so the answer comes from the verdict the last search
 * that actually fetched this sale recorded (saleVerdictCache) rather than
 * from anything on the sale itself.
 *
 * A sale with NO cached verdict counts. It has never been fetched, so
 * nothing knows what it is or where it is, and the honest reading of an
 * unanswered question is not "excluded" — dropping it would understate a
 * code on the first search after an upload, which is exactly when the
 * counts are being read to decide what to search for. The counts are
 * therefore an upper bound while the cache is cold and exact once the
 * archive has been searched once.
 */
function passesCachedCategoryAndCluster(sale) {
  const categorySelected = categoryFilter.getSelected();
  const clusterSelected = clusterFilter.getSelected();
  if (categorySelected == null && clusterSelected == null) return true;
  const verdict = saleVerdictCache.get(saleKey(sale.roll, sale.instrument));
  if (!verdict) return true;
  if (categorySelected != null && !categorySelected.has(verdict.category)) return false;
  if (clusterSelected != null && !clusterSelected.has(verdict.cluster)) return false;
  return true;
}

/**
 * Rebuild the assessment-class options from the joined features.
 *
 * Must be tallied from the set BEFORE the class filter narrows it —
 * counting the filtered set would shrink the option list on every
 * change and the user could never get back the classes they unticked.
 */
function rebuildClassFilter(features) {
  const counts = new Map();
  for (const f of features) {
    counts.set(saleClassOf(f), (counts.get(saleClassOf(f)) || 0) + 1);
  }
  classFilter.setOptions(counts);
}

/**
 * Rebuild the zoning picker from the joined results.
 *
 * A sale carrying two different codes (its recorded sale zoning and a
 * since-changed current zoning) counts toward BOTH options, which is what
 * makes it findable under either — the count is "sales carrying this
 * code", not a partition of the set, so the counts can sum to more than
 * the number of sales.
 */
function rebuildZoningFilter(features) {
  const counts = new Map();
  for (const f of features) {
    for (const code of saleZoningCodes(f, stripZoningCode)) {
      counts.set(code, (counts.get(code) || 0) + 1);
    }
  }
  zoningFilter.setOptions(counts);
}

/** A sale's assessment class, bucketing the rolls that matched no live
 *  record — they genuinely have no class rather than a blank one. */
function saleClassOf(f) {
  const p = f?.properties || {};
  if (p._noLiveMatch) return '(no live match)';
  return p.property_class_1 || '(blank)';
}

/* ---------------------------------------------------------------------
 * Save / load a search as a .yml file.
 *
 * The URL already shares a VIEW (lib/urlState.js). This is the other job:
 * a search re-run months later on a newer archive, filed beside the job.
 *
 * lib/searchCriteria.js owns the format and the tri-state rules; this half
 * owns only the DOM — which element each key reads from, and putting the
 * values back without firing a dozen separate re-runs.
 * ------------------------------------------------------------------ */

/** The multi-selects by their file key. */
function criteriaFilterByKey(name) {
  return { cluster: clusterFilter, category: categoryFilter, pucs: pucsFilter,
    class: classFilter, zoning: zoningFilter }[name] || null;
}

function collectCriteria() {
  const scalars = {};
  for (const f of SCALAR_FIELDS) {
    scalars[f.key] = (document.getElementById(f.id)?.value ?? '').trim();
  }
  const flags = {};
  for (const f of FLAG_FIELDS) {
    flags[f.key] = !!document.getElementById(f.id)?.checked;
  }
  const lists = {};
  for (const f of LIST_FIELDS) {
    const sel = criteriaFilterByKey(f.filter)?.getSelected?.();
    lists[f.key] = sel == null ? null : [...sel];
  }
  return { scalars, flags, lists, meta: { savedAt: today() } };
}

function saveCriteria() {
  const text = serializeCriteria(collectCriteria());
  const blob = new Blob([text], { type: 'text/yaml;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `wps-search-${today()}.yml`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  setSalesCount(`Saved this search as ${a.download}.`);
}

/**
 * Put a loaded search back on the controls.
 *
 * Values are assigned WITHOUT dispatching, then the analysis runs once at
 * the end. Dispatching per control would fire a dozen overlapping
 * runSalesAnalysis calls, each re-fetching, and the race guard would throw
 * away all but the last — slow, and it would flash the grid a dozen times
 * on the way.
 *
 * A key the file omits is LEFT ALONE rather than cleared, so a hand-trimmed
 * file reads as "set these, leave the rest" instead of silently resetting
 * everything it did not mention.
 */
function applyCriteria(parsed) {
  // Returns the settings it could not apply, so the caller can say so.
  // Values a <select> no longer offers are REPORTED, not assigned. A
  // browser silently ignores an out-of-range select value, so assigning
  // one leaves the control on whatever it happened to show and the search
  // runs as something the file never asked for. "Improved Only" split into
  // two on 2026-09-16, so every search saved before that carries exactly
  // such a value.
  const stale = [];
  for (const f of SCALAR_FIELDS) {
    if (!(f.key in parsed.scalars)) continue;
    const el = document.getElementById(f.id);
    if (!el) continue;
    const want = parsed.scalars[f.key];
    if (el.tagName === 'SELECT' && want !== ''
        && ![...el.options].some((o) => o.value === want)) {
      stale.push(`${f.key}: ${want}`);
      continue;
    }
    el.value = want;
  }
  for (const f of FLAG_FIELDS) {
    if (!(f.key in parsed.flags)) continue;
    const el = document.getElementById(f.id);
    if (el) el.checked = parsed.flags[f.key];
  }
  for (const f of LIST_FIELDS) {
    if (!(f.key in parsed.lists)) continue;
    criteriaFilterByKey(f.filter)?.setSelected?.(parsed.lists[f.key]);
  }
  // The chip input caches its own list, so tell it to re-read.
  document.getElementById('subject-roll')
    ?.dispatchEvent(new Event('chip-input:reseed'));
  // The pills are views over the hidden checkboxes; repaint them by hand
  // since nothing dispatched a change.
  pillPainters.nominal?.();
  pillPainters.farflung?.();
  syncPricePick();
  renderSalesFiltersBadge();
  queueUrlWrite();
  return stale;
}

async function loadCriteriaText(text, label) {
  const parsed = parseCriteria(text);
  const stale = applyCriteria(parsed) || [];
  const skipped = parsed.unknown.length
    ? ` · ignored ${parsed.unknown.length} unknown setting${parsed.unknown.length === 1 ? '' : 's'} (${parsed.unknown.join(', ')})`
    : '';
  // Named loudly: a retired option means the search is NOT the one that was
  // saved, and the difference is invisible on the controls.
  const staleNote = stale.length
    ? ` · ⚠ ${stale.length} setting${stale.length === 1 ? '' : 's'} no longer offered and left unset (${stale.join(', ')})`
    : '';
  setSalesCount(`Loaded ${label}: ${describeCriteria(parsed)}.${skipped}${staleNote}`);
  if (salesData) await runSalesAnalysis();
}

// ---------- job file (ported from the Manitoba app, 2026-12-02) -------------
//
// Save / Open job: one JSON file carrying the whole Sales Analysis
// assignment: the search criteria (the saved-search YAML, unchanged), the
// grid's sort and unticked rows, the comp tags and Land Sets, the exclusion
// reasons and the Sales Charts page's settings. lib/jobFile.js builds and
// validates the document; this gathers and applies it.
//
// WINNIPEG DIFFERENCE: the job holds no sales, only a fingerprint of the
// file it was made from. The unticked rows are keys into that file, so they
// wait in salesJobPending until sales are loaded, then go on in
// handleSalesUpload; the count line says how many matched and whether the
// file is the one the job was saved from.

const CHARTS_OPTS_KEY = 'wps_charts_opts_v1';
const CHARTS_WORKFILE_KEY = 'wps_charts_workfile_v1';
function readStoredJson(key) {
  try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; }
}

function saveJob() {
  const subjectRoll = (document.getElementById('subject-roll')?.value || '').trim();
  // Reasons for the sales on the grid and for every tagged sale, not the
  // whole of this browser's reason store.
  const keep = new Set([...compTags.comps, ...compTags.set1, ...compTags.set2]);
  for (const r of fullRows) { const k = rowCompKey(r); if (k) keep.add(k); }
  const reasons = {};
  for (const [k, v] of Object.entries(exclReasons)) if (keep.has(k)) reasons[k] = v;
  const nSales = salesData?.sales?.length || 0;
  let job;
  try {
    job = buildJob({
      build: typeof __APP_COMMIT__ !== 'undefined' ? __APP_COMMIT__ : '',
      name: subjectRoll ? `Subject roll ${subjectRoll}` : salesLoadedRef ? `${salesLoadedRef.name} — ${nSales} sale${nSales === 1 ? '' : 's'}` : 'Sales job',
      criteria: serializeCriteria(collectCriteria()),
      sales: salesLoadedRef,
      grid: { sort: currentSort, unticked: [...deselectedRowKeys] },
      tags: compTags,
      reasons,
      charts: { opts: readStoredJson(CHARTS_OPTS_KEY), workfileOff: readStoredJson(CHARTS_WORKFILE_KEY)?.off || [] },
    });
  } catch (err) {
    window.alert(err.message || String(err));
    return;
  }
  const text = JSON.stringify(job, null, 1);
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = jobFileName(subjectRoll, today());
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  setSalesCount(`Saved this job as ${a.download}. It holds the settings and keys, not the sales: reload ${salesLoadedRef ? salesLoadedRef.name : 'the sales'} after opening it.`);
  addRecentJob(job, text).then(refreshRecentJobs);
}

/** Put a job's unticked rows on the sales now loaded; say how it went. */
function restoreJobTicks(pending) {
  const want = new Set(pending.unticked);
  const present = new Set(fullRows.map(rowSelKey).filter(Boolean));
  deselectedRowKeys = new Set([...want].filter((k) => present.has(k)));
  const match = salesMatch(pending.sales, salesLoadedRef);
  const n = deselectedRowKeys.size;
  return `Job "${pending.name}": ${n} of ${want.size} unticked row${want.size === 1 ? '' : 's'} restored`
    + (match === 'different' ? ` — ⚠ these sales are not the file the job was saved from (${pending.sales?.name || 'unnamed'}, ${pending.sales?.rows ?? '?'} rows)` : '')
    + '.';
}

async function openJob(job) {
  setActiveTab('sales', { skipFocus: true });
  let stale = [];
  if (job.criteria) stale = applyCriteria(parseCriteria(job.criteria)) || [];
  if (job.tags) saveCompTags(normalizeTags(job.tags));
  exclReasons = { ...exclReasons, ...normalizeReasons(job.reasons) };
  try { localStorage.setItem(EXCL_REASONS_KEY, JSON.stringify(exclReasons)); } catch { /* private mode */ }
  // The charts page's settings, with its effective date pinned: a reopened
  // job is about its own date, not today's (the charts page's readOpts).
  if (job.charts.opts) {
    try { localStorage.setItem(CHARTS_OPTS_KEY, JSON.stringify({ ...job.charts.opts, effDatePinned: !!job.charts.opts.effDate })); } catch { /* private mode */ }
  }
  try {
    localStorage.setItem(CHARTS_WORKFILE_KEY, JSON.stringify({ ...(readStoredJson(CHARTS_WORKFILE_KEY) || {}), off: job.charts.workfileOff }));
  } catch { /* private mode */ }
  if (job.grid.sort && SORT_KEYS[job.grid.sort.col]) {
    currentSort = { ...job.grid.sort };
    updateSortIndicators();
  }
  const staleNote = stale.length ? ` ⚠ ${stale.length} saved setting${stale.length === 1 ? '' : 's'} no longer offered and left unset (${stale.join(', ')}).` : '';
  const pending = { name: job.name || 'job', unticked: job.grid.unticked, sales: job.sales };
  if (salesData && salesMatch(job.sales, salesLoadedRef) === 'same') {
    salesJobPending = null;
    await runSalesAnalysis();
    const note = restoreJobTicks(pending);
    renderTable(currentRows);
    applySelectionEverywhere();
    setSalesCount(`${lastSalesCountBase} · ${note}${staleNote}`);
    return;
  }
  salesJobPending = pending;
  if (salesData) await runSalesAnalysis();
  const what = job.sales?.name ? `${job.sales.name}${job.sales.rows != null ? ` (${job.sales.rows} rows)` : ''}` : 'its sales';
  setSalesCount(`Opened job "${pending.name}": criteria, comps, reasons and chart settings restored. `
    + `Load ${what} to bring back ${pending.unticked.length} unticked row${pending.unticked.length === 1 ? '' : 's'}.${staleNote}`);
}

/** Open a job from its text: a picked file or a recent-jobs entry. */
async function openJobText(text, fallbackName) {
  let job;
  try { job = parseJob(text); } catch (err) { window.alert(err.message || String(err)); return; }
  const saved = job.savedAt ? new Date(job.savedAt).toLocaleString('en-CA', { dateStyle: 'medium', timeStyle: 'short' }) : 'an unknown date';
  const busy = salesData || compTags.comps.length || compTags.set1.length || compTags.set2.length;
  if (busy && !window.confirm(`Open "${job.name || fallbackName}" (saved ${saved})?`
    + String.fromCharCode(10, 10)
    + 'It replaces the search criteria, the comp numbers and Land Sets, and the chart settings.')) return;
  addRecentJob(job, text).then(refreshRecentJobs);
  try {
    await openJob(job);
  } catch (err) {
    console.warn('Open job failed', err);
    window.alert(`The job did not open completely: ${err.message || err}`);
  }
}

const $jobOpenInput = document.getElementById('job-open-input');
document.getElementById('job-save')?.addEventListener('click', saveJob);
document.getElementById('job-open')?.addEventListener('click', () => $jobOpenInput?.click());
$jobOpenInput?.addEventListener('change', async () => {
  const file = $jobOpenInput.files?.[0];
  $jobOpenInput.value = '';
  if (!file) return;
  await openJobText(await file.text(), file.name);
});

/** The recent-jobs picker: the last few jobs saved or opened in this
 *  browser (lib/recentJobs.js). Hidden when there are none. */
const $jobRecent = document.getElementById('job-recent');
async function refreshRecentJobs() {
  if (!$jobRecent) return;
  const list = recentJobsAvailable() ? await listRecentJobs() : [];
  $jobRecent.textContent = '';
  const head = document.createElement('option');
  head.value = '';
  head.textContent = list.length ? `Recent jobs (${list.length})…` : 'Recent jobs';
  $jobRecent.appendChild(head);
  for (const r of list) {
    const o = document.createElement('option');
    o.value = r.id;
    const when = r.savedAt ? new Date(r.savedAt).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
    o.textContent = `${r.name}${when ? ` — saved ${when}` : ''}`;
    $jobRecent.appendChild(o);
  }
  if (list.length) {
    const clear = document.createElement('option');
    clear.value = '__clear';
    clear.textContent = 'Clear this list';
    $jobRecent.appendChild(clear);
  }
  $jobRecent.closest('.job-recent-row')?.toggleAttribute('hidden', !list.length);
}
$jobRecent?.addEventListener('change', async () => {
  const id = $jobRecent.value;
  $jobRecent.value = '';
  if (!id) return;
  if (id === '__clear') {
    if (window.confirm('Forget the recent jobs in this browser? The job files themselves are not touched.')) {
      await clearRecentJobs();
      refreshRecentJobs();
    }
    return;
  }
  const rec = await getRecentJob(id);
  if (!rec?.text) { window.alert('That job is no longer stored in this browser — open its file instead.'); refreshRecentJobs(); return; }
  await openJobText(rec.text, rec.name);
});
refreshRecentJobs();

/* How each sale-type mode reads in a sentence. The option VALUES are
 * terse because they also travel in saved searches; the count line and the
 * empty-set message need prose. */
const SALE_TYPE_LABEL = {
  vacant: 'vacant land',
  'improved-res': 'improved residential',
  'improved-nonres': 'improved non-residential / mixed',
};

// Cap the uploaded sales CSV so a huge file can't read-into-memory / hang the
// tab. A sales-comparable export is realistically well under this; the limit
// only stops accidental or pathological inputs (self-inflicted DoS).
const MAX_SALES_CSV_BYTES = 25 * 1024 * 1024;

/**
 * Read a dropped / picked File and hand it to handleSalesUpload. The
 * size guard runs here, on the File, so a pathological file is rejected
 * before it is read into memory.
 */
async function loadSalesFile(file) {
  if (!file) return;
  if (file.size > MAX_SALES_CSV_BYTES) {
    setSalesCount(
      `${file.name} is ${(file.size / 1e6).toFixed(1)} MB — too large (max ${MAX_SALES_CSV_BYTES / 1e6} MB). Trim the file and retry.`,
      true,
    );
    return;
  }
  setSalesCount(`Reading ${file.name}…`);
  let text;
  try {
    text = await file.text();
  } catch (err) {
    console.warn('Sales file read failed:', err);
    setSalesCount(`Couldn't read ${file.name}: ${err.message || 'unknown error'}.`, true);
    return;
  }
  await handleSalesUpload({ name: file.name, text });
}

/**
 * The single sales-load pipeline. Every entry point funnels through
 * here — the dropzone / file picker (via loadSalesFile), the "Paste
 * data…" modal, and a Recent-uploads replay — so a pasted SABRE block
 * and an uploaded CSV behave identically from this point on.
 *
 * @param {{ name: string, text: string }} payload
 * @param {boolean} [remember=true] cache in Recent uploads. False when
 *   replaying an entry that is already cached.
 */
async function handleSalesUpload({ name, text }, remember = true) {
  const label = name || 'pasted data';
  try {
    if (String(text || '').length > MAX_SALES_CSV_BYTES) {
      setSalesCount(
        `That input is too large (max ${MAX_SALES_CSV_BYTES / 1e6} MB). Trim it and retry.`,
        true,
      );
      return;
    }
    setSalesCount(`Reading ${label}…`);
    const parsed = parseSalesText(text);
    // Header trouble comes first: "no data rows" is a misleading way to
    // report a block whose columns simply weren't recognised. The
    // message names the missing canonicals AND echoes the headers that
    // were actually seen, so an unrecognised SABRE header can be read
    // off the screen and added to SALES_HEADER_ALIASES.
    const headerProblem = describeHeaderProblem(parsed);
    if (headerProblem) {
      setSalesCount(`${label}: ${headerProblem}`, true);
      return;
    }
    if (!parsed.rows.length) {
      setSalesCount(`No data rows found in ${label}.`, true);
      return;
    }
    // A new import is a new result set: drop the previous cull (the
    // sidebar filters re-run runSalesAnalysis and keep it — same rows).
    deselectedRowKeys = new Set();
    salesData = dedupAndGroupSales(parsed.rows);
    salesLoadedRef = { name: label, rows: parsed.rows.length, fingerprint: salesFingerprint(text) };
    saleVerdictCache.clear();
    // Entry order for "Number parcels": each roll's first appearance in
    // the pasted / uploaded rows, so a pasted comp list numbers as typed.
    salesRollOrder = buildEnteredRollOrder(salesData.sales.map((s) => s.roll));
    // Fresh CSV = fresh filter. The user's previous PUCS picks
    // don't carry across uploads (different sale sets, different
    // codes).
    pucsFilter.reset();
    classFilter.reset();
    categoryFilter.reset();
    // N1 is NOT reset either (Jason, 2026-11-30) -- the same bug as the
    // vacant/improved note below. It used to snap back to Any here on the
    // reasoning that Matched/Unmatched described one CSV's crosswalk
    // column, but Search on the sales database runs through this very
    // function, so every Search threw the user's "Unmatched" away while
    // every other criterion survived. It is a search input; it stays put.
    // Vacant / improved is NOT reset, and must never be again (Jason,
    // 2026-09-16). It used to be, on the reasoning that it described the
    // previous comp set — true when it lived below the results as a
    // display filter. It is now a PRE-SEARCH input sitting above the
    // Search button, and this line ran on every Search: the user picked
    // Vacant Land Only, pressed Search, and the act of searching silently
    // put it back to All Sales *before* runSalesAnalysis read it. The
    // dropdown visibly snapped back and the whole archive was fetched.
    // Year built and Bldg size were never reset and must stay that way for
    // the same reason. Far-flung is left alone too — its threshold is a
    // judgement about what counts as scattered, which carries across
    // loads.
    rebuildPucsFilter();
    // Same reasoning for drawn area shapes: a stale include shape over
    // the previous CSV's neighbourhood would filter the new sale set to
    // nothing. Silent because runSalesAnalysis repopulates the table.
    // NB: only on UPLOAD — the sentinel/PUCS/date filters re-run
    // runSalesAnalysis constantly and must not cost the user their shape.
    resetShapesSilently();
    // Cache for the Recent-uploads picker only once the load has
    // actually succeeded — a rejected block (wrong headers, no rows) is
    // not worth offering to replay.
    if (remember) rememberUpload(label, text);
    await runSalesAnalysis();
    // An opened job's unticked rows, now that its sales are here.
    if (salesJobPending) {
      const note = restoreJobTicks(salesJobPending);
      salesJobPending = null;
      renderTable(currentRows);
      applySelectionEverywhere();
      setSalesCount(`${lastSalesCountBase} · ${note}`);
    }
  } catch (err) {
    console.warn('Sales load failed:', err);
    setSalesCount(`Couldn't read ${label}: ${err.message || 'unknown error'}.`, true);
  }
}

// ---------- Recent uploads ----------
//
// Last N sales inputs cached in localStorage, each { name, text, ts }
// where `text` is the raw CSV / pasted block. A realistic sales export
// is tens of KB, so 5 entries sit comfortably under the ~5 MB quota.
// Picking one replays it through handleSalesUpload — the same pipeline
// the dropzone and the paste modal use.

// (RECENT_STORAGE_KEY / RECENT_CAP are declared at the top of this file
// — wireSalesTab() calls populateRecentUploads() during module
// evaluation, so a const down here would still be in its temporal dead
// zone. loadRecentUploads' catch would swallow the ReferenceError and
// return [], leaving the picker permanently empty on a fresh load.)

function loadRecentUploads() {
  try {
    const raw = localStorage.getItem(RECENT_STORAGE_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.slice(0, RECENT_CAP) : [];
  } catch { return []; }
}

function saveRecentUploads(list) {
  try {
    localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(list.slice(0, RECENT_CAP)));
  } catch { /* quota / private mode — best-effort */ }
}

function rememberUpload(name, text) {
  if (!name || !text) return;
  // De-dup by name, newest first. Re-loading the same file refreshes
  // both the timestamp and the cached text, which is what you want when
  // the export picks up new sales between sessions.
  const list = loadRecentUploads().filter((e) => e.name !== name);
  list.unshift({ name, text, ts: Date.now() });
  saveRecentUploads(list);
  populateRecentUploads();
}

function populateRecentUploads() {
  const $row    = document.getElementById('recent-uploads-row');
  const $select = document.getElementById('recent-uploads-select');
  if (!$row || !$select) return;
  const list = loadRecentUploads();
  $select.innerHTML = '';
  const blank = document.createElement('option');
  blank.value = '';
  blank.textContent = list.length ? 'Pick a recent CSV…' : '—';
  $select.appendChild(blank);
  for (const e of list) {
    const opt = document.createElement('option');
    opt.value = e.name;
    const dt = new Date(e.ts || 0);
    const ts = Number.isFinite(dt.valueOf()) ? dt.toISOString().slice(0, 10) : '';
    opt.textContent = ts ? `${e.name} (${ts})` : e.name;
    $select.appendChild(opt);
  }
  $row.hidden = list.length === 0;
}

function setSalesCount(text, isError = false) {
  lastSalesCountBase = text || '';
  lastSalesCountError = !!isError;
  renderSalesCount();
}

/**
 * Owning up to the draw cap.
 *
 * Silence here would be the worst outcome: a table showing 2,000 of
 * 14,318 sales, with medians and charts computed over all 14,318, reads
 * as a much smaller market than it is. Say the number, and say what
 * still covers everything.
 */
function drawCapSuffix() {
  if (!drawCapped) return '';
  const shown = TABLE_DRAW_CAP.toLocaleString('en-CA');
  const total = (TABLE_DRAW_CAP + drawCapped).toLocaleString('en-CA');
  return ` · table showing the first ${shown} of ${total} rows in the current sort — charts, medians and export cover all ${total}`;
}

function renderSalesCount() {
  const el = document.getElementById('sales-count');
  if (!el) return;
  // The area-filter clause rides on the sales count too — a drawn shape
  // narrows a sales comp set exactly as it narrows a property search.
  const text = lastSalesCountBase
    ? lastSalesCountBase + shapeFilterSuffix() + drawCapSuffix() + zoningChangesSuffix() + selectionSuffix() + additionalFiltersSuffix()
    : '';
  el.textContent = text;
  el.classList.toggle('results-status-error', lastSalesCountError && !!text);
  // Mirror into the status bar between the map and the table, the way
  // renderCount already does for a property search. Without this the
  // sales tab reports itself ONLY in the sidebar, so a long run over the
  // whole archive looks like a frozen page rather than a working one.
  const bar = document.getElementById('results-status');
  if (bar && (document.body.classList.contains('sales-mode') || getActiveTab() === 'sales')) {
    paintStatusBar(text);
    bar.classList.remove('results-status-busy');
    bar.classList.toggle('results-status-error', lastSalesCountError && !!text);
  }
}

/**
 * Say what the run is DOING, in the bar above the table.
 *
 * A full-archive sales run fetches thousands of assessment records, two
 * permit tables and a neighbourhood index before a single row appears.
 * On one thread that reads as a hang: the tab stops responding and
 * nothing on screen changes. Naming each step costs nothing and turns
 * "it froze" into "it is fetching 14,318 parcels".
 *
 * Pair every call with a yieldToPaint() — assigning textContent inside a
 * synchronous block paints nothing, because the browser never gets the
 * thread back to do it.
 */
function setResultsProgress(text) {
  const bar = document.getElementById('results-status');
  if (!bar) return;
  paintStatusBar(text);
  bar.classList.remove('results-status-error');
  bar.classList.toggle('results-status-busy', !!text);
}


/**
 * Phase 7 (2/2): join the parsed CSV against live d4mq-wa44 data
 * and render in sales mode. Re-runs on every relevant change
 * (sentinel toggle, subject roll). Sales rows that don't match a
 * live record are still rendered, flagged with _noLiveMatch.
 */
async function runSalesAnalysis() {
  if (!salesData || !salesData.sales.length) return;
  const myToken = ++searchGeneration;
  // The rise lookup is fetched once per page load and answers both the
  // pre-join filter below and the column stamp after the join. Null when
  // the file is unavailable: the column stays blank and an active Rise
  // filter passes nothing, which is the honest reading of "unclassified".
  riseLookup = await loadRiseLookup();
  if (searchSuperseded(myToken)) return;
  const hideSentinels = document.getElementById('sales-hide-sentinels')?.checked;
  let visibleSales = hideSentinels
    ? salesData.sales.filter((s) => s.salePrice > 1)
    : salesData.sales.slice();
  // The filter waterfall (lib/salesWaterfall.js): sales left after each
  // filter below, for the charts page's Filter waterfall panel.
  const wf = createSalesWaterfall(waterfallSaleId);
  wf.start(salesData.sales);
  wf.step('Nominal $0/$1 sales hidden', visibleSales);
  // SABRE writes a NOMINAL $1 Sold Price on non-arms-length transfers
  // while the sworn value carries the real figure — a $1 sale with a
  // $4.08M sworn value is a transfer worth knowing about, not noise.
  // The sentinel filter still hides it (it is not a market sale and
  // must not enter a comp set), but hiding a multi-million-dollar
  // transfer without saying so would be the wrong kind of quiet.
  const hiddenWithSworn = hideSentinels
    ? salesData.sales.filter((s) => s.salePrice <= 1 && s.swornValue > 1).length
    : 0;
  // Sale-date range. CSV dates are ISO YYYY-MM-DD so lexical >= / <=
  // comparison works without parsing.
  const dateFrom = (document.getElementById('sales-date-from')?.value || '').trim();
  const dateTo   = (document.getElementById('sales-date-to')?.value || '').trim();
  if (dateFrom) visibleSales = visibleSales.filter((s) => s.saleDate && s.saleDate >= dateFrom);
  if (dateTo)   visibleSales = visibleSales.filter((s) => s.saleDate && s.saleDate <= dateTo);
  wf.step('Sale date', visibleSales);

  // Lot-size range + street name (lib/salesFilters.js, unit-tested).
  // Applied here, pre-join, for the same reason the date and PUCS
  // filters are: every row removed is a roll that never has to be
  // fetched from d4mq-wa44. Size measures the SALE's total land, not
  // the parcel's — the same denominator $/Lot SF uses — so a
  // multi-parcel sale passes or fails as one transaction.
  const sizeLo = parseBound(document.getElementById('sales-size-low')?.value);
  const sizeHi = parseBound(document.getElementById('sales-size-high')?.value);
  const sizeActive = sizeLo != null || sizeHi != null;
  if (sizeActive) {
    visibleSales = visibleSales.filter(
      (s) => passesSizeFilter(s, salesData.groups, sizeLo, sizeHi)
    );
  }
  wf.step('Lot size', visibleSales);
  const streetQuery = normalizeStreetQuery(document.getElementById('sales-street-name')?.value);
  if (streetQuery) {
    visibleSales = visibleSales.filter((s) => passesStreetFilter(s, streetQuery));
  }
  wf.step('Street name', visibleSales);

  // Imported list, PRE-JOIN. An address list pasted on this tab is a comp
  // SELECTION — "these are the properties I care about" — so it narrows
  // the sales already loaded rather than supplying any sale data of its
  // own. Applied here for the same reason the date and street filters
  // are: a roll the list never named is a parcel that never has to be
  // fetched. `s.roll` is 11-digit zero-padded by dedupAndGroupSales and
  // the imported rolls are normalized the same way, so the two key alike.
  if (salesListFilter) {
    visibleSales = visibleSales.filter((s) => salesListFilter.rolls.has(s.roll));
  }
  wf.step('Imported list', visibleSales);

  // Sale price — the whole transaction's consideration, so a
  // multi-parcel sale is tested once as one deal rather than per lot.
  const priceLo = parseBound(document.getElementById('sales-price-low')?.value);
  const priceHi = parseBound(document.getElementById('sales-price-high')?.value);
  const priceActive = priceLo != null || priceHi != null;
  const beforePrice = visibleSales.length;
  if (priceActive) {
    visibleSales = visibleSales.filter((s) => passesPriceFilter(s, priceLo, priceHi));
  }
  const priceHidden = beforePrice - visibleSales.length;
  wf.step('Sale price', visibleSales);

  // Vacant / improved, PRE-JOIN — the cut that actually makes a search
  // faster. Every sale removed here is an assessment record never
  // requested and a row never drawn; the post-join check below still
  // runs and remains the authority, so this can only remove rows that
  // check would have removed anyway (see csvGroupVacancy).
  const vacantMode = document.getElementById('vacant-improved')?.value || 'all';
  let preJoinVacantHidden = 0;
  if (vacantMode !== 'all') {
    const csvVerdicts = csvGroupSaleType(salesData.groups);
    const before = visibleSales.length;
    visibleSales = visibleSales.filter((s) => passesPreJoinSaleTypeFilter(s, csvVerdicts, vacantMode));
    preJoinVacantHidden = before - visibleSales.length;
  }
  wf.step('Vacant / improved', visibleSales);

  // N1 crosswalk status. Row-level (one record per roll+instrument), so
  // a multi-parcel sale matched on some rolls only keeps exactly its
  // unmatched rows — those ARE the data-entry queue being asked for.
  // Pre-join like the rest: every filtered row is a roll never fetched.
  const n1Mode = document.getElementById('sales-n1-filter')?.value || 'any';
  if (n1Mode !== 'any') {
    visibleSales = visibleSales.filter((s) => (n1Mode === 'matched' ? !!s.n1Id : !s.n1Id));
  }
  wf.step('N1 match', visibleSales);

  // PUCS multi-select, LAST in the pre-join chain so its counts can be
  // taken from what every other filter left — see rebuildPucsFilter.
  // null = no filter; empty Set = "no codes selected", a deliberate
  // "show nothing" (the status message hints to use the All button).
  rebuildPucsFilter(visibleSales);
  const pucsSelected = pucsFilter.getSelected();
  if (pucsSelected != null) {
    visibleSales = visibleSales.filter((s) => pucsSelected.has(s.useCode || '(blank)'));
  }
  wf.step('PUCS', visibleSales);
  salesWaterfall = wf.result();   // replaced below once the post-join filters have run

  if (!visibleSales.length) {
    let msg;
    if (pucsFilter.isEmptySelection()) {
      msg = `No PUCS selected — click All in the PUCS popover, or pick one or more codes.`;
    } else if (streetQuery) {
      // Named before the ranges because a typo'd street is the most
      // likely cause of an unexpectedly empty grid, and the least
      // likely for the user to spot in a one-line text box.
      msg = `${salesData.sales.length} sales loaded, but none have an address containing "${streetQuery}".`;
    } else if (priceActive) {
      msg = `${salesData.sales.length} sales loaded, but none fall inside the sale-price range `
          + `($0 / $1 nominal transfers have no price to test and are excluded while it's set).`;
    } else if (sizeActive) {
      // Says WHY a row can fail, because "missing = excluded" is not
      // guessable: a sale whose CSV rows carry no Land Actual sqft
      // has no size to test and drops out silently otherwise.
      msg = `${salesData.sales.length} sales loaded, but none fall inside the lot-size range `
          + `(sales missing Land Actual sqft can't be measured and are excluded while it's set).`;
    } else if (n1Mode !== 'any') {
      msg = `${salesData.sales.length} sales loaded, but none are N1-${n1Mode}. `
          + `CSVs without an N1 ID column read as entirely unmatched.`;
    } else if (vacantMode !== 'all') {
      msg = `${salesData.sales.length} sales loaded, but none are ${SALE_TYPE_LABEL[vacantMode] || vacantMode} `
          + `by the Par Use Code on the loaded rows.`;
    } else if (dateFrom || dateTo) {
      msg = `${salesData.sales.length} sales loaded, but none fall inside the selected date range.`;
    } else if (pucsSelected) {
      msg = `${salesData.sales.length} sales loaded, but none match the current PUCS filter.`;
    } else {
      msg = `All ${salesData.sales.length} sales are $0 / $1 transfers — uncheck "Hide non-arms-length" to view.`;
    }
    setSalesCount(msg, true);
    document.body.classList.remove('sales-mode');
    setColumnMode('property');
    clearTable();
    setParcels(EMPTY_FC, EMPTY_FC);
    // The pre-join filters emptied the set, so the radius never ran. Its
    // note has to go with it — a leftover "6 sales beyond 3 km hidden"
    // sitting under an empty grid is a tally of a run that did not happen.
    updateRadiusNote(null, false, 0);
    return;
  }
  const distinctRolls = [...new Set(visibleSales.map((s) => s.roll))];
  const chunkHint = distinctRolls.length > 500
    ? ` (${Math.ceil(distinctRolls.length / 500)} chunks, ${distinctRolls.length} rolls)`
    : '';
  setSalesCount(`Fetching live data for ${visibleSales.length} parcels${chunkHint}…`);
  document.body.classList.add('sales-mode');
  // Swap the column-visibility set to the Sales Analysis default
  // (or whatever the user's persisted sales-mode customization is).
  // Vacant Land Only has a set and a column order of its own.
  setColumnSalesView(vacantMode);
  setColumnMode('sales');

  let assessFc;
  try {
    // Phase 7 deferral: use the non-expanded search so zoning +
    // civic-address enrichment doesn't fire on every CSV upload
    // (those add ~10s on a cold cache for 100+ rolls). The Zoning
    // overlay toggle picks it up later via the deferred-enrichment
    // hook in toggleZoning.
    // Audit M3.1: route through searchAssessmentParcelsByRolls so a
    // >500-roll CSV fetches all of them in parallel chunks. The old
    // single-call path silently truncated past 500 and then misreported
    // the truncated rolls as "not in d4mq-wa44".
    setResultsProgress(`Fetching ${distinctRolls.length.toLocaleString('en-CA')} assessment record${distinctRolls.length === 1 ? '' : 's'}…`);
    await yieldToPaint();
    assessFc = await searchAssessmentParcelsByRolls(distinctRolls);
  } catch (err) {
    if (searchSuperseded(myToken)) return;
    console.warn('Sales live-data fetch failed:', err);
    setSalesCount(`Couldn't fetch live data: ${err.message || 'unknown error'}.`, true);
    return;
  }
  if (searchSuperseded(myToken)) return;

  // Resolve the subject parcel's centroid (if any) — pulled from
  // the result set first, then from a one-off fetch when the
  // subject isn't in the CSV. Normalize the raw subject input to
  // the 11-digit canonical form so it lines up with d4mq-wa44's
  // roll_number values.
  const subjectRollRaw = (document.getElementById('subject-roll')?.value || '').trim();
  const subjectRoll = normalizeRoll(subjectRollRaw);
  let subjectCentroid = null;
  let subjectFeature = null;
  if (subjectRoll) {
    const hit = assessFc.features.find((f) => String(f.properties?.roll_number) === subjectRoll);
    if (hit) {
      subjectFeature = hit;
      subjectCentroid = featureCentroid(hit);
    } else {
      try {
        const subFc = await searchAssessmentParcels({ roll: subjectRoll });
        const sf = subFc.features[0];
        if (sf) {
          subjectFeature = sf;
          subjectCentroid = featureCentroid(sf);
        }
      } catch (err) {
        console.warn('Subject roll fetch failed:', err);
      }
    }
  }
  document.body.classList.toggle('subject-set', subjectCentroid != null);
  renderCategoryLegend();
  lastChartSubject = chartSubjectOf(subjectFeature);

  // Paint the subject parcel as a blue highlight over the yellow
  // sale-results assess-context layer. Push the geometry-bearing
  // feature (not just the centroid) so the polygon outline lights
  // up — appraisers like to see the subject's footprint, not just
  // a point. Clear the layer when no subject is set.
  // Radius, read HERE rather than down beside the filter that uses it,
  // because the ring and the filter must come from one value. Two reads
  // of the same input is how a map ends up drawing 2 km while the grid
  // filters at 5 — the input can change between them, and a reader has
  // no way to tell which number won.
  const radiusKm = parseRadiusKm(document.getElementById('sales-radius-km')?.value);

  mapReady.then(() => {
    setSubjectData(map, subjectFeature
      ? { type: 'FeatureCollection', features: [subjectFeature] }
      : null);
    // The ring is drawn only when the radius is actually FILTERING, so
    // the same condition governs the picture and the rows. With no
    // subject the radius is ignored (see updateRadiusNote), and drawing
    // a ring then would assert a limit that is not being applied.
    setSubjectRadiusData(map, subjectCentroid
      ? radiusCircleFc(subjectCentroid, radiusKm)
      : null);
  });

  // One feature per SALE, not per roll. A parcel that sold twice in the
  // study period (same roll, two instruments) must render as two rows —
  // the old roll-keyed stamping kept only the sale that came last in the
  // CSV and silently dropped the other transaction from the analysis.
  // buildSaleFeatures (lib/sales.js, unit-tested) clones the live feature
  // per sale, stamps the _sale* fields, and computes the multi-parcel
  // group aggregates ($/Lot SF and Sale/Asmt over group sums); sales with
  // no live d4mq-wa44 match come back as synthetic _noLiveMatch rows.
  const liveByRoll = new Map();
  for (const f of assessFc.features) {
    const r = String(f.properties?.roll_number ?? '');
    if (r) liveByRoll.set(r, f);
  }
  const saleFc = {
    type: 'FeatureCollection',
    features: buildSaleFeatures(visibleSales, liveByRoll, salesData.groups),
  };
  if (subjectCentroid) {
    for (const f of saleFc.features) {
      const c = featureCentroid(f);
      if (c) f.properties._dist = haversineKm(subjectCentroid, c);
    }
  }

  // Demolition-permit evidence. Non-fatal like the cluster lookup: if
  // the permit table can't be fetched the columns stay blank rather
  // than taking the analysis down. Matched on the CSV's own street
  // number + name, so it works whether or not the roll found a live
  // record — the permit table has no roll number to join on anyway.
  // Whether the permit evidence actually arrived. The category below is
  // only as good as this: with no verdicts, saleCategory falls through to
  // the roll's raw opinion and every finished house sold on a vacant-coded
  // lot stays in Land. The Demo and Built columns going blank is honest —
  // an empty cell claims nothing — but Category would go on ASSERTING
  // "Land", which is a positive statement that is false. Measured, the
  // difference is 6,736 Land rows against 12,889, and $30.11/lot SF
  // against $40.58. So it has to be said out loud, not warned to a console
  // nobody has open.
  // Rise band on apartment / office sales, from the offline lookup. Done
  // before the permit pass so the column is populated even if that pass
  // fails; the two say nothing about each other.
  stampRise(saleFc.features, riseLookup);

  let permitsOk = false;
  try {
    // Both permit sets in parallel — they answer opposite halves of one
    // question (did this sale include a building?), and neither is worth
    // a round trip on its own.
    setResultsProgress('Checking demolition and new-construction permits…');
    await yieldToPaint();
    const [demoRows, buildRows] = await Promise.all([fetchDemoPermits(), fetchBuildPermits()]);
    const demoIndex = buildPermitIndex(demoRows);
    const buildIndex = buildPermitIndex(buildRows);
    for (const f of saleFc.features) {
      const p = f.properties;
      const at = {
        streetNumber: p._saleStreetNumber,
        streetName: p._saleStreetName,
        saleDate: p._saleDate,
      };
      // Two different questions, deliberately kept apart. demoVerdict asks
      // "did the ASSESSOR call this vacant" -- a surface parking lot is
      // emphatically not vacant, and a demolition permit on one is a real
      // teardown finding. buildVerdict asks "is this sale in the LAND SET",
      // which is wider by exactly one code (CMPSP). Collapsing them would
      // silently turn 17 teardown findings into confirmations.
      const vacant = isVacantUseCode(saleUseCodeOf(f));
      const landSet = isLandSetUseCode(saleUseCodeOf(f));

      const demoHit = findNearestPermit(at, demoIndex);
      if (demoHit) {
        const verdict = demoVerdict(demoHit, vacant);
        p._demoDate = demoHit.date;
        p._demoSide = demoHit.side;
        p._demoVerdict = verdict;
        p._demoTitle = describeDemoPermit(demoHit, verdict);
      }

      // Three years either side, wider than the demolition window: a
      // permit 18+ months before a sale still reads as a finished house
      // (median $424k in Jason's archive), so a two-year window would
      // miss the oldest of exactly the rows this is meant to catch.
      const buildHit = findNearestPermit(at, buildIndex, 3 * 365);
      const buildJudgement = buildVerdict(buildHit, landSet);
      if (buildJudgement) {
        p._buildDate = buildHit.date;
        p._buildVerdict = buildJudgement;
        p._buildEvidence = 'permit';
        p._buildTitle = describeBuildPermit(buildHit, buildJudgement);
      }
    }
    permitsOk = true;
  } catch (err) {
    console.warn('Permit lookup failed (Demo / Built columns stay blank):', err);
  }

  // Second instrument, and OUTSIDE the try above on purpose: the roll's
  // own year_built needs no network call, so a Socrata outage that costs
  // us the permits must not also cost us this.
  //
  // Consulted only where the permit pass said nothing. A permit is dated
  // evidence about the transaction; this is a later snapshot read
  // backwards, and where they disagree the dated one wins — including
  // 'land-then-built', which is a permit positively saying the lot was
  // bare, and must not be overturned by a roll that only knows the
  // parcel as it stands today.
  //
  // Catches 37 sales the permit window structurally cannot: houses built
  // 2014-2024 and sold up to twelve years later, and pre-war houses that
  // predate it4w-cpf4's 2016 start. lib/permitEvidence.js carries the
  // measurement.
  for (const f of saleFc.features) {
    const p = f.properties;
    if (p._buildVerdict) continue;
    const rollJudgement = rollBuildVerdict({
      saleIsVacant: isLandSetUseCode(saleUseCodeOf(f)),
      hasLiveRecord: !p._noLiveMatch,
      yearBuilt: p.year_built,
      livingArea: p.total_living_area,
      saleDate: p._saleDate,
    });
    if (!rollJudgement) continue;
    p._buildVerdict = rollJudgement;
    p._buildEvidence = 'roll';
    p._buildTitle = describeRollBuilt({
      yearBuilt: p.year_built,
      livingArea: p.total_living_area,
      saleDate: p._saleDate,
    });
  }

  // Third instrument, ordered last and outside the try for the same
  // reason: SABRE's export carries the parcel's OWN living area and year
  // built, and that record survives the roll's retirement. It is the
  // only thing that can speak for the 79 vacant-coded sales matching no
  // live assessment record — those rolls are retired, not merely missing
  // from a stale snapshot; 71 of the 72 are absent from the LIVE
  // d4mq-wa44 too.
  //
  // Reaches 30 sales — 3 of which the teardown tiebreak below then holds
  // back, leaving 27: 6 of those 79, and 24 that DO have a live record
  // but where the roll cannot contradict, because the building stood at
  // the sale and has been demolished since. Positive evidence only — a
  // blank living area here means "not populated", never "no building",
  // and a 1 sf one is a placeholder MIN_PLAUSIBLE_LIVING_SF rejects.
  // lib/permitEvidence.js carries the measurement.
  for (const f of saleFc.features) {
    const p = f.properties;
    if (p._buildVerdict) continue;
    // STRICT vacant test here, unlike the permit and roll passes above.
    //
    // SABRE's building fields are not trustworthy on a surface-parking
    // row, and the evidence is overwhelming: of the 17 CMPSP sales, 11
    // carry a 1 sf placeholder and the other 6 carry figures the live
    // roll flatly contradicts -- 165 FORT reporting 120,126 sf of
    // building on a 34,305 sf lot, PIONEER 110,140 sf on 10,271, while
    // d4mq-wa44 shows those parcels with NO year built and NO living
    // area at all. Widening this gate reclassified all 6 out of Land on
    // that alone.
    //
    // The permit and roll passes are widened because their evidence is
    // sound for parking: a construction permit at the address is dated
    // fact, and the roll is the very source that contradicts SABRE here.
    // This one is not, so it keeps the narrow gate. "Only reclassify if
    // obvious or a permit says so" -- and a figure the roll denies is
    // the opposite of obvious.
    const sabreJudgement = sabreBuildVerdict({
      saleIsVacant: isVacantUseCode(saleUseCodeOf(f)),
      yearBuilt: p._saleYearBuiltNumeric,
      livingArea: p._saleLivingArea,
      saleDate: p._saleDate,
    });
    if (!sabreJudgement) continue;
    p._buildVerdict = sabreJudgement;
    p._buildEvidence = 'sabre';
    p._buildTitle = describeSabreBuilt({
      yearBuilt: p._saleYearBuiltNumeric,
      livingArea: p._saleLivingArea,
      saleDate: p._saleDate,
      hasLiveRecord: !p._noLiveMatch,
    });
  }

  // JASON'S OWN VERDICTS, applied before the price tiebreak and before
  // saleCategory so everything downstream recomputes from the corrected
  // state -- including resolveMixedSales, which re-reads the group. Two
  // of these un-mix a sale and return a SIBLING parcel to Land as a
  // side effect; forcing the category instead would have fixed one row
  // and left its sibling wrong.
  //
  // Only ever rewrites an INFERRED verdict. A permit is dated evidence
  // about the transaction and is not overridden from a list.
  //
  // lib/saleJudgements.js carries the reasoning. The short version: on
  // 2026-08-22 the top-end review put rows of identical shape in front
  // of Jason -- SABRE reporting a building, live roll reporting none --
  // and he split them from knowledge of the properties. Nothing in the
  // data separates them.
  for (const f of saleFc.features) {
    const p = f.properties;
    if (p._buildVerdict !== 'already-built') continue;
    if (p._buildEvidence !== 'roll' && p._buildEvidence !== 'sabre') continue;
    const judged = judgedVerdict(p.roll_number);
    if (judged === undefined) continue;
    const j = saleJudgement(p.roll_number);
    p._buildVerdict = judged;          // null drops it, a string downgrades it
    p._judged = true;
    p._judgedTitle = `${j.note} (Jason, ${j.decided})`;
    if (judged === null) { p._buildEvidence = null; p._buildTitle = null; }
    else { p._buildTitle = p._judgedTitle; }
  }

  // The teardown tiebreak, and the reason it sits AFTER both inferred
  // passes and never touches the permit one.
  //
  // demoVerdict already calls "a building stood here and was worthless"
  // a LAND sale — that is the definition of a teardown. The roll and
  // SABRE call the same fact disqualifying, because all they know is
  // that a building existed. Where a permit exists the two never
  // collide; where none does, the same transaction gets opposite answers
  // depending on whether it4w-cpf4 reaches back far enough, which for a
  // pre-war house it never does.
  //
  // So: only reclassify where it is obvious or a permit says so. Where
  // the price says the building was worth nothing, hold the verdict
  // back — the row STAYS in Land and carries a mark instead. 6 sales,
  // 3 from each inferred instrument: 570 BALMORAL ($32/bldg sf), 294
  // CHARLES ($35), 511 WILLIAM ($38), 431 LANGSIDE ($42), 488 SHERBROOK
  // ($28) and one unaddressed 1914 row ($23), against $174 for an
  // ordinary improved sale. Land 6,709 -> 6,715.
  //
  // A PERMIT VERDICT IS NEVER SECOND-GUESSED. Price is a weaker
  // instrument than a dated permit at the address, and 'already-built'
  // from a permit is the obvious case this rule exists to preserve.
  for (const f of saleFc.features) {
    const p = f.properties;
    if (p._buildVerdict !== 'already-built') continue;
    if (p._buildEvidence !== 'roll' && p._buildEvidence !== 'sabre') continue;
    const area = p._buildEvidence === 'roll' ? p.total_living_area : p._saleLivingArea;
    const year = p._buildEvidence === 'roll' ? p.year_built : p._saleYearBuiltNumeric;
    if (!pricedAsLand({
      salePrice: p._salePrice, livingArea: area, groupSize: p._saleGroupSize,
    })) continue;
    // Deliberately NOT 'already-built': saleCategory only acts on that
    // value, so this leaves the row in Land, which is the whole point.
    p._buildVerdict = 'built-priced-as-land';
    p._buildTitle = describePricedAsLand({
      yearBuilt: year, livingArea: area, saleDate: p._saleDate, salePrice: p._salePrice,
    });
  }

  // What is left after all three: a vacant-coded sale with no live roll
  // record and no verdict from anything. 73 of them, and they must not
  // read as vetted land comps — a blank Built cell otherwise means the
  // same thing here as it does on the 642 sales the roll positively
  // confirms bare, which are two completely different states.
  //
  // They STAY in Land. Their price signature is squarely land — median
  // $24.71 per lot square foot against the Land set's $30.14, p75 $43.60
  // against $37.84, and 3 of 70 above the Land p95 — and pulling 73 rows
  // out of a comp set for want of a check is a different act from
  // pulling the 37 that were positively contradicted. The marker says
  // "nobody could ask", not "this is improved".
  //
  // The second sentence of the tooltip is the one that matters most:
  // 49 of the 79 carry no street number AND name, so permitAddressKey
  // returns '' and the permit lookup never ran at all. On those rows
  // "no permit found" is a question that failed, not an answer.
  for (const f of saleFc.features) {
    const p = f.properties;
    if (p._buildVerdict || !p._noLiveMatch) continue;
    if (!isLandSetUseCode(saleUseCodeOf(f))) continue;
    const askable = !!(String(p._saleStreetNumber ?? '').trim()
      && String(p._saleStreetName ?? '').trim());
    // Checked, not assumed. Today all 73 have a blank SABRE living area,
    // but a row could reach here carrying one — an area with no year, or
    // a year at or after the sale — and a tooltip that flatly said "SABRE
    // reports no building" would then be stating something false about
    // the row it is attached to.
    const sabreBlank = !(Number(p._saleLivingArea) > 0);
    p._buildUnjudged = true;
    p._buildUnjudgedTitle = `This roll is not on the assessment roll — it has been RETIRED, `
      + `which is what happens when a parcel is subdivided or consolidated after it sells. `
      + (askable
        ? `No construction permit was found at this address within three years either way, and `
          + `with no live record the roll cannot be asked either.`
        : `The sale carries no usable street number and name, so the permit table could not even `
          + `be queried — "no permit" here is a question that failed, not an answer.`)
      + (sabreBlank
        ? ` SABRE reports no building on the parcel, but it almost never does on a vacant-coded `
          + `row, so that is not evidence of bareness.`
        : ` SABRE reports a building, but not one that can be dated before the sale, so it `
          + `settles nothing either way.`)
      + ` NOTHING has verified this sale bought bare land. It is still counted as Land, and its `
      + `rate sits with the rest of the Land set, but confirm it yourself before putting it in a `
      + `report.`;
  }

  // Appraisal category, stamped AFTER the permit pass because the permit
  // record is what overrules the roll: a vacant-coded sale whose house was
  // finished before it changed hands is not a land comp, and an improved
  // sale with a demolition permit beside it is. lib/pucs.js owns the
  // mapping and the fallbacks; this only supplies the three inputs.
  //
  // The live use code is withheld on a row that matched no live record —
  // the feature is synthetic there, so property_use_code would be absent
  // anyway, but passing it explicitly as null keeps the intent readable.
  for (const f of saleFc.features) {
    const p = f.properties;
    p._saleCategory = saleCategory({
      saleUseCode: saleUseCodeOf(f),
      liveUseCode: p._noLiveMatch ? null : p.property_use_code,
      buildVerdict: p._buildVerdict,
      demoVerdict: p._demoVerdict,
      manual: !!p._pucOverride,
    });
  }

  // A transaction is ONE deal, so a sale that mixed land and improvements
  // is an improved sale in all of its rows. Runs AFTER the per-row
  // categories because it reads them: a teardown assembly has already
  // been pulled to Land on both sides and correctly does not register as
  // mixed, while a group whose only improved parcel was found by an
  // instrument rather than by its use code does. lib/salesFilters.js
  // carries the measurement -- 16 groups, 34 rows.
  //
  // THE LAND-DENOMINATED RATES ARE WITHHELD, not just marked. $/Lot SF,
  // $/Acre and $/Lot all divide the WHOLE consideration by a land-side
  // denominator, and on a mixed sale part of that consideration bought
  // buildings. 5650563 is the case that decides it: a $6,650,000
  // VINDU + INWWH deal reading $16.63 per lot square foot. That is not a
  // land rate, it is arithmetic, and an appraiser could lift it into a
  // report. $/Bldg SF stays -- the sale IS improved, so that is now the
  // meaningful figure. Same principle as parcelLandSf withholding every
  // rate rather than pricing on a placeholder: a blank claims nothing.
  const { force: mixedCategory, mixed: mixedSales } = resolveMixedSales(saleFc.features);
  for (const f of saleFc.features) {
    const p = f.properties;
    const key = String(p._saleInstrument ?? '');
    // A sale SABRE mis-measured gets its rates REBUILT, not withheld.
    // 165 PROVENCHER assembled five parcels; SABRE linked one and gave it
    // 4,044 sf, which is a DIFFERENT parcel's area -- its own is 12,111.
    // The published rate read $865.48 per lot square foot against a real
    // $127.63, high by 6.8x. The corrected area comes from the
    // wpg-parcel-history snapshot dated two weeks before the sale, so it
    // is a sourced figure rather than an estimate, and an appraiser can
    // use $127.63 where they could not use a blank.
    const assembly = judgedAssembly(p.roll_number);
    if (assembly && p._salePrice) {
      p._pricePerSf = p._salePrice / assembly.landSf;
      p._saleLandSf = assembly.landSf;
      p._saleAcres = assembly.landSf / 43560;
      p._pricePerAcre = p._salePrice / p._saleAcres;
      p._pricePerLot = p._salePrice / assembly.parcels;
      p._assemblyCorrected = true;
      const j = saleJudgement(p.roll_number);
      p._assemblyTitle = `${j.note} (Jason, ${j.decided})`;
    }
    if (!mixedSales.has(key)) continue;
    p._mixedSale = true;
    const forced = mixedCategory.get(key);
    if (forced) p._saleCategory = forced;
    p._pricePerSf = null;
    p._pricePerAcre = null;
    p._pricePerLot = null;
    p._mixedSaleTitle = `This sale included ${forced ? `an improved ${forced} parcel` : 'improved parcels'} `
      + `alongside land, so the whole transaction is an improved sale rather than a land comp. `
      + `$/Lot SF, $/Acre and $/Lot are withheld: they divide the entire price by a land-side `
      + `denominator, and part of this price bought buildings.`;
  }

  // Neighbourhood cluster, from the parcel centroid. Non-fatal: if the
  // geojson can't be fetched the column just stays blank rather than
  // taking the whole analysis down with it.
  try {
    setResultsProgress('Assigning neighbourhoods…');
    await yieldToPaint();
    const index = await clusterIndex();
    if (index) {
      const unplaced = [];
      for (const f of saleFc.features) {
        f.properties._cluster = clusterForFeature(index, f) || '';
        if (!f.properties._cluster) unplaced.push(f);
      }
      // Two reasons a sale reaches here unplaced, and they need different
      // answers (Jason, 2026-09-16).
      //
      // 1. It HAS a centroid, but the centroid sits in a gap. The 235
      //    neighbourhoods do not tile the city: rail corridors, river
      //    lots, road allowances and the city edge all leave slivers.
      //    Placed by nearest boundary, capped at 1 km so a parcel
      //    genuinely outside the city stays unplaced rather than being
      //    dragged into a cluster it is nowhere near.
      for (const f of unplaced) {
        const c = featureCentroid(f);
        if (!c) continue;
        // Past the cap the sale is not unplaceable, it is ELSEWHERE — a
        // real coordinate too far from any Winnipeg neighbourhood to be
        // one. Saying so is the whole point of not assigning it: an
        // out-of-town comp wearing a Winnipeg cluster reads as a local
        // comp, and nothing on the row would contradict it.
        f.properties._cluster = nearestCluster(index, c[0], c[1], CLUSTER_NEAR_KM)?.cluster
          || OUTSIDE_CITY_CLUSTER;
      }
      // 2. It has NO centroid at all, because its roll matched no live
      //    record. Nothing on the feature can place it, so fall back to
      //    the sale's own street address through the civic-address layer
      //    — a second, weaker source, used only where the first has
      //    nothing to say. Bounded and non-fatal: see placeSalesByAddress.
      const addressable = unplaced.filter((f) => !f.properties._cluster && !featureCentroid(f));
      if (addressable.length) {
        setResultsProgress(`Placing ${addressable.length} sale${addressable.length === 1 ? '' : 's'} by address…`);
        await yieldToPaint();
        await placeSalesByAddress(addressable, index);
      }
    }
  } catch (err) {
    console.warn('Cluster lookup failed (Cluster column stays blank):', err);
  }

  tagFeatures(saleFc, 'assess');

  // Race guard: if a newer runSalesAnalysis started while we were
  // awaiting the SODA + subject fetches, drop this run's results
  // on the floor. Otherwise an earlier (more permissive) filter's
  // late-resolving response could overwrite the latest filter.
  if (searchSuperseded(myToken)) return;

  // Zoning is deferred: even with the Zoning overlay toggle ON,
  // we don't auto-fetch zoning for every sale row. The toggle
  // handler picks up the current parcel FC (lastFullAssessFc, set by
  // the setParcels call below) and runs enrichAssessmentZoning then
  // re-renders. See toggleZoning.
  lastSurveyFc = EMPTY_FC;
  lastDimAssessFc = EMPTY_FC;

  // Assessment class. Unlike PUCS this can only run HERE: the class
  // lives on the live record, so it doesn't exist until the roll lookup
  // above has resolved. Options are tallied from the full joined set
  // (before narrowing) so unticking a class never removes it from the
  // list the user needs in order to tick it back on.
  // Category first: it is the coarsest cut and the one that narrows most.
  // Note the pickers BELOW it are still built from the full joined set,
  // not from what Category left — that is deliberate and must stay:
  // tallying a picker from its own filtered output shrinks its option list
  // on every change, and the user could never tick back what they
  // unticked.
  // Both verdicts are final here — category has taken its mixed-sale
  // correction and the clusters are assigned — so this is where the PUCS
  // counts get told about them. See saleVerdictCache.
  for (const f of saleFc.features) {
    const key = f.properties?._saleKey;
    if (!key) continue;
    saleVerdictCache.set(key, {
      category: saleCategoryOf(f),
      cluster: saleClusterOf(f),
    });
  }

  rebuildCategoryFilter(saleFc.features);
  const categorySelected = categoryFilter.getSelected();
  const afterCategory = categorySelected == null
    ? saleFc.features
    : saleFc.features.filter((f) => categorySelected.has(saleCategoryOf(f)));
  const categoryHidden = saleFc.features.length - afterCategory.length;
  wf.step('Category', afterCategory);

  // Neighbourhood cluster. Second, right after Category: together they
  // are the two cuts a comp search actually starts from — what it is and
  // where it is — and both narrow far harder than the code-level pickers
  // below. Options come off the FULL joined set, like every other picker.
  rebuildClusterFilter(saleFc.features);
  const clusterSelected = clusterFilter.getSelected();
  const afterCluster = clusterSelected == null
    ? afterCategory
    : afterCategory.filter((f) => passesClusterFilter(f, clusterSelected));
  const clusterHidden = afterCategory.length - afterCluster.length;
  wf.step('Cluster', afterCluster);

  rebuildClassFilter(saleFc.features);
  const classSelected = classFilter.getSelected();
  const afterClass = classSelected == null
    ? afterCluster
    : afterCluster.filter((f) => classSelected.has(saleClassOf(f)));
  const classHidden = afterCluster.length - afterClass.length;
  wf.step('Class', afterClass);

  // Zoning. Options come off the FULL joined set (like Class) so
  // unticking a code never removes it from the list you need in order to
  // tick it back on. Applied after Class so the two narrow together.
  rebuildZoningFilter(saleFc.features);
  const zoningSelected = zoningFilter.getSelected();
  const visibleFeatures = zoningSelected == null
    ? afterClass
    : afterClass.filter((f) => passesZoningFilter(f, zoningSelected, stripZoningCode));
  const zoningHidden = afterClass.length - visibleFeatures.length;
  wf.step('Zoning', visibleFeatures);

  // Vacant / improved, from the assessor's use code. Judged per SALE so
  // every parcel of a multi-parcel transaction passes or fails together
  // — one improved parcel makes the whole thing an improved sale.
  //
  // Judged over saleFc.features, NOT over what the pickers above left
  // standing. A group property has to be measured on the whole
  // transaction: the Category filter can remove the one improved parcel
  // of a land assembly, and reading vacancy off the survivors would then
  // flip that sale from improved to vacant — reporting a land-and-house
  // assembly as a clean vacant sale while its rows still carry a $/Lot SF
  // computed over all three parcels and the whole price. Class and zoning
  // could do the same in principle; they just never split on this axis.
  const vacancyByGroup = groupSaleType(saleFc.features);
  const afterVacant = vacantMode === 'all'
    ? visibleFeatures
    : visibleFeatures.filter((f) => passesSaleTypeFilter(f, vacantMode, vacancyByGroup));
  // Both halves of the cut. Counting only the post-join removals would
  // report "3 hidden" on a run that actually dropped 3,000 before the
  // fetch — a filter must account for everything it removed, wherever it
  // happened to run.
  const vacantHidden = (visibleFeatures.length - afterVacant.length) + preJoinVacantHidden;
  wf.step('Vacant / improved (after the roll join)', afterVacant);

  // Year built + building size. POST-JOIN ONLY, and deliberately not cut
  // before the fetch the way vacant/improved is (Jason, 2026-09-16). Two
  // reasons, and the second is the one that bites:
  //
  //   - they read a DUAL source, the export's value when it has one and the
  //     live record otherwise, so the filter and the cell can never
  //     disagree about a row. Only the join has the second half.
  //   - these are the two an appraiser TUNES, nudging a bound and watching
  //     the count. A pre-fetch cut would put a d4mq-wa44 round trip behind
  //     every nudge; post-join they re-filter a set already in memory, so
  //     tuning is instant. Cutting early would make the common case slower
  //     while saving time only on the first run.
  //
  // Missing is excluded once either is set, the standing rule here: a sale
  // nobody recorded a year or an area for has not been checked, and an
  // unchecked row must not seed a constrained comp set.
  const yearLo = parseBound(document.getElementById('sales-year-low')?.value);
  const yearHi = parseBound(document.getElementById('sales-year-high')?.value);
  const bldgLo = parseBound(document.getElementById('sales-bldg-low')?.value);
  const bldgHi = parseBound(document.getElementById('sales-bldg-high')?.value);
  const afterYear = (yearLo == null && yearHi == null)
    ? afterVacant
    : afterVacant.filter((f) => passesRange(saleYearBuilt(f), yearLo, yearHi));
  const yearHidden = afterVacant.length - afterYear.length;
  wf.step('Year built', afterYear);
  const afterBldg = (bldgLo == null && bldgHi == null)
    ? afterYear
    : afterYear.filter((f) => passesRange(saleBuildingSf(f), bldgLo, bldgHi));
  const bldgHidden = afterYear.length - afterBldg.length;
  wf.step('Building size', afterBldg);

  // Refine filters ported from the Manitoba app (2026-12-02): $/Lot SF
  // range, parcels per sale, condo, Sale/Asmt cap. Post-join, like year
  // and building size, because every one reads a figure only the join
  // stamps. Condo is measured over the whole transaction (saleFc), for the
  // reason vacancy is: a Category tick must not turn a condo sale into a
  // non-condo one by removing its one condo row.
  const ppsfLo = parseBound(document.getElementById('sales-ppsf-low')?.value);
  const ppsfHi = parseBound(document.getElementById('sales-ppsf-high')?.value);
  const groupSizeMode = document.getElementById('sales-groupsize-filter')?.value || 'any';
  const condoMode = document.getElementById('sales-condo-filter')?.value || 'any';
  const saleAsmtCap = parseBound(document.getElementById('sale-asmt-max')?.value);
  const afterPpsf = (ppsfLo == null && ppsfHi == null)
    ? afterBldg
    : afterBldg.filter((f) => passesRange(f.properties._pricePerSf, ppsfLo, ppsfHi));
  const ppsfHidden = afterBldg.length - afterPpsf.length;
  wf.step('$/Lot SF', afterPpsf);
  const afterGroupSize = afterPpsf.filter((f) => passesGroupSizeFilter(f, groupSizeMode));
  const groupSizeHidden = afterPpsf.length - afterGroupSize.length;
  wf.step('Parcels per sale', afterGroupSize);
  const condoGroups = condoMode === 'only' || condoMode === 'exclude' ? condoSaleGroups(saleFc.features) : null;
  const afterCondo = condoGroups ? afterGroupSize.filter((f) => passesCondoFilter(f, condoMode, condoGroups)) : afterGroupSize;
  const condoHidden = afterGroupSize.length - afterCondo.length;
  wf.step('Condo', afterCondo);
  const afterRefine = afterCondo.filter((f) => passesSaleToAsmtCap(f, saleAsmtCap));
  const saleAsmtHidden = afterCondo.length - afterRefine.length;
  wf.step('Max sale/assessment', afterRefine);

  // Far-flung. The threshold MARKS; only the Exclude tick removes. The
  // span is a group property, so a flagged sale drops whole — never
  // part of one, which would silently corrupt its $/Lot SF.
  const farFlungRaw = parseFloat(document.getElementById('far-flung-km')?.value ?? '');
  const farFlungKm = Number.isFinite(farFlungRaw) && farFlungRaw > 0 ? farFlungRaw : null;
  const farFlungExclude = !!document.getElementById('far-flung-exclude')?.checked;
  // Same reason as vacancy: measured over the whole transaction. Drop the
  // far member of a scattered assembly with a Category tick and the span
  // collapses, clearing the very flag this exists to raise — and _farFlung
  // rides to the charts page, where "Drop far-flung" is on by default.
  const spanByGroup = groupSpreadKm(saleFc.features, featureCentroid, haversineKm);
  for (const f of afterRefine) {
    const span = spanByGroup.get(String(f.properties._saleInstrument ?? ''));
    f.properties._saleGroupSpanKm = span;
    f.properties._farFlung = isFarFlung(span, farFlungKm);
  }
  // Tally off the PRE-exclusion set: counting what survived would report
  // "none flagged" at the moment six sales are being hidden.
  const flaggedSales = new Set(
    afterRefine.filter((f) => f.properties._farFlung)
      .map((f) => String(f.properties._saleInstrument ?? ''))
  ).size;
  const afterFarFlung = farFlungKm != null && farFlungExclude
    ? afterRefine.filter((f) => !f.properties._farFlung)
    : afterRefine;
  const farFlungHidden = afterRefine.length - afterFarFlung.length;
  wf.step('Far-flung', afterFarFlung);
  updateFarFlungCount(flaggedSales, farFlungKm, farFlungExclude);

  // Radius from the subject. Last, because it is the cut an appraiser
  // tunes by watching the count — and because it reads _dist, which only
  // exists once a subject roll resolved to a centroid above.
  //
  // With no subject the filter is IGNORED rather than applied. Applying
  // it would be arithmetically correct and practically a trap: nothing
  // has a distance, every row fails, and the grid empties with "0 sales
  // shown" — which reads as "no comps near your subject" when what
  // happened is that no subject was named. The note beside the input
  // says so instead.
  const radiusActive = radiusKm != null && subjectCentroid != null;
  const finalFeatures = radiusActive
    ? afterFarFlung.filter((f) => passesRadiusFilter(f, radiusKm))
    : afterFarFlung;
  const radiusHidden = afterFarFlung.length - finalFeatures.length;
  wf.step('Radius from subject', finalFeatures);
  salesWaterfall = wf.result();
  updateRadiusNote(radiusKm, subjectCentroid != null, radiusHidden);

  const teardownCount = finalFeatures.filter((f) => f.properties._demoVerdict === 'teardown').length;
  const alreadyBuiltCount = finalFeatures.filter((f) => f.properties._buildVerdict === 'already-built').length;
  // Split out because the three are not equally strong. A permit is
  // dated evidence about the transaction; the roll is a later snapshot
  // of the same parcel; SABRE's is the export's own attribute with
  // nothing pinning it to the sale date. An appraiser weighing one of
  // these rows is entitled to know which one they have without opening
  // the tooltip.
  const builtBy = (evidence) => finalFeatures.filter((f) => (
    f.properties._buildVerdict === 'already-built' && f.properties._buildEvidence === evidence
  )).length;
  const rollBuiltCount = builtBy('roll');
  const sabreBuiltCount = builtBy('sabre');
  const inferredBuiltParts = [
    rollBuiltCount ? `${rollBuiltCount} from the roll's year built` : '',
    sabreBuiltCount ? `${sabreBuiltCount} from SABRE's own record` : '',
  ].filter(Boolean);
  // Vacant-coded, roll retired, no instrument could answer. Named here
  // for the same reason the teardowns are: it is invisible unless the
  // Built column happens to be on screen, and it is the difference
  // between a land comp that was checked and one that merely wasn't
  // contradicted. Quiet — an absence of evidence is not a finding.
  const unverifiedCount = finalFeatures.filter((f) => f.properties._buildUnjudged).length;
  // Held back rather than acted on: a building was found, the price says
  // it was worth nothing, and the row stays in Land. Named because it is
  // the only ⚠ finding that leaves the comp set unchanged — silence here
  // would read as "nothing found" when something was.
  const pricedAsLandCount = finalFeatures.filter((f) => (
    f.properties._buildVerdict === 'built-priced-as-land'
  )).length;
  const rows = finalFeatures.map((f) => ({ assess: f, survey: null }));
  const unmatched = rows.filter((r) => r.assess.properties._noLiveMatch).length;
  renderUnmatchedPanel(unmatchedSaleRecords(finalFeatures));
  // Counted off the SHOWN rows rather than liveByRoll, which spans the
  // whole pre-class-filter set — subtracting it once the class filter
  // has narrowed things would understate (and could go negative).
  const matchedRows = rows.filter((r) => !r.assess.properties._noLiveMatch);
  const distinctShownRolls = new Set(matchedRows.map((r) => r.assess.properties.roll_number)).size;
  const repeatSales = matchedRows.length - distinctShownRolls;
  // The grid has one row per parcel per sale, so a multi-parcel sale is
  // several rows. "sales" only when the two counts agree; otherwise say
  // rows, and how many sales they are (the Manitoba app's rule).
  const distinctSales = new Set(rows.map((r) => r.assess.properties._saleInstrument || r.assess.properties._compKey || r)).size;
  const rowsAreSales = distinctSales === rows.length;
  setSalesCount(
    (rowsAreSales
      ? `${rows.length} sale${rows.length === 1 ? '' : 's'} shown`
      : `${rows.length} sale rows shown (${distinctSales} sale${distinctSales === 1 ? '' : 's'})`) +
    (repeatSales > 0 ? ` · ${repeatSales} repeat sale${repeatSales === 1 ? '' : 's'} of the same parcel` : '') +
    (unmatched ? ` · ${unmatched} not in d4mq-wa44` : '') +
    // Rows with no Parcel ID or no Instrument Number can't be placed or
    // grouped, so they never enter the analysis. Saying so matters: the
    // instrument identifies the transaction, and a blank one silently
    // removes a whole sale from the comp set.
    (salesData?.dropped
      ? ` · ${salesData.dropped} row${salesData.dropped === 1 ? '' : 's'} skipped (no Parcel ID / Instrument Number)`
      : '') +
    (hiddenWithSworn
      ? ` · ${hiddenWithSworn} $0/$1 transfer${hiddenWithSworn === 1 ? '' : 's'} hidden despite a sworn value — untick the filter to inspect`
      : '') +
    // Name the class narrowing for the same reason the area filter is
    // named: a filter the user can forget they set must never silently
    // shrink the comp set.
    // Loudest clause in the line, because it invalidates the column an
    // appraiser is about to build a land comp set from.
    // Still said, and still says the same thing in substance: both
    // fallbacks need no network and survive this, but between them they
    // account for 61 of 6,299 already-built findings. Losing the permits
    // loses essentially all of them.
    (permitsOk ? '' : " · ⚠ PERMIT CHECK FAILED — only the roll's and SABRE's own year built are judging, which catches a small fraction, so already-built houses are still counted as Land") +
    (categoryHidden ? ` · ${categoryHidden} hidden by the category filter` : '') +
    // An empty selection is not the same finding as a narrow one, and the
    // row count cannot tell them apart -- both read 0. Say which, and say
    // the way back, exactly as the PUCS filter does on the pre-join path.
    (clusterFilter.isEmptySelection()
      ? ' · no neighbourhoods selected — click one on the map, or All in the neighbourhood picker'
      : clusterHidden ? ` · ${clusterHidden} hidden by the neighbourhood filter` : '') +
    (classHidden ? ` · ${classHidden} hidden by the class filter` : '') +
    (zoningHidden ? ` · ${zoningHidden} hidden by the zoning filter` : '') +
    (vacantHidden ? ` · ${vacantHidden} hidden by the ${SALE_TYPE_LABEL[vacantMode] || vacantMode} filter` : '') +
    (priceHidden ? ` · ${priceHidden} hidden by the sale price filter` : '') +
    (yearHidden ? ` · ${yearHidden} hidden by the year-built filter` : '') +
    (bldgHidden ? ` · ${bldgHidden} hidden by the building-size filter` : '') +
    (ppsfHidden ? ` · ${ppsfHidden} hidden by the $/Lot SF filter` : '') +
    (groupSizeHidden ? ` · ${groupSizeHidden} hidden by the parcels-per-sale filter` : '') +
    (condoHidden ? ` · ${condoHidden} hidden by the condo filter` : '') +
    (saleAsmtHidden ? ` · ${saleAsmtHidden} over the Sale/Asmt cap` : '') +
    (farFlungHidden ? ` · ${farFlungHidden} far-flung excluded` : '') +
    // Loud when the radius is set but can't run: the user typed a limit
    // and it is doing nothing, which is the one radius state they cannot
    // see in the row count.
    (radiusKm != null && subjectCentroid == null
      ? ' · ⚠ Radius ignored — set a subject roll to measure from'
      : '') +
    (radiusHidden ? ` · ${radiusHidden} beyond ${radiusKm} km of the subject` : '') +
    // Named explicitly because this is the finding the columns exist to
    // surface, and it is invisible unless the Demo column happens to be
    // on screen: an improved-coded sale with a demolition permit beside
    // it is a land sale in disguise.
    (teardownCount
      ? ` · ⚠ ${teardownCount} teardown${teardownCount === 1 ? '' : 's'} (improved code + demo permit)`
      : '') +
    // The mirror finding, and the bigger one in practice: vacant-coded
    // sales that already had a finished house standing on them.
    (alreadyBuiltCount
      ? ` · ⚠ ${alreadyBuiltCount} vacant-coded sale${alreadyBuiltCount === 1 ? '' : 's'} already built on`
        + (inferredBuiltParts.length
          ? ` (${inferredBuiltParts.join(' and ')}, not a permit — confirm before using)`
          : '')
      : '') +
    // Last, and deliberately after the findings: this one asserts
    // nothing about the parcels, only about how much is known.
    (pricedAsLandCount
      ? ` · ⚠ ${pricedAsLandCount} kept in Land with a building on ${pricedAsLandCount === 1 ? 'it' : 'them'}`
        + ` (price says the building was worth nothing — check before using)`
      : '') +
    (unverifiedCount
      ? ` · ${unverifiedCount} land sale${unverifiedCount === 1 ? '' : 's'} not verified (roll retired, no instrument could answer)`
      : '')
  );

  // Draw matched parcels on the map. Repeat sales share one polygon;
  // setParcels' geometry-hash dedupe draws it once.
  // Colour + the dot layer, before setParcels so the polygons go to the
  // map already carrying `_catColor`.
  paintSalesByCategory(finalFeatures);
  const mappable = {
    type: 'FeatureCollection',
    features: finalFeatures.filter((f) => f.geometry),
  };
  setParcels(EMPTY_FC, mappable);

  setResultsProgress(`Drawing ${rows.length.toLocaleString('en-CA')} row${rows.length === 1 ? '' : 's'}…`);
  await yieldToPaint();
  renderTable(rows);
  // renderSalesCount repaints the bar with the finished tally, which
  // also clears the busy state — the progress line must not outlive the
  // work it describes.
  renderSalesCount();
  publishSalesToCharts(rows);
}

/* How far outside every neighbourhood a centroid may sit and still be
 * placed. 1 km bridges the corridors and city-edge slivers without
 * reaching across open country; past it, (no cluster) is the honest
 * answer and stays a tickable option in the picker. */
const CLUSTER_NEAR_KM = 1;

/* The most distinct STREETS the address fallback will look up in one run.
 * One request per street, not per sale — a street query returns every
 * civic address on it and the numbers are matched here — so this is
 * already a big reduction, but an archive-wide load with thousands of
 * unmatched rolls could still spread over hundreds of streets, and the
 * placement is a nicety rather than the analysis. Capped, and the cap is
 * REPORTED rather than silent. */
const CLUSTER_ADDRESS_STREET_CAP = 40;

/**
 * Place sales that carry no centroid, using the export's own street
 * number and name against the civic-address layer (cam2-ii3u).
 *
 * Grouped by STREET so one request serves every sale on it. Entirely
 * best-effort: a failed lookup leaves the sales as (no cluster), which is
 * exactly where they already were.
 *
 * @returns {number} how many sales it managed to place
 */
async function placeSalesByAddress(features, index) {
  const byStreet = new Map();
  for (const f of features) {
    const street = String(f.properties._saleStreetName ?? '').trim().toUpperCase();
    const num = String(f.properties._saleStreetNumber ?? '').trim();
    if (!street || !num) continue;
    if (!byStreet.has(street)) byStreet.set(street, []);
    byStreet.get(street).push({ f, num });
  }
  const streets = [...byStreet.keys()].slice(0, CLUSTER_ADDRESS_STREET_CAP);
  let placed = 0;
  await Promise.all(streets.map(async (street) => {
    let fc;
    try {
      fc = await searchAddresses({ addressStreet: street });
    } catch (err) {
      console.warn(`address lookup failed for ${street}:`, err);
      return;
    }
    // number -> [lon, lat]. The number comes off the FRONT of
    // full_address, because searchAddresses selects only
    // `full_address,point` — there is no street_number on what comes
    // back, and reading one would silently match nothing.
    const points = new Map();
    for (const p of fc?.features || []) {
      const g = p?.geometry;
      if (g?.type !== 'Point') continue;
      const n = /^(\d+)/.exec(String(p?.properties?.full_address ?? '').trim())?.[1];
      if (!n) continue;
      if (!points.has(n)) points.set(n, g.coordinates);
    }
    for (const { f, num } of byStreet.get(street)) {
      const pt = points.get(num);
      if (!pt) continue;
      // Same split as the centroid path: an address that resolved to a
      // point outside the city is elsewhere, not unplaceable.
      const cluster = clusterForPoint(index, pt[0], pt[1])
        || nearestCluster(index, pt[0], pt[1], CLUSTER_NEAR_KM)?.cluster
        || OUTSIDE_CITY_CLUSTER;
      f.properties._cluster = cluster;
      if (cluster !== OUTSIDE_CITY_CLUSTER) placed += 1;
    }
  }));
  return placed;
}

// Neighbourhood-cluster index, built once from the committed
// wpg-neighbourhoods.geojson (soda.js caches the fetch, and the
// historical overlay already loads the same file, so this costs no
// extra download). Null on failure so callers can degrade to a blank
// Cluster column.
let _clusterIndex = null;
async function clusterIndex() {
  if (_clusterIndex) return _clusterIndex;
  const fc = await fetchNeighbourhoods();
  _clusterIndex = buildClusterIndex(fc);
  return _clusterIndex;
}

function featureCentroid(f) {
  if (!f) return null;
  const p = f.properties || {};
  const lat = Number(p.centroid_lat);
  const lon = Number(p.centroid_lon);
  if (Number.isFinite(lat) && Number.isFinite(lon)) return [lon, lat];
  return null;
}

// Haversine distance between two [lon, lat] points, in kilometres.
// Good enough for sales-comparison work (~10 m accuracy at city scale).
function haversineKm(a, b) {
  if (!a || !b) return null;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b[1] - a[1]);
  const dLon = toRad(b[0] - a[0]);
  const lat1 = toRad(a[1]);
  const lat2 = toRad(b[1]);
  const h = Math.sin(dLat / 2) ** 2 +
            Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// Top-bar menus (Tools, Data; 2026-12-03, as on the Manitoba site): one open
// at a time, closed by a click elsewhere, by Escape, and by choosing a link in
// the Tools list or the Data panel's Data Status button.
{
  const menus = [...document.querySelectorAll('.topbar-details')];
  const closeAll = (except) => { for (const m of menus) if (m !== except) m.open = false; };
  for (const m of menus) {
    m.addEventListener('toggle', () => { if (m.open) closeAll(m); });
    m.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !m.open) return;
      m.open = false;
      m.querySelector('summary')?.focus();
    });
  }
  document.addEventListener('click', (e) => {
    const inside = e.target.closest?.('.topbar-details');
    if (!inside) closeAll(null);
    else if (e.target.closest('.topbar-menu-panel a, #data-status-open')) inside.open = false;
  });
}