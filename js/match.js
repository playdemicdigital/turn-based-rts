// Runs one match: owns the game state, turns taps into commands, plays the bot's and the remote
// player's commands, keeps the 3D view and the HUD in step, and reports the result.
import {
  apply, hashState, unitById, unitAt, buildingAt, reachable, pathTo, inAttackRange, forecast, skillOf, skillTargets, skillArea,
  canAct, canCapture, hasStatus, damageBase, damageVsBuilding, unitsOf, attackTargets,
} from './sim/game.js';
import { nextCommand } from './sim/ai.js';
import { UNITS, RULES } from './sim/data.js';
import { key, dist, disk } from './sim/hex.js';
import { sfx } from './audio.js';
import { toast } from './ui/dom.js';

export class Match {
  /**
   * @param o {view, hud, state, me, control: ['human'|'bot'|'remote', …], botLevel: [..], net, info, settings, onEnd, onSave}
   */
  constructor(o) {
    Object.assign(this, o);
    this.sel = null; this.reach = null; this.aim = null; this.pending = null;
    this.busy = true; this.ended = false; this.epoch = 0;
    this.remoteQueue = [];
    this.view.opt.onTap = (hit) => this.onTap(hit);
    this.hud.attach(this);
    if (this.net) {
      this.net.on('cmd', (m) => { this.remoteQueue.push(m); this.pump(); });
      this.net.on('sync', (m) => this.adopt(m.state));
      this.net.on('needSync', () => this.net.send({ t: 'sync', state: this.state }));
    }
  }

  get me() { return this._me; }
  set me(v) { this._me = v; }
  myTurn() { return !this.ended && this.state.winner === null && this.state.current === this.me && this.control[this.me] === 'human'; }

  async start(events) {
    this.view.load(this.state, this.me);
    this.view.sync(this.state);
    this.hud.refresh();
    sfx('match_start');
    this.busy = false;
    this.announce(events || [{ e: 'turn', p: this.state.current, round: this.state.round }]);
    this.advance();
  }

  // -------------------------------------------------------------------------------------------
  // carrying out commands
  // -------------------------------------------------------------------------------------------
  /** Apply a command, show what happened, then let whoever is next play. origin: local | bot | remote */
  async exec(cmd, origin = 'local') {
    if (this.ended) return false;
    const res = apply(this.state, cmd);
    if (!res.ok) {
      if (origin === 'local') { toast(res.error); sfx('ui_error'); }
      return false;
    }
    if (origin !== 'remote' && this.net) this.net.send({ t: 'cmd', n: this.state.cmds, cmd, hash: hashState(this.state) });
    const epoch = this.epoch;
    this.busy = true;
    this.clearAim();
    this.view.clearHighlights();
    this.hud.hideConfirm();
    // the other side's moves play a little faster
    this.view.speed = origin === 'local' || this.settings.fast === false ? 1 : 1.6;
    await this.view.play(res.events, this.state);
    this.view.speed = 1;
    // the position was replaced while this played (see adopt): the new one is already on screen
    if (epoch !== this.epoch) return false;
    this.view.sync(this.state);
    this.busy = false;
    this.announce(res.events);
    this.hud.refresh();
    this.onSave?.(this);
    if (this.state.winner !== null) { this.finish(); return true; }
    return true;
  }

  announce(events) {
    for (const e of events) {
      if (e.e !== 'turn') continue;
      const mine = e.p === this.me;
      this.hud.banner(mine ? 'Your turn' : `${this.state.players[e.p].name}'s turn`, mine ? 'mine' : 'foe', `Round ${e.round} of ${this.state.maxRounds}`);
      sfx(mine ? 'turn_start' : 'turn_enemy');
      if (mine && this.control[this.me] === 'human') {
        const first = unitsOf(this.state, this.me).find((u) => canAct(this.state, u));
        if (first) this.view.focus(first.q, first.r);
      }
    }
  }

  /** Let the bot or the remote player go on, if it is their move. */
  advance() {
    if (this.ended || this.state.winner !== null) return;
    const who = this.control[this.state.current];
    if (who === 'bot') this.botLoop(); else if (who === 'remote') this.pump();
    this.hud.refresh();
  }

  async botLoop() {
    if (this.botRunning) return;
    this.botRunning = true;
    try {
      while (!this.ended && this.state.winner === null && this.control[this.state.current] === 'bot') {
        await new Promise((r) => setTimeout(r, 120));
        if (this.ended) break;
        const cmd = nextCommand(this.state, this.botLevel[this.state.current] || 'normal') || { t: 'endTurn' };
        const epoch = this.epoch;
        const ok = await this.exec(cmd, 'bot');
        // a refused command must not stall the bot; but never end a turn that is not its own
        if (!ok && !this.ended && epoch === this.epoch && this.control[this.state.current] === 'bot') await this.exec({ t: 'endTurn' }, 'bot');
      }
    } finally { this.botRunning = false; }
    if (!this.ended) this.advance();
  }

  async pump() {
    if (this.pumping || this.busy) return;
    this.pumping = true;
    try {
      while (this.remoteQueue.length && !this.ended) {
        const m = this.remoteQueue.shift();
        if (m.n <= this.state.cmds) continue;                        // already have it
        if (m.n !== this.state.cmds + 1 || this.control[this.state.current] !== 'remote' && m.cmd.t !== 'surrender') { this.askSync(); break; }
        const ok = await this.exec(m.cmd, 'remote');
        if (!ok || hashState(this.state) !== m.hash) { this.askSync(); break; }
      }
    } finally { this.pumping = false; }
    if (!this.ended) { this.hud.refresh(); if (this.control[this.state.current] === 'bot') this.botLoop(); }
  }

  /** The two devices disagree: the host's position counts. */
  askSync() {
    this.remoteQueue.length = 0;
    if (!this.net) return;
    if (this.net.host) this.net.send({ t: 'sync', state: this.state }); else this.net.send({ t: 'needSync' });
  }
  adopt(state) {
    if (this.ended || !state) return;
    this.epoch++;
    this.remoteQueue.length = 0;
    this.state = state;
    this.deselect();
    this.view.load(state, this.me);
    this.view.sync(state);
    this.hud.refresh();
    this.busy = false;
    if (state.winner !== null) this.finish(); else this.advance();
  }

  /** The other player is gone for good: a bot takes their side and the match goes on locally. */
  takeOver(level = 'normal') {
    const other = this.me === 0 ? 1 : 0;
    this.control[other] = 'bot'; this.botLevel[other] = level;
    this.net?.close(); this.net = null;
    this.hud.setLink(null);
    toast('A bot has taken over for your opponent');
    this.advance();
  }

  finish() {
    if (this.ended) return;
    this.ended = true;
    this.deselect();
    this.onSave?.(this, true);
    const won = this.state.winner === this.me;
    setTimeout(() => { sfx(won ? 'victory' : 'defeat'); this.onEnd?.(this); }, 900);
  }

  surrender() {
    if (this.ended) return;
    this.exec({ t: 'surrender', p: this.me });
  }

  // -------------------------------------------------------------------------------------------
  // selection
  // -------------------------------------------------------------------------------------------
  deselect() {
    this.sel = null; this.reach = null; this.pending = null; this.clearAim();
    this.view.clearHighlights();
    this.hud.hideConfirm();
    this.hud.showUnit(null);
  }
  clearAim() { this.aim = null; this.aimKeys = null; }

  select(id, quiet = false) {
    const u = unitById(this.state, id);
    if (!u) { this.deselect(); return; }
    this.sel = id; this.pending = null; this.clearAim();
    this.hud.hideConfirm();
    this.view.clearHighlights();
    this.view.highlight('select', [[u.q, u.r]]);
    const mine = u.owner === this.me && this.myTurn();
    if (mine && canAct(this.state, u)) {
      this.reach = u.moved ? null : reachable(this.state, u);
      if (this.reach) this.view.highlight('reach', [...this.reach.values()].filter((n) => n.stop && n.cost > 0));
      this.showAttackable(u);
    } else {
      this.reach = null;
      // someone else's unit: show how far it could come
      if (u.owner !== this.me && u.owner >= 0 && !hasStatus(u, 'stun')) this.view.highlight('threat', [...reachable(this.state, u, hasStatus(u, 'root') ? 0 : u.mov).values()].filter((n) => n.stop));
      // a monster stays put: show the ground it strikes at the end of a round
      if (u.owner === -1) this.view.highlight('danger', disk(u.q, u.r, RULES.monsterReach).filter(([q, r]) => q !== u.q || r !== u.r));
    }
    if (!quiet) sfx('select');
    this.hud.showUnit(u);
  }

  /** Mark what the unit can hit from where it stands (filled) and after a move (outline only). */
  showAttackable(u) {
    const st = this.state, t = attackTargets(st, u);
    const now = [...t.units, ...t.buildings];
    this.view.highlight('attack', now);
    const later = [];
    if (!u.moved && this.reach) {
      const done = new Set(now.map((x) => key(x.q, x.r)));
      const spots = [...this.reach.values()].filter((n) => n.stop && n.cost > 0);
      const foes = [...st.units.filter((x) => x.owner !== u.owner), ...st.buildings.filter((b) => b.kind === 'keep' && b.owner !== u.owner && b.owner >= 0 && b.hp > 0)];
      for (const d of foes) if (!done.has(key(d.q, d.r)) && spots.some((n) => inAttackRange(st, u, d, n.q, n.r))) later.push(d);
    }
    this.view.highlight('strike', later);
  }

  /** Step through my units that can still do something. */
  nextUnit() {
    const list = unitsOf(this.state, this.me).filter((u) => canAct(this.state, u));
    if (!list.length) return;
    const i = list.findIndex((u) => u.id === this.sel);
    const u = list[(i + 1) % list.length];
    this.select(u.id);
    this.view.focus(u.q, u.r, true);
  }

  // -------------------------------------------------------------------------------------------
  // taps on the board
  // -------------------------------------------------------------------------------------------
  onTap(hit) {
    if (this.busy || this.ended) return;
    if (!hit) { this.deselect(); return; }
    const st = this.state, { q, r } = hit;
    const unit = unitAt(st, q, r), b = buildingAt(st, q, r);
    const my = this.myTurn();
    const cur = this.sel ? unitById(st, this.sel) : null;
    const mine = my && cur && cur.owner === this.me && canAct(st, cur);

    // tapping the marked tile again confirms what is pending
    if (this.pending && this.pending.tile[0] === q && this.pending.tile[1] === r) { this.confirm(); return; }

    // aiming a skill
    if (this.aim !== null && mine) {
      if (this.aimKeys.has(key(q, r))) this.propose(this.skillPlan(cur, this.aim, q, r));
      else { sfx('ui_back'); this.select(cur.id, true); }
      return;
    }

    if (mine) {
      if (unit && unit.owner !== this.me) {
        const plan = this.attackPlan(cur, unit);
        if (plan) { this.propose(plan); return; }
        toast(cur.moved ? 'Out of range from here' : 'Out of reach this turn');
        this.select(unit.id); return;
      }
      if (b && b.kind === 'keep' && b.owner !== this.me && b.hp > 0) {
        const plan = this.attackPlan(cur, null, b);
        if (plan) { this.propose(plan); return; }
      }
      if (!unit && this.reach) {
        const n = this.reach.get(key(q, r));
        if (n && n.stop && n.cost > 0) {
          const plan = { kind: 'move', tile: [q, r], cmds: [{ t: 'move', u: cur.id, q, r }], path: pathTo(st, cur, q, r, this.reach), text: 'Move here', sub: this.landingNote(cur, q, r) };
          if (this.settings.quickMove) { this.pending = plan; this.confirm(); } else this.propose(plan);
          return;
        }
      }
    }
    if (unit) { if (unit.id === this.sel && !this.pending) this.deselect(); else this.select(unit.id); return; }
    if (b && b.owner === this.me && my && st.mode === 'conquest') { this.deselect(); this.hud.showRecruit(b); return; }
    if (b) { this.deselect(); this.hud.showBuilding(b); return; }
    this.deselect();
  }

  landingNote(u, q, r) {
    const b = buildingAt(this.state, q, r);
    if (b && b.kind === 'village' && b.owner !== u.owner) return 'Then capture the village';
    if (this.state.chests.some((c) => c.q === q && c.r === r)) return 'Picks up the chest';
    return '';
  }

  /** A basic attack on a unit or a stronghold, walking into range first when needed. */
  attackPlan(u, target, building = null) {
    const st = this.state, goal = target || building;
    const attackCmd = target ? { t: 'attack', u: u.id, target: target.id } : { t: 'attackB', u: u.id, b: building.id };
    let from = null, path = null;
    if (inAttackRange(st, u, goal)) from = [u.q, u.r];
    else if (!u.moved && this.reach) {
      // the best tile to strike from: shooters keep their distance, then the shortest walk
      let best = null, bestScore = -Infinity;
      for (const n of this.reach.values()) {
        if (!n.stop || n.cost === 0 || !inAttackRange(st, u, goal, n.q, n.r)) continue;
        const score = dist(n.q, n.r, goal.q, goal.r) * (u.rmax > 1 ? 3 : 0) - n.cost;
        if (score > bestScore) { best = n; bestScore = score; }
      }
      if (best) { from = [best.q, best.r]; path = pathTo(st, u, best.q, best.r, this.reach); }
    }
    if (!from) return null;
    const cmds = path ? [{ t: 'move', u: u.id, q: from[0], r: from[1] }, attackCmd] : [attackCmd];
    let text, sub;
    if (target) {
      const f = forecast(st, u, target, from[0], from[1]);
      text = `Attack ${UNITS[target.type].name}: ${f.min}-${f.max} damage${f.kill ? ' (defeats it)' : ''}`;
      // (f.counter is only set when the counter-attack rule is switched on in sim/data.js)
      sub = f.counter ? `It strikes back for ${f.counter.min}-${f.counter.max}` : f.kill ? '' : `It has ${target.hp} of ${target.maxHp} health`;
    } else {
      const d = damageVsBuilding(st, u, building);
      text = `Attack the stronghold: about ${Math.max(1, Math.round(d))} damage`;
      sub = `${building.hp} of ${building.maxHp} left`;
    }
    return { kind: 'attack', tile: [goal.q, goal.r], cmds, path, text, sub, danger: true };
  }

  skillPlan(u, idx, q, r) {
    const st = this.state, s = skillOf(u, idx);
    const area = skillArea(st, u, idx, q, r);
    const inArea = (x) => area.some(([aq, ar]) => x.q === aq && x.r === ar);
    let sub = '';
    if (s.id === 'mend') {
      const who = unitAt(st, q, r);
      sub = `Heals ${UNITS[who.type].name} for about ${Math.round(Math.min(who.maxHp - who.hp, u.atk * s.v.mult + who.maxHp * 0.05))}`;
    } else if (s.v.mult && s.def.target !== 'self' || s.id === 'frost_ring') {
      const foes = st.units.filter((x) => x.owner !== u.owner && (s.id === 'war_leap' ? dist(x.q, x.r, q, r) === 1 : inArea(x)));
      if (foes.length === 1) { const d = damageBase(st, u, foes[0], { mult: s.v.mult, pierce: s.v.pierce }).base; sub = `About ${Math.max(1, Math.round(d))} damage to ${UNITS[foes[0].type].name}`; } else sub = foes.length ? `Hits ${foes.length} enemies` : 'Hits nobody';
    } else {
      const friends = st.units.filter((x) => x.owner === u.owner && inArea(x));
      sub = s.def.target === 'self' && s.def.radius ? `Affects ${friends.length} of your units` : '';
    }
    return { kind: 'skill', tile: [q, r], cmds: [{ t: 'skill', u: u.id, s: idx, q, r }], area, text: s.def.name, sub };
  }

  /** Show a plan on the board and ask for the confirming tap. */
  propose(plan) {
    this.pending = plan;
    const u = unitById(this.state, this.sel);
    this.view.highlight('path', plan.path || []);
    this.view.highlight('cursor', [plan.tile]);
    this.view.highlight('area', plan.area || []);
    if (plan.kind !== 'skill' && u) this.view.highlight('select', [[u.q, u.r]]);
    sfx('select');
    this.hud.showConfirm(plan.text, plan.sub, plan.danger);
  }

  async confirm() {
    const plan = this.pending;
    if (!plan || this.busy) return;
    this.pending = null;
    const id = this.sel;
    for (const cmd of plan.cmds) { const ok = await this.exec(cmd); if (!ok || this.ended) break; }
    if (this.ended) return;
    const u = unitById(this.state, id);
    // keep the unit in hand while it can still do something useful
    if (u && this.myTurn() && canAct(this.state, u) && (attackTargets(this.state, u).units.length || attackTargets(this.state, u).buildings.length || canCapture(this.state, u) || (u.hero && (u.cd[0] === 0 || u.cd[1] === 0)))) this.select(id, true);
    else this.deselect();
    this.advance();
  }
  cancel() { if (this.pending || this.aim !== null) { sfx('ui_back'); if (this.sel) this.select(this.sel, true); else this.deselect(); } }

  // -------------------------------------------------------------------------------------------
  // buttons of the HUD
  // -------------------------------------------------------------------------------------------
  aimSkill(idx) {
    if (this.busy || !this.myTurn()) return;
    const u = unitById(this.state, this.sel);
    if (!u || !canAct(this.state, u)) return;
    const s = skillOf(u, idx);
    if (!s) return;
    if (u.cd[idx] > 0) { toast(`${s.def.name} is ready in ${u.cd[idx]} turn${u.cd[idx] > 1 ? 's' : ''}`); return; }
    const targets = skillTargets(this.state, u, idx);
    if (!targets.length) { toast('No target in range'); sfx('ui_error'); return; }
    this.pending = null;
    this.view.clearHighlights();
    this.view.highlight('select', [[u.q, u.r]]);
    if (s.def.target === 'self') {
      this.aim = idx; this.aimKeys = new Set([key(u.q, u.r)]);
      this.propose(this.skillPlan(u, idx, u.q, u.r));
      return;
    }
    this.aim = idx; this.aimKeys = new Set(targets.map(([q, r]) => key(q, r)));
    this.view.highlight(s.def.target === 'ally' ? 'ally' : 'skill', targets);
    this.hud.showConfirm(s.def.name, 'Tap a marked tile to aim', false, true);
  }

  async capture() {
    const u = unitById(this.state, this.sel);
    if (!u || this.busy || !canCapture(this.state, u)) return;
    await this.exec({ t: 'capture', u: u.id });
    this.deselect(); this.advance();
  }

  async recruit(buildingId, type) {
    if (this.busy || !this.myTurn()) return;
    await this.exec({ t: 'recruit', b: buildingId, type });
    this.advance();
  }

  async endTurn() {
    if (this.busy || !this.myTurn()) return;
    this.deselect();
    await this.exec({ t: 'endTurn' });
    this.advance();
  }

  /** How many of my units have not done anything yet this turn. */
  idleCount() { return unitsOf(this.state, this.me).filter((u) => canAct(this.state, u) && !u.moved).length; }

  /** Stop the match. keepNet leaves the online room open (for a rematch from the lobby). */
  dispose(keepNet = false) {
    this.ended = true;
    this.view.opt.onTap = null;
    if (this.net) { for (const t of ['cmd', 'sync', 'needSync']) this.net.off(t); if (!keepNet) this.net.close(); }
    this.net = null;
  }
}

export { RULES };
