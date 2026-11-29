(function () {
  function world(run) {
    const N = 32, edge = N * 7, cache = WorldGen.tileCache, prior = new Map(cache);
    const entry = { _spawned: true, tileEdgeM: edge, cellsPerEdge: N, creatures: [], objects: [],
      grid: new Uint8Array(N * N).fill(WorldGen.T.GRASS), gameplayTiers: new Uint8Array(N * N).fill(1),
      _spawnOpts: { occupied: new Set(Array.from({length: N * N}, (_, i) => i)) } };
    const scene = { depth: 0, cellM: 7, tileEdgeM: edge, cellsPerTile: N, save: { caught: [] } };
    cache.clear(); cache.set(WorldGen.tileKey(0, 0), entry);
    try { run(scene, entry); } finally { cache.clear(); for (const [key, value] of prior) cache.set(key, value); }
  }
  test('live creature placement: props permit births, solid terrain and living reservations do not', () => world((scene, entry) => {
    const point = { kind: 'goblin', id: 'triggered', x: 108.5, y: 108.5 };
    entry.objects.push({ kind: 'chest', x: point.x, y: point.y });
    const legal = () => CreatureSpawns.canPlaceAt(scene, entry, point.x, point.y, point.kind, { id: point.id, clearance: 7 });
    assert.truthy(legal());
    entry.creatures.push({ ...point, id: 'other' }); assert.falsy(legal());
    scene.save.caught.push('other'); assert.truthy(legal(), 'defeated creatures follow the controller liveness policy');
    assert.truthy(CreatureSpawns.register(entry, point)); assert.falsy(legal());
    assert.eq(CreatureSpawns.register(entry, { ...point }), null, 'same identity cannot be committed twice');
    assert.eq(entry.creatures.length, 2);
    entry.creatures = []; entry.objects[0].pushable = true; assert.falsy(legal());
    entry.objects = []; entry.grid[15 * 32 + 15] = WorldGen.T.CAVE_WALL; assert.falsy(legal());
    assert.falsy(CreatureSpawns.canPlaceAt(scene, null, point.x, point.y, point.kind));
  }));
  test('guildhall bounties: daily kill quests ride the Quests lane without spawning a separate pack', () => world((scene, entry) => {
    assert.falsy(/_spawnGuildBounty|GUILD_BOUNTY_LEDGER/.test(ALL_SRC['scene_venues.js']), 'the retired pack spawner is gone');
    const hall = { id: 'hall-1' };
    const q = Macros.acceptGuildQuest(scene.save, hall);
    assert.truthy(q && q.verb === 'kill' && q.need === 1, 'posts a standard kill quest');
    assert.eq(entry.creatures.length, 0, 'accepting a bounty spawns no extra pack');
    assert.truthy(Quests.onKill(scene.save, q.target), 'kills anywhere on the map advance the quest');
    const claimed = Macros.claimGuildQuest(scene.save, hall);
    assert.truthy(claimed && claimed.reward > 0, 'completed quest pays out');
    assert.eq(Macros.claimGuildQuest(scene.save, hall), null, 'cannot claim the same daily bounty twice');
  }));
})();
