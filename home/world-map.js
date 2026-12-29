/* World map on the home page: the places of places.js, each with its note. MapLibre is loaded when the map comes near the screen. */
'use strict';
(() => {
  const root = document.querySelector('.world');
  const $ = (s) => root.querySelector(s);
  const all = WORLD_PLACES.flatMap(({ region, places }) => places.map((p) => ({ ...p, region })));
  const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
  const note = (p) => `${p.figure} ${p.unit}`;

  // The same places as a list: for the keyboard, screen readers, and browsers that can't draw the map.
  const list = $('.world-list');
  $('.world-list summary').textContent = `See all ${all.length} places as a list`;
  for (const { region, places } of WORLD_PLACES) {
    list.append(el('h3', { textContent: region }), el('ul', {}, ...places.map((p) =>
      el('li', {}, el('a', { href: p.link, target: '_blank', rel: 'noopener' }, el('span', { textContent: `${p.name}, ${p.where}` }), el('span', { textContent: note(p) }))))));
  }
  const noMap = () => { $('.regions').hidden = $('.world-box').hidden = true; list.open = true; };

  const BASE = 'trail-map/lib/maplibre-gl';
  const load = () => new Promise((ok, fail) => {
    document.head.append(el('link', { rel: 'stylesheet', href: `${BASE}.css` }), el('script', { src: `${BASE}.js`, onload: ok, onerror: fail }));
  });
  new IntersectionObserver((seen, watcher) => {
    if (!seen.some((s) => s.isIntersecting)) return;
    watcher.disconnect();
    load().then(draw).catch(noMap);
  }, { rootMargin: '600px' }).observe($('.world-map'));

  function draw() {
    const boundsOf = (places) => places.reduce((b, p) => b.extend(p.at), new maplibregl.LngLatBounds());
    const WORLD = [[-148, -52], [207, 68]]; // under 360° wide, so no place shows twice, with room for the notes at both sides
    const still = matchMedia('(prefers-reduced-motion:reduce)').matches;
    const css = getComputedStyle(document.documentElement);
    const color = (n) => css.getPropertyValue(`--${n}`).trim();
    const label = ['coalesce', ['get', 'name:en'], ['get', 'name:latin'], ['get', 'name']];
    const osm = (id, type, layer, rest) => ({ id, type, source: 'osm', 'source-layer': layer, ...rest });
    const quiet = { 'text-color': '#7f9a86', 'text-halo-color': color('forest'), 'text-halo-width': 1.2 };

    const ROOMY = ['<=', ['get', 'order'], ['step', ['zoom'], 0, 0.6, 1, 1.5, 2]]; // the smaller the map, the fewer notes

    const map = new maplibregl.Map({
      container: $('.world-map'), bounds: WORLD, minZoom: -1, maxZoom: 11,
      dragRotate: false, pitchWithRotate: false, touchPitch: false, cooperativeGestures: true, attributionControl: false, // the credits are under the map
      style: {
        version: 8,
        glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
        sources: {
          osm: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' },
          places: { type: 'geojson', data: { type: 'FeatureCollection', features: all.map((p, i) => ({ type: 'Feature', id: i, geometry: { type: 'Point', coordinates: p.at }, properties: { i, region: p.region, name: p.name, note: note(p), order: p.phone ? 0 : p.top ? 1 : 2 } })) } },
        },
        layers: [
          { id: 'land', type: 'background', paint: { 'background-color': '#1c3d2b' } },
          osm('wood', 'fill', 'landcover', { filter: ['==', ['get', 'class'], 'wood'], paint: { 'fill-color': '#173524' } }),
          osm('water', 'fill', 'water', { paint: { 'fill-color': color('night') } }),
          osm('road', 'line', 'transportation', { minzoom: 6, filter: ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary']]], paint: { 'line-color': '#3d6650', 'line-width': 1 } }),
          osm('border', 'line', 'boundary', { filter: ['all', ['==', ['get', 'admin_level'], 2], ['!=', ['get', 'maritime'], 1]], paint: { 'line-color': '#3d6650', 'line-width': 0.8 } }),
          osm('town', 'symbol', 'place', { minzoom: 6, filter: ['in', ['get', 'class'], ['literal', ['city', 'town']]], layout: { 'text-field': label, 'text-font': ['Noto Sans Regular'], 'text-size': 11 }, paint: quiet }),
          osm('country', 'symbol', 'place', { minzoom: 2.5, maxzoom: 7, filter: ['==', ['get', 'class'], 'country'], layout: { 'text-field': label, 'text-font': ['Noto Sans Regular'], 'text-size': 11, 'text-max-width': 7 }, paint: quiet }),
          { id: 'chosen', type: 'circle', source: 'places', filter: ['==', ['get', 'i'], -1], paint: { 'circle-radius': 13, 'circle-color': color('lichen'), 'circle-opacity': 0.3 } },
          { id: 'notes', type: 'symbol', source: 'places', filter: ROOMY, layout: {
            'text-field': ['format', ['get', 'name'], { 'text-font': ['literal', ['Noto Sans Bold']] }, '\n', {}, ['get', 'note'], { 'text-color': color('lichen') }],
            'text-font': ['Noto Sans Regular'], 'text-size': ['interpolate', ['linear'], ['zoom'], 0, 11, 3, 13], 'text-max-width': 14,
            'text-variable-anchor': ['left', 'top', 'bottom', 'right'], 'text-radial-offset': 0.8, 'text-justify': 'auto', 'symbol-sort-key': ['get', 'order'],
          }, paint: { 'text-color': color('bone'), 'text-halo-color': color('night'), 'text-halo-width': 1.6 } },
          // A layer on top gets its room first, so no note covers another place's dot.
          { id: 'dots', type: 'symbol', source: 'places', layout: { 'icon-image': 'dot', 'icon-allow-overlap': true, 'icon-padding': 0, 'icon-size': ['interpolate', ['linear'], ['zoom'], 0, 0.6, 3, 1] } },
        ],
      },
    });
    map.setMinZoom(map.getZoom());
    map.on('styleimagemissing', ({ id }) => {
      if (id !== 'dot' || map.hasImage(id)) return;
      const c = el('canvas', { width: 32, height: 32 }).getContext('2d');
      c.fillStyle = color('lichen'); c.strokeStyle = color('night'); c.lineWidth = 4;
      c.beginPath(); c.arc(16, 16, 13, 0, 7); c.fill(); c.stroke();
      map.addImage(id, c.getImageData(0, 0, 32, 32), { pixelRatio: 2 });
    });
    map.touchZoomRotate.disableRotation();
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');

    // Region buttons
    const side = (share) => Math.min(130, map.getContainer().clientWidth * share); // room for the notes
    const go = (bounds, more) => map.fitBounds(bounds, { padding: { top: 45, bottom: 45, left: side(0.24), right: side(0.34) }, maxZoom: 7, animate: !still, ...more });
    const buttons = [{ region: 'World' }, ...WORLD_PLACES].map(({ region, places }) => {
      const b = el('button', { type: 'button', textContent: region });
      b.setAttribute('aria-pressed', !places);
      b.onclick = () => { show(null); go(places ? boundsOf(places) : WORLD, places ? {} : { padding: 0 }); press(b); };
      return b;
    });
    const press = (on) => {
      buttons.forEach((b) => b.setAttribute('aria-pressed', b === on));
      const i = buttons.indexOf(on); // a chosen region shows its own notes only
      map.setFilter('notes', i > 0 ? ['==', ['get', 'region'], WORLD_PLACES[i - 1].region] : ROOMY);
    };
    $('.regions').append(...buttons);
    map.on('movestart', (e) => { if (e.originalEvent) press(null); });

    // The card of the chosen place
    const card = $('.world-card');
    function show(i) {
      map.setFilter('chosen', ['==', ['get', 'i'], i ?? -1]);
      card.hidden = i === null;
      if (i === null) return;
      const p = all[i];
      const close = el('button', { type: 'button', className: 'close', textContent: '×', onclick: () => show(null) });
      close.setAttribute('aria-label', 'Close');
      card.replaceChildren(close, el('h3', { textContent: p.name }), el('div', { className: 'where', textContent: p.where }),
        el('div', { className: 'fact' }, el('b', { className: 'num', textContent: p.figure }), ` ${p.unit}`), el('p', { textContent: p.about }),
        ...(p.from ? [el('div', { className: 'from', textContent: `Figure from ${p.from}` })] : []),
        el('a', { className: 'open', href: p.link, target: '_blank', rel: 'noopener', textContent: `Open ${new URL(p.link).hostname.replace(/^www\./, '')}` }));
    }

    const near = ({ x, y }, r) => map.queryRenderedFeatures([[x - r, y - r], [x + r, y + r]], { layers: ['dots'] });
    map.on('click', (e) => {
      const named = map.queryRenderedFeatures(e.point, { layers: ['notes'] })[0];
      if (named) return show(named.properties.i);
      const found = [...new Set(near(e.point, 14).map((f) => f.properties.i))];
      if (found.length < 2) return show(found[0] ?? null);
      show(null); press(null); go(boundsOf(found.map((i) => all[i]))); // several under one finger: move closer
    });
    map.on('mousemove', (e) => { map.getCanvas().style.cursor = map.queryRenderedFeatures(e.point, { layers: ['notes', 'dots'] }).length ? 'pointer' : ''; });
  }
})();
