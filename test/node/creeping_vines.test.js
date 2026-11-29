(function () {
  const W = WorldGen, N = 16, cellM = 7, edge = N * cellM;
  function fixture(run) {
    const prior = new Map(W.tileCache); W.tileCache.clear();
    const e = { status: 'ready', depth: 0, cellsPerEdge: N, tileEdgeM: edge,
      grid: new Uint8Array(N * N).fill(W.T.PARK), objects: [], wildplants: [],
      roadMask: new Uint8Array(N * N), spawnWhy: new Uint32Array(N * N) };
    W.tileCache.set(W.tileKey(0, 0), e);
    const s = { depth: 0, cellsPerTile: N, cellM, tileEdgeM: edge, mPerPx: edge / W.TILE_PX,
      originPx: { x: 0, y: 0 }, startWorldM: { x: 0, y: 0 }, playerM: { x: 59.5, y: 59.5 },
      viewSize: 240, save: {} };
    try { run(s, e); } finally { W.tileCache.clear(); for (const [k, v] of prior) W.tileCache.set(k, v); }
  }
  test('surface creeping vines stay static and do not grow or dirty saves on tick', () => fixture((s, e) => {
    e.wildplants.push(W.makeWildplant('creeping_vine', 59.5, 59.5, 'vine-seed',
      { _creepingVine: true, _vineColony: 'vine-seed', _plantArt: 'creeping_vine' }));
    for (let i = 0; i < 200; i++) CreepingVines.tick(s, 0.1);
    assert.eq(e.wildplants.length, 1);
    assert.eq(s.save.creepingVines, undefined);
    assert.eq(walkHazardDamageRate(e.wildplants[0]), 1);
    assert.eq(wildplantRule('creeping_vine').workRelic, 'axe');
    assert.eq(wildplantRule('creeping_vine').output, 'wood');
    assert.falsy(wildplantRule('creeping_vine').nest);
  }));
  test('Toxic Seed is a T2 seed with seed-bag art, poison badge and ordinary seed acquisition', () => {
    assert.eq(ITEM_BY_ID.toxic_seed.kind, 'seed');
    assert.eq(itemTierOf('toxic_seed'), 2);
    assert.eq(itemValue('toxic_seed'), 5);
    assert.eq(inventoryIconSource('toxic_seed').sheet, 'crops');
    assert.eq(iconBadgeItem('toxic_seed'), 'poisonberry');
    assert.truthy(BUY_LIST.includes('toxic_seed'));
    assert.truthy(ChestThemes.eligible('parkSeeds', 2).includes('toxic_seed'));
    assert.falsy(ChestThemes.eligible('parkSeeds', 1).includes('toxic_seed'));
  });
  test('Toxic Seed planting consumes one seed, saves one static vine, and rehydrates on tile reload', () => fixture((s, e) => {
    SaveState.defaults(s.save); s.save.planted = [];
    s.save.inv = [{ id: 'toxic_seed', count: 2 }]; s.save.selSlot = 0;
    s.tilledSet = new Set(['8_8']);
    s.spendEnergy = () => { s.spent = (s.spent || 0) + 1; return true; };
    s.buildInventoryDOM = () => {}; s.flash = () => {};
    const ctx = { scene: s, save: s.save, sx: 0, sy: 0, cellKey: '8_8', cwmx: 59.5, cwmy: 59.5,
      at: { furnitureIdx: -1, plantedIdx: -1 } };
    assert.truthy(TAP_HANDLERS.find(h => h.name === 'plant').try(ctx));
    assert.eq(Inventory.count(s.save, 'toxic_seed'), 1); assert.eq(s.spent, 1);
    assert.eq(e.wildplants.length, 1); assert.eq(s.save.creepingVines.length, 1);
    assert.eq(s.save.planted.length, 0);
    assert.falsy(s.tilledSet.has('8_8')); assert.truthy(ctx.dirty);
    const seed = e.wildplants[0];
    assert.eq(seed._ix, 8); assert.eq(seed._iy, 8);
    assert.eq(walkHazardDamageRate(seed), 1);
    s.save = JSON.parse(JSON.stringify(s.save));
    e.wildplants = []; delete e._vineSave;
    CreepingVines.tick(s, 0.1);
    assert.eq(e.wildplants.length, 1, 'planted vine rehydrates after tile/save reload');
  }));
  test('Toxic Seed can replace a harvested vine without reusing its spent identity', () => fixture((s, e) => {
    SaveState.defaults(s.save); s.save.planted = [];
    s.save.inv = [{ id: 'toxic_seed', count: 2 }]; s.save.selSlot = 0; s.tilledSet = new Set(['8_8']);
    s.spendEnergy = () => true; s.buildInventoryDOM = () => {}; s.flash = () => {};
    const ctx = { scene: s, save: s.save, sx: 0, sy: 0, cellKey: '8_8', cwmx: 59.5, cwmy: 59.5,
      at: { furnitureIdx: -1, plantedIdx: -1 } };
    const plant = TAP_HANDLERS.find(h => h.name === 'plant');
    plant.try(ctx); const first = s.save.creepingVines[0];
    s.save.picked.push(first.id);
    assert.falsy(CreepingVines.seat(s, 59.5, 59.5), 'seat still respects the cut barrier');
    s.tilledSet.add('8_8'); plant.try(ctx);
    const second = s.save.creepingVines[1]; assert.truthy(second);
    assert.falsy(first.id === second.id); assert.falsy(s.save.picked.includes(second.id));
    assert.eq(Inventory.count(s.save, 'toxic_seed'), 0);
  }));
})();
