// Loads and keeps the 3D models. Models are fetched once and shared by every battle and menu.
import { loadModel, loadRig } from './models.js';

export const assets = { models: {}, rigs: {} };
let manifest = null;
const pending = new Map();

export async function getManifest(dir = 'assets/models/') {
  if (!manifest) {
    try { manifest = await (await fetch(`${dir}manifest.json`)).json(); } catch (err) { console.warn('model list could not be read', err.message); manifest = {}; }
  }
  return manifest;
}

/**
 * Make sure the named models are loaded. A model that fails is left out (the game draws a simple
 * stand-in), so one bad file never stops a match.
 * @param names      model names (keys of assets/models/manifest.json)
 * @param onProgress called with 0..1
 */
export async function ensureModels(names, onProgress = () => {}) {
  const list = await getManifest();
  const want = [...new Set(names)].filter((n) => list[n] && !(n in assets.models) && !(n in assets.rigs));
  let done = 0;
  onProgress(want.length ? 0 : 1);
  await Promise.all(want.map((name) => {
    if (!pending.has(name)) {
      const rig = list[name].kind === 'rig';
      pending.set(name, (rig ? loadRig(name) : loadModel(name)).then((m) => { (rig ? assets.rigs : assets.models)[name] = m; }, (err) => { console.warn(`model ${name} failed:`, err.message); }));
    }
    return pending.get(name).then(() => onProgress(++done / want.length));
  }));
  return assets;
}

export const SCENERY = ['pine', 'oak', 'rock', 'mountain', 'bridge', 'chest', 'ruin', 'bush', 'village', 'keep', 'warcamp'];
