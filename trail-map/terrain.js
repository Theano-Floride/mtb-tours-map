/* Trail statistics from a DEM (Terrarium tiles), like Garmin/Komoot.
   Pure logic: works in the browser (window.TrailStats) and in Node (module.exports). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TrailStats = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const R = 6371008.8;
  const rad = (x) => (x * Math.PI) / 180;

  const DEFAULTS = {
    step: 10,          // resample the line every 10 m
    demZoom: 14,       // Terrarium z14 ≈ 9.5 m/px at the equator (≈7 m at 45°)
    smoothWindow: 40,  // metres of moving-average smoothing on elevation
    threshold: 3,      // metres of hysteresis before counting ascent/descent
    slopeWindow: 50,   // metres over which slope is measured
    flatSlope: 2,      // |slope| below this % counts as flat
  };

  function dist(a, b) {
    const dLat = rad(b[1] - a[1]), dLon = rad(b[0] - a[0]);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  }

  // All line coordinates of a GeoJSON geometry as one path (MultiLineString parts joined in order).
  function lineCoords(geom) {
    if (!geom) return [];
    if (geom.type === 'LineString') return geom.coordinates.slice();
    if (geom.type === 'MultiLineString') {
      const out = [];
      for (const part of geom.coordinates) {
        for (const c of part) {
          const last = out[out.length - 1];
          if (!last || last[0] !== c[0] || last[1] !== c[1]) out.push(c);
        }
      }
      return out;
    }
    if (geom.type === 'GeometryCollection') return geom.geometries.flatMap(lineCoords);
    return [];
  }

  // Resample to points every `step` metres; keeps the file's own Z (if any) interpolated.
  function densify(coords, step) {
    const pts = [];
    if (coords.length < 2) return pts;
    const hasZ = coords.every((c) => c.length > 2 && Number.isFinite(c[2]));
    let d = 0;
    pts.push({ lon: coords[0][0], lat: coords[0][1], d: 0, z: hasZ ? coords[0][2] : null });
    let carry = 0;
    for (let i = 1; i < coords.length; i++) {
      const a = coords[i - 1], b = coords[i];
      const seg = dist(a, b);
      if (seg === 0) continue;
      let t = step - carry;
      while (t < seg) {
        const f = t / seg;
        pts.push({
          lon: a[0] + (b[0] - a[0]) * f, lat: a[1] + (b[1] - a[1]) * f, d: d + t,
          z: hasZ ? a[2] + (b[2] - a[2]) * f : null,
        });
        t += step;
      }
      carry = seg - (t - step);
      d += seg;
    }
    const last = coords[coords.length - 1];
    if (d - pts[pts.length - 1].d > 0.5) pts.push({ lon: last[0], lat: last[1], d, z: hasZ ? last[2] : null });
    return pts;
  }

  // ---- DEM sampling from Terrarium PNG tiles -------------------------------------------
  // fetchTile(z, x, y) must resolve to RGBA bytes (Uint8ClampedArray, 256*256*4) or null.
  // The most detailed tiles have holes in places (part of Cyprus, for one), filled with -32768.
  // Points in a hole are read from the next coarser zoom instead.
  const VOID_BELOW = -1000, COARSEST = 10;
  class DEM {
    constructor(fetchTile, zoom) {
      this.coarser = zoom > COARSEST ? new DEM(fetchTile, zoom - 1) : null;
      this.fetchTile = fetchTile;
      this.z = zoom;
      this.tiles = new Map();
    }
    px(lon, lat) {
      const n = 256 * 2 ** this.z;
      const s = Math.sin(rad(lat));
      return [((lon + 180) / 360) * n, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n];
    }
    async prepare(points, onProgress) {
      const need = new Set();
      for (const p of points) {
        const [x, y] = this.px(p.lon, p.lat);
        for (const dx of [-1, 1]) for (const dy of [-1, 1]) {
          need.add(Math.floor((x + dx) / 256) + '/' + Math.floor((y + dy) / 256));
        }
      }
      const keys = [...need].filter((k) => !this.tiles.has(k));
      let done = 0;
      const queue = keys.slice();
      const worker = async () => {
        while (queue.length) {
          const k = queue.shift();
          const [tx, ty] = k.split('/').map(Number);
          let data = null;
          try { data = await this.fetchTile(this.z, tx, ty); } catch (e) { data = null; }
          this.tiles.set(k, data);
          done++;
          if (onProgress) onProgress(done, keys.length);
        }
      };
      await Promise.all(Array.from({ length: Math.min(6, keys.length) }, worker));
      const missing = keys.filter((k) => !this.tiles.get(k));
      if (missing.length) throw new Error(`Elevation data missing for ${missing.length} of ${keys.length} tiles`);
      const holes = this.coarser ? points.filter((p) => Number.isNaN(this.own(p.lon, p.lat))) : [];
      if (holes.length) await this.coarser.prepare(holes, onProgress);
    }
    raw(gx, gy) {
      const t = this.tiles.get(Math.floor(gx / 256) + '/' + Math.floor(gy / 256));
      if (!t) return NaN;
      const i = ((gy & 255) * 256 + (gx & 255)) * 4;
      const e = t[i] * 256 + t[i + 1] + t[i + 2] / 256 - 32768;
      return e < VOID_BELOW ? NaN : e;
    }
    sample(lon, lat) {
      const e = this.own(lon, lat);
      return Number.isNaN(e) && this.coarser ? this.coarser.sample(lon, lat) : e;
    }
    own(lon, lat) {
      const [x, y] = this.px(lon, lat);
      const fx = x - 0.5, fy = y - 0.5; // pixel centres
      const x0 = Math.floor(fx), y0 = Math.floor(fy), u = fx - x0, v = fy - y0;
      const a = this.raw(x0, y0), b = this.raw(x0 + 1, y0), c = this.raw(x0, y0 + 1), d = this.raw(x0 + 1, y0 + 1);
      return a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v;
    }
  }

  function smooth(vals, d, windowM) {
    if (windowM <= 0) return vals.slice();
    const out = new Array(vals.length);
    let lo = 0, hi = 0, sum = 0, n = 0;
    for (let i = 0; i < vals.length; i++) {
      while (hi < vals.length && d[hi] <= d[i] + windowM / 2) { sum += vals[hi]; n++; hi++; }
      while (d[lo] < d[i] - windowM / 2) { sum -= vals[lo]; n--; lo++; }
      out[i] = sum / n;
    }
    return out;
  }

  function climb(e, threshold) {
    let ref = e[0], up = 0, down = 0;
    for (let i = 1; i < e.length; i++) {
      if (e[i] - ref >= threshold) { up += e[i] - ref; ref = e[i]; }
      else if (ref - e[i] >= threshold) { down += ref - e[i]; ref = e[i]; }
    }
    const tail = e[e.length - 1] - ref; // finish the last partial step
    if (tail > 0) up += tail; else down -= tail;
    return { up, down };
  }

  const BINS = [0, 5, 10, 15, 20, 25, Infinity];

  function analyse(points, elev, opt) {
    const o = Object.assign({}, DEFAULTS, opt);
    const d = points.map((p) => p.d);
    const e = smooth(elev, d, o.smoothWindow);
    const n = e.length;
    const total = d[n - 1];
    // slope per point over a centred window
    const slope = new Array(n);
    let lo = 0, hi = 0;
    for (let i = 0; i < n; i++) {
      while (d[lo] < d[i] - o.slopeWindow / 2) lo++;
      while (hi < n - 1 && d[hi + 1] <= d[i] + o.slopeWindow / 2) hi++;
      const run = d[hi] - d[lo];
      slope[i] = run > 0 ? ((e[hi] - e[lo]) / run) * 100 : 0;
    }
    const { up, down } = climb(e, o.threshold);
    let upDist = 0, downDist = 0, flatDist = 0, maxUp = 0, maxDown = 0, upRise = 0, downDrop = 0;
    const upBins = BINS.slice(0, -1).map(() => 0), downBins = upBins.slice();
    for (let i = 1; i < n; i++) {
      const seg = d[i] - d[i - 1];
      const s = (slope[i] + slope[i - 1]) / 2;
      const bin = BINS.findIndex((b, k) => Math.abs(s) >= b && Math.abs(s) < BINS[k + 1]);
      if (s > o.flatSlope) { upDist += seg; upRise += e[i] - e[i - 1]; upBins[bin] += seg; }
      else if (s < -o.flatSlope) { downDist += seg; downDrop += e[i - 1] - e[i]; downBins[bin] += seg; }
      else flatDist += seg;
      maxUp = Math.max(maxUp, slope[i]);
      maxDown = Math.min(maxDown, slope[i]);
    }
    let minE = Infinity, maxE = -Infinity;
    for (const v of e) { if (v < minE) minE = v; if (v > maxE) maxE = v; }
    // compact profile for charts: at most ~600 points
    const every = Math.max(1, Math.ceil(n / 600));
    const profile = [];
    for (let i = 0; i < n; i += every) profile.push([+d[i].toFixed(1), +e[i].toFixed(1), +slope[i].toFixed(1), +points[i].lon.toFixed(6), +points[i].lat.toFixed(6)]);
    if ((n - 1) % every) profile.push([+d[n - 1].toFixed(1), +e[n - 1].toFixed(1), +slope[n - 1].toFixed(1), +points[n - 1].lon.toFixed(6), +points[n - 1].lat.toFixed(6)]);
    const fileZ = points.every((p) => p.z != null) ? climb(smooth(points.map((p) => p.z), d, o.smoothWindow), o.threshold) : null;
    return {
      distance: total, ascent: up, descent: down,
      minEle: minE, maxEle: maxE, startEle: e[0], endEle: e[n - 1],
      upDist, downDist, flatDist,
      avgUpSlope: upDist ? (upRise / upDist) * 100 : 0,
      avgDownSlope: downDist ? (downDrop / downDist) * 100 : 0,
      maxUpSlope: maxUp, maxDownSlope: -maxDown,
      upBins, downBins, bins: BINS.slice(0, -1),
      fileAscent: fileZ ? fileZ.up : null, fileDescent: fileZ ? fileZ.down : null,
      profile,
    };
  }

  // Suggest a riding type from the numbers (the guide can override it).
  function suggestType(s) {
    if (s.downDist > 0.65 * s.distance && s.descent > 2 * s.ascent) return 'Downhill';
    if (s.upDist > 0.65 * s.distance && s.ascent > 2 * s.descent) return 'Climb';
    return 'Mixed';
  }

  // Works out the level from the slope, on the side the trail is ridden: the average, and how
  // steep its steepest tenth is. The harder of the two counts. Roots, rocks and jumps don't show
  // in the slope, so the guide can correct it. The limits are first guesses, to confirm with guides.
  const LEVEL_IDS = ['beginner', 'intermediate', 'advanced', 'expert'];
  const LEVEL_LIMITS = {
    down: { avg: [7, 12, 18], steep: [12, 20, 30] },
    up: { avg: [6, 9, 13], steep: [10, 16, 22] },
  };
  function sideLevel(stats, side) {
    const sign = side === 'down' ? -1 : 1;
    const avg = side === 'down' ? stats.avgDownSlope : stats.avgUpSlope;
    const slopes = stats.profile.map((p) => p[2] * sign).filter((s) => s > DEFAULTS.flatSlope).sort((a, b) => a - b);
    const steep = slopes[Math.floor(slopes.length * 0.9)] ?? 0;
    const step = (value, limits) => limits.filter((l) => value >= l).length;
    return Math.max(step(avg, LEVEL_LIMITS[side].avg), step(steep, LEVEL_LIMITS[side].steep));
  }
  function suggestLevel(stats, type) {
    const sides = { Downhill: ['down'], Climb: ['up'] }[type] ?? ['down', 'up'];
    return LEVEL_IDS[Math.max(...sides.map((side) => sideLevel(stats, side)))];
  }

  async function compute(geometry, dem, opt, onProgress) {
    const o = Object.assign({}, DEFAULTS, opt);
    const coords = lineCoords(geometry);
    const pts = densify(coords, o.step);
    if (pts.length < 2) throw new Error('Line is too short');
    await dem.prepare(pts, onProgress);
    const elev = pts.map((p) => dem.sample(p.lon, p.lat));
    if (elev.some((v) => !Number.isFinite(v))) throw new Error('Could not read elevation for this line');
    const stats = analyse(pts, elev, o);
    stats.type = suggestType(stats);
    return stats;
  }

  return { DEFAULTS, DEM, dist, lineCoords, densify, smooth, climb, analyse, compute, suggestType, suggestLevel };
});
