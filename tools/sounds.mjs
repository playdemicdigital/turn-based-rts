// Generates Hexmarch's sound effects and music with the ElevenLabs API and writes
// assets/audio/<file>.mp3 plus assets/audio/manifest.json, which the game's audio code reads:
//   { "sfx": { "<name>": ["<name>.mp3", "<name>_2.mp3"] }, "music": { "<name>": "music_<name>.mp3" } }
// The manifest only lists files that exist; anything missing falls back to the game's synthesised sounds.
//   node tools/sounds.mjs <raw-dir>             generate what is missing, level everything, write the manifest
//   node tools/sounds.mjs <raw-dir> name…       generate the named sounds again (an effect, one variant
//                                               such as move_2, or a music track such as battle)
//   node tools/sounds.mjs <raw-dir> --offline   no API calls: level what <raw-dir> already holds
// Raw downloads are kept in <raw-dir> (outside the repository); each is then trimmed, levelled by its peak
// and re-encoded with ffmpeg. Every file's duration and levels are printed, so a doubtful clip shows up
// without listening; a new clip whose numbers look wrong is generated once more and the better take kept.
// API calls go through curl so a cloud session's proxy (which adds the API key) is used. Outside
// such a session set ELEVENLABS_API_KEY. Needs: curl, ffmpeg, ffprobe.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const outDir = fileURLToPath(new URL('../assets/audio/', import.meta.url));
const argv = process.argv.slice(2);
const offline = argv.includes('--offline');
const [rawDir, ...only] = argv.filter((a) => !a.startsWith('--'));
if (!rawDir) { console.log('usage: sounds.mjs <raw-dir> [--offline] [name…]'); process.exit(1); }
const KEY = process.env.ELEVENLABS_API_KEY || 'proxy-injected';
const API = 'https://api.elevenlabs.io';

// name: [prompt, seconds, variants, options]
// options: gain (dB after levelling), keep (do not trim the start), start (dB, default -36: the clip begins where
// the levelled sound first passes this level; higher cuts a quiet lead-in), influence (0..1, how literally the
// prompt is followed)
// The game is played on phones, whose speakers play little under 300 Hz: prompts name the bright part of a
// sound (crack, clang, clink, crackle) because "deep" and "low" alone come back as bass only.
const SFX = {
  // ---- interface: soft, never harsh
  ui_tap: ['Soft wooden click, user interface button tap, gentle and short', 0.5, 1, { gain: -10 }],
  ui_back: ['Soft low wooden click with a quick paper page turn, user interface back button, gentle', 0.5, 1, { gain: -10, start: -20 }],   // its click came 0.11 s in
  ui_open: ['Parchment scroll quickly unrolling, soft paper rustle, user interface panel opening', 0.6, 1, { gain: -8 }],
  ui_error: ['Short dull knock on a hollow wooden box, muted and soft, mid-pitched, user interface error, action not allowed', 0.5, 1, { gain: -8 }],
  ui_equip: ['Leather strap pulled tight and a metal buckle fastening, armor item equipped, short', 0.7, 1, { gain: -6 }],
  ui_upgrade: ['One blacksmith hammer strike on an anvil followed by a bright magical shimmer, weapon upgraded, game sound', 1.0, 1, { gain: -4 }],
  ui_buy: ['Small leather pouch of gold coins dropped on a wooden shop counter, short', 0.9, 1, { gain: -5 }],
  coins: ['A few gold coins clinking together, bright and short, income collected, game sound', 0.8, 1, { gain: -6 }],
  chest_open: ['Heavy wooden treasure chest creaking open, then a bright magical sparkle, game sound', 1.4, 1, { gain: -3 }],
  loot_common: ['Small bright item reveal ding, one clean bell tone, game reward sound, short', 0.7, 1, { gain: -5 }],
  loot_rare: ['Rich warm rising magical chime, bell tones climbing with a soft sparkle, rare item revealed, game reward sound', 1.2, 1, { gain: -4 }],
  loot_epic: ['Grand shimmering choir swell with bells and sparkles, legendary item revealed, majestic game reward sound', 2.0, 1, { gain: -3 }],
  level_up: ['Triumphant rising fanfare sting with brass and a bright sparkle, hero level up, fantasy game sound', 1.8, 1, { gain: -3 }],
  star: ['Bright star award ding with a small sparkle, game reward sound, short', 0.7, 1, { gain: -5 }],
  // ---- the results screen
  reward_slam: ['Big cinematic impact hit with a bright metallic shing, game title reveal, short and punchy', 1.0, 1, { gain: -3 }],
  count: ['Stream of small gold coins pouring quickly onto a pile of coins, fast bright metallic clinking, game reward counter', 1.3, 1, { gain: -6 }],
  xp_fill: ['Soft sparkling magical shimmer rising steadily in pitch, an energy bar filling up, game progress sound', 1.3, 1, { gain: -7 }],
  // ---- match flow
  match_start: ['Deep medieval war horn call, one long powerful blast, battle begins', 2.2, 1, { gain: -3 }],
  turn_start: ['Short bright two-note rising chime with a soft drum tap, your turn notification, fantasy game sound', 0.9, 1, { gain: -6 }],
  turn_enemy: ['Ominous war drum hit with a sharp stick attack and a dark brass stab, enemy turn notification, fantasy game sound', 0.9, 1, { gain: -6 }],
  victory: ['Short triumphant orchestral victory fanfare with brass and drums, heroic medieval fantasy, ends cleanly', 3.5, 1, { gain: -3, keep: true }],
  defeat: ['Short sad defeat sting, slow descending strings and one low drum, medieval fantasy, ends cleanly', 3.0, 1, { gain: -3, keep: true }],
  // ---- units
  select: ['Soft armor rustle and a light click, soldier selected, short', 0.5, 1, { gain: -8 }],
  move: ['Two quick footsteps on grass, armored boots, short', 0.7, 2, { gain: -6 }],
  move_mount: ['Short horse gallop, a few quick crisp hoofbeats on hard-packed dirt, clip-clop', 0.9, 1, { gain: -5 }],
  hit: ['Weapon impact on plate armor, punchy metallic thud, short', 0.5, 2, { gain: -3 }],
  attack_sword: ['Fast sword slash whoosh ending in a metallic hit, short', 0.6, 2, { gain: -3 }],
  attack_heavy: ['Huge war hammer blow, loud sharp crack of splintering wood and crunching armor over a heavy thud, massive impact', 0.8, 1, { gain: -2 }],
  attack_bow: ['Bowstring release twang and arrow whoosh, short', 0.6, 2, { gain: -4 }],
  arrow_hit: ['Arrow hitting a wooden target, sharp woody thwack with a short shaft twang', 0.5, 1, { gain: -4 }],
  attack_gun: ['Old flintlock blunderbuss shot, loud sharp bang and crack of black powder with a short boomy tail', 0.8, 1, { gain: -2 }],
  magic_cast: ['Arcane spell cast, sparkling rising magical whoosh, fantasy game sound', 0.8, 1, { gain: -4 }],
  fireball: ['Fireball flying with a crackling sizzling whoosh, then exploding in a bright burst of flame', 1.4, 1, { gain: -2 }],
  frost: ['Ice crystals bursting and crackling, frost spell impact, sharp glassy shatter', 1.0, 1, { gain: -3 }],
  lightning: ['Sharp electric lightning zap with crackle, lightning bolt spell', 0.9, 1, { gain: -3 }],
  explosion: ['Powder keg bomb explosion, loud crackling blast with a deep boom and debris raining down', 1.5, 1, { gain: -2 }],
  heal: ['Warm gentle healing shimmer, soft rising tone, fantasy game sound', 1.0, 1, { gain: -5 }],
  buff: ['Empowering rising magical tone with a soft drum, strength blessing, fantasy game sound', 0.9, 1, { gain: -5 }],
  debuff: ['Dark descending cursed tone, weakening curse, fantasy game sound', 0.9, 1, { gain: -5 }],
  stun: ['Cartoonish bonk on the head followed by a ringing dazed wobble, stunned, game sound', 0.7, 1, { gain: -4 }],
  poison: ['Bubbling toxic hiss, poison applied, short', 0.8, 1, { gain: -5 }],
  teleport: ['Quick dark magic teleport, airy swish and a glassy shimmer pop, vanish and reappear', 0.7, 1, { gain: -4 }],
  leap_slam: ['Whoosh through the air, then a heavy ground slam impact with a rumble', 1.0, 1, { gain: -2 }],
  block: ['Sword blow blocked by a metal-rimmed wooden shield, loud solid clang and knock, short', 0.5, 1, { gain: -4 }],
  war_cry: ['Group of orc warriors shouting a short fierce battle cry, deep guttural voices', 1.2, 1, { gain: -3 }],
  horn: ['Short heroic rallying horn call, bright brass, medieval battlefield', 1.4, 1, { gain: -4 }],
  death_human: ['Male soldier death grunt, then the body falls with an armor clatter', 0.9, 2, { gain: -3 }],
  death_orc: ['Deep orc death growl, then a heavy body falls to the ground', 1.0, 1, { gain: -3 }],
  death_monster: ['Skeleton collapsing, dry bones rattling apart and falling in a pile', 1.0, 1, { gain: -3 }],
  death_stone: ['Stone golem crumbling into rubble, heavy rocks breaking and tumbling', 1.3, 1, { gain: -2 }],
  // ---- conquest
  capture: ['Village bell rings once with a cloth flag flapping in the wind, village captured', 1.3, 1, { gain: -4 }],
  recruit: ['Short snare drum roll and an armor clank, troops recruited, medieval army', 1.0, 1, { gain: -4 }],
  build_hit: ['Heavy boulder smashing into a stone wall, loud crack of breaking masonry and falling stone chips, short', 0.7, 1, { gain: -3 }],
  build_destroy: ['Stone tower collapsing, rumbling rubble, falling stones and dust', 2.2, 1, { gain: -2 }],
};
// name: [prompt, seconds]
const LOOP = 'Steady, loop-friendly arrangement that starts right away, with no big intro and no ending. Instrumental.';
const MUSIC = {
  menu: [`Calm heroic medieval fantasy theme: plucked lute, soft warm strings, a wooden flute melody and a gentle hand drum. Warm, adventurous and unhurried, around 80 bpm. ${LOOP}`, 60],
  battle: [`Tense tactical fantasy battle music: driving taiko-style drums, staccato strings and low brass, around 110 bpm. Determined and focused, not chaotic. ${LOOP}`, 75],
  conquest: [`Adventurous marching fantasy theme: snare and frame drums, horns, strings and a folk melody on wooden flute, around 100 bpm. Grand and optimistic. ${LOOP}`, 75],
};

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const ledger = path.join(rawDir, 'costs.jsonl');   // one line per paid API call, so the total survives reruns
let spent = 0, outOfQuota = false;

/** POST to the API and save the audio it answers with; a failed call leaves an earlier download untouched. */
function post(urlPath, body, file) {
  const part = `${file}.part`, head = `${file}.head`;
  for (let attempt = 1; ; attempt++) {
    const run = spawnSync('curl', ['-sS', '-m', '300', '-o', part, '-D', head, '-w', '%{http_code}', '-X', 'POST', `${API}${urlPath}`,
      '-H', `xi-api-key: ${KEY}`, '-H', 'Content-Type: application/json', '-d', JSON.stringify(body)], { encoding: 'utf8' });
    const code = (run.stdout || '').trim();
    if (run.status === 0 && code === '200') break;
    const msg = run.status === 0 && fs.existsSync(part) ? fs.readFileSync(part, 'utf8').slice(0, 400) : (run.stderr || '').trim();
    fs.rmSync(part, { force: true }); fs.rmSync(head, { force: true });
    if (/quota_exceeded/.test(msg)) { outOfQuota = true; throw new Error(`out of quota: ${msg}`); }
    const transient = run.status !== 0 || code === '429' || code.startsWith('5');
    if (!transient || attempt === 3) throw new Error(`ElevenLabs answered ${code || 'nothing'}: ${msg}`);
    sleep(attempt * 5000);
  }
  const reported = /^character-cost:\s*(\d+)/im.exec(fs.readFileSync(head, 'utf8'));
  const cost = reported ? Number(reported[1]) : null;   // the music endpoint does not send the header
  fs.rmSync(head);
  fs.renameSync(part, file);
  spent += cost || 0;
  fs.appendFileSync(ledger, `${JSON.stringify({ at: new Date().toISOString(), file: path.basename(file), cost })}\n`);
}
/** Encode into a temporary file and only then put it in place, so a half-written file is never served or listed. */
function ffmpeg(args, done) {
  const tmp = path.join(rawDir, `out-${process.pid}-${path.basename(done)}`);
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args, tmp]);
  fs.copyFileSync(tmp, done); fs.rmSync(tmp);
}
// The mono mix is made in an integer format: ffmpeg then halves the sum of the two channels, while a float
// mix is left 3 dB hotter and the peak would land 3 dB above its aim.
const MONO = 'aformat=sample_fmts=s32:channel_layouts=mono,aformat=sample_fmts=fltp';
// What every clip goes through before it is levelled. The rumble filter is there because the generator likes
// to put a 20 to 60 Hz thump under impacts: no phone speaker plays it, yet as the loudest part it would set
// the level of the whole clip.
const CLEAN = `${MONO},highpass=f=90`;
// Roughly what a phone speaker plays, to spot a take that is nearly all bass and would hardly be heard on one.
const SMALL_SPEAKER = `${MONO},highpass=f=300,highpass=f=300`;
const dB = (v) => 20 * Math.log10(Math.max(v, 1e-9));

/** A file's sound as float samples at 44.1 kHz, after the given ffmpeg filters. */
function samples(file, filters) {
  const out = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', file, '-af', filters, '-ar', '44100', '-f', 'f32le', '-'], { maxBuffer: 1 << 28 }).stdout;
  return new Float32Array(out.buffer.slice(out.byteOffset, out.byteOffset + (out.length & ~3)));
}
/** In dB below full scale: the loudest sample, the mean level, the loudest 100 ms and the loudest sample of the last 80 ms. */
function levels(x) {
  const win = Math.min(x.length, 4410), from = x.length - 3528;
  let peak = 0, end = 0, sum = 0, run = 0, best = 0;
  for (let i = 0; i < x.length; i++) {
    const a = Math.abs(x[i]);
    if (a > peak) peak = a;
    if (i >= from && a > end) end = a;
    sum += a * a; run += a * a;
    if (i >= win) run -= x[i - win] * x[i - win];
    if (i >= win - 1 && run > best) best = run;
  }
  return { peak: dB(peak), mean: dB(Math.sqrt(sum / Math.max(1, x.length))), loud: dB(Math.sqrt(best / Math.max(1, win))), tail: dB(end) };
}
function duration(file) {
  return Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' }));
}
/** Integrated loudness of a file in LUFS. */
function loudness(file) {
  const out = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-af', 'ebur128=framelog=verbose', '-f', 'null', '-'], { encoding: 'utf8', maxBuffer: 1 << 24 }).stderr || '';
  const m = /Integrated loudness:\s+I:\s+(-?[\d.]+) LUFS/.exec(out);
  return m ? Number(m[1]) : NaN;
}

/**
 * Raw clip -> game file: mono without rumble, loudest peak brought up to just under full scale, silent lead-in
 * trimmed, tail faded, then the sound's own gain. Returns what the result measures and why it may be a bad take.
 */
function level(raw, done, seconds, opt) {
  const src = levels(samples(raw, CLEAN)), gain = opt.gain || 0;
  if (!(src.peak > -70)) { fs.rmSync(done, { force: true }); return { doubts: ['silent'], lost: 99, text: 'nothing audible in the download' }; }
  const trim = opt.keep ? '' : `silenceremove=start_periods=1:start_threshold=${opt.start || -36}dB:start_silence=0.004,`;
  const boost = (-1.5 - src.peak).toFixed(1);
  const fade = Math.max(0.05, Math.min(0.25, seconds * 0.2));
  ffmpeg(['-i', raw, '-af', `${CLEAN},volume=${boost}dB,${trim}areverse,afade=t=in:d=${fade},areverse,volume=${gain}dB`, '-ac', '1', '-ar', '44100', '-b:a', '96k'], done);
  const out = levels(samples(done, 'anull')), length = duration(done);
  const lost = levels(samples(raw, MONO)).loud - levels(samples(raw, SMALL_SPEAKER)).loud;   // dB that a phone speaker takes away from the take
  const doubts = [];
  if (length < seconds * 0.6) doubts.push('short');                       // mostly lead-in silence, or less audio than asked
  if (!(out.mean > out.peak - 35)) doubts.push('faint');                  // one spike in near silence
  if (!(Math.abs(out.peak - (gain - 1.5)) < 2.5)) doubts.push('peak');    // levelling did not land where it should
  if (lost > 12) doubts.push('bass');                                     // little of the take would be left on a phone speaker
  const text = `${length.toFixed(2)} s of ${seconds}  peak ${out.peak.toFixed(1)} dB (aim ${(gain - 1.5).toFixed(1)})  mean ${out.mean.toFixed(1)}  raw peak ${src.peak.toFixed(1)}  on a phone speaker -${Math.max(0, lost).toFixed(0)} dB${src.tail - src.peak > -9 ? '  stops mid-sound' : ''}`;
  return { doubts, lost, text };
}

const sfxFile = (name, v) => (v ? `${name}_${v + 1}.mp3` : `${name}.mp3`);
function writeManifest() {
  const has = (file) => fs.existsSync(path.join(outDir, file));
  const manifest = { sfx: {}, music: {} };
  for (const [name, [, , variants = 1]] of Object.entries(SFX)) {
    const files = Array.from({ length: variants }, (_, v) => sfxFile(name, v)).filter(has);
    if (files.length) manifest.sfx[name] = files;
  }
  for (const name of Object.keys(MUSIC)) if (has(`music_${name}.mp3`)) manifest.music[name] = `music_${name}.mp3`;
  fs.writeFileSync(path.join(outDir, 'manifest.json'), `${JSON.stringify(manifest, null, 1)}\n`);
  return manifest;
}
const kb = (file) => `${(fs.statSync(file).size / 1024).toFixed(0)} KB`;

fs.mkdirSync(rawDir, { recursive: true });
fs.mkdirSync(outDir, { recursive: true });
const known = new Set([...Object.entries(SFX).flatMap(([name, [, , variants = 1]]) => [name, ...Array.from({ length: variants }, (_, v) => sfxFile(name, v).slice(0, -4))]), ...Object.keys(MUSIC)]);
for (const name of only) if (!known.has(name)) console.log('unknown name, ignored:', name);

for (const [name, [text, seconds, variants = 1, opt = {}]] of Object.entries(SFX)) {
  for (let v = 0; v < variants; v++) {
    const file = sfxFile(name, v);
    const forced = only.includes(name) || only.includes(file.slice(0, -4));
    if (only.length && !forced) continue;
    const raw = path.join(rawDir, file), done = path.join(outDir, file);
    const generate = () => post('/v1/sound-generation?output_format=mp3_44100_128', { text, duration_seconds: seconds, prompt_influence: opt.influence ?? 0.45 }, raw);
    try {
      let fresh = false;
      if (forced || !fs.existsSync(raw)) {
        if (offline || outOfQuota) { if (!fs.existsSync(raw)) { console.log(file, 'not generated'); continue; } } else { generate(); fresh = true; }
      }
      let q = level(raw, done, seconds, opt);
      if (q.doubts.length && fresh && !outOfQuota) {
        // one more take for a clip whose numbers look wrong; the better of the two is kept
        console.log(file, `doubtful (${q.doubts.join(', ')}): ${q.text}; generating it once more`);
        const first = `${raw}.first`;
        fs.renameSync(raw, first);
        try { generate(); } catch (err) { console.log(file, 'second take failed:', err.message); }
        const again = fs.existsSync(raw) ? level(raw, done, seconds, opt) : null;
        const worse = !again || again.doubts.length > q.doubts.length || (again.doubts.length === q.doubts.length && again.lost > q.lost);
        if (worse) { fs.renameSync(first, raw); q = level(raw, done, seconds, opt); } else { fs.rmSync(first); q = again; }
      }
      console.log(file, fs.existsSync(done) ? kb(done) : 'no file', ' ', q.text, q.doubts.length ? ` DOUBTFUL: ${q.doubts.join(', ')}` : '');
    } catch (err) { console.log(file, 'failed:', err.message); }
  }
  writeManifest();
}

for (const [name, [prompt, seconds]] of Object.entries(MUSIC)) {
  const file = `music_${name}.mp3`, raw = path.join(rawDir, file), done = path.join(outDir, file);
  const forced = only.includes(name);
  if (only.length && !forced) continue;
  try {
    if (forced || !fs.existsSync(raw)) {
      if (offline || outOfQuota) { if (!fs.existsSync(raw)) { console.log(file, 'not generated'); continue; } } else post('/v1/music?output_format=mp3_44100_128', { prompt, music_length_ms: seconds * 1000, force_instrumental: true }, raw);
    }
    // Quiet bed under the effects, made to loop: the silence a track ends with (up to 3 s in these downloads) is
    // cut so the loop does not stall, the last 1.2 s fade out, and the start keeps its first beat (a 50 ms fade
    // is enough to avoid a click).
    const quiet = (db, keep) => `silenceremove=start_periods=1:start_threshold=${db}dB:start_silence=${keep}`;
    ffmpeg(['-i', raw, '-af', `${quiet(-45, 0.02)},afade=t=in:d=0.05,areverse,${quiet(-40, 0.2)},afade=t=in:d=1.2,areverse,loudnorm=I=-20:TP=-2:LRA=9`, '-ac', '2', '-ar', '44100', '-b:a', '96k'], done);
    const out = levels(samples(done, 'anull')), length = duration(done);
    const doubts = [length < seconds * 0.8 && 'short', !(out.mean > -40) && 'faint'].filter(Boolean);
    console.log(file, kb(done), ' ', `${length.toFixed(1)} s of ${seconds}  ${loudness(done).toFixed(1)} LUFS  peak ${out.peak.toFixed(1)} dB  mean ${out.mean.toFixed(1)}`, doubts.length ? ` DOUBTFUL: ${doubts.join(', ')}` : '');
  } catch (err) { console.log(file, 'music failed:', err.message); }
  writeManifest();
}

const manifest = writeManifest();
const missing = [
  ...Object.entries(SFX).flatMap(([name, [, , variants = 1]]) => Array.from({ length: variants }, (_, v) => sfxFile(name, v)).filter((f) => !(manifest.sfx[name] || []).includes(f))),
  ...Object.keys(MUSIC).filter((name) => !manifest.music[name]).map((name) => `music_${name}.mp3`),
];
const bytes = fs.readdirSync(outDir).reduce((sum, f) => sum + fs.statSync(path.join(outDir, f)).size, 0);
const calls = fs.existsSync(ledger) ? fs.readFileSync(ledger, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [];
const paid = calls.reduce((sum, call) => sum + (call.cost || 0), 0), unpriced = calls.filter((call) => call.cost === null).length;
console.log(`manifest: ${Object.keys(manifest.sfx).length} effects in ${Object.values(manifest.sfx).flat().length} files, ${Object.keys(manifest.music).length} music tracks, ${(bytes / 1048576).toFixed(2)} MB in assets/audio`);
console.log(`credits: ${spent} in this run, ${paid} over the ${calls.length} calls recorded in ${ledger}${unpriced ? ` (${unpriced} of them, the music, came without a reported cost)` : ''}`);
if (outOfQuota) console.log('stopped generating: the ElevenLabs quota ran out');
console.log(missing.length ? `missing: ${missing.join(', ')}` : 'nothing missing');
