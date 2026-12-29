/* Finds a way along the paths, tracks and roads of OpenStreetMap, for the route planner.
   Pure logic: works in the browser (window.TrailRouter) and in Node (module.exports).

   The ways come from vector tiles (OpenMapTiles layout, zoom 14). Each tile becomes a network of
   short pieces, tiles are joined at their edges, and the cheapest way is searched for with A*.
   Tiles are loaded only where the search goes. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./terrain.js'));
  else root.TrailRouter = factory(root.TrailStats);
})(typeof self !== 'undefined' ? self : this, function (TrailStats) {
  'use strict';
  const Z = 14, TILE = 4096, WORLD = TILE * 2 ** Z; // one unit is about half a metre in Cyprus
  const KEY = 2 ** 26;                               // a point's key is y * KEY + x, x < WORLD = 2^26
  const NEAR = 1.2;        // units: a corner this close to a line is on it (tiles round their points)
  const OWN_LINK = 25;     // metres: a saved trail that ends this close to a path is joined to it
  const MAX_LEG = 40000;   // metres in a straight line between two points
  const MAX_TILES = 600;   // tiles one leg may look at
  const PARALLEL = 4;      // downloads at a time

  const rad = (d) => (d * Math.PI) / 180;
  const toUnits = (lng, lat) => {
    const s = Math.sin(rad(lat));
    return [((lng + 180) / 360) * WORLD, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * WORLD];
  };
  const toLngLat = (x, y) => [(x / WORLD) * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / WORLD))) * 180) / Math.PI];
  const metresPerUnit = (y) => (40075016.7 / WORLD) * Math.cos(rad(toLngLat(0, y)[1]));
  const keyOf = (x, y) => y * KEY + x;
  const tileKey = (tx, ty) => tx + '/' + ty;

  // ---- what a way is, and how much each style likes it ---------------------------------
  // 1 = the best; 3 = worth a detour three times as long to avoid.
  const STYLES = {
    trails: { own: 1, path: 1.05, bridleway: 1.05, cycleway: 1.4, footway: 1.7, track: 1.2, minorUnpaved: 1.4, minor: 1.9, service: 2, tertiary: 2.4, secondary: 3.5, primary: 6, trunk: 12 },
    tracks: { own: 1.2, path: 2.2, bridleway: 1.8, cycleway: 1.1, footway: 2.5, track: 1, minorUnpaved: 1.05, minor: 1.5, service: 1.6, tertiary: 2, secondary: 3.2, primary: 6, trunk: 12 },
    roads: { own: 5, path: 6, bridleway: 6, cycleway: 1, footway: 4, track: 3.5, minorUnpaved: 2.5, minor: 1, service: 1.3, tertiary: 1.05, secondary: 1.3, primary: 2.2, trunk: 6 },
  };
  // Harder than S2 costs more, most of all when the rider asked for easy tracks.
  const HARD = { trails: [1, 1, 1, 1.4, 3, 6, 6], tracks: [1, 1.2, 2, 4, 8, 12, 12], roads: [1, 1, 2, 4, 8, 12, 12] };
  const ON_FOOT = 6; // cycling not allowed: pushing the bike is the last resort
  const ALLOWED = ['yes', 'designated', 'permissive', 'official', 'mtb'];

  // Reads a way's tags. Null for ways nobody rides: motorways, railways, private roads, ferries.
  function describe(p) {
    const bike = ALLOWED.includes(p.bicycle);
    if (p.access === 'no' && !bike) return null;
    let kind = { path: 'path', track: 'track', service: 'service', minor: 'minor', tertiary: 'tertiary', secondary: 'secondary', primary: 'primary', trunk: 'trunk' }[p.class];
    if (!kind) return null;
    let foot = p.bicycle === 'no' || p.bicycle === 'dismount';
    if (kind === 'path') {
      if (['platform', 'corridor', 'ladder'].includes(p.subclass) || p.indoor) return null;
      if (p.subclass === 'cycleway' || p.subclass === 'bridleway') kind = p.subclass;
      else if (p.subclass === 'footway' || p.subclass === 'pedestrian') kind = bike ? 'cycleway' : 'footway';
      else if (p.subclass === 'steps') { kind = 'footway'; foot = true; }
    }
    if (kind === 'minor' && p.surface === 'unpaved') kind = 'minorUnpaved';
    const mtb = parseInt(p.mtb_scale, 10);
    const paved = p.surface ? p.surface === 'paved' : ['minor', 'tertiary', 'secondary', 'primary', 'trunk', 'service', 'cycleway'].includes(kind) ? true : null;
    return { kind, foot, mtb: mtb >= 0 && mtb <= 6 ? mtb : null, paved, oneway: Number(p.oneway) || 0, bridge: p.brunnel === 'bridge' || p.brunnel === 'tunnel' };
  }
  const cost = (way, style) => STYLES[style][way.kind] * (way.mtb != null ? HARD[style][way.mtb] : 1) * (way.foot ? ON_FOOT : 1);

  // What the rider sees in the breakdown.
  function label(way) {
    if (way.kind === 'own') return 'My trails';
    if (way.kind === 'path' || way.kind === 'bridleway') return 'Trail';
    if (way.kind === 'track' || way.kind === 'minorUnpaved') return 'Dirt road';
    if (way.kind === 'cycleway') return 'Cycle path';
    if (way.kind === 'footway') return 'Footpath';
    return 'Road';
  }

  // ---- one tile as a network -----------------------------------------------------------
  // The part of a line inside a box, as one or more lines.
  function clip(line, x0, y0, x1, y1) {
    const out = [];
    let cur = null;
    for (let i = 1; i < line.length; i++) {
      const [ax, ay] = line[i - 1], [bx, by] = line[i], dx = bx - ax, dy = by - ay;
      let t0 = 0, t1 = 1, inside = true;
      for (const [p, q] of [[-dx, ax - x0], [dx, x1 - ax], [-dy, ay - y0], [dy, y1 - ay]]) {
        if (p === 0) { if (q < 0) inside = false; } else {
          const r = q / p;
          if (p < 0) t0 = Math.max(t0, r); else t1 = Math.min(t1, r);
        }
      }
      if (!inside || t0 > t1) { cur = null; continue; }
      const at = (t) => [Math.round(ax + dx * t), Math.round(ay + dy * t)];
      if (!cur || t0 > 0) { cur = [at(t0)]; out.push(cur); }
      cur.push(at(t1));
      if (t1 < 1) cur = null;
    }
    return out.map((l) => l.filter((p, i) => !i || p[0] !== l[i - 1][0] || p[1] !== l[i - 1][1])).filter((l) => l.length > 1);
  }

  // Splits lines where they meet. Tiles leave out corners that lie on a straight line, so a junction
  // can be missing from one or both of its ways. Bridges and tunnels meet others only at their ends.
  function splitAtJunctions(lines) {
    const CELL = 64, grid = new Map(), segs = [];
    lines.forEach((l, li) => {
      for (let i = 1; i < l.pts.length; i++) {
        const [ax, ay] = l.pts[i - 1], [bx, by] = l.pts[i];
        const s = { li, i, ax, ay, bx, by, cuts: [] }, n = segs.push(s) - 1;
        const cells = new Set(), steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / (CELL / 2)));
        // Walking the line in half-cell steps, with its neighbours, covers every cell it touches.
        for (let k = 0; k <= steps; k++) {
          const x = ax + ((bx - ax) * k) / steps, y = ay + ((by - ay) * k) / steps;
          for (const ox of [-16, 16]) for (const oy of [-16, 16]) cells.add(keyOf(Math.floor((x + ox) / CELL), Math.floor((y + oy) / CELL)));
        }
        for (const c of cells) { if (!grid.has(c)) grid.set(c, []); grid.get(c).push(n); }
      }
    });
    const near = (s, x, y) => {
      const dx = s.bx - s.ax, dy = s.by - s.ay, t = ((x - s.ax) * dx + (y - s.ay) * dy) / (dx * dx + dy * dy);
      return t > 0 && t < 1 && Math.hypot(s.ax + dx * t - x, s.ay + dy * t - y) <= NEAR ? t : null;
    };
    const isEnd = (s, which) => (which ? s.i === lines[s.li].pts.length - 1 : s.i === 1);
    const cutAt = (s, o) => {
      let found = false;
      for (const [which, x, y] of [[0, o.ax, o.ay], [1, o.bx, o.by]]) {
        if (lines[o.li].way.bridge && !isEnd(o, which)) continue;
        if ((x === s.ax && y === s.ay) || (x === s.bx && y === s.by)) { found = true; continue; }
        const t = near(s, x, y);
        if (t != null) { s.cuts.push([t, x, y]); found = true; }
      }
      return found;
    };
    const seen = new Set();
    for (const list of grid.values()) {
      for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
        const a = segs[list[i]], b = segs[list[j]];
        if (a.li === b.li && Math.abs(a.i - b.i) < 2) continue;
        if (Math.max(a.ax, a.bx) + 2 < Math.min(b.ax, b.bx) || Math.max(b.ax, b.bx) + 2 < Math.min(a.ax, a.bx)
          || Math.max(a.ay, a.by) + 2 < Math.min(b.ay, b.by) || Math.max(b.ay, b.by) + 2 < Math.min(a.ay, a.by)) continue;
        const pair = list[i] * segs.length + list[j];
        if (seen.has(pair)) continue;
        seen.add(pair);
        const ba = lines[a.li].way.bridge, bb = lines[b.li].way.bridge;
        const touchA = !ba && cutAt(a, b), touchB = !bb && cutAt(b, a);
        if (touchA || touchB || ba || bb) continue;
        const d1x = a.bx - a.ax, d1y = a.by - a.ay, d2x = b.bx - b.ax, d2y = b.by - b.ay, den = d1x * d2y - d1y * d2x;
        if (!den) continue;
        const t = ((b.ax - a.ax) * d2y - (b.ay - a.ay) * d2x) / den, u = ((b.ax - a.ax) * d1y - (b.ay - a.ay) * d1x) / den;
        if (t <= 0 || t >= 1 || u <= 0 || u >= 1) continue;
        const x = Math.round(a.ax + d1x * t), y = Math.round(a.ay + d1y * t);
        a.cuts.push([t, x, y]); b.cuts.push([u, x, y]);
      }
    }
    // Pieces between neighbouring points, all corners and junctions included.
    const pieces = [];
    for (const s of segs) {
      let [x, y] = [s.ax, s.ay];
      for (const [, cx, cy] of [...s.cuts.sort((p, q) => p[0] - q[0]), [1, s.bx, s.by]]) {
        if (cx === x && cy === y) continue;
        pieces.push([x, y, cx, cy, lines[s.li].way]);
        x = cx; y = cy;
      }
    }
    return pieces;
  }

  // Smallest first.
  class Heap {
    constructor() { this.a = []; }
    get size() { return this.a.length; }
    push(p, v) {
      const a = this.a; let i = a.length;
      a.push([p, v]);
      while (i) { const u = (i - 1) >> 1; if (a[u][0] <= a[i][0]) break; [a[u], a[i]] = [a[i], a[u]]; i = u; }
    }
    pop() {
      const a = this.a, top = a[0], last = a.pop();
      if (a.length) {
        a[0] = last;
        for (let i = 0; ;) {
          let c = 2 * i + 1;
          if (c >= a.length) break;
          if (c + 1 < a.length && a[c + 1][0] < a[c][0]) c++;
          if (a[i][0] <= a[c][0]) break;
          [a[c], a[i]] = [a[i], a[c]]; i = c;
        }
      }
      return top;
    }
  }

  class RouteError extends Error { constructor(code, message) { super(message); this.code = code; } }

  // ---- the router ----------------------------------------------------------------------
  // readTile(z, x, y) resolves to the tile's ways: [{ props, lines: [[[x, y], …], …] }], with x and y
  // from 0 to 4096 inside the tile. An empty list means there is nothing there.
  class Router {
    constructor(readTile) {
      this.readTile = readTile;
      this.own = [];
      this.running = 0;
      this.waiting = [];
      this.clear();
    }
    clear() {
      this.tiles = new Map();  // key → promise, and the finished tile in .done
      this.done = new Map();
      this.nodes = new Map();  // point key → the pieces that leave it
      this.edges = new Map();  // rounded edge points → their key, to join tiles that round differently
    }
    // The rider's saved trails become ways too, so a route can follow one that OpenStreetMap doesn't have.
    setOwnTrails(lines) {
      this.own = lines.map((l) => l.map((c) => toUnits(c[0], c[1]).map(Math.round)));
      this.clear();
    }
    async slot(work) {
      if (this.running >= PARALLEL) await new Promise((go) => this.waiting.push(go));
      this.running++;
      try { return await work(); } finally { this.running--; this.waiting.shift()?.(); }
    }
    tile(tx, ty) {
      const k = tileKey(tx, ty);
      if (!this.tiles.has(k)) {
        const nodes = this.nodes; // the network this tile belongs to, even if it is cleared meanwhile
        const job = this.slot(() => this.readTile(Z, tx, ty)).then((ways) => { if (nodes === this.nodes) this.build(k, tx, ty, ways); });
        job.catch(() => { if (this.tiles.get(k) === job) this.tiles.delete(k); }); // try again next time
        this.tiles.set(k, job);
      }
      return this.tiles.get(k);
    }
    build(k, tx, ty, ways) {
      const ox = tx * TILE, oy = ty * TILE, box = [ox, oy, ox + TILE, oy + TILE], lines = [];
      for (const { props, lines: parts } of ways) {
        const way = describe(props);
        if (!way) continue;
        for (const part of parts) for (const pts of clip(part.map(([x, y]) => [ox + x, oy + y]), ...box)) lines.push({ way, pts });
      }
      const osm = lines.length, own = { kind: 'own', foot: false, mtb: null, paved: null, oneway: 0, bridge: false };
      const link = OWN_LINK / metresPerUnit(oy);
      for (const line of this.own) {
        for (const pts of clip(line, ...box)) lines.push({ way: own, pts });
        for (const [x, y] of [line[0], line.at(-1)]) {
          if (x < box[0] || y < box[1] || x > box[2] || y > box[3]) continue;
          let best = null;
          for (const l of lines.slice(0, osm)) for (let i = 1; i < l.pts.length; i++) {
            if (l.way.bridge) break;
            const p = closest(l.pts[i - 1], l.pts[i], x, y);
            if (p.d <= link && (!best || p.d < best.d)) best = p;
          }
          if (best && (Math.round(best.x) !== x || Math.round(best.y) !== y)) lines.push({ way: own, pts: [[x, y], [Math.round(best.x), Math.round(best.y)]] });
        }
      }
      const m = metresPerUnit(oy + TILE / 2), pieces = [];
      for (const [ax, ay, bx, by, way] of splitAtJunctions(lines)) {
        const a = this.node(ax, ay, box), b = this.node(bx, by, box);
        if (a === b) continue;
        const piece = { a, b, way, len: Math.hypot(bx - ax, by - ay) * m };
        pieces.push(piece);
        this.nodes.get(a).push(piece); this.nodes.get(b).push(piece);
      }
      this.done.set(k, pieces);
    }
    node(x, y, box) {
      let k = keyOf(x, y);
      if (x === box[0] || y === box[1] || x === box[2] || y === box[3]) {
        find: for (const r of [0, 1, 2]) for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) {
          const other = keyOf(x + dx, y + dy);
          if (this.edges.has(other)) { k = other; break find; }
        }
        this.edges.set(k, true);
      }
      if (!this.nodes.has(k)) this.nodes.set(k, []);
      return k;
    }
    // The tiles a point is in, or on the edge of.
    around(x, y, r = 3) {
      const out = new Set();
      for (const dx of [-r, r]) for (const dy of [-r, r]) out.add(tileKey(Math.floor((x + dx) / TILE), Math.floor((y + dy) / TILE)));
      return [...out];
    }
    load(keys) { return Promise.all(keys.map((k) => this.tile(...k.split('/').map(Number)))); }

    // The closest spot on a way, within `radius` metres. Null when there is none.
    async snap([lng, lat], radius) {
      const [x, y] = toUnits(lng, lat), m = metresPerUnit(y), r = radius / m, keys = this.around(x, y, r);
      await this.load(keys);
      let best = null;
      for (const k of keys) for (const piece of this.done.get(k) ?? []) {
        const p = closest(xy(piece.a), xy(piece.b), x, y);
        if (p.d <= r && (!best || p.d < best.d)) best = { ...p, piece };
      }
      return best && { ...best, metres: best.d * m, lngLat: toLngLat(best.x, best.y) };
    }

    // The best way between two points for a style. Points off the network are joined to it in a
    // straight line. Answers { coords, parts: [{ way, metres }] }; `way` is null on those straight lines,
    // which are the first and last piece of coords when `joined` says so.
    async route(from, to, style) {
      const straight = TrailStats.dist(from, to);
      if (straight > MAX_LEG) throw new RouteError('far', 'These points are too far apart');
      const [a, b] = await Promise.all([this.snap(from, 500), this.snap(to, 500)]);
      if (!a || !b) throw new RouteError('none', 'No path or road near this point');
      await this.corridor(a, b);
      const found = await this.search(a, b, style);
      if (!found) throw new RouteError('none', 'No way found between these points');
      const coords = [], parts = [];
      const add = (c, way, metres) => {
        coords.push(c);
        if (!metres) return;
        if (parts.length && parts.at(-1).way === way) parts.at(-1).metres += metres; else parts.push({ way, metres });
      };
      add(from.slice(0, 2), null, 0);
      if (a.metres > 1) add(a.lngLat, null, a.metres);
      for (const s of found) add(toLngLat(s.x, s.y), s.way, s.metres);
      if (b.metres > 1) add(to.slice(0, 2), null, b.metres);
      return { coords: coords.length > 1 ? coords : [from.slice(0, 2), to.slice(0, 2)], parts, joined: [a.metres > 1, b.metres > 1] };
    }
    // Fetches the tiles along the straight line up front, four at a time.
    async corridor(a, b) {
      const keys = new Set(), steps = Math.ceil((Math.hypot(b.x - a.x, b.y - a.y) / TILE) * 2) || 1;
      for (let i = 0; i <= steps; i++) for (const k of this.around(a.x + ((b.x - a.x) * i) / steps, a.y + ((b.y - a.y) * i) / steps, TILE / 3)) keys.add(k);
      await this.load([...keys]);
    }
    // The search is about to leave the loaded tiles, so it will likely want their neighbours next.
    fetchAround(keys) {
      for (const k of keys) {
        const [tx, ty] = k.split('/').map(Number);
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) this.tile(tx + dx, ty + dy).catch(() => {});
      }
    }
    async search(a, b, style) {
      const m = Math.min(metresPerUnit(a.y), metresPerUnit(b.y)) * 0.999, END = -1;
      const rest = (x, y) => Math.hypot(b.x - x, b.y - y) * m;
      const best = new Map(), came = new Map(), closed = new Set(), heap = new Heap(), used = new Set();
      const price = (piece) => cost(piece.way, style);
      const may = (piece, forward) => !piece.way.oneway || piece.way.oneway === (forward ? 1 : -1);
      const reach = (k, g, from, piece, metres, x, y) => {
        if (g >= (best.get(k) ?? Infinity)) return;
        best.set(k, g); came.set(k, { from, piece, metres });
        heap.push(g + (k === END ? 0 : rest(x, y)), k);
      };
      const start = (piece, t) => {
        if (may(piece, true)) reach(piece.b, (1 - t) * piece.len * price(piece), null, piece, (1 - t) * piece.len, ...xy(piece.b));
        if (may(piece, false)) reach(piece.a, t * piece.len * price(piece), null, piece, t * piece.len, ...xy(piece.a));
      };
      start(a.piece, a.t);
      if (a.piece === b.piece && (a.t === b.t || may(a.piece, b.t > a.t))) {
        const metres = Math.abs(b.t - a.t) * a.piece.len;
        reach(END, metres * price(a.piece), null, a.piece, metres);
      }
      while (heap.size) {
        const [, k] = heap.pop();
        if (closed.has(k)) continue;
        closed.add(k);
        if (k === END) break;
        const [x, y] = xy(k), g = best.get(k);
        const missing = this.around(x, y).filter((t) => { used.add(t); return !this.done.has(t); });
        if (used.size > MAX_TILES) return null;
        if (missing.length) {
          this.fetchAround(missing);
          await this.load(missing);
        }
        if (k === b.piece.a && may(b.piece, true)) reach(END, g + b.t * b.piece.len * price(b.piece), k, b.piece, b.t * b.piece.len);
        if (k === b.piece.b && may(b.piece, false)) reach(END, g + (1 - b.t) * b.piece.len * price(b.piece), k, b.piece, (1 - b.t) * b.piece.len);
        for (const piece of this.nodes.get(k) ?? []) {
          const forward = piece.a === k;
          if (!may(piece, forward)) continue;
          const next = forward ? piece.b : piece.a;
          if (!closed.has(next)) reach(next, g + piece.len * price(piece), k, piece, piece.len, ...xy(next));
        }
      }
      if (!came.has(END)) return null;
      const out = [];
      for (let k = END; k !== null; k = came.get(k).from) {
        const { piece, metres } = came.get(k), [x, y] = k === END ? [b.x, b.y] : xy(k);
        out.push({ x, y, way: piece.way, metres });
      }
      return out.reverse();
    }
  }
  const xy = (k) => [k % KEY, Math.floor(k / KEY)];
  function closest([ax, ay], [bx, by], x, y) {
    const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
    const t = l ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l)) : 0;
    const px = ax + dx * t, py = ay + dy * t;
    return { x: px, y: py, t, d: Math.hypot(px - x, py - y) };
  }

  // The ways of a downloaded vector tile, as readTile should give them. VT is lib/vector-tile.min.js.
  function decodeWays(VT, bytes) {
    const layer = new VT.VectorTile(new VT.PbfReader(new Uint8Array(bytes))).layers.transportation, out = [];
    if (!layer) return out;
    const f = TILE / layer.extent;
    for (let i = 0; i < layer.length; i++) {
      const w = layer.feature(i);
      if (w.type === 2) out.push({ props: w.properties, lines: w.loadGeometry().map((l) => l.map((p) => [Math.round(p.x * f), Math.round(p.y * f)])) });
    }
    return out;
  }

  return { Router, RouteError, Heap, STYLES, decodeWays, describe, label, toUnits, toLngLat, xy, closest, metresPerUnit };
});
