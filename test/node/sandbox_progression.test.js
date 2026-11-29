test('sandbox progression: cave entrance stays clear with return stairs on L1 through L3', () => {
  const n = 160, tx = 13, ty = 17;
  const built = Sandbox.buildForTest({ cellsPerEdge: n, tx, ty });
  const key = WorldGen.tileKey(tx, ty), oldDepth = WorldGen.depth || 0;
  const previous = [];
  for (const depth of [0, 1, 2, 3]) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    const cache = WorldGen.tileCacheFor(depth), k = WorldGen.tileKey(tx + dx, ty + dy);
    previous.push({ cache, k, entry: cache.get(k) });
  }
  WorldGen.tileCacheFor(0).set(key, built.entry);
  try {
    Sandbox.installHazardFloorsForTest({ cellsPerTile: n, tileEdgeM: n * WorldGen.CELL_M }, tx, ty);
    const entrance = built.entry.objects.find(o => o._sandboxProbe === 'cave-entrance');
    assert.truthy(entrance, 'surface entrance exists');
    assert.eq(entrance.dir, 'down');
    assert.eq(SandboxDestinations.find('cave-entrance').sub, 'CAVE ENTRANCE');
    const treasures = [built.entry.treasure, ...built.entry.extraTreasures];
    assert.falsy(treasures.some(t => t.x === entrance.x && t.y === entrance.y), 'first tap reaches the stairs');
    const plaza = Sandbox.resolveDestination('plaza');
    const plazaX = tx * built.entry.tileEdgeM + (built.originIX + plaza.lx + .5) * built.cellM;
    const plazaY = ty * built.entry.tileEdgeM + (built.originIY + plaza.ly + .5) * built.cellM;
    assert.eq(built.entry.treasure.x, plazaX);
    assert.eq(built.entry.treasure.y, plazaY - built.cellM);
    assert.truthy(treasures.some(t => t.great && t.x === plazaX + built.cellM && t.y === plazaY - built.cellM));
    const flint = WorldGen.tileCacheFor(2).get(key).objects.find(o => o.rockMaterial === 'flint');
    const save = { brokenRocks: [flint.id, 'outside-rock'], foundTreasures: [built.entry.treasure.id, 'outside-treasure'] };
    const brokenRockSet = new Set(save.brokenRocks);
    Sandbox.resetFixtureProgress({ save, brokenRockSet }, built.entry);
    assert.eq(save.brokenRocks.join(), 'outside-rock', 'relaunch restores the L2 fixture');
    assert.eq([...brokenRockSet].join(), 'outside-rock', 'the live mining cache agrees');
    assert.eq(save.foundTreasures.join(), 'outside-treasure', 'the plaza treasure can be tried again');
    const ids = new Set([entrance.id]);
    for (const depth of [1, 2, 3]) {
      const floor = WorldGen.tileCacheFor(depth).get(key);
      assert.eq(floor.objects.some(o => o.rockMaterial === 'flint'), depth === 2, 'the mining lab occupies L2');
      const stairs = floor.objects.filter(o => o.kind === 'staircase');
      assert.eq(stairs.length, 1, 'one return path on each authored floor');
      const stair = stairs[0];
      assert.eq(stair.dir, 'up');
      assert.eq(stair.x, entrance.x, 'matching horizontal cell');
      assert.eq(stair.y, entrance.y, 'matching vertical cell');
      assert.eq(stair.depth, depth);
      assert.falsy(ids.has(stair.id), 'different floors keep distinct identities');
      ids.add(stair.id);
      const ix = Math.floor((stair.x - tx * floor.tileEdgeM) / built.cellM);
      const iy = Math.floor((stair.y - ty * floor.tileEdgeM) / built.cellM);
      assert.eq(floor.grid[iy * n + ix], WorldGen.T.CAVE_FLOOR, 'landing is walkable');
      assert.truthy(DungeonProgression.canUseDescent({}, depth, depth - 1, 'stairs'), 'return always allowed');
    }
    assert.falsy(DungeonProgression.canUseDescent({}, 1, 2, 'stairs'), 'fixture respects live L1 stair restriction');
    assert.truthy(DungeonProgression.canUseDescent({}, 1, 2, 'rope'), 'rope exercises ordinary L1 descent');
  } finally {
    for (const { cache, k, entry } of previous) {
      if (entry) cache.set(k, entry); else cache.delete(k);
    }
    WorldGen.setDepth(oldDepth);
  }
});
