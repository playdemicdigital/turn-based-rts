// Every number and name the rules use: terrain, heroes, troops, monsters, skills, statuses.
// Pure data, shared by the rules engine, the bot, the menus and the 3D view.

export const T = { GRASS: 0, FOREST: 1, ROCK: 2, WATER: 3, BRIDGE: 4 };

export const RULES = {
  defK: 40,                 // damage = attack * 40 / (40 + defence)
  variance: 0.08,           // every hit rolls +-8%
  baseCrit: 0.05,
  critMult: 1.5,
  counter: false,           // counter-attacks are switched off: nobody strikes back during the
                            // attacker's turn. Set true to bring them back (all the code is kept).
  counterMult: 0.6,         // when counter is on: a surviving defender strikes back at 60%
  monsterReach: 3,          // at the end of a round a monster strikes one enemy within 3 tiles…
  monsterFarMult: 0.75,     // …at 75% damage when that enemy is not next to it
  pointBlankMult: 0.7,      // ranged units hitting an adjacent target
  forestCover: 0.75,        // damage taken while standing in forest
  villageCover: 0.85,
  highGroundMult: 1.15,     // attacking a target on lower ground
  rangedVsStructure: 0.6,
  magicVsStructure: 0.8,
  troopLevelScale: 0.09,    // troops gain 9% per level of their side's strongest hero
  vetBonus: 0.08,           // each kill makes a troop 8% stronger, up to vetMax ranks
  vetMax: 3,
  conquest: {
    // secondGold: extra starting gold for the side that moves second (moving first won 55% without it)
    startGold: 45, secondGold: 10, keepIncome: 6, villageIncome: 7, captureGold: 10, bounty: 0.25, heroBounty: 20,
    keepHp: 100, keepDef: 10, keepAtk: 10, keepRange: 2,
    heroRespawn: 4, unitCap: 9, maxRounds: 30, villageHeal: 0.15, chestGold: 30,
  },
  skirmish: { maxRounds: 25, squad: 4 },
};

// ---------------------------------------------------------------------------------------------
// units
// hp/atk/def are level 1 values; g is what a hero gains per level. kind decides the attack
// animation and how it hurts buildings. rmax 1 = melee.
// ---------------------------------------------------------------------------------------------
export const UNITS = {
  // ---- heroes ----
  knight: { hero: true, name: 'Aldric', title: 'Knight-Captain', role: 'Tank', kind: 'melee', hp: 60, atk: 14, def: 12, mov: 3, rmin: 1, rmax: 1, g: { hp: 6, atk: 1.4, def: 1.2 }, passive: 'bulwark', skills: ['shield_bash', 'rally'], sfx: 'attack_sword', voice: 'human', h: 1.0, lore: 'Captain of the Valemark guard. Where his shield stands, the line holds.' },
  ranger: { hero: true, name: 'Lyra', title: 'Ranger', role: 'Marksman', kind: 'ranged', hp: 36, atk: 15, def: 5, mov: 4, rmin: 1, rmax: 3, g: { hp: 4, atk: 1.6, def: 0.6 }, passive: 'eagle_eye', skills: ['piercing_shot', 'snare_shot'], sfx: 'attack_bow', voice: 'human', h: 0.98, lore: 'A warden of the Greenweald who never looses an arrow twice at the same target.' },
  mage: { hero: true, name: 'Maelis', title: 'Arcanist', role: 'Area damage', kind: 'magic', hp: 40, atk: 16, def: 5, mov: 3, rmin: 1, rmax: 3, g: { hp: 3.5, atk: 1.8, def: 0.5 }, passive: 'arcane_surge', skills: ['fireball', 'frost_ring'], sfx: 'magic_cast', voice: 'human', h: 1.02, lore: 'She left the Spire with one staff, two spells and no patience at all.' },
  cleric: { hero: true, name: 'Osric', title: 'Battle Priest', role: 'Healer', kind: 'magic', hp: 46, atk: 11, def: 8, mov: 3, rmin: 1, rmax: 2, g: { hp: 4.5, atk: 1.2, def: 0.9 }, passive: 'mending_aura', skills: ['mend', 'smite'], sfx: 'attack_heavy', voice: 'human', h: 0.95, lore: 'A cheerful brother of the Dawn chapel. His sermons are short; his mace is not.' },
  berserker: { hero: true, name: 'Grukk', title: 'Orc Berserker', role: 'Bruiser', kind: 'melee', hp: 70, atk: 17, def: 10, mov: 4, rmin: 1, rmax: 1, g: { hp: 5.5, atk: 1.8, def: 0.7 }, passive: 'bloodlust', skills: ['cleave', 'war_leap'], sfx: 'attack_heavy', voice: 'orc', h: 1.1, lore: 'Exiled from the Ashfang for winning too many duels against his own chieftains.' },
  rogue: { hero: true, name: 'Nyx', title: 'Shadowblade', role: 'Assassin', kind: 'melee', hp: 48, atk: 17, def: 6, mov: 5, rmin: 1, rmax: 1, g: { hp: 4, atk: 1.7, def: 0.6 }, passive: 'ambush', skills: ['shadowstep', 'venom'], sfx: 'attack_sword', voice: 'human', h: 0.96, lore: 'Nobody hired her. She simply appeared on the payroll one morning.' },
  shaman: { hero: true, name: 'Zogga', title: 'Goblin Shaman', role: 'Hexer', kind: 'magic', hp: 42, atk: 14, def: 5, mov: 3, rmin: 1, rmax: 3, g: { hp: 4, atk: 1.4, def: 0.6 }, passive: 'hexcraft', skills: ['chain_lightning', 'war_totem'], sfx: 'magic_cast', voice: 'orc', h: 0.8, lore: 'Talks to spirits. The spirits have asked him, politely, to stop.' },
  engineer: { hero: true, name: 'Thora', title: 'Dwarf Engineer', role: 'Siege', kind: 'ranged', hp: 46, atk: 15, def: 8, mov: 3, rmin: 1, rmax: 3, g: { hp: 4.5, atk: 1.5, def: 0.8 }, passive: 'siege_master', skills: ['powder_keg', 'entrench'], sfx: 'attack_gun', voice: 'human', h: 0.82, lore: 'Believes every problem is a wall, and every wall wants a bigger charge.' },

  // ---- kingdom troops ----
  footman: { troop: 'kingdom', name: 'Footman', kind: 'melee', cost: 20, hp: 32, atk: 10, def: 8, mov: 3, rmin: 1, rmax: 1, sfx: 'attack_sword', voice: 'human', h: 0.9, note: 'Cheap and sturdy.' },
  bowman: { troop: 'kingdom', name: 'Bowman', kind: 'ranged', cost: 25, hp: 22, atk: 10, def: 3, mov: 3, rmin: 1, rmax: 3, sfx: 'attack_bow', voice: 'human', h: 0.9, note: 'Shoots three tiles. Fragile.' },
  lancer: { troop: 'kingdom', name: 'Lancer', kind: 'melee', cost: 40, hp: 36, atk: 13, def: 6, mov: 5, rmin: 1, rmax: 1, vsRanged: 1.3, mounted: true, sfx: 'attack_sword', voice: 'human', h: 1.25, note: 'Fast. Bonus damage to archers and casters.' },
  champion: { troop: 'kingdom', name: 'Champion', kind: 'melee', cost: 55, hp: 58, atk: 16, def: 12, mov: 3, rmin: 1, rmax: 1, siege: 1.5, sfx: 'attack_heavy', voice: 'human', h: 1.08, note: 'Heavy armour. Smashes buildings.' },
  // ---- horde troops ----
  grunt: { troop: 'horde', name: 'Grunt', kind: 'melee', cost: 20, hp: 34, atk: 11, def: 5, mov: 3, rmin: 1, rmax: 1, sfx: 'attack_sword', voice: 'orc', h: 0.95, note: 'Cheap and hits hard, but lightly armoured.' },
  gobarcher: { troop: 'horde', name: 'Goblin Archer', kind: 'ranged', cost: 22, hp: 18, atk: 9, def: 2, mov: 4, rmin: 1, rmax: 3, sfx: 'attack_bow', voice: 'orc', h: 0.75, note: 'Quick skirmisher. Very fragile.' },
  wolfrider: { troop: 'horde', name: 'Wolf Rider', kind: 'melee', cost: 38, hp: 30, atk: 12, def: 5, mov: 6, rmin: 1, rmax: 1, vsRanged: 1.3, mounted: true, sfx: 'attack_sword', voice: 'orc', h: 1.05, note: 'Fastest unit. Bonus damage to archers and casters.' },
  troll: { troop: 'horde', name: 'Troll', kind: 'melee', cost: 60, hp: 62, atk: 16, def: 7, mov: 3, rmin: 1, rmax: 1, siege: 1.5, regen: 0.08, sfx: 'attack_heavy', voice: 'orc', h: 1.3, note: 'Regenerates. Smashes buildings.' },
  // ---- neutral monsters ----
  skeleton: { monster: true, name: 'Skeleton', kind: 'melee', hp: 26, atk: 9, def: 4, mov: 3, rmin: 1, rmax: 1, sfx: 'attack_sword', voice: 'monster', h: 0.92 },
  golem: { monster: true, name: 'Stone Golem', kind: 'melee', hp: 78, atk: 15, def: 12, mov: 2, rmin: 1, rmax: 1, siege: 1.5, sfx: 'attack_heavy', voice: 'stone', h: 1.35 },
};

export const HERO_IDS = ['knight', 'ranger', 'mage', 'cleric', 'berserker', 'rogue', 'shaman', 'engineer'];

export const BANNERS = {
  kingdom: { name: 'Valemark', troops: ['footman', 'bowman', 'lancer', 'champion'], keep: 'keep', color: 0x3b82f6 },
  horde: { name: 'Ashfang Horde', troops: ['grunt', 'gobarcher', 'wolfrider', 'troll'], keep: 'warcamp', color: 0xdc4b32 },
};

// ---------------------------------------------------------------------------------------------
// skills. Per-rank numbers are arrays [rank 1, rank 2, rank 3].
// target: enemy | ally | hex (any tile in range) | empty (free tile) | self | line (one of six directions)
// {a} {b} {t} in desc are filled from the rank's numbers by skillText().
// ---------------------------------------------------------------------------------------------
export const SKILLS = {
  shield_bash: { name: 'Shield Bash', target: 'enemy', range: [1, 1], cd: [3, 3, 2], mult: [1.2, 1.35, 1.5], desc: 'Slam an adjacent enemy for {a}% damage and stun it for a turn.', a: 'mult', fx: 'bash', sfx: 'stun' },
  rally: { name: 'Rallying Cry', target: 'self', radius: 2, cd: [4, 4, 3], power: [0.2, 0.25, 0.3], turns: 2, desc: 'Allies within 2 tiles take {a}% less damage for 2 turns.', a: 'power', fx: 'rally', sfx: 'horn' },
  piercing_shot: { name: 'Piercing Shot', target: 'line', range: [1, 4], cd: [3, 3, 3], mult: [1.1, 1.25, 1.4], desc: 'An arrow that flies 4 tiles in a straight line and hits every enemy on it for {a}% damage.', a: 'mult', fx: 'pierce', sfx: 'attack_bow' },
  snare_shot: { name: 'Snare Shot', target: 'enemy', range: [1, 4], cd: [3, 3, 2], mult: [0.8, 0.9, 1.0], turns: [1, 1, 2], desc: 'Hit an enemy up to 4 tiles away for {a}% damage and root it in place for {t} turn(s).', a: 'mult', fx: 'snare', sfx: 'attack_bow' },
  fireball: { name: 'Fireball', target: 'hex', range: [1, 4], radius: 1, cd: [3, 3, 3], mult: [1.1, 1.25, 1.4], splash: 0.6, desc: 'Explodes on a tile for {a}% damage; enemies next to it take 60% of that.', a: 'mult', fx: 'fireball', sfx: 'fireball' },
  frost_ring: { name: 'Frost Ring', target: 'self', radius: 1, cd: [4, 4, 3], mult: [0.7, 0.85, 1.0], desc: 'Every adjacent enemy takes {a}% damage and is rooted for a turn.', a: 'mult', fx: 'frost', sfx: 'frost' },
  mend: { name: 'Mend', target: 'ally', range: [0, 3], cd: [3, 3, 2], mult: [1.4, 1.7, 2.0], desc: 'Heal yourself or an ally within 3 tiles for {a}% of Osric\'s attack plus 5% of their health.', a: 'mult', fx: 'heal', sfx: 'heal' },
  smite: { name: 'Smite', target: 'enemy', range: [1, 2], cd: [3, 3, 3], mult: [1.2, 1.35, 1.5], power: 0.2, turns: 2, pierce: 0.5, desc: 'Holy damage of {a}% that ignores half of the target\'s defence and weakens it for 2 turns.', a: 'mult', fx: 'smite', sfx: 'magic_cast' },
  cleave: { name: 'Cleave', target: 'enemy', range: [1, 1], cd: [2, 2, 2], mult: [1.0, 1.15, 1.3], desc: 'A wide swing: the target and the enemies on either side of it take {a}% damage.', a: 'mult', fx: 'cleave', sfx: 'attack_heavy' },
  war_leap: { name: 'War Leap', target: 'empty', range: [1, 3], reach: [3, 3, 4], radius: 1, cd: [4, 4, 4], mult: [0.8, 0.95, 1.1], desc: 'Leap to a free tile up to {r} tiles away; every enemy next to the landing takes {a}% damage.', a: 'mult', fx: 'leap', sfx: 'leap_slam' },
  shadowstep: { name: 'Shadowstep', target: 'enemy', range: [1, 4], cd: [3, 3, 3], mult: [1.3, 1.5, 1.7], desc: 'Vanish, reappear beside an enemy up to 4 tiles away and strike for {a}% damage.', a: 'mult', fx: 'shadow', sfx: 'teleport' },
  venom: { name: 'Venom Blades', target: 'enemy', range: [1, 1], cd: [3, 3, 3], mult: [1.0, 1.1, 1.2], power: [0.3, 0.35, 0.4], turns: 3, desc: 'Strike for {a}% damage and poison the target for 3 turns.', a: 'mult', fx: 'venom', sfx: 'poison' },
  chain_lightning: { name: 'Chain Lightning', target: 'enemy', range: [1, 3], cd: [3, 3, 3], mult: [1.1, 1.25, 1.4], jumps: [2, 2, 3], falloff: 0.7, desc: 'Hits an enemy for {a}% damage, then jumps to {j} more nearby enemies, losing 30% each jump.', a: 'mult', fx: 'lightning', sfx: 'lightning' },
  war_totem: { name: 'War Totem', target: 'self', radius: 2, cd: [4, 4, 4], power: [0.2, 0.25, 0.3], turns: 2, desc: 'Allies within 2 tiles deal {a}% more damage for 2 turns.', a: 'power', fx: 'totem', sfx: 'war_cry' },
  powder_keg: { name: 'Powder Keg', target: 'hex', range: [2, 4], radius: 1, cd: [3, 3, 3], mult: [0.9, 1.0, 1.1], splash: 0.6, structures: true, desc: 'Lob a bomb 2 to 4 tiles: {a}% damage on the tile it lands on, 60% of that to enemies next to it. Hurts buildings.', a: 'mult', fx: 'bomb', sfx: 'explosion' },
  entrench: { name: 'Entrench', target: 'self', cd: [4, 4, 3], power: [0.25, 0.3, 0.35], turns: 2, desc: 'Dig in for 2 turns: take {a}% less damage and shoot 1 tile farther.', a: 'power', fx: 'entrench', sfx: 'block' },
};

export const PASSIVES = {
  bulwark: { name: 'Bulwark', power: [0.12, 0.16, 0.2], desc: 'Allies next to Aldric take {a}% less damage.' },
  eagle_eye: { name: 'Eagle Eye', power: [0.08, 0.13, 0.18], desc: '+{a}% chance of a critical hit.' },
  arcane_surge: { name: 'Arcane Surge', power: [0.25, 0.35, 0.45], desc: 'Her attacks and spells ignore {a}% of the target\'s defence.' },
  mending_aura: { name: 'Mending Aura', power: [0.04, 0.05, 0.06], desc: 'At the start of your turn, Osric and allies next to him heal {a}% of their health.' },
  bloodlust: { name: 'Bloodlust', power: [0.3, 0.4, 0.5], desc: 'Gains {a}% attack for every 100% of health he is missing (so +{h}% at half health).' },
  ambush: { name: 'Ambush', power: [0.2, 0.3, 0.4], desc: 'Deals {a}% more damage to a target with no ally beside it.' },
  hexcraft: { name: 'Hexcraft', power: [0.2, 0.25, 0.3], desc: 'Enemies he damages deal {a}% less damage for a turn.' },
  siege_master: { name: 'Siege Master', power: [0.4, 0.6, 0.8], desc: '+{a}% damage to buildings, and her shots ignore forest and village cover.' },
};

export const STATUS = {
  stun: { name: 'Stunned', bad: true, icon: '💫', desc: 'Cannot move or act.' },
  root: { name: 'Rooted', bad: true, icon: '🌿', desc: 'Cannot move.' },
  poison: { name: 'Poisoned', bad: true, icon: '☠️', desc: 'Takes damage at the start of each turn.' },
  weaken: { name: 'Weakened', bad: true, icon: '🔻', desc: 'Deals less damage.' },
  guard: { name: 'Guarded', bad: false, icon: '🛡️', desc: 'Takes less damage.' },
  might: { name: 'Empowered', bad: false, icon: '🔥', desc: 'Deals more damage.' },
  entrench: { name: 'Entrenched', bad: false, icon: '🧱', desc: 'Takes less damage and shoots 1 tile farther.' },
};

/** The numbers of a skill or passive at a rank (1..3), as plain values. */
export function atRank(def, rank) {
  const i = Math.max(1, Math.min(3, rank | 0 || 1)) - 1;
  const out = {};
  for (const [k, v] of Object.entries(def)) out[k] = Array.isArray(v) && k !== 'range' ? v[i] : v;
  return out;
}

/** Description of a skill or passive at a rank, with its numbers filled in. */
export function skillText(def, rank) {
  const v = atRank(def, rank);
  const a = def.a ? v[def.a] : v.power;
  return def.desc
    .replace('{a}', String(Math.round((a ?? 0) * 100)))
    .replace('{h}', String(Math.round((v.power ?? 0) * 50)))
    .replace('{t}', String(v.turns ?? ''))
    .replace('{j}', String(v.jumps ?? ''))
    .replace('{r}', String(v.reach ?? ''));
}
