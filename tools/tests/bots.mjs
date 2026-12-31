// Bot against bot: checks that games finish and shows how balanced the sides, levels, heroes and
// campaign stages are. The probes use the match type in play (the first entry of MODES in
// js/config.js). A Skirmish game takes about a tenth of a second, a Conquest game a second or two.
//   node tools/tests/bots.mjs [games]                    the standard pairings, and who wins by moving first
//   node tools/tests/bots.mjs [games] stages [d] [bot] [random]
//                                                        every campaign stage with a stand-in player: the
//                                                        starting heroes (or, with "random", any the player
//                                                        owns by then) at the stage's level + d (default 0),
//                                                        played by `bot` (default normal)
//   node tools/tests/bots.mjs [games] heroes [level]     how often each hero is on the winning side
import { createGame, apply, hashState } from '../../js/sim/game.js';
import { nextCommand } from '../../js/sim/ai.js';
import { botHero, STAGES, stagePlayer } from '../../js/sim/progression.js';
import { makeRng } from '../../js/sim/rng.js';
import { HERO_IDS } from '../../js/sim/data.js';
import { MODES } from '../../js/config.js';

const MODE = MODES[0], SIZE = MODE === 'conquest' ? 2 : 4;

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

/** Mirror matches: the same heroes and bot on both sides, so only the turn order (and in Conquest the troop sets) differ. */
function fairness() {
  const sets = MODE === 'conquest' ? [['kingdom', 'kingdom'], ['horde', 'horde'], ['kingdom', 'horde'], ['horde', 'kingdom']] : [['kingdom', 'horde']];
  for (const [a, b] of sets) {
    const wins = [0, 0, 0];
    for (let g = 0; g < N; g++) {
      const rng = makeRng(31 + g * 5);
      const picks = rng.shuffle([...HERO_IDS]).slice(0, SIZE), lvl = 1 + rng.int(12);
      const squad = () => picks.map((t) => botHero(t, lvl, 1));
      const { state } = play({ mode: MODE, seed: 4000 + g * 17, players: [{ name: 'A', banner: a, heroes: squad() }, { name: 'B', banner: b, heroes: squad() }] }, ['normal', 'normal']);
      wins[state.winner === 0 ? 0 : state.winner === 1 ? 1 : 2]++;
    }
    console.log(`${`${MODE} mirror${MODE === 'conquest' ? `: first ${a}, second ${b}` : ''}`.padEnd(34)} first ${String(wins[0]).padStart(3)}  second ${String(wins[1]).padStart(3)}  draw ${wins[2]}`);
  }
}

/** Random squads against random squads: a hero far from 50% is too strong or too weak (in the bot's hands). */
function heroes(level) {
  const played = {}, won = {};
  for (let g = 0; g < N; g++) {
    const rng = makeRng(777 + g * 13);
    const a = rng.shuffle([...HERO_IDS]).slice(0, SIZE), b = rng.shuffle([...HERO_IDS]).slice(0, SIZE), banners = rng.shuffle(['kingdom', 'horde']);
    const lvl = level || 1 + rng.int(12);
    const { state } = play({ mode: MODE, seed: 9000 + g * 31, players: [{ name: 'A', banner: banners[0], heroes: a.map((t) => botHero(t, lvl, 1)) }, { name: 'B', banner: banners[g % 2], heroes: b.map((t) => botHero(t, lvl, 1)) }] }, ['normal', 'normal']);
    // a hero that both sides have tells nothing: it counts only for the side that has it alone
    for (const [mine, theirs, me] of [[a, b, 0], [b, a, 1]]) for (const t of mine) if (!theirs.includes(t)) { played[t] = (played[t] || 0) + 1; if (state.winner === me) won[t] = (won[t] || 0) + 1; }
  }
  for (const t of HERO_IDS) console.log(`${t.padEnd(10)} on the winning side in ${String(Math.round((100 * (won[t] || 0)) / Math.max(1, played[t]))).padStart(3)}% of ${played[t] || 0} games`);
}

const what = process.argv[3];
if (what === 'heroes') heroes(Number(process.argv[4]) || 0);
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
  // each campaign stage, with a stand-in for the player
  const delta = Number(process.argv[4]) || 0, brain = process.argv[5] || 'normal', random = process.argv[6] === 'random';
  for (const [i, st] of STAGES.entries()) {
    const size = st.mode === 'conquest' ? 2 : 4;
    let wins = 0, rounds = 0;
    for (let g = 0; g < N; g++) {
      const rng = makeRng(99 + g * 7 + i);
      const owned = ['knight', 'ranger', 'mage', 'cleric', ...STAGES.slice(0, i).filter((s) => s.unlock).map((s) => s.unlock)];
      const mine = (random ? rng.shuffle(owned) : owned).slice(0, size).map((t) => botHero(t, Math.max(1, st.lvl + delta), 0.9));
      const { state } = play({ mode: st.mode, seed: st.seed + g * 1000, players: [{ name: 'You', banner: 'kingdom', heroes: mine }, stagePlayer(st)], neutralLevel: st.lvl }, [brain, st.bot]);
      if (state.winner === 0) wins++;
      rounds += state.round;
    }
    console.log(`stage ${String(i + 1).padStart(2)} ${st.name.padEnd(18)} ${st.mode.padEnd(9)} L${String(st.lvl).padEnd(2)} ${st.bot.padEnd(6)} the stand-in (${brain}, level ${delta >= 0 ? '+' : ''}${delta}${random ? ', random squad' : ''}) wins ${String(Math.round((100 * wins) / N)).padStart(3)}%  rounds ${(rounds / N).toFixed(1)}`);
  }
}
