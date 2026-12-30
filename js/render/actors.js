// One Actor per unit on the board: its 3D model (a rigged character with animation clips, or a
// static model that is moved by code, like the mounted units), the team ring under its feet and
// the small animations of walking, striking, flinching and falling.
import * as THREE from 'three';
import { UNITS } from '../sim/data.js';
import { TEAM, NEUTRAL } from './world.js';

export const UNIT_SCALE = 1.14;
const ringGeo = new THREE.RingGeometry(0.5, 0.64, 40);
ringGeo.rotateX(-Math.PI / 2);
const discGeo = new THREE.CircleGeometry(0.5, 32);
discGeo.rotateX(-Math.PI / 2);

export class Actor {
  /**
   * @param unit   a unit of the game state (copied values are kept for the display)
   * @param assets {rigs, models} as loaded by render/models.js
   */
  constructor(unit, assets, opt = {}) {
    this.id = unit.id; this.type = unit.type; this.owner = unit.owner;
    this.q = unit.q; this.r = unit.r;
    this.hp = unit.hp; this.maxHp = unit.maxHp; this.lvl = unit.lvl; this.hero = unit.hero; this.vet = unit.vet || 0;
    this.statuses = unit.st.map((s) => s.id);
    this.def = UNITS[unit.type];
    this.height = this.def.h * UNIT_SCALE;
    this.root = new THREE.Group();
    this.body = new THREE.Group();
    this.root.add(this.body);
    this.dead = false;
    this.time = Math.random() * 10;
    this.ready = true;                                   // can still act this turn (ring brightness)

    const color = unit.owner >= 0 ? TEAM[unit.owner] : NEUTRAL;
    this.ringMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.95, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    this.discMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.22, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    this.ring = new THREE.Mesh(ringGeo, this.ringMat);
    this.disc = new THREE.Mesh(discGeo, this.discMat);
    this.ring.position.y = 0.05; this.disc.position.y = 0.045;
    this.ring.renderOrder = 2; this.disc.renderOrder = 1;
    this.root.add(this.disc, this.ring);

    const rig = assets.rigs[unit.type], model = assets.models[unit.type];
    if (rig) {
      this.material = new THREE.MeshLambertMaterial({ map: rig.map, emissive: 0xffffff, emissiveMap: rig.map, emissiveIntensity: 0.2 });
      this.inst = rig.create(this.material);
      this.inst.mesh.castShadow = !!opt.shadows;
      this.body.add(this.inst.root);
      this.body.scale.setScalar(this.height);
      this.actions = this.inst.actions;
      for (const name of ['attack', 'hit', 'death']) if (this.actions[name]) { this.actions[name].setLoop(THREE.LoopOnce, 1); this.actions[name].clampWhenFinished = true; }
      this.current = null;
      this.play('idle', 0);
      this.inst.mixer.setTime(Math.random() * 3);
    } else if (model) {
      this.material = new THREE.MeshLambertMaterial({ map: model.map, emissive: 0xffffff, emissiveMap: model.map, emissiveIntensity: 0.2 });
      const mesh = new THREE.Mesh(model.geometry, this.material);
      mesh.castShadow = !!opt.shadows;
      this.body.add(mesh);
      this.body.scale.setScalar(this.height);
      this.static = true;
    } else {
      // no model could be loaded: a plain coloured pawn still makes the game playable
      this.material = new THREE.MeshLambertMaterial({ color });
      const mesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.28, 0.5, 4, 10), this.material);
      mesh.position.y = 0.55;
      this.body.add(mesh);
      this.static = true;
    }
    this.root.rotation.y = unit.owner === 1 ? 0 : Math.PI;
    this.mode = 'idle';
    this.flash = 0;
  }

  /** Cross-fade to a clip of the rig. */
  play(name, fade = 0.15, timeScale = 1) {
    if (!this.actions) return 0;
    const next = this.actions[name] || this.actions.idle;
    if (!next) return 0;
    next.reset(); next.timeScale = timeScale; next.setEffectiveWeight(1); next.play();
    if (this.current && this.current !== next) { if (fade > 0) next.crossFadeFrom(this.current, fade, false); else this.current.stop(); }
    this.current = next;
    return next.getClip().duration / timeScale;
  }

  face(dx, dz) { if (dx !== 0 || dz !== 0) this.root.rotation.y = Math.atan2(dx, dz); }
  faceTo(pos) { this.face(pos.x - this.root.position.x, pos.z - this.root.position.z); }

  setMode(mode) {
    if (this.mode === mode || this.dead) return;
    this.mode = mode;
    if (mode === 'idle') this.play('idle', 0.2);
    else if (mode === 'run') this.play('run', 0.12, 1.15);
  }

  /** Start the attack animation. Returns {impact, total}: seconds until the blow lands / the clip ends. */
  attack(ranged) {
    if (this.dead) return { impact: 0, total: 0 };
    this.mode = 'attack';
    if (this.actions) {
      if (ranged && this.actions.aim) { this.play('aim', 0.14); this.attackT = 0; return { impact: 0.34, total: 0.62 }; }
      const total = this.play('attack', 0.1, 1.9);
      return { impact: Math.min(total * 0.62, 0.62), total: Math.min(total, 0.95) };
    }
    this.lunge = 0.0001;
    return { impact: 0.2, total: 0.45 };
  }

  /** Flinch from a blow. */
  hurt() {
    this.flash = 1;
    this.shake = 0.22;
    if (this.dead) return;
    if (this.actions && this.actions.hit && this.mode !== 'attack') { this.play('hit', 0.06, 1.6); this.mode = 'hit'; this.hitT = 0.42; }
  }

  /** Fall down. Returns the seconds the fall takes. */
  die() {
    this.dead = true;
    this.ring.visible = false; this.disc.visible = false;
    this.material.transparent = true;
    this.fade = 0;
    if (this.actions && this.actions.death) { const t = this.play('death', 0.08, 1.8); this.fadeAt = Math.min(t, 1.5) + 0.25; return Math.min(t, 1.5); }
    this.topple = 0.0001; this.fadeAt = 0.7;
    return 0.6;
  }

  update(dt) {
    this.time += dt;
    if (this.inst) this.inst.mixer.update(dt);
    // ring: bright and gently breathing while the unit can still act
    this.ringMat.opacity = this.ready ? 0.82 + Math.sin(this.time * 4) * 0.14 : 0.4;
    this.discMat.opacity = this.ready ? 0.24 : 0.1;
    if (this.flash > 0) {
      this.flash = Math.max(0, this.flash - dt * 5);
      const k = 1 + this.flash * 1.8;
      this.material.color.setRGB(k, k, k);
    }
    if (this.shake > 0) {
      this.shake = Math.max(0, this.shake - dt);
      this.body.position.x = Math.sin(this.time * 70) * 0.05 * (this.shake / 0.22);
      if (this.shake === 0) this.body.position.x = 0;
    }
    if (this.hitT > 0) { this.hitT -= dt; if (this.hitT <= 0 && !this.dead && this.mode === 'hit') { this.mode = ''; this.setMode('idle'); } }
    if (this.static && !this.dead) {
      // code-driven motion for models without a skeleton
      if (this.mode === 'run') { this.body.position.y = Math.abs(Math.sin(this.time * 13)) * 0.09; this.body.rotation.x = Math.sin(this.time * 13) * 0.09; } else { this.body.position.y = Math.sin(this.time * 2.2) * 0.012; this.body.rotation.x *= 0.8; }
      if (this.lunge > 0) {
        this.lunge += dt;
        const p = this.lunge / 0.45;
        this.body.position.z = Math.sin(Math.min(1, p) * Math.PI) * 0.45 / (this.height || 1);
        if (p >= 1) { this.lunge = 0; this.body.position.z = 0; }
      }
    }
    if (this.dead) {
      this.fade += dt;
      if (this.topple > 0) { this.topple = Math.min(1, this.topple + dt * 2.6); this.body.rotation.z = this.topple * 1.45; }
      if (this.fade > this.fadeAt) {
        const k = Math.max(0, 1 - (this.fade - this.fadeAt) / 0.5);
        this.material.opacity = k;
        this.root.position.y -= dt * 0.25;
        if (k === 0) this.gone = true;
      }
    }
  }

  dispose() {
    this.material.dispose(); this.ringMat.dispose(); this.discMat.dispose();
    if (this.inst) this.inst.mixer.stopAllAction();
  }
}
