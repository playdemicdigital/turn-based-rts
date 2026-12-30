// Plays many games with random legal commands and checks the rules never break.
//   node tools/tests/fuzz.mjs [games]
import { createGame, apply, legalCommands, hashState, cloneState, unitAt, tileAt, walkable } from '../../js/sim/game.js';
import { makeRng } from '../../js/sim/rng.js';
import { HERO_IDS, RULES } from '../../js/sim/data.js';

const games = Number(process.argv[2]) || 200;
let commands = 0, ended = 0, maxLen = 0;
const reasons = {};
// every rule number must really be a number (a slip in js/sim/data.js would otherwise only show up
// as odd play much later)
(function checkRules(o, where) {
  for (const [k, v] of Object.entries(o)) {
    if (v && typeof v === 'object') checkRules(v, `${where}.${k}`);
    else if (typeof v !== 'boolean' && !Number.isFinite(v)) throw new Error(`${where}.${k} is not a number: ${v}`);
  }
}(RULES, 'RULES'));
for (const k of ['startGold', 'secondGold', 'keepIncome', 'villageIncome', 'captureGold', 'bounty', 'heroBounty', 'keepHp', 'keepDef', 'keepAtk', 'keepRange', 'heroRespawn', 'unitCap', 'maxRounds', 'villageHeal', 'chestGold']) {
  if (!Number.isFinite(RULES.conquest[k])) throw new Error(`RULES.conquest.${k} is missing`);
}

for (let g = 0; g < games; g++) {
  const rng = makeRng(1000 + g);
  const mode = g % 2 ? 'conquest' : 'skirmish';
  const pick = () => rng.shuffle([...HERO_IDS]).slice(0, 4).map((type) => ({ type, level: 1 + rng.int(20), ranks: [1 + rng.int(3), 1 + rng.int(3), 1 + rng.int(3)], gear: { atk: rng.int(10), def: rng.int(8), hp: rng.int(30), crit: rng.next() * 0.2, mov: rng.int(2), lifesteal: rng.next() * 0.1 } }));
  const setup = { mode, seed: 7 * g + 1, players: [{ name: 'A', banner: 'kingdom', heroes: pick() }, { name: 'B', banner: g % 3 ? 'horde' : 'kingdom', heroes: pick() }] };
  const state = createGame(setup);
  const twin = createGame(setup);
  if (hashState(state) !== hashState(twin)) throw new Error('same setup, different game');
  let n = 0;
  while (state.winner === null && n < 6000) {
    const legal = legalCommands(state);
    // prefer doing something over ending the turn, so games make progress
    const acts = legal.filter((c) => c.t !== 'endTurn');
    const cmd = acts.length && rng.chance(0.93) ? rng.pick(acts) : { t: 'endTurn' };
    const before = JSON.stringify(state);
    const res = apply(state, cmd);
    if (!res.ok) throw new Error(`game ${g}: legal command refused: ${JSON.stringify(cmd)} -> ${res.error}`);
    const res2 = apply(twin, JSON.parse(JSON.stringify(cmd)));
    if (!res2.ok || hashState(state) !== hashState(twin)) throw new Error(`game ${g}: twins diverged after ${JSON.stringify(cmd)}`);
    // an illegal command must change nothing
    if (n % 50 === 0) {
      const snap = JSON.stringify(state);
      const bad = apply(state, { t: 'move', u: 99999, q: 0, r: 0 });
      if (bad.ok || JSON.stringify(state) !== snap) throw new Error('illegal command changed the state');
    }
    // invariants
    const seen = new Set();
    for (const u of state.units) {
      const k = `${u.q},${u.r}`;
      if (seen.has(k)) throw new Error(`game ${g}: two units on ${k} after ${JSON.stringify(cmd)}`);
      seen.add(k);
      if (!(u.hp > 0) || u.hp > u.maxHp) throw new Error(`game ${g}: bad hp ${u.hp}/${u.maxHp} on ${u.type} after ${JSON.stringify(cmd)}`);
      if (!walkable(state, tileAt(state, u.q, u.r))) throw new Error(`game ${g}: ${u.type} stands on a blocked tile after ${JSON.stringify(cmd)}`);
      for (const s of u.st) if (!(s.turns > 0)) throw new Error('status with no turns left');
    }
    for (const pl of state.players) {
      if (!Number.isFinite(pl.gold) || pl.gold < 0) throw new Error(`game ${g}: bad gold ${pl.gold} after ${JSON.stringify(cmd)}`);
      for (const [k, v] of Object.entries(pl.stats)) if (typeof v === 'number' && !Number.isFinite(v)) throw new Error(`game ${g}: bad number in stats.${k} after ${JSON.stringify(cmd)}`);
    }
    for (const b of state.buildings) if (!Number.isFinite(b.hp ?? 0)) throw new Error(`game ${g}: bad building health after ${JSON.stringify(cmd)}`);
    if (JSON.stringify(cloneState(state)) !== JSON.stringify(state)) throw new Error('state is not plain JSON');
    n++; commands++;
    void before;
  }
  if (state.winner !== null) { ended++; reasons[state.reason] = (reasons[state.reason] || 0) + 1; }
  maxLen = Math.max(maxLen, n);
}
console.log(`fuzz: ${games} games, ${commands} commands, ${ended} finished`, JSON.stringify(reasons), 'longest', maxLen);
