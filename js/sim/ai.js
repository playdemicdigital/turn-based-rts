// The computer opponent. nextCommand(state, level) looks at the position and returns the single
// best command for the side whose turn it is; the caller applies it and asks again until it gets
// {t:'endTurn'}. It keeps no memory between calls, so it can take over any side at any moment
// (also for a player who dropped out of an online match), and it only uses the rules' own
// functions and a hash of the position for its dice, so it stays in step on every device.
import { T, RULES, UNITS, BANNERS } from './data.js';
import { hashInts } from './rng.js';
import { key, dist, neighbors, disk } from './hex.js';
import {
  tileAt, unitAt, buildingAt, keepOf, unitsOf, hasStatus, hostile, enemyOf, reachable, inAttackRange,
  damageBase, damageVsBuilding, wouldCounter, skillOf, skillTargets, skillArea, recruitOptions, walkable,
} from './game.js';

export const LEVELS = {
  easy: { noise: 0.45, caution: 0.35, skill: 0.55, greed: 0.8, recruitEvery: 2, focus: 0.3 },
  normal: { noise: 0.12, caution: 0.8, skill: 1, greed: 1, recruitEvery: 1, focus: 0.6 },
  hard: { noise: 0, caution: 1, skill: 1, greed: 1.1, recruitEvery: 1, focus: 1 },
};

const worth = (u) => (u.hero ? 60 + u.lvl : u.owner === -1 ? 14 : (UNITS[u.type].cost || 25) + 5);
const crit = (hitInfo) => hitInfo.base * (1 + hitInfo.crit * (RULES.critMult - 1));

/** How much it is worth to deal `dmg` to unit d. */
function dmgValue(d, dmg, focus) {
  const real = Math.min(dmg, d.hp);
  let v = (real / d.maxHp) * worth(d);
  if (dmg >= d.hp) v += worth(d) * 0.7;
  else v += focus * worth(d) * 0.25 * (1 - (d.hp - real) / d.maxHp);          // prefer finishing wounded targets
  return v;
}

/** Expected damage each enemy could do next turn to something standing on each tile. */
function threatMap(state, me) {
  const out = new Map();
  for (const e of state.units) {
    if (e.owner === me) continue;
    if (hasStatus(e, 'stun')) continue;
    const reach = e.owner === -1 ? new Map([[key(e.q, e.r), { q: e.q, r: e.r, stop: true }]]) : reachable(state, e, hasStatus(e, 'root') ? 0 : e.mov);
    const range = e.rmax + (e.rmax > 1 ? 1 : 0);
    const seen = new Set();
    for (const n of reach.values()) {
      if (!n.stop) continue;
      for (const [q, r] of disk(n.q, n.r, e.owner === -1 ? RULES.monsterReach : range)) {
        const k = key(q, r);
        if (seen.has(k)) continue;
        seen.add(k);
        let list = out.get(k);
        if (!list) out.set(k, (list = []));
        list.push(e);
      }
    }
  }
  return out;
}

function threatAt(state, u, q, r, threats) {
  const list = threats.get(key(q, r));
  if (!list) return 0;
  const ghost = { ...u, q, r };
  let sum = 0;
  for (const e of list) {
    const mult = e.hero ? 1.15 : 1;                                   // heroes also have skills
    sum += damageBase(state, e, ghost, { basic: true, from: [e.q, e.r] }).base * mult;
  }
  return sum;
}

/** Value of using skill idx from tile (pq, pr) on (tq, tr); also where the unit ends up. */
function skillValue(state, u, idx, pq, pr, tq, tr, ctx) {
  const ghost = { ...u, q: pq, r: pr };
  const s = skillOf(u, idx);
  const { id, v } = s;
  const area = skillArea(state, ghost, idx, tq, tr);
  const inArea = (x) => area.some(([aq, ar]) => x.q === aq && x.r === ar);
  const foes = state.units.filter((x) => hostile(u, x) && inArea(x));
  const friends = state.units.filter((x) => x.owner === u.owner && x.id !== u.id && inArea(x));
  const target = unitAt(state, tq, tr);
  const est = (d, mult, pierce) => crit(damageBase(state, ghost, d, { mult, pierce, from: [pq, pr] }));
  const f = ctx.L.focus;
  let value = 0, end = [pq, pr];
  switch (id) {
    case 'shield_bash': value = dmgValue(target, est(target, v.mult), f) + (target.owner === -1 ? 2 : worth(target) * 0.3); break;
    case 'snare_shot': value = dmgValue(target, est(target, v.mult), f) + (UNITS[target.type].kind === 'melee' && target.owner !== -1 ? worth(target) * 0.18 * v.turns : 1); break;
    case 'smite': value = dmgValue(target, est(target, v.mult, v.pierce), f) + (target.owner === -1 ? 1 : worth(target) * 0.12); break;
    case 'venom': value = dmgValue(target, est(target, v.mult) + Math.round(u.atk * v.power) * v.turns * 0.8, f); break;
    case 'piercing_shot': case 'cleave': for (const x of foes) value += dmgValue(x, est(x, v.mult), f); break;
    case 'fireball': for (const x of foes) value += dmgValue(x, est(x, x.q === tq && x.r === tr ? v.mult : v.mult * v.splash), f); break;
    case 'powder_keg':
      for (const x of foes) value += dmgValue(x, est(x, x.q === tq && x.r === tr ? v.mult : v.mult * v.splash), f);
      for (const b of state.buildings) if (b.kind === 'keep' && b.owner !== u.owner && b.hp > 0 && area.some(([aq, ar]) => b.q === aq && b.r === ar)) value += keepValue(b, damageVsBuilding(state, u, b, { mult: b.q === tq && b.r === tr ? v.mult : v.mult * v.splash }));
      break;
    case 'frost_ring': for (const x of foes) value += dmgValue(x, est(x, v.mult), f) + (UNITS[x.type].kind === 'melee' && x.owner !== -1 ? worth(x) * 0.15 : 0); break;
    case 'mend': {
      const who = target || u;
      const amt = Math.min(who.maxHp - who.hp, u.atk * v.mult + who.maxHp * 0.05);
      value = (amt / who.maxHp) * worth(who) * 1.1;
      if (amt < who.maxHp * 0.12) value = 0;
      break;
    }
    case 'rally': {
      for (const x of [u, ...friends]) { const t = threatAt(state, x, x.id === u.id ? pq : x.q, x.id === u.id ? pr : x.r, ctx.threats); value += (Math.min(t, x.hp) / x.maxHp) * worth(x) * v.power * 1.6; }
      break;
    }
    case 'war_totem': {
      for (const x of [u, ...friends]) {
        const near = state.units.some((e) => hostile(x, e) && e.owner !== -1 && dist(e.q, e.r, x.q, x.r) <= x.mov + x.rmax + 1);
        if (near) value += x.atk * v.power * 1.4;
      }
      break;
    }
    case 'entrench': value = (Math.min(threatAt(state, u, pq, pr, ctx.threats), u.hp) / u.maxHp) * worth(u) * v.power * 1.5; break;
    case 'war_leap': {
      end = [tq, tr];
      const landed = { ...u, q: tq, r: tr };
      for (const x of state.units) if (hostile(u, x) && dist(x.q, x.r, tq, tr) === 1) value += dmgValue(x, crit(damageBase(state, landed, x, { mult: v.mult })), f);
      break;
    }
    case 'shadowstep': {
      let best = [pq, pr], bestD = Infinity;
      if (dist(pq, pr, tq, tr) > 1) {
        for (const [nq, nr] of neighbors(tq, tr)) {
          if (!walkable(state, tileAt(state, nq, nr)) || (unitAt(state, nq, nr) && unitAt(state, nq, nr).id !== u.id)) continue;
          const d = dist(pq, pr, nq, nr);
          if (d < bestD) { best = [nq, nr]; bestD = d; }
        }
      }
      end = best;
      value = dmgValue(target, crit(damageBase(state, { ...u, q: end[0], r: end[1] }, target, { mult: v.mult })), f);
      break;
    }
    case 'chain_lightning': {
      const done = new Set();
      let cur = target, mult = v.mult;
      for (let n = 0; n <= v.jumps && cur; n++) {
        done.add(cur.id);
        const from = cur;
        value += dmgValue(cur, est(cur, mult), f);
        mult *= v.falloff;
        cur = state.units.filter((x) => hostile(u, x) && !done.has(x.id) && dist(x.q, x.r, from.q, from.r) <= 2)
          .sort((a, b) => dist(a.q, a.r, from.q, from.r) - dist(b.q, b.r, from.q, from.r) || a.hp - b.hp || a.id - b.id)[0];
      }
      break;
    }
    default: break;
  }
  return { value, end };
}

function keepValue(b, dmg) {
  return (Math.min(dmg, b.hp) / b.maxHp) * 170 + (dmg >= b.hp ? 10000 : 0);
}

/** Where each of my units is headed: unit id -> {q, r, w} (w is how much each step closer is worth). */
function goals(state, me, ctx) {
  const out = new Map();
  const mine = unitsOf(state, me);
  const foes = state.units.filter((u) => u.owner === enemyOf(me));
  if (state.mode === 'conquest') {
    const myKeep = keepOf(state, me), foeKeep = keepOf(state, enemyOf(me));
    const taken = new Set();
    // defend the keep when someone is close to it
    const raiders = myKeep ? foes.filter((e) => dist(e.q, e.r, myKeep.q, myKeep.r) <= 3) : [];
    if (raiders.length) {
      for (const u of mine) if (dist(u.q, u.r, myKeep.q, myKeep.r) <= 6) {
        const e = raiders.slice().sort((a, b) => dist(a.q, a.r, u.q, u.r) - dist(b.q, b.r, u.q, u.r) || a.id - b.id)[0];
        out.set(u.id, { q: e.q, r: e.r, w: 2.2 }); taken.add(u.id);
      }
    }
    // send the nearest free unit to each village that is not ours
    const villages = state.buildings.filter((b) => b.kind === 'village' && b.owner !== me)
      .sort((a, b) => (myKeep ? dist(a.q, a.r, myKeep.q, myKeep.r) - dist(b.q, b.r, myKeep.q, myKeep.r) : 0) || a.id - b.id);
    for (const v of villages) {
      const holder = unitAt(state, v.q, v.r);
      if (holder && holder.owner !== me && holder.owner !== -1 && !ctx.strong) continue;
      const free = mine.filter((u) => !taken.has(u.id)).sort((a, b) => (dist(a.q, a.r, v.q, v.r) / Math.max(1, a.mov) + (a.hero ? 0.6 : 0)) - (dist(b.q, b.r, v.q, v.r) / Math.max(1, b.mov) + (b.hero ? 0.6 : 0)) || a.id - b.id)[0];
      if (!free) break;
      if (dist(free.q, free.r, v.q, v.r) > 9) continue;
      out.set(free.id, { q: v.q, r: v.r, w: 2.4, village: true }); taken.add(free.id);
    }
    // everyone else marches on the enemy keep (or gathers by our own until the army is ready)
    for (const u of mine) {
      if (taken.has(u.id)) continue;
      if (foeKeep && (ctx.strong || state.round >= 5)) out.set(u.id, { q: foeKeep.q, r: foeKeep.r, w: 1.6 });
      else {
        const e = foes.slice().sort((a, b) => dist(a.q, a.r, u.q, u.r) - dist(b.q, b.r, u.q, u.r) || a.id - b.id)[0];
        if (e) out.set(u.id, { q: e.q, r: e.r, w: 1.2 }); else if (foeKeep) out.set(u.id, { q: foeKeep.q, r: foeKeep.r, w: 1.6 });
      }
    }
  } else {
    // skirmish: close in on the enemy that is easiest to bring down
    const prey = foes.slice().sort((a, b) => (a.hp / a.maxHp + dist(a.q, a.r, ctx.cx, ctx.cr) * 0.08) - (b.hp / b.maxHp + dist(b.q, b.r, ctx.cx, ctx.cr) * 0.08) || a.id - b.id)[0];
    for (const u of mine) {
      const chest = !u.moved && state.chests.slice().sort((a, b) => dist(a.q, a.r, u.q, u.r) - dist(b.q, b.r, u.q, u.r))[0];
      if (chest && dist(chest.q, chest.r, u.q, u.r) <= u.mov && state.round <= 3) out.set(u.id, { q: chest.q, r: chest.r, w: 1.4 });
      else if (prey) out.set(u.id, { q: prey.q, r: prey.r, w: 1.5 });
    }
  }
  return out;
}

function recruitChoice(state, me, ctx) {
  const pl = state.players[me];
  if (state.mode !== 'conquest') return null;
  if (ctx.L.recruitEvery > 1 && state.round % ctx.L.recruitEvery === 0) return null;
  const foeKeep = keepOf(state, enemyOf(me)) || { q: 0, r: 0 };
  const myKeep = keepOf(state, me);
  const raided = myKeep && state.units.some((e) => e.owner === enemyOf(me) && dist(e.q, e.r, myKeep.q, myKeep.r) <= 4);
  const sites = state.buildings.filter((b) => b.owner === me && !b.used)
    .sort((a, b) => (raided ? (a.kind === 'keep' ? -1 : b.kind === 'keep' ? 1 : 0) : 0) || dist(a.q, a.r, foeKeep.q, foeKeep.r) - dist(b.q, b.r, foeKeep.q, foeKeep.r) || a.id - b.id);
  const troops = unitsOf(state, me).filter((u) => !u.hero);
  const share = { infantry: 0.38, ranged: 0.3, cavalry: 0.14, heavy: 0.18 };
  const cls = (type) => { const d = UNITS[type]; return d.mounted ? 'cavalry' : d.kind === 'ranged' ? 'ranged' : d.siege ? 'heavy' : 'infantry'; };
  const count = { infantry: 0, ranged: 0, cavalry: 0, heavy: 0 };
  for (const t of troops) count[cls(t.type)]++;
  for (const b of sites) {
    // do not train on a village an enemy could simply walk onto and take
    if (b.kind === 'village' && state.units.some((e) => e.owner === enemyOf(me) && dist(e.q, e.r, b.q, b.r) <= 2) && !raided) continue;
    const opts = recruitOptions(state, b);
    if (!opts.length || opts.every((o) => !o.ok)) continue;
    const ranked = BANNERS[pl.banner].troops.slice().sort((x, y) => (share[cls(y)] - count[cls(y)] / (troops.length + 1)) - (share[cls(x)] - count[cls(x)] / (troops.length + 1)));
    const want = ranked[0];
    const wantOpt = opts.find((o) => o.type === want);
    if (wantOpt && wantOpt.ok) return { t: 'recruit', b: b.id, type: want };
    // saving up for the unit we want, unless we are under attack or rich enough for something else too
    const cheaper = ranked.map((type) => opts.find((o) => o.type === type)).find((o) => o && o.ok);
    if (cheaper && (raided || troops.length < 3 || pl.gold >= UNITS[want].cost + cheaper.cost - 10)) return { t: 'recruit', b: b.id, type: cheaper.type };
  }
  return null;
}

/**
 * The best next command for the side to move.
 * @param level 'easy' | 'normal' | 'hard'
 */
export function nextCommand(state, level = 'normal') {
  if (state.winner !== null) return null;
  const me = state.current;
  const L = LEVELS[level] || LEVELS.normal;
  const mine = unitsOf(state, me);
  const foes = state.units.filter((u) => u.owner === enemyOf(me));
  const power = (list) => list.reduce((s, u) => s + (u.hp / u.maxHp) * worth(u), 0);
  const ctx = { L, threats: null, strong: power(mine) >= power(foes) * 1.15, cx: 0, cr: 0 };
  if (mine.length) { ctx.cx = Math.round(mine.reduce((s, u) => s + u.q, 0) / mine.length); ctx.cr = Math.round(mine.reduce((s, u) => s + u.r, 0) / mine.length); }

  const early = recruitChoice(state, me, ctx);
  if (early) return early;

  ctx.threats = threatMap(state, me);
  const goal = goals(state, me, ctx);
  // the bot grows bolder as the rounds pass and when it has the upper hand, so games do not stall
  const boldness = Math.min(1, state.round / (state.mode === 'conquest' ? 14 : 7));
  const caution = L.caution * (ctx.strong ? 0.65 : 1) * (1 - 0.6 * boldness);
  let salt = 0;
  const noise = () => (L.noise ? 1 + L.noise * (((hashInts(state.rng, state.cmds, ++salt) % 2001) / 1000) - 1) : 1);
  const useSkills = L.skill >= 1 || (hashInts(state.rng, state.round, me, 77) % 100) / 100 < L.skill;

  let best = null;
  const offer = (score, cmds, u) => { if (!best || score > best.score || (score === best.score && u.id < best.u.id)) best = { score, cmds, u }; };

  for (const u of mine.slice().sort((a, b) => a.id - b.id)) {
    if (u.acted || hasStatus(u, 'stun')) continue;
    const g = goal.get(u.id);
    const fragile = UNITS[u.type].kind !== 'melee';
    const spots = u.moved ? [{ q: u.q, r: u.r, cost: 0 }] : [...reachable(state, u).values()].filter((n) => n.stop);
    const here = g ? dist(u.q, u.r, g.q, g.r) : 0;
    // ---- what a spot is worth by itself ----
    const spotValue = (q, r) => {
      const t = tileAt(state, q, r);
      let s = -(threatAt(state, u, q, r, ctx.threats) / u.maxHp) * worth(u) * caution * (fragile ? 1.25 : 0.85);
      if (t.t === T.FOREST) s += 1.2;
      if (t.h > 1 && fragile) s += 1.5;
      if (g) {
        const d = dist(q, r, g.q, g.r);
        const want = g.village || state.mode !== 'conquest' && !fragile ? 0 : fragile ? Math.min(u.rmax, d) : 1;
        s += (here - Math.max(d, want)) * g.w;
      }
      if (state.chests.some((c) => c.q === q && c.r === r)) s += state.mode === 'conquest' ? 9 : 7;
      const b = buildingAt(state, q, r);
      if (b && b.kind === 'village' && b.owner === me && u.hp < u.maxHp * 0.6) s += 3;
      return s;
    };
    // Every spot is judged against staying put. A unit that is already in danger where it stands
    // gains nothing by waiting there: it closes in or pulls back instead of being shot at.
    const stay = Math.min(0, spotValue(u.q, u.r));
    const place = (q, r) => spotValue(q, r) - stay;
    for (const pos of spots) {
      const moved = pos.cost > 0;
      const moveCmd = moved ? [{ t: 'move', u: u.id, q: pos.q, r: pos.r }] : [];
      const base = place(pos.q, pos.r);
      const ghost = moved ? { ...u, q: pos.q, r: pos.r } : u;

      // capture
      if (state.mode === 'conquest') {
        const b = buildingAt(state, pos.q, pos.r);
        if (b && b.kind === 'village' && b.owner !== me) offer((26 + (b.owner >= 0 ? 10 : 0) + base) * noise(), [...moveCmd, { t: 'capture', u: u.id }], u);
      }
      // basic attacks
      for (const d of state.units) {
        if (!hostile(u, d) || !inAttackRange(state, u, d, pos.q, pos.r)) continue;
        const hitInfo = damageBase(state, ghost, d, { basic: true, from: [pos.q, pos.r] });
        const dmg = crit(hitInfo);
        let v = dmgValue(d, dmg, L.focus) * L.greed;
        if (d.owner === -1) v = v * 0.5 + (state.chests.some((c) => dist(c.q, c.r, d.q, d.r) <= 1) ? 2 : 0);
        if (dmg * 0.92 < d.hp && wouldCounter(state, u, d, pos.q, pos.r)) {
          const back = damageBase(state, d, ghost, { basic: true, counter: true }).base;
          v -= (Math.min(back, u.hp) / u.maxHp) * worth(u) * (0.5 + caution * 0.5) + (back >= u.hp ? worth(u) * 0.7 : 0);
        }
        offer((v + base) * noise(), [...moveCmd, { t: 'attack', u: u.id, target: d.id }], u);
      }
      for (const b of state.buildings) {
        if (b.kind !== 'keep' || b.owner === me || b.owner < 0 || b.hp <= 0 || !inAttackRange(state, u, b, pos.q, pos.r)) continue;
        offer((keepValue(b, damageVsBuilding(state, u, b)) + base) * noise(), [...moveCmd, { t: 'attackB', u: u.id, b: b.id }], u);
      }
      // skills
      if (u.hero && useSkills) {
        for (const idx of [0, 1]) {
          if (u.cd[idx] > 0) continue;
          const s = skillOf(u, idx);
          let targets = skillTargets(state, ghost, idx);
          if (moved) targets = targets.filter(([tq, tr]) => !(tq === u.q && tr === u.r));
          if (s.id === 'mend' && moved && u.hp < u.maxHp) targets.push([pos.q, pos.r]);
          if (s.def.target === 'line') targets = neighbors(pos.q, pos.r).filter(([tq, tr]) => tileAt(state, tq, tr));
          for (const [tq, tr] of targets) {
            if (s.def.target === 'empty' && unitAt(state, tq, tr)) continue;
            const { value, end } = skillValue(state, u, idx, pos.q, pos.r, tq, tr, ctx);
            if (value <= 0.5) continue;
            const spot = end[0] === pos.q && end[1] === pos.r ? base : place(end[0], end[1]);
            offer((value * L.greed * 1.05 + spot) * noise(), [...moveCmd, { t: 'skill', u: u.id, s: idx, q: tq, r: tr }], u);
          }
        }
      }
      // just walk there
      if (moved) offer((base - 0.4) * noise(), moveCmd, u);
    }
  }

  if (best && best.score > 0.05) return best.cmds[0];
  // nothing useful left: train troops if a tile has come free, otherwise pass
  const late = recruitChoice(state, me, ctx);
  return late || { t: 'endTurn' };
}
