(function () {
  const temple = { id: 'temple', kind: 'temple', x: 15, y: 15, tier: 12, templeZone: 'park' };
  function tile(mask) {
    return { status: 'ready', _spawned: true, cellsPerEdge: 3,
      zone: { anchors: [{ key: 'park' }], coverage: Uint8Array.from(mask || [0, 0, 0, 0, 1, 0, 0, 0, 0]) },
      creatures: [] };
  }
  function fixture(entry = tile()) { return new Map([[WorldGen.tileKey(0, 0), entry]]); }
  function state(cache, save = {}) { return Temples.status(save, temple, { tileCache: cache, tileEdgeM: 30 }); }
  test('temple: clear requires fully loaded and spawned park coverage', () => {
    const entry = tile(), cache = fixture(entry);
    assert.eq(state(cache).ready, true);
    entry._spawned = false;
    assert.eq(state(cache).ready, false);
    entry._spawned = true;
    entry.zone.coverage[5] = 1;
    assert.eq(state(cache).ready, false, 'unloaded continuation does not mean no enemies');
    cache.set(WorldGen.tileKey(1, 0), tile([0, 0, 0, 1, 0, 0, 0, 0, 0]));
    assert.eq(state(cache).ready, true);
    delete cache.get(WorldGen.tileKey(1, 0)).zone;
    assert.eq(state(cache).ready, true, 'a spawned neighbour without zones ends the park');
  });
  test('temple: dormant enemies and chased residents count, fauna and caught enemies do not', () => {
    const entry = tile(), cache = fixture(entry);
    entry.creatures = [
      { id: 'foe', kind: 'slime', x: 15, y: 15, _surfaceInactive: true },
      { id: 'chased', kind: 'slime', x: 200, y: 200, lairX: 15, lairY: 15 },
      { id: 'deer', kind: 'deer', x: 15, y: 15 },
      { id: 'released_slime', kind: 'slime', x: 15, y: 15 },
    ];
    assert.eq(state(cache).remaining, 2);
    assert.eq(state(cache, { caught: ['foe', 'chased'] }).ready, true);
  });
  test('temple: starter-home exclusions do not block activation, temporary hiding does', () => {
    const entry = tile(), cache = fixture(entry);
    const treant = { id: 'treant', kind: 'treant', x: 15, y: 15,
      _surfaceSpawn: { x: 15, y: 15 } };
    const save = { starterCratesAt: { x: 15, y: 15 } };
    assert.falsy(EnemySpawns.surfaceActive({ save }, treant));
    entry.creatures = [treant];
    entry.templeEnemySites = [{ ...treant, _surfaceSpawn: { ...treant._surfaceSpawn } }];
    assert.eq(state(cache, save).remaining, 0, 'neither live bodies nor census sites resurrect absent foes');
    save.starterCratesAt = { x: -2000, y: 15 };
    treant.hidden = true;
    assert.eq(state(cache, save).remaining, 1, 'temporary inactivity/concealment still requires defeat');
  });
  test('temple: reconstructed guards respect starter and quiet-home exclusions', () => {
    const oldLairs = globalThis.Lairs, previous = Difficulty.mode();
    const entry = tile(), cache = fixture(entry);
    entry._spawnOpts = {};
    const guard = { id: 'guard', kind: 'treant', x: 15, y: 15,
      lair: 'ruin', lairX: 15, lairY: 15 };
    entry._lairIndex = { done: true, buckets: new Map([[0, [{ wx: 15, wy: 15, tier: 12 }]]]) };
    globalThis.Lairs = { ALWAYS_AWAKE_TIERS: new Set([12]), garrisonFor: () => [guard] };
    try {
      Difficulty.setMode('easy');
      const save = { starterCratesAt: { x: 15, y: 15 } };
      const scene = { save, homeWorldPos: () => ({ x: 15, y: 15 }) };
      const options = { tileCache: cache, tileEdgeM: 30, scene };
      assert.eq(Temples.status(save, temple, options).remaining, 0);
      scene.homeWorldPos = () => ({ x: -2000, y: 15 });
      assert.eq(Temples.status(save, temple, options).remaining, 0, 'the starting area survives a Home move');
      save.starterCratesAt = { x: -2000, y: 15 };
      assert.eq(Temples.status(save, temple, options).remaining, 1);
      assert.eq(guard._surfaceInactive, undefined, 'census eligibility does not mutate visibility');
    } finally { globalThis.Lairs = oldLairs; Difficulty.setMode(previous); }
  });
  test('temple: spirit awakening survives reload and shrine tap rewards once per park', () => {
    const oldCache = WorldGen.tileCache, oldGrant = grantTreasureRoll;
    WorldGen.tileCache = fixture();
    let grants = 0, modal;
    grantTreasureRoll = (scene, save, x, y, mark, context, opts) => {
      grants++;
      assert.eq(context, 'treasure:temple');
      assert.eq(opts.rollBonus, 1);
    };
    try {
      const save = {}, scene = { save, tileEdgeM: 30, flash() {}, showMessageModal(row) { modal = row; } };
      const ctx = { scene, save };
      Temples.interact(ctx, temple);
      assert.eq(grants, 0);
      assert.eq(Temples.isActive(save, temple), false);
      Temples.discoverSpirit(scene, temple);
      assert.eq(modal.body, `Shrine spirit discovered. The shrine begins to glow.\n\nCondition met: ${Temples.SPIRIT_CONDITION}`);
      assert.eq(grants, 0);
      assert.eq(Temples.isActive(save, temple), true);
      assert.eq(modal.art, 'temple_activated');
      const restored = JSON.parse(JSON.stringify(save));
      Temples.interact({ scene, save: restored }, { ...temple, id: 'other-temple' });
      assert.eq(grants, 1);
      Temples.interact({ scene, save: restored }, temple);
      assert.eq(grants, 1);
    } finally { WorldGen.tileCache = oldCache; grantTreasureRoll = oldGrant; }
  });
  test('temple: defeating the last authored enemy awakens without paying the gift', () => {
    const oldCache = WorldGen.tileCache;
    const entry = tile();
    entry.objects = [temple];
    entry.templeEnemySites = [{ id: 'foe', kind: 'slime', x: 15, y: 15 }];
    WorldGen.tileCache = fixture(entry);
    try {
      let stories = 0;
      const save = { caught: [] }, scene = { save, tileEdgeM: 30, showMessageModal() { stories++; } };
      Temples.observe(scene);
      assert.eq(Temples.isActive(save, temple), false);
      save.caught.push('foe');
      Temples.observe(scene);
      assert.eq(Temples.isActive(save, temple), true);
      assert.eq(save.temples.park.rewardClaimed, false);
      Temples.observe(scene);
      assert.eq(stories, 1);
    } finally { WorldGen.tileCache = oldCache; }
  });
  test('temple: an enemy-free park waits for its spirit and does not auto-activate', () => {
    const oldCache = WorldGen.tileCache;
    const entry = tile(); entry.objects = [temple];
    WorldGen.tileCache = fixture(entry);
    try {
      const save = {}, scene = { save, tileEdgeM: 30 };
      Temples.observe(scene);
      assert.eq(Temples.isActive(save, temple), false);
    } finally { WorldGen.tileCache = oldCache; }
  });
  test('temple: tier two magic-only roll cannot become gear, supply or higher-tier magic', () => {
    let seed = 123;
    const rng = () => ((seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296);
    for (let i = 0; i < 200; i++) {
      const reward = pickReward(Temples.CONTEXT, { inv: [] }, rng, { rollBonus: 1 });
      assert.eq(reward.kind, 'item');
      assert.eq(ITEM_BY_ID[reward.id].kind, 'magic');
      assert.eq(ITEM_BY_ID[reward.id].baseTier, 2);
    }
  });
  test('temple: activation owns its light independently of castle restoration', () => {
    assert.eq(isCastle(temple), false);
    assert.eq(isBuilding('temple'), false);
    assert.eq(Lighting.sourceKind({ save: {} }, temple), null);
    assert.eq(Lighting.sourceKind({ save: { temples: { park: { active: true } } } }, temple), 'temple');
  });
  test('temple: challengeText reports coverage, enemy count, hidden spirit, and null when active', () => {
    const oldCache = WorldGen.tileCache;
    const entry = tile();
    entry.objects = [temple];
    entry.templeEnemySites = [
      { id: 'foe1', kind: 'slime', x: 15, y: 15 },
      { id: 'foe2', kind: 'slime', x: 16, y: 15 },
    ];
    WorldGen.tileCache = fixture(entry);
    try {
      assert.eq(Temples.templeForZone('park', WorldGen.tileCache), temple);
      const save = { caught: [] };
      const two = Temples.challengeText(save, temple, { tileEdgeM: 30 });
      assert.eq(two.text, "Defeat the park's remaining enemies (2) to awaken the temple.");
      save.caught.push('foe1');
      const one = Temples.challengeText(save, temple, { tileEdgeM: 30 });
      assert.eq(one.text, "Defeat the park's remaining enemies (1) to awaken the temple.");
      entry.templeEnemySites = [];
      const spirit = Temples.challengeText({ caught: [] }, temple, { tileEdgeM: 30 });
      assert.eq(spirit.text, 'Seek the hidden spirit in this park to awaken the shrine.');
      const active = Temples.challengeText({ temples: { park: { active: true } } }, temple, { tileEdgeM: 30 });
      assert.eq(active.text, null);
      entry._spawned = false;
      const unexp = Temples.challengeText({ caught: [] }, temple, { tileEdgeM: 30 });
      assert.eq(unexp.text, 'Explore the whole park before awakening its temple.');
    } finally { WorldGen.tileCache = oldCache; }
  });
})();
