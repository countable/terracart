(function () {
  function fixture(run) {
    const W = WorldGen, key = W.tileKey(0, 0), old = W.tileCache.get(key);
    const house = { kind:'house', id:'hive-test', hive:'mushroom', tier:9, x:52, y:52 };
    const entry = { status:'ready', depth:0, tileEdgeM:128, cellsPerEdge:16,
      grid:new Uint8Array(256).fill(W.T.GRASS), objects:[house], creatures:[], _spawnOpts:{occupied:new Set([102])} };
    const scene = { save:{caught:[]}, depth:0, cellM:8, cellsPerTile:16, tileEdgeM:128,
      originPx:{x:0,y:0},mPerPx:128/W.TILE_PX, startWorldM:{x:0,y:0}, playerM:{x:52,y:52},
      _cellBlocked:()=>false, cellAt:()=>({loaded:true,type:W.T.GRASS}) };
    W.tileCache.set(key,entry);
    try { run({scene,house,entry}); }
    finally { if (old) W.tileCache.set(key,old); else W.tileCache.delete(key); }
  }
  const advance = (scene, ms) => { for (let n=0;n<ms;n+=100) Hives.tick(scene, .1); };
  test('street hives: each house spawns its own hostile species with persistent birth IDs', () => {
    const expected = { briar: 'plant', kiln: 'fire_slime', barrow: 'skeleton', stockade: 'goblin_runt', hideout: 'thief' };
    for (const [kind, enemy] of Object.entries(expected)) fixture(({ scene, house }) => {
      house.hive = kind;
      const child = Hives.spawn(scene, house);
      assert.truthy(child, kind + ' finds a legal seat');
      assert.eq(child.kind, enemy);
      assert.truthy(Combat.isEnemy(child));
      assert.eq(child._hiveId, house.id);
      scene.save.caught.push(child.id);
      scene.save = JSON.parse(JSON.stringify(scene.save));
      const replacement = Hives.spawn(scene, house);
      assert.eq(replacement.kind, enemy);
      assert.truthy(replacement.id !== child.id);
    });
  });
  test('hives: damage and destruction persist without changing wreck identity',()=>fixture(({scene:s,house:h})=>{
    assert.truthy(Hives.isActive(s.save,h));
    assert.eq(Hives.health(s.save,h),Hives.KINDS.mushroom.hp);
    assert.falsy(Hives.damage(s,h,25));
    s.save=JSON.parse(JSON.stringify(s.save));
    assert.eq(Hives.health(s.save,h),95);
    assert.truthy(Hives.damage(s,h,1000));
    assert.falsy(Hives.isActive(s.save,{...h}));
    assert.truthy(Houses.isHouseWreck(s.save,h));
    assert.eq(h.kind,'house');assert.eq(h.hive,'mushroom');
    assert.falsy(Hives.spawn(s,h));assert.falsy(Hives.damage(s,h,10));
    assert.falsy(s.save.restoredHouses,'destroying does not restore the building');
  }));
  test('hives: claimed and player-owned buildings never activate',()=>fixture(({scene:s,house:h})=>{
    s.save.starterShopId=h.id;assert.falsy(Hives.isActive(s.save,h));delete s.save.starterShopId;
    s.save.restoredHouses={[h.id]:'shop'};assert.falsy(Hives.isActive(s.save,h));delete s.save.restoredHouses;
    assert.falsy(Hives.isActive(s.save,{...h,placed:true}));
    assert.falsy(Hives.isActive(s.save,{...h,tier:11}));
  }));
  test('hives: prompt initial birth, regular interval births, four alive, killed members replaced',()=>fixture(({scene:s,house:h,entry:e})=>{
    const iv = Hives.KINDS.mushroom.intervalMs;
    Hives.tick(s,.1);advance(s,Hives.CONFIG.initialDelayMs - 100);assert.eq(e.creatures.length,0);
    advance(s,100);assert.eq(e.creatures.length,1);
    advance(s,iv * 3);assert.eq(e.creatures.length,4);
    advance(s,iv);assert.eq(e.creatures.length,4);
    const dead=e.creatures[0];s.save.caught.push(dead.id);dead._spent=true;
    advance(s,iv);assert.eq(e.creatures.length,5);assert.eq(Hives.living(s,h).length,4);
    assert.truthy(e.creatures.every(c=>c.kind==='mushroom_monster'&&c._hiveId===h.id&&!c._sharedId));
    assert.truthy(e.creatures.every(c=>c._spawnSource==='mushroom-hive'&&c._spawnOwner===h.id));
    assert.truthy(e.creatures[4].id!==dead.id,'new births never reuse saved defeat IDs');
    Hives.damage(s,h,1000);advance(s,iv * 2);assert.eq(e.creatures.length,5);
  }));
  test('hives: background, inactive floors and distant houses pause without catch-up waves',()=>fixture(({scene:s,entry:e})=>{
    const iv = Hives.KINDS.mushroom.intervalMs;
    Hives.tick(s,.1);advance(s,Hives.CONFIG.initialDelayMs);assert.eq(e.creatures.length,1);
    const hidden=document.hidden;document.hidden=true;
    try {advance(s,iv * 3);} finally {document.hidden=hidden;}
    s.depth=1;advance(s,iv * 3);s.depth=0;
    assert.eq(e.creatures.length,1);
    s.playerM={x:400,y:400};advance(s,iv * 3);s.playerM={x:52,y:52};
    advance(s,1000);assert.eq(e.creatures.length,1);
    advance(s,iv);assert.eq(e.creatures.length,2);
  }));
  test('hives: births obey shared terrain and live blocking gates',()=>fixture(({scene:s,house:h,entry:e})=>{
    e.grid.fill(WorldGen.T.WATER);assert.falsy(Hives.spawn(s,h));
    e.grid.fill(WorldGen.T.GRASS);s._cellBlocked=()=>true;assert.falsy(Hives.spawn(s,h));
    s._cellBlocked=()=>false;const child=Hives.spawn(s,h);assert.truthy(child);
    assert.truthy(child.x!==h.x||child.y!==h.y);
    const savedSerial=s.save.hives[h.id].serial;
    s.save=JSON.parse(JSON.stringify(s.save));e.creatures=[];
    const next=Hives.spawn(s,h);assert.truthy(next);assert.eq(s.save.hives[h.id].serial,savedSerial+1);
  }));
  test('hives: births leave clearance around the player at the first legal seat',()=>fixture(({scene:s,house:h})=>{
    s.playerM={x:44,y:44};
    const child=Hives.spawn(s,h);
    assert.truthy(child,'another legal seat is available');
    assert.truthy(Math.hypot(child.x-44,child.y-44)>=s.cellM*Hives.CONFIG.spawnClearanceCells,'a birth cannot overlap the player');
  }));
  test('street hives: a kiln beside Home spawns its fire slime outside the Home boundary', () => fixture(({ scene, house, entry }) => {
    house.hive = 'kiln';
    house.hiveRoll = 0;
    scene.save.starterCratesAt = { x: -50, y: 52 };
    HomeVariant.apply(scene, entry, 0, 0);
    assert.falsy(HomeVariant.contains(scene, house.x, house.y));
    assert.truthy(HomeVariant.contains(scene, 44, 44), 'the first candidate is inside Home');
    Hives.tick(scene, .1);
    advance(scene, Hives.CONFIG.initialDelayMs);
    assert.eq(entry.creatures.length, 1);
    const child = entry.creatures[0];
    assert.eq(child.kind, 'fire_slime');
    assert.truthy(HomeVariant.allows(scene, child), 'the kiln must choose another seat');
  }));
  test('street hives: a house surrounded by discarded cells waits for an allowed birth seat', () => fixture(({ scene, house, entry }) => {
    const N = entry.cellsPerEdge;
    entry.variantDiscarded = new Uint8Array(N * N).fill(1);
    entry.variantDiscarded[6 * N + 6] = 0;  // the house at (52,52)
    assert.falsy(HomeVariant.discardedAt(scene, house.x, house.y));
    assert.falsy(Hives.spawn(scene, house), 'no seat is available in the spawn radius');
    assert.eq(entry.creatures.length, 0);
    assert.falsy(scene.save.hives?.[house.id], 'a failed birth reserves no serial');
    entry.variantDiscarded[5 * N + 7] = 0;  // open the cell centred on (60,44)
    const child = Hives.spawn(scene, house);
    assert.truthy(child);
    assert.eq(child.x, 60);
    assert.eq(child.y, 44);
    assert.eq(scene.save.hives[house.id].serial, 1);
  }));
  test('hives: L3 goblin houses emit grunts, cap births and retain defeat state',()=>fixture(({scene:s,house:h,entry:e})=>{
    const iv = Hives.KINDS.goblin.intervalMs;
    h.hive='goblin';h.depth=3;s.depth=3;e.depth=3;
    e.grid.fill(WorldGen.T.CAVE_FLOOR);
    s.cellAt=()=>({loaded:true,type:WorldGen.T.CAVE_FLOOR});
    Hives.tick(s,.1);advance(s,Hives.CONFIG.initialDelayMs);
    assert.eq(e.creatures.length,1);
    assert.eq(e.creatures[0].kind,'goblin_runt');
    assert.eq(e.creatures[0].depth,3);
    advance(s,iv * 4);assert.eq(Hives.living(s,h).length,4);
    const dead=e.creatures[0];dead._spent=true;s.save.caught.push(dead.id);
    advance(s,iv);assert.eq(e.creatures.length,5);
    assert.truthy(e.creatures[4].id!==dead.id);
    assert.truthy(Hives.damage(s,h,1000));
    s.save=JSON.parse(JSON.stringify(s.save));
    advance(s,iv * 2);assert.eq(e.creatures.length,5);
    assert.falsy(Hives.isActive(s.save,{...h}));
  }));
  test('hives: underground births never leak across floors or catch up after returning',()=>fixture(({scene:s,house:h,entry:e})=>{
    const iv = Hives.KINDS.goblin.intervalMs;
    h.hive='goblin';h.depth=3;e.depth=3;
    e.grid.fill(WorldGen.T.CAVE_FLOOR);
    s.cellAt=()=>({loaded:true,type:WorldGen.T.CAVE_FLOOR});
    assert.falsy(Hives.spawn(s,h),'surface cannot birth from a cached underground hive');
    advance(s,iv * 2);assert.eq(e.creatures.length,0);
    s.depth=3;Hives.tick(s,.1);advance(s,500);assert.eq(e.creatures.length,0);
    s.depth=2;advance(s,iv * 2);assert.eq(e.creatures.length,0);
    s.depth=3;Hives.tick(s,.1);assert.eq(e.creatures.length,0,'no catch-up wave from floor 2');
    advance(s,500);assert.eq(e.creatures.length,1,'resumes paused floor-3 timer after leaving');
  }));
})();
