'use strict';
/* The site's own map: a light outdoor map drawn from OpenStreetMap data (OpenFreeMap tiles, OpenMapTiles
   layout), with contour lines worked out in the browser from the elevation tiles, and places to click. */

// Places on the map. `when` is their class or subclass in the tiles. The ones a rider looks for come first.
const PLACES = [
  { id: 'viewpoint', name: 'Viewpoint', shape: 'viewpoint', color: '#7a4fa3', zoom: 12, when: ['viewpoint'] },
  { id: 'water', name: 'Drinking water', shape: 'drinking-water', color: '#1d7fb8', zoom: 12, when: ['drinking_water'] },
  { id: 'bike', name: 'Bike shop or rental', shape: 'bicycle', color: '#c4452d', zoom: 12, when: ['bicycle', 'bicycle_rental'] },
  { id: 'lift', name: 'Lift station', shape: 'aerialway', color: '#c4452d', zoom: 12, when: ['aerialway'] },
  { id: 'camp', name: 'Campsite', shape: 'campsite', color: '#3b7d3a', zoom: 12, when: ['campsite'] },
  { id: 'picnic', name: 'Picnic site', shape: 'picnic-site', color: '#3b7d3a', zoom: 12.5, when: ['picnic_site'] },
  { id: 'shelter', name: 'Shelter', shape: 'shelter', color: '#3b7d3a', zoom: 13, when: ['shelter'] },
  { id: 'cafe', name: 'Café', shape: 'cafe', color: '#b8651b', zoom: 13, when: ['cafe', 'bakery', 'ice_cream'] },
  { id: 'food', name: 'Food', shape: 'restaurant', color: '#b8651b', zoom: 13, when: ['restaurant', 'fast_food'] },
  { id: 'bar', name: 'Bar', shape: 'bar', color: '#b8651b', zoom: 14, when: ['bar', 'beer'] },
  { id: 'castle', name: 'Castle or ruins', shape: 'castle', color: '#7a4fa3', zoom: 13, when: ['castle'] },
  { id: 'sight', name: 'Sight', shape: 'attraction', color: '#7a4fa3', zoom: 13, when: ['attraction'] },
  { id: 'monument', name: 'Monument', shape: 'monument', color: '#7a4fa3', zoom: 14, when: ['monument'] },
  { id: 'museum', name: 'Museum', shape: 'museum', color: '#7a4fa3', zoom: 14, when: ['museum'] },
  { id: 'church', name: 'Church or monastery', shape: 'religious-christian', color: '#6b6258', zoom: 14, when: ['christian'] },
  { id: 'parking', name: 'Parking', shape: 'parking', color: '#2f5fa8', zoom: 13.5, when: ['parking'] },
  { id: 'lodging', name: 'Place to stay', shape: 'lodging', color: '#2f5fa8', zoom: 14, when: ['lodging'] },
  { id: 'toilets', name: 'Toilets', shape: 'toilet', color: '#2f5fa8', zoom: 14, when: ['toilets'] },
  { id: 'shop', name: 'Food shop', shape: 'grocery', color: '#b8651b', zoom: 14, when: ['grocery', 'convenience'] },
  { id: 'info', name: 'Information', shape: 'information', color: '#2f5fa8', zoom: 15, when: ['information'] },
  { id: 'fuel', name: 'Fuel station', shape: 'fuel', color: '#6b6258', zoom: 14, when: ['fuel'] },
  { id: 'pharmacy', name: 'Pharmacy', shape: 'pharmacy', color: '#3b7d3a', zoom: 15, when: ['pharmacy'] },
  { id: 'hospital', name: 'Hospital or clinic', shape: 'hospital', color: '#c4452d', zoom: 13, when: ['hospital'] },
];
const PEAK = { id: 'peak', name: 'Peak', shape: 'mountain', color: '#5b4632' };

// The subclass decides where it is listed above, otherwise the class.
const SUBCLASSES = ['viewpoint', 'convenience', 'christian'];
const placeKey = (p) => (SUBCLASSES.includes(p.subclass) ? p.subclass : p.class);
const placeOf = (feature) => (feature.sourceLayer === 'mountain_peak' ? { ...PEAK, name: { saddle: 'Mountain pass', volcano: 'Volcano' }[feature.properties.class] ?? 'Peak' }
  : PLACES.find((k) => k.when.includes(placeKey(feature.properties))));
const placeName = (p) => p['name:en'] || p['name:latin'] || p.name || '';

const OSM_TILES = 'https://tiles.openfreemap.org/planet';
const MAP_LAYERS = [], NAME_LAYERS = [], PLACE_LAYERS = []; // layer ids, filled by outdoorStyle
const FIRST_NAME = 'name-water'; // lines drawn by the app go under this layer, so names stay readable

// `plain` leaves out the hills and contour lines, which need elevation tiles; `tiles` and `glyphs` can come from elsewhere.
function outdoorStyle(terrarium, { plain = false, tiles = null, glyphs = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf' } = {}) {
  const contours = plain ? null : new mlcontour.DemSource({ url: terrarium, encoding: 'terrarium', maxzoom: 13, worker: true });
  contours?.setupMaplibre(maplibregl);
  const sources = {
    osm: { type: 'vector', ...(tiles ? { tiles: [tiles], maxzoom: 14 } : { url: OSM_TILES }), attribution: '<a href="https://openfreemap.org">OpenFreeMap</a> © <a href="https://www.openmaptiles.org/">OpenMapTiles</a> Data from <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' },
    ...(plain ? {} : { contours: { type: 'vector', maxzoom: 15, tiles: [contours.contourProtocolUrl({ thresholds: { 10: [200, 1000], 12: [100, 500], 13: [50, 200], 14: [20, 100], 15: [10, 50] }, contourLayer: 'contours', elevationKey: 'ele', levelKey: 'level' })] } }),
  };

  const is = (...v) => ['in', ['get', 'class'], ['literal', v]];
  const sub = (...v) => ['in', ['get', 'subclass'], ['literal', v]];
  const wide = (...stops) => ['interpolate', ['exponential', 1.5], ['zoom'], ...stops];
  const ROUND = { 'line-join': 'round', 'line-cap': 'round' };
  const land = [], names = [];
  const fill = (id, layer, filter, paint, more = {}) => land.push({ id: `map-${id}`, type: 'fill', source: 'osm', 'source-layer': layer, ...(filter ? { filter } : {}), paint, ...more });
  const line = (id, layer, filter, paint, more = {}) => land.push({ id: `map-${id}`, type: 'line', source: 'osm', 'source-layer': layer, ...(filter ? { filter } : {}), layout: { ...ROUND, ...more.layout }, paint, ...(more.minzoom ? { minzoom: more.minzoom } : {}) });

  land.push({ id: 'map-ground', type: 'background', paint: { 'background-color': '#f4f1e6' } });
  fill('towns', 'landuse', is('residential', 'commercial', 'retail', 'industrial'), { 'fill-color': '#e9e3da' });
  fill('farm', 'landcover', is('farmland'), { 'fill-color': '#f1ecd2' });
  fill('orchard', 'landcover', sub('orchard', 'vineyard'), { 'fill-color': '#e6eac6' });
  fill('grass', 'landcover', is('grass'), { 'fill-color': '#dfe9c3' });
  fill('scrub', 'landcover', sub('scrub', 'heath'), { 'fill-color': '#d3e0b4' });
  fill('wood', 'landcover', is('wood'), { 'fill-color': '#bcd6a4' });
  fill('rock', 'landcover', is('rock'), { 'fill-color': '#ddd8cd' });
  fill('sand', 'landcover', is('sand'), { 'fill-color': '#f4e6bd' });
  fill('ice', 'landcover', is('ice'), { 'fill-color': '#f3f9fb' });
  fill('wetland', 'landcover', is('wetland'), { 'fill-color': '#cfe3d3' });
  const hills = { id: 'hs', type: 'hillshade', source: 'hs', paint: { 'hillshade-exaggeration': 0.3, 'hillshade-shadow-color': '#4a4636', 'hillshade-accent-color': '#6b6650' } };

  const above = land.length; // from here on, drawn over the hills
  line('contour', 'contours', null, { 'line-color': '#a9713f', 'line-opacity': ['match', ['get', 'level'], 1, 0.6, 0.32], 'line-width': ['match', ['get', 'level'], 1, 1.2, 0.7] });
  land.at(-1).source = 'contours';
  fill('water', 'water', ['!=', ['get', 'brunnel'], 'tunnel'], { 'fill-color': '#9fcfe8' });
  line('stream', 'waterway', ['!=', ['get', 'brunnel'], 'tunnel'], { 'line-color': '#6fb3d6', 'line-width': wide(11, 0.6, 16, ['match', ['get', 'class'], 'river', 5, 2]) });
  line('park', 'park', is('national_park', 'nature_reserve', 'protected_area'), { 'line-color': '#4f8f4a', 'line-width': 1.6, 'line-opacity': 0.5, 'line-dasharray': [4, 2] });
  fill('house', 'building', null, { 'fill-color': '#d6cdc0', 'fill-outline-color': '#bfb4a4' }, { minzoom: 14 });

  const SMALL = is('minor', 'service'), MAIN = is('primary', 'secondary', 'tertiary'), BIG = is('motorway', 'trunk');
  const track = is('track'), path = ['all', is('path'), ['!', sub('platform', 'corridor', 'steps', 'ladder', 'footway', 'pedestrian', 'cycleway')]];
  line('small-edge', 'transportation', SMALL, { 'line-color': '#b9b0a2', 'line-width': wide(12, 1.2, 14, 3.4, 18, 16) }, { minzoom: 12 });
  line('main-edge', 'transportation', MAIN, { 'line-color': '#b08d4c', 'line-width': wide(8, 1.4, 12, 3.6, 14, 6, 18, 24) });
  line('big-edge', 'transportation', BIG, { 'line-color': '#a8622f', 'line-width': wide(6, 1.6, 12, 5, 14, 8, 18, 28) });
  line('small', 'transportation', SMALL, { 'line-color': '#ffffff', 'line-width': wide(12, 0.7, 14, 2.2, 18, 13) }, { minzoom: 12 });
  line('main', 'transportation', MAIN, { 'line-color': ['match', ['get', 'class'], 'tertiary', '#fff6cf', '#ffe38f'], 'line-width': wide(8, 0.7, 12, 2.2, 14, 4.2, 18, 20) });
  line('big', 'transportation', BIG, { 'line-color': '#f5b06a', 'line-width': wide(6, 0.8, 12, 3.4, 14, 6, 18, 24) });
  line('rail', 'transportation', is('rail', 'transit'), { 'line-color': '#8c857b', 'line-width': 1.4, 'line-dasharray': [3, 2] }, { minzoom: 11 });
  line('lift', 'transportation', is('aerialway'), { 'line-color': '#3c3c3c', 'line-width': 1.6 }, { minzoom: 11 });
  line('foot', 'transportation', ['all', is('path'), sub('footway', 'pedestrian', 'steps')], { 'line-color': '#8a7f73', 'line-width': 1.2, 'line-dasharray': [1.5, 1.5] }, { minzoom: 14, layout: { 'line-cap': 'butt' } });
  line('cycleway', 'transportation', ['all', is('path'), sub('cycleway')], { 'line-color': '#2b6fc4', 'line-width': wide(11, 1.2, 16, 3) }, { minzoom: 11 });
  line('track-edge', 'transportation', track, { 'line-color': '#fffaf0', 'line-width': wide(11, 2, 16, 6), 'line-opacity': 0.85 }, { minzoom: 11 });
  line('track', 'transportation', track, { 'line-color': '#93622c', 'line-width': wide(11, 1, 16, 2.8), 'line-dasharray': [5, 1.6] }, { minzoom: 11, layout: { 'line-cap': 'butt' } });
  line('path-edge', 'transportation', path, { 'line-color': '#fffaf0', 'line-width': wide(11, 2.2, 16, 6), 'line-opacity': 0.9 }, { minzoom: 11 });
  line('path', 'transportation', path, { 'line-color': ['match', ['to-string', ['get', 'mtb_scale']], ['0', '1'], '#2563b8', ['2', '3', '4', '5', '6'], '#a3172b', '#c2410c'], 'line-width': wide(11, 1.1, 16, 3), 'line-dasharray': [3, 1.2] }, { minzoom: 11, layout: { 'line-cap': 'butt' } });
  line('border', 'boundary', ['all', ['==', ['get', 'admin_level'], 2], ['!=', ['get', 'maritime'], 1]], { 'line-color': '#8f7d95', 'line-width': 1.6, 'line-dasharray': [4, 2, 1, 2] });

  const TEXT = ['coalesce', ['get', 'name:en'], ['get', 'name:latin'], ['get', 'name']];
  const name = (id, layer, filter, layout, color, more = {}) => names.push({
    id: `name-${id}`, type: 'symbol', source: 'osm', 'source-layer': layer, ...(filter ? { filter } : {}),
    layout: { 'text-field': TEXT, 'text-font': ['Noto Sans Regular'], 'text-size': 12, 'text-max-width': 8, ...layout },
    paint: { 'text-color': color, 'text-halo-color': 'rgba(255,252,243,.92)', 'text-halo-width': 1.6 }, ...more,
  });
  const along = { 'symbol-placement': 'line', 'text-max-angle': 35 };
  name('water', 'water_name', null, { 'text-font': ['Noto Sans Italic'] }, '#1f6a91');
  name('stream', 'waterway', null, { ...along, 'text-font': ['Noto Sans Italic'], 'text-size': 11 }, '#1f6a91', { minzoom: 13 });
  names.push({ id: 'name-contour', type: 'symbol', source: 'contours', 'source-layer': 'contours', minzoom: 12, filter: ['>', ['get', 'level'], 0], layout: { ...along, 'text-field': ['concat', ['number-format', ['get', 'ele'], {}], ' m'], 'text-font': ['Noto Sans Regular'], 'text-size': 10 }, paint: { 'text-color': '#8a5a2e', 'text-halo-color': 'rgba(255,252,243,.9)', 'text-halo-width': 1.4 } });
  name('road', 'transportation_name', is('primary', 'secondary', 'tertiary', 'minor'), { ...along, 'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name:latin'], ['get', 'name'], ['get', 'ref']], 'text-size': 11 }, '#5c5348', { minzoom: 13 });
  name('path', 'transportation_name', is('path', 'track'), { ...along, 'text-size': 12 }, '#7a2412', { minzoom: 13 });
  name('hamlet', 'place', is('hamlet', 'isolated_dwelling', 'neighbourhood', 'quarter', 'suburb'), { 'text-size': 11 }, '#5c5348', { minzoom: 13 });
  name('village', 'place', is('village'), { 'text-size': wide(10, 11, 15, 16) }, '#33302a', { minzoom: 10 });
  name('town', 'place', is('town', 'city'), { 'text-font': ['Noto Sans Bold'], 'text-size': wide(6, 11, 14, 20) }, '#26231e');
  name('country', 'place', is('country', 'state'), { 'text-font': ['Noto Sans Bold'], 'text-size': 13 }, '#6b5b70', { maxzoom: 8 });

  // Places to click. A place whose name doesn't fit still shows its sign.
  const key = ['case', sub(...SUBCLASSES), ['get', 'subclass'], ['get', 'class']];
  const signed = (id, layer, filter, icon, color, more, text = TEXT) => names.push({
    id, type: 'symbol', source: 'osm', 'source-layer': layer, filter,
    layout: {
      'icon-image': icon, 'icon-size': ['interpolate', ['linear'], ['zoom'], 12, 0.72, 15, 1], 'icon-padding': 1,
      'text-field': text, 'text-font': ['Noto Sans Regular'], 'text-size': 11.5, 'text-anchor': 'top', 'text-offset': [0, 1.05], 'text-max-width': 8, 'text-optional': true, ...more.layout,
    },
    paint: { 'text-color': color, 'text-halo-color': 'rgba(255,252,243,.92)', 'text-halo-width': 1.6 }, minzoom: more.minzoom,
  });
  for (const k of PLACES.slice().reverse()) signed(`place-${k.id}`, 'poi', ['in', key, ['literal', k.when]], `sign-${k.id}`, k.color, { minzoom: k.zoom });
  signed('place-peak', 'mountain_peak', is('peak', 'saddle', 'volcano'), 'sign-peak', PEAK.color, { minzoom: 11, layout: { 'symbol-sort-key': ['get', 'rank'] } },
    ['case', ['has', 'ele'], ['concat', ['coalesce', TEXT, ''], '\n', ['number-format', ['get', 'ele'], {}], ' m'], ['coalesce', TEXT, '']]);

  MAP_LAYERS.push(...land.map((l) => l.id));
  for (const l of names) (l.id.startsWith('place-') ? PLACE_LAYERS : l.id === 'name-contour' ? MAP_LAYERS : NAME_LAYERS).push(l.id);
  const kept = (list) => (plain ? list.filter((l) => l.source !== 'contours') : list);
  return { sources, glyphs, under: land.slice(0, above), hills, over: kept(land.slice(above)), names: kept(names) };
}

// Draws the round signs of the places when the map first asks for them.
function drawSigns(map) {
  map.on('styleimagemissing', ({ id }) => {
    const kind = [...PLACES, PEAK].find((k) => `sign-${k.id}` === id);
    if (!kind || map.hasImage(id)) return;
    const S = 3, size = 24, c = Object.assign(document.createElement('canvas'), { width: size * S, height: size * S }), g = c.getContext('2d');
    g.scale(S, S);
    g.beginPath(); g.arc(12, 12, 11, 0, 7); g.fillStyle = '#fff'; g.fill();
    g.beginPath(); g.arc(12, 12, 9.6, 0, 7); g.fillStyle = kind.color; g.fill();
    g.translate(12 - 6.2, 12 - 6.2); g.scale(12.4 / 15, 12.4 / 15);
    g.fillStyle = '#fff'; POI_SHAPES[kind.shape].forEach((d) => g.fill(new Path2D(d)));
    map.addImage(id, g.getImageData(0, 0, c.width, c.height), { pixelRatio: S });
  });
}
