/**
 * OurWinnipeg policy areas: the seven designations that divide the city
 * (Jason, 2026-12-23: Employment Lands "and all the other designations").
 *
 * Checked 2026-12-23 on a ~200 m grid of 9,863 points: 98.9% of the city is
 * in one of the seven and almost nothing is in two, so they draw as one
 * layer and a site has one answer. The rest falls mostly along roads, rail
 * lines and rivers.
 *
 * Not here because they sit on top of these: precincts and major
 * redevelopment sites (Secondary Plans), mixed use centres and corridors
 * (Malls/Corridors).
 *
 * Each City dataset is bare polygons, so the wording is the City's own
 * dataset description, shortened. Pure: tested in test/ourWpgAreas.test.js.
 */
export const OURWPG_AREAS = [
  { key: 'downtown', color: '#1e40af', label: 'Downtown', text: 'The CentrePlan 2050 plan area (By-law 72/2024).' },
  { key: 'mature', color: '#b45309', label: 'Mature Community', text: 'The earliest neighbourhoods, mostly planned before 1950: grid streets, sidewalks and public lanes. Part of Established Neighbourhoods. The Residential Infill Guidelines apply here; turn on Infill Area for which one.' },
  { key: 'recent', color: '#eab308', label: 'Recent Community', text: 'Neighbourhoods planned after 1950: modified grid and curving streets, with fewer sidewalks and lanes. Part of Established Neighbourhoods.' },
  { key: 'new', color: '#db2777', label: 'New Community', text: 'Large undeveloped areas planned for future urban development. Council must adopt a secondary plan first; turn on Secondary Plans for the precinct.' },
  { key: 'employment', color: '#7c3aed', label: 'Employment Lands', text: 'Land for employment growth, particularly industrial uses that may not suit other neighbours. May also take office, major institutional and ancillary commercial uses.' },
  { key: 'airport', color: '#0891b2', label: 'Airport Area', text: 'Supports the airport and surrounding lands (Complete Communities 2.0, section F1). Not the Airport PDO in the zoning by-law, and not the provincial Airport Vicinity Protection Area.' },
  { key: 'rural', color: '#65a30d', label: 'Rural and Agricultural', text: 'For food production, rural living and supportive uses that do not need a full range of municipal services.' },
];

export const ourWpgArea = (key) => OURWPG_AREAS.find((a) => a.key === key) || null;

/**
 * { key: FeatureCollection } -> one collection, each feature stamped with
 * its area. Throws when a set is missing: a hole in this layer would read as
 * land with no designation.
 */
export function mergeOurWpgAreas(byKey) {
  const features = OURWPG_AREAS.flatMap((a) => {
    const list = (byKey?.[a.key]?.features || []).filter((f) => f?.geometry);
    if (!list.length) throw new Error(`OurWinnipeg areas: no ${a.label} polygons`);
    return list.map((f) => ({ type: 'Feature', geometry: f.geometry, properties: { area: a.key, label: a.label } }));
  });
  return { type: 'FeatureCollection', features };
}

/** MapLibre colouring by area. */
export function ourWpgColorExpression() {
  return ['match', ['get', 'area'], ...OURWPG_AREAS.flatMap((a) => [a.key, a.color]), '#6b7280'];
}
