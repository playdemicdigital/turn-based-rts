// Keeps the player's progress (the profile) and an unfinished match on the device.
// Storage can be missing or refuse (private browsing, a sandboxed frame): everything here falls
// back to memory so the game still runs, it just forgets when the page closes.
import { newProfile, repairProfile } from './sim/progression.js';
import { hashString } from './sim/rng.js';

const KEY = 'hexmarch-profile-1', MATCH = 'hexmarch-match-1';
const memory = {};
function read(key) { try { const v = localStorage.getItem(key); if (v !== null) return v; } catch { /* fall through */ } return memory[key] ?? null; }
function write(key, value) { memory[key] = value; try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); return true; } catch { return false; } }

export function loadProfile(fallback) {
  try { const raw = read(KEY); if (raw) return repairProfile(JSON.parse(raw)); } catch { /* a damaged save starts over */ }
  return fallback ? repairProfile(fallback) : newProfile();
}
export function saveProfile(profile) { return write(KEY, JSON.stringify(profile)); }
export function resetProfile() { write(KEY, null); write(MATCH, null); return newProfile(); }

export function loadMatch() { try { const raw = read(MATCH); return raw ? JSON.parse(raw) : null; } catch { return null; } }
export function saveMatch(match) { return write(MATCH, match ? JSON.stringify(match) : null); }

/** A text code holding the whole profile, for moving progress to another device or browser. */
export function exportCode(profile) {
  const body = btoa(unescape(encodeURIComponent(JSON.stringify(profile))));
  return `HX1.${body}.${hashString(body).toString(36)}`;
}
export function importCode(code) {
  const m = /^HX1\.([A-Za-z0-9+/=]+)\.([a-z0-9]+)$/.exec(String(code || '').trim());
  if (!m || hashString(m[1]).toString(36) !== m[2]) return null;
  try { return repairProfile(JSON.parse(decodeURIComponent(escape(atob(m[1]))))); } catch { return null; }
}
