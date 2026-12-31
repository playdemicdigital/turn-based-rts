// The screen after a match. Everything it shows was already added to the profile by
// applyMatchResult (js/sim/progression.js): this only plays it back as a short show. The title
// lands, the stars pop, the gold and gems count up into the wallet, the chests drop in and every
// hero's experience bar fills, rolling over with a level-up when it reaches the end. It is the
// same show after a win, a loss or a draw, in a different mood. A tap anywhere jumps to the
// finished picture.
import { UNITS } from '../sim/data.js';
import { MAX_LEVEL } from '../sim/game.js';
import { xpToNext, CHESTS } from '../sim/progression.js';
import { h, btn, clear, put, $ } from './dom.js';
import { art, thumb, bg } from './art.js';
import { sfx } from '../audio.js';

const CONFETTI = ['#ffcc4d', '#ff5a3a', '#3d9bff', '#58d68d', '#b78cff', '#ffffff'];
const fmt = (n) => Math.round(n).toLocaleString('en-US');
const settle = (k) => 1 - (1 - k) ** 3;                              // quick, then settling
const smooth = (k) => (k < 0.5 ? 2 * k * k : 1 - ((-2 * k + 2) ** 2) / 2);
const calm = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/**
 * The timing of the show. `wait` and `run` are what the steps of the show are made of; `skip`
 * ends every wait and every running animation at once, each on its last frame, so the rest of the
 * show plays through in an instant and leaves the finished picture.
 */
function makeClock() {
  let skipped = false;
  const open = new Set();
  return {
    get skipped() { return skipped; },
    skip() { skipped = true; for (const end of [...open]) end(); open.clear(); },
    wait(ms) {
      if (skipped) return Promise.resolve();
      return new Promise((done) => {
        const end = () => { clearTimeout(timer); open.delete(end); done(); };
        const timer = setTimeout(end, ms);
        open.add(end);
      });
    },
    /** Call fn(k) every frame while k goes from 0 to 1 over `ms`. */
    run(ms, fn) {
      if (skipped) { fn(1); return Promise.resolve(); }
      return new Promise((done) => {
        const from = performance.now();
        let raf = 0;
        const end = () => { cancelAnimationFrame(raf); open.delete(end); fn(1); done(); };
        const step = (now) => { const k = (now - from) / ms; if (k >= 1) { end(); return; } fn(Math.max(0, k)); raf = requestAnimationFrame(step); };
        open.add(end);
        raf = requestAnimationFrame(step);
      });
    },
  };
}

/** Confetti, sparks and embers, drawn on a canvas that lies over the screen. */
function makeParticles(canvas) {
  const ctx = canvas.getContext('2d');
  const off = calm();
  let parts = [], streams = [], raf = 0, last = 0, w = 0, tall = 0, dpr = 1;
  const fit = () => {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    w = canvas.clientWidth; tall = canvas.clientHeight;
    canvas.width = Math.max(1, Math.round(w * dpr)); canvas.height = Math.max(1, Math.round(tall * dpr));
  };
  const frame = (now) => {
    raf = 0;
    if (!canvas.isConnected) { parts = []; streams = []; return; }
    if (canvas.clientWidth !== w || canvas.clientHeight !== tall) fit();
    const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000)); last = now;
    for (const s of streams) { s.left -= dt; s.debt += s.rate * dt; while (s.debt >= 1) { s.debt -= 1; s.make(); } }
    streams = streams.filter((s) => s.left > 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, tall);
    for (const p of parts) {
      p.life -= dt; p.t += dt * p.sway;
      p.vy += p.g * dt; p.vx -= p.vx * p.drag * dt; p.vy -= p.vy * p.drag * dt;
      p.x += (p.vx + Math.sin(p.t) * p.wob) * dt; p.y += p.vy * dt; p.rot += p.vr * dt;
      const a = Math.max(0, Math.min(1, p.life / p.fade));
      ctx.globalAlpha = a * p.alpha;
      ctx.fillStyle = p.color;
      if (p.kind === 'dot') { ctx.beginPath(); ctx.arc(p.x, p.y, p.size * (0.4 + 0.6 * a), 0, 6.2832); ctx.fill(); } else {
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.scale(1, Math.cos(p.t * 2.2));     // a paper slip turning over as it falls
        ctx.fillRect(-p.size / 2, -p.size * 0.3, p.size, p.size * 0.6); ctx.restore();
      }
    }
    ctx.globalAlpha = 1;
    parts = parts.filter((p) => p.life > 0 && p.y < tall + 40 && p.y > -80);
    if (parts.length || streams.length) raf = requestAnimationFrame(frame);
  };
  const kick = () => { if (!raf && !off) { last = performance.now(); raf = requestAnimationFrame(frame); } };
  const add = (p) => { if (parts.length < 420) parts.push({ vx: 0, vy: 0, g: 0, drag: 0, rot: 0, vr: 0, t: Math.random() * 6.28, sway: 3, wob: 0, alpha: 1, fade: 0.5, kind: 'slip', size: 8, ...p }); };
  const pick = (list) => list[Math.floor(Math.random() * list.length)];
  fit();
  return {
    /** Confetti thrown out from a point. */
    burst(x, y, n, power = 1) {
      for (let i = 0; i < n; i++) {
        const a = Math.random() * 6.2832, v = (160 + Math.random() * 420) * power;
        add({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 180 * power, g: 620, drag: 1.5, vr: (Math.random() - 0.5) * 12, wob: 30, size: 6 + Math.random() * 6, color: pick(CONFETTI), life: 2.2 + Math.random() * 1.4 });
      }
      kick();
    },
    /** Confetti falling from above for a while. */
    rain(seconds) {
      streams.push({ left: seconds, rate: Math.min(34, 14 + w / 30), debt: 0, make: () => add({ x: Math.random() * w, y: -12, vx: (Math.random() - 0.5) * 40, vy: 90 + Math.random() * 110, g: 60, drag: 0.4, vr: (Math.random() - 0.5) * 9, wob: 45, size: 6 + Math.random() * 6, color: pick(CONFETTI), life: 7 }) });
      kick();
    },
    /** Glowing sparks from a point: a star landing, a level gained. */
    sparks(x, y, n, color = '#ffe08a') {
      for (let i = 0; i < n; i++) {
        const a = Math.random() * 6.2832, v = 60 + Math.random() * 190;
        add({ kind: 'dot', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, g: 120, drag: 2.4, size: 1.5 + Math.random() * 2.5, color, life: 0.45 + Math.random() * 0.5, fade: 0.4 });
      }
      kick();
    },
    /** Slow embers drifting up from the bottom, for a defeat. */
    embers(seconds) {
      streams.push({ left: seconds, rate: 9, debt: 0, make: () => add({ kind: 'dot', x: Math.random() * w, y: tall + 6, vx: (Math.random() - 0.5) * 16, vy: -(24 + Math.random() * 46), wob: 16, sway: 1.4, size: 1.2 + Math.random() * 2, color: pick(['#ff8a5c', '#ffb37a', '#ff5a3a']), alpha: 0.75, life: 5 + Math.random() * 4, fade: 2 }) });
      kick();
    },
    stop() { cancelAnimationFrame(raf); raf = 0; parts = []; streams = []; ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, canvas.width, canvas.height); },
  };
}

/** The steps a hero's bar goes through: one per level it touches, the last one ending where the hero stands now. */
function xpSteps(x) {
  const steps = [];
  let level = x.from, at = x.xpBefore || 0;
  while (level < MAX_LEVEL) {
    const need = xpToNext(level);
    if (level < x.to) { steps.push({ level, from: Math.min(at, need), to: need, need, up: true }); at = 0; level++; } else { steps.push({ level, from: Math.min(at, x.xpAfter || 0), to: x.xpAfter || 0, need, up: false }); break; }
  }
  return steps;                                                      // empty for a hero who was already at the top level
}

const WHY = {
  keep: ['The enemy stronghold has fallen', 'Your stronghold has fallen'],
  wipe: ['The enemy squad is defeated', 'Your squad is defeated'],
  rounds: ['Out of rounds: you won on points', 'Out of rounds: the enemy won on points'],
  surrender: ['Your opponent surrendered', 'You surrendered'],
};

/**
 * @param r the summary applyMatchResult returned
 * @param state the finished match
 */
export function results(app, r, state) {
  const p = app.profile, root = $('screen');
  const mood = r.draw ? 'draw' : r.won ? 'won' : 'lost';
  const clock = makeClock();
  const coinArt = art('coin'), gemArt = art('gem');
  const goldBefore = r.goldBefore ?? p.gold - r.gold, gemsBefore = r.gemsBefore ?? p.gems - r.gems;

  // ---- the parts ----
  const walletGold = h('b', fmt(goldBefore)), walletGems = h('b', fmt(gemsBefore));
  const walletGoldChip = h('span', h('img.coin', { src: coinArt, alt: 'gold' }), walletGold);
  const walletGemChip = h('span', h('img.coin', { src: gemArt, alt: 'gems' }), walletGems);
  const title = h('h1.rtitle', h('span', r.draw ? 'Draw' : r.won ? 'Victory' : 'Defeat'));
  const why = h('p.why', r.draw ? 'Out of rounds: level on points' : (WHY[state.reason] || ['', ''])[r.won ? 0 : 1]);
  const stars = r.stars ? h('div.stars', [1, 2, 3].map(() => h('span', '★'))) : null;
  const unlock = r.unlocked ? h('div.unlock', h('div.face', { style: { backgroundImage: `url(${thumb(r.unlocked)})` } }), h('div', h('small.new', 'New hero'), h('b', `${UNITS[r.unlocked].name} joins you!`), h('small', UNITS[r.unlocked].title))) : null;

  const goldNum = h('b', '+0'), gemNum = h('b', '+0');
  const goldTile = h('div.rw.gold', h('img', { src: coinArt, alt: '' }), goldNum, h('small', 'Gold'));
  const gemTile = r.gems ? h('div.rw.gems', h('img', { src: gemArt, alt: '' }), gemNum, h('small', 'Gems')) : null;
  const chestKinds = ['gold', 'iron', 'wood'].filter((k) => r.chests.includes(k));
  const chestTiles = chestKinds.map((k) => { const n = r.chests.filter((c) => c === k).length; return h(`div.rw.chest.${k}`, h('i', { style: bg(`chest-${k}`) }), h('b', n > 1 ? `×${n}` : '+1'), h('small', CHESTS[k].name.replace(/ chest$/i, ''))); });

  const rows = r.heroes.map((x) => {
    const steps = xpSteps(x), first = steps[0];
    const bar = h('u'), num = h('small'), lv = h('em.lv', String(x.from)), gain = h('em', '+0 xp'), tag = h('span.tag', 'Level up!');
    const show = (level, cur, need) => {
      bar.style.width = `${Math.max(0, Math.min(100, (cur / need) * 100))}%`;
      num.textContent = `Level ${level} · ${fmt(cur)} / ${fmt(need)} xp`;
    };
    if (first) show(first.level, first.from, first.need); else { bar.style.width = '100%'; num.textContent = `Level ${x.from} · top level`; gain.textContent = 'Max'; }
    const el = h('div.xprow', h('div.face', { style: { backgroundImage: `url(${thumb(x.id)})` } }, lv),
      h('div.xpmid', h('div.xptop', h('b', UNITS[x.id].name), tag, gain), h('div.xpbar', bar), num));
    return { x, steps, el, bar, num, lv, gain, tag, show };
  });

  const buttons = h('div.row',
    r.chests.length ? btn('btn', `Open chest${r.chests.length > 1 ? 's' : ''} (${r.chests.length})`, () => leave(['armory', 'chests'])) : null,
    btn('btn.primary', 'Continue', () => leave()));
  const hint = h('p.skiphint', 'Tap to skip');
  const canvas = h('canvas.fx');
  const el = h(`div.results.${mood}`,
    h('div.rays'), canvas,
    h('div.wallet.rwallet', walletGoldChip, walletGemChip),
    h('div.rscroll', h('div.rin',
      h('div.rhead', title, why, stars, unlock),
      h('div.rmain',
        h('div.rlbl', 'Rewards'), put(h('div.rwlist'), goldTile, gemTile, chestTiles),
        rows.length ? [h('div.rlbl', 'Heroes'), h(`div.xplist${rows.length > 2 ? '.many' : ''}`, rows.map((row) => row.el))] : null,
        buttons))),
    hint);
  clear(root).append(el);
  root.hidden = false;

  const fx = makeParticles(canvas);
  const live = () => el.isConnected;
  const play = (name, vol) => { if (!clock.skipped && live()) sfx(name, vol); };
  /** The middle of a part of the screen, in the canvas's own coordinates. */
  const at = (node) => { const a = node.getBoundingClientRect(), b = el.getBoundingClientRect(); return [a.left + a.width / 2 - b.left, a.top + a.height / 2 - b.top]; };
  const again = (node, cls) => { node.classList.remove(cls); void node.offsetWidth; node.classList.add(cls); };
  // the rays turn behind the title, wherever the layout has put it
  const aim = () => { if (!live()) return; const [x, y] = at(title); el.style.setProperty('--rx', `${x}px`); el.style.setProperty('--ry', `${y}px`); };
  aim();
  const watch = typeof ResizeObserver === 'function' ? new ResizeObserver(aim) : null;
  watch?.observe(el);

  /** Bring a part into view on a screen too short to show everything at once. */
  const reveal = (node) => { if (live()) node.scrollIntoView({ block: 'nearest', behavior: clock.skipped || calm() ? 'auto' : 'smooth' }); };

  function leave(dest) { clock.skip(); fx.stop(); watch?.disconnect(); app.afterResults(dest); }

  /** Coins (or gems) tossed from a reward into the wallet at the top. */
  const flying = new Set();
  const toss = (src, fromNode, toNode, n) => {
    if (clock.skipped || calm() || !live()) return;
    const [x0, y0] = at(fromNode), [x1, y1] = at(toNode);
    for (let i = 0; i < n; i++) {
      const c = h('img.flycoin', { src, alt: '' });
      el.append(c); flying.add(c);
      const sx = x0 + (Math.random() - 0.5) * 26, sy = y0 + (Math.random() - 0.5) * 14;
      const mx = sx + (Math.random() - 0.5) * 130, my = sy - 36 - Math.random() * 56;   // tossed up and out first
      const spot = (x, y, s) => `translate(${x - 11}px, ${y - 11}px) scale(${s})`;
      const a = c.animate([
        { transform: spot(sx, sy, 0.4), opacity: 0 },
        { transform: spot(mx, my, 1.15), opacity: 1, offset: 0.32 },
        { transform: spot(x1, y1, 0.6), opacity: 1 },
      ], { duration: 720, delay: i * 80, easing: 'cubic-bezier(.45, 0, .55, 1)', fill: 'both' });
      a.onfinish = () => { c.remove(); flying.delete(c); if (!clock.skipped) again(toNode, 'bump'); };
    }
  };

  const count = async (tile, num, amount, wallet, before, chip, src) => {
    tile.classList.add('in');
    await clock.wait(180);
    tile.classList.add('counting');
    play('count');
    toss(src, tile.firstChild, chip.firstChild, Math.max(3, Math.min(10, Math.round(amount / 12))));
    await clock.run(Math.max(700, Math.min(1500, 500 + amount * 4)), (k) => {
      const now = amount * settle(k);
      num.textContent = `+${fmt(now)}`; wallet.textContent = fmt(before + now);
    });
    tile.classList.remove('counting'); tile.classList.add('done');
    play('coins', 0.8);
  };

  const fill = async (row) => {
    const { x, steps } = row;
    let granted = 0;
    row.el.classList.add('in');
    if (!steps.length) return;                                         // already at the top level
    await clock.wait(260);
    row.el.classList.add('filling');
    for (const s of steps) {
      const span = s.to - s.from;
      play('xp_fill', 0.85);
      const base = granted;
      await clock.run(480 + 1000 * (span / s.need), (k) => {
        const cur = s.from + span * smooth(k);
        row.show(s.level, cur, s.need);
        row.gain.textContent = `+${fmt(base + (cur - s.from))} xp`;
      });
      granted += span;
      if (!s.up) break;
      // the bar is full: a new level
      play('level_up');
      row.lv.textContent = String(s.level + 1);
      again(row.lv, 'pop'); again(row.el, 'levelup'); row.tag.classList.add('in');
      if (!clock.skipped && live()) { const [fx0, fy0] = at(row.el.firstChild); fx.sparks(fx0, fy0, 26); fx.burst(fx0, fy0, 14, 0.45); }
      await clock.wait(620);
      if (s.level + 1 >= MAX_LEVEL) { row.bar.style.width = '100%'; row.num.textContent = `Level ${MAX_LEVEL} · top level`; break; }
      row.show(s.level + 1, 0, xpToNext(s.level + 1));
    }
    row.el.classList.remove('filling');
    row.gain.textContent = `+${fmt(x.xp)} xp`;
  };

  const show = async () => {
    await clock.wait(260);
    // the title lands
    title.classList.add('in'); el.classList.add('lit');
    play('reward_slam', mood === 'won' ? 1 : 0.5);
    if (!clock.skipped) {
      if (mood === 'won') { again(el, 'flash'); const [x, y] = at(title); fx.burst(x, y, 90); fx.rain(3.2); } else if (mood === 'lost') fx.embers(9);
    }
    await clock.wait(mood === 'won' ? 620 : 900);
    why.classList.add('in');
    await clock.wait(280);
    // the stars, one by one
    if (stars) {
      for (const [i, star] of [...stars.children].entries()) {
        if (i >= r.stars) break;
        star.classList.add('on'); play('star');
        if (!clock.skipped) fx.sparks(...at(star), 18);
        await clock.wait(330);
      }
      await clock.wait(160);
    }
    if (unlock) { unlock.classList.add('in'); play('loot_epic'); if (!clock.skipped) fx.sparks(...at(unlock.firstChild), 30); await clock.wait(1000); }
    // the rewards count up into the wallet
    el.classList.add('pay');
    if (!clock.skipped) reveal(goldTile);
    await count(goldTile, goldNum, r.gold, walletGold, goldBefore, walletGoldChip, coinArt);
    if (gemTile) await count(gemTile, gemNum, r.gems, walletGems, gemsBefore, walletGemChip, gemArt);
    for (const tile of chestTiles) { tile.classList.add('in'); play('loot_common'); if (!clock.skipped) fx.sparks(...at(tile), 12, '#fff3c4'); await clock.wait(260); }
    await clock.wait(160);
    // every hero's experience
    el.classList.add('grow');
    if (!clock.skipped && rows.length) reveal(rows[rows.length - 1].el);
    await Promise.all(rows.map((row, i) => clock.wait(i * 240).then(() => fill(row))));
    await clock.wait(200);
  };

  /** The finished picture, whatever the show got to: every number final, every part visible. */
  const over = () => {
    if (!live()) return;
    for (const c of flying) c.remove();
    flying.clear();
    for (const node of [title, why, unlock, goldTile, gemTile, ...chestTiles, ...rows.map((row) => row.el)]) node?.classList.add('in');
    if (stars) [...stars.children].forEach((star, i) => { if (i < r.stars) star.classList.add('on'); });
    goldNum.textContent = `+${fmt(r.gold)}`; gemNum.textContent = `+${fmt(r.gems)}`;
    walletGold.textContent = fmt(goldBefore + r.gold); walletGems.textContent = fmt(gemsBefore + r.gems);
    for (const row of rows) {
      const { x } = row;
      row.el.classList.remove('filling');
      row.lv.textContent = String(x.to);
      if (x.gained) row.tag.classList.add('in');
      if (x.to >= MAX_LEVEL) { row.bar.style.width = '100%'; row.num.textContent = `Level ${MAX_LEVEL} · top level`; } else row.show(x.to, x.xpAfter || 0, xpToNext(x.to));
      row.gain.textContent = row.steps.length ? `+${fmt(x.xp)} xp` : 'Max';
    }
    el.classList.add('lit', 'pay', 'grow', 'over');
    buttons.classList.add('in');
    reveal(buttons);
  };
  el.addEventListener('pointerdown', (e) => {
    if (clock.skipped || el.classList.contains('over') || e.target.closest('button')) return;
    el.classList.add('skipped');                                      // no entrance animations for what is still to come
    clock.skip();
  });
  show().then(over, (err) => { console.error(err); clock.skip(); over(); });
}
