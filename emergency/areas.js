'use strict';
/* What the emergency page needs from the internet, and the areas saved for use without signal.
   Everything saved is in one browser cache: map tiles, elevation tiles, fonts, and a record for each area. */
const Areas = (() => {
  const CACHE = 'mtb-emergency-areas', BASE = 'https://saved.invalid/';
  const DEM_ZOOM = 12, MARGIN = 5000, MAX_TILES = 350, WAIT = 12000;
  const FONTS = ['Noto Sans Regular', 'Noto Sans Bold', 'Noto Sans Italic'].flatMap((f) => ['0-255', '256-511', '768-1023', '1024-1279', '8192-8447'].map((r) => `font/${f}/${r}`));

  const open = () => (globalThis.caches ? caches.open(CACHE) : Promise.reject(new Error('This browser cannot save areas')));
  const saved = async (key) => { try { return await (await open()).match(BASE + encodeURI(key)); } catch (e) { return undefined; } };
  let template = null; // where the map tiles are now; it changes when the map data is updated
  async function address(key) {
    const [kind, a, b, c] = key.split('/');
    if (kind === 'font') return `https://tiles.openfreemap.org/fonts/${encodeURIComponent(a)}/${b}.pbf`;
    if (kind === 'dem') return `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${a}/${b}/${c}.png`;
    template ??= fetch('https://tiles.openfreemap.org/planet', { signal: AbortSignal.timeout(WAIT) }).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); }).then((j) => j.tiles[0]);
    const url = await template.catch((e) => { template = null; throw e; });
    return url.replace('{z}', a).replace('{x}', b).replace('{y}', c);
  }
  async function download(key) {
    const r = await fetch(await address(key), { signal: AbortSignal.timeout(WAIT) });
    if (r.status === 404 || r.status === 204) return new Uint8Array(0).buffer; // nothing there, such as open sea
    if (!r.ok) throw new Error(`Map data answered ${r.status}`);
    return r.arrayBuffer();
  }
  // The saved copy first: it is there at once, with or without signal.
  async function read(key) { const r = await saved(key); return r ? r.arrayBuffer() : download(key); }

  const readWays = async (z, x, y) => TrailRouter.decodeWays(VT, await read(`osm/${z}/${x}/${y}`));
  const dem = new TrailStats.DEM(async (z, x, y) => {
    const bytes = await read(`dem/${z}/${x}/${y}`);
    const bmp = await createImageBitmap(new Blob([bytes]), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    const c = Object.assign(document.createElement('canvas'), { width: 256, height: 256 }), g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(bmp, 0, 0);
    return g.getImageData(0, 0, 256, 256).data;
  }, DEM_ZOOM);

  // For the map: a part that can't be read stays empty, so the rest is still drawn.
  maplibregl.addProtocol('area', async ({ url }) => {
    try { return { data: await read(decodeURI(url.slice('area://'.length))) }; } catch (e) { return { data: new ArrayBuffer(0) }; }
  });

  // ---- hospitals -----------------------------------------------------------------------
  const NOT_FOR_US = /dent|ivf|fertil|tüp bebek|\beye\b|göz|ophthalm|oncolog|psychiatr|ruh ve sinir|laborat|veterin|cosmetic|aesthetic|plastic|rehab|hospice|matern|physio/i;
  function usable({ name, extratags }) {
    const t = extratags ?? {}, what = t['healthcare:speciality'] ?? '';
    if (!name || t.emergency === 'no') return false;
    if (t.emergency === 'yes') return true;
    return !NOT_FOR_US.test(name) && !t.disused && !t.abandoned && (!what || /general|emergency|trauma|internal|surgery/i.test(what)) && !/dent/i.test(what);
  }
  const byDistance = (list, at) => list.map((h) => ({ ...h, away: TrailStats.dist(at, h.at) })).sort((a, b) => a.away - b.away);
  // The two nearest, and the nearest one known to have an emergency department when neither of them has.
  function nearest(list, at) {
    const near = byDistance(list, at), two = near.slice(0, 2);
    if (two.length && !two.some((h) => h.emergency)) { const sure = near.find((h) => h.emergency); if (sure) two.push(sure); }
    return two;
  }
  let asked = 0;
  async function findHospitals(at) {
    let list = [];
    for (const reach of [30, 90, 250]) { // km
      const wait = asked + 1100 - Date.now(); // the search allows one request a second
      if (wait > 0) await new Promise((go) => setTimeout(go, wait));
      asked = Date.now();
      const dy = reach / 111, dx = Math.min(20, dy / Math.cos((at[1] * Math.PI) / 180));
      const r = await fetch(`https://nominatim.openstreetmap.org/search?${new URLSearchParams({ amenity: 'hospital', format: 'jsonv2', limit: 40, bounded: 1, extratags: 1, 'accept-language': 'en', viewbox: [at[0] - dx, at[1] + dy, at[0] + dx, at[1] - dy].map((v) => v.toFixed(4)).join() })}`, { signal: AbortSignal.timeout(WAIT) });
      if (!r.ok) throw new Error(`The hospital search answered ${r.status}`);
      const found = (await r.json()).filter((h) => h.type === 'hospital' && usable(h)).map((h) => ({ name: h.name, at: [+h.lon, +h.lat], phone: (h.extratags?.phone ?? h.extratags?.['contact:phone'] ?? '').split(';')[0].trim(), emergency: h.extratags?.emergency === 'yes' }));
      list = [...list, ...found.filter((h) => !list.some((o) => o.name === h.name && TrailStats.dist(o.at, h.at) < 500))];
      if (list.length >= 2 && list.some((h) => h.emergency)) break;
    }
    return list;
  }

  // ---- saved areas ---------------------------------------------------------------------
  async function all() {
    try {
      const cache = await open(), keys = (await cache.keys()).filter((r) => r.url.startsWith(BASE + 'area/'));
      const list = await Promise.all(keys.map(async (k) => (await cache.match(k)).json()));
      return list.sort((a, b) => a.name.localeCompare(b.name));
    } catch (e) { return []; }
  }
  const inside = (area, [x, y]) => x >= area.box[0] && x <= area.box[2] && y >= area.box[1] && y <= area.box[3];
  function tilesIn([west, south, east, north], z) {
    const n = 2 ** z, col = (lng) => Math.floor(((lng + 180) / 360) * n), row = (lat) => { const s = Math.sin((lat * Math.PI) / 180); return Math.floor((0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n); };
    const out = [];
    for (let x = col(west); x <= col(east); x++) for (let y = row(north); y <= row(south); y++) out.push(`${z}/${x}/${y}`);
    return out;
  }
  // Saves everything around a line or a spot. `area`: { id, name, points, trail }.
  async function save({ id, name, points, trail = null }, progress) {
    const lat = points.map((p) => p[1]), lng = points.map((p) => p[0]), dy = MARGIN / 111320, dx = dy / Math.cos((lat[0] * Math.PI) / 180);
    const box = [Math.min(...lng) - dx, Math.min(...lat) - dy, Math.max(...lng) + dx, Math.max(...lat) + dy];
    const detail = tilesIn(box, 14);
    if (detail.length > MAX_TILES) throw new Error('This area is too large to save. Zoom in, or save a shorter trail.');
    const keys = [...detail.map((t) => `osm/${t}`), ...[8, 9, 10, 11, 12, 13].flatMap((z) => tilesIn(box, z).map((t) => `osm/${t}`)), 'osm/0/0/0', ...tilesIn(box, DEM_ZOOM).map((t) => `dem/${t}`), ...FONTS];
    const centre = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2], cache = await open();
    navigator.storage?.persist?.().catch(() => {});
    let done = 0, bytes = 0;
    const queue = keys.slice();
    // Downloaded again even when saved before, so "Update" brings the newest map.
    await Promise.all(Array.from({ length: 6 }, async () => {
      for (let key; (key = queue.shift());) {
        const data = await download(key).catch(() => download(key));
        await cache.put(BASE + encodeURI(key), new Response(data));
        bytes += data.byteLength;
        progress(++done, keys.length);
      }
    }));
    const hospitals = await findHospitals(centre);
    const area = { id, name, box, points: trail ? null : points, trail, hospitals, keys, bytes, saved: Date.now() };
    await cache.put(`${BASE}area/${id}`, new Response(JSON.stringify(area)));
    return area;
  }
  async function remove(id) {
    const cache = await open(), areas = await all(), gone = areas.find((a) => a.id === id), kept = new Set(areas.filter((a) => a.id !== id).flatMap((a) => a.keys));
    await cache.delete(`${BASE}area/${id}`);
    for (const k of gone?.keys ?? []) if (!kept.has(k)) await cache.delete(BASE + encodeURI(k));
  }
  return { readWays, dem, all, inside, save, remove, findHospitals, nearest };
})();
