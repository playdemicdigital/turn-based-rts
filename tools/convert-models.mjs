// Build step for the Tripo models (adapted from the tool of an earlier game of the same owner).
// Turns the raw GLB files into plain JSON and JPEG:
//   static  <name>.mesh.json  geometry as quantised integers          (format 'hexmarch-mesh-1')
//   rig     <name>.rig.json   the same plus skin weights, bones and animation clips ('hexmarch-rig-1')
//   both    <name>.color.jpg  base colour
// and writes manifest.json with the size of everything.
// Plain JSON and JPEG are used instead of .glb because artifact pages only serve binary model
// files to their owner; these load for anyone the page is shared with.
//
//   node tools/convert-models.mjs <raw-dir> <out-dir> [name…]
// <raw-dir>/<name>/model.glb (and rig.glb, anim_<clip>.glb for characters) are the files that
// tools/pipeline.mjs downloads. Poses come from tools/assets.config.mjs.
// Needs: npm i three @gltf-transform/core @gltf-transform/extensions sharp
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import * as THREE from 'three';
import sharp from 'sharp';
import path from 'node:path';
import fs from 'node:fs';
import { ASSETS } from './assets.config.mjs';

const [rawDir, outDir, ...only] = process.argv.slice(2);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const RAD = Math.PI / 180;
const q16 = (v) => Math.max(0, Math.min(65535, Math.round(v * 65535)));
const rows = (count, row) => { const out = new Array(count); for (let i = 0; i < count; i++) out[i] = row(i); return out.join(',\n'); };
const r5 = (a) => Array.from(a, (v) => +(+v).toFixed(5));
const num = (v, d) => { const s = (+v).toFixed(d).replace(/\.?0+$/, ''); return s === '-0' ? '0' : s; };

function bounds(P) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i++) { const k = i % 3; if (P[i] < min[k]) min[k] = P[i]; if (P[i] > max[k]) max[k] = P[i]; }
  return { min, max, ext: max.map((v, k) => v - min[k]) };
}

/** The shared geometry block: quantised positions, normals, uvs and the triangle list. */
function geometryText(P, N, uv, idx) {
  const n = P.length / 3;
  const { min, ext } = bounds(P);
  const size = ext.map((v) => v || 1);
  return {
    head: `"vertices": ${n},
"triangles": ${idx.getCount() / 3},
"min": ${JSON.stringify(r5(min))},
"size": ${JSON.stringify(r5(size))},`,
    body: `"position": [
${rows(n, (i) => [0, 1, 2].map((k) => q16((P[i * 3 + k] - min[k]) / size[k])).join(','))}
],
"normal": [
${rows(n, (i) => [0, 1, 2].map((k) => Math.round(N[i * 3 + k] * 127)).join(','))}
],
"uv": [
${rows(n, (i) => { const e = uv.getElement(i, []); return `${q16(e[0] - Math.floor(e[0]))},${q16(e[1] - Math.floor(e[1]))}`; })}
],
"index": [
${rows(idx.getCount() / 3, (t) => `${idx.getScalar(t * 3)},${idx.getScalar(t * 3 + 1)},${idx.getScalar(t * 3 + 2)}`)}
]`,
  };
}

async function writeTexture(prim, name, size) {
  const tex = prim.getMaterial()?.getBaseColorTexture();
  if (!tex) return { texture: null, bytes: 0 };
  const texture = `${name}.color.jpg`;
  const jpg = await sharp(Buffer.from(tex.getImage())).resize(size, size).jpeg({ quality: 84, mozjpeg: true }).toBuffer();
  fs.writeFileSync(path.join(outDir, texture), jpg);
  return { texture, bytes: jpg.length };
}

function onlyPrimitive(doc, name) {
  const prims = doc.getRoot().listMeshes().flatMap((m) => m.listPrimitives());
  if (prims.length !== 1) console.warn(name, 'has', prims.length, 'primitives; only the first is used');
  return prims[0];
}

// ---------------------------------------------------------------------------------------------
// static models
// ---------------------------------------------------------------------------------------------

/** Turn a long object so its long axis is +Y with the heavy end on top (see the Hopstone tool). */
function standUp(P, N) {
  const n = P.length / 3, c = [0, 0, 0];
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) c[k] += P[i * 3 + k] / n;
  const m = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < n; i++) for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) m[a][b] += (P[i * 3 + a] - c[a]) * (P[i * 3 + b] - c[b]) / n;
  let ax = [0.3, 1, 0.2];
  for (let it = 0; it < 100; it++) {
    const v = [0, 1, 2].map((a) => m[a][0] * ax[0] + m[a][1] * ax[1] + m[a][2] * ax[2]), l = Math.hypot(...v) || 1;
    ax = v.map((x) => x / l);
  }
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < n; i++) { const t = (P[i * 3] - c[0]) * ax[0] + (P[i * 3 + 1] - c[1]) * ax[1] + (P[i * 3 + 2] - c[2]) * ax[2]; lo = Math.min(lo, t); hi = Math.max(hi, t); }
  if (Math.abs(lo) < Math.abs(hi)) ax = ax.map((x) => -x);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(...ax), new THREE.Vector3(0, 1, 0));
  const v = new THREE.Vector3();
  for (const A of [P, N]) for (let i = 0; i < n; i++) { v.fromArray(A, i * 3).applyQuaternion(q).toArray(A, i * 3); }
}

async function convertStatic(name, cfg) {
  const src = path.join(rawDir, name, 'model.glb');
  if (!fs.existsSync(src)) return null;
  const doc = await io.read(src);
  const prim = onlyPrimitive(doc, name);
  const node = doc.getRoot().listNodes().find((n) => n.getMesh());
  // node transform, then roll about Z, tilt about X, yaw about Y
  const m = new THREE.Matrix4().fromArray(node.getWorldMatrix());
  const turn = new THREE.Matrix4().makeRotationY((cfg.yaw || 0) * RAD)
    .multiply(new THREE.Matrix4().makeRotationX((cfg.tilt || 0) * RAD))
    .multiply(new THREE.Matrix4().makeRotationZ((cfg.roll || 0) * RAD))
    .multiply(m);
  const normalTurn = new THREE.Matrix3().getNormalMatrix(turn);
  const pos = prim.getAttribute('POSITION'), nor = prim.getAttribute('NORMAL');
  const n = pos.getCount();
  const P = new Float32Array(n * 3), N = new Float32Array(n * 3), v = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    v.fromArray(pos.getElement(i, [])).applyMatrix4(turn).toArray(P, i * 3);
    v.fromArray(nor.getElement(i, [])).applyMatrix3(normalTurn).normalize().toArray(N, i * 3);
  }
  if (cfg.upright) standUp(P, N);
  const { min, max, ext } = bounds(P);
  const along = cfg.fit === 'height' ? ext[1] : cfg.fit === 'length' || cfg.weapon ? ext[2] : Math.max(ext[0], ext[2]);
  const scale = 1 / along;
  const centreY = cfg.centre || cfg.weapon;
  const origin = [(min[0] + max[0]) / 2, centreY ? (min[1] + max[1]) / 2 : min[1], (min[2] + max[2]) / 2];
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) P[i * 3 + k] = (P[i * 3 + k] - origin[k]) * scale;

  const { texture, bytes: texBytes } = await writeTexture(prim, name, cfg.tex);
  const g = geometryText(P, N, prim.getAttribute('TEXCOORD_0'), prim.getIndices());
  const text = `{
"format": "hexmarch-mesh-1",
"name": "${name}",
"units": "position = min + value / 65535 * size, normal = value / 127, uv = value / 65535 (v runs down, as in glTF)",
${g.head}
"texture": ${JSON.stringify(texture)},
${g.body}
}
`;
  fs.writeFileSync(path.join(outDir, `${name}.mesh.json`), text);
  const size = ext.map((e) => +(e * scale).toFixed(3));
  console.log(name, 'verts', n, 'tris', prim.getIndices().getCount() / 3, 'size', size.join(' x '), '->', ((text.length + texBytes) / 1024).toFixed(0), 'KB');
  const entry = { kind: 'static', size, triangles: prim.getIndices().getCount() / 3, bytes: text.length + texBytes };
  if (cfg.weapon) {
    // the muzzle is the middle of the vertices at the front end; the grip is set by eye in the config
    const m = [0, 0, 0]; let count = 0;
    for (let i = 0; i < n; i++) if (P[i * 3 + 2] > 0.46) { m[0] += P[i * 3]; m[1] += P[i * 3 + 1]; count++; }
    entry.weapon = true;
    entry.muzzle = [+(m[0] / count).toFixed(3), +(m[1] / count).toFixed(3), 0.5];
    entry.grip = [0, +(m[1] / count - 0.07).toFixed(3), cfg.grip ?? -0.25];
  }
  return entry;
}

// ---------------------------------------------------------------------------------------------
// rigged characters
// ---------------------------------------------------------------------------------------------

const safeName = (s) => s.replace(/[^A-Za-z0-9_]/g, '_');

/** Joints in an order where parents come first, with the local rest transform of each. */
function readSkeleton(doc) {
  const skin = doc.getRoot().listSkins()[0];
  const joints = skin.listJoints();
  const isJoint = new Set(joints);
  const order = [];
  const visit = (j) => { order.push(j); for (const c of j.listChildren()) if (isJoint.has(c)) visit(c); };
  const roots = joints.filter((j) => !isJoint.has(j.getParentNode()));
  roots.forEach(visit);
  const ibm = skin.getInverseBindMatrices();
  // every root joint must hang from the same (non-joint) parent: its world matrix is the armature
  const parent = roots[0].getParentNode();
  const armature = parent ? parent.getWorldMatrix() : new THREE.Matrix4().toArray();
  return {
    joints, order, armature,
    remap: joints.map((j) => order.indexOf(j)),                    // glTF joint index -> our bone index
    bones: order.map((j) => ({
      name: safeName(j.getName()), parent: order.indexOf(j.getParentNode()),
      t: j.getTranslation(), q: j.getRotation(), s: j.getScale(),
      inverse: ibm.getElement(joints.indexOf(j), []),
    })),
  };
}

/** World matrix of every bone for a pose given as local {t,q,s} per bone. */
function worldMatrices(skel, pose) {
  const arm = new THREE.Matrix4().fromArray(skel.armature);
  const out = [];
  skel.bones.forEach((b, i) => {
    const p = pose?.[i] || b;
    const local = new THREE.Matrix4().compose(new THREE.Vector3(...p.t), new THREE.Quaternion(...p.q), new THREE.Vector3(...(p.s || b.s)));
    out[i] = (b.parent < 0 ? arm.clone() : out[b.parent].clone()).multiply(local);
  });
  return out;
}

/** One animation of a retarget GLB sampled evenly: per bone index {q:[...], t:[...]} */
function readClip(doc, skel, fps, from = 0, to = Infinity) {
  const anim = doc.getRoot().listAnimations()[0];
  if (!anim) return null;
  const byName = new Map(skel.bones.map((b, i) => [b.name, i]));
  let end = 0;
  const chans = [];
  for (const c of anim.listChannels()) {
    const bone = byName.get(safeName(c.getTargetNode().getName())), kind = c.getTargetPath();
    if (bone === undefined || (kind !== 'rotation' && kind !== 'translation')) continue;
    const input = c.getSampler().getInput(), output = c.getSampler().getOutput();
    end = Math.max(end, input.getScalar(input.getCount() - 1));
    chans.push({ bone, kind, input, output });
  }
  to = Math.min(to, end);
  const count = Math.max(2, Math.round((to - from) * fps) + 1);
  const times = Array.from({ length: count }, (_, k) => from + ((to - from) * k) / (count - 1));
  const tracks = skel.bones.map(() => ({}));
  const a = new THREE.Quaternion(), b = new THREE.Quaternion(), va = new THREE.Vector3(), vb = new THREE.Vector3();
  for (const { bone, kind, input, output } of chans) {
    const n = input.getCount(), values = [];
    let k = 0;
    for (const t of times) {
      while (k < n - 2 && input.getScalar(k + 1) <= t) k++;
      const t0 = input.getScalar(k), t1 = input.getScalar(Math.min(k + 1, n - 1));
      const f = t1 > t0 ? Math.min(1, Math.max(0, (t - t0) / (t1 - t0))) : 0;
      if (kind === 'rotation') {
        a.fromArray(output.getElement(k, [])); b.fromArray(output.getElement(Math.min(k + 1, n - 1), []));
        values.push(a.slerp(b, f).normalize().toArray());
      } else {
        va.fromArray(output.getElement(k, [])); vb.fromArray(output.getElement(Math.min(k + 1, n - 1), []));
        values.push(va.lerp(vb, f).toArray());
      }
    }
    tracks[bone][kind === 'rotation' ? 'q' : 't'] = values;
  }
  return { times: times.map((t) => t - from), duration: to - from, tracks };
}

/** Blend the end of a clip into its first frame so it loops without a jump. */
function closeLoop(clip, blend) {
  const n = clip.times.length, a = new THREE.Quaternion(), b = new THREE.Quaternion(), va = new THREE.Vector3(), vb = new THREE.Vector3();
  for (const tr of clip.tracks) {
    for (let k = 0; k < n; k++) {
      const w = (clip.times[k] - (clip.duration - blend)) / blend;
      if (w <= 0) continue;
      const s = Math.min(1, w); const f = s * s * (3 - 2 * s);
      if (tr.q) tr.q[k] = a.fromArray(tr.q[k]).slerp(b.fromArray(tr.q[0]), f).toArray();
      if (tr.t) tr.t[k] = va.fromArray(tr.t[k]).lerp(vb.fromArray(tr.t[0]), f).toArray();
    }
  }
}

/** Remove travel: the root joints stay at their rest place and the hips keep only their bob. */
function runInPlace(clip, skel, hip, keepSway, keepTravel) {
  const n = clip.times.length;
  // root joints: no translation of their own
  skel.bones.forEach((b, i) => { if (b.parent < 0 && clip.tracks[i].t) delete clip.tracks[i].t; });
  const tr = clip.tracks[hip];
  if (!tr.t || keepTravel) return 0;                               // e.g. a fall keeps its own path
  // hips: work in world space (Y up), take out the straight-line drift in X and Z
  const parentWorld = worldMatrices(skel)[skel.bones[hip].parent] || new THREE.Matrix4().fromArray(skel.armature);
  const inv = parentWorld.clone().invert();
  const world = tr.t.map((t) => new THREE.Vector3(...t).applyMatrix4(parentWorld));
  const rest = new THREE.Vector3(...skel.bones[hip].t).applyMatrix4(parentWorld);
  const drift = Math.hypot(world[n - 1].x - world[0].x, world[n - 1].z - world[0].z);
  world.forEach((w, k) => {
    const f = k / (n - 1);
    const x = w.x - (world[0].x + (world[n - 1].x - world[0].x) * f), z = w.z - (world[0].z + (world[n - 1].z - world[0].z) * f);
    w.x = rest.x + (keepSway ? x : 0); w.z = rest.z + (keepSway ? z : 0);
  });
  tr.t = world.map((w) => w.applyMatrix4(inv).toArray());
  return drift;
}

/**
 * A new clip: the legs and hips of `base`, with the upper body (everything from the waist up)
 * held in the pose `pose`, turned so the head looks straight ahead. The upper body keeps its direction in the
 * world whatever the hips do, so the aim stays steady while the legs run.
 */
function composeAim(base, pose, skel, hip, yaw, opt = {}) {
  const find = (re) => skel.bones.findIndex((b) => re.test(b.name));
  const handR = find(/^r_?hand$/i), handL = find(/^l_?hand$/i);
  // the upper body starts at the child of the hips that the hands hang from
  let waist = handR;
  while (waist >= 0 && skel.bones[waist].parent !== hip) waist = skel.bones[waist].parent;
  const upper = skel.bones.map((b, i) => { let k = i; while (k >= 0 && k !== waist) k = skel.bones[k].parent; return k === waist; });
  const armQ = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().fromArray(skel.armature));
  const quat = (a) => new THREE.Quaternion(a[0], a[1], a[2], a[3]);
  const worldQ = (local) => { const out = []; skel.bones.forEach((b, i) => { out[i] = (b.parent < 0 ? armQ.clone() : out[b.parent].clone()).multiply(local[i]); }); return out; };

  const aimLocal = skel.bones.map((b, i) => quat(pose.tracks[i].q ? pose.tracks[i].q[0] : b.q));
  const aimWorld = worldQ(aimLocal);
  // where the aim pose points, against where the character faces
  const mats = worldMatrices(skel, skel.bones.map((b, i) => ({ t: i === hip && pose.tracks[i].t ? pose.tracks[i].t[0] : b.t, q: aimLocal[i].toArray(), s: b.s })));
  const at = (i) => new THREE.Vector3().setFromMatrixPosition(mats[i]);
  const ahead = -yaw * RAD;                                        // raw-space heading of "forward"
  // the head looks at the target: how far its gaze has turned from the bind pose is how far the
  // pose aims away from straight ahead
  const head = find(/^head$/i), restWorld = worldQ(skel.bones.map((b) => quat(b.q)));
  const gaze = new THREE.Vector3(Math.sin(ahead), 0, Math.cos(ahead)).applyQuaternion(aimWorld[head].clone().multiply(restWorld[head].clone().invert()));
  let off = Math.atan2(gaze.x, gaze.z) - ahead;
  off = Math.atan2(Math.sin(off), Math.cos(off));
  if (opt.aimYaw !== undefined) off = opt.aimYaw * RAD;            // or a hand-set correction
  const fix = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -off + (opt.turn || 0) * RAD);
  // optionally straighten the torso: lean back about the character's sideways axis
  if (opt.lean) fix.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(Math.cos(ahead + off), 0, -Math.sin(ahead + off)), -opt.lean * RAD));
  const waistWorld = fix.multiply(aimWorld[waist]);

  const n = base.times.length;
  const tracks = skel.bones.map((b, i) => {
    if (upper[i] && i !== waist) return { q: [aimLocal[i].toArray()] };
    const src = base.tracks[i];
    return { q: src.q ? src.q.map((c) => c.slice()) : undefined, t: src.t ? src.t.map((c) => c.slice()) : undefined };
  });
  tracks[waist] = { q: [] };
  for (let k = 0; k < n; k++) {
    const local = skel.bones.map((b, i) => quat(base.tracks[i].q ? base.tracks[i].q[k] : b.q));
    const hipWorld = worldQ(local)[skel.bones[waist].parent];
    tracks[waist].q.push(hipWorld.invert().multiply(waistWorld).normalize().toArray());
  }
  return { clip: { times: base.times.slice(), duration: base.duration, tracks }, off: off / RAD };
}

function clipText(name, clip, skel, hip) {
  const lines = [];
  clip.tracks.forEach((tr, i) => {
    const b = skel.bones[i];
    if (tr.q) {
      for (let k = 1; k < tr.q.length; k++) {                      // keep neighbouring keys on the same side
        const p = tr.q[k - 1], c = tr.q[k];
        if (p[0] * c[0] + p[1] * c[1] + p[2] * c[2] + p[3] * c[3] < 0) for (let j = 0; j < 4; j++) c[j] = -c[j];
      }
      const still = tr.q.every((c) => c.every((x, j) => Math.abs(x - tr.q[0][j]) < 4e-4));
      const atRest = still && Math.abs(tr.q[0][0] * b.q[0] + tr.q[0][1] * b.q[1] + tr.q[0][2] * b.q[2] + tr.q[0][3] * b.q[3]) > 1 - 1e-6;
      if (!atRest) lines.push(`{"bone":"${b.name}","path":"quaternion","values":[${(still ? [tr.q[0]] : tr.q).map((c) => c.map((x) => num(x, 4)).join(',')).join(', ')}]}`);
    }
    if (tr.t && i === hip) {
      const still = tr.t.every((c) => c.every((x, j) => Math.abs(x - tr.t[0][j]) < 2e-4));
      const atRest = still && tr.t[0].every((x, j) => Math.abs(x - b.t[j]) < 2e-4);
      if (!atRest) lines.push(`{"bone":"${b.name}","path":"position","values":[${(still ? [tr.t[0]] : tr.t).map((c) => c.map((x) => num(x, 4)).join(',')).join(', ')}]}`);
    }
  });
  return `"${name}": {"duration": ${num(clip.duration, 3)}, "times": [${clip.times.map((t) => num(t, 3)).join(',')}], "tracks": [
${lines.join(',\n')}
]}`;
}

async function convertRig(name, cfg) {
  const dir = path.join(rawDir, name);
  const src = path.join(dir, 'rig.glb');
  if (!fs.existsSync(src)) return null;
  const doc = await io.read(src);
  const prim = onlyPrimitive(doc, name);
  const skel = readSkeleton(doc);
  const find = (re) => skel.bones.findIndex((b) => re.test(b.name));
  const hip = find(/^hips?$/i) >= 0 ? find(/^hips?$/i) : find(/pelvis/i);
  const names = { hand: skel.bones[find(/^r_?hand$/i)]?.name || null, handL: skel.bones[find(/^l_?hand$/i)]?.name || null, head: skel.bones[find(/^head$/i)]?.name || null };

  // bind pose, skinned, to measure the character as it will stand
  const pos = prim.getAttribute('POSITION'), nor = prim.getAttribute('NORMAL');
  const J = prim.getAttribute('JOINTS_0'), W = prim.getAttribute('WEIGHTS_0');
  const n = pos.getCount();
  const world = worldMatrices(skel);
  const skinM = skel.bones.map((b, i) => world[i].clone().multiply(new THREE.Matrix4().fromArray(b.inverse)));
  const P = new Float32Array(n * 3), N = new Float32Array(n * 3), S = new Float32Array(n * 3);
  const v = new THREE.Vector3(), acc = new THREE.Vector3();
  const skinIndex = [], skinWeight = [];
  for (let i = 0; i < n; i++) {
    pos.getElement(i, []).forEach((x, k) => { P[i * 3 + k] = x; });
    nor.getElement(i, []).forEach((x, k) => { N[i * 3 + k] = x; });
    const j = J.getElement(i, []).map((x) => skel.remap[x]), w = W.getElement(i, []);
    const sum = w.reduce((s, x) => s + x, 0) || 1;
    acc.set(0, 0, 0);
    for (let k = 0; k < 4; k++) if (w[k] > 0) acc.addScaledVector(v.fromArray(P, i * 3).applyMatrix4(skinM[j[k]]), w[k] / sum);
    acc.toArray(S, i * 3);
    // weights as 0..255 that add up to 255
    const q = w.map((x) => Math.round((x / sum) * 255));
    q[q.indexOf(Math.max(...q))] += 255 - q.reduce((s, x) => s + x, 0);
    skinIndex.push(j.map((x, k) => (q[k] ? x : 0)).join(',')); skinWeight.push(q.join(','));
  }
  const { min, max, ext } = bounds(S);

  // which way it faces: from the heels to the toes, unless the config says
  let yaw = cfg.yaw;
  if (yaw === undefined) {
    const f = new THREE.Vector3();
    for (const side of ['l', 'r']) {
      const foot = find(new RegExp(`^${side}_?foot$`, 'i')), toe = find(new RegExp(`^${side}_?toe`, 'i'));
      if (foot >= 0 && toe >= 0) f.add(new THREE.Vector3().setFromMatrixPosition(world[toe]).sub(new THREE.Vector3().setFromMatrixPosition(world[foot])));
    }
    yaw = Math.round((-Math.atan2(f.x, f.z) / RAD) / 90) * 90 || 0;      // turn that brings (f.x, f.z) onto +Z
  }
  const scale = 1 / ext[1];
  const hipAt = hip >= 0 ? new THREE.Vector3().setFromMatrixPosition(world[hip]) : new THREE.Vector3((min[0] + max[0]) / 2, 0, (min[2] + max[2]) / 2);
  const off = new THREE.Vector3(-hipAt.x, -min[1], -hipAt.z).applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw * RAD).multiplyScalar(scale);
  const turned = yaw % 180 !== 0;
  const size = [turned ? ext[2] : ext[0], ext[1], turned ? ext[0] : ext[2]].map((e) => +(e * scale).toFixed(3));

  // clips: the plain ones are cut from Tripo's animations; the "base + upper" ones put the
  // aiming arms and torso of the shoot animation (which kneels) on top of standing or running legs
  // clips: cut from Tripo's animations. 'attack' is one swing out of the long slash animation,
  // 'hit' one flinch out of the long hurt animation, 'death' the fall; 'aim' puts the aiming arms
  // and torso of the shoot animation (which kneels) on top of the standing idle legs.
  const clipDefs = {
    idle: { fps: 8, from: 0, to: 4, blend: 0.6, loop: true },
    run: { fps: 20, loop: true, blend: 0.12, inPlace: true },
    attack: { source: 'slash', fps: 20, from: 0.9, to: 2.7, inPlace: true },
    hit: { source: 'hurt', fps: 15, from: 0, to: 0.9, inPlace: true },
    death: { source: 'fall', fps: 15, travel: true },
    aim: { base: 'idle', upper: 'shoot', at: 6 },
    ...(cfg.clipDefs || {}),
    // PROBE=1 adds the whole source animations, for choosing the windows above in tools/preview.html
    ...(process.env.PROBE ? { slashFull: { source: 'slash', fps: 10, inPlace: true }, hurtFull: { source: 'hurt', fps: 10, inPlace: true }, shootFull: { source: 'shoot', fps: 10, inPlace: true } } : {}),
  };
  const sources = {};
  for (const file of fs.readdirSync(dir).filter((f) => /^anim_\w+\.glb$/.test(f)).sort()) {
    const adoc = await io.read(path.join(dir, file));
    const askel = readSkeleton(adoc);
    if (askel.bones.length !== skel.bones.length || askel.bones.some((b, i) => b.name !== skel.bones[i].name)) { console.warn(name, file, 'has a different skeleton: skipped'); continue; }
    sources[file.slice(5, -4)] = adoc;
  }
  const made = {};
  for (const [clipName, def] of Object.entries(clipDefs)) {
    const adoc = sources[def.source || clipName];
    if (!def || def.base || !adoc) continue;
    const clip = readClip(adoc, skel, def.fps || 15, def.from || 0, def.to ?? Infinity);
    if (!clip) continue;
    const drift = runInPlace(clip, skel, hip, !def.inPlace || def.sway !== false, def.travel);
    if (def.loop && def.blend) closeLoop(clip, def.blend);
    made[clipName] = clip;
    console.log(' ', name, clipName, clip.duration.toFixed(2), 's', clip.times.length, 'keys, drift', drift.toFixed(3));
  }
  for (const [clipName, def] of Object.entries(clipDefs)) {
    if (!def || !def.base || !made[def.base] || !sources[def.upper]) continue;
    const pose = readClip(sources[def.upper], skel, 30, def.at, def.at + 0.1);
    const { clip, off } = composeAim(made[def.base], pose, skel, hip, yaw, { ...cfg.aim, ...def });
    made[clipName] = clip;
    console.log(' ', name, clipName, clip.duration.toFixed(2), 's', clip.times.length, 'keys, aim was', off.toFixed(0), 'degrees off ahead');
  }
  const clips = [], durations = {};
  for (const clipName of Object.keys(clipDefs)) {
    if (!made[clipName]) continue;
    clips.push(clipText(clipName, made[clipName], skel, hip));
    durations[clipName] = +made[clipName].duration.toFixed(3);
  }

  const { texture, bytes: texBytes } = await writeTexture(prim, name, cfg.tex);
  const g = geometryText(P, N, prim.getAttribute('TEXCOORD_0'), prim.getIndices());
  const text = `{
"format": "hexmarch-rig-1",
"name": "${name}",
"units": "position = min + value / 65535 * size, normal = value / 127, uv = value / 65535 (v runs down), skinWeight = value / 255; quaternions are x,y,z,w",
${g.head}
"texture": ${JSON.stringify(texture)},
"fit": {"scale": ${num(scale, 5)}, "yaw": ${yaw}, "offset": ${JSON.stringify(r5(off.toArray()))}, "size": ${JSON.stringify(size)}},
"names": ${JSON.stringify(names)},
"armature": ${JSON.stringify(r5(skel.armature))},
"bones": [
${skel.bones.map((b) => `{"name":"${b.name}","parent":${b.parent},"t":${JSON.stringify(r5(b.t))},"q":${JSON.stringify(r5(b.q))},"s":${JSON.stringify(r5(b.s))},"inverse":${JSON.stringify(r5(b.inverse))}}`).join(',\n')}
],
"clips": {
${clips.join(',\n')}
},
${g.body},
"skinIndex": [
${skinIndex.join(',\n')}
],
"skinWeight": [
${skinWeight.join(',\n')}
]
}
`;
  fs.writeFileSync(path.join(outDir, `${name}.rig.json`), text);
  console.log(name, 'verts', n, 'tris', prim.getIndices().getCount() / 3, 'bones', skel.bones.length, 'yaw', yaw, 'size', size.join(' x '), '->', ((text.length + texBytes) / 1024).toFixed(0), 'KB');
  return { kind: 'rig', size, triangles: prim.getIndices().getCount() / 3, bytes: text.length + texBytes, bones: skel.bones.length, clips: durations, ...names };
}

// ---------------------------------------------------------------------------------------------

fs.mkdirSync(outDir, { recursive: true });
const manifestFile = path.join(outDir, 'manifest.json');
const manifest = fs.existsSync(manifestFile) ? JSON.parse(fs.readFileSync(manifestFile, 'utf8')) : {};
for (const [name, cfg] of Object.entries(ASSETS)) {
  if (only.length && !only.includes(name)) continue;
  let entry = null;
  if (cfg.kind === 'rig') {
    entry = await convertRig(name, cfg);
    if (!entry && fs.existsSync(path.join(rawDir, name, 'model.glb')) && cfg.staticFallback) entry = await convertStatic(name, { fit: 'height', yaw: -90, ...cfg });
  } else entry = await convertStatic(name, cfg);
  if (entry) manifest[name] = entry; else console.log('skip', name);
}
const ordered = Object.fromEntries(Object.keys(ASSETS).filter((k) => manifest[k]).map((k) => [k, manifest[k]]));
fs.writeFileSync(manifestFile, `{\n${Object.entries(ordered).map(([k, v]) => `"${k}": ${JSON.stringify(v)}`).join(',\n')}\n}\n`);
