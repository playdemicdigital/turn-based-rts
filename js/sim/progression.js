// Everything that lasts between matches: hero levels, skill ranks, gear, chests, warband
// upgrades, the campaign stages and what a match pays out. Pure functions over a plain-JSON
// `profile`, so they run in the page and under Node alike. js/save.js stores the profile.
import { UNITS, HERO_IDS } from './data.js';
import { makeRng } from './rng.js';
import { MAX_LEVEL } from './game.js';
import { MODES } from '../config.js';

export const START_HEROES = ['knight', 'ranger', 'mage', 'cleric'];
export const SLOTS = ['weapon', 'armor', 'trinket'];
export const RARITY = [
  { id: 'common', name: 'Common', color: '#aeb8c6', mult: 1, extra: 0 },
  { id: 'uncommon', name: 'Uncommon', color: '#58d68d', mult: 1.2, extra: 1 },
  { id: 'rare', name: 'Rare', color: '#5aa9ff', mult: 1.45, extra: 1 },
  { id: 'epic', name: 'Epic', color: '#c07bff', mult: 1.75, extra: 2 },
  { id: 'legendary', name: 'Legendary', color: '#ffb938', mult: 2.1, extra: 2 },
];
// f: how the base splits its budget. atk/def/hp are multipliers of the slot's budget;
// crit/lifesteal are flat fractions scaled by rarity.
export const ITEM_BASES = {
  sword: { slot: 'weapon', name: 'Sword', f: { atk: 1 } },
  axe: { slot: 'weapon', name: 'War Axe', f: { atk: 1.12 } },
  bow: { slot: 'weapon', name: 'Longbow', f: { atk: 0.92, crit: 0.03 } },
  staff: { slot: 'weapon', name: 'Staff', f: { atk: 0.95, hp: 0.35 } },
  hammer: { slot: 'weapon', name: 'Warhammer', f: { atk: 1.02, def: 0.25 } },
  dagger: { slot: 'weapon', name: 'Dagger', f: { atk: 0.8, crit: 0.06 } },
  plate: { slot: 'armor', name: 'Plate Cuirass', f: { def: 1.25, hp: 0.75 } },
  mail: { slot: 'armor', name: 'Chain Mail', f: { def: 1, hp: 1 } },
  leather: { slot: 'armor', name: 'Leather Jerkin', f: { def: 0.7, hp: 1.1, crit: 0.02 } },
  robe: { slot: 'armor', name: 'Runed Robe', f: { def: 0.5, hp: 1.3, atk: 0.2 } },
  ring: { slot: 'trinket', name: 'Ring', f: { crit: 0.05, atk: 0.2 } },
  amulet: { slot: 'trinket', name: 'Amulet', f: { hp: 1.2 } },
  charm: { slot: 'trinket', name: 'Rune Charm', f: { def: 0.6, atk: 0.3 } },
  boots: { slot: 'trinket', name: 'Boots', f: { hp: 0.5, def: 0.3 }, swift: true },
  tome: { slot: 'trinket', name: 'Tome', f: { atk: 0.55 } },
  horn: { slot: 'trinket', name: 'War Horn', f: { lifesteal: 0.05, hp: 0.4 } },
};
const PREFIX = [['Worn', 'Plain', 'Soldier\'s', 'Sturdy'], ['Fine', 'Keen', 'Tempered', 'Warden\'s'], ['Gleaming', 'Runed', 'Captain\'s', 'Stormforged'], ['Heroic', 'Dragonbone', 'Sunblessed', 'Nightfall'], ['Mythic', 'Kingslayer', 'Dawnbringer', 'Worldbreaker']];
const SUFFIX = { atk: 'of Might', def: 'of the Wall', hp: 'of Vigor', crit: 'of the Hawk', lifesteal: 'of the Leech' };

export const CHESTS = {
  wood: { name: 'Wooden Chest', items: 1, weights: [70, 25, 5, 0, 0], gold: [20, 40], gems: 0, price: { gold: 120 } },
  iron: { name: 'Iron Chest', items: 2, weights: [30, 42, 22, 6, 0], gold: [60, 100], gems: 0, price: { gold: 360 } },
  gold: { name: 'Golden Chest', items: 3, weights: [0, 28, 45, 22, 5], gold: [150, 250], gems: 2, price: { gems: 30 } },
};
export const UPGRADES = {
  infantry: { name: 'Drill Yard', desc: 'Footmen and Grunts: +6% health and attack per rank.' },
  ranged: { name: 'Fletchers', desc: 'Bowmen and Goblin Archers: +6% health and attack per rank.' },
  cavalry: { name: 'Stables', desc: 'Lancers and Wolf Riders: +6% health and attack per rank.' },
  heavy: { name: 'Siege Works', desc: 'Champions and Trolls: +6% health and attack per rank.' },
  treasury: { name: 'Treasury', desc: 'Start Conquest matches with +5 gold per rank.' },
  masonry: { name: 'Masonry', desc: 'Your stronghold has +8% health per rank.' },
};
export const upgradeCost = (rank) => 150 * (rank + 1);

// ---------------------------------------------------------------------------------------------
// profile
// ---------------------------------------------------------------------------------------------
export function newProfile(name = 'Commander') {
  const heroes = {};
  for (const id of HERO_IDS) heroes[id] = { level: 1, xp: 0, ranks: [1, 1, 1], gear: { weapon: null, armor: null, trinket: null }, unlocked: START_HEROES.includes(id) };
  return {
    v: 1, name, gold: 150, gems: 5, heroes, items: [], seq: 1,
    chests: { wood: 1, iron: 0, gold: 0 },
    upgrades: { infantry: 0, ranged: 0, cavalry: 0, heavy: 0, treasury: 0, masonry: 0 },
    stages: {}, squad: { skirmish: START_HEROES.slice(), conquest: ['knight', 'ranger'] }, banner: 'kingdom',
    stats: { wins: 0, losses: 0, pvpWins: 0, pvpLosses: 0, matches: 0 },
    settings: { sfx: 0.8, music: 0.5, quickMove: false, fast: true, shadows: true },
    seen: {},
  };
}

/** Bring an older or damaged save up to date without losing what is in it. */
export function repairProfile(p) {
  const fresh = newProfile();
  if (!p || typeof p !== 'object') return fresh;
  const out = { ...fresh, ...p };
  out.heroes = { ...fresh.heroes };
  for (const id of HERO_IDS) {
    const h = p.heroes?.[id];
    if (!h) continue;
    out.heroes[id] = {
      level: Math.max(1, Math.min(MAX_LEVEL, h.level | 0 || 1)), xp: Math.max(0, h.xp | 0),
      ranks: [0, 1, 2].map((i) => Math.max(1, Math.min(3, h.ranks?.[i] | 0 || 1))),
      gear: { weapon: h.gear?.weapon ?? null, armor: h.gear?.armor ?? null, trinket: h.gear?.trinket ?? null },
      unlocked: !!h.unlocked || START_HEROES.includes(id),
    };
  }
  out.items = Array.isArray(p.items) ? p.items.filter((i) => i && ITEM_BASES[i.base]) : [];
  out.chests = { ...fresh.chests, ...(p.chests || {}) };
  out.upgrades = { ...fresh.upgrades, ...(p.upgrades || {}) };
  out.stages = { ...(p.stages || {}) };
  out.stats = { ...fresh.stats, ...(p.stats || {}) };
  out.settings = { ...fresh.settings, ...(p.settings || {}) };
  out.seen = { ...(p.seen || {}) };
  const owned = (id) => out.heroes[id]?.unlocked;
  const fix = (list, n, fallback) => { const l = (Array.isArray(list) ? list : []).filter((id, i, a) => owned(id) && a.indexOf(id) === i).slice(0, n); for (const id of fallback) if (l.length < n && !l.includes(id) && owned(id)) l.push(id); return l; };
  out.squad = { skirmish: fix(p.squad?.skirmish, 4, START_HEROES), conquest: fix(p.squad?.conquest, 2, START_HEROES) };
  out.banner = p.banner === 'horde' ? 'horde' : 'kingdom';
  out.gold = Math.max(0, Math.floor(+p.gold || 0)); out.gems = Math.max(0, Math.floor(+p.gems || 0));
  out.seq = Math.max(1, p.seq | 0, ...out.items.map((i) => (i.id | 0) + 1));
  for (const h of Object.values(out.heroes)) for (const s of SLOTS) if (h.gear[s] !== null && !out.items.some((i) => i.id === h.gear[s])) h.gear[s] = null;
  return out;
}

// ---------------------------------------------------------------------------------------------
// heroes
// ---------------------------------------------------------------------------------------------
export const xpToNext = (level) => (level >= MAX_LEVEL ? Infinity : 40 + 30 * level + 6 * level * level);
export const rankCost = (rank) => rank + 1;                         // points to go from rank to rank + 1
export function pointsSpent(hero) { return hero.ranks.reduce((s, r) => s + (r >= 2 ? 2 : 0) + (r >= 3 ? 3 : 0), 0); }
export function pointsFree(hero) { return hero.level - 1 - pointsSpent(hero); }

/** Give a hero experience; returns how many levels it gained. */
export function grantXp(hero, amount) {
  let gained = 0;
  hero.xp += Math.max(0, Math.round(amount));
  while (hero.level < MAX_LEVEL && hero.xp >= xpToNext(hero.level)) { hero.xp -= xpToNext(hero.level); hero.level++; gained++; }
  if (hero.level >= MAX_LEVEL) hero.xp = 0;
  return gained;
}

export function itemStats(item) {
  const k = 1 + 0.08 * (item.up || 0);
  const out = {};
  for (const [stat, v] of Object.entries(item.stats)) out[stat] = stat === 'crit' || stat === 'lifesteal' ? Math.round(v * k * 1000) / 1000 : stat === 'mov' ? v : Math.round(v * k);
  return out;
}

/** The sum of what a hero's three items give. */
export function gearTotals(profile, heroId) {
  const out = { atk: 0, def: 0, hp: 0, crit: 0, mov: 0, lifesteal: 0 };
  const hero = profile.heroes[heroId];
  for (const slot of SLOTS) {
    const item = profile.items.find((i) => i.id === hero.gear[slot]);
    if (!item) continue;
    for (const [stat, v] of Object.entries(itemStats(item))) out[stat] = (out[stat] || 0) + v;
  }
  out.crit = Math.round(out.crit * 1000) / 1000; out.lifesteal = Math.round(out.lifesteal * 1000) / 1000;
  return out;
}

/** What the rules engine needs to put this hero on the board. */
export function heroSpec(profile, heroId) {
  const h = profile.heroes[heroId];
  return { type: heroId, level: h.level, ranks: h.ranks.slice(), gear: gearTotals(profile, heroId) };
}

/** A computer-controlled hero of a level, with gear to match (quality 0.6 weak … 1.3 strong). */
export function botHero(type, level, quality = 1) {
  const L = Math.max(1, Math.min(MAX_LEVEL, level));
  const rank = 1 + (L >= 6 ? 1 : 0) + (L >= 12 ? 1 : 0);
  const q = quality * (0.75 + 0.02 * L);
  return { type, level: L, ranks: [rank, rank, rank], gear: { atk: Math.round((2 + 0.5 * L) * q), def: Math.round((1 + 0.38 * L) * q), hp: Math.round((4 + 1.4 * L) * q * 1.4), crit: L >= 8 ? 0.04 : 0, mov: 0, lifesteal: 0 } };
}

// ---------------------------------------------------------------------------------------------
// items and chests
// ---------------------------------------------------------------------------------------------
const budget = (ilvl) => ({ atk: 2 + 0.5 * ilvl, def: 1 + 0.38 * ilvl, hp: 4 + 1.4 * ilvl });

export function rollItem(rng, ilvl, rarity, baseId) {
  const base = baseId || rng.pick(Object.keys(ITEM_BASES));
  const def = ITEM_BASES[base], R = RARITY[rarity], b = budget(ilvl);
  const stats = {};
  const add = (stat, v) => { stats[stat] = (stats[stat] || 0) + v; };
  for (const [stat, f] of Object.entries(def.f)) {
    if (stat === 'crit' || stat === 'lifesteal') add(stat, f * (0.7 + 0.3 * R.mult) * (1 + ilvl * 0.02));
    else add(stat, b[stat] * f * R.mult * (def.slot === 'trinket' ? 0.8 : 1));
  }
  let suffix = '';
  for (let i = 0; i < R.extra; i++) {
    const stat = rng.pick(['atk', 'def', 'hp', 'crit', 'lifesteal']);
    if (stat === 'crit') add('crit', 0.02 + 0.01 * rarity);
    else if (stat === 'lifesteal') add('lifesteal', 0.02 + 0.008 * rarity);
    else add(stat, b[stat] * 0.3 * R.mult);
    if (!suffix) suffix = SUFFIX[stat];
  }
  if (def.swift && rarity >= 3) stats.mov = 1;
  for (const k of Object.keys(stats)) stats[k] = k === 'crit' || k === 'lifesteal' ? Math.round(stats[k] * 1000) / 1000 : k === 'mov' ? 1 : Math.max(1, Math.round(stats[k]));
  const name = `${rng.pick(PREFIX[rarity])} ${def.name}${suffix && rarity >= 2 ? ` ${suffix}` : ''}`;
  return { id: 0, base, slot: def.slot, name, rarity, ilvl, up: 0, stats };
}

export function itemPower(item) {
  const s = itemStats(item);
  return Math.round((s.atk || 0) * 3 + (s.def || 0) * 2.6 + (s.hp || 0) * 0.7 + (s.crit || 0) * 220 + (s.lifesteal || 0) * 200 + (s.mov || 0) * 30);
}
export const sellValue = (item) => Math.round(8 * (item.rarity + 1) * (item.rarity + 1) * (1 + item.ilvl / 5) * (1 + 0.3 * (item.up || 0)));
export const upgradeItemCost = (item) => ((item.up || 0) >= 5 ? Infinity : Math.round(35 * ((item.up || 0) + 1) * (item.rarity + 1) * (1 + item.ilvl / 8)));

export function partyLevel(profile) {
  return Math.max(...HERO_IDS.filter((id) => profile.heroes[id].unlocked).map((id) => profile.heroes[id].level));
}

/** Open one chest: changes the profile and returns {gold, gems, items}. */
export function openChest(profile, kind, seed) {
  const def = CHESTS[kind];
  if (!def || !(profile.chests[kind] > 0)) return null;
  profile.chests[kind]--;
  const rng = makeRng(seed >>> 0);
  const total = def.weights.reduce((s, w) => s + w, 0);
  const lvl = partyLevel(profile);
  const out = { kind, gold: def.gold[0] + rng.int(def.gold[1] - def.gold[0] + 1), gems: def.gems ? 1 + rng.int(def.gems) : 0, items: [] };
  for (let i = 0; i < def.items; i++) {
    let roll = rng.int(total), rarity = 0;
    while (roll >= def.weights[rarity]) { roll -= def.weights[rarity]; rarity++; }
    const item = rollItem(rng, Math.max(1, Math.min(MAX_LEVEL, lvl + rng.int(3) - 1)), rarity);
    item.id = profile.seq++;
    profile.items.push(item);
    out.items.push(item);
  }
  profile.gold += out.gold; profile.gems += out.gems;
  return out;
}

// ---------------------------------------------------------------------------------------------
// campaign
// ---------------------------------------------------------------------------------------------
// squad entries are hero ids or troop/monster types; `lvl` is the enemy level.
// There is one campaign of sixteen stages for each match type, with the same ids, names and hero
// unlocks: the ids are what a save stores its stars under, so they stay the same whatever a stage
// turns into. A stage's level is about the level the player's heroes have reached by then when
// every stage before it was won once (node tools/tests/bots.mjs 40 stages shows how a stand-in
// player fares).

// Skirmish: the player's four heroes against a squad of up to six.
export const STAGES_SKIRMISH = [
  { id: 's1', name: 'Goblin Raid', mode: 'skirmish', lvl: 1, bot: 'easy', banner: 'horde', troopPower: 1.3, squad: ['grunt', 'grunt', 'gobarcher', 'gobarcher'], text: 'Raiders have crossed the Valemark border. Drive them off.', seed: 11 },
  { id: 's2', name: 'First Banner', mode: 'skirmish', lvl: 1, bot: 'easy', banner: 'horde', troopPower: 1.6, squad: ['grunt', 'grunt', 'gobarcher', 'gobarcher', 'wolfrider'], text: 'A bigger warband has planted its banner on the border road. Tear it down.', seed: 23 },
  { id: 's3', name: 'The Exile', mode: 'skirmish', lvl: 2, bot: 'easy', banner: 'horde', troopPower: 1.9, boss: 'berserker', squad: ['berserker', 'grunt', 'grunt', 'gobarcher'], text: 'An orc champion blocks the pass. Beat him and he may respect you enough to join.', seed: 31, unlock: 'berserker' },
  { id: 's4', name: 'River Crossing', mode: 'skirmish', lvl: 3, bot: 'normal', banner: 'horde', troopPower: 2.0, squad: ['shaman', 'grunt', 'grunt', 'gobarcher', 'gobarcher'], text: 'A horde warband holds the only ford for miles.', seed: 47 },
  { id: 's5', name: 'Bone Field', mode: 'skirmish', lvl: 4, bot: 'normal', banner: 'horde', troopPower: 2.2, squad: ['skeleton', 'skeleton', 'skeleton', 'skeleton', 'golem'], text: 'An old battlefield that refuses to stay buried.', seed: 53 },
  { id: 's6', name: 'Shadows', mode: 'skirmish', lvl: 4, bot: 'normal', banner: 'kingdom', troopPower: 2.1, boss: 'rogue', squad: ['rogue', 'bowman', 'bowman', 'footman', 'footman'], text: 'Someone has been thinning the patrols. Catch her if you can.', seed: 61, unlock: 'rogue' },
  { id: 's7', name: 'Ashfang Outpost', mode: 'skirmish', lvl: 5, bot: 'normal', banner: 'horde', troopPower: 1.75, squad: ['berserker', 'shaman', 'grunt', 'gobarcher', 'gobarcher'], text: 'The garrison of an outpost on the road into the Ashfang hills comes out to meet you.', seed: 79 },
  { id: 's8', name: 'Troll Bridge', mode: 'skirmish', lvl: 5, bot: 'normal', banner: 'horde', troopPower: 1.65, squad: ['troll', 'troll', 'gobarcher', 'gobarcher', 'grunt'], text: 'The toll is two gold or one arm. They are not fussy which.', seed: 83 },
  { id: 's9', name: 'The Hexer', mode: 'skirmish', lvl: 6, bot: 'normal', banner: 'horde', troopPower: 1.75, boss: 'shaman', squad: ['shaman', 'berserker', 'wolfrider', 'wolfrider', 'gobarcher'], text: 'A goblin shaman is selling curses to both sides. Make him pick one.', seed: 97, unlock: 'shaman' },
  { id: 's10', name: 'Siege Lines', mode: 'skirmish', lvl: 6, bot: 'normal', banner: 'kingdom', troopPower: 2.0, squad: ['engineer', 'knight', 'footman', 'bowman', 'bowman'], text: 'A rebel lord has dug in behind powder kegs and a wall of shields.', seed: 101 },
  { id: 's11', name: 'Mirror Company', mode: 'skirmish', lvl: 7, bot: 'hard', banner: 'kingdom', gear: 0.55, squad: ['knight', 'ranger', 'mage', 'cleric'], text: 'A rival free company wants your contracts. All of them.', seed: 113 },
  { id: 's12', name: 'Powder and Steel', mode: 'skirmish', lvl: 7, bot: 'hard', banner: 'kingdom', troopPower: 1.6, boss: 'engineer', squad: ['engineer', 'knight', 'champion', 'champion', 'bowman'], text: 'The rebel lord\'s dwarf engineer is open to a better offer, after a fair fight.', seed: 127, unlock: 'engineer' },
  { id: 's13', name: 'The Long March', mode: 'skirmish', lvl: 7, bot: 'hard', banner: 'horde', troopPower: 1.8, squad: ['rogue', 'berserker', 'shaman', 'wolfrider', 'wolfrider'], text: 'Deep in Ashfang country, a hunting party has picked up your trail.', seed: 131 },
  { id: 's14', name: 'Warlord\'s Guard', mode: 'skirmish', lvl: 8, bot: 'hard', banner: 'horde', squad: ['berserker', 'shaman', 'rogue', 'engineer'], text: 'The warlord\'s chosen four stand between you and the gates.', seed: 149 },
  { id: 's15', name: 'Ashfang Gates', mode: 'skirmish', lvl: 8, bot: 'hard', banner: 'horde', troopPower: 1.5, squad: ['shaman', 'berserker', 'rogue', 'troll', 'troll'], text: 'The last defenders of the horde\'s fortress. Break them.', seed: 157 },
  { id: 's16', name: 'The Warchief', mode: 'skirmish', lvl: 9, bot: 'hard', banner: 'horde', troopPower: 1.3, gear: 0.65, boss: 'berserker', squad: ['berserker', 'shaman', 'rogue', 'engineer', 'troll'], text: 'He has been waiting for someone worth the trouble.', seed: 163 },
];

// Conquest: villages, gold, troops and strongholds. Not in play while 'conquest' is left out of
// MODES in js/config.js; kept for when the mode comes back.
export const STAGES_CONQUEST = [
  { id: 's1', name: 'Goblin Raid', mode: 'conquest', lvl: 1, bot: 'easy', banner: 'horde', troopBonus: 0, squad: ['grunt', 'gobarcher'], text: 'Raiders have built a war camp across the river. Take the villages, train a few troops and burn it down.', seed: 11 },
  { id: 's2', name: 'First Banner', mode: 'conquest', lvl: 1, bot: 'easy', banner: 'horde', squad: ['berserker'], text: 'This camp has a champion of its own. Hold more villages than he does and the gold will do the rest.', seed: 23 },
  { id: 's3', name: 'The Exile', mode: 'conquest', lvl: 2, bot: 'easy', banner: 'horde', boss: 'berserker', squad: ['berserker'], text: 'An orc champion holds the pass. Break his camp and he may respect you enough to join.', seed: 31, unlock: 'berserker' },
  { id: 's4', name: 'River Crossing', mode: 'conquest', lvl: 3, bot: 'easy', banner: 'horde', squad: ['shaman', 'berserker'], text: 'Three bridges, one river, and a horde on the far bank.', seed: 47 },
  { id: 's5', name: 'Bone Field', mode: 'conquest', lvl: 4, bot: 'normal', banner: 'horde', squad: ['shaman', 'troll'], text: 'An old battlefield that refuses to stay buried, and a horde that likes it that way.', seed: 53 },
  { id: 's6', name: 'Shadows', mode: 'conquest', lvl: 4, bot: 'normal', banner: 'kingdom', boss: 'rogue', squad: ['rogue', 'bowman'], text: 'Someone has been thinning the patrols from a hidden keep. Catch her if you can.', seed: 61, unlock: 'rogue' },
  { id: 's7', name: 'Ashfang Outpost', mode: 'conquest', lvl: 5, bot: 'normal', banner: 'horde', squad: ['berserker', 'shaman'], text: 'A fortified outpost guards the road into the Ashfang hills.', seed: 71 },
  { id: 's8', name: 'Troll Bridge', mode: 'conquest', lvl: 5, bot: 'normal', banner: 'horde', squad: ['troll', 'troll', 'gobarcher'], text: 'The toll is two gold or one arm. They are not fussy which.', seed: 83 },
  { id: 's9', name: 'The Hexer', mode: 'conquest', lvl: 6, bot: 'normal', banner: 'horde', boss: 'shaman', squad: ['shaman', 'wolfrider'], text: 'A goblin shaman is selling curses to both sides. Make him pick one.', seed: 97, unlock: 'shaman' },
  { id: 's10', name: 'Siege Lines', mode: 'conquest', lvl: 6, bot: 'normal', banner: 'kingdom', squad: ['engineer', 'knight'], text: 'A rebel lord has dug in behind stone walls and powder kegs.', seed: 101 },
  { id: 's11', name: 'Mirror Company', mode: 'conquest', lvl: 7, bot: 'hard', banner: 'kingdom', squad: ['knight', 'ranger', 'bowman'], text: 'A rival free company wants your contracts. All of them.', seed: 113 },
  { id: 's12', name: 'Powder and Steel', mode: 'conquest', lvl: 7, bot: 'hard', banner: 'kingdom', boss: 'engineer', squad: ['engineer', 'champion'], text: 'The rebel lord\'s dwarf engineer is open to a better offer, after a fair fight.', seed: 127, unlock: 'engineer' },
  { id: 's13', name: 'The Long March', mode: 'conquest', lvl: 7, bot: 'hard', banner: 'horde', squad: ['rogue', 'berserker'], text: 'Deep in Ashfang country, far from any friendly wall.', seed: 131 },
  { id: 's14', name: 'Warlord\'s Guard', mode: 'conquest', lvl: 8, bot: 'hard', banner: 'horde', squad: ['berserker', 'rogue'], text: 'The warlord\'s chosen stand between you and the gates.', seed: 149 },
  { id: 's15', name: 'Ashfang Gates', mode: 'conquest', lvl: 8, bot: 'hard', banner: 'horde', squad: ['shaman', 'engineer', 'gobarcher'], text: 'The last fortress of the horde. Break it.', seed: 157 },
  { id: 's16', name: 'The Warchief', mode: 'conquest', lvl: 9, bot: 'hard', banner: 'horde', boss: 'berserker', squad: ['berserker', 'shaman'], text: 'He has been waiting for someone worth the trouble.', seed: 163 },
];

/** The campaign in play: the one for the first match type the menus offer. */
export const STAGES = MODES[0] === 'conquest' ? STAGES_CONQUEST : STAGES_SKIRMISH;

export function stageUnlocked(profile, index) { return index === 0 || !!profile.stages[STAGES[index - 1].id]; }

/** The opponent of a campaign stage, as a createGame player. */
export function stagePlayer(stage) {
  const conquest = stage.mode === 'conquest';
  // how good the enemy heroes' gear is, by difficulty
  const quality = stage.gear ?? (conquest ? { easy: 0.5, normal: 0.6, hard: 0.7 }[stage.bot] : { easy: 0.5, normal: 0.65, hard: 0.75 }[stage.bot]);
  const bonus = stage.troopBonus ?? 0;                              // troop levels above the stage's
  // Plain troops are no match for heroes of the same level, so a Skirmish stage can make its
  // troops tougher (troopPower multiplies their health, attack and, by half, defence)
  const power = stage.troopPower ?? 1;
  const boss = (type) => stage.boss === type;
  // a boss is a level above the stage and better equipped
  const lift = stage.bot === 'easy' ? 0 : 1, edge = conquest ? 1.1 : 1.15;
  const heroes = stage.squad.map((type) => (UNITS[type].hero
    ? botHero(type, stage.lvl + (boss(type) ? lift : 0), quality * (boss(type) ? edge : 1))
    : { type, level: Math.min(MAX_LEVEL, stage.lvl + bonus), power }));
  // warband upgrades: none for a campaign enemy, so the player's own progress is a real edge
  const rank = 0;
  return { name: stage.banner === 'horde' ? 'Ashfang Horde' : 'Rebel Company', banner: stage.banner, bot: stage.bot, heroes, upgrades: { infantry: rank, ranged: rank, cavalry: rank, heavy: rank, treasury: rank, masonry: rank } };
}

/** A computer opponent for a free match, built to match the player's own squad. */
export function customOpponent(profile, mode, level, seed, banner) {
  const rng = makeRng(seed >>> 0);
  const mine = profile.squad[mode].map((id) => profile.heroes[id].level);
  const avg = Math.max(1, Math.round(mine.reduce((s, l) => s + l, 0) / Math.max(1, mine.length)));
  const quality = level === 'easy' ? 0.6 : level === 'hard' ? 1.2 : 0.95;
  const lvl = Math.max(1, Math.min(MAX_LEVEL, avg + (level === 'hard' ? 1 : level === 'easy' ? -1 : 0)));
  const heroes = rng.shuffle([...HERO_IDS]).slice(0, mode === 'conquest' ? 2 : 4).map((type) => botHero(type, lvl, quality));
  const rank = level === 'easy' ? 0 : Math.min(5, Math.floor(lvl / 4));
  return { name: banner === 'kingdom' ? 'Rival Company' : 'Ashfang Horde', banner, bot: level, heroes, upgrades: { infantry: rank, ranged: rank, cavalry: rank, heavy: rank, treasury: rank, masonry: rank } };
}

/** Stars for a won stage: 1 for the win, +1 for losing no hero, +1 for speed. */
export function stageStars(state, me) {
  const lost = state.players[me].stats.heroDeaths || 0;
  const fast = state.round <= (state.mode === 'conquest' ? 18 : 10);
  return 1 + (lost === 0 ? 1 : 0) + (fast ? 1 : 0);
}

// ---------------------------------------------------------------------------------------------
// what a match pays
// ---------------------------------------------------------------------------------------------
/**
 * Work out the rewards of a finished match for player `me`, and add them to the profile.
 * @param info {kind: 'stage'|'custom'|'pvp', stageIndex?, seed}
 * @returns a summary for the results screen
 */
export function applyMatchResult(profile, state, me, info) {
  const won = state.winner === me, draw = state.winner === -1;
  const foe = state.players[me === 0 ? 1 : 0];
  const lvl = info.kind === 'stage' ? STAGES[info.stageIndex].lvl : foe.level;
  const rng = makeRng((info.seed >>> 0) ^ 0x7f4a7c15);
  const out = { won, draw, gold: 0, gems: 0, chests: [], heroes: [], stars: 0, firstClear: false, unlocked: null, goldBefore: profile.gold, gemsBefore: profile.gems };
  out.gold = won ? 60 + 12 * lvl : draw ? 35 + 6 * lvl : 20 + 4 * lvl;
  // hero experience: everyone in the squad shares it, with a bonus for what each did
  const pl = state.players[me];
  const total = Math.max(1, pl.stats.dmg + pl.stats.heal);
  const base = won ? 70 + 12 * lvl : draw ? 45 + 8 * lvl : 30 + 5 * lvl;
  const done = (slot) => { const u = state.units.find((x) => x.owner === me && x.slot === slot) || state.fallen.find((x) => x.owner === me && x.slot === slot); return u ? (u.dmg + u.heal) / total : 0; };
  pl.heroes.forEach((spec, slot) => {
    const hero = profile.heroes[spec.type];
    if (!hero) return;
    const xp = Math.round(base * (1 + 0.4 * Math.min(1, done(slot) * pl.heroes.length * 0.5)));
    const before = hero.level, xpBefore = hero.xp;
    const gained = grantXp(hero, xp);
    // xpBefore and xpAfter are the experience inside the level (what the bar shows) before and after
    out.heroes.push({ id: spec.type, xp, from: before, to: hero.level, gained, xpBefore, xpAfter: hero.xp });
  });
  // chests: the ones picked up on the map, plus a victory chest
  for (const tier of pl.stats.loot) out.chests.push(tier >= 2 ? 'iron' : 'wood');
  if (won) { const r = rng.int(100); out.chests.push(r < 6 ? 'gold' : r < 36 ? 'iron' : 'wood'); }
  if (info.kind === 'stage' && won) {
    const stage = STAGES[info.stageIndex];
    out.stars = stageStars(state, me);
    const had = profile.stages[stage.id] || 0;
    out.firstClear = had === 0;
    if (out.firstClear) {
      out.gold += 80 + 20 * stage.lvl; out.gems += 3; out.chests.push((info.stageIndex + 1) % 4 === 0 ? 'gold' : 'iron');
      if (stage.unlock && !profile.heroes[stage.unlock].unlocked) {
        profile.heroes[stage.unlock].unlocked = true; out.unlocked = stage.unlock;
        const h = profile.heroes[stage.unlock];
        h.level = Math.max(h.level, Math.max(1, stage.lvl - 1));         // joins at a useful level
      }
    }
    if (out.stars > had) { out.gems += out.stars - had; profile.stages[stage.id] = out.stars; }
  }
  if (info.kind === 'pvp') { if (won) profile.stats.pvpWins++; else if (!draw) profile.stats.pvpLosses++; }
  if (won) profile.stats.wins++; else if (!draw) profile.stats.losses++;
  profile.stats.matches++;
  profile.gold += out.gold; profile.gems += out.gems;
  for (const c of out.chests) profile.chests[c] = (profile.chests[c] || 0) + 1;
  return out;
}
