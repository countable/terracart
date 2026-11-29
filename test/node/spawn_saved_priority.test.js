// Saved records win live-stream collisions without changing generated snapshots.
(() => {
  const N = 60, CELL_M = 7, EDGE = N * CELL_M;
  const scene = (save = {}) => Object.assign({
    save, depth: 0, tileEdgeM: EDGE, cellsPerTile: N,
    mPerPx: CELL_M / (WorldGen.TILE_PX / N),
    originPx: { x: 0, y: 0 }, startWorldM: { x: 0, y: 0 },
  }, StarterHomeMethods);
  const at = (ix, iy) => ({ x: (ix + 0.5) * CELL_M, y: (iy + 0.5) * CELL_M });

  test('saved spawn: frozen Home record clears rebuilt objects and wildplants by ID', () => {
    const rec = { k: 'tree', id: 'starter_tree_30_30', ...at(30, 30) };
    const save = { starterHome: { placed: [rec], done: true } };
    const s = scene(save);
    const generated = { kind: 'mineralrock', id: 'generated', ...at(30, 30) };
    const plant = { crop: 'mushroom', id: 'wild', ...at(30, 30) };
    const player = { kind: 'fruittree', id: 'player_tree', planted: true, ...at(31, 30) };
    const snapshot = [generated, player];
    const e = { cellsPerEdge: N, grid: new Uint8Array(N * N),
      objects: [generated, player], genObjects: snapshot, wildplants: [plant] };
    s._provisionStarterHome(e, 0, 0, 30, 30, new Set());
    const restored = e.objects.find(o => o.id === rec.id);
    assert.truthy(restored, 'frozen ID restored');
    assert.falsy(SpawnOwnership.overlaps(s, restored, player), 'generated Home record uses a fallback seat');
    assert.falsy(e.objects.some(o => o.id === generated.id), 'lower-priority live object removed');
    assert.falsy(e.wildplants.some(o => o.id === plant.id), 'lower-priority live plant removed');
    assert.truthy(e.objects.includes(player), 'player tree remains');
    assert.eq(e.genObjects, snapshot, 'generated snapshot untouched');
    assert.eq(save.starterHome.placed[0], rec, 'saved record and progress unchanged');
    const fallback = { x: rec.x, y: rec.y };
    s._provisionStarterHome(e, 0, 0, 30, 30, new Set());
    assert.eq(e.objects.filter(o => o.id === rec.id).length, 1, 'reload pass does not duplicate ID');
    assert.eq(rec.x, fallback.x, 'fallback is stable across rebuilds');
    assert.eq(rec.y, fallback.y, 'fallback row is stable across rebuilds');
  });

  test('saved spawn: a declared 3 by 3 footprint clears all nine generated cells', () => {
    const s = scene();
    const ship = { kind: 'shipwreck', id: 'draft_ship', ...at(30, 30),
      _synthetic: true, _footprintCells: { width: 3, height: 3 } };
    const generated = [];
    for (let iy = 29; iy <= 31; iy++) for (let ix = 29; ix <= 31; ix++) {
      generated.push({ kind: 'rock', id: `g_${ix}_${iy}`, ...at(ix, iy) });
    }
    generated.push({ kind: 'rock', id: 'outside', ...at(32, 30) });
    const e = { objects: [ship, ...generated], wildplants: [] };
    SpawnOwnership.reconcileEntry(s, e, [ship]);
    assert.eq(e.objects.length, 2, 'all nine covered cells cleared, outside cell retained');
    assert.truthy(e.objects.includes(ship) && e.objects.some(o => o.id === 'outside'), 'declared claim survives');
  });

  test('saved spawn: batched claims preserve overlap rules with one footprint read per object', () => {
    const s = scene();
    const claims = Array.from({ length: 24 }, (_, i) => ({ id: `claim_${i}`, ...at(20 + i, 30) }));
    claims.push({ id: 'shared', ...at(30, 30) }, { ...at(19, 30) });
    let reads = 0;
    const objects = Array.from({ length: 60 }, (_, i) => ({ id: `object_${i}`, ...at(i, 30),
      get _footprintCells() { reads++; return { width: 3, height: 1 }; } }));
    objects.push(...claims, { id: 'protected', planted: true, ...at(30, 30) });
    const expected = objects.filter(o => SpawnOwnership.isProtected(o, s.save)
      || !claims.some(c => c.id !== o.id && SpawnOwnership.overlaps(s, c, o)));
    reads = 0;
    const entry = { objects: objects.slice(), wildplants: [], genObjects: objects };
    SpawnOwnership.reconcileEntry(s, entry, claims);
    assert.eq(JSON.stringify(entry.objects), JSON.stringify(expected), 'same IDs, order and footprints survive');
    assert.eq(entry.genObjects, objects, 'generated snapshot stays intact');
    // Serialization above also reads each surviving object's getter once.
    assert.lte(reads, objects.length * 3, 'work scales with objects, not objects multiplied by claims');
  });

  test('saved spawn: frozen Home reconciles all its claims in one tile scan', () => {
    const placed = Array.from({ length: 12 }, (_, i) => ({ k: 'rock', id: `saved_${i}`, ...at(20 + i, 30) }));
    const s = scene({ starterHome: { v: 2, placed, done: true } });
    const entry = { cellsPerEdge: N, grid: new Uint8Array(N * N), objects: [], wildplants: [] };
    const real = SpawnOwnership.reconcileEntry;
    const scans = [];
    SpawnOwnership.reconcileEntry = (sc, e, claims) => { scans.push(claims.length); return real(sc, e, claims); };
    try {
      s._provisionStarterHome(entry, 0, 0, 30, 30, new Set());
      assert.eq(scans.join(','), String(placed.length), 'one scan for the whole saved home');
      assert.eq(entry.objects.length, placed.length, 'all saved records are restored');
    } finally { SpawnOwnership.reconcileEntry = real; }
  });

  test('saved spawn: footprint follows the neighbouring row grid across a seam', () => {
    const s = scene();
    s.cellsForRow = ty => ty === 1 ? 40 : N;
    const claim = { kind: 'shipwreck', id: 'seam_ship', ...at(30, N - 1),
      _footprintCells: { width: 3, height: 3 } };
    const south = SpawnOwnership.tileCells(s, { cellsPerEdge: 40 }, claim, 0, 1);
    assert.eq(south.length, 3, 'south row receives the full footprint width');
    const c = SpawnOwnership.footprintCells(s, claim).find(p => absCellToTile(s, p.cellIX, p.cellIY).ty === 1);
    const pos = absCellCenterMeters(s, c.cellIX, c.cellIY);
    assert.truthy(SpawnOwnership.overlaps(s, claim, { id: 'south_item', ...pos }),
      'collision resolves on the south row cell frame');
  });

  test('saved spawn: Home footing sweep keeps planted, saved, and building objects', () => {
    const lift = (name) => liftSceneMethod(name, { BUILDING_TYPES: new Set([9, 11, 12]) });
    const st = { id: 'starter_trailer', ...at(30, 30) };
    const s = Object.assign(scene({ starterTrailer: st, starterShopId: st.id,
      fruittrees: [{ id: 'saved_tree', ...at(31, 30) }],
      furniture: [{ id: 'saved_furniture', itemId: 'bed_quilted', ...at(30, 31), depth: 0 }] }), {
      clearHomeFooting: lift('clearHomeFooting'), _homeFootingAnchor: lift('_homeFootingAnchor'),
      homeWorldPos: lift('homeWorldPos'),
    });
    const saved = { kind: 'tree', id: 'saved_tree', ...at(31, 30) };
    const planted = { kind: 'tree', id: 'planted_tree', planted: true, ...at(29, 30) };
    const house = { kind: 'house', id: 'nearby_house', ...at(31, 31) };
    const loose = { kind: 'rock', id: 'generated', ...at(30, 31) };
    const furniture = { kind: 'furniture', id: 'saved_furniture', ...at(30, 31) };
    const e = { objects: [saved, planted, house, furniture, loose] };
    const key = WorldGen.tileKey(0, 0);
    WorldGen.tileCache.set(key, e);
    try {
      s.clearHomeFooting();
      assert.truthy(e.objects.includes(saved) && e.objects.includes(planted), 'owned objects survive the sweep');
      assert.truthy(e.objects.includes(house), 'buildings remain intact without _eraseHomeBuildings');
      assert.truthy(e.objects.includes(furniture), 'saved furniture survives even before runtime ownership flags');
      assert.falsy(e.objects.includes(loose), 'generated clutter removed');
    } finally { WorldGen.tileCache.delete(key); }
  });

  test('saved spawn: Home footing sweep clears the pit, its wild plants, a wide footprint and a tree in front of it', () => {
    const lift = (name) => liftSceneMethod(name, { BUILDING_TYPES: new Set([9, 11, 12]) });
    const st = { id: 'starter_trailer', ...at(30, 30) };
    const s = Object.assign(scene({ starterTrailer: st, starterShopId: st.id, homeFirepit: at(30, 34) }), {
      clearHomeFooting: lift('clearHomeFooting'), _homeFootingAnchor: lift('_homeFootingAnchor'),
      homeWorldPos: lift('homeWorldPos'),
    });
    const onPit = { kind: 'tree', id: 'on_pit', ...at(30, 34) };
    const palm = { crop: 'palm', id: 'palm_on_pit', ...at(30, 34) };
    const wide = { kind: 'rock', id: 'wide', ...at(31, 34), _footprintCells: { width: 3, height: 1 } };
    const front = { kind: 'tree', id: 'front', ...at(30, 36) };
    const frontRock = { kind: 'rock', id: 'front_rock', ...at(30, 35) };
    const behind = { kind: 'tree', id: 'behind', ...at(30, 33) };
    const far = { kind: 'tree', id: 'far', ...at(30, 37) };
    const e = { objects: [onPit, wide, front, frontRock, behind, far], wildplants: [palm] };
    const key = WorldGen.tileKey(0, 0);
    WorldGen.tileCache.set(key, e);
    try {
      s.clearHomeFooting();
      for (const o of [onPit, wide, front]) assert.falsy(e.objects.includes(o), `${o.id} swept`);
      assert.eq(e.wildplants.length, 0, 'a wild plant on the pit is swept too');
      for (const o of [frontRock, behind, far]) assert.truthy(e.objects.includes(o), `${o.id} stays`);
      // A tree arriving later, in a replaced list of the same length, is swept on the next frame.
      const late = { kind: 'tree', id: 'late', ...at(30, 35) };
      e.objects = [late, ...e.objects.slice(1)];
      s.clearHomeFooting();
      assert.falsy(e.objects.includes(late), 'a replaced list is swept again');
    } finally { WorldGen.tileCache.delete(key); }
  });

  test('saved spawn: restored furniture clears generated clutter and preserves its host and snapshot', () => {
    const record = { id: 'bed', itemId: 'bed_quilted', ...at(30, 30), depth: 0, houseKey: 'home' };
    const s = scene({ furniture: [record], starterShopId: 'home' });
    const home = { id: 'home', kind: 'house', ...at(30, 30) };
    const clutter = { id: 'clutter', kind: 'rock', ...at(30, 30) };
    const plant = { id: 'plant', crop: 'nettle', ...at(30, 30) };
    const outside = { id: 'outside', kind: 'rock', ...at(31, 30) };
    const snapshot = [home, clutter, outside];
    const entry = { cellsPerEdge: N, objects: snapshot.slice(), genObjects: snapshot,
      grid: new Uint8Array(N * N), owners: new Uint16Array(N * N), ownerKeys: ['home'],
      wildplants: [plant], genWildplants: [plant] };
    entry.grid[30 * N + 30] = WorldGen.T.BUILDING;
    PlacedFloor.restoreFurniture(s, entry, 0, 0);
    assert.truthy(entry.objects.includes(home), 'containing house remains available for taps and rendering');
    assert.truthy(entry.objects.includes(outside));
    assert.falsy(entry.objects.includes(clutter)); assert.eq(entry.wildplants.length, 0);
    assert.eq(entry.genObjects, snapshot); assert.truthy(snapshot.includes(clutter));
    assert.eq(entry.genWildplants[0], plant);
    assert.truthy(SpawnOwnership.savedIds(s.save).has(record.id));
    assert.truthy(SpawnOwnership.isProtected({ id: record.id }, s.save));
  });

  test('saved spawn: surface and cave spawn passes restore furniture after generated scenery', () => {
    for (const depth of [0, 2]) {
      const record = { id: `furniture_${depth}`, itemId: 'bed_quilted', ...at(30, 30), depth };
      const clutter = { kind: 'rock', id: 'generated', ...at(30, 30) };
      const grid = new Uint8Array(N * N).fill(depth ? WorldGen.T.CAVE_FLOOR : WorldGen.T.GRASS);
      const entry = { grid, baseGrid: grid.slice(), cellsPerEdge: N, tileEdgeM: EDGE,
        depth, objects: [clutter], genObjects: [clutter], wildplants: [], genWildplants: [] };
      const s = Object.assign(new SceneCreatures(), scene({ furniture: [record], caught: [] }), {
        depth, cellM: CELL_M, _pestFreeZone: () => null, _starterTrailAnchor: () => null,
        _provisionStarterHome() {}, _carveStarterPond() {},
        ensureStarterTrailerObject() {
          // The real load lifecycle stamps synthetic Home ownership before
          // reconciliation, after the deterministic generated pass finishes.
          this.save.starterShopId = 'home';
          entry.owners = new Uint16Array(N * N); entry.ownerKeys = ['home'];
          entry.grid[30 * N + 30] = WorldGen.T.BUILDING;
        },
      });
      if (depth) s.spawnCaveCreatures(entry, 0, 0, depth);
      else s.spawnInTile(entry, 0, 0);
      assert.eq(entry.objects.filter(o => o.id === record.id).length, 1);
      assert.eq(record.houseKey, depth ? null : 'home', 'surface Home ownership is stamped before furniture reconciliation');
      assert.falsy(entry.objects.includes(clutter), 'saved property replaces generated clutter');
      assert.eq(entry.genObjects[0], clutter, 'deterministic source stays intact');
      assert.truthy(entry._spawned, 'the real spawn pass completes');
      assert.falsy(WorldGen.isSpawnCell(entry.grid, N, N, 30, 30,
        WorldGen.spawnOptsOf(entry), 'reward'), 'restored property reserves runtime reward seats');
    }
  });

  test('saved spawn: generated starter ladder picks another seat around a saved sapling', () => {
    const entry = () => ({ cellsPerEdge: N, grid: new Uint8Array(N * N),
      objects: [], wildplants: [] });
    const baseline = scene(), first = entry();
    baseline._provisionStarterHome(first, 0, 0, 30, 30, new Set());
    const expected = baseline.save.starterHome.placed.find(r => r.k === 'ladder');
    assert.truthy(expected, 'baseline has a generated story ladder');
    const ft = { id: 'saved_sapling', kind: 'tree', x: expected.x, y: expected.y, planted_t: 1 };
    const occupied = scene({ fruittrees: [ft] }), second = entry();
    occupied._provisionStarterHome(second, 0, 0, 30, 30, new Set());
    const moved = occupied.save.starterHome.placed.find(r => r.k === 'ladder');
    assert.truthy(moved, 'a valid fallback was found');
    assert.falsy(sameAbsCell(occupied, moved.x, moved.y, ft.x, ft.y), 'the ladder avoids the saved sapling');
    assert.eq(occupied.save.fruittrees[0], ft, 'the player record remains unchanged');
  });

  test('saved spawn: frozen Home record yields to a later planting without deleting saved ID', () => {
    const rec = { k: 'rock', id: 'starter_rock_saved', ...at(30, 30) };
    const other = { k: 'tree', id: 'starter_tree_clear', ...at(32, 30) };
    const ft = { kind: 'tree', id: 'my_sapling', ...at(30, 30), planted_t: 1 };
    const save = { starterHome: { v: 2, placed: [rec, other], done: true, tries: 2 }, fruittrees: [ft] };
    const s = scene(save);
    const e = { cellsPerEdge: N, grid: new Uint8Array(N * N), objects: [], wildplants: [] };
    s._provisionStarterHome(e, 0, 0, 30, 30, new Set());
    assert.falsy(e.objects.some(o => o.id === rec.id), 'player planting keeps its seat with no overlapping story object');
    assert.eq(e.objects.filter(o => o.id === other.id).length, 1, 'non-overlapping frozen story ID still restores');
    assert.eq(rec.x, at(30, 30).x, 'frozen x stays unchanged');
    assert.eq(rec.y, at(30, 30).y, 'frozen y stays unchanged');
    assert.eq(save.starterHome.tries, 2, 'starter progress retained');
    assert.eq(ft.x, at(30, 30).x, 'player coordinates stay put');
    // Removing the player planting allows the same frozen ID to restore cleanly on reload.
    save.fruittrees.length = 0;
    s._provisionStarterHome(e, 0, 0, 30, 30, new Set());
    assert.eq(e.objects.filter(o => o.id === rec.id).length, 1, 'same saved story ID restores once seat is free');
    assert.eq(e.objects.filter(o => o.id === other.id).length, 1, 'reload pass does not duplicate other IDs');
  });

  test('saved spawn: fallback ignores ambient fill and neighbouring tile load order', () => {
    const run = (withNeighbour, clutterAt) => {
      const rec = { k: 'rock', id: 'starter_rock_origin', ...at(30, 30) };
      const ft = { id: 'saved_tree_origin', kind: 'tree', ...at(30, 30) };
      const s = scene({ starterHome: { placed: [rec], done: true }, fruittrees: [ft] });
      const e = { cellsPerEdge: N, grid: new Uint8Array(N * N),
        baseGrid: new Uint8Array(N * N), objects: [], wildplants: [] };
      if (clutterAt) e.objects.push({ kind: 'rock', id: 'ambient_fill', ...clutterAt });
      const neighbourKey = WorldGen.tileKey(1, 0);
      if (withNeighbour) WorldGen.tileCache.set(neighbourKey, {
        cellsPerEdge: N, grid: new Uint8Array(N * N),
        objects: [{ kind: 'rock', id: 'neighbour_fill', x: EDGE + CELL_M / 2, y: at(30, 30).y }],
      });
      try {
        s._provisionStarterHome(e, 0, 0, 30, 30, new Set());
        return { x: rec.x, y: rec.y, id: rec.id };
      } finally { WorldGen.tileCache.delete(neighbourKey); }
    };
    const first = run(false);
    const second = run(true, first);
    assert.eq(second.x, first.x, 'ambient fill and loaded neighbour do not change x');
    assert.eq(second.y, first.y, 'ambient fill and loaded neighbour do not change y');
    assert.eq(second.id, first.id, 'story ID remains stable');
  });

  test('saved spawn: blocked frozen record stays deferred without deleting saved ID', () => {
    const rec = { k: 'rock', id: 'starter_rock_blocked', ...at(30, 30) };
    const ft = { id: 'saved_tree_blocked', kind: 'tree', ...at(30, 30) };
    const save = { starterHome: { placed: [rec], done: true }, fruittrees: [ft] };
    const s = scene(save);
    const grid = new Uint8Array(N * N).fill(3); // WATER blocks surrounding cells.
    grid[30 * N + 30] = 0;
    const e = { cellsPerEdge: N, grid, baseGrid: grid.slice(), objects: [], wildplants: [] };
    s._provisionStarterHome(e, 0, 0, 30, 30, new Set());
    assert.eq(rec.id, 'starter_rock_blocked', 'frozen record and ID retained');
    assert.truthy(save.starterHome.placed.includes(rec), 'saved record not deleted from starterHome.placed');
    assert.eq(rec.x, ft.x, 'saved source remains until a valid seat exists');
    assert.falsy(e.objects.some(o => o.id === rec.id), 'no overlapping live story object');
  });
})();
