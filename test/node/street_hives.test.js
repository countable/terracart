(function () {
  const N = 32, CELL = WorldGen.CELL_M, edge = N * CELL;
  function street(variant = 'toadstool', roadClass = 'minor', row = 16) {
    const tags = { class: roadClass };
    return { key: roadClass + '-' + row, tags, variant, size: StreetVariants.sizeOfTags(tags),
      halfW: WorldGen.roadOverlayWidthM(tags) / 2,
      line: [{ x: 3 * CELL, y: (row + .5) * CELL }, { x: 29 * CELL, y: (row + .5) * CELL }] };
  }
  function fixture(lines = [street()], tx = 2) {
    const grid = new Uint8Array(N * N).fill(WorldGen.T.GRASS);
    for (const rec of lines) {
      const y = Math.floor(rec.line[0].y / CELL);
      for (let x = 3; x < 30; x++) grid[y * N + x] = WorldGen.classifyLine('transportation', rec.tags);
    }
    return { index: { extent: edge, lines, dressingLines: lines.filter(rec => rec.variant) },
      N, tx, ty: 3, tileEdgeM: edge, grid, objects: [],
      spawnOpts: { occupied: new Set(), gameplayTiers: new Uint8Array(N * N).fill(2) } };
  }
  function house(ctx, ix = 10, iy = 18, extra = {}) {
    const id = WorldGen.cellId('h', ctx.tx, ctx.ty, ix, iy);
    const o = WorldGen.makeObject('house', (ctx.tx * N + ix + .5) * CELL, (ctx.ty * N + iy + .5) * CELL,
      id, { tier: WorldGen.T.BUILDING, area: 49, ...extra });
    ctx.objects.push(o);
    ctx.grid[iy * N + ix] = o.tier;
    ctx.spawnOpts.occupied.add(iy * N + ix);
    return o;
  }
  // Find a real generated house ID in the hard-mode reserve. All positive and
  // negative frontage cases use the same ID, so a losing roll cannot mask a bug.
  function eligibleTile() {
    for (let tx = 0; tx < 500; tx++) {
      const ctx = fixture(undefined, tx);
      house(ctx);
      StreetVariants.dressHives(ctx);
      if (ctx.objects[0].hive) return tx;
    }
    throw Error('No eligible roadside wreck in 500 independent tiles');
  }
  test('street hives: the nearest physical road selects the colony and its residents', () => {
    const tx = eligibleTile();
    let roll;
    for (const [lines, kind, enemy] of [
      [[street()], 'mushroom', 'mushroom_monster'],
      [[street('overgrown')], 'briar', 'plant'],
      [[street('burned')], 'kiln', 'fire_slime'],
      [[street('pilgrim')], 'barrow', 'skeleton'],
      [[street('snare')], 'stockade', 'goblin_runt'],
      [[street('goblin_gang')], 'stockade', 'goblin_runt'],
      [[street('trade')], 'hideout', 'thief'],
      [[street(null, 'secondary')], 'hideout', 'thief'],
      [[street('overgrown'), street(null, 'tertiary', 17)], 'hideout', 'thief'],
      [[street('overgrown'), street('overgrown', 'path', 17)], undefined],
      [[street('overgrown'), street(null, 'primary', 17)], undefined],
      [[street('toadstool', 'path')], undefined],
      [[street(null, 'primary')], undefined],
      [[street('toadstool', 'minor', 3)], undefined],
    ]) {
      const ctx = fixture(lines, tx), original = house(ctx);
      StreetVariants.dressHives(ctx);
      const o = ctx.objects[0];
      assert.eq(o.hive, kind, lines.map(r => r.key + '/' + r.variant).join(', '));
      if (!kind) continue;
      assert.eq(Hives.KINDS[o.hive].enemy, enemy);
      assert.truthy(Number.isFinite(o.hiveRoll) && o.hiveRoll >= 0 && o.hiveRoll < .05);
      roll ??= o.hiveRoll;
      assert.eq(o.hiveRoll, roll, 'one percentile per house regardless of street theme');
      assert.eq(original.hive, undefined, 'cave substrate retains the undressed record');
    }
  });

  test('street hives: difficulty uses nested per-save shares and preserves authored hives', () => {
    const ctx = fixture(), h = { ...house(ctx), hive: 'mushroom' };
    for (const [mode, expected] of [[Difficulty.CASUAL, 2], [Difficulty.EASY, 5], [Difficulty.HARD, 10]]) {
      const save = { mode };
      assert.truthy(Hives.isActive(save, h), 'authored hive without a generation roll');
      let active = 0;
      for (let i = 0; i < 200; i++) {
        const admitted = Hives.isActive(save, { ...h, hiveRoll: i / 200 });
        assert.eq(admitted, i < expected, mode + ' percentile ' + i);
        if (admitted) active++;
      }
      assert.eq(active, expected);
      const eligible = { ...h, hiveRoll: 0 };
      assert.falsy(Hives.isActive({ ...save, starterShopId: h.id }, eligible));
      assert.falsy(Hives.isActive({ ...save, restoredHouses: { [h.id]: 'shop' } }, eligible));
      assert.falsy(Hives.isActive({ ...save, hives: { [h.id]: { hp: 0 } } }, eligible));
      assert.falsy(Hives.isActive(save, { ...eligible, playerOwned: true }));
    }
  });

  test('street hives: the reserve and save-mode shares scale with the number of roadside houses', () => {
    const modes = [Difficulty.CASUAL, Difficulty.EASY, Difficulty.HARD];
    const counts = modes.map(() => 0);
    let sampled = 0;
    for (let tx = 0; tx < 160; tx++) {
      const ctx = fixture(undefined, tx);
      for (const y of [14, 18]) for (let x = 4; x < 29; x += 2) house(ctx, x, y);
      sampled += ctx.objects.length;
      StreetVariants.dressHives(ctx);
      for (const h of ctx.objects) {
        if (h.hive) assert.truthy(Hives.isActive({ mode: Difficulty.HARD }, h));
        else assert.eq(h.hiveRoll, undefined);
        for (let i = 0; i < modes.length; i++) {
          if (Hives.isActive({ mode: modes[i] }, h)) counts[i]++;
        }
      }
    }
    // Exact cutoffs are tested above. Allow ordinary variation in this fixed
    // sample, while catching a quota per street or a second roll at activation.
    for (const [i, rate] of [1 / 100, 1 / 40, 1 / 20].entries()) {
      const expected = sampled * rate;
      assert.inRange(counts[i], expected * .65, expected * 1.35, modes[i]);
    }
  });

  test('street hives: specialty buildings, Nexus sites, and wrecks with no legal spawn seat stay ordinary', () => {
    const tx = eligibleTile();
    for (const extra of [{ tier: 11 }, { tier: 12 }, { templeZone: 'temple' }, { zoneVariant: 'nexus' }]) {
      const ctx = fixture(undefined, tx);
      house(ctx, 10, 18, extra);
      StreetVariants.dressHives(ctx);
      assert.eq(ctx.objects[0].hive, undefined);
    }
    const zone = fixture(undefined, tx);
    house(zone);
    zone.zone = { coverage: new Uint8Array(N * N) };
    zone.zone.coverage[18 * N + 10] = 1;
    StreetVariants.dressHives(zone);
    assert.eq(zone.objects[0].hive, undefined, 'covered Nexus footprint');
    const surrounded = fixture(undefined, tx);
    house(surrounded);
    const r = Hives.CONFIG.spawnRadiusCells;
    for (let y = 18 - r; y <= 18 + r; y++) for (let x = 10 - r; x <= 10 + r; x++) {
      surrounded.spawnOpts.occupied.add(y * N + x);
    }
    StreetVariants.dressHives(surrounded);
    assert.eq(surrounded.objects[0].hive, undefined, 'the first free ground is beyond spawn reach');
  });

  function mappedStreet(withBuildings) {
    const size = 64, extent = 4096, unit = extent / size, point = (x, y) => ({ x: x * unit, y: y * unit });
    const polygon = (x, y, w, h) => [point(x, y), point(x + w, y), point(x + w, y + h), point(x, y + h), point(x, y)];
    const roads = [], buildings = [];
    for (let y = 8; y <= 56; y += 12) {
      roads.push({ type: 2, tags: { class: 'secondary' }, geom: [[point(2, y + .5), point(62, y + .5)]] });
      if (withBuildings) for (let x = 5; x <= 58; x += 5) for (const dy of [-3, 2]) {
        buildings.push({ id: 500 + buildings.length, type: 3, tags: {}, geom: [polygon(x, y + dy, 2, 2)] });
      }
    }
    return [
      { name: 'landcover', extent, features: [{ type: 3, tags: { class: 'meadow' }, geom: [polygon(0, 0, size, size)] }] },
      { name: 'transportation', extent, features: roads },
      { name: 'transportation_name', extent, features: roads.map(r => ({ ...r, tags: { name: 'Old Trade Road' } })) },
      { name: 'building', extent, features: buildings },
    ];
  }
  test('street hives: mapped buildings and their parcels must allow access', () => {
    const build = layers => WorldGen.rasterizeTile(layers, 64, 5, 7, 64 * CELL);
    for (const compact of [false, true]) {
      const layers = mappedStreet(true);
      const buildings = layers.find(layer => layer.name === 'building').features;
      if (compact) {
        // Each narrow building wins a footprint cell despite missing its centre.
        for (const building of buildings) {
          const ring = building.geom[0], left = ring[0].x;
          for (const p of ring) p.x = left + (p.x - left) * .18;
        }
      }
      const control = build(layers).objects.filter(o => o.hive);
      assert.truthy(control.length, 'ordinary buildings at these locations can host hives');
      for (const f of buildings) f.tags.access = 'private';
      const privateTile = build(layers);
      for (const site of control) {
        const wreck = privateTile.objects.find(o => o.id === site.id);
        assert.truthy(wreck, 'the mapped wreck stays in place');
        assert.eq(wreck.hive, undefined, 'private building must stay ordinary');
      }
    }
    const layers = mappedStreet(true);
    const parcel = layers.find(layer => layer.name === 'building').features;
    layers.push({ name: 'landuse', extent: 4096, features: parcel.map(f =>
      ({ ...f, tags: { class: 'residential', foot: 'private' } })) });
    assert.falsy(build(layers).objects.some(o => o.hive), 'private parcel around an untagged building');
  });
  test('street hives: rebuilding mapped streets repeats the reserve and preserves the cave substrate', () => {
    const build = (tx, buildings) => WorldGen.rasterizeTile(mappedStreet(buildings), 64, tx, 7, 64 * CELL);
    const emptyLayers = mappedStreet(false);
    let name;
    for (let i = 0; i < 1000; i++) {
      const candidate = 'Pale Lane ' + i;
      if (StreetVariants.variantFor(StreetVariants.streetKey(candidate, 5, 7), candidate, 'minor') === 'toadstool') {
        name = candidate;
        break;
      }
    }
    assert.truthy(name);
    const line = [[{ x: 15 * 64, y: 30.5 * 64 }, { x: 45 * 64, y: 30.5 * 64 }]];
    emptyLayers[1].features = [{ type: 2, tags: { class: 'minor' }, geom: line }];
    emptyLayers[2].features = [{ type: 2, tags: { name }, geom: line }];
    const empty = WorldGen.rasterizeTile(emptyLayers, 64, 5, 7, 64 * CELL);
    assert.truthy(empty.streetIndex.dressingLines.some(rec => rec.variant === 'toadstool'));
    assert.falsy([...empty.objects, ...empty.streetDress.objects].some(o => o.hive));
    const sites = tile => tile.objects.filter(o => o.hive);
    let built, tx;
    for (tx = 5; tx < 13; tx++) {
      built = build(tx, true);
      if (sites(built).length) break;
    }
    const reserved = sites(built);
    assert.truthy(reserved.length > 0, 'mapped roadside wrecks enter the hard reserve');
    assert.truthy(built.caveSource, 'a medium-road hive tile retains the original cave substrate');
    const houses = built.caveSource.objects.filter(o => o.kind === 'house' && o.tier === WorldGen.T.BUILDING);
    assert.truthy(houses.length > reserved.length, 'only a portion of the mapped wrecks are hives');
    assert.falsy(houses.some(o => o.hive || o.hiveRoll != null));
    assert.falsy(built.streetDress.objects.some(o => o.hive), 'dressing creates no synthetic houses');
    for (const h of reserved) {
      const source = houses.find(o => o.id === h.id);
      assert.truthy(source, 'existing substrate wreck retained');
      for (const prop of ['x', 'y', 'tier', 'area']) assert.eq(h[prop], source[prop]);
      assert.eq(h.hive, 'hideout');
      assert.truthy(Number.isFinite(h.hiveRoll) && h.hiveRoll >= 0 && h.hiveRoll < .05);
      assert.truthy(Hives.isActive({ mode: Difficulty.HARD }, h));
    }
    const signature = objects => objects.map(o => [o.id, o.hive, o.hiveRoll]);
    assert.eq(JSON.stringify(signature(sites(build(tx, true)))), JSON.stringify(signature(reserved)));
  });

  test('street hives: cleared and restored legacy houses replay on the surface for their own save', () => {
    const tx = 3, ty = 5, tileEdgeM = 225, cellM = tileEdgeM / N;
    const cleared = WorldGen.cellId('street_hive', tx, ty, 8, 7);
    const repaired = WorldGen.cellId('street_hive', tx, ty, 19, 13);
    const damaged = WorldGen.cellId('street_hive', tx, ty, 12, 16);
    const otherTile = WorldGen.cellId('street_hive', tx + 1, ty, 10, 10);
    const offGrid = WorldGen.cellId('street_hive', tx, ty, N, 1);
    const save = { caught: [], restoredHouses: { [repaired]: 'blacksmith', [otherTile]: 'shop', [offGrid]: 'plain' },
      hives: { [cleared]: { hp: 0 }, [repaired]: { hp: 0 }, [damaged]: { hp: 47 } } };
    function load(saved) {
      const scene = Object.assign(new SceneCreatures(), {
        depth: 0, tileEdgeM, cellsPerTile: N, cellM, originPx: { x: 0, y: 0 }, startWorldM: { x: 0, y: 0 },
        mPerPx: tileEdgeM / WorldGen.TILE_PX, save: saved, _pestFreeZone: () => null,
        _starterTrailAnchor: () => null, _provisionStarterHome() {}, _carveStarterPond() {},
      });
      const entry = { status: 'ready', cellsPerEdge: N, tileEdgeM, grid: new Uint8Array(N * N).fill(WorldGen.T.GRASS),
        objects: [], wildplants: [], roadClass: new Uint8Array(N * N) };
      const position = WorldGen.tileFrame(entry, tx, ty, tileEdgeM).centre(19, 13);
      const clutter = { kind: 'tree', id: 'tree-at-shop', ...position };
      entry.objects.push(clutter);
      entry.genObjects = entry.objects.slice();
      scene.spawnInTile(entry, tx, ty);
      return { scene, entry };
    }
    const fresh = load({ caught: [] });
    assert.falsy(fresh.entry.objects.some(o => o.id.startsWith('street_hive_')));
    assert.truthy(fresh.entry.objects.some(o => o.id === 'tree-at-shop'));
    for (const saved of [save, JSON.parse(JSON.stringify(save))]) {
      const { scene, entry } = load(saved);
      Hives.restoreLegacyHouses(scene, entry, tx, ty);
      const byId = new Map(entry.objects.map(o => [o.id, o]));
      assert.eq(entry.objects.filter(o => o.id.startsWith('street_hive_')).length, 2);
      assert.eq(Houses.displayRole(saved, byId.get(repaired)), 'blacksmith');
      assert.truthy(Houses.isHouseWreck(saved, byId.get(cleared)));
      for (const [id, ix, iy] of [[cleared, 8, 7], [repaired, 19, 13]]) {
        const o = byId.get(id);
        assert.eq(o.x, tx * tileEdgeM + (ix + .5) * cellM);
        assert.eq(o.y, ty * tileEdgeM + (iy + .5) * cellM);
        assert.eq(o.area, cellM ** 2);
        assert.falsy(o.hive);
      }
      assert.falsy(byId.has('tree-at-shop'));
      assert.eq(entry.genObjects[0].id, 'tree-at-shop');
      assert.falsy(entry.genObjects.some(o => o.id.startsWith('street_hive_')));
    }
  });
})();
