// Starter-area setup — the deterministic doorstep ring laid out around a new
// save's first spawn: the 3 starter crates, the Old Chest, the starter soil
// plot, nearby gatherable resources (trees, rocks, berries, mushrooms, flint,
// wrecks, cave ladder), the doorstep greeter, and the story neighbours.
//
// MapScene keeps one-line wrappers delegating to Starter.<name>(this, …), and
// these functions call each other through `scene` so test stubs can override
// individual passes.

(function (root) {
  'use strict';

  const STARTER_LOOT = [
    { id: 'potato_seed', qty: 9 },
    { id: 'rubble',      qty: 9 },
    { id: 'wood',        qty: 9 },
  ];

  // Compact deterministic doorstep resource ring around Home.
  const RING_QUOTA = { tree: 10, rock: 10, wreck: 2, ladder: 1, mushroom: 6, berry: 4, flint: 1 };
  const STARTER_HOME_V = 2;
  const WARDEN_MIN_CELLS = 3;
  const WARDEN_MAX_CELLS = 6;
  const NEIGHBOUR_MAX_CELLS = 8;

  function starterTrailAnchor(scene) {
    const anchor = HomeArea.startPosition(scene);
    if (!anchor || anchor === scene.save.starterCratesAt) return anchor;
    if (scene._sandboxMode) return null;
    scene.save.starterCratesAt = { x: anchor.x, y: anchor.y };
    if (typeof persistSave === 'function') persistSave(scene.save);
    return scene.save.starterCratesAt;
  }

  function pestFreeZone(scene, tx, ty) {
    const sv = scene.save;
    if (!sv || sv.hasHarvested) return null;
    if (typeof Difficulty !== 'undefined' && !Difficulty.get().pestAmnesty) return null;
    const a = HomeArea.startPosition(scene);
    if (!a) return null;
    const cellM = rowCellM(scene, ty);
    const cx = Math.floor((a.x - tx * scene.tileEdgeM) / cellM);
    const cy = Math.floor((a.y - ty * scene.tileEdgeM) / cellM);
    return {
      cx, cy, r: PEST_FREE_CELLS,
      has: (ix, iy) => Math.max(Math.abs(ix - cx), Math.abs(iy - cy)) <= PEST_FREE_CELLS,
    };
  }

  function setStarterCratesAt(scene, x, y) {
    const sv = scene.save;
    if (scene._sandboxMode) return;
    if (Number.isFinite(sv.starterCratesAt?.x) && Number.isFinite(sv.starterCratesAt.y)) return;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    sv.starterCratesAt = { x, y };
    HomeArea.setOrigin(x, y);
    if (typeof persistSave === 'function') persistSave(sv);
    if ((scene.depth || 0) !== 0) return;
    for (const [key, entry] of WorldGen.tileCache) {
      if (!entry._spawned) continue;
      const [, tx, ty] = key.split('/').map(Number);
      HomeArea.applySoftwood(entry.objects);
      HomeArea.suppressExclusionRock(entry, tx, ty, scene.tileEdgeM);
      placeHammerChest(scene, entry, tx, ty);
      placeStarterSpears(scene, entry, tx, ty);
      placeStarterRareDrake(scene, entry, tx, ty);
    }
    HomeVariant.refresh(scene);
    const home = scene._starterTileEntry();
    if (home) {
      scene._placeStarterTrail(home.entry, home.tx, home.ty);
      scene._stripStarterCrates(home.entry);
      scene._placeHomeGreeter(home.entry, home.tx, home.ty);
      scene._placeSafeAreaWarden(home.entry, home.tx, home.ty);
    }
    EnemySpawns.refreshHomeFauna(scene);
  }

  // Deterministic doorstep ring: clear procedural clutter in Home's immediate
  // pocket (keeping real detected trees), seat the Old Chest one screen out,
  // place all 3 supply crates cleanly around the doorstep, then carve the soil
  // plot, provision nearby gatherable resources, and scatter the starter stash.
  // Find a deterministic walkable seat on `entry` along a circular ring of
  // `radiusM` around Home, snapping to the save's absolute grid when loaded.
  function findStarterRingSeat(scene, entry, tx, ty, radiusM, seedKey, angleOffset = 0, outsideFooting = false) {
    if (!entry?.grid || typeof WorldGen === 'undefined') return null;
    const anchor = scene?.save?.starterCratesAt || scene?._starterTrailAnchor?.();
    if (!anchor || !Number.isFinite(anchor.x) || !Number.isFinite(anchor.y)) return null;
    const edgeM = scene.tileEdgeM || entry.tileEdgeM || 0;
    if (!(edgeM > 0)) return null;
    const rng = WorldGen.makeRng(fnv1a(`${seedKey}:${Math.round(anchor.x)}:${Math.round(anchor.y)}`));
    const baseAng = rng() * Math.PI * 2 + angleOffset;
    const tx0 = tx * edgeM, ty0 = ty * edgeM;
    const f = WorldGen.tileFrame(entry, tx, ty, edgeM);
    const { N } = f;
    const occupied = WorldGen.occupiedIndexSet(f, entry.objects, entry.wildplants);
    const spawnOpts = WorldGen.spawnOptsOf(entry, { occupied });
    const tryTarget = (targetX, targetY) => {
      if (targetX < tx0 || targetX >= tx0 + edgeM || targetY < ty0 || targetY >= ty0 + edgeM) return null;
      const base = f.cellOf(targetX, targetY);
      let seat = null;
      for (let r = 0; r <= 24 && !seat; r++) {
        let bestD2 = Infinity;
        WorldGen.ringCells(base.ix, base.iy, r, r, (cx, cy) => {
          if (!f.inTile(cx, cy) || occupied.has(cy * N + cx)) return;
          const t = entry.grid[cy * N + cx];
          if (t === WorldGen.T.WATER || WorldGen.isBuildingTerrain(t) || WorldGen.isCobbleTerrain(t)) return;
          if (!WorldGen.isSpawnCell(entry.grid, N, N, cx, cy, spawnOpts, 'minor')) return;
          const c = f.centre(cx, cy);
          if (outsideFooting && typeof HomeArea !== 'undefined' && HomeArea.inFooting?.(c.x, c.y)) return;
          const d2 = (c.x - targetX) ** 2 + (c.y - targetY) ** 2;
          if (d2 < bestD2) { bestD2 = d2; seat = c; }
        });
      }
      return seat;
    };
    const primaryX = anchor.x + Math.cos(baseAng) * radiusM;
    const primaryY = anchor.y + Math.sin(baseAng) * radiusM;
    let seat = tryTarget(primaryX, primaryY);
    if (!seat && primaryX >= tx0 && primaryX < tx0 + edgeM && primaryY >= ty0 && primaryY < ty0 + edgeM) {
      for (let step = 1; step <= 12 && !seat; step++) {
        const sign = step % 2 === 1 ? 1 : -1;
        const a = baseAng + sign * Math.ceil(step / 2) * (Math.PI / 6);
        seat = tryTarget(anchor.x + Math.cos(a) * radiusM, anchor.y + Math.sin(a) * radiusM);
      }
    }
    if (!seat) return null;
    const abs = (typeof worldMetersToAbsCell === 'function' && scene?.originPx && scene?.startWorldM && Number.isFinite(scene?.mPerPx))
      ? worldMetersToAbsCell(scene, seat.x, seat.y) : null;
    return abs ? absCellCenterMeters(scene, abs.cellIX, abs.cellIY) : seat;
  }

  // Deterministic Key Item chest at ~55m in Ring 1 containing the first Hammer.
  function placeHammerChest(scene, entry, tx, ty) {
    const id = 'chest_key_hammer';
    for (const te of WorldGen.tileCache.values()) {
      if (te?.objects?.some(o => o.id === id)) return null;
    }
    const at = findStarterRingSeat(scene, entry, tx, ty, 55, 'key-hammer');
    if (!at) return null;
    entry.objects = entry.objects || [];
    const chest = WorldGen.makeObject('chest', at.x, at.y, id, { keyItemId: 'hammer', tierSeed: 2 });
    entry.objects.push(chest);
    return chest;
  }

  // Deterministic pack of 5 Throwing Spears at ~75m in Ring 1 for ranged practice.
  function placeStarterSpears(scene, entry, tx, ty) {
    const id = `starter_spears_${tx}_${ty}`;
    for (const te of WorldGen.tileCache.values()) {
      if (te?.objects?.some(o => o.id && o.id.startsWith('starter_spears_'))) return null;
    }
    const at = findStarterRingSeat(scene, entry, tx, ty, 75, 'starter-spears', 1.9, true);
    if (!at) return null;
    entry.objects = entry.objects || [];
    const pile = WorldGen.makeObject('groundstack', at.x, at.y, id, {
      itemId: 'throwing_spear',
      qty: 5,
      _synthetic: true,
    });
    entry.objects.push(pile);
    return pile;
  }

  // Deterministic flee-only Golden Drake runner at ~155m in Ring 2.
  function placeStarterRareDrake(scene, entry, tx, ty) {
    const id = 'starter_golden_drake';
    if (scene?.save?.caught?.includes(id)) return null;
    for (const te of WorldGen.tileCache.values()) {
      if (te?.creatures?.some(c => c.id === id)) return null;
    }
    const at = findStarterRingSeat(scene, entry, tx, ty, 155, 'starter-rare-drake', 3.7, true);
    if (!at) return null;
    entry.creatures = entry.creatures || [];
    const drake = WorldGen.makeCreature('golden_drake', at.x, at.y, id, {
      _starterRare: true,
      depth: 0,
      shiny: false,
    });
    entry.creatures.push(drake);
    return drake;
  }

  function placeStarterTrail(scene, entry, tx, ty) {
    const anchor = scene.save.starterCratesAt || scene._starterTrailAnchor();
    if (!anchor || entry._starterTrail) return;
    entry._starterTrail = true;
    entry.objects = entry.objects || [];
    const f = WorldGen.tileFrame(entry, tx, ty, scene.tileEdgeM);
    const { N } = f;
    const isWay = (t) => WorldGen.isCobbleTerrain(t);
    const { ix: spawnIX, iy: spawnIY } = f.cellOf(anchor.x, anchor.y);

    const CLEAR_R = HomeArea.POCKET_CELLS;
    const STRIP_KINDS = new Set(['mineralrock', 'tree', 'fruittree', 'groundstack']);
    const isRealTree = (o) => isTreeLike(o.kind) && (o.individual || o.crown_color || o.size);
    const nearSpawn = (wx, wy) => {
      const c = f.cellOf(wx, wy);
      return Math.max(Math.abs(c.ix - spawnIX), Math.abs(c.iy - spawnIY)) <= CLEAR_R;
    };
    entry.objects = entry.objects.filter(o =>
      isRealTree(o) || !STRIP_KINDS.has(o.kind) || !nearSpawn(o.x, o.y));
    if (Array.isArray(entry.wildplants)) {
      entry.wildplants = entry.wildplants.filter(w => !nearSpawn(w.x, w.y));
    }

    const occupied = WorldGen.occupiedIndexSet(f, entry.objects, entry.wildplants);
    const spawnOpts = WorldGen.spawnOptsOf(entry, { occupied });
    const usedSeats = new Set();
    const seated = [];
    const pickedSupplies = new Set(scene.save.picked || []);

    const seatOK = (cx, cy) => {
      if (!f.inTile(cx, cy)) return false;
      const t = entry.grid[cy * N + cx];
      if (isWay(t) || t === WorldGen.T.WATER || WorldGen.isBuildingTerrain(t)) return false;
      if (usedSeats.has(cx + ',' + cy) || HomeArea.inFooting(cx - spawnIX, cy - spawnIY)) return false;
      return WorldGen.isSpawnCell(entry.grid, N, N, cx, cy, spawnOpts, 'minor');
    };

    const seatSupply = (cx, cy, i) => {
      const raw = f.centre(cx, cy);
      const { cellIX, cellIY } = worldMetersToAbsCell(scene, raw.x, raw.y);
      const { x: wmx, y: wmy } = absCellCenterMeters(scene, cellIX, cellIY);
      const loot = STARTER_LOOT[i], id = `chest_start_${tx}_${ty}_${[1, 3, 4][i]}`;
      const qty = pickedSupplies.has(id) ? 0 : loot.qty
        - (pickedSupplies.has(`${id}_1`) ? 3 : 0)
        - (pickedSupplies.has(`${id}_2`) ? 3 : 0);
      if (qty > 0) entry.objects.push(WorldGen.makeObject('chest', wmx, wmy, id,
        { fixedLoot: { ...loot, qty }, crate: true }));
      usedSeats.add(cx + ',' + cy);
      seated.push({ cx, cy });
    };

    const trail = scene._placeStarterRelicChest(entry, tx, ty, spawnIX, spawnIY, usedSeats, null);
    const chestCell = trail?.chest ? f.cellOf(trail.chest.x, trail.chest.y) : null;
    const baseBearing = chestCell ? Math.atan2(chestCell.iy - spawnIY, chestCell.ix - spawnIX) : 0;

    // Pick the best legal doorstep-ring cell for each crate, preferring its
    // target bearing while staying visible from Home and spaced apart.
    const visibleR = Math.max(2, Math.floor(VIEW_CELLS / 2) - 1);
    const pickRingSeat = (minR, maxR, bearing, minGap, circleMaxR = Infinity) => {
      let best = null, bestScore = Infinity;
      for (let r = minR; r <= maxR; r++) {
        WorldGen.ringCells(spawnIX, spawnIY, r, r, (cx, cy) => {
          if (!seatOK(cx, cy)) return null;
          if (Math.hypot(cx - spawnIX, cy - spawnIY) > circleMaxR) return null;
          if (minGap > 0 && seated.some(s => Math.max(Math.abs(cx - s.cx), Math.abs(cy - s.cy)) < minGap)) return null;
          let da = Math.abs(Math.atan2(cy - spawnIY, cx - spawnIX) - bearing);
          if (da > Math.PI) da = 2 * Math.PI - da;
          const score = r * 10 + da;
          if (score < bestScore) { bestScore = score; best = { cx, cy }; }
          return null;
        });
        if (best) break;
      }
      return best;
    };

    // Crate 0 (potato seeds): right on the doorstep toward the Old Chest.
    // Crate 1 (rubble): onscreen inside the circular visible radius.
    // Crate 2 (wood): across the doorstep yard, widening only if hemmed in.
    const crateSpecs = [
      { minR: 1, maxR: STARTER_DOORSTEP_CELLS, bearing: baseBearing, circleMaxR: Infinity },
      { minR: 2, maxR: visibleR, bearing: baseBearing + 2.1, circleMaxR: visibleR },
      { minR: 2, maxR: HomeArea.POCKET_CELLS, bearing: baseBearing - 2.1, circleMaxR: Infinity },
    ];
    for (let i = 0; i < STARTER_LOOT.length; i++) {
      const sp = crateSpecs[i];
      const seat = pickRingSeat(sp.minR, sp.maxR, sp.bearing, 2, sp.circleMaxR)
        || pickRingSeat(sp.minR, sp.maxR, sp.bearing, 1, sp.circleMaxR)
        || pickRingSeat(1, HomeArea.RING_MAX_CELLS, sp.bearing, 1, Infinity);
      if (seat) seatSupply(seat.cx, seat.cy, i);
    }

    scene._trailDebug = `doorstep anchor(${spawnIX},${spawnIY}) tile ${tx}/${ty} supplies=${seated.length}/${STARTER_LOOT.length}`
      + (trail ? ' chest=ok' : ' chest=none');
    placeStarterFirepit(scene, entry, tx, ty, spawnIX, spawnIY, usedSeats);
    placeStarterFlint(scene, entry, tx, ty, spawnIX, spawnIY, usedSeats);
    placeStarterSpears(scene, entry, tx, ty);
    placeStarterRareDrake(scene, entry, tx, ty);
    scene._carveStarterPlot(entry, tx, ty, spawnIX, spawnIY, usedSeats);
    scene._provisionStarterHome(entry, tx, ty, spawnIX, spawnIY, usedSeats);
    scene._scatterStarterStash(entry, tx, ty, spawnIX, spawnIY, usedSeats);
    scene._revealStarterTrail(entry, tx, ty, spawnIX, spawnIY);
  }

  // Starting cold firepit right beside spawn inside the viewport, plus a nearby
  // stick (1 Wood) so the player can rekindle it immediately without flint.
  function placeStarterFirepit(scene, entry, tx, ty, spawnIX, spawnIY, usedSeats) {
    const grid = entry?.grid;
    if (!grid || typeof WorldGen === 'undefined' || typeof HomeArea === 'undefined') return null;
    const f = WorldGen.tileFrame(entry, tx, ty, scene.tileEdgeM);
    const { N } = f;
    entry.objects = entry.objects || [];
    const occupied = WorldGen.occupiedIndexSet(f, entry.objects, entry.wildplants);
    const spawnOpts = WorldGen.spawnOptsOf(entry, { occupied });
    const hasCoords = typeof worldMetersToAbsCell === 'function'
      && scene?.originPx && scene?.startWorldM && Number.isFinite(scene?.mPerPx);
    const snapCell = (cx, cy) => {
      const raw = f.centre(cx, cy);
      if (!hasCoords) return raw;
      const abs = worldMetersToAbsCell(scene, raw.x, raw.y);
      return absCellCenterMeters(scene, abs.cellIX, abs.cellIY);
    };
    const cellKey = (cx, cy) => cx + ',' + cy;
    const isBlocked = (t) => t === WorldGen.T.WATER || WorldGen.isBuildingTerrain(t)
      || WorldGen.isCobbleTerrain(t) || t === WorldGen.T.PIER
      || t === WorldGen.T.CAVE_FLOOR || t === WorldGen.T.CAVE_WALL;
    const isOpenGround = (cx, cy) => {
      if (!f.inTile(cx, cy)) return false;
      const t = grid[cy * N + cx];
      if (isBlocked(t) || occupied.has(cy * N + cx) || usedSeats?.has(cellKey(cx, cy))) return false;
      return WorldGen.isSpawnCell(grid, N, N, cx, cy, spawnOpts, 'minor');
    };
    const visibleR = Math.max(2, Math.floor(VIEW_CELLS / 2) - 1);

    let pitCell = null;
    const existingPit = scene.save?.homeFirepit;
    if (existingPit && Number.isFinite(existingPit.x) && Number.isFinite(existingPit.y)) {
      const pc = f.cellOf(existingPit.x, existingPit.y);
      if (f.inTile(pc.ix, pc.iy)) {
        pitCell = { cx: pc.ix, cy: pc.iy };
        occupied.add(pc.iy * N + pc.ix);
        usedSeats?.add(cellKey(pc.ix, pc.iy));
      }
    } else if (!scene.save?.starterShopId) {
      const prefX = spawnIX + HomeArea.FIREPIT_OFFSET.dx;
      const prefY = spawnIY + HomeArea.FIREPIT_OFFSET.dy;
      if (isOpenGround(prefX, prefY)) {
        pitCell = { cx: prefX, cy: prefY };
      } else {
        let bestD2 = Infinity;
        WorldGen.ringCells(spawnIX, spawnIY, 1, visibleR, (cx, cy) => {
          if (!isOpenGround(cx, cy)) return null;
          const d2 = (cx - spawnIX) ** 2 + (cy - spawnIY) ** 2;
          if (d2 < bestD2) { bestD2 = d2; pitCell = { cx, cy }; }
          return null;
        });
      }
      if (pitCell) {
        const pitAt = snapCell(pitCell.cx, pitCell.cy);
        scene.save.homeFirepit = { x: pitAt.x, y: pitAt.y };
        if (typeof persistSave === 'function') persistSave(scene.save);
        occupied.add(pitCell.cy * N + pitCell.cx);
        usedSeats?.add(cellKey(pitCell.cx, pitCell.cy));
      }
    }

    const stickId = `starter_stick_${tx}_${ty}`;
    if (!entry.objects.some(o => o.id === stickId)) {
      let stickCell = null;
      const isStickCell = (cx, cy) => !HomeArea.inFooting(cx - spawnIX, cy - spawnIY) && isOpenGround(cx, cy);
      if (pitCell) {
        for (const [dx, dy] of [[0, 1], [1, 0], [-1, 0], [0, -1]]) {
          const cx = pitCell.cx + dx, cy = pitCell.cy + dy;
          if (isStickCell(cx, cy)) { stickCell = { cx, cy }; break; }
        }
      }
      if (!stickCell) {
        let bestD2 = Infinity;
        WorldGen.ringCells(spawnIX, spawnIY, 1, visibleR, (cx, cy) => {
          if (!isStickCell(cx, cy)) return null;
          const d2 = (cx - spawnIX) ** 2 + (cy - spawnIY) ** 2;
          if (d2 < bestD2) { bestD2 = d2; stickCell = { cx, cy }; }
          return null;
        });
      }
      if (stickCell) {
        const stickAt = snapCell(stickCell.cx, stickCell.cy);
        entry.objects.push(WorldGen.makeObject('groundstack', stickAt.x, stickAt.y, stickId,
          { itemId: 'wood', qty: 1, _synthetic: true }));
        occupied.add(stickCell.cy * N + stickCell.cx);
        usedSeats?.add(cellKey(stickCell.cx, stickCell.cy));
      }
    }
    return scene.save?.homeFirepit || null;
  }

  // One guaranteed flint nodule on the ground ~40 m (HomeArea.STARTER_FLINT_M)
  // from start in every difficulty mode.
  function placeStarterFlint(scene, entry, tx, ty, spawnIX, spawnIY, usedSeats) {
    const grid = entry?.grid;
    if (!grid || typeof WorldGen === 'undefined' || typeof HomeArea === 'undefined') return null;
    const f = WorldGen.tileFrame(entry, tx, ty, scene.tileEdgeM);
    const { N, cellM } = f;
    if (!(cellM > 0)) return null;
    entry.wildplants = entry.wildplants || [];
    const id = `starter_flint_${tx}_${ty}`;
    if (entry.wildplants.some(w => w.id === id)) return null;
    const anchor = f.centre(spawnIX, spawnIY);
    const targetM = HomeArea.STARTER_FLINT_M || 40;
    const taken = new Set(usedSeats || []);
    const occupied = WorldGen.occupiedIndexSet(f, entry.objects, entry.wildplants);
    const spawnOpts = WorldGen.spawnOptsOf(entry, { occupied });
    const cellKey = (cx, cy) => cx + ',' + cy;
    const isBlocked = (t) => t === WorldGen.T.WATER || WorldGen.isBuildingTerrain(t)
      || WorldGen.isCobbleTerrain(t) || t === WorldGen.T.PIER
      || t === WorldGen.T.CAVE_FLOOR || t === WorldGen.T.CAVE_WALL;

    const minR = HomeArea.RING_MIN_CELLS;
    const maxR = Math.max(HomeArea.RING_MAX_CELLS, Math.ceil((targetM + 20) / cellM));
    const floodReach = (limit) => {
      const seen = new Set([cellKey(spawnIX, spawnIY)]);
      const queue = [[spawnIX, spawnIY]];
      for (let head = 0; head < queue.length; head++) {
        const [cx, cy] = queue[head];
        for (const [ddx, ddy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = cx + ddx, ny = cy + ddy;
          if (nx < 0 || ny < 0 || nx >= N || ny >= N) continue;
          if (Math.max(Math.abs(nx - spawnIX), Math.abs(ny - spawnIY)) > limit) continue;
          const k = cellKey(nx, ny);
          if (seen.has(k) || !starterRoutePassable(grid[ny * N + nx])) continue;
          seen.add(k);
          queue.push([nx, ny]);
        }
      }
      return seen;
    };

    const seed = ((tx * 0x1f1f1f1f) ^ (ty * 0x9e3779b1) ^ (spawnIX * 73856093) ^ (spawnIY * 19349663) ^ 0x464c4e54) >>> 0;
    const wantBearing = (WorldGen.makeRng(seed)() * 2 - 1) * Math.PI;
    const pickIn = (r0, r1, reachable) => {
      let best = null, bestScore = Infinity;
      WorldGen.ringCells(spawnIX, spawnIY, r0, r1, (cx, cy) => {
        if (!f.inTile(cx, cy) || taken.has(cellKey(cx, cy))
          || HomeArea.inFooting(cx - spawnIX, cy - spawnIY)
          || isBlocked(grid[cy * N + cx]) || !reachable.has(cellKey(cx, cy))
          || !WorldGen.isSpawnCell(grid, N, N, cx, cy, spawnOpts, 'minor')) return null;
        const c = f.centre(cx, cy);
        const distM = Math.hypot(c.x - anchor.x, c.y - anchor.y);
        let da = Math.abs(Math.atan2(c.y - anchor.y, c.x - anchor.x) - wantBearing);
        if (da > Math.PI) da = 2 * Math.PI - da;
        const score = Math.abs(distM - targetM) * 100 + da;
        if (score < bestScore) { bestScore = score; best = { cx, cy }; }
        return null;
      });
      return best;
    };

    const nearReach = floodReach(maxR + 4);
    const seat = pickIn(minR, maxR, nearReach)
      || pickIn(2, minR - 1, nearReach)
      || pickIn(maxR + 1, HomeArea.RING_MAX_ESCALATED_CELLS, floodReach(HomeArea.RING_MAX_ESCALATED_CELLS));
    if (!seat) return null;

    const raw = f.centre(seat.cx, seat.cy);
    const hasCoords = typeof worldMetersToAbsCell === 'function'
      && scene?.originPx && scene?.startWorldM && Number.isFinite(scene?.mPerPx);
    const abs = hasCoords ? worldMetersToAbsCell(scene, raw.x, raw.y) : null;
    const at = abs ? absCellCenterMeters(scene, abs.cellIX, abs.cellIY) : raw;
    const flint = WorldGen.makeWildplant('flint', at.x, at.y, id, {
      ...HomeArea.STARTER_FLINT,
      _synthetic: true,
      ...(abs ? { _ix: abs.cellIX, _iy: abs.cellIY } : {}),
    });
    entry.wildplants.push(flint);
    if (usedSeats) usedSeats.add(cellKey(seat.cx, seat.cy));
    return flint;
  }

  function scatterStarterStash(scene, entry, tx, ty, spawnIX, spawnIY, usedSeats) {
    const f = WorldGen.tileFrame(entry, tx, ty, scene.tileEdgeM);
    const { N } = f;
    const isBlocked = (t) => t === WorldGen.T.WATER || WorldGen.isBuildingTerrain(t) || WorldGen.isCobbleTerrain(t);
    const occupied = WorldGen.occupiedIndexSet(f, entry.objects, entry.wildplants);
    const spawnOpts = WorldGen.spawnOptsOf(entry, { occupied });
    const [R0, R1] = STARTER_STASH_R_CELLS;
    const rng = WorldGen.makeRng(fnv1a(`starter_stash:${tx}:${ty}:${spawnIX}:${spawnIY}`));
    const n = STARTER_STASH.length;
    for (let i = 0; i < n; i++) {
      for (let attempt = 0; attempt < 24; attempt++) {
        const ang = ((i + rng()) / n) * Math.PI * 2 + attempt * 0.7;
        const r = R0 + rng() * (R1 - R0);
        const cx = spawnIX + Math.round(Math.cos(ang) * r);
        const cy = spawnIY + Math.round(Math.sin(ang) * r);
        if (!f.inTile(cx, cy) || isBlocked(entry.grid[cy * N + cx])) continue;
        if (usedSeats.has(cx + ',' + cy) || HomeArea.inFooting(cx - spawnIX, cy - spawnIY)) continue;
        if (!WorldGen.isSpawnCell(entry.grid, N, N, cx, cy, spawnOpts, 'minor')) continue;
        const raw = f.centre(cx, cy);
        const { cellIX, cellIY } = worldMetersToAbsCell(scene, raw.x, raw.y);
        const { x, y } = absCellCenterMeters(scene, cellIX, cellIY);
        entry.objects.push(WorldGen.makeObject('chest', x, y, `stash_start_${tx}_${ty}_${i + 1}`,
          { fixedLoot: STARTER_STASH[i], crate: true }));
        occupied.add(cy * N + cx);
        break;
      }
    }
  }

  function revealStarterTrail(scene, entry, tx, ty, spawnIX, spawnIY) {
  }

  function starterRoutePassable(type) {
    return WorldGen.isWalkable(type) || WorldGen.isRoadTerrain(type);
  }

  // The Old Chest: a deterministic wooden-relic treasure chest seated one screen
  // out on reachable legal ground.
  function placeStarterRelicChest(scene, entry, tx, ty, spawnIX, spawnIY, usedSeats, seatWant) {
    const grid = entry.grid;
    if (!grid || typeof WorldGen === 'undefined') return null;
    const f = WorldGen.tileFrame(entry, tx, ty, scene.tileEdgeM);
    const { N } = f;
    entry.objects = entry.objects || [];
    const id = `chest_start_relic_${tx}_${ty}`;
    if (entry.objects.some(o => o.id === id)) return null;
    const RELIC_MIN_R = VIEW_CELLS;
    const RELIC_MAX_R = HomeArea.RING_MAX_CELLS;
    const taken = new Set(usedSeats || []);
    const occupied = WorldGen.occupiedIndexSet(f, entry.objects, entry.wildplants);
    const spawnOpts = WorldGen.spawnOptsOf(entry, { occupied });
    const cellKey = (cx, cy) => cx + ',' + cy;

    // Short reachability flood so the Old Chest never lands across a river or wall.
    const FLOOD_R = RELIC_MAX_R + 4;
    const cameFrom = new Map([[cellKey(spawnIX, spawnIY), null]]);
    const flood = [[spawnIX, spawnIY]];
    for (let head = 0; head < flood.length; head++) {
      const [cx, cy] = flood[head];
      for (const [ddx, ddy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = cx + ddx, ny = cy + ddy;
        if (nx < 0 || ny < 0 || nx >= N || ny >= N) continue;
        if (Math.max(Math.abs(nx - spawnIX), Math.abs(ny - spawnIY)) > FLOOD_R) continue;
        const k = cellKey(nx, ny);
        if (cameFrom.has(k) || !starterRoutePassable(grid[ny * N + nx])) continue;
        cameFrom.set(k, [cx, cy]);
        flood.push([nx, ny]);
      }
    }
    const free = (cx, cy) => !taken.has(cellKey(cx, cy)) &&
      cameFrom.has(cellKey(cx, cy)) &&
      WorldGen.isSpawnCell(grid, N, N, cx, cy, spawnOpts, 'minor');

    const seed = ((tx * 0x1f1f1f1f) ^ (ty * 0x9e3779b1) ^ (spawnIX * 73856093) ^ (spawnIY * 19349663)) >>> 0;
    const rng = WorldGen.makeRng(seed);
    const slotRng = WorldGen.makeRng((seed ^ (scene.save?.relicSalt || 0)) >>> 0);
    const slots = scene.save?.trail?.firstWeaponClaimed ? STARTER_RELIC_SLOTS
      : STARTER_RELIC_SLOTS.filter(s => !['sword', 'bow', 'staff'].includes(s));
    const slot = slots[Math.floor(slotRng() * slots.length)];
    rng();

    let seat = seatWant && free(seatWant.cx, seatWant.cy) ? { cx: seatWant.cx, cy: seatWant.cy } : null;
    for (let r = RELIC_MIN_R; r <= RELIC_MAX_R && !seat; r++) {
      const ring = [];
      WorldGen.ringCells(spawnIX, spawnIY, r, r, (cx, cy) => { if (free(cx, cy)) ring.push({ cx, cy }); return null; });
      if (ring.length) seat = ring[Math.floor(rng() * ring.length)];
    }
    if (!seat) return null;

    const raw = f.centre(seat.cx, seat.cy);
    const { cellIX, cellIY } = worldMetersToAbsCell(scene, raw.x, raw.y);
    const { x: wmx, y: wmy } = absCellCenterMeters(scene, cellIX, cellIY);
    const chest = {
      kind: 'chest', x: wmx, y: wmy, id,
      name: 'Old Chest',
      fixedLoot: { kind: 'relic', slot, tier: STARTER_RELIC_TIER },
    };
    entry.objects.push(chest);
    if (usedSeats) usedSeats.add(seat.cx + ',' + seat.cy);
    const path = [];
    for (let at = [seat.cx, seat.cy]; at; at = cameFrom.get(cellKey(at[0], at[1]))) {
      path.push({ cx: at[0], cy: at[1] });
    }
    path.reverse();
    return { chest, path };
  }

  // A guaranteed 2x2 patch of tillable grass near Home, frozen on save.starterPlotAt.
  function carveStarterPlot(scene, entry, tx, ty, spawnIX, spawnIY, usedSeats) {
    const grid = entry.grid;
    if (!grid) return;
    const guiding = typeof Quests === 'undefined' || !Quests.starterHidden(scene.save);
    if (!scene.save.starterPlotAt && !guiding) return;
    const f = WorldGen.tileFrame(entry, tx, ty, scene.tileEdgeM);
    const { N } = f;
    const paint = (cx, cy) => {
      for (let dy = 0; dy < 2; dy++) {
        for (let dx = 0; dx < 2; dx++) grid[(cy + dy) * N + (cx + dx)] = WorldGen.T.GRASS;
      }
    };
    const inTile = (cx, cy) => cx >= 0 && cy >= 0 && cx + 1 < N && cy + 1 < N;
    const unpaintable = (t) => t === WorldGen.T.WATER || WorldGen.isBuildingTerrain(t) || WorldGen.isCobbleTerrain(t)
      || t === WorldGen.T.PIER || t === WorldGen.T.CAVE_FLOOR || t === WorldGen.T.CAVE_WALL;
    const occupied = WorldGen.occupiedIndexSet(f, entry.objects, entry.wildplants);
    const spawnOpts = WorldGen.spawnOptsOf(entry, { occupied });
    const homeCells = new Set();
    const wagon = scene.save.starterTrailer;
    if (wagon && !wagon.adopted && Number.isFinite(wagon.x)) {
      const w = f.cellOf(wagon.x, wagon.y), { maxCell } = HomeArea.HOUSE;
      const minCell = wagon.singleCell ? 0 : HomeArea.HOUSE.minCell;
      for (let dy = minCell; dy <= maxCell; dy++) for (let dx = minCell; dx <= maxCell; dx++) homeCells.add((w.ix + dx) + ',' + (w.iy + dy));
    }
    const pit = scene.save.homeFirepit;
    if (pit && Number.isFinite(pit.x)) { const c = f.cellOf(pit.x, pit.y); homeCells.add(c.ix + ',' + c.iy); }

    const usable = (cx, cy) => {
      if (HomeArea.inFooting(cx - spawnIX, cy - spawnIY)) return false;
      if (homeCells.has(cx + ',' + cy) || usedSeats.has(cx + ',' + cy)) return false;
      if (!WorldGen.isSpawnCell(grid, N, N, cx, cy, spawnOpts, 'minor')) return false;
      return !unpaintable(grid[cy * N + cx]);
    };
    const blockUsable = (cx, cy) => inTile(cx, cy) &&
      usable(cx, cy) && usable(cx + 1, cy) && usable(cx, cy + 1) && usable(cx + 1, cy + 1);

    const frozen = scene.save.starterPlotAt;
    if (frozen && Number.isFinite(frozen.x)) {
      const c = f.cellOf(frozen.x, frozen.y);
      if (!inTile(c.ix, c.iy)) return;
      if (plotWorked(scene, f, c.ix, c.iy) || blockUsable(c.ix, c.iy)) { paint(c.ix, c.iy); return; }
      scene.save.starterPlotAt = null;
      if (typeof persistSave === 'function') persistSave(scene.save);
      if (!guiding) return;
    }

    const found = WorldGen.nearestRingCell(spawnIX, spawnIY, 2, 8, blockUsable);
    if (!found) return;
    paint(found.ix, found.iy);
    const raw = f.centre(found.ix, found.iy);
    const { cellIX, cellIY } = worldMetersToAbsCell(scene, raw.x, raw.y);
    const { x: wmx, y: wmy } = absCellCenterMeters(scene, cellIX, cellIY);
    scene.save.starterPlotAt = { x: wmx, y: wmy };
    if (typeof persistSave === 'function') persistSave(scene.save);
  }

  function plotWorked(scene, f, cx, cy) {
    const sv = scene.save, keys = new Set(), cells = [];
    for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
      const m = f.centre(cx + dx, cy + dy), a = worldMetersToAbsCell(scene, m.x, m.y);
      keys.add(cellKeyFromAbsCell(a.cellIX, a.cellIY));
      cells.push({ ix: cx + dx, iy: cy + dy });
    }
    for (const list of [sv.tilled, sv.placedRocks, Object.keys(sv.tilledQuality || {})]) {
      for (const k of list || []) if (keys.has(String(k))) return true;
    }
    const surface = (o) => typeof PlacedFloor === 'undefined' || PlacedFloor.onDepth(o, 0);
    for (const list of [sv.planted, sv.fruittrees, sv.scarecrows, sv.fires]) {
      for (const o of list || []) {
        if (!o || !Number.isFinite(o.x) || !surface(o)) continue;
        const c = f.cellOf(o.x, o.y);
        if (cells.some(p => p.ix === c.ix && p.iy === c.iy)) return true;
      }
    }
    return false;
  }

  function onStarterPlot(scene, x, y) {
    const plot = scene.save?.starterPlotAt;
    if (!plot || !Number.isFinite(plot.x) || !Number.isFinite(x)) return false;
    const a = worldMetersToAbsCell(scene, plot.x, plot.y), c = worldMetersToAbsCell(scene, x, y);
    for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
      const k = absCellOffset(scene, a.cellIX, a.cellIY, dx, dy);
      if (k.cellIX === c.cellIX && k.cellIY === c.cellIY) return true;
    }
    return false;
  }

  function reseatStarterChest(scene, entry, tx, ty, chest, swept) {
    if (!entry?.grid || !chest || !String(chest.id || '').startsWith('chest_start_')) return false;
    const anchor = scene.save?.starterCratesAt;
    if (!anchor) return false;
    const f = WorldGen.tileFrame(entry, tx, ty, scene.tileEdgeM);
    const { N } = f;
    const from = f.cellOf(chest.x, chest.y), home = f.cellOf(anchor.x, anchor.y);
    const occupied = WorldGen.occupiedIndexSet(f, entry.objects, entry.wildplants);
    const spawnOpts = WorldGen.spawnOptsOf(entry, { occupied });
    const doorstep = /_1$/.test(chest.id) && !/_relic_/.test(chest.id);
    const R = 4;
    let best = null, bestKey = null;
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
      if (!dx && !dy) continue;
      const cx = from.ix + dx, cy = from.iy + dy;
      if (!f.inTile(cx, cy) || occupied.has(cy * N + cx)) continue;
      const t = entry.grid[cy * N + cx];
      if (t === WorldGen.T.WATER || WorldGen.isBuildingTerrain(t) || WorldGen.isCobbleTerrain(t)) continue;
      if (HomeArea.inFooting(cx - home.ix, cy - home.iy)) continue;
      if (!WorldGen.isSpawnCell(entry.grid, N, N, cx, cy, spawnOpts, 'minor')) continue;
      const raw = f.centre(cx, cy);
      const { cellIX, cellIY } = worldMetersToAbsCell(scene, raw.x, raw.y);
      if (swept(cellIX, cellIY)) continue;
      const m = absCellCenterMeters(scene, cellIX, cellIY);
      if (onStarterPlot(scene, m.x, m.y)) continue;
      const far = doorstep && Math.max(Math.abs(cx - home.ix), Math.abs(cy - home.iy)) > STARTER_DOORSTEP_CELLS ? 1 : 0;
      const key = [far, dx * dx + dy * dy, cy, cx];
      const i = bestKey ? key.findIndex((v, j) => v !== bestKey[j]) : -1;
      if (!bestKey || (i >= 0 && key[i] < bestKey[i])) { best = m; bestKey = key; }
    }
    if (!best) return false;
    chest.x = best.x; chest.y = best.y;
    return true;
  }

  // Synthetic pond carving retired (watering can refills at Home).
  // No-op stubs retained until app.js / scene_creatures.js / run.js remove hooks.
  function carveStarterPond(scene, entry, tx, ty) {
  }
  function paintPond(scene, entry, tx, ty, cx, cy) {
  }
  function carveStarterPondAround(scene) {
  }

  function starterHomeObject(scene, rec) {
    const make = (kind, extra) =>
      WorldGen.makeObject(kind, rec.x, rec.y, rec.id, { _synthetic: true, ...extra });
    if (rec.k === 'tree') {
      const o = make('tree', { ...HomeArea.STARTER_TREE, variant: rec.variant || 1 });
      if (rec.size) o.size = rec.size;
      return o;
    }
    if (rec.k === 'rock') {
      const o = make('mineralrock', { ...HomeArea.STARTER_ROCK });
      if (rec.yieldTier > 1) {
        o.yieldTier = rec.yieldTier;
        o.requiredTier = rec.requiredTier || Math.max(1, rec.yieldTier - 1);
      }
      return o;
    }
    if (rec.k === 'ladder') return make('staircase', { dir: 'down', depth: 0 });
    return make('house', { tier: WorldGen.T.BUILDING, address: rec.address || 0 });
  }

  function starterHomeWildplant(scene, rec) {
    const c = worldMetersToAbsCell(scene, rec.x, rec.y);
    const row = HomeArea.starterWildplant(rec.k) || HomeArea.STARTER_MUSHROOM;
    return WorldGen.makeWildplant(row.crop, rec.x, rec.y, rec.id, {
      ...row,
      _synthetic: true, _ix: c.cellIX, _iy: c.cellIY,
    });
  }

  function starterHomeStream(scene, entry, rec) {
    if (HomeArea.starterWildplant(rec.k)) {
      entry.wildplants = entry.wildplants || [];
      return { list: entry.wildplants, make: () => scene._starterHomeWildplant(rec) };
    }
    entry.objects = entry.objects || [];
    return { list: entry.objects, make: () => scene._starterHomeObject(rec) };
  }

  // Deterministic doorstep resource ring around Home: ensures nearby gatherable
  // wood/trees, rocks, berry bushes, mushrooms, flint, rebuildable wrecks, and
  // a cave ladder without cross-tile deferrals or massive quota floods.
  function provisionStarterHome(scene, entry, tx, ty, spawnIX, spawnIY, usedSeats) {
    const grid = entry.grid;
    if (!grid || typeof HomeArea === 'undefined' || typeof WorldGen === 'undefined') return;
    const f = WorldGen.tileFrame(entry, tx, ty, scene.tileEdgeM);
    const { N, cellM, ox: tx0, oy: ty0 } = f;
    entry.objects = entry.objects || [];
    if (spawnIX == null || spawnIY == null) {
      const a = scene.save.starterCratesAt;
      if (!a || !Number.isFinite(a.x)) return;
      ({ ix: spawnIX, iy: spawnIY } = f.cellOf(a.x, a.y));
    }
    if (!usedSeats) usedSeats = new Set();

    const inThisTile = (wx, wy) =>
      wx >= tx0 && wx < tx0 + scene.tileEdgeM && wy >= ty0 && wy < ty0 + scene.tileEdgeM;
    const present = new Set();
    for (const o of entry.objects) if (o.id) present.add(o.id);
    for (const w of (entry.wildplants || [])) if (w.id) present.add(w.id);

    const playerClaims = [
      ...(Array.isArray(scene.save.fruittrees) ? scene.save.fruittrees : []),
      ...(typeof PlacedFloor !== 'undefined' ? PlacedFloor.forDepth(scene.save.furniture, scene.depth) : []),
      ...(Array.isArray(scene.save.planted) ? scene.save.planted : []),
    ];
    const injectAll = (records) => {
      const claims = [];
      for (const rec of records || []) {
        if (!inThisTile(rec.x, rec.y)) continue;
        if (rec.id !== scene.save.starterShopId && typeof SpawnOwnership !== 'undefined'
            && playerClaims.some(o => Number.isFinite(o.x) && Number.isFinite(o.y) && SpawnOwnership.overlaps(scene, rec, o))) {
          continue;
        }
        const s = scene._starterHomeStream(entry, rec);
        let obj = s.list.find(o => o.id === rec.id);
        if (!obj && !present.has(rec.id)) {
          obj = s.make();
          s.list.push(obj);
          present.add(rec.id);
        }
        if (obj) claims.push(obj);
      }
      if (claims.length && typeof SpawnOwnership !== 'undefined') SpawnOwnership.reconcileEntry(scene, entry, claims);
    };

    const frozen = scene.save.starterHome;
    if (frozen) {
      injectAll(frozen.placed);
      const wasTamed = new Set(frozen.tamed || []);
      if (wasTamed.size) {
        for (const o of entry.objects) if (o.id && wasTamed.has(o.id)) HomeArea.makeStarterUsable(o);
      }
      return;
    }

    // Only the tile holding the spawn anchor plans the doorstep ring.
    if (!f.inTile(spawnIX, spawnIY)) return;

    // Every start has forage. The remaining teaching supplies belong to guided starts.
    const guided = typeof Quests !== 'undefined' && !Quests.starterHidden(scene.save);
    const quota = guided ? RING_QUOTA : { berry: RING_QUOTA.berry };
    const { x: anchorX, y: anchorY } = f.centre(spawnIX, spawnIY);
    const have = { tree: 0, rock: 0, wreck: 0, ladder: 0, mushroom: 0, berry: 0, flint: 0 };
    const pocket = { tree: 0, rock: 0 };
    const tameCand = { tree: [], rock: [] };
    for (const o of entry.objects) {
      const d = HomeArea.cellsFromAnchor(o.x, o.y, anchorX, anchorY, scene.cellM);
      if (d > HomeArea.RING_MAX_CELLS) continue;
      if (o.kind === 'house') { if (HomeArea.isStarterWreck(o, scene.save.starterShopId)) have.wreck++; continue; }
      if (o.kind === 'staircase') { if (o.dir === 'down') have.ladder++; continue; }
      if (o.kind !== 'tree' && o.kind !== 'mineralrock') continue;
      const k = o.kind === 'tree' ? 'tree' : 'rock';
      if (k === 'tree' ? HomeArea.isStarterTree(o) : HomeArea.isStarterRock(o)) {
        have[k]++;
        if (d <= HomeArea.POCKET_CELLS) pocket[k]++;
      } else if (HomeArea.canBeStarterUsable(o)) {
        tameCand[k].push({ o, d });
      }
    }
    for (const w of (entry.wildplants || [])) {
      const d = HomeArea.cellsFromAnchor(w.x, w.y, anchorX, anchorY, scene.cellM);
      if (HomeArea.isStarterMushroom(w)) { if (d <= HomeArea.RING_MAX_CELLS) have.mushroom++; continue; }
      const k = (w.crop === 'berry' || w.crop === 'goldenberry') ? 'berry' : w.crop === 'flint' ? 'flint' : null;
      if (!k) continue;
      const [lo, hi] = HomeArea.STARTER_BANDS[k];
      if (d >= lo - 1 && d <= hi + 1) have[k]++;
    }

    // Tame nearest unusable natural trees/rocks in place rather than crowding.
    const tamed = [];
    for (const k of ['tree', 'rock']) {
      const short = Math.max(0, (quota[k] || 0) - have[k]);
      if (!short) continue;
      tameCand[k].sort((a, b) => a.d - b.d);
      for (const c of tameCand[k].slice(0, short)) {
        if (HomeArea.makeStarterUsable(c.o)) {
          have[k]++;
          if (c.d <= HomeArea.POCKET_CELLS) pocket[k]++;
          if (c.o.id) tamed.push(c.o.id);
        }
      }
    }

    const need = {};
    for (const [k, count] of Object.entries(quota)) need[k] = Math.max(0, count - have[k]);

    const blocked = (t) => t === WorldGen.T.WATER || WorldGen.isBuildingTerrain(t) || WorldGen.isCobbleTerrain(t)
      || t === WorldGen.T.PIER || t === WorldGen.T.CAVE_FLOOR || t === WorldGen.T.CAVE_WALL;
    const key = (cx, cy) => cx + ',' + cy;
    const taken = new Set();
    const mark = (wx, wy) => taken.add(key(Math.floor((wx - tx0) / cellM), Math.floor((wy - ty0) / cellM)));
    for (const o of [...entry.objects, ...(entry.wildplants || []), ...playerClaims]) mark(o.x, o.y);
    const plot = scene.save.starterPlotAt;
    if (plot && Number.isFinite(plot.x)) {
      const pcx = Math.floor((plot.x - tx0) / cellM), pcy = Math.floor((plot.y - ty0) / cellM);
      for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) taken.add(key(pcx + dx, pcy + dy));
    }
    const spawnOpts = WorldGen.spawnOptsOf(entry);
    const free = (cx, cy) => f.inTile(cx, cy)
      && !HomeArea.inFooting(cx - spawnIX, cy - spawnIY)
      && !usedSeats.has(key(cx, cy)) && !taken.has(key(cx, cy))
      && !blocked(grid[cy * N + cx])
      && WorldGen.isSpawnCell(grid, N, N, cx, cy, spawnOpts, 'minor');

    const bandCells = (rMin, rMax) => {
      const out = [];
      WorldGen.ringCells(spawnIX, spawnIY, rMin, rMax, (cx, cy, r) => {
        if (free(cx, cy)) out.push({ cx, cy, r, bearing: Math.atan2(cy - spawnIY, cx - spawnIX) });
        return null;
      });
      return out;
    };

    const placed = [];
    const crowded = new Set();
    const wrapPi = (b) => b - 2 * Math.PI * Math.floor((b + Math.PI) / (2 * Math.PI));
    const seatAt = (kind, cells, bearing, plain) => {
      let best = null, bestScore = Infinity;
      for (const c of cells) {
        if (c.used || crowded.has(key(c.cx, c.cy))) continue;
        let da = Math.abs(c.bearing - bearing);
        if (da > Math.PI) da = 2 * Math.PI - da;
        const score = da * 100 + c.r;
        if (score < bestScore) { bestScore = score; best = c; }
      }
      if (!best) return false;
      best.used = true;
      const raw = f.centre(best.cx, best.cy);
      const abs = worldMetersToAbsCell(scene, raw.x, raw.y);
      const c = absCellCenterMeters(scene, abs.cellIX, abs.cellIY);
      const rec = { k: kind, x: c.x, y: c.y, id: `starter_${kind}_${abs.cellIX}_${abs.cellIY}` };
      if (kind === 'tree') rec.variant = 1 + ((abs.cellIX ^ abs.cellIY) & 3);
      if (kind === 'wreck') rec.address = (((abs.cellIX * 7919) ^ (abs.cellIY * 104729)) >>> 0) % 1000;
      if (!plain && (kind === 'rock' || kind === 'tree')) {
        const rollRng = WorldGen.makeRng(((abs.cellIX * 73856093) ^ (abs.cellIY * 19349663)) >>> 0);
        if (kind === 'rock') {
          const t = WorldGen.rollSurfaceRockTier(rollRng);
          if (t.yieldTier > 1) { rec.yieldTier = t.yieldTier; rec.requiredTier = t.requiredTier; }
        } else {
          rec.size = HomeArea.starterTreeSize(rollRng);
        }
      }
      taken.add(key(best.cx, best.cy));
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) crowded.add(key(best.cx + dx, best.cy + dy));
      placed.push(rec);
      return true;
    };

    const R0 = HomeArea.RING_MIN_CELLS, R1 = HomeArea.RING_MAX_CELLS;
    let wideCells = null;
    const seatOrWiden = (kind, cells, bearing, plain) => {
      if (seatAt(kind, cells, bearing, plain)) return true;
      if (!wideCells) wideCells = bandCells(R0, HomeArea.RING_MAX_ESCALATED_CELLS);
      return seatAt(kind, wideCells, bearing, plain);
    };

    // Pocket teaching tokens: 1 bare-hands tree + 1 bare-hands rock in sight of Home.
    const pocketCells = bandCells(HomeArea.TOKEN_MIN_CELLS, HomeArea.POCKET_CELLS);
    if (guided && pocket.tree < HomeArea.TOKEN.tree && seatOrWiden('tree', pocketCells, 0, true)) {
      need.tree = Math.max(0, need.tree - 1);
    }
    if (guided && pocket.rock < HomeArea.TOKEN.rock && seatOrWiden('rock', pocketCells, Math.PI, true)) {
      need.rock = Math.max(0, need.rock - 1);
    }

    const ringCells = bandCells(R0, R1);
    if (need.ladder > 0) seatOrWiden('ladder', ringCells, -Math.PI / 2);
    for (const [kind, phase] of [['berry', Math.PI / 4], ['flint', Math.PI / 2]]) {
      const count = need[kind] || 0;
      if (!count) continue;
      const [lo, hi] = HomeArea.STARTER_BANDS[kind];
      const cells = bandCells(lo, hi);
      for (let n = 0; n < count; n++) {
        const bearing = wrapPi((2 * Math.PI * n) / count + phase);
        if (!seatAt(kind, cells, bearing)) seatOrWiden(kind, ringCells, bearing);
      }
    }
    for (const [kind, phase] of [['wreck', Math.PI], ['mushroom', Math.PI * 1.5], ['tree', 0], ['rock', Math.PI / 2]]) {
      const count = need[kind] || 0;
      for (let n = 0; n < count; n++) {
        seatOrWiden(kind, ringCells, wrapPi((2 * Math.PI * n) / count + phase));
      }
    }

    scene.save.starterHome = { v: STARTER_HOME_V, placed, tamed, done: true };
    injectAll(placed);
    if (typeof persistSave === 'function') persistSave(scene.save);
  }

  // Doorstep greeter creature: seats directly on the deterministic ring around
  // Home (easy: gentle chicken after guided lessons; hard: compass slimes).
  function placeHomeGreeter(scene, entry, tx, ty) {
    if (typeof Difficulty === 'undefined') return;
    const prof = Difficulty.get();
    const pendingLesson = prof.tutorial && typeof Quests !== 'undefined' && !Quests.starterAllDone(scene.save);
    const kind = pendingLesson ? null : prof.homeGreeter;
    if (!entry || !entry.grid || !entry._spawned) return;
    const anchor = scene.save.starterCratesAt || scene._starterTrailAnchor();
    if (!anchor || !Number.isFinite(anchor.x)) return;
    entry.creatures = entry.creatures || [];
    const dirs = (Array.isArray(prof.homeGreeterDirs) && prof.homeGreeterDirs.length)
      ? prof.homeGreeterDirs : [null];
    const tag = `_greeter_${tx}_${ty}`;
    const idFor = (dir) => `${kind || ''}${dir ? '_' + dir : ''}${tag}`;
    const wanted = new Set(dirs.map(idFor));
    const stale = entry.creatures.filter(c => typeof c.id === 'string'
      && c.id.endsWith(tag) && !wanted.has(c.id) && !Combat.isTame(c));
    if (stale.length) entry.creatures = entry.creatures.filter(c => !stale.includes(c));
    if (!kind) return;

    const f = WorldGen.tileFrame(entry, tx, ty, scene.tileEdgeM);
    const { N } = f;
    const { ix: ax, iy: ay } = f.cellOf(anchor.x, anchor.y);
    const reserved = WorldGen.occupiedIndexSet(f, entry.creatures);
    const opts = CreatureSpawns.passableOpts(scene, entry, WorldGen.spawnOptsOf(entry), reserved, tx, ty);
    const occupied = opts.occupied;
    const standable = (cx, cy) => f.inTile(cx, cy)
      && CreatureSpawns.isSpawnCell(entry.grid, N, N, cx, cy, opts, kind);
    const dist = Math.max(HOME_GREETER_MIN_CELLS, prof.homeGreeterCells || 0);

    const pick = (ix, iy, slack) => {
      let best = null, bestD = Infinity;
      for (let cy = iy - slack; cy <= iy + slack; cy++) {
        for (let cx = ix - slack; cx <= ix + slack; cx++) {
          const d = Math.max(Math.abs(cx - ix), Math.abs(cy - iy));
          const dh = Math.max(Math.abs(cx - ax), Math.abs(cy - ay));
          if (d >= bestD) continue;
          if (dh < HOME_GREETER_MIN_CELLS || dh > HOME_GREETER_MAX_CELLS) continue;
          if (!standable(cx, cy)) continue;
          best = { cx, cy }; bestD = d;
        }
      }
      return best;
    };

    for (const dir of dirs) {
      const id = idFor(dir);
      if (entry.creatures.some(c => c.id === id)) continue;
      if (scene.save.caught?.includes(id)) {
        if (prof.tutorial) (scene.save.starter ||= {}).chickenArrived = true;
        continue;
      }
      const vec = dir ? HOME_GREETER_DIR_VEC[dir] : null;
      if (dir && !vec) continue;
      const ix = ax + (vec ? vec[0] * dist : 0);
      const iy = ay + (vec ? vec[1] * dist : 0);
      const slack = vec ? HOME_GREETER_SLACK_CELLS : dist + HOME_GREETER_SLACK_CELLS;
      const seat = pick(ix, iy, slack);
      if (!seat) continue;
      occupied.add(seat.cy * N + seat.cx);
      const at = f.centre(seat.cx, seat.cy);
      entry.creatures.push(CreatureSpawns.createOwned('starter', id, kind, at.x, at.y, id,
        { shiny: faunaShiny(kind, id) }));
      if (prof.tutorial && !scene.save.starter?.chickenArrived) {
        (scene.save.starter ||= {}).chickenArrived = true;
        if (typeof persistSave === 'function') persistSave(scene.save);
      }
    }
  }

  function introductionLair(scene, cand) {
    const wreck = scene.save?.starter?.thiefWreck;
    if (!wreck || cand.key !== wreck.key) return cand;
    if (!scene.save.trail?.firstWeaponClaimed) return null;
    return { ...cand, tier: 'starter_thief', sid: wreck.sid };
  }

  function reserveThiefWreck(scene) {
    const ss = scene.save.starter ||= {};
    if (ss.thiefWreck || typeof Lairs === 'undefined') return;
    const anchor = scene.save.starterCratesAt || scene._starterTrailAnchor?.();
    if (!anchor || !(scene.tileEdgeM > 0)) return;
    const minDist = Difficulty.isHard?.()
      ? (EnemySpawns.HOME_SANCTUARY_RADIUS_M || 100)
      : (EnemySpawns.HOME_FAUNA_RADIUS_M || 250);
    const entries = [...WorldGen.tileCacheFor(0)];
    const previous = scene._starterThiefSearch;
    if (previous && previous.homeX === anchor.x && previous.homeY === anchor.y
      && previous.minDist === minDist && previous.entries.length === entries.length
      && entries.every(([key, entry], i) => {
        const before = previous.entries[i];
        return before.key === key && before.entry === entry && before.spawned === entry._spawned
          && before.opts === entry._spawnOpts && before.shapes === entry.buildingShapes
          && before.shapeCount === (entry.buildingShapes?.length || 0);
      })) return;
    scene._starterThiefSearch = { homeX: anchor.x, homeY: anchor.y, minDist,
      entries: entries.map(([key, entry]) => ({ key, entry, spawned: entry._spawned, opts: entry._spawnOpts,
        shapes: entry.buildingShapes, shapeCount: entry.buildingShapes?.length || 0 })) };
    const candidates = [], frames = new Map();
    for (const [key, entry] of entries) {
      if (!entry?._spawned || !entry.grid || !entry._spawnOpts) continue;
      const [, tx, ty] = key.split('/').map(Number);
      const frame = WorldGen.tileFrame(entry, tx, ty, scene.tileEdgeM);
      frames.set(`${tx}:${ty}`, { entry, frame, tx, ty });
      const index = Lairs.buildIndex(entry, tx, ty, scene.cellM, scene.tileEdgeM);
      for (const bucket of index.buckets.values()) for (const cand of bucket) {
        if (cand.tier !== 9 || !cand.key || scene.save.restoredHouses?.[cand.key]) continue;
        const distance = Math.hypot(cand.wx - anchor.x, cand.wy - anchor.y);
        if (distance <= minDist || !EnemySpawns.homeAllows('thief', distance)) continue;
        candidates.push({ cand, entry, distance });
      }
    }
    candidates.sort((a, b) => a.distance - b.distance || String(a.cand.key).localeCompare(String(b.cand.key)));
    if (!candidates.length) return;
    const edge = scene.tileEdgeM;
    const cellAt = (x, y) => {
      const t = frames.get(`${Math.floor(x / edge)}:${Math.floor(y / edge)}`);
      if (!t) return null;
      const p = t.frame.cellOf(x, y);
      if (!t.frame.inTile(p.ix, p.iy)) return null;
      return { ...t, ix: p.ix, iy: p.iy, key: `${t.tx}:${t.ty}:${p.ix}:${p.iy}` };
    };
    const start = cellAt(anchor.x, anchor.y);
    if (!start) return;
    const flood = [start], reachable = new Set([start.key]);
    const radius = candidates[0].distance + 200;
    for (let head = 0; head < flood.length; head++) {
      const cell = flood[head], centre = cell.frame.centre(cell.ix, cell.iy);
      const step = edge / cell.entry.cellsPerEdge;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const x = centre.x + dx * step, y = centre.y + dy * step;
        if (Math.hypot(x - anchor.x, y - anchor.y) > radius) continue;
        const next = cellAt(x, y);
        if (!next || reachable.has(next.key)
          || !starterRoutePassable(next.entry.grid[next.iy * next.entry.cellsPerEdge + next.ix])) continue;
        reachable.add(next.key); flood.push(next);
      }
    }
    for (const { cand, entry, distance } of candidates) {
      if (distance > radius) break;
      const authored = { ...cand, tier: 'starter_thief', sid: `starter_thief_${cand.key}` };
      const guards = Lairs.garrisonFor(entry, authored, { tileEdgeM: edge, spawnOpts: entry._spawnOpts });
      if (guards.length !== 1) continue;
      const seat = cellAt(guards[0].x, guards[0].y);
      if (!seat || !reachable.has(seat.key)) continue;
      const originalSid = cand.sid || Lairs.structureKey(cand.tx, cand.ty, cand.ix, cand.iy);
      ss.thiefWreck = { key: cand.key, sid: authored.sid, tx: cand.tx, ty: cand.ty };
      entry.creatures = (entry.creatures || []).filter(c => c.lair !== originalSid);
      entry._lairResident?.delete(originalSid);
      if (typeof persistSave === 'function') persistSave(scene.save);
      return;
    }
  }

  function tickIntroductions(scene) {
    if ((scene.depth || 0) !== 0 || !scene.save || scene._sandboxMode) return;
    const ss = scene.save.starter ||= {};
    const trail = scene.save.trail;
    if (trail?.prizes >= 1 && !trail.firstWeaponPending && !trail.firstWeaponClaimed) {
      trail.firstWeaponClaimed = true;
      if (typeof persistSave === 'function') persistSave(scene.save);
    }
    const now = Date.now();
    if (now < (scene._starterIntroductionsAt || 0)) return;
    scene._starterIntroductionsAt = now + 2000;
    if (typeof Quests !== 'undefined' && Quests.starterAllDone(scene.save)
        && Difficulty.get().tutorial && !ss.chickenArrived) {
      const anchor = scene.save.starterCratesAt || scene._starterTrailAnchor?.();
      if (anchor) {
        const tx = Math.floor(anchor.x / scene.tileEdgeM), ty = Math.floor(anchor.y / scene.tileEdgeM);
        const entry = WorldGen.tileCacheFor(0).get(WorldGen.tileKey(tx, ty));
        if (entry) placeHomeGreeter(scene, entry, tx, ty);
      }
    }
    reserveThiefWreck(scene);
  }

  function placeSafeAreaWarden(scene, entry, tx, ty, seating = {}) {
    if (typeof NPC === 'undefined' || !entry || !entry.grid || !entry._spawned) return 0;
    const anchor = scene.save.starterCratesAt || scene._starterTrailAnchor();
    if (!anchor || !Number.isFinite(anchor.x)) return 0;
    entry._starterTile = true;
    entry.creatures = entry.creatures || [];
    const f = WorldGen.tileFrame(entry, tx, ty, scene.tileEdgeM);
    const { N } = f;
    const occupied = WorldGen.occupiedIndexSet(f, entry.objects, entry.wildplants, entry.creatures);
    const opts = WorldGen.spawnOptsOf(entry, { occupied });
    const roles = (NPC.STORY_NEIGHBOURS || ['warden']).filter(role => !NPC.STORY_ROLES[role]?.radiusM && NPC.STORY_ROLES[role]?.arrives !== 'rescue');
    let placed = 0;
    for (const role of roles) {
      const id = `npc_${role}_${tx}_${ty}`;
      if (entry.creatures.some(c => c.id === id) || scene.save.npcHomes?.[id]?.houseId) continue;
      if (!NPC.storyNeighbourDue(scene.save, role)) continue;
      const maxR = role === 'warden' ? WARDEN_MAX_CELLS : NEIGHBOUR_MAX_CELLS;
      const seat = NPC.startingSeat(scene, entry, tx, ty, anchor, WARDEN_MIN_CELLS, maxR, opts, id);
      if (!seat) continue;
      const { x, y } = f.centre(seat.ix, seat.iy);
      if (seating.offscreen && !seating.offscreen(x, y)) continue;
      const neighbour = CreatureSpawns.createOwned('starter', id, 'npc', x, y, id, { ...NPC.storyNeighbour(id, role), homeX: x, homeY: y, _homeAnchor: '' });
      entry.creatures.push(neighbour);
      if (NPC.rememberPin(scene, neighbour)) Save.persist(scene.save);
      occupied.add(seat.iy * N + seat.ix);
      placed++;
    }
    return placed + placeDistantStoryNeighbours(scene, seating, { entry, tx, ty });
  }

  function placeDistantStoryNeighbours(scene, seating = {}, suppliedTile = null) {
    if (typeof NPC === 'undefined' || (scene.depth || 0) !== 0) return 0;
    const anchor = scene._sandboxMode ? scene.homeWorldPos?.() : scene.save.starterCratesAt;
    if (!anchor || !Number.isFinite(anchor.x) || !Number.isFinite(anchor.y)) return 0;
    const edge = scene.tileEdgeM;
    const tiles = new Map(WorldGen.tileCacheFor(0));
    if (suppliedTile) tiles.set(WorldGen.tileKey(suppliedTile.tx, suppliedTile.ty), suppliedTile.entry);
    const at = (x, y) => {
      const tx = Math.floor(x / edge), ty = Math.floor(y / edge);
      const entry = tiles.get(WorldGen.tileKey(tx, ty));
      if (!entry?._spawned || !entry.grid) return null;
      const fr = WorldGen.tileFrame(entry, tx, ty, edge);
      const { ix: cx, iy: cy } = fr.cellOf(x, y), c = fr.centre(cx, cy);
      return { entry, tx, ty, N: fr.N, cellM: fr.cellM, cx, cy, x: c.x, y: c.y, key: `${tx}:${ty}:${cx}:${cy}` };
    };
    const around = c => [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) =>
      at(c.x + dx * (c.cellM / 2 + 0.001), c.y + dy * (c.cellM / 2 + 0.001))).filter(Boolean);
    const road = c => WorldGen.isRoadTerrain(c.entry.grid[c.cy * c.N + c.cx]) || c.entry.grid[c.cy * c.N + c.cx] === WorldGen.T.PATH;
    const occupied = new Map();
    const free = (c, includeCreatures = true) => {
      if (!occupied.has(c.entry)) {
        const fixed = new Set();
        for (const o of [...(c.entry.objects || []), ...(c.entry.wildplants || [])]) {
          const p = at(o.x, o.y);
          if (p) fixed.add(p.key);
        }
        const all = new Set(fixed);
        for (const o of c.entry.creatures || []) { const p = at(o.x, o.y); if (p) all.add(p.key); }
        occupied.set(c.entry, { fixed, all });
      }
      return !occupied.get(c.entry)[includeCreatures ? 'all' : 'fixed'].has(c.key)
        && WorldGen.isSpawnCell(c.entry.grid, c.N, c.N, c.cx, c.cy, WorldGen.spawnOptsOf(c.entry), 'npc');
    };
    let placed = 0;
    for (const [role, row] of Object.entries(NPC.STORY_ROLES)) {
      if (!row.radiusM || !NPC.storyNeighbourDue(scene.save, role)) continue;
      const id = `npc_${role}_${Math.floor(anchor.x / edge)}_${Math.floor(anchor.y / edge)}`;
      if (scene.save.npcHomes?.[id]?.houseId || [...tiles.values()].some(e => e.creatures?.some(c => c.id === id))) continue;
      const owner = scene._sandboxMode ? scene : scene.save;
      const ledgerKey = scene._sandboxMode ? '_sandboxStoryNeighbourSeats' : 'storyNeighbourSeats';
      if (!owner[ledgerKey] || typeof owner[ledgerKey] !== 'object' || Array.isArray(owner[ledgerKey])) owner[ledgerKey] = {};
      const ledger = owner[ledgerKey];
      let point = ledger[role];
      if (point && (!Number.isFinite(point.x) || !Number.isFinite(point.y)
        || Math.abs(Math.hypot(point.x - anchor.x, point.y - anchor.y) - row.radiusM) > row.radiusM * 0.3)) {
        delete ledger[role];
        point = null;
      }
      const oldSeat = point && at(point.x, point.y);
      if (oldSeat && !free(oldSeat, false)) point = null;
      if (!point) {
        const start = at(anchor.x, anchor.y);
        if (!start) continue;
        const slack = Math.max(start.cellM * 3, row.radiusM * 0.1);
        const queue = [start], seen = new Set([start.key]), candidates = [];
        for (let head = 0; head < queue.length; head++) {
          const c = queue[head], d = Math.hypot(c.x - anchor.x, c.y - anchor.y);
          if (Math.abs(d - row.radiusM) <= slack && free(c)) {
            candidates.push({ ...c, error: Math.abs(d - row.radiusM), verge: road(c) || around(c).some(road) });
          }
          for (const next of around(c)) {
            if (seen.has(next.key) || Math.hypot(next.x - anchor.x, next.y - anchor.y) > row.radiusM + slack * 2) continue;
            seen.add(next.key);
            if (!starterRoutePassable(next.entry.grid[next.cy * next.N + next.cx])) continue;
            queue.push(next);
          }
        }
        candidates.sort((a, b) => Number(b.verge) - Number(a.verge) || a.error - b.error || a.x - b.x || a.y - b.y);
        const chosen = candidates[0];
        if (!chosen) continue;
        point = { x: chosen.x, y: chosen.y };
        ledger[role] = point;
        if (!scene._sandboxMode && typeof persistSave === 'function') persistSave(scene.save);
      }
      const seat = at(point.x, point.y);
      if (!seat || !free(seat) || (seating.offscreen && !seating.offscreen(point.x, point.y))) continue;
      const neighbour = CreatureSpawns.createOwned('starter', id, 'npc', point.x, point.y, id,
        { ...NPC.storyNeighbour(id, role), homeX: point.x, homeY: point.y });
      (seat.entry.creatures ||= []).push(neighbour);
      occupied.get(seat.entry).all.add(seat.key);
      placed++;
    }
    return placed;
  }

  function seatStoryNeighbours(scene) {
    const home = scene._starterTileEntry?.();
    if (!home) return 0;
    const offscreen = typeof NPC !== 'undefined' && NPC.offscreenAt ? NPC.offscreenAt(scene) : undefined;
    return placeSafeAreaWarden(scene, home.entry, home.tx, home.ty, { offscreen });
  }

  function stripStarterCrates(scene, entry) {
    if (typeof Difficulty === 'undefined' || Difficulty.get().starterCrates) return;
    if (!entry || !Array.isArray(entry.objects)) return;
    const isStarterCrate = (o) => o && o.kind === 'chest' && o.crate
      && /^(chest_start|stash_start)_/.test(String(o.id || ''));
    const kept = [];
    const replaced = [];
    for (const o of entry.objects) {
      if (isStarterCrate(o)) { replaced.push(o); continue; }
      if (o && o.kind === 'chest' && o.crate) continue;
      if (o && o.kind === 'groundstack' && /^(chest_start|stash_pile)_/.test(String(o.id))) continue;
      kept.push(o);
    }
    if (kept.length === entry.objects.length) return;
    entry.objects = kept;
    if (!replaced.length) return;
    const presentObjects = new Set(entry.objects.map(o => o?.id).filter(Boolean));
    entry.wildplants = entry.wildplants || [];
    const presentWildplants = new Set(entry.wildplants.map(w => w?.id).filter(Boolean));
    const hasCoords = typeof worldMetersToAbsCell === 'function'
      && scene?.originPx && scene?.startWorldM && Number.isFinite(scene?.mPerPx);
    // Replace stripped starting crates in place with bare-hands harvestable
    // stones and bushes so Aaarrrggghhh starts with gatherable raw materials
    // instead of supply handouts.
    for (const crate of replaced) {
      const slot = Number(String(crate.id).match(/_(\d+)$/)?.[1] || 0);
      if (slot % 2 === 1) {
        const id = `starter_rock_${crate.id}`;
        if (presentObjects.has(id)) continue;
        entry.objects.push(WorldGen.makeObject('mineralrock', crate.x, crate.y, id, {
          ...HomeArea.STARTER_ROCK,
          _synthetic: true,
        }));
        presentObjects.add(id);
      } else {
        const id = `starter_bush_${crate.id}`;
        if (presentWildplants.has(id)) continue;
        const abs = hasCoords ? worldMetersToAbsCell(scene, crate.x, crate.y) : null;
        entry.wildplants.push(WorldGen.makeWildplant('shrub', crate.x, crate.y, id, {
          _synthetic: true,
          ...(abs ? { _ix: abs.cellIX, _iy: abs.cellIY } : {}),
        }));
        presentWildplants.add(id);
      }
    }
  }

  // Ground-ink BFS trails retired; no-op stubs kept while render.js / interact.js still call them.
  function trailPaths() { return []; }
  function isTrailTreasure() { return false; }

  root.Starter = {
    STARTER_LOOT,
    RING_QUOTA,
    trailPaths,
    isTrailTreasure,
    starterTrailAnchor,
    pestFreeZone,
    setStarterCratesAt,
    placeStarterTrail,
    scatterStarterStash,
    revealStarterTrail,
    placeStarterRelicChest,
    placeHammerChest,
    placeStarterSpears,
    placeStarterRareDrake,
    carveStarterPlot,
    onStarterPlot,
    reseatStarterChest,
    carveStarterPond,
    paintPond,
    carveStarterPondAround,
    starterHomeObject,
    starterHomeWildplant,
    starterHomeStream,
    provisionStarterHome,
    placeHomeGreeter,
    tickIntroductions,
    introductionLair,
    placeSafeAreaWarden,
    placeDistantStoryNeighbours,
    seatStoryNeighbours,
    stripStarterCrates,
  };
})(typeof window !== 'undefined' ? window : globalThis);
