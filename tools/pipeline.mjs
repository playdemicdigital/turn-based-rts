// Drives every Tripo task to the end and downloads the results.
//   NODE_USE_ENV_PROXY=1 node tools/pipeline.mjs <raw-dir>
// Submits a text_to_model task for every asset in tools/assets.config.mjs that has none yet (and is
// not marked hold), and keeps all task ids in tools/tasks.json (model, rig check, rig, animations,
// a resubmitted model). The config is read again on every round, so an asset can be released
// (hold removed) while this runs.
// For each asset it downloads <raw-dir>/<name>/model.glb and render.webp; for characters
// (kind 'rig') it then runs animate_prerigcheck -> animate_rig -> animate_retarget per preset
// and downloads rig.glb and anim_<clip>.glb. Safe to stop and start again.
import fs from 'node:fs';
import path from 'node:path';
import { api, sleep } from './tripo.mjs';

const here = path.dirname(new URL(import.meta.url).pathname);
const rawDir = process.argv[2];
const TASKS = path.join(here, 'tasks.json');
let ASSETS = {}, MODEL_VERSION = '';
const CLIPS = (name) => ASSETS[name].clips || ['idle', 'run', 'slash', 'fall'];
const modelBody = (cfg) => ({ type: 'text_to_model', prompt: cfg.prompt, model_version: MODEL_VERSION, texture: true, pbr: true, face_limit: cfg.faces });
const read = (f) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {});
let tasks = read(TASKS);
const save = () => fs.writeFileSync(TASKS, JSON.stringify(tasks, null, 1));
const cache = new Map();                      // finished tasks never change: ask once

function task(id) {
  if (cache.has(id)) return cache.get(id);
  const t = api(`/task/${id}`);
  if (!['queued', 'running'].includes(t.status)) cache.set(id, t);
  return t;
}
async function get(url, file) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`download answered ${res.status}`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
}
function submit(body) {
  try { return api('/task', body).task_id; } catch (err) {
    if (/"code":2000/.test(err.message)) return null;      // too many running: try next round
    throw err;
  }
}

for (let round = 0; ; round++) {
  ({ ASSETS, MODEL_VERSION } = await import(`./assets.config.mjs?round=${round}`));
  tasks = read(TASKS);
  let pending = 0;
  const line = [];
  for (const [name, cfg] of Object.entries(ASSETS)) {
    const e = (tasks[name] ||= {});
    const dir = path.join(rawDir, name);
    const modelId = e.model;
    if (!modelId) {
      if (cfg.hold) { line.push(`${name}:hold`); continue; }
      const id = submit(modelBody(cfg));
      if (id) { e.model = id; save(); console.log('submitted', name, id); }
      pending++; continue;
    }
    try {
      const glb = path.join(dir, 'model.glb');
      if (!fs.existsSync(glb)) {
        const t = task(modelId);
        if (t.status === 'success') {
          await get(t.output.pbr_model || t.output.model || t.output.base_model, glb);
          if (t.output.rendered_image) await get(t.output.rendered_image, path.join(dir, 'render.webp')).catch(() => {});
          console.log('downloaded', name);
        } else if (['queued', 'running'].includes(t.status)) {
          pending++; line.push(`${name}:${t.progress}%`); continue;
        } else if (!e.resubmitted) {
          console.log(name, 'model task ended as', t.status, '- submitting again');
          const id = submit(modelBody(cfg));
          if (id) { e.failed_model = e.model; e.model = id; e.resubmitted = true; save(); }
          pending++; continue;
        } else { line.push(`${name}:FAILED`); continue; }
      }
      if (cfg.kind !== 'rig' || e.norig) continue;
      // ---- rig chain ----
      if (!e.precheck) { e.precheck = submit({ type: 'animate_prerigcheck', original_model_task_id: modelId }); save(); pending++; continue; }
      if (!e.rig) {
        const t = task(e.precheck);
        if (['queued', 'running'].includes(t.status)) { pending++; line.push(`${name}:check`); continue; }
        if (t.status !== 'success' || !t.output?.riggable) { console.log(name, 'is not riggable:', JSON.stringify(t.output)); e.norig = true; save(); continue; }
        e.rig = submit({ type: 'animate_rig', original_model_task_id: modelId, out_format: 'glb' }); save(); pending++; continue;
      }
      const rig = task(e.rig);
      if (['queued', 'running'].includes(rig.status)) { pending++; line.push(`${name}:rig ${rig.progress}%`); continue; }
      if (rig.status !== 'success') { console.log(name, 'rig task ended as', rig.status); e.norig = true; save(); continue; }
      if (!fs.existsSync(path.join(dir, 'rig.glb'))) { await get(rig.output.model, path.join(dir, 'rig.glb')); console.log('downloaded', name, 'rig'); }
      e.anims ||= {};
      for (const clip of CLIPS(name)) {
        const file = path.join(dir, `anim_${clip}.glb`);
        if (fs.existsSync(file)) continue;
        if (!e.anims[clip]) {
          e.anims[clip] = submit({ type: 'animate_retarget', original_model_task_id: e.rig, out_format: 'glb', animation: `preset:${clip}`, bake_animation: true });
          save(); pending++; continue;
        }
        const t = task(e.anims[clip]);
        if (['queued', 'running'].includes(t.status)) { pending++; line.push(`${name}:${clip} ${t.progress}%`); continue; }
        if (t.status !== 'success') { console.log(name, clip, 'ended as', t.status); continue; }
        await get(t.output.model, file);
        console.log('downloaded', name, clip);
      }
    } catch (err) {
      pending++; console.log(name, 'error:', String(err.message).slice(0, 200));
    }
  }
  console.log(new Date().toISOString().slice(11, 19), 'pending', pending, line.join(' '));
  if (!pending) break;
  await sleep(15000);
}
console.log('all done');
