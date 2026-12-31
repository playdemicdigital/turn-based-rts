// The menus: home, campaign, battle setup, heroes, armory (chests, items, warband), playing with
// a friend, results, settings and help. Each function draws one screen into #screen from the
// player's profile; `app` (js/main.js) holds the profile and starts matches.
import { UNITS, SKILLS, PASSIVES, HERO_IDS, BANNERS, skillText, atRank } from '../sim/data.js';
import { heroStats, MAX_LEVEL } from '../sim/game.js';
import {
  STAGES, stageUnlocked, RARITY, ITEM_BASES, CHESTS, UPGRADES, SLOTS, upgradeCost, xpToNext, pointsFree, rankCost, heroSpec, gearTotals,
  itemStats, itemPower, sellValue, upgradeItemCost, openChest, partyLevel,
} from '../sim/progression.js';
import { h, btn, clear, put, $, toast, modal, confirmBox } from './dom.js';
import { art, thumb, bg } from './art.js';
import { sfx, music, setVolumes } from '../audio.js';
import { exportCode, importCode } from '../save.js';
import { BUILD, HOSTED_URL, MODES } from '../config.js';

// What the menus say about each match type. Which of them are offered is MODES in js/config.js.
const MODE_INFO = {
  skirmish: { name: 'Skirmish', art: 'mode-skirmish', short: 'Squad against squad · about 10 min', blurb: 'Your four heroes against the enemy squad. The last side standing wins. A battle takes about 10 minutes.' },
  conquest: { name: 'Conquest', art: 'mode-conquest', short: 'Villages, gold, troops, strongholds · 15-25 min', blurb: 'Capture villages for gold, train troops and destroy the enemy stronghold. A match takes 15 to 25 minutes.' },
};
const modeName = (mode) => MODE_INFO[mode].name;
const manyModes = MODES.length > 1;
const offers = (mode) => MODES.includes(mode);

const root = () => $('screen');
const coin = () => h('img.coin', { src: art('coin'), alt: 'gold' });
const gem = () => h('img.coin', { src: art('gem'), alt: 'gems' });
const face = (type, cls = '') => h(`div.face${cls}`, { style: { backgroundImage: `url(${thumb(type)})` } });
const statLine = (s) => Object.entries(s).map(([k, v]) => (k === 'crit' ? `+${Math.round(v * 100)}% crit` : k === 'lifesteal' ? `+${Math.round(v * 100)}% lifesteal` : k === 'mov' ? '+1 move' : `+${v} ${k === 'atk' ? 'attack' : k === 'def' ? 'defence' : 'health'}`)).join(' · ');

function page(app, title, body, opt = {}) {
  const p = app.profile;
  const el = h(`div.page${opt.cls ? `.${opt.cls}` : ''}`,
    h('header',
      opt.back === false ? h('span.sp') : btn('icon', '‹', () => (opt.back || (() => app.go('home')))(), { 'aria-label': 'Back', sound: 'ui_back' }),
      h('h2', title),
      h('div.wallet', h('span', coin(), String(p.gold)), h('span', gem(), String(p.gems)))),
    h('div.body', body));
  clear(root()).append(el);
  root().hidden = false;
  return el;
}

// ---------------------------------------------------------------------------------------------
// home
// ---------------------------------------------------------------------------------------------
export function home(app) {
  const p = app.profile;
  music('menu');
  const chests = p.chests.wood + p.chests.iron + p.chests.gold;
  const points = HERO_IDS.filter((id) => p.heroes[id].unlocked && pointsFree(p.heroes[id]) >= 2).length;
  const next = STAGES.findIndex((s) => !p.stages[s.id]);
  const saved = app.savedMatch();
  const el = h('div.home', { style: bg(window.innerWidth > window.innerHeight ? 'title-wide' : 'title') },
    h('div.shade'),
    h('div.topline', h('div.wallet', h('span', coin(), String(p.gold)), h('span', gem(), String(p.gems))), btn('icon', '⚙', () => app.go('settings'), { 'aria-label': 'Settings' })),
    h('div.logo', h('h1', 'HEXMARCH'), h('p', 'Turn-based battles on the floating isles')),
    h('div.menu',
      saved ? btn('btn.big.resume', ['▶ Continue your battle', h('small', saved.label)], () => app.resumeMatch()) : null,
      btn('btn.big.primary', ['Campaign', h('small', next < 0 ? 'All stages cleared' : `Stage ${next + 1}: ${STAGES[next].name}`)], () => app.go('campaign')),
      h('div.duo',
        btn('btn.big', ['Battle', h('small', 'Against bots')], () => app.go('battle')),
        btn('btn.big', ['Friend', h('small', '1 v 1 online')], () => app.go('friend'))),
      h('div.duo',
        btn('btn.big', ['Heroes', points ? h('em.badge', '!') : null, h('small', 'Level up and equip')], () => app.go('heroes')),
        btn('btn.big', ['Armory', chests ? h('em.badge', String(chests)) : null, h('small', 'Chests and gear')], () => app.go('armory')))),
    h('div.foot', `v${BUILD}`));
  clear(root()).append(el);
  root().hidden = false;
}

// ---------------------------------------------------------------------------------------------
// campaign
// ---------------------------------------------------------------------------------------------
export function campaign(app) {
  const p = app.profile;
  page(app, 'Campaign', h('div.stages', { style: bg('map-bg') }, STAGES.map((s, i) => {
    const open = stageUnlocked(p, i), stars = p.stages[s.id] || 0;
    return h(`button.stage${open ? '' : '.locked'}${stars ? '.done' : ''}`, { type: 'button', onclick: () => { if (!open) { toast('Clear the stage before it first'); sfx('ui_error'); return; } sfx('ui_tap'); stageSheet(app, i); } },
      h('i', String(i + 1)),
      h('div', h('b', s.name), h('small', `${manyModes ? `${modeName(s.mode)} · ` : ''}Enemy level ${s.lvl}${s.unlock && !p.heroes[s.unlock].unlocked ? ` · wins ${UNITS[s.unlock].name}` : ''}`)),
      h('em', open ? '★'.repeat(stars) + '☆'.repeat(3 - stars) : '🔒'));
  })));
}

function stageSheet(app, i) {
  const s = STAGES[i], p = app.profile;
  const squad = p.squad[s.mode];
  const m = modal([
    h('div.modeart', { style: bg(MODE_INFO[s.mode].art) }, h('h3', `${i + 1}. ${s.name}`)),
    h('p', s.text),
    h('p.dim', `${manyModes ? `${modeName(s.mode)}: ` : ''}${MODE_INFO[s.mode].blurb}`),
    h('div.lbl', `Enemy (level ${s.lvl}, ${s.bot})`),
    h('div.faces', s.squad.map((t) => face(t, '.sm'))),
    h('div.lbl', 'Your squad'),
    h('div.faces', squad.map((t) => h('div.fwrap', face(t, '.sm'), h('small', `Lv ${p.heroes[t].level}`))), btn('btn.small.ghost', 'Change', () => { m.close(); squadPicker(app, s.mode, () => stageSheet(app, i)); })),
    s.mode === 'conquest' ? bannerRow(app) : null,
    h('div.row', btn('btn.ghost', 'Back', () => m.close(), { sound: 'ui_back' }), btn('btn.primary', 'Fight', () => { m.close(); app.startStage(i); })),
  ]);
}

function bannerRow(app) {
  const p = app.profile;
  const row = h('div.banners');
  const draw = () => clear(row).append(h('div.lbl', 'Your troops'), ...Object.entries(BANNERS).map(([id, b]) => h(`button.bannerpick${p.banner === id ? '.on' : ''}`, { type: 'button', onclick: () => { sfx('ui_tap'); p.banner = id; app.save(); draw(); } },
    h('i', { style: bg(`banner-${id}`) }), h('span', b.name))));
  draw();
  return row;
}

// ---------------------------------------------------------------------------------------------
// free battle against a bot
// ---------------------------------------------------------------------------------------------
export function battle(app, opt = {}) {
  const p = app.profile;
  const cfg = app.battleCfg || (app.battleCfg = { mode: MODES[0], level: 'normal', foe: 'horde' });
  Object.assign(cfg, opt);
  if (!MODES.includes(cfg.mode)) cfg.mode = MODES[0];
  const body = h('div.setup');
  const draw = () => {
    put(clear(body),
      manyModes ? h('div.modes', MODES.map((mode) => h(`button.modecard${cfg.mode === mode ? '.on' : ''}`, { type: 'button', style: bg(`mode-${mode}`), onclick: () => { sfx('ui_tap'); cfg.mode = mode; draw(); } },
        h('b', modeName(mode)), h('small', MODE_INFO[mode].short))))
        : [h('div.modeart', { style: bg(MODE_INFO[cfg.mode].art) }, h('h3', modeName(cfg.mode))), h('p.dim', MODE_INFO[cfg.mode].blurb)],
      h('div.lbl', 'Bot difficulty'),
      h('div.seg', ['easy', 'normal', 'hard'].map((lv) => h(`button${cfg.level === lv ? '.on' : ''}`, { type: 'button', onclick: () => { sfx('ui_tap'); cfg.level = lv; draw(); } }, lv[0].toUpperCase() + lv.slice(1)))),
      h('div.lbl', 'Your squad'),
      h('div.faces', p.squad[cfg.mode].map((t) => h('div.fwrap', face(t, '.sm'), h('small', `Lv ${p.heroes[t].level}`))), btn('btn.small.ghost', 'Change', () => squadPicker(app, cfg.mode, () => app.go('battle')))),
      // the troop sets only exist in Conquest; in a Skirmish the bot brings four heroes of its own
      cfg.mode === 'conquest' ? [bannerRow(app), h('div.lbl', 'Enemy'),
        h('div.seg', Object.entries(BANNERS).map(([id, b]) => h(`button${cfg.foe === id ? '.on' : ''}`, { type: 'button', onclick: () => { sfx('ui_tap'); cfg.foe = id; draw(); } }, b.name)))] : null,
      btn('btn.primary.wide.tall', 'Start battle', () => app.startCustom(cfg)),
    );
  };
  draw();
  page(app, 'Battle', body);
}

export function squadPicker(app, mode, done) {
  const p = app.profile, n = mode === 'conquest' ? 2 : 4;
  let pick = p.squad[mode].slice();
  const grid = h('div.herogrid');
  const head = h('p.dim');
  const draw = () => {
    head.textContent = `Choose ${n} heroes${manyModes ? ` for ${modeName(mode)}` : ''} (${pick.length}/${n})`;
    put(clear(grid), HERO_IDS.filter((id) => p.heroes[id].unlocked).map((id) => h(`button.herocard${pick.includes(id) ? '.on' : ''}`, { type: 'button', onclick: () => {
      if (pick.includes(id)) pick = pick.filter((x) => x !== id); else if (pick.length < n) pick.push(id); else { toast(`Only ${n} heroes: tap one to remove it first`); sfx('ui_error'); return; }
      sfx('ui_tap'); draw();
    } }, face(id), h('b', UNITS[id].name), h('small', `Lv ${p.heroes[id].level} · ${UNITS[id].role}`), pick.includes(id) ? h('em', String(pick.indexOf(id) + 1)) : null)));
  };
  draw();
  const m = modal([h('h3', 'Your squad'), head, grid, h('div.row', btn('btn.ghost', 'Cancel', () => { m.close(); done?.(); }, { sound: 'ui_back' }), btn('btn.primary', 'Save', () => {
    if (pick.length !== n) { toast(`Pick ${n} heroes`); return; }
    p.squad[mode] = pick; app.save(); m.close(); done?.();
  }))], { dismiss: false });
}

// ---------------------------------------------------------------------------------------------
// heroes
// ---------------------------------------------------------------------------------------------
export function heroes(app) {
  const p = app.profile;
  page(app, 'Heroes', h('div.herogrid.wide', HERO_IDS.map((id) => {
    const hero = p.heroes[id], d = UNITS[id];
    const stage = STAGES.find((s) => s.unlock === id);
    return h(`button.herocard${hero.unlocked ? '' : '.locked'}`, { type: 'button', onclick: () => { if (!hero.unlocked) { toast(stage ? `Joins when you clear "${stage.name}" in the campaign` : 'Locked'); sfx('ui_error'); return; } sfx('ui_tap'); app.go('hero', id); } },
      face(id), h('b', d.name), h('small', hero.unlocked ? `Lv ${hero.level} · ${d.role}` : '🔒 Campaign'), hero.unlocked && pointsFree(hero) >= 2 ? h('em', '!') : null);
  })));
}

export function hero(app, id) {
  const p = app.profile, hr = p.heroes[id], d = UNITS[id];
  const spec = heroSpec(p, id), st = heroStats(spec), gear = gearTotals(p, id);
  const free = pointsFree(hr);
  const need = xpToNext(hr.level);
  const skillRow = (key, def, idx, passive) => {
    const rank = hr.ranks[idx], cost = rankCost(rank), v = atRank(def, rank);
    return h('div.skillrow',
      h('i', { style: bg(`${passive ? 'passive' : 'skill'}-${key}`) }),
      h('div', h('b', def.name, ' ', h('small', passive ? 'passive' : `${v.cd}-turn cooldown`)), h('p', skillText(def, rank)), rank < 3 ? h('p.dim', `Next rank: ${skillText(def, rank + 1)}`) : null),
      h('div.rank', h('span', '◆'.repeat(rank) + '◇'.repeat(3 - rank)), rank < 3 ? btn(`btn.small${free >= cost ? '.primary' : '.off'}`, `Rank up · ${cost} pt`, () => {
        if (free < cost) { toast(`Needs ${cost} skill points. Heroes earn one each level.`); sfx('ui_error'); return; }
        hr.ranks[idx]++; app.save(); sfx('ui_upgrade'); app.go('hero', id);
      }) : h('small.dim', 'Max')));
  };
  const slot = (s) => {
    const item = p.items.find((i) => i.id === hr.gear[s]);
    return h(`button.gearslot${item ? `.r${item.rarity}` : ''}`, { type: 'button', onclick: () => { sfx('ui_tap'); gearPicker(app, id, s); } },
      h('i', { style: item ? bg(`item-${item.base}`) : {} }, item ? null : '+'),
      h('div', h('b', item ? `${item.name}${item.up ? ` +${item.up}` : ''}` : `Empty ${s}`), h('small', item ? statLine(itemStats(item)) : 'Tap to equip')));
  };
  page(app, `${d.name}`, [
    h('div.herohead', h('i', { style: bg(`hero-${id}`) }), h('div.hh', h('h3', d.name), h('p', `${d.title} · ${d.role}`), h('p.dim', d.lore))),
    h('div.xp', h('b', `Level ${hr.level}`), h('div.bar', h('u', { style: { width: `${hr.level >= MAX_LEVEL ? 100 : Math.min(100, (hr.xp / need) * 100)}%` } })), h('small', hr.level >= MAX_LEVEL ? 'Max level' : `${hr.xp} / ${need} xp`)),
    h('div.statgrid',
      h('div', h('small', 'Health'), h('b', String(st.maxHp)), gear.hp ? h('em', `+${gear.hp}`) : null),
      h('div', h('small', 'Attack'), h('b', String(st.atk)), gear.atk ? h('em', `+${gear.atk}`) : null),
      h('div', h('small', 'Defence'), h('b', String(st.def)), gear.def ? h('em', `+${gear.def}`) : null),
      h('div', h('small', 'Move'), h('b', String(st.mov))),
      h('div', h('small', 'Range'), h('b', String(st.rmax))),
      h('div', h('small', 'Crit'), h('b', `${Math.round(st.crit * 100)}%`))),
    h('div.lbl', ['Skills', h('span.pts', `${free} skill point${free === 1 ? '' : 's'}`)]),
    d.skills.map((k, i) => skillRow(k, SKILLS[k], i, false)),
    skillRow(d.passive, PASSIVES[d.passive], 2, true),
    h('div.lbl', 'Gear'),
    SLOTS.map(slot),
  ], { back: () => app.go('heroes'), cls: 'heropage' });
}

/** Who wears an item, if anyone (a hero id). */
function wearerOf(p, item) { return HERO_IDS.find((id) => p.heroes[id].gear[item.slot] === item.id) || null; }

/**
 * Choose what a hero wears in one slot. Only spare gear is offered, next to what the hero
 * already wears there: gear on another hero has to be taken off that hero first.
 */
function gearPicker(app, heroId, slot) {
  const p = app.profile, hr = p.heroes[heroId];
  const all = p.items.filter((i) => i.slot === slot);
  const list = all.filter((i) => { const on = wearerOf(p, i); return !on || on === heroId; }).sort((a, b) => (hr.gear[slot] === b.id) - (hr.gear[slot] === a.id) || itemPower(b) - itemPower(a));
  const m = modal([
    h('h3', `Choose a ${slot}`),
    list.length ? null : h('p.dim', all.length ? `Every ${slot} you own is worn by another hero.` : 'Nothing for this slot yet. Open chests in the Armory to find gear.'),
    h('div.itemlist', list.map((item) => h(`button.itemrow.r${item.rarity}${hr.gear[slot] === item.id ? '.on' : ''}`, { type: 'button', onclick: () => {
      hr.gear[slot] = item.id; app.save(); sfx('ui_equip'); m.close(); app.go('hero', heroId);
    } }, h('i', { style: bg(`item-${item.base}`) }), h('div', h('b', `${item.name}${item.up ? ` +${item.up}` : ''}`), h('small', statLine(itemStats(item))), hr.gear[slot] === item.id ? h('small.dim', 'Worn now') : null), h('em', String(itemPower(item)))))),
    h('div.row', hr.gear[slot] !== null ? btn('btn.ghost', 'Take off', () => { hr.gear[slot] = null; app.save(); sfx('ui_equip'); m.close(); app.go('hero', heroId); }) : null, btn('btn.ghost', 'Close', () => m.close(), { sound: 'ui_back' })),
  ]);
}

// ---------------------------------------------------------------------------------------------
// armory: chests, items, warband
// ---------------------------------------------------------------------------------------------
export function armory(app, tab = app.armoryTab || 'chests') {
  const p = app.profile;
  // the warband upgrades strengthen Conquest troops, so their tab is only there with that mode
  if (tab === 'warband' && !offers('conquest')) tab = 'chests';
  app.armoryTab = tab;
  const tabs = h('div.seg.tabs', [['chests', 'Chests'], ['items', `Items (${p.items.length})`], ...(offers('conquest') ? [['warband', 'Warband']] : [])].map(([id, label]) => h(`button${tab === id ? '.on' : ''}`, { type: 'button', onclick: () => { sfx('ui_tap'); app.go('armory', id); } }, label)));
  let body;
  if (tab === 'chests') {
    body = h('div.chests', Object.entries(CHESTS).map(([id, c]) => {
      const n = p.chests[id] || 0, price = c.price.gold ? [coin(), String(c.price.gold)] : [gem(), String(c.price.gems)];
      return h('div.chestcard', h('i', { style: bg(`chest-${id}`) }, n ? h('em', `×${n}`) : null), h('b', c.name), h('small', `${c.items} item${c.items > 1 ? 's' : ''} and gold`),
        btn(`btn.small${n ? '.primary' : '.off'}`, 'Open', () => { if (!n) { toast('You have none of these. Win battles or buy one.'); sfx('ui_error'); return; } chestReveal(app, id); }),
        btn('btn.small.ghost', ['Buy ', ...price], () => {
          if (c.price.gold ? p.gold < c.price.gold : p.gems < c.price.gems) { toast(c.price.gold ? 'Not enough gold' : 'Not enough gems'); sfx('ui_error'); return; }
          if (c.price.gold) p.gold -= c.price.gold; else p.gems -= c.price.gems;
          p.chests[id] = n + 1; app.save(); sfx('ui_buy'); app.go('armory', 'chests');
        }));
    }));
  } else if (tab === 'items') {
    // Spare gear is what can be handed out, so it is what shows first; gear that heroes wear
    // has its own list.
    const worn = new Map();
    for (const id of HERO_IDS) for (const s of SLOTS) if (p.heroes[id].gear[s] !== null) worn.set(p.heroes[id].gear[s], id);
    const sorted = p.items.slice().sort((a, b) => b.rarity - a.rarity || itemPower(b) - itemPower(a));
    const spare = sorted.filter((i) => !worn.has(i.id)), used = sorted.filter((i) => worn.has(i.id));
    const show = app.armoryShow === 'worn' && used.length ? 'worn' : 'spare';
    const list = show === 'worn' ? used : spare;
    const pick = h('div.seg.sub', [['spare', `Spare (${spare.length})`], ['worn', `Worn (${used.length})`]].map(([id, label]) => h(`button${show === id ? '.on' : ''}`, { type: 'button', onclick: () => { sfx('ui_tap'); app.armoryShow = id; app.go('armory', 'items'); } }, label)));
    const grid = list.length ? h('div.itemgrid', list.map((item) => h(`button.item.r${item.rarity}`, { type: 'button', onclick: () => { sfx('ui_tap'); itemSheet(app, item); } },
      h('i', { style: bg(`item-${item.base}`) }), item.up ? h('em', `+${item.up}`) : null, worn.has(item.id) ? h('span.worn', { style: { backgroundImage: `url(${thumb(worn.get(item.id))})` } }) : null)))
      : h('p.dim.center', p.items.length ? (show === 'worn' ? 'No hero wears anything yet.' : 'No spare gear: everything you own is worn. Open a chest to find more.') : 'No gear yet. Open a chest to find your first items.');
    body = p.items.length ? [pick, grid] : grid;
  } else {
    body = h('div.upgrades', h('p.dim', 'Lasting upgrades for your Conquest army.'), Object.entries(UPGRADES).map(([id, u]) => {
      const rank = p.upgrades[id] || 0, cost = upgradeCost(rank);
      return h('div.upg', h('div', h('b', u.name), h('small', u.desc), h('span.pips', '●'.repeat(rank) + '○'.repeat(5 - rank))),
        rank >= 5 ? h('small.dim', 'Max') : btn(`btn.small${p.gold >= cost ? '.primary' : '.off'}`, [coin(), String(cost)], () => {
          if (p.gold < cost) { toast('Not enough gold'); sfx('ui_error'); return; }
          p.gold -= cost; p.upgrades[id] = rank + 1; app.save(); sfx('ui_upgrade'); app.go('armory', 'warband');
        }));
    }));
  }
  page(app, 'Armory', [tabs, body]);
}

function itemSheet(app, item) {
  const p = app.profile, R = RARITY[item.rarity];
  const wornBy = wearerOf(p, item);
  const cost = upgradeItemCost(item);
  const strip = () => { for (const o of HERO_IDS) if (p.heroes[o].gear[item.slot] === item.id) p.heroes[o].gear[item.slot] = null; };
  const m = modal([
    h('div.sheethead', h(`i.itemicon.r${item.rarity}`, { style: bg(`item-${item.base}`) }), h('div', h('h3', { style: { color: R.color } }, `${item.name}${item.up ? ` +${item.up}` : ''}`), h('p.dim', `${R.name} ${item.slot} · item level ${item.ilvl} · power ${itemPower(item)}`), h('p', statLine(itemStats(item))))),
    wornBy
      // worn gear stays with its hero until it is taken off
      ? h('div.wornby', face(wornBy, '.sm'), h('div', h('b', `Worn by ${UNITS[wornBy].name}`), h('small', 'Take it off to give it to another hero.')),
        btn('btn.small', 'Take off', () => { strip(); app.save(); sfx('ui_equip'); m.close(); app.armoryShow = 'spare'; app.go('armory', 'items'); toast(`${UNITS[wornBy].name} took it off`); }))
      : [h('div.lbl', 'Equip on'),
        h('div.faces', HERO_IDS.filter((id) => p.heroes[id].unlocked).map((id) => {
          const now = p.items.find((i) => i.id === p.heroes[id].gear[item.slot]);
          return h('button.fpick', { type: 'button', onclick: () => {
            p.heroes[id].gear[item.slot] = item.id; app.save(); sfx('ui_equip'); m.close(); app.go('armory', 'items');
            toast(now ? `${UNITS[id].name} swapped ${now.name} for it` : `${UNITS[id].name} equipped it`);
          } }, h('div.fwrap', face(id, '.sm'), h('small', now ? `has ${itemPower(now)}` : 'empty')));
        }))],
    h('div.row',
      btn('btn.ghost', ['Sell ', coin(), String(sellValue(item))], async () => {
        if (!(await confirmBox('Sell this item?', `${item.name} for ${sellValue(item)} gold.${wornBy ? ` ${UNITS[wornBy].name} is wearing it.` : ''} This cannot be undone.`, 'Sell'))) return;
        strip();
        p.items = p.items.filter((i) => i.id !== item.id); p.gold += sellValue(item); app.save(); sfx('ui_buy'); m.close(); app.go('armory', 'items');
      }),
      cost === Infinity ? h('small.dim', 'Fully upgraded') : btn(`btn${p.gold >= cost ? '.primary' : '.off'}`, ['Upgrade ', coin(), String(cost)], () => {
        if (p.gold < cost) { toast('Not enough gold'); sfx('ui_error'); return; }
        p.gold -= cost; item.up = (item.up || 0) + 1; app.save(); sfx('ui_upgrade'); m.close(); itemSheet(app, item);
      })),
    btn('btn.ghost.wide', 'Close', () => { m.close(); app.go('armory', 'items'); }, { sound: 'ui_back' }),
  ]);
}

/** Open a chest with a little ceremony. */
export function chestReveal(app, kind, then) {
  const p = app.profile;
  const out = openChest(p, kind, (Date.now() ^ (p.seq * 2654435761)) >>> 0);
  if (!out) return;
  app.save();
  const box = h('div.reveal', h('i.chestbig.shake', { style: bg(`chest-${kind}`) }), h('h3', CHESTS[kind].name));
  const m = modal(box, { dismiss: false, cls: 'small' });
  sfx('chest_open');
  setTimeout(() => {
    const cards = out.items.map((item, i) => { const R = RARITY[item.rarity]; return h(`div.lootcard.r${item.rarity}`, { style: { animationDelay: `${i * 0.35}s` } }, h('i', { style: bg(`item-${item.base}`) }), h('b', { style: { color: R.color } }, item.name), h('small', `${R.name} · ${statLine(itemStats(item))}`)); });
    out.items.forEach((item, i) => setTimeout(() => sfx(item.rarity >= 3 ? 'loot_epic' : item.rarity >= 2 ? 'loot_rare' : 'loot_common'), i * 350 + 80));
    put(clear(box), h('h3', 'You found'), h('div.loot', cards), h('p.gain', coin(), ` +${out.gold}`, out.gems ? [' ', gem(), ` +${out.gems}`] : null),
      btn('btn.primary.wide', (p.chests[kind] || 0) > 0 ? `Open another (${p.chests[kind]})` : 'Done', () => { m.close(); if ((p.chests[kind] || 0) > 0) chestReveal(app, kind, then); else (then || (() => app.go('armory', 'chests')))(); }),
      (p.chests[kind] || 0) > 0 ? btn('btn.ghost.wide', 'Done', () => { m.close(); (then || (() => app.go('armory', 'chests')))(); }) : null);
  }, 900);
}

// The results screen has its own module: js/ui/results.js.
export { results } from './results.js';

// ---------------------------------------------------------------------------------------------
// settings and help
// ---------------------------------------------------------------------------------------------
export function settings(app, inBattle = false) {
  const p = app.profile, s = p.settings;
  const slider = (label, key) => h('label.opt', h('span', label), h('input', { type: 'range', min: 0, max: 100, value: Math.round(s[key] * 100), id: `set-${key}`, oninput: (e) => { s[key] = e.target.value / 100; setVolumes({ sfx: s.sfx, music: s.music }); app.save(); } }));
  const toggle = (label, key, note) => h('label.opt', h('span', label, note ? h('small', note) : null), h('input', { type: 'checkbox', id: `set-${key}`, checked: !!s[key], onchange: (e) => { s[key] = e.target.checked; app.save(); app.applySettings(); } }));
  const code = h('textarea', { id: 'save-code', rows: 3, placeholder: 'Paste a save code here', spellcheck: false });
  const body = [
    h('div.lbl', 'Sound'), slider('Effects', 'sfx'), slider('Music', 'music'),
    h('div.lbl', 'Play'),
    toggle('One-tap moves', 'quickMove', 'Units walk on the first tap, without confirming'),
    toggle('Fast enemy turns', 'fast', 'Play the other side\'s moves quicker'),
    toggle('Shadows', 'shadows', 'Turn off on a slow phone (applies to the next battle)'),
    h('label.opt', h('span', 'Your name'), h('input', { type: 'text', id: 'set-name', maxLength: 16, value: p.name, onchange: (e) => { p.name = e.target.value.trim().slice(0, 16) || 'Commander'; app.save(); } })),
    inBattle ? null : [
      h('div.lbl', 'Move your progress'),
      h('p.dim', 'Progress is kept on this device. To carry it to another device or browser, copy the code here and load it there.'),
      h('div.row', btn('btn', 'Copy save code', async () => { const text = exportCode(p); try { await navigator.clipboard.writeText(text); toast('Save code copied'); } catch { code.value = text; code.select(); toast('Select and copy the code below'); } })),
      code,
      h('div.row', btn('btn', 'Load code', async () => {
        const loaded = importCode(code.value);
        if (!loaded) { toast('That is not a valid save code'); sfx('ui_error'); return; }
        if (await confirmBox('Load this save?', 'It replaces the progress on this device.', 'Load')) { app.replaceProfile(loaded); toast('Progress loaded'); app.go('home'); }
      })),
      h('div.lbl', 'Danger zone'),
      btn('btn.ghost', 'Reset all progress', async () => { if (await confirmBox('Reset everything?', 'All heroes, gear and campaign progress on this device will be erased.', 'Erase')) { app.resetProfile(); app.go('home'); } }),
      h('div.row', btn('btn.ghost', 'How to play', () => app.go('help'))),
      h('p.dim.center', `Hexmarch v${BUILD}`),
    ],
  ];
  if (inBattle) { const m = modal([h('h3', 'Settings'), body, btn('btn.wide', 'Done', () => m.close())]); return; }
  page(app, 'Settings', body, { cls: 'settings' });
}

export function help(app, inBattle = false) {
  const body = [
    h('h4', 'The basics'), h('p', 'Tap one of your units, then tap a lit tile to move or an enemy to attack. Tap the same spot again (or Confirm) to do it. Each unit can move once and act once per turn; acting ends its turn. Press End Turn when you are done.'),
    h('h4', 'Fighting'), h('p', 'An attack is never answered on the spot: the enemy hits back on its own turn, so strike first and strike together. Forest gives 25% cover, high ground adds 15% damage and a tile of range for shooters. The numbers shown before you confirm are what the attack will do.'),
    h('h4', 'Heroes'), h('p', 'Heroes have two skills with cooldowns and a passive. They earn experience in every battle, gain a skill point each level, and wear a weapon, armour and a trinket from chests.'),
    offers('skirmish') ? [h('h4', manyModes ? 'Skirmish' : 'Winning a battle'), h('p', 'Four heroes a side. Defeat the whole enemy squad to win. The two chests on the middle line heal whoever grabs them and make them hit harder for two turns, and give you a chest after the battle. If the 25 rounds run out, the side with more points wins: 100 for every unit at full health, less as it is hurt.')] : null,
    offers('conquest') ? [
      h('h4', 'Conquest'), h('p', 'Capture villages (move on, then Capture) for 7 gold a turn. Tap your stronghold or a village to train troops. Fallen heroes return after 4 turns. Destroy the enemy stronghold to win; a stronghold with enemies at its walls cannot train. The side that moves second starts with 10 extra gold. If the rounds run out, the side with more points wins: the health left in your stronghold plus a tenth of all the gold you earned.'),
      h('h4', 'Monsters'), h('p', 'The skeletons and the golem guard chests. At the end of every round each one strikes the nearest unit within 3 tiles, harder when it stands next to it.'),
    ] : null,
    h('h4', 'Playing a friend'), h('p', 'Open "Friend" on the hosted game, create a room and send the link. Your heroes fight with their real levels and gear.'),
  ];
  if (inBattle) { const m = modal([h('h3', 'How to play'), h('div.help', body), btn('btn.wide', 'Got it', () => m.close())]); return; }
  page(app, 'How to play', h('div.help', body), { back: () => app.go('settings') });
}

// ---------------------------------------------------------------------------------------------
// playing with a friend
// ---------------------------------------------------------------------------------------------
export function friend(app) {
  const body = h('div.friend');
  page(app, 'Play a friend', body, { back: () => { app.leaveRoom(); app.go('home'); } });
  const room = app.room;
  const blocked = app.onlineBlocked();
  if (blocked) {
    put(body, h('div.modeart', { style: bg('mode-friend') }), h('p', 'Online matches run on the hosted version of the game, because this viewer does not allow connections between players.'),
      h('p.dim', 'Open the hosted game, create a room there and send the link to your friend. Your progress can be moved with a save code (Settings).'),
      h('a.btn.primary.wide', { href: HOSTED_URL, target: '_blank', rel: 'noopener' }, 'Open the hosted game'),
      h('p.dim.center', HOSTED_URL));
    return;
  }
  if (!room) {
    const input = h('input', { type: 'text', id: 'room-code', maxLength: 8, placeholder: 'Room code', autocapitalize: 'characters', autocomplete: 'off' });
    put(body, h('div.modeart', { style: bg('mode-friend') }),
      h('p', 'Play 1 v 1 live against a friend. One of you creates a room and sends the link; the other opens it.'),
      btn('btn.primary.wide.tall', 'Create a room', () => app.hostRoom()),
      h('div.lbl', 'Or join with a code'),
      h('div.row', input, btn('btn', 'Join', () => { const c = input.value.trim().toUpperCase(); if (c.length < 4) { toast('Type the room code'); return; } app.joinRoom(c); })));
    return;
  }
  const link = app.roomLink();
  const st = room.state;                                    // {status, peer, mode, ready}
  const me = app.profile;
  const peer = st.peer;
  put(body,
    h('div.roomcode', h('small', 'Room'), h('b', room.code), h('span', st.status === 'open' ? (peer ? 'Connected' : 'Waiting for your friend…') : st.status === 'error' ? 'Could not connect' : 'Connecting…')),
    room.host && !peer ? [
      h('p.dim', 'Send this link to your friend:'), h('p.link', link),
      h('div.row', btn('btn.primary', 'Share link', async () => { try { if (navigator.share) await navigator.share({ title: 'Hexmarch', text: 'Play Hexmarch with me!', url: link }); else throw new Error('no share'); } catch { try { await navigator.clipboard.writeText(link); toast('Link copied'); } catch { toast('Copy the link above'); } } }),
        btn('btn', 'Copy', async () => { try { await navigator.clipboard.writeText(link); toast('Link copied'); } catch { toast('Copy the link above'); } })),
    ] : null,
    st.error ? h('p.err', st.error) : null,
    peer ? [
      h('div.versus', h('div', h('b', me.name), h('small', room.host ? 'Blue · host' : 'Red')), h('em', 'VS'), h('div', h('b', peer.name), h('small', room.host ? 'Red' : 'Blue · host'))),
      manyModes ? [h('div.lbl', 'Mode'),
        h('div.modes', MODES.map((mode) => h(`button.modecard${st.mode === mode ? '.on' : ''}`, { type: 'button', style: bg(`mode-${mode}`), onclick: () => { if (!room.host) { toast('The host chooses the mode'); return; } sfx('ui_tap'); app.setRoomMode(mode); } }, h('b', modeName(mode)), h('small', mode === 'conquest' ? '15-25 min' : 'about 10 min'))))]
        : h('p.dim', MODE_INFO[st.mode]?.blurb),
      h('div.lbl', 'Your squad'),
      h('div.faces', me.squad[st.mode].map((t) => h('div.fwrap', face(t, '.sm'), h('small', `Lv ${me.heroes[t].level}`))), btn('btn.small.ghost', 'Change', () => squadPicker(app, st.mode, () => { app.sendLoadout(); app.go('friend'); }))),
      st.mode === 'conquest' ? bannerRow(app) : null,
      h('div.lbl', `${peer.name}'s squad`),
      h('div.faces', (peer.loadout?.[st.mode] || []).map((s) => h('div.fwrap', face(s.type, '.sm'), h('small', `Lv ${s.level}`)))),
      room.host ? btn('btn.primary.wide.tall', 'Start match', () => app.startOnline()) : h('p.dim.center', 'Waiting for the host to start…'),
    ] : null,
    btn('btn.ghost.wide', 'Leave room', () => { app.leaveRoom(); app.go('friend'); }, { sound: 'ui_back' }),
  );
  void partyLevel; void ITEM_BASES;
}
