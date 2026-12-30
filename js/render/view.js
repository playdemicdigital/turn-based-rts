// The 3D battle view: renderer, camera with touch controls, the board (world.js), the units
// (actors.js), tile highlights, health bars, effects, and the playback of the rules' events as
// animation. It knows nothing about whose turn it is; js/match.js tells it what to show.
import * as THREE from 'three';
import { UNITS, SKILLS, STATUS, T } from '../sim/data.js';
import { key, dist, toWorld } from '../sim/hex.js';
import { buildWorld, skyTexture, standY, TEAM, TEAM_CSS } from './world.js';
import { Actor } from './actors.js';
import { assets } from './assets.js';

const V = () => new THREE.Vector3();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const ease = (t) => t * t * (3 - 2 * t);

function spriteTexture(draw, size = 64) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
let TEX = null;
function textures() {
  if (TEX) return TEX;
  const glow = spriteTexture((g, s) => { const r = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2); r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.35, 'rgba(255,255,255,0.55)'); r.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = r; g.fillRect(0, 0, s, s); });
  const puff = spriteTexture((g, s) => { const r = g.createRadialGradient(s / 2, s / 2, s * 0.1, s / 2, s / 2, s / 2); r.addColorStop(0, 'rgba(255,255,255,0.9)'); r.addColorStop(0.7, 'rgba(255,255,255,0.35)'); r.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = r; g.fillRect(0, 0, s, s); });
  const star = spriteTexture((g, s) => { g.translate(s / 2, s / 2); g.fillStyle = '#fff'; g.beginPath(); for (let i = 0; i < 10; i++) { const a = (i * Math.PI) / 5, r = i % 2 ? s * 0.18 : s * 0.46; g.lineTo(Math.sin(a) * r, -Math.cos(a) * r); } g.fill(); });
  const plus = spriteTexture((g, s) => { g.fillStyle = '#fff'; g.fillRect(s * 0.4, s * 0.12, s * 0.2, s * 0.76); g.fillRect(s * 0.12, s * 0.4, s * 0.76, s * 0.2); });
  const ringT = spriteTexture((g, s) => { g.strokeStyle = '#fff'; g.lineWidth = s * 0.09; g.beginPath(); g.arc(s / 2, s / 2, s * 0.4, 0, 7); g.stroke(); }, 128);
  TEX = { glow, puff, star, plus, ring: ringT };
  return TEX;
}

export class BattleView {
  /**
   * @param canvas the <canvas> to draw on
   * @param labels an absolutely positioned element over the canvas for health bars and numbers
   * @param opt    {shadows, sfx(name), onTap({q, r, unit})}
   */
  constructor(canvas, labels, opt = {}) {
    this.canvas = canvas; this.labels = labels; this.opt = opt;
    this.sfx = opt.sfx || (() => {});
    this.speed = 1;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.shadowMap.enabled = !!opt.shadows;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(34, 1, 0.5, 220);
    this.cam = { target: V(), dist: 20, minDist: 9, maxDist: 46, pitch: 0.98, yaw: 0, shake: 0, goal: null };
    this.actors = new Map();
    this.bars = new Map();
    this.tweens = [];
    this.particles = [];
    this.floats = [];
    this.fx = new THREE.Group();
    this.units = new THREE.Group();
    this.scene.add(this.units, this.fx);
    this.ray = new THREE.Raycaster();
    this.clock = new THREE.Clock();
    this.frameMs = 16;
    this.alive = true;
    this._pointers = new Map();
    this._bindInput();
    this.resize();
    this._loop = this._loop.bind(this);
    requestAnimationFrame(this._loop);
  }

  // -------------------------------------------------------------------------------------------
  // setting up a battle
  // -------------------------------------------------------------------------------------------
  load(state, me = 0) {
    this.clearBoard();
    this.state = state; this.me = me;
    const flip = me === 1;
    this.cam.yaw = flip ? Math.PI : 0;
    this.world = buildWorld(state, assets, { shadows: !!this.opt.shadows, flip });
    this.scene.add(this.world.group);
    const th = this.world.theme;
    this.scene.background = this._sky = skyTexture(th.sky);
    this.scene.fog = new THREE.Fog(th.fog, 46, 120);
    // lights
    this.lights = new THREE.Group();
    const hemi = new THREE.HemisphereLight(0xf2f8ff, 0x8f9a78, 1.75);
    const sun = new THREE.DirectionalLight(0xfff1d6, 2.9);
    const c = this.world.center, R = state.map.radius * 1.75 + 3;
    // the sun stands behind and to the left of the board as the player sees it, so shadows fall
    // towards the camera instead of hiding behind the things that cast them
    sun.position.set(c.x - R * 1.0 * (flip ? -1 : 1), R * 1.02, c.z - R * 0.5 * (flip ? -1 : 1));
    sun.target.position.copy(c);
    if (this.opt.shadows) {
      sun.castShadow = true;
      sun.shadow.mapSize.set(2048, 2048);
      const sc = sun.shadow.camera;
      sc.left = -R; sc.right = R; sc.top = R; sc.bottom = -R; sc.near = 1; sc.far = R * 4;
      sc.updateProjectionMatrix();
      sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.03;
    }
    this.lights.add(hemi, sun, sun.target);
    this.scene.add(this.lights);
    // highlight layers
    this._buildLayers(state.map.tiles.length);
    for (const u of state.units) this._addActor(u);
    for (const b of state.buildings) if (b.kind === 'keep') this._addBar(`b${b.id}`, b.owner, null);
    // camera starts on the player's own side
    const mine = state.units.filter((u) => u.owner === me);
    const start = V();
    for (const u of mine) start.add(this.world.place(u.q, u.r));
    if (mine.length) start.multiplyScalar(1 / mine.length); else start.copy(c);
    this.resize();
    // on a tall screen the whole depth of the board fits: look at a point nearer the middle so
    // the player's own side sits in the lower part of the picture, above the buttons
    if (state.mode === 'conquest') start.lerp(c, 0.4);
    else { start.lerp(c, 0.86); start.z += (flip ? -1 : 1) * (this.width < this.height ? 0.6 : 1.4); }
    this.cam.target.copy(start);
    this.cam.dist = this._homeDist();
    const box = this.world.box;
    this.bounds = { minX: box.min.x, maxX: box.max.x, minZ: box.min.z, maxZ: box.max.z };
    this.resize();
  }

  /**
   * A comfortable starting distance. A skirmish map is shown whole from front to back; a conquest
   * map is too big for that on a phone, so it starts on the player's own side.
   */
  _homeDist() {
    const tall = this.width < this.height;
    if (this.state?.mode === 'conquest' || !this.world) return tall ? 27 : 29;
    const depth = this.world.box.max.z - this.world.box.min.z;
    // ground depth in view per unit of distance for the two lens settings, and the share of the
    // screen that the HUD leaves free
    return Math.max(18, Math.min(40, depth / (tall ? 0.62 : 0.7) / (tall ? 1.05 : 0.77)));
  }

  clearBoard() {
    if (this.world) { this.scene.remove(this.world.group); this.world.dispose(); this.world = null; }
    if (this.lights) { this.scene.remove(this.lights); this.lights = null; }
    if (this._sky) { this._sky.dispose(); this._sky = null; }
    for (const a of this.actors.values()) { this.units.remove(a.root); a.dispose(); }
    this.actors.clear();
    for (const b of this.bars.values()) b.el.remove();
    this.bars.clear();
    for (const p of this.particles) this.fx.remove(p.obj);
    this.particles.length = 0;
    for (const f of this.floats) f.el.remove();
    this.floats.length = 0;
    // whoever waits for an animation must not wait for ever: finish them all, and tell a
    // playback in progress (see play) that its board is gone
    this.generation = (this.generation || 0) + 1;
    const waiting = this.tweens.splice(0);
    for (const tw of waiting) tw.done();
    if (this.layers) { for (const l of Object.values(this.layers)) { this.scene.remove(l.mesh); l.mesh.geometry.dispose(); l.mesh.material.dispose(); l.mesh.dispose(); } this.layers = null; }
  }

  dispose() {
    this.alive = false;
    this.clearBoard();
    this._unbind?.();
    this.renderer.dispose();
  }

  resize() {
    const w = this.canvas.clientWidth || window.innerWidth, h = this.canvas.clientHeight || window.innerHeight;
    this.width = w; this.height = h;
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // a tall phone screen sees less to the sides: widen the lens a little
    this.camera.fov = w < h ? 44 : 34;
    this.camera.updateProjectionMatrix();
  }

  _addActor(u) {
    const a = new Actor(u, assets, { shadows: !!this.opt.shadows });
    this.world.place(u.q, u.r, a.root.position);
    if (u.owner === -1) a.root.rotation.y = this.cam.yaw;
    this.units.add(a.root);
    this.actors.set(u.id, a);
    this._addBar(`u${u.id}`, u.owner, a);
    this._paintBar(a);
    return a;
  }

  // -------------------------------------------------------------------------------------------
  // health bars and floating numbers (DOM, so the text stays sharp)
  // -------------------------------------------------------------------------------------------
  _addBar(id, owner, actor) {
    const el = document.createElement('div');
    el.className = `ubar t${owner < 0 ? 'n' : owner}${actor && actor.hero ? ' hero' : ''}`;
    el.innerHTML = '<i></i><b><u></u></b><span></span>';
    this.labels.appendChild(el);
    this.bars.set(id, { el, actor, lv: el.children[0], fill: el.children[1].firstChild, st: el.children[2], shown: true });
  }
  _paintBar(a) {
    const bar = this.bars.get(`u${a.id}`);
    if (!bar) return;
    bar.fill.style.width = `${Math.max(0, Math.min(100, (a.hp / a.maxHp) * 100))}%`;
    bar.lv.textContent = a.hero ? a.lvl : a.vet ? '★'.repeat(a.vet) : '';
    bar.lv.style.display = a.hero || a.vet ? '' : 'none';
    bar.st.textContent = a.statuses.map((s) => STATUS[s]?.icon || '').join('');
  }
  _paintKeep(b) {
    const bar = this.bars.get(`b${b.id}`);
    if (bar) bar.fill.style.width = `${Math.max(0, (b.hp / b.maxHp) * 100)}%`;
  }
  /** Copy what the rules say about a unit onto its bar (after a command has fully played). */
  sync(state = this.state) {
    this.state = state;
    for (const u of state.units) {
      const a = this.actors.get(u.id);
      if (!a) continue;
      a.hp = u.hp; a.maxHp = u.maxHp; a.vet = u.vet || 0; a.statuses = u.st.map((s) => s.id);
      a.ready = u.owner === state.current && !u.acted && !u.st.some((s) => s.id === 'stun') && state.winner === null;
      a.q = u.q; a.r = u.r;
      this._paintBar(a);
    }
    for (const b of state.buildings) { if (b.kind === 'keep') this._paintKeep(b); this.world.setOwner(b.id, b.owner); }
  }

  floatText(pos, text, cls = '') {
    const el = document.createElement('div');
    el.className = `float ${cls}`;
    el.innerHTML = `<span>${text}</span>`;
    this.labels.appendChild(el);
    this.floats.push({ el, pos: pos.clone(), t: 0, life: 1.1 });
  }

  _project(pos, out) {
    out.copy(pos).project(this.camera);
    return { x: (out.x * 0.5 + 0.5) * this.width, y: (-out.y * 0.5 + 0.5) * this.height, ok: out.z < 1 && out.z > -1 };
  }

  // -------------------------------------------------------------------------------------------
  // tile highlights
  // -------------------------------------------------------------------------------------------
  _buildLayers(count) {
    const fill = new THREE.CircleGeometry(0.95, 6); fill.rotateZ(Math.PI / 6); fill.rotateX(-Math.PI / 2);
    const edge = new THREE.RingGeometry(0.8, 0.95, 6, 1); edge.rotateZ(Math.PI / 6); edge.rotateX(-Math.PI / 2);
    const dot = new THREE.CircleGeometry(0.16, 12); dot.rotateX(-Math.PI / 2);
    const make = (geo, color, opacity, order) => {
      const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
      const mesh = new THREE.InstancedMesh(geo.clone(), mat, count);
      mesh.count = 0; mesh.renderOrder = order; mesh.frustumCulled = false;
      this.scene.add(mesh);
      return { mesh, base: opacity };
    };
    this.layers = {
      reach: make(fill, 0xc9ecff, 0.2, 3), reachEdge: make(edge, 0xffffff, 0.5, 4),
      threat: make(fill, 0xff8a66, 0.16, 3),
      danger: make(fill, 0xff4a2a, 0.3, 3),                 // the ground a monster strikes at the end of a round
      attack: make(fill, 0xff3b2f, 0.34, 5), attackEdge: make(edge, 0xff7a6b, 0.95, 6),
      strikeEdge: make(edge, 0xff8a70, 0.75, 6),
      skill: make(fill, 0xb07bff, 0.26, 5), skillEdge: make(edge, 0xdcc2ff, 0.85, 6),
      ally: make(fill, 0x4ee08a, 0.28, 5), allyEdge: make(edge, 0xa6ffcb, 0.85, 6),
      area: make(fill, 0xffa53a, 0.5, 7),
      select: make(edge, 0xffe45c, 1, 8),
      path: make(dot, 0xffe45c, 0.95, 9),
      cursor: make(edge, 0xffffff, 1, 10),
    };
    fill.dispose(); edge.dispose(); dot.dispose();
  }

  /** Show tiles in a highlight layer: name is reach | threat | danger | attack | skill | ally | area | select | path | cursor. */
  highlight(name, tiles = []) {
    if (!this.layers) return;
    const m = new THREE.Matrix4();
    for (const n of [name, `${name}Edge`]) {
      const layer = this.layers[n];
      if (!layer) continue;
      let i = 0;
      for (const t of tiles) {
        const q = t.q ?? t[0], r = t.r ?? t[1];
        const tile = this.world.tile(q, r);
        if (!tile) continue;
        const [x, z] = toWorld(q, r);
        m.makeTranslation(x, standY(tile) + (tile.t === T.BRIDGE ? 0.12 : 0.075), z);
        layer.mesh.setMatrixAt(i++, m);
      }
      layer.mesh.count = i;
      layer.mesh.instanceMatrix.needsUpdate = true;
    }
  }
  clearHighlights(keepSelect = false) {
    if (!this.layers) return;
    for (const [name, l] of Object.entries(this.layers)) if (!(keepSelect && name === 'select')) l.mesh.count = 0;
  }

  // -------------------------------------------------------------------------------------------
  // camera and input
  // -------------------------------------------------------------------------------------------
  _groundPoint(clientX, clientY, out = V()) {
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.ray.setFromCamera(ndc, this.camera);
    const o = this.ray.ray.origin, d = this.ray.ray.direction;
    const t = d.y !== 0 ? -o.y / d.y : 0;
    return out.set(o.x + d.x * t, 0, o.z + d.z * t);
  }

  /** The tile (and unit on it) under a point of the screen. */
  pick(clientX, clientY) {
    if (!this.world) return null;
    const rect = this.canvas.getBoundingClientRect();
    const px = clientX - rect.left, py = clientY - rect.top;
    // a tap near a unit's body picks that unit, even when the tile under the finger is another one
    const tmp = V(), p = V();
    let best = null, bestD = 30 * Math.max(0.6, 20 / this.cam.dist);
    for (const a of this.actors.values()) {
      if (a.dead) continue;
      p.copy(a.root.position); p.y += a.height * 0.5;
      const s = this._project(p, tmp);
      const d = Math.hypot(s.x - px, s.y - py);
      if (s.ok && d < bestD) { best = a; bestD = d; }
    }
    if (best) return { q: best.q, r: best.r, unit: best.id };
    const ndc = new THREE.Vector2((px / rect.width) * 2 - 1, -(py / rect.height) * 2 + 1);
    this.ray.setFromCamera(ndc, this.camera);
    const hit = this.ray.intersectObject(this.world.pick, false)[0];
    if (!hit) return null;
    const tile = this.world.pickTile[hit.faceIndex];
    return tile ? { q: tile.q, r: tile.r, unit: null } : null;
  }

  _bindInput() {
    const c = this.canvas;
    const P = this._pointers;
    let moved = 0, downAt = 0, grab = null, pinch = 0, startDist = 0;
    const down = (e) => {
      c.setPointerCapture?.(e.pointerId);
      P.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (P.size === 1) { moved = 0; downAt = performance.now(); grab = this._groundPoint(e.clientX, e.clientY); this.cam.goal = null; } else if (P.size === 2) {
        const [a, b] = [...P.values()];
        pinch = Math.hypot(a.x - b.x, a.y - b.y); startDist = this.cam.dist; moved = 99;
      }
    };
    const move = (e) => {
      const p = P.get(e.pointerId);
      if (!p) return;
      moved += Math.abs(e.clientX - p.x) + Math.abs(e.clientY - p.y);
      p.x = e.clientX; p.y = e.clientY;
      if (P.size === 1 && grab && moved > 9) {
        const now = this._groundPoint(e.clientX, e.clientY);
        this.cam.target.x += grab.x - now.x; this.cam.target.z += grab.z - now.z;
        this._clampCam(); this._placeCamera();
      } else if (P.size === 2 && pinch > 0) {
        const [a, b] = [...P.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        this.cam.dist = Math.max(this.cam.minDist, Math.min(this.cam.maxDist, startDist * (pinch / Math.max(20, d))));
      }
    };
    const up = (e) => {
      const had = P.has(e.pointerId);
      P.delete(e.pointerId);
      if (!had) return;
      if (P.size === 0 && moved <= 9 && performance.now() - downAt < 600 && e.type === 'pointerup') {
        const hit = this.pick(e.clientX, e.clientY);
        this.opt.onTap?.(hit);
      }
      if (P.size === 1) { const [a] = [...P.values()]; grab = this._groundPoint(a.x, a.y); moved = 99; }
    };
    const wheel = (e) => { e.preventDefault(); this.cam.dist = Math.max(this.cam.minDist, Math.min(this.cam.maxDist, this.cam.dist * (e.deltaY > 0 ? 1.1 : 0.9))); };
    c.addEventListener('pointerdown', down); c.addEventListener('pointermove', move);
    c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
    c.addEventListener('wheel', wheel, { passive: false });
    this._unbind = () => { c.removeEventListener('pointerdown', down); c.removeEventListener('pointermove', move); c.removeEventListener('pointerup', up); c.removeEventListener('pointercancel', up); c.removeEventListener('wheel', wheel); };
  }

  _clampCam() {
    const b = this.bounds;
    if (!b) return;
    this.cam.target.x = Math.max(b.minX, Math.min(b.maxX, this.cam.target.x));
    this.cam.target.z = Math.max(b.minZ, Math.min(b.maxZ, this.cam.target.z));
  }
  _placeCamera() {
    const { target, dist: d, pitch, yaw } = this.cam;
    const sx = this.cam.shake > 0 ? (Math.random() - 0.5) * this.cam.shake : 0, sy = this.cam.shake > 0 ? (Math.random() - 0.5) * this.cam.shake : 0;
    this.camera.position.set(target.x + Math.sin(yaw) * Math.cos(pitch) * d + sx, Math.sin(pitch) * d + sy, target.z + Math.cos(yaw) * Math.cos(pitch) * d);
    this.camera.lookAt(target.x + sx, 0.4 + sy, target.z);
  }
  /**
   * Bring a tile into the part of the screen that the HUD leaves free. The camera moves only as
   * far as it must; `centre` puts the tile in the middle of that area instead.
   */
  focus(q, r, centre = false) {
    if (!this.world) return;
    this._placeCamera();
    this.camera.updateMatrixWorld();
    const p = this.world.place(q, r);
    const s = this._project(p, V());
    const tall = this.width < this.height;
    const left = this.width * 0.1, right = this.width * 0.9, top = this.height * (tall ? 0.2 : 0.24), bottom = this.height * (tall ? 0.72 : 0.74);
    let x = Math.max(left, Math.min(right, s.x)), y = Math.max(top, Math.min(bottom, s.y));
    if (centre) { x = (left + right) / 2; y = (top + bottom) / 2; }
    if (s.ok && Math.abs(x - s.x) < 1 && Math.abs(y - s.y) < 1) return;
    // where the ground is under the wanted screen point: slide the camera by the difference
    const rect = this.canvas.getBoundingClientRect();
    const g = this._groundPoint(rect.left + x, rect.top + y);
    this.cam.goal = V().set(this.cam.target.x + (p.x - g.x), 0, this.cam.target.z + (p.z - g.z));
  }
  shake(amount = 0.25) { this.cam.shake = Math.max(this.cam.shake, amount); }

  // -------------------------------------------------------------------------------------------
  // frame loop
  // -------------------------------------------------------------------------------------------
  _loop() {
    if (!this.alive) return;
    requestAnimationFrame(this._loop);
    const raw = Math.min(0.1, this.clock.getDelta());
    if (document.hidden || !this.world || this.paused) return;
    this.frameMs += (raw * 1000 - this.frameMs) * 0.05;
    // a phone that cannot keep up gets a lighter picture
    if (this.frameMs > 30 && this.pixelRatio > 1 && (this._slow = (this._slow || 0) + raw) > 3) { this.pixelRatio = Math.max(1, this.pixelRatio - 0.5); this._slow = 0; this.frameMs = 16; this.resize(); }
    const dt = raw * this.speed;
    for (let i = this.tweens.length - 1; i >= 0; i--) {
      const tw = this.tweens[i];
      tw.t += dt;
      const k = Math.min(1, tw.t / tw.dur);
      tw.fn(k);
      if (k >= 1) { this.tweens.splice(i, 1); tw.done(); }
    }
    for (const a of this.actors.values()) a.update(dt);
    for (const [id, a] of this.actors) if (a.gone) { this.units.remove(a.root); a.dispose(); this.actors.delete(id); }
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.t += dt;
      if (p.t >= p.life) { this.fx.remove(p.obj); p.obj.material?.dispose?.(); p.obj.geometry?.dispose?.(); this.particles.splice(i, 1); continue; }
      p.step(p.t / p.life, dt);
    }
    if (this.cam.goal) {
      this.cam.target.lerp(this.cam.goal, 1 - Math.exp(-raw * 7));
      if (this.cam.target.distanceTo(this.cam.goal) < 0.05) this.cam.goal = null;
      this._clampCam();
    }
    if (this.cam.shake > 0) this.cam.shake = Math.max(0, this.cam.shake - raw * 0.9);
    this._placeCamera();
    this.world.update(raw);
    // pulse the highlight layers a little
    const pulse = 0.85 + Math.sin(performance.now() * 0.006) * 0.15;
    for (const n of ['attackEdge', 'skillEdge', 'allyEdge', 'cursor', 'select', 'area']) this.layers[n].mesh.material.opacity = this.layers[n].base * pulse;
    this.renderer.render(this.scene, this.camera);
    this._placeLabels(raw);
  }

  _placeLabels(dt) {
    const tmp = V(), p = V();
    const scale = Math.max(0.6, Math.min(1.15, 20 / this.cam.dist));
    for (const [id, bar] of this.bars) {
      let show = true;
      if (bar.actor) {
        const a = bar.actor;
        if (a.dead) { if (bar.shown) { bar.el.style.display = 'none'; bar.shown = false; } if (a.gone) { bar.el.remove(); this.bars.delete(id); } continue; }
        p.copy(a.root.position); p.y += a.height + 0.32;
      } else {
        const b = this.state.buildings.find((x) => `b${x.id}` === id);
        if (!b || b.hp <= 0) show = false; else { this.world.place(b.q, b.r, p); p.y += 2.5; }
      }
      const s = this._project(p, tmp);
      show = show && s.ok && s.x > -40 && s.x < this.width + 40 && s.y > -20 && s.y < this.height + 20;
      if (show !== bar.shown) { bar.el.style.display = show ? '' : 'none'; bar.shown = show; }
      if (show) bar.el.style.transform = `translate(${s.x.toFixed(1)}px,${s.y.toFixed(1)}px) translate(-50%,-100%) scale(${scale.toFixed(2)})`;
    }
    for (let i = this.floats.length - 1; i >= 0; i--) {
      const f = this.floats[i];
      f.t += dt;
      if (f.t >= f.life) { f.el.remove(); this.floats.splice(i, 1); continue; }
      const s = this._project(f.pos, tmp);
      const k = f.t / f.life;
      f.el.style.transform = `translate(${s.x.toFixed(1)}px,${(s.y - k * 46).toFixed(1)}px) translate(-50%,-50%) scale(${(k < 0.15 ? 0.6 + k * 4 : 1.2 - k * 0.25).toFixed(2)})`;
      f.el.style.opacity = k > 0.7 ? ((1 - k) / 0.3).toFixed(2) : '1';
    }
  }

  // -------------------------------------------------------------------------------------------
  // effects
  // -------------------------------------------------------------------------------------------
  tween(dur, fn) { return new Promise((done) => { if (dur <= 0) { fn(1); done(); } else this.tweens.push({ t: 0, dur, fn, done }); }); }
  pause(seconds) { return this.tween(seconds, () => {}); }

  burst(pos, o = {}) {
    const tex = textures()[o.tex || 'glow'];
    const n = o.count || 8;
    for (let i = 0; i < n; i++) {
      const mat = new THREE.SpriteMaterial({ map: tex, color: o.color ?? 0xffffff, transparent: true, depthWrite: false, blending: o.add === false ? THREE.NormalBlending : THREE.AdditiveBlending });
      const s = new THREE.Sprite(mat);
      s.position.copy(pos);
      const a = Math.random() * 6.28, up = o.up ?? 1.6, sp = (o.speed ?? 1.8) * (0.5 + Math.random() * 0.7);
      const vel = V().set(Math.cos(a) * sp, up * (0.4 + Math.random() * 0.8), Math.sin(a) * sp);
      const size = (o.size ?? 0.35) * (0.6 + Math.random() * 0.8);
      s.scale.setScalar(size);
      this.fx.add(s);
      this.particles.push({ obj: s, t: 0, life: (o.life ?? 0.55) * (0.7 + Math.random() * 0.6), step: (k, dt) => { vel.y -= (o.gravity ?? 3) * dt; s.position.addScaledVector(vel, dt); mat.opacity = 1 - k; s.scale.setScalar(size * (1 + k * (o.grow ?? 0.6))); } });
    }
  }
  ringFx(pos, color, radius = 1.6, life = 0.5) {
    const geo = new THREE.RingGeometry(0.82, 1, 40); geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    const m = new THREE.Mesh(geo, mat);
    m.position.copy(pos); m.position.y += 0.12;
    this.fx.add(m);
    this.particles.push({ obj: m, t: 0, life, step: (k) => { m.scale.setScalar(0.2 + ease(k) * radius); mat.opacity = 0.9 * (1 - k); } });
  }
  pillar(pos, color, life = 0.45) {
    const geo = new THREE.CylinderGeometry(0.28, 0.42, 7, 12, 1, true); geo.translate(0, 3.5, 0);
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.8, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    const m = new THREE.Mesh(geo, mat);
    m.position.copy(pos);
    this.fx.add(m);
    this.particles.push({ obj: m, t: 0, life, step: (k) => { mat.opacity = 0.8 * (1 - k); m.scale.set(1 + k, 1, 1 + k); } });
  }
  bolt(a, b, color = 0xcdbcff) {
    for (let n = 0; n < 3; n++) {
      const pts = [];
      const steps = 7;
      for (let i = 0; i <= steps; i++) {
        const p = V().lerpVectors(a, b, i / steps);
        if (i > 0 && i < steps) { p.x += (Math.random() - 0.5) * 0.45; p.y += (Math.random() - 0.5) * 0.45; p.z += (Math.random() - 0.5) * 0.45; }
        pts.push(p);
      }
      const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false });
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), mat);
      this.fx.add(line);
      this.particles.push({ obj: line, t: 0, life: 0.2 + n * 0.05, step: (k) => { mat.opacity = k < 0.5 ? 1 : 2 - k * 2; } });
    }
    this.burst(b, { color, count: 6, size: 0.4, speed: 1.2, life: 0.3 });
  }
  /** Fly something from a to b. kind: arrow | orb | fire | bomb | shot. Resolves on arrival. */
  projectile(a, b, kind = 'arrow') {
    const d = a.distanceTo(b);
    const lobbed = kind === 'bomb' || kind === 'rock' || kind === 'bone';
    const dur = kind === 'shot' ? 0.08 : 0.12 + d * (lobbed ? 0.075 : 0.04);
    const arc = kind === 'bomb' ? 1.6 + d * 0.12 : lobbed ? 0.9 + d * 0.1 : kind === 'arrow' ? 0.3 + d * 0.06 : 0.15;
    let obj;
    if (kind === 'arrow') {
      obj = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.7, 5).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xf2e6c8 }));
    } else if (kind === 'bomb') {
      obj = new THREE.Mesh(new THREE.SphereGeometry(0.17, 10, 8), new THREE.MeshLambertMaterial({ color: 0x24242a }));
    } else if (kind === 'rock') {
      obj = new THREE.Mesh(new THREE.DodecahedronGeometry(0.2, 0), new THREE.MeshLambertMaterial({ color: 0x8a8f99, flatShading: true }));
    } else if (kind === 'bone') {
      obj = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.42, 6), new THREE.MeshLambertMaterial({ color: 0xe9e2cf }));
    } else {
      const color = kind === 'fire' ? 0xff8a2a : kind === 'shot' ? 0xfff2b0 : 0x8fd0ff;
      obj = new THREE.Sprite(new THREE.SpriteMaterial({ map: textures().glow, color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
      obj.scale.setScalar(kind === 'fire' ? 0.9 : 0.55);
    }
    this.fx.add(obj);
    const prev = a.clone();
    return this.tween(dur, (k) => {
      obj.position.lerpVectors(a, b, k);
      obj.position.y += Math.sin(k * Math.PI) * arc;
      if (obj.isMesh && kind === 'arrow') obj.lookAt(obj.position.clone().add(obj.position.clone().sub(prev).normalize()));
      if (kind === 'rock' || kind === 'bone') { obj.rotation.x = k * 9; obj.rotation.z = k * 6; }        // tumbling through the air
      if (kind === 'fire' && Math.random() < 0.6) this.burst(obj.position, { color: 0xff6a1a, count: 1, size: 0.3, speed: 0.3, life: 0.25, up: 0.2 });
      prev.copy(obj.position);
    }).then(() => { this.fx.remove(obj); obj.material.dispose(); obj.geometry?.dispose?.(); });
  }

  _chest(a) { const p = a.root.position.clone(); p.y += a.height * 0.6; return p; }
  _head(a) { const p = a.root.position.clone(); p.y += a.height + 0.1; return p; }

  // -------------------------------------------------------------------------------------------
  // playing back what the rules say happened
  // -------------------------------------------------------------------------------------------
  /** Animate a list of events from sim/game.js apply(). Resolves when the last one has played. */
  async play(events, state) {
    if (state) this.state = state;
    const generation = this.generation;
    for (let i = 0; i < events.length; i++) {
      if (!this.alive || !this.world || this.generation !== generation) return;
      try { await this._event(events[i], events, i); } catch (err) { console.warn('event playback', events[i]?.e, err); }
    }
  }

  async _event(e, list, i) {
    const A = (id) => this.actors.get(id);
    switch (e.e) {
      case 'move': {
        const a = A(e.u);
        if (!a) break;
        this.focus(e.path[e.path.length - 1][0], e.path[e.path.length - 1][1]);
        a.setMode('run');
        this.sfx(a.def.mounted ? 'move_mount' : 'move');
        const stepDur = a.def.mounted ? 0.15 : 0.2;
        for (const [q, r] of e.path) {
          const from = a.root.position.clone(), to = this.world.place(q, r);
          a.face(to.x - from.x, to.z - from.z);
          await this.tween(stepDur, (k) => { a.root.position.lerpVectors(from, to, k); if (to.y !== from.y) a.root.position.y += Math.sin(k * Math.PI) * 0.18; });
          a.q = q; a.r = r;
        }
        a.setMode('idle');
        break;
      }
      case 'attack': {
        const a = A(e.u);
        if (!a) break;
        let to;
        if (e.b !== undefined) { const b = this.state.buildings.find((x) => x.id === e.b); to = this.world.place(b.q, b.r); to.y += 0.9; } else { const d = A(e.target); if (!d) break; to = this._chest(d); }
        this.focus(a.q, a.r);
        await this._strike(a, to);
        break;
      }
      case 'hit': {
        const d = A(e.u), a = A(e.a);
        if (!d) break;
        if (e.counter && a && !a.dead) { await this._strike(a, this._chest(d), true); }
        if (e.fx === 'chain') await this.pause(0.05);
        d.hp = e.hp; d.hurt(); this._paintBar(d);
        const pos = this._chest(d);
        this.burst(pos, { color: e.crit ? 0xffe066 : 0xffffff, count: e.crit ? 14 : 8, size: e.crit ? 0.4 : 0.28, speed: 2.4, life: 0.35 });
        this.floatText(this._head(d), `${e.crit ? '<b>' : ''}-${e.dmg}${e.crit ? '!</b>' : ''}`, `dmg${e.crit ? ' crit' : ''}${d.owner === this.me ? ' mine' : ''}`);
        this.sfx(e.crit ? 'attack_heavy' : 'hit');
        if (e.crit) this.shake(0.18);
        // let a run of hits from one skill ripple instead of landing all at once
        const next = list[i + 1];
        await this.pause(next && (next.e === 'hit' || next.e === 'death') ? 0.1 : 0.22);
        break;
      }
      case 'bhit': {
        const b = this.state.buildings.find((x) => x.id === e.b);
        const node = this.world.buildings.get(e.b);
        if (!b || !node) break;
        const pos = this.world.place(b.q, b.r); pos.y += 1;
        this.burst(pos, { tex: 'puff', color: 0xcbb89a, count: 10, size: 0.5, speed: 1.6, life: 0.6, add: false });
        this.floatText(pos.clone().setY(pos.y + 1.4), `-${e.dmg}`, 'dmg');
        this.sfx(e.destroyed ? 'build_destroy' : 'build_hit');
        this.shake(e.destroyed ? 0.5 : 0.12);
        const bar = this.bars.get(`b${e.b}`);
        if (bar) bar.fill.style.width = `${Math.max(0, (e.hp / b.maxHp) * 100)}%`;
        const base = node.position.x;
        await this.tween(0.2, (k) => { node.position.x = base + Math.sin(k * 30) * 0.05 * (1 - k); });
        if (e.destroyed) {
          for (let n = 0; n < 5; n++) this.burst(pos, { tex: 'puff', color: 0x8d7f73, count: 8, size: 0.9, speed: 2.2, life: 1.1, add: false, up: 2.2 });
          const y0 = node.position.y;
          await this.tween(1.1, (k) => { node.position.y = y0 - k * 2.2; node.rotation.z = k * 0.25; });
          node.visible = false;
        }
        break;
      }
      case 'death': {
        const a = A(e.u);
        if (!a) break;
        this.sfx(a.def.voice === 'orc' ? 'death_orc' : a.def.voice === 'monster' ? 'death_monster' : a.def.voice === 'stone' ? 'death_stone' : 'death_human');
        const t = a.die();
        this.burst(a.root.position.clone().setY(a.root.position.y + 0.2), { tex: 'puff', color: 0xd8d2c4, count: 6, size: 0.5, speed: 0.9, life: 0.7, add: false, up: 0.6 });
        await this.pause(Math.min(0.55, t));
        break;
      }
      case 'heal': {
        const a = A(e.u);
        if (!a) break;
        a.hp = e.hp; this._paintBar(a);
        this.floatText(this._head(a), `+${e.amt}`, 'heal');
        this.burst(this._chest(a), { tex: 'plus', color: 0x6dff9c, count: 5, size: 0.22, speed: 0.5, up: 1.6, gravity: -0.5, life: 0.7 });
        this.sfx('heal');
        await this.pause(0.12);
        break;
      }
      case 'tick': {
        const a = A(e.u);
        if (!a) break;
        a.hp = e.hp; this._paintBar(a); a.flash = 0.6;
        this.floatText(this._head(a), `-${e.amt}`, 'poison');
        this.burst(this._chest(a), { color: 0x7bdc4a, count: 5, size: 0.2, speed: 0.6, life: 0.5 });
        this.sfx('poison');
        await this.pause(0.18);
        break;
      }
      case 'status': {
        const a = A(e.u);
        if (!a) break;
        if (!a.statuses.includes(e.id)) a.statuses.push(e.id);
        this._paintBar(a);
        const s = STATUS[e.id];
        this.floatText(this._head(a).setY(this._head(a).y + 0.3), `${s.icon} ${s.name}`, s.bad ? 'bad' : 'good');
        if (e.id === 'stun') this.burst(this._head(a), { tex: 'star', color: 0xffe066, count: 5, size: 0.22, speed: 0.9, life: 0.6 });
        await this.pause(0.08);
        break;
      }
      case 'statusEnd': { const a = A(e.u); if (a) { a.statuses = a.statuses.filter((s) => s !== e.id); this._paintBar(a); } break; }
      case 'skill': await this._skill(e, list, i); break;
      case 'leap': {
        const a = A(e.u);
        if (!a) break;
        const from = a.root.position.clone(), to = this.world.place(e.q, e.r);
        a.face(to.x - from.x, to.z - from.z);
        this.focus(e.q, e.r);
        await this.tween(0.42, (k) => { a.root.position.lerpVectors(from, to, k); a.root.position.y += Math.sin(k * Math.PI) * 2.2; });
        a.q = e.q; a.r = e.r;
        this.ringFx(to, 0xffb060, 2.2, 0.5); this.shake(0.3);
        this.burst(to, { tex: 'puff', color: 0xc9b392, count: 12, size: 0.5, speed: 2.4, life: 0.6, add: false, up: 0.8 });
        break;
      }
      case 'blink': {
        const a = A(e.u);
        if (!a) break;
        this.burst(this._chest(a), { tex: 'puff', color: 0x7a5cff, count: 12, size: 0.5, speed: 1.2, life: 0.45 });
        await this.tween(0.12, (k) => { a.body.scale.setScalar(a.height * (1 - k * 0.9)); });
        this.world.place(e.q, e.r, a.root.position);
        a.q = e.q; a.r = e.r;
        this.focus(e.q, e.r);
        this.burst(this._chest(a), { tex: 'puff', color: 0x7a5cff, count: 12, size: 0.5, speed: 1.2, life: 0.45 });
        await this.tween(0.12, (k) => { a.body.scale.setScalar(a.height * (0.1 + k * 0.9)); });
        break;
      }
      case 'arc': {
        const from = A(e.from), to = A(e.to);
        const p0 = from ? this._chest(from) : this.world.place(e.fq, e.fr).setY(0.7);
        if (to) { this.bolt(p0, this._chest(to)); this.sfx('lightning'); }
        await this.pause(0.12);
        break;
      }
      case 'spawn': {
        const a = this._addActor(e.unit);
        a.ready = false;
        this.focus(e.unit.q, e.unit.r);
        this.sfx(e.respawn ? 'horn' : 'recruit');
        this.ringFx(a.root.position, a.owner >= 0 ? TEAM[a.owner] : 0xffffff, 1.4, 0.45);
        this.burst(this._chest(a), { tex: 'puff', color: 0xffffff, count: 10, size: 0.45, speed: 1.4, life: 0.5, add: false });
        await this.tween(0.25, (k) => { a.body.scale.setScalar(a.height * (0.2 + 0.8 * ease(k) + Math.sin(k * Math.PI) * 0.15)); });
        break;
      }
      case 'capture': {
        const b = this.state.buildings.find((x) => x.id === e.b);
        if (!b) break;
        this.world.setOwner(e.b, e.owner);
        const pos = this.world.place(b.q, b.r);
        this.ringFx(pos, TEAM[e.owner], 2.4, 0.7);
        this.burst(pos.clone().setY(pos.y + 1), { tex: 'star', color: 0xffe066, count: 12, size: 0.28, speed: 2, life: 0.8 });
        this.floatText(pos.clone().setY(pos.y + 1.8), `Captured! +${e.gold}🪙`, 'good');
        this.sfx('capture');
        await this.pause(0.4);
        break;
      }
      case 'loot': {
        const mesh = this.world.removeChest(e.q, e.r);
        const pos = this.world.place(e.q, e.r);
        this.burst(pos.clone().setY(pos.y + 0.5), { tex: 'star', color: 0xffd34d, count: 16, size: 0.26, speed: 2.4, life: 0.9, up: 2.6 });
        this.floatText(pos.clone().setY(pos.y + 1.6), e.gold ? `Chest! +${e.gold}🪙` : 'Chest!', 'good');
        this.sfx('chest_open');
        void mesh;
        await this.pause(0.35);
        break;
      }
      case 'gold': { const pos = this.world.place(e.q, e.r); this.floatText(pos.setY(pos.y + 1.2), `+${e.amt}🪙`, 'gold'); this.sfx('coins'); break; }
      case 'income': {
        const keep = this.state.buildings.find((b) => b.kind === 'keep' && b.owner === e.p);
        if (keep && e.p === this.me) { const pos = this.world.place(keep.q, keep.r); this.floatText(pos.setY(pos.y + 2.9), `+${e.amt}🪙`, 'gold'); this.sfx('coins'); }
        break;
      }
      case 'vet': {
        const a = A(e.u);
        if (!a) break;
        a.vet = e.vet; a.maxHp = e.maxHp; a.hp = e.hp; this._paintBar(a);
        this.floatText(this._head(a), 'Veteran ★', 'good');
        this.burst(this._chest(a), { tex: 'star', color: 0xffe066, count: 8, size: 0.24, speed: 1.2, life: 0.7, up: 2 });
        this.sfx('star');
        break;
      }
      case 'volley': {
        const b = this.state.buildings.find((x) => x.id === e.b), d = A(e.u);
        if (!b || !d) break;
        const from = this.world.place(b.q, b.r); from.y += 2;
        this.focus(d.q, d.r);
        this.sfx('attack_bow');
        await this.projectile(from, this._chest(d), 'arrow');
        d.hp = e.hp; d.hurt(); this._paintBar(d);
        this.floatText(this._head(d), `-${e.dmg}`, `dmg${d.owner === this.me ? ' mine' : ''}`);
        this.sfx('arrow_hit');
        await this.pause(0.15);
        break;
      }
      default: break;
    }
  }

  /** One unit strikes at a point: turn, swing or shoot, and wait for the blow to land. */
  async _strike(a, to, quick = false) {
    a.faceTo(to);
    const far = a.root.position.distanceTo(to) > 2.3;
    const kind = a.def.kind;
    // a monster that cannot reach its victim throws something at it: a rock or a bone
    const thrown = far && kind === 'melee' && a.def.monster ? (a.type === 'golem' ? 'rock' : 'bone') : null;
    const ranged = !!thrown || (kind !== 'melee' && (far || kind === 'magic'));
    const { impact, total } = a.attack(kind === 'ranged');
    if (!ranged) this.sfx(a.def.sfx);
    await this.pause(quick ? impact * 0.7 : impact);
    if (thrown) {
      this.sfx('move');
      await this.projectile(this._head(a), to, thrown);
      this.sfx(thrown === 'rock' ? 'build_hit' : 'hit');
    } else if (ranged) {
      const from = this._chest(a);
      this.sfx(a.def.sfx);
      await this.projectile(from, to, a.type === 'engineer' ? 'shot' : kind === 'magic' ? 'orb' : 'arrow');
      if (a.type === 'engineer') this.burst(from, { tex: 'puff', color: 0xdddddd, count: 4, size: 0.4, speed: 0.5, life: 0.4, add: false });
      if (kind === 'ranged') this.sfx('arrow_hit');
    }
    const rest = Math.max(0, total - impact);
    this.pause(rest).then(() => { if (!a.dead && a.mode === 'attack') { a.mode = ''; a.setMode('idle'); } });
  }

  async _skill(e, list) {
    const a = this.actors.get(e.u);
    if (!a) return;
    const def = SKILLS[e.s];
    const here = a.root.position.clone();
    const there = this.world.place(e.q, e.r);
    this.focus(e.q, e.r);
    this.floatText(this._head(a).setY(this._head(a).y + 0.45), def.name, 'skill');
    if (def.target !== 'self') a.faceTo(there);
    const teamColor = a.owner >= 0 ? TEAM[a.owner] : 0xffffff;
    const mid = there.clone().setY(there.y + 0.7);
    const from = this._chest(a);
    const ranged = ['piercing_shot', 'snare_shot', 'powder_keg'].includes(e.s);
    const leaping = e.s === 'war_leap' || e.s === 'shadowstep';
    if (!leaping) { const { impact } = a.attack(ranged); await this.pause(Math.min(impact, 0.45)); this.pause(0.5).then(() => { if (!a.dead && a.mode === 'attack') { a.mode = ''; a.setMode('idle'); } }); }
    this.sfx(def.sfx);
    switch (def.fx) {
      case 'bash': this.burst(mid, { tex: 'star', color: 0xffffff, count: 10, size: 0.3, speed: 2.2, life: 0.5 }); this.shake(0.2); break;
      case 'rally': this.ringFx(here, 0xffd966, 4.2, 0.7); this.burst(from, { tex: 'star', color: 0xffd966, count: 10, size: 0.24, speed: 1.6, life: 0.8, up: 2.4 }); await this.pause(0.25); break;
      case 'totem': this.ringFx(here, 0xff5a3a, 4.2, 0.7); this.pillar(here, 0xff6a3a, 0.6); await this.pause(0.25); break;
      case 'entrench': this.ringFx(here, 0xd9b074, 1.8, 0.5); this.burst(here, { tex: 'puff', color: 0xb8a078, count: 10, size: 0.5, speed: 1.6, life: 0.6, add: false, up: 0.5 }); break;
      case 'pierce': {
        const end = e.area.length ? this.world.place(e.area[e.area.length - 1][0], e.area[e.area.length - 1][1]).setY(from.y) : mid;
        this.bolt(from, end, 0xfff2a8);
        await this.projectile(from, end, 'arrow');
        break;
      }
      case 'snare': await this.projectile(from, mid, 'arrow'); this.burst(mid, { color: 0x66dd66, count: 10, size: 0.3, speed: 1.6, life: 0.5 }); break;
      case 'fireball':
        await this.projectile(from, mid, 'fire');
        this.burst(mid, { color: 0xff7a1a, count: 22, size: 0.7, speed: 3, life: 0.6 }); this.burst(mid, { tex: 'puff', color: 0x554433, count: 8, size: 0.8, speed: 1, life: 0.9, add: false, up: 1.6 });
        this.ringFx(there, 0xff9a3a, 2.9, 0.5); this.shake(0.4);
        break;
      case 'bomb':
        await this.projectile(from, mid, 'bomb');
        this.burst(mid, { color: 0xffc04a, count: 22, size: 0.75, speed: 3.2, life: 0.6 }); this.burst(mid, { tex: 'puff', color: 0x444444, count: 10, size: 0.9, speed: 1.2, life: 1, add: false, up: 1.8 });
        this.ringFx(there, 0xffd27a, 2.9, 0.5); this.shake(0.45);
        break;
      case 'frost': this.ringFx(here, 0x9fe8ff, 2.9, 0.6); for (const [q, r] of e.area) this.burst(this.world.place(q, r).setY(0.4), { color: 0xbff2ff, count: 4, size: 0.3, speed: 1, life: 0.6, up: 1.4 }); this.shake(0.15); await this.pause(0.15); break;
      case 'heal': this.pillar(there, 0x8dffb0, 0.6); this.burst(mid, { tex: 'plus', color: 0x8dffb0, count: 8, size: 0.24, speed: 0.6, up: 1.8, gravity: -0.5, life: 0.8 }); await this.pause(0.15); break;
      case 'smite': this.pillar(there, 0xffe58a, 0.55); this.burst(mid, { tex: 'star', color: 0xffe58a, count: 10, size: 0.3, speed: 2, life: 0.5 }); this.shake(0.2); await this.pause(0.12); break;
      case 'cleave': this.burst(mid, { color: 0xff6a4a, count: 14, size: 0.36, speed: 2.8, life: 0.4 }); this.shake(0.22); break;
      case 'venom': this.burst(mid, { color: 0x7bdc4a, count: 12, size: 0.3, speed: 1.6, life: 0.5 }); break;
      case 'lightning': this.bolt(from, mid); this.shake(0.15); await this.pause(0.1); break;
      default: break;
    }
    void teamColor; void list;
  }
}
