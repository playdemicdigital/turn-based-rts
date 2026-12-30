// Command line helper for the Tripo API (https://api.tripo3d.ai/v2/openapi).
//   node tools/tripo.mjs submit '<json body>'        -> prints the task id
//   node tools/tripo.mjs status <task-id>            -> prints status, progress and output URLs
//   node tools/tripo.mjs wait <task-id>              -> polls until the task ends
//   node tools/tripo.mjs fetch <task-id> <file>      -> downloads the task's model or image
//   node tools/tripo.mjs models <tasks.json> [name…] -> submits text_to_model for every asset in
//        tools/assets.config.mjs that has no task id in <tasks.json> yet, and records the ids
//   node tools/tripo.mjs balance
// API calls go through curl so a cloud session's proxy (which adds the API key) is used. Outside
// such a session set TRIPO_API_KEY.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const API = 'https://api.tripo3d.ai/v2/openapi';
const KEY = process.env.TRIPO_API_KEY || 'tsk_placeholder';

function curl(args) {
  return execFileSync('curl', ['-sS', '-m', '120', ...args], { encoding: 'utf8', maxBuffer: 1 << 26 });
}
export function api(pathname, body) {
  const args = ['-H', `Authorization: Bearer ${KEY}`];
  if (body) args.push('-H', 'Content-Type: application/json', '-d', typeof body === 'string' ? body : JSON.stringify(body));
  const out = JSON.parse(curl([...args, API + pathname]));
  if (out.code !== 0) throw new Error(`Tripo answered ${JSON.stringify(out)}`);
  return out.data;
}
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Download a finished task's main file. The download host refuses curl, so this uses Node's
 *  own fetch; in a cloud session run node with NODE_USE_ENV_PROXY=1. */
export async function download(taskId, file) {
  const t = api(`/task/${taskId}`);
  const url = t.output?.pbr_model || t.output?.model || t.output?.base_model || t.output?.generated_image;
  if (!url) throw new Error(`task ${taskId} has no downloadable output (${t.status})`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`download answered ${res.status}`);
  fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  return file;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [cmd, a, b, ...rest] = process.argv.slice(2);
  if (cmd === 'submit') {
    console.log(api('/task', a).task_id);
  } else if (cmd === 'status') {
    const t = api(`/task/${a}`);
    console.log(JSON.stringify({ status: t.status, progress: t.progress, output: t.output }, null, 1));
  } else if (cmd === 'wait') {
    for (;;) {
      const t = api(`/task/${a}`);
      if (!['queued', 'running'].includes(t.status)) { console.log(t.status, JSON.stringify(t.output)); break; }
      await sleep(5000);
    }
  } else if (cmd === 'fetch') {
    console.log('saved', await download(a, b));
  } else if (cmd === 'balance') {
    console.log(JSON.stringify(api('/user/balance')));
  } else if (cmd === 'models') {
    const { ASSETS, MODEL_VERSION } = await import('./assets.config.mjs');
    const tasks = fs.existsSync(a) ? JSON.parse(fs.readFileSync(a, 'utf8')) : {};
    const only = [b, ...rest].filter(Boolean);
    for (const [name, cfg] of Object.entries(ASSETS)) {
      if (only.length && !only.includes(name)) continue;
      if (tasks[name]?.model) continue;
      const body = { type: 'text_to_model', prompt: cfg.prompt, model_version: MODEL_VERSION, texture: true, pbr: true, face_limit: cfg.faces };
      for (let attempt = 0; ; attempt++) {
        try {
          tasks[name] = { ...(tasks[name] || {}), model: api('/task', body).task_id };
          console.log(name, tasks[name].model);
          break;
        } catch (err) {
          if (attempt >= 20) throw err;
          console.log(name, 'not accepted yet:', String(err.message).slice(0, 160));
          await sleep(20000);                 // too many tasks running: wait for some to finish
        }
      }
      fs.writeFileSync(a, JSON.stringify(tasks, null, 1));
    }
  } else {
    console.log('usage: tripo.mjs submit|status|wait|fetch|balance|models');
  }
}
