// Tap dispatch — the priority list from spec INTERACTION, flattened into a
// data array of handlers instead of a 400-line if/else cascade.
//
// Each handler receives a shared `ctx` and returns:
//   true   → consumed the tap, stop iterating
//   'far'  → consumed (a 'too far' flash was shown), stop iterating
//   falsy  → fall through to the next handler
//
// Mutations set ctx.dirty = true; persistSave is called once at the end
// (save.js debounces anyway, so coalescing the 10+ scattered calls into
// one is behaviourally identical).
//
// Depends on:
//   app.js       — MapScene methods (flash, flashLoot, addToInv, shopInteract,
//                  catchCreature, screenToWorldMeters, cellAt, buildInventoryDOM);
//                  module-level helpers (distM2, isTillable, isTillableCell)
//   coords.js    — worldMetersToAbsCell, absCellCenterMeters, sameAbsCell,
//                  cellInReach (tap targeting is cell-bounded, see below)
//   worldgen.js  — WorldGen.tileCache, WorldGen.Z
//   items.js     — ITEM_BY_ID, MAX_GROWTH_STAGE
//   loot.js      — POI_CATEGORY, chestTier, rusticifyName
//   rarity.js    — pickReward
//   save.js      — persistSave
//
// Exports as globals:
//   TAP_HANDLERS   — priority-ordered array of { name, try(ctx) }
//   interactTap(scene, sx, sy)  — top-level dispatcher; MapScene.handleWorldTap forwards to this

// Successful kit work shares the same retain roll for traps and obstacles.
function finishTrapKit(ctx, action) {
  const { scene, save, sx, sy } = ctx;
  const kept = Math.random() < TRAP_KIT_KEEP_CHANCE;
  if (!kept) consumeSelected(save);
  ctx.dirty = true;
  scene.buildInventoryDOM();
  scene.flash(`${action}; kit ${kept ? 'kept' : 'used'}`, sx, sy);
}

// Decrement the selected inventory stack by `n` (default 1). If it hits zero,
// splice it out and leave the hand EMPTY (selSlot = -1) — the stack that
// slides into its index is not something the player chose. Used by every
// handler that consumes a held item (plant, release-animal, place-rock).
// Caller is responsible for setting ctx.dirty and calling buildInventoryDOM.
function consumeSelected(save, n = 1) {
  const sel = save.inv[save.selSlot];
  if (!sel) return;
  Inventory.remove(save, sel.id, n);
}

// Food is consumed only after the individual animal accepts it.
function consumePetFood(save, pet, foodId) {
  const sel = getSelectedSlot(save);
  if (!sel || sel.id !== foodId || !(sel.count > 0)) return false;
  consumeSelected(save);
  return true;
}

// Egg and nest discoveries stay wild until fed and caught, just like wildlife.
function placeFoundAnimal(scene, itemId, sourceId, x, y) {
  const kind = ITEM_BY_ID[itemId]?.base || itemId;
  const id = `found_${sourceId}`;
  const tx = Math.floor(x / scene.tileEdgeM), ty = Math.floor(y / scene.tileEdgeM);
  const row = { id, kind, x, y, tx, ty, raised: true, born: Date.now(),
    favouriteFeeds: 0, shiny: true, pet: false };
  (scene.save.wildAnimals ||= []).push(row);
  const entry = WorldGen.tileCache.get(WorldGen.tileKey(tx, ty));
  entry?.creatures?.push(CreatureSpawns.createOwned('eggs', sourceId, kind, x, y, id, row));
  return row;
}

// ── What sits on the tapped cell ────────────────────────────────────────────
// Resolved ONCE per tap at cell-resolve (ctx.at) for every handler after it:
// the placed fire, scarecrow, magic trap and crop on this level in the WHOLE
// cell (`half`), plus the snapped-centre matches a new placement asks
// (PLACED_EPS_M: set down HERE, not a neighbour's edge). Indexes into the
// save arrays; the one handler that consumes the tap may splice.
const PLACED_EPS_M = 0.1;
function occupantsOf(ctx) {
  return ctx.at || (ctx.at = cellOccupants(ctx.scene, ctx.save, ctx.cwmx, ctx.cwmy));
}
function cellOccupants(scene, save, cwmx, cwmy) {
  const half = scene.cellM / 2, depth = scene.depth ?? 0;
  const at = (list, eps) => PlacedFloor.indexAt(list, cwmx, cwmy, depth, eps);
  return {
    half,
    furnitureIdx: at(save.furniture, half),
    fireIdx: at(save.fires, half),
    scarecrowIdx: at(save.scarecrows, half),
    magicTrapIdx: at(save.magicTraps, half),
    // A surface crop and the cave cell below it share world coords (the GPS
    // mirror), so only this level's crop is here.
    plantedIdx: at(save.planted, half),
    fireHere: at(save.fires, PLACED_EPS_M) >= 0,
    scarecrowHere: at(save.scarecrows, PLACED_EPS_M) >= 0,
    plantedHere: at(save.planted, PLACED_EPS_M) >= 0,
  };
}

// A planter supplies soil without tilling the Home's building floor. Other
// furniture remains an occupied cell for every placement path.
function planterAt(ctx) {
  const record = ctx.save.furniture?.[occupantsOf(ctx).furnitureIdx];
  return furnitureSpec(record?.itemId)?.ability === 'plant' ? record : null;
}

// Gate a feeding action behind a "Feed <food> to the <fauna>?" confirmation.
// `doFeed` performs the actual feed AND must persist its own state: it runs
// asynchronously from the modal callback, after interactTap has already
// returned (so the ctx.dirty → persistSave path no longer applies). When the
// scene can't show the modal (headless/test scene) or we're in TEST_MODE, the
// feed runs immediately so the deterministic test suite stays synchronous.
function confirmFeed(scene, foodId, faunaKind, doFeed) {
  const canModal = typeof scene.showFeedConfirm === 'function'
    && !(typeof window !== 'undefined' && window.__TEST_MODE);
  if (!canModal) { doFeed(); return; }
  scene.showFeedConfirm({ foodId, faunaKind, onConfirm: doFeed });
}

// ─── Cell-bounded tap targeting ──────────────────────────────────────────────
// Ordinary world props own exactly one cell (CLAUDE.md's
// "one cell" sprite rule), so its tap target IS that cell: a tap inside the
// cell hits it, a tap outside never does.
//
// This replaces the old tap-PRECISION disks (REACH_OBJECT_M 3.5 m, house 6 m,
// wild plant 4 m, treasure 7.5 m, …). A disk big enough to cover its own cell
// must be at least the half-diagonal (5 m cell → 3.54 m), and such a disk
// necessarily spills ~1 m into all four neighbours — which is how a tap on the
// empty cell ABOVE a tall tree / turret / market stall still activated it.
// Cell membership can't spill, needs no per-kind tuning, and stays correct if
// CELL_M is ever retuned.
//
// Creatures keep their own hit test (a box matching the DRAWN sprite, see the
// 'creature' handler): they move continuously and are drawn feet-anchored, so
// they don't belong to a cell the way a planted object does. Multi-cell
// buildings also accept their visible roof/wall faces ('building-art') and
// any BUILDING-terrain cell of the footprint ('building-zone').

// Closest item of `layer` whose own cell is the cell the tap landed in, or
// null. "Closest" only breaks ties between items sharing one cell.
// A shipwreck's reserved cells all lead to its single daily shrine interaction.
// Ordinary tall sprites still own only their foot cell.
function itemContainsTapCell(scene, item, tapCell) {
  const own = worldMetersToAbsCell(scene, item.x, item.y);
  if (item.kind === 'grove_shrine' && item._shrineArt === 'shipwreck' && item._shrineExtentCells > 1) {
    const radius = (item._shrineExtentCells - 1) / 2;
    const d = absCellDelta(scene, own.cellIX, own.cellIY, tapCell.cellIX, tapCell.cellIY);
    return Math.abs(d.dx) <= radius && Math.abs(d.dy) <= radius;
  }
  return own.cellIX === tapCell.cellIX && own.cellIY === tapCell.cellIY;
}

function findItemInTapCell(scene, layer, wm, accept) {
  const tapCell = worldMetersToAbsCell(scene, wm.x, wm.y);
  let best = null, bestD2 = Infinity;
  WorldGen.forEachItem(layer, (item) => {
    if (typeof HiddenObjects !== 'undefined' && HiddenObjects.isHidden(scene.save, item)) return;
    if (accept && !accept(item)) return;
    if (!itemContainsTapCell(scene, item, tapCell)) return;
    if (typeof Visibility !== 'undefined' && Visibility.hidden(scene, item.x, item.y, true)) return;
    const d2 = distM2(item.x, item.y, wm.x, wm.y);
    if (d2 < bestD2) { bestD2 = d2; best = item; }
  });
  return best;
}

// Resolve visible architecture to its owning object, even when the roof is
// drawn over another ground cell. Never redirect to a nearby unrelated house.
function buildingTapTarget(scene, sx, sy) {
  const key = typeof Render !== 'undefined' ? Render.buildingHit?.(scene, sx, sy) : null;
  if (!key) return null;
  let target = null;
  WorldGen.forEachItem('objects', o => {
    if (o.id !== key || (!isBuilding(o.kind) && o.kind !== 'temple')) return;
    if (typeof HiddenObjects !== 'undefined' && HiddenObjects.isHidden(scene.save, o)) return;
    if (typeof Visibility !== 'undefined' && Visibility.hidden(scene, o.x, o.y, true)) return;
    target = o;
    return true;
  });
  return target;
}

// Nearest item in a WorldGen layer to (px, py) within reach that passes
// `accept`, or null. Centralizes the bestD2 scan every "tap the closest X"
// handler repeats. `accept` may be omitted to consider all items.
// `reach` is either a fixed radius (m) or a function(item) → radius, so a
// layer with differently-sized items (e.g. a cow vs a chicken) can gate each
// item by its own footprint instead of one flat disk.
function findClosestItem(layer, px, py, reach, accept, offset) {
  let best = null, bestD2 = Infinity;
  WorldGen.forEachItem(layer, (item) => {
    if (accept && !accept(item)) return;
    const r = typeof reach === 'function' ? reach(item) : reach;
    // Optional per-item position offset (metres) — lets a caller test the tap
    // against where an item is DRAWN rather than its logical cell (e.g. a flyer
    // rendered floated north of its ground point). Default: no offset.
    let ix = item.x, iy = item.y;
    if (offset) { const o = offset(item); if (o) { ix += o.dx || 0; iy += o.dy || 0; } }
    const d2 = distM2(ix, iy, px, py);
    if (d2 <= r * r && d2 < bestD2) { bestD2 = d2; best = item; }
  });
  return best;
}

// Shared "too far to reach" guard. Flashes and returns true when (x, y) is
// beyond the player's reach, so callers do `if (tooFar(ctx, x, y)) return 'far';`.
//
// Judges reach by the CELL that (x, y) falls in, via the shared cellInReach
// (coords.js) — the exact same integer cell-index math the lit reach silhouette
// (render.js drawCells) and the cell-resolve tap gate use. This keeps the lit
// area byte-identical to the tappable area for objects/creatures/treasure too.
//
// A Euclidean distance to the cell centre disagreed with the lit cells for
// objects whose world point sits off-centre (a house FOOT, up to ~0.7·cellM),
// so reach is cell-based only. THERE IS ONE REACH GATE: two gates that
// disagree is the bug this avoids.
function tooFar(ctx, x, y) {
  const { scene } = ctx;
  // Reach gate = "is it in a lit cell?" — byte-identical to the on-screen
  // highlight (render.js drawCells / cellInReach). An entity counts as in
  // reach if EITHER its own foot cell is lit OR the cell the player actually
  // TAPPED is lit. The tapped-cell clause is what keeps the highlight honest
  // for tall sprites: a tree/house at the south edge of the reach draws its
  // canopy in a lit cell while its FOOT sits one cell further south (unlit),
  // so a foot-cell-only test flashed "out of reach" on a tap that clearly
  // landed inside the highlighted square. Honour whichever cell the player
  // pointed at — if it's lit, the tap is in reach.
  const foot = worldMetersToAbsCell(scene, x, y);
  if (cellInReach(scene, foot.cellIX, foot.cellIY)) return false;
  if (ctx.wm) {
    const tap = worldMetersToAbsCell(scene, ctx.wm.x, ctx.wm.y);
    if (cellInReach(scene, tap.cellIX, tap.cellIY)) return false;
  }
  scene.flash('Just out of reach.', ctx.sx, ctx.sy);
  return true;
}

// Named terrain-type codes. Mirrors WorldGen.T (the uint8 cell.type enum from
// worldgen.js) so the inline `cell.type === N` comparisons in the handlers
// below read by name instead of by magic integer. Values are identical to the
// shared enum; we snapshot the members interact.js actually compares against.
// (WorldGen is a runtime global — same source these handlers already read
// WorldGen.tileCache / .Z / .forEachItem from.)
const TERRAIN = {
  WATER: WorldGen.T.WATER,                   // 3
  ROAD: WorldGen.T.ROAD,                     // 7
  PATH: WorldGen.T.PATH,                     // 8
  BUILDING: WorldGen.T.BUILDING,             // 9
  ROCK: WorldGen.T.ROCK,                     // 10
  BUILDING_MED: WorldGen.T.BUILDING_MED,     // 11
  BUILDING_LARGE: WorldGen.T.BUILDING_LARGE, // 12
  ROAD_LG: WorldGen.T.ROAD_LG,               // 13
  ROAD_MD: WorldGen.T.ROAD_MD,               // 14
  COMMERCIAL: WorldGen.T.COMMERCIAL,         // 16
  INDUSTRIAL: WorldGen.T.INDUSTRIAL,         // 17
  PIER: WorldGen.T.PIER,                     // 23
  CAVE_FLOOR: WorldGen.T.CAVE_FLOOR,         // 24
  CAVE_WALL: WorldGen.T.CAVE_WALL,           // 25
  CAVE_LAVA: WorldGen.T.CAVE_LAVA,           // 26
  EXCLUSION_ROCK: WorldGen.T.EXCLUSION_ROCK, // 32
  ROCKY_GROUND: WorldGen.T.ROCKY_GROUND,       // 33
  TAR_YARD: WorldGen.T.TAR_YARD,             // 31
};

// Flavor label per NON-TILLABLE terrain code (the 'flavor' handler below).
// Every code in app.js' NON_TILLABLE set needs an entry here: a missing one
// used to fall through to a bare '·', which is what a tap on a COMMERCIAL /
// INDUSTRIAL / ROCK / PIER / cave cell showed — a lone dot with no idea what
// you'd tapped. The '·' is now only a defensive last resort for a terrain
// code that is neither tillable nor listed here.
// The label the `flavor` handler flashes when a tap lands on ground that
// CANNOT BE FARMED. It is the game's only description of the ground itself:
// every proper noun on the map goes through rusticifyName — a school is a
// Hedge School, a restaurant a Tavern — so the earth under it reads in the
// same register, never 'industrial yard' or 'highway'.
//
// Only a selected seed tills (a map tap or its Till & plant action), so
// these lines describe the cell and never phrase themselves as a refused
// till or hoe stroke. Kept to one short sentence: this is a flash
// over a cell, not a paragraph.
// (WATER is carried for completeness only: `fishing` is ordered ahead of
// `flavor` and consumes every water tap, bare-handed included, so that line
// is unreachable in play — it exists because the non-tillable sweep in
// interact_tap.test.js covers every code and a hole would read as a bug.)
// The Nexus zone variant that owns a surface cell (WorldGen.zoneAnchorAt:
// the coverage winner, never a Home, cave or discarded cell), by name.
function zoneVariantNameAt(scene, cell) {
  if ((scene.depth ?? 0) !== 0 || typeof ZoneVariants === 'undefined' || cell?.tx == null) return null;
  const entry = WorldGen.tileCache.get(WorldGen.tileKey(cell.tx, cell.ty)), N = entry?.cellsPerEdge;
  if (!(N > 0) || !(cell.ix >= 0) || !(cell.iy >= 0) || cell.ix >= N || cell.iy >= N) return null;
  const anchor = WorldGen.zoneAnchorAt(entry, cell.iy * N + cell.ix);
  return (anchor && ZoneVariants.pick(anchor)?.name) || null;
}

const TERRAIN_FLAVOR = {
  [TERRAIN.WATER]:          'Open water, cold and deep.',
  [TERRAIN.ROAD]:           'Hard road, packed and worn.',
  [TERRAIN.PATH]:           'A footpath, trodden smooth.',
  [TERRAIN.BUILDING]:       'Someone else\'s floor.',
  [TERRAIN.ROCK]:           'Bare rock. Nothing roots here.',
  [TERRAIN.BUILDING_MED]:   'Someone else\'s floor.',
  [TERRAIN.BUILDING_LARGE]: 'A great hall\'s floor.',
  [TERRAIN.ROAD_LG]:        'A highway, paved wide.',
  [TERRAIN.ROAD_MD]:        'A broad avenue, well laid.',
  [TERRAIN.COMMERCIAL]:     'Flagstoned merchants\' square.',
  [TERRAIN.INDUSTRIAL]:     'A works yard. Gravel and oil.',
  [TERRAIN.PIER]:           'Planking over deep water.',
  [TERRAIN.CAVE_FLOOR]:     'Cave floor, worn smooth.',
  [TERRAIN.CAVE_WALL]:      'Solid rock. A pick opens it.',
  [TERRAIN.CAVE_LAVA]:      'Lava. It burns to stand in.',
  [TERRAIN.TAR_YARD]:       'Oily ground. Nothing roots.',
  [TERRAIN.EXCLUSION_ROCK]: 'Solid bedrock, unbroken.',
  [TERRAIN.ROCKY_GROUND]: 'Rocky ground, loose stone.',
};
// A road cell tapped beside its band (roadUnderTap null) whose ground has no
// line of its own: the grass verge a cell of road only clips.
const ROADSIDE_FLAVOR = 'The verge, just off the road.';

// ── Naming things the player can see ────────────────────────────────────────
// Two helpers behind the till refusal and the plant flash, both here for the
// same reason: a raw INTERNAL ID must never reach the screen (QC_RULES §4).
// cropName resolves a crop/produce id the way every loot toast already does:
// the catalog name first, CROP_NAMES second, and only then a Title-Cased
// version of the id, so an id that slips through still reads as English.
function cropName(id) {
  if (!id) return 'Something';
  const named = (typeof ITEM_BY_ID !== 'undefined' && ITEM_BY_ID[id]?.name)
    || (typeof CROP_NAMES !== 'undefined' && CROP_NAMES[id]);
  if (named) return named;
  return String(id).replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

// What stands in the way of a till, said in the player's words — and, where
// there IS one, the verb that clears it. That second half is the point: the
// old line named the obstacle and stopped, so a player who had just spent
// energy walking to a plot was told "occupied: tree" and left to guess whether
// that was permanent. A tree can be felled and a rock broken; a house cannot,
// and the line says so by offering no verb at all.
const TILL_BLOCKER_LINE = {
  tree:        'A tree — fell it first.',
  fruittree:   'A fruit tree — fell it.',
  mineralrock: 'A rock — break it first.',
  staircase:   'A stairway drops away here.',
  house:       'A building stands here.',
  tower:       'A watchtower stands here.',
  infoboard:   'A notice board stands here.',
  bottle:      'A bottle lies in the sand.',
  gatepost:    'A gate post stands here.',
  // No shrine / trailer rows: no world object has either kind — Home is a
  // `house` (its role is the trailer) and the wizard's tower draws on the
  // shrine art as a house too — so both land on the `house` line above.
};
function tillBlockerLine(o) {
  // NOT the chest's name: a POI name is arbitrary OSM text ('Saint Someone
  // Memorial Library and Reading Room'), and a line with a thirty-character
  // budget cannot interpolate something unbounded. The kind says enough.
  if (o.kind === 'chest') {
    if (typeof isBarrel === 'function' && isBarrel(o)) return `A ${chestLook(o).barrelName} stands here.`;
    if (typeof isBikeRack === 'function' && isBikeRack(o)) return 'A courier\'s post stands here.';
    return 'A chest — open it first.';
  }
  return TILL_BLOCKER_LINE[o.kind] || `${cropName(o.kind)} is in the way.`;
}

// What world object (a wild plant, or a tree / rock / chest / building …)
// stands on the cell centred at (cwmx, cwmy), as the player's line — or null
// when the ground is clear. Spent objects leave their cell unless their
// profile keeps broken art. The one "is something lying here?" scan, shared
// by the till and the campfire.
function groundObjectBlocker(scene, save, cwmx, cwmy, cellHalfM) {
  const spent = spentSets(scene, save);
  const inCell = o => Math.abs(o.x - cwmx) < cellHalfM && Math.abs(o.y - cwmy) < cellHalfM;
  for (const e of WorldGen.tileCache.values()) {
    // What STANDS, as drawn (Render.wildplantView): a picked berry bush stays
    // a bare bush and holds its cell like any other.
    const wp = (e.wildplants || []).map(wp => inCell(wp) && Render.wildplantView(wp, spent)).find(Boolean);
    if (wp) return wp._pickedRemnant ? 'A bush stands here.' : `Pick ${cropName(wp.crop)} first.`;
    const oo = (e.objects || []).find(o =>
      !(isSpent(o, spent) && !(isBarrel(o) && chestLook(o).smashedKey)) && inCell(o));
    if (oo) return tillBlockerLine(oo);
  }
  return null;
}

// Turning a cell's soil ends the regrowth of every cleared wild plant on it
// (SaveState.stopRegrowth), so grass never grows back through the bed.
function stopRegrowthUnder(save, cwmx, cwmy, cellHalfM) {
  for (const e of WorldGen.tileCache.values()) {
    for (const wp of e.wildplants || []) {
      if (Math.abs(wp.x - cwmx) < cellHalfM && Math.abs(wp.y - cwmy) < cellHalfM) SaveState.stopRegrowth(save, wp);
    }
  }
}

// Which ground takes a CAMPFIRE: any open ground — soil, a parking lot, a
// plaza, a cave floor — except water and what floats on it (a pier), lava,
// buildings, cave rock and road cells (WorldGen.isWalkable refuses the road
// tiers; underRoad is the drawn band the terrain under-reports). Wider than
// isTillableCell on purpose: a fire needs no soil.
function isFireGroundCell(cell) {
  const t = cell.type;
  return WorldGen.isWalkable(t) && !cell.underRoad
    && t !== TERRAIN.PIER && t !== TERRAIN.CAVE_LAVA;
}

// GRASSLAND-biome cell types// GRASSLAND-biome cell types (spec §WORLD GENERATION grouping). These till in
// HALF the time (spec §cells: "grassland biome cells till in half the time").
const GRASSLAND_TILL = new Set([
  WorldGen.T.GRASS, WorldGen.T.PARK, WorldGen.T.SCHOOL, WorldGen.T.PLAYGROUND,
  WorldGen.T.PITCH, WorldGen.T.GOLF, WorldGen.T.FARMLAND,
]);

// Covered X marks become visible and tappable together after their rock is mined.
function treasureExposed(treasure, scene, save = scene?.save) {
  return !!treasure && (!treasure.coverRockId
    || (scene?.brokenRockSet || setOf(save?.brokenRocks)).has(treasure.coverRockId));
}

// Grant ONE buried-treasure roll: the pickReward('treasure:default') payout
// with every branch it can take — an item (its stack sized by the roll's
// budget, ChestThemes.quantity; jackpot fanfare on a big hit), a gold sum,
// or the fallback dollar if the pool comes back empty — plus any
// consolation coins the picker paid.
//
// Factored out of the X-mark handler so a monster's rare drop pays the SAME
// table: two copies of this would be two loot pools to retune, and the whole
// point of the drop is that it feels like finding an X.
//   mark       — the glyph the loot flash leads with ('✕' dug up, '💀' off a kill)
//   contextKey — the LOOT_CONTEXTS pool ('treasure:default' unless the caller
//                says otherwise; an elite kill rolls 'treasure:elite')
//   opts       — passed through to pickReward (rollBonus buys tier)
// A context that can roll RELICS (the elite's) comes back as a gear upgrade
// or its cash-out, so those two shapes are handled here too, the way a chest
// handles them: an upgrade auto-equips, a dupe pays half its price.
// Sets no dirty flag and does not persist; the caller owns that.
// What a coin on the ground is worth: its `amount` (a kill's bounty coin,
// app.js _dropBountyCoin), else 1 — every burst / cave coin is a single.
function coinAmount(coin) {
  const n = Math.floor(coin?.amount);
  return n >= 1 ? n : 1;
}

// All ground-coin collectors share removal and the generated-coin ledger.
// The caller batches persistence so a pile can only pay one recipient.
function collectGroundCoin(scene, entry, coin, mercenary = null, sx, sy, save = scene.save) {
  const index = entry.coinDrops.indexOf(coin);
  if (index < 0 || (coin.expiresAt && coin.expiresAt <= Date.now())) return 0;
  entry.coinDrops.splice(index, 1);
  if (coin.seeded) {
    if ((save.foundTreasures || []).includes(coin.id)) return 0;
    (save.foundTreasures ||= []).push(coin.id);
  }
  const amount = coinAmount(coin);
  if (mercenary) {
    const purse = ((save.companionState ||= {}).mercenary ||= {});
    purse.coins = (purse.coins || 0) + amount;
  } else {
    addMoney(save, amount);
    if (typeof scene._popCellNumber === 'function') {
      const cc = worldMetersToAbsCell(scene, coin.x, coin.y);
      scene._popCellNumber(`+${amount}`, UI_GOLD, cc.cellIX, cc.cellIY);
    } else {
      scene.flash(`+${amount}`, sx, sy);
    }
  }
  return amount;
}

// Move every frame around the player's feet, independently of camera peek.
// Cap elapsed time so returning from a suspended tab cannot jump a whole pull.
const COIN_COLLECTION = { maxDeltaMs: 100, pullCellsPerSecond: 1.5, arrivalCells: 0.25, speechMs: 3000 };
function tickGroundCoins(scene, now = Date.now()) {
  const elapsedMs = Math.max(0, Math.min(COIN_COLLECTION.maxDeltaMs,
    now - (scene._lastCoinCollectionAt ?? (now - 1000 / 30))));
  scene._lastCoinCollectionAt = now;
  if (!scene.startWorldM || !scene.playerM || scene.isTooFast?.()) return;
  const radius = Combat.playerDowned(scene.save.energy) ? 0 : Gear.coinMagnetCells(scene.save) * scene.cellM;
  const merc = scene._mercenary;
  const collector = merc && !merc._spent && Combat.hp(merc) > 0 && Companions.active(scene.save, 'mercenary', now)
    ? merc : null;
  if (!radius && !collector) return;
  const px = scene.startWorldM.x + scene.playerM.x, py = scene.startWorldM.y + scene.playerM.y;
  const pc = scene.playerToWorldCell();
  const mercRadius = Companions.KINDS.mercenary.coinPickupCells * scene.cellM;
  let playerCoins = 0, mercCoins = 0;
  eachTile3x3(pc.tx, pc.ty, (tx, ty) => {
    const entry = WorldGen.tileCache.get(WorldGen.tileKey(tx, ty));
    if (!entry?.coinDrops) return;
    for (const coin of [...entry.coinDrops]) {
      if (coin.expiresAt && coin.expiresAt <= now) continue;
      if (collector && Math.hypot(coin.x - collector.x, coin.y - collector.y) <= mercRadius) {
        mercCoins += collectGroundCoin(scene, entry, coin, collector);
        continue;
      }
      const distance = Math.hypot(coin.x - px, coin.y - py);
      if (!radius || distance > radius) continue;
      const step = COIN_COLLECTION.pullCellsPerSecond * scene.cellM * elapsedMs / 1000;
      if (distance <= Math.max(step, COIN_COLLECTION.arrivalCells * scene.cellM)) {
        playerCoins += collectGroundCoin(scene, entry, coin);
      } else {
        coin.x += (px - coin.x) * step / distance;
        coin.y += (py - coin.y) * step / distance;
      }
    }
  });
  if (mercCoins && now >= (scene._mercCoinSpeechAt || 0)) {
    scene.flash('ooh, coins!');
    scene._mercCoinSpeechAt = now + COIN_COLLECTION.speechMs;
  }
  if (playerCoins) scene.updateMoneyDOM?.();
  if (playerCoins || mercCoins) persistSave(scene.save);
}

// FOUND TREASURE (items.js FOUND_TREASURE_CONTEXT, a random chest tier): an
// ordinary treasure roll, announced with the jackpot fanfare and its confetti
// — a find nobody marked on the map is the moment it is.
function grantFoundTreasure(scene, save, sx, sy, mark, tier, headline) {
  grantTreasureRoll(scene, save, sx, sy, mark, FOUND_TREASURE_CONTEXT, { tier });
  scene.flashJackpot?.(1, headline);
}

// `opts.ceremony` ({ kind, header, sub, art, onDismiss }) shows the paid
// reward as a card (scene.showRewardCard) instead of the toast lines below —
// a dug X or an elite's drop. The rest of `opts` is the roll's own
// (rollBonus, tier, classes).
function grantTreasureRoll(scene, save, sx, sy, mark, contextKey = 'treasure:default', opts) {
  const { ceremony, ...rollOpts } = opts || {};
  const reward = pickReward(contextKey, save, undefined, opts ? rollOpts : undefined);
  if (!reward) {
    // Shouldn't happen — context exists — but bail safely if the pool is empty.
    addMoney(save, 1);
    scene.flashLoot(`${mark} → 1`, '#ffe066', 1, null, scene.coinIconEl?.());
    return;
  }
  Rewards.apply(save, reward, scene);
  // Shown by the one presenter: a card under the caller's framing, or the
  // toast led by `mark`. Converted rewards show only the coins received.
  if (!(ceremony && Rewards.present(scene, reward, { extra: ceremony }))) {
    Rewards.present(scene, reward, { mode: 'toast', mark });
  }
  // Consolation coins for steps the picker couldn't apply (a roll bonus
  // with no tier headroom, or brackets on gear). Small gold trickle alongside
  // the main loot — never replaces it.
  if (reward.consolation > 0) {
    scene.flash(`+${reward.consolation}`, sx, sy + 16);
  }
}

// Shared "drop a held item onto an empty tillable cell" path for the
// place-scarecrow / place-rock handlers — they were ~95% identical (same
// tilled/occupied guards, same 0.1m overlap epsilon against save.planted,
// same consume → persist → flash). Differences are passed in:
//   itemId     — the selected inventory id that arms this placement
//   ground     — optional cell predicate (default isTillableCell): which
//                terrain takes this placement
//   energyKey  — optional ENERGY_COST key spent on success (rock costs energy,
//                scarecrow is free); spend failure consumes the tap (returns
//                true) without placing, exactly like the inline version did
//   extraGuard — optional predicate (ctx) ⇒ bool; an additional "already
//                occupied" check beyond the planted-overlap one (scarecrow
//                also rejects an existing scarecrow on the cell)
//   place      — performs the actual placement + persistence side effects
//   flashMsg   — the success flash text
// Returns the handler result (false = not this handler, true = consumed).
function placeOnEmptyCell(ctx, { itemId, energyKey, ground = isTillableCell, extraGuard, place, flashMsg }) {
  const { scene, save, sx, sy, cell, cellKey } = ctx;
  const sel = getSelectedSlot(save);
  const selItem = sel ? ITEM_BY_ID[sel.id] : null;
  if (!(selItem && selItem.id === itemId && (sel.count ?? 0) > 0 &&
        ground(cell) && occupantsOf(ctx).furnitureIdx < 0 && !(PlacedFloor.isSurface(scene.depth) && scene.tilledSet.has(cellKey)) &&
        (!extraGuard || extraGuard(ctx)) && !occupantsOf(ctx).plantedHere)) {
    return false;
  }
  if (energyKey && !scene.spendEnergy(ENERGY_COST?.[energyKey] ?? 0, sx, sy)) return true;
  place(ctx);
  consumeSelected(save);
  ctx.dirty = true;
  scene.buildInventoryDOM();
  scene.flash(flashMsg, sx, sy);
  return true;
}


// A player-placed wildplant (a barricade, wand-sown grass) joins the saved
// overlay save.barricades — every record there is a placed wildplant, its
// `crop` saying which — and the live tile, where PlacedFloor.restoreBarricades
// puts it back after every rebuild. A cleared cell can be filled again: the
// stable cell id starts a new life.
function commitPlacedWildplant(save, entry, piece) {
  const id = piece.id;
  save.picked = (save.picked || []).filter(old => old !== id);
  save.burnedObjects = (save.burnedObjects || []).filter(old => old !== id);
  save.barricades = (save.barricades || []).filter(old => old.id !== id);
  save.barricades.push(piece);
  entry.wildplants = (entry.wildplants || []).filter(old => old.id !== id);
  entry.wildplants.push(WorldGen.makeWildplant(piece.crop, piece.x, piece.y, piece.id, piece));
}

// Ground a wand may sow: surface soil a hoe would take, outdoors, inside the
// 'minor' spawn policy (so never a street surface, water or a building).
function wandSowable(ctx, entry) {
  const { scene, cell, cwmx, cwmy } = ctx;
  if (!PlacedFloor.isSurface(scene.depth) || !isTillableCell(cell) || !entry?.grid) return false;
  if (scene.homeInside?.(cwmx, cwmy)) return false;
  const N = entry.cellsPerEdge, i = cell.iy * N + cell.ix;
  if (WorldGen.isRoadTerrain(entry.grid[i]) || entry.roadMask?.[i]) return false;
  if (WorldGen.variantOwnerAt?.(entry, i) === 'home') return false;
  return WorldGen.isSpawnCell(entry.grid, N, N, cell.ix, cell.iy, WorldGen.spawnOptsOf(entry), 'minor');
}

// Only the open Home interior yields building taps to its furnishings. A
// roof/wall hit from outside keeps the existing architectural priority.
function homeFurnitureTap(ctx, building) {
  const { scene, save, wm } = ctx;
  if (!wm || !scene.homeInside?.() || !scene.homeInside(wm.x, wm.y)
      || (building && building.id !== save.starterShopId)) return false;
  const held = getSelectedSlot(save);
  return !!(held?.count > 0 && furnitureSpec(held.id))
    || PlacedFloor.forDepth(save.furniture, scene.depth)
      .some(o => sameAbsCell(scene, o.x, o.y, wm.x, wm.y));
}

function npcHouseFurnitureTap(ctx, house) {
  const held = getSelectedSlot(ctx.save);
  if (!Furniture.isNpcHouse(ctx.scene, house) || !(held?.count > 0 && furnitureSpec(held.id))) return false;
  if (tooFar(ctx, house.x, house.y)) return 'far';
  const result = Furniture.furnishHouse(ctx.scene, house, held.id);
  if (result.accepted) {
    ctx.dirty = true;
    ctx.scene.buildInventoryDOM();
    if (result.replaced) ctx.scene.flash('Furnished; old item returned.', ctx.sx, ctx.sy);
    else ctx.scene.flash('House furnished.', ctx.sx, ctx.sy);
  } else {
    const msg = result.reason;
    ctx.scene.flash(msg, ctx.sx, ctx.sy);
  }
  return true;
}

function furnitureGround(ctx) {
  const { scene, cell, cwmx, cwmy } = ctx;
  if (cell.underRoad) return false;
  if (scene.homeInside?.(cwmx, cwmy)) return true;
  const entry = WorldGen.tileCache.get(WorldGen.tileKey(cell.tx, cell.ty));
  return !!entry?.grid && WorldGen.isSpawnCell(entry.grid, entry.cellsPerEdge,
    entry.cellsPerEdge, cell.ix, cell.iy, WorldGen.spawnOptsOf(entry), 'minor');
}

function furnitureCellFree(ctx) {
  const { scene, save, cell, cellKey, cwmx: x, cwmy: y } = ctx;
  const at = occupantsOf(ctx), piece = { x, y }, spent = spentSets(scene, save);
  if (at.furnitureIdx >= 0 || at.fireIdx >= 0 || at.scarecrowIdx >= 0
      || at.magicTrapIdx >= 0 || at.plantedIdx >= 0) return false;
  if (PlacedFloor.isSurface(scene.depth) && scene.placedRockSet?.has(cellKey)) return false;
  if (PlacedFloor.isSurface(scene.depth) && save.homeFirepit
      && SpawnOwnership.overlaps(scene, piece, save.homeFirepit)) return false;
  const entry = WorldGen.tileCache.get(WorldGen.tileKey(cell.tx, cell.ty));
  if (typeof Traps !== 'undefined' && Traps.trapAt(entry, cell.ix, cell.iy)) return false;
  const host = scene.homeInside?.(x, y) ? save.starterShopId : null;
  const occupied = o => !(host && o.id === host && isBuilding(o.kind))
    && !isSpent(o, spent) && SpawnOwnership.overlaps(scene, piece, o);
  if (['objects', 'wildplants', 'extraTreasures', 'parkingTreasures'].some(list =>
    WorldGen.forEachItem(list, occupied))) return false;
  if (entry?.treasure && occupied(entry.treasure)) return false;
  return ![save.fruittrees, save.barricades].some(list =>
    PlacedFloor.forDepth(list, scene.depth).some(occupied));
}


// Is this tapped cell one of the starter pond's four? save.starterPondAt is
// the pond's top-left cell centre; the pond is 2x2 on its own tile's grid.
function inStarterPond(scene, cell) {
  const at = scene.save?.starterPondAt;
  if (!at || (scene.depth || 0) !== 0) return false;
  const tl = worldMetersToTileCell(scene, at.x, at.y);
  if (tl.tx !== cell.tx || tl.ty !== cell.ty) return false;
  const dx = cell.ix - tl.ix, dy = cell.iy - tl.iy;
  return dx >= 0 && dx <= 1 && dy >= 0 && dy <= 1;
}

// The road a tap actually lands on (StreetVariants.roadAtPoint), read at the
// tap's own point inside its cell rather than for the whole cell: a cell a
// band only clips, or that two ways cross, answers by where the finger fell.
// { tier, row } on a band, null on the ground beside every band, undefined
// when the tap or the tile has no geometry to test (the cell then decides).
// Cached on the ctx: the road-repair offer and the flavor line share it.
function roadUnderTap(ctx) {
  if ('_roadUnderTap' in ctx) return ctx._roadUnderTap;
  const { scene, wm, cell } = ctx;
  let under;
  if (wm && cell && scene.startWorldM && typeof worldMetersToTilePx === 'function') {
    const p = worldMetersToTilePx(scene, wm.x, wm.y), f = tilePxToTileCellF(scene, p.x, p.y);
    if (f.tx === cell.tx && f.ty === cell.ty && Math.floor(f.cx) === cell.ix && Math.floor(f.cy) === cell.iy) {
      under = StreetVariants.roadAtPoint(WorldGen.tileCache.get(WorldGen.tileKey(cell.tx, cell.ty)), f.cx, f.cy);
    }
  }
  return (ctx._roadUnderTap = under);
}

const TAP_HANDLERS = [
  // -1) Work-progress guard — any tap while a chop/break is in progress cancels it.
  // Ignore taps in the first 150ms after start so the same tap that LAUNCHED
  // the progress wheel can't be re-dispatched a frame later and immediately
  // cancel it (a real risk on double-tap or held-pointer interactions).
  { name: 'work-progress', try: (ctx) => {
    if (ctx.scene._wreckRepair) return true;
    const wp = ctx.scene._workProgress;
    if (!wp) return false;
    // An AUTO-engaged sword fight (combat.js / app.js _combatTick) is not an
    // action the player started, so it must not eat their taps: fall through
    // and let the tap do whatever it was going to do. Without this, walking
    // past a slime would swallow every tap until the slime was dead.
    if (wp.auto) return false;
    if (performance.now() - (wp.startT || 0) < 150) return true;   // swallow, don't cancel
    ctx.scene.abortWorkProgress();   // refund any up-front energy — bailing costs nothing
    return true;
  }},

  // The covering square is the first interaction, even when a flower, chest
  // or treasure shares its cell. Delegate to the ordinary harvest transaction.
  { name: 'grass-cover', try: (ctx) => {
    if (ctx.building) return false;
    const previous = ctx.grassOnly;
    ctx.grassOnly = true;
    try { return TAP_HANDLERS.find(h => h.name === 'wildplant').try(ctx); }
    finally {
      if (previous === undefined) delete ctx.grassOnly;
      else ctx.grassOnly = previous;
    }
  }},

  // The first direct tap uncovers a concealed object; a later tap performs
  // its normal interaction. Camera peek and nearby cell taps reveal nothing.
  { name: 'concealed', try: (ctx) => {
    const {scene,wm}=ctx;
    if (ctx.building || typeof HiddenObjects === 'undefined') return false;
    const tapCell=worldMetersToAbsCell(scene,wm.x,wm.y);
    let found=null;
    const inspect=o=>{
      if (!found && (o.concealed || o.revealOnCell) && HiddenObjects.isHidden(scene.save,o)
          && (o.depth || 0)===(scene.depth || 0) && itemContainsTapCell(scene,o,tapCell)) found=o;
    };
    WorldGen.forEachItem('objects',inspect);
    if (!found) WorldGen.forEachItem('wildplants',inspect);
    if (!found) for(const o of HiddenObjects.saved(scene)) inspect(o);
    if (!found || !treasureExposed(found,scene)
        || typeof Visibility !== 'undefined' && Visibility.hidden(scene,found.x,found.y,true)) return false;
    if (tooFar(ctx,found.x,found.y)) return 'far';
    return HiddenObjects.reveal(scene,found,wm);
  }},

  // (Eat-by-tapping-the-player and the honey/book/potion/sapphire tap-on-feet
  // gestures removed — the persistent Eat and consumable Use buttons below the
  // inventory bar (syncEatButton / syncConsumableButton in app.js) cover those
  // affordances now, and the tap-on-feet variants were easy to trigger
  // accidentally while trying to till / plant under the player's own cell.)

  // 0) Treasure mark — tap the cell the X is drawn on to dig it up. The X is a
  // ~10 px mark sitting well inside one cell, so its own cell is the target
  // (it used to be a 7.5 m disk — a cell and a half of slop in every
  // direction, which dug up treasure from cells away from the mark).
  { name: 'treasure', try: (ctx) => {
    if (ctx.building) return false;
    const { scene, save, wm, sx, sy } = ctx;
    const found = new Set(save.foundTreasures || []);
    const tryClaim = (tr) => {
      if (!treasureExposed(tr, scene, save) || found.has(tr.id)
          || (typeof HiddenObjects !== 'undefined' && HiddenObjects.treasureHidden(save, tr)
            && !(typeof Starter !== 'undefined' && Starter.isTrailTreasure(scene, tr)))) return false;
      if (!sameAbsCell(scene, wm.x, wm.y, tr.x, tr.y)) return false;
      if (tooFar(ctx, tr.x, tr.y)) return 'far';
      save.foundTreasures = [...found, tr.id];
      // ONE find, paid on the spot — no pick (the road ladder's pick is the
      // only "several finds, keep one"). Underground the roll takes the cave
      // skew (app.js digTreasureOpts).
      // A mark that carries its own rollBonus (a hedgerow close's hoard —
      // StreetVariants.dress) pays that many extra roll steps on top.
      const dig = scene.digTreasureOpts?.();
      grantTreasureRoll(scene, save, sx, sy, '✕', treasureContextFor(tr),
        { ...(dig || {}), ...(tr.rollBonus > 0 ? { rollBonus: tr.rollBonus } : {}),
          ceremony: { kind: 'treasure', header: 'X marks the spot', art: 'treasure_dig',
            sub: 'You uncover a buried treasure.' } });
      ctx.dirty = true;
      return true;
    };
    for (const entry of WorldGen.tileCache.values()) {
      const r1 = tryClaim(entry.treasure);
      if (r1 === true || r1 === 'far') return r1;
      if (entry.parkingTreasures) for (const tr of entry.parkingTreasures) {
        const r = tryClaim(tr);
        if (r === true || r === 'far') return r;
      }
      if (entry.extraTreasures) for (const tr of entry.extraTreasures) {
        const r = tryClaim(tr);
        if (r === true || r === 'far') return r;
      }
    }
    return false;
  }},

  // 0b) A coin. INSTANT BEATS WORKABLE (owner, Sep 2026): a tap that can
  // be paid on the spot wins over one that would start a work wheel on the
  // same cell — a coin lying on a rock, a tuft or beside an animal is picked
  // up, not mined, pulled or caught. So the coin sits above the creature and
  // wild-plant handlers, next to the X mark (also instant).
  { name: 'coindrop', try: (ctx) => {
    if (ctx.building) return false;
    const { scene, save, wm, sx, sy } = ctx;
    let bestEntry = null, bestIdx = -1, bestD2 = Infinity;
    // Scan the 3×3 tile neighbourhood around the player (same set the
    // renderer walks) — coins only live in loaded tiles.
    const pc = scene.playerToWorldCell();
    for (let dty = -1; dty <= 1; dty++) {
      for (let dtx = -1; dtx <= 1; dtx++) {
        const entry = WorldGen.tileCache.get(WorldGen.tileKey(pc.tx + dtx, pc.ty + dty));
        if (!entry || !entry.coinDrops) continue;
        const now = Date.now();
        for (let i = 0; i < entry.coinDrops.length; i++) {
          const c = entry.coinDrops[i];
          if (c.expiresAt && c.expiresAt <= now) continue;
          if (typeof Visibility !== 'undefined' && Visibility.hidden(scene, c.x, c.y)) continue;
          if (!sameAbsCell(scene, wm.x, wm.y, c.x, c.y)) continue;
          // Distance only picks a winner among coins sharing the tapped cell.
          const d2 = distM2(c.x, c.y, wm.x, wm.y);
          if (d2 < bestD2) { bestD2 = d2; bestEntry = entry; bestIdx = i; }
        }
      }
    }
    if (!bestEntry) return false;
    // Player-reach gate — the cell test above is tap PRECISION (did you hit
    // the coin?); without this a coin in a neighbour tile but outside the lit
    // reach indicator could be grabbed (QC §7).
    const coin = bestEntry.coinDrops[bestIdx];
    if (tooFar(ctx, coin.x, coin.y)) return 'far';
    collectGroundCoin(scene, bestEntry, coin, null, sx, sy, save);
    ctx.dirty = true;   // money changed — persist
    return true;
  }},

  // Visible walls and roofs own the tap before anything on the ground behind
  // them. Resolve the exact owner through the normal interaction registry.
  { name: 'building-art', try: (ctx) => {
    const o = ctx.building;
    if (!o) return false;
    const furnishing = npcHouseFurnitureTap(ctx, o);
    if (furnishing) return furnishing;
    if (homeFurnitureTap(ctx, o)) return false;
    if (tooFar(ctx, o.x, o.y)) return 'far';
    return runInteractable(ctx, o);
  }},

  // Creature taps use drawn sprite bounds. Favourite food prepares a wild
  // individual for catching; owned animals open their individual pet menu.
  { name: 'creature', try: (ctx) => {
    const { scene, save, wm, sx, sy } = ctx;
    // Every creature is drawn FEET-ANCHORED (setOrigin(0.5, 0.9) in render.js),
    // so its visible BODY sits well ABOVE the logical ground point (c.x, c.y) —
    // a cow's body tops out ~0.75 cell north of its feet, a chicken's ~0.6. A
    // tap disk centred on the foot therefore misses the body the player is
    // actually pointing at and the tap falls through to the cell handler, which
    // tills the tile UNDER the animal — the reported "tapping an animal/slime
    // hits the tile below it" bug.
    //
    // Fix: accept a tap anywhere inside the sprite's DRAWN box instead of a
    // foot disk. Vertically the box is the kind's VISIBLE art —
    // SpriteLayout.creatureTapSpanPx, read off CREATURE_ART (scale, foot,
    // float, trimmed minY/maxY, the hop peak; a giant through creatureArt),
    // the one row the renderer draws from — so the tappable area is the body
    // on screen for tall sprites (cow/deer), floated ones (crow/butterfly) and
    // hopping ones (slimes, goblins). It was a second hand table here that had
    // drifted from the art; one table both sides read. Horizontally it's a
    // per-kind half-width (HALF_W): tap FORGIVENESS, not art — the row carries
    // no horizontal trim — scaled with a giant like the drawn body.
    // Metres per screen pixel: one cell is scene.cellM metres and
    // scene.cellPx (app.js CELL_PX) pixels.
    const px2m = scene.cellM / scene.cellPx;
    const TAP_PAD_M = 4 * px2m;           // extra touch forgiveness around every creature
    const UNDER_FEET_PAD_M = 0.3;          // a little grace below the art's bottom row
    // Bodies sit off the cell grid, so their whole padded box is grown a
    // touch about the drawn centre: a moving target is harder to hit.
    const TAP_GROW = 1.1;
    // Per-kind horizontal grab half-width (m).
    const HALF_W = {
      npc: 1.8, cow: 2.4, deer: 2.0, dog: 1.8, cat: 1.7, crow: 1.7,
      chicken: 1.5, crab: 1.5, sea_turtle: 1.5, rabbit: 1.4, butterfly: 1.4, gull: 1.7, raven: 1.7, horse: 2.2, boar: 1.7,
      slime: 2.0, cave_slime: 2.0, fire_slime: 2.0, goblin: 2.0, goblin_archer: 2.0, goblin_trapper: 2.0, purple_slime: 1.4,
    };
    // Closest tappable creature whose DRAWN box contains the tap. Rank by
    // distance to the body CENTRE so the most on-target animal wins overlaps.
    let target = null, bestD2 = Infinity;
    // Heading-up turns the map but keeps every sprite upright on screen, so the
    // body rises toward screen-up, not world north: measure the tap in that frame.
    const upright = (x, y) => typeof HeadingUp !== 'undefined' ? HeadingUp.toScreenVec(scene, x, y) : { x, y };
    EnemySpawns.refreshHomeFauna(scene, false);
    WorldGen.forEachItem('creatures', (c) => {
      if (save.caught.includes(c.id) || Combat.isConcealed(c) || !EnemySpawns.surfaceActive(scene, c)) return;
      // A SUMMONED ally (the spirit raven) is not a tap target: nothing to
      // catch, tame, feed or pet — a tap goes through it to whatever is there.
      if (SpriteLayout.isSummoned(c.kind)) return;
      // A variant monster is its base kind's art scaled by the same ratio the
      // renderer draws it with (creatureArt: GIANT_ART_SCALE times the row's
      // own artScale), so the tappable area stays the drawn body.
      const bk = SpriteLayout.baseKind(c.kind);
      // A softened lair guard is drawn smaller (creatureInstScale), so its
      // tap box shrinks with it.
      const inst = SpriteLayout.creatureInstScale(c);
      const gMul = SpriteLayout.creatureScale(c.kind) / SpriteLayout.creatureScale(bk) * inst;
      const span = SpriteLayout.creatureTapSpanPx(c.kind, inst)
        || SpriteLayout.creatureTapSpanPx('chicken', inst);
      const bodyCY = (span.top + span.bottom) / 2 * px2m;   // drawn centre
      const grow = y => bodyCY + (y - bodyCY) * TAP_GROW;
      const halfW = (HALF_W[bk] ?? 2.0) * gMul + TAP_PAD_M;
      const topY = grow(span.top * px2m - TAP_PAD_M);                         // crown (or hop peak)
      const botY = grow(span.bottom * px2m + UNDER_FEET_PAD_M + TAP_PAD_M);   // under the feet
      const tap = upright(wm.x - c.x, wm.y - c.y);           // from the foot, screen-aligned
      if (Math.abs(tap.x) > halfW * TAP_GROW) return;
      if (tap.y < topY || tap.y > botY) return;
      if (typeof Visibility !== 'undefined' && Visibility.hidden(scene, c.x, c.y)) return;
      const ddx = tap.x, ddy = tap.y - bodyCY;
      const d2 = ddx * ddx + ddy * ddy;
      if (d2 < bestD2) { bestD2 = d2; target = c; }
    });
    if (!target) return false;
    // Player-reach gate (the same lit-cell tooFar test as treasure/wildplant/object
    // and the lit reach indicator). The sprite-box test above is tap-
    // forgiveness measured from the TAP point, not the player — without this a
    // visible-but-out-of-reach animal could be caught/fed by tapping it. Keeps
    // the lit-area ⇔ tap-accept invariant (QC §7). Gated on the FOOT cell
    // (target.x, target.y) so reach matches the lit highlight, not the body.
    if (tooFar(ctx, target.x, target.y)) return 'far';
    if (target.kind === 'npc') { NPC.interact(scene, target, sx, sy); return true; }
    if (Pirates.isPirate(target) && Pirates.present(scene, target)) return true;

    const isTame = Combat.isTame(target);
    const sel = getSelectedSlot(save);
    const held = sel && (sel.count ?? 0) > 0 ? sel.id : null;
    // ITS FAVOURITE (items.js favouriteItems: an animal's food, an enemy's
    // tier gem): what it accepts. Anything else is refused and KEPT.
    const likes = !!held && Pets.likes(target, held);
    const producerMeal = held && ITEM_BY_ID[held]?.crop
      && ITEM_BY_ID[held]?.kind === 'produce' && !!SpriteLayout.creatureProduce(target.kind);
    // A GOLDEN BERRY, offered (CONSUMABLE_SPEC `charmsFoe`): an enemy takes
    // the `charm` status for charmFeedMs — a minute less its tier squared in
    // seconds (Combat.applyCharm: it fights beside you, and does not flee
    // the net); a wild animal takes the calm of the same length. A kind too
    // high to charm, or a pet, keeps the berry.
    if (!isTame && CONSUMABLE_SPEC[held]?.charmsFoe) {
      const ms = charmFeedMs(target.kind);
      const took = ms > 0 && (Combat.isEnemy(target) ? Combat.applyCharm(target, Date.now(), ms) : Combat.calm(target, ms));
      if (took) {
        consumeSelected(save);
        scene.buildInventoryDOM();
        persistSave(save);
        scene.flash(`Charmed — ${Math.round(ms / 1000)} s`, sx, sy);
        return true;
      }
    }
    // A POISONBERRY, offered: an enemy or a pet eats it and takes the poison
    // the player would (CONSUMABLE_SPEC `feedsFoe` — Combat.poison, the
    // Poison Flask's minute; a pet's bites come off its HP as an ally's).
    // Ahead of the pet menu and a farm animal's produce meal, which would
    // otherwise take it. Spent whether or not it was already poisoned.
    if ((isTame || Combat.isEnemy(target)) && CONSUMABLE_SPEC[held]?.feedsFoe
      && CONSUMABLE_SPEC[held].condition === 'poison') {
      Combat.poison(target, performance.now(), 'player');
      consumeSelected(save);
      scene.buildInventoryDOM();
      persistSave(save);
      return true;
    }
    if (isTame && (likes || !producerMeal)) {
      if (likes) {
        const food = held;
        confirmFeed(scene, food, target.kind, () => {
          const now = getSelectedSlot(save);
          if (now?.id !== food || !(now.count > 0) || !Pets.feed(save, target, food)) return;
          consumeSelected(save);
          scene.buildInventoryDOM();
          persistSave(save);
          if (ITEM_BY_ID[food]?.petFood) scene.presentPetPleased(target.id, food);
          else scene.flashLoot('Favourite food: full energy', UI_GREEN, 1, food);
        });
      } else scene.presentPetMenu(target.id);
      return true;
    }
    // THE SUGAR POTION, offered: a wild animal takes it and stays put (the
    // `calm` status — Combat.calm refuses a foe, and the potion is kept).
    if (!isTame && held === 'sugar_potion' && Combat.calm(target, CONSUMABLE_SPEC.sugar_potion.durationMs)) {
      consumeSelected(save);
      scene.buildInventoryDOM();
      persistSave(save);
      scene.flash('Calm — it will not run', sx, sy);
      return true;
    }
    // THE CATCH (owner, Oct 2026): GIVING a wild animal or an enemy its
    // favourite starts the attempt — nothing is prepared beforehand. The
    // favourite is given (spent) as the wheel starts; the difficulty is the
    // creature's current HP (Pets.catchMs); it bolts for the edge
    // of your reach the whole time (startCatchProgress' flee) and the
    // attempt fails if it gets out. While it runs you do not fight
    // (app.js: no auto-fire, no throw) and it is nobody's enemy
    // (Combat.isEnemy: _beingCaught), so nothing else finishes it first.
    if (!isTame && likes && Pets.catchable(target)) {
      if (Pets.ownedKind(save, target.kind)) {
        scene.flash('Release this species first', sx, sy);   // refused: the item is kept
        return true;
      }
      const catchCost = effectiveCatchCost(save.relics);
      if (catchCost && !scene.spendEnergy(catchCost, sx, sy)) return true;
      const victim = target;
      consumeSelected(save);
      scene.buildInventoryDOM();
      persistSave(save);
      // The chicken has its own first-attempt story; other catches use the
      // net story. After the spend, so an unaffordable attempt tells neither.
      scene._catchStory?.(victim);
      scene.startCatchProgress(victim, Pets.catchMs(save, victim), () => {
        if (Pets.canCatch(save, victim) && !(save.caught || []).includes(victim.id)) scene.catchCreature(victim, sx, sy);
      }, () => {
        // On the cell the creature escaped FROM (where it stands now).
        scene.flashAtWorld('🏃 it got away', victim.x, victim.y);
      }, 'net', catchCost);
      return true;
    }

    // A rose befriends an enemy temporarily; it does not make it catchable.
    // A foe goes by its roster name ("Green Slime"), not its pet item's.
    const foeName = (k) => EnemyRoster.get(k)?.name || itemName(k);
    if (Combat.isCharmed(target)) {
      scene.flash(foeName(target.kind), sx, sy);
      return true;
    }

    // Enemy taps do not choose a melee target. The combat tick continuously
    // selects the closest foe in weapon reach. A tap names the foe and what
    // it would take to catch it; any other item held is refused and kept.
    if (Combat.isEnemy(target)) {
      // The default tier gem is named; an explicit favourite on an enemy kind
      // (the slimes' sapphire) stays the Book's riddle, so the tap names only the foe.
      const sp = Pets.species(target.kind);
      const fav = Pets.catchable(target) && !favouriteOverride(sp) ? favouriteItems(sp)[0] : null;
      scene.flash(fav ? `${foeName(target.kind)}\nLoves ${itemName(fav)}` : foeName(target.kind), sx, sy);
      return true;
    }

    const selItem = sel ? ITEM_BY_ID[sel.id] : null;
    const isEdible = sel && (typeof FOOD_ENERGY !== 'undefined') && (sel.id in FOOD_ENERGY);
    const isPlantProduce = selItem && selItem.kind === 'produce' && !!selItem.crop;
    // HUNTING — GAME, which is every wild animal (SpriteLayout.isGame reads
    // the one creature table, so what may be hunted is written beside what
    // that kill drops instead of in a set of its own here). HUNTED BY
    // DEFAULT (owner, Oct 2026): a tap with nothing in hand, or anything
    // that is not food, hunts it. Its favourite in hand is the catch above;
    // plant produce feeds a producer (below); any other food is refused
    // (below). A pet of any kind opens its individual menu above.
    if (!isTame && SpriteLayout.isGame(target.kind) && !likes && !producerMeal && !isEdible
        && Gear.activeWeapon(save)) {
      const r = save.relics || {};
      // ONE TOOL TAKES ANIMALS: the BUG NET. Weapons fight ENEMIES
      // (combat.js); the net takes GAME and livestock alike, on the same slot
      // the catch wheel below already uses.
      // The net uses the shared spec tool ladder via toolDurationMs (wood 4s …
      // frost .3s). No net = tier 0 (bare hands): 9s — slow but always possible.
      // Named plainly, not `r.bugnet ? 'net' : null`: toolDurationMs already
      // answers an unowned slot with the bare-handed rung, and the wheel's tool
      // badge answers "you own no net, so wear none" in _setWorkProgressIcon —
      // the one place that test lives.
      const netSlot = 'net';
      const durMs = toolDurationMs(r, netSlot);
      // Rare shiny fauna have DOUBLE HP — the work wheel takes twice as long,
      // so a shiny crow/deer is markedly tougher to bring down than its plain
      // kind. (Enemies never reach here, and neither slimes nor monsters ever
      // go shiny, so this is a crow/deer rule outright now.)
      const hpMul = target.shiny ? 2 : 1;
      // Dragon Powder: 2× attack damage → the kill wheel finishes in half the
      // time during the 1-minute dragon form (see useDragonPowder in app.js).
      const dmgMul = (typeof scene.isDragonActive === 'function' && scene.isDragonActive()) ? 0.5 : 1;
      const victim = target;
      // The kill payload (drops, bounty, quest tick, shiny fanfare) is shared
      // with the combat wheel and with a killing bow/staff shot — it lives on
      // the scene as resolveDefeat so all three routes pay out identically.
      scene.startWorkProgress(victim.x, victim.y, () => scene.resolveDefeat(victim),
        durMs * hpMul * dmgMul, 0, netSlot, victim);   // track the victim → hunt aborts if it flees out of reach
      // A hunted crow retreats in full — the same departure a fed crow makes
      // — but on its OWN rhythm: it finishes the perch it is sitting and
      // leaves on its next launch, so the wheel races the perch the crow had
      // left when you tapped (creature_ai.js CROW_DEPART_HOP: a wood net at
      // point blank is a coin flip, decided by timing).
      if (victim.kind === 'crow') scene._crowDepart?.(victim, performance.now(), 'hunted');
      // A hunted deer bolts as any near player spooks it (its row's `flee`);
      // it never fights back, and the wheel fails if it runs out of reach.
      return true;
    }
    // Plant produce gives the species yield on its per-animal cooldown.
    //
    // Per-creature production cooldown: each chicken / cow only yields once
    // per ANIMAL_INTERACTION.produceCooldownMs. The last-yield timestamp lives on
    // the creature object as `_lastProduceT` (epoch ms, NOT performance.now
    // — must survive save reloads + tile re-rasterise). The save also
    // persists save.lastProduce[id] so the timer survives across reloads:
    // creature objects are re-spawned each tile load and lose any in-memory
    // _lastProduceT, but the save-side mirror is read back below.
    const ANIMAL_INTERACTION = SpriteLayout.ANIMAL_INTERACTION;
    if (sel && isPlantProduce && (sel.count ?? 0) > 0) {
      // WHAT A FED FARM ANIMAL GIVES, and what it is called having given it,
      // are one row of the creature table (`produce`) — so "is this a
      // producer" above, the item here and the verb below can't disagree.
      const produce = SpriteLayout.creatureProduce(target.kind);
      const yieldId = produce ? (target.shiny && produce.shinyItem || produce.item) : null;
      if (yieldId) {
        const now = Date.now();
        const lastT = Ledger.until(save.lastProduce, target.id) || target._lastProduceT || 0;
        if (now - lastT < ANIMAL_INTERACTION.produceCooldownMs) {
          // Still on cooldown — refuse without consuming the produce. Bail
          // before the confirm dialog so we don't ask about a feed that can't
          // happen yet. The one refusal shape (Macros.waitLine).
          const verb = produce.verb;
          scene.flash(Macros.waitLine(`Already ${verb}`, ANIMAL_INTERACTION.produceCooldownMs - (now - lastT)), sx, sy);
          return true;
        }
        const feedId = sel.id;
        const doFeed = () => {
          if (!consumePetFood(save, target, feedId)) return;
          const yieldN = 1;
          scene.addToInv(yieldId, yieldN);
          scene.buildInventoryDOM();
          scene.flashLoot(`+${yieldN} ${itemName(yieldId)}`, '#a7ffb0', 1, yieldId);
          // Stamp the cooldown on the creature (in-memory) AND in the save
          // (survives tile reload + game restart). Re-read the clock here since
          // the confirm dialog may have sat open for a while.
          const stamp = Date.now();
          target._lastProduceT = stamp;
          Ledger.stamp(save, 'lastProduce', target.id, stamp, stamp, ANIMAL_INTERACTION.produceCooldownMs);
          persistSave(save);
        };
        confirmFeed(scene, feedId, target.kind, doFeed);
        return true;
      }
    }
    // Any other food: refused, and KEPT (an entity that will not take an item
    // never costs it).
    if (held && isEdible) {
      scene.flash('🤢 Not its favourite', sx, sy);
      return true;
    }
    if (isTame) { scene.presentPetMenu(target.id); return true; }
    // A wild one without its favourite in hand: say what it wants.
    if (Pets.catchable(target)) {
      const sp = Pets.species(target.kind);
      // A foe kind's explicit favourite (the slimes' sapphire) is never named.
      if (EnemyRoster.get(sp) && favouriteOverride(sp)) { scene.flash(foeName(target.kind), sx, sy); return true; }
      const food = target.kind === 'chicken' ? 'a seed' : itemName(favouriteItems(sp)[0] || 'favourite food');
      scene.flash(Pets.ownedKind(save, target.kind) ? 'Release this species first' : `Offer ${food} to catch it`, sx, sy);
    }
    return true;
  }},

  // A selected kit dismantles one obstacle before its normal axe-work tap.
  { name: 'disarm-obstacle', try: (ctx) => {
    const { scene, save, wm } = ctx;
    const sel = getSelectedSlot(save);
    if (!(sel?.id === 'trap_disarm_kit' && sel.count > 0)) return false;
    const spent = spentSets(scene, save);
    const accepts = o => isTrapKitObstacle(o) && !isSpent(o, spent);
    const o = findItemInTapCell(scene, 'wildplants', wm, accepts)
      || findItemInTapCell(scene, 'objects', wm, accepts);
    if (!o) return false;
    if (tooFar(ctx, o.x, o.y)) return 'far';
    save.picked = [...(save.picked || []), o.id];
    // Re-evaluate slowing immediately, including while standing on the piece.
    scene._streetFeetKey = null;
    scene._tickStreetFeet?.();
    finishTrapKit(ctx, o.kind === 'stakes' ? 'Spikes removed' : 'Barricade removed');
    return true;
  }},

  // 1a) Pick the unpicked wild plant standing in the TAPPED CELL. Tall flora
  // (shrubs, long grass) draw above their cell, but only the cell they're
  // rooted in picks them.
  { name: 'wildplant', try: (ctx) => {
    const { scene, save, wm, sx, sy } = ctx;
    const pickedSet = new Set([...(save.picked || []), ...(save.burnedObjects || [])]);
    // A TIDE pickup (src/scenic.js) is the day's: it answers through the one
    // spent predicate (isSpent — on the waterline today, not taken today).
    const tideSets = spentSets(scene, save);
    const bestWp = findItemInTapCell(scene, 'wildplants', wm,
      (wp) => (!ctx.grassOnly || WorldGen.isGrassCover(wp))
        && ((!isSpent(wp, tideSets) && (wp.tide || !pickedSet.has(wp.id)))
          || !!wildplantRemnant(wp, tideSets)));
    if (bestWp) {
      const wp = wildplantRemnant(bestWp, tideSets) || bestWp;
      if (tooFar(ctx, wp.x, wp.y)) return 'far';
      const rule = wildplantRule(wp.crop);
      if (rule?.unpickable) { scene.flash('Cannot pick this up.', sx, sy); return true; }
      const reqRelic = wildplantWorkRelic(wp.crop);
      // What this wild plant DOES — what it drops, whether it hides a bonus,
      // which relic times its wheel and what that wheel costs — is one table
      // in items.js (WILDPLANT_RULES), read through the accessors below.
      // Some wild crops require physical work to harvest, mirroring their
      // hard-object cousins:
      //   rubble    (stone debris) → pickaxe relic speeds up rock-breaking work
      //   shrub     (woody bush)   → axe relic speeds up chop work
      // Both use the relic's tool ladder; the plant rule can shorten bare-hand
      // work (5s for shrubs, versus the usual 9s). Other wildplants
      // (rainberry, pairy, nut, longgrass …) stay instant.
      const award = () => {
        const current = spentSets(scene, save);
        if (wp._pickedRemnant ? !wildplantRemnant(bestWp, current) : isSpent(wp, current)) return false;
        // Re-check picked at callback time. The work wheel runs async — if a
        // save reload or some other path already marked this wp.id as picked
        // between handler start and callback fire, awarding again would dupe.
        // A TIDE pickup is written to the DAY LEDGER (Macros.markToday), never
        // save.picked: it is back on the waterline another day.
        // A shaking bush has a stable occupant; only one fifth hide a baby. Before
        // the pick is written: with no room in the bag for it the bush stays
        // standing, unpicked, to be chopped again once there is.
        const nest = !wp._pickedRemnant && isNestBush(wp.crop, wp.id) ? nestBushContents(wp.id) : null;
        const babyId = nest?.type === 'baby' ? nest.item : null;
        if (wp._pickedRemnant) {
          save.chopped = [...(save.chopped || []), wp.id];
          if (save.grassRegrowth) delete save.grassRegrowth[wp.id];
        } else if (wp.tide) {
          Macros.markToday(save, wp.id);
        } else {
          if (save.picked.includes(wp.id) || (save.burnedObjects || []).includes(wp.id)) return false;
          save.picked = [...save.picked, wp.id];
          SaveState.rememberClearedGrass(save, wp, Date.now(), Math.random,
            typeof Weather !== 'undefined' ? Weather.coldGrassPauseMs(scene) : 0);
        }
        const rewards = wildplantRewards(wp.crop);
        const outId = rewards[0].id;
        for (const reward of rewards) scene.addToInv(reward.id, reward.qty);
        const hiddenItem = WorldGen.isGrassCover(wp) ? wildplantHiddenItem(wp.crop, wp.id) : null;
        if (hiddenItem) scene.addToInv(hiddenItem, 1);
        let bonus = hiddenItem ? ` ✨${itemName(hiddenItem)}` : '';
        const treasure = !wp._pickedRemnant && wildplantTreasure(wp.crop);
        if (treasure && Math.random() < treasure.chance) {
          if (treasure.coins) {
            addMoney(save, treasure.coins);
            bonus += ` ✨${treasure.coins} coin`;
          } else {
            scene.addToInv(treasure.bonus, 1);
            bonus += ` ✨${itemName(treasure.bonus)}`;
          }
        }
        persistSave(save);
        if (outId === 'goldenberry' && typeof RareEncounters !== 'undefined') RareEncounters.berryPicked(scene, wp);
        // Display NAMES, never raw ids (QC_RULES §4).
        const outName = itemName(outId);
        if (bonus) scene.flashLoot(`${outName}${bonus}`, '#ff8aff', 1, outId);
        else scene.flashLoot(wildplantHarvestLine(wp.crop), undefined, rewards[0].qty, outId);
        // A stinging plant (WILDPLANT_RULES `sting`: the nettle) hurts the hand that picks it.
        if (rule?.sting) scene._sting?.(rule.sting, wp.x, wp.y);
        // Rare shiny flora — 10× money + a memory, on top of the
        // normal pickup, with fanfare.
        if (!wp._pickedRemnant && isShiny(wp.id, SHINY_RATE.flora)) scene.awardShinyBonus(outId, sx, sy);
        // The nest bush's baby, and the card that shows it.
        if (babyId) {
          placeFoundAnimal(scene, babyId, wp.id, wp.x, wp.y);
          persistSave(save);
          if (typeof scene.showBabyFound === 'function') scene.showBabyFound(babyId, 'bush');
        } else if (nest) {
          spawnNestBushCreature(scene, wp, nest.type);
        }
        return true;
      };
      // The relic's work on the shared pipeline (interactables.js
      // startToolJob): the energy pre-spent, the wheel on the relic's tool
      // ladder, the cost refunded on cancel. Only the axe work tells the
      // felling story — rubble debris gathers free, by hand.
      const work = (durationMs, cost) => startToolJob(ctx, {
        x: wp.x, y: wp.y, tool: reqRelic, durationMs, cost,
        action: reqRelic === 'axe' ? 'chop' : null, onDone: award,
        after: (startingTier) => scene._barehandWorkStory?.(reqRelic, startingTier),
      });
      // A WALK HAZARD (a bramble) asks a minimum tier of its relic, like a
      // tree or a rock: refused the same way, the slow grind offered when it
      // is exactly one tier out of reach (interactables.js refuseToolGate).
      if (rule?.hazardMinTier && isWalkHazard(wp)) {
        const short = rule.hazardMinTier - (save.relics?.[rule.workRelic]?.tier || 0);
        if (short > 0) return refuseToolGate(ctx, needToolLine(rule.hazardMinTier, rule.workRelic), short, work);
      }
      const selected = getSelectedSlot(save);
      if (rule?.disarmWithKit && selected?.id === 'trap_disarm_kit' && selected.count > 0) {
        save.picked = [...save.picked, wp.id];
        const kept = Math.random() < TRAP_KIT_KEEP_CHANCE;
        if (!kept) consumeSelected(save);
        persistSave(save);
        ctx.dirty = true;
        scene.buildInventoryDOM();
        scene.flash(`Dismantled. Kit ${kept ? 'kept' : 'used'}.`, sx, sy);
        return true;
      }
      // Picking or starting to chop a grove's own mushroom wakes that grove's
      // foes (EnemyHabitats.PROVOKED_ONLY).
      EnemyHabitats.provokeZone(scene.tileEdgeM, wp.x, wp.y, wp.crop);
      if (rule?.timber) return runWildplantTimber(ctx, wp);
      if (reqRelic) {
        // Bare-hand duration belongs to the plant; equipped tools keep their ladder.
        const durationMs = !(save.relics?.[reqRelic]?.tier > 0) && rule?.barehandMs != null
          ? rule.barehandMs : toolDurationMs(save.relics, reqRelic);
        return work(durationMs, wildplantWorkCost(wp.crop, save.relics));
      }
      award();
      ctx.dirty = true;
      return true;
    }
    return false;
  }},

  // 1a") Coin drops (ATM / bicycle_parking burst, cave coins, a kill's
  // bounty). The coin lying in the TAPPED CELL → +its amount (coinAmount),
  // splice it out of entry.coinDrops, pop the number on its cell. Runs
  // BEFORE the 'object' handler so a coin sitting near a chest sprite still
  // gets picked up cleanly. Does NOT consume energy — it's a tap, not work.
  // 1b) World objects: chest open, tree flavor, house shop.
  // 4.5) Staircase — tap a cave entrance / stairs within reach to change level.
  // Runs before the generic object handler so the stair consumes the tap rather
  // than falling through to it.
  { name: 'staircase', try: (ctx) => {
    const { scene, wm } = ctx;
    const stair = findItemInTapCell(scene, 'objects', wm, (o) => o.kind === 'staircase');
    if (!stair) return false;
    if (tooFar(ctx, stair.x, stair.y)) return 'far';
    if (stair.elevator) scene.openElevator(stair);
    else scene.changeDepth(stair.dir === 'up' ? -1 : +1, stair);
    return true;
  }},

  { name: 'object', try: (ctx) => {
    const { scene, save, wm, sx, sy } = ctx;
    // Spent chests (opened for good, or a daily crate taken today) sort last,
    // off the one test the draw pass hides them by (interactables.js isSpent).
    const spentTap = spentSets(scene, save);
    const allObjs = [];
    // Wrap push in a block so we don't return its truthy result —
    // forEachItem treats any truthy return as "stop iterating".
    const addVisible = o => {
      if (typeof HiddenObjects !== 'undefined' && HiddenObjects.isHidden(save, o)) return;
      allObjs.push(o);
    };
    WorldGen.forEachItem('objects', addVisible);
    if (typeof HiddenObjects !== 'undefined') for (const o of HiddenObjects.saved(scene)) addVisible(o);
    allObjs.sort((a, b) => {
      const ao = a.kind === 'chest' && isSpent(a, spentTap) ? 1 : 0;
      const bo = b.kind === 'chest' && isSpent(b, spentTap) ? 1 : 0;
      return ao - bo;
    });
    // Match render.js exactly: deterministic dedupe by game cell so the tap-target set
    // is identical to what's drawn. Sharing the same cell key (chest ids are cell-snapped)
    // avoids the order-dependent "see a crate but can't tap it" mismatch.
    // Hit testing is CELL-SHAPED — the same shape the till handler's "occupied"
    // guard uses (an object blocks the cell its FOOT sits in), so the two can't
    // disagree in either direction: no corner of an object's own cell falls
    // through to "occupied: chest", and no part of a NEIGHBOURING cell taps the
    // object. The old reach circles (3.5 m, or 6 m raised 4 m north for tall
    // sprites) had to be at least the cell half-diagonal to cover their own
    // cell, which necessarily spilled into the four neighbours — that is what
    // made a tall tree / turret / market stall tappable from the empty cell
    // above it from anywhere in that cell.
    // The one deliberate exception is the DRAWN CROWN: when the tapped cell
    // holds no object of its own, a tap that lands on the art a tall prop in
    // a neighbouring cell draws over it (ctx.spill, Render.tallPropHit) goes
    // to that prop — the top of a tree, a fingerpost's boards — instead of
    // the bare ground or road behind them. An occupied cell keeps its own
    // occupant, so the crown never steals a tap from what stands under it.
    const tapCell = worldMetersToAbsCell(scene, wm.x, wm.y);
    const spill = ctx.spill && !allObjs.some(o => itemContainsTapCell(scene, o, tapCell)) ? ctx.spill : null;
    const hits = o => itemContainsTapCell(scene, o, tapCell) || (spill != null && (o === spill || o.id === spill.id));
    // interactables.js › chestCellDedup — literally the predicate render.js
    // builds, so the tap-target set and the draw set can't disagree. One
    // instance per tap: it is stateful (first-seen-wins in this iteration).
    // scene.cellM, NOT this.cellM: these handlers are arrow fns defined at
    // module top level, so `this` is the global object (window) here, not the
    // scene — `this.cellM` was undefined, making every key "NaN_NaN". That
    // collapsed ALL loaded chests to one dedupe key, so only the first chest
    // iterated stayed tappable and every other chest fell through to the till
    // handler's "occupied: chest" flash.
    const isDupTapChest = chestCellDedup(scene.cellM);
    for (const o of allObjs) {
      if (isBuilding(o.kind) && homeFurnitureTap(ctx, o)) continue;
      if (o.kind === 'chest' && isDupTapChest(o)) continue;
      // Ground-cell fallback. Buildings also accept their visible raised art
      // above, and the building-zone handler accepts the rest of the footprint.
      if (!hits(o)) continue;
      if (typeof Visibility !== 'undefined' && Visibility.hidden(scene, o.x, o.y, true)) continue;
      if (tooFar(ctx, o.x, o.y)) return 'far';
      if (typeof PushBlocks !== 'undefined' && PushBlocks.isBlock(o)) return PushBlocks.interact(ctx, o);
      if (o.kind === 'furniture' && furnitureSpec(o.itemId)?.ability === 'plant') {
        const held = getSelectedSlot(save);
        const crop = PlacedFloor.indexAt(save.planted, o.x, o.y, scene.depth, scene.cellM / 2);
        // The crop owns watering/harvest taps; a held seed goes straight to
        // the same planting transaction used by field beds below.
        if (crop >= 0 || (held?.count > 0 && ITEM_BY_ID[held.id]?.kind === 'seed')) continue;
      }
      // Every tap-driven world object (groundstack / chest / well / tree /
      // mineralrock / fruittree / house / tower) is declared in the
      // INTERACTABLES registry (interactables.js) and dispatched through one
      // shared driver instead of a per-kind if/else chain here. 'skip' = let
      // the tap fall through to the next object (e.g. a chopped tree stump or
      // an already-picked stack that mustn't consume the tap); otherwise the
      // driver consumed it. Reach + tall-sprite handling already ran above.
      if (typeof INTERACTABLES !== 'undefined' && INTERACTABLES[o.kind]) {
        const res = runInteractable(ctx, o);
        if (res === 'skip') continue;
        return res;
      }
    }
    return false;
  }},

  // 2) Cell resolution — compute cell + bail early on unloaded / out-of-reach.
  // This handler also resolves and caches the cell info onto ctx for downstream handlers.
  //
  // Reach origin is the PLAYER'S CELL CENTRE (not their feet). Otherwise
  // standing near the edge of your current cell would extend reach in one
  // direction and shorten it the other — players reported sometimes seeing
  // only 2 cells of reach in one direction. Cell-centre origin makes the
  // reachable area depend only on which cell you're in, not where in it you
  // stand, so the reach (coords.js reachCells — 2.5 cells to start, more
  // with the Inner Light, less underground) is consistent everywhere.
  { name: 'cell-resolve', try: (ctx) => {
    const { scene, wm, sx, sy } = ctx;
    const cell = scene.cellAt(wm.x, wm.y);
    if (!cell.loaded) { scene.flash('loading…', sx, sy); return true; }
    const { cellIX, cellIY } = worldMetersToAbsCell(scene, wm.x, wm.y);
    const { x: cwmx, y: cwmy } = absCellCenterMeters(scene, cellIX, cellIY);
    // The one reach gate (tooFar → coords.js cellInReach: the same integer
    // cell math as the lit reach silhouette in render.js, so a cell that is
    // visually lit is always tap-accepted), with refusal feedback.
    if (tooFar(ctx, wm.x, wm.y)) return 'far';
    ctx.cell = cell;
    ctx.cellIX = cellIX;
    ctx.cellIY = cellIY;
    ctx.cwmx = cwmx;
    ctx.cwmy = cwmy;
    ctx.cellKey = cellKeyFromAbsCell(cellIX, cellIY);
    ctx.at = cellOccupants(scene, ctx.save, cwmx, cwmy);
    return false;
  }},

  // After the initial road-repair decision, streets rebuild by proximity.

  // 2-disarm-trap) With a Trap Disarm Kit selected, tap a trap's own cell —
  // the hidden scuff or the already-sprung jaw, surface or cave — to remove
  // it for good (Traps.disarm, src/traps.js). Reach is already gated by
  // cell-resolve above, same as every other cell-shaped tap; a cell with no
  // trap on it falls through so the kit never eats a tap meant for till/plant.
  { name: 'disarm-trap', try: (ctx) => {
    const { scene, save, sx, sy, cell } = ctx;
    if (typeof Traps === 'undefined') return false;
    const sel = getSelectedSlot(save);
    if (!(sel && sel.id === 'trap_disarm_kit' && (sel.count ?? 0) > 0)) return false;
    const entry = WorldGen.tileCache.get(WorldGen.tileKey(cell.tx, cell.ty));
    const trap = entry ? Traps.trapAt(entry, cell.ix, cell.iy) : null;
    // isTrapDisarmed / disarmTrap: a goblin's LAID snare keeps its state on
    // the record, never as a save id (traps.js) — the same kit shuts either.
    if (!trap || Traps.isTrapDisarmed(save, trap)) return false;
    Traps.disarmTrap(save, trap);
    finishTrapKit(ctx, 'Trap disarmed');
    return true;
  }},

  // 2a) Building-zone tap — runs AFTER cell-resolve so we already know the
  // player is within tap range of the cell. If that cell is a building tile
  // (small house / fort / castle terrain), find the nearest house/tower in
  // the loaded objects[] and route the tap to shopInteract as if the player
  // had clicked the building sprite itself. Without this, taps on the
  // non-sprite cells of a building's biome cluster fall through to the
  // til/release/etc. handlers and look like nothing happened, because the
  // 'object' handler only accepts the one cell the house sprite stands on.
  // This is how a multi-cell building stays tappable across its whole
  // footprint WITHOUT any hit area spilling past it: every cell that accepts
  // the tap is a building cell you can see. The 30 m snap keeps us from
  // bridging across to a different cluster on the next tile.
  { name: 'building-zone', try: (ctx) => {
    const { scene, sx, sy, cwmx, cwmy, cell } = ctx;
    if (!BUILDING_TYPES.has(cell.type) || homeFurnitureTap(ctx)) return false;
    const entry = WorldGen.tileCache.get(WorldGen.tileKey(cell.tx, cell.ty));
    const owner = entry?.ownerKeys?.[entry.owners?.[cell.iy * entry.cellsPerEdge + cell.ix]];
    let temple = owner && entry?.objects?.find(o => o.kind === 'temple' && o.id === owner);
    if (owner && !temple) for (const neighbor of WorldGen.tileCache.values()) {
      temple = neighbor.objects?.find(o => o.kind === 'temple' && o.id === owner);
      if (temple) break;
    }
    if (temple) return INTERACTABLES.temple.custom(ctx, temple);
    // A temple footprint never snaps to a nearby ordinary shop, including
    // while its object's tile dressing is still loading.
    if (owner && entry?.buildingShapes?.some(s => s.key === owner && s.kind === 'temple')) return true;
    // Prefer the footprint's actual owner over a closer neighbouring door.
    if (owner) {
      let building = null;
      WorldGen.forEachItem('objects', o => {
        if (o.id !== owner || !isBuilding(o.kind)) return;
        if (typeof Visibility !== 'undefined' && Visibility.hidden(scene, o.x, o.y, true)) return;
        building = o;
        return true;
      });
      if (building) return npcHouseFurnitureTap(ctx, building) || runInteractable(ctx, building);
    }
    const best = findClosestItem('objects', cwmx, cwmy, 30,
      (o) => isBuilding(o.kind)
        && !(typeof Visibility !== 'undefined' && Visibility.hidden(scene, o.x, o.y, true)));
    if (!best) return false;
    scene.shopInteract(sx, sy, best);
    return true;
  }},

  // 2-pre) Release a selected animal onto this cell.
  // Only on passable (tillable) ground — water, roads, paths, buildings, and cement
  // pads all refuse the release so the creature sprite never ends up floating on a
  // roof / inside a wall.
  { name: 'fire-held', try: (ctx) => {
    // 2-fire-held) Tap a lit campfire while HOLDING something. The fire either
    // MAKES something of it (items.js CAMPFIRE_MAKES: meat → grilled meat,
    // the cooked foods) or, for anything else, asks "Burn <name>?" and destroys
    // one on yes (app.js presentBurnConfirm). Empty-handed, the tap falls
    // through to extinguish-fire.
    const { scene, save } = ctx;
    const sel = getSelectedSlot(save);
    if (!sel || (sel.count ?? 0) <= 0) return false;
    const at = occupantsOf(ctx);
    const fire = at.fireIdx >= 0 ? save.fires[at.fireIdx] : null;
    if (!Campfires.active(fire)) return false;
    const made = CAMPFIRE_MAKES[sel.id];
    if (!made) { scene.presentBurnConfirm(sel.id, fire); return true; }
    // The product has to fit before the input goes — unless this is the last
    // one, whose own slot frees up for it.
    const input = sel.id;
    const last = sel.count === 1;
    if (last) consumeSelected(save);
    if (!scene.addToInv(made, 1, false, { notWild: true })) {
      if (last) scene.addToInv(input, 1, true, { notWild: true });   // put it back
      return true;
    }
    if (!last) consumeSelected(save);
    ctx.dirty = true;
    scene.buildInventoryDOM();
    scene.flashLoot(`🔥 ${itemName(made)}`, '#ffb070', 1, made);
    return true;
  }},

  // 2-placed-rock) Tap a player-placed rockfruit stone → pick it back up (with progress wheel).
  { name: 'pickup-rock', try: (ctx) => {
    const { scene, save, sx, sy, cellKey, cwmx, cwmy } = ctx;
    // Placed stones live on the surface only; underground the same abs-cell key
    // would otherwise phantom-match a surface stone (GPS-mirrored coords).
    if ((scene.depth ?? 0) !== 0) return false;
    if (!scene.placedRockSet.has(cellKey)) return false;
    return startToolJob(ctx, { x: cwmx, y: cwmy, onDone: () => {
      scene.placedRockSet.delete(cellKey);
      scene.addToInv('rubble', 1);
      persistSave(save);
      scene.flash('⛏ rock', sx, sy);
    } });
  }},

  // 2-pickup-scarecrow) Tap a placed scarecrow (any tap, any selection) to
  // pick it back up. Stores positions in save.scarecrows = [{ x, y }, …].
  { name: 'pickup-scarecrow', try: (ctx) => {
    const { scene, save, sx, sy } = ctx, at = occupantsOf(ctx);
    // Only a scarecrow placed on the level we're standing on (cellOccupants)
    // — a surface scarecrow and the cave cell below it share world coords.
    if (at.scarecrowIdx < 0) return false;
    save.scarecrows.splice(at.scarecrowIdx, 1);
    scene.addToInv('scarecrow', 1, false, { notWild: true });   // reclaimed, not found
    ctx.dirty = true;
    scene.flash('🪦 reclaimed', sx, sy);
    return true;
  }},

  // 2-firepit) Home's empty firepit (save.homeFirepit) claims its cell while
  // it stands cold: nothing is tilled, sown or set down in the ring. With the
  // fire-lighting item (flint_shard) in hand the tap falls through to
  // light-fire — the same lighting as on any ground — and the fire burns in
  // the ring (the renderer then draws the fire, and the pit again once the
  // fire is put out); anything else says it needs that item.
  { name: 'firepit', try: (ctx) => {
    const { scene, save, sx, sy, cwmx, cwmy } = ctx;
    const pit = save.homeFirepit;
    if (!pit || (scene.depth ?? 0) !== 0 || !sameAbsCell(scene, pit.x, pit.y, cwmx, cwmy)) return false;
    if (occupantsOf(ctx).fireIdx >= 0) return false;
    if (getSelectedSlot(save)?.id === 'flint_shard') return false;
    scene.flash(`Needs ${itemName('flint_shard')} to light.`, sx, sy);
    return true;
  }},

  { name: 'place-furniture', try: (ctx) => {
    const { scene, save, sx, sy } = ctx, held = getSelectedSlot(save);
    const spec = held?.count > 0 && furnitureSpec(held.id);
    if (!spec) return false;
    const placed = placeOnEmptyCell(ctx, {
      itemId: held.id, ground: () => furnitureGround(ctx), extraGuard: furnitureCellFree,
      place: ({ cell, cwmx: x, cwmy: y }) => {
        const id = WorldGen.cellId(`placed_furniture_d${scene.depth || 0}`, cell.tx, cell.ty, cell.ix, cell.iy);
        const record = PlacedFloor.stampDepth({ id, itemId: held.id, x, y,
          flip: !!(spec.flip && scene._furnitureFlip),
          houseKey: null }, scene.depth);
        PlacedFloor.furnitureIndoors(scene, record);
        save.furniture.push(record);
        const entry = WorldGen.tileCache.get(WorldGen.tileKey(cell.tx, cell.ty));
        PlacedFloor.restoreFurniture(scene, entry, cell.tx, cell.ty);
        scene.mapDirty = true;
      },
      flashMsg: `${itemName(held.id)} placed.`,
    });
    if (!placed) scene.flash("Can't place furniture here.", sx, sy);
    return true;
  }},

  // 2-place-scarecrow) With scarecrow selected, drop one on an empty tillable cell.
  { name: 'place-scarecrow', try: (ctx) => placeOnEmptyCell(ctx, {
    itemId: 'scarecrow',
    // Scarecrow placement is free (no energyKey). Extra guard: refuse if a
    // scarecrow already sits on this cell (rock has no such per-cell list to
    // check — placedRockSet membership is implied by the tilled/planted gates).
    extraGuard: (ctx) => !occupantsOf(ctx).scarecrowHere,
    place: ({ scene, save, cwmx, cwmy }) => {
      // Tag the level so it renders / wards only here (see src/placed_floor.js).
      save.scarecrows.push(PlacedFloor.stampDepth({ x: cwmx, y: cwmy }, scene.depth));
    },
    flashMsg: '🪦 The scarecrow watches.',
  })},

  // 2-extinguish-fire) Tap a placed campfire (any tap, any selection) to put it
  // out. The coal already burned, so there's no refund — this just clears the
  // cell. Runs before light-fire so tapping a fire never stacks a second one.
  { name: 'extinguish-fire', try: (ctx) => {
    const { scene, save, sx, sy } = ctx, at = occupantsOf(ctx);
    // Only a fire lit on this level (cellOccupants) — fires are placeable
    // underground (they ward slimes), so the GPS-mirror depth gate matters.
    if (at.fireIdx < 0) return false;
    const fire = save.fires[at.fireIdx];
    if (!Campfires.active(fire)) {
      const sel = getSelectedSlot(save);
      if (sel?.id === 'flint_shard' && sel.count > 0) {
        consumeSelected(save);
        Campfires.light(fire);
        scene.buildInventoryDOM();
        scene.flash('🔥 The fire crackles.', sx, sy);
      } else {
        save.fires.splice(at.fireIdx, 1);
        scene.flash('The ashes scatter.', sx, sy);
      }
      ctx.dirty = true;
      return true;
    }
    save.fires.splice(at.fireIdx, 1);
    ctx.dirty = true;
    scene.flash('🔥 out', sx, sy);
    return true;
  }},

  // 2-light-fire) With flint selected, strike a campfire on any clear ground
  // (isFireGroundCell — paved lots and cave floor too, not just soil) with
  // nothing standing on it. The fire repels slimes within 4 m — the same way a
  // scarecrow repels crows/deer — and slowly restores energy to anyone resting
  // near it (see app.js). Flint is consumed; after 24 hours a smoking pit remains.
  { name: 'light-fire', try: (ctx) => placeOnEmptyCell(ctx, {
    itemId: 'flint_shard',
    ground: isFireGroundCell,
    extraGuard: (ctx) => {
      const { scene, save, cellKey, cwmx, cwmy } = ctx, at = occupantsOf(ctx);
      if (at.fireHere || at.scarecrowIdx >= 0 || at.magicTrapIdx >= 0) return false;
      if (PlacedFloor.isSurface(scene.depth) && scene.placedRockSet?.has(cellKey)) return false;
      return !groundObjectBlocker(scene, save, cwmx, cwmy, at.half);
    },
    place: ({ scene, save, cwmx, cwmy }) => {
      // Share the saved ring's anchor, including a legacy save that has not
      // yet had its firepit centred by ensureStarterTrailerObject.
      const pit = save.homeFirepit;
      const spot = pit && PlacedFloor.isSurface(scene.depth) && sameAbsCell(scene, pit.x, pit.y, cwmx, cwmy)
        ? pit : { x: cwmx, y: cwmy };
      // Tag the level so it renders / wards only here (see src/placed_floor.js).
      save.fires.push(Campfires.light(PlacedFloor.stampDepth({ x: spot.x, y: spot.y }, scene.depth)));
      // The FIRST fire a save ever lights tells its story. A busy screen
      // returns false unmarked (the story ledger), so the next fire asks again.
      scene._storySplashOnce?.('fire', {
        art: 'fire_first',
        title: 'First fire',
        body: 'The flames catch. Beside their warmth, your weary limbs begin to ease.',
      });
    },
    flashMsg: '🔥 The fire crackles.',
  })},

  // 2-place-magic-trap) With a Magic Trap selected, set it on an empty cell in
  // reach (reach is cell-resolve's gate). PLACED-bucket state: save.magicTraps
  // = [{ id, x, y, depth }], the id from the cell (Traps.magicTrapId — tile +
  // local cell + level), never a clock. Not placeOnEmptyCell: that asks for
  // TILLABLE ground, and cave floor is not — the trap's home is the dark. The
  // cell test is the one a snare goes down by (Traps.canLay: walkable, off
  // the drawn road, not under a seated object, no trap there already) — one
  // question, "can a trap sit here", whoever is setting it — plus the placed
  // things only the save knows about: a crop, a tilled bed, a fire, a
  // scarecrow, another magic trap. app.js _tickMagicTraps springs it.
  { name: 'place-magic-trap', try: (ctx) => {
    const { scene, save, sx, sy, cell, cellKey, cwmx, cwmy } = ctx;
    if (typeof Traps === 'undefined') return false;
    const sel = getSelectedSlot(save);
    if (!(sel && sel.id === 'magic_trap' && (sel.count ?? 0) > 0)) return false;
    const entry = WorldGen.tileCache.get(WorldGen.tileKey(cell.tx, cell.ty));
    const at = occupantsOf(ctx);
    const free = !!entry && Traps.canLay(entry, cell.ix, cell.iy)
      && !(PlacedFloor.isSurface(scene.depth) && scene.tilledSet?.has(cellKey))
      && at.plantedIdx < 0 && at.fireIdx < 0 && at.scarecrowIdx < 0 && at.magicTrapIdx < 0 && at.furnitureIdx < 0;
    if (!free) { scene.flash("can't set a trap here", sx, sy); return true; }
    save.magicTraps.push(PlacedFloor.stampDepth({
      id: Traps.magicTrapId(scene.depth, cell.tx, cell.ty, cell.ix, cell.iy),
      x: cwmx, y: cwmy,
    }, scene.depth));
    consumeSelected(save);
    ctx.dirty = true;
    scene.buildInventoryDOM();
    scene.flash('✨ The trap is set.', sx, sy);
    return true;
  }},

  // A crafted barricade is the same obstacle as a road barricade. It may
  // occupy safe ground on its own level, with no other placement on the cell.
  { name: 'place-barricade', try: (ctx) => {
    const { scene, save, sx, sy, cell, cellKey, cwmx, cwmy } = ctx;
    const sel = getSelectedSlot(save);
    if (!(sel?.id === 'barricade' && sel.count > 0)) return false;
    const entry = WorldGen.tileCache.get(WorldGen.tileKey(cell.tx, cell.ty));
    const at = occupantsOf(ctx), spent = spentSets(scene, save);
    const id = WorldGen.cellId(`placed_barricade_d${scene.depth || 0}`, cell.tx, cell.ty, cell.ix, cell.iy);
    const piece = WorldGen.makeWildplant('barricade', cwmx, cwmy, id,
      { playerOwned: true, placed: true, depth: scene.depth || 0 });
    const blocked = ['objects', 'wildplants'].some(list =>
      WorldGen.forEachItem(list, o => !isSpent(o, spent) && SpawnOwnership.overlaps(scene, piece, o)));
    const free = !!entry && typeof Traps !== 'undefined' && Traps.canLay(entry, cell.ix, cell.iy)
      && !spent.burnedGround?.(piece) && !blocked
      && !(PlacedFloor.isSurface(scene.depth) && (scene.tilledSet?.has(cellKey) || scene.placedRockSet?.has(cellKey)))
      && at.plantedIdx < 0 && at.fireIdx < 0 && at.scarecrowIdx < 0 && at.magicTrapIdx < 0 && at.furnitureIdx < 0;
    if (!free) { scene.flash("Can't place a barricade here.", sx, sy); return true; }
    commitPlacedWildplant(save, entry, piece);
    consumeSelected(save);
    ctx.dirty = true;
    scene.buildInventoryDOM();
    scene.flash('Barricade placed.', sx, sy);
    return true;
  }},

  // 2-wand-sow) With a sowing wand selected (items.js WAND_SPEC `sows`), tap
  // ground a hoe would take (isTillableCell, the 'minor' spawn policy,
  // outdoors on the surface) and a free cell grows the row's crop for one
  // charge. Occupied ground, or a resting wand (its wait shown), is refused
  // with a flash; the wand itself is never spent. Taps on props, creatures and crops were
  // claimed by their own handlers above.
  { name: 'wand-sow', try: (ctx) => {
    const { scene, save, sx, sy, cell, cellKey, cwmx, cwmy } = ctx;
    const sel = getSelectedSlot(save);
    const spec = sel && typeof WAND_SPEC !== 'undefined' ? WAND_SPEC[sel.id] : null;
    if (!(spec?.sows && sel.count > 0)) return false;
    if (Conditions.spellsBlocked(save)) { scene.flash('Your magic is silenced.', sx, sy); return true; }
    const name = ITEM_BY_ID[spec.sows]?.name || spec.sows;
    if (!(wandChargesLeft(save, sel.id) > 0)) {
      scene.flash(Macros.waitLine('The wand rests', wandReadyIn(save, sel.id)), sx, sy);
      return true;
    }
    const entry = WorldGen.tileCache.get(WorldGen.tileKey(cell.tx, cell.ty));
    if (!wandSowable(ctx, entry)) { scene.flash(`${name} won't grow here.`, sx, sy); return true; }
    const id = WorldGen.cellId(`sown_${spec.sows}`, cell.tx, cell.ty, cell.ix, cell.iy);
    const piece = WorldGen.makeWildplant(spec.sows, cwmx, cwmy, id,
      { playerOwned: true, placed: true, depth: 0 });
    if (!furnitureCellFree(ctx) || scene.tilledSet?.has(cellKey)
        || spentSets(scene, save).burnedGround?.(piece)) {
      scene.flash(`${name} won't grow here.`, sx, sy);
      return true;
    }
    spendWandCharge(save, sel.id);
    commitPlacedWildplant(save, entry, piece);
    ctx.dirty = true;
    scene.buildInventoryDOM();
    scene.flash(`${name} grows · ${wandChargesLeft(save, sel.id)} left`, sx, sy);
    return true;
  }},

  // 2-place-rock) With rockfruit selected, drop a stone on an empty tillable cell.
  { name: 'place-rock', try: (ctx) => placeOnEmptyCell(ctx, {
    itemId: 'rubble',
    energyKey: 'rockPlace',
    place: ({ scene, cellKey }) => {
      scene.placedRockSet.add(cellKey);
    },
    flashMsg: '🪨 Stone set.',
  })},

  // 2a) Tap a planted cell → harvest / advance / water / stage readout.
  { name: 'planted', try: (ctx) => {
    const { scene, save, sx, sy, cellKey, cwmx, cwmy } = ctx;
    // The crop in the whole CELL the tap lands in, on this level
    // (cellOccupants). A planted cell must always be handled here so a tap on
    // an immature crop reports its growth stage — it must never fall through
    // to the till path's blocker line.
    const plantedIdx = occupantsOf(ctx).plantedIdx;
    if (plantedIdx < 0) return false;
    const p = save.planted[plantedIdx];
    // 1-indexed "<stage>/<total>" growth readout for an immature crop, e.g.
    // a freshly-seeded plant (stage 0) reads "1/5"; one short of mature reads
    // "4/5". CROP_NAMES gives a friendly label; fall back to the raw crop id.
    // Potato gets descriptive per-stage names instead of the numeric readout:
    // stage 0..4 → seedling → sprout → small plant → plant → harvest.
    const POTATO_STAGE_NAMES = [
      'Potato Seedling', 'Potato Sprout', 'Small Potato Plant',
      'Potato Plant', 'Potato Harvest',
    ];
    const stageReadout = () => {
      const stage = p.stage ?? 0;
      if (p.crop === 'potato') return POTATO_STAGE_NAMES[stage];
      return `${CROP_NAMES?.[p.crop] || p.crop} ${stage + 1}/${MAX_GROWTH_STAGE + 1}`;
    };
    const stageHoldMs = Crops.plantHoldMs(p);   // this stage's hold, can cut included (crops.js)
    // The wait to the next stage, in the shared largest-unit notation — or ''
    // when the plant isn't counting down (unwatered, or ripe). The corner
    // badge over the cell has always shown this number; the tap that reads the
    // plant out loud did not, so a player who tapped instead of squinting at
    // the badge was told the stage and nothing about the wait.
    const growthLeft = () => {
      if (!p.watered_t || Crops.isMature(p)) return '';
      return ` — ${shortDuration(stageHoldMs - (Date.now() - p.watered_t))}`;
    };
    const sinceWater = p.watered_t ? Date.now() - p.watered_t : Infinity;
    if (p.watered_t && sinceWater >= stageHoldMs && !Crops.isMature(p)) {
      p.stage = (p.stage ?? 0) + 1;
      p.watered_t = 0;
      ctx.dirty = true;
      // This branch GREW the plant and cleared its watering. Report the stage
      // it just reached and that it wants water again, like the branches below.
      // (Rarely seen: the scene's once-a-second advanceGrowth tick normally
      // gets here first, so this only fires on a tap inside that window or
      // after the tab was backgrounded. Wrong either way.)
      scene.flash(`🌱 ${stageReadout()} — water it`, sx, sy);
      scene._burstAtWorld?.('sprout', cwmx, cwmy);
      return true;
    }
    if (Crops.isMature(p)) {
      if (!scene.spendEnergy(ENERGY_COST?.harvest ?? 0, sx, sy)) return true;
      save.planted.splice(plantedIdx, 1);
      Crops.invalidateSpatialIndex(save);
      scene.tilledSet.delete(cellKey);
      Crops.clearBedQuality(save, cellKey);
      // The BED's quality, banked on the crop when it was planted (the hoe
      // tier that tilled the cell — Crops.bedQuality). Each quality tier
      // raises the extra-seed chance by 10% (base 25%) and adds
      // +floor(qual/3) to the produce yield. `canBoost` is the pre-Sep-2026
      // watering-can field, read once so a crop already in the ground when
      // the bonus moved to the hoe still pays out.
      const qual = p.qualBoost ?? p.canBoost ?? 0;
      const yieldN = randInt(1, 3) + Math.floor(qual / 3);
      scene.addToInv(p.crop, yieldN);
      const gotSeed = Math.random() < (0.25 + qual * 0.10);
      if (gotSeed) scene.addToInv(`${p.crop}_seed`, 1);
      ctx.dirty = true;
      // flashLoot draws the crop sprite from the itemId arg — the text stays
      // emoji-free (name + count only).
      scene.flashLoot(`harvested ${p.crop} ×${yieldN}${gotSeed ? ' +seed' : ''}`, '#a7ffb0', 1, p.crop);
      // The first harvest ends the pest amnesty around home (app.js
      // _pestFreeZone): from here on, slimes, crows and ravens spawn at home
      // like anywhere else. Persisted with this tap's ctx.dirty save.
      save.hasHarvested = true;
      // The FIRST harvest of each crop type is a memory — the same ledger a
      // shiny find and a first delivery bank in (app.js _bankDiscovery), keyed
      // `harvest:<crop>` so it can't collide with an item id and pays once.
      // Farming was the one income with no memory of its own (economy
      // audit, 2026-09-27).
      scene._bankDiscovery?.(`harvest:${p.crop}`,
        `your first ${ITEM_BY_ID[p.crop]?.name || p.crop} harvest`);
      scene.questEvent?.('harvest');
      return true;
    }
    if (!p.watered_t) {
      // Through the shared core (Crops.waterOne), which also rolls the can's
      // chance to jump the plant a stage on the spot — nothing without a can,
      // certain at Frost. See crops.js waterJumpChance.
      const jumped = Crops.waterOne(save, p, save.relics) === 'jumped';
      // First real watering the save ever does tells its story - here, where
      // the water landed, not on a dry tap of an already-watered plant.
      scene._toolActionStory?.('water');
      scene.questEvent?.('water');
      // The can does ONE thing now: the growth jump above — how soon you get
      // it. WHAT you get (produce quality) is the bed's, set by the hoe that
      // tilled it and banked on the crop at planting (Crops.bedQuality).
      const can = save.relics?.watering_can;
      ctx.dirty = true;
      // Say what the tap DID, like every other farm action does ('tilled',
      // 'planted …', 'harvested …'): until Sep 2026 this read only the stage
      // readout — "Pairy 2/5 — 15m" — which is the same line a tap on an
      // already-watered plant gives, so nothing told the player the watering
      // had happened. With no can the verb also says HOW: bare hands are the
      // tool, and naming them is the only hint the game gives that a better
      // one exists. Kept to three words — the flash also carries the stage
      // readout and the wait, and "you water by cupping your hands" ran the
      // line off the screen.
      // Then the growth readout, so the player can see how close it is to
      // harvest (e.g. "Pairy 2/5"). No wait on this line (owner's call, Sep
      // 2026): the stage badge and a second tap already show it.
      const how = can?.tier ? 'watered' : 'watered by hand';
      scene.flash((jumped ? `🌱 sprang ahead! ${stageReadout()}`
                          : `💧 ${how} — ${stageReadout()}`), sx, sy);
      // The visual cue: a sprinkle of drops onto the cell (particles.js
      // 'water'). A jump adds the sprout burst on top — two things happened.
      scene._playWatering?.(cwmx, cwmy);
      if (jumped) scene._burstAtWorld?.('sprout', cwmx, cwmy);
      return true;
    }
    // Already watered and still growing: the stage readout plus the wait left.
    scene.flash(stageReadout() + growthLeft(), sx, sy);
    return true;
  }},

  // 2a-fish) Fishing: tap a water cell (type 3) — or, on a floor whose
  // profile names a catch pool (the sewer), its channel water: the route
  // lanes FloorWallMaterials draws as water. Triggers a cast
  // work-progress, then rolls the whiff, the junk and the catch — every one of
  // those numbers is the ROD's (items.js › the FISHING block). Placed BEFORE
  // flavor so the water-tap doesn't get eaten by the 'water' label.
  { name: 'fishing', try: (ctx) => {
    const { scene, save, sx, sy, cell } = ctx;
    const depth = scene.depth || 0;
    const entry = WorldGen.tileCacheFor(depth).get(WorldGen.tileKey(cell.tx, cell.ty));
    const cellIdx = cell.iy * (entry?.cellsPerEdge || 0) + cell.ix;
    const pool = depth > 0 ? WorldGen.floorProfile(depth).fishPool : null;
    const channel = !!pool && FloorWallMaterials.isSewerChannel(entry, cellIdx, cell.type);
    if (cell.type !== TERRAIN.WATER && !channel) return false;
    // No rod? You can still fish BARE-HANDED — it just takes 3× as long. A rod
    // cheapens the cast and lets fewer big fish get away (spec §FISHING).
    const fishCost = effectiveFishCost(save.relics);
    // Cast time is LOCKED to 9s bare-handed / 3s with any rod — deliberately
    // NOT the per-tier toolDurationMs ladder. Rod tier already scales the
    // catch table and the energy cost; letting it also shrink the cast to
    // 0.3s turned a Frost rod into a 3-casts-per-second money faucet.
    const castMs = save.relics?.fishing_rod ? 3000 : 9000;
    // Which spot this is, and whether a fish is secretly in it (items.js
    // FISH_STOCK_CHANCE / fishSpotStocked; the starter pond always is). A
    // spot already fished out is in save.fishedSpots for good.
    // Below ground the spot carries its depth, and the floor's pool is the
    // whole stock policy (items.js FISH_POOLS); the surface reads its zone
    // dressing's authored stock (the tidepools).
    const spotId = fishSpotId(cell.tx, cell.ty, cell.ix, cell.iy, depth);
    const stock = pool ? { pool } : entry?.zoneDress?.fishStock?.[cellIdx];
    const stocked = inStarterPond(scene, cell) || fishSpotStocked(spotId, stock);
    // The shared job (startToolJob) with a FIXED cancel refund of 5, whatever
    // the rod's cast cost.
    return startToolJob(ctx, { x: ctx.cwmx, y: ctx.cwmy, tool: 'fishing_rod', durationMs: castMs, cost: fishCost, refund: 5, onDone: () => {
      const tier = save.relics?.fishing_rod?.tier || 0;   // 0 = bare hands (worst odds)
      // An empty or fished-out spot looks and casts like any other and is
      // always an empty cast — the player learns where the fish are by
      // fishing. A spot still holding its fish always bites.
      if (!stocked || scene.fishedSpotSet?.has(spotId)) {
        // An EMPTY CAST is not always empty (items.js rollEmptyCast): now and
        // then a treasure roll, a slime, or junk off the bottom.
        const empty = rollEmptyCast(Math.random, tier);
        if (empty?.kind === 'treasure') {
          grantFoundTreasure(scene, save, sx, sy, '🎣', empty.tier, '✨ SUNKEN TREASURE ✨');
          persistSave(save);
          return;
        }
        if (empty?.kind === 'slime' && scene.spawnFishedSlime?.()) {
          scene.flashLoot('🎣 A slime on the line!', '#ff8a8a', 1.2);
          return;
        }
        if (empty?.kind === 'junk') {
          scene.addToInv(empty.id, 1);
          persistSave(save);
          scene.flashLoot(`🎣 ${ITEM_BY_ID[empty.id]?.name || empty.id}`, '#999', 1, empty.id);
          return;
        }
        scene.flashLoot('🎣 nothing biting…', '#888', 0.9);
        return;
      }
      // The spot's fish is fixed (items.js spotFish); one above the rod's
      // tier may get away (fishCatchChance) and stays for the next cast.
      const pick = spotFish(spotId, stock);
      const shiny = fishSpotShiny(spotId, stock);   // a tier harder to land, and pays the shiny bonus
      if (Math.random() >= fishCatchChance(pick, tier, shiny)) {
        scene.flashLoot(`🐟 ${ITEM_BY_ID[pick]?.name || pick} got away!`, '#ff8a8a', 1, pick);
        return;
      }
      scene.fishedSpotSet?.add(spotId);   // one fish a spot, gone for good
      scene.addToInv(pick, 1);
      persistSave(save);
      const item = ITEM_BY_ID[pick];
      scene.flashLoot(`🐟 ${item?.name || pick}`, '#7adcff', 1, pick);
      if (shiny) scene.awardShinyBonus(pick, sx, sy);
    } });
  }},

  // 2a-cave-wall) A solid cave wall blocking the player can be mined out like a
  // plain ground rock: tap it within reach to dig it into walkable floor and
  // collect stone. Underground only; no pick tier required (it's plain rock).
  // The wall (a surface road/building/water footprint mirrored below ground) is
  // converted in the live tile grid AND remembered in save.dugWalls so the dug
  // passage survives a tile reload (see app.js digCaveWall / _applyDugWalls).
  { name: 'cave-wall', try: (ctx) => {
    const { scene, save, sx, sy, cell, cellIX, cellIY, cwmx, cwmy } = ctx;
    if ((scene.depth ?? 0) <= 0) return false;
    if (cell.type !== TERRAIN.CAVE_WALL) return false;
    // The shared job (startToolJob): the pick's cost and ladder, the first
    // dig's story after the spend.
    return startToolJob(ctx, { x: cwmx, y: cwmy, tool: 'pickaxe', durationMs: toolDurationMs(save.relics, 'pickaxe'),
      cost: effectivePickCost(save.relics), action: 'dig', onDone: () => {
        scene.digCaveWall(cell.tx, cell.ty, cell.ix, cell.iy, cellIX, cellIY);
        // A wall pays the wall's own table (interactables.js caveWallDrop) —
        // one stone, flint on 30 % — the same one the auto-mine pays.
        const qty = caveWallDrop(scene);
        persistSave(save);
        const item = ITEM_BY_ID['rubble'];
        scene.flashLoot(`+${qty} ${item?.name || 'Stone'}`, '#a7ffb0', 1, 'rubble');
      } });
  }},

  // Object actions keep priority; a bare road band repairs the section the
  // tap landed on (scene_streets.js _tapRoadSection) — or, mended already,
  // relights its lamps. The first such tap asks once (_offerRoadRepair). A
  // mended section with no lamps, or one out of reach, falls through to the
  // street's name; a dilapidated one out of reach says so.
  { name: 'road-repair', try: (ctx) => {
    const { scene, cell } = ctx;
    if ((scene.depth ?? 0) !== 0) return false;
    if (!cell.underRoad && !WorldGen.isRoadTerrain(cell.type) && cell.type !== TERRAIN.PATH) return false;
    if (roadUnderTap(ctx) === null) return false;   // the ground beside the band
    const hit = ctx.wm ? scene._roadSectionAt?.(ctx.wm.x, ctx.wm.y) : null;
    if (!Trail.repairEnabled(scene.save)) {
      if (hit && !hit.todo.length) return false;
      if (hit && tooFar(ctx, ctx.wm.x, ctx.wm.y)) return 'far';
      return scene._offerRoadRepair?.(hit) || false;
    }
    if (!hit || (!hit.todo.length && !hit.lamps)) return false;
    if (!hit.todo.length) {
      const tap = worldMetersToAbsCell(scene, ctx.wm.x, ctx.wm.y);
      if (!cellInReach(scene, tap.cellIX, tap.cellIY)) return false;
    } else if (tooFar(ctx, ctx.wm.x, ctx.wm.y)) return 'far';
    return scene._tapRoadSection?.(hit, ctx.sx, ctx.sy) || false;
  }},

  // 2b) Tap non-tillable terrain → flavor label. A road-BAND cell (grass in
  // the grid, asphalt on screen — see isTillableCell) lands here too and
  // reads as road, matching what the player is looking at. Which road is
  // read at the tap's own point (roadUnderTap): the band it lands on names
  // itself by its variant's title (the feet tell the story) or its tier's
  // ground line, and a tap on the cell's grass beside every band reads as
  // that ground. Without line geometry the cell decides, as the feet do
  // (StreetVariants.streetNameAt: the feet story's row, or a themed path's
  // own inside a Nexus). Other ground inside a Nexus, the verge beside a
  // band included, names its zone variant (zoneVariantNameAt) instead of
  // the generic terrain line.
  { name: 'flavor', try: (ctx) => {
    const { scene, sx, sy, cell } = ctx;
    if (isTillableCell(cell) || planterAt(ctx)) return false;
    const roadCell = (scene.depth ?? 0) === 0 && (cell.underRoad || WorldGen.isRoadTerrain(cell.type) || cell.type === TERRAIN.PATH);
    const under = roadCell ? roadUnderTap(ctx) : undefined;
    if (under === null) {
      const zone = zoneVariantNameAt(scene, cell);
      if (zone) {
        scene.flash(zone, sx, sy);
        return true;
      }
      const ground = cell.underRoad ? cell.type
        : (scene.neighborNonRoadType?.(ctx.cellIX, ctx.cellIY) ?? TERRAIN.GRASS);
      const flavor = TERRAIN_FLAVOR[ground] || ROADSIDE_FLAVOR;
      scene.flash(flavor, sx, sy);
      return true;
    }
    const street = under ? under.row : roadCell
      ? StreetVariants.streetNameAt(WorldGen.tileCache.get(WorldGen.tileKey(cell.tx, cell.ty)), cell.ix, cell.iy) : null;
    if (street) {
      scene.flash(street.title, sx, sy);
      return true;
    }
    const zone = zoneVariantNameAt(scene, cell);
    if (zone) {
      scene.flash(zone, sx, sy);
      return true;
    }
    const flavor = under ? TERRAIN_FLAVOR[under.tier] || TERRAIN_FLAVOR[TERRAIN.ROAD]
      : cell.underRoad ? TERRAIN_FLAVOR[TERRAIN.ROAD]
      : TERRAIN_FLAVOR[cell.type] || '·';
    scene.flash(flavor, sx, sy);
    return true;
  }},

  // 2c) Tilled empty cell: with a seed → plant. Without one, say so.
  //
  // A tap on tilled soil never un-tills it (players tap it to ask "what now?");
  // it only says what is missing.
  { name: 'plant', try: (ctx) => {
    const { scene, save, sx, sy, cellKey, cwmx, cwmy } = ctx;
    const planter = planterAt(ctx);
    if (occupantsOf(ctx).furnitureIdx >= 0 && !planter) return false;
    if (!planter && !scene.tilledSet.has(cellKey)) return false;
    if (occupantsOf(ctx).plantedIdx >= 0) return false;
    if (planter && !PlacedFloor.furnitureIndoors(scene, planter)) {
      scene.flash('Move the planter indoors.', sx, sy);
      return true;
    }
    const sel = ctx.plantSeedId ? { id: ctx.plantSeedId, count: Inventory.count(save, ctx.plantSeedId) } : getSelectedSlot(save);
    const item = sel ? ITEM_BY_ID[sel.id] : null;
    if (!item || item.kind !== 'seed') {
      scene.flash('Pick a seed from your bag.', sx, sy);
      return true;
    }
    if ((sel.count ?? 0) <= 0) {
      scene.flash('That pouch is empty.', sx, sy);
      return true;
    }
    if (planter && item.plants) {
      scene.flash('Choose a crop or flower seed.', sx, sy);
      return true;
    }
    if (item.plants === 'creeping_vine' && ((scene.depth ?? 0) !== 0 || !CreepingVines.plantSeat(scene, cwmx, cwmy))) {
      scene.flash('Vines need safe outdoor soil.', sx, sy);
      return true;
    }
    if (!ctx.plantEnergyPaid && !scene.spendEnergy(ENERGY_COST?.plant ?? 0, sx, sy)) return true;
    if (item.plants === 'creeping_vine') {
      if (!CreepingVines.plant(scene, cwmx, cwmy)) return true;
      scene.tilledSet.delete(cellKey);
      Crops.clearBedQuality(save, cellKey);
      Inventory.remove(save, sel.id, 1);
      ctx.dirty = true;
      scene.buildInventoryDOM();
      scene.flash('Toxic vine planted.', sx, sy);
      scene.questEvent?.('plant');
      return true;
    }

    if (item.plants) {
      // Plant a sapling → a growing tree (persisted in save.fruittrees,
      // re-injected per tile in spawnInTile). TWO kinds share this path and
      // this list:
      //   `plants:'tree'` (the ACORN) → a `tree` object: timber, chopped for
      //       wood like any other, its growth stage read off planted_t by
      //       util.js treeGrowthStage so the frame, the axe gate and the wood
      //       yield all climb together over the same PLANTED_TREE_GROW_MS.
      //   otherwise (apple / peach) → a `fruittree`: picked, not chopped. It
      //       advances through the species sheet's life-cycle frames and bears
      //       fruit at maturity (render.js fruittree spec + the fruittree
      //       harvest handler).
      const asTree = item.plants === 'tree';
      const id = `${asTree ? 'ptr' : 'pft'}_${Math.round(cwmx)}_${Math.round(cwmy)}`;
      const planted_t = Date.now();
      if (!save.fruittrees.some(f => f.id === id)) {
        save.fruittrees.push({ x: cwmx, y: cwmy, species: item.grows, planted_t, id,
                               ...(asTree ? { kind: 'tree' } : {}) });
      }
      // It's a tree now, not soil - drop the tilled marker and its bed quality.
      scene.tilledSet.delete(cellKey);
      Crops.clearBedQuality(save, cellKey);
      // Inject the growing fruittree straight into the covering tile's LIVE
      // cache entry (mirrors spawnInTile's fruittree block) so it appears at
      // once. Deleting the cache entry would drop
      // the tile's ground `grid`, so the synchronous ground render fell back to
      // grass for every cell (the "whole landscape goes green" crash) until the
      // async loadTile re-fetched the tile. See render.js GRASS_FALLBACK_COLOR.
      const tEdge = scene.tileEdgeM;
      const tx = Math.floor(cwmx / tEdge), ty = Math.floor(cwmy / tEdge);
      const entry = WorldGen.tileCache.get(WorldGen.tileKey(tx, ty));
      if (entry) {
        entry.objects = entry.objects || [];
        if (!entry.objects.some(o => o.id === id)) {
          entry.objects.push(asTree
            ? WorldGen.makeObject('tree', cwmx, cwmy, id, { planted: true, planted_t })
            : WorldGen.makeObject('fruittree', cwmx, cwmy, id,
                { species: item.grows, planted: true, planted_t }));
        }
      }
      Inventory.remove(save, sel.id, 1);
      ctx.dirty = true;
      scene.buildInventoryDOM();
      // NAMES, not ids — 'planted apple sapling' read as a stray database row
      // beside every other loot toast (QC_RULES §4). The tree branch says what
      // it will become, since a bare 'a tree' is the one plant whose payoff is
      // days away and needs to read as deliberate.
      scene.flash(asTree ? `\ud83c\udf31 Timber tree planted — ${shortDuration(PLANTED_TREE_GROW_MS)}.`
                         : `\ud83c\udf31 ${cropName(item.grows)} sapling planted.`, sx, sy);
      scene.questEvent?.('plant');
      return true;
    }
    // The crop takes the bed's quality with it — the hoe tier that tilled this
    // cell (Crops.takeBedQuality clears the cell's entry as it hands it over).
    save.planted.push({ x: cwmx, y: cwmy, crop: item.grows, stage: 0, watered_t: 0,
      depth: scene.depth ?? 0, qualBoost: Crops.takeBedQuality(save, cellKey),
      ...(planter ? { planter: planter.id } : {}) });
    Crops.invalidateSpatialIndex(save);
    Inventory.remove(save, sel.id, 1);
    ctx.dirty = true;
    scene.buildInventoryDOM();
    // 'planted rainberry' → 'Planted Rainberry — water it.' The nudge is the
    // point: a seed does nothing at all until its first watering, and this is
    // the moment the player is looking at the cell.
    scene.flash(`\ud83c\udf31 ${cropName(item.grows)} — water it.`, sx, sy);
    scene.questEvent?.('plant');
    return true;
  }},

  // A selected seed prepares ground: a map tap on bare soil in reach, or the
  // seed's Till & plant action at the player's feet. Without a seed, taps
  // never till.
  { name: 'till', try: (ctx) => {
    const { scene, save, sx, sy, cell, cellKey, cwmx, cwmy } = ctx, at = occupantsOf(ctx);
    const seed = getSelectedSlot(save);
    if (!seed || ITEM_BY_ID[seed.id]?.kind !== 'seed' || !(seed.count > 0)) return false;
    if (!isTillableCell(cell) || scene.tilledSet.has(cellKey)) return false;
    const seedId = seed.id, depth = scene.depth ?? 0;
    const toxic = ITEM_BY_ID[seedId].plants === 'creeping_vine';
    if (toxic && (depth !== 0 || !CreepingVines.plantSeat(scene, cwmx, cwmy))) {
      scene.flash('Vines need safe outdoor soil.', sx, sy);
      return true;
    }

    let blocker = at.furnitureIdx >= 0 ? 'Furniture stands here.' : null;
    if (at.fireIdx >= 0 || at.scarecrowIdx >= 0 || at.magicTrapIdx >= 0) blocker = 'Something stands here.';
    if (scene.placedRockSet.has(cellKey)) blocker = 'Your own stone fence.';
    if (!blocker && at.plantedIdx >= 0) blocker = `${cropName(save.planted[at.plantedIdx].crop)} grows here.`;
    if (!blocker) blocker = groundObjectBlocker(scene, save, cwmx, cwmy, at.half);
    if (blocker) { scene.flash(blocker, sx, sy); return true; }
    // Tilling runs a WORK WHEEL (startToolJob: the hoe's cost pre-spent and
    // refunded on a cancel, the first furrow's story as the wheel starts).
    // Duration follows the shared tool ladder via the hoe slot (bare hands
    // 9s; a Hoe relic speeds it by tier). GRASSLAND-biome cells till in HALF
    // the time (spec §cells).
    let tillMs = toolDurationMs(save.relics, 'hoe');
    // Global 2× tilling speed-up — applied on top of the tool-tier ladder and
    // the grassland half-time below, so every till is twice as fast everywhere.
    tillMs = Math.round(tillMs / 2);
    if (GRASSLAND_TILL.has(cell.type)) tillMs = Math.round(tillMs / 2);
    // Hoe relic discounts (and sometimes zeroes out) the till cost.
    const tillCost = effectiveTillCost(save.relics) + (ENERGY_COST?.plant ?? 0);
    return startToolJob(ctx, { x: cwmx, y: cwmy, tool: 'hoe', durationMs: tillMs, cost: tillCost, action: 'till',
      after: (startingTier) => scene._barehandWorkStory?.('hoe', startingTier), onDone: () => {
      // Work can outlive the selected stack or a tile repaint. Recheck the
      // captured seed and target before changing soil or consuming anything.
      const liveCell = scene.cellAt(cwmx, cwmy), live = cellOccupants(scene, save, cwmx, cwmy);
      const free = (scene.depth ?? 0) === depth && liveCell.loaded && isTillableCell(liveCell)
        && !scene.tilledSet.has(cellKey) && !scene.placedRockSet.has(cellKey)
        && live.furnitureIdx < 0 && live.fireIdx < 0 && live.scarecrowIdx < 0
        && live.magicTrapIdx < 0 && live.plantedIdx < 0
        && !groundObjectBlocker(scene, save, cwmx, cwmy, live.half);
      if (!free || Inventory.count(save, seedId) < 1 || toxic && !CreepingVines.plantSeat(scene, cwmx, cwmy)) {
        Energy.set(save, (save.energy ?? 0) + tillCost, Energy.maxEnergy(save));
        scene.updateEnergyDOM?.();
        persistSave(save);
        scene.flash('Planting cancelled.', sx, sy);
        return false;
      }
      scene.tilledSet.add(cellKey);
      stopRegrowthUnder(save, cwmx, cwmy, at.half);
      // The bed remembers the hoe that made it - that's the produce QUALITY a
      // crop planted here will carry (Crops.bedQuality). A better hoe is
      // therefore a better harvest, not just a cheaper one.
      Crops.setBedQuality(save, cellKey, save.relics?.hoe?.tier || 0);
      scene.questEvent?.('till');
      TAP_HANDLERS.find(h => h.name === 'plant').try({ ...ctx, at: live,
        plantSeedId: seedId, plantEnergyPaid: true });
      persistSave(save);
      // Now and then the hoe turns something up (items.js rollTillFind).
      const find = rollTillFind(Math.random, save.relics?.hoe?.tier || 0);
      if (find?.kind === 'treasure') {
        grantFoundTreasure(scene, save, sx, sy, '⛏', find.tier, '✨ BURIED TREASURE ✨');
        persistSave(save);
      } else if (find?.kind === 'item') {
        scene.addToInv(find.id, 1);
        persistSave(save);
        scene.flashLoot(`+1 ${ITEM_BY_ID[find.id]?.name || find.id}`, '#a7ffb0', 1, find.id);
      }
    } });
  }},

  // Bare tillable ground with no seed selected: inside a Nexus, name its
  // zone variant (the same line non-tillable ground gives in `flavor`).
  { name: 'zone-name', try: (ctx) => {
    const name = ctx.cell && zoneVariantNameAt(ctx.scene, ctx.cell);
    if (!name) return false;
    ctx.scene.flash(name, ctx.sx, ctx.sy);
    return true;
  }},
];

// Tap diagnostics. "Taps randomly stop working" is otherwise invisible — the
// DOM inventory bar keeps working because it isn't a canvas tap, so the only
// signal is that the world stops responding. When window.DEBUG_TAPS is on, this
// surfaces WHY a canvas tap produced no visible action: it flashes near the tap
// AND logs to console. Three telltales it distinguishes:
//   • "outside play area"  → the view-bounds guard rejected it; if EVERY tap
//      (even centre-screen) says this, scene.viewLeft/viewSize are corrupt.
//   • "an action was in progress" → a work wheel ate the tap (a STUCK wheel
//      shows this on every tap while nothing visibly progresses).
//   • "nothing here responded" → reached the handlers but none matched.
// The ABSENCE of any flash on a debug tap is itself the clue that the tap never
// reached interactTap at all (Phaser input disabled or an overlay swallowing it).
function _tapDiag(scene, sx, sy, reason) {
  if (typeof window === 'undefined' || !window.DEBUG_TAPS) return;
  try { console.debug('[tap]', reason, `@(${Math.round(sx)},${Math.round(sy)})`); } catch (_) {}
  if (typeof scene.flash === 'function') scene.flash(`⚠ ${reason}`, sx, sy);
}

// The seed action works at the player's feet, never at the peek camera.
function plantSelectedSeed(scene) {
  if (scene._busyWheel?.() || scene._zeroEnergyLocked?.()) return false;
  const selected = getSelectedSlot(scene.save);
  if (!selected || ITEM_BY_ID[selected.id]?.kind !== 'seed' || !(selected.count > 0)) return false;
  const wm = playerWorldM(scene), at = scene.worldMetersToScreen(wm.x, wm.y);
  const ctx = { scene, save: scene.save, wm, sx: at.x, sy: at.y, dirty: false, seedAction: true };
  if (TAP_HANDLERS.find(h => h.name === 'cell-resolve').try(ctx)) return false;
  if (!isTillableCell(ctx.cell) && !planterAt(ctx)) {
    scene.flash('Stand on clear soil to plant.', ctx.sx, ctx.sy);
    return false;
  }
  const planted = TAP_HANDLERS.find(h => h.name === 'plant').try(ctx)
    || TAP_HANDLERS.find(h => h.name === 'till').try(ctx);
  if (ctx.dirty) persistSave(scene.save);
  return !!planted;
}

function interactTap(scene, sx, sy) {
  if (sx < scene.viewLeft || sx > scene.viewLeft + scene.viewSize ||
      sy < scene.viewTop  || sy > scene.viewTop  + scene.viewSize) {
    _tapDiag(scene, sx, sy,
      `tap outside play area — x${Math.round(sx)} ∉ [${Math.round(scene.viewLeft)},`
      + `${Math.round(scene.viewLeft + scene.viewSize)}], y${Math.round(sy)} ∉ `
      + `[${Math.round(scene.viewTop)},${Math.round(scene.viewTop + scene.viewSize)}]`);
    return;
  }
  const wm = scene.screenToWorldMeters(sx, sy);
  // The player's position is NOT carried on ctx: every reach test goes through
  // tooFar → cellInReach (coords.js), which reads the player's feet cell off
  // the scene itself, so the handlers only need the tap.
  const building = buildingTapTarget(scene, sx, sy);
  // The prop whose drawn crown the tap landed on from a neighbouring cell
  // (Render.tallPropHit). The 'object' handler honours it only once the
  // tapped cell itself has turned out to hold nothing.
  const spill = typeof Render !== 'undefined' && Render.tallPropHit ? Render.tallPropHit(scene, sx, sy, wm) : null;
  const ctx = { scene, save: scene.save, wm, sx, sy, building, spill, dirty: false };
  // Ground behind partial cover is still drawn (only what stands on it is
  // hidden, per-handler), so only FULL cover's darkness gates a ground tap.
  const coverPoint = building || wm;
  const covered = typeof Visibility !== 'undefined' && Visibility.playerCover(scene, coverPoint.x, coverPoint.y) === Visibility.FULL;
  let consumedBy = null;
  for (const h of TAP_HANDLERS) {
    // An existing action can still be cancelled by tapping covered ground.
    if (h.name !== 'work-progress' && covered) return;
    const consumed = h.try(ctx);
    if (consumed === true || consumed === 'far') { consumedBy = h.name; break; }
  }
  if (ctx.dirty) persistSave(scene.save);
  // Surface the "my tap did nothing" cases so the player can see the cause.
  if (!consumedBy) {
    _tapDiag(scene, sx, sy, 'nothing here responded to the tap');
  } else if (consumedBy === 'work-progress') {
    _tapDiag(scene, sx, sy, 'an action was in progress — tap cancelled it');
  }
}
