(function () {
  function entry() { return { status: 'ready', _spawned: true, cellsPerEdge: 8, tileEdgeM: 64,
    grid: new Uint8Array(64).fill(WorldGen.T.CAVE_FLOOR), spawnWhy: new Uint32Array(64),
    objects: [], wildplants: [], creatures: [], traps: [], laidTraps: [] }; }
  function deferred() { let resolve, reject; const promise = new Promise((ok, bad) => { resolve = ok; reject = bad; }); return { promise, resolve, reject }; }
  async function fixture(run, depth = 0) {
    const oldWorld = globalThis.WorldGen, oldOverlap = EnvironmentHazards.overlaps;
    const ready = entry(), cache = new Map(), calls = [], transitions = [];
    const world = { ...oldWorld, loadTile: { atDepth: async (...args) => { calls.push(args); return ready; } },
      tileCacheFor: () => cache, setDepth(d) { transitions.push(d); } };
    globalThis.WorldGen = world; EnvironmentHazards.overlaps = s => s.touching;
    const scene = { depth, tileEdgeM: 64, feetOffsetM: 0, startWorldM: { x: 0, y: 0 }, playerM: { x: 28, y: 28 },
      touching: true, save: { depth, energy: 50, dungeonProgression: {} }, flashed: [], persisted: 0,
      flashAtPlayer(s) { this.flashed.push(s); }, flash() {}, syncMoveTarget() {}, _clearMarkers() {},
      cameras: { main: { setBackgroundColor() {} } }, ensureTilesAround: async () => {},
      _storySplashOnce() {}, spawnCaveCreatures(e) { e._spawned = true; } };
    const start = SCENE_SRC.indexOf('\n  changeDepth('), end = SCENE_SRC.indexOf('\n  }', start) + 4;
    scene.changeDepth = new Function('DungeonProgression', 'Arena', 'WorldGen', 'persistSave',
      `return ({${SCENE_SRC.slice(start, end)}}).changeDepth;`)(DungeonProgression, Arena, world, () => { scene.persisted++; });
    const hole = { depth, phase: 'open', x: 28, y: 28, cellIX: 3, cellIY: 3, widthCells: 2, heightCells: 2 };
    try { await run({ scene, hole, ready, world, calls, transitions, cache }); }
    finally { globalThis.WorldGen = oldWorld; EnvironmentHazards.overlaps = oldOverlap; }
  }
  for (const depth of [0, 1, 5]) test(`hazard falls: actual transition ${depth}→${depth + 1} preserves energy and bypasses voluntary locks`, () => fixture(async f => {
    const { scene, hole, calls, transitions } = f;
    if (depth === 1 || depth === 5) assert.falsy(DungeonProgression.canUseDescent(scene.save, depth, depth + 1, 'stairs'));
    assert.eq(await HazardFalls.fall(scene, hole), true);
    assert.eq(scene.depth, depth + 1); assert.eq(scene.save.depth, depth + 1); assert.eq(scene.save.energy, 50);
    assert.eq(scene.playerM.x, 28); assert.eq(scene.playerM.y, 28);
    assert.eq(calls.length, 1); assert.eq(calls[0][0], depth + 1); assert.eq(transitions[0], depth + 1);
    assert.eq(scene.persisted, 1); assert.eq(scene._hazardFallPending, false);
  }, depth));
  test('Haunt: a surface ground maw uses the safe one-floor fall and stays open', () => fixture(async f => {
    f.scene.cellAt = () => ({ cellIX: 3, cellIY: 3, loaded: true });
    const hole = { id: 'haunt-maw', kind: 'ground_hole', depth: 0, x: 28, y: 28 };
    assert.truthy(await CaveHazards.fall(f.scene, hole));
    assert.eq(f.scene.depth, 1); assert.eq(f.scene.save.energy, 50);
    assert.eq(hole.kind, 'ground_hole', 'the permanent opening is not consumed');
    assert.eq(f.calls.length, 1);
  }));
  test('Haunt: surface maw flight and unavailable landing preserve the current floor', () => fixture(async f => {
    f.scene.cellAt = () => ({ cellIX: 3, cellIY: 3, loaded: true });
    const hole = { kind: 'ground_hole', depth: 0, x: 28, y: 28 };
    f.scene.save.flightPotionUntil = Date.now() + 60000;
    assert.falsy(await CaveHazards.fall(f.scene, hole));
    assert.eq(f.calls.length, 0);
    f.scene.save.flightPotionUntil = 0;
    f.ready.grid.fill(WorldGen.T.CAVE_WALL);
    assert.falsy(await CaveHazards.fall(f.scene, hole));
    assert.eq(f.scene.depth, 0); assert.eq(f.scene.save.energy, 50);
  }));
  test('hazard falls: a permanent one-cell quarry pit uses the same safe descent', () => fixture(async f => {
    Object.assign(f.hole, { type: 'cavein', widthCells: 1, heightCells: 1 });
    assert.eq(await HazardFalls.fall(f.scene, f.hole), true);
    assert.eq(f.scene.depth, 1); assert.eq(f.scene.persisted, 1);
    assert.eq(f.hole.phase, 'open', 'falling never closes the source pit');
  }));
  for (const collapsing of [false, true]) test(`hazard falls: ${collapsing ? 'fresh collapse' : 'open pit'} has its own landing story`, () => fixture(async f => {
    const gate = deferred(); let modal;
    f.world.loadTile.atDepth = () => gate.promise;
    f.scene.showMessageModal = m => { modal = m; };
    f.hole.type = 'cavein';
    const pending = HazardFalls.fall(f.scene, f.hole, { collapsing });
    assert.eq(modal, undefined, 'no fall story before a safe landing is ready');
    gate.resolve(f.ready); assert.truthy(await pending);
    assert.eq(modal.art, collapsing ? 'fall_cave_in' : 'fall_open_pit');
    const dims = webpDims(`assets/art/${modal.art}.webp`);
    assert.truthy(dims && Math.abs(dims.w / dims.h - 4 / 3) < .01, 'fall event has its own 4:3 painting');
    assert.truthy(new RegExp(`^  ${modal.art}: '#[0-9a-f]{6}',$`, 'm').test(ART_THUMBS_SRC), 'fall painting has an inline tone');
    assert.eq(modal.title, collapsing ? 'The ground gives way' : 'Into the pit');
    assert.truthy(modal.mustAcknowledge);
    assert.eq(f.scene.depth, 1); assert.eq(f.scene.save.energy, 50);
    assert.truthy(f.scene._hazardFallPending, 'story holds the shared fall lock');
    assert.falsy(await HazardFalls.fall(f.scene, { ...f.hole, depth: 1 }));
    modal.onDismiss(); modal.onDismiss();
    assert.falsy(f.scene._hazardFallPending);
    assert.eq(f.transitions.length, 1, 'acknowledgement never repeats the fall');
    f.scene._hazardFallPending = true;
    modal.onDismiss();
    assert.truthy(f.scene._hazardFallPending, 'a stale dismissal cannot unlock another fall');
  }));
  test('hazard falls: unavailable story UI releases the fall lock', () => fixture(async f => {
    f.scene.showMessageModal = () => { throw Error('modal unavailable'); };
    await HazardFalls.fall(f.scene, f.hole, { collapsing: true });
    assert.eq(f.scene.depth, 1, 'the safe landing was already committed');
    assert.falsy(f.scene._hazardFallPending, 'failed presentation never strands the pending lock');
  }));
  for (const depth of [2, 3, 4, 6]) test(`hazard falls: a sealed floor (${depth} -> ${depth + 1}) never gives way`, () => fixture(async f => {
    const { scene, hole, calls, transitions } = f;
    assert.falsy(DungeonProgression.canUseDescent(scene.save, depth, depth + 1, 'rope'), 'sanity: the seal reads the same table');
    assert.eq(await HazardFalls.fall(scene, hole), false);
    assert.eq(scene.depth, depth, 'no fall leaves the sealed floor');
    assert.eq(scene.save.energy, 50);
    assert.eq(calls.length, 0, 'the level below is never even loaded');
    assert.eq(transitions.length, 0);
  }, depth));
  test('hazard falls: pending sinkhole blocks chasm fall and tick without consuming its visit', () => fixture(async f => {
    const gate = deferred(); let loads = 0, messages = 0;
    f.world.loadTile.atDepth = () => { loads++; return gate.promise; };
    f.scene.showMessageModal = () => { messages++; };
    f.scene.playerToWorldCell = () => { throw Error('pending fall must stop tick before cell lookup'); };
    const pending = HazardFalls.fall(f.scene, f.hole);
    assert.eq(await CaveHazards.fall(f.scene, { ...f.hole, kind: 'ground_hole' }), false);
    CaveHazards.tick(f.scene, 49);
    assert.eq(f.scene._caveHoleCell, undefined); assert.eq(loads, 1); assert.eq(messages, 0);
    gate.reject(Error('offline')); assert.eq(await pending, false);
    assert.eq(f.scene._hazardFallPending, false);
    f.world.loadTile.atDepth = async () => f.ready;
    assert.eq(await CaveHazards.fall(f.scene, { ...f.hole, kind: 'ground_hole' }), true);
    assert.eq(messages, 1, 'chasm can retry once sinkhole request releases lock');
  }, 1));
  test('hazard falls: chasm loading and acknowledgement each exclude a second fall', () => fixture(async f => {
    const gate = deferred(); let loads = 0, modal, damage = 0;
    f.world.loadTile.atDepth = () => { loads++; return gate.promise; };
    f.scene.showMessageModal = m => { modal = m; };
    f.scene.save.energy = 1;
    f.scene._losePlayerEnergy = () => { damage++; f.scene.save.energy = 0; return 1; };
    f.scene._popEnergy = () => {};
    const pending = CaveHazards.fall(f.scene, { ...f.hole, kind: 'ground_hole' });
    assert.eq(await HazardFalls.fall(f.scene, f.hole), false);
    assert.eq(loads, 1); assert.eq(f.scene.depth, 1);
    gate.resolve(f.ready); assert.eq(await pending, true); assert.truthy(modal);
    assert.eq(modal.art, 'fall_open_pit', 'an existing chasm never uses the cave entrance painting');
    assert.eq(await HazardFalls.fall(f.scene, f.hole), false);
    assert.eq(loads, 1); assert.eq(damage, 0); assert.eq(f.scene._caveFallPending, true);
    modal.onDismiss(); modal.onDismiss();
    assert.eq(damage, 1); assert.eq(f.scene.depth, 2, 'merged fall option permits depleted L1 to L2 transition');
    assert.eq(f.scene.save.energy, 0); assert.eq(f.transitions.length, 1);
    assert.eq(f.scene._caveFallPending, false);
  }, 1));
  test('hazard falls: failed chasm request releases the sinkhole path', () => fixture(async f => {
    const gate = deferred(); f.world.loadTile.atDepth = () => gate.promise;
    const pending = CaveHazards.fall(f.scene, { ...f.hole, kind: 'ground_hole' });
    assert.eq(await HazardFalls.fall(f.scene, f.hole), false);
    gate.reject(Error('offline')); assert.eq(await pending, false);
    assert.eq(f.scene._caveFallPending, false); assert.eq(f.scene.depth, 1);
    f.world.loadTile.atDepth = async () => f.ready;
    assert.eq(await HazardFalls.fall(f.scene, f.hole), true);
    assert.eq(f.scene.depth, 2); assert.eq(f.scene.save.energy, 50, 'retry remains damage free');
  }, 1));
  test('hazard falls: loading entries await their promise and block duplicate descents', () => fixture(async f => {
    const gate = deferred(); f.world.loadTile.atDepth = async () => ({ status: 'loading', promise: gate.promise });
    const pending = HazardFalls.fall(f.scene, f.hole);
    assert.eq(f.scene._hazardFallPending, true); assert.eq(await HazardFalls.fall(f.scene, f.hole), false);
    await Promise.resolve(); assert.eq(f.scene.depth, 0); assert.eq(f.scene.persisted, 0);
    f.cache.set(f.world.tileKey(0, 0), f.ready); gate.resolve();
    assert.eq(await pending, true); assert.eq(f.transitions.length, 1); assert.eq(f.scene._hazardFallPending, false);
  }));
  for (const change of ['walked away', 'pit closed', 'changed floor', 'downed']) test(`hazard falls: ${change} during loading cancels stale fall`, () => fixture(async f => {
    const gate = deferred(); f.world.loadTile.atDepth = () => gate.promise;
    const pending = HazardFalls.fall(f.scene, f.hole);
    if (change === 'walked away') f.scene.touching = false;
    if (change === 'pit closed') f.hole.phase = 'closed';
    if (change === 'changed floor') f.scene.depth = f.scene.save.depth = 2;
    if (change === 'downed') f.scene.save.energy = 0;
    const before = JSON.stringify(f.scene.save); gate.resolve(f.ready);
    assert.eq(await pending, false); assert.eq(JSON.stringify(f.scene.save), before);
    assert.eq(f.transitions.length, 0); assert.eq(f.scene.persisted, 0); assert.eq(f.scene._hazardFallPending, false);
  }));
  for (const failure of ['request', 'entry promise']) test(`hazard falls: ${failure} failure leaves current floor intact and releases retry lock`, () => fixture(async f => {
    const before = JSON.stringify(f.scene.save);
    if (failure === 'request') f.world.loadTile.atDepth = async () => { throw Error('offline'); };
    else f.world.loadTile.atDepth = async () => ({ status: 'loading', promise: Promise.reject(Error('tile failed')) });
    assert.eq(await HazardFalls.fall(f.scene, f.hole), false);
    assert.eq(f.scene.depth, 0); assert.eq(JSON.stringify(f.scene.save), before);
    assert.eq(f.transitions.length, 0); assert.eq(f.scene.persisted, 0); assert.eq(f.scene._hazardFallPending, false);
    f.world.loadTile.atDepth = async () => f.ready;
    assert.eq(await HazardFalls.fall(f.scene, f.hole), true, 'successful retry after failure');
  }));
  test('hazard falls: no safe floor never falls back to blocked hole coordinates', () => fixture(async f => {
    f.ready.grid.fill(WorldGen.T.CAVE_LAVA);
    assert.eq(await HazardFalls.fall(f.scene, f.hole), false);
    assert.eq(f.scene.depth, 0); assert.eq(f.scene.save.depth, 0); assert.eq(f.scene.save.energy, 50);
    assert.eq(f.transitions.length, 0); assert.eq(f.scene.persisted, 0); assert.eq(f.scene._hazardFallPending, false);
  }));
  test('hazard falls: cold destination spawns traps before choosing its safe landing', () => fixture(async f => {
    f.ready._spawned = false; let spawns = 0;
    f.scene.spawnCaveCreatures = (e, tx, ty, depth) => {
      assert.eq(depth, 1); assert.eq(f.scene.depth, 0, 'destination prep never swaps active floor');
      spawns++; e.traps.push({ x: 28, y: 28 }); e._spawned = true;
    };
    assert.eq(await HazardFalls.fall(f.scene, f.hole), true); assert.eq(spawns, 1);
    assert.truthy(f.scene.playerM.x !== 28 || f.scene.playerM.y !== 28, 'fresh trap cell excluded');
    assert.eq(f.scene.save.energy, 50);
  }));
  for (const depth of [99, 100]) test(`hazard falls: reserved arena boundary refuses depth ${depth}`, () => fixture(async f => {
    assert.eq(await HazardFalls.fall(f.scene, f.hole), false);
    assert.eq(f.calls.length, 0); assert.eq(f.scene.depth, depth); assert.eq(f.scene.persisted, 0);
    assert.falsy(DungeonProgression.canUseDescent(f.scene.save, depth, depth + 1, 'sinkhole'));
  }, depth));
  test('hazard falls: refused central transition reports failure without a success message', () => fixture(async f => {
    f.scene.changeDepth = () => false;
    assert.eq(await HazardFalls.fall(f.scene, f.hole), false);
    assert.eq(f.scene.depth, 0); assert.eq(f.scene.flashed.length, 0); assert.eq(f.scene._hazardFallPending, false);
  }));
  test('hazard falls: landing rejects lava, walls, spawn exclusions and every occupied category', () => {
    const e = entry(), point = { x: 28, y: 28 }, center = 3 * 8 + 3;
    for (const kind of ['objects', 'wildplants', 'creatures', 'traps', 'laidTraps']) {
      e[kind].push({ x: 28, y: 28 }); const found = HazardFalls.landing(e, point, 64);
      assert.truthy(found); assert.truthy(found.x !== 28 || found.y !== 28, kind); e[kind] = [];
    }
    for (const terrain of [WorldGen.T.CAVE_LAVA, WorldGen.T.CAVE_WALL]) {
      e.grid[center] = terrain; const found = HazardFalls.landing(e, point, 64);
      assert.truthy(found.x !== 28 || found.y !== 28, 'non-floor rejected');
    }
    e.grid.fill(WorldGen.T.CAVE_FLOOR); e.spawnWhy.fill(1);
    assert.eq(HazardFalls.landing(e, point, 64), null);
    e.spawnWhy[center] = 0; assert.eq(JSON.stringify(HazardFalls.landing(e, point, 64)), JSON.stringify(point));
  });
  test('hazard falls: landing uses destination row grid and world tile offset, never nominal cell size', () => {
    const e = entry(); e.cellsPerEdge = 4; e.grid = new Uint8Array(16).fill(WorldGen.T.CAVE_WALL); e.spawnWhy = new Uint32Array(16);
    e.grid[1 * 4 + 2] = WorldGen.T.CAVE_FLOOR;
    const found = HazardFalls.landing(e, { x: 100, y: 86 }, 999);
    assert.eq(found.x, 104); assert.eq(found.y, 88);
  });
  test('flight: sinkholes are ignored and taking flight during tile loading cancels a fall', () => fixture(async f => {
    f.scene.save.flightPotionUntil = Date.now() + 60000;
    assert.falsy(await HazardFalls.fall(f.scene, f.hole)); assert.eq(f.calls.length, 0);
    f.scene.save.flightPotionUntil = 0;
    const gate = deferred(); f.world.loadTile.atDepth = () => gate.promise;
    const pending = HazardFalls.fall(f.scene, f.hole);
    f.scene.save.flightPotionUntil = Date.now() + 60000;
    gate.resolve(f.ready);
    assert.falsy(await pending); assert.eq(f.scene.depth, 0); assert.falsy(f.scene._hazardFallPending);
  }));

})();
