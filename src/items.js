// Item & crop registry: all per-crop config, item definitions, prices, and
// the inventory-icon resolver. Extracted from app.js so the catalog lives
// in one place and changes to the crop roster don't require editing logic.
//
// Depends on:
//   util.js (fnv1a, for the per-cell sprite-variant hash). Pure data + small
//   lookup helpers otherwise. Must load BEFORE
//   loot.js (lootFlashColor reads itemTierOf) and app.js.
//
// Exports as globals:
//   CROP_ROW, MAX_GROWTH_STAGE, PRODUCE_COL, SEEDBOX_COL, CROPS_SHEET_COLS
//   SPRING_CROPS_COLS, CROP_SPRITE, wildplantFrame, inventoryIconSource
//   MINERAL_TIERS, mineralRockFrame, mineralBarId
//   CROP_NAMES, ITEMS, ITEM_BY_ID
//   PRICES, BUY_LIST, STARTING_MONEY
//   NON_TILLABLE, isTillable, isTillableCell   (which ground takes a hoe)
//   INV_CATS, INV_CAT_BY_KEY, invCatForItem    (the inventory's type tabs)
//   WAND_SPEC, wandChargesLeft, wandReadyIn, spendWandCharge (a wand's charges)

// Crops sheet (the crop atlas, 9 cols x 16 rows of 16x16 cells).
// Each crop = 1 row. In-world growth: col 0 (sprout) → col 4 (harvestable).
// Inventory icons: col 7 = produce, col 8 = seed.
const CROP_ROW = {
  rainberry: 0, pairy: 1, gemfruit: 2, nut: 3, rubble: 4, coffee: 5,
  potato: 6, iceflower: 7, fireflower: 8, sunflower: 9,
  // Potato uses Spring Crops row 5, freeing the original row for Dawnfruit.
  dawnfruit: 6,
  // Cress uses Spring Crops row 3, leaving this original cabbage row unused.
  miracle_lettuce: 11,
  // Starfruit reuses the otherwise-unused green fruit-tree row in Crops.png.
  // Berry’s nominal row 10 is overridden by Spring Crops below, so both
  // the mature fruit and its seed badge remain distinct on every surface.
  starfruit: 10,
  // Spring Crops residents — their on-sheet row is overridden in CROP_SPRITE
  // below (springcrops row 1/3/7). The CROP_ROW value here is just the
  // unused index in Crops.png that the fallback path would use; never
  // actually reached because CROP_SPRITE intercepts first.
  berry: 10, cress: 11, onion: 12,
  // tree + shrub are not crops: chopping one drops the 'wood' ore-category item directly.
};
const MAX_GROWTH_STAGE = 4; // cols 0..4 inclusive: 5 stages, 4 waterings to mature
const PRODUCE_COL = 7;
const SEEDBOX_COL = 8;
const CROPS_SHEET_COLS = 9; // Crops.png is 9 cols wide

// Per-crop sprite override. Crops listed here use Spring Crops.png (14×8 of 16×16,
// 224×128 total) instead of Crops.png. Spring Crops layout on each crop's row:
//   col 0  = "just planted" / stage 0 (in-world growth sprite)
//   cols 1-4 = growth stages 1..4 (4 = mature, harvestable)
//   col 7  = seed INVENTORY icon, col 8 = produce INVENTORY icon
// (the seed/produce *inventory* columns are 7/8 — see inventoryIconSource;
// don't confuse col 0's in-world stage-0 sprite with the col-7 seed icon.)
const SPRING_CROPS_COLS = 14;
// Fruiting and ordinary bushes share every foliage pixel and the same geometry.
const BUSH_SPRITE = { sheet: 'bushes', custom: true, frames: [0, 1, 2, 3, 4, 5, 6, 7], scale: 1 };
const MUSHROOM_SPRITE = { sheet: 'selected_mushroom', custom: true, frames: [0], scale: 1.1016, caveFrames: [2, 3] };
const CROP_SPRITE = {
  creeping_vine: { sheet: 'zone_hedge', custom: true, frame: 0, scale: 1 },
  white_flower: { sheet: 'street_decor_white_flower', custom: true, frame: 0, scale: 1.4 },
  yellow_flower: { sheet: 'street_decor_yellow_flowers', custom: true, frame: 0, scale: 1.4 },
  golden_flower: { sheet: 'street_decor_golden_flowers', custom: true, frame: 0, scale: 1.4 },
  young_fern: { sheet: 'street_decor_young_fern', custom: true, frame: 0, scale: 1.4 },
  golden_bowl: { sheet: 'street_decor_golden_bowl', custom: true, frame: 0, scale: 1.4 },
  bone_fragments: { sheet: 'street_decor_bone_fragments', custom: true, frame: 0, scale: 1.4 },
  slime_slick: { sheet: 'street_decor_green_slick', custom: true, frame: 0, scale: 1.4 },

  potato: { sheet: 'springcrops', row: 5 },
  // Preserve seed, produce and growing-stage art; every mature berry bush
  // uses the ordinary bush with berries overlaid, including farmed bushes.
  berry:  { sheet: 'springcrops', row: 1,
    mature: { ...BUSH_SPRITE, texture: 'bushes_fruiting' } },
  // The wild poisonberry: the same bush, its berries teal (textures.js
  // makeBerryBushTexture). Wild only — no seed, no growth stages.
  poisonberry: { ...BUSH_SPRITE, texture: 'bushes_poisonberry' },
  // THE GOLDEN BERRY BUSH: the same bush, its berries gold — rare (items.js
  // goldenBushCrop: GOLDEN_BUSH_SHARE of a Berry Lane's bushes, a sixth of
  // that of every other bush placement). Wild only.
  goldenberry: { ...BUSH_SPRITE, texture: 'bushes_goldenberry' },
  cress:  { sheet: 'springcrops', row: 3 },   // spoon-leaf watercress
  onion:  { sheet: 'springcrops', row: 7 },   // brown bulb with green tops
  // Approved long grass shares its inventory sprite. Petnip retains its authored art.
  longgrass: { sheet: 'selected_longgrass', custom: true, frame: 0, scale: 1.16 * 0.9 },
  petnip: { sheet: 'petnip', custom: true, frame: 0, scale: 1.16 * 0.85 },
  nettle: { sheet: 'props', custom: true, frame: 33, scale: 1.13 },
  // Shrub looks share harvesting; brambles mark thorny groves and roads.
  shrub: { sheet: 'selected_shrub', custom: true, frames: [0], scale: 1.5,
    looks: { bramble: { sheet: 'bramble', shadow: true, custom: true, frames: [0], scale: 4 / 3 }, clipped: { sheet: 'approved_clipped_hedge', shadow: true, custom: true, frames: [0], scale: 0.8 } } },
  // Surface choices vary stably; the two existing blue cave caps remain distinct.
  mushroom: MUSHROOM_SPRITE,
  mushroom_bush: MUSHROOM_SPRITE,
  // Keep planted-rock growth stages; mature and wild rocks use the selected art.
  rubble: { mature: { sheet: 'selected_rubble', custom: true, frames: [0], scale: 1.5 } },
  // Approved shell is exported from the original art into a 24px cell.
  // Map and inventory share its frame; display scaling keeps the same footprint.
  shell: { sheet: 'shell_sheet', custom: true, frames: [0], scale: 4 / 3 },
  // Torch — the consumable lying on a level-1 cave floor (worldgen.js
  // caveFloorTorches); the floor pickup uses the shared crop renderer.
  torch: { sheet: 'icon_torch', custom: true, frame: 0, scale: 1.36 },
  // Ordinary wild blooms use the same pink blossom as their inventory icon.
  flowers: { sheet: 'props', custom: true, frame: 12, scale: 1.13 },
  // ── Rare wild flora ── prized foraged flowers. Each is a distinct
  // single-cell flower frame off Props.png (22-col grid; frame = row*22 + col).
  // They spawn sparsely on a matching biome (see the per-biome flora in
  // src/biome_profiles.js) and pick like any wildplant. scale 1.13 renders the
  // 16px frame at ~18px so blooms read as small flowers tucked in the tile.
  forgetmenot: { sheet: 'props', custom: true, frame: 76,  scale: 1.13 },  // blue forget-me-not cluster (row 3, col 10)
  marigold:    { sheet: 'props', custom: true, frame: 34,  scale: 1.13 },  // golden marigold (row 1, col 12)
  wildrose:    { sheet: 'props', custom: true, frame: 30,  scale: 1.13 },  // red wild rose (row 1, col 8)
  starflower:  { sheet: 'props', custom: true, frame: 102, scale: 1.13 },  // glowing purple star-flower (row 4, col 14)
  // ── Street variants (src/street_variants.js) — both CHOPPED like a shrub
  // (WILDPLANT_RULES below), never scenery. The barricade road's barricade
  // uses approved 24px art; clipped hedges still harvest as shrubs.
  barricade:   { sheet: 'barricade', custom: true, frame: 0, scale: 4 / 3 },
  giant_mushroom: { sheet: 'zone_objects', custom: true, frame: 40, scale: 4 / 3, seat: true },
  // ── Influence zones (src/zones.js) — the tar yard's FLINT: a ground
  // pickup (WILDPLANT_RULES.flint below), the generated 16px nodule. One
  // frame of art, listed.
  flint:       { sheet: 'flint', custom: true, frames: [0], scale: 1.36 },
  // ── The TIDE LINE (src/scenic.js) — what the sea leaves on the waterline
  // each UTC day, beside the shell: a sea-worn DRIFTWOOD branch. The
  // generated 16px placeholder, one frame of art, listed. (The message
  // bottle is an object, not a tide crop — render.js RENDER_SPEC.bottle.)
  driftwood:   { sheet: 'driftwood', custom: true, frames: [0], scale: 1.36 },
};

// ── Which frame does THIS wild plant draw? ─────────────────────────────────
// The custom-sheet crops whose look varies per cell — the shell's three
// cowries, the mushroom's two luminous cave caps — resolve their frame HERE,
// so the "which look does this cell get" hash cannot differ between the two
// branches that ask, and so the frame can only ever be one the crop declares.
//
// The key is the wildplant's own ID (`wp_<tx>_<ty>_<ix>_<iy>`, minted per cell
// by the rasterizer), hashed as a STRING, falling back to the tile-local cell
// for the wildplants that carry no id. It has to be stable, because the same
// cell must show the same shell across a reload and a tile rebuild — and it
// has to be the WHOLE id (id length is near-constant within a tile, and
// `_ix`/`_iy` are deleted by the rasterizer's occupancy pass before drawing).
// Salted so it can't line up with the other id-derived hashes (shinyHash01).
function wildplantVariantHash(p) {
  const id = (p && (p.wildId || p.id));
  const key = id != null ? String(id) : `${(p && p._ix) ?? 0}_${(p && p._iy) ?? 0}`;
  return fnv1a(key + '#variant');
}
// These placement looks retain the base crop's harvest and inventory icon.
// Zone materialLooks chooses authored looks; ordinary wetland-edge grass is
// stamped by the rasterizer. None adds an item or changes planted crop art.
// Mushroom Grove and Mushroom Lane can select the approved red mushroom
// atlas frame; ordinary surface and cave mushrooms retain their base art.
const ZONE_PLAIN_ROCK_FRAMES = Object.freeze({
  stone_garden: 36, broken_masonry: 38, flint_field: 40, broken_depot: 42,
  seep: 44, work_yard: 46, black_ring: 48, pirate_cove: 50,
});
// One authored environmental design per place; shared material rocks can take
// these restrained zone tints without duplicating every material sprite.
const ZONE_ROCK_THEMES = Object.freeze({
  stone_garden: { frame: 52, tint: 0xdce6ce },
  broken_masonry: { frame: 53, tint: 0xf0d6c2 },
  flint_field: { frame: 54, tint: 0xd6dfeb },
  broken_depot: { frame: 55, tint: 0xe6c9b5 },
  seep: { frame: 56, tint: 0xc5e3df },
  work_yard: { frame: 57, tint: 0xe8d8b6 },
  black_ring: { frame: 58, tint: 0xc6c0ca },
  pirate_cove: { frame: 59, tint: 0xe1dec4 },
  'quarry-strip-mine': { frame: 60, tint: 0xe8d6b6 },
  'quarry-stronghold': { frame: 61, tint: 0xd5d8df },
  'quarry-crater': { frame: 62, tint: 0xcac5d3 },
  'quarry-abandoned': { frame: 60, tint: 0xcdd9bd }, // the strip mine's cut cube
  mystic_reef: { frame: 64, tint: 0xc1e0dd },
});
// One neutral stone palette everywhere; material pairs are adjacent small/large frames.
// Legacy yield variants still own mining quantities, independently of appearance.
// World rocks retain their display-cell size when moving from 24px to native 16px art.
const ROCK_WORLD_SCALE = (24 / 16) * (16 / 15) * 0.92 * 0.88;
const ROCK_VARIANT_ART = Object.freeze({
  columns: 8, rows: 9, smallScale: ROCK_WORLD_SCALE, largeScale: ROCK_WORLD_SCALE,
  themedScale: ROCK_WORLD_SCALE, placedScale: 1.6 * 0.88,
  // The plain shapes a map rock draws. Frame 0, the smallest (11×9 opaque
  // pixels), is not one: map rocks read at the bigger plain sizes, and loose
  // Rock lying on the ground wears its inventory icon (GROUND_STACK_ART).
  plainFrames: Object.freeze([30, 32, 34]),
  materials: Object.freeze(['plain', 'flint', 'quartz', 'topaz', 'amethyst',
    'sapphire', 'ruby', 'emerald', 'diamond', 'copper', 'iron', 'gold',
    'platinum', 'crimson', 'frost']),
});
const WILDPLANT_CONTEXT_ART = {
  gas_mushroom_small: { crop: 'mushroom', sheet: 'gas_mushroom_small', custom: true, frames: [0, 1], scale: CROP_SPRITE.mushroom.scale },
  gas_mushroom_large: { ...CROP_SPRITE.giant_mushroom, crop: 'giant_mushroom', tint: 0xd5e58a },
  ...Object.fromEntries(Object.entries(ZONE_ROCK_THEMES).map(([zone, theme]) =>
    ['zone_rock_' + zone, { crop: 'rubble', sheet: 'rock_variants', custom: true, frame: theme.frame, scale: ROCK_VARIANT_ART.themedScale }])),
  zone_hedge: { crop: 'shrub', sheet: 'zone_hedge', custom: true, scale: 4 / 3, seat: false },
  zone_hedge_single: { crop: 'shrub', sheet: 'zone_hedge_single', custom: true, frames: [0], scale: 0.8, seat: false },
  palm: { crop: 'shrub', sheet: 'beach_palms', custom: true, frames: [2, 3, 4, 5], scale: 4 / 3, seat: true, shadow: true },
  reeds: { crop: 'longgrass', sheet: 'approved_wetland_reeds', custom: true, frame: 0, scale: 1.16 },
};
function wildplantSprite(p) {
  // Keep saved red-cap placements and bush interactions, using the grove giant art.
  if (p?._streetArt === 'red_mushroom') return { ...CROP_SPRITE.giant_mushroom, crop: p.crop };
  const streetArt = typeof STREET_DECORATION_ART !== 'undefined' && STREET_DECORATION_ART[p?._streetArt];
  if (streetArt) return { crop: p.crop, sheet: 'street_decor_' + p._streetArt, custom: true,
    frame: 0, scale: streetArt.scale, shadow: !streetArt.ground,
    tint: p._streetArt === 'spotted_mushroom' ? 0xb0a27c : undefined };

  // Authored mineral seams and cover-sized boulders keep their specific silhouettes.
  if (p?.crop === 'rubble' && (p.kind === 'wildplant' || p.wildId)
      && (mineralRockUsesZoneArt(p) || p.sightBlocking || mineralRockMaterial(p) !== 'plain'))
    return { crop: 'rubble', sheet: mineralRockArtKey(p), custom: true,
      frame: mineralRockArtFrame(p), scale: mineralRockArtScale(p) };
  // Picking existing fruit bushes removes their fruit without changing their canopy.
  if (p?._pickedRemnant && p.crop === 'shrub') return BUSH_SPRITE;
  if (p?.gasEmitter) {
    const gasArt = p.crop === 'giant_mushroom' || (p.crop === 'mushroom' && p._zoneObjectFrame === 40)
      ? WILDPLANT_CONTEXT_ART.gas_mushroom_large
      : p.crop === 'mushroom' ? WILDPLANT_CONTEXT_ART.gas_mushroom_small : null;
    if (gasArt) return gasArt;
  }
  if (p && !p._cave && p._zoneObjectFrame === 40 && ['mushroom', 'giant_mushroom'].includes(p.crop))
    return { custom: true, sheet: 'zone_objects', frame: 40, scale: 4 / 3 };
  const base = CROP_SPRITE[p && p.crop];
  const rawLook = p && (p._plantArt || p._streetArt);
  const look = rawLook === 'trimmed' ? 'clipped' : rawLook;
  // An authored ordinary look takes precedence over inferred biome styling.
  if (look === 'ordinary') return base;
  const context = WILDPLANT_CONTEXT_ART[look];
  if (context && context.crop === p.crop) return look === 'zone_hedge'
    ? { ...context, frame: p._hedgeFrame ?? 0 } : context;
  // Unnamed beach sand uses the same palms as authored coastal shrub placements.
  if (p && !p._cave && p.crop === 'shrub' && p._biome === 2 && !look) return WILDPLANT_CONTEXT_ART.palm;
  if (base?.looks?.[look]) return base.looks[look];
  if (p && !p._cave && p.crop === 'shrub' && [5, 16].includes(p._biome)) return base.looks.clipped;
  if (base?.mature && (p.kind === 'wildplant' || p.wildId != null || p.stage >= MAX_GROWTH_STAGE)) return base.mature;
  return base;
}
function wildplantFrame(p) {
  const ov = wildplantSprite(p);
  if (!ov || !ov.custom) return 0;
  if (p?.crop === 'rubble' && ov.sheet === 'rock_variants') return mineralRockArtFrame(p);
  // Grown underground: the crop's cave look (mushroom's blue caps), off the
  // same hash — same crop, same item, only the art says it grew in the dark.
  const list = (p && p._cave && ov.caveFrames) ? ov.caveFrames : ov.frames;
  if (!list || !list.length) return ov.frame ?? 0;
  if (list.length === 1) return list[0];
  return list[wildplantVariantHash(p) % list.length];
}

// ── What a WILD PLANT DOES ─────────────────────────────────────────────────
// CROP_SPRITE above says what a crop LOOKS like; this says what one is when
// the player taps it. Both are keyed on `crop`, and this is the second half of
// the same table.
//
// One table, read through the accessors below (a second glowing plant or
// choppable bush is one row, not edits across interact/loot/lighting/render):
// the roadOverlayWidthM
// discipline. A crop with NO row here is the ordinary wild plant, and that is
// the vast majority — it drops itself, is picked instantly for nothing, hides
// no treasure and casts no light.
const WILDPLANT_RULES = {
  golden_flower: { light: 'radiflor' },
  creeping_vine: { name: 'Creeping vine', output: 'wood', workRelic: 'axe', barehandMs: 5000, workCharged: true },
  // `pickedCrop`: picking the fruit leaves the plant standing as this crop
  // (render.js wildplantView — a plain bush; the id stays spent). Every
  // berry bush, the poisonberry's included (owner, Oct 2026).
  berry: { pickedCrop: 'shrub' },
  poisonberry: { pickedCrop: 'shrub' },
  goldenberry: { pickedCrop: 'shrub' },
  // `sting`: picking it hurts — `energy` off the bar as a bare-handed blow
  // (scene _sting: Combat.playerDamage, no armour) and `line` at the plant.
  nettle: { sting: { energy: 7, line: 'Ouch!' } },
  // A woody bush. Chopping one yields the WOOD item, not a 'shrub' item
  // (tree + shrub have no inventory counterparts), and it is real felling
  // work: bare hands take 5 seconds, axes use their usual ladder, and
  // `workCharged` puts the shared energy cost on the bar.
  // `nest`: one shrub in twenty is a NEST BUSH (isNestBush) — it wiggles
  // now and then and may shelter a baby, slime or local animal.
  shrub:     { output: 'wood', workRelic: 'axe', barehandMs: 5000, workCharged: true, nest: true, hazardMinTier: 1 },
  mushroom_bush: { name: 'Mushroom bush', outputs: [{id:'wood',qty:1},{id:'mushroom',qty:1}],
    workRelic: 'axe', barehandMs: 5000, workCharged: true, light: 'mushroom' },
  giant_mushroom: { name: 'Giant mushroom', outputs: [{id:'wood',qty:1},{id:'mushroom',qty:1}],
    workRelic: 'axe', workCharged: true },
  // Barricades dismantle with a kit, or chop like a full hardwood (T4).
  // The shared tree pipeline owns the axe gate, slow grind and scaled cost.
  barricade: { output: 'wood', workRelic: 'axe', workCharged: true,
    timber: { species: 'maple', size: 'large' }, disarmWithKit: true },
  // A tar yard's flint nodule (src/zones.js) is picked instantly for nothing,
  // like a shell, and hands over the Flint item (id 'flint_shard').
  flint:     { output: 'flint_shard' },
  // The TIDE LINE's finds (src/scenic.js tideLive) — picked instantly, like a
  // shell. Driftwood is wood. What a tide pickup is on a given day is the
  // day's; that it was TAKEN today is the day ledger's (interact.js
  // 'wildplant' — never save.picked).
  driftwood: { output: 'wood' },
  bone_fragments: { output: 'bone' },
  slime_slick: { name: 'Poison slick', unpickable: true, contactCondition: { id: 'poison', durationMs: 3000 } },
  torch: { unpickable: true },
  longgrass: { treasure: { chance: 0.01, coins: 1 }, hiddenItem: { chance: 0.01, item: 'egg' } },
  // Stone debris. The pick relic's ladder times the wheel the same way a rock
  // does — but gathering loose rubble off the ground costs no energy, so no
  // `workCharged`. Occasionally hides a gemfruit.
  rubble: { workRelic: 'pickaxe', treasure: { chance: 0.1, bonus: 'gemfruit' } },
  // The one wild plant that is a LIGHT: `light` names its Lighting.KINDS row,
  // which is what both the collector's gate (render.js) and the source
  // classifier (Lighting.sourceKind) ask this table for.
  mushroom:  { light: 'mushroom' },
};
function wildplantRule(crop) { return WILDPLANT_RULES[crop] || null; }
// THE GOLDEN BERRY BUSH: a bush placement (BUSH_CROPS — a shrub, a berry or
// a poisonberry bush) whose id hashes under its share is the rare golden
// berry bush instead — GOLDEN_BUSH_SHARE.street of a Berry Lane's bushes
// (street_variants.js berryLaneBush), .wild of every other ambient bush the
// world seats (WorldGen.ambientBush: the biome scatter, yards, park pads,
// mapped tree rows, plain verges — never an authored zone, hedge or thicket
// piece). One salt for both, so the wild roll is a subset of the lane's: a
// lane bush never rolls twice.
const BUSH_CROPS = new Set(['shrub', 'berry', 'poisonberry']);
const GOLDEN_BUSH_SHARE = Object.freeze({ street: 1 / 50, wild: 1 / 150 });
function goldenBushCrop(crop, id, share = GOLDEN_BUSH_SHARE.wild) {
  return BUSH_CROPS.has(crop) && id != null && hash01(`${id}|golden`) < share ? 'goldenberry' : crop;
}
// Can a plant of this crop be a nest bush at all (its row's `nest`)?
function wildplantNests(crop) { return !!wildplantRule(crop)?.nest; }
// THE NEST BUSH: a nesting crop whose id hashes under SHINY_RATE.nest — the
// same bushes for every player. render.js wiggles it (nestBushPhase) and the
// wildplant harvest (interact.js) reveals its occupant off this predicate.
function isNestBush(crop, id) { return id != null && wildplantNests(crop) && isShiny(id, SHINY_RATE.nest); }
// One stable outcome per shaking bush: 20% baby, 40% slime, 40% local fauna.
const NEST_BUSH_CONTENTS = Object.freeze({ babyChance: 0.2, slimeChance: 0.4 });
function nestBushContents(id) {
  const roll = fnv1a(`${id}|nest-contents`) / 4294967296;
  if (roll < NEST_BUSH_CONTENTS.babyChance) {
    const babies = babyItems();
    return { type: 'baby', item: babies[fnv1a(`${id}|nest-baby`) % babies.length] };
  }
  return { type: roll < NEST_BUSH_CONTENTS.babyChance + NEST_BUSH_CONTENTS.slimeChance ? 'slime' : 'fauna' };
}
// When a nest bush wiggles: its own BEAT (util.js beatPhase), 10-30 s off its
// id, the wiggle showing NEST_BUSH_BEAT.showMs once per period. Returns the
// wiggle's progress 0..1 while it shows, else -1.
const NEST_BUSH_BEAT = Object.freeze({ salt: 'nest', minMs: 10000, maxMs: 30000, showMs: 1300 });
function nestBushPhase(id, nowMs, revealStartedMs) { return beatPhase(id, nowMs, NEST_BUSH_BEAT, revealStartedMs); }
// A bush or hedge with an ENEMY on its cell (a lurking ambusher, or any foe
// passing through) gives the nest bush's same wiggle on its own, quicker beat
// (render.js) — the one tell that something waits in there.
const LURK_BUSH_BEAT = Object.freeze({ salt: 'lurk', minMs: 3000, maxMs: 6000, showMs: 1300 });
function lurkBushPhase(id, nowMs) { return beatPhase(id, nowMs, LURK_BUSH_BEAT); }
// What a pick hands over — the crop itself, unless a row names something else.
function wildplantOutput(crop) { const r = wildplantRule(crop); return r?.outputs?.[0]?.id || r?.output || crop; }
// All guaranteed rewards from one harvest; ordinary plants retain their single drop.
function wildplantRewards(crop) { return wildplantRule(crop)?.outputs || [{id:wildplantOutput(crop),qty:1}]; }
function wildplantHarvestLine(crop) { return wildplantRewards(crop).map(r => `+${r.qty} ${itemName(r.id)}`).join(' · '); }
// Which relic's tool ladder times the work wheel. null = picked instantly.
function wildplantWorkRelic(crop) { return wildplantRule(crop)?.workRelic || null; }
// What that wheel costs. Charged off the SAME 9/3/1 curve every other gated
// job spends on, read from the crop's own relic — never a second ladder.
// `rng` is injected so a test can pin probEnergy's roll.
function wildplantWorkCost(crop, relics, rng) {
  const r = wildplantRule(crop);
  if (!r || !r.workCharged || !r.workRelic) return 0;
  if (r.timber) return effectiveChopCost(relics, r.timber, rng);
  return probEnergy(toolEnergyExpected(relics?.[r.workRelic]?.tier || 0), rng);
}
// The surprise bonus a pick may also hand over: { chance, bonus } or null.
function wildplantTreasure(crop) { return wildplantRule(crop)?.treasure || null; }
// A fixed hidden find shared by every visitor; it never opts into nest wiggles.
function wildplantHiddenItem(crop, id) {
  const find = wildplantRule(crop)?.hiddenItem;
  return find && id != null && hash01(`${id}|hidden-item`) < find.chance ? find.item : null;
}
// Which Lighting.KINDS row this plant lights as, null for everything else.
function wildplantLight(crop) { return wildplantRule(crop)?.light || null; }

// CAMPFIRE COOKING — raw food → its cooked twin, in the order the cooked icon
// sheet lays them out (assets/Icons/Food Icons/Cooked.png, frame = index here,
// baked from each raw icon by tools/cook_icons.js — rerun it when a row is
// added). Only foods a fire plainly improves AND whose icon shows the food:
// the tuber, the bulb, the mushroom, the baking apple and the catch. (The
// nut's crop icon is a leafy bush, so a roasted one would read as burnt
// greens — it stays raw until it has nut art.) Grilled meat predates the table
// and keeps its own Beef.png frame; everything here rides the same lane —
// CAMPFIRE_MAKES, GRILL_ENERGY_MUL on energy and price. Cooked foods can also
// appear in themed food chests; other loot pools still exclude them.
const COOKED_FOODS = {
  potato:     { id: 'baked_potato',      name: 'Baked Potato' },
  onion:      { id: 'roast_onion',       name: 'Roast Onion' },
  mushroom:   { id: 'grilled_mushroom',  name: 'Grilled Mushroom' },
  apple:      { id: 'baked_apple',       name: 'Baked Apple' },
  minnow:     { id: 'grilled_minnow',    name: 'Grilled Minnow' },
  bass:       { id: 'grilled_bass',      name: 'Grilled Bass' },
  trout:      { id: 'grilled_trout',     name: 'Grilled Trout' },
  salmon:     { id: 'grilled_salmon',    name: 'Grilled Salmon' },
  goldenfish: { id: 'grilled_goldenfish', name: 'Grilled Goldenfish' },
  blind_cavefish: { id: 'grilled_blind_cavefish', name: 'Grilled Blind Cavefish' },
  sewer_eel:  { id: 'grilled_sewer_eel',  name: 'Grilled Sewer Eel' },
};

// Resolve the same icon source the inventory uses for an item id.
// Returns { sheet, frame } where frame is the 16x16 frame index in the spritesheet,
// or null if the item has no sprite (use emoji fallback).
//   Spring Crops.png: 14 cols x 8 rows. Inventory: col 7 = seed bag, col 8 = produce.
//   Crops.png: 9 cols x 16 rows. Inventory: col 8 row 15 = generic seedbag,
//     col 7 row CROP_ROW[crop] = produce.
// Inventory icons that live OUTSIDE the crops sheet. Each entry points at
// a sheet key (resolved to a real .png path by the SHEETS table in
// app.js' renderItemIcon) plus a frame index. One line per item; the
// renderer handles the rest. Used by trader / shop / inventory modals.
// Ore-bearing rock identity. One row owns the material shown, paid and
// catalogued because changing any one without the others lies to the player.
// The mineralrock sheet's top row orders copper through platinum at columns
// 0..3, puts crimson at 5 and frost blue at 7; columns 4 and 6 are unused.
// Yield tier 1 is a plain rock and therefore has no row or namesake bar.
// Dedicated deposits pay the pictured gem. The approved cave sheet uses 24px
// frames. These legacy art records remain available to layout/reference tools;
// the world renderer now resolves every deposit through mineralRockArtFrame.
function caveGemDeposit(item, yieldTier, artKey, artFrame) {
  const scale = artKey === 'crystal_cluster' ? 1.28 : 1.28 * 16 / 24;
  return Object.freeze({ item, quantity: 1, yieldTier,
    requiredTier: Math.max(1, yieldTier - 1), artKey, artFrame,
    art: Object.freeze({ sheet: artKey, frame: artFrame, scale }) });
}
const _GEM_DEPOSITS = Object.fromEntries([
  ['quartz', 1, 'cave_props', 29], ['topaz', 2, 'cave_props', 28],
  ['amethyst', 3, 'cave_props', 27], ['sapphire', 4, 'zone_objects', 59],
  ['ruby', 5, 'cave_props', 24], ['emerald', 6, 'cave_props', 25],
  ['diamond', 7, 'cave_props', 26],
].map(([item, yieldTier, artKey, artFrame]) => [item,
  caveGemDeposit(item, yieldTier, artKey, artFrame)]));
const CRYSTAL_DEPOSIT = _GEM_DEPOSITS.sapphire;
const GEM_DEPOSITS = Object.freeze({ ..._GEM_DEPOSITS, crystal: CRYSTAL_DEPOSIT });
// One assignment per surface quarry anchor, shared with the first cave floor.
const QUARRY_GEM_KEYS = Object.freeze(['quartz', 'topaz', 'amethyst', 'crystal']);
function quarryGemDeposit(quarryId) {
  return QUARRY_GEM_KEYS[avalanche32(fnv1a('quarry-gem:' + quarryId)) % QUARRY_GEM_KEYS.length];
}
function mineralDeposit(o) {
  if (!o || !Object.prototype.hasOwnProperty.call(o, 'deposit')) return null;
  return o.deposit === 'crystal' ? CRYSTAL_DEPOSIT
    : (Object.prototype.hasOwnProperty.call(GEM_DEPOSITS, o.deposit) ? GEM_DEPOSITS[o.deposit] : null);
}

function mineralRockMaterial(o) {
  const deposit = mineralDeposit(o);
  if (deposit) return deposit.item;
  // Explicit flint seams are visible in surface and cave rubble.
  if (o?.rockMaterial === 'flint' && (o.yieldTier || o.requiredTier || 1) <= 1) return 'flint';
  // A possible lucky find is not a visible deposit. Cave rubble stays plain.
  if (o?.caveVariant != null) return 'plain';
  const ore = MINERAL_TIERS[o?.yieldTier || o?.requiredTier || 1];
  if (ore) return ore.material;
  return o?.rockMaterial === 'flint' ? 'flint' : 'plain';
}
// Legacy zone_objects rock appearances occupy only frames 64–71.
function mineralRockZone(o) {
  const context = o?._plantArt || o?._objectArt;
  const look = context?.startsWith('zone_rock_') ? context.slice('zone_rock_'.length) : null;
  for (const zone of [look, o?.zoneVariant])
    if (Object.prototype.hasOwnProperty.call(ZONE_ROCK_THEMES, zone)) return zone;
  // An explicitly different zone keeps ordinary rocks, even on old saves
  // whose decoration frame happens to overlap a former rock appearance.
  if (o?.zoneVariant != null) return null;
  return Number.isInteger(o?._zoneObjectFrame) && o._zoneObjectFrame >= 64 && o._zoneObjectFrame <= 71
    ? Object.keys(ZONE_ROCK_THEMES)[o._zoneObjectFrame - 64] : null;
}
function zonePlainRockFrame(o) {
  if (mineralRockMaterial(o) !== 'plain') return null;
  const frame = ZONE_PLAIN_ROCK_FRAMES[mineralRockZone(o)];
  return Number.isInteger(frame) ? frame + (o?.sightBlocking === true ? 1 : 0) : null;
}
function mineralRockArtKey() { return 'rock_variants'; }
function mineralRockUsesZoneArt(o) {
  return o?.rockStyle !== 'shared' && o?.rockStyle !== 'plain'
    && mineralRockMaterial(o) === 'plain' && mineralRockZone(o) != null;
}
function mineralRockArtScale(o) {
  if (o?.sightBlocking === true) return ROCK_VARIANT_ART.largeScale;
  return mineralRockUsesZoneArt(o) ? ROCK_VARIANT_ART.themedScale : ROCK_VARIANT_ART.smallScale;
}
// Shared rocks inherit their authored zone palette. An explicit false keeps
// neutral art; a named theme overrides the zone. Baked art is never tinted twice.
function mineralRockTint(o) {
  if (o?.rockTheme === false || mineralRockUsesZoneArt(o)) return 0xffffff;
  const zone = typeof o?.rockTheme === 'string' ? o.rockTheme : mineralRockZone(o);
  return Object.prototype.hasOwnProperty.call(ZONE_ROCK_THEMES, zone) ? ZONE_ROCK_THEMES[zone].tint : 0xffffff;
}
function mineralRockArtFrame(o) {
  if (mineralRockUsesZoneArt(o)) return ZONE_ROCK_THEMES[mineralRockZone(o)].frame;
  if (o?.rockStyle === 'plain' && zonePlainRockFrame(o) != null) return zonePlainRockFrame(o);
  const pair = ROCK_VARIANT_ART.materials.indexOf(mineralRockMaterial(o));
  let frame = Math.max(0, pair) * 2;
  if (pair <= 0) {
    const id = o?.wildId ?? o?.id;
    const shape = id == null ? 0 : avalanche32(fnv1a(String(id) + '#plain-rock-shape')) % ROCK_VARIANT_ART.plainFrames.length;
    frame = ROCK_VARIANT_ART.plainFrames[shape];
  }
  return frame + (o?.sightBlocking === true ? 1 : 0);
}
function assignSurfaceBoulder(o) {
  if (o?.kind !== 'mineralrock' || o.id == null || o._cave || o.depth > 0 || o.caveVariant != null
      || o.deposit != null || Math.max(o.yieldTier || 1, o.requiredTier || 1) > 1
      || o._street || o.zoneLayer === 'wall' || o.sightBlocking != null) return false;
  const seed = avalanche32(fnv1a(String(o.id) + '#surface-boulder'));
  if (seed % 8 !== 0) return false;
  o.sightBlocking = true;
  return true;
}

// `smeltFrom` is the flower a T5+ bar is SMELTED from (one flower plus the
// bar one tier below — Gear.smeltingRecipe); T2..T4 bars are mined, not smelted.
const MINERAL_TIERS = Object.freeze({
  2: Object.freeze({ barId: 'copper_bar', material: 'copper',   rockFrame: 0 }),
  3: Object.freeze({ barId: 'iron_bar', material: 'iron',     rockFrame: 1 }),
  4: Object.freeze({ barId: 'gold_bar', material: 'gold',     rockFrame: 2 }),
  5: Object.freeze({ barId: 'platinum_bar', material: 'platinum', rockFrame: 3, smeltFrom: 'sunflower' }),
  6: Object.freeze({ barId: 'crimson_bar', material: 'crimson',  rockFrame: 5, smeltFrom: 'fireflower' }),
  7: Object.freeze({ barId: 'frost_bar', material: 'frost',    rockFrame: 7, smeltFrom: 'iceflower' }),
});
function mineralRockFrame(tier) { return MINERAL_TIERS[tier]?.rockFrame ?? 0; }
function mineralBarId(tier) { return MINERAL_TIERS[tier]?.barId || null; }
// THE BAR LADDER, by gear tier: T1 is plain wood (no ore row), T2..T7 the
// row's bar. Every forge recipe, ore shelf and bar list reads it here.
function barForTier(tier) { return tier === 1 ? 'wood' : mineralBarId(tier); }
const BAR_IDS = Object.freeze([1, 2, 3, 4, 5, 6, 7].map(barForTier));

// The first 16 frames retain roster fallbacks; seven-style rows follow them.
function furnitureTierFrames(row) {
  return Object.fromEntries(Array.from({ length: 7 }, (_, index) => [index + 1, 16 + row * 7 + index]));
}
// Furniture draws at this fraction of its art's cell size (seat, light and
// planter offsets all read it), leaving floor around each piece.
const FURNITURE_SCALE = 0.7;
const FURNITURE = {
  bed_quilted: { frame: 1, tierSheetFrame: furnitureTierFrames(0), flip: true, height: "mid", ability: "sleep", light: null, luxury: null },
  washtub: { seatFoot: 2 / 3, frame: 2, tierSheetFrame: furnitureTierFrames(1), flip: true, height: "basin", ability: "wash", light: null, luxury: null },
  mirror_brass: { seatFoot: 2 / 3, frame: 3, tierSheetFrame: furnitureTierFrames(5), flip: false, height: "mid", ability: "reflect", light: null, luxury: null },
  table_oak: { seatFoot: 2 / 3, frame: 4, tierSheetFrame: furnitureTierFrames(2), flip: true, height: "mid", ability: null, light: null, luxury: null },
  dresser_oak: { seatFoot: 2 / 3, frame: 5, tierSheetFrame: furnitureTierFrames(3), flip: true, height: "mid", ability: null, light: null, luxury: null },
  planter_clay: { seatFoot: 2 / 3, frame: 6, tierSheetFrame: furnitureTierFrames(6), flip: true, height: "mid", ability: "plant", light: null, luxury: null },
  rug_burgundy: { frame: 7, tierSheetFrame: furnitureTierFrames(7), flip: false, height: "flat", ability: null, light: null, luxury: null },
  bookshelf_frontier: { frame: 8, tierSheetFrame: furnitureTierFrames(4), flip: true, height: "mid", ability: null, light: null, luxury: null },
  lamp_floor: { seatFoot: 2 / 3, frame: 9, tierSheetFrame: furnitureTierFrames(8), flip: true, height: "mid", ability: null, light: "furniture_lamp", lightFrameY: 14, luxury: null },
  clock_grandfather: { seatFoot: 2 / 3, frame: 10, tierSheetFrame: furnitureTierFrames(9), flip: false, height: "mid", ability: null, light: null, luxury: null },
  statue_pedestal: { seatFoot: 2 / 3, frame: 11, tierSheetFrame: furnitureTierFrames(10), flip: true, height: "mid", ability: null, light: null, luxury: null },
  planter_copper: { seatFoot: 2 / 3, frame: 12, tierSheetFrame: furnitureTierFrames(6), flip: true, height: "mid", ability: "plant", light: null, luxury: null },
  candelabra_floor: { frame: 13, tierSheetFrame: null, flip: true, height: "mid", ability: null, light: "furniture_candle", lightFrameY: 36, luxury: null },
  globe_brass: { seatFoot: 2 / 3, frame: 14, tierSheetFrame: furnitureTierFrames(11), flip: false, height: "mid", ability: null, light: null, luxury: null },
  telescope_brass: { seatFoot: 2 / 3, frame: 15, tierSheetFrame: furnitureTierFrames(12), flip: true, height: "mid", ability: null, light: null, luxury: null },
};
function furnitureSpec(itemOrId) {
  const id = typeof itemOrId === 'string' ? itemOrId : itemOrId?.itemId || itemOrId?.id;
  return FURNITURE[id] || null;
}
function furnitureFrame(itemOrId) {
  const id = typeof itemOrId === 'string' ? itemOrId : itemOrId?.itemId || itemOrId?.id;
  const spec = furnitureSpec(id);
  return spec?.tierSheetFrame?.[itemTierOf(id)] ?? spec?.frame ?? 0;
}

// THE SERPENT IDOLS (scene_boss.js _useSerpentIdol): one per rung of the
// serpent ladder — EnemyRoster.SERPENT_TIERS owns tier, material and name —
// each raising its tier's serpent and, when it falls, spent for a chest of
// that tier. A FIND and never a ware (owner, Oct 2026): `findOnly` keeps them
// off every shop shelf and barter list (shops.js) and out of the fort's slots
// (scene_venues.js), and `dropWeight` keeps them scarce beside their tier's
// other magic (rarity.js pickItemInClass, chest_themes.js members). The Wood
// idol is also the trail's fifth prize (trail.js FIXED_PRIZES). Saves from
// before the ladder held a 'serpent_idol': save.js rewrites it as the Wood one.
const SERPENT_IDOL_DROP_WEIGHT = 0.15;
const SERPENT_IDOL_PRICES = { 1: 45, 2: 70, 3: 110, 4: 180, 5: 280, 6: 450, 7: 800 };
const SERPENT_IDOL_FLAVOUR = {
  wood: 'A serpent carved in dark wood, cold and heavy. Something vast sleeps in it, and it is not friendly.',
  copper: 'A copper serpent, green at the joints. Whatever sleeps in it bites harder than the wooden one.',
  iron: 'An iron serpent, cold enough to ache in the hand. It sleeps lightly.',
  gold: 'A golden serpent, far heavier than it looks. What sleeps in it has grown fat on its hoard.',
  platinum: 'A platinum serpent with a faint lavender sheen. It is not asleep so much as waiting.',
  crimson: 'A crimson serpent, warm to the touch. Something in it is hungry.',
  frost: 'A serpent of blue ice that never melts. What sleeps in it has slept since the first winter.',
};
const SERPENT_IDOLS = (typeof EnemyRoster !== 'undefined' ? EnemyRoster.SERPENT_TIERS : []).map(t => ({
  id: `${t.material}_serpent_idol`, name: `${t.name} Serpent Idol`, kind: 'magic', baseTier: t.tier,
  boss: 'serpent', bossTier: t.tier, material: t.material, dropWeight: SERPENT_IDOL_DROP_WEIGHT, findOnly: true }));
// The idol that raises a serpent of `tier` (the Wood idol for an unknown tier).
function serpentIdolId(tier) { return (SERPENT_IDOLS.find(i => i.bossTier === tier) || SERPENT_IDOLS[0])?.id; }

// ── THE WANDS ──────────────────────────────────────────────────────────────
// A wand is a kept relic with CHARGES: each use spends one, and the last one
// starts its rest — `cooldownMs` (a tome's hour, WAND_COOLDOWN_MS) — after
// which every charge is back at once. A half-used wand keeps what it has
// left. The ledger is save.wandCharges[id] = { used, readyAt }, one per wand
// kind however many copies are carried.
//   `sows`: held, a tap on free ground grows that wildplant crop as a
//     player-owned piece (interact.js 'wand-sow'; it never regrows once
//     picked). The Wand of Grass, T2.
//   `of`: the Cast button works scroll `of`'s own effect without spending a
//     scroll (scene_consumables.js _castWand), and the wand's tier is that
//     scroll's plus one. Only scrolls no tome already channels get a wand:
//     the raven and thunder are the tomes'. The Treasure Map is a chart,
//     not a spell, so it has none.
// `frame` is the wand's cell of Icons/Items/Wands.png.
const WAND_COOLDOWN_MS = 60 * 60 * 1000;
const WAND_SPEC = Object.freeze({
  grass_wand: Object.freeze({ name: 'Wand of Grass', charges: 20, sows: 'longgrass', tier: 2, frame: 0,
    blurb: 'Touch it to bare ground and long grass springs up. Spent, it rests a while before it wakes again.' }),
  wind_wand: Object.freeze({ name: 'Wand of Wind', charges: 5, of: 'wind_scroll', frame: 1,
    blurb: 'A gale coiled in pale wood. Each flick hurls the nearest foes away.' }),
  fear_wand: Object.freeze({ name: 'Wand of Fear', charges: 5, of: 'fear_scroll', frame: 2,
    blurb: 'Its dark tip makes every watching foe remember it is mortal.' }),
  fireball_wand: Object.freeze({ name: 'Wand of Fireballs', charges: 5, of: 'fireball_scroll', frame: 3,
    blurb: 'The ember at its tip never quite cools. Point it, and it blooms.' }),
  bones_wand: Object.freeze({ name: 'Wand of Bones', charges: 5, of: 'bones_scroll', frame: 4,
    blurb: 'Old bones answer its call and rise to fight beside you.' }),
  wraith_wand: Object.freeze({ name: 'Wand of the Wraith', charges: 5, of: 'wraith_scroll', frame: 5,
    blurb: 'A cold shade waits in the wood, eager to hunt.' }),
  moonbeam_wand: Object.freeze({ name: 'Wand of Moonbeam', charges: 5, of: 'moonbeam_scroll', frame: 6,
    blurb: 'Moonlight gathers along its shaft and runs out the way you face.' }),
});
function wandCooldownMs(id) { return WAND_SPEC[id]?.cooldownMs ?? WAND_COOLDOWN_MS; }
// The rest still to run on wand `id` (ms), 0 when it holds charges.
function wandReadyIn(save, id, now = Date.now()) {
  const rec = save?.wandCharges?.[id];
  return rec && rec.readyAt > now ? rec.readyAt - now : 0;
}
function wandChargesLeft(save, id, now = Date.now()) {
  const spec = WAND_SPEC[id];
  if (!spec) return 0;
  const rec = save?.wandCharges?.[id];
  if (!rec) return spec.charges;
  if (rec.readyAt > 0) return rec.readyAt > now ? 0 : spec.charges;
  return Math.max(0, spec.charges - Math.max(0, rec.used | 0));
}
// Spend one charge; false (nothing written) when the wand is resting. The
// last charge starts the rest.
function spendWandCharge(save, id, now = Date.now()) {
  const left = wandChargesLeft(save, id, now);
  if (!(left > 0)) return false;
  const spec = WAND_SPEC[id], ledger = save.wandCharges ||= {};
  const used = spec.charges - left + 1;
  ledger[id] = used >= spec.charges ? { used, readyAt: now + wandCooldownMs(id) } : { used };
  return true;
}

const MINERAL_ICON_SHEET = {
  ...Object.fromEntries(Object.keys(FURNITURE).map(id => [id, { sheet: 'furniture_icons', get frame() { return furnitureFrame(id); } }])),
  field_scope: { sheet: 'icon_field_scope', frame: 0 },
  compass: { sheet: 'icon_compass', frame: 0 },
  orb: { sheet: 'icon_orb', frame: 0 },
  goblet: { sheet: 'icon_goblet', frame: 0 },
  lucky_key: { sheet: 'icon_lucky_key', frame: 0 },
  wood_shield: { sheet: 'icon_wood_shield', frame: 0 },
  metal_shield: { sheet: 'icon_metal_shield', frame: 0 },
  gold_shield: { sheet: 'icon_gold_shield', frame: 0 },
  smiths_guild_badge: { sheet: 'icon_smiths_guild_badge', frame: 0 },
  marketeers_guild_badge: { sheet: 'icon_marketeers_guild_badge', frame: 0 },
  traders_guild_badge: { sheet: 'icon_traders_guild_badge', frame: 0 },

  giant_mushroom: { sheet: 'giant_mushroom', frame: 0 },
  // Wood — frame 2 of the 3-variant log sheet (amber bark variant).
  wood:     { sheet: 'wood',      frame: 2 },
  flint_shard:     { sheet: 'icon_flint_shard', frame: 0 },
  // Gems — Gemstones.png row 0 (7 cols of 16×16), left to right: 0 cut cyan
  // diamond, 1 red ruby, 2 purple shard, 3 blue sapphire, 4 orange topaz,
  // 5 green emerald cluster, 6 pink quartz. (Rows 1-3 are outlined / mask
  // duplicates.) Pinned by test/node/diamond.test.js.
  amethyst: { sheet: 'gems',      frame: 2 },  // purple gem
  topaz:    { sheet: 'gems',      frame: 4 },  // orange gem
  quartz:   { sheet: 'gems',      frame: 6 },  // rose quartz
  sapphire: { sheet: 'gems',      frame: 3 },   // blue gem
  ruby:     { sheet: 'gems',      frame: 1 },   // red gem
  emerald:  { sheet: 'gems',      frame: 5 },   // green gem cluster
  diamond:  { sheet: 'gems',      frame: 0 },   // cut cyan-white diamond — the Frost jewel
  // Bars from the 16-col Extras 'Bars and ores' sheet (16px frames, 16
  // cols × 4 rows). The sheet is NOT one bar per frame: each row packs two
  // metals as bar/ore PAIRS — col0 barA, col1 oreA, col2 barB, col3 oreB,
  // cols4-7 white-outlined duplicates, cols8-11 raw stone. So the actual
  // ingots sit at col0/col2 of rows 0-2: copper 0, iron 2, gold 16,
  // platinum 18, crimson 32, frost 34.
  copper_bar:   { sheet: 'bars', frame: 0 },
  iron_bar:     { sheet: 'bars', frame: 2 },
  gold_bar:     { sheet: 'bars', frame: 16 },
  platinum_bar: { sheet: 'bars', frame: 18 },
  crimson_bar:  { sheet: 'bars', frame: 32 },
  frost_bar:    { sheet: 'bars', frame: 34 },
  // Animal produce — Chicken Egg.png / Small Cow Milk.png are 32×16 each.
  egg:      { sheet: 'icon_egg',  frame: 0 },
  milk:     { sheet: 'icon_milk', frame: 0 },
  // Orchard fruit — Food Icons/<species>.png, 32×16 each (frame 0 = the
  // whole fruit, frame 1 a slice / cooked variant).
  apple:    { sheet: 'icon_apple',   frame: 0 },
  cherry:   { sheet: 'icon_cherry',  frame: 0 },
  worldpeach:    { sheet: 'icon_worldpeach',   frame: 0 },
  mango:    { sheet: 'icon_mango',   frame: 0 },
  apricot:  { sheet: 'icon_apricot', frame: 0 },
  banana:   { sheet: 'icon_banana',  frame: 0 },
  orange:   { sheet: 'icon_orange',  frame: 0 },
  coconut:  { sheet: 'icon_coconut', frame: 0 },
  // Fish — Icons/Fish/<*>.png, 64×16 (4 frames). frame 0 = right-facing fish.
  minnow:     { sheet: 'icon_minnow',     frame: 0 },
  bass:       { sheet: 'icon_bass',       frame: 0 },
  trout:      { sheet: 'icon_trout',      frame: 0 },
  salmon:     { sheet: 'icon_salmon',     frame: 0 },
  goldenfish: { sheet: 'icon_goldenfish', frame: 0 },
  // The sewer's own catch — Icons/Fish/Sewer/<*>.png, one 16×16 frame each.
  blind_cavefish: { sheet: 'icon_blind_cavefish', frame: 0 },
  sewer_eel:      { sheet: 'icon_sewer_eel',      frame: 0 },
  // Junk pull from fishing — brown leather boot at row 6 col 4 of
  // 7_Pickup_Items_16x16 (renamed Pickup_Items.png in Objects/). Frame =
  // 6 * 14 + 4 = 88.
  old_boot:       { sheet: 'pickup',         frame: 88 },
  // Consumables — the Sugar Potion is a single 16×16 jar (Icons/Items/Honey.png,
  // an amber fill of the potion pack's empty flask); books are a 240×64
  // multi-frame sheet, frame 0 the basic variant.
  syrup: { sheet: 'icon_potions', frame: 0 },
  sugar_potion:       { sheet: 'icon_sugar_potion',  frame: 0 },
  taming_potion:      { sheet: 'icon_potions', frame: 29 },   // the blue conical flask
  book:       { sheet: 'icon_book',   frame: 0 },
  tome_reach: { sheet: 'icon_book',   frame: 2 },
  tome_raven: { sheet: 'icon_book',   frame: 8 },
  tome_thunder:   { sheet: 'icon_book', frame: 13 },
  tome_speed:   { sheet: 'icon_book', frame: 3 },
  tome_shielding:  { sheet: 'icon_book', frame: 4 },
  tome_healing: { sheet: 'icon_book', frame: 5 },
  tome_blight:  { sheet: 'icon_book', frame: 6 },
  tome_frost_aura: { sheet: 'icon_book', frame: 9 },
  tome_fire_wall: { sheet: 'icon_book', frame: 7 },
  // Books.png ends with five scrolls on row 3 (15 columns).
  blank_scroll:    { sheet: 'icon_book', frame: 45 },
  fireball_scroll: { sheet: 'icon_book', frame: 46 },
  explosive_flask: { sheet: 'icon_potions', frame: 22 },
  fear_scroll:     { sheet: 'icon_book', frame: 47 },
  wind_scroll:     { sheet: 'icon_wind_scroll', frame: 0 },
  treasure_map:    { sheet: 'icon_book', frame: 49 },
  // The Renovation Permit — the sealed scroll beside the maps (Books.png).
  renovation_permit: { sheet: 'icon_book', frame: 48 },
  // The Magic Hammer — the RPG pack's glowing hammer (Icons/Items/MagicHammer.png, see SOURCES.md).
  magic_hammer:    { sheet: 'icon_magic_hammer', frame: 0 },
  // The wands — one strip of the RPG pack's wands (Icons/Items/Wands.png, see
  // SOURCES.md); each WAND_SPEC row names its frame.
  ...Object.fromEntries(Object.entries(WAND_SPEC).map(([id, w]) => [id, { sheet: 'icon_wands', frame: w.frame }])),
  pet_collar: { sheet: 'icon_amulets', frame: 0 },
  pet_guard_collar: { sheet: 'icon_amulets', frame: 1 },
  pet_fang_charm: { sheet: 'icon_amulets', frame: 2 },
  pet_rest_charm: { sheet: 'icon_amulets', frame: 3 },
  // Potion of Reach — single-frame 16×16 glowing flask (Icons/Items).
  reach_potion: { sheet: 'icon_potion', frame: 0 },
  // New potions — 16×16 frames from Potions.png (5 cols × 7 rows).
  // Row 2 (y=32): frame 11=green (healing), 12=red (speed), 13=purple (shield).
  antidote:     { sheet: 'icon_potions', frame: 26 }, // green conical flask
  elixir:       { sheet: 'icon_potions', frame: 33 }, // large violet flask
  healing_potion:  { sheet: 'icon_potions', frame: 11 },
  speed_potion:  { sheet: 'icon_potions', frame: 12 },
  shielding_potion: { sheet: 'icon_potions', frame: 28 },
  protection_potion: { sheet: 'icon_potions', frame: 13 },
  time_potion: { sheet: 'icon_potions', frame: 34 },
  immortal_potion: { sheet: 'icon_potions', frame: 31 },
  flight_potion: { sheet: 'icon_potions', frame: 24 },
  shrinking_potion: { sheet: 'icon_potions', frame: 18 },
  giant_potion: { sheet: 'icon_potions', frame: 27 },
  fire_resistance_potion: { sheet: 'icon_potions', frame: 32 },
  // Scroll of the Raven: dark bird inked on parchment, retaining its save id.
  bones_scroll: { sheet: 'icon_bones_scroll', frame: 0 },
  wraith_scroll: { sheet: 'icon_wraith_scroll', frame: 0 },
  raven_scroll:  { sheet: 'icon_raven_scroll', frame: 0 },
  ...Object.fromEntries(SERPENT_IDOLS.map(i => [i.id, { sheet: `icon_${i.id}`, frame: 0 }])),
  // Potion of Blight — the red flask of the next row down (row 3, y=48:
  // frame 17), so it doesn't read as the Speed potion's red beside it.
  blight_potion: { sheet: 'icon_potions', frame: 17 },
  // Revival potions — green for life, the small flask of row 3 (frame 16) for
  // the T3 draught and the larger bottle of row 4 (frame 21) for the T5 one,
  // so the pair read as one potion in two strengths.
  revival_potion:       { sheet: 'icon_potions', frame: 16 },
  resurrection_potion: { sheet: 'icon_potions', frame: 21 },
  // Scroll of Thunder keeps its legacy save id; gold-lettered scroll art.
  thunder_scroll:      { sheet: 'icon_thunder_scroll', frame: 0 },
  // Scroll of Moonbeam: a crescent throwing its pale beam across the page.
  moonbeam_scroll:     { sheet: 'icon_moonbeam_scroll', frame: 0 },
  // Dragon Powder — the vivid crimson pouch (row 1 col 2 = frame 7). Using it
  // turns you into a red dragon (useDragonPowder in app.js).
  dragon_powder: { sheet: 'icon_potions', frame: 7 },
  // The other three heaps of the same powder row (row 1, y=16: frame 5 is the
  // EMPTY slot, then green / red / purple / blue). Growth is the green heap,
  // Shadow the purple, Frost the blue — each used from the Use button like the
  // dragon's red (useGrowthPowder / useShadowPowder / useFrostPowder in app.js).
  growth_powder: { sheet: 'icon_potions', frame: 6 },
  shadow_powder: { sheet: 'icon_potions', frame: 8 },
  frost_powder:  { sheet: 'icon_potions', frame: 9 },
  // Unique jewelry uses spare 16px frames from the old tier sheets.
  stealth_ring:      { sheet: 'icon_rings',   frame: 8 },
  perception_ring:   { sheet: 'icon_rings',   frame: 10 },
  portal_stone: { sheet: 'icon_progression', frame: 0 },
  commerce_key: { sheet: 'icon_commerce_key', frame: 0 },
  depth_key: { sheet: 'icon_progression', frame: 1 },
  coin_ring:         { sheet: 'icon_rings',   frame: 7 },
  invisibility_ring: { sheet: 'icon_rings',   frame: 11 },
  ember_ring:        { sheet: 'icon_rings',   frame: 9 },
  // The dark band with its blood-red stone (Rings.png row 3).
  vampire_ring:      { sheet: 'icon_rings',   frame: 18 },
  // The banded ring with its pale blue lens (Rings.png row 2).
  xray_ring:         { sheet: 'icon_rings',   frame: 12 },
  // The rose band trailing a flaming star (Rings.png row 3) — the Meteor
  // Ring is the same band in the sheet's outlined column, as the Ring of
  // Gathering (7) and Perception (10) share theirs; the tier badge tells them.
  comet_ring:        { sheet: 'icon_rings',   frame: 14 },
  meteor_ring:       { sheet: 'icon_rings',   frame: 17 },
  // The plain steel band with its blue stone (Rings.png row 0).
  engineer_ring:     { sheet: 'icon_rings',   frame: 2 },
  regeneration_amulet:      { sheet: 'icon_amulets', frame: 10 },
  vigor_amulet:      { sheet: 'icon_amulets', frame: 17 },
  sleep_powder:  { sheet: 'icon_potions', frame: 3 }, // scoop of violet dream dust
  // Powder of Psychosis — the green mortar beside it (row 0, frame 1): the
  // weak T1 powder, used from the Use button like the sleep dust
  // (usePsychosisPowder in app.js).
  psychosis_powder: { sheet: 'icon_potions', frame: 1 },
  // Potion of Hardworking — the sparkling blue round flask (row 2, frame 14).
  hardworking_potion: { sheet: 'icon_potions', frame: 14 },
  // Potion of Grip — the round sparkling flask (frame 12) recoloured to the
  // Rust totem's light (tools/export_grip_potion_icon.py).
  grip_potion: { sheet: 'icon_grip_potion', frame: 0 },
  stoneskin_potion: { sheet: 'icon_potions', frame: 30 }, // pale round flask
  // Poison Flask — the wide violet flask (row 4, frame 23), poison's ink.
  poison_flask: { sheet: 'icon_potions', frame: 23 },
  // Rope — single 16×16 coiled-rope icon (Icons/Items, hand-drawn like the
  // honey jar). Using it moves the player up or down one cave level in place
  // (useRope in app.js).
  rope:          { sheet: 'icon_rope', frame: 0 },
  // Torch — single 16×16 stick-and-flame icon (Icons/Items). Lighting it
  // widens the player's own light for a few minutes (useTorch in app.js →
  // the `torch` row of Lighting.KINDS).
  torch:         { sheet: 'icon_torch', frame: 0 },
  // Keep the saved evertorch ID while the shared renderer uses stock lantern art.
  evertorch:     { sheet: 'icon_lantern', frame: 0 },
  // The berry's own produce icon, its red turned the bush's teal.
  poisonberry:   { sheet: 'springcrops', frame: 1 * SPRING_CROPS_COLS + 8, filter: 'hue-rotate(190deg) saturate(1.3)' },
  // The berry's icon turned gold.
  goldenberry:   { sheet: 'springcrops', frame: 1 * SPRING_CROPS_COLS + 8, filter: 'hue-rotate(50deg) saturate(1.6) brightness(1.15)' },
  // Cutters from the db32 item library; the tool removes traps, not a backpack.
  trap_disarm_kit:      { sheet: 'icon_kit', frame: 0 },
  // The existing sprung-jaw drawing in the placed magic trap's magenta.
  // Inventory shows the mechanism; placed traps remain a discreet ground scuff.
  magic_trap:    { sheet: 'icon_magic_trap', frame: 0 },
  barricade:     { sheet: 'icon_barricade', frame: 0 },
  // MiniWorld spear: frame 0 points right; frame 1 points down.
  throwing_spear:        { sheet: 'icon_throwing_spear', frame: 0 },
  javelin:      { sheet: 'icon_javelin', frame: 0 },
  // Wilderness drops — meat is beef, rabbit_pelt is the black fur's
  // white-outlined frame (frame 0 is near-black on the inventory's
  // near-black window, so a found pelt looked missing), crow_feather uses
  // the chicken-feather sheet's first frame.
  meat:         { sheet: 'icon_meat',    frame: 0 },
  // Beef.png is 2×2: row 0 raw (plain, outlined), row 1 COOKED — frame 2.
  grilled_meat: { sheet: 'icon_meat',    frame: 2 },
  // The rest of the campfire's dishes — one baked sheet, see COOKED_FOODS.
  ...Object.fromEntries(Object.values(COOKED_FOODS).map((c, i) =>
    [c.id, { sheet: 'icon_cooked', frame: i }])),
  rabbit_pelt:  { sheet: 'icon_pelt',    frame: 1 },
  crow_feather: { sheet: 'icon_feather', frame: 0 },
  // Beach pickup — the original pink cowrie at frame 0 is shared by
  // the map, inventory, shops and pickup icons.
  shell:        { sheet: 'shell_sheet', frame: 0 },
  // Wild flowers ('flowers' produce) — props.png (22 cols × 12 rows of 16×16).
  // Frame 12 (col 12, row 0) is the pink blossom. Like egg/milk it has no
  // crop/grows key, so it needs this entry to resolve an icon.
  flowers:      { sheet: 'props',       frame: 12 },
  white_flower: { sheet: 'street_decor_white_flower', frame: 0 },
  yellow_flower: { sheet: 'street_decor_yellow_flowers', frame: 0 },
  golden_flower: { sheet: 'street_decor_golden_flowers', frame: 0 },
  young_fern: { sheet: 'street_decor_young_fern', frame: 0 },
  golden_bowl: { sheet: 'street_decor_golden_bowl', frame: 0 },
  bone: { sheet: 'street_decor_bone_fragments', frame: 0 },

  // Fruit-tree saplings — the young-tree frame off the species sheet (32px
  // frames; frame 2 = the small young green tree) reads as a sapling.
  apple_sapling: { sheet: 'apple_tree', frame: 2 },
  worldpeach_sapling: { sheet: 'worldpeach_tree', frame: 2 },
  // The acorn plants a plain timber tree, so it shows the same sheet that
  // tree draws from ('trees', the maple/default sheet) at its young frame.
  acorn:         { sheet: 'trees',      frame: 2 },
  // MEMORY — the gold five-point star at row 8 col 4 of 7_Pickup_Items
  // (frame 8 * 14 + 4 = 116). Same sheet as the boot. Not an item: memories
  // are a save counter (save.memories, app.js _bankDiscovery), and this row
  // is only the star the HUD chip draws (renderItemIcon('memory')) —
  // inventoryIconSource answers it with no ITEMS row behind it.
  memory:        { sheet: 'pickup',     frame: 116 },
};

// Inventory, drops, projectiles and world pickups share the approved source.
Object.assign(MINERAL_ICON_SHEET, SelectedItemArt.icons);
MINERAL_ICON_SHEET.flint_shard = { sheet: 'flint', frame: 0 };

// A loose stack lying on the map (render.js RENDER_SPEC.groundstack) wears its
// inventory icon, Rock included; `items` holds any per-item exception.
// One scale for every stack keeps a pickup smaller than the cell it lies in.
const GROUND_STACK_ART = Object.freeze({
  scale: 1.2,
  items: Object.freeze({}),
});
function groundStackArt(itemId) {
  return GROUND_STACK_ART.items[itemId] || inventoryIconSource(itemId);
}

function inventoryIconSource(itemId) {
  // Minerals + gems use the dedicated sheet table above. Read BEFORE the item
  // lookup: the memory star has a row there and no ITEMS entry.
  if (MINERAL_ICON_SHEET[itemId]) return MINERAL_ICON_SHEET[itemId];
  const item = ITEM_BY_ID[itemId];
  if (!item) return null;
  if (item.plants === 'creeping_vine') return { sheet: 'crops', frame: 15 * CROPS_SHEET_COLS + SEEDBOX_COL };
  const cropKey = item.grows || item.crop;
  if (!cropKey) return null;
  const ov = CROP_SPRITE[cropKey];
  if (ov && ov.sheet === 'springcrops') {
    const col = item.kind === 'seed' ? 7 : (item.kind === 'produce' ? 8 : null);
    if (col == null) return null;
    return { sheet: 'springcrops', frame: ov.row * 14 + col };
  }
  if (ov && ov.custom) {
    // Custom sheets share their first declared world frame with inventory.
    // ov.frame is honoured so sheets whose frame 0 is empty can point at the
    // right cell; a crop that varies per cell in the world (shell) has no
    // single `frame`, so the icon is the FIRST frame it declares — never a
    // bare 0, which on such a sheet may be no art at all.
    return { sheet: ov.sheet, frame: ov.frame ?? (ov.frames && ov.frames[0]) ?? 0 };
  }
  // Generic seed bag = col SEEDBOX_COL, row 15 of crops.png (== 15*9 + 8 = 143).
  if (item.kind === 'seed') return { sheet: 'crops', frame: 15 * CROPS_SHEET_COLS + SEEDBOX_COL };
  if (item.kind === 'produce') {
    const row = CROP_ROW[cropKey];
    if (row == null) return null;
    return { sheet: 'crops', frame: row * 9 + PRODUCE_COL };
  }
  return null;
}

// ICON BADGES — for the items whose own art can't tell them apart. Crops.png
// has ONE generic seed bag for every crop on it, and the three tree saplings'
// sheets share one young-tree frame, so nine seeds were one picture and the
// apple sapling, peach sapling and acorn another. Each of those gets a badge:
// the icon of what it YIELDS, drawn in its corner (baked in app.js create()
// into ITEM_DATA_URLS, so every DOM surface shows it). Derived from the
// item's own row, never listed: a seed or sapling badges what it `grows`, a
// plain tree (`plants`) badges what the tree is cut for. Null when the art
// already says it — the Spring Crops seeds have seed art of their own.
const PLANTS_YIELD = { tree: 'wood' };
// Both potions use the approved ALT-0603 flask. Their pet and renewal charms
// distinguish the effects without recolouring or replacing that shared artwork.
const SHARED_ICON_BADGES = { toxic_seed: 'poisonberry', taming_potion: 'pet_fang_charm', resurrection_potion: 'regeneration_amulet' };
function iconBadgeItem(itemId) {
  if (Object.hasOwn(SHARED_ICON_BADGES, itemId)) return SHARED_ICON_BADGES[itemId];
  const item = ITEM_BY_ID[itemId];
  if (!item) return null;
  if (item.kind !== 'seed') return null;
  if (item.plants) return item.grows || PLANTS_YIELD[item.plants] || null;
  if (item.grows) return CROP_SPRITE[item.grows]?.sheet ? null : item.grows;
  return null;
}

// Build ITEMS from CROP_ROW so seed/produce stay in sync with the crop list.
const CROP_NAMES = {
  giant_mushroom: 'Giant mushroom',
  rainberry: 'Rainberry', pairy: 'Pairy', gemfruit: 'Gemfruit', nut: 'Nut',
  rubble: 'Rock', coffee: 'Coffee', potato: 'Potato', iceflower: 'Iceflower',
  fireflower: 'Fireflower', sunflower: 'Sunflower', starfruit: 'Starfruit', dawnfruit: 'Dawnfruit',
  berry: 'Berry', cress: 'Cress', onion: 'Onion', miracle_lettuce: 'Miracle Lettuce',
};
// === Per-item rarity tier — 1..7; shinies add 3 up to the T7 ceiling. ===
// Tier reflects relative rarity / value, not stage / yield. A seed and its
// produce share a tier. Wild fauna and minerals climb with gem ladder. New
// items SHOULD get a baseTier; rarity.js defaults missing entries to 1.
const SHINY_TIER_UP = 3;
const BASE_TIER = {
  field_scope: 5, compass: 2, orb: 7, goblet: 6, lucky_key: 3,
  wood_shield: 2, metal_shield: 4, gold_shield: 6,
  smiths_guild_badge: 4, marketeers_guild_badge: 4, traders_guild_badge: 4,
  // Crops (same tier for seed & produce; the seed id uses the suffix).
  // Spread across all four chest tiers.
  potato: 1, rubble: 1,
  // Three seed/produce pairs at each tier from T1 through T4.
  // Rainberry's watering and Pairy's compass place them with utility crops.
  cress: 1,
  berry: 2, nut: 2, onion: 2,
  starfruit: 3,
  rainberry: 4, pairy: 4,
  // wood: T1 Ores item. Dropped by trees + shrubs (no tools needed beyond
  // an axe for shrubs / trees) and sprinkled around the starting area.
  // Used as the smithy ingredient for every T1 wooden tool.
  wood: 1,
  coffee: 3, gemfruit: 3,
  // Magical flowers — each one is the seed pair to its same-named magical
  // gear tier (sunflower → Platinum recipes, fireflower → Crimson,
  // iceflower → Frost). Tier follows gear_tier - 1.
  sunflower: 4, fireflower: 5, iceflower: 6, miracle_lettuce: 6, dawnfruit: 7,
  // Mineral bars inherit the same tier that chooses their rock art and drop.
  ...Object.fromEntries(Object.entries(MINERAL_TIERS)
    .map(([tier, row]) => [row.barId, Number(tier)])),
  // Wild produce / animal output
  longgrass: 1, flowers: 1, mushroom: 1, old_boot: 1, petnip: 1, nettle: 2,
  // Rare wild flora — foraged flowers, climbing from meadow-common
  // (forget-me-not) to the glowing starflower (rarest). Tier drives the
  // shiny-find bonus and loot-value scaling.
  forgetmenot: 2, marigold: 3, wildrose: 3, starflower: 5,
  poisonberry: 2,
  goldenberry: 5,
  egg: 2, milk: 3, wool: 2,
  // Fish span the loot ladder, with gaps of at most two tiers.
  minnow: 1, bass: 2, trout: 4, salmon: 5, goldenfish: 7,
  // The sewer's own two (FISH_POOLS.sewer): a pale cave fish and the eel.
  blind_cavefish: 3, sewer_eel: 5,
  // Ordinary orchard fruit share T2; mango keeps its rarity premium.
  // Mango is no longer an orchard tree — it is a rare fruit
  // (see interact.js) — but still carries a rarity tier for loot/pricing.
  apple: 2, cherry: 2, worldpeach: 7, apricot: 2,
  orange: 2, mango: 3,
  banana: 2, coconut: 2,
  // Plantable fruit-tree saplings — apple (T4), very rare peach (T7).
  apple_sapling: 4, worldpeach_sapling: 7, acorn: 2,
  // Animals balance basic catches, specialised fauna and lasting utility.
  // Combat HP stays in Combat; tier no longer follows HP alone.
  crow: 1, rabbit: 1,
  chicken: 2, crab: 2, sheep: 2, pig: 2,
  deer: 3, butterfly: 3, sea_turtle: 3,
  cat: 4, cow: 4, horse: 4,
  dog: 5,
  // Consumables
  antidote: 1, elixir: 7,
  syrup: 2, sugar_potion: 2, taming_potion: 7, book: 1, reach_potion: 4, healing_potion: 2, speed_potion: 2, shielding_potion: 5, protection_potion: 2, time_potion: 7, immortal_potion: 7,
  blight_potion: 3,
  // The Spirit Raven: Blight's tier — see its PRICES row for the comparison.
  raven_scroll: 2,
  bones_scroll: 3, wraith_scroll: 4,
  dragon_powder: 4, flight_potion: 4, shrinking_potion: 4, giant_potion: 4, fire_resistance_potion: 4,
  // Revival: getting up where you fell instead of walking Home at a crawl.
  // 30% of a bar is a T3 emergency; 60% of a bar is a T5 find.
  revival_potion: 3, resurrection_potion: 5,
  // Thunder: a screen-wide strike that also breaks a fight up — T4.
  thunder_scroll: 4,
  moonbeam_scroll: 6,
  // Growth Powder is a T1 farm utility, there from the first harvest. Shadow
  // is T2: three minutes of not being hunted is a way to WALK AWAY from a fight,
  // the same shape as the reach/speed/shield potions it shares a tier with.
  // Frost is the T3 fight-changer before the T4 dragon — it is the one that turns
  // a fight you are already in.
  growth_powder: 1, shadow_powder: 2, frost_powder: 3, sleep_powder: 3,
  // Psychosis is the T1 powder — ten seconds of foes running every which
  // way, the weak cousin of Fear (T3): the first Magic shop sells it beside
  // the Antidote, so the first cave trip has one trick to get clear with.
  psychosis_powder: 1,
  // Hardworking is the T1 farm potion: the Harvest Shrine's boon (work at
  // Shrines.WORK_SPEED_MUL) for a third of the shrine's time, bottled.
  hardworking_potion: 1,
  // Grip is the T1 fighting potion: the Rust totem's boon (+5 melee and
  // ranged damage, Combat.TRAINING_KINDS drill) for a short spell, bottled.
  grip_potion: 1,
  stoneskin_potion: 2,
  // The Poison Flask: the purple slime's minute of poison, thrown or drunk —
  // a T2 utility like the protection potion, under the T3 explosive flask.
  poison_flask: 2,
  // Unique jewelry is intrinsically magical, never a metal rung.
  portal_stone: 3, depth_key: 4, commerce_key: 1,
  stealth_ring: 2, perception_ring: 2, coin_ring: 2, invisibility_ring: 4, ember_ring: 3, vampire_ring: 4, xray_ring: 3, meteor_ring: 3, comet_ring: 6, engineer_ring: 3, regeneration_amulet: 3, vigor_amulet: 5,
  // Tomes: a tome's tier is one above the potion it channels (the books
  // group's top-tier pick makes each tier's chest hand its own tome).
  tome_reach: 3, tome_raven: 4, tome_thunder: 5, tome_fire_wall: 4,
  blank_scroll: 2, fireball_scroll: 3, explosive_flask: 3, fear_scroll: 3, wind_scroll: 1, treasure_map: 4, magic_hammer: 4,
  tome_speed: 3, tome_shielding: 3, tome_healing: 3, tome_blight: 4, tome_frost_aura: 6,
  // Rope — a T2 utility like the potions: one climb up or down a level.
  rope: 2,
  // Trap Disarm Kit — a T2 utility beside rope: situational, not a staple.
  trap_disarm_kit: 2,
  // Magic Trap — a tier-3 supply sold by shops and dropped by goblin trappers.
  magic_trap: 3,
  barricade: 2,
  // Spear — a T1 supply like the torch (owner, Oct 2026: it was T2, so the
  // first Supply Shop could not sell it): one thrown shot, a staple of the
  // first cave trips, so the initial supply shop stocks it beside the torch.
  throwing_spear: 1, javelin: 4,
  // Renovation Permit — a T4 supply spent on a standing shop, smithy or
  // trader to raise it one rank (houses.js renovate).
  renovation_permit: 4,
  // Torch — the T1 cave staple: light for the dark, cheap and common.
  torch: 1,
  evertorch: 6,
  // Minerals — coal floor, gem ladder mirrors mining rarity
  flint_shard: 1,
  meat: 3, rabbit_pelt: 2,
  // Grilled at a campfire (CAMPFIRE_MAKES) — one step up from the raw cut.
  grilled_meat: 4,
  crow_feather: 3,
  ...Object.fromEntries(Object.values(GEM_DEPOSITS).map(deposit => [deposit.item, deposit.yieldTier])),
};

// NOTE: items carry NO `icon` (emoji) field — items always render as their
// game-art sprite via renderItemIcon on every surface (map / inventory / shop /
// toast / house sign). Emoji is reserved for non-item UI only. See
// docs/process/QC_RULES.md §1. (Gear in RELIC_DEFS / ARMOR_DEFS keeps an `icon:` field,
// but that's a PNG filename for gearAssetPath — not an emoji.)
// ── BABY PETS ──────────────────────────────────────────────────────────────
// The domestic kinds a baby can be. A baby is found in a NEST BUSH (one shrub
// in twenty, isNestBush — one fifth shelter a baby) or HATCHED
// from a carried egg (egg_hatch.js). In the bag it is an 'animal' item like
// any caught creature (`base` names the kind; `baby` marks it); released, it
// is a tame pet born that moment, half its kind's size until a week old
// and fed seven favourite meals (SpriteLayout.PET_BABY / isBabyPet),
// then a shiny adult of double strength
// (combat.js raisedMul). ONE table: the item rows, the hatch pool and the
// bush's find all read it.
const BABY_KINDS = Object.freeze(['chicken', 'cow', 'cat', 'dog', 'rabbit']);
function babyItemId(kind) { return `baby_${kind}`; }
function babyItems() { return BABY_KINDS.map(babyItemId); }

// Passive benefits apply while carried, without stacking duplicate items.
const CARRIED_ITEM_SPEC = {
  field_scope: { peekMultiplier: 2 },
  compass: { treasureCompass: true },
  lucky_key: { luckBonus: 1 },
  wood_shield: { projectileReduction: 3 },
  metal_shield: { projectileReduction: 6 },
  gold_shield: { projectileReduction: 10 },
  // GUILD BADGES: a carried badge takes `guildDiscount` off every deal at
  // its guild's houses (`guildRole`, the Houses.houseShopRole key) — the
  // themed shop's price, the smith's forge and smelt materials, the trader's
  // ask. guildDiscounted (below) is the one place it is applied.
  smiths_guild_badge: { guildRole: 'blacksmith', guildDiscount: 0.1 },
  marketeers_guild_badge: { guildRole: 'shop', guildDiscount: 0.1 },
  traders_guild_badge: { guildRole: 'trader', guildDiscount: 0.1 },
};
// A wand's tier: its scroll's plus one, or the row's own (WAND_SPEC above).
for (const [id, w] of Object.entries(WAND_SPEC)) BASE_TIER[id] = w.of ? BASE_TIER[w.of] + 1 : w.tier;

const ITEMS = [
  { id: "bed_quilted", name: "Quilted Cot", kind: 'furniture', baseTier: 1 },
  { id: "washtub", name: "Washing Tub", kind: 'furniture', baseTier: 1 },
  { id: "mirror_brass", name: "Gear-Rim Looking Glass", kind: 'furniture', baseTier: 2 },
  { id: "table_oak", name: "Oak Side Table", kind: 'furniture', baseTier: 1 },
  { id: "dresser_oak", name: "Four-Drawer Dresser", kind: 'furniture', baseTier: 1 },
  { id: "planter_clay", name: "Clay Planter", kind: 'furniture', baseTier: 1 },
  { id: "rug_burgundy", name: "Burgundy Rug", kind: 'furniture', baseTier: 2 },
  { id: "bookshelf_frontier", name: "Frontier Bookshelf", kind: 'furniture', baseTier: 2 },
  { id: "lamp_floor", name: "Floor Lamp", kind: 'furniture', baseTier: 3 },
  { id: "clock_grandfather", name: "Grandfather Clock", kind: 'furniture', baseTier: 3 },
  { id: "statue_pedestal", name: "Pedestal Owl", kind: 'furniture', baseTier: 2 },
  { id: "planter_copper", name: "Riveted Copper Planter", kind: 'furniture', baseTier: 2 },
  { id: "candelabra_floor", name: "Floor Candelabra", kind: 'furniture', baseTier: 1 },
  { id: "globe_brass", name: "Surveyor's Globe", kind: 'furniture', baseTier: 3 },
  { id: "telescope_brass", name: "Brass Stargazer", kind: 'furniture', baseTier: 3 },
  { id: 'field_scope', name: 'Field Scope', kind: 'unique_relic' },
  { id: 'compass', name: 'Compass', kind: 'unique_relic' },
  { id: 'orb', name: 'Orb', kind: 'unique_relic', reusable: true },
  { id: 'goblet', name: 'Goblet', kind: 'unique_relic', reusable: true },
  { id: 'lucky_key', name: 'Lucky Key', kind: 'unique_relic' },
  { id: 'wood_shield', name: 'Wood Shield', kind: 'unique_relic' },
  { id: 'metal_shield', name: 'Metal Shield', kind: 'unique_relic' },
  { id: 'gold_shield', name: 'Gold Shield', kind: 'unique_relic' },
  { id: 'smiths_guild_badge', name: 'Smiths’ Guild Badge', kind: 'unique_relic' },
  { id: 'marketeers_guild_badge', name: 'Shopkeepers’ Guild Badge', kind: 'unique_relic' },
  { id: 'traders_guild_badge', name: 'Traders’ Guild Badge', kind: 'unique_relic' },
  // The wands: kept, never spent — their charges are WAND_SPEC's (wandChargesLeft).
  ...Object.entries(WAND_SPEC).map(([id, w]) => ({ id, name: w.name, kind: 'unique_relic', wand: true })),
  { id: 'toxic_seed', name: 'Toxic Seed', kind: 'seed', plants: 'creeping_vine', grows: 'creeping_vine', baseTier: 2 },
  ...Object.keys(CROP_ROW).map(c => ({
    id: `${c}_seed`, name: `${CROP_NAMES[c]} Seed`, kind: 'seed', grows: c,
    baseTier: BASE_TIER[c] || 1,
  })),
  ...Object.keys(CROP_ROW).map(c => ({
    id: c, name: CROP_NAMES[c], kind: 'produce', crop: c,
    baseTier: BASE_TIER[c] || 1,
  })),
  // Species metadata supplies names and icons; Pets owns individual animals.
  ...['slime', 'cave_slime', 'purple_slime', 'fire_slime'].map(kind => ({ id: kind, name: kind.split('_').map(s => s[0].toUpperCase() + s.slice(1)).join(' '), kind: 'animal', baseTier: 1 })),
  { id: 'chicken',   name: 'Chicken',   kind: 'animal' },
  { id: 'cow',       name: 'Cow',       kind: 'animal' },
  { id: 'pig',       name: 'Pig',       kind: 'animal' },
  { id: 'sheep',     name: 'Sheep',     kind: 'animal' },
  { id: 'cat',       name: 'Cat',       kind: 'animal' },
  { id: 'dog',       name: 'Dog',       kind: 'animal' },
  { id: 'deer',      name: 'Deer',      kind: 'animal' },
  { id: 'rabbit',    name: 'Rabbit',    kind: 'animal' },
  { id: 'crow',      name: 'Crow',      kind: 'animal' },
  { id: 'butterfly', name: 'Butterfly', kind: 'animal' },
  // The shore crab — the chicken of the beach (SpriteLayout CREATURE_BEHAVIOUR.crab).
  { id: 'crab',      name: 'Crab',      kind: 'animal' },
  // An owned horse can be ridden through its pet panel.
  { id: 'horse',     name: 'Horse',     kind: 'animal' },
  // The sea turtle — the rabbit of the beach (CREATURE_BEHAVIOUR.turtle).
  { id: 'sea_turtle',    name: 'Sea Turtle', kind: 'animal' },
  // Variant catalog rows supply names and icons; owned animals live in Pets.
  ...['chicken', 'cow', 'pig', 'sheep', 'cat', 'dog', 'rabbit', 'butterfly', 'crab', 'horse', 'sea_turtle'].map(k => ({
    id: `shiny_${k}`,
    name: `Shiny ${k.charAt(0).toUpperCase() + k.slice(1)}`,
    kind: 'animal', base: k, shiny: true, baseTier: Math.min(7, (BASE_TIER[k] || 1) + SHINY_TIER_UP),
  })),
  // Baby catalog rows borrow the adult icon; eggs create individual wildlife.
  ...BABY_KINDS.map(k => ({
    id: babyItemId(k),
    name: `Baby ${k.charAt(0).toUpperCase() + k.slice(1)}`,
    kind: 'animal', base: k, baby: true, baseTier: BASE_TIER[k] || 1,
  })),
  // Animal produce comes from producer meals, on each animal's cooldown.
  { id: 'egg',  name: 'Egg',  kind: 'produce' },
  { id: 'shiny_egg', name: 'Shiny Egg', kind: 'produce', base: 'egg', shiny: true, baseTier: Math.min(7, BASE_TIER.egg + SHINY_TIER_UP) },
  { id: 'green_dragon', name: 'Green Dragon', kind: 'animal', baseTier: 7 },
  { id: 'baby_green_dragon', name: 'Baby Green Dragon', kind: 'animal', base: 'green_dragon', baby: true, baseTier: 7 },
  { id: 'milk', name: 'Milk', kind: 'produce' },
  { id: 'wool', name: 'Wool', kind: 'supply', dropWeight: 0 },
  // Wild-only produce — grows in grasslands, picked as debris. Not plantable.
  // Display name 'Long grass'; id stays 'longgrass' for save / loot-table
  // back-compat. The sprite is Props.png's frond frame; in-world + inventory
  // render the baked 'props' frame via ITEM_DATA_URLS.
  { id: 'longgrass', name: 'Long grass', kind: 'produce', crop: 'longgrass' },
  { id: 'petnip', name: 'PetNip', kind: 'produce', crop: 'petnip', petFood: { maxHp: 1 } },
  { id: 'nettle', name: 'Nettle', kind: 'produce', crop: 'nettle' },
  // Wild flower pickups (per-polygon color but stacks as a single item).
  { id: 'flowers', name: 'Flowers', kind: 'produce' },
  { id: 'white_flower', name: 'Purelace', kind: 'produce', baseTier: 1 },
  { id: 'yellow_flower', name: 'Lyepetal', kind: 'produce', baseTier: 1 },
  { id: 'golden_flower', name: 'Radiflor', kind: 'produce', baseTier: 3 },
  { id: 'young_fern', name: 'Bitterleaf', kind: 'produce', baseTier: 1 },
  { id: 'golden_bowl', name: 'Golden bowl', kind: 'supply', baseTier: 3 },
  { id: 'bone', name: 'Bone', kind: 'supply', baseTier: 1 },

  // Rare wild flora — prized foraged flowers picked from sparse blooms in
  // grasslands (forget-me-not, marigold) and forests (wild rose, starflower).
  // Wild-only: not plantable, no seed. `crop` points at the CROP_SPRITE frame
  // so inventory / map / shop all draw the same Props.png flower, and the
  // wildplant pick path can roll the shiny-flora sheen on them.
  { id: 'forgetmenot', name: 'Forget-me-not', kind: 'produce', crop: 'forgetmenot' },
  { id: 'marigold',    name: 'Marigold',      kind: 'produce', crop: 'marigold' },
  { id: 'wildrose',    name: 'Wild Rose',     kind: 'produce', crop: 'wildrose' },
  { id: 'starflower',  name: 'Starflower',    kind: 'produce', crop: 'starflower' },
  // Consumables — used on yourself via the Use button that appears below the
  // inventory bar while one is selected (syncConsumableButton in app.js).
  // Sugar calms animals; Taming is a universal favourite and a thrown charm.
  // Book:  reveals a play tip or a directional hint to a nearby chest.
  { id: 'sugar_potion', name: 'Sugar Potion', kind: 'supply', potion: true },
  { id: 'taming_potion', name: 'Potion of Taming', kind: 'supply', potion: true },
  // dropWeight 3: a Book is THE documentation (see play_tips.js), so it is
  // the one consumable that has to turn up often enough to be read. At an even
  // draw it is one of seven T2 consumables and a player could finish a session
  // never meeting one. Three makes it the plurality of the T2 consumable pool,
  // and school chests pin it outright (loot_contexts.js 'chest:school').
  { id: 'book',  name: 'Book',  kind: 'supply', dropWeight: 3 },
  // Tomes are borrowed from the scholar using credit earned by collecting
  // Books. They cast repeatable spells; loaned copies cannot be sold or spent. The tome flag
  // owns scholar membership and excludes them from treasure-box pools.
  { id: 'tome_reach',    name: 'Tome of Reach',     kind: 'unique_relic', tome: true },
  { id: 'tome_raven',    name: 'Tome of the Raven',   kind: 'unique_relic', tome: true },
  { id: 'tome_thunder',    name: 'Tome of Thunder',     kind: 'unique_relic', tome: true },
  { id: 'tome_speed',    name: 'Tome of Speed',       kind: 'unique_relic', tome: true },
  { id: 'tome_shielding',   name: 'Tome of Shielding',   kind: 'unique_relic', tome: true },
  { id: 'tome_healing',  name: 'Tome of Healing',     kind: 'unique_relic', tome: true },
  { id: 'tome_blight',   name: 'Tome of Blight',      kind: 'unique_relic', tome: true },
  { id: 'tome_frost_aura', name: 'Tome of Frost Aura', kind: 'unique_relic', tome: true },
  { id: 'tome_fire_wall', name: 'Wall of Fire Tome', kind: 'unique_relic', tome: true },
  { id: 'blank_scroll', name: 'Blank Scroll', kind: 'supply' },
  { id: 'fireball_scroll', name: 'Fireball Scroll', kind: 'magic', scroll: true, scrollIngredient: 'flint_shard' },
  { id: 'explosive_flask', name: 'Explosive Flask', kind: 'magic' },
  { id: 'fear_scroll', name: 'Scroll of Fear', kind: 'magic', scroll: true, scrollIngredient: 'bone' },
  { id: 'wind_scroll', name: 'Scroll of Wind', kind: 'magic', scroll: true, scrollIngredient: 'longgrass' },
  { id: 'treasure_map', name: 'Treasure Map', kind: 'magic', scroll: true, scrollIngredient: 'rubble' },
  // Spent on a wreck restore (houses.js HAMMER_ID): the building comes up shiny and sells cheaper for good.
  { id: 'magic_hammer', name: 'Magic Hammer', kind: 'magic' },
  { id: 'pet_collar', name: 'Sturdy Collar', kind: 'pet_accessory', baseTier: 1, petAccessory: { slot: 'collar', stats: { maxHp: 4 } } },
  { id: 'pet_guard_collar', name: 'Guard Collar', kind: 'pet_accessory', baseTier: 2, petAccessory: { slot: 'collar', stats: { armor: 1 } } },
  { id: 'pet_fang_charm', name: 'Fang Charm', kind: 'pet_accessory', baseTier: 2, petAccessory: { slot: 'charm', stats: { attack: 1 } } },
  { id: 'pet_rest_charm', name: 'Rest Charm', kind: 'pet_accessory', baseTier: 2, petAccessory: { slot: 'charm', stats: { regen: 1 } } },
  { id: 'sleep_powder', name: 'Sleep Powder', kind: 'magic' },
  { id: 'psychosis_powder', name: 'Powder of Psychosis', kind: 'magic' },
  // Drunk, never thrown (no `potion` flag): a creature has no work to hurry.
  { id: 'hardworking_potion', name: 'Potion of Hardworking', kind: 'magic' },
  // Drunk, never thrown: the boon is the player's training drill.
  { id: 'grip_potion', name: 'Potion of Grip', kind: 'magic' },
  { id: 'stoneskin_potion', name: 'Potion of Stoneskin', kind: 'magic' },
  // Thrown like a potion (it lands Combat.poison on whatever it strikes) or
  // drunk (the player's own poison row).
  { id: 'poison_flask', name: 'Poison Flask', kind: 'magic', potion: true },
  // Potion of Reach: drink it (Use button with it selected) to light up
  // the whole screen — full-range reach for 1 minute, regardless of energy.
  { id: 'antidote', name: 'Antidote', kind: 'magic', potion: true },
  { id: 'elixir', name: 'Elixir', kind: 'magic', potion: true },
  { id: 'reach_potion',  name: 'Potion of Reach',     kind: 'magic', potion: true },
  { id: 'healing_potion',  name: 'Potion of Healing',    kind: 'magic', potion: true },
  { id: 'speed_potion',  name: 'Potion of Speed',     kind: 'magic', potion: true },
  { id: 'shielding_potion', name: 'Potion of Shielding', kind: 'magic', potion: true },
  { id: 'protection_potion', name: 'Potion of Protection', kind: 'magic', potion: true },
  { id: 'time_potion', name: 'Potion of Time', kind: 'magic', potion: true },
  { id: 'immortal_potion', name: 'Potion of Immortal', kind: 'magic', potion: true },
  { id: 'flight_potion', name: 'Potion of Flight', kind: 'magic', potion: true },
  { id: 'shrinking_potion', name: 'Potion of Shrinking', kind: 'magic', potion: true },
  { id: 'giant_potion', name: 'Potion of Giant', kind: 'magic', potion: true },
  { id: 'fire_resistance_potion', name: 'Potion of Fire Resistance', kind: 'magic', potion: true },
  { id: 'blight_potion', name: 'Potion of Blight',    kind: 'magic', potion: true },
  // Read to summon a temporary ally through the shared companion keeper.
  { id: 'bones_scroll', name: 'Scroll of Bones', kind: 'magic', scroll: true, scrollIngredient: 'bone' },
  { id: 'wraith_scroll', name: 'Scroll of the Wraith', kind: 'magic', scroll: true, scrollIngredient: 'white_flower' },
  { id: 'raven_scroll',  name: 'Scroll of the Raven', kind: 'magic', scroll: true, scrollIngredient: 'crow_feather' },
  // The serpent idols (SERPENT_IDOLS above): scarce finds, never wares.
  ...SERPENT_IDOLS,
  // Drunk while DOWN (zero energy) to get back up on the spot — see
  // REVIVE_POTION_FRAC and drinkRevivePotion in app.js.
  { id: 'revival_potion',       name: 'Potion of Revival',       kind: 'magic', potion: true },
  { id: 'resurrection_potion', name: 'Potion of Resurrection', kind: 'magic', potion: true },
  // Read to strike every foe on screen.
  { id: 'thunder_scroll',      name: 'Scroll of Thunder',      kind: 'magic', scroll: true, scrollIngredient: 'flint_shard' },
  { id: 'moonbeam_scroll',     name: 'Scroll of Moonbeam',     kind: 'magic', scroll: true, scrollIngredient: 'shell' },
  // Dragon Powder: use it (Use button with it selected) to wear a red dragon
  // for one minute — tier-8 boot movement and 2× attack
  // damage (useDragonPowder in app.js). A stat buff, not a movement mode.
  { id: 'dragon_powder', name: 'Dragon Powder',       kind: 'magic' },
  // Growth Powder: every crop within 20 m springs ahead one stage on the spot,
  // no watering needed (useGrowthPowder). Refused — and kept — when no crop is
  // in range.
  { id: 'growth_powder', name: 'Growth Powder',       kind: 'magic' },
  // Shadow Powder: for three minutes monsters lose interest in you — they neither
  // stalk nor drain you, and your own arm stays quiet: no swing, no shot
  // (useShadowPowder).
  { id: 'shadow_powder', name: 'Shadow Powder',       kind: 'magic' },
  // Frost Powder: every enemy within reach is CHILLED for 30 s — a SLOW
  // (Combat.applyFrost, the `frozen` status row: half pace, half attack
  // cadence), never a freeze in place (useFrostPowder). Refused — and kept —
  // when nothing hostile is in reach.
  { id: 'frost_powder',  name: 'Frost Powder',        kind: 'magic' },
  // Unique jewelry works while carried. Its designation keeps magic shops and
  // ordinary class rolls from selling it; named chest pools remain its source.
  { id: 'stealth_ring',      name: 'Stealth Ring',          kind: 'unique_relic', uniqueJewelry: true },
  { id: 'perception_ring',   name: 'Ring of Perception',    kind: 'unique_relic', uniqueJewelry: true },
  { id: 'portal_stone', name: 'Portal Stone', kind: 'unique_relic', progressionOnly: true },
  { id: 'commerce_key', name: 'Key of Commerce', kind: 'unique_relic', progressionOnly: true },
  { id: 'depth_key', name: 'Key of the Fourth Depth', kind: 'unique_relic', progressionOnly: true },
  { id: 'coin_ring',         name: 'Ring of Gathering',     kind: 'unique_relic', uniqueJewelry: true },
  { id: 'invisibility_ring', name: 'Ring of Invisibility',  kind: 'unique_relic', uniqueJewelry: true },
  { id: 'ember_ring',        name: 'Ember Ring',            kind: 'unique_relic', uniqueJewelry: true },
  { id: 'vampire_ring',      name: 'Vampire Ring',          kind: 'unique_relic', uniqueJewelry: true },
  { id: 'xray_ring',         name: 'X-Ray Ring',            kind: 'unique_relic', uniqueJewelry: true },
  { id: 'meteor_ring',       name: 'Meteor Ring',           kind: 'unique_relic', uniqueJewelry: true },
  { id: 'comet_ring',        name: 'Comet Ring',            kind: 'unique_relic', uniqueJewelry: true },
  // The Engineer's Ring: the road trail's own gift (trail.js fixedPrize), never
  // a chest or shop roll. Carried, streets mend themselves as you linger by
  // them and lamps relight as you pass (UNIQUE_JEWELRY roadAutoRepair).
  { id: 'engineer_ring',     name: "Engineer's Ring",       kind: 'unique_relic', uniqueJewelry: true, progressionOnly: true },
  { id: 'regeneration_amulet',      name: 'Amulet of Regeneration', kind: 'unique_relic', uniqueJewelry: true },
  { id: 'vigor_amulet',      name: 'Amulet of Vigour',        kind: 'unique_relic', uniqueJewelry: true },
  // Rope: use it (Use button with it selected) and the dialog asks which way —
  // climb UP a level or lower yourself DOWN one — right where you stand, no
  // staircase needed. One rope per climb; its upward trip needs no earlier
  // portal, so it is a way out of a dead-end dig (useRope in app.js).
  { id: 'rope',          name: 'Rope',                kind: 'supply' },
  // Torch: light it (Use button with it selected) and for three minutes the
  // player's own light reaches twice as far — the `torch` row of
  // Lighting.KINDS, stamped at the feet on top of the reach ramp. The reach
  // plateau (what you can tap) is untouched; only the dark around it lifts.
  // Lighting another while one burns EXTENDS the time (useTorch in app.js).
  { id: 'torch',         name: 'Torch',               kind: 'supply' },
  { id: 'evertorch',     name: 'Lantern',           kind: 'supply' },
  // Trap Disarm Kit also dismantles barricades and iron spikes permanently.
  // Hold it and tap a trap (hidden scuff or already-sprung
  // jaw, surface or cave) to remove it for good — see Traps.disarm in
  // src/traps.js and the 'disarm-trap' tap handler in interact.js. A kit
  // usually SURVIVES the job (TRAP_KIT_KEEP_CHANCE); unlike stepping on a
  // trap, disarming never costs energy.
  { id: 'trap_disarm_kit',      name: 'Trap Disarm Kit',     kind: 'supply' },
  // Magic Trap: hold it and tap an empty cell in reach to set it (interact.js
  // 'place-magic-trap' → save.magicTraps). The first ENEMY to step on the
  // cell is held and hurt, and the trap is spent (app.js _tickMagicTraps; the
  // numbers are in traps.js's MAGIC TRAP note). `caveOnly`: it is never in
  // the surface class/tier pool — rarity.js reaches it only through the cave
  // supply favourite — and a slain goblin trapper drops one.
  { id: 'magic_trap',    name: 'Magic Trap',          kind: 'supply', caveOnly: true },
  { id: 'throwing_spear',        name: 'Throwing Spear',      kind: 'supply' },
  { id: 'javelin',      name: 'Javelin',             kind: 'supply' },
  { id: 'renovation_permit', name: 'Renovation Permit', kind: 'supply' },
  // Animal byproducts — kind: 'produce' alongside egg / milk, so they sit in
  // the produce pool of the rarity picker, not the ores pool.
  { id: 'meat',         name: 'Meat',         kind: 'produce' },
  // Cooked food is made at campfires or found in themed food chests.
  { id: 'grilled_meat', name: 'Grilled Meat', kind: 'produce', cooked: true },
  // Cooked dishes inherit the raw ingredient's tier, including first-taste credit.
  ...Object.entries(COOKED_FOODS).map(([raw, c]) => ({
    id: c.id, name: c.name, kind: 'produce', cooked: true, baseTier: BASE_TIER[raw] || 1,
  })),
  { id: 'rabbit_pelt',  name: 'Rabbit Pelt',  kind: 'produce' },
  { id: 'crow_feather', name: 'Crow Feather', kind: 'produce' },
  // Beach pickup — shells spawn as wildplant debris on sand cells (the sand
  // family's only flora, src/biome_profiles.js). Three visual variants in
  // shell_sheet, picked per cell by wildplantFrame above.
  { id: 'shell',        name: 'Shell',        kind: 'produce', crop: 'shell' },
  // Fishing junk pull — old leather boot. T1, low sell, no eat. Joke drop
  // from the rod's loot table at small weight; mostly a flavour moment.
  { id: 'old_boot',         name: 'Old Boot',     kind: 'produce' },
  // Scarecrow — placeable on tillable cells. Wild deer and crows (the
  // crop raiders) steer around it (4-cell aversion radius in wanderCreatures).
  // Stack of N can be deployed across the farm.
  { id: 'scarecrow',    name: 'Scarecrow',    kind: 'supply' },
  { id: 'barricade', name: 'Barricade', kind: 'supply' },
  // Wild mushroom (forest debris, pickable)
  { id: 'mushroom',     name: 'Mushroom',     kind: 'produce', crop: 'mushroom' },
  // Wild poisonberry (forest and wetland bushes, pickable). Eaten, it
  // poisons you; offered to an enemy or a pet, it poisons that (interact.js).
  { id: 'poisonberry',  name: 'Poisonberry',  kind: 'produce', crop: 'poisonberry' },
  // The rare golden berry (a Berry Lane's bushes, now and then any bush).
  // Eaten, a mouthful; offered to a foe, it charms it (CONSUMABLE_SPEC
  // `charmsFoe`, interact.js) — a minute less its tier squared in seconds.
  { id: 'goldenberry',  name: 'Golden berry',  kind: 'produce', crop: 'goldenberry' },
  // Fish (caught by Fishing Rod on water tiles). dropWeight: 0.4 trims their
  // share within the (produce, tier) pool so chest loot reads as mostly crops
  // and fruit, with fish as an occasional aquatic surprise rather than the
  // dominant produce drop at higher tiers.
  { id: 'minnow',     name: 'Minnow',     kind: 'produce', crop: 'minnow',     dropWeight: 0.4 },
  { id: 'bass',       name: 'Bass',       kind: 'produce', crop: 'bass',       dropWeight: 0.4 },
  { id: 'trout',      name: 'Trout',      kind: 'produce', crop: 'trout',      dropWeight: 0.4 },
  { id: 'salmon',     name: 'Salmon',     kind: 'produce', crop: 'salmon',     dropWeight: 0.4 },
  { id: 'goldenfish', name: 'Goldenfish', kind: 'produce', crop: 'goldenfish', dropWeight: 0.4 },
  // Caught only in the sewer's channels (FISH_POOLS.sewer); never a drop.
  { id: 'blind_cavefish', name: 'Blind Cavefish', kind: 'produce', dropWeight: 0 },
  { id: 'sewer_eel',      name: 'Sewer Eel',      kind: 'produce', dropWeight: 0 },
  // Fruit from fruit trees in orchard tiles
  { id: 'syrup', name: 'Syrup', kind: 'produce', dropWeight: 0 },
  { id: 'apple',   name: 'Apple',   kind: 'produce', crop: 'apple' },
  { id: 'cherry',  name: 'Cherry',  kind: 'produce', crop: 'cherry' },
  { id: 'worldpeach',   name: 'Worldpeach',   kind: 'produce', crop: 'worldpeach' },
  { id: 'banana',  name: 'Banana',  kind: 'produce', crop: 'banana' },
  { id: 'orange',  name: 'Orange',  kind: 'produce', crop: 'orange' },
  // Mango is food for the player; favourite meals govern animal bonding.
  { id: 'mango',   name: 'Mango',   kind: 'produce' },
  { id: 'coconut', name: 'Coconut', kind: 'produce', crop: 'coconut' },
  { id: 'apricot', name: 'Apricot', kind: 'produce', crop: 'apricot' },
  // Fruit-tree seeds use plants:'fruittree' (the tree growth path, not the
  // crop bed); `grows` names the species.
  { id: 'apple_sapling', name: 'Apple Sapling', kind: 'seed', plants: 'fruittree', grows: 'apple', baseTier: BASE_TIER.apple_sapling },
  { id: 'worldpeach_sapling', name: 'Worldpeach Sapling', kind: 'seed', plants: 'fruittree', grows: 'worldpeach', baseTier: BASE_TIER.worldpeach_sapling },
  // The ACORN is a sapling too, but it plants TIMBER, not fruit: `plants:'tree'`
  // routes it to a growing `tree` object (the thing you chop) instead of a
  // `fruittree` (the thing you pick). It falls out of felling a tree — the
  // better the axe, the likelier (acornDropChance) — so a forest you clear can
  // be a forest you replant. It carries no `grows`: a species-less tree draws
  // off the default growth sheet and takes no hardwood/softwood tier shift.
  { id: 'acorn', name: 'Acorn', kind: 'seed', plants: 'tree', baseTier: 2 },
  // Rock-break loot. Coal is common + low value, gems are rare + high value.
  { id: 'flint_shard',     name: 'Flint',    kind: 'ores' },   // id kept: saves carry 'flint_shard'
  { id: 'quartz',   name: 'Rose Quartz', kind: 'ores' },
  { id: 'topaz',    name: 'Topaz', kind: 'ores' },
  { id: 'amethyst', name: 'Amethyst', kind: 'ores' },
  // Sapphire doubles as a one-shot descent charge: tap the Portal button with
  // it selected to descend in place. A Return status action leads back to
  // the entry for one minute, including after the last gem is spent.
  { id: 'sapphire', name: 'Sapphire', kind: 'ores' },
  { id: 'ruby',     name: 'Ruby',     kind: 'ores' },
  { id: 'emerald',  name: 'Emerald',  kind: 'ores' },
  // Diamond — the Frost-tier (T7) gem, one per rung of the ladder above:
  // sapphire 4 / ruby 5 / emerald 6 / diamond 7. Mined from the T7
  // (frost) mineralrock (interactables.js GEM_BY_TIER) and what every T7
  // piece of jewelry is cut around (gear.js blacksmithRecipe).
  { id: 'diamond',  name: 'Diamond',  kind: 'ores' },
  // Smelted metal bars — primary forge material at blacksmiths. Dropped
  // by mineralrocks (worldgen.js). One ladder per material tier 2..7;
  // tier 1 (wood) gear is starter-shop only and doesn't need a bar.
  // Display names drop the trailing "Bar" ("Copper", "Frost"); the sprite
  // shows the bar. Ids keep the _bar suffix.
  // wood is a T1 Ores item — chopping a tree or harvesting a shrub drops it,
  // and the starter blacksmith uses it as the sole ingredient for every T1
  // wooden tool. In-world (ground stack + inventory bar) it renders the
  // 'wood' spritesheet via ITEM_DATA_URLS.
  { id: 'wood',         name: 'Wood',     kind: 'ores' },
  { id: 'copper_bar',   name: 'Copper',   kind: 'ores' },
  { id: 'iron_bar',     name: 'Iron',     kind: 'ores' },
  { id: 'gold_bar',     name: 'Gold',     kind: 'ores' },
  { id: 'platinum_bar', name: 'Platinum', kind: 'ores' },
  { id: 'crimson_bar',  name: 'Crimson',  kind: 'ores' },
  { id: 'frost_bar',    name: 'Frost',    kind: 'ores' },
];
// Fill in baseTier for entries that didn't set one; a missing BASE_TIER row
// falls back to 1 (an authoring oversight, not a load-time crash).
for (const it of ITEMS) {
  if (it.baseTier == null) it.baseTier = BASE_TIER[it.id] || 1;
}
const ITEM_BY_ID = Object.fromEntries(ITEMS.map(i => [i.id, i]));
// Cooking changes value and nourishment, not how common the ingredient is.
for (const [raw, cooked] of Object.entries(COOKED_FOODS)) {
  if (ITEM_BY_ID[raw].dropWeight != null) ITEM_BY_ID[cooked.id].dropWeight = ITEM_BY_ID[raw].dropWeight;
}
// An item's display name, or its bare id when the catalog has no row for it.
function itemName(id) {
  return ITEM_BY_ID[id]?.name || wildplantRule(id)?.name
    || (typeof EnemyRoster !== 'undefined' && EnemyRoster.get(id)?.name) || id;   // a caught enemy's name
}

// Shop: tap a house with a selected item to sell it, or with an empty selection
// to buy the next seed in BUY_LIST. Prices are tuned to how easy each item is
// to obtain. Produce range: wild-debris commons at $1, rarest flower
// (iceflower, T6) at $500. The magical-flower ladder follows BASE_TIER —
// sunflower (T4) cheapest, iceflower (T6) dearest — matching the smelting
// pairing (sunflower→Platinum … iceflower→Frost).
//
// EVERY SEED IS PRICED AT MOST A THIRD OF ITS OWN PRODUCE — growing a crop out
// must pay back at least 3x the seed, or the loop isn't worth the tilling/
// watering/waiting. Coffee and the three magical flowers already cleared that
// bar on their own (their seeds are rare/gated goods, not cheap commons) and
// are left as they were. rockfruit is DELIBERATELY EXEMPT: its produce is the
// $1 price FLOOR (wild debris, free to gather off any rock), so a literal 3x
// would need a $0 seed — the $8 seed price stands on its own terms instead
// (it's sold as a stone/building-material commodity, not grown for profit;
// see the rockfruit note under produce below).
// CAMPFIRE WORK — what a lit campfire turns a HELD item into when you tap it
// (interact.js 'fire-held'). One table both sides read: the tap handler and
// the ✦ lines on the inputs. Anything held over a fire that is NOT a key here
// is burned, after a "Burn <name>?" confirm (app.js presentBurnConfirm).
const CAMPFIRE_MAKES = { meat: 'grilled_meat',
  ...Object.fromEntries(Object.entries(COOKED_FOODS).map(([raw, c]) => [raw, c.id])) };
// Grilling multiplies the raw cut's energy — and its price, so a grilled
// steak is worth the fire to sell as well as to eat.
const GRILL_ENERGY_MUL = 1.5;
// POTIONS IN THE FIRE (the burn confirm's accept, app.js presentBurnConfirm).
// Two TRANSMUTE into another potion. Their recipes stay fixed when loot
// tiers change: Revival becomes Healing, Speed becomes Reach. Every other potion EXPLODES,
// hurting the player by POTION_BLAST_DMG_PER_TIER × its tier, soaked by
// armour like any other blow (Combat.playerDamage).
const POTION_FIRE_TRANSMUTE = { revival_potion: 'healing_potion', speed_potion: 'reach_potion' };
const POTION_BLAST_DMG_PER_TIER = 3;
const POTION_THROW_COOLDOWN_MS = 1000;
function isTome(id) { return !!ITEM_BY_ID[id]?.tome; }

function isPotion(id) {
  return ITEM_BY_ID[id]?.potion === true;
}
// What the fire does with one of `id`, burned. One answer both the dialog's
// hint and the accept read: { transmute: id } | { blastDmg: n } | {} (ash).
function fireBurnOutcome(id) {
  if (POTION_FIRE_TRANSMUTE[id]) return { transmute: POTION_FIRE_TRANSMUTE[id] };
  if (isPotion(id)) return { blastDmg: POTION_BLAST_DMG_PER_TIER * (ITEM_BY_ID[id]?.baseTier || 1) };
  return {};
}
// Consumables own their gameplay numbers and button metadata in one table.
// Runtime methods, item copy and the Drink / Use dialog all read these rows,
// so a balance edit cannot leave one surface behind. Function fields receive
// the live scene at click time; items.js loads before those scene dependencies.
//
// A TIMED BUFF names its row of Buffs.KINDS (`buff`): that row says where the
// expiry lives (save.<field> / scene.<field> / Shrines' boonUntil), and using
// the item EXTENDS it by durationMs — max(now, until) + durationMs, the
// torch's rule, never a reset (owner, Oct 2026). `used` is the dialog the
// Drink / Use closes on ({ title, body }; either may be a function of the
// live scene and the row). A TOME (`tome: { of, mul, flash }`) is read, never
// spent, for `mul` of the potion `of`'s effect (TOME_MUL) and says `flash`.
const _CONSUMABLE_MINUTE_MS = 60 * 1000;
const TOME_MUL = 0.5;
const CONSUMABLE_SPEC = {
  mushroom: { condition: 'confused', durationMs: 3000 },
  // `feedsFoe`: offered to an enemy or a pet (interact.js), that creature
  // takes the condition instead (Combat.poison — the Poison Flask's minute).
  poisonberry: { condition: 'poison', feedsFoe: true },
  // `charmsFoe`: offered to an enemy (interact.js), it takes the `charm`
  // status (Combat.applyCharm — the thrown Potion of Taming's, fighting
  // beside you and, charmed, never fleeing the net) for charmFeedMs: a
  // minute less its tier squared in seconds; a wild animal takes the calm
  // of the same length. Eaten, it is only a mouthful.
  goldenberry: { charmsFoe: { minuteMs: _CONSUMABLE_MINUTE_MS, tierSquaredMs: 1000 } },
  orb: {
    chestRevealMs: 6000,
    immediate: true, reusable: true,
    verb: 'Use', method: 'useOrb', title: 'Gaze into the orb?',
    get: 'Unopened chests gleam, and hidden things stir within view.',
  },
  // THROWABLES (`throwable: true`): the shared cooldown gates their button —
  // usable / disabled / label are installed once below, off the scene's
  // canThrowItem / throwActionLabel, never retyped per row.
  throwing_spear: {
    damage: 20, throwCooldownMs: 3000, projectile: 'throwing_spear', immediate: true, throwable: true,
    verb: 'Throw', method: 'useSpear', title: 'Throw the spear?',
    get: 'One sharp throw sends the spear flying toward your foes.',
  },
  javelin: {
    damage: 40, throwCooldownMs: 3000, projectile: 'javelin', immediate: true, throwable: true,
    verb: 'Throw', method: 'useJavelin', title: 'Throw the javelin?',
    get: 'A heavy steel point flies straight toward your foes.',
  },
  rubble: {
    damage: 2, throwCooldownMs: 1000, projectile: 'rock', immediate: true, throwable: true,
    verb: 'Throw', method: 'useRock', title: 'Throw the rock?',
    get: 'A stone flies toward your foes.',
  },
  forgetmenot: {
    damage: 0, throwCooldownMs: 1000, projectile: 'forgetmenot', effect: 'sleep', immediate: true, throwable: true,
    verb: 'Throw', method: 'useForgetmenot', title: 'Throw the forget-me-not?',
    get: 'A blue bloom settles a restless foe.',
  },
  wildrose: {
    damage: 0, throwCooldownMs: 1000, projectile: 'wildrose', effect: 'charm', immediate: true, throwable: true,
    verb: 'Throw', method: 'useWildrose', title: 'Throw the wild rose?',
    get: 'A fragrant bloom wins a foe to your side.',
  },
  fireball_scroll: {
    damage: 40, blastRadiusCells: 2, projectileRadiusCells: 0.45, dotPx: 6, immediate: true,
    verb: 'Cast', method: 'useFireballScroll', title: 'Cast the Fireball Scroll?',
    get: 'A spark leaps from the parchment and blossoms into roaring flame.',
  },
  explosive_flask: {
    damage: 30, fireRadiusCells: 1, projectileRadiusCells: 0.25, dotPx: 4, immediate: true,
    verb: 'Throw', method: 'useExplosiveFlask', title: 'Throw the Explosive Flask?',
    get: 'The flask shatters against a foe and flame takes hold.',
  },
  fear_scroll: {
    durationMs: 30 * 1000,
    verb: 'Read', title: 'Read the Scroll of Fear?',
    get: 'The words send a shiver through every watching foe.',
  },
  // THE SCROLL OF WIND (T1, owner Oct 2026): every foe in reach takes
  // `damage` and is blown `pushCells` straight away from the reader
  // (Whirlwinds.impulse — the one knockback — on any walkable ground).
  wind_scroll: {
    damage: 5, pushCells: 2,
    verb: 'Read', title: 'Read the Scroll of Wind?',
    get: 'A gust tears off the page and hurls every foe nearby away from you.',
  },
  treasure_map: {
    durationMs: 15 * _CONSUMABLE_MINUTE_MS,
    verb: 'Read', method: 'useTreasureMap', title: 'Read the Treasure Map?',
    get: 'A glimmer points toward a rich chest along this level.',
  },
  sleep_powder: {
    get durationMs() { return Combat.FLOWER_STATUS_MS; },
    verb: 'Use', title: 'Scatter the Sleep Powder?',
    get: 'Dream dust settles over every foe in sight.',
  },
  // Powder of Psychosis: every foe in sight loses its head for durationMs —
  // it runs every which way at the flee pace and lands no blow
  // (Combat.applyPsychosis; the `psychotic` reason in wanderCreatures' rout
  // lane). Weak on purpose: ten seconds to get clear, or to get the first
  // blow in.
  psychosis_powder: {
    durationMs: 10 * 1000,
    verb: 'Use', title: 'Scatter the Powder of Psychosis?',
    get: 'A giddy haze takes every foe in sight, and they run every which way.',
  },
  // Potion of Hardworking: the Harvest Shrine's boon (shrines.js `work` lever,
  // Shrines.WORK_SPEED_MUL on every work wheel — gear.js workDurationMs) for
  // durationMs, pulled through the same lever (Shrines.extend), so a potion
  // on top of the shrine's visit extends the one countdown and never stacks.
  hardworking_potion: {
    durationMs: 5 * _CONSUMABLE_MINUTE_MS, buff: 'work',
    verb: 'Drink', title: 'Drink the Potion of Hardworking?',
    get: 'Your weariness lifts, and your hands move swiftly through their work.',
    used: { title: 'You drink the Potion of Hardworking', body: (scene, spec) => spec.get },
  },
  // Potion of Grip: the Rust totem's boon (shrines.js `melee` lever — the
  // melee and archery drill bonus, Combat.trainingBonus) for durationMs,
  // pulled through the same lever, so a bottle on top of a totem visit
  // extends the one "Grip" countdown and never stacks.
  grip_potion: {
    durationMs: 2 * _CONSUMABLE_MINUTE_MS, buff: 'melee',
    verb: 'Drink', title: 'Drink the Potion of Grip?',
    get: 'Your hands close hard as iron around your weapon.',
    used: { title: 'You drink the Potion of Grip',
      body: (scene, spec) => `+${Combat.TRAINING_KINDS.melee.drill} melee and archery damage for ${shortDuration(spec.durationMs)}.` },
  },
  stoneskin_potion: {
    durationMs: 2 * _CONSUMABLE_MINUTE_MS, buff: 'stoneskin', armorBonus: 5,
    verb: 'Drink', title: 'Drink the Potion of Stoneskin?',
    get: 'Your skin hardens like stone, lending armour against incoming blows.',
    used: { title: 'You drink the Potion of Stoneskin',
      body: (scene, spec) => `+${spec.armorBonus} armour for ${shortDuration(spec.durationMs)}.` },
  },
  // Poison Flask: whoever it touches carries the `poison` row of
  // Conditions.DEFINITIONS for its minute — a struck creature through
  // PotionEffects.apply (Combat.poison), the drinker through
  // _applyCondition. The duration IS the row's; no number of its own.
  poison_flask: {
    get durationMs() { return Conditions.DEFINITIONS.poison.durationMs; },
    verb: 'Drink', method: 'drinkPoisonFlask', title: 'Drink the Poison Flask?',
    get: 'A purple chill creeps down your throat.',
  },
  // Foods with an extra effect use the Eat button, so they own mechanics but
  // no separate action row here.
  // The rainberry's soak is a WATERING CAN'S: every crop in reach is watered
  // as if by a can of `canTier` (Gold, T4 — owner, Sep 2026), or by the
  // player's own can when that is better (app.js waterCropsWithin). So the
  // jump roll and the shortened hold are a Gold can's, whoever eats it.
  salmon: { get durationMs() { return Energy.FISH_REGEN_MS; }, foodBuffs: ['melee', 'stoneskin'] },
  grilled_salmon: { get durationMs() { return CONSUMABLE_SPEC.salmon.durationMs; },
    get foodBuffs() { return CONSUMABLE_SPEC.salmon.foodBuffs; } },
  rainberry: { radiusM: 20, canTier: 4 },
  pairy: { durationMs: 5 * _CONSUMABLE_MINUTE_MS, buff: 'compass' },
  coffee: { durationMs: 3 * _CONSUMABLE_MINUTE_MS, speedTierBoost: 2, buff: 'coffee' },
  dawnfruit: { durationMs: 3 * _CONSUMABLE_MINUTE_MS, eatLabel: 'Vision', buff: 'dawnfruit' },
  miracle_lettuce: { durationMs: 10 * _CONSUMABLE_MINUTE_MS, luckBonus: 1, eatLabel: 'Luck', buff: 'lettuce' },

  egg: {
    verb: 'Hatch', method: 'hatchEgg', title: 'Hatch the egg?',
    get: 'A small pet stirs inside the shell.',
    label: scene => EggHatch.ready(scene.save) ? 'Hatch' : `Hatch · ${EggHatch.remaining(scene.save)} m left`,
    disabled: scene => !EggHatch.ready(scene.save),
    usable: scene => EggHatch.ready(scene.save),
  },
  shiny_egg: {
    verb: 'Hatch', method: 'hatchEgg', title: 'Hatch the shiny egg?',
    get: 'A green dragon baby stirs inside the shell.',
    label: scene => EggHatch.ready(scene.save, 'shiny_egg') ? 'Hatch' : `Hatch · ${EggHatch.remaining(scene.save, 'shiny_egg')} m left`,
    disabled: scene => !EggHatch.ready(scene.save, 'shiny_egg'),
    usable: scene => EggHatch.ready(scene.save, 'shiny_egg'),
  },
  book: { verb: 'Read', method: 'readBook', title: 'Read the book?', get: 'An elder has left a few words for you.' },
  tome_reach: { verb: 'Read', title: 'Read the Tome of Reach?',
    usable: scene => scene.tomeUsable('tome_reach'),
    tome: { of: 'reach_potion', mul: TOME_MUL, flash: '✨ The sight tome opens' },
    get: 'The far edge of the world leans closer with every page.' },
  tome_raven: { verb: 'Read', title: 'Read the Tome of the Raven?',
    usable: scene => scene.tomeUsable('tome_raven'),
    tome: { of: 'raven_scroll', mul: TOME_MUL, flash: '✨ A raven leaves the page' },
    get: 'A raven of smoke and starlight waits between the lines.' },
  tome_thunder: { verb: 'Read', title: 'Read the Tome of Thunder?',
    usable: scene => scene.tomeUsable('tome_thunder'),
    tome: { of: 'thunder_scroll', mul: TOME_MUL, flash: '⚡ The storm tome speaks' },
    get: 'Storm writings. The sky leans in to listen.' },
  tome_speed: { verb: 'Read', title: 'Read the Tome of Speed?',
    usable: scene => scene.tomeUsable('tome_speed'),
    tome: { of: 'speed_potion', mul: TOME_MUL, flash: '✨ The speed tome opens' },
    get: 'Every line quickens. The road unwinds faster beneath you.' },
  tome_shielding: { verb: 'Read', title: 'Read the Tome of Shielding?',
    usable: scene => scene.tomeUsable('tome_shielding'),
    tome: { of: 'shielding_potion', mul: TOME_MUL, flash: '✨ The shield tome opens' },
    get: 'The words settle around you like layered plates.' },
  tome_healing: { verb: 'Read', title: 'Read the Tome of Healing?',
    usable: scene => scene.tomeUsable('tome_healing'),
    tome: { of: 'healing_potion', mul: TOME_MUL, flash: '✨ The healing tome opens' },
    get: 'A warmth gathers where the page is worn softest.' },
  tome_blight: { verb: 'Read', title: 'Read the Tome of Blight?',
    usable: scene => scene.tomeUsable('tome_blight'),
    tome: { of: 'blight_potion', mul: TOME_MUL, flash: '✨ The blight tome opens' },
    get: 'The margin ink crawls. What it touches sickens.' },
  // An aura-only tome has its own timed buff; no corresponding potion.
  tome_frost_aura: { verb: 'Read', title: 'Read the Tome of Frost Aura?',
    usable: scene => scene.tomeUsable('tome_frost_aura'),
    buff: 'frostAura', durationMs: _CONSUMABLE_MINUTE_MS * TOME_MUL,
    aura: { texture: 'aura_frost' },
    tome: { flash: '❄ Cold gathers around you' },
    get: 'Cold spills from the pages, sparing the hands that hold them.' },
  tome_fire_wall: { lengthCells: 5,
    verb: 'Read', method: 'readTomeFirewall', title: 'Read the Wall of Fire Tome?',
    usable: scene => scene.tomeUsable('tome_fire_wall'),
    get: 'A wall of flame rises across the ground ahead.' },
  // THE SUGAR POTION (T2, two berries at a workshop): an ANIMAL it reaches stays
  // put for durationMs — the `calm` status (Combat.calm): it does not bolt
  // from you, flee a blow or run from the net. Offered (tap the animal),
  // thrown, or set out (every animal within radiusM, drawn toward you).
  sugar_potion: {
    radiusM: 30, durationMs: 2 * 60 * 1000,
    verb: 'Use', method: 'useSugar', title: 'Set out the Sugar Potion?',
    get: 'Sweetness draws curious noses through the grass.',
  },
  // THE POTION OF TAMING (T7): every creature's favourite (UNIVERSAL_FAVOURITE
  // — offered, it starts the catch), and thrown it charms a foe for a minute.
  // No use of its own: it is given or thrown.
  taming_potion: {
    get durationMs() { return Combat.FLOWER_STATUS_MS; },
    get: 'A creature’s whole heart turns toward you.',
  },
  reach_potion: {
    durationMs: _CONSUMABLE_MINUTE_MS, buff: 'reach',
    verb: 'Drink', title: 'Drink the Potion of Reach?',
    get: 'The far edges of the world draw close enough to touch.',
    used: { title: '✨ You drink the Potion of Reach',
      body: 'A shiver runs through your fingers. Even the far edge of the world feels close enough to touch.' },
  },
  antidote: {
    verb: 'Drink', method: 'drinkAntidote', title: 'Drink the Antidote?',
    get: 'The bitter draught clears every affliction.',
    usable: scene => Conditions.hasDebuffs(scene.save),
  },
  elixir: {
    verb: 'Drink', method: 'drinkElixir', title: 'Drink the Elixir?',
    get: 'Warmth fills your body, washing every affliction away.',
    usable: scene => scene.save.energy > 0
      && (scene.save.energy < scene.getMaxEnergy() || Conditions.hasDebuffs(scene.save)),
  },
  healing_potion: {
    energy: 65,
    verb: 'Drink', method: 'drinkHealingPotion', title: 'Drink the Potion of Healing?',
    get: 'A little strength returns to your limbs.',
  },
  speed_potion: {
    durationMs: _CONSUMABLE_MINUTE_MS, movementTier: 9, buff: 'speed',
    verb: 'Drink', title: 'Drink the Potion of Speed?',
    get: 'Warmth rushes into your legs. For a little while, your steps are light and swift.',
    used: { title: '✨ You drink the Potion of Speed',
      body: 'Warmth races down to your toes. The road slips beneath your feet.' },
  },
  protection_potion: {
    durationMs: _CONSUMABLE_MINUTE_MS, damageMul: 0.75, buff: 'protection',
    verb: 'Drink', title: 'Drink the Potion of Protection?',
    get: 'A pale ward softens the blows that reach you.',
    used: { title: 'You drink the Potion of Protection', body: (scene, spec) => spec.get },
  },
  immortal_potion: {
    durationMs: _CONSUMABLE_MINUTE_MS, buff: 'immortal',
    verb: 'Drink', title: 'Drink the Potion of Immortal?',
    get: 'For a brief while, no wound can reach you.',
    used: { title: 'You drink the Potion of Immortal',
      body: (scene, spec) => `Immune to all damage for ${shortDuration(spec.durationMs)}.` },
  },
  time_potion: {
    verb: 'Drink', method: 'drinkTimePotion', title: 'Drink the Potion of Time?',
    get: 'Every spell falls away. Your rested belongings are ready once more.',
  },
  fire_resistance_potion: {
    durationMs: 3 * _CONSUMABLE_MINUTE_MS, buff: 'fireResistance',
    verb: 'Drink', title: 'Drink the Potion of Fire Resistance?',
    get: 'Flames curl harmlessly around your skin.',
    used: { title: 'You drink the Potion of Fire Resistance',
      body: (scene, spec) => `Immune to fire for ${shortDuration(spec.durationMs)}.` },
  },
  flight_potion: {
    durationMs: _CONSUMABLE_MINUTE_MS, liftPx: 8, buff: 'flight',
    verb: 'Drink', title: 'Drink the Potion of Flight?',
    get: 'Float above harmful floors, holes and fire. Gases still reach you.',
    used: { title: 'You drink the Potion of Flight',
      body: (scene, spec) => `${spec.get} Lasts ${shortDuration(spec.durationMs)}.` },
  },
  shrinking_potion: {
    durationMs: 3 * _CONSUMABLE_MINUTE_MS, scaleMul: 0.5, maxHpMul: 0.5, meleeDamageMul: 0.5, visionCells: 1, buff: 'shrinking',
    verb: 'Drink', title: 'Drink the Potion of Shrinking?',
    get: 'You dwindle beneath the grass, small and easily overlooked.',
    used: { title: 'You drink the Potion of Shrinking',
      body: (scene, spec) => `Half size, maximum HP and melee damage; +${spec.visionCells} stealth for ${shortDuration(spec.durationMs)}.` },
  },
  giant_potion: {
    durationMs: 3 * _CONSUMABLE_MINUTE_MS, damageBonus: 5, maxHpBonus: 100, scaleMul: 1.5, buff: 'giant',
    verb: 'Drink', title: 'Drink the Potion of Giant?',
    get: 'Your body rises tall, and strength swells through your limbs.',
    used: { title: 'You drink the Potion of Giant',
      body: (scene, spec) => `+${spec.maxHpBonus} maximum HP and +${spec.damageBonus} melee damage for ${shortDuration(spec.durationMs)}.` },
  },
  shielding_potion: {
    durationMs: _CONSUMABLE_MINUTE_MS, damageMul: 0.5, buff: 'shield',
    verb: 'Drink', title: 'Drink the Potion of Shielding?',
    get: 'A shimmering veil softens the blows of beasts.',
    used: { title: '✨ You drink the Potion of Shielding',
      body: 'A cool shimmer settles over your skin, taking the sting from claw and fang.' },
  },
  bones_scroll: {
    durationMs: _CONSUMABLE_MINUTE_MS, summonKind: 'summoned_skeleton', buff: 'skeleton',
    verb: 'Read', title: 'Read the Scroll of Bones?',
    get: 'A bone-white guardian rises to fight beside you.',
    used: { title: 'You read the Scroll of Bones', body: (scene, spec) => spec.get },
  },
  wraith_scroll: {
    durationMs: _CONSUMABLE_MINUTE_MS, summonKind: 'summoned_wraith', buff: 'wraith',
    verb: 'Read', title: 'Read the Scroll of the Wraith?',
    get: 'A cold shade slips from the ink to hunt your foes.',
    used: { title: 'You read the Scroll of the Wraith', body: (scene, spec) => spec.get },
  },
  // THE SERPENT IDOLS raise a boss (scene_boss.js, BossEncounters kind
  // 'serpent') of the idol's tier. Raising one does not spend it: a fight
  // that resets leaves the idol in the bag; only the serpent's death consumes
  // it. `method` is handed the idol's id (scene_consumables.js _useConsumable).
  ...Object.fromEntries(SERPENT_IDOLS.map(i => [i.id, {
    method: '_useSerpentIdol',
    verb: 'Raise', title: `Raise the ${i.name}?`,
    get: `The ${i.name.replace(/ Idol$/, '')} coils out of the earth. Cut it down coil by coil before it slips away.`,
  }])),
  raven_scroll: {
    durationMs: _CONSUMABLE_MINUTE_MS, buff: 'raven',
    verb: 'Read', title: 'Read the Scroll of the Raven?',
    get: 'A raven of pale smoke takes wing against your foes.',
    used: { title: 'You read the Scroll of the Raven',
      body: 'A raven of smoke and starlight shakes itself out of the parchment. It settles beside you, watching the beasts with hungry eyes.' },
  },
  thunder_scroll: {
    damage: 25,
    verb: 'Read', title: 'Read the Scroll of Thunder?',
    get: 'Thunder breaks over the foes before you.',
  },
  // THE SCROLL OF MOONBEAM (T6): for `durationMs` an instant beam runs
  // `rangeCells` out along the reader's facing (scene_consumables.js
  // _tickMoonbeam — Combat.beamHits): every foe within `widthCells` of it
  // takes `dps` a second, armour or no, however many stand in the line. The
  // timer is the `moonbeam` Buffs row; a second reading extends it.
  moonbeam_scroll: {
    durationMs: 8000, dps: 10, rangeCells: 6, widthCells: 0.8,
    verb: 'Cast', method: 'useMoonbeamScroll', title: 'Cast the Scroll of Moonbeam?',
    get: 'For eight seconds a beam of moonlight runs from your hand the way you face, burning through every foe in its line.',
  },
  blight_potion: {
    durationMs: _CONSUMABLE_MINUTE_MS, radiusCells: 1.5, damagePerSecond: 2, buff: 'blight',
    verb: 'Drink', title: 'Drink the Potion of Blight?',
    get: 'A sickly haze clings to you, withering foes that stray too close.',
    used: { title: '✨ You drink the Potion of Blight',
      body: 'A crimson haze seeps from your skin. Nearby beasts shudder in its wake.' },
  },
  revival_potion: {
    energyFrac: 0.30,
    verb: 'Drink', method: 'drinkRevivePotion', title: 'Drink the Potion of Revival?',
    get: 'A faint pulse calls you back to your feet.',
    usable: scene => Combat.playerDowned(scene.save.energy),
  },
  resurrection_potion: {
    energyFrac: 0.60,
    verb: 'Drink', method: 'drinkRevivePotion', title: 'Drink the Potion of Resurrection?',
    get: 'A deep warmth calls you back to your feet.',
    usable: scene => Combat.playerDowned(scene.save.energy),
  },
  dragon_powder: {
    durationMs: _CONSUMABLE_MINUTE_MS, movementTier: 8, damageMul: 2, buff: 'dragon',
    verb: 'Use', title: 'Use the Dragon Powder?',
    get: 'The powder lets you soar in dragon form, for a short time.',
    used: { art: 'event_dragon_powder', title: '🐉 You toss the Dragon Powder',
      body: 'Scales ripple across your skin. Heat swells in your chest, and the ground shakes beneath your claws.' },
  },
  growth_powder: {
    get radiusM() { return CONSUMABLE_SPEC.rainberry.radiusM; },
    verb: 'Use', method: 'useGrowthPowder', title: 'Use the Growth Powder?',
    get: 'Everything growing around you finishes its season of waiting at once.',
  },
  shadow_powder: {
    durationMs: 3 * _CONSUMABLE_MINUTE_MS, buff: 'shadow',
    verb: 'Use', title: 'Use the Shadow Powder?',
    get: 'The shadows gather around you, hiding you from hungry eyes — and muffling your own strikes.',
    used: { title: '🌑 You cast the Shadow Powder', body: 'The dark folds around you. Hungry eyes pass you by.' },
  },
  frost_powder: {
    durationMs: 30 * 1000,
    verb: 'Use', title: 'Use the Frost Powder?',
    get: 'Frost closes around the foes within your reach.',
  },
  torch: {
    durationMs: 3 * _CONSUMABLE_MINUTE_MS, radiusMul: 2, buff: 'torch',
    // Lighting one — first or another — brings every running item cooldown
    // closer by the larger of these: cooldownCutMs, or cooldownCutFrac of
    // what that timer has left (PlayerTime.shortenItemCooldowns).
    cooldownCutMs: 5000, cooldownCutFrac: 0.05,
    verb: 'Light', title: 'Light the Torch?', art: 'torch_light',
    get: scene => scene.isTorchActive()
      ? 'Fresh flame feeds the light already around you.'
      : 'Firelight opens the dark around you.',
    used: { title: scene => (scene.isTorchActive() ? '🔥 You light another Torch' : '🔥 You light the Torch'),
      body: 'The flame takes with a soft roar. Shadows retreat beyond the reach of your footsteps. Your resting belongings stir sooner.' },
  },
  evertorch: {
    durationMs: 120 * _CONSUMABLE_MINUTE_MS, radiusMul: 2, buff: 'evertorch',
    verb: 'Light', title: 'Light the Lantern?',
    get: 'Light the wick and carry its glow into the dark.',
    used: { title: 'You light the Lantern',
      body: 'A steady blue flame takes hold behind the glass. You lift the handle and carry its light into the dark.' },
  },
  // Starflower — the rare glowing bloom, held up like a torch: the Torch's
  // own minutes and reach (DERIVED off its row, never retyped), but a softer,
  // colder light — the `starlight` row of Lighting.KINDS, in memory like the
  // torch (Buffs.starlight). No flame: it ignites nothing (app.js melee).
  starflower: {
    get durationMs() { return CONSUMABLE_SPEC.torch.durationMs; },
    get radiusMul() { return CONSUMABLE_SPEC.torch.radiusMul; },
    buff: 'starlight',
    verb: 'Hold', title: 'Hold up the Starflower?',
    get: scene => scene.isStarlightActive?.()
      ? 'Fresh petals feed the pale light already around you.'
      : 'A cold, gentle glow opens the dark around you.',
    used: { title: scene => (scene.isStarlightActive?.() ? '✨ You hold up another Starflower' : '✨ You hold up the Starflower'),
      body: 'Starlight spills from its petals, pale and cool. The dark draws back a little, without a sound.' },
  },
  sapphire: {
    returnMs: 60 * 1000,
    verb: 'Portal', method: 'useSapphirePortal', title: 'Open a portal down?',
    get: 'A blue doorway opens below. Tap Return within one minute to come back.',
  },
  portal_stone: {
    immediate: true, verb: 'Portal', method: 'usePortalStone', title: 'Place the arena portal',
    get: 'A quiet place far from roads gives this stone room to open.',
  },
  rope: {
    verb: 'Climb', method: 'useRopeDown', acceptLabel: 'Down', title: 'Use the rope — which way?',
    get: scene => scene.depth > 0
      ? 'The rope offers a way toward daylight or deeper dark.'
      : 'The rope offers a way into the dark below.',
    secondary: { label: 'Up', method: 'useRopeUp', disabled: scene => !(scene.depth > 0) },
  },
};
// How long a golden berry (CONSUMABLE_SPEC `charmsFoe`) holds `kind`: its
// minute less the kind's roster tier squared, in seconds — a runt's 59 s, a
// T3 goblin's 51, a T7 lord's 11; an animal (no tier) the whole minute.
// Never below zero: a kind too high is simply not charmed.
function charmFeedMs(kind, spec = CONSUMABLE_SPEC.goldenberry.charmsFoe) {
  const tier = (typeof EnemyRoster !== 'undefined' && EnemyRoster.get(kind)?.tier) || 0;
  return Math.max(0, spec.minuteMs - tier * tier * spec.tierSquaredMs);
}

// The throwables' button (see the rows): one install, read at click time.
for (const [id, row] of Object.entries(CONSUMABLE_SPEC)) {
  if (!row.throwable) continue;
  row.usable = scene => scene.canThrowItem(id);
  row.disabled = scene => !scene.canThrowItem(id);
  row.label = scene => scene.throwActionLabel();
}
// Every tome rests TOME_COOLDOWN_MS after a reading (owner, Oct 2026) unless
// its row names its own `cooldownMs`; how many may rest at once is
// Gear.spellSlots (the amulet).
const TOME_COOLDOWN_MS = 60 * 60 * 1000;
for (const [id, row] of Object.entries(CONSUMABLE_SPEC)) {
  if (id.startsWith('tome_')) row.cooldownMs ??= TOME_COOLDOWN_MS;
}
// The tomes' button (a `cooldownMs` row read with the Read verb): a tap reads
// it outright, no confirm (owner, Oct 2026); while its rest or full spell
// slots hold (scene._tomeWait) the button greys and counts the wait down in place.
for (const [id, row] of Object.entries(CONSUMABLE_SPEC)) {
  if (!(row.cooldownMs > 0 && row.verb === 'Read')) continue;
  row.immediate = true;
  row.disabled = scene => !!scene._tomeWait?.(id);
  row.label = scene => { const w = scene._tomeWait?.(id); return w ? `Read · ${shortDuration(w.ms)}` : 'Read'; };
}

// The scroll wands' Cast button: a tap casts outright, no confirm, like a
// tome's Read; while the wand rests the button greys and counts it down.
for (const [id, w] of Object.entries(WAND_SPEC)) {
  if (!w.of) continue;
  CONSUMABLE_SPEC[id] = { wand: w.of, verb: 'Cast', title: `Cast the ${w.name}?`, immediate: true,
    get: w.blurb,
    usable: scene => scene.wandUsable(id),
    disabled: scene => !scene.wandUsable(id),
    label: scene => {
      const wait = wandReadyIn(scene.save, id);
      return wait > 0 ? `Cast · ${shortDuration(wait)}` : `Cast · ${wandChargesLeft(scene.save, id)}`;
    } };
}

// Compatibility names keep existing consumers concise while the table remains
// the only numeric owner.
const HEALING_POTION_ENERGY = CONSUMABLE_SPEC.healing_potion.energy;
const THUNDER_DMG = CONSUMABLE_SPEC.thunder_scroll.damage;
const SPIRIT_RAVEN_MS = CONSUMABLE_SPEC.raven_scroll.durationMs;
// Owned horses mount through their pet panel; movement reads these modifiers.
const HORSE_RIDE = Object.freeze({ speedMul: 2, energyMul: 2 });
// Is the player mounted? The flag only counts while a horse (plain or shiny)
// remains owned and awake; release or knockout ends the ride.
function isRiding(save) {
  const horse = typeof Pets !== 'undefined' && Pets.ownedKind(save, 'horse');
  return !!save?.riding && !!horse && !Pets.isDown(horse);
}
const PRICES = {
  white_flower: 1, yellow_flower: 1, golden_flower: 10, young_fern: 1, golden_bowl: 75, bone: 1,
  pet_collar: 35, pet_guard_collar: 60, pet_fang_charm: 60, pet_rest_charm: 50,
  field_scope: 80, compass: 0, orb: 180, goblet: 180, lucky_key: 100,
  wood_shield: 40, metal_shield: 160, gold_shield: 500,
  // ── Seeds ────────────────────────────────────────────────
  // A seed's price is also its roll-budget divisor (chest_themes.js
  // quantity): ~TIER_VALUE[baseTier] / 5, so a same-tier roll with no
  // brackets (BUDGET_SHARE.seed of the budget) holds about four.
  toxic_seed: 5, rainberry_seed: 63, pairy_seed: 63, nut_seed: 5, potato_seed: 1,
  berry_seed: 5, cress_seed: 1, onion_seed: 5, starfruit_seed: 15,
  gemfruit_seed: 15, rubble_seed: 8, coffee_seed: 12,
  sunflower_seed: 30, fireflower_seed: 40, iceflower_seed: 50, dawnfruit_seed: 480,
  miracle_lettuce_seed: 216,
  // ── Produce (sell value) ─────────────────────────────────
  wood: 2,
  rubble: 1,    // wild debris in every residential tile — the floor
  nut: 4,
  potato: 5,
  cress: 5,        // T1 kitchen-garden green
  onion: 6,        // T1 kitchen-garden bulb
  rainberry: 18,
  berry: 7,        // T2 sweet
  pairy: 24,
  // A shop-bought crop pays its grower: at an average shop (2.1× seed list)
  // the trailer's 2-produce harvest clears the seed cost by 25% of the
  // payout (Oct 2026). Starfruit and gemfruit were the T3 crops under it.
  starfruit: 29,   // the rescued neighbour’s crop, between Pairy and Gemfruit
  gemfruit: 30,    // T2 + occasional rubble bonus
  coffee: 40,      // T2, no wild source
  sunflower: 150,  // T4 magical flower — commonest of the trio
  fireflower: 300, // T5 magical flower
  iceflower: 500,  // T6 — rarest flower, gates the Frost bar
  miracle_lettuce: 400,
  dawnfruit: 600,
  // ── Animals ──────────────────────────────────────────────
  chicken: 4,      // 150–250/tile
  crab: 6,         // shore only — a handful per beach (SHORE_FAUNA)
  cow: 40,         // premium over chicken/crab without a late-game sale payout
  pig: 18,
  sheep: 18,
  horse: 200,      // five a tile, and a mount while kept
  cat: 35,         // companion animal (wants milk/fish) — modest sale, never eaten
  dog: 35,         // companion animal (wants meat) — modest sale, never eaten
  // ── Wild-only ────────────────────────────────────────────
  longgrass: 1,
  petnip: 4,
  nettle: 8,
  flowers: 2,
  // Rare wild flora — sell value climbs with rarity; the glowing starflower
  // is a premium forage find (between gemfruit and the magical sunflower).
  forgetmenot: 14,
  marigold:    45,
  wildrose:    35,
  starflower: 130,
  shell: 6,        // beach pickup — small collectible
  old_boot: 2,         // fishing junk — old boot, the joke is finding it

  // ── Animal produce ───────────────────────────────────────
  egg:  4,
  shiny_egg: 40,
  baby_green_dragon: 360,
  green_dragon: 120,
  milk: 28,
  wool: 18,
  // ── Consumables ──────────────────────────────────────────
  // Bought from shops occasionally; small sell value if you hoard them.
  syrup: 7,
  sugar_potion: 8,     // T2 — two berries at a workshop
  taming_potion: 400,  // T7 — every creature's favourite, and a thrown charm
  book:  20,
  tome_reach: 90,   // T3 — reusable sight on the shared tome cooldown
  tome_raven: 170,  // T4 — reusable raven on the shared tome cooldown
  tome_thunder: 300,  // T5 — a T4 thunderclap (the unique-relic curve re-prices all tomes)
  tome_speed: 100, tome_shielding: 80, tome_healing: 70, tome_blight: 170,
  tome_fire_wall: 170, // T4 — unique-relic pricing applies
  blank_scroll: 50,
  fireball_scroll: 120,
  explosive_flask: 100,
  fear_scroll: 100,
  wind_scroll: 15,     // T1 — the first scroll a walk can hand over, priced with the T1 tonics
  treasure_map: 200,
  magic_hammer: 220,   // T4 — a standing discount at one building, forever
  sleep_powder: 100,
  psychosis_powder: 15, // T1 — ten seconds of foes running every which way
  hardworking_potion: 15, // T1 — the Harvest Shrine's quick hands for five minutes
  stoneskin_potion: 35, // T2 — five armour for two minutes
  grip_potion: 15, // T1 — the Rust totem's +5 damage for two minutes
  poison_flask: 45, // T2 — a minute of the purple slime's poison on whatever it touches
  reach_potion:  45,   // T4 — full-screen reach for 1 min is a strong utility pop
  antidote:     12,
  elixir:       360,
  healing_potion:  35,   // T2 — instant 65-energy restore
  speed_potion:  55,   // T2 — tier-9 boot stick-walking for 1 min
  fire_resistance_potion: 100, // T4 — three minutes of full fire immunity
  flight_potion: 100, // T4 — one minute above floor hazards
  shrinking_potion: 100, // T4 — small, fragile and harder to notice
  giant_potion: 100, // T4 — three minutes of greater size, health capacity and melee strength
  protection_potion: 40, // T2 — one quarter less monster damage for 1 min
  time_potion: 800, // T7 — clears effects and readies item cooldowns
  immortal_potion: 800, // T7 — full damage immunity for 1 min
  shielding_potion: 250,  // T5 — half monster damage for 1 min
  blight_potion: 90,   // T3 — 1 min of a 1.5-cell aura at app.js's BLIGHT_DPS
  raven_scroll: 55, // T2 — one minute of a slime-strength ally
  // The serpent idols: a boss and its chest at the idol's tier; never sold (findOnly).
  ...Object.fromEntries(SERPENT_IDOLS.map(i => [i.id, SERPENT_IDOL_PRICES[i.bossTier]])),
  bones_scroll: 90, // T3 — one minute of a skeleton-strength ally
  wraith_scroll: 160, // T4 — one minute of a ghost-strength ally
  revival_potion: 40,   // T3 — get up where you fell with 30% of the bar
  resurrection_potion: 250,   // T5 — get up where you fell with 60% of the bar
  thunder_scroll: 160,   // T4 — THUNDER_DMG to every foe on screen, survivors flee
  moonbeam_scroll: 320,  // T6 — 8 s of a piercing 10/s beam: up to 80 to each foe in its line
  dragon_powder: 120,  // T4 — 1 min of dragon: tier-8 boot walking + 2× damage
  growth_powder: 60,   // T1 — everything growing within 20 m completes its current stage
  shadow_powder: 110,  // T2 — 3 min of monsters ignoring you entirely (priced for the
                       //      effect, not the tier: the T2 butterfly is 100 too)
  frost_powder:  100,  // T3 — every enemy in reach chilled (slowed) for 30 s
  // Initial entries are replaced by fixed-tier equipment values after gearPrice is defined.
  stealth_ring: 0, perception_ring: 0, coin_ring: 0, invisibility_ring: 0, ember_ring: 0, vampire_ring: 0, xray_ring: 0, meteor_ring: 0, comet_ring: 0, engineer_ring: 0, regeneration_amulet: 0, vigor_amulet: 0,
  rope:          15,   // T2 — one climb up or down a level, in place (cheaper than a sapphire's brief round trip); crafted from 5 long grass, so not a money pump
  trap_disarm_kit:      20,   // T2 — permanently removes a trap; situational, not a staple
  magic_trap:    40,   // T3 — one tier-3 shot and a staff beat's hold on one foe
  throwing_spear:         5,   // T1 supply (BASE_TIER) — one thrown shot, spent on use; priced as a staple like the torch (owner, Oct 2026: 40 was far too dear for one throw)
  evertorch:    200,   // T6 — forty times a Torch’s duration, at the same price per minute.
  torch:          5,   // T1 — 3 min of the player's own light reaching twice as far (useTorch); cheap: found on cave floors, sold at the first supply shop, never crafted
  javelin:      60,   // T4 — a stronger single-use throw; no starter crafting recipe
  renovation_permit: 180,   // T4 — one rank on one building, forever; a hammer's neighbour
  barricade: 12,   // T2 — three wood and one copper at a workshop; deploys the existing wooden obstacle
  scarecrow: 20,   // crow/deer ward — crafted at a workshop (HOME_RECIPES) or sold by a Supply Shop
  acorn: 5,

  // ── Rock-break minerals ──────────────────────────────────
  flint_shard:      3,
  quartz:     5,
  topaz:     10,
  amethyst:  20,
  sapphire:  30,
  ruby:      80,
  emerald:  200,
  diamond:  600,   // T7 — above the platinum bar (500), below the crimson (1200)
  // ── Metal bars (blacksmith forge ingredients) ───────────
  // Roughly 2.5× ramp per tier, matching MATERIAL_TIERS.costMul.
  copper_bar:    30,
  iron_bar:      80,
  gold_bar:     200,
  platinum_bar: 500,
  crimson_bar: 1200,
  frost_bar:   3000,
  // ── Forest fauna drops ───────────────────────────────────
  meat: 30,
  rabbit_pelt: 15,
  crow_feather: 10,
  butterfly: 100,  // premium catch — Bug Net required, so it's worth a lot
  // ── Wild mushroom ────────────────────────────────────────
  mushroom: 5,
  poisonberry: 6,
  goldenberry: 60,
  // ── Fish ─────────────────────────────────────────────────
  minnow: 3,    bass: 18,   trout: 60,   salmon: 150, goldenfish: 450,
  blind_cavefish: 35, sewer_eel: 140,
  // ── Orchard fruit ────────────────────────────────────────
  apple: 8, cherry: 12, worldpeach: 250, banana: 14, orange: 10, mango: 18, coconut: 16, apricot: 10,
};
PRICES.grilled_meat = Math.round(PRICES.meat * GRILL_ENERGY_MUL);
for (const [raw, c] of Object.entries(COOKED_FOODS)) {
  PRICES[c.id] = Math.round(PRICES[raw] * GRILL_ENERGY_MUL);
}
// Canonical "sell value" of an item. Used for the shiny-find money bonus
// (10× this) and as a value fall-through. Items with no explicit PRICES entry
// (e.g. live animals) fall back to a tier-scaled ladder so the bonus still
// scales with how prized the thing is rather than flattening to $1.
const TIER_VALUE = [0, 6, 24, 75, 210, 480, 1080, 2400];   // tripled Oct 2026; the cash lane pays this too
for (const id of Object.keys(FURNITURE)) PRICES[id] = Math.round(TIER_VALUE[ITEM_BY_ID[id].baseTier] * 1.5);
function itemValue(id) {
  if (PRICES[id] != null) return PRICES[id];
  const t = ITEM_BY_ID[id]?.baseTier || 1;
  return TIER_VALUE[t] || TIER_VALUE[TIER_VALUE.length - 1];
}
// Every catalogue item's value by id (the trader's ask map —
// ShopsMath.traderAsk reads prices[id] and walks the keys as its wishlist).
// Built once, on first ask: PRICES is finished long before a shop opens.
let _itemValues = null;
function itemValues() {
  return _itemValues || (_itemValues = Object.fromEntries(ITEMS.map((it) => [it.id, itemValue(it.id)])));
}
// Shiny animals sell at 10× their plain counterpart's value — a real prize in
// the bag, on top of the catch-time money + memory.
for (const k of ['chicken', 'cow', 'pig', 'sheep', 'cat', 'dog', 'rabbit', 'butterfly', 'crab', 'horse', 'sea_turtle']) {
  PRICES[`shiny_${k}`] = itemValue(k) * 10;
}
// A baby sells for three of its kind: a promise of a shiny, not yet one.
for (const k of BABY_KINDS) PRICES[babyItemId(k)] = itemValue(k) * 3;
// Seeds houses/traders rotate through for sale. Magical flower seeds (T4+:
// sunflower / fireflower / iceflower) are deliberately EXCLUDED — they're the
// gateway to the most valuable crops and the T5+ smelting ladder, so they must
// be FOUND (flora chests, rare trader/fort rolls via the rarity picker), not
// bought on tap at any house.
const BUY_LIST = Object.keys(CROP_ROW)
  .filter(c => (BASE_TIER[c] || 1) <= 3)
  .map(c => `${c}_seed`).concat('toxic_seed');
const STARTING_MONEY = 0;

// === Energy / food ===
// Player starts at STARTING_ENERGY; the only thing that ever raises the cap is
// the FIRST-TASTE bonus (each distinct edible ever eaten adds its tier —
// Energy.tasteBonus / maxEnergy).
// FOOD_ENERGY[id] is the restoration total; fish deliver it over three minutes
// through Energy's regeneration buff. Other food restores it at once. Actions like rock-break,
// till, and harvest deduct energy via ENERGY_COST and refuse when the current
// pool is too low. ARMOR does not touch the cap: it SOAKS the damage an attack
// takes off the bar (armorReduction below, spent by Combat.mitigate).
// Flower charm — gifting a Flowers stack item to a cash shop (shop, fort
// storefront, unclaimed castle) halves its prices at that building for this
// long (the flower-gift branch in app.js shopInteract + shopCharmMul). Lives
// here so the Flowers ✦ line below quotes the live number.
const SHOP_CHARM_MS = 5 * 60 * 1000;
// ITEMS THAT REVIVE: the fraction of the bar each one stands you back up
// with (through Energy.reviveLevel, so it rounds like Home's quarter). The
// Crow Feather is EATEN, and only through the hard-mode lockout (eatSelected);
// the revival potions are DRUNK, only while down (Combat.playerDowned — zero
// energy, either mode), because above zero they would just be Healing potions.
// One table, read by the eat / drink, the ✦ lines below, the Eat button and
// the Drink dialog.
const REVIVE_ITEM_FRAC = {
  revival_potion: CONSUMABLE_SPEC.revival_potion.energyFrac,
  resurrection_potion: CONSUMABLE_SPEC.resurrection_potion.energyFrac,
};
// The Crow Feather stands you up with a flat 1 energy — enough to crawl, not
// to fight: its pocket resurrection only buys the walk home.
const FEATHER_REVIVE_ENERGY = 1;

// Book guides tell a small story about an item, with one useful hint.
// Exact effects belong to gameplay owners and the dedicated stat readouts.
// Trap kits retain this chance after a successful disarm.
const TRAP_KIT_KEEP_CHANCE = 0.8;

const ITEM_GUIDE_TIPS = {
  workshop: 'I restored a ruined building as a Workshop. Tools, supplies and remembered scrolls take shape here.',
  bed_quilted: 'Seven lengths of timber became a cot at the workshop. I slept the afternoon through at home and woke whole, the seedlings a little taller. No bed would have me again before evening.',
  growth_powder: 'At the workshop I ground nettles with long grass into a green powder. The seedlings stirred before I had finished sprinkling it.',
  psychosis_powder: 'At the workshop I crushed Lyepetal with Bitterleaf. The dust made the room tilt. I opened every window.',
  sleep_powder: 'I ground Radiflor with Purelace into a fine dust. One breath of it and I woke at the bench at dusk.',
  barricade: 'I lashed the spare timber into a barricade at the workshop, then carried it down to the cave. The narrow passage needed less wood than I feared.',
  crow_feather: 'My legs failed on the long road. I pressed the black feather to my lips. Just enough strength to rise. Sometimes that is all a mercy needs to be.',
  scarecrow: 'The deer have kept to the tree line since I dressed the scarecrow in your father’s coat. Even empty, it can still look cross.',
  trap_disarm_kit: 'I laid snares here when the orders came. Today I returned with my tools. No one thanked me. The iron jaws are slack. That will have to be enough.',
  torch: 'Light a torch before descending. By its flame the dark drew back, and the goblin I struck with it caught fire.',
  throwing_spear: 'At the workshop I lash a sharp stone to a straight branch and call it a spear. It flies once. I carry a second.',
  sugar_potion: 'I simmered the berries into a potion and left a little by the gate. The hens followed its scent home.',
  rope: 'Grass rope, coiled and ready. Its fibres bore my weight on the return toward daylight. I checked them again before the next descent.',
  flowers: 'Brought the shopkeeper flowers. A softer voice, a kinder price. I had meant only to give her something lovely.',
  slime: 'The slime shares my doorstep now. When I grind the blue stone, it waits beside me. Brann would disapprove. I have decided not to ask him.',
  bones_scroll: 'I drew a skull on the blank parchment. Something tapped against the table from underneath.',
  wraith_scroll: 'The ink paled as I finished the shade. My breath misted above the parchment.',
  raven_scroll: 'I traced a raven onto the parchment. Its ink-dark wings stirred before the page was dry.',
  thunder_scroll: 'I copied the thunder words onto a blank scroll. Outside, the sky answered.',
  moonbeam_scroll: 'I copied the moon onto a blank scroll by candlelight. When I blew the candle out, the page kept shining.',
  fireball_scroll: 'At the workshop I copied the fire spell from memory onto blank parchment. The ink warmed. I moved the bedding away.',
  fear_scroll: 'I copied the words that had scattered my pursuers onto a blank scroll. Even here at the workshop, the parchment trembled.',
  wind_scroll: 'At the workshop I copied the gust onto a blank scroll from memory. The house door banged open on its own.',
  treasure_map: 'At the workshop I traced the remembered map onto a blank scroll. Its hidden paths returned. I had hoped one might lead home.',
};

// The ordered Book pages live in play_tips.js; their positions are saved bookmarks.

// === Item story hints =======================================
// Shown beneath the selected inventory stack. Hint at one use through
// physical detail or sensation; keep effect lists and exact numbers out.

const EGG_HATCH_METERS = 500;
const EGG_HATCH_SPEC = Object.freeze({
  egg: { progress: 'eggHatchM', session: 'eggHatchSession', shiny: true },
  shiny_egg: { progress: 'shinyEggHatchM', session: 'shinyEggHatchSession', babies: ['baby_green_dragon'], shiny: false },
});

const ITEM_EFFECTS = {
  bed_quilted: "A soft quilt and a wooden cot promise a quiet night. Sleep in it inside your Home to wake with your strength restored, four hours on. No bed or inn will take you again until four more have passed.",
  washtub: "A round wooden washing tub offers a quiet place to freshen up.",
  mirror_brass: "A brass-framed looking glass waits on its own little stand.",
  table_oak: "A compact oak table makes a useful corner feel like home.",
  dresser_oak: "Four wooden drawers keep small comforts close at hand.",
  planter_clay: "An open bed of soil rests in a broad clay planter.",
  rug_burgundy: "A rich burgundy rug brings warmth beneath your feet.",
  bookshelf_frontier: "A sturdy frontier shelf holds the promise of many stories.",
  lamp_floor: "A cream-shaded floor lamp lends a welcoming glow to a quiet room.",
  clock_grandfather: "A stately grandfather clock gives the room a dignified air.",
  statue_pedestal: "A patient owl on a stone pedestal watches over the room.",
  planter_copper: "Riveted copper surrounds a broad bed of waiting soil.",
  candelabra_floor: "A floor-standing candelabra dresses a favourite corner.",
  globe_brass: "A brass-mounted globe invites thoughts of distant roads.",
  telescope_brass: "A fine brass telescope points toward wonders beyond the roof.",
  pet_collar: 'A broad, soft collar for a companion with a long road ahead.',
  pet_guard_collar: 'Small plates catch the blows meant for your companion.',
  pet_fang_charm: 'A carved fang lends courage to a small bite.',
  pet_rest_charm: 'A quiet warmth helps a tired companion recover.',
  field_scope: 'Distant branches sharpen into view through its worn brass tube.',
  compass: 'A red needle turns toward treasure still hidden beneath the ground.',
  ...Object.fromEntries(Object.entries(WAND_SPEC).map(([id, w]) => [id, w.blurb])),
  orb: CONSUMABLE_SPEC.orb.get,
  goblet: 'A little warmth gathers in its bowl after every sip.',
  lucky_key: 'Fortune seems to turn with this little golden key.',
  wood_shield: 'Old arrowheads sleep in its sturdy wooden face.',
  metal_shield: 'Arrows glance away from its hammered metal face.',
  gold_shield: 'A golden face stands firm beneath a rain of arrows.',
  smiths_guild_badge: 'Smiths nod at the little hammer and go easier on your ore.',
  marketeers_guild_badge: 'Shopkeepers see the coin on it and knock a little off.',
  traders_guild_badge: 'Traders spot the crossed arrows and ask a little less.',
  shiny_egg: 'A warm gleam hides a tiny green dragon.',
  baby_green_dragon: 'Small green wings unfold from a shining shell.',
  egg: 'A tiny heartbeat keeps time with your footsteps.',
  ...Object.fromEntries(BABY_KINDS.map(k => [babyItemId(k),
    'Too small to be left in the bag for long. Set it down on soft ground and let it grow.'])),
  flowers: 'Their scent softens even a shopkeeper’s heart.',
  rainberry: 'Rain gathers on nearby leaves when its skin breaks between your teeth.',
  pairy: 'Its sweetness leaves a glimmer of buried treasure behind your eyes.',
  dawnfruit: 'A clear dawn fills your sight when you bite through its skin.',
  poisonberry: 'Teal and bitter. Whoever swallows it sickens — you, or any creature you feed it to.',
  goldenberry: 'Gold and sweet. A foe that eats one fights beside you for a while, and will not run from your net.',
  miracle_lettuce: 'Its crisp leaves leave you feeling unusually lucky.',
  horse: 'It stamps and tosses its head, impatient for the open road.',
  pig: 'It noses through wet ground and finds mushrooms after a meal.',
  sheep: 'A grassland grazer whose fleece yields wool after a meal.',
  coffee: 'A roasted warmth sets your feet itching for the road.',
  starfruit: 'A golden sweetness lingers, warming the hands that helped it grow.',
  mango: 'Even wary animals lean toward its golden scent.',
  worldpeach: 'Its soft sweetness washes every affliction away.',
  longgrass: 'Its tough fibres hold fast when twisted together.',
  petnip: 'A fragrant sprig that cheers a pet and strengthens its heart.',
  nettle: 'A stinging herb ground into Growth Powder to wake sleeping crops. Pick it with care.',
  white_flower: 'A small pale bloom. Its scent makes your eyelids heavy.',
  yellow_flower: 'Bright pollen dusts your fingers, and the road seems to sway.',
  golden_flower: 'Golden petals cast a warm light into the dark.',
  young_fern: 'Old wives hang Bitterleaf over the door to keep harm outside.',
  rubble: 'Beneath its pale skin lies a stone hard enough for a ruined wall.',
  quartz: 'Soft pink light catches in the stone’s cloudy heart.',
  topaz: 'A honey-gold gleam rests between its sharp edges.',
  amethyst: 'Purple facets catch the faintest light beneath the earth.',
  sapphire: 'A blue depth opens inside it, like a doorway beneath your feet.',
  emerald: 'A green light waits for a staff to carry it.',
  ruby: 'A small red fortune warms your palm.',
  milk: 'A cat follows the scent of the fresh cream.',
  wool: 'Soft fleece from a contented sheep, ready for market.',
  old_boot: 'Water seeps from the split sole of someone else’s journey.',
  shell: 'The sea has polished a little treasure for your pocket.',
  rabbit_pelt: 'A soft scrap of the forest, still warm in memory.',
  forgetmenot: 'A blue bloom whose scent stills restless foes.',
  marigold: 'Its golden petals brighten the dullest windowsill.',
  wildrose: 'Its fragrant bloom softens even a hostile heart.',
  starflower: 'Its pale glow lingers long after the sun has gone. Held high, it lights the dark, softer than any flame.',
  copper_bar: 'A smith could draw a sturdy tool from this warm metal.',
  iron_bar: 'The smith’s hammer rings clearly against its dark face.',
  gold_bar: 'Sunflower light seems to linger on its yellow surface.',
  platinum_bar: 'Its pale face catches the heat of a fireflower.',
  crimson_bar: 'An iceflower’s chill waits beneath its red sheen.',
  frost_bar: 'A smith’s breath turns white above this cold metal.',
  stealth_ring: 'Hungry eyes slide past the stone in its band.',
  perception_ring: 'Hidden tracks sharpen at the edge of your sight.',
  portal_stone: 'A pale doorway waits inside the stone for quiet ground beneath the sky.',
  commerce_key: 'Shops offer two items instead of one while you carry this key.',
  depth_key: 'The metal warms in your palm, answering a lock far below.',
  coin_ring: 'Loose coins slide across the ground toward its golden band.',
  ember_ring: 'Its banked ember drinks the heat before it reaches your skin.',
  xray_ring: 'Leaves and branches thin to glass. Whatever crouches in the hedge is plain to see.',
  vampire_ring: 'Each blow you strike by hand sends a fifth of its wound back into you. The dead have nothing left to give.',
  // The numbers live on UNIQUE_JEWELRY.comet_ring.cometAura; the Snuffed chip quotes them.
  meteor_ring: 'A stone that fell burning rides at your heels and never touches you. The faster you run, the wider and hotter it burns, though what it lights soon gutters. Outrun the wind and it snuffs the flame for a while.',
  comet_ring: 'Fire rides at your heels and never touches you. The faster you run, the wider and hotter it burns. Outrun the wind and it snuffs the flame for a while.',
  invisibility_ring: 'The eye forgets the hand it almost saw.',
  engineer_ring: 'Streets knit themselves back together while you linger beside them, and their lamps rekindle as you pass.',
  regeneration_amulet: 'A slow warmth mends what the day takes.',
  vigor_amulet: 'A quickened warmth mends what the day takes.',
  sunflower: 'Its petals hold a warmth that gold seems to answer.',
  fireflower: 'Its heat draws a blush from pale platinum.',
  iceflower: 'Its frozen petals cool even crimson metal.',
  diamond: 'A sliver of winter waits for a jeweller’s hand.',
  crow_feather: 'Held to the lips when all strength is gone, it stirs a faint pulse.',
  syrup: 'Sweet amber syrup clings to the lip of the jar.',
  sugar_potion: 'Offered or thrown, it keeps an animal from running for two minutes.',
  taming_potion: 'Every creature’s favourite. Thrown, it charms a foe for a minute.',
  book: 'An elder’s faded words wait beneath the worn cover.',
  tome_reach: 'Page by page, the horizon walks closer.',
  tome_raven: 'Somewhere in the ink, wings shift.',
  tome_thunder: 'Thunder is only a sentence away.',
  tome_speed: 'The road forgets how long it was.',
  tome_shielding: 'Old boards, well nailed, between you and the blow.',
  tome_healing: 'It has been read through many fevers.',
  tome_blight: 'Do not read it near the crops.',
  tome_frost_aura: CONSUMABLE_SPEC.tome_frost_aura.get,
  tome_fire_wall: CONSUMABLE_SPEC.tome_fire_wall.get,
  blank_scroll: 'At a workshop, remembered scrolls can be written upon this empty page.',
  fireball_scroll: CONSUMABLE_SPEC.fireball_scroll.get,
  explosive_flask: CONSUMABLE_SPEC.explosive_flask.get,
  fear_scroll: CONSUMABLE_SPEC.fear_scroll.get,
  wind_scroll: CONSUMABLE_SPEC.wind_scroll.get,
  moonbeam_scroll: CONSUMABLE_SPEC.moonbeam_scroll.get,
  treasure_map: CONSUMABLE_SPEC.treasure_map.get,
  magic_hammer: 'Masons say a wall raised under this hammer never stops gleaming, and the folk inside deal kindly with whoever swung it.',
  sleep_powder: CONSUMABLE_SPEC.sleep_powder.get,
  psychosis_powder: CONSUMABLE_SPEC.psychosis_powder.get,
  hardworking_potion: CONSUMABLE_SPEC.hardworking_potion.get,
  grip_potion: CONSUMABLE_SPEC.grip_potion.get,
  stoneskin_potion: CONSUMABLE_SPEC.stoneskin_potion.get,
  poison_flask: 'Bottled venom. A purple chill creeps into whoever it touches, thrown or drunk.',
  reach_potion: 'The far horizon trembles close to the rim of this bottle.',
  antidote: 'A bitter draught to wash every affliction away.',
  elixir: 'Restoring warmth washes every affliction from your body.',
  healing_potion: 'A little bottled warmth for weary limbs.',
  bones_scroll: 'The skull-marked parchment rattles softly in your hand.',
  wraith_scroll: 'Cold gathers around the shade stamped into the parchment.',
  raven_scroll: 'A pale wing stirs beneath the raven-marked ink.',
  ...Object.fromEntries(SERPENT_IDOLS.map(i => [i.id, SERPENT_IDOL_FLAVOUR[i.material]])),
  thunder_scroll: 'A distant storm stirs between the inked lines.',
  revival_potion: 'A faint pulse waits to call a fallen traveller back.',
  resurrection_potion: 'A deep warmth waits where a fallen traveller’s heart has quieted.',
  growth_powder: 'Spring stirs in the dust, impatient with the sleeping crops.',
  frost_powder: 'A pinch chills the air, and foes within reach move and strike slowly.',
  rope: 'Its woven fibres offer a handhold between daylight and the depths.',
  torch: 'Its flame pushes back the dark beyond your fingertips.',
  evertorch: 'A carryable lantern shelters a blue flame that pushes back the dark for two hours.',
  trap_disarm_kit: 'Iron tools loosen snares, barricades and spikes.',
  renovation_permit: 'A guild seal that lets masons raise a shop a rank, once the lane has remembered enough to deserve it.',
  magic_trap: 'A hungry knot of magic waits for a foe’s footfall.',
  throwing_spear: CONSUMABLE_SPEC.throwing_spear.get,
  javelin: CONSUMABLE_SPEC.javelin.get,
  barricade: 'Rough timber waits to bar a path. Select it, then tap empty ground to place it.',
  scarecrow: 'An empty coat watches the beds, and hungry mouths turn away.',
  acorn: 'A young timber tree waits beneath this little cap for earth and time.',
  flint_shard: 'A spark wakes a small fire inside its black heart.',
  meat: 'Its rich scent draws a dog from the edge of the path.',
  wood: 'A fire waits beneath the grain of this dry branch.',
  speed_potion: CONSUMABLE_SPEC.speed_potion.get,
  protection_potion: CONSUMABLE_SPEC.protection_potion.get,
  time_potion: CONSUMABLE_SPEC.time_potion.get,
  immortal_potion: CONSUMABLE_SPEC.immortal_potion.get,
  fire_resistance_potion: CONSUMABLE_SPEC.fire_resistance_potion.get,
  flight_potion: CONSUMABLE_SPEC.flight_potion.get,
  shrinking_potion: CONSUMABLE_SPEC.shrinking_potion.get,
  giant_potion: CONSUMABLE_SPEC.giant_potion.get,
  shielding_potion: CONSUMABLE_SPEC.shielding_potion.get,
  blight_potion: CONSUMABLE_SPEC.blight_potion.get,
  dragon_powder: CONSUMABLE_SPEC.dragon_powder.get,
  shadow_powder: CONSUMABLE_SPEC.shadow_powder.get,
};
// Raw foods hint at the nourishment a campfire brings out.
for (const raw of Object.keys(COOKED_FOODS)) {
  ITEM_EFFECTS[raw] = ITEM_EFFECTS[raw] || 'The campfire brings out its rich, nourishing scent.';
}

// Seed prose hints at planting; other uses remain discoveries.
for (const item of ITEMS.filter(item => item.kind === 'seed')) {
  Object.defineProperty(ITEM_EFFECTS, item.id, {
    enumerable: true,
    get: () => item.plants === 'creeping_vine'
      ? 'Plant in open soil to start one toxic creeping vine. It spreads while nearby and stings on contact.'
      : 'A small promise of green, waiting for a soft bed of earth.',
  });
}

const STARTING_ENERGY = 100;
// The numbers below are the rows themselves; cooked rows follow through GRILL_ENERGY_MUL.
const FOOD_ENERGY = {
  goblet: 5,
  syrup: 13,
  longgrass:  3,
  nut:        10,
  potato:     10,
  cress:      8,   // leafy green — mild restore
  onion:      10,   // bulb — same as potato
  berry:     13,   // sweet — between potato and rainberry
  rainberry: 16,   // also waters all crops within 20m
  pairy:     16,   // also shows the nearest undiscovered chest for 5 min
  starfruit: 35,
  gemfruit:  26,
  coffee:    46,
  sunflower:  78,
  fireflower: 117,
  iceflower: 195,
  dawnfruit: 0, // Utility food: full light and vision, without healing.
  miracle_lettuce: 0, // Utility food: a little luck, without healing.
  chicken:    39,
  crab:       26,
  cow:       52,
  // cats + dogs are companions, not food — no FOOD_ENERGY entry means the
  // eat button never appears for them and eatSelected() refuses.
  egg:        13,
  milk:       52,
  mushroom:   21,
  poisonberry: 3,   // a mouthful, then the poison's minute
  goldenberry: 4,   // a mouthful; its charm is for a foe's mouth
  apple:      16, cherry: 18, worldpeach: 16, banana: 23, orange: 16, mango: 26, coconut: 23, apricot: 13,
  minnow:      7, bass: 20, trout: 60, salmon: 100, goldenfish: 180,
  blind_cavefish: 45, sewer_eel: 110,
  meat:       59,   // hunted from deer; dog favourite
};
FOOD_ENERGY.grilled_meat = Math.round(FOOD_ENERGY.meat * GRILL_ENERGY_MUL);
for (const [raw, c] of Object.entries(COOKED_FOODS)) {
  FOOD_ENERGY[c.id] = Math.round(FOOD_ENERGY[raw] * GRILL_ENERGY_MUL);
}
const ENERGY_COST = {
  till: 5,               // bare-handed; any Hoe works off tillHoe instead
  tillHoe: 2,            // a Hoe's till before its tier discount (effectiveTillCost)
  plant: 1,
  harvest: 1,
  rockBreak: 9,          // bare-handed; Wood pick → 3, Frost pick → 1 (effectivePickCost).
                         // The in-world rock cost also scales with how far the rock
                         // out-tiers your pick — see the rock-break handler.
  rockPlace: 1,
  catch: 9,              // bare-handed; Wood bug net → 3, Frost → 1 (effectiveCatchCost)
  fish: 9,               // the CURVE's bare-handed rung; a cast pays it × FISH_COST_MULT
                         // (18 bare-handed, 6 with a Wood rod, 2 with a Frost — effectiveFishCost)
  chop: 9,               // PER tree-size unit, bare-handed; cut down by axe tier
                         // (see effectiveChopCost). small/medium/full = ×1/2/4.
};

// Feed a wild individual its favourite before catching it. The first entry
// supplies its hint; animalLikesFood owns alternate foods and chicken seeds.
const ANIMAL_FOOD = {
  // Chickens — no explicit list. animalLikesFood special-cases any *_seed
  // for them, and the catch-hint flash hardcodes "want seed" for chickens,
  // so the array can stay empty. (Was ['rainberry'] before seeds replaced
  // berries as the canonical feed.)
  chicken: [],
  green_dragon: ['meat'],
  rabbit: ['cress'],
  deer: ['apple'],
  butterfly: ['flowers'],
  sea_turtle: ['cress'],
  cow:     ['pairy'],      // pears to munch
  pig:     ['potato'],
  sheep:   ['cress'],
  horse:   ['pairy'],      // the cow's favourite
  // Cats love milk AND any kind of fish.
  cat:     ['milk', 'minnow', 'bass', 'trout', 'salmon', 'goldenfish', 'blind_cavefish', 'sewer_eel'],
  dog:     ['meat'],       // raw meat — hunt a deer with the bug net
  // A shore crab favours a shell (owner, Oct 2026). (Fed plant produce once
  // tame, it sheds a shell — its CREATURE_BEHAVIOUR `produce` row.)
  crab:    ['shell'],
  // Slimes accept sapphire before they can be caught.
  slime:   ['sapphire'],
  cave_slime: ['sapphire'],
  purple_slime: ['sapphire'],
  fire_slime: ['sapphire'],
};
// THE FAVOURITE: the one item an entity accepts (owner, Oct 2026). Offered
// to a wild one, it starts a catch attempt (interact.js); offered to a pet,
// it feeds it. An animal's is its ANIMAL_FOOD row; every ENEMY's defaults to
// the gem of its roster tier (GEM_DEPOSITS: quartz 1 … diamond 7), never
// typed per row. An ANIMAL_FOOD row on an enemy kind (the slimes' sapphire)
// overrides the default.
function gemForTier(tier) {
  const t = Math.max(1, Math.min(7, Math.round(tier) || 1));
  return Object.keys(_GEM_DEPOSITS).find(id => _GEM_DEPOSITS[id].yieldTier === t);
}
// The explicit row, if any: the kind's own, else its roster base's (a slime
// variant shares the slimes' sapphire). Null means the default applies.
function favouriteOverride(kind) {
  if (Object.hasOwn(ANIMAL_FOOD, kind)) return ANIMAL_FOOD[kind];
  const base = typeof EnemyRoster !== 'undefined' ? EnemyRoster.get(kind)?.variantOf : null;
  return base && Object.hasOwn(ANIMAL_FOOD, base) ? ANIMAL_FOOD[base] : null;
}
function favouriteItems(kind) {
  const own = favouriteOverride(kind);
  if (own) return own;
  const row = typeof EnemyRoster !== 'undefined' ? EnemyRoster.get(kind) : null;
  return row ? [gemForTier(row.tier)] : [];
}
// THE UNIVERSAL FAVOURITE: every creature that has a favourite also takes
// the Potion of Taming — offered to a wild one it starts the catch, offered
// to a pet it feeds it. favouriteItems keeps naming the kind's own favourite.
const UNIVERSAL_FAVOURITE = 'taming_potion';
function animalLikesFood(kind, foodId) {
  if (foodId === UNIVERSAL_FAVOURITE && (kind === 'chicken' || favouriteItems(kind).length)) return true;
  // Chickens peck ANY seed — they're omnivorous and the rainberry-only gate
  // felt arbitrary. Other species keep their explicit list.
  if (kind === 'chicken' && typeof foodId === 'string' && foodId.endsWith('_seed')) {
    return true;
  }
  return favouriteItems(kind).includes(foodId);
}

// === Relics / armor catalogs ===
// Material tier 1..7 mirrors the Icons/RPG icons folders. Higher tier = stronger
// effect AND higher price. Player can hold one relic per slot, one armor per
// slot. Buying an equal-or-lower-tier item into an occupied slot is refused.
// `color` is the material's own hue — what a thing MADE of it looks like
// in flight or in the world (the bow's arrows, Combat shots).
const MATERIAL_TIERS = [
  // Wood is 1.5, not 1: at 1 a Wood relic listed at $15-25 and sold for
  // pocket change, so the first tool was an impulse buy rather than a goal.
  // Still under Copper's 3, so the ladder keeps rising.
  { tier: 1, folder: '1. Wood',     name: 'Wood',     costMul: 1.5, effMul: 1.0 , color: 0xb5834f },
  { tier: 2, folder: '2. Cooper',   name: 'Copper',   costMul: 3,   effMul: 1.5 , color: 0xe08a4c },
  { tier: 3, folder: '3. Iron',     name: 'Iron',     costMul: 8,   effMul: 2.2 , color: 0xb9c2cc },
  { tier: 4, folder: '4. Gold',     name: 'Gold',     costMul: 20,  effMul: 3.0 , color: 0xf4cc4a },
  { tier: 5, folder: '5. Platinum', name: 'Platinum', costMul: 50,  effMul: 4.0 , color: 0xe8f1f6 },
  { tier: 6, folder: '6. Crimson',  name: 'Crimson',  costMul: 120, effMul: 5.0 , color: 0xe0384f },
  { tier: 7, folder: '7. Frost',    name: 'Frost',    costMul: 280, effMul: 6.0 , color: 0x8fdcff },
];
const TIER_BY_NUM = Object.fromEntries(MATERIAL_TIERS.map(t => [t.tier, t]));
// THE TIER BADGE (owner, Sep 2026): the word a thing's tier goes by at the
// moment it is obtained — on the loot toast and the reward ceremony — on a
// chip of its ORE'S colour (MATERIAL_TIERS .color, Wood … Frost), so a T4
// find reads "rare" on gold the moment it lands. One table for the words,
// the ladder's own colours for the chips; itemTierOf reads an item's
// baseTier (the rarity ladder's, 1..7) and gear passes its own tier.
const TIER_BADGE_NAMES = {
  1: 'basic', 2: 'common', 3: 'uncommon', 4: 'rare', 5: 'epic', 6: 'legend', 7: 'godly',
};
// The one cheat (owner, Sep 2026): Platinum is near white, and "epic" wants a
// little purple — rarity displays wear this lavender-platinum; the material
// colour that relics, arrows and bolts read stays MATERIAL_TIERS' own.
const TIER_BADGE_TINT = { 5: 0xc9a6f2 };
// THE tier lookup (1..7) for a catalogue item; `fallback` (0: no badge) for
// an id with no tier. Every other tier reader (fishTier, Shops.itemTier)
// is this with a fallback of 1.
function itemTierOf(id, fallback = 0) {
  const t = ITEM_BY_ID[id]?.baseTier;
  return t > 0 ? Math.min(7, Math.floor(t)) : fallback;
}
// Shared rarity color for badges, chest art and chest light sources.
function tierBadgeColor(tier) {
  return TIER_BADGE_TINT[tier] ?? TIER_BY_NUM[tier]?.color ?? null;
}
function tierBadgeHTML(tier, fontPx = 10, paddingPx = 5) {
  const t = Math.min(7, Math.max(0, Math.floor(Number(tier) || 0)));
  const name = TIER_BADGE_NAMES[t];
  const row = TIER_BY_NUM[t];
  if (!name || !row) return '';
  const c = tierBadgeColor(t);
  const r = (c >> 16) & 255, g = (c >> 8) & 255, b = c & 255;
  // Dark ink on the pale ores (Iron, Gold, Platinum, Frost), pale on the dark.
  const ink = (0.299 * r + 0.587 * g + 0.114 * b) > 140 ? '#1a1612' : '#fff4e0';
  const bg = '#' + c.toString(16).padStart(6, '0');
  return `<span class="tier-badge" data-tier="${t}" style="display:inline-block;padding:1px ${paddingPx}px;border-radius:4px;`
    + `font:700 ${fontPx}px var(--font-ui);letter-spacing:.04em;text-transform:uppercase;`
    + `line-height:1.35;vertical-align:middle;background:${bg};color:${ink};">${name}</span>`;
}
// THE NEW BADGE: the pill a restore card wears when the player has nothing
// like it yet (houses.js isNewPick) — the accept green, same cut as the
// rarity badge so the two sit on one line.
function newBadgeHTML(fontPx = 9) {
  return `<span class="new-badge" style="display:inline-block;padding:0 4px;margin-left:3px;border-radius:4px;`
    + `font:700 ${fontPx}px var(--font-ui);letter-spacing:.06em;line-height:1.35;vertical-align:middle;`
    + `background:${UI_GREEN};color:#1a1612;">NEW</span>`;
}
// Relic SLOT defs. icon=file under Icons/RPG icons/Weapons and Armor/<folder>/.
// effectKey is read by gameplay code (interact.js / loot.js) to apply bonuses.
const RELIC_DEFS = {
  pickaxe:    { slot: 'pickaxe',   name: 'Pickaxe', icon: 'Pickaxe.png', baseCost:  80,
             effectKey: 'rockSpeed',     blurb: 'Its pointed head finds the seams in stone.' },
  axe:     { slot: 'axe',    name: 'Axe',     icon: 'Axe.png',     baseCost:  80,
             effectKey: 'chopSpeed',     blurb: 'Its keen edge bites deep into timber.' },
  // The AMULET — the one worn jewelry slot: each tier is one more SPELL
  // SLOT, a tome that may rest on its own cooldown at once (Gear.spellSlots:
  // 1 + tier). Forged like the staff (gear.js blacksmithRecipe). Its art is
  // one frame of the Extras amulet sheet per tier (AMULET_FRAME_BY_TIER); the
  // named Amulets of Regeneration / Vigour are carried unique jewelry, not this.
  amulet:  { slot: 'amulet', name: 'Amulet',  icon: 'Amulet.png',  baseCost:  60,
             effectKey: 'spellSlots',    blurb: 'Its charm keeps one more spell close at hand.' },
  // Weapons (see combat.js). The SWORD is melee — it drains a foe's health on
  // the combat wheel and auto-engages the nearest enemy in reach. BOW and STAFF
  // are ranged — they fire on their own while an enemy is on screen, each on
  // its OWN beat (Combat.fireIntervalMs): the bow along the compass every 2 s,
  // the staff at the nearest foe in range every 5 s (5 damage a bolt at Wood),
  // the next bolt charging by the player's hand in between.
  // They fight ENEMIES and nothing else: the crow/deer hunt wheel is the BUG
  // NET's job, not a weapon's. No weapon bends a price: selling is one flat
  // rate (sellMultiplier) and buying one mode-scaled band (buyMarkupRange).
  sword:   { slot: 'sword',  name: 'Sword',   icon: 'Sword.png',   baseCost:  80,
             effectKey: 'melee',         blurb: 'Its edge answers a foe that comes too close.' },
  dagger:  { slot: 'dagger', name: 'Dagger', icon: 'Dagger.png', baseCost: 80,
             tiers: [1, 3, 5], chestOnly: true,
             effectKey: 'melee', blurb: 'Its short blade waits until a foe is close.' },
  lance:   { slot: 'lance', name: 'Lance', icon: 'Lance.png', baseCost: 80,
             tiers: [1, 3, 5], chestOnly: true,
             effectKey: 'melee', blurb: 'Its long point holds a foe at a distance.' },
  musket:  { slot: 'musket', name: 'Musket', icon: 'Musket.png', baseCost: 60,
             tiers: [1, 3, 5], chestOnly: true,
             effectKey: 'shot', blurb: 'A coin drops into its barrel before each shot.' },
  bow:     { slot: 'bow',    name: 'Bow',     icon: 'Bow.png',     baseCost:  60,
             effectKey: 'buyPrice',      blurb: 'Its drawn string follows the compass needle.' },
  staff:   { slot: 'staff',  name: 'Staff',   icon: 'Staff.png',   baseCost:  60,
             effectKey: 'bolt',          blurb: 'A spark at its tip strains toward the nearest foe.' },
  // Watering can — HOW SOON, not what. Every watering has a tier/7 chance
  // (Crops.waterJumpChance) of springing the plant a whole growth stage on the
  // spot: nothing bare-handed, certain at Frost. Produce quality is the
  // HOE's (it belongs to the bed, see Crops.bedQuality).
  watering_can:     { slot: 'watering_can',    name: 'Watering Can', icon: 'Watering can.png', baseCost: 100,
             effectKey: 'waterJump',     blurb: 'Green shoots hurry toward its falling water.' },
  // Hoe — the tilling tool, and the one that sets a BED'S QUALITY. Three
  // effects, all per tier: the till wheel shortens on the shared tool ladder;
  // the energy cost drops (bare hands 5; a Hoe pays 2 less floor(tier/3), floored at 1) with a
  // 12%-per-tier chance of costing nothing at all (effectiveTillCost); and the
  // tier is banked on the tilled cell as its produce quality, which the crop
  // planted there carries to harvest (Crops.bedQuality — every quality tier is
  // +10% extra-seed chance and +floor(qual/3) yield).
  hoe:     { slot: 'hoe',    name: 'Hoe',     icon: 'Hoe.png',     baseCost:  70,
             effectKey: 'tillQuality',   blurb: 'Rich earth rises beneath its blade.' },
  // Bug Net — THE animal tool. It shortens every wheel that takes a creature:
  // the catch wheel (chicken / cow / cat / dog / rabbit / butterfly) and the
  // crow / deer HUNT wheel, which weapons used to speed. Bare hands work at
  // the tier-0 rung for both, only slowly enough that a quick animal usually
  // slips out of reach first. Single 16×16 icon under Extras (handled by
  // gearAssetPath below).
  net:  { slot: 'net', name: 'Net',         icon: 'Bug net.png',     baseCost: 60,
             effectKey: 'bugCatch',  blurb: 'Its fine mesh closes swiftly around a fleeing creature.' },
  // Fishing Rod — standard 32×16 weapon sheet per tier folder.
  // NOT a gate, the way the net stopped being one: a bare-handed cast works
  // (interact.js 'fishing'), it just runs 9 s instead of 3 and costs more.
  // What the tier buys is the energy per cast and the landing: a fish above
  // the rod's tier may get away (fishCatchChance), as modeled by the landing chance.
  fishing_rod:     { slot: 'fishing_rod',    name: 'Fishing Rod', icon: 'Fishing Rod.png', baseCost: 90,
             effectKey: 'fishing',   blurb: 'Its bent tip holds fast against the pull of a heavy fish.' },
  // Bags — raise the per-stack inventory cap (STACK_CAP_BY_TIER below).
  // Icon lives under Extras (single image, tier shown via badge).
  bag:    { slot: 'bag',   name: 'Bag',         icon: 'Bags.png',        baseCost: 70,
             effectKey: 'stackCap',  blurb: 'Its deep pockets always seem to have a little room left.' },
};

// Stone a wreck costs to restore, given how many the player has already
// restored: WRECK_RESTORE_BASE_QTY for the first, one more per three
// completed restorations, capped at WRECK_RESTORE_MAX_QTY:
// 2, 2, 2, 3, 3, 3 … 20 (the first rebuild went from one stone to two,
// owner's call, Oct 2026). A whole price, so nothing rolls:
// the dialog's quote is the accept's charge by construction. `key` (the house
// id) is accepted for the callers that pass it and no longer read. Lives with
// the catalog so the Book tip can quote it (books.test re-derives it).
const WRECK_RESTORE_BASE_QTY  = 2;
const WRECK_RESTORE_HOUSES_PER_STEP = 3;
const WRECK_RESTORE_MAX_QTY   = 20;
function wreckRestoreExact(restoredCount) {
  return Math.min(WRECK_RESTORE_MAX_QTY,
    WRECK_RESTORE_BASE_QTY + Math.floor((restoredCount || 0) / WRECK_RESTORE_HOUSES_PER_STEP));
}
function wreckRestoreQty(restoredCount, key) {   // eslint-disable-line no-unused-vars
  return wreckRestoreExact(restoredCount);
}

// Per-stack inventory cap as a function of the bag tier (0 = no bag).
// Roughly GEOMETRIC, not linear: each tier multiplies the cap by ~1.5-1.7,
// so the first bag is a modest step (9 -> 15) and the big numbers are what
// the top tiers are for. A linear ladder handed a Wood bag 43 of everything,
// nearly a fifth of the ceiling for the cheapest bag in the game.
const STACK_CAP_BY_TIER = [9, 15, 25, 40, 60, 99, 149, 249];
const STACK_CAP_BASE = STACK_CAP_BY_TIER[0];
function stackCapForBags(bagsRelic) {
  const t = bagsRelic?.tier || 0;
  if (t <= 0) return STACK_CAP_BASE;
  return STACK_CAP_BY_TIER[Math.min(t, STACK_CAP_BY_TIER.length - 1)];
}
// The four wearable slots. Armor carries NO per-slot effect number: what a
// piece is worth is its TIER, and every slot pays the same for it
// (armorSlotReduction below). Boots also speed up stick walking and soak traps.
// The prices sit CLOSE together (a full set still totals 580 base): the
// pieces are equal protection, so a chestplate at three times the boots read
// as three times the armour.
const ARMOR_DEFS = {
  helmet: { slot: 'helmet', name: 'Helmet',     icon: 'Helmet.png',     baseCost: 135,
            blurb: 'Blows ring against its crown, muffled beneath the lining.' },
  chestplate: { slot: 'chestplate', name: 'Chestplate', icon: 'Chestplate.png', baseCost: 165,
            blurb: 'Its broad plates take the sting from a beast’s strike.' },
  leggings:   { slot: 'leggings',   name: 'Leggings',   icon: 'Leggings.png',   baseCost: 150,
            blurb: 'A thick lining cushions the blows against your legs.' },
  boots:  { slot: 'boots',  name: 'Boots',      icon: 'Boots.png',      baseCost: 130,
           blurb: 'The road feels lighter beneath these soles.' },
};
function gearDef(kind, slot) {
  return kind === 'relic' ? RELIC_DEFS[slot] : (kind === 'armor' ? ARMOR_DEFS[slot] : null);
}
function gearPrice(kind, slot, tier) {
  const def = gearDef(kind, slot); const t = TIER_BY_NUM[tier];
  if (!def || !t) return 0;
  // Global 4× price reduction — original scaling left wood-tier gear out of
  // reach for early players. Floors at $1.
  return Math.max(1, Math.ceil(def.baseCost * t.costMul / 4));
}
// Fixed-tier equipment shares the sword's value curve without material variants.
for (const item of ITEMS.filter(i => i.kind === 'unique_relic')) {
  PRICES[item.id] = gearPrice('relic', 'sword', item.baseTier);
}
// The tiered amulet's frame on the 6×4 Extras amulet sheet, by the gem
// colour of its tier (quartz pink … diamond pale). Frames 0-3 are the pet
// collars and 10 / 17 the unique amulets (INVENTORY_ICON_SHEET).
const AMULET_FRAME_BY_TIER = Object.freeze({ 1: 14, 2: 6, 3: 13, 4: 12, 5: 8, 6: 18, 7: 7 });
function gearAssetPath(kind, slot, tier) {
  const def = gearDef(kind, slot); const t = TIER_BY_NUM[tier];
  if (!def || !t) return null;
  if (def.tiers) {
    return def.tiers.includes(tier) ? `assets/Icons/AltWeapons/${tier}/${def.icon}` : null;
  }
  // Bags and the amulet live under Extras; tools and armor are per-tier.
  if (kind === 'relic' && slot === 'amulet') {
    return AMULET_FRAME_BY_TIER[tier] != null ? `assets/Icons/RPG icons/Extras/${def.icon}` : null;
  }
  if (kind === 'relic' && slot === 'bag') {
    return `assets/Icons/RPG icons/Extras/${def.icon}`;
  }
  // bugnet: tier 1 (Wood) has dedicated brown art; other tiers fall back to the
  // generic Extras icon (which reads as metal — fine for iron/gold/frost tiers).
  if (kind === 'relic' && slot === 'net') {
    if (tier === 1) return `assets/Icons/RPG icons/Weapons and Armor/1. Wood/${def.icon}`;
    return `assets/Icons/RPG icons/Extras/${def.icon}`;
  }
  // The watering can only ships Wood-tier art — there is no per-tier file, so
  // higher tiers (iron, gold, …) would 404 and render broken/blank. Pin it to
  // the Wood folder so every tier shows the same (only) watering-can art.
  if (kind === 'relic' && slot === 'watering_can') {
    return `assets/Icons/RPG icons/Weapons and Armor/1. Wood/${def.icon}`;
  }
  return `assets/Icons/RPG icons/Weapons and Armor/${t.folder}/${def.icon}`;
}
function gearName(kind, slot, tier) {
  const def = gearDef(kind, slot); const t = TIER_BY_NUM[tier];
  if (!def || !t) return slot;
  const material = def.tiers ? ({ 1: 'Rusty', 3: 'Fine', 5: 'Magic' })[tier] : t.name;
  return material ? `${material} ${def.name}` : def.name;
}
// ARMOR SOAK — what one worn piece takes off an incoming hit: ITS TIER. A Wood
// helmet is −1, a Frost one is −7, and the four slots sum.
//
// Armour pieces add their tier to the protection pool. Combat.mitigate uses
// that pool to reduce each blow; Hard's receiving-player penalty follows
// mitigation. Enemy armour uses the same engine and declared roster pool.
// Keep this per-piece contribution linear so each equipment tier adds the
// same amount of protection.
//
// This is the ONE place the per-piece number is written. Both sides read it:
// Combat.mitigate spends the pool against a hit, and the piece's stat sheet
// (Combat.gearStats: the inventory detail dialog and the shop offer) prints
// the same figure on the piece itself — the roadOverlayWidthM discipline, so
// what the armour SAYS it soaks is what it soaks.
function armorSlotReduction(tier) {
  const t = Math.max(0, Math.floor(tier || 0));
  return t;
}

// The whole worn set's pool: the sum of every equipped piece's reduction.
// Unknown slots and empty ones contribute nothing.
function armorReduction(armor) {
  if (!armor) return 0;
  let r = 0;
  for (const [slot, eq] of Object.entries(armor)) {
    if (!eq || !ARMOR_DEFS[slot] || !TIER_BY_NUM[eq.tier]) continue;
    r += armorSlotReduction(eq.tier);
  }
  return r;
}
// Shared tool-tier energy model for the gated "work" actions (chop / rock-break
// / catch / fish). EXPECTED energy is anchored at 9 bare-handed (tier 0), 3 with
// a Wood tool (tier 1) and 1 with a Frost tool (tier 7), ramping straight from
// 3 → 1 across tiers 1..7 (so t1=3, t4=2, t7=1). The in-between tiers come out
// fractional; callers run the result through probEnergy() to turn that
// expectation into an actual integer spend.
function toolEnergyExpected(tier, bareCost = 9) {
  if (!tier) return bareCost;          // bare hands — caller's ENERGY_COST entry
  return 3 - (tier - 1) / 3;           // tiers 1..7 ramp 3 → 1
}
// Probabilistic rounding: spend floor(cost) most of the time and ceil(cost) the
// rest, so the *expected* spend equals cost (e.g. 2.67 → 3 two-thirds of taps,
// 2 the other third). rng is injected so tests can pin the roll.
function probEnergy(cost, rng) {
  const lo = Math.floor(cost);
  const frac = cost - lo;
  if (frac <= 0) return lo;
  return ((rng || Math.random)() < frac) ? lo + 1 : lo;
}
// Pick relic: bare-handed rock-break expects 9, a Wood pick 3, a Frost pick 1.
// (The in-world handler additionally surcharges rocks that out-tier your pick —
// this is the at-or-above-tier baseline.)
function effectivePickCost(relics, rng) {
  return probEnergy(toolEnergyExpected(relics?.pickaxe?.tier || 0, ENERGY_COST.rockBreak), rng);
}
// Energy to fell a tree: the shared 9/3/1 tool curve × the tree's size
// multiplier (small/medium/full → ×1/2/4). So bare-handed = 9/18/36, a Wood axe
// = 3/6/12, a Frost axe = 1/2/4. `o` is the tree object (drives treeWoodMul).
function effectiveChopCost(relics, o, rng) {
  const sizeMul = (typeof treeWoodMul === 'function') ? treeWoodMul(o) : 1;
  return probEnergy(toolEnergyExpected(relics?.axe?.tier || 0, ENERGY_COST.chop) * sizeMul, rng);
}
// AXE → ACORNS. Felling a tree sometimes leaves an acorn behind: a sapling
// that plants a new timber tree (items.js 'acorn', interact.js plant handler),
// so clearing a wood is not a one-way trade. A clean fell recovers more of the
// tree than a hacked one, so the chance climbs with the axe: bare hands (tier
// 0) get the base 10%, a Frost axe a guaranteed 100%, GEOMETRIC between (each
// tier multiplies the previous tier's chance by the same ratio, rather than
// adding a flat step) so the early tiers move the needle less than the late
// ones. Both ends are named so the ratio is one division rather than a magic
// slope.
const ACORN_P_BASE = 0.10;   // bare hands
const ACORN_P_FROST = 1.0;   // tier 7
const ACORN_GEOMETRIC_RATIO = Math.pow(ACORN_P_FROST / ACORN_P_BASE, 1 / 7);
function acornDropChance(relics) {
  const t = Math.max(0, Math.min(7, relics?.axe?.tier || 0));
  return Math.min(ACORN_P_FROST, ACORN_P_BASE * Math.pow(ACORN_GEOMETRIC_RATIO, t));
}
// Bug Net: bare-handed catch expects 9, a Wood net 3, a Frost net 1. The net
// ALSO shortens the catch AND crow/deer hunt wheels (see toolDurationMs).
function effectiveCatchCost(relics, rng) {
  return probEnergy(toolEnergyExpected(relics?.net?.tier || 0), rng);
}
// ── FISHING ────────────────────────────────────────────────────────────────
// Everything a cast rolls, in one place: what it costs, where the fish are,
// what an empty cast turns up and WHICH FISH the rod can land. The handler
// (interact.js 'fishing') spends and flashes; the numbers are here so they can
// be read and tested without a scene.
//
// A cast on a stocked spot (fishSpotStocked below) always hooks its one fish
// (spotFish); a fish above the rod's tier may get away (fishCatchChance).
// Scarcity is the spots, not the strike: junk, slimes and treasure come only
// from empty casts (rollEmptyCast). Cast TIME is locked
// (9s bare / 3s with any rod — see the handler): tier buys cheaper casts and
// better fish, never faster ones.
const FISH_COST_MULT = 2;
// → a wild SLIME on the line: it lands beside the player and charges (app.js
// fishedSlimeSpawn). Rolled on an empty cast (rollEmptyCast).
const FISH_SLIME_CHANCE = 0.05;
// FOUND TREASURE — a treasure roll at a RANDOM chest tier, turned up by
// chance rather than by a mark: an empty fishing cast (rod tier / 100) and a
// hoe's furrow (hoe tier / 200); bare hands (tier 0) never find it. One context and one tier range, shared, and paid with the
// jackpot fanfare + confetti (interact.js grantFoundTreasure).
const FOUND_TREASURE_CONTEXT = 'chest:lowtier';
const FOUND_TREASURE_TIER_MAX = 5;
function rollFoundTreasureTier(rng = Math.random) {
  return 1 + Math.floor(rng() * FOUND_TREASURE_TIER_MAX);
}
// THE EMPTY CAST (Sep 2026, owner's call): a "nothing biting" cast is no
// longer always nothing. Rolled on every empty cast, in this order:
//   • FISH_EMPTY_TREASURE_PER_TIER × rod tier (tier / 100) → found treasure (above),
//   • FISH_SLIME_CHANCE → a slime on the line,
//   • FISH_EMPTY_JUNK_CHANCE → junk off the bottom (FISH_EMPTY_JUNK: an Old
//     Boot, a stone, a stick of wood),
//   • else nothing biting, as before.
const FISH_EMPTY_TREASURE_PER_TIER = 1 / 100;
const FISH_EMPTY_JUNK_CHANCE = 0.15;
const FISH_EMPTY_JUNK = ['old_boot', 'rubble', 'wood'];
// What an empty cast turns up: { kind: 'treasure', tier } | { kind: 'slime' }
// | { kind: 'junk', id } | null. Pure over `rng`, so tests can drive it.
function rollEmptyCast(rng = Math.random, rodTier = 0) {
  if (rng() < FISH_EMPTY_TREASURE_PER_TIER * rodTier) return { kind: 'treasure', tier: rollFoundTreasureTier(rng) };
  if (rng() < FISH_SLIME_CHANCE) return { kind: 'slime' };
  if (rng() < FISH_EMPTY_JUNK_CHANCE) {
    return { kind: 'junk', id: pickFromArray(FISH_EMPTY_JUNK, rng) };
  }
  return null;
}
// THE HOE'S FINDS (Sep 2026, owner's call): a finished furrow sometimes
// turns something up, in this order — TILL_TREASURE_PER_TIER × hoe tier
// (tier / 200) found treasure, TILL_FLINT_CHANCE (1 in 10) a Flint (item id 'flint_shard'),
// TILL_ROCK_CHANCE (1 in 10) a stone. { kind: 'treasure', tier } |
// { kind: 'item', id } | null.
const TILL_TREASURE_PER_TIER = 1 / 200;
const TILL_FLINT_CHANCE = 1 / 10;
const TILL_ROCK_CHANCE = 1 / 10;
function rollTillFind(rng = Math.random, hoeTier = 0) {
  if (rng() < TILL_TREASURE_PER_TIER * hoeTier) return { kind: 'treasure', tier: rollFoundTreasureTier(rng) };
  const r = rng();
  if (r < TILL_FLINT_CHANCE) return { kind: 'item', id: 'flint_shard' };
  if (r < TILL_FLINT_CHANCE + TILL_ROCK_CHANCE) return { kind: 'item', id: 'rubble' };
  return null;
}
// WHICH fish is in a stocked spot: fixed per spot (spotFish, hashed off the
// spot id like the stocking), weighted `w` — half of all fish are minnows
// (4 : 1 : 1 : 1 : 1). A fish's TIER is its BASE_TIER row, the same number the
// loot picker reads, so the tier the rod is measured against is never retyped.
const FISH_SPECIES = [
  { id: 'minnow',     w: 4 },
  { id: 'bass',       w: 1 },
  { id: 'trout',      w: 1 },
  { id: 'salmon',     w: 1 },
  { id: 'goldenfish', w: 1 },
];
// OTHER WATERS, OTHER FISH (Oct 2026): a floor whose profile names a
// `fishPool` (WorldGen.FLOOR_PROFILES — the sewer's channel water and pools)
// draws its spots from that pool instead of the surface table, through the
// same stock policy (`stock.pool`, spotFish). The sewer's is deliberately
// narrow: two surface fish that would wash down a drain and two of its own,
// found nowhere else.
const FISH_POOLS = {
  sewer: [
    { id: 'minnow',         w: 3 },
    { id: 'blind_cavefish', w: 3 },
    { id: 'bass',           w: 1 },
    { id: 'sewer_eel',      w: 1 },
  ],
};
// Every fish there is, whatever water it swims in (the regen rule, the eat copy).
const FISH_KINDS = [...new Set([...FISH_SPECIES, ...Object.values(FISH_POOLS).flat()].map(f => f.id))];
for (const id of FISH_KINDS) {
  ITEM_EFFECTS[id] = 'Its nourishment returns your strength little by little.';
  ITEM_EFFECTS[COOKED_FOODS[id].id] = 'Warm from the fire, it restores your strength little by little.';
}
for (const id of ['salmon', COOKED_FOODS.salmon.id]) {
  ITEM_EFFECTS[id] += ' It also grants Grip and Stoneskin.';
}
function fishTier(id) { return itemTierOf(id, 1); }
// Shiny fish use the same +3 tier uplift as shiny inventory animals.
// The uplift stops at T7, matching the item and rod ceiling.
const SHINY_FISH_TIER_UP = SHINY_TIER_UP;
// Landing it: certain when the rod's tier is at or above the fish's, else
// halved for every tier the fish is above the rod (0.5 ** gap). A fish that
// gets away stays in its spot for the next cast.
function fishCatchChance(id, rodTier, shiny) {
  const t = Math.min(7, fishTier(id) + (shiny ? SHINY_FISH_TIER_UP : 0));
  return Math.pow(0.5, Math.max(0, t - (rodTier || 0)));
}
// WHERE the fish are. A water cell either holds ONE fish or none, and nothing
// on screen says which: FISH_STOCK_CHANCE of cells are stocked, decided by a
// hash of the cell's tile + local cell id (fishSpotId), so every player with
// the same tiles has the same secret spots. Landing a fish empties the spot
// for good — the id joins save.fishedSpots (never capped, never restocked).
// An empty or fished-out spot casts like any other and is always an empty
// cast (rollEmptyCast); a stocked one always bites. The starter pond is the
// exception: its cells are always stocked, since it exists to make the first
// catch reachable.
// Authored tidepools provide a stock policy through the same helpers: one
// guaranteed initial fish, with a minimum species tier. Caught spot IDs still
// use the ordinary permanent depletion ledger.
const FISH_STOCK_CHANCE = 1 / 3;
// A spot below ground carries its depth: the sewer channel under a pond is
// not the pond's spot, and fishing one out never empties the other.
function fishSpotId(tx, ty, ix, iy, depth = 0) {
  return depth ? `fish_d${depth}_${tx}_${ty}_${ix}_${iy}` : `fish_${tx}_${ty}_${ix}_${iy}`;
}
function fishSpotStocked(id, stock) {
  return !!stock?.guaranteed || fnv1a(id + '#stock') / 4294967296 < FISH_STOCK_CHANCE;
}
// Is the fish in this spot a SHINY one? Only a hash-stocked spot can be (the
// starter pond's always-stocked cells are not, so the sparkle the map shows —
// shinyFishSpots — and the catch agree), at SHINY_RATE.fish off the spot's id:
// the same shiny spots for every player. Landing one pays the shiny bonus
// (awardShinyBonus) on top of the fish, and fights up to three tiers harder (capped at T7).
function fishSpotShiny(id, stock) {
  return fishSpotStocked(id, stock) && isShiny(id, SHINY_RATE.fish);
}
// The shiny spots on a tile, derived once per tile entry (a rebuild replaces
// the entry, and the cache with it): [{ ix, iy, id }] over its WATER cells.
// The renderer reads this per frame to glint them; it never rescans a grid.
// Hashing every water cell is 10-26 ms on a lake tile, so the renderer passes
// `untilMs` (a performance.now() deadline, SHINY_FISH_SCAN_MS into its frame,
// shared by every tile it asks): the scan then advances a block of rows per
// call across frames, answering the spots found so far, until it is whole.
// Without a deadline it finishes the scan now. Either way the finished list
// is the same one, row by row in the same order.
const SHINY_FISH_SCAN_MS = 2;
function shinyFishSpots(entry, tx, ty, untilMs) {
  if (!entry || !entry.grid) return [];
  if (entry._shinyFish) return entry._shinyFish;
  const N = entry.cellsPerEdge;
  let job = entry._shinyFishScan;
  if (!job || job.grid !== entry.grid) job = entry._shinyFishScan = { grid: entry.grid, row: 0, out: [] };
  const until = untilMs > 0 ? untilMs : Infinity;
  const grid = entry.grid, W = WorldGen.T.WATER, out = job.out, depth = entry.depth || 0;
  // A floor with its own catch pool fishes its channel water too.
  const channels = depth > 0 && WorldGen.floorProfile(depth).fishPool && typeof FloorWallMaterials !== 'undefined';
  while (job.row < N) {
    const iy = job.row++;
    for (let ix = 0; ix < N; ix++) {
      const i = iy * N + ix;
      if (grid[i] !== W && !(channels && FloorWallMaterials.isSewerChannel(entry, i))) continue;
      const id = fishSpotId(tx, ty, ix, iy, depth);
      if (fishSpotShiny(id, entry.zoneDress?.fishStock?.[iy * N + ix])) out.push({ ix, iy, id });
    }
    if ((iy & 7) === 7 && until !== Infinity && performance.now() >= until) break;
  }
  if (job.row < N) return out;
  entry._shinyFishScan = null;
  return (entry._shinyFish = out);
}
// The species living in a stocked spot — same for every player. The spot's
// water names its pool (`stock.pool`, else the surface table); restrict the
// weighted pool before drawing when the spot declares a minimum tier.
function spotFish(id, stock) {
  const pool = (stock?.pool && FISH_POOLS[stock.pool]) || FISH_SPECIES;
  const species = stock?.minTier > 1 ? pool.filter(f => fishTier(f.id) >= stock.minTier) : pool;
  const total = species.reduce((a, f) => a + f.w, 0);
  let r = fnv1a(id + '#species') / 4294967296 * total;
  for (const f of species) { r -= f.w; if (r < 0) return f.id; }
  return species[species.length - 1]?.id || pool[pool.length - 1].id;
}
// Fishing Rod: the shared 9/3/1 tool curve × FISH_COST_MULT, so a bare-handed
// cast expects 18, a Wood rod 6 and a Frost rod 2. The multiplier is fishing's
// own — chop / mine / catch keep the plain ladder.
function effectiveFishCost(relics, rng) {
  return probEnergy(FISH_COST_MULT * toolEnergyExpected(relics?.fishing_rod?.tier || 0), rng);
}
// Hoe relic: bare hands pay ENERGY_COST.till; any Hoe drops to tillHoe, then
// each tier (1-7) gives a 12% chance of FREE tilling AND shaves floor(tier/3)
// energy off that (floored at 1). Tier 7 ≈ 84% free
// + 1 energy when not free (avg ~0.16 per till). `rng` is injected so tests
// can hold the roll fixed.
function effectiveTillCost(relics, rng) {
  const eq = relics?.hoe;
  if (!eq) return ENERGY_COST.till;
  const base = ENERGY_COST.tillHoe;
  const random = rng || Math.random;
  if (random() < eq.tier * 0.12) return 0;
  return Math.max(1, base - Math.floor(eq.tier / 3));
}
// Tool work-wheel duration. TIER 0 = BARE HANDS: every tool type works
// bare-handed at 9s — so chop / mine / fish / defeat are always possible, only
// slow. Per-tier times: wood 4s, copper 2.6s, iron 1.69s, gold 1.1s, platinum
// .71s, crimson .46s, frost .3s. The bug net is the lone exception — butterflies
// still need it (gated in the catch path).
//
// THE RUNGS ARE GEOMETRIC: one tier is ~1.54× faster than the tier below it,
// every step of the way. That is what "about 1.5× per tier" comes out as once
// both ends are pinned — wood 4s to frost 0.3s is 13.33× across six steps, and
// 13.33^(1/6) = 1.54 — so the ratio isn't a target that was dialled in, it's
// the old ladder's own average made uniform. The numbers below are that curve
// rounded to 10 ms; `TIER_STEP` and the ratio test in tables.test.js keep an
// edit from quietly flattening a rung again.
//
// An even ratio matters most for a new player: the first three relics are the
// only ones reachable in the opening hour and must feel like different tools.
// In combat a foe of BASELINE_HP has a kill time in seconds that IS the
// duration here (see combat.js).
//
// TIER 0 = BARE HANDS is deliberately NOT on this curve. It stays at 9s, the
// rung every "you can always do it, only slowly" fallback is written against —
// 2.25× wood, not 1.54×. Being toolless is meant to be a state you leave, not
// the ladder's bottom step.
//
// One table serves EVERY tool, so re-shaping it re-shaped the wooden
// axe/pick/hoe/rod alongside the sword. That's the accepted cost of not forking
// a combat-only ladder; if the gathering tools ever need their own curve, give
// combat its own table rather than bending this one back.
const TIER_STEP = Math.pow(4000 / 300, 1 / 6);   // 1.5399… — the shape of the table below, which tables.test.js measures every rung against
const TOOL_DURATION_MS = { 1: 4000, 2: 2600, 3: 1690, 4: 1100, 5: 710, 6: 460, 7: 300 };
function toolDurationMs(relics, slot) {
  const eq = relics?.[slot];
  if (!eq) return 9000;   // tier 0 (bare hands) = 2.25 × wood
  return TOOL_DURATION_MS[eq.tier] ?? 9000;
}
// Stick walking: boots set both speed and energy cost. GPS walking stays free.
// Speed runs from 4.8× without boots to 14.4× at Frost: half the former
// 19.2-point tier contribution, while the tier-0 pace stays unchanged. Cost
// runs from 1 pip/cell without boots to 0.15 at Frost.
const STEER_MUL_FLOOR = 4.8;
const STEER_MUL_FROST = 14.4;
// A bike rack doubles the current stick pace, whatever boots are worn.
const BIKE_RACK_SPEED_MUL = 2;
const BIKE_RACK_MS = 3 * 60 * 1000;
function steerSpeedMul(gear) {
  const t = gear?.boots?.tier || 0;
  const boost = gear?.boots?.boost > 0 ? gear.boots.boost : 1;
  return (STEER_MUL_FLOOR + ((STEER_MUL_FROST - STEER_MUL_FLOOR) / 7) * t) * boost;
}
// A mount's `costMul` (HORSE_RIDE.energyMul, carried on the boots by app.js
// _walkRelics) multiplies whatever the cost tier leaves.
function steerEnergyCost(gear) {
  const t = gear?.boots?.costTier ?? gear?.boots?.tier ?? 0;
  const mul = gear?.boots?.costMul > 0 ? gear.boots.costMul : 1;
  if (!t) return mul;
  // Floor keeps the speed potion's synthetic tier 9 (and any future tier past
  // Frost) from running the cost negative, i.e. paying you to walk.
  return Math.max(0.05, 1 - (t - 1) * (0.85 / 6)) * mul;
}

// The fire the Meteor and Comet rings share (UNIQUE_JEWELRY below).
const COMET_AURA = Object.freeze({
  maxMps: 8, minRadiusCells: 0.75, maxRadiusCells: 3, restIntensity: 0.15, maxDps: 6,
  overspeedMs: 3000, snuffedMs: 10000, texture: 'aura_comet',
});
// Unique jewelry owns intrinsic effects instead of material tiers. Carrying
// both variants takes the stronger effect; values never stack.
const UNIQUE_JEWELRY = Object.freeze({
  stealth_ring: Object.freeze({ visionCells: 1 }),
  perception_ring: Object.freeze({ perception: true }),
  coin_ring: Object.freeze({ coinMagnetCells: 3 }),
  invisibility_ring: Object.freeze({ visionCells: 2 }),
  ember_ring: Object.freeze({ fireDamageMul: 0.4 }),
  // LIFESTEAL in melee: this fraction of what a hand blow takes comes back
  // as energy (app.js startCombat — Combat.lifestealHeal, never from the undead).
  vampire_ring: Object.freeze({ meleeLifesteal: 0.2 }),
  // X-RAY: sees through partial cover and into concealing cells (bushes,
  // hedges, trees — Visibility.hidden); cave rock still hides. Not Perception.
  xray_ring: Object.freeze({ xray: true }),
  // THE METEOR RING (T3) and THE COMET RING (T6): a burning aura round the
  // feet whose reach and bite grow with the wearer's own PACE
  // (comet_ring.js CometRing.shape is the one reader of these numbers;
  // scene_consumables.js _tickCometAura burns with it). The wearer is never
  // inside their own fire. Faster than `maxMps` for `overspeedMs` running
  // snuffs it for `snuffedMs` (the `cometSnuffed` row of Buffs.KINDS); then
  // it relights by itself. `texture` is the ground disc scene_create.js
  // bakes and render.js draws exactly as wide as it burns. The two share
  // one fire (COMET_AURA); the Meteor's catches for `burnDurationMul` of
  // the burning row's duration (Combat.ignite) — a third — and the Comet's
  // for the whole of it. Worn together, the Comet's fire is the one that
  // burns (jewelryCometAura takes the longer burn; nothing stacks).
  // `equippable`: worn by choice — the Equip / Unequip button under the
  // Relics tab (app.js syncEquipButton, Gear.wearJewelry); a ring just found
  // is worn until it is taken off (jewelryWorn).
  meteor_ring: Object.freeze({ equippable: true, cometAura: Object.freeze({ ...COMET_AURA, burnDurationMul: 1 / 3 }) }),
  comet_ring: Object.freeze({ equippable: true, cometAura: Object.freeze({ ...COMET_AURA, burnDurationMul: 1 }) }),
  // ROAD AUTO-REPAIR: without it a street mends only where it is tapped, one
  // section at a time (scene_streets.js _tapRoadSection); carried, the reach
  // sweep and the walk-by lamp visits run as well (Gear.roadAutoRepair).
  engineer_ring: Object.freeze({ roadAutoRepair: true }),
  regeneration_amulet: Object.freeze({ regenMs: 4000 }),
  vigor_amulet: Object.freeze({ regenMs: 2000 }),
});
function carriesItem(save, id) {
  return Inventory.count(save, id) > 0;
}
// Whether unique jewelry `id` works right now: carried, and — for an
// `equippable` row — not taken off (save.wornJewelry[id] === false, written
// by Gear.wearJewelry; a piece just found counts as worn). The other rows
// work while carried, as they always have.
function jewelryWorn(save, id) {
  if (!carriesItem(save, id)) return false;
  return !(UNIQUE_JEWELRY[id]?.equippable && save?.wornJewelry?.[id] === false);
}
// The fraction a carried guild badge takes off deals with `role` (a
// Houses.houseShopRole key), 0 without one. Read from CARRIED_ITEM_SPEC.
function guildDiscount(save, role) {
  if (!role) return 0;
  for (const [id, row] of Object.entries(CARRIED_ITEM_SPEC)) {
    if (row.guildRole === role && carriesItem(save, id)) return row.guildDiscount || 0;
  }
  return 0;
}
// A price or material count `n` after the guild discount for `role`. A half
// unit rounds in the player's favour (5 bars → 4), a sub-half saving rounds
// away (3 coins stay 3), and a deal never drops below one.
function guildDiscounted(save, role, n) {
  const d = guildDiscount(save, role);
  if (!d || !(n > 0)) return n;
  return Math.max(1, n - Math.round(n * d));
}
function jewelryVisionReduction(save) {
  let cells = 0;
  for (const [id, row] of Object.entries(UNIQUE_JEWELRY)) {
    if (row.visionCells && carriesItem(save, id)) cells = Math.max(cells, row.visionCells);
  }
  if (typeof PotionEffects !== 'undefined') cells += PotionEffects.visionReduction(save);
  return cells;
}
function jewelryFireDamageMul(save) {
  let mul = 1;
  for (const [id, row] of Object.entries(UNIQUE_JEWELRY)) {
    if (row.fireDamageMul != null && carriesItem(save, id)) mul = Math.min(mul, row.fireDamageMul);
  }
  return mul;
}
// The strongest carried melee lifesteal (the Vampire Ring), 0 without one.
function jewelryMeleeLifesteal(save) {
  let frac = 0;
  for (const [id, row] of Object.entries(UNIQUE_JEWELRY)) {
    if (row.meleeLifesteal && carriesItem(save, id)) frac = Math.max(frac, row.meleeLifesteal);
  }
  return frac;
}
// The worn Meteor or Comet Ring's aura spec (UNIQUE_JEWELRY `cometAura`),
// null without one. Both worn, the longer burn (the Comet's) is the fire:
// one aura, nothing stacks.
function jewelryCometAura(save) {
  let best = null;
  for (const [id, row] of Object.entries(UNIQUE_JEWELRY)) {
    if (row.cometAura && jewelryWorn(save, id) && (!best || row.cometAura.burnDurationMul > best.burnDurationMul)) best = row.cometAura;
  }
  return best;
}
function jewelryRegenIntervalMs(save) {
  let interval = Infinity;
  for (const [id, row] of Object.entries(UNIQUE_JEWELRY)) {
    if (row.regenMs && carriesItem(save, id)) interval = Math.min(interval, row.regenMs);
  }
  return interval;
}
// THE SELL RATE: what a listed price is worth when sold, before the trailer's
// haircut below. ONE FLAT NUMBER (owner's call, Oct 2026): it used to climb
// with the Sword relic's tier, 0.5 × base bare-handed to 1.0 × at Frost,
// which made a weapon a haggling tool. 0.70 is the highest flat rate at which
// the roadside stands keep their whole 25% discount (shops_math.js
// standBuyMul prices a margin above this rate and floors at 0.75 of par) —
// so a stand is still the cheap way to an ingredient, and still never an
// arbitrage pump. Callers floor at $1 with Math.max(1, ceil(...)).
const SELL_MUL = 0.70;
function sellMultiplier() {
  return SELL_MUL;
}
// The TRAILER (home) is the only place a haul can be cashed out, so what it
// pays IS the sell economy — a haul is worth exactly what home hands over.
// That payout is a 25% haircut off the sell rate above. It is deliberately a
// separate number from sellMultiplier so the stand's anti-arbitrage floor
// (shops_math.js standBuyMul, which prices off sellMultiplier) is unaffected —
// a smaller trailer payout only widens the margin that keeps
// buy-low-sell-high shut, never narrows it.
// One number, one place: every home sale goes through trailerSellPrice, so the
// price the modal quotes and the cash addMoney pays can't drift apart.
const TRAILER_SELL_MUL = 0.75;
// Hard mode takes a further cut here (Difficulty.sellMul, 0.9): the SAME
// place, so the quote and the payout still can't drift, and the stand floor
// (which prices off sellMultiplier, not this) only widens.
function trailerSellMultiplier() {
  const modeMul = (typeof Difficulty !== 'undefined') ? Difficulty.get().sellMul : 1;
  return sellMultiplier() * TRAILER_SELL_MUL * modeMul;
}
// Cash the trailer pays for ONE unit of an item listed at baseValue. Ceil and
// a $1 floor, same as every other price path — so a $1 item still sells for $1
// and the haircut only bites above the floor.
function trailerSellPrice(baseValue) {
  return Math.max(1, Math.ceil((baseValue ?? 1) * trailerSellMultiplier()));
}
// Restored workshops offer these recipes.
// Keep costs in this catalog: barricade salvage reads its wood cost here too.
const HOME_RECIPES = [
  // The starter-known spear is the first cave trip's throw. Torches are found
  // on cave floors and sold at the first Supply Shop, never crafted.
  // `known: true`: offered without ever having found one (the starter spear;
  // the cot, which no field drops — homeRecipeLocked).
  { id: 'throwing_spear', station: 'workshop', cost: [{ id: 'rubble', qty: 1 }, { id: 'wood', qty: 1 }], known: true },
  // The Quilted Cot (T1 furniture): seven wood. Placed inside Home it is a
  // night's rest — Rest.sleep, the Inn's own routine (src/rest.js).
  { id: 'bed_quilted', station: 'workshop', cost: [{ id: 'wood', qty: 7 }], known: true },
  { id: 'scarecrow', station: 'workshop', cost: [{ id: 'wood', qty: 3 }, { id: 'wool', qty: 1 }] },
  { id: 'barricade', station: 'workshop', cost: [{ id: 'wood', qty: 3 }, { id: 'copper_bar', qty: 1 }] },
  { id: 'rope', station: 'workshop', cost: [{ id: 'longgrass', qty: 5 }] },
  { id: 'trap_disarm_kit', station: 'workshop', cost: [{ id: 'iron_bar', qty: 1 }] },
  { id: 'sugar_potion', station: 'workshop', cost: [{ id: 'berry', qty: 2 }] },
  { id: 'growth_powder', station: 'workshop', cost: [{ id: 'nettle', qty: 3 }, { id: 'longgrass', qty: 5 }] },
  // Roadside flora: same-tier inputs, like Growth Powder's nettles and grass.
  { id: 'psychosis_powder', station: 'workshop', cost: [{ id: 'yellow_flower', qty: 5 }, { id: 'young_fern', qty: 2 }] },
  { id: 'sleep_powder', station: 'workshop', cost: [{ id: 'golden_flower', qty: 3 }, { id: 'white_flower', qty: 3 }] },
  ...ITEMS.filter(item => item.scroll).map(item => ({
    id: item.id, station: 'workshop', cost: [
      { id: 'blank_scroll', qty: 1 },
      { id: item.scrollIngredient, qty: 1 },
    ],
  })),
];
// Magic Shop brewing: one potion per batch, with fixed ingredient and coin costs.
// Discovery uses the same found-in-the-wild rule as Home recipes. Mango's
// two-fruit, four-coin Shrinking brew is an intentional resale-value exception.
const BREW_RECIPES = [
  { id: 'antidote', cost: [{ id: 'cress', qty: 3 }], coins: 2 },
  { id: 'hardworking_potion', cost: [{ id: 'potato', qty: 3 }], coins: 3 },
  { id: 'grip_potion', cost: [{ id: 'shell', qty: 2 }, { id: 'old_boot', qty: 1 }], coins: 3 },
  { id: 'healing_potion', cost: [{ id: 'berry', qty: 3 }, { id: 'onion', qty: 2 }], coins: 5 },
  { id: 'stoneskin_potion', cost: [{ id: 'nut', qty: 3 }, { id: 'coconut', qty: 2 }], coins: 5 },
  { id: 'blight_potion', cost: [{ id: 'marigold', qty: 2 }, { id: 'meat', qty: 1 }], coins: 5 },
  { id: 'shielding_potion', cost: [{ id: 'starflower', qty: 2 }, { id: 'milk', qty: 1 }], coins: 20 },
  { id: 'shrinking_potion', cost: [{ id: 'mango', qty: 2 }], coins: 4 },
  { id: 'protection_potion', cost: [{ id: 'young_fern', qty: 4 }, { id: 'white_flower', qty: 2 }], coins: 25 },
];
// Spears are known from the start in every difficulty. Other recipes
// are learned by first finding their output in the wild, never by buying,
// bartering, forging or crafting it. addToInv owns the foundWild ledger.
// Scrolls require previous use instead: their words must be remembered.
const HOME_RECIPE_BY_ID = Object.fromEntries(HOME_RECIPES.map(r => [r.id, r]));
function homeRecipeLocked(save, id) {
  if (ITEM_BY_ID[id]?.scroll) return !Array.isArray(save?.usedScrolls) || !save.usedScrolls.includes(id);
  return !HOME_RECIPE_BY_ID[id]?.known && !save?.foundWild?.[id];
}
// How many times a recipe can be made from what is held: the fewest times
// any one ingredient covers its share. `count(id)` reads the bag. An empty
// recipe makes nothing — the min over no ingredients would be Infinity.
function recipeCap(cost, count) {
  if (!Array.isArray(cost) || !cost.length) return 0;
  return Math.max(0, cost.reduce((m, r) => Math.min(m, Math.floor(count(r.id) / r.qty)), Infinity));
}
// NO RELIC BENDS SHOP PRICES (owner, Oct 2026): a standing discount comes from a building
// raised under the Magic Hammer (houses.js priceMul) or a carried guild
// badge (guildDiscounted), never from gear.
// The random buy-cash markup: 1.2..3.0× base. Hard mode scales the whole
// range (Difficulty.buyMul, 1.15×). Applied HERE so every reader — the
// trader's roll, the castle's pricing — asks one function and gets the same
// answer. `relics` is accepted and ignored so every caller keeps its shape.
function buyMarkupRange(relics) {   // eslint-disable-line no-unused-vars
  const modeMul = (typeof Difficulty !== 'undefined') ? Difficulty.get().buyMul : 1;
  return { lo: 1.2 * modeMul, hi: 3.0 * modeMul };
}

// Low-tier seeds (baseTier ≤ 2 — the cheap starter crops) are planted in bulk,
// so the shops that sell seeds — trader barter and cash shops — bundle a few
// extra. (Reward rolls size seed stacks from their budget alone,
// ChestThemes.quantity.) `isLowTierSeed` is the single source of truth for
// "should this seed get the bulk bonus"; LOW_TIER_SEED_QTY_BONUS is how many
// extra ship on top of the normal quantity.
const LOW_TIER_SEED_QTY_BONUS = 2;
function isLowTierSeed(id) {
  const it = ITEM_BY_ID[id];
  return !!it && it.kind === 'seed' && (it.baseTier || 1) <= 2;
}

// ── Which GROUND takes a hoe ───────────────────────────────────────────────
// Tillable = soil-ish ground. Concrete pads / cement (commercial/industrial),
// water, all road tiers, paths, every building tier, and rock are NOT tillable.
// Rock (10) is non-tillable — mineral rocks spawn as objects on rock terrain
// instead. 23 = PIER (wooden walkway over water) — walkable but not soil.
//
// A terrain-code table, read by app.js' till handler, interact.js' tap gates
// and render.js' tilled-cell draw.
// 31 = TAR_YARD (an influence zone's halo round a fuel station, src/zones.js):
// oily ground that weeps tar — nothing takes root in it.
const NON_TILLABLE = new Set([3, 7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 23, 24, 25, 31, 32, 33]);
function isTillable(type) { return !NON_TILLABLE.has(type); }
// The full "can this CELL take a hoe / placement / released animal" test:
// soil-ish terrain AND no drawn road band over it. A cell's terrain says
// "grass" for most of the ground a road actually covers (see cellAt's
// underRoad note), so type-only checks let players till the middle of a
// street. Boundary lamps do not occupy cells or change tilling eligibility.
// A stub cell without the road flag behaves like the type-only check.
function isTillableCell(cell) { return isTillable(cell.type) && !cell.underRoad; }

// ── The inventory's type tabs ──────────────────────────────────────────────
// The two-bar inventory's category row. Order here is the on-screen left→right
// order. Item categories filter save.inv by `kind`; gear categories (relic /
// armor) synthesize their slot list from save.relics / save.armor
// (one-per-slot). Relics also includes permanent items carried in save.inv.
// `px` is the tab icon: a 9×9 one-bit bitmap ('#' lit) drawn by
// invCatIconHTML as an inline SVG in a single colour, so the chrome needs no
// sprite sheet and the icon takes its tint from the surface it sits on.
//
// A table over item KINDS, so it belongs with the catalog that defines them:
// a kind added to ITEMS without a home here falls into Produce, and only this
// file can see both halves of that.
// Page slots keep category navigation separate from the five-item pager.
const INV_CATS = [
  { key: 'seeds', page: 0, keySlot: 0, label: 'Seeds', kinds: ['seed'], px: [
    '.........',
    '.##...##.',
    '####.####',
    '.###.###.',
    '...###...',
    '....#....',
    '....#....',
    '..#####..',
    '#########'] },
  { key: 'produce', page: 0, keySlot: 1, label: 'Produce', kinds: ['produce'], px: [
    '.....##..',
    '....#....',
    '.###.###.',
    '#########',
    '######.##',
    '#########',
    '#########',
    '.#######.',
    '..##.##..'] },
  { key: 'pets', page: 0, keySlot: 2, label: 'Pets', kinds: ['pet_accessory'], px: [
    '.##...##.',
    '.##...##.',
    '.........',
    '##.###.##',
    '##.###.##',
    '..#####..',
    '.#######.',
    '.#######.',
    '..##.##..'] },
  { key: 'relics', page: 0, keySlot: 3, label: 'Relics', gear: 'relic', kinds: ['unique_relic'], px: [
    '...###...',
    '..##.##..',
    '...###...',
    '..#####..',
    '.##...##.',
    '##.....##',
    '##.....##',
    '.##...##.',
    '..#####..'] },
  { key: 'magic', page: 0, keySlot: 4, label: 'Magic', kinds: ['magic'], px: [
    '...###...',
    '...#.#...',
    '...#.#...',
    '..#...#..',
    '.#.....#.',
    '#########',
    '#########',
    '#########',
    '.#######.'] },
  { key: 'supplies', page: 0, keySlot: 5, label: 'Supplies', kinds: ['supply'], px: [
    '...###...',
    '..#...#..',
    '.#######.',
    '.#######.',
    '.##...##.',
    '.##...##.',
    '.#######.',
    '.#######.',
    '.##...##.'] },
  { key: 'furniture', page: 1, keySlot: 1, label: 'Furniture', kinds: ['furniture'], px: [
    '..#####..',
    '..#####..',
    '.#######.',
    '#########',
    '....#....',
    '....#....',
    '....#....',
    '...###...',
    '..#####..'] },
  { key: 'armour', page: 1, keySlot: 2, label: 'Armour', gear: 'armor', px: [
    '#########',
    '##..#..##',
    '##..#..##',
    '##..#..##',
    '.#..#..#.',
    '.##.#.##.',
    '..##.##..',
    '...###...',
    '....#....'] },
  { key: 'ores', page: 1, keySlot: 3, label: 'Ores', kinds: ['ores'], px: [
    '.........',
    '..#####..',
    '.##.#.##.',
    '#########',
    '.#######.',
    '..#####..',
    '...###...',
    '....#....',
    '.........'] },
];
const INV_CAT_BY_KEY = Object.fromEntries(INV_CATS.map(c => [c.key, c]));
// Category keys match the inventory labels. Only old saved tab selections
// need translation; item ids and equipment storage keep their own contracts.
function normalizeInventoryCategory(key) {
  const legacy = { seed: 'seeds', animal: 'pets', relic: 'relics', armor: 'armour', mineral: 'ores', minerals: 'ores' };
  const canonical = legacy[key] || key;
  return Object.hasOwn(INV_CAT_BY_KEY, canonical) ? canonical : 'seeds';
}
// One tab's bitmap as inline SVG markup: each lit run becomes one rect in a
// single path, `crispEdges` keeps the cells square, and the drawn size snaps
// down to a whole multiple of the grid so no cell blurs across a pixel seam.
// `color` defaults to currentColor so CSS on the host element tints it.
const INV_CAT_ICON_PATHS = {};
function invCatIconHTML(key, size, color = 'currentColor') {
  const rows = INV_CAT_BY_KEY[key]?.px;
  if (!rows) return '';
  const n = rows.length;
  let d = INV_CAT_ICON_PATHS[key];
  if (!d) {
    d = '';
    rows.forEach((row, y) => row.replace(/#+/g, (run, x) => { d += `M${x} ${y}h${run.length}v1h-${run.length}z`; return run; }));
    INV_CAT_ICON_PATHS[key] = d;
  }
  const px = Math.max(n, Math.floor(size / n) * n);
  return `<svg width="${px}" height="${px}" viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges" `
    + `style="display:block" aria-hidden="true"><path fill="${color}" d="${d}"/></svg>`;
}
// Items whose TAB is not their kind's. Rock is the `rubble` crop — a
// 'produce' item to the seed/sell/loot machinery, which keys on kind — but the
// player files it with the wood and the ore it is gathered beside, so only its
// tab moves. The kind stays put: re-kinding it would move its price, its loot
// class and its Eat button along with the tab.
const INV_CAT_OVERRIDE = { rubble: 'ores' };
// Which type tab an item id belongs to (its override, else its `kind`). Falls
// back to the Produce tab for anything unmapped so a stray item is still
// reachable. The ONE answer: the tab filter (app.js invEntriesForCat) asks it
// too, so the tab a pickup jumps to is the tab the stack is listed in.
function invCatForItem(id) {
  if (INV_CAT_OVERRIDE[id]) return INV_CAT_OVERRIDE[id];
  const kind = ITEM_BY_ID[id]?.kind;
  for (const c of INV_CATS) if (c.kinds && c.kinds.includes(kind)) return c.key;
  return 'produce';
}
// Reward pools can span categories. Classify the awarded object, rather than
// its selection pool; a cash-out has no inventory category even with a slot.
function rewardCategory(reward) {
  if (!reward || reward.kind === 'gold' || reward.kind === 'empty') return null;
  if (reward.kind === 'item') return ITEM_BY_ID[reward.id] ? invCatForItem(reward.id) : null;
  if (reward.kind === 'relic') return 'relics';
  if (reward.kind === 'armor') return 'armour';
  return null;
}

// Contact damage is shared by player and enemy movement through these props.
const WALK_HAZARD_ENERGY_PER_S = 1;
const CHARRED_SPIKE_DAMAGE_PER_S = 2;
const WALK_HAZARD_ENTRY_DAMAGE = 5;
function walkHazardDamageRate(o) {
  if (!o) return 0;
  if (o.kind === 'stakes') return o._street === 'burned' ? CHARRED_SPIKE_DAMAGE_PER_S : 0;
  if (o.kind && o.kind !== 'wildplant' && o.kind !== 'shrub') return 0;
  if (o.crop === 'barricade') return CHARRED_SPIKE_DAMAGE_PER_S;
  if (o.crop === 'creeping_vine') return WALK_HAZARD_ENERGY_PER_S;
  return (o.crop === 'shrub' || o.kind === 'shrub')
    && (o._plantArt === 'bramble' || o._streetArt === 'bramble') ? WALK_HAZARD_ENERGY_PER_S : 0;
}
function isWalkHazard(o) { return walkHazardDamageRate(o) > 0; }

// The same kit removes authored obstacles; tar and natural thorns stay put.
function isTrapKitObstacle(o) {
  return !!o && (o.kind === 'stakes' || (o.kind === 'wildplant' && o.crop === 'barricade'));
}
