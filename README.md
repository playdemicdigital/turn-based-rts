# Hexmarch

A 3D turn-based fantasy strategy RPG for phones, played in the browser. You lead knights, archers,
mages, orcs and goblins across floating hexagon islands.

**Play:** https://playdemicdigital.github.io/turn-based-rts/ (on a phone: open it in the browser and
choose "Add to Home Screen" to install it as an app).

- **Skirmish**: four heroes a side, the last squad standing wins (about 10 minutes).
- **Campaign** of 16 stages, free battles against bots (easy, normal, hard), and **1 v 1 online**
  against a friend through a room link.
- **RPG progress**: eight heroes with levels, two skills and a passive each (three ranks), gear in
  three slots with five rarities, chests and item upgrades. Progress counts
  everywhere, also against friends. It is stored on the device; Settings has a save code to move it.

## Switched off, kept for later

- **Conquest** (capture villages for gold, train troops, destroy the enemy stronghold; 15 to 25
  minutes) is not offered in the menus. Its rules, maps, bot and its own sixteen campaign stages
  (`STAGES_CONQUEST` in `js/sim/progression.js`) are all still in the code: add `'conquest'` to
  `MODES` in `js/config.js` to show it again in the Battle and Friend screens, with the Armory's
  warband upgrades. The campaign is the one for the first entry of `MODES`.
- **Counter-attacks** (a unit that survives a basic attack striking back at once) are off:
  `RULES.counter` in `js/sim/data.js`. Nobody strikes back during the attacker's turn.

## How it is built

A static site with no build step: plain ES modules, [three.js](https://threejs.org) from a CDN, and
assets as JSON, JPEG, PNG and MP3. This branch (`gh-pages`) is what GitHub Pages serves.

| Path | What it is |
|---|---|
| `index.html`, `css/game.css` | The page and all styling |
| `js/main.js` | Start-up; glue between menus, matches, the online room and the save |
| `js/match.js` | Runs one match: taps to commands, bot and remote turns, playback |
| `js/sim/` | The rules, with no page code in them (they also run under Node) |
| `js/sim/game.js` | State, movement, combat, skills, turns, commands, checksums |
| `js/sim/data.js` | Every unit, skill, status and rule number |
| `js/sim/mapgen.js` | Seeded, mirror-symmetric maps |
| `js/sim/ai.js` | The bot |
| `js/sim/progression.js` | Levels, gear, chests, campaign stages, match rewards |
| `js/render/` | The 3D view: `world.js` (island), `actors.js` (units), `view.js` (camera, highlights, effects, event playback), `models.js` and `assets.js` (loading) |
| `js/ui/` | Menus (`screens.js`), the animated results screen (`results.js`), battle HUD (`hud.js`), helpers |
| `js/net/net.js` | Online rooms over WebRTC (PeerJS and its free public server) |
| `js/audio.js`, `js/save.js`, `js/config.js` | Sound, saving, build label |
| `assets/models/` | 3D models as `<name>.mesh.json` or `.rig.json` (skinned, with clips) plus `.color.jpg` |
| `assets/art/`, `assets/audio/`, `icons/` | Pictures, sounds and music, app icons |
| `sw.js`, `manifest.webmanifest` | Offline cache and install data (`sw.js` is written by a tool) |
| `tools/` | Asset pipelines and tests, see below |

Online matches send only commands: both devices run the same rules from the same seed and compare a
checksum after every command; if they ever differ, the host's position is sent across. A dropped
link reconnects by itself, and either side can hand the absent player to a bot.

## Changing things

- Bump `BUILD` in `js/config.js`, then run `node tools/build-sw.mjs` so installed copies update.
- All balance numbers are in `js/sim/data.js` and `js/sim/progression.js`.

## Tools (need Node 22; `npm install` for their packages)

| Tool | Use |
|---|---|
| `tools/assets.config.mjs` | Every 3D asset with its Tripo prompt |
| `tools/pipeline.mjs <raw-dir>` | Generates, rigs and animates the models with Tripo; ids in `tools/tasks.json` |
| `tools/convert-models.mjs <raw-dir> assets/models` | Turns the downloaded GLB files into the game's JSON and JPEG |
| `tools/art.mjs`, `tools/make-icons.mjs` | Pictures with Higgsfield, app icons |
| `tools/sounds.mjs` | Sound effects and music with ElevenLabs |
| `tools/build-sw.mjs` | Rewrites `sw.js` from the files that exist |
| `tools/preview.html`, `tools/board.html`, `tools/shoot.cjs`, `tools/eval.cjs` | Look at models or a battlefield in headless Chromium |
| `tools/play.cjs` | Opens the whole game in headless Chromium for scripted tests |

Tests:

```
node tools/tests/fuzz.mjs 200          # random legal play: rules never break, two copies stay in step
node tools/tests/bots.mjs 40           # bot against bot: games finish, balance by side, level and turn order
node tools/tests/bots.mjs 40 stages    # every campaign stage with a stand-in player at the stage's level
node tools/tests/bots.mjs 2000 heroes  # how often each hero is on the winning side
node tools/tests/online.cjs skirmish   # two browsers play an online match through a local PeerJS server
                                       # (`conquest --max=110` checks the first 110 commands of that mode)
```

## Credits

3D models, rigs and animations made with Tripo; pictures and icons with Higgsfield (Seedream);
sound effects and music with ElevenLabs. Code written with Claude Code.
