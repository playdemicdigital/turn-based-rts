// The rules of Hexmarch. A game is one plain-JSON `state` object; apply(state, command) checks a
// command, changes the state and returns the list of things that happened (events) for the 3D
// view to play back. Nothing here touches the page, the clock or Math.random, so the same
// commands give the same game on every device (that is how online matches stay in step) and the
// whole engine also runs under Node for the bot and the tests.
//
// Commands:  {t:'move', u, q, r}  {t:'attack', u, target}  {t:'attackB', u, b}
//            {t:'skill', u, s, q, r}  {t:'capture', u}  {t:'recruit', b, type}
//            {t:'endTurn'}  {t:'surrender', p}
import { T, RULES, UNITS, SKILLS, PASSIVES, BANNERS, STATUS, atRank } from './data.js';
import { rngNext, hashInts } from './rng.js';
import { key, dist, neighbors, disk, DIRS, straightDir } from './hex.js';
import { generateMap } from './mapgen.js';

export const MAX_LEVEL = 20;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const DEFENSIVE = { guard: true, entrench: true };

// ---------------------------------------------------------------------------------------------
// lookups
// ---------------------------------------------------------------------------------------------
const TILE_INDEX = new WeakMap();
function tileIndex(state) {
  let idx = TILE_INDEX.get(state.map);
  if (!idx) { idx = new Map(state.map.tiles.map((t) => [key(t.q, t.r), t])); TILE_INDEX.set(state.map, idx); }
  return idx;
}
export const tileAt = (state, q, r) => tileIndex(state).get(key(q, r));
export const unitById = (state, id) => state.units.find((u) => u.id === id);
export const unitAt = (state, q, r) => state.units.find((u) => u.q === q && u.r === r);
export const buildingAt = (state, q, r) => state.buildings.find((b) => b.q === q && b.r === r);
export const buildingById = (state, id) => state.buildings.find((b) => b.id === id);
export const keepOf = (state, p) => state.buildings.find((b) => b.kind === 'keep' && b.owner === p);
export const hasStatus = (u, id) => u.st.find((s) => s.id === id);
export const isRanged = (u) => UNITS[u.type].kind !== 'melee';
export const enemyOf = (p) => (p === 0 ? 1 : 0);
export const hostile = (a, b) => a.owner !== b.owner;
export const unitsOf = (state, p) => state.units.filter((u) => u.owner === p);

/** Can a unit stand on this tile (ignoring who else is there)? */
export function walkable(state, tile) {
  if (!tile || tile.t === T.ROCK || tile.t === T.WATER) return false;
  const b = buildingAt(state, tile.q, tile.r);
  return !(b && b.kind === 'keep');
}
function stepCost(from, to) {
  return (to.t === T.FOREST ? 2 : 1) + (to.h > from.h ? 1 : 0);
}

// ---------------------------------------------------------------------------------------------
// making a game
// ---------------------------------------------------------------------------------------------

/** Limit a hero description that came from somewhere else (a save file, the other player). */
export function sanitizeHero(spec) {
  const type = UNITS[spec?.type]?.hero ? spec.type : 'knight';
  const g = spec?.gear || {};
  const num = (v, max) => clamp(Number.isFinite(+v) ? +v : 0, 0, max);
  return {
    type,
    level: clamp(Math.floor(+spec?.level || 1), 1, MAX_LEVEL),
    ranks: [0, 1, 2].map((i) => clamp(Math.floor(+spec?.ranks?.[i] || 1), 1, 3)),
    gear: { atk: num(g.atk, 60), def: num(g.def, 50), hp: num(g.hp, 220), crit: num(g.crit, 0.4), mov: num(g.mov, 1) | 0, lifesteal: num(g.lifesteal, 0.3) },
  };
}

export function heroStats(spec) {
  const d = UNITS[spec.type], L = spec.level, g = spec.gear || {};
  const passive = PASSIVES[d.passive], pr = atRank(passive, spec.ranks?.[2] || 1);
  return {
    maxHp: Math.round(d.hp + d.g.hp * (L - 1) + (g.hp || 0)),
    atk: Math.round(d.atk + d.g.atk * (L - 1) + (g.atk || 0)),
    def: Math.round(d.def + d.g.def * (L - 1) + (g.def || 0)),
    mov: d.mov + (g.mov ? 1 : 0),
    rmin: d.rmin, rmax: d.rmax,
    crit: Math.round((RULES.baseCrit + (g.crit || 0) + (d.passive === 'eagle_eye' ? pr.power : 0)) * 1000) / 1000,
    lifesteal: g.lifesteal || 0,
  };
}

const TROOP_CLASS = (type) => { const d = UNITS[type]; return d.mounted ? 'cavalry' : d.kind === 'ranged' ? 'ranged' : d.siege ? 'heavy' : 'infantry'; };

/** @param power an extra multiplier for a campaign squad's troops (1 = an ordinary troop of that level) */
export function troopStats(type, level, upgrades = {}, power = 1) {
  const d = UNITS[type];
  const m = (1 + RULES.troopLevelScale * (level - 1) + 0.06 * (upgrades[TROOP_CLASS(type)] || 0)) * power;
  return {
    maxHp: Math.round(d.hp * m), atk: Math.round(d.atk * m), def: Math.round(d.def * (1 + (m - 1) * 0.5)),
    mov: d.mov, rmin: d.rmin, rmax: d.rmax, crit: RULES.baseCrit, lifesteal: 0,
  };
}

function newUnit(state, type, owner, q, r, stats, extra = {}) {
  const u = {
    id: state.nextId++, type, owner, q, r, hp: stats.maxHp, ...stats,
    lvl: extra.lvl || 1, hero: !!UNITS[type].hero, ranks: extra.ranks || null, cd: [0, 0], st: [],
    moved: false, acted: false, vet: 0, kills: 0, dmg: 0, heal: 0,
  };
  if (extra.slot !== undefined) u.slot = extra.slot;
  state.units.push(u);
  return u;
}

/**
 * @param setup {mode, seed, players: [{name, banner, bot, heroes: [spec], upgrades}], neutralLevel?, maxRounds?}
 */
export function createGame(setup) {
  const mode = setup.mode === 'conquest' ? 'conquest' : 'skirmish';
  const map = generateMap(mode, setup.seed >>> 0, setup.mapOptions || {});
  const state = {
    v: 1, mode, seed: setup.seed >>> 0, rng: ((setup.seed >>> 0) ^ 0x9e3779b9) >>> 0,
    round: 1, current: 0, winner: null, reason: null, cmds: 0, nextId: 1,
    maxRounds: setup.maxRounds || RULES[mode].maxRounds,
    neutralLevel: 1,
    players: [], map, buildings: [], units: [], chests: map.chests.map((c) => ({ ...c })), fallen: [],
  };
  // a squad is mostly heroes; campaign opponents may also field plain troops or monsters
  const squad = mode === 'conquest' ? 3 : 6;
  const entry = (h) => (UNITS[h?.type] && !UNITS[h.type].hero ? { type: h.type, level: clamp(Math.floor(+h.level || 1), 1, MAX_LEVEL), power: clamp(+h.power || 1, 0.5, 3) } : sanitizeHero(h));
  setup.players.slice(0, 2).forEach((p, i) => {
    const heroes = (p.heroes || []).slice(0, squad).map(entry);
    if (!heroes.length) heroes.push(sanitizeHero({ type: 'knight' }));
    const up = {};
    for (const k of ['infantry', 'ranged', 'cavalry', 'heavy', 'treasury', 'masonry']) up[k] = clamp(Math.floor(+p.upgrades?.[k] || 0), 0, 5);
    state.players.push({
      id: i, name: String(p.name || `Player ${i + 1}`).slice(0, 18), banner: BANNERS[p.banner] ? p.banner : (i ? 'horde' : 'kingdom'),
      bot: p.bot || null, gold: mode === 'conquest' ? RULES.conquest.startGold + up.treasury * 5 + (i === 1 ? RULES.conquest.secondGold : 0) : 0, upgrades: up,
      level: Math.max(...heroes.map((h) => h.level)), heroes,
      stats: { dmg: 0, kills: 0, heal: 0, captures: 0, recruits: 0, loot: [], gold: 0, heroDeaths: 0 },
    });
  });
  state.neutralLevel = clamp(Math.floor(+setup.neutralLevel || Math.round((state.players[0].level + state.players[1].level) / 2)), 1, MAX_LEVEL);

  if (mode === 'conquest') {
    for (const k of map.keeps) {
      const pl = state.players[k.owner];
      const hp = Math.round(RULES.conquest.keepHp * (1 + 0.08 * (pl.level - 1)) * (1 + 0.08 * pl.upgrades.masonry));
      state.buildings.push({ id: state.nextId++, kind: 'keep', q: k.q, r: k.r, owner: k.owner, hp, maxHp: hp, def: RULES.conquest.keepDef + Math.floor(pl.level / 2), atk: Math.round(RULES.conquest.keepAtk * (1 + 0.08 * (pl.level - 1))), used: false });
    }
    for (const v of map.villages) state.buildings.push({ id: state.nextId++, kind: 'village', q: v.q, r: v.r, owner: -1, used: false });
  }
  state.players.forEach((pl, i) => {
    pl.heroes.forEach((spec, slot) => {
      const [q, r] = map.spawns[i][slot] || map.spawns[i][0];
      if (UNITS[spec.type].hero) newUnit(state, spec.type, i, q, r, heroStats(spec), { lvl: spec.level, ranks: spec.ranks, slot });
      else newUnit(state, spec.type, i, q, r, troopStats(spec.type, spec.level, pl.upgrades, spec.power), { lvl: spec.level, slot });
    });
  });
  for (const c of map.camps) {
    const s = troopStats(c.type, state.neutralLevel);
    const u = newUnit(state, c.type, -1, c.q, c.r, s, { lvl: state.neutralLevel });
    u.moved = u.acted = true;
  }
  return state;
}

/** Events that set the scene for the first turn (income is not paid on the very first turn). */
export function openingEvents(state) {
  return [{ e: 'turn', p: state.current, round: state.round }];
}

// ---------------------------------------------------------------------------------------------
// movement
// ---------------------------------------------------------------------------------------------
export function moveBudget(u) {
  if (hasStatus(u, 'root') || hasStatus(u, 'stun')) return 0;
  return u.mov;
}

/**
 * Where a unit can go this turn: Map of tile key -> {q, r, cost, prev, stop}. `stop` is false for
 * tiles it may only pass through (an ally stands there).
 */
export function reachable(state, u, budget = moveBudget(u)) {
  const out = new Map();
  const start = key(u.q, u.r);
  out.set(start, { q: u.q, r: u.r, cost: 0, prev: -1, stop: true });
  if (budget <= 0) return out;
  const occ = new Map(state.units.map((x) => [key(x.q, x.r), x]));
  // tiles in order of cost; the grid is tiny, so a simple array scan is enough
  const open = [start];
  while (open.length) {
    let bi = 0;
    for (let i = 1; i < open.length; i++) { const a = out.get(open[i]), b = out.get(open[bi]); if (a.cost < b.cost || (a.cost === b.cost && open[i] < open[bi])) bi = i; }
    const ck = open.splice(bi, 1)[0];
    const cur = out.get(ck), from = tileAt(state, cur.q, cur.r);
    for (const [nq, nr] of neighbors(cur.q, cur.r)) {
      const to = tileAt(state, nq, nr);
      if (!walkable(state, to)) continue;
      const nk = key(nq, nr), who = occ.get(nk);
      if (who && who.owner !== u.owner) continue;                  // enemies and monsters block
      const cost = cur.cost + stepCost(from, to);
      if (cost > budget) continue;
      const seen = out.get(nk);
      if (seen && (seen.cost < cost || (seen.cost === cost && seen.prev <= ck))) continue;
      out.set(nk, { q: nq, r: nr, cost, prev: ck, stop: !who });
      if (!open.includes(nk)) open.push(nk);
    }
  }
  return out;
}

/** The tiles a unit walks through to reach (q, r), start excluded; null if it cannot stop there. */
export function pathTo(state, u, q, r, reach = reachable(state, u)) {
  const end = reach.get(key(q, r));
  if (!end || !end.stop || end.cost === 0) return null;
  const path = [];
  for (let n = end; n && n.prev !== -1; n = reach.get(n.prev)) path.push([n.q, n.r]);
  return path.reverse();
}

// ---------------------------------------------------------------------------------------------
// attacks
// ---------------------------------------------------------------------------------------------

/** How far a unit standing on (q, r) can hit a target tile. */
export function reachOf(state, u, fromQ, fromR, target) {
  let max = u.rmax;
  if (hasStatus(u, 'entrench')) max += 1;
  if (u.rmax > 1 && target) {
    const a = tileAt(state, fromQ, fromR), b = tileAt(state, target.q, target.r);
    if (a && b && a.h > b.h) max += 1;
  }
  return max;
}
export function inAttackRange(state, u, target, fromQ = u.q, fromR = u.r) {
  const d = dist(fromQ, fromR, target.q, target.r);
  return d >= u.rmin && d <= reachOf(state, u, fromQ, fromR, target);
}
export function canAct(state, u) {
  return state.winner === null && u.owner === state.current && !u.acted && !hasStatus(u, 'stun');
}

/** Units and buildings a unit could attack from a tile (its own by default). */
export function attackTargets(state, u, fromQ = u.q, fromR = u.r) {
  const units = state.units.filter((x) => hostile(u, x) && inAttackRange(state, u, x, fromQ, fromR));
  const buildings = state.buildings.filter((b) => b.kind === 'keep' && b.owner !== u.owner && b.owner >= 0 && inAttackRange(state, u, b, fromQ, fromR));
  return { units, buildings };
}

function adjacentAllies(state, u) {
  return state.units.filter((x) => x.owner === u.owner && x.id !== u.id && dist(x.q, x.r, u.q, u.r) === 1);
}

/** Damage of a hit before the dice: {base, crit} (crit is the chance). opt: mult, pierce, basic, counter, from */
export function damageBase(state, a, d, opt = {}) {
  const def = UNITS[a.type];
  const fq = opt.from ? opt.from[0] : a.q, fr = opt.from ? opt.from[1] : a.r;
  let x = a.atk * (opt.mult || 1);
  if (a.type === 'berserker' && a.ranks) x *= 1 + atRank(PASSIVES.bloodlust, a.ranks[2]).power * (1 - a.hp / a.maxHp);
  const might = hasStatus(a, 'might'), weak = hasStatus(a, 'weaken');
  if (might) x *= 1 + might.power;
  if (weak) x *= 1 - weak.power;
  if (opt.counter) x *= RULES.counterMult;
  if (opt.basic && def.kind === 'ranged' && dist(fq, fr, d.q, d.r) === 1) x *= RULES.pointBlankMult;
  const ta = tileAt(state, fq, fr), td = tileAt(state, d.q, d.r);
  if (ta && td && ta.h > td.h) x *= RULES.highGroundMult;
  if (def.vsRanged && UNITS[d.type].kind !== 'melee') x *= def.vsRanged;
  if (a.type === 'rogue' && a.ranks && !adjacentAllies(state, d).length) x *= 1 + atRank(PASSIVES.ambush, a.ranks[2]).power;
  let pierce = opt.pierce || 0;
  if (a.type === 'mage' && a.ranks) pierce = Math.max(pierce, atRank(PASSIVES.arcane_surge, a.ranks[2]).power);
  x *= RULES.defK / (RULES.defK + d.def * (1 - pierce));
  const siegeMaster = a.type === 'engineer' && a.ranks;
  if (!siegeMaster && td) {
    if (td.t === T.FOREST) x *= RULES.forestCover;
    const b = buildingAt(state, d.q, d.r);
    if (b && b.kind === 'village') x *= RULES.villageCover;
  }
  const guard = hasStatus(d, 'guard'), dug = hasStatus(d, 'entrench');
  if (guard) x *= 1 - guard.power;
  if (dug) x *= 1 - dug.power;
  for (const k of adjacentAllies(state, d)) if (k.type === 'knight' && k.ranks) { x *= 1 - atRank(PASSIVES.bulwark, k.ranks[2]).power; break; }
  return { base: x, crit: a.crit || 0 };
}

export function damageVsBuilding(state, a, b, opt = {}) {
  const def = UNITS[a.type];
  let x = a.atk * (opt.mult || 1);
  if (a.type === 'berserker' && a.ranks) x *= 1 + atRank(PASSIVES.bloodlust, a.ranks[2]).power * (1 - a.hp / a.maxHp);
  const might = hasStatus(a, 'might'), weak = hasStatus(a, 'weaken');
  if (might) x *= 1 + might.power;
  if (weak) x *= 1 - weak.power;
  if (def.kind === 'ranged') x *= RULES.rangedVsStructure;
  if (def.kind === 'magic') x *= RULES.magicVsStructure;
  if (def.siege) x *= def.siege;
  if (a.type === 'engineer' && a.ranks) x *= 1 + atRank(PASSIVES.siege_master, a.ranks[2]).power;   // on top of the ranged penalty
  x *= RULES.defK / (RULES.defK + b.def);
  return x;
}

/** Would the defender strike back after a basic attack from (fromQ, fromR)? */
export function wouldCounter(state, a, d, fromQ = a.q, fromR = a.r) {
  if (!RULES.counter) return false;
  if (hasStatus(d, 'stun')) return false;
  if (a.type === 'rogue' && a.ranks) return false;
  const dd = dist(fromQ, fromR, d.q, d.r);
  const max = d.owner === -1 ? Math.max(3, d.rmax) : reachOf(state, d, d.q, d.r, { q: fromQ, r: fromR });
  return dd >= d.rmin && dd <= max;
}

/** What a basic attack is expected to do, for the on-screen forecast and the bot. */
export function forecast(state, a, d, fromQ = a.q, fromR = a.r) {
  const from = [fromQ, fromR];
  const hit = damageBase(state, a, d, { basic: true, from });
  const v = RULES.variance;
  const out = { min: Math.max(1, Math.round(hit.base * (1 - v))), max: Math.max(1, Math.round(hit.base * (1 + v))), avg: hit.base * (1 + hit.crit * (RULES.critMult - 1)), crit: hit.crit, counter: null };
  out.kill = out.min >= d.hp;
  if (!out.kill && wouldCounter(state, a, d, fromQ, fromR)) {
    const ghost = { ...a, q: fromQ, r: fromR };
    const back = damageBase(state, d, ghost, { basic: true, counter: true });
    out.counter = { min: Math.max(1, Math.round(back.base * (1 - v))), max: Math.max(1, Math.round(back.base * (1 + v))), avg: back.base };
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// things that happen
// ---------------------------------------------------------------------------------------------
function addStatus(state, u, id, turns, power, ev) {
  const fresh = !!DEFENSIVE[id] && u.owner === state.current;
  const old = hasStatus(u, id);
  if (old) { old.turns = Math.max(old.turns, turns); old.power = Math.max(old.power || 0, power || 0); old.fresh = old.fresh || fresh; } else u.st.push({ id, turns, power: power || 0, fresh });
  ev.push({ e: 'status', u: u.id, id, turns });
}

function checkWinner(state, ev) {
  if (state.winner !== null) return;
  let winner = null, reason = null;
  if (state.mode === 'conquest') {
    for (const p of [0, 1]) { const k = keepOf(state, p); if (!k || k.hp <= 0) { winner = enemyOf(p); reason = 'keep'; } }
  } else {
    const alive = [0, 1].map((p) => state.units.some((u) => u.owner === p));
    if (!alive[0] && !alive[1]) { winner = -1; reason = 'wipe'; } else if (!alive[0]) { winner = 1; reason = 'wipe'; } else if (!alive[1]) { winner = 0; reason = 'wipe'; }
  }
  if (winner !== null) { state.winner = winner; state.reason = reason; ev.push({ e: 'end', winner, reason }); }
}

function killUnit(state, u, killer, ev) {
  const i = state.units.indexOf(u);
  if (i < 0) return;
  state.units.splice(i, 1);
  ev.push({ e: 'death', u: u.id });
  if (u.hero && u.owner >= 0) state.players[u.owner].stats.heroDeaths++;
  if (u.hero && u.owner >= 0 && state.mode === 'conquest') state.fallen.push({ type: u.type, owner: u.owner, slot: u.slot, lvl: u.lvl, ranks: u.ranks, turns: RULES.conquest.heroRespawn, kills: u.kills, dmg: u.dmg, heal: u.heal });
  if (u.hero && u.owner >= 0 && state.mode !== 'conquest') state.fallen.push({ type: u.type, owner: u.owner, slot: u.slot, lvl: u.lvl, ranks: u.ranks, turns: -1, kills: u.kills, dmg: u.dmg, heal: u.heal });
  if (killer && killer.owner >= 0 && state.units.includes(killer)) {
    killer.kills++;
    state.players[killer.owner].stats.kills++;
    if (state.mode === 'conquest') {
      // a kill pays: a fixed purse for monsters and heroes, a share of the price for troops
      const amt = u.owner === -1 ? 10 : u.hero ? RULES.conquest.heroBounty : Math.round((UNITS[u.type].cost || 0) * RULES.conquest.bounty);
      if (amt > 0) { state.players[killer.owner].gold += amt; state.players[killer.owner].stats.gold += amt; ev.push({ e: 'gold', p: killer.owner, amt, q: u.q, r: u.r }); }
    }
    if (!killer.hero && killer.vet < RULES.vetMax) {
      killer.vet++;
      const add = Math.max(1, Math.round(killer.maxHp * RULES.vetBonus));
      killer.maxHp += add; killer.hp += add; killer.atk += Math.max(1, Math.round(killer.atk * RULES.vetBonus));
      ev.push({ e: 'vet', u: killer.id, vet: killer.vet, maxHp: killer.maxHp, hp: killer.hp, atk: killer.atk });
    }
  }
  checkWinner(state, ev);
}

/** Roll and deal one hit from unit a to unit d. Returns the damage. */
function hit(state, a, d, opt, ev) {
  const { base, crit } = damageBase(state, a, d, opt);
  const roll = 1 - RULES.variance + 2 * RULES.variance * rngNext(state);
  const isCrit = !opt.counter && rngNext(state) < crit;
  const dmg = Math.max(1, Math.round(base * roll * (isCrit ? RULES.critMult : 1)));
  d.hp = Math.max(0, d.hp - dmg);
  a.dmg += dmg;
  if (a.owner >= 0) state.players[a.owner].stats.dmg += dmg;
  const e = { e: 'hit', a: a.id, u: d.id, dmg, hp: d.hp, crit: isCrit };
  if (opt.counter) e.counter = true;
  if (opt.fx) e.fx = opt.fx;
  ev.push(e);
  if (a.lifesteal > 0 && a.hp > 0 && a.hp < a.maxHp) {
    const amt = Math.min(a.maxHp - a.hp, Math.max(1, Math.round(dmg * a.lifesteal)));
    a.hp += amt; ev.push({ e: 'heal', u: a.id, amt, hp: a.hp });
  }
  if (d.hp <= 0) killUnit(state, d, a, ev);
  else if (a.type === 'shaman' && a.ranks && hostile(a, d)) addStatus(state, d, 'weaken', 1, atRank(PASSIVES.hexcraft, a.ranks[2]).power, ev);
  return dmg;
}

function hitBuilding(state, a, b, opt, ev) {
  const base = damageVsBuilding(state, a, b, opt);
  const roll = 1 - RULES.variance + 2 * RULES.variance * rngNext(state);
  const dmg = Math.max(1, Math.round(base * roll));
  b.hp = Math.max(0, b.hp - dmg);
  a.dmg += dmg;
  if (a.owner >= 0) state.players[a.owner].stats.dmg += dmg;
  ev.push({ e: 'bhit', a: a.id, b: b.id, dmg, hp: b.hp, destroyed: b.hp <= 0 });
  if (b.hp <= 0) checkWinner(state, ev);
  return dmg;
}

function healUnit(state, u, amt, ev, src) {
  const real = Math.min(u.maxHp - u.hp, Math.max(0, Math.round(amt)));
  if (real <= 0) return 0;
  u.hp += real;
  ev.push({ e: 'heal', u: u.id, amt: real, hp: u.hp });
  if (src) { src.heal += real; if (src.owner >= 0) state.players[src.owner].stats.heal += real; }
  return real;
}

function collectChest(state, u, ev) {
  if (u.owner < 0) return;
  const i = state.chests.findIndex((c) => c.q === u.q && c.r === u.r);
  if (i < 0) return;
  const chest = state.chests.splice(i, 1)[0];
  const pl = state.players[u.owner];
  pl.stats.loot.push(chest.tier);
  let gold = 0;
  if (state.mode === 'conquest') { gold = RULES.conquest.chestGold * chest.tier; pl.gold += gold; pl.stats.gold += gold; }
  ev.push({ e: 'loot', u: u.id, q: u.q, r: u.r, tier: chest.tier, gold });
  if (state.mode !== 'conquest') { healUnit(state, u, u.maxHp * 0.3, ev); addStatus(state, u, 'might', 2, 0.2, ev); }
}

// ---------------------------------------------------------------------------------------------
// skills
// ---------------------------------------------------------------------------------------------
export function skillOf(u, idx) {
  const id = UNITS[u.type].skills?.[idx];
  if (!id) return null;
  return { id, def: SKILLS[id], v: atRank(SKILLS[id], u.ranks ? u.ranks[idx] : 1) };
}

function shadowLanding(state, u, target) {
  if (dist(u.q, u.r, target.q, target.r) === 1) return [u.q, u.r];
  let best = null, bestD = Infinity;
  for (const [nq, nr] of neighbors(target.q, target.r)) {
    if (!walkable(state, tileAt(state, nq, nr)) || unitAt(state, nq, nr)) continue;
    const d = dist(u.q, u.r, nq, nr);
    if (d < bestD || (d === bestD && key(nq, nr) < key(best[0], best[1]))) { best = [nq, nr]; bestD = d; }
  }
  return best;
}

/** Tiles a skill may be aimed at from the unit's own tile: [[q, r], …]. */
export function skillTargets(state, u, idx) {
  const s = skillOf(u, idx);
  if (!s) return [];
  const { def, v } = s;
  if (def.target === 'self') return [[u.q, u.r]];
  const [rmin, rmaxBase] = def.range;
  const rmax = v.reach || rmaxBase;
  const out = [];
  if (def.target === 'line') {
    for (let d = 0; d < 6; d++) {
      for (let n = 1; n <= rmax; n++) { const q = u.q + DIRS[d][0] * n, r = u.r + DIRS[d][1] * n; if (tileAt(state, q, r)) out.push([q, r]); }
    }
    return out;
  }
  for (const [q, r] of disk(u.q, u.r, rmax)) {
    const d = dist(u.q, u.r, q, r);
    if (d < rmin || !tileAt(state, q, r)) continue;
    const who = unitAt(state, q, r);
    if (def.target === 'enemy') {
      if (!who || !hostile(u, who)) continue;
      if (s.id === 'shadowstep' && !shadowLanding(state, u, who)) continue;
      out.push([q, r]);
    } else if (def.target === 'ally') {
      if (who && who.owner === u.owner && (s.id !== 'mend' || who.hp < who.maxHp)) out.push([q, r]);
    } else if (def.target === 'empty') {
      if (!who && walkable(state, tileAt(state, q, r))) out.push([q, r]);
    } else out.push([q, r]);
  }
  return out;
}

/** The tiles a skill aimed at (q, r) touches, for the preview on screen and the bot. */
export function skillArea(state, u, idx, q, r) {
  const s = skillOf(u, idx);
  if (!s) return [];
  const { def, v, id } = s;
  if (def.target === 'line') {
    const d = straightDir(u.q, u.r, q, r);
    if (d < 0) return [];
    const out = [];
    for (let n = 1; n <= def.range[1]; n++) { const lq = u.q + DIRS[d][0] * n, lr = u.r + DIRS[d][1] * n; if (tileAt(state, lq, lr)) out.push([lq, lr]); }
    return out;
  }
  if (id === 'cleave') {
    const sides = neighbors(u.q, u.r).filter(([nq, nr]) => dist(nq, nr, q, r) === 1);
    return [[q, r], ...sides].filter(([aq, ar]) => tileAt(state, aq, ar));
  }
  if (def.target === 'self') return disk(u.q, u.r, def.radius || 0).filter(([aq, ar]) => tileAt(state, aq, ar));
  if (def.radius) return disk(q, r, def.radius).filter(([aq, ar]) => tileAt(state, aq, ar));
  return [[q, r]];
}

function runSkill(state, u, idx, q, r, ev) {
  const { id, def, v } = skillOf(u, idx);
  const area = skillArea(state, u, idx, q, r);
  const enemiesIn = (tiles) => state.units.filter((x) => hostile(u, x) && tiles.some(([aq, ar]) => x.q === aq && x.r === ar)).sort((a, b) => a.id - b.id);
  const alliesIn = (tiles) => state.units.filter((x) => x.owner === u.owner && tiles.some(([aq, ar]) => x.q === aq && x.r === ar)).sort((a, b) => a.id - b.id);
  const alive = (x) => state.units.includes(x);
  const target = unitAt(state, q, r);
  ev.push({ e: 'skill', u: u.id, s: id, q, r, area });
  switch (id) {
    case 'shield_bash':
      hit(state, u, target, { mult: v.mult }, ev);
      if (alive(target)) addStatus(state, target, 'stun', 1, 0, ev);
      break;
    case 'rally': for (const a of alliesIn(area)) addStatus(state, a, 'guard', v.turns, v.power, ev); break;
    case 'war_totem': for (const a of alliesIn(area)) addStatus(state, a, 'might', v.turns, v.power, ev); break;
    case 'entrench': addStatus(state, u, 'entrench', v.turns, v.power, ev); break;
    case 'piercing_shot': for (const x of enemiesIn(area)) hit(state, u, x, { mult: v.mult }, ev); break;
    case 'snare_shot':
      hit(state, u, target, { mult: v.mult }, ev);
      if (alive(target)) addStatus(state, target, 'root', v.turns, 0, ev);
      break;
    case 'fireball':
      for (const x of enemiesIn(area)) hit(state, u, x, { mult: x.q === q && x.r === r ? v.mult : v.mult * v.splash }, ev);
      break;
    case 'powder_keg':
      for (const x of enemiesIn(area)) hit(state, u, x, { mult: x.q === q && x.r === r ? v.mult : v.mult * v.splash }, ev);
      for (const b of state.buildings) if (b.kind === 'keep' && b.owner !== u.owner && b.hp > 0 && area.some(([aq, ar]) => b.q === aq && b.r === ar)) hitBuilding(state, u, b, { mult: b.q === q && b.r === r ? v.mult : v.mult * v.splash }, ev);
      break;
    case 'frost_ring':
      for (const x of enemiesIn(area)) { hit(state, u, x, { mult: v.mult }, ev); if (alive(x)) addStatus(state, x, 'root', 1, 0, ev); }
      break;
    case 'mend': healUnit(state, target, u.atk * v.mult + target.maxHp * 0.05, ev, u); break;
    case 'smite':
      hit(state, u, target, { mult: v.mult, pierce: v.pierce }, ev);
      if (alive(target)) addStatus(state, target, 'weaken', v.turns, v.power, ev);
      break;
    case 'cleave': for (const x of enemiesIn(area)) hit(state, u, x, { mult: v.mult }, ev); break;
    case 'war_leap':
      u.q = q; u.r = r;
      ev.push({ e: 'leap', u: u.id, q, r });
      for (const x of enemiesIn(neighbors(q, r))) hit(state, u, x, { mult: v.mult }, ev);
      if (alive(u)) collectChest(state, u, ev);
      break;
    case 'shadowstep': {
      const [lq, lr] = shadowLanding(state, u, target);
      if (lq !== u.q || lr !== u.r) { u.q = lq; u.r = lr; ev.push({ e: 'blink', u: u.id, q: lq, r: lr }); }
      hit(state, u, target, { mult: v.mult }, ev);
      if (alive(u)) collectChest(state, u, ev);
      break;
    }
    case 'venom':
      hit(state, u, target, { mult: v.mult }, ev);
      if (alive(target)) addStatus(state, target, 'poison', v.turns, Math.max(1, Math.round(u.atk * v.power)), ev);
      break;
    case 'chain_lightning': {
      const done = new Set();
      let cur = target, mult = v.mult;
      for (let n = 0; n <= v.jumps && cur; n++) {
        done.add(cur.id);
        const from = cur;
        hit(state, u, cur, { mult, fx: n ? 'chain' : undefined }, ev);
        mult *= v.falloff;
        cur = state.units.filter((x) => hostile(u, x) && !done.has(x.id) && dist(x.q, x.r, from.q, from.r) <= 2)
          .sort((a, b) => dist(a.q, a.r, from.q, from.r) - dist(b.q, b.r, from.q, from.r) || a.hp - b.hp || a.id - b.id)[0];
        if (cur) ev.push({ e: 'arc', from: from.id, fq: from.q, fr: from.r, to: cur.id });
      }
      break;
    }
    default: break;
  }
}

// ---------------------------------------------------------------------------------------------
// turns
// ---------------------------------------------------------------------------------------------
function freeTileNear(state, q, r, towards) {
  let best = null, bestD = Infinity;
  for (let radius = 1; radius <= 3 && !best; radius++) {
    for (const [nq, nr] of disk(q, r, radius)) {
      if (!walkable(state, tileAt(state, nq, nr)) || unitAt(state, nq, nr)) continue;
      const d = dist(nq, nr, towards.q, towards.r) + dist(nq, nr, q, r) * 100;
      if (d < bestD || (d === bestD && key(nq, nr) < key(best[0], best[1]))) { best = [nq, nr]; bestD = d; }
    }
  }
  return best;
}

function startTurn(state, p, ev) {
  const pl = state.players[p];
  ev.push({ e: 'turn', p, round: state.round });
  if (state.mode === 'conquest') {
    const villages = state.buildings.filter((b) => b.kind === 'village' && b.owner === p).length;
    // the side that moves first gets no income on its first turn, so the other side gets none
    // on its first turn either
    const income = state.round === 1 ? 0 : RULES.conquest.keepIncome + villages * RULES.conquest.villageIncome;
    pl.gold += income; pl.stats.gold += income;
    if (income) ev.push({ e: 'income', p, amt: income, gold: pl.gold });
    for (const b of state.buildings) if (b.owner === p) b.used = false;
    // fallen heroes come back beside the keep
    const keep = keepOf(state, p), foe = keepOf(state, enemyOf(p)) || { q: 0, r: 0 };
    for (const f of state.fallen.filter((x) => x.owner === p && x.turns > 0)) {
      if (--f.turns > 0 || !keep) continue;
      const spot = freeTileNear(state, keep.q, keep.r, foe);
      if (!spot) { f.turns = 1; continue; }
      const spec = pl.heroes[f.slot];
      const u = newUnit(state, f.type, p, spot[0], spot[1], heroStats(spec), { lvl: f.lvl, ranks: f.ranks, slot: f.slot });
      u.kills = f.kills; u.dmg = f.dmg; u.heal = f.heal;
      state.fallen.splice(state.fallen.indexOf(f), 1);
      ev.push({ e: 'spawn', unit: { ...u, st: [] }, respawn: true });
    }
  }
  const mine = unitsOf(state, p).sort((a, b) => a.id - b.id);
  for (const u of mine) {
    if (!state.units.includes(u)) continue;
    const poison = hasStatus(u, 'poison');
    if (poison) {
      const dmg = Math.min(u.hp, poison.power);
      u.hp -= dmg;
      ev.push({ e: 'tick', u: u.id, kind: 'poison', amt: dmg, hp: u.hp });
      if (u.hp <= 0) { killUnit(state, u, null, ev); continue; }
    }
    if (UNITS[u.type].regen) healUnit(state, u, u.maxHp * UNITS[u.type].regen, ev);
    if (state.mode === 'conquest') {
      const b = buildingAt(state, u.q, u.r);
      if (b && b.kind === 'village' && b.owner === p) healUnit(state, u, u.maxHp * RULES.conquest.villageHeal, ev);
    }
    u.moved = false; u.acted = false;
    if (u.cd[0] > 0) u.cd[0]--;
    if (u.cd[1] > 0) u.cd[1]--;
  }
  for (const c of mine) {
    if (c.type !== 'cleric' || !c.ranks || !state.units.includes(c)) continue;
    const power = atRank(PASSIVES.mending_aura, c.ranks[2]).power;
    for (const a of [c, ...adjacentAllies(state, c)]) healUnit(state, a, a.maxHp * power, ev, c);
  }
  if (state.mode === 'conquest' && state.winner === null) {
    const keep = keepOf(state, p);
    if (keep && keep.hp > 0) {
      const foes = state.units.filter((x) => x.owner !== p && dist(x.q, x.r, keep.q, keep.r) <= RULES.conquest.keepRange)
        .sort((a, b) => dist(a.q, a.r, keep.q, keep.r) - dist(b.q, b.r, keep.q, keep.r) || a.hp - b.hp || a.id - b.id);
      if (foes.length) {
        const d = foes[0];
        const dmg = Math.max(1, Math.round(keep.atk * RULES.defK / (RULES.defK + d.def)));
        d.hp = Math.max(0, d.hp - dmg);
        ev.push({ e: 'volley', b: keep.id, u: d.id, dmg, hp: d.hp });
        if (d.hp <= 0) killUnit(state, d, null, ev);
      }
    }
  }
}

/**
 * Points of a side when a match runs out of rounds. In Conquest they come from the whole match,
 * not from the last move: the health left in the stronghold (up to 100) plus a tenth of all the
 * gold the side has earned (villages held, captures, kills, chests). Counting what is held at the
 * final moment would hand the match to whoever moves last.
 */
export function scoreOf(state, p) {
  if (state.mode === 'conquest') {
    const keep = keepOf(state, p);
    return Math.round((keep ? keep.hp / keep.maxHp : 0) * 100) + Math.round(state.players[p].stats.gold / 10);
  }
  return Math.round(unitsOf(state, p).reduce((sum, u) => sum + u.hp / u.maxHp, 0) * 1000);
}

function endTurn(state, ev) {
  const p = state.current;
  for (const u of unitsOf(state, p)) {
    for (let i = u.st.length - 1; i >= 0; i--) {
      const s = u.st[i];
      if (s.fresh) { s.fresh = false; continue; }
      if (--s.turns <= 0) { u.st.splice(i, 1); ev.push({ e: 'statusEnd', u: u.id, id: s.id }); }
    }
  }
  if (p === 1) {
    // monsters strike once at the end of the round: the nearest enemy within their reach
    // (weaker when it is not next to them)
    for (const m of state.units.filter((u) => u.owner === -1).sort((a, b) => a.id - b.id)) {
      if (!state.units.includes(m) || state.winner !== null) continue;
      const poison = hasStatus(m, 'poison');
      if (poison) {
        const dmg = Math.min(m.hp, poison.power);
        m.hp -= dmg;
        ev.push({ e: 'tick', u: m.id, kind: 'poison', amt: dmg, hp: m.hp });
        if (m.hp <= 0) { killUnit(state, m, null, ev); continue; }
      }
      if (hasStatus(m, 'stun')) continue;
      const far = (x) => dist(x.q, x.r, m.q, m.r);
      const foes = state.units.filter((x) => x.owner >= 0 && far(x) <= RULES.monsterReach).sort((a, b) => far(a) - far(b) || a.hp - b.hp || a.id - b.id);
      if (!foes.length) continue;
      ev.push({ e: 'attack', u: m.id, target: foes[0].id });
      hit(state, m, foes[0], { basic: true, mult: far(foes[0]) > 1 ? RULES.monsterFarMult : 1 }, ev);
    }
    for (const m of state.units.filter((u) => u.owner === -1)) {
      for (let i = m.st.length - 1; i >= 0; i--) if (--m.st[i].turns <= 0) m.st.splice(i, 1);
    }
    if (state.winner === null && state.round >= state.maxRounds) {
      const a = scoreOf(state, 0), b = scoreOf(state, 1);
      state.winner = a === b ? -1 : a > b ? 0 : 1; state.reason = 'rounds';
      ev.push({ e: 'end', winner: state.winner, reason: 'rounds' });
    }
    if (state.winner === null) state.round++;
  }
  if (state.winner !== null) return;
  state.current = enemyOf(p);
  startTurn(state, state.current, ev);
}

// ---------------------------------------------------------------------------------------------
// commands
// ---------------------------------------------------------------------------------------------
export function recruitSpot(state, b) {
  const foe = keepOf(state, enemyOf(b.owner)) || { q: 0, r: 0 };
  if (b.kind === 'village' && !unitAt(state, b.q, b.r)) return [b.q, b.r];
  let best = null, bestD = Infinity;
  for (const [nq, nr] of neighbors(b.q, b.r)) {
    if (!walkable(state, tileAt(state, nq, nr)) || unitAt(state, nq, nr)) continue;
    const d = dist(nq, nr, foe.q, foe.r);
    if (d < bestD || (d === bestD && key(nq, nr) < key(best[0], best[1]))) { best = [nq, nr]; bestD = d; }
  }
  return best;
}

/** What a building can train right now: [{type, cost, ok, why}] (empty if it cannot train at all). */
export function recruitOptions(state, b) {
  if (state.mode !== 'conquest' || !b || b.owner !== state.current || state.winner !== null) return [];
  const pl = state.players[b.owner];
  const count = unitsOf(state, b.owner).length + state.fallen.filter((f) => f.owner === b.owner && f.turns > 0).length;
  const spot = recruitSpot(state, b);
  // a stronghold with an enemy at its walls is under siege and cannot train
  const siege = b.kind === 'keep' && state.units.some((u) => u.owner === enemyOf(b.owner) && dist(u.q, u.r, b.q, b.r) === 1);
  return BANNERS[pl.banner].troops.map((type) => {
    const cost = UNITS[type].cost;
    const why = b.used ? 'Already trained here this turn' : siege ? 'Under siege: enemies at the walls' : !spot ? 'No free tile beside it' : count >= RULES.conquest.unitCap ? `Army is full (${RULES.conquest.unitCap})` : pl.gold < cost ? 'Not enough gold' : null;
    return { type, cost, ok: !why, why };
  });
}

export function canCapture(state, u) {
  if (state.mode !== 'conquest' || !canAct(state, u)) return false;
  const b = buildingAt(state, u.q, u.r);
  return !!b && b.kind === 'village' && b.owner !== u.owner;
}

const fail = (error) => ({ ok: false, error, events: [] });

/** Check a command and carry it out. Returns {ok, events, error}. The state only changes if ok. */
export function apply(state, cmd) {
  if (!cmd || typeof cmd !== 'object') return fail('bad command');
  if (state.winner !== null) return fail('the game is over');
  const ev = [];
  const p = state.current;
  if (cmd.t === 'surrender') {
    const who = cmd.p === 1 ? 1 : 0;
    state.winner = enemyOf(who); state.reason = 'surrender';
    ev.push({ e: 'end', winner: state.winner, reason: 'surrender' });
    state.cmds++;
    return { ok: true, events: ev };
  }
  if (cmd.t === 'endTurn') { endTurn(state, ev); state.cmds++; return { ok: true, events: ev }; }
  if (cmd.t === 'recruit') {
    const b = buildingById(state, cmd.b);
    const opt = recruitOptions(state, b).find((o) => o.type === cmd.type);
    if (!opt) return fail('cannot train that here');
    if (!opt.ok) return fail(opt.why);
    const pl = state.players[p];
    const [q, r] = recruitSpot(state, b);
    pl.gold -= opt.cost; pl.stats.recruits++; b.used = true;
    const u = newUnit(state, cmd.type, p, q, r, troopStats(cmd.type, pl.level, pl.upgrades), { lvl: pl.level });
    u.moved = u.acted = true;
    ev.push({ e: 'spawn', unit: { ...u, st: [] }, b: b.id, gold: pl.gold });
    state.cmds++;
    return { ok: true, events: ev };
  }
  const u = unitById(state, cmd.u);
  if (!u) return fail('no such unit');
  if (u.owner !== p) return fail('not your unit');
  if (hasStatus(u, 'stun')) return fail('stunned');

  if (cmd.t === 'move') {
    if (u.moved || u.acted) return fail('already moved');
    const path = pathTo(state, u, cmd.q | 0, cmd.r | 0);
    if (!path) return fail('cannot reach that tile');
    const from = [u.q, u.r];
    [u.q, u.r] = path[path.length - 1];
    u.moved = true;
    ev.push({ e: 'move', u: u.id, from, path });
    collectChest(state, u, ev);
  } else if (cmd.t === 'attack') {
    if (u.acted) return fail('already acted');
    const d = unitById(state, cmd.target);
    if (!d || !hostile(u, d)) return fail('bad target');
    if (!inAttackRange(state, u, d)) return fail('out of range');
    u.acted = true; u.moved = true;
    ev.push({ e: 'attack', u: u.id, target: d.id });
    const counter = wouldCounter(state, u, d);
    hit(state, u, d, { basic: true }, ev);
    if (counter && state.units.includes(d) && state.units.includes(u) && state.winner === null) hit(state, d, u, { basic: true, counter: true }, ev);
  } else if (cmd.t === 'attackB') {
    if (u.acted) return fail('already acted');
    const b = buildingById(state, cmd.b);
    if (!b || b.kind !== 'keep' || b.owner === u.owner || b.hp <= 0) return fail('bad target');
    if (!inAttackRange(state, u, b)) return fail('out of range');
    u.acted = true; u.moved = true;
    ev.push({ e: 'attack', u: u.id, b: b.id });
    hitBuilding(state, u, b, {}, ev);
  } else if (cmd.t === 'skill') {
    if (u.acted) return fail('already acted');
    const idx = cmd.s === 1 ? 1 : 0;
    const s = skillOf(u, idx);
    if (!s || !u.hero) return fail('no such skill');
    if (u.cd[idx] > 0) return fail('skill is recharging');
    const q = cmd.q | 0, r = cmd.r | 0;
    if (!skillTargets(state, u, idx).some(([tq, tr]) => tq === q && tr === r)) return fail('bad target');
    u.acted = true; u.moved = true; u.cd[idx] = s.v.cd;
    runSkill(state, u, idx, q, r, ev);
  } else if (cmd.t === 'capture') {
    if (!canCapture(state, u)) return fail('nothing to capture here');
    const b = buildingAt(state, u.q, u.r);
    const from = b.owner;
    b.owner = u.owner; b.used = true; u.acted = true; u.moved = true;
    state.players[p].stats.captures++;
    state.players[p].gold += RULES.conquest.captureGold; state.players[p].stats.gold += RULES.conquest.captureGold;
    ev.push({ e: 'capture', u: u.id, b: b.id, owner: b.owner, from, gold: RULES.conquest.captureGold });
  } else return fail('unknown command');
  state.cmds++;
  return { ok: true, events: ev };
}

// ---------------------------------------------------------------------------------------------
// checksums and copies
// ---------------------------------------------------------------------------------------------
/** A number that is the same on two devices only if their games are in the same position. */
export function hashState(state) {
  const v = [state.round, state.current, state.rng, state.winner === null ? 9 : state.winner, state.cmds, state.chests.length, state.fallen.length];
  for (const pl of state.players) v.push(pl.gold, pl.stats.dmg, pl.stats.kills);
  for (const b of state.buildings) v.push(b.id, b.owner, b.hp || 0, b.used ? 1 : 0);
  for (const u of state.units) {
    v.push(u.id, u.owner, u.q, u.r, u.hp, u.maxHp, u.atk, (u.moved ? 1 : 0) | (u.acted ? 2 : 0), u.cd[0], u.cd[1], u.vet);
    for (const s of u.st) v.push(s.id.charCodeAt(0) * 31 + s.id.charCodeAt(1), s.turns, Math.round(s.power * 100), s.fresh ? 1 : 0);
  }
  return hashInts(...v);
}

export const cloneState = (state) => JSON.parse(JSON.stringify(state));

/** Every command the current player could give right now (for tests and the bot's fallback). */
export function legalCommands(state) {
  const out = [{ t: 'endTurn' }];
  if (state.winner !== null) return [];
  const p = state.current;
  for (const b of state.buildings) if (b.owner === p) for (const o of recruitOptions(state, b)) if (o.ok) out.push({ t: 'recruit', b: b.id, type: o.type });
  for (const u of unitsOf(state, p)) {
    if (hasStatus(u, 'stun')) continue;
    if (!u.moved && !u.acted) for (const n of reachable(state, u).values()) if (n.stop && n.cost > 0) out.push({ t: 'move', u: u.id, q: n.q, r: n.r });
    if (u.acted) continue;
    const t = attackTargets(state, u);
    for (const d of t.units) out.push({ t: 'attack', u: u.id, target: d.id });
    for (const b of t.buildings) out.push({ t: 'attackB', u: u.id, b: b.id });
    if (u.hero) for (const idx of [0, 1]) if (u.cd[idx] === 0) for (const [q, r] of skillTargets(state, u, idx)) out.push({ t: 'skill', u: u.id, s: idx, q, r });
    if (canCapture(state, u)) out.push({ t: 'capture', u: u.id });
  }
  return out;
}
