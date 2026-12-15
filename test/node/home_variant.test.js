(() => {
  const scene = (extra = {}) => ({ depth: 0, tileEdgeM: 200, startWorldM: { x: 100, y: 100 }, save: { starterCratesAt: { x: 100, y: 100 } }, ...extra });
  const object = (id, x = 105, y = 105, extra = {}) => ({ id, kind: 'tree', x, y, ...extra });
  function entry() {
    const baseGrid = new Uint8Array(400).fill(2);
    return { cellsPerEdge: 20, grid: baseGrid.slice(), baseGrid,
      variantBaseGrid: new Uint8Array(400).fill(1), objects: [], wildplants: [], creatures: [], _spawned: true };
  }
  test('area ownership: Nexus lookup and habitats agree across overlapping owners and mask formats', () => {
    for (const maskName of ['coverage', 'idx']) {
      const e = entry(), index = 0;
      const anchor = { kind: 'grove', variant: 'mushroom_grove', key: 'overlap' };
      e.zone = { [maskName]: new Uint8Array(400).fill(1), anchors: [anchor] };
      e.streetArea = new Uint8Array(400).fill(1);
      e.homeVariant = new Uint8Array(400).fill(1);
      for (const [depth, generating, cave, owner] of [
        [0, false, false, 'home'], [0, true, false, 'zone'],
        [2, false, false, 'zone'], [2, false, true, 'cave'],
      ]) {
        e.depth = depth; e._homeVariantGenerating = generating;
        e.caveAreas = { reserved: new Set(cave ? [index] : []) };
        assert.eq(WorldGen.variantOwnerAt(e, index), owner);
        assert.eq(WorldGen.zoneAnchorAt(e, index), owner === 'zone' ? anchor : null);
        const habitat = HabitatSpawns.resolve(e, index);
        assert.eq(habitat.key, owner === 'zone' ? 'zone:grove|overlap' : owner === 'home' ? 'home' : null);
      }
      e.caveAreas.reserved.clear(); e.zone[maskName][index] = 0;
      assert.eq(WorldGen.variantOwnerAt(e, index), 'road');
      assert.eq(WorldGen.zoneAnchorAt(e, index), null);
      e.streetArea[index] = 0;
      assert.eq(WorldGen.variantOwnerAt(e, index), null);
      assert.eq(WorldGen.zoneAnchorAt(e, index), null);
      e.zone[maskName][index] = 1; e.zone.anchors = [];
      assert.eq(WorldGen.zoneAnchorAt(e, index), null);
      assert.eq(HabitatSpawns.resolve(e, index).profile, null, 'missing anchor cannot borrow landcover');
      assert.eq(WorldGen.zoneAnchorAt(e, -1), null);
      assert.eq(WorldGen.zoneAnchorAt(e, 400), null);
    }
    assert.eq(WorldGen.zoneAnchorAt(null, 0), null);
  });
  test('Home variant: 100m content circle and 50m doorstep creature circle on Casual/Adventure; Hard keeps creatures', () => {
    const s = scene({ save: { starterCratesAt: { x: 0, y: 0 } } });
    assert.eq(HomeVariant.RADIUS_M, 100);
    assert.eq(HomeVariant.DOORSTEP_CREATURE_RADIUS_M, 50);
    assert.truthy(HomeVariant.contains(s, 60, 80));
    assert.falsy(HomeVariant.contains(s, 60, 80.01));
    assert.falsy(HomeVariant.contains(s, 75, 75));
    assert.falsy(HomeVariant.contains({ ...s, depth: 1 }, 0, 0));
    assert.truthy(HomeVariant.contains({ ...s, homeWorldPos: () => ({ x: 999, y: 999 }) }, 0, 0));
    // Non-creatures are cleared up to 100m; ambient creatures only inside 50m on non-Hard.
    assert.falsy(HomeVariant.allows(s, object('ambient_tree', 80, 0)));
    assert.falsy(HomeVariant.allows(s, object('ambient_crow', 40, 0, { kind: 'crow' })));
    assert.truthy(HomeVariant.allows(s, object('ring1_crow', 60, 0, { kind: 'crow' })));
    assert.truthy(HomeVariant.allows(s, object('chest_key_hammer', 55, 0, { kind: 'chest', keyItemId: 'hammer' })));
    const hardScene = scene({ save: { mode: 'hard', starterCratesAt: { x: 0, y: 0 } } });
    assert.truthy(HomeVariant.allows(hardScene, object('hard_slime', 20, 0, { kind: 'slime' })));
    assert.falsy(HomeVariant.allows(hardScene, object('hard_variant_tree', 80, 0)));
  });
  test('Home variant: a projection origin without a frozen Home does not claim terrain', () => {
    const s = scene({ save: {} }), e = entry();
    e.objects = [object('incidental')];
    assert.eq(HomeVariant.anchor(s), null);
    assert.falsy(HomeVariant.contains(s, 100, 100));
    assert.falsy(HomeVariant.apply(s, e, 0, 0));
    assert.eq(e.homeVariant, undefined); assert.eq(e.objects.length, 1);
    assert.truthy(HomeVariant.allows(s, e.objects[0]));
  });
  test('Home variant: only authored starter content, mapped homes and player possessions remain', () => {
    const s = scene(), e = entry();
    const kept = [object('chest_start_1_2_1'), object('stash_start_1_2_1'), object('starter_tree_1_2'),
      object('chicken_greeter_1_2', 105, 105, { kind: 'chicken' }),
      object('npc_wanderer_1_2', 105, 105, { kind: 'npc' }), object('pet', 105, 105, { pet: true }),
      object('planted', 105, 105, { planted: true }), object('mapped', 105, 105, { kind: 'house' }),
      object('outside', 180, 180), object('stash_pile_near_1_2_1', 105, 105, { kind: 'groundstack' })];
    e.objects = [...kept, object('forest'), object('nexus', 105, 105, { zoneVariant: 'grove' }), object('road', 105, 105, { _street: 'lantern' })];
    e.creatures = [object('ambient_chicken', 105, 105, { kind: 'chicken' }), kept[3], kept[4]];
    HomeVariant.apply(s, e, 0, 0);
    assert.eq(e.objects.map(o => o.id).join(','), kept.map(o => o.id).join(','));
    assert.eq(e.creatures.map(o => o.id).join(','), `${kept[3].id},${kept[4].id}`);
    assert.falsy(HomeVariant.allows(s, object('ambient')));
    assert.truthy(HomeVariant.allows(s, kept[4]));
  });
  test('Home variant: roadside hive becomes an ordinary mapped wreck only for this Home', () => {
    const s = scene(), e = entry();
    const house = (id, x, y) => object(id, x, y, { kind: 'house', tier: 9, hive: 'kiln', hiveRoll: 0 });
    e.genObjects = [house('beside_home', 105, 105), house('out_on_the_road', 185, 185)];
    e.objects = e.genObjects.slice();
    HomeVariant.apply(s, e, 0, 0);
    assert.eq(e.objects[0].id, 'beside_home');
    assert.eq(e.objects[0].hive, undefined);
    assert.eq(e.genObjects[0].hive, 'kiln');
    assert.eq(e.objects[1].hive, 'kiln');
  });
  test('Home variant: clears all live content streams and overlapping multi-cell footprints', () => {
    const s = scene(), e = entry();
    const wide = object('wide', 155, 105, { _footprintCells: { width: 3, height: 1 } });
    for (const key of ['objects', 'wildplants', 'traps', 'extraTreasures', 'parkingTreasures', 'streetLairs', 'reefCorals', 'spiderPathWebs', 'pathVents']) {
      e[key] = [wide, object('outside', 180, 180)];
    }
    e.treasure = object('treasure');
    HomeVariant.apply(s, e, 0, 0);
    for (const key of ['objects', 'wildplants', 'traps', 'extraTreasures', 'parkingTreasures', 'streetLairs', 'reefCorals', 'spiderPathWebs', 'pathVents']) assert.eq(e[key].length, 1, key);
    assert.eq(e.treasure, null);
  });
  test('Home variant: restores surface ground without changing generated snapshots or player terrain', () => {
    const s = scene(), e = entry(), index = 10 * 20 + 10;
    e.grid[index + 1] = 9;
    e.genObjects = [object('world_tree')]; e.objects = e.genObjects.slice();
    e.zone = { coverage: new Uint8Array(400).fill(1) };
    e.streetArea = new Uint8Array(400).fill(1);
    const marks = new Uint8Array(400).fill(7);
    e.streetMarks = marks; e.streetDress = { marks };
    const ground = new Uint8Array(400).fill(3); e.streetGround = ground;
    e.slowCells = new Map([[index, 'tar'], [0, 'tar']]);
    HomeVariant.apply(s, e, 0, 0);
    assert.eq(e.grid[index], 1); assert.eq(e.grid[index + 1], 9);
    assert.eq(e.baseGrid[index], 2); assert.eq(e.genObjects.length, 1);
    assert.eq(e.zone.coverage[index], 1); assert.eq(e.streetArea[index], 1);
    assert.eq(e.streetDress.marks[index], 7); assert.eq(ground[index], 3);
    assert.eq(e.streetMarks[index], 0); assert.eq(e.streetGround[index], 0);
    assert.falsy(e.slowCells.has(index)); assert.truthy(e.slowCells.has(0));
    assert.eq(WorldGen.variantOwnerAt(e, index), 'home');
    assert.eq(HabitatSpawns.resolve(e, index).variant, 'home');
    assert.falsy(Traps.canLay(e, 10, 10), 'trappers cannot add hazards inside Home');
    e._homeVariantGenerating = true;
    assert.eq(WorldGen.variantOwnerAt(e, index), 'zone', 'shared generation retains original ownership');
    delete e._homeVariantGenerating;
    HomeVariant.apply(s, e, 0, 0);
    assert.eq(e.grid[index], 1); assert.eq(e.grid[index + 1], 9);
  });
  test('Home variant: sliced ownership preparation is private and reused through starter paint', () => {
    const s = scene(), e = entry(), index = 10 * 20 + 10;
    e.objects = [object('wild')];
    e.creatures = [object('wild_creature')];
    e.zone = { coverage: new Uint8Array(400).fill(1) };
    const before = Array.from(e.grid).join(',');
    const steps = HomeVariant.prepareSteps(s, e, 0, 0);
    let r;
    do {
      r = steps.next();
      assert.eq(e.homeVariant, undefined, 'preparation never publishes ownership');
      assert.eq(e.variantDiscarded, undefined);
      assert.eq(Array.from(e.grid).join(','), before);
      assert.eq(e.objects.length, 1);
    } while (!r.done);
    const prepared = r.value;
    HomeVariant.apply(s, e, 0, 0, { phase: 'prepare', prepared });
    assert.eq(e.homeVariant, prepared.mask);
    assert.eq(e.variantDiscarded, prepared.discarded);
    assert.eq(e.objects.length, 0);
    assert.eq(e.creatures.length, 1);
    e.grid[index] = e.baseGrid[index];
    e.objects.push(object('chest_start_0_0_1'));
    HomeVariant.apply(s, e, 0, 0, { prepared });
    assert.eq(e.homeVariant, prepared.mask, 'finalization reuses the prepared circle');
    assert.eq(e.variantDiscarded, prepared.discarded, 'no second component scan');
    assert.eq(e.grid[index], e.baseGrid[index], 'starter terrain survives');
    assert.eq(e.objects.length, 1);
    assert.eq(e.creatures.length, 0);
  });
  test('Home variant: a Home move invalidates ownership prepared between slices', () => {
    const s = scene(), e = entry();
    const prepared = WorldGen.runSteps(HomeVariant.prepareSteps(s, e, 0, 0));
    s.save.starterCratesAt.x = 1000;
    HomeVariant.apply(s, e, 0, 0, { prepared });
    assert.falsy(e.homeVariant.some(Boolean), 'old Home circle is not committed');
    assert.truthy(e.homeVariant !== prepared.mask);
  });
  test('Home variant: ground painted after prepare survives the final pass, even when it matches the variant', () => {
    // The starter plot paints GRASS between the two passes; where the street
    // variant had already made that cell GRASS the paint equals baseGrid.
    const s = scene(), e = entry(), index = 10 * 20 + 10;
    HomeVariant.apply(s, e, 0, 0, { phase: 'prepare' });
    assert.eq(e.grid[index], 1);
    e.grid[index] = e.baseGrid[index];
    HomeVariant.apply(s, e, 0, 0);
    assert.eq(e.grid[index], 2, 'starter paint kept');
    assert.eq(e.grid[index + 1], 1, 'untouched variant ground still restored');
  });
  test('Home variant: prepare leaves shared creature draws intact, final keeps later starter placements', () => {
    const s = scene(), e = entry();
    e.creatures = [object('wild')]; e.objects = [object('wild')];
    HomeVariant.apply(s, e, 0, 0, { phase: 'prepare' });
    assert.eq(e.creatures.length, 1); assert.eq(e.objects.length, 0);
    e.objects.push(object('chest_start_0_0_1'));
    HomeVariant.apply(s, e, 0, 0);
    assert.eq(e.creatures.length, 0); assert.eq(e.objects.length, 1);
  });
  test('Home variant: saved Nexus discoveries stay in the ledger but cannot be seen or interacted with inside Home', () => {
    const s = scene(), spirit = object('shrine_spirit_1', 105, 105, { kind: 'shrine_spirit' });
    s.save.hiddenObjects = [spirit];
    assert.eq(HiddenObjects.saved(s).length, 0);
    assert.eq(s.save.hiddenObjects[0], spirit);
    spirit.x = 220;
    assert.eq(HiddenObjects.saved(s)[0], spirit);
  });
  test('Home variant: local lair coordinates and footprints crossing a tile seam yield to Home', () => {
    const s = scene({ save: { starterCratesAt: { x: 240, y: 100 } } }), e = entry();
    e.objects = [object('wide', 185, 105, { footprintCells: { width: 3, height: 1 } })];
    e.streetLairs = [{ sid: 'guard', lx: 195, ly: 105 }];
    HomeVariant.apply(s, e, 0, 0);
    assert.eq(e.objects.length, 0); assert.eq(e.streetLairs.length, 0);
  });
  test('Home variant: the starter audit retains natural resources deliberately adopted for Home', () => {
    const s = scene({ save: { starterCratesAt: { x: 100, y: 100 }, starterHome: { tamed: ['adopted'] } } }), e = entry();
    e.objects = [object('adopted'), object('incidental')];
    HomeVariant.apply(s, e, 0, 0);
    assert.eq(e.objects.length, 1); assert.eq(e.objects[0].id, 'adopted');
  });
  test('Home variant: underground entries and underground scenes are untouched', () => {
    for (const undergroundScene of [true, false]) {
      const s = scene({ depth: undergroundScene ? 1 : 0 }), e = entry();
      e.depth = undergroundScene ? 0 : 1; e.objects = [object('cave')];
      assert.falsy(HomeVariant.apply(s, e, 0, 0));
      assert.eq(e.objects.length, 1); assert.eq(e.homeVariant, undefined);
    }
  });
})();

test('Home ownership: runtime Nexus hazards and harvest reactions yield without changing source coverage', () => {
  const key = WorldGen.tileKey(0, 0), previous = WorldGen.tileCache.get(key);
  const N = 20, homeVariant = new Uint8Array(N * N), index = 10 * N + 10;
  homeVariant[index] = 1;
  const entry = { depth: 0, tileEdgeM: 200, cellsPerEdge: N, homeVariant,
    zone: { coverage: new Uint8Array(N * N).fill(1), anchors: [{ kind: 'tar', variant: 'seep', gx: 0, gy: 0 }] } };
  WorldGen.tileCache.set(key, entry);
  try {
    assert.eq(EnvironmentHazards.caveInVariant(entry, 10, 10), null);
    assert.eq(EnvironmentHazards.caveInVariant(entry, 0, 0), 'seep');
    assert.eq(EnemyHabitats.zoneAnchorAt(200, 105, 105), null);
    assert.truthy(EnemyHabitats.zoneAnchorAt(200, 5, 5));
    const scene = { depth: 0, save: { starterCratesAt: { x: 100, y: 100 } } };
    const source = { id: 'starter_mushroom', x: 105, y: 105, gasEmitter: true };
    assert.falsy(MushroomGas.sourcePresent(scene, source), 'cached source tags cannot emit in Home');
    assert.truthy(MushroomGas.sourcePresent({ ...scene, depth: 2 }, source), 'surface override never changes caves');
    assert.eq(entry.zone.coverage[index], 1); assert.truthy(source.gasEmitter);
  } finally {
    if (previous) WorldGen.tileCache.set(key, previous); else WorldGen.tileCache.delete(key);
  }
});

test('Home ownership: minor road variant names, taps and ground fills yield inside 100m Home while staying active outside', () => {
  const N = 20, cellM = 10, edge = N * cellM;
  const variantId = 'haunted_forest_path', code = StreetVariants.VARIANT_BY_ID[variantId].code;
  const baseGrid = new Uint8Array(N * N).fill(WorldGen.T.GRASS);
  const roadLine = [{ x: 0, y: 2048 }, { x: 4096, y: 2048 }];
  const rec = { fi: 0, li: 0, line: roadLine, lineKey: '0:0', key: 'road_0', variant: variantId, halfW: 3, size: 'path', tags: { highway: 'footway' } };
  const e = {
    depth: 0, tileEdgeM: edge, cellsPerEdge: N,
    grid: baseGrid.slice(), baseGrid,
    streetArea: Object.assign(new Uint8Array(N * N).fill(1), { variants: new Uint8Array(N * N).fill(code) }),
    streetAreaVariants: new Uint8Array(N * N).fill(code),
    streetMarks: new Uint8Array(N * N).fill(code),
    streetIndex: { extent: 4096, lines: [rec], dressingLines: [rec] },
    layers: [{ name: 'transportation', extent: 4096, features: [{ type: 2, geom: [roadLine], tags: { highway: 'footway' } }] }],
    objects: [], wildplants: [], creatures: [], _spawned: true,
  };
  const s = { depth: 0, tileEdgeM: edge, save: { starterCratesAt: { x: 50, y: 100 } } };
  HomeVariant.apply(s, e, 0, 0);
  // (5, 10) is inside the 100m Home circle; (18, 10) is 135m from anchor (outside 100m).
  assert.eq(Render.roadInfluenceVariant(e, 5, 10, true), null, 'Home suppresses road influence variant');
  assert.eq(Render.roadInfluenceGroundFamily(e, 5, 10), -1, 'Home suppresses road ground family');
  assert.eq(StreetVariants.streetNameAt(e, 5, 10), null, 'Home suppresses themed street name lookup');
  assert.eq(StreetVariants.roadAtPoint(e, 5.5, 10)?.row, null, 'Home suppresses themed road tap variant');
  assert.eq(Render.roadInfluenceVariant(e, 18, 10, true)?.id, variantId, 'outside 50m keeps road influence variant');
  assert.gte(Render.roadInfluenceGroundFamily(e, 18, 10), 0, 'outside 50m keeps road ground family');
  assert.eq(StreetVariants.streetNameAt(e, 18, 10)?.id, variantId, 'outside 50m keeps themed street name');
  assert.eq(StreetVariants.roadAtPoint(e, 18.5, 10)?.row?.id, variantId, 'outside 50m keeps themed road tap variant');
});
