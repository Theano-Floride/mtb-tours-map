'use strict';
{
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const length = (m) => (m < 1000 ? `${Math.max(10, Math.round(m / 10) * 10)} m` : `${(m / 1000).toFixed(1)} km`);
const coordText = ([lng, lat]) => `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
const tel = (n) => `tel:${String(n).replace(/[^\d+]/g, '')}`;
const mapsLink = ([lng, lat]) => `https://www.google.com/maps?q=${lat.toFixed(5)},${lng.toFixed(5)}`;
const remember = { get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* only a convenience */ } } };
const LAST = 'mtb-emergency-last', TEAM = 'mtb-emergency-team';

let areas = [];
let me = null;       // { at: [lng, lat], accuracy, from: 'gps' | 'map' | 'link', time }
let origin = null;   // where the ways out below start
let ways = [], chosen = 0, run = 0;
let hospitals = [];

// ---- signal ------------------------------------------------------------------------
function showNet() { const off = !navigator.onLine; $('#net').textContent = off ? 'No internet' : 'Online'; $('#net').classList.toggle('off', off); }
addEventListener('online', () => { showNet(); if (me) { if (!ways.length) findWays(); if (!hospitals.length) showHospitals(); } });
addEventListener('offline', showNet);
showNet();

// ---- phone numbers -----------------------------------------------------------------
function showNumbers(at) {
  const code = at && countryCoder.iso1A2Code(at), n = EMERGENCY_NUMBERS[code];
  const first = n?.[0] || '112', name = code && new Intl.DisplayNames(['en'], { type: 'region' }).of(code);
  $('#call').href = tel(first); $('#call').textContent = `Call ${first}`;
  const others = n ? [['Ambulance', n[1]], ['Police', n[2]], ['Fire', n[3]]].filter(([, v]) => v && v !== first) : [];
  $('#numbers').innerHTML = [...others, ...(EXTRA_NUMBERS[code] ?? [])].map(([label, v]) => `<a class="btn" href="${tel(v)}">${label} ${v}</a>`).join('');
  $('#country').textContent = !at ? '112 works in most countries. The numbers of the country show once your location is set.'
    : !n ? `We have no confirmed numbers for ${name ?? 'this place'}. 112 works from a mobile phone in most countries.`
      : `Numbers for ${name}. If your network has no signal, still try ${first}: the phone can use another network.`;
}

// ---- map ---------------------------------------------------------------------------
const outdoor = outdoorStyle('', { plain: true, tiles: 'area://osm/{z}/{x}/{y}', glyphs: 'area://font/{fontstack}/{range}' });
const view = new URLSearchParams(location.search), linked = view.get('at')?.split(',').map(Number);
const isPlace = (p) => p?.length === 2 && p.every(Number.isFinite) && Math.abs(p[0]) <= 85 && Math.abs(p[1]) <= 180;
const last = remember.get(LAST), seen = view.get('view')?.split(',').map(Number);
const map = new maplibregl.Map({
  container: 'map', preserveDrawingBuffer: true, attributionControl: false, dragRotate: false, pitchWithRotate: false, cooperativeGestures: false,
  style: { version: 8, glyphs: outdoor.glyphs, sources: outdoor.sources, layers: [...outdoor.under, ...outdoor.over, ...outdoor.names] },
  center: isPlace(seen) ? [seen[1], seen[0]] : last ?? [14, 45], zoom: isPlace(seen) || last ? 13 : 3,
});
map.touchZoomRotate.disableRotation();
drawSigns(map);
map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
const FC = (features) => ({ type: 'FeatureCollection', features });
const feature = (type, coordinates, properties = {}) => ({ type: 'Feature', properties, geometry: { type, coordinates } });
map.once('style.load', () => {
  for (const s of ['trail', 'ways', 'spots']) map.addSource(s, { type: 'geojson', data: FC([]) });
  const line = (id, source, filter, paint) => map.addLayer({ id, type: 'line', source, ...(filter ? { filter } : {}), layout: { 'line-join': 'round', 'line-cap': 'round' }, paint }, FIRST_NAME);
  line('trail', 'trail', null, { 'line-color': '#7a4fa3', 'line-width': 5, 'line-opacity': 0.7 });
  line('ways-case', 'ways', null, { 'line-color': '#ffffff', 'line-width': ['case', ['get', 'on'], 11, 7] });
  line('ways-other', 'ways', ['!', ['get', 'on']], { 'line-color': '#7d9a88', 'line-width': 4 });
  line('ways-on', 'ways', ['all', ['get', 'on'], ['!', ['get', 'off']]], { 'line-color': '#0a7d43', 'line-width': 7 });
  line('ways-off', 'ways', ['all', ['get', 'on'], ['get', 'off']], { 'line-color': '#0a7d43', 'line-width': 5, 'line-dasharray': [0.2, 1.8] });
  map.addLayer({ id: 'spots', type: 'circle', source: 'spots', paint: { 'circle-radius': ['get', 'r'], 'circle-color': ['get', 'color'], 'circle-stroke-color': '#fff', 'circle-stroke-width': 3 } });
  map.addLayer({ id: 'spot-names', type: 'symbol', source: 'spots', layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Bold'], 'text-size': 14, 'text-anchor': 'top', 'text-offset': [0, 0.9], 'text-allow-overlap': true }, paint: { 'text-color': '#07120c', 'text-halo-color': '#fff', 'text-halo-width': 2 } });
  draw();
});
const trailHere = () => me && areas.filter((a) => a.trail).map((a) => ({ ...a.trail, spot: TrailExits.along(a.trail.coords, me.at) })).filter((t) => t.spot?.away < 150).sort((a, b) => a.spot.away - b.spot.away)[0];
function draw() {
  if (!map.getSource('spots')) return;
  const trail = trailHere();
  map.getSource('trail').setData(FC(trail ? [feature('LineString', trail.coords.map((c) => c.slice(0, 2)))] : []));
  map.getSource('ways').setData(FC(ways.flatMap((w, i) => [
    ...(w.offPath > 5 ? [feature('LineString', w.line.slice(0, 2), { on: i === chosen, off: true })] : []),
    ...(w.line.length > (w.offPath > 5 ? 2 : 1) ? [feature('LineString', w.line.slice(w.offPath > 5 ? 1 : 0), { on: i === chosen, off: false })] : []),
  ])));
  map.getSource('spots').setData(FC([
    ...(trail?.exits ?? []).filter((x) => x.checked).map((x) => feature('Point', x.at, { r: 7, color: '#7a4fa3', name: x.name || 'Checked exit' })),
    ...ways.map((w, i) => feature('Point', w.end, { r: i === chosen ? 9 : 6, color: i === chosen ? '#0a7d43' : '#7d9a88', name: i === chosen ? 'Road' : '' })),
    ...(me ? [feature('Point', me.at, { r: 10, color: '#d92b2b', name: 'Location' })] : []),
  ]));
}
function fit() {
  if (!me) return;
  const b = new maplibregl.LngLatBounds(me.at, me.at);
  ways[chosen]?.line.forEach((c) => b.extend(c));
  map.fitBounds(b, { padding: 60, maxZoom: 15.5, duration: 0 });
}

// ---- location ----------------------------------------------------------------------
let watch = null, best = null, waiting = null;
function stopGps() { if (watch != null) navigator.geolocation.clearWatch(watch); watch = null; clearTimeout(waiting); waiting = null; }
function useGps() {
  setPicking(false);
  if (!navigator.geolocation) { $('#whereNote').textContent = 'This browser gives no location. Pick your spot on the map.'; return; }
  stopGps();
  best = null; origin = null;
  $('#whereNote').textContent = 'Finding your location. GPS works without signal, but needs open sky and up to a minute.';
  const settle = () => { if (best && !origin) setPlace(best); };
  watch = navigator.geolocation.watchPosition(({ coords: c }) => {
    const p = { at: [c.longitude, c.latitude], accuracy: Math.round(c.accuracy), from: 'gps', time: Date.now() };
    if (!origin) {
      if (!best || p.accuracy <= best.accuracy) best = p;
      if (best.accuracy <= 30) { clearTimeout(waiting); waiting = null; settle(); } else { waiting ??= setTimeout(() => { waiting = null; settle(); }, 8000); $('#where').textContent = coordText(best.at); }
      return;
    }
    follow(p);
  }, (e) => {
    if (origin) return;
    $('#whereNote').textContent = e.code === 1 ? 'The location is switched off for this page. Allow it in your browser, or pick your spot on the map.' : 'No location yet. Move to open sky, or pick your spot on the map.';
    if (e.code === 1) stopGps();
  }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 60000 });
}
function showPlace() {
  $('#where').textContent = coordText(me.at);
  $('#whereNote').textContent = { gps: `From GPS, give or take ${me.accuracy} m.`, map: 'Picked on the map.', link: 'This location was sent to you. The ways out and hospitals are for that place.' }[me.from];
}
function setPlace(p) {
  me = p; origin = p.at; ways = []; hospitals = []; chosen = 0;
  if (p.from !== 'link') remember.set(LAST, p.at);
  showPlace(); showNumbers(p.at); draw(); fit();
  ['#wa', '#pic', '#sms', '#copy'].forEach((b) => ($(b).disabled = false));
  $('#pic').disabled = true; // until the picture is ready
  findWays(); showHospitals();
}
// The rider moves: the dot follows, and the way is worked out again only when they left it.
function follow(p) {
  if (p.accuracy > 100 && p.accuracy > (me.accuracy ?? 0)) return;
  me = p;
  showPlace(); draw();
  const w = ways[chosen];
  if (!w) { if (TrailStats.dist(origin, p.at) > 300) setPlace(p); return; }
  const spot = TrailExits.along(w.line, p.at), left = Math.max(0, w.metres - spot.m);
  if (spot.away > Math.max(100, p.accuracy * 2)) { setPlace(p); return; }
  if ($('#left')) $('#left').textContent = left < 30 ? 'You have reached the road.' : `${length(left)} left to the road.`;
  makePicture();
}
function setPicking(on) {
  $('#pick').setAttribute('aria-pressed', on); $('#pick').textContent = on ? 'Now tap the map' : 'Pick on the map'; $('#map').classList.toggle('picking', on);
}
$('#gps').onclick = useGps;
$('#pick').onclick = () => { const on = $('#pick').getAttribute('aria-pressed') !== 'true'; setPicking(on); if (on) $('#map').scrollIntoView({ block: 'center' }); };
map.on('click', (e) => {
  if ($('#pick').getAttribute('aria-pressed') !== 'true') return;
  setPicking(false); stopGps();
  setPlace({ at: e.lngLat.wrap().toArray(), accuracy: null, from: 'map', time: Date.now() });
});

// ---- ways out ----------------------------------------------------------------------
async function findWays() {
  const mine = ++run, box = $('#ways');
  box.innerHTML = '<p class="sub">Looking for the ways out…</p>';
  let result = null;
  try { result = await TrailExits.wayOut(origin, Areas.readWays, Areas.dem); } catch (e) { console.error(e); }
  if (mine !== run) return;
  ways = result?.ways ?? []; chosen = 0;
  const parts = [];
  if (result?.missing) parts.push(`<p class="warn">${ways.length ? 'Part of the map around you could not be loaded, so a shorter way may be missing.' : 'The paths here are not saved on this phone and could not be loaded. Your coordinates above are still right: read them out on the phone, or send them by SMS when you have a mobile network.'} <button type="button" id="again">Try again</button></p>`);
  else if (!ways.length) parts.push(`<p class="warn">${result?.nearPath ? 'No way to an asphalt road was found within 8 km.' : 'There is no mapped path within 1 km.'} Call for help and send your location.</p>`);
  const trail = trailHere(), exits = (trail?.exits ?? []).filter((x) => x.checked).map((x) => ({ x, away: Math.abs(x.m - trail.spot.m) })).sort((a, b) => a.away - b.away).slice(0, 2);
  box.innerHTML = parts.join('') + ways.map((w, i) => `<button type="button" class="card" data-way="${i}" aria-pressed="${i === chosen}"><b>${w.metres < 30 ? 'You are at the road' : `${length(w.metres)} on foot, about ${w.minutes < 60 ? `${Math.max(1, w.minutes)} min` : `${Math.floor(w.minutes / 60)} h ${w.minutes % 60} min`}`}</b>
      <span class="sub">${[w.up != null && `↑ ${w.up} m ↓ ${w.down} m`, w.dirtAt != null && w.metres - w.dirtAt > 100 && `dirt road ${w.dirtAt < 30 ? 'here' : `after ${length(w.dirtAt)}`}, where a 4x4 may reach you`].filter(Boolean).join(' · ')}</span>
      ${w.offPath > 20 ? `<span class="sub">The first ${length(w.offPath)} have no mapped path (dotted line). Look for cliffs and streams.</span>` : ''}</button>`).join('')
    + (ways.length ? '<p id="left" style="font-weight:600"></p>' : '')
    + (exits.length ? `<div class="card"><b>Checked exits on ${esc(trail.name)}</b>${exits.map(({ x, away }) => `<span class="sub">${esc(x.name || 'Exit')}: ${length(away)} along the trail, ${x.m > trail.spot.m ? 'further on' : 'back'}${x.note ? `. ${esc(x.note)}` : ''}</span>`).join('')}</div>` : '');
  box.querySelectorAll('[data-way]').forEach((b) => (b.onclick = () => {
    chosen = +b.dataset.way;
    box.querySelectorAll('[data-way]').forEach((o) => o.setAttribute('aria-pressed', o === b));
    $('#left').textContent = '';
    draw(); fit(); makePicture();
  }));
  if ($('#again')) $('#again').onclick = findWays;
  draw(); fit(); makePicture();
}

// ---- hospitals ---------------------------------------------------------------------
let hospitalRun = 0;
async function showHospitals() {
  const mine = ++hospitalRun, at = origin, box = $('#hospitals');
  const stored = areas.filter((a) => Areas.inside(a, at)).flatMap((a) => a.hospitals).filter((h, i, l) => l.findIndex((o) => o.name === h.name) === i);
  box.innerHTML = '<p class="sub">Looking for hospitals…</p>';
  let list = stored, failed = false;
  if (!list.length) try { list = await Areas.findHospitals(at); } catch (e) { failed = true; }
  if (mine !== hospitalRun) return;
  hospitals = Areas.nearest(list, at);
  box.innerHTML = hospitals.map((h, i) => `<div class="card"><b>${esc(h.name)}</b><span class="sub">${length(h.away)} away in a straight line. ${h.emergency ? 'Has an emergency department.' : 'Not known if it has an emergency department.'}${i === 2 ? ' The nearest one we know has it.' : ''}</span>
    <div class="row">${h.phone ? `<a class="btn" href="${esc(tel(h.phone))}">Call</a>` : ''}<a class="btn" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=${h.at[1]},${h.at[0]}">Directions</a></div></div>`).join('')
    + (hospitals.length ? `<p class="sub">Ask ${$('#call').textContent.replace('Call ', '')} which hospital to go to. Directions need internet.</p>` : failed ? '<p class="warn">The hospitals could not be loaded without internet. <button type="button" id="hAgain">Try again</button></p>' : '<p class="warn">No hospital was found within 250 km.</p>');
  if ($('#hAgain')) $('#hAgain').onclick = showHospitals;
}

// ---- sending -----------------------------------------------------------------------
const pageLink = () => `${location.origin}${location.pathname}?at=${me.at[1].toFixed(5)},${me.at[0].toFixed(5)}`;
function message() {
  const w = ways[chosen], what = $('#what').value.trim(), time = new Date(me.time).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return ['EMERGENCY, mountain bikers need help.', what, `Location: ${coordText(me.at)}${me.accuracy ? ` (±${me.accuracy} m)` : ''} at ${time}`, mapsLink(me.at),
    ...(w && w.metres >= 30 ? [`Way out to the road: ${length(w.metres)} on foot, meeting the road at ${coordText(w.end)}`, mapsLink(w.end)] : []),
    `Map with the way out: ${pageLink()}`].filter(Boolean).join('\n');
}
const teamNumber = () => String(remember.get(TEAM) ?? '').replace(/^\s*00/, '').replace(/\D/g, '');
$('#wa').onclick = () => { window.open(`https://wa.me/${teamNumber()}?text=${encodeURIComponent(message())}`, '_blank', 'noopener'); };
$('#sms').onclick = () => { location.href = `sms:${/iPhone|iPad|Mac/.test(navigator.userAgent) ? '&' : '?'}body=${encodeURIComponent(message())}`; };
$('#copy').onclick = () => navigator.clipboard.writeText(message()).then(() => { $('#sendNote').textContent = 'Text copied.'; }, () => { $('#sendNote').textContent = message(); });
$('#team').value = remember.get(TEAM) ?? '';
$('#team').onchange = () => remember.set(TEAM, $('#team').value.trim());

// The picture is made ahead: phones allow sharing only right after a tap.
let picture = null, pictureTimer = null;
function makePicture() {
  picture = null; $('#pic').disabled = true;
  clearTimeout(pictureTimer);
  pictureTimer = setTimeout(() => {
    const make = () => {
      const src = map.getCanvas(), W = 1080, H = Math.round((W * src.height) / src.width), T = 210, B = 40;
      const c = Object.assign(document.createElement('canvas'), { width: W, height: T + H + B }), g = c.getContext('2d'), w = ways[chosen];
      g.fillStyle = '#d92b2b'; g.fillRect(0, 0, W, T);
      g.fillStyle = '#fff'; g.font = '700 44px system-ui, sans-serif'; g.fillText('EMERGENCY', 30, 58);
      g.font = '700 52px system-ui, sans-serif'; g.fillText(coordText(me.at), 30, 122);
      g.font = '400 32px system-ui, sans-serif'; g.fillText(w && w.metres >= 30 ? `Green line: ${length(w.metres)} on foot to the road at ${coordText(w.end)}` : 'Red dot: location', 30, 178, W - 60);
      g.drawImage(src, 0, T, W, H);
      g.fillStyle = '#07120c'; g.fillRect(0, T + H, W, B); g.fillStyle = '#fff'; g.font = '400 22px system-ui, sans-serif';
      g.fillText(`© OpenStreetMap contributors · ${new Date(me.time).toLocaleString('en-GB')}`, 30, T + H + 28);
      c.toBlob((blob) => { picture = new File([blob], 'emergency-location.jpg', { type: 'image/jpeg' }); $('#pic').disabled = false; }, 'image/jpeg', 0.88);
    };
    if (map.loaded() && !map.isMoving()) make(); else map.once('idle', make);
  }, 400);
}
$('#pic').onclick = async () => {
  if (!picture) return;
  if (navigator.canShare?.({ files: [picture] })) {
    try { await navigator.share({ files: [picture], text: message() }); } catch (e) { if (e.name !== 'AbortError') $('#sendNote').textContent = 'The picture could not be shared. Send the WhatsApp message instead: its link opens the same map.'; }
    return;
  }
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(picture), download: picture.name });
  document.body.append(a); a.click(); a.remove();
  $('#sendNote').textContent = 'The picture was downloaded. Attach it in WhatsApp.';
};

// ---- saving for no signal ----------------------------------------------------------
let saving = false;
async function save(area) {
  if (saving) return;
  saving = true;
  const note = $('#saveNote');
  document.querySelectorAll('#prep button').forEach((b) => (b.disabled = true));
  note.scrollIntoView({ block: 'center' });
  try {
    if (navigator.serviceWorker) await Promise.race([navigator.serviceWorker.ready, new Promise((_, no) => setTimeout(() => no(new Error('This page itself could not be saved. Reload it with a good connection')), 30000))]);
    const { bytes } = await Areas.save(area, (d, n) => { note.textContent = `Saving "${area.name}": ${Math.round((d / n) * 100)}%. Keep this page open.`; });
    note.textContent = `Saved "${area.name}" (${(bytes / 1e6).toFixed(1)} MB). To check it, switch on flight mode and open this page again.`;
  } catch (e) { note.textContent = `"${area.name}" was not saved: ${e.message}. Check your connection and try again.`; }
  saving = false;
  await showAreas();
  document.querySelectorAll('#prep button').forEach((b) => (b.disabled = false));
}
async function showAreas() {
  areas = await Areas.all();
  $('#areas').innerHTML = areas.map((a, i) => `<div class="card"><b>${esc(a.name)}</b><span class="sub">Saved on ${new Date(a.saved).toLocaleDateString('en-GB')} · ${(a.bytes / 1e6).toFixed(1)} MB</span><div class="row"><button type="button" data-update="${i}">Update</button><button type="button" data-remove="${i}">Remove</button></div></div>`).join('') || '<p class="sub">Nothing saved yet.</p>';
  $('#areas').querySelectorAll('[data-update]').forEach((b) => (b.onclick = () => {
    const a = areas[b.dataset.update], [w, s, e, n] = a.box, x = (w + e) / 2, y = (s + n) / 2;
    save({ id: a.id, name: a.name, trail: a.trail, points: a.trail?.coords ?? a.points ?? [[x, y]] });
  }));
  $('#areas').querySelectorAll('[data-remove]').forEach((b) => (b.onclick = async () => { b.disabled = true; await Areas.remove(areas[b.dataset.remove].id); showAreas(); }));
}
$('#saveHere').onclick = () => {
  const c = map.getCenter().wrap().toArray(), b = map.getBounds();
  if (map.getZoom() < 9) { $('#saveNote').textContent = 'Move the map to where you ride and zoom in first.'; return; }
  const name = map.queryRenderedFeatures({ layers: ['name-town', 'name-village', 'name-hamlet'] }).map((f) => ({ n: placeName(f.properties), d: TrailStats.dist(c, f.geometry.coordinates) })).filter((f) => f.n).sort((p, q) => p.d - q.d)[0]?.n;
  save({ id: `spot-${c.map((v) => v.toFixed(3)).join('_')}`, name: name ? `Around ${name}` : `Around ${coordText(c)}`, points: [[b.getWest(), b.getSouth()], [b.getEast(), b.getNorth()]] });
};
const script = (src) => new Promise((ok, no) => document.head.append(Object.assign(document.createElement('script'), { src, onload: ok, onerror: () => no(new Error('No connection')) })));
async function showTrails() {
  const box = $('#trails');
  box.innerHTML = '<p class="sub">Opening your trails…</p>';
  let list = (remember.get('mtb-trails.v1') ?? []).filter((t) => t.source !== 'sample'), problem = '';
  try {
    if (!window.supabase) await script('../lib/supabase.js?v=4');
    if (typeof loadGuideTrails === 'undefined') await script('../guide-trails.js?v=1');
    const db = supabase.createClient(SITE.supabaseUrl, SITE.supabaseKey), { data: { session } } = await db.auth.getSession();
    if (session) {
      const [own, plans] = await Promise.all([loadGuideTrails(db, 'id,name,country,region,coords,exits'), db.rpc('plan_trails_for_me')]);
      if (plans.error) throw plans.error;
      const known = new Set(own.map((t) => t.id)); // an agency that is also the guide has them already
      list = [...plans.data.filter((t) => !known.has(t.id)), ...own, ...list];
    } else problem = 'To see the trails of your account and of the tour plans shared with you, <a href="../profile/?signin" style="color:var(--lichen)">sign in</a> first.';
  } catch (e) { problem = 'Your account could not be reached. Only the trails in this browser are listed.'; }
  box.innerHTML = list.map((t, i) => `<div class="card"><b>${esc(t.name)}</b><span class="sub">${esc(t.region ?? '')}</span><div class="row"><button type="button" data-trail="${i}">Save for no signal</button></div></div>`).join('') + `<p class="sub">${problem || (list.length ? '' : 'No trails yet. They come from tour plans shared with you, and from the trail map.')}</p>`;
  box.querySelectorAll('[data-trail]').forEach((b) => (b.onclick = () => {
    const t = list[b.dataset.trail];
    save({ id: `trail-${t.id}`, name: t.name, points: t.coords, trail: { name: t.name, coords: t.coords, exits: t.exits ?? [] } });
  }));
}
$('#showTrails').onclick = showTrails;

// ---- start -------------------------------------------------------------------------
if (navigator.serviceWorker) navigator.serviceWorker.register('sw.js').catch((e) => console.error(e));
showNumbers(null);
showAreas().then(() => {
  if (isPlace(linked)) setPlace({ at: [linked[1], linked[0]], accuracy: null, from: 'link', time: Date.now() }); else if (!me) useGps();
});
}
