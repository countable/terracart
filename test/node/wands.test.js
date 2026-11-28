// The wands (items.js WAND_SPEC): charges, the rest after the last one, the
// Wand of Grass's tap sowing and the scroll wands' tiers and cast lane.
(function () {
  const sow = TAP_HANDLERS.find(h => h.name === 'wand-sow');
  function fixture(grid = WorldGen.T.GRASS) {
    const scene = Object.assign(makeScene(), {
      save: {}, depth: 0, cellM: 5, cellsPerTile: 32, tileEdgeM: 160,
      mPerPx: 5 / (WorldGen.TILE_PX / 32), originPx: { x: 0, y: 0 },
      startWorldM: { x: 0, y: 0 }, tilledSet: new Set(), placedRockSet: new Set(),
      buildInventoryDOM() {}, flashes: [], flash(msg) { this.flashes.push(msg); },
    });
    SaveState.defaults(scene.save);
    scene.save.planted = [];
    scene.save.inv = [{ id: 'grass_wand', count: 1 }]; scene.save.selSlot = 0;
    const entry = { grid: new Uint8Array(1024).fill(grid), cellsPerEdge: 32, objects: [], wildplants: [], traps: [] };
    const ctx = { scene, save: scene.save, sx: 0, sy: 0, cwmx: 2.5, cwmy: 2.5,
      cell: { tx: 0, ty: 0, ix: 0, iy: 0, type: grid }, cellKey: '0_0' };
    return { scene, entry, ctx };
  }
  function withTile(entry, fn) {
    const key = WorldGen.tileKey(0, 0), old = WorldGen.tileCache.get(key);
    WorldGen.tileCache.set(key, entry);
    try { return fn(); } finally {
      if (old) WorldGen.tileCache.set(key, old); else WorldGen.tileCache.delete(key);
    }
  }

  test('wands: charges spend one at a time; the last starts the rest, then all return', () => {
    const save = {}, t0 = 1e12, rest = WAND_COOLDOWN_MS;
    assert.eq(wandChargesLeft(save, 'fear_wand', t0), 5);
    for (let i = 0; i < 4; i++) assert.truthy(spendWandCharge(save, 'fear_wand', t0));
    assert.eq(wandChargesLeft(save, 'fear_wand', t0 + rest * 10), 1, 'a half-used wand keeps its count');
    assert.truthy(spendWandCharge(save, 'fear_wand', t0));
    assert.eq(wandChargesLeft(save, 'fear_wand', t0 + 1), 0);
    assert.falsy(spendWandCharge(save, 'fear_wand', t0 + 1), 'a resting wand refuses');
    assert.eq(wandReadyIn(save, 'fear_wand', t0), rest);
    assert.eq(wandChargesLeft(save, 'fear_wand', t0 + rest), 5, 'every charge back after the rest');
    assert.truthy(spendWandCharge(save, 'fear_wand', t0 + rest));
    assert.eq(wandChargesLeft(save, 'fear_wand', t0 + rest), 4);
    assert.eq(wandChargesLeft(save, 'grass_wand', t0), 20, 'ledgers are per wand kind');
  });

  test('wands: the Wand of Grass is T2; each scroll wand is its scroll tier plus one with five charges', () => {
    assert.eq(itemTierOf('grass_wand'), 2);
    assert.eq(WAND_SPEC.grass_wand.charges, 20);
    const tomeOf = new Set(Object.values(CONSUMABLE_SPEC).map(r => r.tome?.of).filter(Boolean));
    for (const [id, w] of Object.entries(WAND_SPEC)) {
      assert.eq(ITEM_BY_ID[id].kind, 'unique_relic', id);
      assert.truthy(inventoryIconSource(id), `${id}: an icon`);
      if (!w.of) continue;
      assert.truthy(ITEM_BY_ID[w.of].scroll, `${id}: casts a scroll`);
      assert.falsy(tomeOf.has(w.of), `${id}: no tome already channels ${w.of}`);
      assert.eq(itemTierOf(id), itemTierOf(w.of) + 1, id);
      assert.eq(w.charges, 5, id);
      assert.eq(CONSUMABLE_SPEC[id].wand, w.of, `${id}: its Cast row`);
    }
  });

  test('wands: grass sows on free soil for a charge, persists as owned grass and restores', () => {
    const { scene, entry, ctx } = fixture();
    withTile(entry, () => assert.truthy(sow.try(ctx)));
    assert.eq(scene.save.inv[0].count, 1, 'the wand is kept');
    assert.eq(wandChargesLeft(scene.save, 'grass_wand'), 19);
    assert.eq(entry.wildplants.length, 1);
    const piece = entry.wildplants[0];
    assert.eq(piece.crop, 'longgrass'); assert.truthy(piece.playerOwned);
    assert.falsy(SaveState.rememberClearedGrass(scene.save, piece), 'sown grass never regrows');
    scene.save = JSON.parse(JSON.stringify(scene.save));
    const reload = { objects: [], wildplants: [] };
    PlacedFloor.restoreBarricades(scene, reload, 0, 0, 0);
    assert.eq(reload.wildplants.length, 1);
    assert.eq(reload.wildplants[0].id, piece.id);
  });

  test('wands: grass refuses roads, water, occupied cells, caves and a resting wand', () => {
    for (const block of [
      f => { f.entry.grid.fill(WorldGen.T.WATER); f.ctx.cell.type = WorldGen.T.WATER; },
      f => { f.entry.grid.fill(WorldGen.T.ROAD_MD); f.ctx.cell.type = WorldGen.T.ROAD_MD; },
      f => { f.ctx.cell.underRoad = true; },
      f => { f.entry.objects.push({ kind: 'tree', id: 'tree', x: 2.5, y: 2.5 }); },
      f => { f.entry.wildplants.push(WorldGen.makeWildplant('longgrass', 2.5, 2.5, 'wild')); },
      f => { f.scene.save.planted.push({ x: 2.5, y: 2.5 }); },
      f => { f.scene.tilledSet.add('0_0'); },
      f => { f.scene.placedRockSet.add('0_0'); },
      f => { f.scene.depth = 2; },
      f => { f.scene.save.wandCharges = { grass_wand: { used: 20, readyAt: Date.now() + 60000 } }; },
    ]) {
      const f = fixture(); block(f);
      const before = JSON.stringify(f.scene.save.wandCharges || null);
      withTile(f.entry, () => assert.truthy(sow.try(f.ctx), 'the tap is claimed'));
      assert.eq(f.scene.save.barricades.length, 0);
      assert.eq(JSON.stringify(f.scene.save.wandCharges || null), before, 'no charge spent');
      assert.falsy(f.ctx.dirty);
      assert.eq(f.scene.flashes.length, 1);
    }
  });

  test('wands: another selection passes the tap through', () => {
    const f = fixture();
    f.scene.save.inv[0].id = 'fear_wand';
    withTile(f.entry, () => assert.falsy(sow.try(f.ctx)));
  });

  test('wands: a torch shortens a resting wand and the Potion of Time wakes it', () => {
    const now = Date.now();
    const scene = { save: { wandCharges: { fear_wand: { used: 5, readyAt: now + 60000 } } } };
    assert.eq(PlayerTime.shortenItemCooldowns(scene, 30000, 0, now, 0), 1);
    assert.eq(scene.save.wandCharges.fear_wand.readyAt, now + 30000);
  });
})();
