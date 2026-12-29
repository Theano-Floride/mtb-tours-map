'use strict';
/* Draws new routes on the trail map: click to add points, and the line follows paths and roads
   (router.js). The map page passes in what they share; see the end of app.js for the call. */
function createRoutePlanner({ map, dem, calcOpts, toast, esc, km, m0, fig, legend, wireProfile, drawProfile, ownTrails, view, save, changed, taken }) {
  const $ = (s) => document.querySelector(s);
  const DRAFT = 'mtb-route-draft.v1';
  const STYLES = [['trails', 'Trails'], ['tracks', 'Dirt roads'], ['roads', 'Paved roads']];
  const WAY_COLORS = { 'My trails': '#d3e67c', Trail: '#4cc47c', 'Dirt road': '#d9a35b', 'Cycle path': '#5fa3f7', Footpath: '#c792e8', Road: '#adc2b0', 'Straight line': '#f2606c' };
  const PACE = { climb: 400, down: 10, flat: 15 }; // m of climbing per hour, km/h, km/h: the tour planner's Intermediate
  const EMPTY = { type: 'FeatureCollection', features: [] };

  // ---- ways from OpenStreetMap ---------------------------------------------------------
  let template = null; // where the tiles are now; it changes when the map data is updated
  async function get(url) {
    const r = await fetch(url);
    if (r.status === 404 || r.status === 204) return null;
    if (!r.ok) throw new Error(`Map data answered ${r.status}`);
    return r;
  }
  async function readTile(z, x, y) {
    template ??= get(OSM_TILES).then((r) => r.json()).then((j) => j.tiles[0]);
    const url = await template.catch((e) => { template = null; throw e; });
    const r = await get(url.replace('{z}', z).replace('{x}', x).replace('{y}', y));
    return r ? TrailRouter.decodeWays(VT, await r.arrayBuffer()) : [];
  }
  const router = new TrailRouter.Router(readTile);

  // ---- the route -----------------------------------------------------------------------
  // A point is { at: [lng, lat], name, straight, line }. `name`: the place it was picked at. `straight`: ride to it in a straight line.
  // `line`: ride to it along this exact line (a saved trail that is being changed).
  let points = [], style = 'trails', name = '';
  let past = [], future = [];
  let on = false, follow = true, run = 0, working = false;
  let legs = [], stats = null, coords = [];
  let cache = new Map(), ownKey = '';
  const markers = [];
  const popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 18, className: 'wp-popup' });
  // The bar with Undo gives way to an open card, and the map moves when the card doesn't fit.
  popup.on('close', () => $('#mapwrap').classList.remove('card-open'));
  function openCard(at, box) {
    popup.setLngLat(at).setDOMContent(box).addTo(map);
    $('#mapwrap').classList.add('card-open');
    const c = popup.getElement().getBoundingClientRect(), m = $('#map').getBoundingClientRect(), top = $('.maptools').getBoundingClientRect().bottom + 8;
    const x = Math.min(0, c.left - m.left - 8) || Math.max(0, c.right - m.right + 8), y = Math.min(0, c.top - top) || Math.max(0, c.bottom - m.bottom + 8);
    if (x || y) map.panBy([x, y], { duration: 300 });
  }

  const round = (c) => [+c[0].toFixed(6), +c[1].toFixed(6)];
  const same = (a, b) => a[0] === b[0] && a[1] === b[1];
  const metresOf = (line) => line.slice(1).reduce((s, c, i) => s + TrailStats.dist(line[i], c), 0);

  function store() {
    try { localStorage.setItem(DRAFT, JSON.stringify({ points, style, name })); } catch (e) { /* the draft is only a convenience */ }
  }
  function change(next, nextStyle = style) {
    past.push({ points, style }); past = past.slice(-100); future = [];
    points = next; style = nextStyle;
    update();
  }
  function step(from, to) {
    if (!from.length) return;
    to.push({ points, style });
    ({ points, style } = from.pop());
    update();
  }
  const undo = () => step(past, future), redo = () => step(future, past);

  // A new point goes onto the closest path, when there is one about where the rider clicked.
  // A named place stays where it is unless a path passes right by it.
  async function placed(at, name) {
    if (name) {
      const spot = follow && await router.snap(at, 40).catch(() => null);
      return { at: round(spot ? spot.lngLat : at), name, ...(follow ? {} : { straight: true }) };
    }
    if (!follow) return { at: round(at), straight: true };
    const metresPerPixel = (40075016.7 * Math.cos((at[1] * Math.PI) / 180)) / (512 * 2 ** map.getZoom());
    try {
      const spot = await router.snap(at, Math.min(400, Math.max(40, metresPerPixel * 18)));
      if (spot) return { at: round(spot.lngLat) };
    } catch (e) { /* the leg reports it */ }
    return { at: round(at) };
  }
  // Clicks are handled one after the other, so fast clicking keeps its order.
  let queue = Promise.resolve();
  const inTurn = (work) => (queue = queue.then(work).catch((e) => toast('Could not change the route: ' + e.message)));
  // The leg after a moved or new point no longer follows a fixed line.
  const loose = (p) => (p?.line ? { at: p.at, name: p.name } : p);
  const add = (at, name) => inTurn(async () => {
    setWorking(true);
    change([...points, await placed(at, name)]);
  });
  const move = (p, at) => inTurn(async () => {
    setWorking(true);
    const spot = await placed(at), i = points.indexOf(p);
    if (i < 0) return update();
    change(points.map((q, k) => (k === i ? { at: spot.at, straight: p.straight } : k === i + 1 ? loose(q) : q)));
  });
  const insert = (p, at, name) => inTurn(async () => { // before point p
    setWorking(true);
    const spot = await placed(at, name), i = points.indexOf(p);
    if (i < 0) return update();
    change([...points.slice(0, i), { at: spot.at, name, straight: p.straight }, loose(p), ...points.slice(i + 1)]);
  });
  const remove = (p) => {
    const i = points.indexOf(p);
    change(points.filter((q) => q !== p).map((q) => (q === points[i + 1] ? loose(q) : q)));
  };
  const reversed = () => points.map((_, k) => {
    const i = points.length - 1 - k, after = points[i + 1]; // the leg to `after` is now ridden to point i
    return { at: points[i].at, name: points[i].name, ...(after?.straight ? { straight: true } : {}), ...(after?.line ? { line: after.line.slice().reverse() } : {}) };
  });

  const STRAIGHT = (a, b, problem) => ({ coords: [a, b], parts: [{ way: null, metres: TrailStats.dist(a, b) }], problem });
  function leg(a, p) {
    if (p.line) return { coords: p.line, parts: [{ way: { kind: 'own' }, metres: metresOf(p.line) }] };
    if (p.straight || same(a.at, p.at)) return STRAIGHT(a.at, p.at);
    const k = [a.at, p.at, style].join();
    if (!cache.has(k)) {
      const mine = cache;
      cache.set(k, router.route(a.at, p.at, style).catch((e) => {
        if (!(e instanceof TrailRouter.RouteError)) mine.delete(k); // no connection: try again next time
        return STRAIGHT(a.at, p.at, e.code ?? 'offline');
      }));
    }
    return cache.get(k);
  }

  async function update() {
    const mine = ++run;
    popup.remove();
    store();
    setWorking(points.length > 1);
    drawMarkers(); controls();
    if (points.length < 2) { legs = []; coords = []; stats = null; drawLine(); show(); return; }
    const found = await Promise.all(points.slice(1).map((p, i) => leg(points[i], p)));
    if (mine !== run) return;
    legs = found;
    coords = [];
    for (const l of legs) for (const c of l.coords) { const r = round(c); if (!coords.length || !same(coords.at(-1), r)) coords.push(r); }
    drawLine();
    let result = null, problem = '';
    if (coords.length > 1) {
      try { result = await TrailStats.compute({ type: 'LineString', coordinates: coords }, dem, calcOpts()); }
      catch (e) { problem = e.message; }
    }
    if (mine !== run) return;
    stats = result;
    setWorking(false);
    show(problem);
  }

  // ---- on the map ----------------------------------------------------------------------
  const WAYS = ['osm-case', 'osm-track', 'osm-path']; // over pictures, where our own map doesn't show them
  const LAYERS = ['plan-case', 'plan-line', 'plan-straight', 'plan-hit'];
  function prepareMap() {
    if (map.getSource('plan')) return;
    map.addSource('plan', { type: 'geojson', data: EMPTY });
    const line = (id, source, filter, paint, more = {}) => map.addLayer({ id, type: 'line', source, filter, layout: { 'line-join': 'round', 'line-cap': 'round' }, paint, ...more }, 'trails-case');
    const ways = { 'source-layer': 'transportation', minzoom: 12 };
    const path = ['all', ['==', ['get', 'class'], 'path'], ['!', ['in', ['get', 'subclass'], ['literal', ['platform', 'corridor', 'steps', 'ladder']]]], ['!=', ['get', 'access'], 'no']];
    const track = ['all', ['==', ['get', 'class'], 'track'], ['!=', ['get', 'access'], 'no']];
    line('osm-case', 'osm', ['any', path, track], { 'line-color': '#07120c', 'line-width': 4, 'line-opacity': 0.55 }, ways);
    line('osm-track', 'osm', track, { 'line-color': WAY_COLORS['Dirt road'], 'line-width': 2 }, ways);
    line('osm-path', 'osm', path, { 'line-color': WAY_COLORS.Trail, 'line-width': 2 }, ways);
    // Above the saved trails, which stay visible under the route.
    const top = (id, filter, paint) => map.addLayer({ id, type: 'line', source: 'plan', filter, layout: { 'line-join': 'round', 'line-cap': 'round' }, paint }, FIRST_NAME);
    top('plan-case', ['has', 'leg'], { 'line-color': '#07120c', 'line-width': 9 });
    top('plan-line', ['!', ['get', 'straight']], { 'line-color': '#d3e67c', 'line-width': 5 });
    top('plan-straight', ['get', 'straight'], { 'line-color': '#d3e67c', 'line-width': 4, 'line-dasharray': [1, 2] });
    top('plan-hit', ['has', 'leg'], { 'line-color': '#000', 'line-opacity': 0, 'line-width': 22 });
  }
  function viewChanged() {
    if (!map.getSource('plan')) return;
    LAYERS.forEach((l) => map.setLayoutProperty(l, 'visibility', on ? 'visible' : 'none'));
    WAYS.forEach((l) => map.setLayoutProperty(l, 'visibility', on && view() !== 'outdoor' ? 'visible' : 'none'));
  }
  function drawLine() {
    map.getSource('plan')?.setData({
      type: 'FeatureCollection',
      features: legs.flatMap(({ coords: c, parts, joined = [false, false] }, i) => {
        const line = (piece, straight) => (piece.length > 1 ? [{ type: 'Feature', properties: { leg: i, straight }, geometry: { type: 'LineString', coordinates: piece } }] : []);
        if (parts.every((p) => !p.way)) return line(c, true);
        const from = joined[0] ? 1 : 0, to = c.length - (joined[1] ? 1 : 0);
        return [...line(c.slice(0, from + 1), true), ...line(c.slice(from, to), false), ...line(c.slice(to - 1), true)];
      }),
    });
  }
  const title = (i) => (i === 0 ? 'Start' : i === points.length - 1 ? 'Finish' : `Point ${i}`);
  function drawMarkers() {
    markers.splice(0).forEach((m) => m.remove());
    if (!on) return;
    points.forEach((p, i) => {
      const el = Object.assign(document.createElement('button'), { type: 'button', className: `wp ${i === 0 ? 'start' : i === points.length - 1 ? 'finish' : ''}`, textContent: i === 0 ? 'A' : i === points.length - 1 ? 'B' : i });
      const m = new maplibregl.Marker({ element: el, draggable: true }).setLngLat(p.at).addTo(map);
      el.setAttribute('aria-label', `${title(i)}: options`); // after the marker, which sets its own
      let dragged = false;
      m.on('dragstart', () => { dragged = true; popup.remove(); });
      m.on('dragend', () => { move(p, m.getLngLat().toArray()); });
      el.addEventListener('click', () => { if (!dragged) options(p); dragged = false; });
      markers.push(m);
    });
  }
  function options(p) {
    const i = points.indexOf(p), box = document.createElement('div');
    box.className = 'wp-menu';
    const button = (text, act) => { const b = Object.assign(document.createElement('button'), { type: 'button', textContent: text }); b.onclick = () => { popup.remove(); act(); }; box.append(b); };
    box.append(Object.assign(document.createElement('strong'), { textContent: p.name || title(i) }));
    if (i < points.length - 1 && points.length > 1) button('Finish the route here', () => change([...points, { at: p.at, name: p.name }]));
    if (i > 0) button(p.straight ? 'Follow paths to this point' : 'Straight line to this point', () => change(points.map((q) => (q === p ? { at: p.at, name: p.name, straight: !p.straight } : q))));
    button('Remove', () => remove(p));
    openCard(p.at, box);
  }

  const onRoute = (point) => (map.getLayer('plan-hit') ? map.queryRenderedFeatures(point, { layers: ['plan-hit'] })[0] : null);
  // The place under a click, with some room around it for fingers.
  function placeAt({ x, y }) {
    const r = matchMedia('(pointer: coarse)').matches ? 12 : 4;
    const f = map.getLayer(PLACE_LAYERS[0]) && map.queryRenderedFeatures([[x - r, y - r], [x + r, y + r]], { layers: PLACE_LAYERS })[0];
    const kind = f && placeOf(f);
    return kind ? { at: f.geometry.coordinates.slice(0, 2), name: placeName(f.properties), kind: kind.name, color: kind.color, ele: f.properties.ele } : null;
  }
  // What a click on open ground shows: the way that passes there, if any.
  function groundAt({ x, y }, at) {
    const f = map.queryRenderedFeatures([[x - 6, y - 6], [x + 6, y + 6]], { layers: MAP_LAYERS.filter((l) => /^map-(path|track|cycleway|foot|small|main|big)$/.test(l)) })[0];
    const way = f && TrailRouter.describe(f.properties);
    const name = way && map.queryRenderedFeatures([[x - 30, y - 30], [x + 30, y + 30]], { layers: ['name-path', 'name-road'] }).find((n) => n.properties.class === f.properties.class);
    return { at, name: '', title: name ? placeName(name.properties) || name.properties.ref : way ? TrailRouter.label(way) : 'This spot', kind: way ? [TrailRouter.label(way), way.mtb != null && `S${way.mtb}`, way.paved != null && (way.paved ? 'paved' : 'unpaved')].filter(Boolean).join(', ') : '' };
  }
  // A card for a place or a spot, with what the rider can do there.
  function card(place) {
    const box = document.createElement('div'), about = document.createElement('p');
    box.className = 'wp-menu';
    box.append(Object.assign(document.createElement('strong'), { textContent: place.name || place.title || place.kind }), about);
    const tell = (ele) => {
      about.textContent = [place.kind !== (place.name || place.title || place.kind) && place.kind, Number.isFinite(ele) && `${m0(ele)} m high`].filter(Boolean).join(' · ');
      if (place.color) about.prepend(Object.assign(document.createElement('i'), { style: `background:${place.color}` }));
    };
    tell(place.ele);
    if (!Number.isFinite(place.ele)) {
      const spot = { lon: place.at[0], lat: place.at[1] };
      dem.prepare([spot]).then(() => tell(dem.sample(spot.lon, spot.lat)), () => {});
    }
    const label = place.name || (place.color ? place.kind : '');
    const button = (text, act, main) => { const b = Object.assign(document.createElement('button'), { type: 'button', textContent: text, className: main ? 'primary' : '' }); b.onclick = () => { popup.remove(); act(); }; box.append(b); };
    if (points.length) button(on ? 'Ride to here' : 'Add to my route', () => { open(); add(place.at, label); }, true);
    if (on && points.length > 1) button('Pass through here', () => insert(points[nearestLeg(place.at) + 1], place.at, label));
    if (!on || !points.length) button(on ? 'Start here' : 'Start a new route here', () => { if (points.length) { past.push({ points, style }); future = []; points = []; name = ''; } open(); add(place.at, label); }, !points.length);
    openCard(place.at, box);
  }
  function nearestLeg(at) {
    const away = legs.map((l) => Math.min(...l.coords.map((c) => TrailStats.dist(at, c))));
    return away.indexOf(Math.min(...away));
  }
  map.on('click', (e) => {
    if (e.originalEvent.target.closest('.wp, .maplibregl-popup')) return;
    if (taken()) return; // the click sets an emergency exit
    const wasOpen = popup.isOpen(), place = placeAt(e.point), at = e.lngLat.toArray();
    popup.remove();
    if (place) { card(place); return; }
    if (wasOpen) return;
    if (!on) { if (!map.queryRenderedFeatures(e.point, { layers: ['trails-hit'] }).length) card(groundAt(e.point, at)); return; }
    const hit = !working && onRoute(e.point);
    if (hit) insert(points[hit.properties.leg + 1], at); else add(at);
  });
  // Pulling the line somewhere else adds a point there.
  map.on('mousedown', (e) => {
    if (!on || working || e.originalEvent.button || e.originalEvent.target.closest('.wp, .maplibregl-popup')) return;
    const hit = !placeAt(e.point) && onRoute(e.point);
    if (!hit) return;
    e.preventDefault();
    const target = points[hit.properties.leg + 1], from = e.point;
    let ghost = null;
    const follows = (ev) => {
      if (!ghost && ev.point.dist(from) < 4) return;
      ghost ??= new maplibregl.Marker({ element: Object.assign(document.createElement('div'), { className: 'wp ghost' }) }).setLngLat(ev.lngLat).addTo(map);
      ghost.setLngLat(ev.lngLat);
    };
    const drop = () => {
      map.off('mousemove', follows);
      if (!ghost) return; // a plain click, handled above
      const at = ghost.getLngLat().toArray();
      ghost.remove();
      insert(target, at);
    };
    map.on('mousemove', follows);
    window.addEventListener('mouseup', drop, { once: true });
  });
  let overPlace = false;
  map.on('mousemove', (e) => {
    if (e.originalEvent.buttons) return;
    const was = overPlace;
    overPlace = !!placeAt(e.point);
    if (overPlace) map.getCanvas().style.cursor = 'pointer';
    else if (on) map.getCanvas().style.cursor = onRoute(e.point) ? 'grab' : 'crosshair';
    else if (was) map.getCanvas().style.cursor = '';
  });
  document.addEventListener('keydown', (e) => {
    if (!on || !(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z' || e.target.closest('input, textarea, dialog')) return;
    e.preventDefault();
    if (e.shiftKey) redo(); else undo();
  });

  // ---- the panel -----------------------------------------------------------------------
  function setWorking(w) { working = w; $('#planBar').classList.toggle('working', w); if (w && points.length > 1 && !stats) $('#planSum').textContent = 'Finding the way…'; if (on && $('#rState')) $('#rState').textContent = w ? 'Finding the way…' : ''; }
  function controls() {
    const set = (ids, off) => document.querySelectorAll(ids).forEach((b) => (b.disabled = off));
    set('#rUndo', !past.length); set('#rRedo', !future.length);
    set('#rReverse, #rBack', points.length < 2); set('#rClear', !points.length);
    document.querySelectorAll('[data-style]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.style === style));
    document.querySelectorAll('[data-follow]').forEach((b) => b.setAttribute('aria-pressed', (b.dataset.follow === 'yes') === follow));
  }
  function render() {
    $('#sheet').innerHTML = `
    <div class="head">
      <input id="rName" type="text" maxlength="200" value="${esc(name)}" placeholder="Name this route" aria-label="Route name">
      <button type="button" class="primary" id="rSave">Save to my trails</button>
      <button type="button" id="rGpx">Download GPX</button>
      <button type="button" id="rClose">Close</button>
    </div>
    <div class="row">
      <span class="opt" role="group" aria-label="Which ways to prefer"><span>Prefer</span>${STYLES.map(([id, text]) => `<button type="button" data-style="${id}">${text}</button>`).join('')}</span>
      <span class="opt" role="group" aria-label="How to join new points"><span>New points</span><button type="button" data-follow="yes">Follow paths</button><button type="button" data-follow="no">Straight line</button></span>
    </div>
    <div class="row">
      <button type="button" id="rBack">Back to start</button><button type="button" id="rReverse">Reverse direction</button><button type="button" id="rClear">Clear</button>
      <span class="note" id="rState" role="status" style="margin:0"></span>
    </div>
    <div class="stops" id="rStops" role="group" aria-label="Points of the route"></div>
    <div id="rBody"></div>`;
    $('#rName').oninput = (e) => { name = e.target.value; store(); };
    $('#rSave').onclick = () => {
      if (working || !stats) { toast(working ? 'Wait until the route is ready.' : 'Add at least two points on the map first.'); return; }
      if (!name.trim()) { toast('Give the route a name first.'); $('#rName').focus(); return; }
      save({ name: name.trim(), coords });
    };
    $('#rGpx').onclick = () => { if (working || !stats) toast(working ? 'Wait until the route is ready.' : 'Add at least two points on the map first.'); else gpx(); };
    $('#rClose').onclick = close;
    $('#rBack').onclick = () => change([...points, { at: points[0].at, name: points[0].name }]);
    $('#rReverse').onclick = () => change(reversed());
    $('#rClear').onclick = () => change([]);
    $('#sheet').querySelectorAll('[data-style]').forEach((b) => (b.onclick = () => { if (b.dataset.style !== style) change(points, b.dataset.style); }));
    $('#sheet').querySelectorAll('[data-follow]').forEach((b) => (b.onclick = () => { follow = b.dataset.follow === 'yes'; controls(); }));
    controls(); show();
  }
  const TROUBLE = {
    offline: 'The path data could not be loaded, so part of the route is a straight line. Check your connection. <button type="button" class="link" id="rRetry">Try again</button>',
    far: 'Two points are more than 40 km apart, so the part between them is a straight line. Add a point between them.',
    none: 'No rideable way was found for part of the route, so it is a straight line there. Move a point onto a path or a road.',
  };
  function hours(s) {
    const minutes = Math.round((Math.max(s.upDist / 1000 / PACE.flat, s.ascent / PACE.climb) + s.downDist / 1000 / PACE.down + s.flatDist / 1000 / PACE.flat) * 60);
    return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;
  }
  function show(problem = '') {
    $('#planSum').textContent = stats ? `${km(stats.distance)} km · ↑ ${m0(stats.ascent)} m · ↓ ${m0(stats.descent)} m` : points.length ? 'Add the next point' : 'Set the start on the map';
    const body = $('#rBody');
    if (!on || !body) return;
    $('#rStops').innerHTML = points.map((p, i) => `<button type="button" data-i="${i}"><b>${i === 0 ? 'A' : i === points.length - 1 ? 'B' : i}</b>${esc(p.name || title(i))}</button>`).join('');
    $('#rStops').querySelectorAll('button').forEach((b) => (b.onclick = () => { const p = points[b.dataset.i]; map.jumpTo({ center: p.at }); options(p); }));
    if (!stats) {
      body.innerHTML = `<p class="note">${problem ? `The elevation could not be worked out: ${esc(problem)}. <button type="button" class="link" id="rRetry">Try again</button>` : `Click the map or a place on it to add points. The line follows trails and roads between them. Trails are dashed: blue for S0 and S1, red for S2 and harder, orange when the grade is not known. Dirt roads are brown.`}</p>`;
      if ($('#rRetry')) $('#rRetry').onclick = update;
      drawProfile();
      return;
    }
    const kinds = {}, ground = { Paved: 0, Unpaved: 0, Unknown: 0 };
    let walk = 0;
    for (const l of legs) for (const { way, metres } of l.parts) {
      const kind = way ? TrailRouter.label(way) : 'Straight line';
      const k = kinds[kind] ??= { metres: 0, grades: {} };
      k.metres += metres;
      if (way?.mtb != null) k.grades[way.mtb] = (k.grades[way.mtb] ?? 0) + metres;
      ground[way?.paved == null ? 'Unknown' : way.paved ? 'Paved' : 'Unpaved'] += metres;
      if (way?.foot) walk += metres;
    }
    const total = Object.values(kinds).reduce((s, k) => s + k.metres, 0) || 1;
    const order = Object.keys(WAY_COLORS).filter((k) => kinds[k]?.metres > 0.5);
    const length = (m) => (m < 1000 ? `${Math.round(m)} m` : `${km(m)} km`);
    const troubles = [...new Set(legs.map((l) => l.problem).filter(Boolean))];
    body.innerHTML = `
    ${troubles.map((t) => `<p class="note warn">${TROUBLE[t]}</p>`).join('')}
    ${walk > 20 ? `<p class="note warn">About ${length(walk)} of this route is stairs or closed to bikes, so you would push the bike there.</p>` : ''}
    <div class="figs">
      ${fig('Distance', km(stats.distance), 'km')}${fig('Ascent', '↑ ' + m0(stats.ascent), 'm')}${fig('Descent', '↓ ' + m0(stats.descent), 'm')}
      ${fig('Riding time, about', hours(stats), 'h')}
      ${fig('Highest', m0(stats.maxEle), 'm')}${fig('Lowest', m0(stats.minEle), 'm')}
      ${fig('Max down', stats.maxDownSlope.toFixed(0), '%')}${fig('Max up', stats.maxUpSlope.toFixed(0), '%')}
    </div>
    <div class="prof"><canvas id="prof" aria-label="Elevation profile"></canvas><div id="readout"></div></div>
    ${legend}
    <h3 style="margin-top:14px">What you ride on</h3>
    <div class="ways" aria-hidden="true">${order.map((k) => `<i style="flex:${kinds[k].metres / total};background:${WAY_COLORS[k]}"></i>`).join('')}</div>
    <div class="legend">${order.map((k) => `<span><i style="background:${WAY_COLORS[k]}"></i>${k} ${length(kinds[k].metres)}${Object.keys(kinds[k].grades).length ? ` (${Object.entries(kinds[k].grades).map(([g, m]) => `S${g} ${length(m)}`).join(', ')})` : ''}</span>`).join('')}</div>
    <p class="note">${Object.entries(ground).filter(([, m]) => m > 0.5).map(([k, m]) => `${k} ${length(m)}`).join(' · ')}. Paths, surfaces and S grades come from OpenStreetMap and can be missing or out of date, so check a new route before you guide it. Riding time is at an intermediate pace.</p>`;
    if ($('#rRetry')) $('#rRetry').onclick = update;
    wireProfile();
  }

  function gpx() {
    const points = coords.map(([lng, lat]) => { const e = dem.sample(lng, lat); return `<trkpt lat="${lat}" lon="${lng}">${Number.isFinite(e) ? `<ele>${e.toFixed(1)}</ele>` : ''}</trkpt>`; });
    const title = name.trim() || 'Route';
    const text = `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="${esc(SITE.name)}" xmlns="http://www.topografix.com/GPX/1/1">\n<trk><name>${esc(title)}</name><trkseg>\n${points.join('\n')}\n</trkseg></trk>\n</gpx>\n`;
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([text], { type: 'application/gpx+xml' })), download: `${title.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'route'}.gpx` });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }

  // ---- opening and closing -------------------------------------------------------------
  function open() {
    if (on) return;
    if (!map.getSource('trails')) { map.once('style.load', () => open()); return; }
    on = true;
    const trails = ownTrails(), key = trails.map((t) => t.id + t.coords.length + t.coords[0]).join();
    if (key !== ownKey) { ownKey = key; router.setOwnTrails(trails.map((t) => t.coords)); cache = new Map(); }
    prepareMap();
    viewChanged();
    document.body.classList.add('planning');
    map.getCanvas().style.cursor = 'crosshair';
    changed();
    if (matchMedia('(max-width: 820px)').matches) $('#mapwrap').scrollIntoView({ behavior: 'smooth' });
    $('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show'); // makes room; the (i) button opens it again
    // Flat and from above, points land where you click. The mountain button brings the 3D back.
    map.setTerrain(null);
    if (!points.length) { map.easeTo({ pitch: 0, bearing: 0, duration: 600 }); update(); return; }
    const shown = points, box = points.reduce((b, p) => b.extend(p.at), new maplibregl.LngLatBounds());
    const fit = () => map.resize().fitBounds(box, { padding: { top: 110, bottom: 110, left: 50, right: 60 }, pitch: 0, bearing: 0, duration: 800, maxZoom: 15 });
    fit();
    // The numbers make the panel taller and the map smaller, so it is fitted again once they are there.
    update().then(() => { if (on && points === shown) fit(); });
  }
  function close() {
    if (!on) return;
    on = false; run++;
    popup.remove(); drawMarkers();
    viewChanged();
    document.body.classList.remove('planning');
    map.getCanvas().style.cursor = '';
    changed();
    // Tilts once the mountains are back, so the view doesn't end up inside one.
    map.once('idle', () => { if (!on && map.getPitch() < 5) map.easeTo({ pitch: 55, duration: 600 }); });
  }
  function clear() { points = []; past = []; future = []; name = ''; legs = []; coords = []; stats = null; store(); drawLine(); }
  // Starts from a saved trail: up to 12 pieces that keep their exact line until a point next to them moves.
  function load(line, title) {
    const flat = line.map((c) => c.slice(0, 2)), total = metresOf(flat), pieces = Math.max(1, Math.min(12, Math.round(total / 1500)));
    const next = [{ at: flat[0] }];
    let from = 0, done = 0;
    for (let i = 1; i < flat.length; i++) {
      done += TrailStats.dist(flat[i - 1], flat[i]);
      if (i === flat.length - 1 || done >= (total * next.length) / pieces) { next.push({ at: flat[i], line: flat.slice(from, i + 1) }); from = i; }
    }
    past.push({ points, style }); future = [];
    points = next; name = title;
    open();
  }

  try {
    const d = JSON.parse(localStorage.getItem(DRAFT));
    if (Array.isArray(d?.points) && d.points.every((p) => Array.isArray(p?.at) && p.at.every(Number.isFinite))) {
      points = d.points; name = String(d.name ?? ''); if (TrailRouter.STYLES[d.style]) style = d.style;
    }
  } catch (e) { /* no draft */ }
  $('#rUndo').onclick = undo;
  $('#rRedo').onclick = redo;

  return { open, close, clear, load, render, placeAt, viewChanged, readTile, closeCard: () => popup.remove(), get on() { return on; }, get stats() { return stats; } };
}

// Finds places by name with Nominatim, OpenStreetMap's search. Its rules: at most one request a second,
// and none while the rider is still typing, so it asks only on Enter.
function wirePlaceSearch(map, form, toast) {
  const input = form.querySelector('input'), list = form.querySelector('ul');
  let asked = 0;
  const hide = () => { list.hidden = true; list.innerHTML = ''; };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const q = input.value.trim();
    if (!q) return;
    if (Date.now() - asked < 1100) return;
    asked = Date.now();
    try {
      const r = await fetch(`https://nominatim.openstreetmap.org/search?${new URLSearchParams({ q, format: 'jsonv2', limit: 6, 'accept-language': 'en' })}`);
      if (!r.ok) throw new Error(r.status);
      const found = await r.json();
      hide();
      if (!found.length) { toast(`No place found for "${q}".`); return; }
      for (const place of found) {
        const b = document.createElement('button'), li = document.createElement('li');
        const [south, north, west, east] = place.boundingbox.map(Number);
        b.type = 'button';
        b.textContent = place.display_name;
        b.onclick = () => {
          hide(); input.value = place.name || q;
          map.fitBounds([[west, south], [east, north]], { padding: 40, maxZoom: 14 });
        };
        li.append(b); list.append(li);
      }
      list.hidden = false;
    } catch (err) { toast('The place search is not answering. Try again in a moment.'); }
  };
  input.addEventListener('input', hide);
  form.addEventListener('keydown', (e) => { if (e.key === 'Escape') hide(); });
  document.addEventListener('click', (e) => { if (!form.contains(e.target)) hide(); });
}
