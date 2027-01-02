{
'use strict';
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();

// Level names and grade scale are first guesses, to confirm with the guide.
const LEVELS = [
  { id: 'beginner', name: 'Beginner', v: '--g1' },
  { id: 'intermediate', name: 'Intermediate', v: '--g2' },
  { id: 'advanced', name: 'Advanced', v: '--g3' },
  { id: 'expert', name: 'Expert', v: '--g4' },
];
const GRADES = ['', 'S0', 'S1', 'S2', 'S3', 'S4', 'S5'];
const TYPES = ['Downhill', 'Climb', 'Mixed'];
const SLOPE_COLORS = ['#a9d98f', '#f2d33d', '#f39a2b', '#e4572e', '#b0213a', '#5a0f2e'];
const slopeColor = (s) => SLOPE_COLORS[Math.min(5, Math.floor(Math.abs(s) / 5))];
const levelColor = (id) => css((LEVELS.find((l) => l.id === id) || LEVELS[0]).v);
const KEY = 'mtb-trails.v1', SKEY = 'mtb-trails.settings.v1';
// The map uses these up to zoom 13: finer ones have holes in places, which would show as deep pits.
const TERRARIUM = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';

const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { toast('Could not save in this browser: ' + e.message); return false; } },
};
// Trails live in the guide's account when one is signed in, otherwise in this browser.
// Both keep the same record: id, name, country, region, level, level_by_guide, grade, type, notes, source, coords, stats,
// exits (null until they are worked out).
let account = null; // the database connection of a signed-in guide or agency
// ?plan= in the address shows the trails of a tour plan, to look at only: nothing changed here is saved.
const planId = new URLSearchParams(location.search).get('plan');
if (planId) document.body.classList.add('of-plan');
let trails = [];
const localTrails = () => store.get(KEY, []).map((t) => ({
  country: '', region: '', ...t, exits: tidyExits(t.exits),
  // Trails from before the app worked out levels.
  level: t.level || TrailStats.suggestLevel(t.stats, t.type), level_by_guide: t.level_by_guide ?? !!t.level,
}));
const settings = Object.assign({ exag: 1.4, threshold: 3, smoothWindow: 40, view: 'outdoor' }, store.get(SKEY, {}));
let selId = null, profileHover = null;
const saveLocal = () => { if (!account && !planId) store.set(KEY, trails); };
const sel = () => trails.find((t) => t.id === selId);

// ---- saving ----------------------------------------------------------------------
const FIELDS = ['name', 'country', 'region', 'level', 'level_by_guide', 'grade', 'type', 'notes', 'source', 'coords', 'stats', 'exits'];
async function answer(query) {
  const { data, error } = await query;
  if (error) throw error;
  return data;
}
async function addTrail(record) {
  const t = Object.fromEntries(FIELDS.map((k) => [k, record[k] ?? '']));
  t.exits = tidyExits(record.exits);
  if (account) t.id = (await answer(account.from('guide_trails').insert(t).select('id').single())).id;
  else t.id = 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  trails.push(t);
  saveLocal();
  return t;
}
// Changes a trail and draws it again. When it can't be saved, the trail goes back to what it was.
async function changeTrail(t, fields, draw = render) {
  const before = Object.fromEntries(Object.keys(fields).map((k) => [k, t[k]]));
  Object.assign(t, fields);
  draw();
  try {
    if (account) await answer(account.from('guide_trails').update(fields).eq('id', t.id).select('id').single());
    saveLocal();
    return true;
  } catch (e) {
    Object.assign(t, before);
    draw();
    toast(`Could not save the change to "${t.name}". Check your connection and try again.`, 8000);
    return false;
  }
}
const levelFor = (t, stats, type) => (t.level_by_guide ? t.level : TrailStats.suggestLevel(stats, type));

// ---- elevation tiles -------------------------------------------------------------
async function fetchTile(z, x, y) {
  const r = await fetch(TERRARIUM.replace('{z}', z).replace('{x}', x).replace('{y}', y));
  if (!r.ok) return null;
  const bmp = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(256, 256) : Object.assign(document.createElement('canvas'), { width: 256, height: 256 });
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0);
  return ctx.getImageData(0, 0, 256, 256).data;
}
const dem = new TrailStats.DEM(fetchTile, TrailStats.DEFAULTS.demZoom);
const calcOpts = () => ({ threshold: +settings.threshold || 3, smoothWindow: +settings.smoothWindow || 0 });

// ---- toast -----------------------------------------------------------------------
let toastTimer;
function toast(msg, ms = 5000) {
  const t = $('#toast');
  t.textContent = msg; t.style.display = 'block';
  clearTimeout(toastTimer);
  if (ms) toastTimer = setTimeout(() => (t.style.display = 'none'), ms);
}

// ---- map -------------------------------------------------------------------------
const outdoor = outdoorStyle(TERRARIUM);
const map = new maplibregl.Map({
  container: 'map',
  style: {
    version: 8,
    glyphs: outdoor.glyphs,
    sources: {
      ...outdoor.sources,
      sat: { type: 'raster', tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'], tileSize: 256, maxzoom: 19, attribution: 'Imagery © Esri, Maxar, Earthstar Geographics' },
      topo: { type: 'raster', tiles: ['a', 'b', 'c'].map((s) => `https://${s}.tile.opentopomap.org/{z}/{x}/{y}.png`), tileSize: 256, maxzoom: 17, attribution: '© OpenStreetMap contributors, SRTM · © OpenTopoMap (CC-BY-SA)' },
      dem: { type: 'raster-dem', tiles: [TERRARIUM], encoding: 'terrarium', tileSize: 256, maxzoom: 13, attribution: 'Elevation: Terrain Tiles on AWS (Mapzen)' },
      hs: { type: 'raster-dem', tiles: [TERRARIUM], encoding: 'terrarium', tileSize: 256, maxzoom: 13 },
    },
    layers: [
      ...outdoor.under,
      { id: 'sat', type: 'raster', source: 'sat' },
      { id: 'topo', type: 'raster', source: 'topo' },
      outdoor.hills, ...outdoor.over, ...outdoor.names,
    ],
  },
  center: [8.31, 44.2], zoom: 12, pitch: 60, bearing: -20, maxPitch: 85,
});
drawSigns(map);
// After an animated move, this version of MapLibre keeps the ground height it guessed on the way. On a
// high mountain that leaves the camera underground, with nothing to see. Letting go of it here corrects it.
map.on('moveend', () => { if (map._elevationFreeze && !map.isEasing()) { map._elevationFreeze = false; map.triggerRepaint(); } });
map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right');
map.addControl(new maplibregl.TerrainControl({ source: 'dem', exaggeration: settings.exag }), 'top-right');
map.addControl(new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: true } }), 'top-right');
map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left');

const emptyFC = { type: 'FeatureCollection', features: [] };
// Not 'load', which waits for every picture tile and can take long on a slow connection.
map.once('style.load', () => {
  map.setTerrain({ source: 'dem', exaggeration: settings.exag });
  try { map.setSky({ 'sky-color': '#0a1a11', 'horizon-color': '#254633', 'fog-color': '#254633', 'sky-horizon-blend': 0.5, 'horizon-fog-blend': 0.6, 'fog-ground-blend': 0.7 }); } catch (e) { /* older engines */ }
  map.addSource('trails', { type: 'geojson', data: emptyFC });
  map.addSource('selslope', { type: 'geojson', data: emptyFC });
  map.addSource('exits', { type: 'geojson', data: emptyFC });
  map.addSource('ends', { type: 'geojson', data: emptyFC });
  map.addSource('cursor', { type: 'geojson', data: emptyFC });
  map.addLayer({ id: 'trails-case', type: 'line', source: 'trails', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': ['case', ['get', 'dark'], '#ffffff', '#111111'], 'line-width': 6, 'line-opacity': 0.75 } }, FIRST_NAME);
  map.addLayer({ id: 'trails-line', type: 'line', source: 'trails', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 3.5 } }, FIRST_NAME);
  map.addLayer({ id: 'exits-case', type: 'line', source: 'exits', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': 6, 'line-opacity': 0.9 } }, FIRST_NAME);
  map.addLayer({ id: 'exits-line', type: 'line', source: 'exits', layout: { 'line-join': 'round' }, paint: { 'line-color': EXIT_COLOR, 'line-width': 3.5, 'line-dasharray': [2, 1] } }, FIRST_NAME);
  map.addLayer({ id: 'sel-case', type: 'line', source: 'selslope', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': 10 } }, FIRST_NAME);
  map.addLayer({ id: 'sel-line', type: 'line', source: 'selslope', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 6 } }, FIRST_NAME);
  map.addLayer({ id: 'trails-hit', type: 'line', source: 'trails', paint: { 'line-color': '#000', 'line-opacity': 0, 'line-width': 16 } }, FIRST_NAME);
  map.addLayer({ id: 'ends', type: 'circle', source: 'ends', paint: { 'circle-radius': 7, 'circle-color': ['get', 'color'], 'circle-stroke-color': '#fff', 'circle-stroke-width': 2.5 } });
  map.addLayer({ id: 'cursor', type: 'circle', source: 'cursor', paint: { 'circle-radius': 8, 'circle-color': '#d3e67c', 'circle-stroke-color': '#fff', 'circle-stroke-width': 3 } });
  map.on('click', 'trails-hit', (e) => { if (!adding && !planner.on && !planner.placeAt(e.point)) select(e.features[0].properties.id, false); });
  map.on('mouseenter', 'trails-hit', () => { if (!planner.on) map.getCanvas().style.cursor = 'pointer'; });
  map.on('mouseleave', 'trails-hit', () => { if (!planner.on) map.getCanvas().style.cursor = ''; });
  setView(settings.view);
  refreshMap();
  if (trails.length) fitAll(false);
});

function refreshMap() {
  if (!map.getSource('trails')) return;
  map.getSource('trails').setData({
    type: 'FeatureCollection',
    features: trails.map((t) => ({ type: 'Feature', properties: { id: t.id, color: levelColor(t.level), dark: t.level === 'expert' }, geometry: { type: 'LineString', coordinates: t.coords.map((c) => [c[0], c[1]]) } })),
  });
  const t = planner.on ? null : sel(); // the route being drawn takes the place of the picked trail
  const p = t ? t.stats.profile : [];
  map.getSource('selslope').setData({
    type: 'FeatureCollection',
    features: p.slice(1).map((q, i) => ({ type: 'Feature', properties: { color: slopeColor((q[2] + p[i][2]) / 2) }, geometry: { type: 'LineString', coordinates: [[p[i][3], p[i][4]], [q[3], q[4]]] } })),
  });
  map.getSource('ends').setData({
    type: 'FeatureCollection',
    features: t ? [
      { type: 'Feature', properties: { color: '#2e9e4f' }, geometry: { type: 'Point', coordinates: t.coords[0].slice(0, 2) } },
      { type: 'Feature', properties: { color: '#d7263d' }, geometry: { type: 'Point', coordinates: t.coords[t.coords.length - 1].slice(0, 2) } },
    ] : [],
  });
  drawExits();
}
function bounds(list) {
  const b = new maplibregl.LngLatBounds();
  for (const t of list) for (const c of t.coords) b.extend([c[0], c[1]]);
  return b;
}
function fitAll(animate = true) {
  if (!trails.length) return;
  map.fitBounds(bounds(trails), { padding: 60, pitch: 55, duration: animate ? 1200 : 0, maxZoom: 15 });
}

// ---- reading files ---------------------------------------------------------------
function pickName(props, fallback) {
  for (const k of ['name', 'Name', 'NAME', 'title', 'Title', 'TITLE', 'trail_name', 'TRAIL_NAME']) if (props && typeof props[k] === 'string' && props[k].trim()) return props[k].trim();
  const k = props && Object.keys(props).find((k) => /name|title|naam|nome|nombre|onoma/i.test(k) && typeof props[k] === 'string' && props[k].trim());
  return k ? props[k].trim() : fallback;
}
async function readFiles(fileList) {
  const found = [], errors = [], parts = {};
  for (const f of fileList) {
    const ext = f.name.split('.').pop().toLowerCase();
    const base = f.name.replace(/\.[^.]+$/, '');
    try {
      if (ext === 'zip') {
        const r = await shp(await f.arrayBuffer());
        for (const fc of [].concat(r)) found.push({ src: f.name, label: fc.fileName || base, fc });
      } else if (ext === 'gpx' || ext === 'kml') {
        const xml = new DOMParser().parseFromString(await f.text(), 'text/xml');
        if (xml.querySelector('parsererror')) throw new Error('not valid XML');
        found.push({ src: f.name, label: base, fc: toGeoJSON[ext](xml) });
      } else if (ext === 'geojson' || ext === 'json') {
        const j = JSON.parse(await f.text());
        found.push({ src: f.name, label: base, fc: j.type === 'FeatureCollection' ? j : { type: 'FeatureCollection', features: [j.type === 'Feature' ? j : { type: 'Feature', properties: {}, geometry: j }] } });
      } else if (['shp', 'dbf', 'prj', 'cpg', 'shx'].includes(ext)) {
        (parts[base] ??= {})[ext] = ext === 'prj' || ext === 'cpg' ? await f.text() : await f.arrayBuffer();
      } else errors.push(`${f.name}: file type not supported`);
    } catch (e) { errors.push(`${f.name}: ${e.message}`); }
  }
  for (const [base, p] of Object.entries(parts)) {
    if (!p.shp) { errors.push(`${base}: the .shp file is missing`); continue; }
    if (!p.prj) errors.push(`${base}: no .prj file, so coordinates are read as plain longitude/latitude`);
    try { found.push({ src: base + '.shp', label: base, fc: await shp({ shp: p.shp, dbf: p.dbf, prj: p.prj, cpg: p.cpg }) }); }
    catch (e) { errors.push(`${base}.shp: ${e.message}`); }
  }
  const items = [];
  for (const { src, label, fc } of found) {
    const lines = (fc.features || []).filter((f) => f.geometry && /LineString|GeometryCollection/.test(f.geometry.type));
    if (!lines.length) errors.push(`${src}: no lines found (points and areas are skipped)`);
    lines.forEach((f, i) => items.push({ src, name: pickName(f.properties, lines.length > 1 ? `${label} ${i + 1}` : label), geometry: f.geometry, props: f.properties || {} }));
  }
  return { items, errors };
}

// Asks where the trails are. Answers { country, region }, or null when the guide cancels.
const placeDlg = $('#placeDlg');
const countryOptions = (chosen) => `<option value="">Choose a country</option>${COUNTRIES.map((c) => `<option value="${c.code}"${c.code === chosen ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}`;
const regionOptions = (country) => regionsIn(trails, country).map((r) => `<option value="${esc(r)}"></option>`).join('');
let lastPlace = { country: '', region: '' };
$('#pCountry').onchange = () => { $('#pRegion').value = ''; $('#pRegions').innerHTML = regionOptions($('#pCountry').value); };
$('#pCancel').onclick = () => placeDlg.close();
function askPlace(names) {
  $('#pTitle').textContent = names.length === 1 ? 'Where is this trail?' : `Where are these ${names.length} trails?`;
  $('#pNames').textContent = names.slice(0, 6).join(', ') + (names.length > 6 ? ` and ${names.length - 6} more` : '');
  $('#pCountry').innerHTML = countryOptions(lastPlace.country);
  $('#pRegions').innerHTML = regionOptions(lastPlace.country);
  $('#pRegion').value = lastPlace.region;
  return new Promise((resolve) => {
    let place = null;
    $('#placeForm').onsubmit = (e) => {
      e.preventDefault();
      const country = $('#pCountry').value, region = tidyRegion(trails, country, $('#pRegion').value);
      if (!region) { $('#pRegion').value = ''; $('#pRegion').reportValidity(); return; }
      place = lastPlace = { country, region };
      placeDlg.close();
    };
    placeDlg.onclose = () => resolve(place);
    placeDlg.showModal();
  });
}
const samePoint = (a, b) => a[0] === b[0] && a[1] === b[1];
const sameLine = (a, b) => a.length === b.length && samePoint(a[0], b[0]) && samePoint(a.at(-1), b.at(-1));

async function addItems(items, errors, place) {
  let added = 0, last = null;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const coords = TrailStats.lineCoords(it.geometry).map((c) => c.length > 2 && Number.isFinite(c[2]) ? [+c[0].toFixed(6), +c[1].toFixed(6), +c[2].toFixed(1)] : [+c[0].toFixed(6), +c[1].toFixed(6)]);
    if (coords.length < 2) { errors.push(`${it.name}: line has fewer than 2 points`); continue; }
    if (coords.some((c) => Math.abs(c[0]) > 180 || Math.abs(c[1]) > 85)) { errors.push(`${it.name}: coordinates are not longitude/latitude. Include the .prj file with the shapefile.`); continue; }
    const dup = trails.find((t) => sameLine(t.coords, coords));
    if (dup) { errors.push(`${it.name}: already in the library as "${dup.name}"`); continue; }
    toast(`Calculating ${i + 1} of ${items.length}: ${it.name}`, 0);
    try {
      const stats = await TrailStats.compute({ type: 'LineString', coordinates: coords }, dem, calcOpts(),
        (d, n) => toast(`Calculating ${i + 1} of ${items.length}: ${it.name}\nElevation tiles ${d} of ${n}`, 0));
      last = await addTrail({ ...place, name: it.name.slice(0, 200), level: TrailStats.suggestLevel(stats, stats.type), level_by_guide: false, type: stats.type, source: it.src.slice(0, 300), coords, stats });
      added++;
    } catch (e) { errors.push(`${it.name}: ${e.message}`); }
  }
  if (last) select(last.id, true);
  toast([`${added} trail${added === 1 ? '' : 's'} added.`, ...errors].join('\n'), errors.length ? 12000 : 4000);
  return last;
}
let busy = false;
async function handleFiles(files) {
  if (!files.length) return;
  if (placeDlg.open || busy) { toast('Finish adding the last files first.'); return; }
  busy = true;
  try {
    toast('Reading files…', 0);
    const [{ items, errors }] = await Promise.all([readFiles([...files]), ready]);
    if (!items.length) { toast(errors.join('\n') || 'No trails found.', 12000); return; }
    toast('', 1);
    const place = await askPlace(items.map((it) => it.name));
    if (place) await addItems(items, errors, place);
  } finally { busy = false; }
}
// Adds finished trails, from a library file or from this browser, and asks where they are if they don't say.
// Answers the ones that are now in the library.
async function addRecords(records) {
  const missing = records.filter((t) => !t.country || !t.region);
  const place = missing.length ? await askPlace(missing.map((t) => t.name)) : {};
  if (!place) return null;
  const done = [], failed = [];
  for (const [i, original] of records.entries()) {
    const record = { ...original };
    toast(`Saving ${i + 1} of ${records.length}: ${record.name}`, 0);
    if (trails.some((t) => sameLine(t.coords, record.coords))) { done.push(original); continue; }
    try {
      // Saved before holes in the elevation data were handled.
      if (record.stats.minEle < -1000) record.stats = await TrailStats.compute({ type: 'LineString', coordinates: record.coords }, dem, calcOpts());
      await addTrail({ ...record, ...(record.country && record.region ? {} : place), level: record.level || TrailStats.suggestLevel(record.stats, record.type), level_by_guide: record.level_by_guide ?? !!record.level });
      done.push(original);
    } catch (e) { failed.push(record.name); }
  }
  render();
  fitAll(true);
  toast(`${done.length} trail${done.length === 1 ? '' : 's'} in your library.${failed.length ? `\nNot saved: ${failed.join(', ')}. Check your connection and try again.` : ''}`, failed.length ? 12000 : 5000);
  return done;
}

// ---- library list ----------------------------------------------------------------
$('#fLevel').innerHTML = '<option value="*">All levels</option>' + LEVELS.map((l) => `<option value="${l.id}">${l.name}</option>`).join('');
const places = () => [...new Set(trails.filter((t) => t.country && t.region).map((t) => `${t.country}/${t.region}`))].sort();
const km = (m) => (m / 1000).toFixed(m < 10000 ? 1 : 0);
const m0 = (v) => Math.round(v).toLocaleString('en');
function renderList() {
  const q = $('#q').value.trim().toLowerCase(), fl = $('#fLevel').value, ft = $('#fType').value;
  const all = places(), chosen = all.includes($('#fPlace').value) ? $('#fPlace').value : '';
  $('#fPlace').innerHTML = '<option value="">All countries and regions</option>' + all.map((p) => `<option value="${esc(p)}"${p === chosen ? ' selected' : ''}>${esc(countryName(p.slice(0, 2)))}, ${esc(p.slice(3))}</option>`).join('');
  $('#fPlace').hidden = all.length < 2;
  const shown = trails.filter((t) => (!q || t.name.toLowerCase().includes(q)) && (fl === '*' || t.level === fl) && (!ft || t.type === ft) && (!chosen || `${t.country}/${t.region}` === chosen))
    .sort((a, b) => a.name.localeCompare(b.name));
  $('#list').innerHTML = shown.map((t) => `<li data-id="${esc(t.id)}" class="${t.id === selId ? 'sel' : ''}" tabindex="0">
    <span class="dot" style="background:${levelColor(t.level)}"></span><span class="nm">${esc(t.name)}</span><span class="km">${km(t.stats.distance)} km</span>
    <span class="meta">${LEVELS.find((l) => l.id === t.level)?.name ?? ''} · ${esc(t.type)}${t.grade ? ' · ' + esc(t.grade) : ''} · ↑ ${m0(t.stats.ascent)} m · ↓ ${m0(t.stats.descent)} m</span></li>`).join('')
    || `<li style="cursor:default"><span></span><span class="sub">${trails.length ? 'No trails match.' : 'No trails yet.'}</span></li>`;
  const tot = trails.reduce((s, t) => s + t.stats.distance, 0);
  $('#summary').textContent = trails.length ? `${trails.length} trail${trails.length === 1 ? '' : 's'} · ${km(tot)} km in total${shown.length !== trails.length ? ` · ${shown.length} shown` : ''}` : '';
}
$('#list').addEventListener('click', (e) => { const li = e.target.closest('li[data-id]'); if (li) select(li.dataset.id, true); });
$('#list').addEventListener('keydown', (e) => { const li = e.target.closest('li[data-id]'); if (li && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); select(li.dataset.id, true); } });
['#q', '#fLevel', '#fType', '#fPlace'].forEach((s) => $(s).addEventListener('input', renderList));

function select(id, fly) {
  if (selId !== id) { exitCard.remove(); setAdding(false); }
  selId = id;
  if (planner.on) renderList(); else render(); // while drawing, the list only shows where a trail is
  const t = sel();
  if (t && !t.exits && !searching.has(id)) suggestExits(t);
  if (t && fly) map.fitBounds(bounds([t]), { padding: 70, pitch: planner.on ? 0 : 60, duration: 1200, maxZoom: 16 });
}

// ---- trail sheet -----------------------------------------------------------------
const fig = (label, v, unit) => `<div><span>${label}</span><b class="fig-n">${v}<small>${unit}</small></b></div>`;
const slopeLegend = `<div class="legend">${SLOPE_COLORS.map((c, i) => `<span><i style="background:${c}"></i>${i * 5}${i < 5 ? '–' + (i * 5 + 5) : '+'}%</span>`).join('')}</div>`;
function renderSheet() {
  if (planner.on) { planner.render(); return; }
  const t = sel();
  if (!t) {
    $('#sheet').innerHTML = `<div class="empty"><h2>${trails.length ? 'Pick a trail' : planId ? 'No trails to show' : 'Add your first trail'}</h2>
      <p class="sub">${trails.length ? 'Click a trail on the map or in the list to see its profile and check its level.' : planId ? '' : 'Drop a shapefile, GPX or KML on the left. Distance, climbing, descent and slope are worked out from a terrain model, like Komoot does.'}</p>
      <div class="row"><button class="primary" id="bDraw" type="button">Draw a new route</button>${window.SAMPLE_TRAILS && !account && !trails.some((x) => x.source === 'sample') ? '<button id="bSample" type="button">Try with 2 sample trails</button>' : ''}</div></div>`;
    $('#bDraw').onclick = planner.open;
    if (planId) $('#sheet .row').hidden = true;
    const b = $('#bSample');
    if (b) b.onclick = () => addItems(SAMPLE_TRAILS.features.map((f) => ({ src: 'sample', name: f.properties.name, geometry: f.geometry })), [], { country: 'IT', region: 'Finale Ligure' });
    return;
  }
  const s = t.stats;
  const binRows = (arr, color) => {
    const max = Math.max(...arr, 1);
    return s.bins.map((b, i) => `<span>${b}${s.bins[i + 1] ? '–' + s.bins[i + 1] : '+'}%</span><b style="width:${(arr[i] / max) * 100}%;background:${SLOPE_COLORS[Math.min(5, i)]}"></b><span class="v">${km(arr[i])} km</span>`).join('');
  };
  $('#sheet').innerHTML = `
  <div class="head">
    <input id="tName" type="text" value="${esc(t.name)}" aria-label="Trail name">
    <div class="levels" role="group" aria-label="Trail level">${LEVELS.map((l) => `<button type="button" data-level="${l.id}" aria-pressed="${t.level === l.id}"><span class="dot" style="background:${levelColor(l.id)}"></span>${l.name}</button>`).join('')}</div>
  </div>
  <p class="note">${t.level_by_guide ? `Level set by you. ${TrailStats.suggestLevel(s, t.type) === t.level ? 'The slope gives the same.' : `From the slope it would be ${LEVELS.find((l) => l.id === TrailStats.suggestLevel(s, t.type)).name}.`} <button type="button" class="link" id="tAuto">Work it out from the slope again</button>` : 'Level worked out from the slope. Roots, rocks and jumps don’t show there, so pick another level if it rides harder or easier.'}</p>
  <div class="row">
    <label>Country <select id="tCountry">${countryOptions(t.country)}</select></label>
    <label>Region <input id="tRegion" type="text" maxlength="80" list="tRegions" value="${esc(t.region)}"><datalist id="tRegions">${regionOptions(t.country)}</datalist></label>
  </div>
  <div class="row">
    <label>Technical grade <select id="tGrade">${GRADES.map((g) => `<option ${g === t.grade ? 'selected' : ''} value="${g}">${g || '–'}</option>`).join('')}</select></label>
    <label>Type <select id="tType">${TYPES.map((g) => `<option ${g === t.type ? 'selected' : ''}>${g}</option>`).join('')}</select></label>
    <button type="button" id="tRev">Reverse direction</button>
    <button type="button" id="tZoom">Zoom to trail</button>
    <button type="button" id="tEdit">Change as a new route</button>
    <button type="button" id="tDel">Delete</button>
  </div>
  <div class="figs">
    ${fig('Distance', km(s.distance), 'km')}${fig('Ascent', '↑ ' + m0(s.ascent), 'm')}${fig('Descent', '↓ ' + m0(s.descent), 'm')}
    ${fig('Highest', m0(s.maxEle), 'm')}${fig('Lowest', m0(s.minEle), 'm')}
    ${fig('Downhill', km(s.downDist), 'km')}${fig('Uphill', km(s.upDist), 'km')}
    ${fig('Avg / max down', s.avgDownSlope.toFixed(0) + ' / ' + s.maxDownSlope.toFixed(0), '%')}
    ${fig('Avg / max up', s.avgUpSlope.toFixed(0) + ' / ' + s.maxUpSlope.toFixed(0), '%')}
  </div>
  <div class="prof"><canvas id="prof" aria-label="Elevation profile"></canvas><div id="readout"></div></div>
  ${slopeLegend}
  <section id="exits" aria-label="Emergency exits"></section>
  <div class="cols">
    <div><h3>Downhill distance by steepness</h3><div class="bars">${binRows(s.downBins)}</div>
      <h3 style="margin-top:12px">Uphill distance by steepness</h3><div class="bars">${binRows(s.upBins)}</div></div>
    <div><h3>Guide notes</h3><textarea id="tNotes" placeholder="Surface, hazards, best season, where to regroup">${esc(t.notes)}</textarea>
      <p class="note">From ${esc(t.source === 'sample' ? 'sample data (made-up line)' : t.source)}. Elevation from the terrain model, sampled every 10 m.${s.fileAscent != null ? ` The file's own elevation gives ↑ ${m0(s.fileAscent)} m / ↓ ${m0(s.fileDescent)} m.` : ''}</p></div>
  </div>`;
  $('#tName').onchange = (e) => { const name = e.target.value.trim().slice(0, 200); if (name) changeTrail(t, { name }); else renderSheet(); };
  $('#sheet .levels').onclick = (e) => { const b = e.target.closest('button[data-level]'); if (b) changeTrail(t, { level: b.dataset.level, level_by_guide: true }); };
  if ($('#tAuto')) $('#tAuto').onclick = () => changeTrail(t, { level: TrailStats.suggestLevel(t.stats, t.type), level_by_guide: false });
  $('#tCountry').onchange = $('#tRegion').onchange = () => {
    const country = $('#tCountry').value, region = tidyRegion(trails.filter((x) => x !== t), country, $('#tRegion').value);
    if (country && region) changeTrail(t, { country, region }); else toast('A trail needs a country and a region.');
  };
  $('#tGrade').onchange = (e) => changeTrail(t, { grade: e.target.value });
  $('#tType').onchange = (e) => changeTrail(t, { type: e.target.value, level: levelFor(t, t.stats, e.target.value) });
  $('#tNotes').onchange = (e) => changeTrail(t, { notes: e.target.value.slice(0, 5000) });
  $('#tZoom').onclick = () => map.fitBounds(bounds([t]), { padding: 70, pitch: 60, duration: 1200, maxZoom: 16 });
  $('#tEdit').onclick = () => planner.load(t.coords, `${t.name} (new)`);
  $('#tRev').onclick = async () => {
    exitCard.remove();
    const coords = t.coords.slice().reverse();
    try {
      const stats = await TrailStats.compute({ type: 'LineString', coordinates: coords }, dem, calcOpts());
      if (await changeTrail(t, { coords, stats, type: stats.type, level: levelFor(t, stats, stats.type), exits: t.exits && byPlace(t.exits.map((x) => ({ ...x, m: Math.max(0, Math.round(stats.distance - x.m)) }))) })) toast('Direction reversed.');
    } catch (e) { toast('Could not recalculate: ' + e.message); }
  };
  const del = $('#tDel');
  del.onclick = async () => {
    if (del.dataset.armed) {
      try { if (account) await answer(account.from('guide_trails').delete().eq('id', t.id)); }
      catch (e) { toast(`Could not delete "${t.name}". Check your connection and try again.`); return; }
      trails = trails.filter((x) => x.id !== t.id); selId = null; exitCard.remove(); setAdding(false); saveLocal(); render(); toast(`Deleted "${t.name}".`); return; }
    del.dataset.armed = '1'; del.textContent = 'Click again to delete'; del.style.borderColor = 'var(--g3)';
    setTimeout(() => { if (del.isConnected) { delete del.dataset.armed; del.textContent = 'Delete'; del.style.borderColor = ''; } }, 4000);
  };
  if (planId) $('#sheet').querySelectorAll('input, select, textarea, .levels button').forEach((c) => { c.disabled = true; });
  wireProfile();
}
function wireProfile() {
  const c = $('#prof');
  c.onmousemove = (e) => { const r = c.getBoundingClientRect(); profileHover = e.clientX - r.left; drawProfile(); };
  c.onmouseleave = () => { profileHover = null; drawProfile(); };
  drawProfile();
}

function nice(span, n) {
  const raw = span / n, p = 10 ** Math.floor(Math.log10(raw)), f = raw / p;
  return (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * p;
}
function drawProfile() {
  const c = $('#prof'), stats = planner.on ? planner.stats : sel()?.stats;
  if (!c || !stats) { map.getSource('cursor')?.setData(emptyFC); return; }
  const W = c.clientWidth, H = c.clientHeight, dpr = devicePixelRatio || 1;
  c.width = W * dpr; c.height = H * dpr;
  const g = c.getContext('2d');
  g.scale(dpr, dpr);
  const p = stats.profile, L = 46, Rm = 10, T = 10, B = 22;
  const dMax = p[p.length - 1][0];
  let lo = Math.min(...p.map((q) => q[1])), hi = Math.max(...p.map((q) => q[1]));
  const yStep = nice(Math.max(hi - lo, 20), 3);
  lo = Math.floor(lo / yStep) * yStep; hi = Math.ceil(hi / yStep) * yStep;
  const X = (d) => L + (d / dMax) * (W - L - Rm), Y = (e) => T + (1 - (e - lo) / (hi - lo)) * (H - T - B);
  const ink = getComputedStyle(c).color, mute = css('--mute'), line = css('--line');
  g.font = '12px Quicksand, sans-serif'; g.lineWidth = 1;
  g.fillStyle = mute; g.strokeStyle = line; g.textAlign = 'right'; g.textBaseline = 'middle';
  for (let e = lo; e <= hi + 0.01; e += yStep) { g.beginPath(); g.moveTo(L, Y(e)); g.lineTo(W - Rm, Y(e)); g.stroke(); g.fillText(m0(e) + ' m', L - 6, Y(e)); }
  const xStep = nice(dMax, W < 520 ? 4 : 8);
  g.textAlign = 'center'; g.textBaseline = 'top';
  for (let d = 0; d <= dMax + 0.01; d += xStep) g.fillText((d / 1000).toFixed(xStep < 1000 ? 1 : 0) + ' km', X(d), H - B + 6);
  for (let i = 1; i < p.length; i++) {
    g.fillStyle = slopeColor((p[i][2] + p[i - 1][2]) / 2);
    g.beginPath(); g.moveTo(X(p[i - 1][0]), Y(lo)); g.lineTo(X(p[i - 1][0]), Y(p[i - 1][1])); g.lineTo(X(p[i][0]) + 0.6, Y(p[i][1])); g.lineTo(X(p[i][0]) + 0.6, Y(lo)); g.closePath(); g.fill();
  }
  g.strokeStyle = ink; g.lineWidth = 1.5; g.beginPath();
  p.forEach((q, i) => (i ? g.lineTo(X(q[0]), Y(q[1])) : g.moveTo(X(q[0]), Y(q[1])))); g.stroke();
  let labelled = -99;
  if (!planner.on) (sel().exits ?? []).forEach((q, i) => {
    const x = X(Math.min(q.m, dMax));
    g.strokeStyle = '#fff'; g.lineWidth = 3; g.beginPath(); g.moveTo(x, T + 12); g.lineTo(x, H - B); g.stroke();
    g.strokeStyle = EXIT_COLOR; g.lineWidth = 1.5; g.stroke();
    if (x - labelled < 26) return;
    labelled = x;
    g.fillStyle = EXIT_COLOR; g.fillRect(x - 12, H - B - 16, 24, 16);
    g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'top'; g.fillText(`E${i + 1}`, x, H - B - 14);
  });
  const ro = $('#readout');
  let pt = null;
  if (profileHover != null && profileHover >= L && profileHover <= W - Rm) {
    const d = ((profileHover - L) / (W - L - Rm)) * dMax;
    pt = p.reduce((a, q) => (Math.abs(q[0] - d) < Math.abs(a[0] - d) ? q : a));
    g.strokeStyle = ink; g.lineWidth = 1; g.beginPath(); g.moveTo(X(pt[0]), T); g.lineTo(X(pt[0]), H - B); g.stroke();
    g.fillStyle = '#d3e67c'; g.beginPath(); g.arc(X(pt[0]), Y(pt[1]), 5, 0, 7); g.fill();
    ro.textContent = `${(pt[0] / 1000).toFixed(2)} km · ${m0(pt[1])} m · ${pt[2] > 0 ? '+' : ''}${pt[2].toFixed(0)}%`;
  } else ro.textContent = 'Hover the profile to find a point on the map';
  if (map.getSource('cursor')) map.getSource('cursor').setData(pt ? { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [pt[3], pt[4]] } } : emptyFC);
}
const profObs = new ResizeObserver(() => drawProfile());
profObs.observe($('#sheet'));

// ---- emergency exits -------------------------------------------------------------
// Suggested from the roads and paths of OpenStreetMap (exits.js) the first time a trail is opened, and corrected by the guide.
const EXIT_COLOR = '#0a7d43';
const searching = new Map(); // trail id → 'busy' or 'failed'
const exitMarkers = [];
const exitCard = new maplibregl.Popup({ closeButton: true, offset: 18, className: 'wp-popup', maxWidth: '300px' });
let adding = false; // the next click on the map sets an exit
const metres = (v) => (v < 1000 ? `${Math.round(v / 10) * 10} m` : `${(v / 1000).toFixed(1)} km`);
const isExit = (x) => x && Array.isArray(x.at) && x.at.length === 2 && x.at.every(Number.isFinite) && Number.isFinite(x.m)
  && Array.isArray(x.way) && x.way.every((c) => Array.isArray(c) && c.length === 2 && c.every(Number.isFinite));
const tidyExits = (list) => (Array.isArray(list) && list.every(isExit) ? list : null);
const byPlace = (list) => list.slice().sort((a, b) => a.m - b.m);
const saveExits = (t, exits) => changeTrail(t, { exits: byPlace(exits) }, drawExits);
const changeExit = (t, x, fields) => saveExits(t, t.exits.map((o) => (o === x ? { ...x, ...fields } : o)));

function exitText(x) {
  if (x.kind === 'own') return 'Added by you';
  if (x.kind === 'road') return 'A road reaches the trail';
  const paved = x.toRoad != null && x.toRoad - x.walk > 30 ? ` · paved road ${metres(x.toRoad)} away` : '';
  if (x.kind === 'dirt') return `A dirt road reaches the trail${paved}`;
  const hill = [x.up >= 10 && `↑ ${m0(x.up)} m`, x.down >= 10 && `↓ ${m0(x.down)} m`].filter(Boolean).join(' ');
  return `Walk ${metres(x.walk)} to a ${x.toRoad != null && !paved ? '' : 'dirt '}road${hill ? ` (${hill})` : ''}${paved}`;
}
async function suggestExits(t) {
  if (searching.get(t.id) === 'busy') return;
  searching.set(t.id, 'busy');
  drawExits();
  const { coords } = t;
  try {
    const found = await TrailExits.find(coords, planner.readTile, dem);
    searching.delete(t.id);
    if (!trails.includes(t)) return;
    if (t.coords !== coords) { if (t === sel()) suggestExits(t); return; } // turned around meanwhile
    const kept = (t.exits ?? []).filter((x) => x.checked || x.kind === 'own');
    await saveExits(t, [...kept, ...found.filter((x) => kept.every((k) => Math.abs(k.m - x.m) > 100))]);
  } catch (e) { searching.set(t.id, 'failed'); drawExits(); }
}
function setAdding(on) {
  adding = on;
  document.body.classList.toggle('adding', on);
  if ($('#xAdd')) { $('#xAdd').textContent = on ? 'Cancel' : 'Add an exit'; $('#xAdd').setAttribute('aria-pressed', on); }
}
function openExit(t, exit) {
  let x = exit;
  planner.closeCard();
  const box = document.createElement('div'), where = `${x.at[1].toFixed(5)}, ${x.at[0].toFixed(5)}`;
  box.className = 'wp-menu';
  const title = () => `Exit ${t.exits.indexOf(x) + 1}${x.name ? `: ${x.name}` : ''}`;
  box.innerHTML = `<strong></strong>
    <p>${exitText(x)}, ${metres(x.m)} from the start<br><span data-note></span></p>
    <p>${where} <button type="button" class="link" data-do="copy">Copy</button> · <a href="https://www.google.com/maps?q=${x.at[1]},${x.at[0]}" target="_blank" rel="noopener">Google Maps</a></p>
    <label class="tick"><input type="checkbox"${x.checked ? ' checked' : ''}> I have checked this exit</label>
    <div class="pair"><button type="button" data-do="edit">Name and note</button><button type="button" data-do="remove">Remove</button></div>`;
  const words = () => { box.querySelector('strong').textContent = title(); box.querySelector('[data-note]').textContent = x.note ?? ''; };
  words();
  const change = async (fields) => {
    const at = t.exits.indexOf(x), saving = changeExit(t, x, fields);
    x = t.exits[at]; words();
    await saving;
    x = t.exits.find((o) => samePoint(o.at, x.at)) ?? x; words();
  };
  const tick = box.querySelector('input');
  if (planId) { tick.disabled = true; box.querySelector('.pair').hidden = true; }
  tick.onchange = async () => { await change({ checked: tick.checked }); tick.checked = !!x.checked; };
  box.querySelector('[data-do=edit]').onclick = () => {
    $('#xTitle').textContent = title(); $('#xName').value = x.name ?? ''; $('#xNote').value = x.note ?? '';
    $('#exitForm').onsubmit = () => { change({ name: $('#xName').value.trim(), note: $('#xNote').value.trim() }); };
    $('#exitDlg').showModal();
  };
  box.querySelector('[data-do=copy]').onclick = () => navigator.clipboard.writeText(where).then(() => toast('Coordinates copied.', 2000), () => toast(where, 10000));
  box.querySelector('[data-do=remove]').onclick = () => { exitCard.remove(); saveExits(t, t.exits.filter((o) => o !== x)); };
  exitCard.setLngLat(x.at).setDOMContent(box).addTo(map);
  // Moves the map when the card doesn't fit.
  const c = exitCard.getElement().getBoundingClientRect(), v = $('#map').getBoundingClientRect(), top = $('.maptools').getBoundingClientRect().bottom + 8;
  map.panBy([Math.min(0, c.left - v.left - 8) || Math.max(0, c.right - v.right + 8), Math.min(0, c.top - top) || Math.max(0, c.bottom - v.bottom + 8)], { duration: 300 });
}
// The exits of the picked trail: on the map, in the sheet and on the profile.
function drawExits() {
  const t = planner.on ? null : sel(), exits = t?.exits ?? [];
  exitMarkers.splice(0).forEach((m) => m.remove());
  map.getSource('exits')?.setData({ type: 'FeatureCollection', features: exits.filter((x) => x.way.length > 1).map((x) => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: x.way } })) });
  exits.forEach((x, i) => {
    const el = Object.assign(document.createElement('button'), { type: 'button', className: `exit${x.checked ? '' : ' unchecked'}`, textContent: `E${i + 1}` });
    el.addEventListener('click', (e) => { e.stopPropagation(); openExit(t, x); });
    exitMarkers.push(new maplibregl.Marker({ element: el }).setLngLat(x.at).addTo(map));
    el.setAttribute('aria-label', `Emergency exit ${i + 1}: ${exitText(x)}`);
  });
  const box = $('#exits');
  if (!box || !t) return;
  const state = searching.get(t.id), total = t.stats.distance, gap = TrailExits.longestGap(exits, total);
  box.innerHTML = `<div class="row" style="margin-top:0"><h3 style="margin:0">Emergency exits</h3>
      <button type="button" id="xAdd" aria-pressed="false">Add an exit</button>
      <button type="button" id="xAgain"${state === 'busy' ? ' disabled' : ''}>Suggest again</button></div>
    ${state === 'busy' ? '<p class="note" role="status">Looking for roads and paths near the trail…</p>' : ''}
    ${state === 'failed' ? '<p class="note warn" role="status">The exits could not be worked out. Check your connection, then press “Suggest again”.</p>' : ''}
    ${exits.length ? `<ol class="exits">${exits.map((x, i) => `<li><button type="button" data-exit="${i}"><b>E${i + 1}</b><span>${esc(x.name || exitText(x))}<small>${metres(x.m)} from the start${x.name ? ` · ${exitText(x)}` : ''} · ${x.checked ? 'checked' : 'not checked yet'}${x.note ? ` · ${esc(x.note)}` : ''}</small></span></button></li>`).join('')}</ol>
    <p class="note">Longest part without an exit: ${metres(gap[1] - gap[0])}, from ${(gap[0] / 1000).toFixed(1)} to ${(gap[1] / 1000).toFixed(1)} km.</p>`
    : !state && t.exits ? '<p class="note warn">No road or path out was found within 2 km on foot. If you know one, add it.</p>' : ''}
    <p class="note">Suggested from OpenStreetMap, which can be wrong or out of date: a road may be gated or washed out. Check each exit on the ground before you rely on it.</p>`;
  $('#xAdd').onclick = () => {
    setAdding(!adding);
    if (!adding) return;
    toast('Click the trail where the exit is.', 6000);
    if (matchMedia('(max-width: 820px)').matches) $('#mapwrap').scrollIntoView({ behavior: 'smooth' });
  };
  $('#xAgain').onclick = () => suggestExits(t);
  box.querySelectorAll('[data-exit]').forEach((b) => (b.onclick = () => {
    const x = exits[b.dataset.exit];
    if (matchMedia('(max-width: 820px)').matches) $('#mapwrap').scrollIntoView({ behavior: 'smooth' });
    map.jumpTo({ center: x.at, zoom: Math.max(map.getZoom(), 14) });
    openExit(t, x);
  }));
  setAdding(adding);
  drawProfile();
}
map.on('click', (e) => {
  if (!adding) return;
  setTimeout(() => { // after the other listeners, which leave this click alone while `adding` is on
    const t = sel(), spot = t && TrailExits.along(t.coords, e.lngLat.toArray());
    const near = Math.max(50, ((40075016.7 * Math.cos((e.lngLat.lat * Math.PI) / 180)) / (512 * 2 ** map.getZoom())) * 25);
    if (!spot || spot.away > near) { toast('That is not on the trail. Click the trail where the exit is.'); return; }
    setAdding(false);
    const x = { at: spot.at, m: spot.m, kind: 'own', walk: 0, toRoad: null, up: null, down: null, way: [], name: '', note: '', checked: true };
    saveExits(t, [...(t.exits ?? []), x]);
    openExit(t, x);
  });
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && adding) setAdding(false); });

function render() { renderList(); renderSheet(); refreshMap(); }

// ---- upload, map tools, library import/export, settings ---------------------------
const drop = $('#drop');
drop.onclick = () => $('#file').click();
drop.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('#file').click(); } };
$('#file').onchange = (e) => { handleFiles(e.target.files); e.target.value = ''; };
['dragenter', 'dragover'].forEach((ev) => document.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach((ev) => document.addEventListener(ev, (e) => { e.preventDefault(); if (ev === 'drop' || !e.relatedTarget) drop.classList.remove('over'); }));
document.addEventListener('drop', (e) => { if (!planId) handleFiles(e.dataTransfer.files); });

// The map underneath: our own outdoor map, satellite pictures or OpenTopoMap. OpenTopoMap has its own names.
const VIEWS = { outdoor: '#bMap', sat: '#bSat', topo: '#bTopo' };
function setView(view) {
  settings.view = view; store.set(SKEY, settings);
  const show = (ids, on) => ids.forEach((id) => map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none'));
  show(MAP_LAYERS, view === 'outdoor'); show(['sat'], view === 'sat'); show(['topo'], view === 'topo'); show(NAME_LAYERS, view !== 'topo');
  map.setPaintProperty('hs', 'hillshade-exaggeration', view === 'outdoor' ? 0.3 : 0.2);
  for (const [v, id] of Object.entries(VIEWS)) $(id).setAttribute('aria-pressed', v === view);
  planner.viewChanged();
}
for (const [v, id] of Object.entries(VIEWS)) $(id).onclick = () => setView(v);
$('#bEmergency').onclick = (e) => { const c = map.getCenter(); e.currentTarget.href = `../emergency/?view=${c.lat.toFixed(4)},${c.lng.toFixed(4)}`; };
$('#bAll').onclick = () => fitAll(true);

// ---- drawing new routes ----------------------------------------------------------
const planner = createRoutePlanner({
  map, dem, calcOpts, toast, esc, km, m0, fig, legend: slopeLegend, wireProfile, drawProfile,
  ownTrails: () => trails, view: () => settings.view,
  taken: () => adding,
  changed: () => { profileHover = null; exitCard.remove(); setAdding(false); render(); $('#bPlan').setAttribute('aria-pressed', planner.on); if (!planner.on) map.setTerrain({ source: 'dem', exaggeration: settings.exag }); },
  async save({ name, coords }) {
    if (placeDlg.open || busy) { toast('Finish adding the last trails first.'); return; }
    busy = true;
    try {
      await ready;
      const place = await askPlace([name]);
      if (!place) return;
      planner.close();
      if (await addItems([{ src: 'a route drawn on the map', name, geometry: { type: 'LineString', coordinates: coords } }], [], place)) planner.clear();
      else planner.open();
    } finally { busy = false; }
  },
});
$('#bPlan').onclick = () => { if (planner.on) planner.close(); else planner.open(); };
wirePlaceSearch(map, $('#find'), toast);

$('#bExport').onclick = () => {
  const blob = new Blob([JSON.stringify({ app: 'mtb-trail-map', version: 1, exported: new Date().toString(), trails }, null, 1)], { type: 'application/json' });
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: 'trail-library.json' });
  document.body.append(a); a.click(); a.remove();
};
$('#bImport').onclick = () => $('#importFile').click();
$('#importFile').onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try {
    const j = JSON.parse(await f.text());
    const incoming = (j.trails || []).filter((t) => t && t.name && TYPES.includes(t.type) && Array.isArray(t.coords) && t.coords.length > 1 && t.stats?.profile);
    if (!incoming.length) { toast('No trails found in that file.'); return; }
    await ready;
    await addRecords(incoming);
  } catch (err) { toast('Could not read that library file: ' + err.message); }
};

const dlg = $('#dlg');
$('#bSettings').onclick = () => { $('#sExag').value = settings.exag; $('#sThr').value = settings.threshold; $('#sSm').value = settings.smoothWindow; dlg.showModal(); };
$('#sExag').oninput = (e) => { settings.exag = +e.target.value; store.set(SKEY, settings); if (map.getTerrain()) map.setTerrain({ source: 'dem', exaggeration: settings.exag }); };
$('#bRecalc').onclick = async () => {
  const thr = parseFloat($('#sThr').value), sm = parseFloat($('#sSm').value);
  if (!(thr >= 0 && thr <= 50) || !(sm >= 0 && sm <= 500)) { toast('Threshold must be 0–50 m and smoothing 0–500 m.'); return; }
  settings.threshold = thr; settings.smoothWindow = sm; store.set(SKEY, settings); dlg.close();
  let failed = 0;
  for (let i = 0; i < trails.length; i++) {
    const t = trails[i];
    toast(`Recalculating ${i + 1} of ${trails.length}: ${t.name}`, 0);
    try { const s = await TrailStats.compute({ type: 'LineString', coordinates: t.coords }, dem, calcOpts()); s.type = t.type; if (!await changeTrail(t, { stats: s, level: levelFor(t, s, t.type) })) failed++; } catch (e) { failed++; }
  }
  toast(failed ? `${failed} of ${trails.length} trails kept their old numbers.` : 'All trails recalculated.');
};

// ---- account ---------------------------------------------------------------------
const note = (html) => { $('#acct').innerHTML = html; };
function showAccount(isAgency) {
  // Trails added in the browser before signing in. The samples stay behind.
  const waiting = localTrails().filter((t) => t.source !== 'sample');
  note(`Saved to your account. Only you see them${isAgency ? ', and guides you share a tour plan with. <a href="../planner/">Plan a tour with them</a>' : '.'}${waiting.length ? `<button type="button" id="bMove">Move ${waiting.length} ${waiting.length === 1 ? 'trail' : 'trails'} from this browser to my account</button>` : ''}`);
  if (waiting.length) $('#bMove').onclick = async () => {
    if (busy) return;
    busy = true;
    try {
      const moved = await addRecords(waiting);
      if (moved) store.set(KEY, store.get(KEY, []).filter((t) => !moved.some((m) => m.id === t.id)));
    } finally { busy = false; }
    showAccount(isAgency);
  };
}
// A plan's trails come from someone else's account, so nothing but numbers may reach the page from their stats.
const numbersOnly = (v) => (Array.isArray(v) ? v.map(numbersOnly) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, numbersOnly(x)])) : typeof v === 'number' ? v : null);
async function start() {
  note('Opening your trails…');
  try {
    const db = supabase.createClient(SITE.supabaseUrl, SITE.supabaseKey);
    const { data: { session } } = await db.auth.getSession();
    if (planId) {
      const [plan] = session ? await answer(db.rpc('get_tour_plan', { plan: planId })) : [];
      trails = (plan?.trails ?? []).map((t) => ({ ...t, stats: numbersOnly(t.stats), exits: tidyExits(t.exits) }));
      if (plan) note(`Trails of the tour plan <b>${esc(plan.title)}</b>. <a href="../plan/?id=${esc(plan.id)}">Back to the plan</a>`);
      else note(session ? 'This plan was deleted, or it is not shared with you any more. <a href="../profile/">My profile</a>' : '<a href="../profile/?signin">Sign in</a> to see the trails of this plan.');
      render();
      if (map.getSource('trails')) fitAll(false);
      return;
    }
    const [guide, agency] = session ? await Promise.all(['guides', 'agencies'].map((table) =>
      answer(db.from(table).select('id').eq('id', session.user.id).maybeSingle()))) : [];
    if (guide || agency) {
      trails = await loadGuideTrails(db, ['id', ...FIELDS].join());
      account = db;
      showAccount(Boolean(agency));
    } else {
      trails = localTrails();
      note(`Saved in this browser only. ${session ? '<a href="../profile/">Add a guide or agency profile</a>' : '<a href="../profile/?signin">Sign in as a guide or agency</a>'} to keep them in your account.`);
    }
  } catch (e) {
    trails = planId ? [] : localTrails();
    note(planId ? 'Could not open the plan. Check your connection and reload the page.' : 'Could not reach your account, so this shows only the trails saved in this browser. Reload the page to try again.');
  }
  render();
  if (map.getSource('trails')) fitAll(false);
}
const ready = start();
}
