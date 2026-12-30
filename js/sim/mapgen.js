// Builds a battle map from a seed. Every map is symmetric under a half turn about its centre
// (tile (q, r) mirrors to (-q, -r)), so both sides get the same ground. Player 0 starts in the
// south (r > 0), player 1 in the north.
//
// A map is plain data:
//   { mode, seed, radius, theme, tiles: [{q, r, t, h}], keeps: [{q, r, owner}], villages: [{q, r}],
//     spawns: [[[q, r], …], [[q, r], …]], camps: [{type, q, r}], chests: [{q, r, tier}] }
// t is a terrain from data.js (T); h is the height: 0 water, 1 low ground, 2 plateau.
import { T } from './data.js';
import { makeRng } from './rng.js';
import { key, dist, disk, neighbors, DIRS } from './hex.js';

const THEMES = ['meadow', 'meadow', 'autumn', 'highland'];

const canonical = (q, r) => r > 0 || (r === 0 && q >= 0);

/** A blobby random field over the tiles: one random value per mirrored pair, smoothed twice. */
function field(rng, cells, index) {
  let v = new Map();
  for (const c of cells) {
    if (!canonical(c.q, c.r)) continue;
    const x = rng.next();
    v.set(key(c.q, c.r), x); v.set(key(-c.q, -c.r), x);
  }
  for (let pass = 0; pass < 2; pass++) {
    const next = new Map();
    for (const c of cells) {
      let sum = v.get(key(c.q, c.r)) * 2, n = 2;
      for (const [nq, nr] of neighbors(c.q, c.r)) if (index.has(key(nq, nr))) { sum += v.get(key(nq, nr)); n++; }
      next.set(key(c.q, c.r), sum / n);
    }
    v = next;
  }
  return v;
}

/** The value below which `share` of the tiles fall. */
function threshold(values, share) {
  const sorted = [...values.values()].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(sorted.length * share)))];
}

export function generateMap(mode, seed, opts = {}) {
  const rng = makeRng((seed >>> 0) ^ (mode === 'conquest' ? 0x51ed270b : 0x2545f491));
  const radius = opts.radius || (mode === 'conquest' ? 7 : 5);
  const conquest = mode === 'conquest';

  // ---- shape: a hexagon with a ragged rim ----
  let cells = disk(0, 0, radius).map(([q, r]) => ({ q, r, t: T.GRASS, h: 1 }));
  const drop = new Set();
  for (const c of cells) {
    if (dist(0, 0, c.q, c.r) !== radius || !canonical(c.q, c.r)) continue;
    const corner = Math.abs(c.q) === radius && (c.r === 0 || Math.abs(c.r) === radius) || (c.q === 0 && Math.abs(c.r) === radius);
    if (corner || rng.chance(0.38)) { drop.add(key(c.q, c.r)); drop.add(key(-c.q, -c.r)); }
  }
  cells = cells.filter((c) => !drop.has(key(c.q, c.r)));
  const index = new Map(cells.map((c) => [key(c.q, c.r), c]));
  const at = (q, r) => index.get(key(q, r));
  const both = (q, r, fn) => { const a = at(q, r), b = at(-q, -r); if (a) fn(a); if (b && b !== a) fn(b); };

  // ---- ground: plateaus, forest, rocks ----
  const high = field(rng, cells, index), wood = field(rng, cells, index);
  const highCut = threshold(high, conquest ? 0.8 : 0.78), woodCut = threshold(wood, conquest ? 0.78 : 0.8);
  for (const c of cells) {
    const k = key(c.q, c.r);
    if (high.get(k) >= highCut) c.h = 2;
    if (wood.get(k) >= woodCut) c.t = T.FOREST;
  }
  for (const c of cells) {
    if (!canonical(c.q, c.r) || c.t !== T.GRASS) continue;
    if (rng.chance(conquest ? 0.055 : 0.07)) both(c.q, c.r, (x) => { x.t = T.ROCK; });
  }

  const map = { mode, seed: seed >>> 0, radius, theme: THEMES[rng.int(THEMES.length)], tiles: cells, keeps: [], villages: [], spawns: [[], []], camps: [], chests: [] };
  const reserved = new Set();                       // tiles that must stay open grass
  const clear = (q, r, flat = true) => both(q, r, (x) => { if (x.t !== T.WATER && x.t !== T.BRIDGE) x.t = T.GRASS; if (flat && x.h > 0) x.h = 1; reserved.add(key(x.q, x.r)); });

  if (conquest) {
    // ---- river: runs east-west through the middle, with three bridges ----
    const river = [[0, 0]];
    let q = 0, r = 0;
    for (;;) {
      const options = [[1, 0], [1, 0], [1, -1], [0, 1]].filter(([dq, dr]) => Math.abs(r + dr) <= 2);
      const [dq, dr] = rng.pick(options);
      q += dq; r += dr;
      if (!at(q, r)) break;
      river.push([q, r]);
    }
    for (const [rq, rr] of river) both(rq, rr, (x) => { x.t = T.WATER; x.h = 0; });
    const side = river[Math.max(2, Math.min(river.length - 2, Math.round(river.length * 0.6)))];
    for (const [bq, br] of [[0, 0], side]) {
      both(bq, br, (x) => { x.t = T.BRIDGE; x.h = 1; });
      for (const [nq, nr] of neighbors(bq, br)) { const n = at(nq, nr); if (n && n.t !== T.WATER && n.t !== T.BRIDGE) clear(nq, nr); }
    }

    // ---- keeps and where the heroes stand ----
    const kq = -(1 + rng.int(4)), kr = radius - 2;
    map.keeps.push({ q: kq, r: kr, owner: 0 }, { q: -kq, r: -kr, owner: 1 });
    for (const [cq, cr] of disk(kq, kr, 2)) if (at(cq, cr)) clear(cq, cr);
    const front = neighbors(kq, kr).filter(([nq, nr]) => at(nq, nr)).sort((a, b) => dist(0, 0, a[0], a[1]) - dist(0, 0, b[0], b[1]) || a[0] - b[0]);
    map.spawns[0] = front.slice(0, 4);
    map.spawns[1] = map.spawns[0].map(([sq, sr]) => [-sq, -sr]);

    // ---- villages: home, flank and frontier for each side ----
    const land = (c) => c.t !== T.WATER && c.t !== T.BRIDGE && c.t !== T.ROCK;
    const south = cells.filter((c) => c.r >= 1 && land(c) && dist(0, 0, c.q, c.r) <= radius - 1);
    const taken = [];
    const far = (c, d) => taken.every((t) => dist(c.q, c.r, t.q, t.r) >= d) && dist(c.q, c.r, kq, kr) >= 2;
    const choose = (list) => {
      const ok = list.filter((c) => !reserved.has(key(c.q, c.r)) || dist(c.q, c.r, kq, kr) === 2);
      if (!ok.length) return null;
      const c = rng.pick(ok);
      taken.push(c); map.villages.push({ q: c.q, r: c.r }, { q: -c.q, r: -c.r }); clear(c.q, c.r, false);
      return c;
    };
    choose(south.filter((c) => { const d = dist(c.q, c.r, kq, kr); return d >= 2 && d <= 3 && c.r >= 3; }));
    choose(south.filter((c) => dist(c.q, c.r, kq, kr) >= 5 && far(c, 4) && c.r >= 2 && c.r <= 4));
    choose(south.filter((c) => c.r >= 1 && c.r <= 2 && far(c, 3) && dist(c.q, c.r, kq, kr) >= 3 && dist(c.q, c.r, 0, 0) >= 2));

    // ---- monsters: a golem holds the middle bridge, skeletons guard a chest on each side ----
    map.camps.push({ type: 'golem', q: 0, r: 0 });
    map.chests.push({ q: 0, r: 0, tier: 2 });
    const spot = south.filter((c) => far(c, 3) && dist(c.q, c.r, kq, kr) >= 4 && c.r >= 2 && !reserved.has(key(c.q, c.r)));
    if (spot.length) {
      const c = rng.pick(spot);
      clear(c.q, c.r, false);
      map.chests.push({ q: c.q, r: c.r, tier: 1 }, { q: -c.q, r: -c.r, tier: 1 });
      const posts = neighbors(c.q, c.r).filter(([nq, nr]) => at(nq, nr) && land(at(nq, nr)) && nr >= 1 && !map.villages.some((v) => v.q === nq && v.r === nr) && dist(nq, nr, kq, kr) >= 2);
      rng.shuffle(posts);
      for (const [gq, gr] of posts.slice(0, 2)) { clear(gq, gr, false); map.camps.push({ type: 'skeleton', q: gq, r: gr }, { type: 'skeleton', q: -gq, r: -gr }); }
    }
  } else {
    // ---- skirmish: two lines of four, chests on the middle row, sometimes a pond ----
    const row = radius - 1;
    map.spawns[0] = [[-2, row], [-1, row], [-3, row], [0, row], [-2, row - 1], [-1, row - 1]].filter(([sq, sr]) => at(sq, sr));
    map.spawns[1] = map.spawns[0].map(([sq, sr]) => [-sq, -sr]);
    for (const [sq, sr] of map.spawns[0]) { clear(sq, sr); for (const [nq, nr] of neighbors(sq, sr)) if (at(nq, nr) && nr < sr) clear(nq, nr); }
    if (rng.chance(0.45)) {
      both(0, 0, (x) => { x.t = T.WATER; x.h = 0; });
      const [dq, dr] = DIRS[rng.int(6)];
      both(dq, dr, (x) => { x.t = T.WATER; x.h = 0; });
    } else clear(0, 0, false);
    const cq = 2 + rng.int(2);
    if (at(cq, 0)) { clear(cq, 0, false); map.chests.push({ q: cq, r: 0, tier: 1 }, { q: -cq, r: 0, tier: 1 }); }
  }

  // ---- make sure everything that matters can be walked to ----
  const passable = (c) => c && c.t !== T.ROCK && c.t !== T.WATER && !map.keeps.some((k) => k.q === c.q && k.r === c.r);
  const goals = [...map.spawns[1], ...map.villages.map((v) => [v.q, v.r]), ...map.chests.map((c) => [c.q, c.r]), ...map.keeps.flatMap((k) => neighbors(k.q, k.r).filter(([nq, nr]) => at(nq, nr)).slice(0, 1))];
  for (let guard = 0; guard < 12; guard++) {
    const seen = new Set([key(...map.spawns[0][0])]);
    const queue = [map.spawns[0][0]];
    while (queue.length) {
      const [cq, cr] = queue.pop();
      for (const [nq, nr] of neighbors(cq, cr)) {
        const n = at(nq, nr), k = key(nq, nr);
        if (!passable(n) || seen.has(k)) continue;
        // a step up or down of more than one level is a cliff; heights are only 1 and 2, so none
        seen.add(k); queue.push([nq, nr]);
      }
    }
    if (goals.every(([gq, gr]) => seen.has(key(gq, gr)))) break;
    // open every rock that touches the reachable ground (mirrored), then look again
    for (const c of cells) {
      if (c.t !== T.ROCK) continue;
      if (neighbors(c.q, c.r).some(([nq, nr]) => seen.has(key(nq, nr)))) both(c.q, c.r, (x) => { x.t = T.GRASS; });
    }
  }
  // no rock or forest on the reserved tiles (a later step may have reserved a tile an earlier one filled)
  for (const c of cells) if (reserved.has(key(c.q, c.r)) && (c.t === T.ROCK || c.t === T.FOREST)) c.t = T.GRASS;
  return map;
}
