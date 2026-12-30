// Generates Hexmarch's 2D artwork with the Higgsfield API: key art, hero portraits, skill, passive
// and item icons, loot, banners, the two tiling textures and the app icon art. Every prompt lives
// here, so any picture can be made again.
//   node tools/art.mjs run <raw-dir> [name…]    ask, wait, download and convert (a few at a time)
//   node tools/art.mjs submit [name…]           ask only: every picture that has no request yet
//   node tools/art.mjs status                   where each request stands
//   node tools/art.mjs fetch <raw-dir> [name…]  download finished pictures and convert them
//   node tools/art.mjs use <name> <n>           go back to an earlier try of a picture (no n: list them)
//   node tools/art.mjs sheet <out.jpg> [prefix…] contact sheet of the finished pictures
// Naming a picture that already has a request asks for it again; the old request is kept under
// "tries" in tools/art-tasks.json. That file holds request ids only, and the service keeps a
// request's picture for a week, so keep the raw downloads if pictures may need converting again.
// Writes assets/art/<name>.jpg and assets/art/manifest.json (the list the game reads); the app
// icon art goes to tools/icon-art.jpg, for tools/make-icons.mjs. Look at every new picture: the
// model sometimes adds a frame, lettering or a wrong detail, and asking again usually fixes it.
// API calls go through curl so a cloud session's proxy (which adds the API key) is used; outside
// such a session set HIGGSFIELD_KEY to "<key id>:<key secret>". Pictures are served from a
// CloudFront host that the session's network settings must allow. Needs: curl, npm i sharp.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(here, '..', 'assets', 'art');
const TASKS = path.join(here, 'art-tasks.json');
const API = 'https://api.higgsfield.ai';
// Seedream 5.0 Pro for everything: z-image/turbo and recraft v4.1 were tried for the icons and
// drew a flat sticker look that does not sit with the painted portraits. Its "1k" size costs half
// of "2k" (0.6 against 1.2 credits) and is plenty for anything shown under 700 px.
const MODEL = 'bytedance/seedream/v5.0/pro/text-to-image';
const KEY = process.env.HIGGSFIELD_KEY || 'proxy-injected';
const AT_ONCE = Number(process.env.ART_AT_ONCE || 6);

const NONE = 'No text, no letters, no numbers, no logo, no watermark, no interface.';
const KEYART = `Painterly cinematic key art for a stylized low-poly fantasy mobile strategy game: chunky toy-like miniature shapes, hand-painted flat colours with soft gradients, bright warm sunlight, lush greens, warm gold, royal blue and rust red accents, teal shadows, cream highlights. ${NONE}`;
const ISLAND = 'a floating island whose flat top is made of green hexagonal grass tiles drifts in a bright blue sky with soft white clouds. On the left side of the island stands a small stone castle with pointed royal blue roofs and blue flags; on the right side a spiked orc fort of dark timber and sharpened stakes with ragged rust red banners. A blue river runs across the middle of the island and pours off its edge as a waterfall, crossed by a small wooden bridge. Tiny armies face each other across the river: knights in silver armour with blue shields on the castle side, green orcs with red shields on the fort side. Chunky pine trees, round leafy trees, grey boulders. The underside of the island is a tapering mass of warm grey-brown rock';

const key = (ar, w, res, prompt) => ({ ar, w, res, prompt: `${prompt} ${KEYART}` });
const portrait = (who, mood, bg, more = '') => ({ ar: '1:1', w: 320, res: '1k', prompt: `Bust portrait of ${who}. Head and shoulders, the body turned three-quarter towards the left, eyes on the viewer, ${mood}. Stylized low-poly fantasy mobile game character with chunky cartoon proportions and a large head, hand-painted flat colours with soft gradients, clean simple shapes, matte, soft warm key light and a gentle rim light. Plain ${bg} radial gradient background, lighter behind the head and darker towards the corners. The whole head and headgear fit inside the square. ${more}No frame, no border. ${NONE}` });
const ICON_END = 'Full-bleed square picture with no frame, no border, no rounded corners, no button, no text, no letters, no numbers, no watermark.';
const skill = (what, tint, calm = '') => ({ ar: '1:1', w: 160, res: '1k', prompt: `Fantasy mobile game ability icon artwork: ${what}. Stylized hand-painted cartoon illustration, thick chunky simplified shapes, a strong clear silhouette, only a few large details, bright saturated colours with soft gradients and a glowing rim light, high contrast. ${calm}One single clear symbol, centred, filling three quarters of the square. Background: a dark ${tint} vignette, almost black at the corners. ${ICON_END}` });
const passive = (what, tint) => skill(what, tint, 'Calm and steady, a soft even glow. ');
const item = (what) => ({ ar: '1:1', w: 160, res: '1k', edge: '#1c2430', prompt: `Fantasy mobile game inventory item artwork: ${what}. A single object, centred, filling about 70 percent of the square, seen in three-quarter view. Stylized hand-painted cartoon look with chunky exaggerated proportions, simplified shapes, flat colours with soft gradients, bright highlights and a soft rim light. Background: a plain very dark slate blue-grey radial gradient, nearly black at the corners and only slightly lighter behind the object. ${ICON_END}` });
const loot = (w, what) => ({ ar: '1:1', w, res: '1k', prompt: `Fantasy mobile game treasure artwork: ${what}. A single object, centred. Stylized hand-painted cartoon look with chunky exaggerated proportions, simplified shapes, flat colours with soft gradients, bright highlights and a soft rim light. Background: a plain dark navy blue radial gradient, a little lighter behind the object. ${ICON_END}` });
const banner = (what) => ({ ar: '1:1', w: 256, res: '1k', prompt: `Heraldic emblem, flat graphic: ${what}. Bold clean shapes, flat colours with only slight soft shading, crisp edges, centred, filling three quarters of the square. Background: a plain dark navy blue radial gradient. ${ICON_END}` });
const texture = (what, tile) => ({ ar: '1:1', w: 512, res: '1k', tile, prompt: `Seamless tileable texture, ${what}. Top-down, flat even lighting, the same all over from edge to edge, no objects, no shadows, no horizon, no vignette, no text.` });

// name: { ar: aspect ratio, w: output width, res: size asked from the model, prompt } and, where needed:
//   tile  the picture must repeat without seams: 'slide' or 'level', the two ways seamless() has.
//         After asking for such a picture anew, look at a 2x2 tiling of the result and take the
//         other way if seams or ghost shapes show.
//   mean  the average colour to shift the picture to
//   edge  the colour its corners are lifted to, so it melts into an interface panel of that colour
//   crop  [x, y, w, h], the part of the drawn picture to keep, as fractions of its size. It may
//         reach past an edge, which is then mirrored. Set by eye for the picture that was drawn:
//         look again after asking for the picture anew.
//   out   where the picture goes if not assets/art (such a picture stays out of the manifest)
export const ART = {
  // ---- key art ----
  title: { ...key('9:16', 900, '2k', `Vertical composition, seen from a raised three-quarter angle. In the middle of the picture ${ISLAND}. The grass tiles are clearly regular six-sided hexagons laid in a honeycomb grid, like a hex board game. The top fifth of the picture is calm empty sky. The lower third of the picture is quiet and dark: deep navy-teal haze and dim clouds far beneath the island, without any detail.`), crop: [-0.04, 0.09, 1.08, 1.08] },
  'title-wide': key('16:9', 1280, '2k', `Wide composition, seen from a raised three-quarter angle. In the right two thirds of the picture ${ISLAND}. The left third of the picture is calm and darker: deep navy-teal sky with a few dim soft clouds and no detail.`),
  'mode-skirmish': key('16:9', 640, '1k', 'A small battle arena of green hexagonal grass tiles on top of a floating rock in a bright sky, seen from a raised three-quarter angle. Two teams of four clash in the middle. On the left: a knight captain in silver plate armour with a royal blue tabard, a blue plume and a kite shield; a ranger in a forest green hooded cloak drawing a longbow; a sorceress in violet robes and a wide pointed violet hat raising a staff with a glowing blue crystal; a stout bald priest with a grey beard in white and gold robes holding a golden mace. On the right: a hulking green orc berserker with two battle axes and wolf-fur shoulder pads; a small goblin shaman in a purple robe with a skull-topped staff; a masked assassin in a dark teal hood with two curved daggers; a stout dwarf woman engineer with red braided pigtails, brass goggles and a brass blunderbuss. Sparks of magic fly between them.'),
  'mode-conquest': key('16:9', 640, '1k', 'A wide strategy map of green hexagonal tiles seen from high above at a steep angle: a stone castle with royal blue roofs in one corner, exactly three small villages with terracotta roofs spread far apart across the map (one beside the river, one at the edge of a pine forest, one on a low hill), a winding blue river crossed by two wooden bridges, pine forests and rocky hills. Two tiny marching armies approach each other, one under royal blue banners, one under rust red banners. Thin pale lines mark the hexagons.'),
  'mode-friend': key('16:9', 640, '1k', 'Two rival commanders face each other across a heavy wooden war table inside a canvas war tent, seen from the side at a slightly raised angle. On the left a knight captain in silver armour with a royal blue tabard and a blue-plumed helmet; on the right a big green orc warlord with tusks, a rust red cloak and fur shoulder pads. Both lean on the table and grin at each other in friendly rivalry. On the table lies a miniature landscape of green hexagonal tiles with tiny blue and red toy soldier figurines, little trees and a tiny castle. Warm lantern light.'),
  'mode-campaign': key('16:9', 640, '1k', 'A winding dirt road leads through rolling green hills from a stone castle with royal blue roofs in the left foreground towards a dark spiked orc fortress under a red-tinged sky on the far horizon at the right. Royal blue banners on poles line the near part of the road, ragged rust red banners the far part. Pine woods, a small stone bridge over a stream, low sun and long soft shadows, seen from a raised three-quarter angle.'),
  'map-bg': { ar: '9:16', w: 900, res: '2k', prompt: 'An old parchment map of a fantasy land, seen perfectly flat from directly above, filling the whole vertical picture from edge to edge. Hand-inked in fine brown ink: small clusters of hills and mountains, patches of tiny forest trees, a winding river, a coastline with a calm sea along one side, and one dotted road that winds from the bottom of the map to the top. Muted sepia and tan paper with very soft faded watercolour washes of green, blue and ochre. Even flat lighting, low contrast, gently worn paper. The map is purely pictorial and carries no writing anywhere: no labels, no place names, no letters, no numbers, no legend, no logo, no watermark.' },
  panel: { ar: '1:1', w: 512, res: '1k', tile: 'slide', mean: '#1c2638', prompt: 'Seamless tileable texture of dark navy-slate leather with a faint parchment-like grain, seen flat from directly above. Flat even lighting, very low contrast, subtle fine mottling, the same all over from edge to edge, no objects, no stitching, no folds, no vignette, no shadows, no text.' },

  // ---- hero portraits (the 3D models are generated from the same descriptions, see assets.config.mjs) ----
  'hero-knight': portrait('a noble knight captain: polished silver plate armour, a royal blue tabard with gold trim, an open-faced helmet with a tall royal blue plume, a short brown beard, a blue cape over the shoulders', 'a calm confident look', 'royal blue'),
  'hero-ranger': portrait('a woodland ranger heroine: a forest green hooded cloak with the hood up, a long auburn braid over one shoulder, brown leather armour, a wooden longbow and a quiver of arrows on her back', 'a keen watchful smile', 'forest green'),
  'hero-mage': portrait('an arcane sorceress: violet robes with gold star trim, a wide-brimmed pointed violet wizard hat, long silver hair, a glowing blue crystal amulet at her neck, a wooden staff topped with a glowing blue crystal held beside her', 'a clever knowing smile', 'violet'),
  'hero-cleric': portrait('a stout friendly battle priest: white and gold hooded robes with the hood lowered onto the shoulders and a golden sun emblem on the chest, a bald head, a bushy grey beard, a red sash, a golden flanged mace resting on his shoulder', 'a warm kind smile', 'warm gold'),
  'hero-berserker': portrait('a hulking orc berserker: green skin, big lower tusks, a red war-paint stripe across the face, a black top-knot, grey wolf-fur shoulder pauldrons, leather straps across the bare chest', 'a fierce battle grin', 'rust red'),
  'hero-rogue': portrait('a nimble assassin heroine: a dark teal hood worn up, a dark half-mask covering the lower face, fitted black leather armour with silver buckles, a purple sash across the chest, one gloved hand holding a curved dagger upright beside her face with the forearm coming up from the bottom edge of the picture', 'sharp focused eyes', 'dark teal', 'Close-up framing: the picture crops the figure at the chest, and the shoulders and chest fill the bottom edge of the picture from side to side. '),
  'hero-shaman': portrait('a small goblin shaman: light green skin, long pointed ears, a wooden tribal mask pushed up on the forehead with red and blue feathers, a ragged purple robe, a bone necklace, a crooked staff topped with a small skull held beside him', 'a sly toothy grin', 'purple'),
  'hero-engineer': portrait('a stout dwarf engineer heroine: big red braided pigtails, brass goggles pushed up on the forehead, a brown leather apron over a mustard shirt, heavy gloves, a brass blunderbuss resting on her shoulder', 'a cheerful confident grin', 'amber orange'),

  // ---- skill icons ----
  'skill-shield_bash': skill('a steel and royal blue kite shield slamming forward with a bright white impact burst', 'royal blue'),
  'skill-rally': skill('a golden war horn raised high with a small royal blue pennant tied to it, blasting three bright golden shockwave rings', 'royal blue'),
  'skill-piercing_shot': skill('a glowing golden-green arrow flying in a straight diagonal line and piercing clean through two round wooden targets in a row, leaving a bright streak', 'forest green'),
  'skill-snare_shot': skill('a big brown leather boot gripped tightly by thick bright glowing green thorny vines that coil around it, with one arrow stuck in the ground beside it', 'forest green'),
  'skill-fireball': skill('a round blazing fireball with a bright yellow-white core and a comet tail of big chunky cartoon flames in orange and red, drawn as a few smooth flame tongues with clean edges', 'red-orange'),
  'skill-frost_ring': skill('a ring of sharp pale blue ice crystal shards bursting outward in a circle around a bright frosty centre', 'icy blue'),
  'skill-mend': skill('two open cupped hands holding warm golden healing light, with one small bright plus-shaped sparkle floating above them', 'warm gold'),
  'skill-smite': skill('a huge glowing golden hammer made of light striking straight down from the sky in a beam of light, with a bright flash where it hits the ground', 'gold-brown'),
  'skill-cleave': skill('a heavy steel battle axe swinging through a wide sweeping crescent slash arc of bright red-orange energy', 'red'),
  'skill-war_leap': skill('the dark silhouette of a muscular orc warrior leaping high in the air with a battle axe raised over his head, above cracked ground with a glowing red impact burst', 'red'),
  'skill-shadowstep': skill('a hooded assassin with a dagger lunging out of a swirl of dark purple smoke, leaving a fading ghostly smoke copy of the same figure behind', 'teal and purple'),
  'skill-venom': skill('a curved steel dagger dripping thick bright green poison drops, with a small green poison splash below it', 'toxic green'),
  'skill-chain_lightning': skill('a forked bolt of bright electric blue-white lightning jumping in a zigzag between three glowing orbs', 'purple'),
  'skill-war_totem': skill('a carved wooden tribal totem pole with a fierce tusked face, feathers and bone charms, red energy glowing from its eyes and mouth', 'purple'),
  'skill-powder_keg': skill('a stout wooden powder keg banded with black iron, with a burning fuse throwing bright sparks', 'amber'),
  'skill-entrench': skill('a defensive barricade: a wall of three tall rectangular steel tower shields with plain royal blue faces and riveted steel rims, standing side by side in the ground behind two crossed sharpened wooden stakes', 'amber'),

  // ---- passive icons ----
  'passive-bulwark': passive('a big steel and blue tower shield with a soft protective blue glow, sheltering two small soldier figures behind it', 'royal blue'),
  'passive-eagle_eye': passive('a sharp golden eagle eye in close-up with a thin glowing target reticle around the pupil', 'forest green'),
  'passive-arcane_surge': passive('a glowing violet arcane crystal wrapped in swirling ribbons of magic energy', 'violet'),
  'passive-mending_aura': passive('a thin glowing golden halo, a plain open circle of light with nothing inside it, with a few small green leaves and sparkles drifting around it', 'warm gold'),
  'passive-bloodlust': passive('a glowing red heart slashed by three claw marks', 'dark red'),
  'passive-ambush': passive('an empty shadowy dark hood with two glinting eyes, in front of two crossed curved daggers', 'dark teal'),
  'passive-hexcraft': passive('a glowing purple hex sigil circle of simple angular marks with a small white skull in its centre', 'purple'),
  'passive-siege_master': skill('a brass cannon blasting a grey stone wall apart, with flying stone blocks and a bright muzzle flash', 'amber'),

  // ---- item icons ----
  'item-sword': item('a knightly steel longsword with a gold crossguard, a blue leather grip and a round gold pommel, the blade pointing up to the right'),
  'item-axe': item('a single-bladed battle axe with a broad steel blade and a dark wooden haft wrapped in red leather'),
  'item-bow': item('a recurved wooden longbow with a taut string, a green leather grip and small gold tips'),
  'item-staff': item('a wooden wizard staff topped with a glowing blue crystal held in twisted branches'),
  'item-hammer': item('a heavy warhammer with a big square steel head, gold bands and a leather-wrapped wooden handle'),
  'item-dagger': item('a curved steel dagger with a dark leather grip and a small purple gem in the pommel'),
  'item-plate': item('a polished steel breastplate with gold trim and rounded shoulder guards, on its own with nobody wearing it'),
  'item-mail': item('a chainmail shirt of steel rings with short sleeves and a leather collar, on its own with nobody wearing it'),
  'item-leather': item('a brown leather jerkin vest with stitched panels, straps and brass buckles, on its own with nobody wearing it'),
  'item-robe': item('a neatly folded violet enchanted robe with gold star embroidery and a faint magical shimmer'),
  'item-ring': item('a gold ring set with one large red gem'),
  'item-amulet': item('a gold pendant amulet with a teal gem, hanging on a fine gold chain'),
  'item-charm': item('a carved rune stone talisman: a smooth grey river stone with one glowing teal spiral carved into it, hung on a leather cord'),
  'item-boots': item('a pair of brown leather boots with small white feathered wings at the ankles and gold buckles'),
  'item-tome': item('a thick closed magic spellbook with a violet leather cover, gold corner fittings, a gold clasp and one glowing blue gem on the cover, with no writing on it'),
  'item-horn': item('a carved war horn made from a curved ivory animal horn with gold bands and a leather strap'),

  // ---- loot and currency ----
  'chest-wood': loot(320, 'a simple closed wooden treasure chest with dark iron bands and an iron lock, seen in three-quarter view from slightly above, filling about 70 percent of the square'),
  'chest-iron': loot(320, 'a closed sturdy treasure chest of dark iron and polished steel plates with rivets and a glowing blue gem lock, seen in three-quarter view from slightly above, filling about 70 percent of the square'),
  'chest-gold': loot(320, 'a closed ornate golden treasure chest set with red and blue jewels, glowing with warm golden light and sparkles, seen in three-quarter view from slightly above, filling about 70 percent of the square'),
  coin: loot(128, 'one gold coin seen straight from the front, a perfect circle filling the frame, embossed with a simple crown inside a hexagon, a raised plain rim and no lettering on it'),
  gem: loot(128, 'one faceted bright blue-violet gemstone seen from the front, filling the frame, with crisp facets and a bright sparkle'),

  // ---- banners ----
  'banner-kingdom': banner('a royal blue heraldic shield with a gold border, bearing a golden sun with a small gold crown above it'),
  'banner-horde': banner('a rust red war banner with a jagged torn lower edge hanging from a dark wooden crossbar, bearing a simple white orc skull with two big tusks drawn as a flat stylized symbol'),

  // ---- textures ----
  'tex-grass': texture('hand-painted stylized grass seen straight from above: soft brush strokes, short chunky grass blades, bright spring green with subtle yellow-green variation, no flowers', 'slide'),
  'tex-cliff': texture('a hand-painted stylized layered rock cliff face in a cartoon game style: big chunky flat-shaded stone slabs stacked in rough layers, painted with broad soft brush strokes, warm grey-brown with darker cracks between the slabs, simple shapes and few details, no plants, no sky', 'level'),

  // ---- app icon (tools/make-icons.mjs cuts the icons from it) ----
  'icon-art': { ar: '1:1', w: 1024, res: '2k', out: path.join(here, 'icon-art.jpg'), crop: [0.147, 0.119, 0.74, 0.74], prompt: 'Square emblem illustration for a fantasy strategy game. A bold simple emblem in the centre: a thick golden hexagon-shaped shield with a royal blue banner hanging on its face, in front of a steel knight sword crossed with a jagged orc battle axe. Stylized hand-painted cartoon look, big chunky shapes, a strong clear silhouette, very few details, bright highlights, soft gradients. The background is a smooth gradient from bright green at the top to deep teal at the bottom and fills the whole square right to every edge. No rounded tile, no border, no white margin, no text, no letters, no numbers, no watermark.' },
};

// ---------- the API ----------
function call(url, body) {
  const args = ['-sS', '-m', '120', '-w', '\n%{http_code}', '-H', `Authorization: Key ${KEY}`];
  if (body) args.push('-X', 'POST', '-H', 'Content-Type: application/json', '-d', JSON.stringify(body));
  let out;
  try { out = execFileSync('curl', [...args, url], { encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { return { code: 0, json: { detail: String(e.stderr || e.message).trim().split('\n').pop() } }; }
  const cut = out.lastIndexOf('\n');
  let json;
  try { json = JSON.parse(out.slice(0, cut)); } catch { json = { detail: out.slice(0, cut).slice(0, 300) }; }
  return { code: Number(out.slice(cut + 1)), json };
}
const read = () => (fs.existsSync(TASKS) ? JSON.parse(fs.readFileSync(TASKS, 'utf8')) : {});
const write = (t) => fs.writeFileSync(TASKS, `${JSON.stringify(t, null, 1)}\n`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tasks = read();

const hiccup = (code) => code === 0 || code === 429 || code >= 500; // busy or unreachable: worth another try

// Asks for one picture. Returns 'ok'; 'later' when the service is busy; 'stop' when it refuses for
// a reason that will not go away by itself (no credits, no access), so the caller stops asking;
// 'no' when it turns this one picture down.
function submit(name) {
  const a = ART[name];
  const { code, json } = call(`${API}/${MODEL}`, { prompt: a.prompt, aspect_ratio: a.ar, resolution: a.res });
  if (!json.request_id) {
    console.log(name, 'not accepted:', code, JSON.stringify(json).slice(0, 300));
    if (code === 401 || code === 402 || code === 403 || /credit|balance|insufficient|quota|payment/i.test(JSON.stringify(json))) return 'stop';
    return hiccup(code) ? 'later' : 'no';
  }
  const old = tasks[name];
  tasks[name] = { request: json.request_id, model: MODEL, tries: [...(old?.tries || []), ...(old ? [old.request] : [])] };
  if (!tasks[name].tries.length) delete tasks[name].tries;
  write(tasks);
  console.log(name, 'asked', json.request_id);
  return 'ok';
}

// Where a request stands: 'completed' with the picture's address, 'waiting', or the status that
// ended it. The address is asked for each time and not kept: the tasks file holds request ids only.
function check(name) {
  const { code, json } = call(`${API}/requests/${tasks[name].request}/status`);
  if (json.images?.[0]?.url) return { state: 'completed', url: json.images[0].url };
  if (hiccup(code)) return { state: 'waiting' };
  return { state: ['queued', 'in_progress'].includes(json.status) ? 'waiting' : (json.status || JSON.stringify(json).slice(0, 200)) };
}

// ---------- pictures ----------
// Two ways to make a picture repeat without seams, each run along x and then along y.
// slide, for a picture that does not repeat by itself: moves it half its size along the axis, which
// puts the seam in the middle, then paints the untouched picture back over a soft band there. The
// mix keeps the contrast of the two layers (a plain cross-fade leaves a blurry stripe). Right for
// even, grainy pictures; big shapes would show through each other in the band.
function slide(px, size, axis) {
  const half = size / 2, band = size * 0.22, src = Float32Array.from(px);
  const mean = [0, 1, 2].map((c) => { let s = 0; for (let i = c; i < px.length; i += 3) s += px[i]; return s / (px.length / 3); });
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const d = Math.abs((axis === 'x' ? x : y) + 0.5 - half) / band; // 0 on the moved seam, 1 at the edge of the band
    const k = d >= 1 ? 0 : 1 - d * d * (3 - 2 * d); // share of the untouched picture
    const moved = axis === 'x' ? (y * size + (x + half) % size) * 3 : (((y + half) % size) * size + x) * 3;
    const same = (y * size + x) * 3, norm = Math.hypot(k, 1 - k);
    for (let c = 0; c < 3; c++) px[same + c] = mean[c] + ((src[same + c] - mean[c]) * k + (src[moved + c] - mean[c]) * (1 - k)) / norm;
  }
}
// level, for a picture that already nearly repeats: evens out its two opposite edges. Half of the
// difference between them, smoothed along the edge, is taken off one side and added to the other,
// fading out towards the middle. Nothing is moved, so big shapes stay whole.
function level(px, size, axis) {
  const reach = size * 0.3, soft = 5;
  const at = (line, place, c) => (axis === 'x' ? line * size + place : place * size + line) * 3 + c;
  const diff = new Float32Array(size * 3), smooth = new Float32Array(size * 3);
  for (let i = 0; i < size; i++) for (let c = 0; c < 3; c++) diff[i * 3 + c] = px[at(i, 0, c)] - px[at(i, size - 1, c)];
  for (let i = 0; i < size; i++) for (let c = 0; c < 3; c++) {
    let sum = 0, weight = 0;
    for (let k = -3 * soft; k <= 3 * soft; k++) { const g = Math.exp(-(k * k) / (2 * soft * soft)); sum += g * diff[((i + k + size) % size) * 3 + c]; weight += g; }
    smooth[i * 3 + c] = sum / weight;
  }
  for (let i = 0; i < size; i++) for (let j = 0; j < size; j++) {
    const near = Math.min(j, size - 1 - j);
    if (near >= reach) continue;
    const k = 0.5 * (1 - near / reach) ** 2 * (j < size / 2 ? -1 : 1);
    for (let c = 0; c < 3; c++) px[at(i, j, c)] += k * smooth[i * 3 + c];
  }
}
async function seamless(file, size, how) {
  const { data } = await sharp(file).removeAlpha().resize(size, size, { fit: 'cover', kernel: 'lanczos3' }).raw().toBuffer({ resolveWithObject: true });
  const px = Float32Array.from(data);
  for (const axis of ['x', 'y']) (how === 'level' ? level : slide)(px, size, axis);
  return sharp(Buffer.from(Uint8ClampedArray.from(px)), { raw: { width: size, height: size, channels: 3 } });
}

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

// Shifts a picture's average colour to the one given and keeps its texture, so an interface
// backdrop sits exactly in the interface palette.
async function recolour(img, hex) {
  const { data, info } = await img.raw().toBuffer({ resolveWithObject: true });
  const want = rgb(hex), mean = [0, 0, 0];
  for (let i = 0; i < data.length; i++) mean[i % 3] += data[i] / (data.length / 3);
  for (let i = 0; i < data.length; i++) data[i] = Math.min(255, Math.round((data[i] * want[i % 3]) / mean[i % 3]));
  return sharp(data, { raw: { width: info.width, height: info.height, channels: 3 } });
}

// Lifts a picture's dark tones so that its corners land on the colour given: an icon drawn on a
// near-black backdrop then melts into an interface panel of that colour. Bright tones stay as
// they are.
async function lift(img, hex) {
  const { data, info } = await img.raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info, patch = Math.max(2, Math.round(w * 0.03)), corner = [0, 0, 0];
  for (const [x0, y0] of [[0, 0], [w - patch, 0], [0, h - patch], [w - patch, h - patch]]) {
    for (let y = y0; y < y0 + patch; y++) for (let x = x0; x < x0 + patch; x++) for (let c = 0; c < 3; c++) corner[c] += data[(y * w + x) * 3 + c] / (4 * patch * patch);
  }
  const gain = rgb(hex).map((want, c) => (corner[c] < want ? (want - corner[c]) / (1 - corner[c] / 255) ** 3 : 0)); // never darkens
  for (let i = 0; i < data.length; i++) data[i] = Math.max(0, Math.min(255, Math.round(data[i] + gain[i % 3] * (1 - data[i] / 255) ** 3)));
  return sharp(data, { raw: { width: w, height: h, channels: 3 } });
}

const rawFile = (dir, name) => path.join(dir, `${name}-${tasks[name].request.slice(-8)}.png`);

async function convert(name, raw) {
  const a = ART[name], [rw, rh] = a.ar.split(':').map(Number), h = Math.round((a.w * rh) / rw);
  const out = a.out || path.join(outDir, `${name}.jpg`);
  let src = raw;
  if (a.crop) {
    const m = await sharp(raw).metadata(), [x, y, cw, ch] = a.crop;
    const box = { left: Math.round(x * m.width), top: Math.round(y * m.height), width: Math.round(cw * m.width), height: Math.round(ch * m.height) };
    // a box that reaches past the picture is filled by mirroring the picture's edge
    const pad = { left: Math.max(0, -box.left), top: Math.max(0, -box.top), right: Math.max(0, box.left + box.width - m.width), bottom: Math.max(0, box.top + box.height - m.height) };
    const grown = await sharp(raw).extend({ ...pad, extendWith: 'mirror' }).png().toBuffer();
    src = await sharp(grown).extract({ ...box, left: box.left + pad.left, top: box.top + pad.top }).png().toBuffer();
  }
  let img = a.tile ? await seamless(src, a.w, a.tile) : sharp(src).removeAlpha().resize(a.w, h, { fit: 'cover', kernel: 'lanczos3' });
  if (a.mean) img = await recolour(img, a.mean);
  if (a.edge) img = await lift(img, a.edge);
  // small pictures keep full colour detail: they are shown close to their real size
  await img.jpeg({ quality: 84, mozjpeg: true, chromaSubsampling: a.w <= 320 ? '4:4:4' : '4:2:0' }).toFile(out);
  console.log(name, `${a.w}x${h}`, (fs.statSync(out).size / 1024).toFixed(0), 'KB');
  // now and then the model draws an icon inside a white rounded frame: say so, to ask for it again
  if (rw === rh && !a.tile) {
    const dots = await sharp(out).resize(50, 50).raw().toBuffer();
    const light = (x, y) => 0.3 * dots[(y * 50 + x) * 3] + 0.6 * dots[(y * 50 + x) * 3 + 1] + 0.1 * dots[(y * 50 + x) * 3 + 2];
    if ([[0, 0], [49, 0], [0, 49], [49, 49]].every(([x, y]) => light(x, y) > 200)) console.log(name, 'has white corners: look at it, it may be framed');
  }
}

// the picture host takes no key: fetch the picture without the Authorization header
function download(url, raw) {
  execFileSync('curl', ['-sS', '-f', '-m', '180', '--retry', '2', '-o', `${raw}.part`, url], { stdio: ['ignore', 'ignore', 'pipe'] });
  fs.renameSync(`${raw}.part`, raw);
}

// the game reads this list to know which pictures exist
function manifest() {
  const list = {};
  for (const name of Object.keys(ART)) if (!ART[name].out && fs.existsSync(path.join(outDir, `${name}.jpg`))) list[name] = `${name}.jpg`;
  fs.writeFileSync(path.join(outDir, 'manifest.json'), `${JSON.stringify(list, null, 1)}\n`);
  return Object.keys(list).length;
}

function known(names) {
  const bad = names.filter((n) => !ART[n]);
  if (bad.length) { console.log('no such picture:', bad.join(', ')); process.exit(1); }
  return names;
}

const [cmd, ...rest] = process.argv.slice(2);
if (cmd === 'submit') {
  for (const name of rest.length ? known(rest) : Object.keys(ART).filter((n) => !tasks[n])) if (submit(name) === 'stop') break;
} else if (cmd === 'status') {
  for (const name of Object.keys(tasks)) console.log(name, check(name).state);
} else if (cmd === 'fetch' || cmd === 'run') {
  const [rawDir, ...names] = rest;
  if (!rawDir) { console.log(`usage: art.mjs ${cmd} <raw-dir> [name…]`); process.exit(1); }
  fs.mkdirSync(rawDir, { recursive: true });
  fs.mkdirSync(outDir, { recursive: true });
  known(names);
  const done = (n) => fs.existsSync(ART[n].out || path.join(outDir, `${n}.jpg`));
  // run asks again for the pictures it is given, or for every picture with no request yet; fetch asks for nothing
  const toAsk = cmd === 'run' ? (names.length ? names.slice() : Object.keys(ART).filter((n) => !tasks[n])) : [];
  // what to wait for and convert: the pictures given, else (run) those not converted yet or (fetch) all
  let waiting = (names.length ? names : Object.keys(ART)).filter((n) => tasks[n] && !toAsk.includes(n) && (cmd === 'fetch' || names.length || !done(n)));
  let refused = false, busy = 0, moved = Date.now();
  while (waiting.length || (toAsk.length && !refused)) {
    let pause = 3000;
    while (!refused && toAsk.length && waiting.length < AT_ONCE) {
      const name = toAsk.shift(), answer = submit(name);
      if (answer === 'ok') { waiting.push(name); busy = 0; moved = Date.now(); continue; }
      if (answer === 'no') continue;
      // busy: back off and ask for it again, a few times; refused: stop asking altogether
      if (answer === 'later' && ++busy <= 5) { toAsk.unshift(name); pause = 15000; break; }
      refused = true;
      console.log('stopped asking; not asked:', [name, ...toAsk].join(', '));
    }
    for (const name of waiting.slice()) {
      // a picture downloaded before is converted from that file, without asking the service
      const raw = rawFile(rawDir, name), s = fs.existsSync(raw) ? { state: 'completed' } : check(name);
      if (s.state === 'waiting' && cmd === 'run') continue;
      waiting = waiting.filter((n) => n !== name);
      moved = Date.now();
      if (s.state !== 'completed') { console.log(name, s.state === 'waiting' ? 'not ready yet' : `ended: ${s.state}`); continue; }
      try {
        if (s.url) download(s.url, raw);
        await convert(name, raw);
      } catch (e) { console.log(name, 'not fetched:', String(e.stderr || e.message).trim().split('\n').pop()); }
    }
    if (Date.now() - moved > 10 * 60e3) { console.log('nothing finished for ten minutes; still waiting for:', waiting.join(', ')); break; }
    if (waiting.length || (toAsk.length && !refused)) await sleep(pause);
  }
  console.log(manifest(), 'pictures in the manifest');
} else if (cmd === 'use') {
  const [name, n] = rest, t = tasks[name], all = t ? [...(t.tries || []), t.request] : [];
  const pick = all[Number(n) - 1];
  if (!pick) { console.log(t ? `${name}: ${all.map((r, i) => `${i + 1} = …${r.slice(-8)}`).join(', ')} (the last one is in use)` : 'usage: art.mjs use <name> <n>, for a picture that has been asked for'); process.exit(1); }
  tasks[name] = { request: pick, model: t.model, tries: all.filter((x) => x !== pick) };
  write(tasks);
  console.log(name, 'now uses', pick, '- run fetch to convert it');
} else if (cmd === 'sheet') {
  const [out, ...prefixes] = rest;
  if (!out) { console.log('usage: art.mjs sheet <out.jpg> [prefix…]'); process.exit(1); }
  const names = Object.keys(ART).filter((n) => fs.existsSync(ART[n].out || path.join(outDir, `${n}.jpg`)) && (!prefixes.length || prefixes.some((p) => n.startsWith(p))));
  const cell = Number(process.env.SHEET_CELL || 150), perRow = Number(process.env.SHEET_ROW || 11), label = 16, gap = 6;
  const W = perRow * (cell + gap) + gap, H = Math.ceil(names.length / perRow) * (cell + label + gap) + gap;
  const layers = [];
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">`;
  for (const [i, name] of names.entries()) {
    const x = gap + (i % perRow) * (cell + gap), y = gap + Math.floor(i / perRow) * (cell + label + gap);
    layers.push({ input: await sharp(ART[name].out || path.join(outDir, `${name}.jpg`)).resize(cell, cell, { fit: 'contain', background: '#141c2b' }).png().toBuffer(), left: x, top: y });
    svg += `<text x="${x + cell / 2}" y="${y + cell + 12}" font-family="sans-serif" font-size="${Math.min(12, Math.floor(cell / (name.length * 0.6)))}" fill="#fff" text-anchor="middle">${name}</text>`;
  }
  layers.push({ input: Buffer.from(`${svg}</svg>`), left: 0, top: 0 });
  await sharp({ create: { width: W, height: H, channels: 3, background: '#232f45' } }).composite(layers).jpeg({ quality: 88 }).toFile(out);
  console.log(out, `${W}x${H}`, names.length, 'pictures');
} else console.log('usage: art.mjs run|submit|status|fetch|use|sheet');
