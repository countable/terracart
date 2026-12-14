(() => {
  test('enemy spawns: surface queries use declared terrain species instead of legacy affinity pools', () => {
    for (const biome of ['GRASS', 'FOREST', 'ROCK', 'SAND', 'FARMLAND', 'RESIDENTIAL', 'PARK', 'COMMERCIAL', 'INDUSTRIAL', 'WETLAND', 'ORCHARD', 'WATER', 'GOLF', 'PIER', 'ROCKY_GROUND']) {
      const pool = EnemySpawns.surfaceRows(biome);
      const declared = HabitatSpawns.densityRows('Terrain:' + biome).filter(r=>r.category==='enemy');
      assert.eq(pool.map(r=>r.id).sort().join(','),declared.map(r=>r.kind).sort().join(','),biome);
      for (const row of pool) assert.falsy(row.retired, biome + ': only active declared species');
    }
    assert.falsy(EnemySpawns.surfaceRows('ORCHARD').some(row => ['copper_plant', 'bat', 'spider'].includes(row.id)));
    assert.eq(EnemySpawns.surfaceRows('ORCHARD').map(row => row.id).join(','), 'farmer_goblin');
  });
  test('enemy spawns: ordinary landcover keeps its authored enemy families', () => {
    const pool = biome => EnemySpawns.surfaceRows(biome).map(row => row.id).sort().join(',');
    assert.eq(pool('FOREST'), 'boar,giant_bear,plant,spider');
    assert.eq(pool('ROCK'), 'skeleton,skeleton_soldier');
    assert.falsy(EnemyRoster.get('bat').surface, 'bats live underground only');
    assert.eq(pool('COMMERCIAL'), 'club_goblin,goblin,goblin_archer,sword_spirit,thief');
    assert.eq(pool('INDUSTRIAL'), 'ash_zombie,marsh_zombie,zombie');
    assert.eq(pool('FARMLAND'), 'farmer_goblin,snake', 'the snake lurks in the farm\'s long grass');
    assert.eq(pool('PARK'), 'plant', 'residual Park has its own signature while Nexus cells use their winning table');
    assert.eq(pool('RESIDENTIAL'), 'ogre,thief,zombie');
    assert.eq(pool('RESIDENTIAL'), EnemySpawns.surfaceRows('RESIDENTIAL', { nearMinorRoad: true }).map(row => row.id).sort().join(','), 'ordinary road proximity does not choose species');
    for (const kind of ['marsh_zombie', 'ash_zombie']) {
      assert.eq(EnemyRoster.get(kind).surface.time, 'night');
      assert.falsy(EnemySpawns.caveRows(3).some(row => row.id === kind), 'restored industrial variants do not expand cave pools');
    }
  });
  test('enemy spawns: real surface draws share identities across modes and honour saved defeats', () => {
    const body = SPAWN_IN_TILE_SRC.slice(0, SPAWN_IN_TILE_SRC.indexOf('    // (Starter-cow'));
    const generate = spawnPassFn(body + '\nreturn creatures;');
    const run = (mode, caught = []) => {
      const previous = Difficulty.mode();
      Difficulty.setMode(mode);
      try {
        const scene = Object.assign(new SceneCreatures(), { tileEdgeM: 640, save: { caught },
          startWorldM: { x: -5000, y: 0 }, _pestFreeZone: () => null });
        return generate.call(scene, { cellsPerEdge: 64, grid: new Array(4096).fill(WorldGen.T.GRASS), objects: [] }, 0, 0);
      } finally { Difficulty.setMode(previous); }
    };
    const easy = run('easy').filter(c => c._surfaceSpawn);
    const hard = run('hard').filter(c => c._surfaceSpawn);
    const signature = arr => arr.map(c => `${c.id}:${c.kind}:${c.x},${c.y}:${c.shiny}`).join('|');
    assert.gt(easy.length, 0, 'eligible cell rows supply the shared enemy population');
    assert.eq(new Set(easy.map(c => c.id)).size, easy.length, 'each species/cell request owns one identity');
    // Both modes share the same 1.5x landcover enemy draws.
    assert.eq(signature(easy), signature(hard), 'crow mode thinning cannot change subsequent enemy draws');
    const killed = easy[0].id;
    const after = run('easy', [killed]).filter(c => c._surfaceSpawn);
    assert.eq(signature(after), signature(easy.filter(c => c.id !== killed)), 'a kill suppresses only its own candidate');
  });
  test('enemy spawns: bounded caves never leak ghosts or undeclared giants', () => {
    for (let depth = 1; depth <= 12; depth++) {
      let giants = 0;
      for (let i = 0; i < 1000; i++) {
        const id = EnemySpawns.caveKind(depth, (i + 0.5) / 1000);
        const row = EnemyRoster.get(id);
        assert.truthy(row, `${id} is declared`);
        assert.gte(depth, row.cave.minDepth);
        if (row.cave.maxDepth != null) assert.lte(depth, row.cave.maxDepth);
        assert.falsy(row.attackType === 'touch');
        if (row.variantType === 'Giant') giants++;
      }
      assert.lte(giants, 50, `D${depth}: giants share at most five percent`);
    }
  });
  test('enemy spawns: the safe area — a foe too strong for its distance from Home is absent, never weakened', () => {
    const id = EnemySpawns.surfaceId(0, 0, 10, 10);
    const at = (kind, d) => ({ id, kind, x: d, y: 0, _surfaceSpawn: { x: d, y: 0, tx: 0, ty: 0, cx: 10, cy: 10 } });
    const scene = { save: {}, startWorldM: { x: 0, y: 0 }, _pestFreeZone: () => null };
    const near = at('goblin', 100);
    assert.falsy(EnemySpawns.surfaceActive(scene, near), 'a goblin seat by Home is empty for you');
    assert.falsy(Combat.isEnemy(near), 'and cannot be targeted');
    assert.eq(near.kind, 'goblin', 'never turned into anything else');
    assert.eq(near._hp, undefined, 'nor softened');
    assert.truthy(EnemySpawns.surfaceActive(scene, at('slime', 100)), 'a slime lives by Home');
    assert.falsy(EnemySpawns.surfaceActive(scene, at('skeleton', 100)), 'a T2 waits for 250 m');
    assert.truthy(EnemySpawns.surfaceActive(scene, at('skeleton', 500)), '…and is there from it');
    assert.falsy(EnemySpawns.surfaceActive(scene, at('goblin', 500)), 'a T3 waits for 750 m');
    assert.truthy(EnemySpawns.surfaceActive(scene, at('goblin', 1000)), '…and is there from it');
    assert.falsy(EnemySpawns.surfaceActive(scene, at('giant_skeleton', 1000)), 'a row\'s own minDistance binds too');
    const chaser = at('goblin', 1000);
    chaser.x = 0;
    assert.truthy(EnemySpawns.surfaceActive(scene, chaser), 'measured from the seat: a chaser does not vanish at the door');
    scene._pestFreeZone = () => ({ has: () => true });
    assert.falsy(EnemySpawns.surfaceActive(scene, at('slime', 1000)), 'the pest amnesty still hides every species');
  });
  test('enemy spawns: the safe area holds guards to the same bands, from the ruin', () => {
    const scene = { save: {}, startWorldM: { x: 0, y: 0 } };
    const guard = (kind, d) => ({ id: `lair_${kind}_${d}`, kind, x: d, y: 0, lair: 'L', lairX: d, lairY: 0 });
    assert.falsy(EnemySpawns.surfaceActive(scene, guard('goblin', 100)), 'a fort by Home stands empty');
    assert.falsy(EnemySpawns.surfaceActive(scene, guard('fire_slime', 100)), 'so does a tar yard (Fire Slime is T2)');
    assert.truthy(EnemySpawns.surfaceActive(scene, guard('fire_slime', 400)), 'from 250 m it is held');
    assert.truthy(EnemySpawns.surfaceActive(scene, guard('slime', 50)), 'a wreck\'s slimes stay');
    assert.eq(EnemySpawns.homeAllows('goblin', NaN), true, 'no Home, no safe area');
    assert.eq(typeof EnemySpawns.homeDemote, 'undefined', 'nothing is demoted any more');
  });
  test('enemy spawns: every foe the surface can hold has a distance from which it lives', () => {
    const kinds = new Set([...EnemyRoster.ROWS.filter(r => r.surface && !r.rareEncounter).map(r => r.id), 'fire_slime']);
    for (const ladder of Object.values(Lairs.KIND_ORDER)) for (const k of ladder) kinds.add(k);
    for (const kind of kinds) assert.truthy(EnemySpawns.homeAllows(kind, 5000), `${kind} lives somewhere`);
    assert.truthy(EnemySpawns.homeAllows('slime', 0), 'and something lives at Home');
    assert.eq(EnemySpawns.maxTierAt(0), 1); assert.eq(EnemySpawns.maxTierAt(300), 2); assert.eq(EnemySpawns.maxTierAt(900), 3);
  });
  test('enemy spawns: the easy quiet area stays on the starting fix before and after obtaining Home', () => {
    const previous = Difficulty.mode();
    const scene = { save: { starterCratesAt: { x: 0, y: 0 } }, startWorldM: { x: 1e6, y: 0 }, homeWorldPos: () => null };
    const guard = (kind, at) => ({ id: `g_${kind}_${at}`, kind, x: at, y: 0, lair: `L${at}`, lairX: at, lairY: 0 });
    const quietM = Difficulty.PROFILES.easy.quietHomeM;
    assert.gt(quietM, 0);
    try {
      Difficulty.setMode('easy');
      const near = guard('skeleton', quietM - 1);
      assert.falsy(EnemySpawns.surfaceActive(scene, near), 'a guard by Home is asleep for you (a T2 the safe area would allow at this distance)');
      assert.falsy(Combat.isEnemy(near), 'and cannot be targeted');
      assert.falsy(EnemySpawns.surfaceActive(scene, guard('giant_skeleton', 10)));
      assert.truthy(EnemySpawns.surfaceActive(scene, guard('slime', 100)), 'a wreck\'s slimes stay');
      assert.truthy(EnemySpawns.surfaceActive(scene, guard('skeleton', quietM + 1)), 'past the ring the fort is held');
      const chaser = guard('skeleton', quietM + 1);
      chaser.x = quietM - 20;
      assert.truthy(EnemySpawns.surfaceActive(scene, chaser), 'crossing the quiet radius during pursuit does not hide a guard');
      scene.homeWorldPos = () => ({ x: 1000, y: 0 });
      assert.falsy(EnemySpawns.surfaceActive(scene, guard('skeleton', 300)), 'repairing a distant Home keeps the original quiet area');
      assert.truthy(EnemySpawns.surfaceActive(scene, guard('skeleton', 1000)), 'the repaired Home does not acquire a second quiet area');
      Difficulty.setMode('hard');
      assert.truthy(EnemySpawns.surfaceActive(scene, guard('skeleton', 300)), 'hard has no quiet home');
    } finally { Difficulty.setMode(previous); }
  });
  test('enemy spawns: cave cell IDs encode depth, tile and cell', () => {
    assert.eq(EnemySpawns.caveId(4, -1, 2, 9, 12), 'enemy_cave_4_-1_2_9_12');
  });
})();

test('enemy spawns: Nexus ownership replaces ordinary landcover before species selection', () => {
  const entry = { cellsPerEdge: 1, grid: [WorldGen.T.GRASS], zone: { coverage: [1],
    anchors: [{ kind: 'grove', variant: 'mushroom_grove', key: 'grove_test' }] }, streetArea: [1] };
  const owner = HabitatSpawns.resolve(entry, 0);
  assert.eq(owner.zoneSlot, 1);
  assert.truthy(HabitatSpawns.enemyRows(owner.profile, owner.type).some(row => row.id === 'mushroom_monster'));
  assert.falsy(HabitatSpawns.enemyRows(owner.profile, owner.type).some(row => row.id === 'slime'));
});

test('enemy spawns: mini vampire bats are retired from enemy and spawn tables', () => {
  assert.eq(EnemyRoster.get('mini_vampire_bat'), null);
  assert.falsy(Combat.monster('mini_vampire_bat'));
  for (let depth = 1; depth <= 20; depth++) {
    assert.falsy(EnemySpawns.caveRows(depth).some(row => row.id === 'mini_vampire_bat'));
  }
  assert.truthy(EnemyRoster.get('vampire_bat'), 'regular vampire bats remain');
});

test('enemy spawns: evening busy-road suppression hides fixed fauna and enemy seats reversibly', () => {
  const daylight = Lighting.daylight, key = WorldGen.tileKey(321, 654), previous = WorldGen.tileCache.get(key);
  const roadClass = new Uint8Array(4); roadClass[0] = WorldGen.ROAD_CLASS_MAJOR_BUFFER;
  WorldGen.tileCache.set(key, { cellsPerEdge: 2, roadClass });
  const scene = { depth: 0, save: {}, startWorldM: { x: -5000, y: 0 }, _pestFreeZone: () => null };
  try {
    for (const [kind, metadata] of [['rabbit', '_habitatSpawn'], ['slime', '_surfaceSpawn']]) {
      const c = { id: `busy_${kind}`, kind, x: 5000, y: 5000,
        [metadata]: { tx: 321, ty: 654, cx: 0, cy: 0, x: 0, y: 0 } };
      Lighting.daylight = () => 1;
      assert.truthy(EnemySpawns.surfaceActive(scene, c));
      Lighting.daylight = () => .1;
      assert.falsy(EnemySpawns.surfaceActive(scene, c), 'evening suppresses the original seat even after movement');
      assert.truthy(c._busyRoadInactive);
      assert.eq(c.x, 5000); assert.eq(c.y, 5000, 'suppression does not relocate inhabitants');
      Lighting.daylight = () => 1;
      assert.truthy(EnemySpawns.surfaceActive(scene, c), 'daylight restores the same candidate');
      assert.falsy(c._busyRoadInactive);
      if (metadata === '_habitatSpawn') {
        c._surfaceInactive = true;
        Lighting.daylight = () => .1; EnemySpawns.surfaceActive(scene, c);
        Lighting.daylight = () => 1;
        assert.falsy(EnemySpawns.surfaceActive(scene, c), 'an unrelated fauna inactive reason survives the overlay');
      }
    }
    Lighting.daylight = () => .1;
    for (const extra of [{ pet: true }, { lair: 'guard' }, { summoned: true }]) {
      const c = { kind: 'rabbit', _habitatSpawn: { tx: 321, ty: 654, cx: 0, cy: 0 }, ...extra };
      assert.truthy(EnemySpawns.busyRoadAllows(scene, c));
    }
    assert.falsy(EnemySpawns.busyRoadAllows({ ...scene, depth: 1 }, {
      kind: 'rabbit', _habitatSpawn: { tx: 321, ty: 654, cx: 0, cy: 0 } }));
    assert.truthy(EnemySpawns.busyRoadAllows(scene, {
      kind: 'rabbit', _habitatSpawn: { tx: 321, ty: 654, cx: 1, cy: 0 } }), 'ordinary free ground stays active in evening');
  } finally {
    Lighting.daylight = daylight;
    if (previous) WorldGen.tileCache.set(key, previous); else WorldGen.tileCache.delete(key);
  }
});

test('enemy spawns: hard mode ambientSpawnStep spawns viewport-edge foes up to cap; easy does not', () => {
  const N = 32, cellM = 7, tileEdgeM = N * cellM;
  const oldCache = WorldGen.tileCache;
  const entry = {
    status: 'ready', _spawned: true, depth: 0, cellsPerEdge: N, tileEdgeM,
    grid: new Uint8Array(N * N).fill(WorldGen.T.GRASS),
    roadMask: new Uint8Array(N * N),
    creatures: [],
  };
  WorldGen.tileCache = new Map([[WorldGen.tileKey(0, 0), entry]]);
  try {
    const mkScene = mode => ({
      depth: 0, cellM, tileEdgeM, cellsPerTile: N,
      playerM: { x: 16 * cellM, y: 16 * cellM },
      startWorldM: { x: 0, y: 0 },
      homeWorldPos: () => ({ x: -5000, y: 0 }),
      save: { mode, energy: 100, caught: [], starterCratesAt: { x: -5000, y: 0 } },
      cellAt: () => ({ loaded: true, type: WorldGen.T.GRASS }),
    });
    const easyScene = mkScene(Difficulty.EASY);
    for (let i = 0; i < 200; i++) assert.eq(EnemySpawns.ambientSpawnStep(easyScene, 0.1, () => 0.2), null);
    assert.eq(entry.creatures.length, 0);

    const hardScene = mkScene(Difficulty.HARD);
    for (let i = 0; i < 120; i++) EnemySpawns.ambientSpawnStep(hardScene, 0.1, () => 0.2);
    assert.eq(entry.creatures.length, 1, 'hard mode spawns an ambient enemy after ambientSpawnMs');
    assert.truthy(entry.creatures[0]._ambient && entry.creatures[0]._provoked);
    for (let k = 0; k < 20; k++) {
      for (let i = 0; i < 100; i++) EnemySpawns.ambientSpawnStep(hardScene, 0.1, () => 0.2);
    }
    assert.eq(entry.creatures.length, Difficulty.PROFILES.hard.ambientSpawnCap, 'capped at ambientSpawnCap');

    // Indoors, unspawned tiles, and Arena/Sky depths never receive ambient spawns.
    entry.creatures.length = 0;
    hardScene.activeInterior = () => ({ id: 'home' });
    for (let i = 0; i < 120; i++) EnemySpawns.ambientSpawnStep(hardScene, 0.1, () => 0.2);
    assert.eq(entry.creatures.length, 0, 'blocked inside active interior');
    delete hardScene.activeInterior;

    entry._spawned = false;
    for (let i = 0; i < 120; i++) EnemySpawns.ambientSpawnStep(hardScene, 0.1, () => 0.2);
    assert.eq(entry.creatures.length, 0, 'blocked before entry._spawned completes');
    entry._spawned = true;

    hardScene.depth = WorldGen.ARENA_DEPTH;
    entry.depth = WorldGen.ARENA_DEPTH;
    for (let i = 0; i < 120; i++) EnemySpawns.ambientSpawnStep(hardScene, 0.1, () => 0.2);
    assert.eq(entry.creatures.length, 0, 'blocked in Arena depth');
  } finally {
    WorldGen.tileCache = oldCache;
  }
});
