{
'use strict';
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();

// Level names and grade scale are first guesses, to confirm with the guide.
const LEVELS = [
  { id: '', name: 'Not set', v: '--g0' },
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
const TERRARIUM = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';

const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { toast('Could not save in this browser: ' + e.message); return false; } },
};
let trails = store.get(KEY, []);
const settings = Object.assign({ exag: 1.4, threshold: 3, smoothWindow: 40, base: 'sat' }, store.get(SKEY, {}));
let selId = null, profileHover = null;
const save = () => store.set(KEY, trails);
const sel = () => trails.find((t) => t.id === selId);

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
const map = new maplibregl.Map({
  container: 'map',
  style: {
    version: 8,
    sources: {
      sat: { type: 'raster', tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'], tileSize: 256, maxzoom: 19, attribution: 'Imagery © Esri, Maxar, Earthstar Geographics' },
      topo: { type: 'raster', tiles: ['a', 'b', 'c'].map((s) => `https://${s}.tile.opentopomap.org/{z}/{x}/{y}.png`), tileSize: 256, maxzoom: 17, attribution: '© OpenStreetMap contributors, SRTM · © OpenTopoMap (CC-BY-SA)' },
      dem: { type: 'raster-dem', tiles: [TERRARIUM], encoding: 'terrarium', tileSize: 256, maxzoom: 15, attribution: 'Elevation: Terrain Tiles on AWS (Mapzen)' },
      hs: { type: 'raster-dem', tiles: [TERRARIUM], encoding: 'terrarium', tileSize: 256, maxzoom: 15 },
    },
    layers: [
      { id: 'sat', type: 'raster', source: 'sat', layout: { visibility: settings.base === 'sat' ? 'visible' : 'none' } },
      { id: 'topo', type: 'raster', source: 'topo', layout: { visibility: settings.base === 'topo' ? 'visible' : 'none' } },
      { id: 'hs', type: 'hillshade', source: 'hs', paint: { 'hillshade-exaggeration': 0.2 } },
    ],
  },
  center: [8.31, 44.2], zoom: 12, pitch: 60, bearing: -20, maxPitch: 85,
});
map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right');
map.addControl(new maplibregl.TerrainControl({ source: 'dem', exaggeration: settings.exag }), 'top-right');
map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left');

const emptyFC = { type: 'FeatureCollection', features: [] };
map.on('load', () => {
  map.setTerrain({ source: 'dem', exaggeration: settings.exag });
  try { map.setSky({ 'sky-color': '#0a1a11', 'horizon-color': '#254633', 'fog-color': '#254633', 'sky-horizon-blend': 0.5, 'horizon-fog-blend': 0.6, 'fog-ground-blend': 0.7 }); } catch (e) { /* older engines */ }
  map.addSource('trails', { type: 'geojson', data: emptyFC });
  map.addSource('selslope', { type: 'geojson', data: emptyFC });
  map.addSource('ends', { type: 'geojson', data: emptyFC });
  map.addSource('cursor', { type: 'geojson', data: emptyFC });
  map.addLayer({ id: 'trails-case', type: 'line', source: 'trails', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': ['case', ['get', 'dark'], '#ffffff', '#111111'], 'line-width': 6, 'line-opacity': 0.75 } });
  map.addLayer({ id: 'trails-line', type: 'line', source: 'trails', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 3.5 } });
  map.addLayer({ id: 'sel-case', type: 'line', source: 'selslope', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': 10 } });
  map.addLayer({ id: 'sel-line', type: 'line', source: 'selslope', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 6 } });
  map.addLayer({ id: 'trails-hit', type: 'line', source: 'trails', paint: { 'line-color': '#000', 'line-opacity': 0, 'line-width': 16 } });
  map.addLayer({ id: 'ends', type: 'circle', source: 'ends', paint: { 'circle-radius': 7, 'circle-color': ['get', 'color'], 'circle-stroke-color': '#fff', 'circle-stroke-width': 2.5 } });
  map.addLayer({ id: 'cursor', type: 'circle', source: 'cursor', paint: { 'circle-radius': 8, 'circle-color': '#d3e67c', 'circle-stroke-color': '#fff', 'circle-stroke-width': 3 } });
  map.on('click', 'trails-hit', (e) => select(e.features[0].properties.id, false));
  map.on('mouseenter', 'trails-hit', () => (map.getCanvas().style.cursor = 'pointer'));
  map.on('mouseleave', 'trails-hit', () => (map.getCanvas().style.cursor = ''));
  refreshMap();
  if (trails.length) fitAll(false);
});

function refreshMap() {
  if (!map.getSource('trails')) return;
  map.getSource('trails').setData({
    type: 'FeatureCollection',
    features: trails.map((t) => ({ type: 'Feature', properties: { id: t.id, color: levelColor(t.level), dark: t.level === 'expert' }, geometry: { type: 'LineString', coordinates: t.coords.map((c) => [c[0], c[1]]) } })),
  });
  const t = sel();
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

async function addItems(items, errors = []) {
  let added = 0;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const coords = TrailStats.lineCoords(it.geometry).map((c) => c.length > 2 && Number.isFinite(c[2]) ? [+c[0].toFixed(6), +c[1].toFixed(6), +c[2].toFixed(1)] : [+c[0].toFixed(6), +c[1].toFixed(6)]);
    if (coords.length < 2) { errors.push(`${it.name}: line has fewer than 2 points`); continue; }
    if (coords.some((c) => Math.abs(c[0]) > 180 || Math.abs(c[1]) > 85)) { errors.push(`${it.name}: coordinates are not longitude/latitude. Include the .prj file with the shapefile.`); continue; }
    const dup = trails.find((t) => t.coords.length === coords.length && t.coords[0][0] === coords[0][0] && t.coords[0][1] === coords[0][1]);
    if (dup) { errors.push(`${it.name}: already in the library as "${dup.name}"`); continue; }
    toast(`Calculating ${i + 1} of ${items.length}: ${it.name}`, 0);
    try {
      const stats = await TrailStats.compute({ type: 'LineString', coordinates: coords }, dem, calcOpts(),
        (d, n) => toast(`Calculating ${i + 1} of ${items.length}: ${it.name}\nElevation tiles ${d} of ${n}`, 0));
      const t = { id: 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name: it.name, level: '', grade: '', type: stats.type, notes: '', source: it.src, added: Date.now(), coords, stats };
      trails.push(t);
      added++;
      selId = t.id;
    } catch (e) { errors.push(`${it.name}: ${e.message}`); }
  }
  save();
  render();
  if (added) { const t = sel(); if (t) map.fitBounds(bounds([t]), { padding: 70, pitch: 60, duration: 1200, maxZoom: 16 }); }
  toast([`${added} trail${added === 1 ? '' : 's'} added.`, ...errors].join('\n'), errors.length ? 12000 : 4000);
}
async function handleFiles(files) {
  if (!files.length) return;
  toast('Reading files…', 0);
  const { items, errors } = await readFiles([...files]);
  await addItems(items, errors);
}

// ---- library list ----------------------------------------------------------------
$('#fLevel').innerHTML = '<option value="*">All levels</option>' + LEVELS.map((l) => `<option value="${l.id}">${l.name}</option>`).join('');
const km = (m) => (m / 1000).toFixed(m < 10000 ? 1 : 0);
const m0 = (v) => Math.round(v).toLocaleString('en');
function renderList() {
  const q = $('#q').value.trim().toLowerCase(), fl = $('#fLevel').value, ft = $('#fType').value;
  const shown = trails.filter((t) => (!q || t.name.toLowerCase().includes(q)) && (fl === '*' || t.level === fl) && (!ft || t.type === ft))
    .sort((a, b) => a.name.localeCompare(b.name));
  $('#list').innerHTML = shown.map((t) => `<li data-id="${esc(t.id)}" class="${t.id === selId ? 'sel' : ''}" tabindex="0">
    <span class="dot" style="background:${levelColor(t.level)}"></span><span class="nm">${esc(t.name)}</span><span class="km">${km(t.stats.distance)} km</span>
    <span class="meta">${esc(t.type)}${t.grade ? ' · ' + esc(t.grade) : ''} · ↑ ${m0(t.stats.ascent)} m · ↓ ${m0(t.stats.descent)} m</span></li>`).join('')
    || `<li style="cursor:default"><span></span><span class="sub">${trails.length ? 'No trails match.' : 'No trails yet.'}</span></li>`;
  const tot = trails.reduce((s, t) => s + t.stats.distance, 0);
  $('#summary').textContent = trails.length ? `${trails.length} trail${trails.length === 1 ? '' : 's'} · ${km(tot)} km in total${shown.length !== trails.length ? ` · ${shown.length} shown` : ''}` : '';
}
$('#list').addEventListener('click', (e) => { const li = e.target.closest('li[data-id]'); if (li) select(li.dataset.id, true); });
$('#list').addEventListener('keydown', (e) => { const li = e.target.closest('li[data-id]'); if (li && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); select(li.dataset.id, true); } });
['#q', '#fLevel', '#fType'].forEach((s) => $(s).addEventListener('input', renderList));

function select(id, fly) {
  selId = id;
  render();
  const t = sel();
  if (t && fly) map.fitBounds(bounds([t]), { padding: 70, pitch: 60, duration: 1200, maxZoom: 16 });
}

// ---- trail sheet -----------------------------------------------------------------
function renderSheet() {
  const t = sel();
  if (!t) {
    $('#sheet').innerHTML = `<div class="empty"><h2>${trails.length ? 'Pick a trail' : 'Add your first trail'}</h2>
      <p class="sub">${trails.length ? 'Click a trail on the map or in the list to see its profile and set its level.' : 'Drop a shapefile, GPX or KML on the left. Distance, climbing, descent and slope are worked out from a terrain model, like Komoot does.'}</p>
      ${window.SAMPLE_TRAILS && !trails.some((x) => x.source === 'sample') ? '<div class="row"><button class="primary" id="bSample" type="button">Try with 2 sample trails</button></div>' : ''}</div>`;
    const b = $('#bSample');
    if (b) b.onclick = () => addItems(SAMPLE_TRAILS.features.map((f) => ({ src: 'sample', name: f.properties.name, geometry: f.geometry })));
    return;
  }
  const s = t.stats;
  const fig = (label, v, unit) => `<div><span>${label}</span><b class="fig-n">${v}<small>${unit}</small></b></div>`;
  const binRows = (arr, color) => {
    const max = Math.max(...arr, 1);
    return s.bins.map((b, i) => `<span>${b}${s.bins[i + 1] ? '–' + s.bins[i + 1] : '+'}%</span><b style="width:${(arr[i] / max) * 100}%;background:${SLOPE_COLORS[Math.min(5, i)]}"></b><span class="v">${km(arr[i])} km</span>`).join('');
  };
  $('#sheet').innerHTML = `
  <div class="head">
    <input id="tName" type="text" value="${esc(t.name)}" aria-label="Trail name">
    <div class="levels" role="group" aria-label="Trail level">${LEVELS.map((l) => `<button type="button" data-level="${l.id}" aria-pressed="${t.level === l.id}"><span class="dot" style="background:${levelColor(l.id)}"></span>${l.name}</button>`).join('')}</div>
  </div>
  <div class="row">
    <label>Technical grade <select id="tGrade">${GRADES.map((g) => `<option ${g === t.grade ? 'selected' : ''} value="${g}">${g || '–'}</option>`).join('')}</select></label>
    <label>Type <select id="tType">${TYPES.map((g) => `<option ${g === t.type ? 'selected' : ''}>${g}</option>`).join('')}</select></label>
    <button type="button" id="tRev">Reverse direction</button>
    <button type="button" id="tZoom">Zoom to trail</button>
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
  <div class="legend">${SLOPE_COLORS.map((c, i) => `<span><i style="background:${c}"></i>${i * 5}${i < 5 ? '–' + (i * 5 + 5) : '+'}%</span>`).join('')}</div>
  <div class="cols">
    <div><h3>Downhill distance by steepness</h3><div class="bars">${binRows(s.downBins)}</div>
      <h3 style="margin-top:12px">Uphill distance by steepness</h3><div class="bars">${binRows(s.upBins)}</div></div>
    <div><h3>Guide notes</h3><textarea id="tNotes" placeholder="Surface, hazards, best season, where to regroup">${esc(t.notes)}</textarea>
      <p class="note">From ${esc(t.source === 'sample' ? 'sample data (made-up line)' : t.source)}. Elevation from the terrain model, sampled every 10 m.${s.fileAscent != null ? ` The file's own elevation gives ↑ ${m0(s.fileAscent)} m / ↓ ${m0(s.fileDescent)} m.` : ''}</p></div>
  </div>`;
  $('#tName').onchange = (e) => { t.name = e.target.value.trim() || t.name; save(); renderList(); };
  $('#sheet .levels').onclick = (e) => { const b = e.target.closest('button[data-level]'); if (!b) return; t.level = b.dataset.level; save(); render(); };
  $('#tGrade').onchange = (e) => { t.grade = e.target.value; save(); renderList(); };
  $('#tType').onchange = (e) => { t.type = e.target.value; save(); renderList(); };
  $('#tNotes').onchange = (e) => { t.notes = e.target.value; save(); };
  $('#tZoom').onclick = () => map.fitBounds(bounds([t]), { padding: 70, pitch: 60, duration: 1200, maxZoom: 16 });
  $('#tRev').onclick = async () => {
    t.coords.reverse();
    try { t.stats = await TrailStats.compute({ type: 'LineString', coordinates: t.coords }, dem, calcOpts()); t.stats.type = t.type; save(); render(); toast('Direction reversed.'); }
    catch (e) { t.coords.reverse(); toast('Could not recalculate: ' + e.message); }
  };
  const del = $('#tDel');
  del.onclick = () => {
    if (del.dataset.armed) { trails = trails.filter((x) => x.id !== t.id); selId = null; save(); render(); toast(`Deleted "${t.name}".`); return; }
    del.dataset.armed = '1'; del.textContent = 'Click again to delete'; del.style.borderColor = 'var(--g3)';
    setTimeout(() => { if (del.isConnected) { delete del.dataset.armed; del.textContent = 'Delete'; del.style.borderColor = ''; } }, 4000);
  };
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
  const c = $('#prof'), t = sel();
  if (!c || !t) return;
  const W = c.clientWidth, H = c.clientHeight, dpr = devicePixelRatio || 1;
  c.width = W * dpr; c.height = H * dpr;
  const g = c.getContext('2d');
  g.scale(dpr, dpr);
  const p = t.stats.profile, L = 46, Rm = 10, T = 10, B = 22;
  const dMax = p[p.length - 1][0];
  let lo = Math.min(...p.map((q) => q[1])), hi = Math.max(...p.map((q) => q[1]));
  const yStep = nice(Math.max(hi - lo, 20), 3);
  lo = Math.floor(lo / yStep) * yStep; hi = Math.ceil(hi / yStep) * yStep;
  const X = (d) => L + (d / dMax) * (W - L - Rm), Y = (e) => T + (1 - (e - lo) / (hi - lo)) * (H - T - B);
  const ink = getComputedStyle(c).color, mute = css('--mute'), line = css('--line');
  g.font = '12px Barlow, sans-serif'; g.lineWidth = 1;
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

function render() { renderList(); renderSheet(); refreshMap(); }

// ---- upload, map tools, library import/export, settings ---------------------------
const drop = $('#drop');
drop.onclick = () => $('#file').click();
drop.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('#file').click(); } };
$('#file').onchange = (e) => { handleFiles(e.target.files); e.target.value = ''; };
['dragenter', 'dragover'].forEach((ev) => document.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach((ev) => document.addEventListener(ev, (e) => { e.preventDefault(); if (ev === 'drop' || !e.relatedTarget) drop.classList.remove('over'); }));
document.addEventListener('drop', (e) => handleFiles(e.dataTransfer.files));

function setBase(b) {
  settings.base = b; store.set(SKEY, settings);
  map.setLayoutProperty('sat', 'visibility', b === 'sat' ? 'visible' : 'none');
  map.setLayoutProperty('topo', 'visibility', b === 'topo' ? 'visible' : 'none');
  $('#bSat').setAttribute('aria-pressed', b === 'sat'); $('#bTopo').setAttribute('aria-pressed', b === 'topo');
}
$('#bSat').onclick = () => setBase('sat');
$('#bTopo').onclick = () => setBase('topo');
$('#bSat').setAttribute('aria-pressed', settings.base === 'sat'); $('#bTopo').setAttribute('aria-pressed', settings.base === 'topo');
$('#bAll').onclick = () => fitAll(true);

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
    const incoming = (j.trails || []).filter((t) => t && t.id && Array.isArray(t.coords) && t.stats);
    let n = 0;
    for (const t of incoming) if (!trails.some((x) => x.id === t.id)) { trails.push(t); n++; }
    save(); render(); fitAll(true);
    toast(`${n} trail${n === 1 ? '' : 's'} imported${incoming.length - n ? `, ${incoming.length - n} already here` : ''}.`);
  } catch (err) { toast('Could not read that library file: ' + err.message); }
};

const dlg = $('#dlg');
$('#bSettings').onclick = () => { $('#sExag').value = settings.exag; $('#sThr').value = settings.threshold; $('#sSm').value = settings.smoothWindow; dlg.showModal(); };
$('#sExag').oninput = (e) => { settings.exag = +e.target.value; store.set(SKEY, settings); if (map.getTerrain()) map.setTerrain({ source: 'dem', exaggeration: settings.exag }); };
$('#bRecalc').onclick = async () => {
  const thr = parseFloat($('#sThr').value), sm = parseFloat($('#sSm').value);
  if (!(thr >= 0 && thr <= 50) || !(sm >= 0 && sm <= 500)) { toast('Threshold must be 0–50 m and smoothing 0–500 m.'); return; }
  settings.threshold = thr; settings.smoothWindow = sm; store.set(SKEY, settings); dlg.close();
  for (let i = 0; i < trails.length; i++) {
    const t = trails[i];
    toast(`Recalculating ${i + 1} of ${trails.length}: ${t.name}`, 0);
    try { const s = await TrailStats.compute({ type: 'LineString', coordinates: t.coords }, dem, calcOpts()); s.type = t.type; t.stats = s; } catch (e) { /* keep old numbers */ }
  }
  save(); render(); toast('All trails recalculated.');
};

render();
}
