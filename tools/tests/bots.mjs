// Bot against bot: checks that games finish and shows how balanced the sides and levels are.
//   node tools/tests/bots.mjs [games per pairing]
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

if (process.argv[3] !== 'stages') {
  series('skirmish normal v normal L1', 'skirmish', ['normal', 'normal'], 1, 1);
  series('skirmish hard v hard L8', 'skirmish', ['hard', 'hard'], 8, 8);
  series('skirmish hard v easy L5', 'skirmish', ['hard', 'easy'], 5, 5);
  series('skirmish normal L6 v normal L4', 'skirmish', ['normal', 'normal'], 6, 4);
  series('conquest normal v normal L1', 'conquest', ['normal', 'normal'], 1, 1);
  series('conquest hard v hard L8', 'conquest', ['hard', 'hard'], 8, 8);
  series('conquest hard v easy L5', 'conquest', ['hard', 'easy'], 5, 5);
} else {
  // each campaign stage, with a stand-in for the player: the starting four at the stage's level
  for (const [i, st] of STAGES.entries()) {
    let wins = 0, rounds = 0;
    for (let g = 0; g < N; g++) {
      const mine = (st.mode === 'conquest' ? ['knight', 'ranger'] : ['knight', 'ranger', 'mage', 'cleric']).map((t) => botHero(t, Math.max(1, st.lvl - (g % 2)), 0.9));
      const { state } = play({ mode: st.mode, seed: st.seed + g * 1000, players: [{ name: 'You', banner: 'kingdom', heroes: mine }, stagePlayer(st)], neutralLevel: st.lvl }, ['normal', st.bot]);
      if (state.winner === 0) wins++;
      rounds += state.round;
    }
    console.log(`stage ${String(i + 1).padStart(2)} ${st.name.padEnd(18)} ${st.mode.padEnd(9)} L${String(st.lvl).padEnd(2)} ${st.bot.padEnd(6)} player-like bot wins ${wins}/${N}  rounds ${(rounds / N).toFixed(1)}`);
  }
}
