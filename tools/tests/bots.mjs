// Bot against bot: checks that games finish and shows how balanced the sides, levels, heroes and
// campaign stages are. Each Conquest game takes a second or two, so the bigger runs take minutes.
//   node tools/tests/bots.mjs [games]                    the standard pairings, and who wins by moving first
//   node tools/tests/bots.mjs [games] stages [d] [bot]   every campaign stage with a stand-in player: random
//                                                        pairs of the heroes owned by then, at the stage's
//                                                        level + d (default 0), played by `bot` (default normal)
//   node tools/tests/bots.mjs [games] heroes [level]     how often each hero is on the winning side in Conquest
import { createGame, apply, hashState } from '../../js/sim/game.js';
import { nextCommand } from '../../js/sim/ai.js';
import { botHero, STAGES, stagePlayer } from '../../js/sim/progression.js';
import { makeRng } from '../../js/sim/rng.js';
import { HERO_IDS } from '../../js/sim/data.js';

const N = Number(process.argv[2]) || 20;

export function play(setup, levels, cap = 4000) {
  const state = createGame(setup);
  let n = 0;
  while (state.winner === null && n < cap) {
    const cmd = nextCommand(state, levels[state.current]);
    const res = apply(state, cmd);
    if (!res.ok) { const r2 = apply(state, { t: 'endTurn' }); if (!r2.ok) throw new Error(`stuck: ${JSON.stringify(cmd)} ${res.error}`); console.log('  bot offered an illegal command', JSON.stringify(cmd), res.error); }
    n++;
  }
  return { state, n };
}

function series(label, mode, levels, lvlA, lvlB, pickA, pickB) {
  const wins = [0, 0, 0], reasons = {};
  let rounds = 0, cmds = 0, t0 = Date.now();
  for (let g = 0; g < N; g++) {
    const rng = makeRng(555 + g);
    const squad = (lvl, fixed) => (fixed || rng.shuffle([...HERO_IDS]).slice(0, mode === 'conquest' ? 2 : 4)).map((t) => botHero(t, lvl, 1));
    const setup = { mode, seed: 900 + g * 13, players: [{ name: 'A', banner: 'kingdom', heroes: squad(lvlA, pickA) }, { name: 'B', banner: 'horde', heroes: squad(lvlB, pickB) }] };
    const { state, n } = play(setup, levels);
    wins[state.winner === null ? 2 : state.winner === -1 ? 2 : state.winner]++;
    reasons[state.reason || 'unfinished'] = (reasons[state.reason || 'unfinished'] || 0) + 1;
    rounds += state.round; cmds += n;
  }
  console.log(`${label.padEnd(34)} A ${String(wins[0]).padStart(3)}  B ${String(wins[1]).padStart(3)}  draw ${wins[2]}  rounds ${(rounds / N).toFixed(1)}  cmds ${(cmds / N).toFixed(0)}  ${JSON.stringify(reasons)}  ${((Date.now() - t0) / N).toFixed(0)} ms/game`);
}

/** Mirror matches in Conquest: the same heroes and bot on both sides, so only the turn order and the troop sets differ. */
function fairness() {
  for (const [a, b] of [['kingdom', 'kingdom'], ['horde', 'horde'], ['kingdom', 'horde'], ['horde', 'kingdom']]) {
    const wins = [0, 0, 0];
    for (let g = 0; g < N; g++) {
      const rng = makeRng(31 + g * 5);
      const pair = rng.shuffle([...HERO_IDS]).slice(0, 2), lvl = 1 + rng.int(12);
      const squad = () => pair.map((t) => botHero(t, lvl, 1));
      const { state } = play({ mode: 'conquest', seed: 4000 + g * 17, players: [{ name: 'A', banner: a, heroes: squad() }, { name: 'B', banner: b, heroes: squad() }] }, ['normal', 'normal']);
      wins[state.winner === 0 ? 0 : state.winner === 1 ? 1 : 2]++;
    }
    console.log(`${`mirror: first ${a}, second ${b}`.padEnd(34)} first ${String(wins[0]).padStart(3)}  second ${String(wins[1]).padStart(3)}  draw ${wins[2]}`);
  }
}

/** Random pairs against random pairs: a hero far from 50% is too strong or too weak. */
function heroes(level) {
  const played = {}, won = {};
  for (let g = 0; g < N; g++) {
    const rng = makeRng(777 + g * 13);
    const a = rng.shuffle([...HERO_IDS]).slice(0, 2), b = rng.shuffle([...HERO_IDS]).slice(0, 2), banners = rng.shuffle(['kingdom', 'horde']);
    const { state } = play({ mode: 'conquest', seed: 9000 + g * 31, players: [{ name: 'A', banner: banners[0], heroes: a.map((t) => botHero(t, level, 1)) }, { name: 'B', banner: banners[g % 2], heroes: b.map((t) => botHero(t, level, 1)) }] }, ['normal', 'normal']);
    for (const t of [...a, ...b]) played[t] = (played[t] || 0) + 1;
    for (const t of state.winner === 0 ? a : state.winner === 1 ? b : []) won[t] = (won[t] || 0) + 1;
  }
  for (const t of HERO_IDS) console.log(`${t.padEnd(10)} on the winning side in ${String(Math.round((100 * (won[t] || 0)) / Math.max(1, played[t]))).padStart(3)}% of ${played[t] || 0} games`);
}

const what = process.argv[3];
if (what === 'heroes') heroes(Number(process.argv[4]) || 7);
else if (what !== 'stages') {
  series('skirmish normal v normal L1', 'skirmish', ['normal', 'normal'], 1, 1);
  series('skirmish hard v hard L8', 'skirmish', ['hard', 'hard'], 8, 8);
  series('skirmish hard v easy L5', 'skirmish', ['hard', 'easy'], 5, 5);
  series('skirmish normal L6 v normal L4', 'skirmish', ['normal', 'normal'], 6, 4);
  series('conquest normal v normal L1', 'conquest', ['normal', 'normal'], 1, 1);
  series('conquest hard v hard L8', 'conquest', ['hard', 'hard'], 8, 8);
  series('conquest hard v easy L5', 'conquest', ['hard', 'easy'], 5, 5);
  fairness();
} else {
  // each campaign stage, with a stand-in for the player: two of the heroes they would own by then
  const delta = Number(process.argv[4]) || 0, brain = process.argv[5] || 'normal';
  for (const [i, st] of STAGES.entries()) {
    let wins = 0, rounds = 0, byKeep = 0;
    for (let g = 0; g < N; g++) {
      const rng = makeRng(99 + g * 7 + i);
      const owned = ['knight', 'ranger', 'mage', 'cleric', ...STAGES.slice(0, i).filter((s) => s.unlock).map((s) => s.unlock)];
      const mine = rng.shuffle(owned).slice(0, st.mode === 'conquest' ? 2 : 4).map((t) => botHero(t, Math.max(1, st.lvl + delta), 0.9));
      const { state } = play({ mode: st.mode, seed: st.seed + g * 1000, players: [{ name: 'You', banner: 'kingdom', heroes: mine }, stagePlayer(st)], neutralLevel: st.lvl }, [brain, st.bot]);
      if (state.winner === 0) { wins++; if (state.reason === 'keep') byKeep++; }
      rounds += state.round;
    }
    console.log(`stage ${String(i + 1).padStart(2)} ${st.name.padEnd(18)} ${st.mode.padEnd(9)} L${String(st.lvl).padEnd(2)} ${st.bot.padEnd(6)} the stand-in (${brain}, level ${delta >= 0 ? '+' : ''}${delta}) wins ${wins}/${N} (${byKeep} by stronghold)  rounds ${(rounds / N).toFixed(1)}`);
  }
}
