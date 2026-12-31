// Build label and the few fixed addresses the game needs.
// Bump BUILD here and VERSION in sw.js together whenever any file changes.
export const BUILD = '0.3.0';
/** Online rooms only talk to players on the same protocol number. Bump it when the rules change. */
export const PROTOCOL = 3;
/**
 * The match types the menus offer. Both are fully built (rules, maps, bot, a campaign each):
 *   'skirmish'  squad against squad, last side standing wins: the game for now
 *   'conquest'  villages, gold, troops and strongholds: switched off, kept for later
 * Add 'conquest' to this list to offer it again in the Battle and Friend screens. The campaign
 * is the one for the first entry (STAGES in js/sim/progression.js).
 */
export const MODES = ['skirmish'];
/** Where the game is hosted for everyone (GitHub Pages); invite links point here. */
export const HOSTED_URL = 'https://playdemicdigital.github.io/turn-based-rts/';
export const TEAM_NAMES = ['Blue', 'Red'];
