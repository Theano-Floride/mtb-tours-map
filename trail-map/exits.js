/* Suggests emergency exits for a trail: the spots where a group can leave it for a road.
   Pure logic: works in the browser (window.TrailExits) and in Node (module.exports).

   The trail is laid over the paths and roads of OpenStreetMap (router.js reads them). From every 20 m
   of it, the shortest way on foot to a road or dirt road is worked out. Where those ways leave the
   trail, there is an exit. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./terrain.js'), require('./router.js'));
  else root.TrailExits = factory(root.TrailStats, root.TrailRouter);
})(typeof self !== 'undefined' ? self : this, function (TrailStats, TrailRouter) {
  'use strict';
  const STEP = 20;          // metres between the spots looked at
  const TOUCH = 20;         // a way this close to the trail meets it
  const ON_TRAIL = 25;      // a way out this close to the trail still follows it
  const REACH = 2000;       // metres around the trail that are searched, and the longest walk out
  const LONG_CONTACT = 400; // a road that runs along the trail for longer gives an exit at both ends
  const SPACING = 250;      // metres of trail between two exits, more on long trails
  const WORTH = 100;        // a walk out must be the shortest one for at least this much trail
  const MAX_TILES = 400;
  const { xy, closest, metresPerUnit, toUnits, toLngLat, Heap } = TrailRouter;

  const PAVED = ['minor', 'service', 'tertiary', 'secondary', 'primary', 'trunk'];
  const isRoad = (w) => PAVED.includes(w.kind);
  // Rough tracks are left out: a rescue car would not get through.
  const isDirt = (w) => w.kind === 'minorUnpaved' || (w.kind === 'track' && !(w.mtb >= 3));
  const isDrivable = (w) => isRoad(w) || isDirt(w);

  // Shortest distance from every point to the nearest target, with the way there in `next`.
  function nearest(router, spots, targets, touch) {
    const best = new Map(), next = new Map(), closed = new Set(), heap = new Heap();
    const reach = (k, d, via) => { if (d < (best.get(k) ?? Infinity)) { best.set(k, d); next.set(k, via); heap.push(d, k); } };
    for (const [k, pieces] of router.nodes) if (pieces.some((p) => targets(p.way))) reach(k, 0, null);
    const linked = new Map(); // network point → the spots of the trail that touch its ways
    const link = (k, s) => { if (!linked.has(k)) linked.set(k, []); linked.get(k).push(s); };
    spots.forEach((s, i) => {
      if (s[touch]) reach(-1 - i, s[touch].metres, null);
      for (const l of s.links) {
        link(l.piece.a, [i, l.metres + l.t * l.piece.len]);
        link(l.piece.b, [i, l.metres + (1 - l.t) * l.piece.len]);
      }
    });
    while (heap.size) {
      const [d, k] = heap.pop();
      if (closed.has(k)) continue;
      closed.add(k);
      if (k < 0) {
        const i = -1 - k;
        for (const j of [i - 1, i + 1]) if (spots[j]) reach(-1 - j, d + Math.abs(spots[j].d - spots[i].d), k);
        for (const l of spots[i].links) {
          reach(l.piece.a, d + l.metres + l.t * l.piece.len, k);
          reach(l.piece.b, d + l.metres + (1 - l.t) * l.piece.len, k);
        }
      } else {
        for (const p of router.nodes.get(k) ?? []) reach(p.a === k ? p.b : p.a, d + p.len, k);
        for (const [i, metres] of linked.get(k) ?? []) reach(-1 - i, d + metres, k);
      }
    }
    return { best, next };
  }

  // Leaves out the corners that don't change the line by more than `tolerance` metres.
  function simplify(line, tolerance) {
    if (line.length < 3) return line;
    const m = metresPerUnit(line[0][1]), [a, b] = [line[0], line.at(-1)];
    let far = 0, at = 0;
    for (let i = 1; i < line.length - 1; i++) { const d = closest(a, b, ...line[i]).d * m; if (d > far) { far = d; at = i; } }
    if (far <= tolerance) return [a, b];
    return [...simplify(line.slice(0, at + 1), tolerance).slice(0, -1), ...simplify(line.slice(at), tolerance)];
  }

  // Resolves to the exits in riding order:
  // { at: [lng, lat], m, kind, walk, toRoad, up, down, way }
  //   m: metres from the start.  kind: 'road' or 'dirt' when a car gets to the exit itself, otherwise 'path'.
  //   walk: metres on foot to a road or dirt road, with its climb (up) and drop (down).
  //   toRoad: metres from the exit to a paved road, null when none was found nearby.
  //   way: the line from the exit to the road.
  async function find(coords, readTile, dem) {
    const router = new TrailRouter.Router(readTile);
    const spots = TrailStats.densify(coords, STEP).map((p) => { const [x, y] = toUnits(p.lon, p.lat); return { x, y, d: p.d, at: [p.lon, p.lat], links: [] }; });
    if (spots.length < 2) return [];
    const m = metresPerUnit(spots[0].y), keys = new Set();
    for (let i = 0; i < spots.length; i += 10) {
      const r = REACH / m, { x, y } = spots[i], T = 4096;
      for (let tx = Math.floor((x - r) / T); tx <= Math.floor((x + r) / T); tx++) for (let ty = Math.floor((y - r) / T); ty <= Math.floor((y + r) / T); ty++) keys.add(`${tx}/${ty}`);
    }
    if (keys.size > MAX_TILES) throw new Error('This trail is too long to search');
    await router.load([...keys]);

    // Which ways each spot touches: the closest road, dirt road and path.
    for (const s of spots) {
      for (const k of router.around(s.x, s.y, TOUCH / m)) for (const piece of router.done.get(k) ?? []) {
        const c = closest(xy(piece.a), xy(piece.b), s.x, s.y), metres = c.d * m;
        if (metres > TOUCH) continue;
        const kind = isRoad(piece.way) ? 'road' : isDirt(piece.way) ? 'dirt' : 'path';
        if (!s[kind] || metres < s[kind].metres) s[kind] = { piece, t: c.t, metres };
      }
      s.links = [s.road, s.dirt, s.path].filter(Boolean);
      s.car = [s.road, s.dirt].filter(Boolean).sort((a, b) => a.metres - b.metres)[0];
    }
    const toCar = nearest(router, spots, isDrivable, 'car'), toPaved = nearest(router, spots, isRoad, 'road');

    const place = (k) => (k < 0 ? [spots[-1 - k].x, spots[-1 - k].y] : xy(k));
    const along = new Map(); // point → the spot of the trail it is on, or -1
    const spotAt = (k) => {
      if (k < 0) return -1 - k;
      if (!along.has(k)) {
        const [x, y] = xy(k);
        let best = -1, d = ON_TRAIL / m;
        spots.forEach((s, i) => { const e = Math.hypot(s.x - x, s.y - y); if (e <= d) { d = e; best = i; } });
        along.set(k, best);
      }
      return along.get(k);
    };
    // Where the way out from a spot leaves the trail for good.
    const leaves = (tree) => {
      const known = new Map();
      return (from) => {
        const chain = [];
        let k = from, found = -1;
        for (; k != null; k = tree.next.get(k)) { if (known.has(k)) { found = known.get(k); break; } chain.push(k); }
        for (const c of chain.reverse()) { if (found < 0) found = spotAt(c); known.set(c, found); }
        return found;
      };
    };

    const found = new Map(); // spot → { serves }
    const candidate = (i, serves) => { if (!found.has(i)) found.set(i, { serves: 0 }); found.get(i).serves += serves; };
    for (const touch of ['road', 'dirt']) {
      for (let i = 0; i < spots.length; i++) {
        if (!spots[i][touch]) continue;
        let end = i;
        for (let j = i + 1; j < spots.length && j - end <= 3; j++) if (spots[j][touch]) end = j;
        if (spots[end].d - spots[i].d > LONG_CONTACT) { candidate(i, Infinity); candidate(end, Infinity); } else {
          let close = i;
          for (let j = i; j <= end; j++) if (spots[j][touch] && spots[j][touch].metres < spots[close][touch].metres) close = j;
          candidate(close, Infinity);
        }
        i = end;
      }
    }
    const leaveForCar = leaves(toCar), leaveForRoad = leaves(toPaved);
    spots.forEach((s, i) => {
      const k = -1 - i;
      // On a dirt road a car can already come, so what matters there is the turn to the paved road.
      const at = s.car ? (!s.road && toPaved.best.has(k) ? leaveForRoad(k) : -1) : toCar.best.has(k) ? leaveForCar(k) : -1;
      if (at >= 0) candidate(at, STEP);
    });

    const trace = (tree, k) => { const out = []; for (; k != null; k = tree.next.get(k)) out.push(k); return out; };
    const options = [...found].map(([i, { serves }]) => {
      const k = -1 - i, s = spots[i], walk = s.car ? 0 : toCar.best.get(k) ?? Infinity;
      return { i, k, s, walk, serves };
    }).filter((o) => o.walk <= REACH && (o.walk === 0 || o.serves >= WORTH))
      .sort((a, b) => a.walk - b.walk || (a.s.road ? 0 : 1) - (b.s.road ? 0 : 1) || (toPaved.best.get(a.k) ?? 1e9) - (toPaved.best.get(b.k) ?? 1e9));
    const apart = Math.max(SPACING, spots.at(-1).d / 30), chosen = [];
    for (const o of options) if (chosen.every((c) => Math.abs(c.s.d - o.s.d) >= apart)) chosen.push(o);

    const exits = [];
    for (const { k, s, walk } of chosen.sort((a, b) => a.s.d - b.s.d)) {
      const foot = walk ? trace(toCar, k) : [k], end = foot.at(-1);
      const rest = toPaved.best.get(end), road = rest == null ? [] : trace(toPaved, end).slice(1);
      const line = (list) => simplify(list.map(place), 5).map(([x, y]) => toLngLat(x, y).map((v) => +v.toFixed(6)));
      let up = 0, down = 0;
      if (walk) {
        const pts = TrailStats.densify(line(foot), 20);
        try {
          await dem.prepare(pts);
          ({ up, down } = TrailStats.climb(TrailStats.smooth(pts.map((p) => dem.sample(p.lon, p.lat)), pts.map((p) => p.d), 40), 3));
        } catch (e) { up = down = null; }
      }
      exits.push({
        at: s.at.map((v) => +v.toFixed(6)), m: Math.round(s.d), kind: walk ? 'path' : s.road ? 'road' : 'dirt',
        walk: Math.round(walk), up: up == null ? null : Math.round(up), down: down == null ? null : Math.round(down),
        toRoad: rest == null ? null : Math.round(walk + rest), way: line([...foot, ...road]),
      });
    }
    return exits;
  }

  // The longest part of the trail without an exit, as [from, to] in metres.
  function longestGap(exits, total) {
    const stops = [0, ...exits.map((e) => e.m).sort((a, b) => a - b), total];
    let gap = [0, 0];
    for (let i = 1; i < stops.length; i++) if (stops[i] - stops[i - 1] > gap[1] - gap[0]) gap = [stops[i - 1], stops[i]];
    return gap;
  }
  // How far along the trail its closest spot to a point is: { m, at, metres away }.
  function along(coords, at) {
    const [x, y] = toUnits(...at), m = metresPerUnit(y);
    let d = 0, best = null;
    for (let i = 1; i < coords.length; i++) {
      const len = TrailStats.dist(coords[i - 1], coords[i]), c = closest(toUnits(coords[i - 1][0], coords[i - 1][1]), toUnits(coords[i][0], coords[i][1]), x, y);
      if (!best || c.d * m < best.away) best = { m: Math.round(d + c.t * len), at: toLngLat(c.x, c.y).map((v) => +v.toFixed(6)), away: c.d * m };
      d += len;
    }
    return best;
  }

  return { find, longestGap, along };
});
