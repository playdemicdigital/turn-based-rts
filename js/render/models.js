// Loads the models written by tools/convert-models.mjs:
//   assets/models/<name>.mesh.json   a static model: geometry as quantised integers
//   assets/models/<name>.rig.json    a character: the same plus skin weights, bones and clips
//   assets/models/<name>.color.jpg   base colour
// Plain JSON and JPEG on purpose: artifact pages serve binary model files such as .glb only to
// their owner, so a shared link could not load them.
import * as THREE from 'three';

const images = new THREE.TextureLoader();
const IDENTITY = new THREE.Matrix4();

function loadTexture(url) {
  return new Promise((resolve, reject) => {
    images.load(url, (t) => {
      t.flipY = false;                       // UVs follow glTF: v runs down the image
      t.colorSpace = THREE.SRGBColorSpace;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      resolve(t);
    }, undefined, () => reject(new Error(`could not load ${url}`)));
  });
}

async function readJson(url, format) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  const data = await res.json();
  if (data.format !== format) throw new Error(`${url} is not a ${format} file`);
  return data;
}

/** The geometry block shared by both file kinds. */
function buildGeometry(mesh) {
  const n = mesh.vertices;
  const P = new Float32Array(n * 3), N = new Float32Array(n * 3), U = new Float32Array(n * 2);
  const { min, size } = mesh;
  for (let i = 0; i < n * 3; i++) {
    P[i] = min[i % 3] + (mesh.position[i] / 65535) * size[i % 3];
    N[i] = mesh.normal[i] / 127;
  }
  for (let i = 0; i < n * 3; i += 3) {       // renormalise after the 8-bit round trip
    const l = Math.hypot(N[i], N[i + 1], N[i + 2]) || 1;
    N[i] /= l; N[i + 1] /= l; N[i + 2] /= l;
  }
  for (let i = 0; i < n * 2; i++) U[i] = mesh.uv[i] / 65535;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(P, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(U, 2));
  geometry.setIndex(new THREE.BufferAttribute(n > 65535 ? new Uint32Array(mesh.index) : new Uint16Array(mesh.index), 1));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * A static model, normalised by the converter: standing on y = 0, centred in x and z, front
 * facing +Z, its fitted extent 1 unit (weapons: barrel along +Z, 1 unit long, centred).
 * @returns {{ name: string, geometry: THREE.BufferGeometry, map: THREE.Texture | null, size: number[] }}
 */
export async function loadModel(name, dir = 'assets/models/') {
  const mesh = await readJson(`${dir}${name}.mesh.json`, 'hexmarch-mesh-1');
  const map = mesh.texture ? await loadTexture(dir + mesh.texture) : null;
  return { name, geometry: buildGeometry(mesh), map, size: mesh.size.slice() };
}

/**
 * A rigged character. create() makes an independent instance (own bones, mixer and material)
 * that shares the geometry and texture:
 *   root     Group to place, turn and scale: feet on y = 0, 1 unit tall, facing +Z
 *   mesh     the SkinnedMesh
 *   mixer    AnimationMixer; call mixer.update(dt) every frame
 *   actions  one AnimationAction per clip name (idle, run, shoot, …)
 *   hand, handL, head   bones (or null) for attaching things; read their world position
 */
export async function loadRig(name, dir = 'assets/models/') {
  const data = await readJson(`${dir}${name}.rig.json`, 'hexmarch-rig-1');
  const map = data.texture ? await loadTexture(dir + data.texture) : null;
  const geometry = buildGeometry(data);
  const n = data.vertices;
  const weights = new Float32Array(n * 4);
  for (let i = 0; i < n * 4; i++) weights[i] = data.skinWeight[i] / 255;
  geometry.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint16Array(data.skinIndex), 4));
  geometry.setAttribute('skinWeight', new THREE.BufferAttribute(weights, 4));
  const inverses = data.bones.map((b) => new THREE.Matrix4().fromArray(b.inverse));
  const armature = new THREE.Matrix4().fromArray(data.armature);

  const clips = {};
  for (const [clipName, c] of Object.entries(data.clips)) {
    const tracks = c.tracks.map((t) => {
      const width = t.path === 'quaternion' ? 4 : 3;
      const times = t.values.length === width ? [0] : c.times;
      const Track = t.path === 'quaternion' ? THREE.QuaternionKeyframeTrack : THREE.VectorKeyframeTrack;
      return new Track(`${t.bone}.${t.path}`, times, t.values);
    });
    clips[clipName] = new THREE.AnimationClip(clipName, c.duration, tracks);
  }

  function create(material) {
    const root = new THREE.Group();
    root.name = name;
    const fit = new THREE.Group();
    fit.rotation.y = (data.fit.yaw * Math.PI) / 180;
    fit.scale.setScalar(data.fit.scale);
    fit.position.fromArray(data.fit.offset);
    root.add(fit);
    const arm = new THREE.Group();
    armature.decompose(arm.position, arm.quaternion, arm.scale);
    fit.add(arm);
    const bones = data.bones.map((b) => {
      const bone = new THREE.Bone();
      bone.name = b.name;
      bone.position.fromArray(b.t); bone.quaternion.fromArray(b.q); bone.scale.fromArray(b.s);
      return bone;
    });
    data.bones.forEach((b, i) => (b.parent < 0 ? arm : bones[b.parent]).add(bones[i]));
    const mesh = new THREE.SkinnedMesh(geometry, material || new THREE.MeshLambertMaterial({ map }));
    mesh.castShadow = true;
    mesh.frustumCulled = false;              // the bind-pose bounds do not follow the animation
    fit.add(mesh);
    root.updateMatrixWorld(true);
    mesh.bind(new THREE.Skeleton(bones, inverses), IDENTITY);
    const mixer = new THREE.AnimationMixer(root);
    const actions = {};
    for (const [clipName, clip] of Object.entries(clips)) actions[clipName] = mixer.clipAction(clip);
    const bone = (key) => bones.find((b) => b.name === data.names[key]) || null;
    return { root, mesh, mixer, actions, hand: bone('hand'), handL: bone('handL'), head: bone('head') };
  }

  return { name, map, size: data.fit.size.slice(), clips, create };
}

/**
 * Load everything the game needs. A file that fails gives null (and a console warning), so the
 * game can still start without it.
 * @param {{ models?: string[], rigs?: string[] }} lists
 * @param {(fraction: number) => void} onProgress
 */
export async function loadAll({ models = [], rigs = [] }, onProgress = () => {}, dir = 'assets/models/') {
  const out = { models: {}, rigs: {} };
  const total = models.length + rigs.length;
  let done = 0;
  const one = async (bucket, name, load) => {
    try { bucket[name] = await load(name, dir); } catch (err) { bucket[name] = null; console.warn(err.message); }
    onProgress(++done / (total || 1));
  };
  await Promise.all([...models.map((m) => one(out.models, m, loadModel)), ...rigs.map((r) => one(out.rigs, r, loadRig))]);
  return out;
}
