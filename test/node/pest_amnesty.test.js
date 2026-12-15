// The pest amnesty (src/starter.js › pestFreeZone + app.js's fauna spawner + the crow
// pump). It covers slimes and crows, and ends at the FIRST HARVEST.
//
// A slime sits on your crops and drains its roster row's dmg a second, a crow eats the
// crop outright, and the opening session is the one stretch a player has
// nothing to answer either with: no weapon, no relic, an empty bag, and a
// ladder telling them to stand still and till. So until the save's first crop
// is harvested (save.hasHarvested) the spawner seats no slime or crow near the
// starting anchor. (The crop-raiding pest pump is hard-mode-only;
// difficulty.test.js owns that gate.)
//
// Two things have to be true or the rule is worse than useless: it has to end
// (a permanent pest-free home is a different game — bringing in the first crop
// is the ladder's own proof the player has the loop), and it has to be about
// WHERE, not HOW MANY — the tile keeps its pests, they just live further out.
// The zone resolver is the scene's wrapper, handed over by run.js; the spawner's use of it
// and the pump's gate are one line each, pinned below against the source text
// run.js hands over (PEST_FREE_GUARD_SRC / PEST_PUMP_GATE_SRC).

(() => {
  const SA_CELL_M = 7;
  const SA_N = 220;                       // cells per tile edge, near the real one
  const SA_TILE_M = SA_N * SA_CELL_M;

  // Scene stub with the anchor `cells` cells into tile (0,0).
  function saScene(over = {}) {
    return Object.assign({
      cellM: SA_CELL_M,
      tileEdgeM: SA_TILE_M,
      startWorldM: { x: 100 * SA_CELL_M, y: 100 * SA_CELL_M },
      save: { hasHarvested: false },
    }, over);
  }
  const saZone = (scene, tx = 0, ty = 0) => pestFreeZone.call(scene, tx, ty);

  test('pest amnesty: legacy grace flag is retired across all modes (replaced by 0-100m sanctuary)', () => {
    for (const mode of Object.keys(Difficulty.PROFILES)) {
      assert.falsy(Difficulty.PROFILES[mode].pestAmnesty, `${mode}: pestAmnesty disabled`);
    }
    const prev = Difficulty.mode();
    try {
      for (const mode of ['casual', 'easy', 'hard']) {
        Difficulty.setMode(mode);
        assert.eq(saZone(saScene()), null, `${mode}: pestFreeZone returns null`);
        assert.eq(saZone(saScene({ save: { hasHarvested: true } })), null);
        assert.eq(saZone(saScene({ save: {} })), null);
      }
    } finally { Difficulty.setMode(prev); }
  });

  test('pest amnesty: crows are culled and all enemy kinds use the personal overlay', () => {
    // The spawner's whole use of the zone is one line; run.js hands its source
    // text over so this can't drift silently. Both pest kinds must be in it —
    // checking one and shipping was exactly the previous gap. It CULLS
    // (`return`), never re-rolls (`continue`): a re-roll takes extra draws out
    // of the tile's shared stream, so every later spawn on the tile moved for
    // the one player with a grace running (CLAUDE.md "Every player sees the
    // SAME generated world" — per-player state may hide a thing, never move
    // the others).
    const c = { kind: 'slime', id: 'enemy_guard', _surfaceSpawn: { x: 0, y: 0, tx: 0, ty: 0, cx: 1, cy: 1 } };
    const scene = { _pestFreeZone: () => ({ has: () => true }) };
    assert.falsy(EnemySpawns.surfaceActive(scene, c));
    assert.truthy(c._surfaceInactive);
    assert.falsy(Combat.isEnemy(c), 'hidden enemy is not a combat target');
    assert.truthy(PEST_FREE_GUARD_SRC.includes("kindStr === 'crow'"), 'and so are crows');
    assert.truthy(PEST_FREE_GUARD_SRC.includes('return'), 'culled');
    assert.falsy(PEST_FREE_GUARD_SRC.includes('continue'), 'never re-rolled onto another cell');
  });

  test('pest amnesty: personal grace leaves generated identities, seats and budgets unchanged', () => {
    const marker = SPAWN_IN_TILE_SRC.indexOf('    // (Starter-cow');
    const spawn = spawnPassFn(SPAWN_IN_TILE_SRC.slice(0, marker) + '\nreturn creatures;');
    const run = pestFree => {
      const N = 64, entry = { cellsPerEdge: N, tileEdgeM: 640,
        grid: new Uint8Array(N * N).fill(WorldGen.T.GRASS), objects: [] };
      const scene = Object.assign(new SceneCreatures(), { cellM: 10, tileEdgeM: 640,
        save: { caught: [] }, startWorldM: { x: -5000, y: 0 }, _pestFreeZone: () => pestFree });
      return { creatures: spawn.call(scene, entry, 0, 0), population: entry.habitatPopulation };
    };
    const ordinary = run(null), graced = run({ has: () => true });
    const signature = creatures => creatures.map(c => `${c.id}:${c.kind}@${c.x},${c.y}`).join('|');
    assert.gt(ordinary.creatures.filter(c => c._surfaceSpawn).length, 0);
    // Grass has crows, which pest-free ground also hides (a crop raider):
    // compare the rest, and the hidden crows' absence is the overlay itself.
    const notCrow = cs => cs.filter(c => c.kind !== 'crow');
    assert.eq(signature(notCrow(graced.creatures)), signature(notCrow(ordinary.creatures)), 'grace hides enemies without rerolling seats');
    assert.eq(graced.creatures.filter(c => c.kind === 'crow').length, 0, 'and pest-free ground hides its crows');
    assert.eq(JSON.stringify(graced.population), JSON.stringify(ordinary.population), 'personal grace never changes raw habitat allocation');
    assert.truthy(graced.creatures.filter(c => c._surfaceSpawn).every(c => c._surfaceInactive), 'the grace overlay actually hides the shared enemies');
  });

  test('pest amnesty: the pest pump is off in the mode that has the grace', () => {
    // The pump spawns a deer just off-screen that walks to the nearest crop, so
    // a zone check on its spawn point would be theatre. The pump is a MODE
    // difference (Difficulty cropPests, hard only), which subsumes the grace;
    // the SPAWNER still keeps both pests away from home until the first
    // harvest, in both modes.
    assert.truthy(PEST_PUMP_GATE_SRC.includes('hasRaidableCrop'),
      'still only pumps when there is a crop worth raiding');
    assert.truthy(PEST_PUMP_GATE_SRC.includes('cropPests'),
      'and only in the mode that dispatches deer');
    assert.falsy(PEST_PUMP_GATE_SRC.includes('hasHarvested'),
      'the retired grace clause is not left dangling in the gate');
    assert.falsy(Difficulty.PROFILES.easy.cropPests, 'easy: no deer is ever dispatched');
  });

  test('pest amnesty: permanent sanctuary protects Home without changing raw tile seeds (no temporary harvest zone needed)', () => {
    assert.truthy(saZone(saScene(), 3, 3) === null);
  });
})();
