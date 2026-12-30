// Seeded random numbers for the rules engine. Everything in js/sim/ must give the same result on
// every device (online matches replay the same commands on both phones), so the engine never
// calls Math.random: it advances the 32-bit counter kept in the game state (state.rng).

/** Next number in [0, 1) from a holder object with a uint32 field `rng`. */
export function rngNext(holder) {
  let t = (holder.rng = (holder.rng + 0x6D2B79F5) >>> 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
export const rngInt = (holder, n) => Math.floor(rngNext(holder) * n);
export const rngPick = (holder, list) => list[rngInt(holder, list.length)];
export const rngChance = (holder, p) => rngNext(holder) < p;

/** A stand-alone generator (map building, loot rolls, the bot's dice). */
export function makeRng(seed) {
  const holder = { rng: seed >>> 0 };
  return {
    holder,
    next: () => rngNext(holder),
    int: (n) => rngInt(holder, n),
    pick: (list) => rngPick(holder, list),
    chance: (p) => rngChance(holder, p),
    shuffle(list) {
      for (let i = list.length - 1; i > 0; i--) { const j = rngInt(holder, i + 1); const t = list[i]; list[i] = list[j]; list[j] = t; }
      return list;
    },
  };
}

/** FNV-1a hash of a string, as a uint32 (seeds from room codes, state checksums). */
export function hashString(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}
/** Mix a few integers into one uint32. */
export function hashInts(...values) {
  let h = 0x811c9dc5;
  for (const v of values) { h ^= v | 0; h = Math.imul(h, 0x01000193); h ^= h >>> 13; }
  return h >>> 0;
}
