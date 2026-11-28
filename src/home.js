// ── Home / start area ───────────────────────────────────────────────────────
// Central hub for "near the start" geometry + early-game home-area tuning.
//
// The player begins at HOME_LON/HOME_LAT (or a teleport override) — see
// app.js START_LON/START_LAT. `startWorldM` (app.js) is that spawn point in
// absolute world metres, the SAME space every generated object's x/y lives in
// (playerM starts at {0,0}, so the player literally stands on startWorldM).
//
// This module owns the geometry ("am I near home?") and the home-area tuning
// that isn't bound to one specific shop. Loaded BEFORE worldgen.js so tile
// generation can ask `HomeArea.isNear(...)` while building.
//
// ── INDEX of home-area customization still living elsewhere ──────────────────
// (Migrate each into here as it's next touched, routing through HomeArea.)
//   • Start origin / synthetic trailer ……… scene_shops.js  isStarterShop / ensureStarterShopId
//   • Home placement + cleared footing …… scene_venues.js _placeHome / clearHomeFooting
//   • Opening shot on Home ………………… app.js  _armHomeIntro / _tickHomeIntro (INTRO below)
//   • What a wreck can become, by count … houses.js  BUILD_OPTIONS / STORY_RESTORES
//   • Starter blacksmith (1st smithy) ……… houses.js  isStarterBlacksmith
//   • Shops sell a line by restore order … scene_shops.js  shopLine
//     (the first is the Seed Shop — see shops.js themeAt / roleLabel)
//   • First 8 delivery houses → T1 produce delivery.js Delivery.isEarly
//     (of which the first 7 walk delivery.js SCRIPTED_WISHLISTS — five
//      single-item asks, then the starter pair, then the flower trio)
//   • Starter supplies (seed crates, loose wood/rock) starter.js STARTER_LOOT
//   • Starting money / no free tools …… items.js STARTING_MONEY; a fresh save's
//                                        relic slots all default to null
//   • Fort unlock cost ………………………… houses.js  FORT_UNLOCK_WOOD
//
// Exposed as a global (no bundler): HomeArea
const HomeArea = {
  // World-metre position of the spawn/home origin. Set ONCE by the scene
  // (app.js) the moment startWorldM is known. Worldgen must NOT read it —
  // generation is the same for every player, and this is one player's home —
  // it is for per-player overlays applied after a tile is built
  // (applySoftwood). Null until then, which `isNear` treats as "not near
  // home" so nothing is mis-flagged before the origin exists.
  worldM: null,
  setOrigin(x, y) { this.worldM = { x, y }; },

  // Radius (m) of the "near the start" zone the softwood rule below uses.
  NEAR_M: 100,

  // True iff (x, y) world-metres is within `radiusM` of the spawn origin. Meant
  // as the shared "near home" test; today its one caller is softwoodSpeciesNear
  // below (via applySoftwood, app.js's per-player overlay) — a new home-area
  // feature should route through it rather than an inline hypot check, so the
  // zone keeps one definition.
  isNear(x, y, radiusM = HomeArea.NEAR_M, anchor = this.worldM) {
    if (!anchor) return false;
    const dx = x - anchor.x, dy = y - anchor.y;
    return dx * dx + dy * dy <= radiusM * radiusM;
  },

  // Per-player clearance, applied after generation so shared terrain stays
  // deterministic. Test the nearest point of the cell, including its edges.
  suppressExclusionRock(entry, tx, ty, tileEdgeM) {
    if (!this.worldM || (entry.depth || 0) !== 0 || !entry.grid) return 0;
    const n = entry.cellsPerEdge, cellM = tileEdgeM / n;
    let changed = 0;
    for (let i = 0; i < entry.grid.length; i++) {
      if (entry.grid[i] !== WorldGen.T.EXCLUSION_ROCK) continue;
      const x = tx * tileEdgeM + (i % n) * cellM;
      const y = ty * tileEdgeM + Math.floor(i / n) * cellM;
      const nearX = Math.max(x, Math.min(x + cellM, this.worldM.x));
      const nearY = Math.max(y, Math.min(y + cellM, this.worldM.y));
      if (!this.isNear(nearX, nearY, 50)) continue;
      const original = entry.variantBaseGrid?.[i];
      entry.grid[i] = original != null && original !== WorldGen.T.EXCLUSION_ROCK
        ? original : WorldGen.T.RESIDENTIAL;
      changed++;
    }
    return changed;
  },

  storeys(save) { return save?.homeStoreys === 2 ? 2 : 1; },

  // ── Home's footing ────────────────────────────────────────────────────
  // Where a placed Home sits, in cell offsets from the point it is placed
  // for (the player's first fix, or where they stand for "Move Home here"):
  // the house centred one cell ahead (its doorway row under the player)
  // and the firepit two cells behind the player.
  // A new game rotates these defaults into its first compass heading.
  // Explicit Home moves retain the north-up defaults.
  WAGON_OFFSET: { dx: 0, dy: -1 },
  FIREPIT_OFFSET: { dx: 0, dy: 2 },
  // Rotate the starting layout into the first compass heading, then snap to
  // cells once. Saved positions never follow later camera turns.
  placementOffsets(heading = 0) {
    const a = heading * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
    const turn = ({ dx, dy }) => ({ dx: Math.round(dx * c - dy * s), dy: Math.round(dx * s + dy * c) });
    return { wagon: turn(this.WAGON_OFFSET), firepit: turn(this.FIREPIT_OFFSET) };
  },
  // Where Home's firepit may go, best first, as cell offsets from the
  // player's anchor: the turned FIREPIT_OFFSET, then the ring one cell out
  // and the ring two out, each by distance from it — never the player's own
  // doorstep cell or the house's 2×2 footprint. Fixed order, so the same ground always
  // picks the same cell.
  firepitCandidates(preferred, wagon) {
    const d2 = (c) => (c.dx - preferred.dx) ** 2 + (c.dy - preferred.dy) ** 2;
    const out = [preferred];
    for (const r of [1, 2]) {
      const ring = [];
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        if (Math.abs(dx - wagon.dx) <= 1 && Math.abs(dy - wagon.dy) <= 1) continue;
        if (dx === preferred.dx && dy === preferred.dy) continue;
        ring.push({ dx, dy });
      }
      out.push(...ring.sort((a, b) => d2(a) - d2(b)));
    }
    // Never one of the house's cells (inHouse): the pit stands in the yard.
    return out.filter(c => !this.inHouse(c.dx - wagon.dx, c.dy - wagon.dy));
  },
  // The pit's cells between one wall of the house and a target cell beyond
  // it (cells from the house's anchor/wagon cell, best first): in the
  // doorway lane nearer the target, FIREPIT_OFFSET.dy cells past the
  // doorstep (the open-ground spacing), closer if the target comes sooner —
  // always short of it and never on the doorstep. None when the target is
  // right at the doorstep. The target is the street by the door
  // (scene_venues.js _homeNearestStreet), else the player.
  firepitCellsToward(side, target) {
    const { minCell, maxCell } = this.HOUSE;
    const n = this.SIDE_NORMAL[side];
    if (!n || !target) return [];
    const ns = n.dx + n.dy, alongY = n.dx === 0;
    const step = ns > 0 ? maxCell + 1 : 1 - minCell;   // doorstep, cells out along n
    const across = alongY ? target.dx : target.dy;
    const lane = across <= minCell ? minCell : maxCell;
    const targetOut = (alongY ? target.dy : target.dx) * ns;
    const out = [];
    for (let m = Math.min(this.FIREPIT_OFFSET.dy, targetOut - step - 1); m >= 1; m--) {
      const o = (step + m) * ns;
      out.push(alongY ? { dx: lane, dy: o } : { dx: o, dy: lane });
    }
    return out;
  },
  SIDE_NORMAL: { N: { dx: 0, dy: -1 }, S: { dx: 0, dy: 1 }, E: { dx: 1, dy: 0 }, W: { dx: -1, dy: 0 } },
  // Which side of the house a cell (from the anchor cell) lies on, by the
  // wider of its two gaps from the footprint ('N'/'S'/'E'/'W'); a diagonal
  // tie takes north/south. Null for a cell of the house itself.
  sideOfHouse(dx, dy) {
    const { minCell, maxCell } = this.HOUSE;
    const gap = (v) => (v > maxCell ? v - maxCell : v < minCell ? v - minCell : 0);
    const gx = gap(dx), gy = gap(dy);
    if (!gx && !gy) return null;
    if (Math.abs(gy) >= Math.abs(gx)) return gy > 0 ? 'S' : 'N';
    return gx > 0 ? 'E' : 'W';
  },
  // With no street by the door and the player outside the house, the pit's
  // cells on the player's side of the house, best first: between them and
  // the house (firepitCellsToward); with no room there, straight behind
  // them (FIREPIT_OFFSET.dy cells, then one — the open-ground layout when
  // they stand at the door); then round them, nearest first and nearer the
  // house on a tie. Never the player's own cell, so they are never
  // standing in it, nor the two cells outside the `door` wall's doorway.
  // Cells from the anchor; none from inside.
  playerSideFirepitCells(player, door) {
    const side = this.sideOfHouse(player.dx, player.dy);
    if (!side) return [];
    const n = this.SIDE_NORMAL[side], { minCell, maxCell } = this.HOUSE;
    const ns = n.dx + n.dy, alongY = n.dx === 0;
    const wallOut = ns > 0 ? maxCell : -minCell;      // the house's last row, out along n
    const out = this.firepitCellsToward(side, player);
    for (let m = this.FIREPIT_OFFSET.dy; m >= 1; m--) out.push({ dx: player.dx + n.dx * m, dy: player.dy + n.dy * m });
    const ring = [];
    for (const r of [1, 2]) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
      const c = { dx: player.dx + dx, dy: player.dy + dy };
      if ((alongY ? c.dy : c.dx) * ns <= wallOut) continue;   // not on the player's side
      ring.push({ c, d: dx * dx + dy * dy, o: (alongY ? c.dy : c.dx) * ns });
    }
    ring.sort((a, b) => a.d - b.d || a.o - b.o);
    const seen = new Set(out.map(c => c.dx + ',' + c.dy));
    for (const { c } of ring) if (!seen.has(c.dx + ',' + c.dy)) { seen.add(c.dx + ',' + c.dy); out.push(c); }
    const step = ns > 0 ? maxCell + 1 : 1 - minCell;
    const doorstep = (c) => side === door && (alongY ? c.dy : c.dx) * ns === step
      && (alongY ? c.dx : c.dy) >= minCell && (alongY ? c.dx : c.dy) <= maxCell;
    return out.filter(c => (c.dx !== player.dx || c.dy !== player.dy) && !doorstep(c));
  },
  // The firepit waits for the first compass reading — but only this long
  // (ms, from Home standing on the surface this session). A device that
  // never reports a heading (desktop, a phone without motion permission)
  // still gets its pit; the reading never changes which cell it takes.
  FIREPIT_COMPASS_GRACE_MS: 2000,
  // A tree's canopy rises into the cells north of its trunk, so a tree up to
  // this many cells due south of the pit would stand over the fire; Home's
  // footing sweep (scene_venues.js clearHomeFooting) fells those too.
  FIREPIT_CANOPY_CELLS: 2,
  // ── Your house ────────────────────────────────────────────────────────
  // A fallback Home is a 2×2-cell HOUSE anchored
  // on the wagon cell (WAGON_OFFSET keeps its name for the save's sake —
  // `starterTrailer` is the record, `starter_trailer` the id). It is stamped
  // into its tile as real building cells and a polygon ring
  // (scene_venues.js _stampHomeFootprint), so everything that reads building
  // cells — the spawn gate, the clutter moat, the tap zone, the overlay —
  // sees a building, and the building overlay draws it as walls with height
  // and thickness under a roof (building_overlay.js drawHome). While the
  // player stands on one of its cells (scene_venues.js homeInside) the roof
  // comes off and the lightmap masks everything outside the walls
  // (lighting.js paintIndoorMask).
  HOUSE: {
    minCell: -1, maxCell: 0, // fallback house: exactly two cells per side
    wallPx: 14,        // wall height, screen px (a fort's wall is 5)
    thicknessPx: 2,    // wall thickness, px — a third under the fort's 3 (owner, Oct 2026)
    ridgePx: 5,        // the roof's ridge above the eaves
    doorCells: 1,      // the doorway's width, cells, centred on the door side
    signLiftPx: 26,    // the sign's seat above the footprint's centre, px
    wall: { face: 0xa88a62, top: 0xe8dcc2, dark: 0x5e4730 },
    roof: { top: 0xa8463a, shade: 0x7f3329, lite: 0xcf6a53, dark: 0x5f2820 },
    // The world outside the house while the player is inside it: the
    // lightmap's multiply colour, how much of the picture it takes, and how
    // far its edge feathers into the room across the walls' outline
    // (lighting.js paintIndoorMask), map px.
    maskColour: 0x0a0d12, maskAlpha: 0.86, maskFeatherPx: 2,
    // The plank floor's scale against the cell (building_overlay.js
    // patternFor 'home'): 1/n, n planks' worth per native tile.
    floorTexScale: 0.5,
    // Where the planks sit against the cell lattice, px: the plank art's
    // board joints fall 4px into its 32px swatch (2px at floorTexScale), so
    // this lays one row of joints on every cell line instead of 2px beside it.
    floorTexOffsetPx: [-2, 0],
    // How the floor rules its cells (building_overlay.js drawHomeFloor):
    // solid (no gap) at this alpha, over the ground grid's ink and weight.
    floorGrid: { gap: 0, alpha: 0.22 },
  },
  // Is the cell (dx, dy) from the wagon cell one of the house's?
  inHouse(dx, dy) {
    const { minCell, maxCell } = this.HOUSE;
    return dx >= minCell && dx <= maxCell && dy >= minCell && dy <= maxCell;
  },
  // The 2×2 ring in world metres, offset half a cell from the saved anchor,
  // clockwise on screen: NW, NE, SE, SW.
  houseRingM(cx, cy, cellM) {
    const { minCell, maxCell } = this.HOUSE;
    const shift = (minCell + maxCell) * cellM / 2;
    cx += shift; cy += shift;
    const half = (maxCell - minCell + 1) * cellM / 2;
    return [{ x: cx - half, y: cy - half }, { x: cx + half, y: cy - half },
      { x: cx + half, y: cy + half }, { x: cx - half, y: cy + half }];
  },
  // How far (cells) from Home's anchor cell a road cell may be and still
  // decide the door's wall (scene_venues.js _homeDoorSideToStreet): the
  // door faces the nearest street; only with none that near does the
  // placement heading decide (doorSide).
  DOOR_STREET_CELLS: 6,
  // Which wall the door is in when no street is near: the side facing the
  // player's anchor, which sits at the turned WAGON_OFFSET's opposite. A
  // diagonal heading ties and takes the north/south answer.
  doorSide(heading = 0) {
    // In CELLS, as placed: the anchor is the turned WAGON_OFFSET's opposite.
    const w = this.placementOffsets(heading).wagon;
    const px = -w.dx, py = -w.dy;
    if (Math.abs(py) >= Math.abs(px)) return py > 0 ? 'S' : 'N';   // a diagonal ties: north/south
    return px > 0 ? 'E' : 'W';
  },
  // The doorway's centre on that wall, world metres.
  doorPointM(cx, cy, cellM, side) {
    const { minCell, maxCell } = this.HOUSE;
    const shift = (minCell + maxCell) * cellM / 2;
    cx += shift; cy += shift;
    const half = (maxCell - minCell + 1) * cellM / 2;
    if (side === 'N') return { x: cx, y: cy - half };
    if (side === 'E') return { x: cx + half, y: cy };
    if (side === 'W') return { x: cx - half, y: cy };
    return { x: cx, y: cy + half };
  },
  // Home's sign over the roof, nudged off its centred spot (render.js).
  SIGN_NUDGE_PX: { x: -3, y: 4 },
  // While the player is inside, the sign's gap above the lit room's top
  // edge, px — it reads in the mask's dark rather than over the floor.
  INDOOR_SIGN_GAP_PX: 2,
  // Smoke wisping off the cold pit (render.js): `puffs` soft grey puffs, each
  // rising `risePx` over `periodMs` with a sideways sway, growing from
  // radiusPx[0] to radiusPx[1] and fading out from `alpha`.
  FIREPIT_SMOKE: { puffs: 3, periodMs: 6500, risePx: 38, swayPx: 4,
    radiusPx: [3.5, 9], alpha: 0.85, color: 0x57514c },
  // Is the cell (dx, dy) from the spawn anchor part of Home's footing — the
  // house's four cells, plus the firepit? The
  // starter passes keep their crates, plot and ring out of it, and
  // clearHomeFooting (scene_venues.js) sweeps it. The anchor's own 3x3 is
  // included too: a save placed before the wagon moved north has its
  // trailer ON the anchor.
  inFooting(dx, dy) {
    const w = this.WAGON_OFFSET, p = this.FIREPIT_OFFSET;
    if (this.inHouse(dx - w.dx, dy - w.dy)) return true;
    if (Math.abs(dx) <= 1 && Math.abs(dy) <= 1) return true;
    return dx === p.dx && dy === p.dy;
  },

  // The opening shot of a new game: the camera starts zoomed in until
  // `viewCells` cells span the map frame, centred `focus` cells from the
  // player (up, and a little toward the house's middle), so the house fills
  // the top half and the player stands in its doorway. Once no dialog covers
  // the map it holds `holdMs`, regardless of pending Home placement, then
  // eases back out to the normal view over `outMs`. Home's sign is hidden
  // until the hold begins,
  // then types out one character every `labelCharMs` (every session types
  // it once; a returning player's starts on the first frame).
  INTRO: { viewCells: 4.5, focus: { dx: -0.2, dy: -0.5 }, holdMs: 2000, outMs: 4000, labelCharMs: 85 },

  // Doubled in Oct 2026 (was 10 trails within 24 cells): the cap and the
  // search area both, so twice the chests get a trail whichever binds.
  CHEST_TRAIL_LIMIT: 20,
  // The lowest chest tier a trail leads to, and what the chest at a trail's
  // end adds to its roll (interactables.js chest open: isTrailChest).
  CHEST_TRAIL_MIN_TIER: 2,
  CHEST_TRAIL_TIER_BONUS: 1,
  // How far from the PLAYER (cells) a chest may lie and still get a trail.
  // Until Oct 2026 trails only led to chests inside Home's ring, which almost
  // never held a T2+ chest, so few players ever saw one.
  CHEST_TRAIL_RADIUS_CELLS: 34,

  // Optional treasure trails lead to the nearest unopened T2+ surface chests
  // and unfound, uncovered X marks around the player, anywhere on the surface.
  // Crates never get one. Pick by distance and id, so streaming order never
  // reshuffles the trails.
  chestTrailCandidates(scene, anchor = scene.startWorldM && scene.playerM ? playerWorldM(scene) : null) {
    if (!anchor || !Number.isFinite(anchor.x) || (scene.depth || 0) !== 0 || !(scene.cellM > 0)) return [];
    const opened = new Set(scene.save.opened || []), candidates = new Map();
    const found = new Set(scene.save.foundTreasures || []);
    const radius = this.CHEST_TRAIL_RADIUS_CELLS * scene.cellM;
    for (const entry of WorldGen.tileCache.values()) {
      if ((entry.depth || 0) !== 0) continue;
      for (const tr of [entry.treasure, ...(entry.parkingTreasures || []), ...(entry.extraTreasures || [])]) {
        if (!tr?.id || found.has(tr.id) || !this.isNear(tr.x, tr.y, radius, anchor)
            || (typeof treasureExposed === 'function' && !treasureExposed(tr, scene))) continue;
        candidates.set(tr.id, tr);
      }
      for (const o of entry.objects || []) {
        if (o.kind !== 'chest' || !o.id || String(o.id).startsWith('chest_start_')
            || (o.depth || 0) !== 0 || opened.has(o.id)
            || !this.isNear(o.x, o.y, radius, anchor)
            || chestTier(o) < this.CHEST_TRAIL_MIN_TIER || chestLook(o).texKey !== 'chest') continue;
        candidates.set(o.id, o);
      }
    }
    const distance = o => (o.x - anchor.x) ** 2 + (o.y - anchor.y) ** 2;
    return [...candidates.values()].sort((a, b) => distance(a) - distance(b)
      || String(a.id).localeCompare(String(b.id))).slice(0, this.CHEST_TRAIL_LIMIT);
  },

  // Is this chest a trail's end right now (one of chestTrailCandidates)?
  isTrailChest(scene, o) {
    if (!o?.id || !scene?.save) return false;
    return this.chestTrailCandidates(scene).some(c => c.id === o.id);
  },

  // Trees within NEAR_M of the start are SOFTWOOD (species 'pine'). The early
  // game needs wood for the starter blacksmith's first tools, and softwood
  // fells one axe-tier easier than the default (util.js treeSpeciesTierShift),
  // so the home grove is reliably harvestable bare-handed / with a Wood axe.
  // Returns the species string to store on the tree (the fallback elsewhere).
  //
  // A PER-PLAYER OVERLAY, never a generation input: where "home" is differs
  // per save, so worldgen generates the world's species and applySoftwood
  // (below) stamps this rule onto a built tile's trees for THIS player.
  // Includes legacy bush-sized trees, which now use the small tree canopy.
  // Habitat- and street-assigned species are preserved by applySoftwood.
  softwoodSpeciesNear(x, y, fallbackSpecies) {
    return this.isNear(x, y) ? 'pine' : fallbackSpecies;
  },

  // The overlay itself: re-species every generated `tree` object in `objects`
  // by softwoodSpeciesNear. Idempotent. Call it once per built entry, in the
  // spawn pass (scene_creatures.js spawnInTile), which a rebuilt entry re-runs
  // (the `_spawned` gate) since a rebuild mints fresh objects. Fruit trees and
  // non-trees are left alone. Returns the number of trees it changed.
  applySoftwood(objects) {
    if (!objects || !this.worldM) return 0;
    let n = 0;
    for (const o of objects) {
      if (!o || o.kind !== 'tree' || o.treeSpeciesFixed === true) continue;
      const sp = this.softwoodSpeciesNear(o.x, o.y, o.species, o.size);
      if (sp !== o.species) { o.species = sp; n++; }
    }
    return n;
  },

  // ── Starter provisioning ──────────────────────────────────────────────
  // The starter ladder assumes the world around spawn can teach it: something
  // to chop, something to mine, and a wreck to rebuild. A parkland or rural
  // spawn can have no OSM buildings (so "Rebuild a neighbour" never fires), and
  // a downtown spawn has only large hardwoods needing a Gold axe. So the home
  // area is AUDITED against a quota and only the shortfall is synthesized;
  // home keeps looking like the player's actual street.
  //
  // Geometry, in CELLS from the spawn anchor, measured against what the player
  // can perceive: the viewport is VIEW_CELLS (11) wide with the player in the
  // middle, so they see 5 cells in every direction.
  //   0..POCKET_CELLS   the cleared tutorial pocket (app.js CLEAR_R, derived
  //                     from this number). Kept clean so the crate trail and
  //                     starter soil plot read without competing scenery —
  //                     EXCEPT one token tree and one token rock, in plain
  //                     sight from Home. Exactly the opening screen.
  //   RING_MIN..RING_MAX  where the rest goes: it begins at the screen's edge,
  //                     so the pocket reads as a clearing RINGED by the
  //                     neighbourhood.
  //
  // If the pocket is ever widened, widen the view with it, or the ring is
  // seated beyond the visible area and fog and goes missing.
  //
  // RING_MIN is also where the fog begins: app.js HOME_REVEAL_CELLS is 6, one
  // cell past the player's sight, so the first ring of scenery is lit. The
  // rest of the band (7..16) is walked to, not given.
  POCKET_CELLS: 5,
  RING_MIN_CELLS: 6,
  RING_MAX_CELLS: 16,
  // How far the search may reach when the ring band cannot supply the quota
  // (a spawn on a pier, riverbank, marina, or inside a solid block of
  // buildings): the band widens outward until it finds ground, rather than
  // seating nothing. ~280 m.
  RING_MAX_ESCALATED_CELLS: 40,

  // What must be reachable on foot before the ladder can be completed.
  // Counted across the pocket AND the ring together — a tree is a tree
  // wherever it stands.
  //
  // `ladder` is a WAY DOWN — one cave entrance in the home area, so the
  // underground is within sight of home. A quota of ONE: worldgen scatters
  // entrances at ~30% per residential rock cluster (maybePlaceCaveEntrance),
  // but "somewhere on the tile" is not "in the ring". The audit counts any
  // down-staircase already standing, so a second is added only when the
  // neighbourhood didn't supply one.
  //
  // `mushroom` is FOOD, not a ladder lesson. Energy is the early game's real
  // constraint and a mushroom is 21 of it (items.js FOOD_ENERGY), so six is over
  // one full tank. Bounded on purpose: a picked wild plant never regrows
  // (save.picked is keyed by its cell id), so this is a one-time cushion while
  // the first crop matures. The residential flora window (biome_profiles.js) is
  // thin enough that a suburban spawn can have none in reach.
  QUOTA: { tree: 50, rock: 50, wreck: 6, ladder: 1, mushroom: 6, berry: 4, flint: 1 },
  // `berry` and `flint` are seated in their own bands rather than the ring
  // (owner, Nov 2026: "add 4 berry bushes near starting area… a flint on
  // ground a little further than bushes"). A band is [min, max] cells from
  // the anchor, and only what stands inside a kind's band counts toward it:
  // a bush at the ring's far edge is not "near".
  STARTER_BANDS: { berry: [6, 8], flint: [9, 11] },
  // Only the opening supply needs to be bare-hand harvestable. Preserve the
  // remaining natural trees at their grown sizes for later axes.
  BARE_HAND_TREE_MIN: 10,
  STARTER_TREE_SIZE_WEIGHTS: { small: 0.7, medium: 0.2, large: 0.1 },
  starterTreeSize(rng) {
    let roll = rng();
    for (const [size, weight] of Object.entries(this.STARTER_TREE_SIZE_WEIGHTS)) {
      roll -= weight;
      if (roll < 0) return size;
    }
    return 'large';
  },
  // Of that quota, how many must sit inside the pocket as the visible example:
  // GUARANTEED, since the pocket is deliberately cleared of trees and rocks.
  TOKEN: { tree: 1, rock: 1 },
  // ...but not right against the door: the house fills the eight cells round
  // the wagon cell and the crate trail seats from 2 cells out.
  TOKEN_MIN_CELLS: 4,

  // A tree a player with NO axe can fell: small + softwood is tier 0 via
  // util.js treeAxeReqTier (size 'small' = 1, pine shifts −1). Deliberately
  // not a bush — a bush renders as scrub, and the point is to show the player
  // what a choppable TREE looks like.
  STARTER_TREE: { species: 'pine', size: 'small' },
  // A rock bare hands can break: interactables.js treats yieldTier <= 1 as
  // "plain rock" and skips the pick gate entirely.
  STARTER_ROCK: { yieldTier: 1, requiredTier: 1 },
  // Food that needs no tool at all — a wild plant, picked bare-handed like any
  // other. Lives in the tile's `wildplants` stream, not `objects`, which is the
  // one place the starter provision crosses into a second stream.
  STARTER_MUSHROOM: { crop: 'mushroom' },
  // A plain berry bush (picked bare-handed, items.js BUSH_CROPS) and a flint
  // nodule on the ground (picked instantly, WILDPLANT_RULES.flint). Also
  // wild plants, so they share STARTER_MUSHROOM's stream.
  STARTER_BERRY: { crop: 'berry' },
  STARTER_FLINT: { crop: 'flint' },
  // The wild-plant starter kinds, record kind -> its row above.
  starterWildplant(kind) {
    return kind === 'berry' ? this.STARTER_BERRY : kind === 'flint' ? this.STARTER_FLINT
      : kind === 'mushroom' ? this.STARTER_MUSHROOM : null;
  },

  // Can a beginner harvest this with the empty relic set they start with? Both
  // read the SHIPPING gate helpers so a change to the axe ladder or pick gate
  // can't leave the starter area full of things that aren't usable.
  //
  // A FRUIT tree is not a tree here: it is never chopped (its only interaction
  // is the pick, interactables.js fruittree) so it can't fill the chop quota,
  // and must never be tamed — stamping STARTER_TREE's species onto it made an
  // apple tree 'pine', which is not an item.
  isStarterTree(o) {
    if (!o || o.kind !== 'tree') return false;
    return (typeof treeAxeReqTier === 'function') ? treeAxeReqTier(o) === 0 : false;
  },
  isStarterRock(o) {
    if (!o || o.kind !== 'mineralrock') return false;
    return (o.yieldTier || 1) <= 1;
  },
  // A wild plant that feeds the player. Wild plants carry `crop`, not `kind` —
  // they are a separate stream from objects (see STARTER_MUSHROOM).
  isStarterMushroom(w) {
    return !!w && w.crop === this.STARTER_MUSHROOM.crop;
  },
  // A house the ladder's "Rebuild a neighbour" step can be performed on: a
  // plain small house, which renders as a wreck until restored. Forts (11) and
  // civic slabs (12) never wreck, and neither does HOME (render.js _houseRole
  // returns 'trailer' for it, never restorable).
  isStarterWreck(o, homeId) {
    if (!o || o.kind !== 'house') return false;
    if (homeId && o.id === homeId) return false;
    return o.tier == null || o.tier === 9;
  },

  // Would makeStarterUsable() succeed on this? Answered by trying it on a COPY
  // so it cannot disagree with the real thing. A SHINY tree is pinned to the
  // Gold-axe tier by its id (util.js treeAxeReqTier), so respeciating cannot
  // help and it must not be counted.
  canBeStarterUsable(o) {
    if (!o) return false;
    const probe = { ...o };
    this.makeStarterUsable(probe);
    return (probe.kind === 'mineralrock') ? this.isStarterRock(probe) : this.isStarterTree(probe);
  },

  // Bring a real tree/rock down to something a beginner can work, IN PLACE.
  // Preferred over adding another one beside it: the player's own street tree
  // stays their street tree, it just isn't a Gold-axe hardwood any more.
  // Returns true if the object was changed.
  makeStarterUsable(o) {
    if (!o) return false;
    if (o.kind === 'tree') {   // never a fruittree — see isStarterTree
      if (this.isStarterTree(o)) return false;
      o.species = this.STARTER_TREE.species;
      o.size = this.STARTER_TREE.size;
      // The renderer caches resolved art on the record (render.js
      // _renderAppearance). Evict it here so an in-place downgrade cannot
      // freeze the old hardwood look until a tile rebuild.
      delete o._renderAppearance;
      return true;
    }
    if (o.kind === 'mineralrock') {
      if (this.isStarterRock(o)) return false;
      o.yieldTier = this.STARTER_ROCK.yieldTier;
      o.requiredTier = this.STARTER_ROCK.requiredTier;
      delete o._renderAppearance;
      return true;
    }
    return false;
  },

  // Distance from the spawn anchor in CELLS (Chebyshev — the same metric the
  // pocket clearing and the crate seating use, so the three agree on "near").
  cellsFromAnchor(x, y, anchorX, anchorY, cellM) {
    return Math.max(Math.abs(x - anchorX), Math.abs(y - anchorY)) / cellM;
  },

  // THE AUDIT. Given the objects already in the home area, work out what is
  // missing. Pure — no scene, tile or RNG — so the policy is headless-testable.
  //
  // Returns:
  //   downgrade  objects to run makeStarterUsable() on (unusable naturals
  //              standing in the area — modify rather than crowd)
  //   need       how many of each to synthesize, after counting what is
  //              usable and what the downgrades will make usable
  //   tokens     whether the pocket still lacks its example tree / rock
  //   opts.homeId       the player's Home house id, so it isn't counted as a wreck
  //   opts.radiusCells  how far out to look (default RING_MAX_CELLS); widened
  //                     when an earlier pass escalated past the band, so what it
  //                     seated out there still counts.
  //   opts.wildplants   the area's wild-plant stream, separate in the tile
  //                     (entry.wildplants, keyed by `crop` not `kind`).
  planStarterProvision(objects, anchorX, anchorY, cellM, opts) {
    const homeId = opts && opts.homeId;
    const radius = (opts && opts.radiusCells) || this.RING_MAX_CELLS;
    const have = { tree: 0, rock: 0, wreck: 0, ladder: 0, mushroom: 0, berry: 0, flint: 0 };
    const pocket = { tree: 0, rock: 0 };
    let bareHandTrees = 0;
    // Tameable-but-currently-unusable naturals, kept with their distance so
    // the nearest can be preferred below.
    const candidates = { tree: [], rock: [] };
    for (const o of (objects || [])) {
      const d = this.cellsFromAnchor(o.x, o.y, anchorX, anchorY, cellM);
      if (d > radius) continue;
      if (o.kind === 'house') {
        if (this.isStarterWreck(o, homeId)) have.wreck++;
        continue;
      }
      // A way DOWN only. The up-staircase every cave level carries at the home
      // cell (app.js _ensureHomeUpStair) is not an entrance — counting it would
      // convince the audit the surface already has a mine mouth.
      if (o.kind === 'staircase') {
        if (o.dir === 'down') have.ladder++;
        continue;
      }
      // A fruit tree is scenery to this audit: not choppable, not tameable
      // (isStarterTree), so it neither fills the tree quota nor gets stamped.
      const isTree = o.kind === 'tree';
      const isRock = o.kind === 'mineralrock';
      if (!isTree && !isRock) continue;
      const kind = isTree ? 'tree' : 'rock';
      if (isTree ? this.isStarterTree(o) : this.isStarterRock(o)) {
        have[kind]++;
        if (isTree) bareHandTrees++;
        if (d <= this.POCKET_CELLS) pocket[kind]++;
      } else if (o._synthetic) {
        // Seated by an earlier provisioning pass at a deliberately rolled
        // rarity: fills its slot in the quota; never replace or downgrade it.
        have[kind]++;
      } else if (this.canBeStarterUsable(o)) {
        // Untameable ones (a shiny tree) are skipped entirely — they are
        // scenery as far as the quota is concerned.
        candidates[kind].push({ o, d });
      }
    }
    // Tame ONLY as many as the quota is short by, nearest first, so a wooded
    // street isn't flattened into saplings.
    const downgrade = [];
    for (const kind of ['tree', 'rock']) {
      const short = Math.max(0, this.QUOTA[kind] - have[kind]);
      if (!short) continue;
      candidates[kind].sort((a, b) => a.d - b.d);
      const tameLimit = kind === 'tree'
        ? Math.max(0, Math.min(this.BARE_HAND_TREE_MIN, this.QUOTA.tree) - bareHandTrees)
        : short;
      let tamed = 0;
      for (const c of candidates[kind].slice(0, short)) {
        have[kind]++;
        if (tamed < tameLimit) {
          downgrade.push(c.o);
          tamed++;
          if (c.d <= this.POCKET_CELLS) pocket[kind]++;
        }
      }
    }
    // Food already growing in the area counts, like a usable tree. No
    // downgrade path for a wild plant.
    for (const w of ((opts && opts.wildplants) || [])) {
      const d = this.cellsFromAnchor(w.x, w.y, anchorX, anchorY, cellM);
      if (this.isStarterMushroom(w)) { if (d <= radius) have.mushroom++; continue; }
      // A golden bush is still a berry bush to the quota.
      const kind = (w.crop === 'berry' || w.crop === 'goldenberry') ? 'berry' : w.crop === 'flint' ? 'flint' : null;
      if (!kind) continue;
      const [lo, hi] = this.STARTER_BANDS[kind];
      if (d >= lo - 1 && d <= hi + 1) have[kind]++;   // cell centres sit up to a cell off the band
    }
    return {
      downgrade,
      need: {
        tree:     Math.max(0, this.QUOTA.tree     - have.tree),
        rock:     Math.max(0, this.QUOTA.rock     - have.rock),
        wreck:    Math.max(0, this.QUOTA.wreck    - have.wreck),
        ladder:   Math.max(0, this.QUOTA.ladder   - have.ladder),
        mushroom: Math.max(0, this.QUOTA.mushroom - have.mushroom),
        berry:    Math.max(0, this.QUOTA.berry    - have.berry),
        flint:    Math.max(0, this.QUOTA.flint    - have.flint),
      },
      // Independent of `need`: a lush neighbourhood can satisfy the whole
      // quota out in the ring and still leave the cleared pocket empty.
      tokens: {
        tree: pocket.tree < this.TOKEN.tree,
        rock: pocket.rock < this.TOKEN.rock,
      },
    };
  },
};
