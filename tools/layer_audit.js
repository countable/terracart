// Display-layer audit — pins the order of the world's draw layers.
//
// Phaser draws a scene's display list in INSERTION order, so the sequence of
// `this.x = this.add.graphics() / this.add.container()` calls in MapScene's
// create() *is* the z-order. Nothing in the code says so out loud, which makes
// it very easy to add a layer in a reasonable-looking place and silently break
// something drawn three hundred lines away.
//
// The bug that motivated it: the out-of-reach dim was painted into cellGfx,
// the BOTTOM-most layer, so it only darkened the base terrain fill and every
// piece of ground decoration above it stayed at full brightness outside the
// lit area.
//
// These checks are about ORDER ONLY. They deliberately do not care how many
// layers exist or what any of them paint — just that the ones whose stacking
// carries meaning stay in the right sequence relative to each other.

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

// The display list, in insertion order: every `this.<name> = this.add.<kind>()`
// in source order. setDepth() overrides are handled separately below.
function displayLayers() {
  const src = fs.readFileSync(path.resolve(ROOT, 'src/scene_create.js'), 'utf8');
  // A BakedGfx (render.js) adds its image to the display list where it is
  // constructed, so it holds its place exactly like an add.image().
  const re = /this\.(\w+)\s*=\s*(?:this\.add\.(?:graphics|container|image)|new Render\.BakedGfx)\(/g;
  const out = [];
  const seen = new Set();
  for (const m of src.matchAll(re)) {
    // Aliases (plantedContainer = worldContainer) are plain assignments and
    // don't match; a genuine re-creation of the same name would, so keep the
    // FIRST occurrence, which is the one that fixes its place in the list.
    if (seen.has(m[1])) continue;
    seen.add(m[1]);
    // A layer given an explicit depth is no longer ordered by insertion, so it
    // is not part of this ordering contract.
    const tail = src.slice(m.index, src.indexOf('\n', m.index) + 1);
    if (/setDepth\(/.test(tail)) continue;
    out.push(m[1]);
  }
  return out;
}

const idx = (layers, name) => layers.indexOf(name);

// Layers that draw GROUND: the terrain and everything decorating it. All of
// these must sit below the lighting layer, or the dim cannot reach them.
const GROUND = [
  'cellGfx',           // base terrain fill
  'gridContainer',     // dashed cell grid (a baked image — render.js BakedGfx)
  'cobbleContainer',   // ground decoration (the pier plank)
  'letterContainer',   // road name lettering
  'roadGeomContainer',
  'padContainer',      // treasure plinths
  // Traps (src/traps.js) lie FLAT on the ground, so they are ground
  // decoration — and being below the lightmap is load-bearing, not incidental:
  // a hidden trap has to be spottable in daylight and invisible in an unlit
  // cave cell, and the lightmap is what decides which.
  'trapContainer',
  'shadowContainer',
  'atmosGroundGfx',    // biome haze over the ground
];

// Layers that draw STANDING things. These sit ABOVE the reach layer (its
// white outline is ground-level) and BELOW the lightmap, which dims a sprite
// with the ground it stands on, so a house outside the bubble does not
// read as a sticker on dark ground.
// Castle walls, turrets and flags are children of this same sorted layer.
const SPRITES = ['raisedPropContainer', 'worldContainer'];

// The LIGHTMAP (src/lighting.js): every light added into one texture,
// multiplied over the world. Above every ground layer, the halo and the
// sprites; below the labels, which are UI and stay crisp in the dark.
const LIGHT = 'lightMap';

// Fog of war sits at the very TOP of the world display list. Every darkening
// pass before it had to learn the same lesson: a dim only reaches what is
// BELOW it (the out-of-reach wash started in cellGfx and left the biome seams
// glowing; the distance falloff had to move above the sprites so rim objects
// stopped reading as stickers on dark ground). Fog makes the strongest claim of
// the three — "you have not been here" — so it must cover the sprites AND the
// label layer, which is otherwise crisp UI and would name a shop the player has
// never found.
const FOG = 'fogContainer';
// The particle-burst layer (src/particles.js): gold stars off a fanfare,
// chips off a street coming back, leaf flecks off a growing crop.
const FX = 'fxContainer';
// The shiny sparkles and the glint rock's star (render.js sparkList): a catch
// of light, self-lit — above the lightmap like the bursts, below the labels.
const SPARK = 'sparkContainer';
const BELOW_FOG = [...GROUND, ...SPRITES,
  'reachGfx', 'gasGfx', LIGHT, 'atmosRimGfx', FX, SPARK, 'labelContainer', 'tierGfx'];

const CHECKS = [
  {
    name: 'layers: step-over meshes cover ground shadows and remain below the player',
    run: () => {
      const layers = displayLayers(), props = idx(layers, 'raisedPropContainer');
      if (props <= idx(layers, 'shadowContainer') || props >= idx(layers, 'worldContainer')) {
        throw new Error('raisedPropContainer must draw above ground shadows and below world sprites');
      }
      const src = fs.readFileSync(path.resolve(ROOT, 'src/scene_create.js'), 'utf8');
      if (!src.includes('this.raisedPropContainer.setMask(mask)')) {
        throw new Error('raisedPropContainer must use the world viewport mask');
      }
    },
  },
  {
    name: 'layers: cell gas veils sprites and shares their lighting and viewport mask',
    run: () => {
      const layers = displayLayers();
      if (idx(layers, 'gasGfx') <= idx(layers, 'worldContainer')) {
        throw new Error('gasGfx must sit above world sprites');
      }
      const src = fs.readFileSync(path.resolve(ROOT, 'src/scene_create.js'), 'utf8');
      if (!src.includes('this.gasGfx.setMask(mask)')) {
        throw new Error('gasGfx must use the world viewport mask');
      }
    },
  },
  {
    name: 'layers: the display list is actually parseable',
    run: () => {
      const layers = displayLayers();
      if (layers.length < 15) {
        throw new Error(`only found ${layers.length} display layers — the scanner is broken`);
      }
      const missing = BELOW_FOG.filter((n) => idx(layers, n) < 0);
      if (missing.length) {
        throw new Error(`layers not found in create(): ${missing.join(', ')}`);
      }
    },
  },
  {
    name: 'layers: the reach layer covers every ground layer',
    run: () => {
      const layers = displayLayers();
      const lit = idx(layers, 'reachGfx');
      const below = GROUND.filter((n) => idx(layers, n) > lit);
      if (below.length) {
        throw new Error(`${below.join(', ')} draw ABOVE the reach layer, so they would cover the ` +
          'unmapped-tile reveal it carries. Move reachGfx above them in MapScene.create().');
      }
    },
  },
  {
    name: 'layers: the reach layer stays below the standing sprites',
    run: () => {
      const layers = displayLayers();
      const lit = idx(layers, 'reachGfx');
      const above = SPRITES.filter((n) => idx(layers, n) < lit);
      if (above.length) {
        throw new Error(`${above.join(', ')} draw BELOW the reach layer, so its reveal would be ` +
          'drawn over a tree standing on it.');
      }
    },
  },
  {
    name: 'layers: the lightmap covers the ground, the halo and the sprites',
    run: () => {
      const layers = displayLayers();
      const light = idx(layers, LIGHT);
      const above = [...GROUND, ...SPRITES, 'reachGfx', 'gasGfx'].filter((n) => idx(layers, n) > light);
      if (above.length) {
        throw new Error(`${above.join(', ')} draw above ${LIGHT}, so they would stay lit outside ` +
          'every light — the darkness only reaches what is below it. This is how the biome seams ' +
          'once glowed in the dark and rim objects read as stickers on dark ground. Move lightMap ' +
          'after them in MapScene.create().');
      }
    },
  },
  {
    name: 'layers: the lightmap stays below the labels',
    run: () => {
      const layers = displayLayers();
      const light = idx(layers, LIGHT);
      if (idx(layers, 'labelContainer') < light) {
        throw new Error('labelContainer draws below the lightmap — POI name tablets are UI and ' +
          'must stay crisp in the dark.');
      }
    },
  },
  {
    name: 'layers: the particle bursts sit above the lightmap and below the labels',
    run: () => {
      const layers = displayLayers();
      const fx = idx(layers, FX);
      if (fx < idx(layers, LIGHT)) {
        throw new Error(`${FX} draws below ${LIGHT} — a burst is bright by definition, and a gold ` +
          'star multiplied by the night dim is a grey smudge. Move fxContainer after lightMap in ' +
          'MapScene.create().');
      }
      if (fx > idx(layers, 'labelContainer')) {
        throw new Error(`${FX} draws above labelContainer — a puff of chips over a POI name ` +
          'tablet is noise on UI. Move fxContainer before labelContainer.');
      }
    },
  },
  {
    name: 'layers: the shiny sparkles and the glint are self-lit — above the lightmap, below the labels',
    run: () => {
      const layers = displayLayers();
      const spark = idx(layers, SPARK);
      if (spark < idx(layers, LIGHT)) {
        throw new Error(`${SPARK} draws below ${LIGHT} — a glint multiplied by the cave dark is a grey ` +
          'fleck nobody sees. Move sparkContainer after lightMap in MapScene.create().');
      }
      if (spark > idx(layers, 'labelContainer')) {
        throw new Error(`${SPARK} draws above labelContainer — a sparkle over a POI name tablet is ` +
          'noise on UI. Move sparkContainer before labelContainer.');
      }
    },
  },
  {
    name: 'layers: the reach passes paint onto the lighting layer, not the terrain',
    run: () => {
      const src = fs.readFileSync(path.resolve(ROOT, 'src/render.js'), 'utf8');
      const start = src.indexOf('const gr = scene.reachGfx');
      if (start < 0) {
        throw new Error('render.js no longer routes the reach passes through a lighting layer');
      }
      // The block runs to the atmosphere washes, the next pass after it.
      const end = src.indexOf('// Atmosphere washes.', start);
      if (end < 0) throw new Error('could not find the end of the reach block in render.js');
      const block = src.slice(start, end);
      // A bare `g.` in this block means a pass slipped back onto the terrain
      // graphics — the original bug, one call at a time.
      const stray = block.match(/(?<![\w.])g\.(fillRect|fillStyle|lineStyle|lineBetween)/g);
      if (stray) {
        throw new Error(`${stray.length} reach pass(es) still paint onto the terrain layer ` +
          `(${[...new Set(stray)].join(', ')}) — they will not darken ground decoration.`);
      }
    },
  },
];

module.exports = { CHECKS, displayLayers, GROUND, SPRITES, LIGHT, FOG, BELOW_FOG };
