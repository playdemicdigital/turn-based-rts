// The battle HUD: whose turn it is, gold and round, the card of the selected unit with its skill
// buttons, the confirm bar, the recruit sheet and the pause menu. It only draws and reports
// taps; js/match.js decides what they mean.
import { UNITS, SKILLS, PASSIVES, STATUS, RULES, skillText, atRank } from '../sim/data.js';
import { canAct, canCapture, recruitOptions, keepOf, unitById, troopStats, unitsOf, scoreOf } from '../sim/game.js';
import { h, btn, clear, put, $, modal, confirmBox, toast } from './dom.js';
import { art, thumb } from './art.js';
import { TEAM_CSS } from '../render/world.js';
import { sfx } from '../audio.js';

export class Hud {
  constructor(root, hooks = {}) {
    this.root = root; this.hooks = hooks;
    this.el = {};
  }

  attach(match) {
    this.match = match;
    const el = this.el;
    clear(this.root);
    el.menu = btn('icon', '☰', () => this.showMenu(), { 'aria-label': 'Menu' });
    el.turn = h('div.pill.turn');
    el.gold = h('div.pill.gold');
    el.score = h('div.score');
    el.banner = h('div.banner');
    el.link = h('div.link');
    el.confirmText = h('b'); el.confirmSub = h('small');
    el.yes = btn('btn.primary.go', '✓ Confirm', () => match.confirm());
    el.no = btn('btn.ghost', '✕', () => match.cancel(), { 'aria-label': 'Cancel', sound: 'ui_back' });
    el.confirm = h('div.confirm', h('div.ctext', el.confirmText, el.confirmSub), el.no, el.yes);
    el.card = h('div.unitcard');
    el.actions = h('div.actions');
    el.next = btn('btn.ghost.next', '➜', () => match.nextUnit(), { 'aria-label': 'Next unit', title: 'Next unit' });
    el.end = btn('btn.end', 'End Turn', () => this.endTurn());
    el.wait = h('div.waiting');
    this.root.append(
      h('div.top', el.menu, el.turn, el.gold),
      el.score, el.banner, el.link, el.confirm,
      h('div.bottom', h('div.brow', el.card, h('div.side', el.next, el.end)), el.actions, el.wait),
    );
    this.root.hidden = false;
    this.unit = null;
    this.refresh();
  }

  detach() { this.root.hidden = true; clear(this.root); this.match = null; }

  refresh() {
    const m = this.match;
    if (!m) return;
    const st = m.state, el = this.el, me = m.me;
    const mine = m.myTurn();
    el.turn.replaceChildren(h('i', { style: { background: TEAM_CSS[st.current] } }), mine ? 'Your turn' : `${st.players[st.current].name}`, h('span', ` · Round ${st.round}/${st.maxRounds}`));
    el.gold.hidden = st.mode !== 'conquest';
    if (st.mode === 'conquest') el.gold.replaceChildren(h('img.coin', { src: art('coin'), alt: 'gold' }), ` ${st.players[me].gold}`);
    // conquest: both strongholds at a glance, with the points that decide a match that runs out of rounds
    if (st.mode === 'conquest') {
      const row = (p) => { const k = keepOf(st, p); const v = st.buildings.filter((b) => b.kind === 'village' && b.owner === p).length; return h(`div.srow.t${p}`, h('span', p === me ? 'You' : st.players[p].name), h('b', h('u', { style: { width: `${k ? Math.max(0, (k.hp / k.maxHp) * 100) : 0}%` } })), h('em', `🏠${v} · ${scoreOf(st, p)} pts`)); };
      el.score.replaceChildren(row(me), row(me === 0 ? 1 : 0));
      el.score.hidden = false;
    } else {
      const count = (p) => unitsOf(st, p).length;
      // units left, and points for the health they have left in all (100 for a unit at full health):
      // the points decide a battle that runs out of rounds
      const row = (p) => h(`div.srow.t${p}`, h('span', p === me ? 'You' : st.players[p].name), h('em', `⚔ ${count(p)} · ${Math.round(scoreOf(st, p) / 10)} pts`));
      el.score.replaceChildren(row(me), row(me === 0 ? 1 : 0));
      el.score.hidden = false;
    }
    el.end.disabled = !mine || m.busy;
    el.next.disabled = !mine;
    el.end.classList.toggle('pulse', mine && !m.busy && unitsOf(st, me).every((u) => !canAct(st, u)));
    el.wait.textContent = mine || st.winner !== null ? '' : m.control[st.current] === 'remote' ? `Waiting for ${st.players[st.current].name}…` : `${st.players[st.current].name} is moving…`;
    if (this.unit) { const u = unitById(st, this.unit); if (u) this.showUnit(u, true); else this.showUnit(null); }
  }

  banner(text, cls = '', sub = '') {
    const b = this.el.banner;
    b.className = 'banner'; void b.offsetWidth;
    put(clear(b), h('b', text), sub ? h('small', sub) : null);
    b.className = `banner show ${cls}`;
  }

  setLink(status) {
    const el = this.el.link;
    if (!el) return;
    if (!status || status === 'open') { el.className = 'link'; clear(el); return; }
    el.className = 'link show';
    put(clear(el),
      h('span', status === 'lost' ? 'Opponent disconnected. Waiting for them to come back…' : 'Connecting…'),
      status === 'lost' ? btn('btn.small', 'Let a bot take over', () => this.match?.takeOver()) : null,
    );
  }

  // ---- the selected unit ----
  showUnit(u, keep = false) {
    const el = this.el, m = this.match;
    if (!m) return;
    this.unit = u ? u.id : null;
    clear(el.card); clear(el.actions);
    if (!u) { el.card.classList.remove('on'); return; }
    const def = UNITS[u.type], st = m.state;
    const team = u.owner >= 0 ? `t${u.owner}` : 'tn';
    el.card.className = `unitcard on ${team}`;
    const hp = Math.max(0, Math.min(100, (u.hp / u.maxHp) * 100));
    el.card.append(
      h('div.face', { style: { backgroundImage: `url(${thumb(u.type)})` }, onclick: () => this.unitSheet(u) }, h('i', String(u.lvl))),
      h('div.info',
        h('div.name', u.hero ? `${def.name} ` : def.name, u.hero ? h('small', def.title) : u.vet ? h('small', '★'.repeat(u.vet)) : null),
        h('div.hpbar', h('u', { style: { width: `${hp}%` } }), h('span', `${u.hp} / ${u.maxHp}`)),
        h('div.stats', h('span', `⚔ ${u.atk}`), h('span', `🛡 ${u.def}`), h('span', `👟 ${u.mov}`), u.rmax > 1 ? h('span', `🏹 ${u.rmax}`) : null,
          u.st.map((s) => h('span.st', { title: STATUS[s.id].name }, `${STATUS[s.id].icon}${s.turns}`))),
      ),
    );
    if (u.owner !== m.me || !m.myTurn() || !canAct(st, u)) {
      if (u.owner === m.me && m.myTurn() && u.acted) el.actions.append(h('div.note', 'This unit has acted this turn'));
      return;
    }
    if (u.hero) {
      def.skills.forEach((id, idx) => {
        const s = SKILLS[id], cd = u.cd[idx];
        const b = h(`button.skill${cd > 0 ? '.cool' : ''}${m.aim === idx ? '.on' : ''}`, { type: 'button', onclick: () => { sfx('ui_tap'); m.aimSkill(idx); } },
          h('i', { style: { backgroundImage: `url(${art(`skill-${id}`)})` } }, cd > 0 ? h('em', String(cd)) : null),
          h('span', s.name));
        el.actions.append(b);
      });
    }
    if (canCapture(st, u)) el.actions.append(btn('btn.capture', '🚩 Capture', () => m.capture()));
    void keep;
  }

  /** Everything about a unit, on a sheet. */
  unitSheet(u) {
    const def = UNITS[u.type];
    const rows = [];
    if (u.hero) {
      def.skills.forEach((id, idx) => rows.push(h('div.srowi', h('i', { style: { backgroundImage: `url(${art(`skill-${id}`)})` } }), h('div', h('b', `${SKILLS[id].name} `, h('small', `rank ${u.ranks[idx]} · ${atRank(SKILLS[id], u.ranks[idx]).cd}-turn cooldown`)), h('p', skillText(SKILLS[id], u.ranks[idx]))))));
      rows.push(h('div.srowi', h('i', { style: { backgroundImage: `url(${art(`passive-${def.passive}`)})` } }), h('div', h('b', `${PASSIVES[def.passive].name} `, h('small', `passive · rank ${u.ranks[2]}`)), h('p', skillText(PASSIVES[def.passive], u.ranks[2])))));
    } else if (def.note) rows.push(h('p.dim', def.note));
    if (def.monster) rows.push(h('p.dim', `Guards its ground and never moves. At the end of every round it strikes the nearest unit within ${RULES.monsterReach} tiles, harder when that unit stands next to it.`));
    if (def.vsRanged) rows.push(h('p.dim', '+30% damage to archers and casters.'));
    if (def.siege) rows.push(h('p.dim', '+50% damage to strongholds.'));
    if (def.regen) rows.push(h('p.dim', `Heals ${Math.round(def.regen * 100)}% of its health every turn.`));
    for (const s of u.st) rows.push(h('p', `${STATUS[s.id].icon} ${STATUS[s.id].name} (${s.turns}): ${STATUS[s.id].desc}`));
    const m = modal([
      h('div.sheethead', h('div.face.big', { style: { backgroundImage: `url(${thumb(u.type)})` } }), h('div', h('h3', def.hero ? `${def.name}, ${def.title}` : def.name), h('p.dim', `Level ${u.lvl} · ${def.role || (def.kind === 'melee' ? 'Melee' : 'Ranged')} · ⚔ ${u.atk} 🛡 ${u.def} ❤ ${u.hp}/${u.maxHp} 👟 ${u.mov}${u.rmax > 1 ? ` 🏹 ${u.rmax}` : ''}`))),
      rows,
      btn('btn.ghost.wide', 'Close', () => m.close(), { sound: 'ui_back' }),
    ]);
  }

  // ---- confirm bar ----
  showConfirm(text, sub = '', danger = false, aimOnly = false) {
    const el = this.el;
    el.confirmText.textContent = text; el.confirmSub.textContent = sub || '';
    el.yes.hidden = aimOnly;
    el.yes.classList.toggle('danger', !!danger);
    el.confirm.classList.add('show');
  }
  hideConfirm() { this.el.confirm?.classList.remove('show'); }

  async endTurn() {
    const m = this.match;
    const idle = m.idleCount();
    if (idle > 0 && !m.settings.noEndConfirm) {
      const ok = await confirmBox('End your turn?', `${idle} of your units ${idle === 1 ? 'has' : 'have'} not moved yet.`, 'End turn', 'Keep playing');
      if (!ok) return;
    }
    m.endTurn();
  }

  // ---- buildings ----
  showBuilding(b) {
    const st = this.match.state;
    if (b.kind === 'keep') toast(`${b.owner === this.match.me ? 'Your' : 'Enemy'} stronghold: ${b.hp} of ${b.maxHp} health`);
    else toast(b.owner === this.match.me ? 'Your village: +7 gold a turn, heals a unit standing on it' : `${b.owner < 0 ? 'Neutral' : 'Enemy'} village: move a unit onto it, then capture`);
    void st;
  }

  showRecruit(b) {
    const m = this.match, st = m.state, pl = st.players[m.me];
    const opts = recruitOptions(st, b);
    if (!opts.length) { this.showBuilding(b); return; }
    const sheet = modal([
      h('h3', b.kind === 'keep' ? 'Train troops at your stronghold' : 'Train troops at this village'),
      h('p.dim', h('img.coin', { src: art('coin'), alt: '' }), ` ${pl.gold} gold · army ${unitsOf(st, m.me).length}/${RULES.conquest.unitCap}`),
      h('div.recruits', opts.map((o) => {
        const d = UNITS[o.type], s = troopStats(o.type, pl.level, pl.upgrades);
        return h(`button.recruit${o.ok ? '' : '.off'}`, { type: 'button', onclick: () => { if (!o.ok) { toast(o.why); sfx('ui_error'); return; } sheet.close(); m.recruit(b.id, o.type); } },
          h('i', { style: { backgroundImage: `url(${thumb(o.type)})` } }),
          h('div', h('b', d.name), h('small', `❤ ${s.maxHp} ⚔ ${s.atk} 🛡 ${s.def} 👟 ${s.mov}${s.rmax > 1 ? ` 🏹 ${s.rmax}` : ''}`), h('small.dim', o.ok ? d.note : o.why)),
          h('em', h('img.coin', { src: art('coin'), alt: '' }), String(o.cost)));
      })),
      btn('btn.ghost.wide', 'Close', () => sheet.close(), { sound: 'ui_back' }),
    ]);
  }

  // ---- pause menu ----
  showMenu() {
    const m = this.match;
    const online = !!m.net;
    const sheet = modal([
      h('h3', 'Paused'),
      btn('btn.wide', 'Resume', () => sheet.close()),
      btn('btn.wide.ghost', 'How to play', () => { this.hooks.onHelp?.(); }),
      btn('btn.wide.ghost', 'Settings', () => { this.hooks.onSettings?.(); }),
      btn('btn.wide.ghost', online ? 'Surrender' : 'Surrender this match', async () => {
        if (await confirmBox('Surrender?', 'The match ends now and counts as a defeat.', 'Surrender')) { sheet.close(); m.surrender(); }
      }),
      online ? null : btn('btn.wide.ghost', 'Save and leave', () => { sheet.close(); this.hooks.onLeave?.(); }),
    ], { cls: 'small' });
  }
}

export { $ };
