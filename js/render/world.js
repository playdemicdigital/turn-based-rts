// Builds the 3D battlefield for a game state: a floating island of hexagon columns with grass
// tops and rock sides, water, trees, rocks, bridges, buildings with flags, chests, sky and clouds.
// Everything is laid out from the map data and a hash of the tile coordinates, so both players of
// an online match see the same island.
import * as THREE from 'three';
import { T, BANNERS } from '../sim/data.js';
import { key, neighbors, DIRS, toWorld, dist } from '../sim/hex.js';
import { hashInts } from '../sim/rng.js';

export const LEVEL_H = 0.55;            // how much higher a plateau stands
export const BED_Y = -0.5;              // river bed
export const WATER_Y = -0.2;            // water surface
export const BRIDGE_Y = 0.1;            // where a unit stands on a bridge
export const TEAM = [0x3d9bff, 0xff5a3a];
export const TEAM_CSS = ['#3d9bff', '#ff5a3a'];
export const NEUTRAL = 0xcfd6e2;

// colours are written as they should look on screen (sRGB) and turned into the renderer's
// linear values by lin()
const lin = (hex) => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };
const THEMES = {
  meadow: { grass: lin(0x6dbb3c), high: lin(0x86c948), wood: lin(0x4c9a36), tree: 0xffffff, sky: ['#3f93e6', '#a5d6f7', '#f8ecc6'], fog: 0xcfe6f2 },
  autumn: { grass: lin(0x9fb446), high: lin(0xb6c050), wood: lin(0x86993c), tree: 0xffb866, sky: ['#5b9bd8', '#c2dcee', '#fbe3b4'], fog: 0xe6dcc6 },
  highland: { grass: lin(0x5cb05e), high: lin(0x74c06c), wood: lin(0x3f9250), tree: 0xdaf5e4, sky: ['#3688d6', '#9fd0ee', '#e6f0d8'], fog: 0xc8e2ea },
};
const EARTH = lin(0x8d623f), BANK = lin(0x7d6a4c), ROCKC = lin(0x6f6877), DEEP = lin(0x30364f), BED = lin(0x8f7f5c);

const rnd = (q, r, salt) => (hashInts(q * 7 + 131, r * 13 + 71, salt) % 10000) / 10000;

/** The height a unit's feet are at on a tile. */
export function standY(tile) {
  if (!tile) return 0;
  if (tile.t === T.BRIDGE) return BRIDGE_Y;
  if (tile.t === T.WATER) return BED_Y;
  return tile.h >= 2 ? LEVEL_H : 0;
}
const groundY = (tile) => (tile.t === T.WATER || tile.t === T.BRIDGE ? BED_Y : tile.h >= 2 ? LEVEL_H : 0);

function canvasTexture(size, draw) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** A light, painterly ground texture; the tile colours are multiplied over it. */
function paintedGround() {
  const t = canvasTexture(256, (g, s) => {
    g.fillStyle = '#e9efe2'; g.fillRect(0, 0, s, s);
    let seed = 7;
    const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 420; i++) {
      const x = r() * s, y = r() * s, len = 6 + r() * 16, a = -1.2 + r() * 0.5, light = r() > 0.45;
      g.strokeStyle = light ? `rgba(255,255,255,${0.1 + r() * 0.16})` : `rgba(70,110,60,${0.05 + r() * 0.1})`;
      g.lineWidth = 1.5 + r() * 2.5; g.lineCap = 'round';
      for (const [ox, oy] of [[0, 0], [s, 0], [-s, 0], [0, s], [0, -s]]) { g.beginPath(); g.moveTo(x + ox, y + oy); g.lineTo(x + ox + Math.cos(a) * len, y + oy + Math.sin(a) * len); g.stroke(); }
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

export function skyTexture(stops) {
  const c = document.createElement('canvas');
  c.width = 4; c.height = 256;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, stops[0]); grad.addColorStop(0.55, stops[1]); grad.addColorStop(1, stops[2]);
  g.fillStyle = grad; g.fillRect(0, 0, 4, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function cloudTexture() {
  return canvasTexture(128, (g, s) => {
    for (const [x, y, r] of [[40, 70, 30], [64, 56, 36], [90, 72, 28], [60, 80, 34]]) {
      const grad = g.createRadialGradient(x, y, 2, x, y, r);
      grad.addColorStop(0, 'rgba(255,255,255,0.95)'); grad.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grad; g.fillRect(0, 0, s, s);
    }
  });
}

/**
 * @param state  the game state (map, buildings, chests, players)
 * @param assets {models: {name: {geometry, map, size}}} loaded static models
 * @param opt    {shadows: boolean, groundMap?: THREE.Texture}
 */
export function buildWorld(state, assets, opt = {}) {
  const map = state.map;
  const theme = THEMES[map.theme] || THEMES.meadow;
  const group = new THREE.Group();
  const index = new Map(map.tiles.map((t) => [key(t.q, t.r), t]));
  const at = (q, r) => index.get(key(q, r));
  const disposables = [];
  const keep = (x) => { disposables.push(x); return x; };

  // ---- corners: every tile corner gets a small height wobble shared with its neighbours ----
  const corner = (i) => { const a = (Math.PI / 180) * (60 * i + 30); return [Math.cos(a), Math.sin(a)]; };
  const CORNERS = [0, 1, 2, 3, 4, 5].map(corner);
  const wobble = (x, z) => ((hashInts(Math.round(x * 100), Math.round(z * 100), 5) % 1000) / 1000 - 0.5) * 0.09;

  // ---- ground: tops and sides ----
  const topPos = [], topCol = [], topUv = [], topIdx = [];
  const sidePos = [], sideCol = [], sideIdx = [];
  const waterPos = [], waterIdx = [];
  const pickPos = [], pickIdx = [];
  const pickTile = [];                                   // triangle index / 4 -> tile
  const col = new THREE.Color();
  let cx = 0, cz = 0;
  for (const t of map.tiles) { const [x, z] = toWorld(t.q, t.r); cx += x / map.tiles.length; cz += z / map.tiles.length; }
  const depthOf = (t) => { const d = dist(0, 0, t.q, t.r) / map.radius; return 1.3 + 3.4 * (1 - d * d) + rnd(t.q, t.r, 3) * 0.7; };

  for (const t of map.tiles) {
    const [x, z] = toWorld(t.q, t.r);
    const y = groundY(t);
    const wet = t.t === T.WATER || t.t === T.BRIDGE;
    const baseCol = wet ? BED : t.t === T.FOREST ? theme.wood : t.h >= 2 ? theme.high : theme.grass;
    const tint = 0.9 + rnd(t.q, t.r, 1) * 0.2;
    // top: a fan of six triangles around the centre
    const base = topPos.length / 3;
    topPos.push(x, y, z); topCol.push(baseCol[0] * tint, baseCol[1] * tint, baseCol[2] * tint); topUv.push(x * 0.21, z * 0.21);
    const cy = [];
    for (let i = 0; i < 6; i++) {
      const px = x + CORNERS[i][0], pz = z + CORNERS[i][1];
      const py = y + (wet ? 0 : wobble(px, pz));
      cy.push(py);
      const shade = tint * (0.9 + rnd(Math.round(px * 10), Math.round(pz * 10), 2) * 0.14);
      topPos.push(px, py, pz); topCol.push(baseCol[0] * shade, baseCol[1] * shade, baseCol[2] * shade); topUv.push(px * 0.21, pz * 0.21);
    }
    for (let i = 0; i < 6; i++) topIdx.push(base, base + 1 + ((i + 1) % 6), base + 1 + i);
    // a flat copy at standing height for tap picking
    const pb = pickPos.length / 3, sy = standY(t);
    pickPos.push(x, sy, z);
    for (let i = 0; i < 6; i++) pickPos.push(x + CORNERS[i][0], sy, z + CORNERS[i][1]);
    for (let i = 0; i < 6; i++) { pickIdx.push(pb, pb + 1 + ((i + 1) % 6), pb + 1 + i); pickTile.push(t); }
    // water surface over wet tiles
    if (wet) {
      const wb = waterPos.length / 3;
      waterPos.push(x, WATER_Y, z);
      for (let i = 0; i < 6; i++) waterPos.push(x + CORNERS[i][0], WATER_Y, z + CORNERS[i][1]);
      for (let i = 0; i < 6; i++) waterIdx.push(wb, wb + 1 + ((i + 1) % 6), wb + 1 + i);
    }
    // sides: towards a lower neighbour, or down the outside of the island
    for (let i = 0; i < 6; i++) {
      const [dq, dr] = DIRS[5 - i];
      const n = at(t.q + dq, t.r + dr);
      const j = (i + 1) % 6;
      const ax = x + CORNERS[i][0], az = z + CORNERS[i][1], bx = x + CORNERS[j][0], bz = z + CORNERS[j][1];
      const topA = cy[i], topB = cy[j];
      let botA, botB, outer = false;
      if (n) {
        const ny = groundY(n);
        if (ny >= y - 0.01) continue;
        botA = ny + (n.t === T.WATER || n.t === T.BRIDGE ? 0 : wobble(ax, az)); botB = ny + (n.t === T.WATER || n.t === T.BRIDGE ? 0 : wobble(bx, bz));
      } else { outer = true; botA = -depthOf(t) + wobble(ax, az) * 6; botB = -depthOf(t) + wobble(bx, bz) * 6; }
      const sb = sidePos.length / 3;
      // the outside wall leans in towards the middle of the island as it goes down
      const lean = outer ? 0.42 : 0;
      const lx = (px) => px + (cx - px) * lean, lz = (pz) => pz + (cz - pz) * lean;
      const midA = outer ? (topA + botA) * 0.45 : null;
      const earth = wet ? BANK : EARTH, rock = ROCKC, deep = DEEP;
      const lip = wet ? BANK : [baseCol[0] * 0.6, baseCol[1] * 0.6, baseCol[2] * 0.6];
      if (outer) {
        const midB = (topB + botB) * 0.45;
        sidePos.push(ax, topA, az, bx, topB, bz, ax + (cx - ax) * 0.1, midA, az + (cz - az) * 0.1, bx + (cx - bx) * 0.1, midB, bz + (cz - bz) * 0.1, lx(ax), botA, lz(az), lx(bx), botB, lz(bz));
        sideCol.push(...lip, ...lip, ...rock, ...rock, ...deep, ...deep);
        sideIdx.push(sb, sb + 1, sb + 2, sb + 1, sb + 3, sb + 2, sb + 2, sb + 3, sb + 4, sb + 3, sb + 5, sb + 4);
      } else {
        sidePos.push(ax, topA, az, bx, topB, bz, ax, botA, az, bx, botB, bz);
        sideCol.push(...lip, ...lip, ...earth, ...earth);
        sideIdx.push(sb, sb + 1, sb + 2, sb + 1, sb + 3, sb + 2);
      }
    }
  }
  // faint outline of every tile, following the wobbling corners
  const gridPos = [];
  for (const t of map.tiles) {
    if (t.t === T.WATER || t.t === T.BRIDGE) continue;
    const [x, z] = toWorld(t.q, t.r);
    const y = groundY(t) + 0.02;
    for (let i = 0; i < 6; i++) {
      const j = (i + 1) % 6;
      const ax = x + CORNERS[i][0], az = z + CORNERS[i][1], bx = x + CORNERS[j][0], bz = z + CORNERS[j][1];
      gridPos.push(ax, y + wobble(ax, az), az, bx, y + wobble(bx, bz), bz);
    }
  }
  const gridGeo = keep(new THREE.BufferGeometry());
  gridGeo.setAttribute('position', new THREE.Float32BufferAttribute(gridPos, 3));
  const grid = new THREE.LineSegments(gridGeo, keep(new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.13, depthWrite: false })));
  group.add(grid);

  const geo = (pos, idx, colors, uvs) => {
    const g = keep(new THREE.BufferGeometry());
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    if (colors) g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    if (uvs) g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  };
  const groundMap = opt.groundMap || keep(paintedGround());
  const tops = new THREE.Mesh(geo(topPos, topIdx, topCol, topUv), keep(new THREE.MeshLambertMaterial({ map: groundMap, vertexColors: true })));
  tops.receiveShadow = true;
  const sides = new THREE.Mesh(geo(sidePos, sideIdx, sideCol), keep(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide })));
  sides.receiveShadow = true;
  group.add(tops, sides);
  const pick = new THREE.Mesh(geo(pickPos, pickIdx), new THREE.MeshBasicMaterial({ visible: false }));
  group.add(pick);

  // ---- water ----
  let waterMat = null;
  if (waterPos.length) {
    waterMat = keep(new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { time: { value: 0 } },
      vertexShader: 'varying vec3 w; void main(){ w = (modelMatrix * vec4(position,1.0)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(w,1.0); }',
      fragmentShader: `varying vec3 w; uniform float time;
        void main(){
          float a = sin(w.x*2.3 + time*1.3) * sin(w.z*2.9 - time*1.1);
          float b = sin((w.x+w.z)*5.0 + time*2.0);
          vec3 c = mix(vec3(0.12,0.42,0.78), vec3(0.3,0.68,0.92), 0.5 + 0.5*a);
          c += vec3(0.5) * smoothstep(0.86, 1.0, b*0.5+0.5) * 0.35;
          gl_FragColor = vec4(c, 0.84);
          #include <colorspace_fragment>
        }`,
    }));
    group.add(new THREE.Mesh(geo(waterPos, waterIdx), waterMat));
  }

  // ---- props: one instanced mesh per model ----
  const batches = new Map();
  const dummy = new THREE.Object3D();
  const put = (name, x, y, z, scale, rotY, tintColor) => {
    const m = assets.models[name];
    if (!m) return;
    let b = batches.get(name);
    if (!b) batches.set(name, (b = []));
    dummy.position.set(x, y, z); dummy.rotation.set(0, rotY, 0); dummy.scale.setScalar(scale); dummy.updateMatrix();
    b.push({ matrix: dummy.matrix.clone(), tint: tintColor });
  };
  const isLand = (t) => t && t.t !== T.WATER && t.t !== T.BRIDGE;
  const bridgeNodes = [];
  for (const t of map.tiles) {
    const [x, z] = toWorld(t.q, t.r);
    const y = standY(t);
    if (t.t === T.FOREST) {
      // Trees stand where they hide no unit from the camera: one at the tile's far corner (which
      // lies between the two tiles behind it) and one at each side edge.
      const f = opt.flip ? -1 : 1;
      const spots = [[0, -0.9 * f, 1.15], [0.76, -0.1 * f, 0.9], [-0.76, -0.1 * f, 0.9]];
      spots.forEach(([ox, oz, size], i) => {
        const kind = rnd(t.q, t.r, 30 + i) < (map.theme === 'highland' ? 0.85 : 0.55) ? 'pine' : 'oak';
        const jx = (rnd(t.q, t.r, 10 + i) - 0.5) * 0.16, jz = (rnd(t.q, t.r, 20 + i) - 0.5) * 0.12;
        put(kind, x + ox + jx, y - 0.03, z + oz + jz, size * (0.85 + rnd(t.q, t.r, 40 + i) * 0.3), rnd(t.q, t.r, 50 + i) * 6.28, kind === 'oak' ? theme.tree : 0xffffff);
      });
      if (rnd(t.q, t.r, 60) < 0.5) put('bush', x + (opt.flip ? -0.5 : 0.5), y - 0.02, z + (opt.flip ? -0.35 : 0.35), 0.34, rnd(t.q, t.r, 61) * 6.28);
    } else if (t.t === T.ROCK) {
      if (t.h >= 2 || rnd(t.q, t.r, 70) < 0.3) put('mountain', x, y - 0.08, z, 1.62 + rnd(t.q, t.r, 71) * 0.2, rnd(t.q, t.r, 72) * 6.28);
      else put(rnd(t.q, t.r, 73) < 0.25 ? 'ruin' : 'rock', x, y - 0.05, z, 1.25 + rnd(t.q, t.r, 74) * 0.25, rnd(t.q, t.r, 75) * 6.28);
    } else if (t.t === T.BRIDGE) {
      // lay the deck along the two opposite neighbours that are both dry land
      let ang = 0;
      for (let d = 0; d < 3; d++) {
        const a = at(t.q + DIRS[d][0], t.r + DIRS[d][1]), b = at(t.q - DIRS[d][0], t.r - DIRS[d][1]);
        if (isLand(a) && isLand(b)) { const [ax, az] = toWorld(DIRS[d][0], DIRS[d][1]); ang = -Math.atan2(az, ax); break; }
      }
      const m = assets.models.bridge;
      if (m) {
        const mesh = new THREE.Mesh(m.geometry, keep(new THREE.MeshLambertMaterial({ map: m.map })));
        mesh.position.set(x, BRIDGE_Y - 0.36, z); mesh.rotation.y = ang; mesh.scale.set(2.0, 1.5, 1.7);
        mesh.castShadow = opt.shadows; mesh.receiveShadow = true;
        bridgeNodes.push(mesh); group.add(mesh);
      }
    } else if (t.t === T.GRASS && !state.buildings.some((b) => b.q === t.q && b.r === t.r) && !map.chests.some((c) => c.q === t.q && c.r === t.r)) {
      const roll = rnd(t.q, t.r, 80);
      const back = opt.flip ? 0.5 : -0.5;
      if (roll < 0.1) put('bush', x - 0.55 + rnd(t.q, t.r, 81) * 0.3, y - 0.02, z + back, 0.3 + rnd(t.q, t.r, 82) * 0.12, roll * 60);
      else if (roll < 0.15) put('rock', x + 0.5, y - 0.03, z + back, 0.32, roll * 80);
    }
  }
  for (const [name, list] of batches) {
    const m = assets.models[name];
    const mat = keep(new THREE.MeshLambertMaterial({ map: m.map }));
    const inst = new THREE.InstancedMesh(m.geometry, mat, list.length);
    const c = new THREE.Color();
    list.forEach((it, i) => { inst.setMatrixAt(i, it.matrix); inst.setColorAt(i, c.set(it.tint ?? 0xffffff)); });
    inst.castShadow = !!opt.shadows; inst.receiveShadow = false;
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    group.add(inst);
  }

  // ---- buildings with flags ----
  const buildings = new Map();
  const flagGeo = keep(new THREE.PlaneGeometry(0.46, 0.3, 4, 1));
  flagGeo.translate(0.23, 0, 0);
  const poleGeo = keep(new THREE.CylinderGeometry(0.025, 0.03, 1, 6));
  poleGeo.translate(0, 0.5, 0);
  const poleMat = keep(new THREE.MeshLambertMaterial({ color: 0x6b4a2e }));
  const makeFlag = (owner, height) => {
    const g = new THREE.Group();
    const pole = new THREE.Mesh(poleGeo, poleMat);
    pole.scale.y = height;
    const mat = new THREE.MeshLambertMaterial({ color: owner >= 0 ? TEAM[owner] : NEUTRAL, side: THREE.DoubleSide, emissive: owner >= 0 ? TEAM[owner] : NEUTRAL, emissiveIntensity: 0.25 });
    const cloth = new THREE.Mesh(flagGeo, mat);
    cloth.position.y = height - 0.18;
    cloth.castShadow = !!opt.shadows;
    g.add(pole, cloth);
    g.userData = { cloth, mat, phase: Math.random() * 6 };
    return g;
  };
  for (const b of state.buildings) {
    const t = at(b.q, b.r);
    const [x, z] = toWorld(b.q, b.r);
    const y = standY(t);
    const node = new THREE.Group();
    node.position.set(x, y, z);
    const name = b.kind === 'keep' ? BANNERS[state.players[b.owner].banner].keep : 'village';
    const m = assets.models[name];
    if (m) {
      const mesh = new THREE.Mesh(m.geometry, keep(new THREE.MeshLambertMaterial({ map: m.map })));
      mesh.scale.setScalar(b.kind === 'keep' ? 1.62 : 1.5);
      mesh.position.y = -0.04;
      // strongholds face the middle of the map
      if (b.kind === 'keep') mesh.rotation.y = Math.atan2(cx - x, cz - z);
      mesh.castShadow = !!opt.shadows; mesh.receiveShadow = true;
      node.add(mesh);
      node.userData.mesh = mesh;
    }
    const flag = makeFlag(b.owner, b.kind === 'keep' ? 2.2 : 1.15);
    if (b.kind === 'keep') flag.position.set(0, 0, 0); else flag.position.set(0.62, 0, 0.3);
    node.add(flag);
    node.userData.flag = flag;
    group.add(node);
    buildings.set(b.id, node);
  }

  // ---- chests ----
  const chests = new Map();
  for (const c of state.chests) {
    const m = assets.models.chest;
    if (!m) break;
    const [x, z] = toWorld(c.q, c.r);
    const mesh = new THREE.Mesh(m.geometry, keep(new THREE.MeshLambertMaterial({ map: m.map, emissive: 0xffc04a, emissiveIntensity: 0.12 })));
    mesh.scale.setScalar(c.tier >= 2 ? 0.62 : 0.5);
    mesh.position.set(x, standY(at(c.q, c.r)) + 0.02, z);
    mesh.rotation.y = 0.5;
    mesh.castShadow = !!opt.shadows;
    group.add(mesh);
    chests.set(key(c.q, c.r), mesh);
  }

  // ---- sky dressing: drifting clouds and a few floating rocks ----
  const clouds = [];
  const cloudMat = keep(new THREE.SpriteMaterial({ map: keep(cloudTexture()), transparent: true, opacity: 0.8, depthWrite: false, fog: false }));
  const span = map.radius * 3.4 + 10;
  for (let i = 0; i < 16; i++) {
    const s = new THREE.Sprite(cloudMat);
    const sc = 7 + rnd(i, 1, 90) * 9;
    s.scale.set(sc * 1.8, sc, 1);
    s.position.set(cx + (rnd(i, 2, 91) - 0.5) * span * 2, -3.5 - rnd(i, 3, 92) * 6, cz + (rnd(i, 4, 93) - 0.5) * span * 1.6);
    s.userData.speed = 0.15 + rnd(i, 5, 94) * 0.25;
    clouds.push(s); group.add(s);
  }
  const rockGeo = keep(new THREE.IcosahedronGeometry(1, 0));
  const rockMat = keep(new THREE.MeshLambertMaterial({ color: 0x6f6a78, flatShading: true }));
  const grassCapMat = keep(new THREE.MeshLambertMaterial({ color: new THREE.Color().setRGB(...theme.grass), flatShading: true }));
  const islets = [];
  for (let i = 0; i < 7; i++) {
    const a = rnd(i, 6, 95) * 6.28, d = map.radius * 1.75 + 3 + rnd(i, 7, 96) * 6;
    const g = new THREE.Group();
    const s = 0.5 + rnd(i, 8, 97) * 1.1;
    const body = new THREE.Mesh(rockGeo, rockMat);
    body.scale.set(s, s * 1.5, s); body.position.y = -s * 1.1;
    const cap = new THREE.Mesh(rockGeo, grassCapMat);
    cap.scale.set(s * 1.02, s * 0.32, s * 1.02);
    g.add(body, cap);
    g.position.set(cx + Math.cos(a) * d * 1.15, -1.5 - rnd(i, 9, 98) * 3, cz + Math.sin(a) * d);
    g.userData.phase = rnd(i, 10, 99) * 6.28;
    islets.push(g); group.add(g);
  }

  // extents for the camera
  const box = new THREE.Box3().setFromBufferAttribute(tops.geometry.getAttribute('position'));
  let time = 0;
  void col;

  return {
    group, pick, pickTile, grid, buildings, chests, theme, center: new THREE.Vector3(cx, 0, cz), box,
    tile: at,
    /** Where a unit stands on tile (q, r). */
    place(q, r, target = new THREE.Vector3()) { const [x, z] = toWorld(q, r); return target.set(x, standY(at(q, r)), z); },
    setOwner(id, owner) {
      const node = buildings.get(id);
      if (!node) return;
      const { mat } = node.userData.flag.userData;
      mat.color.set(owner >= 0 ? TEAM[owner] : NEUTRAL); mat.emissive.set(owner >= 0 ? TEAM[owner] : NEUTRAL);
    },
    removeChest(q, r) { const m = chests.get(key(q, r)); if (m) { group.remove(m); chests.delete(key(q, r)); } return m; },
    update(dt) {
      time += dt;
      if (waterMat) waterMat.uniforms.time.value = time;
      for (const c of clouds) { c.position.x += c.userData.speed * dt; if (c.position.x > cx + span) c.position.x = cx - span; }
      for (const g of islets) g.position.y += Math.sin(time * 0.5 + g.userData.phase) * 0.002;
      for (const node of buildings.values()) {
        const f = node.userData.flag.userData;
        f.cloth.rotation.y = Math.sin(time * 2.2 + f.phase) * 0.35;
      }
      for (const m of chests.values()) { m.rotation.y += dt * 0.6; m.position.y += Math.sin(time * 2.4) * 0.0012; }
    },
    dispose() {
      for (const d of disposables) d.dispose?.();
      group.traverse((o) => { if (o.isInstancedMesh) o.dispose(); });
    },
  };
}
