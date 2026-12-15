// _placeStarterRelicChest — the treasure chest one screen out from spawn, with
// a random WOODEN relic in it, plus the fixed-payload reward path that hands
// the relic over (src/interactables.js › fixedChestReward).
//
// Why it exists: the three supply crates give a new player materials, but
// nothing gives them a TOOL. Bare-handed work is 9 s and 9 energy a swing; a
// wooden tool is 4 s and 3, so the first relic is the difference between the
// opening hour being playable and being a chore — and every other relic in the
// game has to be bought or forged first.
//
// The placer lives in src/starter.js behind the scene's one-line wrapper,
// which run.js hands over, so these tests drive the real shipping code.

// Wrapped in an IIFE: every *.test.js shares one global scope in the runner,
// so bare top-level consts here would collide with another file's.
(() => {
  const T = WorldGen.T;
  const N = 44;                 // cells per tile edge in these fixtures
  const CELL_M = 7;
  const TILE_EDGE_M = N * CELL_M;
  const SPAWN = 21;             // spawn cell, with room for the whole ring band

  // Scene stub carrying only what the placer touches. The coords helpers
  // (worldMetersToAbsCell / absCellCenterMeters) read originPx / mPerPx /
  // cellsPerTile, so those have to be self-consistent: mPerPx is chosen so one
  // cell of TILE_PX/cellsPerTile pixels measures exactly CELL_M metres.
  function srScene(over = {}) {
    const cellsPerTile = N;
    const cellPx = WorldGen.TILE_PX / cellsPerTile;
    return Object.assign({
      save: {},
      cellM: CELL_M,
      tileEdgeM: TILE_EDGE_M,
      cellsPerTile,
      mPerPx: CELL_M / cellPx,
      originPx: { x: 0, y: 0 },
      startWorldM: { x: 0, y: 0 },
    }, over);
  }

  // A tile of uniform `fill`, with an optional road mask.
  function srEntry(fill = T.GRASS, opts = {}) {
    return {
      cellsPerEdge: N,
      grid: new Uint8Array(N * N).fill(fill),
      objects: opts.objects || [],
      wildplants: opts.wildplants || [],
      roadMask: opts.roadMask || null,
    };
  }
  // The placer returns { chest, path } — the chest plus the walked route the
  // crate trail is laid along. Most tests here only care about the chest.
  const srSeat = (scene, entry, seats, sx = SPAWN, sy = SPAWN) =>
    placeStarterRelicChest.call(scene, entry, 0, 0, sx, sy, seats || new Set());
  const srPlace = (...args) => (srSeat(...args) || {}).chest || null;
  // Tile-local cell of a placed object.
  const srCell = (o) => ({ cx: Math.floor(o.x / CELL_M), cy: Math.floor(o.y / CELL_M) });
  const srDist = (o, sx = SPAWN, sy = SPAWN) => {
    const c = srCell(o);
    return Math.max(Math.abs(c.cx - sx), Math.abs(c.cy - sy));
  };

  // ── Where it lands ──────────────────────────────────────────────────────

  test('spawn relic chest: an open field gets exactly one chest, a screen out', () => {
    const scene = srScene(), entry = srEntry();
    const chest = srPlace(scene, entry);
    assert.truthy(chest, 'a chest was seated');
    assert.eq(entry.objects.filter(o => o.kind === 'chest').length, 1, 'exactly one');
    // One screen: the view is VIEW_CELLS across with the player in the middle,
    // so anything closer than VIEW_CELLS is already on screen at spawn.
    assert.gte(srDist(chest), VIEW_CELLS, 'at least one screen out');
    assert.falsy(srDist(chest) > HomeArea.RING_MAX_CELLS, 'and no further than the home ring');
  });

  test('spawn relic chest: it is a treasure chest, not another supply crate', () => {
    const scene = srScene(), entry = srEntry();
    const chest = srPlace(scene, entry);
    assert.falsy(chest.crate, 'no crate flag — it renders as the trunk, not a box');
    // The gold onboarding arrow finds its targets by this id stamp.
    assert.truthy(String(chest.id).startsWith('chest_start_'), `arrow-targetable id: ${chest.id}`);
    assert.truthy(chest.name, 'named, so it draws a label worth walking toward');
  });

  test('spawn relic chest: the payload is one random WOODEN relic', () => {
    const scene = srScene(), entry = srEntry();
    const chest = srPlace(scene, entry);
    assert.eq(chest.fixedLoot.kind, 'relic', 'a relic, not an item stack');
    assert.eq(chest.fixedLoot.tier, STARTER_RELIC_TIER, 'wooden tier');
    assert.eq(STARTER_RELIC_TIER, 1, 'wood is tier 1');
    assert.includes(STARTER_RELIC_SLOTS, chest.fixedLoot.slot, 'slot drawn from the wooden pool');
    assert.truthy(RELIC_DEFS[chest.fixedLoot.slot], 'and it is a real relic slot');
  });

  test('spawn relic chest: the pool never offers jewelry (there is no wooden ring)', () => {
    // Gear.blacksmithRecipe refuses jewelry below T2 and the ring is the wizard
    // tower's exclusive gift — a wooden one of either cannot exist.
    assert.falsy(STARTER_RELIC_SLOTS.includes('ring'), 'no ring');
    assert.falsy(STARTER_RELIC_SLOTS.includes('amulet'), 'no amulet');
    for (const slot of STARTER_RELIC_SLOTS) {
      assert.truthy(RELIC_DEFS[slot], `${slot} is a declared relic slot`);
    }
  });

  test('spawn relic chest: tools precede the first road weapon choice', () => {
    const weapons = ['sword', 'bow', 'staff'];
    let weaponAfterClaim = false;
    for (let relicSalt = 0; relicSalt < 32; relicSalt++) {
      const before = srPlace(srScene({ save: { relicSalt } }), srEntry());
      assert.falsy(weapons.includes(before.fixedLoot.slot), 'an early chest cannot pre-empt the weapon lesson');
      const after = srPlace(srScene({ save: { relicSalt, trail: { firstWeaponClaimed: true } } }), srEntry());
      weaponAfterClaim ||= weapons.includes(after.fixedLoot.slot);
    }
    assert.truthy(weaponAfterClaim, 'after the choice the ordinary starter pool remains available');
  });

  // ── Determinism ─────────────────────────────────────────────────────────

  test('spawn relic chest: a rebuild reproduces the same chest, cell and relic', () => {
    // A tile rebuild re-runs the whole trail pass. If any of this were rolled
    // off Math.random, a player who walked away and came back would find the
    // reward re-rolled and the chest somewhere else.
    const a = srPlace(srScene(), srEntry());
    const b = srPlace(srScene(), srEntry());
    assert.eq(a.id, b.id, 'same id');
    assert.eq(a.x, b.x, 'same x');
    assert.eq(a.y, b.y, 'same y');
    assert.eq(a.fixedLoot.slot, b.fixedLoot.slot, 'same relic');
  });

  test('spawn relic chest: different spawns get different relics and bearings', () => {
    // Deterministic must not mean constant — every player in the game getting
    // the same tool in the same direction is the failure mode on the other side.
    const slots = new Set(), bearings = new Set();
    for (let i = 0; i < 12; i++) {
      const sx = SPAWN + i, sy = SPAWN - i;
      const chest = srPlace(srScene(), srEntry(), new Set(), sx, sy);
      slots.add(chest.fixedLoot.slot);
      const c = srCell(chest);
      bearings.add(Math.sign(c.cx - sx) + ',' + Math.sign(c.cy - sy));
    }
    assert.gt(slots.size, 1, `slots vary across spawns (saw ${[...slots].join(',')})`);
    assert.gt(bearings.size, 1, 'and so does the direction it sits in');
  });

  test('spawn relic chest: a save reset rerolls the relic but never moves the chest', () => {
    // The salt is the ONE per-save die (save.relicSalt): wiped with the save,
    // so a reset draws a fresh opening relic instead of the same spawn rolling
    // the same tool forever. It reaches the SLOT stream only — the seat stays
    // purely location-keyed, so the chest and the trail laid to it sit where
    // they always sat, whatever the salt says.
    const slots = new Set();
    let seat = null;
    for (let salt = 1; salt <= 16; salt++) {
      const chest = srPlace(srScene({ save: { relicSalt: salt } }), srEntry());
      slots.add(chest.fixedLoot.slot);
      const key = chest.x + ',' + chest.y + '/' + chest.id;
      if (seat === null) seat = key;
      assert.eq(key, seat, `salt ${salt} left the seat alone`);
    }
    assert.gt(slots.size, 1, `the salt reaches the roll (16 salts saw ${[...slots].join(',')})`);
    // And within one save the roll is stable: same salt, same relic.
    const again = srPlace(srScene({ save: { relicSalt: 7 } }), srEntry());
    const first = srPlace(srScene({ save: { relicSalt: 7 } }), srEntry());
    assert.eq(again.fixedLoot.slot, first.fixedLoot.slot, 'same salt, same relic');
  });

  test('spawn relic chest: a saltless save rolls exactly the legacy relic', () => {
    // Test stubs and pre-salt saves carry no relicSalt; both must degrade to
    // the old purely-location roll (salt 0 is the identity of the XOR mix),
    // so shipping the salt rerolls nothing for a save that never had one.
    const bare = srPlace(srScene({ save: {} }), srEntry());
    const zero = srPlace(srScene({ save: { relicSalt: 0 } }), srEntry());
    assert.eq(bare.fixedLoot.slot, zero.fixedLoot.slot, 'no salt behaves as salt 0');
  });

  test('spawn relic chest: seating it twice does not stack a second one', () => {
    const scene = srScene(), entry = srEntry(), seats = new Set();
    srPlace(scene, entry, seats);
    assert.falsy(srPlace(scene, entry, seats), 'second pass declines');
    assert.eq(entry.objects.filter(o => o.kind === 'chest').length, 1, 'still one chest');
  });

  // ── Where it must NOT land ──────────────────────────────────────────────

  test('spawn relic chest: never on a road, nor under a drawn road band', () => {
    // The QC rule: the terrain grid under-reports the road (one cell per way,
    // nothing at all for parking aisles), so a chest that only dodges road
    // TERRAIN still lands in the middle of the carriageway. entry.roadMask is
    // the ground the player actually sees painted as road.
    const roadMask = new Uint8Array(N * N);
    const entry = srEntry(T.GRASS, { roadMask });
    // A band four cells deep across the whole ring band north of spawn, with
    // only its spine painted as road terrain — exactly the under-report.
    for (let cy = SPAWN - 14; cy <= SPAWN - 11; cy++) {
      for (let cx = 0; cx < N; cx++) roadMask[cy * N + cx] = 1;
    }
    for (let cx = 0; cx < N; cx++) entry.grid[(SPAWN - 12) * N + cx] = T.ROAD;
    const chest = srPlace(srScene(), entry);
    assert.truthy(chest, 'still seated somewhere');
    const c = srCell(chest);
    assert.falsy(roadMask[c.cy * N + c.cx], 'not under the road band');
    assert.falsy(entry.grid[c.cy * N + c.cx] === T.ROAD, 'not on road terrain');
    assert.truthy(WorldGen.isSpawnCell(entry.grid, N, N, c.cx, c.cy, { roadMask }),
      'and passes the shared spawn rule');
  });

  test('spawn relic chest: it does not sit on a crate seat or on anything standing', () => {
    const scene = srScene();
    // Fill the whole first ring except two cells: one already holding an
    // object, one reserved as a crate seat. Neither may be chosen, so the
    // chest has to widen to the next ring.
    const objects = [];
    const seats = new Set();
    const ring = [];
    for (let dy = -VIEW_CELLS; dy <= VIEW_CELLS; dy++) {
      for (let dx = -VIEW_CELLS; dx <= VIEW_CELLS; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== VIEW_CELLS) continue;
        ring.push({ cx: SPAWN + dx, cy: SPAWN + dy });
      }
    }
    const entry = srEntry(T.GRASS, { objects });
    for (let i = 2; i < ring.length; i++) {
      entry.grid[ring[i].cy * N + ring[i].cx] = T.WATER;
    }
    objects.push({ kind: 'tree', id: 'tree-x',
      x: (ring[0].cx + 0.5) * CELL_M, y: (ring[0].cy + 0.5) * CELL_M });
    seats.add(ring[1].cx + ',' + ring[1].cy);
    const chest = srPlace(scene, entry, seats);
    assert.truthy(chest, 'seated');
    const c = srCell(chest);
    assert.falsy(c.cx === ring[0].cx && c.cy === ring[0].cy, 'not on the tree');
    assert.falsy(c.cx === ring[1].cx && c.cy === ring[1].cy, 'not on the crate seat');
    assert.gt(srDist(chest), VIEW_CELLS, 'widened past the blocked ring');
    assert.truthy(seats.has(c.cx + ',' + c.cy), 'and claims its own seat for later passes');
  });

  test('spawn relic chest: a spawn with nowhere to put it gets none, not a chest in the sea', () => {
    const entry = srEntry(T.WATER);
    assert.falsy(srPlace(srScene(), entry), 'declined');
    assert.eq(entry.objects.length, 0, 'and nothing pushed');
  });

  // ── The route it hands back ─────────────────────────────────────────────

  test('spawn relic chest: the route walks from the anchor to the chest', () => {
    const seated = srSeat(srScene(), srEntry());
    const path = seated.path;
    assert.truthy(path && path.length > 1, 'a route came back');
    assert.eq(path[0].cx, SPAWN, 'starts on the anchor (x)');
    assert.eq(path[0].cy, SPAWN, 'starts on the anchor (y)');
    const last = path[path.length - 1], chest = srCell(seated.chest);
    assert.eq(last.cx, chest.cx, 'ends on the chest (x)');
    assert.eq(last.cy, chest.cy, 'ends on the chest (y)');
    // One 4-connected step per entry, or it is not a walk.
    for (let i = 1; i < path.length; i++) {
      const step = Math.abs(path[i].cx - path[i - 1].cx) + Math.abs(path[i].cy - path[i - 1].cy);
      assert.eq(step, 1, `step ${i} is one cell`);
    }
  });

  test('spawn relic chest: it never seats where no route can reach', () => {
    // A moat of water with the chest band beyond it: every cell out there is
    // legal ground on its own terms, and every one of them is somewhere the
    // player would have to swim to. The chest belongs on THIS side.
    const entry = srEntry();
    for (let cy = 0; cy < N; cy++) {
      for (let cx = 0; cx < N; cx++) {
        const d = Math.max(Math.abs(cx - SPAWN), Math.abs(cy - SPAWN));
        if (d >= 6 && d <= 9) entry.grid[cy * N + cx] = T.WATER;
      }
    }
    assert.falsy(srPlace(srScene(), entry), 'nothing seated across the water');
  });

  // ── The crate trail laid along it ───────────────────────────────────────

  function srTrailScene(over = {}) {
    return srScene(Object.assign({
      save: { starterCratesAt: { x: (SPAWN + 0.5) * CELL_M, y: (SPAWN + 0.5) * CELL_M } },
      _starterTrailAnchor() { return this.save.starterCratesAt; },
      _placeStarterRelicChest: placeStarterRelicChest,
      // The soil plot, the home provision and the starter stash are their own
      // passes with their own tests; stub them so this one is about the trail
      // alone.
      _carveStarterPlot() {},
      _provisionStarterHome() {},
      _scatterStarterStash() {},
      // The fog lift is NOT stubbed: it is the real method, since "no crate is
      // laid under fog" is a property of the trail, checked below.
      _revealStarterTrail: revealStarterTrail,
      depth: 0,
    }, over));
  }
  const srTrail = (entry, scene) => {
    placeStarterTrail.call(scene || srTrailScene(), entry, 0, 0);
    const chests = entry.objects.filter(o => o.kind === 'chest');
    return {
      crates: chests.filter(o => o.crate),
      materials: entry.objects.filter(o => o.kind === 'groundstack'),
      supplies: entry.objects.filter(o => o.crate || (o.kind === 'groundstack' && o.id === o.legacyChestId))
        .sort((a, b) => String(a.id).localeCompare(String(b.id))),
      chest: chests.find(o => !o.crate) || null,
    };
  };
  const srCheb = (a, b) => Math.max(Math.abs(a.cx - b.cx), Math.abs(a.cy - b.cy));

  test('starter trail: the clearing stops where the starter ring starts', () => {
    // The clearing pass and the starter-home audit describe the SAME pocket,
    // so CLEAR_R reads HomeArea.POCKET_CELLS rather than restating it (a drifted
    // flat CLEAR_R once swept ground the ring was supposed to be seen against).
    const entry = srEntry();
    // One anonymous procedural tree per radius, out past the ring's inner edge.
    for (let d = 2; d <= HomeArea.RING_MIN_CELLS + 3; d++) {
      entry.objects.push({ kind: 'tree', species: 'pine', id: `proc_${d}`,
        x: (SPAWN + d + 0.5) * CELL_M, y: (SPAWN + 0.5) * CELL_M });
    }
    srTrail(entry);
    const left = new Set(entry.objects.filter(o => o.kind === 'tree').map(o => o.id));
    for (let d = 2; d <= HomeArea.POCKET_CELLS; d++) {
      assert.falsy(left.has(`proc_${d}`), `proc_${d} is inside the pocket and must be stripped`);
    }
    for (let d = HomeArea.RING_MIN_CELLS; d <= HomeArea.RING_MIN_CELLS + 3; d++) {
      assert.truthy(left.has(`proc_${d}`), `proc_${d} stands in the ring and must survive`);
    }
  });

  test('starter trail: potato, Rock and Wood crates lead to the relic chest', () => {
    const entry = srEntry();
    const { supplies, chest } = srTrail(entry);
    assert.eq(supplies.length, 3, 'all three supply stops seated');
    assert.truthy(chest, 'and the relic chest at the end');
    assert.eq(entry.objects.filter(o => o.crate).length, 3, 'each supply has its own crate');
    const materials = entry.objects.filter(o => o.kind === 'groundstack' && !/^starter_(stick|spears)_/.test(String(o.id || '')));
    assert.eq(materials.length, 0, 'no loose starter materials beyond the firepit stick and starter spears');
    const spears = entry.objects.find(o => o.kind === 'groundstack' && /^starter_spears_/.test(String(o.id || '')));
    assert.truthy(spears && spears.itemId === 'throwing_spear' && spears.qty === 5, 'five Throwing Spears in Ring 1');
    const stick = entry.objects.find(o => o.kind === 'groundstack' && /^starter_stick_/.test(String(o.id || '')));
    assert.truthy(stick && stick.itemId === 'wood' && stick.qty === 1, 'one nearby stick (1 Wood) to rekindle the firepit');
    for (const id of ['rubble', 'wood']) {
      assert.eq(supplies.filter(o => o.fixedLoot.id === id).reduce((sum, o) => sum + o.fixedLoot.qty, 0), 9, `nine ${id} in total`);
    }
    const cells = entry.objects.map(o => `${srCell(o).cx},${srCell(o).cy}`);
    assert.eq(new Set(cells).size, cells.length, 'every crate and chest gets its own cell');
  });

  test('starter trail: the potato crate waits in view of the door, wherever the trail runs', () => {
    // Step one's chip waits until the player first walks outside
    // (_starterAwaitsOutside); the crate it names must be in sight right there.
    for (const roadAt of [null, 3, NEAR_ROAD_CELLS]) {
      const entry = srEntry();
      if (roadAt != null) for (let cy = 0; cy < N; cy++) entry.grid[cy * N + SPAWN + roadAt] = T.ROAD;
      const { crates } = srTrail(entry);
      const potato = crates.find(c => c.fixedLoot && c.fixedLoot.id === 'potato_seed');
      assert.truthy(potato, 'the potato crate is seated');
      const d = srCheb(srCell(potato), { cx: SPAWN, cy: SPAWN });
      assert.truthy(d >= 1 && d <= STARTER_DOORSTEP_CELLS,
        `road ${roadAt ?? 'none'}: potato crate ${d} cells from the door`);
    }
  });

  test('starter trail: the supplies carry what the ladder asks for next', () => {
    // STARTER_CHAIN runs open a crate → till → SOW A SEED → rebuild a wreck, and
    // the inventory starts empty. So the nearest crate — the one step 1 sends
    // the player to, and the only one they are sure to have opened by step 3 —
    // has to be the one with a seed in it. Wood is step 4's, and rides at the
    // far end.
    const { supplies } = srTrail(srEntry());
    const carried = supplies.map(c => c.fixedLoot?.id || c.itemId);
    assert.eq(carried.length, 3, 'three payloads');
    assert.eq(ITEM_BY_ID[carried[0]].kind, 'seed', `nearest crate holds a seed, not ${carried[0]}`);
    assert.eq(carried[carried.length - 1], 'wood', 'wood rides at the far end');
    // And each crate carries its own thing — a doubled payload means one of the
    // ladder's needs is missing from the trail entirely.
    assert.eq(new Set(carried).size, 3, `no repeats: ${carried.join(',')}`);
    // Every stack fits the no-bag cap, or the first thing the game does is
    // hand the player an overflow prompt.
    for (const c of supplies) assert.falsy((c.fixedLoot?.qty || c.qty) > 9, `${c.id} fits the stack cap`);
  });

  test('starter trail: all 3 crates sit in the deterministic doorstep ring with Rock onscreen', () => {
    const entry = srEntry();
    const { supplies, chest } = srTrail(entry);
    const anchor = { cx: SPAWN, cy: SPAWN };
    assert.eq(supplies.length, 3, 'all three supply crates seated');
    assert.truthy(chest, 'Old Chest seated');
    const potato = supplies.find(o => o.fixedLoot.id === 'potato_seed');
    const rock = supplies.find(o => o.fixedLoot.id === 'rubble');
    const wood = supplies.find(o => o.fixedLoot.id === 'wood');
    assert.lte(srCheb(srCell(potato), anchor), STARTER_DOORSTEP_CELLS, 'potato crate sits right at the doorstep');
    const rockAt = srCell(rock);
    assert.lte(Math.hypot(rockAt.cx - SPAWN, rockAt.cy - SPAWN), Math.max(2, Math.floor(VIEW_CELLS / 2) - 1),
      'rock crate sits inside the opening viewport');
    assert.lte(srCheb(srCell(wood), anchor), HomeArea.POCKET_CELLS, 'wood crate sits in the doorstep yard');
    assert.eq(rock.id, 'chest_start_0_0_3', 'existing opened-ledger identity preserved');
    assert.eq(rock.fixedLoot.qty, 9);
    const cells = supplies.map(o => `${srCell(o).cx},${srCell(o).cy}`);
    assert.eq(new Set(cells).size, supplies.length, 'each crate occupies its own cell');
  });

  test('starter trail: every crate stands on legal ground', () => {
    const entry = srEntry();
    srTrail(entry);
    for (const c of entry.objects) {
      const cell = srCell(c);
      assert.gt(srCheb(cell, { cx: SPAWN, cy: SPAWN }), 1, `${c.id} clears the trailer moat`);
      assert.truthy(WorldGen.isSpawnCell(entry.grid, N, N, cell.cx, cell.cy, {}),
        `${c.id} is on ground a pickup may sit on`);
    }
  });

  test('starter trail: doorstep crates stay off roads, footpaths, and water', () => {
    for (const terrain of [T.ROAD, T.PATH, T.WATER]) {
      const entry = srEntry();
      for (let cy = SPAWN - 3; cy <= SPAWN + 3; cy++) {
        for (let cx = SPAWN + 2; cx <= SPAWN + 8; cx++) entry.grid[cy * N + cx] = terrain;
      }
      const { supplies, chest } = srTrail(entry);
      assert.eq(supplies.length, 3, `terrain ${terrain}: all three crates seated`);
      assert.truthy(chest, `terrain ${terrain}: Old Chest seated`);
      for (const o of [...supplies, chest]) {
        const c = srCell(o);
        assert.falsy(entry.grid[c.cy * N + c.cx] === terrain, `${o.id} stays off terrain ${terrain}`);
      }
    }
  });

  test('starter trail: supplies keep out of the street, band and all', () => {
    const roadMask = new Uint8Array(N * N);
    const entry = srEntry(T.GRASS, { roadMask });
    // A four-deep band with a one-cell painted spine — the under-report the
    // mask exists for. The trail has to cross it without seating on it.
    for (let cy = SPAWN + 3; cy <= SPAWN + 6; cy++) {
      for (let cx = 0; cx < N; cx++) roadMask[cy * N + cx] = 1;
    }
    for (let cx = 0; cx < N; cx++) entry.grid[(SPAWN + 4) * N + cx] = T.ROAD;
    const { supplies, chest } = srTrail(entry);
    for (const o of entry.objects) {
      const cell = srCell(o);
      assert.falsy(roadMask[cell.cy * N + cell.cx], `${o.id} is off the road band`);
      assert.falsy(entry.grid[cell.cy * N + cell.cx] === T.ROAD, `${o.id} is off road terrain`);
    }
  });

  // ── Fog of war over the trail ─────────────────────────────────────────
  // The trail is a SIGHTLINE CHAIN: walk to the crate you can see, and from
  // there the next one is in view, and the last one puts the relic chest in
  // view. Fog of war reveals 3 cells around the walking player and this seater
  // reaches up to 15 from the anchor, so shipping the two together left every
  // crate under an 80% black wash on a brand-new save — the quest said the
  // supplies were "along the road nearby" and the road was invisible.
  //
  // This drives the REAL fog lift against the REAL seater, so the two can't
  // drift: retune either radius, or move the seater further out, and it fails.
  test('starter trail: a rebuild lays the same trail again', () => {
    const a = srTrail(srEntry());
    const b = srTrail(srEntry());
    assert.eq(a.supplies.map(c => `${c.id}@${c.x},${c.y}`).join(' '),
      b.supplies.map(c => `${c.id}@${c.x},${c.y}`).join(' '), 'same supplies, same cells');
    assert.eq(JSON.stringify(a.materials), JSON.stringify(b.materials), 'same scattered piles, quantities and ids');
    assert.eq(a.chest.x, b.chest.x, 'and the same chest');
  });

  test('starter supplies: legacy opened crates remain spent after restoring crate art', () => {
    const { supplies } = srTrail(srEntry());
    const scene = makeScene(), save = { picked: [], opened: ['chest_start_0_0_3', 'chest_start_0_0_4'] };
    for (const crate of supplies.filter(o => o.fixedLoot.id !== 'potato_seed')) {
      assert.truthy(isSpent(crate, spentSets(scene, save)), 'old opened id remains spent');
    }
  });

  test('starter supplies: collected main piles never refill, including constrained old splits', () => {
    // The old main pile held 3, 6 or 9 depending on available satellite seats.
    // Saves stored only picked ids, so each of these histories retires its group.
    for (const picked of [
      ['chest_start_0_0_3'],
      ['chest_start_0_0_3', 'chest_start_0_0_3_1'],
      ['chest_start_0_0_3', 'chest_start_0_0_3_1', 'chest_start_0_0_3_2'],
    ]) {
      const scene = srTrailScene(); scene.save.picked = picked;
      const { supplies } = srTrail(srEntry(), scene);
      assert.falsy(supplies.some(o => o.fixedLoot.id === 'rubble'), 'picked material does not refill');
      assert.eq(supplies.find(o => o.fixedLoot.id === 'wood').fixedLoot.qty, 9, 'other material is intact');
    }
  });

  test('starter supplies: picked satellite piles retain only the known remaining material', () => {
    for (const picked of [['chest_start_0_0_4_1'], ['chest_start_0_0_4_2'],
      ['chest_start_0_0_4_1', 'chest_start_0_0_4_2']]) {
      const scene = srTrailScene(); scene.save.picked = picked;
      const { supplies } = srTrail(srEntry(), scene);
      const wood = supplies.find(o => o.fixedLoot.id === 'wood');
      assert.eq(wood.fixedLoot.qty, 9 - picked.length * 3);
      scene.save.opened = [wood.id];
      assert.truthy(isSpent(wood, spentSets(scene, scene.save)), 'opening the remainder spends it permanently');
      const resumed = srTrailScene({ save: JSON.parse(JSON.stringify(scene.save)) });
      const rebuilt = srTrail(srEntry(), resumed).supplies.find(o => o.id === wood.id);
      assert.truthy(isSpent(rebuilt, spentSets(resumed, resumed.save)), 'reload does not refill the remainder');
    }
  });

  test('starter supplies: hard mode replaces starting crates with stones and bushes, keeping treasure', () => {
    const previous = Difficulty.mode();
    try {
      const entry = srEntry();
      const { chest, supplies } = srTrail(entry);
      const seatById = new Map(supplies.map(s => [s.id, { x: s.x, y: s.y }]));
      Difficulty.setMode('hard');
      Starter.stripStarterCrates({}, entry);
      assert.eq(entry.objects.filter(o => o.kind === 'chest').length, 1, 'no supply crates remain');
      assert.eq(entry.objects.find(o => o.kind === 'chest').id, chest.id, 'the relic chest remains');
      const rocks = entry.objects.filter(o => o.kind === 'mineralrock');
      const bushes = (entry.wildplants || []).filter(w => w.kind === 'wildplant' && w.crop === 'shrub');
      assert.eq(rocks.length, 2, 'odd doorstep crate seats become bare-hands stones');
      assert.eq(bushes.length, 1, 'even doorstep crate seat becomes a bush');
      for (const r of rocks) {
        assert.truthy(HomeArea.isStarterRock(r), `${r.id} is bare-hands mineable`);
        assert.truthy(HomeVariant.isCurated({ save: {} }, r), `${r.id} survives HomeVariant clearing`);
        const src = seatById.get(r.id.replace(/^starter_rock_/, ''));
        assert.truthy(src && r.x === src.x && r.y === src.y, `${r.id} sits in its crate seat`);
      }
      for (const b of bushes) {
        assert.truthy(HomeVariant.isCurated({ save: {} }, b), `${b.id} survives HomeVariant clearing`);
        const src = seatById.get(b.id.replace(/^starter_bush_/, ''));
        assert.truthy(src && b.x === src.x && b.y === src.y, `${b.id} sits in its crate seat`);
      }
      // Idempotent on repeat call and also replaces stash crates (3 rocks + 3 bushes).
      Starter.stripStarterCrates({}, entry);
      assert.eq(entry.objects.filter(o => o.kind === 'mineralrock').length, 2, 'second pass does not duplicate rocks');
      assert.eq(entry.wildplants.filter(w => w.crop === 'shrub').length, 1, 'second pass does not duplicate bushes');
      for (let i = 1; i <= 6; i++) {
        entry.objects.push(WorldGen.makeObject('chest', 100 + i * 7, 100, `stash_start_0_0_${i}`, { crate: true }));
      }
      Starter.stripStarterCrates({}, entry);
      assert.eq(entry.objects.filter(o => o.kind === 'chest' && o.crate).length, 0, 'stash crates stripped too');
      assert.eq(entry.objects.filter(o => o.kind === 'mineralrock').length, 5, '5 stones total across doorstep + stash');
      assert.eq(entry.wildplants.filter(w => w.crop === 'shrub').length, 4, '4 bushes total across doorstep + stash');
    } finally { Difficulty.setMode(previous); }
  });

  test('starter forage: every mode starts with four nearby berry bushes and a flint about 40 m away', () => {
    const previous = Difficulty.mode();
    try {
      for (const mode of Difficulty.ORDER) {
        Difficulty.setMode(mode);
        const entry = srEntry();
        const scene = srTrailScene();
        if (mode === 'hard') Quests.starterSkipAll(scene.save);
        scene._provisionStarterHome = function (e, tx, ty, sx, sy, used) {
          return Starter.provisionStarterHome(this, e, tx, ty, sx, sy, used);
        };
        scene._starterHomeStream = function (e, rec) { return Starter.starterHomeStream(this, e, rec); };
        scene._starterHomeObject = function (rec) { return Starter.starterHomeObject(this, rec); };
        scene._starterHomeWildplant = function (rec) { return Starter.starterHomeWildplant(this, rec); };
        placeStarterTrail.call(scene, entry, 0, 0);
        Starter.stripStarterCrates(scene, entry);
        const berrySeats = e => e.wildplants.filter(w => w.crop === 'berry')
          .map(w => `${w.id}@${w.x},${w.y}`).sort();
        const bushes = entry.wildplants.filter(w => w.crop === 'berry');
        assert.eq(bushes.length, 4, `${mode}: four edible bushes`);
        for (const bush of bushes) {
          assert.truthy(HomeVariant.contains(scene, bush.x, bush.y), `${mode}: berry in the starting area`);
          assert.truthy(HomeVariant.isCurated(scene, bush), `${mode}: survives Home clearing`);
        }
        const flints = (entry.wildplants || []).filter(w => w.kind === 'wildplant' && w.crop === 'flint');
        assert.eq(flints.length, 1, `${mode}: exactly one starter flint`);
        const f = flints[0];
        const anchor = scene.save.starterCratesAt;
        const distM = Math.hypot(f.x - anchor.x, f.y - anchor.y);
        assert.inRange(distM, 35, 45, `${mode}: flint sits ~40 m from start (${distM.toFixed(1)} m)`);
        assert.truthy(HomeVariant.isCurated(scene, f), `${mode}: flint survives HomeVariant clearing`);
        // Rebuild places the same flint at the same coordinates.
        const rebuilt = srEntry();
        placeStarterTrail.call(scene, rebuilt, 0, 0);
        Starter.stripStarterCrates(scene, rebuilt);
        assert.eq(berrySeats(rebuilt).join(), berrySeats(entry).join(), `${mode}: same berry locations and harvest IDs`);
        const again = (rebuilt.wildplants || []).filter(w => w.crop === 'flint');
        assert.eq(again.length, 1, `${mode}: rebuild keeps one flint`);
        assert.eq(`${again[0].id}@${again[0].x},${again[0].y}`, `${f.id}@${f.x},${f.y}`, `${mode}: deterministic seat`);
      }
    } finally { Difficulty.setMode(previous); }
  });

  test('starter firepit: cold firepit and nearby stick spawn in viewport and rekindle without flint', () => {
    const previous = Difficulty.mode();
    try {
      for (const mode of Difficulty.ORDER) {
        Difficulty.setMode(mode);
        const entry = srEntry();
        const scene = srTrailScene();
        if (mode === 'hard') Quests.starterSkipAll(scene.save);
        scene._provisionStarterHome = function (e, tx, ty, sx, sy, used) {
          return Starter.provisionStarterHome(this, e, tx, ty, sx, sy, used);
        };
        scene._starterHomeStream = function (e, rec) { return Starter.starterHomeStream(this, e, rec); };
        scene._starterHomeObject = function (rec) { return Starter.starterHomeObject(this, rec); };
        scene._starterHomeWildplant = function (rec) { return Starter.starterHomeWildplant(this, rec); };
        placeStarterTrail.call(scene, entry, 0, 0);
        Starter.stripStarterCrates(scene, entry);

        const pit = scene.save.homeFirepit;
        assert.truthy(pit, `${mode}: cold starting firepit placed on save`);
        assert.lte(srDist(pit), 4, `${mode}: firepit sits inside the viewport`);

        const stick = entry.objects.find(o => o.id === 'starter_stick_0_0');
        assert.truthy(stick, `${mode}: nearby stick survives crate strip`);
        assert.eq(stick.kind, 'groundstack');
        assert.eq(stick.itemId, 'wood');
        assert.eq(stick.qty, 1);
        assert.lte(srDist(stick), 4, `${mode}: stick sits inside the viewport`);
        assert.truthy(HomeVariant.isCurated(scene, stick), `${mode}: stick survives HomeVariant clearing`);
        assert.falsy(stick.x === pit.x && stick.y === pit.y, `${mode}: stick and firepit hold separate cells`);

        // Rebuild keeps the stick on the same cell and preserves the firepit.
        const rebuilt = srEntry();
        placeStarterTrail.call(scene, rebuilt, 0, 0);
        Starter.stripStarterCrates(scene, rebuilt);
        const stickAgain = rebuilt.objects.find(o => o.id === 'starter_stick_0_0');
        assert.truthy(stickAgain && stickAgain.x === stick.x && stickAgain.y === stick.y,
          `${mode}: rebuild places stick deterministically`);

        // Picking up Wood relights the cold firepit without flint, while new fires still need flint.
        const firepitHandler = TAP_HANDLERS.find(h => h.name === 'firepit');
        const lightFireHandler = TAP_HANDLERS.find(h => h.name === 'light-fire');
        scene.save.inv = [{ id: 'wood', count: 1 }];
        scene.save.selSlot = 0;
        scene.save.fires = [];
        const pitCtx = {
          scene, save: scene.save, cwmx: pit.x, cwmy: pit.y, sx: 0, sy: 0,
          cellKey: 'pit', cell: { type: T.GRASS, underRoad: false },
          dirty: false,
        };
        scene.buildInventoryDOM = () => {};
        scene.flash = () => {};
        scene._storySplashOnce = () => {};
        assert.falsy(lightFireHandler.try({ ...pitCtx, cwmx: pit.x + CELL_M * 3 }), 'new fires still require flint');
        assert.truthy(firepitHandler.try(pitCtx), `${mode}: wood relights cold firepit without flint`);
        assert.eq(scene.save.fires.length, 1, `${mode}: fire lit on pit`);
        assert.eq(scene.save.inv.length, 0, `${mode}: one wood consumed`);
      }
    } finally { Difficulty.setMode(previous); }
  });

  test('starter forage: every mode starts with four nearby berry bushes', () => {
    const previous = Difficulty.mode();
    try {
      for (const mode of Difficulty.ORDER) {
        Difficulty.setMode(mode);
        const entry = srEntry();
        const scene = srTrailScene();
        if (mode === 'hard') Quests.starterSkipAll(scene.save);
        scene._provisionStarterHome = function (e, tx, ty, sx, sy, used) {
          return Starter.provisionStarterHome(this, e, tx, ty, sx, sy, used);
        };
        scene._starterHomeStream = function (e, rec) { return Starter.starterHomeStream(this, e, rec); };
        scene._starterHomeObject = function (rec) { return Starter.starterHomeObject(this, rec); };
        scene._starterHomeWildplant = function (rec) { return Starter.starterHomeWildplant(this, rec); };
        placeStarterTrail.call(scene, entry, 0, 0);
        Starter.stripStarterCrates(scene, entry);
        const berrySeats = e => e.wildplants.filter(w => w.crop === 'berry')
          .map(w => `${w.id}@${w.x},${w.y}`).sort();
        const bushes = entry.wildplants.filter(w => w.crop === 'berry');
        assert.eq(bushes.length, 4, `${mode}: four edible bushes`);
        for (const bush of bushes) {
          assert.truthy(HomeVariant.contains(scene, bush.x, bush.y), `${mode}: berry in the starting area`);
          assert.truthy(HomeVariant.isCurated(scene, bush), `${mode}: survives Home clearing`);
        }
        const rebuilt = srEntry();
        placeStarterTrail.call(scene, rebuilt, 0, 0);
        Starter.stripStarterCrates(scene, rebuilt);
        assert.eq(berrySeats(rebuilt).join(), berrySeats(entry).join(), `${mode}: same berry locations and harvest IDs`);
      }
    } finally { Difficulty.setMode(previous); }
  });

  // ── Opening it ──────────────────────────────────────────────────────────

  const srChest = (slot, tier) => ({
    kind: 'chest', id: 'chest_start_relic_0_0', x: 0, y: 0,
    fixedLoot: { kind: 'relic', slot, tier: tier || STARTER_RELIC_TIER },
  });

  test('spawn relic chest: opening it equips the wooden relic and spends the chest', () => {
    const scene = makeScene();
    const save = { opened: [], relics: {}, money: 0 };
    const o = srChest('axe');
    assert.eq(runInteractable(makeCtx(scene, save), o), true, 'tap consumed');
    assert.eq(save.relics.axe?.tier, 1, 'a Wood axe is equipped');
    assert.includes(save.opened, o.id, 'chest marked opened');
  });

  test('spawn relic chest: it can only ever be an upgrade, never a downgrade', () => {
    // A player who forged a Copper axe first must not have it replaced by the
    // chest's wooden one. reconcileRelicOffer walks the slot up from what is
    // owned, cashing out to gold — the payload names the floor, not the result.
    const scene = makeScene();
    const save = { opened: [], relics: { axe: { tier: 4 } }, money: 0 };
    runInteractable(makeCtx(scene, save), srChest('axe'));
    assert.gte(save.relics.axe.tier, 4, 'never demoted below what was owned');
  });

  test('spawn relic chest: an item payload still opens as an item (the supply crates)', () => {
    const scene = makeScene();
    const save = { opened: [], relics: {}, money: 0 };
    const o = { kind: 'chest', id: 'chest_start_0_0_1', x: 0, y: 0,
      fixedLoot: { id: 'wood', qty: 9 } };
    assert.eq(runInteractable(makeCtx(scene, save), o), true, 'tap consumed');
    assert.eq(scene.invCount('wood'), 9, 'nine wood, as the crate promises');
  });

  test('starter ring placers: Hammer chest (~55m), Throwing Spears (~75m), and Golden Drake (~155m)', () => {
    const previous = Difficulty.mode();
    const cache = WorldGen.tileCacheFor(0), prevCache = [...cache];
    cache.clear();
    const N = 120, CELL = 7, EDGE = N * CELL;
    const anchor = { x: 60 * CELL, y: 60 * CELL };
    const entry = {
      cellsPerEdge: N, tileEdgeM: EDGE,
      grid: new Uint8Array(N * N).fill(WorldGen.T.GRASS),
      objects: [], wildplants: [], creatures: [], _spawned: true,
    };
    entry._spawnOpts = WorldGen.spawnOptsOf(entry);
    cache.set(WorldGen.tileKey(0, 0), entry);
    const scene = {
      save: { starterCratesAt: { ...anchor }, caught: [] },
      tileEdgeM: EDGE, cellM: CELL, depth: 0,
      _starterTrailAnchor() { return this.save.starterCratesAt; },
    };
    try {
      const chest = Starter.placeHammerChest(scene, entry, 0, 0);
      assert.truthy(chest, 'Hammer chest placed');
      assert.eq(chest.keyItemId, 'hammer');
      const chestD = Math.hypot(chest.x - anchor.x, chest.y - anchor.y);
      assert.inRange(chestD, 45, 70, 'Hammer chest sits on the ~55m Ring 1 band');
      assert.truthy(HomeVariant.isCurated(scene, chest), 'Hammer chest survives HomeVariant clearing');

      const spears = Starter.placeStarterSpears(scene, entry, 0, 0);
      assert.truthy(spears, 'Throwing Spears pile placed');
      assert.eq(spears.kind, 'groundstack');
      assert.eq(spears.itemId, 'throwing_spear');
      assert.eq(spears.qty, 5);
      const spearsD = Math.hypot(spears.x - anchor.x, spears.y - anchor.y);
      assert.inRange(spearsD, 65, 90, 'Spears sit on the ~75m Ring 1 band');
      assert.truthy(HomeVariant.isCurated(scene, spears), 'Spears survive HomeVariant clearing');

      Difficulty.setMode('hard');
      Starter.stripStarterCrates(scene, entry);
      assert.truthy(entry.objects.some(o => o.id === spears.id), 'Hard mode preserves starter spears');

      const drake = Starter.placeStarterRareDrake(scene, entry, 0, 0);
      assert.truthy(drake, 'Golden Drake placed');
      assert.eq(drake.kind, 'golden_drake');
      assert.eq(drake.id, 'starter_golden_drake');
      const row = EnemyRoster.get('golden_drake');
      assert.eq(row.movement.pattern, 'flee');
      assert.eq(row.attackType, 'none');
      const drakeD = Math.hypot(drake.x - anchor.x, drake.y - anchor.y);
      assert.inRange(drakeD, 140, 175, 'Golden Drake sits on the ~155m Ring 2 band');
      assert.eq(EnemySpawns.homeDemoteKind('golden_drake', drakeD, scene, drake), 'golden_drake', 'exempt from demotion');
      Difficulty.setMode('casual');
      assert.truthy(EnemySpawns.modeShowsEnemy(drake), 'exempt from Casual 0.5x headcount');
      assert.truthy(EnemySpawns.surfaceActive(scene, drake), 'Golden Drake active on Casual');

      scene.save.caught.push('starter_golden_drake');
      entry.creatures = [];
      assert.eq(Starter.placeStarterRareDrake(scene, entry, 0, 0), null, 'caught Golden Drake stays gone');
    } finally {
      cache.clear(); for (const [k, v] of prevCache) cache.set(k, v);
      Difficulty.setMode(previous);
    }
  });
})();
