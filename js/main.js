// Hexmarch: start-up and the glue between the menus, a match, the online room and the save.
import { createGame, hashState } from './sim/game.js';
import { BANNERS } from './sim/data.js';
import { STAGES, stagePlayer, customOpponent, heroSpec, applyMatchResult } from './sim/progression.js';
import { BattleView } from './render/view.js';
import { ensureModels, SCENERY } from './render/assets.js';
import { Match } from './match.js';
import { Hud } from './ui/hud.js';
import * as screens from './ui/screens.js';
import { $, h, clear, toast } from './ui/dom.js';
import { loadArt } from './ui/art.js';
import { initAudio, unlockAudio, sfx, music, setVolumes } from './audio.js';
import { loadProfile, saveProfile, resetProfile, loadMatch, saveMatch } from './save.js';
import { Net, makeCode } from './net/net.js';
import { BUILD, HOSTED_URL, MODES } from './config.js';

const app = {
  profile: null, view: null, hud: null, match: null, room: null, screen: 'home', lastResult: null,

  // ---- menus ----
  go(name, arg) {
    this.screen = name; this.screenArg = arg;
    const fn = screens[name];
    if (fn) fn(this, arg);
  },
  save() { saveProfile(this.profile); },
  replaceProfile(p) { this.profile = p; this.save(); this.applySettings(); },
  resetProfile() { this.profile = resetProfile(); this.save(); this.applySettings(); },
  applySettings() { const s = this.profile.settings; setVolumes({ sfx: s.sfx, music: s.music }); },

  // ---- loading veil ----
  loading(text, k = null) {
    const el = $('boot');
    if (text === null) { el.classList.add('gone'); return; }
    el.classList.remove('gone');
    el.querySelector('p').textContent = text;
    el.querySelector('u').style.width = k === null ? '0%' : `${Math.round(k * 100)}%`;
  },

  // ---- starting matches ----
  playerSetup(mode) {
    const p = this.profile;
    return { name: p.name, banner: p.banner, heroes: p.squad[mode].map((id) => heroSpec(p, id)), upgrades: { ...p.upgrades } };
  },
  loadout() {
    const p = this.profile;
    return { skirmish: p.squad.skirmish.map((id) => heroSpec(p, id)), conquest: p.squad.conquest.map((id) => heroSpec(p, id)), banner: p.banner, upgrades: { ...p.upgrades } };
  },

  startStage(i) {
    const stage = STAGES[i];
    this.startMatch({
      setup: { mode: stage.mode, seed: stage.seed, players: [this.playerSetup(stage.mode), stagePlayer(stage)], neutralLevel: stage.lvl },
      me: 0, control: ['human', 'bot'], botLevel: [null, stage.bot], info: { kind: 'stage', stageIndex: i, seed: (Date.now() & 0x7fffffff) >>> 0 }, label: `Stage ${i + 1}: ${stage.name}`,
    });
  },
  startCustom(cfg) {
    const seed = ((Date.now() * 7919) ^ (Math.random() * 0x7fffffff)) >>> 0;
    this.startMatch({
      setup: { mode: cfg.mode, seed, players: [this.playerSetup(cfg.mode), customOpponent(this.profile, cfg.mode, cfg.level, seed, cfg.foe)] },
      me: 0, control: ['human', 'bot'], botLevel: [null, cfg.level], info: { kind: 'custom', seed }, label: `${cfg.mode === 'conquest' ? 'Conquest' : 'Skirmish'} against a ${cfg.level} bot`,
    });
  },

  async startMatch(cfg) {
    try {
      this.loading('Preparing the battlefield…', 0);
      const state = cfg.state || createGame(cfg.setup);
      const names = [...SCENERY, ...state.units.map((u) => u.type), ...state.fallen.map((f) => f.type)];
      if (state.mode === 'conquest') for (const pl of state.players) names.push(...BANNERS[pl.banner].troops);
      await ensureModels(names, (k) => this.loading('Preparing the battlefield…', k));
      const shadows = this.profile.settings.shadows !== false;
      if (this.view && this.view.opt.shadows !== shadows) { this.view.dispose(); this.view = null; }
      if (!this.view) this.view = new BattleView($('view'), $('labels'), { shadows, sfx });
      // a rematch reuses the open room: keep its link when the old match is put away
      if (this.match) this.match.dispose(!!cfg.net && this.match.net === cfg.net);
      this.hud = this.hud || new Hud($('hud'), { onHelp: () => screens.help(this, true), onSettings: () => screens.settings(this, true), onLeave: () => this.leaveMatch() });
      this.cfg = cfg;
      this.match = new Match({
        view: this.view, hud: this.hud, state, me: cfg.me, control: cfg.control.slice(), botLevel: cfg.botLevel.slice(), net: cfg.net || null, info: cfg.info,
        settings: this.profile.settings, onEnd: (m) => this.endMatch(m), onSave: (m, final) => this.keepMatch(m, final),
      });
      $('screen').hidden = true; clear($('screen'));
      document.body.classList.add('in-battle');
      music(state.mode === 'conquest' ? 'conquest' : 'battle');
      this.view.paused = false;
      this.loading(null);
      await this.match.start();
      if (!this.profile.seen.help) { this.profile.seen.help = true; this.save(); screens.help(this, true); }
    } catch (err) {
      console.error(err);
      this.loading(null);
      toast('The battle could not be started');
      this.go('home');
    }
  },

  /** Remember an unfinished match so it can be picked up after the page is closed. */
  keepMatch(m, final) {
    if (final) { saveMatch(null); return; }
    const pvp = this.cfg?.info?.kind === 'pvp';
    saveMatch({ build: BUILD, state: m.state, me: m.me, control: m.control, botLevel: m.botLevel, info: m.info, label: this.cfg?.label || 'Battle', room: pvp && this.room ? { code: this.room.code, host: this.room.host } : null });
  },
  savedMatch() {
    const s = loadMatch();
    return s && s.state && s.state.winner === null && s.build === BUILD ? s : null;
  },
  resumeMatch() {
    const s = this.savedMatch();
    if (!s) { this.go('home'); return; }
    const cfg = { state: s.state, me: s.me, control: s.control, botLevel: s.botLevel, info: s.info, label: s.label };
    if (s.room && !this.onlineBlocked()) {
      // an online match: reopen the room; the two sides compare positions when they meet again
      this.openRoom(s.room.code, s.room.host, true);
      cfg.net = this.room.net;
    } else if (s.info?.kind === 'pvp') { const other = s.me === 0 ? 1 : 0; cfg.control = s.control.slice(); cfg.control[other] = 'bot'; cfg.botLevel = s.botLevel.slice(); cfg.botLevel[other] = 'normal'; }
    this.startMatch(cfg);
  },
  leaveMatch() {
    if (!this.match) return;
    this.match.dispose(); this.match = null;
    this.hud.detach();
    this.view.clearBoard();
    this.view.paused = false;
    document.body.classList.remove('in-battle');
    this.go('home');
  },

  endMatch(m) {
    const result = applyMatchResult(this.profile, m.state, m.me, m.info);
    this.save();
    saveMatch(null);
    this.hud.detach();
    this.lastResult = result;
    music(null);
    this.view.paused = true;                          // the board rests under the results, so their show runs smoothly
    screens.results(this, result, m.state, m.me);
  },
  /** Put the finished match away and go on: to `dest` if given, else wherever the match came from. */
  afterResults(dest) {
    const info = this.match?.info;
    const online = info?.kind === 'pvp' && this.room && this.room.net && !this.room.net.closed;
    if (this.match) { this.match.dispose(online); this.match = null; }
    if (this.room && !online) this.leaveRoom();
    this.view?.clearBoard();
    if (this.view) this.view.paused = false;
    document.body.classList.remove('in-battle');
    if (online) this.wireRoom();
    if (dest) this.go(...dest); else if (online) this.go('friend'); else if (info?.kind === 'stage') this.go('campaign'); else this.go('home');
  },

  // ---- playing a friend ----
  onlineBlocked() { return typeof window.claude !== 'undefined' || !('RTCPeerConnection' in window); },
  roomLink() { const here = /^https?:/.test(location.protocol) ? `${location.origin}${location.pathname}` : HOSTED_URL; return `${here}?room=${this.room.code}`; },
  hostRoom() { this.openRoom(makeCode(), true); this.go('friend'); },
  joinRoom(code) { this.openRoom(code, false); this.go('friend'); },

  openRoom(code, host, resuming = false) {
    this.leaveRoom();
    const net = new Net();
    this.room = { code, host, net, state: { status: 'connecting', peer: null, mode: MODES[0], error: null }, resuming };
    this.wireRoom();
    net.open(code, host, () => ({ name: this.profile.name, loadout: this.loadout(), mode: this.room?.state.mode, playing: this.match && !this.match.ended ? { cmds: this.match.state.cmds, hash: hashState(this.match.state) } : null }))
      .catch((err) => { if (this.room?.net === net) { this.room.state.status = 'error'; this.room.state.error = err.message; this.redrawRoom(); } });
  },
  /** (Re)attach the lobby's listeners; a match takes over some of them while it runs. */
  wireRoom() {
    const room = this.room;
    if (!room) return;
    const net = room.net, st = room.state;
    for (const t of ['status', 'hello', 'mode', 'loadout', 'start', 'bye', 'ping']) net.off(t);
    const standing = () => {
      const m = this.match;
      return m && !m.ended && m.net === net ? { cmds: m.state.cmds, hash: hashState(m.state), busy: m.busy || m.remoteQueue.length > 0 } : null;
    };
    net.pingInfo = () => ({ playing: standing() });
    // Both sides at a standstill on different positions means a command was lost while the link
    // was down. After three pings in a row that show the same standstill, the host's position is
    // sent across. A side that is still playing back what it received is simply behind, not stuck.
    let stuck = null, count = 0;
    net.on('ping', (m) => {
      const mine = standing(), theirs = m.playing;
      if (!mine || !theirs || mine.busy || theirs.busy || document.hidden || (mine.cmds === theirs.cmds && mine.hash === theirs.hash)) { stuck = null; count = 0; return; }
      const mark = `${mine.cmds}:${theirs.cmds}`;
      if (stuck !== mark) { stuck = mark; count = 1; return; }
      if (++count < 3) return;
      stuck = null; count = 0;
      if (room.host) net.send({ t: 'sync', state: this.match.state }); else net.send({ t: 'needSync' });
    });
    net.on('status', (s) => { st.status = s; st.error = net.error; this.match?.hud?.setLink(this.match.net ? s : null); this.redrawRoom(); });
    net.on('hello', (m) => {
      st.peer = { name: String(m.name || 'Friend').slice(0, 16), loadout: m.loadout };
      if (!room.host && m.mode) st.mode = m.mode;
      // meeting again in the middle of a match: the host's position counts
      const mine = this.match && !this.match.ended ? this.match : null;
      if (mine && mine.net === net && room.host && (!m.playing || m.playing.cmds !== mine.state.cmds || m.playing.hash !== hashState(mine.state))) net.send({ t: 'sync', state: mine.state });
      // they came back without the match (their page was reloaded and the match not resumed)
      if (mine && mine.net === net && !m.playing) mine.hud.setLink('lost');
      this.redrawRoom();
    });
    net.on('mode', (m) => { if (!room.host) { st.mode = m.mode === 'conquest' ? 'conquest' : 'skirmish'; this.redrawRoom(); } });
    net.on('loadout', (m) => { if (st.peer) { st.peer.loadout = m.loadout; this.redrawRoom(); } });
    net.on('bye', () => { st.peer = null; if (this.match && this.match.net === net) this.match.hud.setLink('lost'); this.redrawRoom(); });
    net.on('start', (m) => {
      if (room.host || !m.setup) return;
      this.startMatch({ setup: m.setup, me: 1, control: ['remote', 'human'], botLevel: [null, null], net, info: { kind: 'pvp', seed: m.setup.seed >>> 0 }, label: `Online match against ${st.peer?.name || 'a friend'}` });
    });
  },
  redrawRoom() { if (this.screen === 'friend' && !this.match && !$('screen').hidden) this.go('friend'); },
  setRoomMode(mode) { this.room.state.mode = mode; this.room.net.raw({ t: 'mode', mode }); this.go('friend'); },
  sendLoadout() { this.room?.net.raw({ t: 'loadout', loadout: this.loadout() }); },
  startOnline() {
    const room = this.room, st = room.state;
    if (!st.peer?.loadout || st.status !== 'open') { toast('Your friend is not connected'); return; }
    const mode = st.mode;
    const seed = ((Date.now() * 7919) ^ (Math.random() * 0x7fffffff)) >>> 0;
    const mine = this.loadout(), theirs = st.peer.loadout;
    const setup = { mode, seed, players: [
      { name: this.profile.name, banner: mine.banner, heroes: mine[mode], upgrades: mine.upgrades },
      { name: st.peer.name, banner: theirs.banner, heroes: (theirs[mode] || []).slice(0, mode === 'conquest' ? 2 : 4), upgrades: theirs.upgrades },
    ] };
    room.net.raw({ t: 'start', setup });
    this.startMatch({ setup, me: 0, control: ['human', 'remote'], botLevel: [null, null], net: room.net, info: { kind: 'pvp', seed }, label: `Online match against ${st.peer.name}` });
  },
  leaveRoom() { if (this.room) { this.room.net.close(); this.room = null; } },
};

// -----------------------------------------------------------------------------------------------
// start-up
// -----------------------------------------------------------------------------------------------
async function start(data = {}) {
  app.profile = loadProfile(data.profile);
  app.save();
  // a new version of the page reloads it: hand the progress across so nothing is lost
  window.claude?.hot?.snapshot?.(() => ({ profile: app.profile }));
  await Promise.all([loadArt(), initAudio()]);
  app.applySettings();
  const unlock = () => { unlockAudio(); };
  window.addEventListener('pointerdown', unlock, { passive: true });
  window.addEventListener('keydown', unlock);
  window.addEventListener('resize', () => { app.view?.resize(); if (!app.match && app.screen === 'home' && !$('screen').hidden) app.go('home'); });
  window.addEventListener('orientationchange', () => setTimeout(() => app.view?.resize(), 250));
  document.addEventListener('contextmenu', (e) => e.preventDefault());
  document.addEventListener('gesturestart', (e) => e.preventDefault());      // no page zoom by pinching on a phone
  app.loading(null);
  const room = /[?&]room=([A-Za-z0-9]{4,8})/.exec(location.search);
  if (room && !app.onlineBlocked()) { app.go('home'); app.joinRoom(room[1].toUpperCase()); } else app.go('home');
  // offline cache for the installed app (not available inside sandboxed viewers)
  if ('serviceWorker' in navigator && location.protocol === 'https:' && typeof window.claude === 'undefined') navigator.serviceWorker.register('sw.js').catch(() => {});
}

window.hexmarch = app;                                   // for scripted tests
if (window.claude?.hot?.ready) window.claude.hot.ready(start); else start(window.claude?.hot?.data ?? {});
void h;
