// Finds the pictures made by tools/art.mjs. A picture that is missing simply is not shown.
import { UNITS } from '../sim/data.js';

let LIST = {};
export async function loadArt() {
  try { const res = await fetch('assets/art/manifest.json'); if (res.ok) LIST = await res.json(); } catch { /* no art: the menus fall back to plain colours */ }
}
/** Address of a picture by name, or '' if it does not exist. */
export const art = (name) => (LIST[name] ? `assets/art/${LIST[name]}` : '');
/** The small picture of a unit: a painted portrait for heroes, a render of the model for the rest. */
export const thumb = (type) => (UNITS[type]?.hero ? art(`hero-${type}`) || art(`unit-${type}`) : art(`unit-${type}`));
export const bg = (name) => { const a = art(name); return a ? { backgroundImage: `url(${a})` } : {}; };
