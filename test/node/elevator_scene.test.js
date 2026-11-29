(function () {
  const lift = signature => {
    const start = SCENE_SRC.indexOf('\n  ' + signature);
    const end = SCENE_SRC.indexOf('\n  }\n', start);
    if (start < 0 || end < 0) throw new Error(`Missing elevator method: ${signature}`);
    return SCENE_SRC.slice(start + 1, end + 4);
  };
  const makeMethods = new Function('Elevators', 'HomeArea', 'document',
    `return { ${lift('openElevator(stair) {')} };`);
  function picker(depth, unlocked, lift = {}, hasHome = true) {
    const buttons = [];
    const anchor = { x: 10, y: 20 }, home = { x: 80, y: 90 };
    const methods = makeMethods({ travelPosition: Elevators.travelPosition, unlockedFloors: () => unlocked, ...lift }, { worldM: anchor },
      { createElement: () => ({ style: {} }) });
    const trips = [];
    const scene = Object.assign({ depth, save: { starterShopId: hasHome ? 'home' : null },
      _elevatorHomePosition: () => hasHome ? home : anchor,
      changeDepth: (delta, position) => trips.push({ delta, position }),
      makeModalShell: (_id, shellOpts = {}) => {
        const wrap = { remove() {} }, box = { appendChild() {} };
        const mkBtn = (label, opts) => {
          const button = { label, opts, disabled: !!opts?.disabled, style: {}, addEventListener: (event, callback) => { button.click = () => callback({ stopPropagation() {} }); } };
          buttons.push(button);
          return button;
        };
        return { wrap, box, mkBtn, mount() {
          if (shellOpts.closeLabel) {
            const b = mkBtn(shellOpts.closeLabel, { variant: shellOpts.closeVariant || 'ghost' });
            b.addEventListener('click', () => { wrap.remove(); shellOpts.onClose?.(); });
          }
        } };
      },
    }, methods);
    scene.openElevator({ x: 0, y: 0 });
    return { buttons, trips, scene, anchor, home };
  }
  test('elevator: a broken lift offers no trip Home; a served floor does', () => {
    const early = picker(6, [6], {}, false);
    assert.eq(early.buttons.map(b => b.label).join(','), 'Starting area,Leave');
    early.buttons[0].click();
    assert.eq(early.trips[0].delta, -6);
    assert.eq(early.trips[0].position.x, early.anchor.x);
    assert.eq(early.trips[0].position.y, early.anchor.y);
    assert.falsy(early.anchor.elevator);
    const broken = picker(6, []);
    assert.eq(broken.buttons.map(b => b.label).join(','), 'Leave');
    const served = picker(6, [6]);
    assert.eq(served.buttons.map(b => b.label).join(','), 'Home,Leave');
    served.buttons[0].click();
    assert.eq(served.trips[0].delta, -6);
    assert.eq(served.trips[0].position.x, served.home.x);
    assert.eq(served.trips[0].position.y, served.home.y);
  });
  test('elevator: unaffordable repair is a disabled primary and Leave is secondary, with no Home while broken', () => {
    const p = picker(1, [], { isRepaired: () => false, canRepair: () => false, REPAIR_COST: { wood: 9, rubble: 9 } });
    assert.eq(p.buttons.map(b => b.label).join(','), 'Repair — 9 wood + 9 stone,Leave');
    assert.eq(p.buttons[0].opts.variant, 'primary');
    assert.truthy(p.buttons[0].opts.disabled, 'repair is disabled through mkBtn so it looks disabled');
    assert.eq(p.buttons[1].opts.variant, 'ghost');
    const ok = picker(0, [], { isRepaired: () => false, canRepair: () => true, REPAIR_COST: { wood: 9, rubble: 9 } });
    assert.falsy(ok.buttons[0].opts.disabled);
  });
  test('elevator: picks all unlocked floors, excluding the current floor', () => {
    const p = picker(3, [1, 3, 7]);
    assert.eq(p.buttons.map(b => b.label).join(','), 'Home,Floor 1,Floor 7,Leave');
    p.buttons[2].click();
    assert.eq(p.trips[0].delta, 4);
    assert.eq(p.trips[0].position.x, p.home.x);
    assert.eq(p.trips[0].position.y, p.home.y);
  });
  test('elevator: surface offers unlocked floors and passes descent through changeDepth', () => {
    const p = picker(0, [2, 4]);
    assert.eq(p.buttons.map(b => b.label).join(','), 'Floor 2,Floor 4,Leave');
    p.buttons[1].click();
    assert.eq(p.trips[0].delta, 4);
    assert.eq(p.trips[0].position.x, p.home.x);
    assert.eq(p.trips[0].position.y, p.home.y);
  });
  test('elevator: stale selections recheck unlock and departure floor', () => {
    const floors = [2];
    const p = picker(0, floors);
    floors.length = 0;
    p.buttons[0].click();
    assert.eq(p.trips.length, 0);
    floors.push(2);
    p.scene.depth = 1;
    p.buttons[0].click();
    assert.eq(p.trips.length, 0);
  });
  test('elevator: a return trip only uses the landing belonging to the current Home', () => {
    const p = picker(1, [1]);
    p.scene.save.homeElevator = { homeKey: 'home@0,0', x: 0.5, y: 1.5 };
    p.buttons[0].click();
    assert.eq(p.trips[0].position.x, p.home.x);
    assert.eq(p.trips[0].position.y, p.home.y);
    p.scene.save.homeElevator.homeKey = Elevators.homeKey(p.scene.save, p.home);
    p.buttons[0].click();
    assert.eq(p.trips[1].position.x, 0.5);
    assert.eq(p.trips[1].position.y, 1.5);
  });
  test('elevator: surface seat survives rebuilds, respects owned cells and follows Home', () => {
    const cell = (scene, x, y) => ({ cellIX: Math.floor(x), cellIY: Math.floor(y) });
    const toTile = (scene, x, y) => ({ tx: 0, ty: 0, ix: x, iy: y });
    const point = (scene, x, y) => ({ x: x + 0.5, y: y + 0.5 });
    const offset = (scene, x, y, dx, dy) => ({ cellIX: x + dx, cellIY: y + dy });
    const fresh = () => ({ _spawned: true, grid: new Array(400).fill(0), cellsPerEdge: 20, objects: [] });
    let entry = fresh();
    const cache = new Map([['home', entry]]);
    const world = { tileCache: cache, tileKey: () => 'home', isSpawnCell: () => true };
    const ownership = {
      savedIds: () => new Set(), isProtected: object => !!object.playerOwned,
      footprintCells: (scene, object) => [cell(scene, object.x, object.y)],
      reconcileEntry(scene, e, claims) {
        e.objects = e.objects.filter(o => o.playerOwned || !claims.some(c => Math.floor(c.x) === Math.floor(o.x) && Math.floor(c.y) === Math.floor(o.y)));
      },
    };
    const makePlacement = new Function('Elevators', 'WorldGen', 'SpawnOwnership', 'PlacedFloor',
      'worldMetersToTile', 'worldMetersToAbsCell', 'absCellToTile', 'absCellCenterMeters', 'absCellOffset', 'persistSave',
      `return { ${lift('ensureHomeElevatorObject() {')} };`);
    const unlocked = [];
    const scene = Object.assign({ depth: 0, save: { starterShopId: 'home', planted: [] },
      home: { x: 10.5, y: 10.5 }, _elevatorHomePosition() { return this.home; },
    }, makePlacement({ homeKey: Elevators.homeKey, unlockedFloors: () => unlocked }, world, ownership,
      { onDepth: () => true }, toTile, cell, toTile, point, offset, () => {}));
    scene.ensureHomeElevatorObject();
    assert.eq(entry.objects.length, 0, 'no surface elevator until a floor unlocks');
    unlocked.push(1);
    scene.save.planted.push({ x: 8.5, y: 8.5 });
    scene.ensureHomeElevatorObject();
    const first = scene.save.homeElevator;
    assert.eq(first.x, 9.5, 'the first ring cell belongs to a crop');
    assert.eq(first.y, 8.5);
    assert.eq(entry.objects[0].kind, 'staircase');
    assert.truthy(entry.objects[0].elevator);
    entry = fresh();
    entry.objects.push({ id: 'generated', x: first.x, y: first.y });
    cache.set('home', entry);
    scene.ensureHomeElevatorObject();
    assert.eq(scene.save.homeElevator.x, first.x, 'a tile rebuild retains the saved seat');
    assert.eq(entry.objects.length, 1, 'saved elevator replaces regenerated fill');
    scene.home = { x: 15.5, y: 15.5 };
    scene.ensureHomeElevatorObject();
    assert.eq(scene.save.homeElevator.x, 13.5);
    assert.eq(entry.objects.length, 1, 'moving Home removes the old elevator');
  });
})();
