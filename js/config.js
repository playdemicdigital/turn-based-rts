// Build label and the few fixed addresses the game needs.
// Bump BUILD here and VERSION in sw.js together whenever any file changes.
export const BUILD = '0.2.0';
/** Online rooms only talk to players on the same protocol number. Bump it when the rules change. */
export const PROTOCOL = 2;
/**
 * Skirmish (squad against squad, no villages or strongholds) is switched off for now: the menus
 * offer Conquest only. Everything it needs is still in place (rules, map generator, bot, and the
 * old campaign list STAGES_WITH_SKIRMISH in js/sim/progression.js). Set this to true to offer it
 * again in the Battle and Friend screens.
 */
export const SKIRMISH = false;
/** The match types the menus offer. */
export const MODES = SKIRMISH ? ['skirmish', 'conquest'] : ['conquest'];
/** Where the game is hosted for everyone (GitHub Pages); invite links point here. */
export const HOSTED_URL = 'https://playdemicdigital.github.io/turn-based-rts/';
export const TEAM_NAMES = ['Blue', 'Red'];
