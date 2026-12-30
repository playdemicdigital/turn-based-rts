// The list of 3D assets Tripo generates for Hexmarch, with the prompt for each and how the
// converter should pose it. Used by tools/pipeline.mjs (generate) and tools/convert-models.mjs.
//
// kind: 'rig'    a character: rigged and animated by Tripo, written as <name>.rig.json
//       'static' anything else: written as <name>.mesh.json
// fit:  which extent becomes 1 unit after conversion ('height', 'width' = longest ground side)
// yaw:  degrees about +Y applied so the model faces +Z (set after looking at tools/preview.html);
//       roll (about Z) and tilt (about X) are applied before it. Characters find their own yaw
//       from their feet.
// clips: which Tripo animation presets a character gets (idle, run, slash, shoot, hurt, fall).
// hold: true keeps the pipeline from generating the asset (remove it to generate).

const CHARACTER = 'Full body fantasy game character standing in A-pose with both arms held out away from the body, legs slightly apart, facing forward. Stylized low-poly mobile strategy game miniature, chunky cartoon proportions with a large head, big hands and big boots, hand-painted flat colors with soft gradients, clean simple shapes, matte.';
const PROP = 'Stylized low-poly fantasy mobile strategy game asset, chunky cartoon proportions, hand-painted flat colors with soft gradients, clean simple shapes, matte, single object, no ground base.';
const MOUNTED = 'Stylized low-poly fantasy mobile strategy game miniature, chunky cartoon proportions, hand-painted flat colors with soft gradients, clean simple shapes, matte, single object, no ground base.';

export const MODEL_VERSION = 'v3.0-20250812';

const HERO = ['idle', 'run', 'slash', 'hurt', 'fall'];
const HERO_RANGED = ['idle', 'run', 'shoot', 'hurt', 'fall'];
const TROOP = ['idle', 'run', 'slash', 'fall'];
const TROOP_RANGED = ['idle', 'run', 'shoot', 'fall'];

export const ASSETS = {
  // ---- heroes (rigged) ----
  knight: { kind: 'rig', clips: HERO, faces: 5000, tex: 512, prompt: `A noble knight captain hero: polished silver plate armor with a royal blue tabard and gold trim, open-faced helmet with a tall blue plume, short brown beard, short blue cape. The right hand grips a broad longsword that points outward away from the body, the left arm carries a blue kite shield with a gold sun emblem. ${CHARACTER}` },
  ranger: { kind: 'rig', clips: HERO_RANGED, faces: 5000, tex: 512, prompt: `A woodland ranger heroine: forest green hooded cloak with the hood up, long auburn braid over one shoulder, brown leather armor and bracers, tall boots, a quiver of arrows on her back. The left hand holds a wooden longbow out to the side. ${CHARACTER}` },
  mage: { kind: 'rig', clips: HERO, faces: 5000, tex: 512, prompt: `An arcane sorceress heroine: long violet robes with gold star trim, a wide-brimmed pointed violet wizard hat, long silver hair, a glowing blue crystal amulet. The right hand holds a tall wooden staff topped with a glowing blue crystal, held out to the side. ${CHARACTER}` },
  cleric: { kind: 'rig', clips: HERO, faces: 5000, tex: 512, prompt: `A stout friendly battle priest hero: white and gold hooded robes with a golden sun emblem on the chest, bald head with a bushy grey beard, wide red sash belt. The right hand holds a golden flanged mace out to the side. ${CHARACTER}` },
  berserker: { kind: 'rig', clips: HERO, faces: 5000, tex: 512, prompt: `A hulking orc berserker hero: green skin, big lower tusks, a red war-paint stripe across the face, black top-knot hair, grey wolf-fur shoulder pauldrons, bare chest with leather straps, iron bracers, brown fur kilt. Each hand grips a heavy single-bladed battle axe held outward away from the body. ${CHARACTER}` },
  rogue: { kind: 'rig', clips: HERO, faces: 5000, tex: 512, prompt: `A nimble assassin heroine: dark teal hooded cloak with the hood up and a half-mask over the lower face, fitted black leather armor with silver buckles, a purple sash. Each hand holds a curved dagger pointing outward away from the body. ${CHARACTER}` },
  shaman: { kind: 'rig', clips: HERO, faces: 5000, tex: 512, prompt: `A small goblin shaman hero: light green skin, long pointed ears, a wooden tribal mask pushed up on the forehead with red and blue feathers, a purple ragged robe and a bone necklace. The right hand holds a crooked wooden staff topped with a small skull and feathers, held out to the side. ${CHARACTER}` },
  engineer: { kind: 'rig', clips: HERO_RANGED, faces: 5000, tex: 512, prompt: `A stout dwarf engineer heroine: big red braided pigtails, brass goggles on the forehead, a brown leather apron over a mustard shirt, heavy gloves, a tool belt with round black bombs. The right hand holds a short brass blunderbuss pointing outward away from the body. ${CHARACTER}` },

  // ---- kingdom troops ----
  footman: { kind: 'rig', clips: TROOP, faces: 4000, tex: 512, prompt: `A kingdom foot soldier: steel kettle helmet, chainmail under a plain blue tabard, brown boots. The right hand holds a short spear upright out to the side, the left arm carries a round blue and white shield. ${CHARACTER}` },
  bowman: { kind: 'rig', clips: TROOP_RANGED, faces: 4000, tex: 512, prompt: `A kingdom archer: blue hood and short blue cape, padded tan jerkin, leather bracers, a quiver of arrows on the back. The left hand holds a simple wooden bow out to the side. ${CHARACTER}` },
  champion: { kind: 'rig', clips: TROOP, faces: 4500, tex: 512, prompt: `A towering kingdom champion in heavy full plate armor with gold trim, a great helm with a blue crest and a long blue cape. The right hand grips a massive stone-headed warhammer held outward away from the body. ${CHARACTER}` },
  lancer: { kind: 'static', faces: 5000, tex: 512, fit: 'height', prompt: `A kingdom knight cavalryman riding a sturdy brown warhorse: steel armor, a blue tabard and a blue horse blanket with gold trim, holding a long lance upright with a small blue pennant, a small shield on the other arm. The horse stands on all four legs. ${MOUNTED}` },

  // ---- horde troops ----
  grunt: { kind: 'rig', clips: TROOP, faces: 4000, tex: 512, prompt: `An orc warrior grunt: green skin, lower tusks, a dented iron helmet, patched brown leather armor with a red cloth sash, a spiked iron shoulder pad. The right hand holds a jagged cleaver sword pointing outward, the left arm carries a round wooden shield with iron spikes. ${CHARACTER}` },
  gobarcher: { kind: 'rig', clips: TROOP_RANGED, faces: 4000, tex: 512, prompt: `A scrawny goblin archer: green skin, long pointed ears, a red hood, a ragged brown tunic, bare feet, a quiver of black arrows on the back. The left hand holds a crude short bow out to the side. ${CHARACTER}` },
  troll: { kind: 'rig', clips: TROOP, faces: 4500, tex: 512, prompt: `A huge hulking cave troll: blue-grey warty skin, a small head with big lower tusks and droopy ears, enormous arms and a round belly, a loincloth of animal hides. The right hand holds a huge wooden club studded with iron nails, held outward away from the body. ${CHARACTER}` },
  wolfrider: { kind: 'static', faces: 5000, tex: 512, fit: 'height', prompt: `A small green goblin raider riding a large grey dire wolf: red hood, a crude spear held upright, a leather saddle with bone trinkets. The wolf stands on all four legs. ${MOUNTED}` },

  // ---- neutral monsters ----
  skeleton: { kind: 'rig', clips: TROOP, faces: 4000, tex: 512, prompt: `An undead skeleton warrior: bleached bones, a rusty dented helmet, tattered dark red rags around the waist. The right hand holds a rusty sword pointing outward, the left arm carries a broken round wooden shield. ${CHARACTER}` },
  golem: { kind: 'rig', clips: TROOP, faces: 4500, tex: 512, prompt: `A hulking stone golem: a body built of big mossy grey boulders, glowing teal runes carved into its chest and arms, glowing teal eyes, huge stone fists, no weapon. ${CHARACTER}` },

  // ---- buildings ----
  keep: { kind: 'static', faces: 6000, tex: 512, fit: 'width', prompt: `A small sturdy fantasy castle made of simple solid shapes: one big square stone keep tower with a crenellated top and a pointed blue tiled roof, four short round corner turrets with blue cone roofs joined by thick walls, a big arched wooden gate in front, warm pale grey stone blocks. Solid, clean, toy-like. ${PROP}` },
  warcamp: { kind: 'static', yaw: -90, faces: 5000, tex: 512, fit: 'width', prompt: `A compact orc war fortress: a squat tower of dark timber logs and rough stone ringed by a palisade of sharpened wooden stakes, iron spikes, a big horned skull above the gate, ragged red banners. Compact round footprint. ${PROP}` },
  village: { kind: 'static', faces: 5000, tex: 512, fit: 'width', prompt: `A tiny medieval hamlet standing on a thin round disc of trodden earth: three little cottages with timber frames, white plaster walls and warm terracotta roofs around a small stone well, a haystack and a short wooden fence. Compact and toy-like. Stylized low-poly fantasy mobile strategy game asset, chunky cartoon proportions, hand-painted flat colors with soft gradients, clean simple shapes, matte.` },

  // ---- nature and props ----
  pine: { kind: 'static', faces: 1500, tex: 256, fit: 'height', prompt: `A single stylized pine tree with three stacked chunky cone layers of dark green needles and a short brown trunk. ${PROP}` },
  oak: { kind: 'static', faces: 1500, tex: 256, fit: 'height', prompt: `A single stylized round leafy tree with a fat brown trunk and a big puffy bright green canopy made of a few rounded clumps. ${PROP}` },
  rock: { kind: 'static', faces: 1500, tex: 256, fit: 'width', prompt: `A cluster of three chunky grey granite boulders with flat facets and patches of green moss. ${PROP}` },
  mountain: { kind: 'static', faces: 2500, tex: 512, fit: 'width', prompt: `A steep rocky mountain peak with layered grey-brown cliffs, sharp flat facets and a small snow cap on the summit. ${PROP}` },
  bridge: { kind: 'static', faces: 2500, tex: 256, fit: 'width', prompt: `A short straight wooden plank bridge, slightly arched, with a rope railing on four thick log posts on each side. ${PROP}` },
  chest: { kind: 'static', yaw: -90, faces: 2000, tex: 256, fit: 'width', prompt: `A wooden treasure chest with thick gold bands and a big gold lock, its lid slightly open showing glowing gold coins inside. ${PROP}` },
  ruin: { kind: 'static', faces: 2500, tex: 256, fit: 'width', prompt: `Ancient stone ruins: two broken mossy pillars of different heights and a fallen carved stone block between them. ${PROP}` },
  bush: { kind: 'static', faces: 1000, tex: 256, fit: 'width', prompt: `A small round bush with bright green leaves and a few tiny white flowers. ${PROP}` },
};
