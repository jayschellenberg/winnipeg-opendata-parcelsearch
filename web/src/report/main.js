// report.html: one-page preliminary property report for a Winnipeg parcel.
//
//   report.html?roll=<roll_number>
//
// Winnipeg counterpart of the Manitoba app's report. Opened from the parcel
// summary card. Fetches through soda.js so figures match the grid; City of
// Winnipeg open data plus the census-summary feed from Housing & Economic
// Data. Shares lib/reportData.js and report.css with the Manitoba app.

import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import {
  searchAssessmentParcelsByRolls, enrichAssessmentZoning, fetchZoningOverlap, fetchSoda,
  fetchPermitsAtAddress, fetchRezoningNotices, fetchRezoningNoticePoints, fetchZoningAmendments,
  fetchContaminatedSites, fetchNeighbourhoods, fetchTransitStops, fetchFrequentTransitWalkshed,
  normalizeRoll, fetchOurWpgAreas, fetchDowntownBoundary, fetchSecondaryPlans, fetchInfillGuidelineArea,
  fetchMallsAndCorridors, fetchCentrePort, fetchHistoricalResources, fetchDevelopmentPermits, fetchRoadsInBox,
} from '../soda.js';
import { floodToolUrl, assessmentUrl } from '../lib/links.js';
import {
  centreOf, bboxOf, nearby, clean, fmtDistance, fmtMoney, fmtInt, CENSUS_FIELDS, censusColumns, settle, pageFooterCss, isBlankCanvas,
} from '../lib/reportData.js';
import { renderAssessmentHistory } from './assessmentHistory.js';
import { enableCopy } from './copyWord.js';
import { censusArea } from '../lib/censusArea.js';
import { fetchFloodOverlay } from '../lib/floodOverlay.js';
import { heritageFeatures, heritagePopupParts } from '../lib/historicalResources.js';
import { devPermitFeatures, devPermitCounts, DEV_PERMIT_KINDS } from '../lib/developmentPermits.js';
import { fetchAllTrafficFlow, TRAFFIC_FLOW_YEAR } from '../lib/trafficFlowMap.js';
import { buildTrafficChange, changePopupParts } from '../lib/trafficChange.js';
import {
  boundaryCheck, zoningBylaw, ourWpgCheck, secondaryPlanCheck, infillCheck, corridorCheck, floodChecks, FLOOD_NOTE,
  heritageFindings, devPermitFindings, trafficFindings, countCheck, DEV_YEARS,
} from '../lib/siteChecks.js';

const CENSUS_SUMMARY_URL = import.meta.env?.VITE_CENSUS_SUMMARY_URL
  || 'https://data.jksmaps.com/data/housing/census-summary.json';
const ESRI_IMAGERY = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const ASSESS_ROWS_URL = 'https://data.winnipeg.ca/resource/d4mq-wa44.json';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const sources = [];
const cite = (what, detail) => sources.push({ what, detail });
const section = (id, title, html) => { const el = $(id); if (!el) return; el.innerHTML = `<h2>${esc(title)}</h2>${html}`; el.hidden = false; };
const dl = (pairs) => `<dl class="rp-dl">${pairs.filter(([, v]) => v != null && v !== '')
  .map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join('')}</dl>`;
const table = (head, rows) => `<table class="rp-table"><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
const NOT_LOADED = '<p><strong>Could not be checked:</strong> the data did not load. Reload the report.</p>';
const day = (iso) => (iso ? String(iso).slice(0, 10) : '');

const more = (list, shown, what = 'more') => (list.length > shown ? `<p class="rp-note">${list.length - shown} ${what} not shown.</p>` : '');
const STATE_WORD = { applies: 'Applies', clear: 'Clear', unknown: 'Not checked' };
/** Site checks as a table; the state is a word as well as bold, for print. */
const checkTable = (rows) => table(['Check', 'Result', 'Finding'], rows.map((r) => {
  const b = (s) => (r.state === 'clear' ? s : `<strong>${s}</strong>`);
  return [esc(r.label), b(STATE_WORD[r.state]), esc(r.text)];
}));

async function main() {
  const roll = normalizeRoll(new URLSearchParams(location.search).get('roll') || '');
  if (!roll) {
    $('rp-status').textContent = 'Open this report from a parcel in the search (it needs a roll number).';
    return;
  }
  $('rp-status').textContent = 'Loading parcel…';
  const fc = await searchAssessmentParcelsByRolls([roll]);
  const subject = fc?.features?.find((f) => f.properties?.roll_number === roll) || fc?.features?.[0];
  if (!subject) { $('rp-status').textContent = `Roll ${roll} was not found in the City's Assessment Parcels.`; return; }
  const p = subject.properties;
  const subjectFc = { type: 'FeatureCollection', features: [subject] };
  const at = Number.isFinite(Number(p.centroid_lat)) ? { lat: Number(p.centroid_lat), lon: Number(p.centroid_lon) } : centreOf(subject.geometry);
  cite('Parcel and assessment', 'City of Winnipeg Assessment Parcels (d4mq-wa44). Open Government Licence - Winnipeg.');

  document.title = `${p.full_address || `Roll ${roll}`} · Preliminary Report`;
  $('rp-title').textContent = p.full_address || `Roll ${roll}`;
  $('rp-date').textContent = new Date().toLocaleDateString('en-CA', { year: 'numeric', month: 'long', day: 'numeric' });
  renderMap(subject);

  // The site checks' data. Each may fail on its own; undefined means it did.
  const box = bboxOf(subject.geometry);
  const checkData = Promise.all([
    settle(fetchOurWpgAreas()),
    settle(fetchDowntownBoundary()),
    settle(fetchSecondaryPlans()),
    settle(fetchInfillGuidelineArea()),
    settle(fetchMallsAndCorridors()),
    settle(fetchCentrePort()),
    settle(fetchHistoricalResources()),
    settle(fetchDevelopmentPermits()),
    settle(fetchAllTrafficFlow().then(buildTrafficChange)),
    settle(fetchRoadsInBox([box[0] - 0.0015, box[1] - 0.001, box[2] + 0.0015, box[3] + 0.001])),
    settle(fetchFloodOverlay('dfa')),
    settle(fetchFloodOverlay('f200')),
    settle(fetchFloodOverlay('hist')),
    settle(fetchFloodOverlay('corridor')),
  ]);

  const [extra, , zoningFc, notices, noticePts, amendments, contam, nbhds, stops, walkshed, census] = await Promise.all([
    settle(fetchSoda(`${ASSESS_ROWS_URL}?${new URLSearchParams({ roll_number: roll, $select: 'street_number,street_name,neighbourhood_area,market_region,assessed_value_1,property_class_1,assessed_value_2,property_class_2,assessment_date' })}`)),
    settle(enrichAssessmentZoning(subjectFc)),
    settle(fetchZoningOverlap(subjectFc)),
    settle(fetchRezoningNotices()),
    settle(fetchRezoningNoticePoints()),
    settle(fetchZoningAmendments()),
    settle(fetchContaminatedSites()),
    settle(fetchNeighbourhoods()),
    settle(fetchTransitStops()),
    settle(fetchFrequentTransitWalkshed()),
    settle(fetch(CENSUS_SUMMARY_URL).then((r) => (r.ok ? r.json() : null))),
  ]);
  const row = Array.isArray(extra) ? extra[0] || {} : (extra?.rows?.[0] || {});
  const nbhd = at && nbhds?.features?.find((f) => booleanPointInPolygon([at.lon, at.lat], f));
  const nbhdName = nbhd?.properties?.name || clean(row.neighbourhood_area);
  $('rp-sub').textContent = `${nbhdName ? `${nbhdName} · ` : ''}Roll ${roll}`;

  section('rp-parcel', 'Parcel', dl([
    ['Civic address', esc(p.full_address || '—')],
    ['Roll number', esc(roll)],
    ['Neighbourhood', esc(nbhdName)],
    ['Market region', esc(clean(row.market_region))],
    ['Property use', esc(p.property_use_code || '')],
    ['Building type', esc(clean(p.building_type))],
    ['Year built', esc(clean(p.year_built))],
    ['Living area (sq ft)', Number(p.total_living_area) ? fmtInt(Number(p.total_living_area)) : null],
    ['Land area (sq ft)', Number(p.assessed_land_area) ? fmtInt(Number(p.assessed_land_area)) : null],
    ['Dwelling units', esc(p.dwelling_units ?? '')],
    ['Centre', at ? `${at.lat.toFixed(5)}, ${at.lon.toFixed(5)}` : null],
    ['City assessment page', assessmentUrl(p) ? `<a href="${esc(assessmentUrl(p))}" target="_blank" rel="noreferrer">Open</a>` : null],
  ]));

  const classes = [[row.property_class_1, row.assessed_value_1], [row.property_class_2, row.assessed_value_2]]
    .filter(([c, v]) => clean(c) && Number(v));
  section('rp-assessment', 'Assessment', dl([
    ['Assessment year', esc(p.current_assessment_year || '')],
    ['Total assessed value', `<strong>${fmtMoney(Number(p.total_assessed_value))}</strong>`],
    ...classes.map(([c, v]) => [`  ${clean(c)}`, fmtMoney(Number(v))]),
    ['Status', esc(clean(p.status_1))],
  ]) + '<p class="rp-note">The City publishes assessed values, not tax amounts. Confirm on the City assessment page.</p><div id="rp-asmt-history"></div>');
  await settle(renderAssessmentHistory($('rp-asmt-history'), { roll, neighbourhood: clean(row.neighbourhood_area), current: Number(p.total_assessed_value), currentYear: p.current_assessment_year, cite }));

  const [ourWpg, downtown, plans, infill, corridors, centrePort, heritageRows, devRows, trafficFc, roads, dfa, f200, hist, corridor] = await checkData;
  const permits = row.street_number && row.street_name
    ? await settle(fetchPermitsAtAddress({ number: row.street_number, name: row.street_name })) : undefined;
  const address = { number: row.street_number, name: row.street_name };

  // Zoning
  const descBy = new Map((zoningFc?.features || []).map((f) => [f.properties?.zoning, f.properties?.short_description || f.properties?.long_description]));
  const z = (code, pct) => (code ? `${esc(code)}${descBy.get(code) ? ` ${esc(descBy.get(code))}` : ''}${pct != null && pct < 99.5 ? ` (${Math.round(pct)}%)` : ''}` : '');
  const zText = [z(p.zoning_top1, p.zoning_top1_pct), p.zoning_top2 && (p.zoning_top2_pct ?? 0) >= 1 ? z(p.zoning_top2, p.zoning_top2_pct) : ''].filter(Boolean).join(' · ') || esc(p.zoning || '—');
  const myNotices = notices?.filter((n) => n.roll_number === roll);
  const myAmend = amendments ? amendments.byRoll?.[roll] || [] : undefined;
  const bylaw = zoningBylaw(subject, downtown);
  section('rp-zoning', 'Zoning', dl([
    [bylaw.name, zText],
    ['Amending by-laws on this roll', !myAmend ? 'Could not be checked' : myAmend.length ? myAmend.map((a) => esc([`By-law ${a.bylaw}`, a.passed, a.subject].filter(Boolean).join(' · '))).join('<br>') : 'None indexed'],
    ['Rezoning notices on this roll', !myNotices ? 'Could not be checked' : myNotices.length ? myNotices.map((n) => esc(`${n.notice_type} · ${day(n.in_date)}${n.decision ? ` · ${n.decision}` : ''}`)).join('<br>') : 'None'],
  ]) + `${bylaw.note ? `<p><strong>${esc(bylaw.note)}</strong></p>` : ''}` + '<p class="rp-note">Confirm zoning, overlays and any conditional approvals with Planning, Property and Development.</p>');
  cite('Zoning', 'City of Winnipeg Zoning By-law Parcels (dxrp-w6re), Public Notices (gnxp-9hpt) and the DMIS by-law index.');

  // Flood
  const flood = floodToolUrl(p);
  const floodRows = floodChecks(subject, { dfa, f200, hist, corridor });
  section('rp-flood', 'Flood and waterways', `${checkTable(floodRows)}<p class="rp-note">${esc(FLOOD_NOTE)}${flood ? ` <a href="${esc(flood)}" target="_blank" rel="noreferrer">Check this location in MB Flood Mapping</a>.` : ''} Waterway permits are administered by the City under the Waterway By-law (5888/92).</p>`);
  cite('Flood', 'Province of Manitoba designated flood areas, 1-in-200-year extent and observed flood extents; waterway corridors derived from OpenStreetMap. Simplified copies from MB Flood Mapping, refreshed 2026-04-21.');

  // Heritage: details only when there is something to show
  const heritage = heritageRows && heritageFeatures(heritageRows);
  const hf = heritageFindings(subject, heritage?.features, address);
  if (hf.onSite.length || hf.near.length) {
    const on = hf.onSite.map((f) => {
      const h = heritagePopupParts(f.properties);
      return `<h3>On this site: ${esc(h.heading)}</h3><p><strong>${esc(h.status)}.</strong> ${esc(h.effect)}</p><p>${h.lines.map(esc).join('<br>')}</p>`
        + (h.protectedElements ? `<p class="rp-long"><strong>Protected elements:</strong> ${esc(h.protectedElements)}</p>` : '')
        + (h.links.length ? `<p>${h.links.map((l) => `<a href="${esc(l.url)}" target="_blank" rel="noreferrer">${esc(l.label)}</a>`).join(' · ')}</p>` : '');
    }).join('');
    section('rp-heritage', 'Heritage', on + (hf.near.length
      ? `<h3>Within 100 m of the site</h3>${table(['Name', 'Address', 'List', 'Distance'], hf.near.slice(0, 8).map((f) => [esc(f.properties.name || ''), esc(f.properties.address || ''), f.properties.kind === 'listed' ? 'Protected' : 'Commemorative', fmtDistance(f._m)]))}${more(hf.near, 8)}` : ''));
  }
  cite('Heritage', `City of Winnipeg Historical Resources (ptpx-kgiu).${heritage?.unplaced ? ` ${heritage.unplaced} entries have no location and could not be compared.` : ''}`);

  // Traffic: counted streets beside the parcel
  const tf = trafficFindings(subject, trafficFc?.features, roads);
  if (tf.streets.length) {
    section('rp-traffic', 'Traffic', table(['Street', 'Distance', `${TRAFFIC_FLOW_YEAR} vehicles a day`, 'Long-run trend'], tf.streets.slice(0, 8).map((s) => {
      const c = changePopupParts(s.props);
      const now = c.rows.find((r) => r.year === TRAFFIC_FLOW_YEAR);
      return [esc(s.name || 'Name not found'), fmtDistance(s.m), esc(now?.text || fmtInt(Number(s.props.avg_daily_volume))),
        s.odd ? '<strong>Check this count.</strong> It is far from the other years here, so it may belong to a neighbouring street. No trend shown.' : `<strong>${esc(c.heading.replace(/^Traffic: /, '').replace(/^./, (x) => x.toUpperCase()))}</strong><br>${c.lines.map(esc).join('. ').replace(/\.\. /g, '. ')}`];
    })) + more(tf.streets, 8, 'quieter ones') + '<p class="rp-note">Every counted street within 50 m of the parcel; check which ones it fronts. Weekday traffic, both ways. ~ means estimated from the line width on the City\'s map. A change is called only at 20% and 1,500 vehicles a day or more.</p>');
  }
  cite('Traffic', `City of Winnipeg Traffic Flow Maps, 2008 to ${TRAFFIC_FLOW_YEAR}. Street names from the City Road Network (ngsx-caav).`);

  // Development permits
  const dev = devRows && devPermitFeatures(devRows);
  const df = devPermitFindings(subject, dev?.features, address);
  const kindName = (k) => DEV_PERMIT_KINDS.find((x) => x.key === k)?.label || '';
  const devRow = (f) => [esc(f.properties.date), esc(f.properties.address || ''), esc(kindName(f.properties.kind)), f.properties.unitsCreated || ''];
  const devCounts = devPermitCounts(df.near);
  section('rp-development', 'Development permits', !dev ? NOT_LOADED
    : `<h3>On this site, since November 2022</h3>${df.onSite.length
      ? table(['Issued', 'Address', 'Kind', 'Units created'], df.onSite.slice(0, 8).map(devRow)) + more(df.onSite, 8) : '<p>None.</p>'}`
      + `<h3>Within 1 km, last ${DEV_YEARS} years, houses and duplexes left out</h3>${df.near.length
        ? `<p>${DEV_PERMIT_KINDS.filter((k) => devCounts[k.key].n).map((k) => `${esc(k.label)}: <strong>${devCounts[k.key].n}</strong>${devCounts[k.key].units ? ` (${fmtInt(devCounts[k.key].units)} units)` : ''}`).join(' · ')}</p>`
          + table(['Issued', 'Address', 'Kind', 'Units created', 'Distance'], df.near.slice(0, 8).map((f) => [...devRow(f), fmtDistance(f._m)])) + more(df.near, 8, 'farther ones')
        : '<p>None.</p>'}`
      + '<p class="rp-note">Approved, not necessarily built. A project can also appear under building permits.</p>');
  cite('Development permits', 'City of Winnipeg Detailed Development Permit Data (w842-cdeb).');

  // Nearby: permits at the address, rezonings, contaminated sites, transit
  const near = [];
  near.push(`<h3>Building permits at this address</h3>${!permits ? NOT_LOADED : permits.length
    ? table(['Issued', 'Permit', 'Type', 'Work', 'Status'], permits.slice(0, 10).map((x) => [esc(day(x.issue_date)), esc(x.permit_number), esc([x.permit_group, x.permit_type].filter(Boolean).join(' · ')), esc(x.work_type), esc(x.status)]))
      + (permits.length > 10 ? `<p class="rp-note">${permits.length - 10} older permits not shown.</p>` : '')
    : '<p>None in the open-data permit list.</p>'}`);
  cite('Building permits', 'City of Winnipeg Building Permits (it4w-cpf4).');
  const npts = (noticePts || []).map((n) => {
    const c = n.location?.coordinates || n.point?.coordinates;
    return c ? { type: 'Feature', geometry: { type: 'Point', coordinates: c }, properties: n } : null;
  }).filter(Boolean);
  const nHits = nearby(npts, at, 1000, 8);
  near.push(`<h3>Open rezoning and subdivision notices within 1 km</h3>${!noticePts ? NOT_LOADED : nHits.length
    ? table(['Address', 'Type', 'Date', 'Decision', 'Distance'], nHits.map((h) => [esc(h.properties.address), esc(h.properties.notice_type), esc(day(h.properties.in_date)), esc(h.properties.decision || h.properties.dmis_decision || ''), fmtDistance(h._m)]))
    : '<p>None.</p>'}<p class="rp-note">The City's Public Notices list carries current notices only (${(noticePts || []).length} citywide today). Past amendments are under Zoning above.</p>`);
  const contamHits = contam?.features && nearby(contam.features, at, 1000);
  if (!contamHits) near.push(`<h3>Contaminated and impacted sites within 1 km</h3>${NOT_LOADED}`);
  else {
    const hits = contamHits.slice(0, 8);
    near.push(`<h3>Contaminated and impacted sites within 1 km</h3>${hits.length
      ? table(['Site', 'Address', 'Group', 'Distance'], hits.map((h) => [esc(h.properties['OPERATION NAME']), esc(h.properties.ADDRESS), esc(h.properties.CSGroup), fmtDistance(h._m)]))
      : '<p>None listed in the provincial registry.</p>'}`);
    cite('Contaminated sites', 'Manitoba Contaminated Sites Registry (live CSV). Contains information from the Government of Manitoba, licensed under the OpenMB Information and Data Use Licence.');
  }
  if (!stops?.features) near.push(`<h3>Transit</h3>${NOT_LOADED}`);
  else {
    const sHits = nearby(stops.features, at, 400, 5);
    near.push(`<h3>Transit</h3>${dl([
      ['Stops within 400 m', sHits.length ? sHits.map((s) => esc(`${s.properties.stop_name} (${fmtDistance(s._m)}; routes ${s.properties.routes || '—'})`)).join('<br>') : 'None'],
    ])}`);
    cite('Transit', 'Winnipeg Transit GTFS stops (Open Data Commons PDDL 1.0); frequent-transit walkshed from Zoning By-law Schedule AC Map 2.');
  }
  section('rp-nearby', 'Nearby', near.join(''));

  // Every check in one place, clear answers included.
  section('rp-checks', 'Site checks', checkTable([
    ourWpgCheck(subject, ourWpg),
    secondaryPlanCheck(subject, plans, infill),
    corridorCheck(subject, corridors),
    infillCheck(subject, infill),
    boundaryCheck('Frequent-transit walkshed', subject, walkshed, { inside: 'Zoning Schedule AC, Map 2. The widest infill rights need the whole lot inside.' }),
    boundaryCheck('CentrePort', subject, centrePort, { inside: 'The outline is approximate.' }),
    countCheck('Amending by-laws on this roll', myAmend, { none: 'None indexed.', some: (h) => `${h.length}. See Zoning.` }),
    countCheck('Rezoning notices on this roll', myNotices, { none: 'None.', some: (h) => `${h.length}. See Zoning.` }),
    ...floodRows,
    hf.check,
    countCheck('Contaminated sites within 1 km', contamHits, { none: 'None in the provincial registry.', some: (h) => `${h.length}, nearest ${fmtDistance(h[0]._m)} from the centre of the parcel. See Nearby.` }),
    df.check,
    tf.check,
  ]) + '<p class="rp-note">Bold means something applies. "Not checked" is not the same as clear.</p>');
  cite('Planning areas', 'City of Winnipeg OurWinnipeg datasets and Downtown Boundary (c26m-yeye); infill guideline areas and transit walkshed from the City property map; CentrePort outline from CentrePort Canada.');

  // Census: the neighbourhood's profile, else its cluster's (lib/censusArea.js),
  // compared with the City (CMA) and Manitoba.
  if (!census) {
    section('rp-census', 'Community (census)', '<p class="rp-muted">Census figures could not be loaded.</p>');
  } else {
    const area = censusArea(census.regions, nbhdName, nbhd?.properties?.cluster);
    const { columns } = censusColumns(census, area ? [area.uid] : []);
    const note = !area
      ? `<p>No census profile matched the neighbourhood ${esc(nbhdName || '')}; Winnipeg and Manitoba figures follow.</p>`
      : area.level === 'cluster'
        ? `<p class="rp-note">Statistics Canada's Winnipeg tables have no separate profile for ${esc(nbhdName)}; figures are for its neighbourhood cluster, ${esc(area.name)}.</p>`
        : '';
    if (area?.level === 'cluster' && columns[0]) columns[0] = { ...columns[0], name: `${columns[0].name} (cluster)` };
    section('rp-census', 'Community (census)', `${note}<table class="rp-table rp-census"><thead><tr><th></th>${columns.map((c) => `<th>${esc(c.name)}</th>`).join('')}</tr></thead><tbody>${CENSUS_FIELDS.map(([k, label, fmt]) => `<tr><th>${esc(label)}</th>${columns.map((c) => `<td>${esc(fmt(c[k]))}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
    cite('Census', `${census.source}. Statistics Canada Open Licence.`);
  }

  section('rp-sources', 'Sources and vintage', `<ul>${sources.map((s) => `<li><strong>${esc(s.what)}:</strong> ${esc(s.detail)}</li>`).join('')}</ul>`);
  $('rp-status').hidden = true;
  const pageCss = document.createElement('style');
  pageCss.textContent = pageFooterCss(`${$('rp-title').textContent} · ${$('rp-sub').textContent} · ${$('rp-date').textContent}`);
  document.head.append(pageCss);
  $('rp-print').disabled = false;
  enableCopy();
}

function renderMap(subject) {
  const el = $('rp-map');
  if (!el || !subject.geometry) return;
  const map = new maplibregl.Map({
    container: el,
    style: {
      version: 8,
      sources: {
        imagery: { type: 'raster', tiles: [ESRI_IMAGERY], tileSize: 128, maxzoom: 19, attribution: 'Imagery: Esri, Maxar, Earthstar Geographics' },
        parcel: { type: 'geojson', data: subject },
      },
      layers: [
        { id: 'imagery', type: 'raster', source: 'imagery', paint: { 'raster-fade-duration': 0 } },
        { id: 'parcel-line', type: 'line', source: 'parcel', paint: { 'line-color': '#ffd400', 'line-width': 3 } },
      ],
    },
    interactive: false,
    attributionControl: { compact: false },
    canvasContextAttributes: { preserveDrawingBuffer: true },
    // Twice the screen's detail (with the half-size tiles above), for paper.
    pixelRatio: 2,
  });
  const pts = subject.geometry.type === 'Polygon' ? subject.geometry.coordinates.flat() : subject.geometry.coordinates.flat(2);
  const xs = pts.map((q) => q[0]); const ys = pts.map((q) => q[1]);
  map.fitBounds([[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]], { padding: 60, maxZoom: 19, duration: 0 });
  let frozen = false;
  // A tab that is not in front draws nothing: try again each second, and as
  // soon as the tab is shown, rather than keep an empty picture.
  let timer = null;
  const retry = () => {
    clearTimeout(timer);
    timer = setTimeout(() => { if (!frozen) { map.once('idle', freeze); map.triggerRepaint(); } }, 1000);
  };
  document.addEventListener('visibilitychange', () => { if (!frozen && !document.hidden) { map.once('idle', freeze); map.triggerRepaint(); } });
  const freeze = () => {
    if (frozen) return;
    try {
      if (isBlankCanvas(map.getCanvas())) { retry(); return; }
      frozen = true;
      const img = new Image();
      img.alt = 'Aerial view of the parcel with its boundary outlined';
      img.className = 'rp-map-img';
      img.src = map.getCanvas().toDataURL('image/png');
      const cap = document.createElement('figcaption');
      cap.className = 'rp-note';
      cap.textContent = 'Parcel outline from City of Winnipeg Assessment Parcels (not a survey). Imagery: Esri, Maxar, Earthstar Geographics.';
      el.replaceWith(img);
      img.after(cap);
      map.remove();
    } catch (err) { console.warn('map snapshot failed', err); }
  };
  map.once('idle', freeze);
  window.addEventListener('beforeprint', () => { if (!frozen) { map.redraw(); freeze(); } });
  cite('Imagery', 'Esri World Imagery (display only).');
}

$('rp-print')?.addEventListener('click', () => window.print());
main().catch((err) => {
  console.error(err);
  $('rp-status').textContent = `The report could not be built: ${err.message}`;
});
