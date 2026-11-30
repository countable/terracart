// Home adopts a nearby mapped footprint, or creates a 1-cell open-ground cabin
// with an immediate adjacent firepit (no 2×2 OSM footprint stamping, no compass delay).
(() => {
  const N = 60, CELL_M = 7, EDGE = N * CELL_M;
  const KEY = WorldGen.tileKey(0, 0);
  const BUILDING_TYPES = new Set([9, 11, 12]);
  const lift = (name) => liftSceneMethod(name, { BUILDING_TYPES });
  const at = (ix, iy) => ({ x: (ix + 0.5) * CELL_M, y: (iy + 0.5) * CELL_M });
  const scene = (save = {}) => ({
    save: { ...save }, depth: 0, tileEdgeM: EDGE, cellsPerTile: N, cellM: CELL_M,
    mPerPx: CELL_M / (WorldGen.TILE_PX / N),
    originPx: { x: 0, y: 0 }, startWorldM: { x: 0, y: 0 },
    _starterTrailerObj: null,
    _placeHome: lift('_placeHome'),
    _moveIntoHouse: lift('_moveIntoHouse'),
    _nearbyHomeBuilding: lift('_nearbyHomeBuilding'),
    _homeSiteClear: lift('_homeSiteClear'),
    _newHomeSite: lift('_newHomeSite'),
    _placeHomeFirepit: lift('_placeHomeFirepit'),
    moveHomeTrailerHere: lift('moveHomeTrailerHere'),
    _onFirstCompass: lift('_onFirstCompass'),
    _firepitGroundOK: lift('_firepitGroundOK'),
    _makeStarterTrailer: lift('_makeStarterTrailer'),
    ensureStarterTrailerObject: lift('ensureStarterTrailerObject'),
    ensureHomeElevatorObject: lift('ensureHomeElevatorObject'),
    _elevatorHomePosition: lift('_elevatorHomePosition'),
    clearHomeFooting: lift('clearHomeFooting'),
    _homeFootingAnchor: lift('_homeFootingAnchor'),
    _homeFootingAt: lift('_homeFootingAt'),
    homeInside: lift('homeInside'),
    isRestingAtHome: lift('isRestingAtHome'),
    homeInterior: lift('homeInterior'),
    homeWorldPos: lift('homeWorldPos'),
    ensureStarterShopId() {},
  });
  const tile = (buildings, objects = []) => {
    const grid = new Uint8Array(N * N).fill(WorldGen.T.RESIDENTIAL);
    const owners = new Uint16Array(N * N), ownerKeys = [null];
    const buildingShapes = [];
    for (const b of buildings) {
      const id = ownerKeys.push(b.key) - 1;
      for (let iy = b.y0; iy <= b.y1; iy++) for (let ix = b.x0; ix <= b.x1; ix++) {
        grid[iy * N + ix] = WorldGen.T.BUILDING; owners[iy * N + ix] = id;
      }
      buildingShapes.push({
        key: b.key,
        ring: Float32Array.from([
          b.x0 * CELL_M, b.y0 * CELL_M,
          (b.x1 + 1) * CELL_M, b.y0 * CELL_M,
          (b.x1 + 1) * CELL_M, (b.y1 + 1) * CELL_M,
          b.x0 * CELL_M, (b.y1 + 1) * CELL_M,
        ]),
        tier: 9,
      });
    }
    return { cellsPerEdge: N, grid, baseGrid: grid.slice(), owners, ownerKeys, buildingShapes, objects };
  };
  const withTile = (e, fn) => {
    WorldGen.tileCache.set(KEY, e);
    try { fn(); } finally { WorldGen.tileCache.delete(KEY); }
  };
  const FAR = { key: 'h_0_0_45_45', x0: 44, x1: 46, y0: 44, y1: 46 };

  test('home luxury: moving and adopting Home recompute saved furniture without moving it', () => {
    const house = { kind: 'house', id: FAR.key, ...at(45, 45), tier: 9 };
    const e = tile([FAR], [house]);
    const s = scene({ furniture: [] });
    withTile(e, () => {
      const start = at(20, 20);
      s._placeHome(start.x, start.y);
      const oldHome = { ...s.save.starterTrailer };
      s.save.furniture.push({ id: 'lamp', itemId: 'lamp_floor', x: oldHome.x, y: oldHome.y, depth: 0 });
      PlacedFloor.restoreFurniture(s, e, 0, 0);
      assert.eq(Furniture.luxuryOf(s.save), 9, 'furniture inside 1-cell cabin counts for luxury');
      const next = at(30, 30);
      assert.truthy(s.moveHomeTrailerHere(next.x, next.y));
      assert.eq(Furniture.luxuryOf(s.save), 0, 'moving Home invalidates old luxury');
      assert.eq(s.save.furniture[0].x, oldHome.x, 'furniture stays where placed');
      s.save.furniture.push({ id: 'rug', itemId: 'rug_burgundy', ...at(45, 45), depth: 0 });
      assert.truthy(s.moveHomeTrailerHere(house.x, house.y));
      assert.eq(s.save.starterShopId, FAR.key);
      assert.eq(Furniture.luxuryOf(s.save), 4, 'adoption reads the adopted ownership grid');
    });
  });

  test('home footing: open-ground Home is a 1-cell cabin with an immediate adjacent firepit', () => {
    const s = scene();
    withTile(tile([]), () => {
      const p = at(30, 30);
      s._placeHome(p.x, p.y);
      assert.eq(s.save.starterShopId, 'starter_trailer');
      assert.truthy(sameAbsCell(s, s.save.starterTrailer.x, s.save.starterTrailer.y, at(30, 29).x, at(30, 29).y),
        '1-cell cabin sits 1 cell north of placement anchor');
      assert.truthy(s.save.homeFirepit, 'firepit placed immediately without compass delay');
      assert.truthy(sameAbsCell(s, s.save.homeFirepit.x, s.save.homeFirepit.y, at(30, 30).x, at(30, 30).y),
        'firepit sits directly adjacent to the cabin');
      const e = WorldGen.tileCache.get(KEY);
      const cabin = e.objects.find(o => o.id === 'starter_trailer');
      assert.truthy(cabin, 'synthetic cabin injected into tile objects');
      assert.eq(cabin.footDx, 0);
      assert.eq(cabin.footDy, 0);
      assert.eq(e.buildingShapes.length, 0, 'no synthetic 2×2 OSM polygon stamped into tile');
      assert.truthy(s.homeInside(cabin.x, cabin.y), 'standing on cabin cell counts as inside Home');
      assert.truthy(s.isRestingAtHome(s.save.homeFirepit.x, s.save.homeFirepit.y), 'adjacent cell rests at Home');
    });
  });

  test('home footing: firepit avoids starter plot, water, and roads', () => {
    const plot = at(30, 30);
    const s = scene({ starterPlotAt: { x: plot.x, y: plot.y } });
    const e = tile([]);
    e.grid[29 * N + 31] = WorldGen.T.WATER;
    withTile(e, () => {
      s._placeHome(at(30, 30).x, at(30, 30).y);
      const pit = s.save.homeFirepit;
      assert.truthy(pit, 'firepit still placed on a clear adjacent cell');
      assert.falsy(Starter.onStarterPlot(s, pit.x, pit.y), 'never on starter plot');
      assert.truthy(s._firepitGroundOK(pit.x, pit.y), 'on open ground');
    });
  });

  test('home firepit: a mapped house uses its front door even when the player is on the doorstep', () => {
    const house = { kind: 'house', id: FAR.key, ...at(45, 45), tier: 9 };
    const entry = tile([FAR], [house]);
    entry.buildingShapes[0].door = { x: 47 * CELL_M, y: house.y };
    withTile(entry, () => {
      const s = scene();
      s.playerM = at(47, 45);
      Houses.restoreAs(s.save, house, 'plain');
      assert.truthy(s._moveIntoHouse(house));
      assert.eq(s.save.homeFirepit.x, s.playerM.x);
      assert.eq(s.save.homeFirepit.y, s.playerM.y);
      const legacy = scene(JSON.parse(JSON.stringify(s.save)));
      delete legacy.save.homeFirepit;
      legacy.ensureStarterTrailerObject();
      assert.eq(legacy.save.homeFirepit.x, s.playerM.x);
      assert.eq(legacy.save.homeFirepit.y, s.playerM.y);
    });
  });

  test('home firepit: cabins and adopted houses seat the pit on the street side at move-in', () => {
    for (const mapped of [true, false]) for (const [dx, dy] of [[0,-1], [1,0], [0,1], [-1,0]]) {
      const house = { kind: 'house', id: FAR.key, ...at(45, 45), tier: 9 };
      const entry = tile(mapped ? [FAR] : [], [house]);
      const line = (x, y) => [[{ x: x - dy * 24, y: y - dx * 24 }, { x: x + dy * 24, y: y + dx * 24 }]];
      entry.tileEdgeM = EDGE;
      entry.layers = [{ name: 'transportation', extent: EDGE, features: [
        { type: 2, tags: { class: 'path' }, geom: line(house.x - dx * 14, house.y - dy * 14) },
        { type: 2, tags: { class: 'minor' }, geom: line(house.x + dx * 25, house.y + dy * 25) },
      ] }];
      withTile(entry, () => {
        const s = scene();
        Houses.restoreAs(s.save, house, 'plain');
        assert.truthy(s._moveIntoHouse(house));
        const pit = s.save.homeFirepit, offset = mapped ? 2 * CELL_M : CELL_M;
        assert.eq(pit.x, house.x + dx * offset);
        assert.eq(pit.y, house.y + dy * offset);
      });
    }
  });

  test('initial Home: compass never places a house before repair', () => {
    withTile(tile([]), () => {
      const s = scene();
      s._onFirstCompass();
      s.ensureStarterTrailerObject();
      assert.falsy(s.homeWorldPos());
      assert.falsy(s.save.homeFirepit);
      assert.falsy(s.moveHomeTrailerHere());
    });
  });

  test('move home: adopts nearby mapped house, refuses occupied NPC house, preserves buildings', () => {
    const house = { kind: 'house', id: FAR.key, ...at(45, 45), tier: 9 };
    const e = tile([FAR], [house]);
    const s = scene();
    withTile(e, () => {
      s._placeHome(at(20, 20).x, at(20, 20).y);
      assert.truthy(s.moveHomeTrailerHere(house.x, house.y));
      assert.eq(s.save.starterShopId, FAR.key, 'adopts nearby building');
      assert.truthy(s.save.starterTrailer.adopted);
      assert.truthy(s.homeInside(house.x, house.y), 'adopted house cell is inside Home');
      s.playerM = { x: house.x, y: house.y };
      assert.eq(s.homeInterior().ring.length, 4);
      // NPC resident blocks moving Home into their house.
      s.save.npcHomes = { tilly: { houseId: FAR.key } };
      const check = s._homeFootingAt(house.x, house.y);
      assert.truthy(check && check.blocked && check.npcHouse === FAR.key);
    });
  });

  test('home footing: clutter on footing is swept while saved/protected objects stay', () => {
    const clutter = { kind: 'mineralrock', id: 'rock_1', ...at(30, 29) };
    const protectedObj = { kind: 'chest', id: 'planted_1', playerOwned: true, ...at(30, 30) };
    const e = tile([], [clutter, protectedObj]);
    const s = scene();
    withTile(e, () => {
      s._placeHome(at(30, 30).x, at(30, 30).y);
      assert.falsy(e.objects.includes(clutter), 'generated clutter on Home footing is swept');
      assert.truthy(e.objects.includes(protectedObj), 'player-owned object stays');
    });
  });
  test('initial Home: moving into a repaired house keeps its exact site and stays usable across reloads', () => {
    const north = { key: 'h_0_0_30_27', x0: 29, x1: 31, y0: 26, y1: 27 };
    for (const mapped of [false, true]) {
      const selected = { kind: 'house', id: 'my-wreck', tier: 9, ...at(32, 30) };
      const other = { kind: 'house', id: north.key, tier: 9, ...at(30, 27) };
      const shapes = [north];
      if (mapped) shapes.push({ key: selected.id, x0: 32, x1: 34, y0: 29, y1: 30 });
      withTile(tile(shapes, [selected, other]), () => {
        const s = scene();
        s.playerM = at(30, 28);
        const row = Houses.restoreAs(s.save, selected, 'plain');
        assert.eq(row.role, 'plain');
        assert.falsy(s.save.starterShopId);
        assert.falsy(s.save.starterTrailer);
        assert.truthy(s._moveIntoHouse(selected));
        assert.eq(s.save.starterShopId, selected.id);
        assert.eq(s.save.firstHomeId, selected.id);
        assert.eq(!!s.save.starterTrailer.adopted, mapped);
        assert.truthy(s.homeInside(selected.x, selected.y));
        assert.falsy(s.homeInside(other.x, other.y));
        assert.eq(Houses.displayRole(s.save, other), 'wreck');
        const reload = scene(JSON.parse(JSON.stringify(s.save)));
        WorldGen.tileCache.set(KEY, tile(shapes, [selected, other]));
        reload.ensureStarterTrailerObject();
        assert.eq(reload.homeWorldPos().id, selected.id);
        assert.truthy(reload.homeInside(selected.x, selected.y));
        reload.playerM = { x: selected.x, y: selected.y };
        const room = reload.homeInterior();
        assert.truthy(room, 'stepping into the saved Home opens its room');
        const bounds = [Math.min(...room.ring.map(p => p.x)), Math.min(...room.ring.map(p => p.y)),
          Math.max(...room.ring.map(p => p.x)), Math.max(...room.ring.map(p => p.y))];
        assert.eq(bounds.join(), (mapped ? [32, 29, 35, 31] : [32, 30, 33, 31]).map(n => n * CELL_M).join(),
          'the room follows the mapped outline or the one-cell cabin');
        reload.playerM = at(31, 30);
        assert.eq(reload.homeInterior(), null, 'stepping outside closes the room');
        assert.eq(reload.save.homeFirepit.x, s.save.homeFirepit.x);
        assert.truthy(Houses.restoreAs(reload.save, other, 'plain'));
        assert.falsy(reload._moveIntoHouse(other));
        assert.eq(reload.save.starterShopId, selected.id);
      });
    }
  });
})();
