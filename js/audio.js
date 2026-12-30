// Sound. Effects and music listed in assets/audio/manifest.json (made by tools/sounds.mjs) are
// played with the Web Audio API; anything missing gets a short synthesised blip instead, so the
// game is never silent.
//   sfx('attack_sword')      music('menu' | 'battle' | 'conquest' | null)
let ctx = null, sfxGain = null;
let manifest = { sfx: {}, music: {} };
let volume = { sfx: 0.8, music: 0.5 };
const buffers = new Map();            // file -> AudioBuffer (or a promise of one)
// One <audio> element plays whichever piece of music is wanted. A phone only lets an element
// start from a tap, and then lets that same element go on to another file; a separate element
// for each piece would stay silent when the game changes music by itself.
let player = null;
const lastAt = new Map();
let wanted = null, playing = null, unlocked = false;
const DIR = 'assets/audio/';
// The recordings are levelled by peak, which leaves sustained tones louder than short impacts.
const BALANCE = { match_start: 0.55, horn: 0.55, war_cry: 0.5, buff: 0.6, debuff: 0.6, death_human: 0.6, death_orc: 0.6, death_monster: 0.7, victory: 0.8, defeat: 0.8, level_up: 0.75, loot_epic: 0.75, move: 1.3, move_mount: 1.2, ui_tap: 1.2, select: 1.1 };

export async function initAudio() {
  try {
    const res = await fetch(`${DIR}manifest.json`);
    if (res.ok) manifest = { sfx: {}, music: {}, ...(await res.json()) };
  } catch { /* no recordings: the blips cover it */ }
}

/** Call from a tap handler: browsers only let sound start from one. */
export function unlockAudio() {
  if (unlocked) return;
  try {
    ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
    sfxGain = ctx.createGain(); sfxGain.gain.value = volume.sfx; sfxGain.connect(ctx.destination);
    if (ctx.state === 'suspended') ctx.resume();
    unlocked = true;
    player = new Audio();
    player.loop = true; player.preload = 'auto';
    const first = manifest.music?.[wanted] || Object.values(manifest.music || {})[0];
    if (first) {
      // start it inside this tap (silently if no music is wanted yet), then hand over to music()
      player.src = DIR + first; player.muted = true;
      const ready = () => { player.muted = false; playing = null; music(wanted, true); };
      player.play().then(() => { player.pause(); ready(); }, ready);
    }
    // decode the sounds used most so the first tap is not late
    for (const name of ['ui_tap', 'select', 'move', 'hit', 'attack_sword', 'turn_start']) load(name);
  } catch { /* no audio on this device */ }
}

function load(name) {
  const files = manifest.sfx?.[name];
  if (!files || !ctx) return null;
  const file = files[Math.floor(Math.random() * files.length)];
  let b = buffers.get(file);
  if (!b) {
    b = fetch(DIR + file).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error('missing')))).then((d) => ctx.decodeAudioData(d)).then((buf) => { buffers.set(file, buf); return buf; }).catch(() => { buffers.set(file, false); return false; });
    buffers.set(file, b);
  }
  return b;
}

function blip(name, vol) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  const low = /hit|attack|death|explosion|build|slam/.test(name);
  o.type = low ? 'triangle' : 'sine';
  o.frequency.setValueAtTime(low ? 160 : 620, ctx.currentTime);
  o.frequency.exponentialRampToValueAtTime(low ? 60 : 880, ctx.currentTime + 0.12);
  g.gain.setValueAtTime(0.18 * vol, ctx.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.16);
  o.connect(g).connect(sfxGain); o.start(); o.stop(ctx.currentTime + 0.18);
}

export function sfx(name, vol = 1) {
  if (!unlocked || !ctx || volume.sfx <= 0) return;
  const now = performance.now();
  if (now - (lastAt.get(name) || 0) < 45) return;                 // the same sound twice in a frame is just louder
  lastAt.set(name, now);
  const gain = vol * (BALANCE[name] || 1);
  const b = load(name);
  const start = (buf) => {
    if (!buf) return blip(name, gain);
    const src = ctx.createBufferSource(), g = ctx.createGain();
    src.buffer = buf; src.playbackRate.value = 0.96 + Math.random() * 0.08;
    g.gain.value = gain;
    src.connect(g).connect(sfxGain); src.start();
    return undefined;
  };
  if (b === null) blip(name, gain); else if (b && typeof b.then === 'function') b.then(start); else start(b);
}

export function music(name, force = false) {
  wanted = name;
  if (!unlocked || !player) return;
  if (playing === name && !force) return;
  playing = name;
  const file = manifest.music?.[name];
  if (!file || volume.music <= 0) { player.pause(); return; }
  if (!player.src.endsWith(DIR + file)) player.src = DIR + file;
  player.volume = 0.5 * volume.music;
  player.play().catch(() => {});
}

export function setVolumes(v) {
  volume = { ...volume, ...v };
  if (sfxGain) sfxGain.gain.value = volume.sfx;
  if (!player) return;
  player.volume = 0.5 * volume.music;
  if (volume.music <= 0) player.pause(); else if (player.paused) music(wanted, true);
}

/** Stop the music while the app is in the background. */
document.addEventListener('visibilitychange', () => {
  if (!player) return;
  if (document.hidden) player.pause(); else if (unlocked && playing) music(playing, true);
});
