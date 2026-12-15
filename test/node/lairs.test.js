// DERELICT LAIRS — the hard-mode garrison nesting in an unclaimed ruin
// (src/lairs.js), plus the two places app.js has to meet it: the residency
// pass that wakes them and the one line in wanderCreatures that keeps them
// still.
//
// Four things this file exists to hold:
//
//   THE NUMBERS ARE DERIVED. A house 1, a fort 2, a castle 3 at t = 0
//   and a castle 10 at t = 1 are the ONLY authored figures; the ramp
//   between them and the other two tiers' ceilings fall out of the table. So
//   the tests re-derive rather than restate — a retuned TIER_GUARDS row moves
//   every figure here with it, and a fudge factor added inside the module
//   fails instead of quietly changing the curve.
//
//   A GARRISON BELONGS TO ITS BUILDING, NOT ITS TILE — NOR ITS PLAYER. It is
//   seeded from the footprint's own key (tile + cell on the tile's own grid), so waking a ruin at any time, in any
//   order, from any tile build, hands back the same monsters. That is what
//   makes residency safe, and every "does it depend on X" test below is
//   checking that nothing has crept back into the seed.
//
//   THE WAKE RING HAS TO CLEAR EVERY OTHER RING. If a garrison could be woken
//   inside the sim bubble, the sprite cull or bow range, the player would
//   watch a ruin fill up — or shoot at one that was still empty.
//
//   THEY MUST STILL BITE. `immobile` cancels the movement step and nothing
//   else. The pin below is on the ORDER of the line in wanderCreatures: above
//   the leech and the monster attack it would make a garrison harmless.
(function () {

  // update()'s residency call is app.js's; spawnInTile and wanderCreatures
  // are the SceneCreatures mixin's (scene_creatures.js).
  const APP = SCENE_SRC;
  const CELL_M = 7;

  // ── The curve ────────────────────────────────────────────────────────────
  // `t` is the structure's OWN strength (a draw off its stream), never the
  // player's distance from Home.

  test('lairs: the named figures at t = 0 — house 1, fort 2, castle 3', () => {
    const at = (tier) => Lairs.capFor(tier, 0);
    assert.eq(at(9), Lairs.TIER_GUARDS[9], 'a wrecked house holds its figure');
    assert.eq(at(11), Lairs.TIER_GUARDS[11], 'a fort holds its figure');
    assert.eq(at(12), Lairs.TIER_GUARDS[12], 'a castle holds its figure');
    assert.eq(Lairs.TIER_GUARDS[9], 1, 'house: 1');
    assert.eq(Lairs.TIER_GUARDS[11], 2, 'fort: 2');
    assert.eq(Lairs.TIER_GUARDS[12], 3, 'castle: 3');
  });

  test('lairs: the strength ramp maxes at t = 1, and the ceiling is the castle', () => {
    assert.eq(Lairs.capFor(12, 1), Lairs.LAIR_MAX_PER_STRUCTURE,
      'a castle at full strength holds the ceiling');
    assert.eq(Lairs.LAIR_MAX_PER_STRUCTURE, 10, 'building garrisons stay small enough to approach');
    // Clamped, not extrapolated.
    assert.eq(Lairs.capFor(12, 4), Lairs.LAIR_MAX_PER_STRUCTURE, 't past 1 is the same as 1');
    assert.eq(Lairs.capFor(12, -1), Lairs.TIER_GUARDS[12], 't below 0 is the same as 0');
    for (const tier of Lairs.TIERS) {
      assert.eq(Lairs.capFor(tier, 1),
        Math.round(Lairs.TIER_GUARDS[tier] * Lairs.FAR_MUL),
        `tier ${tier} reaches its base times the one multiplier`);
    }
    assert.eq(Lairs.FAR_MUL, Lairs.LAIR_MAX_PER_STRUCTURE / Lairs.MAX_TIER_GUARDS,
      'FAR_MUL is derived from the ceiling and the table, never typed');
  });

  test('lairs: bigger is always more, stronger is always more', () => {
    for (let t = 0; t <= 1.0001; t += 0.02) {
      const house = Lairs.capFor(9, t);
      const fort = Lairs.capFor(11, t);
      const castle = Lairs.capFor(12, t);
      assert.gte(fort, house, `at t=${t.toFixed(2)} a fort is never lighter than a house`);
      assert.gte(castle, fort, `at t=${t.toFixed(2)} a castle is never lighter than a fort`);
      for (const tier of Lairs.TIERS) {
        assert.gte(Lairs.capFor(tier, t + 0.02), Lairs.capFor(tier, t),
          `tier ${tier} never thins out with strength`);
      }
    }
  });

  test('lairs: a tier the table does not name holds nothing', () => {
    for (const tier of [0, 5, 7, 10, 13, 99, undefined, null]) {
      assert.eq(Lairs.capFor(tier, 1), 0, `tier ${tier}: no lair`);
    }
  });

  // ── The Home nerf ────────────────────────────────────────────────────────
  // Home no longer multiplies a guard's HP or blow: it DEMOTES the guard, per
  // player, after generation (EnemySpawns.applyHomeDemotion —
  // enemy_spawns.test.js). What this module generates never sees Home.
  test('lairs: no Home multiplier is left on a guard\'s power', () => {
    Combat.registerMonsters(MONSTERS);
    assert.eq(typeof Combat.lairMul, 'undefined', 'the lairMul lane is gone');
    assert.eq(Combat.powerMul({ kind: 'goblin', id: 'g', lairMul: 0.5 }), 1, 'a stray stamp is ignored');
    assert.eq(Combat.powerMul({ kind: 'goblin', id: 'g', shiny: true }), Combat.ELITE_MUL, 'the elite is the one factor');
    assert.eq(Lairs.lairMulFor, undefined, 'and lairs.js computes none');
  });

  // ── The roll ─────────────────────────────────────────────────────────────

  test('lairs: the roll never exceeds the cap and never empties a lair', () => {
    const rng = WorldGen.makeRng(12345);
    for (let cap = 1; cap <= Lairs.LAIR_MAX_PER_STRUCTURE; cap++) {
      for (let i = 0; i < 200; i++) {
        const n = Lairs.countFor(cap, rng);
        assert.lte(n, cap, `cap ${cap}: rolled over the cap`);
        assert.gte(n, 1, `cap ${cap}: rolled an empty lair — a held ruin holds something`);
      }
    }
  });

  test('lairs: the small tiers are exact, the big ones vary', () => {
    const rng = WorldGen.makeRng(999);
    const seen = (cap) => {
      const s = new Set();
      for (let i = 0; i < 400; i++) s.add(Lairs.countFor(cap, rng));
      return s;
    };
    // "A house has 1, a fort has 2" is a promise, not an average.
    assert.eq([...seen(1)].join(), '1', 'a house always holds exactly one');
    assert.eq([...seen(2)].join(), '2', 'a fort always holds exactly two');
    const castle = seen(3);
    assert.truthy(castle.has(3), 'a castle can hold its full three');
    assert.truthy(castle.size > 1, 'and is not a fixed number either');
    const maxed = seen(Lairs.LAIR_MAX_PER_STRUCTURE);
    assert.truthy(maxed.has(Lairs.LAIR_MAX_PER_STRUCTURE), 'the ceiling is reachable');
    assert.truthy(maxed.size >= 4, 'a maxed lair is a range, not a constant');
  });

  test('lairs: countFor takes exactly one draw, whatever the cap', () => {
    for (const cap of [1, 2, 3, 8, Lairs.LAIR_MAX_PER_STRUCTURE]) {
      let draws = 0;
      const rng = () => { draws++; return 0.5; };
      Lairs.countFor(cap, rng);
      assert.lte(draws, 1, `cap ${cap}: countFor drew more than once`);
    }
  });

  // ── What is in it ────────────────────────────────────────────────────────

  test('lairs: every kind on every ladder is a registered enemy', () => {
    // A guard that is not an enemy is furniture: nothing may auto-fire at it,
    // it lands no hit, and Combat gives it no HP pool. The registration is the
    // one thing that makes a kind hostile everywhere at once (CLAUDE.md).
    // Re-register the REAL table: combat.test.js swaps in a synthetic one and
    // test order across the suite is not ours to depend on.
    Combat.registerMonsters(MONSTERS);
    for (const tier of Object.keys(Lairs.KIND_LADDER)) {
      for (const row of Lairs.KIND_LADDER[tier]) {
        assert.truthy(Combat.isEnemy({ kind: row.kind, id: `x_${row.kind}` }),
          `tier ${tier}: ${row.kind} is not a registered enemy`);
        assert.gt(Combat.creatureMaxHp(row.kind), 0, `${row.kind} has no HP pool`);
      }
    }
  });

  test('lairs: every tier that holds a garrison has a ladder, and vice versa', () => {
    // Two tables, one fact. capFor answers "how many" off TIER_GUARDS and
    // kindFor answers "of what" off KIND_ORDER; a tier in one and not the
    // other is either a garrison of nothing or a ladder nobody climbs.
    assert.eq(Object.keys(Lairs.TIER_GUARDS).sort().join(),
              Object.keys(Lairs.KIND_ORDER).sort().join(),
              'TIER_GUARDS and KIND_ORDER name different tiers');
  });

  test('lairs: the tier picks the family — a wreck is infested, a fort or castle is HELD', () => {
    // The line this crossed deliberately: goblins are not loose in the fields,
    // they are inside a fortification. Every wreck on the map is still slimes,
    // which is what keeps a goblin a thing you walk INTO rather than past.
    const all = (tier) => Lairs.kindsAt(tier, 1);
    for (const k of all(9)) assert.truthy(/slime$/.test(k), `a wrecked house holds slimes, not ${k}`);
    for (const tier of [11, 12]) {
      const ks = all(tier);
      assert.truthy(ks.length > 0, `tier ${tier} holds something`);
      for (const k of ks) {
        assert.truthy(EnemyRoster.get(k).surface, `${k} is surface eligible`);
        assert.lte(EnemyRoster.get(k).tier, 3, `${k} obeys the ordinary surface cap`);
      }
    }
    // And the melee goblin comes before the archer, the same order the caves
    // introduce them in (MONSTERS.minDepth) — the ladder never runs backwards.
    for (const tier of [11, 12]) {
      const ks = all(tier);
      for (let i = 1; i < ks.length; i++) {
        assert.gte(MONSTERS[ks[i]].cave.minDepth, MONSTERS[ks[i - 1]].cave.minDepth,
          `tier ${tier}: ${ks[i]} is introduced shallower than ${ks[i - 1]}`);
      }
    }
  });

  test('lairs: each ladder escalates with strength, and a wreck starts with the known slime', () => {
    const near9 = Lairs.kindsAt(9, 0);
    assert.eq(near9.length, 1, 'a wreck at t = 0 holds one kind only');
    assert.eq(near9[0], 'slime', 'and it is the surface slime the player already knows');
    // A wreck never climbs past it: cave kinds stay in the cave.
    assert.eq(Lairs.kindsAt(9, 1).join(), 'slime', 'a wreck at full strength is still only the surface slime');
    for (const tier of Object.keys(Lairs.KIND_ORDER)) {
      const near = Lairs.kindsAt(tier, 0);
      assert.eq(near.length, 1, `tier ${tier}: t = 0 opens one rung`);
      if (Lairs.KIND_ORDER[tier].length > 1) {
        assert.truthy(Lairs.kindsAt(tier, 1).length > near.length,
          `tier ${tier}: the far end unlocks more`);
      }
      let prev = 0;
      for (let t = 0; t <= 1.0001; t += 0.05) {
        const n = Lairs.kindsAt(tier, Math.min(1, t)).length;
        assert.gte(n, prev, `tier ${tier}: the ladder shrank at t=${t.toFixed(2)}`);
        prev = n;
      }
    }
    // An unknown tier is not a crash and not a silent slime — it holds nothing,
    // which is the same answer capFor gives it.
    assert.eq(Lairs.kindsAt(3, 1).length, 0, 'a tier with no ladder holds nothing');
    const rng0 = WorldGen.makeRng(7);
    for (const tier of Object.keys(Lairs.KIND_ORDER)) {
      for (const t of [0, 0.5, 1]) {
        const allowed = new Set(Lairs.kindsAt(tier, t));
        for (let i = 0; i < 100; i++) {
          assert.truthy(allowed.has(Lairs.kindFor(tier, t, rng0)),
            `tier ${tier}, t=${t}: rolled a kind off the ladder`);
        }
      }
    }
  });

  test('lairs: the rungs are evenly spaced, not authored — and kindFor takes one draw', () => {
    // A ladder is its kinds in order; rung i of n unlocks at i/n. That
    // reproduces the thirds the slime ladder used to carry as literals and
    // gives the goblins their halves for free, so adding a kind re-spaces its
    // own ladder and touches nothing else.
    for (const [tier, kinds] of Object.entries(Lairs.KIND_ORDER)) {
      const rows = Lairs.KIND_LADDER[tier];
      assert.eq(rows.length, kinds.length, `tier ${tier}: a row per kind`);
      rows.forEach((row, i) => {
        assert.eq(row.kind, kinds[i], `tier ${tier}: rung ${i} is ${kinds[i]}`);
        assert.eq(row.minT, i / kinds.length, `tier ${tier}: rung ${i} unlocks at i/n`);
      });
    }
    // ONE draw whatever the ladder's length — garrisonFor's seat rolls sit
    // either side of this, so a second draw would shift every guard's seat.
    for (const tier of Object.keys(Lairs.KIND_ORDER)) {
      for (const t of [0, 0.5, 1]) {
        let draws = 0;
        Lairs.kindFor(tier, t, () => { draws++; return 0.5; });
        assert.eq(draws, 1, `tier ${tier}, t=${t}: kindFor did not take exactly one draw`);
      }
    }
  });

  test('lairs: no two rungs of one ladder are drawn the same', () => {
    // THE LADDER HAS TO BE VISIBLE. Until Sep 2026 the cave slime was the
    // surface slime's sheet drawn with no tint at all, so the first two rungs
    // of the wreck ladder were the same pixels: a player standing in front of
    // a ruin could not see that it held the tougher foe, and the escalation
    // existed only in the HP pool. Sheet AND tint both come off
    // SpriteLayout.CREATURE_ART, so this reads what the renderer draws.
    for (const [tier, kinds] of Object.entries(Lairs.KIND_ORDER)) {
      const seen = new Map();
      for (const kind of kinds) {
        const art = SpriteLayout.creatureArt(kind);
        assert.truthy(art, `${kind} has no CREATURE_ART row`);
        const look = `${SpriteLayout.creatureSheet(kind)}#${SpriteLayout.creatureTint(kind).toString(16)}`;
        assert.falsy(seen.has(look),
          `tier ${tier}: ${kind} is drawn exactly as ${seen.get(look)} — same sheet, same tint`);
        seen.set(look, kind);
      }
    }
    // The cave slime shares the surface slime's sheet and is told apart by its tint.
    assert.eq(SpriteLayout.creatureTint('slime'), 0xffffff);
    assert.eq(SpriteLayout.creatureTint('cave_slime'), SpriteLayout.CAVE_SLIME_TINT);
    assert.eq(SpriteLayout.creatureSheet('giant_cave_slime'), SpriteLayout.creatureSheet('cave_slime'));
    // The renderer must READ that, not branch on the kind.
    // (A burning body — `afire`, the `burning` row's tint — sits between
    // the ice and the body palette: it says something about the instance too.)
    // (A status that has JUST landed — `flick`, Combat.statusFlashTint —
    // flicks over all of them for the instant: it is the event, not a state.)
    assert.truthy(/s\.setTint\(flick != null \? flick : chilled \? FROZEN_TINT : afire \? Conditions\.DEFINITIONS\.burning\.tint : poisoned \? Conditions\.DEFINITIONS\.poison\.tint : pet && Number\.isFinite\(c\.tint\) \? c\.tint : npcArt \? npcArt\.tint : creatureTint\(c\.kind\)\)/
      .test(RENDER_SRC), 'render.js tints a creature from the table, not a blanket white');
    assert.truthy(/const visualKind = SL\.creatureVisualKind\(c\);/.test(RENDER_SRC),
      'SpriteLayout owns instance appearance selection');
    assert.truthy(/const baseSheet = npcArt \? npcArt\.sheet : creatureSheet\(visualKind\);/.test(RENDER_SRC),
      'and picks the monster sheet from the table, not an if-else chain');
  });

  // ── A synthetic tile, driven through the REAL isSpawnCell and makeRng ────

  const N = 40;                        // cells per edge (small, so tests are quick)
  const TILE_M = N * CELL_M;

  function mkEntry(shapes, opts = {}) {
    const grid = new Uint8Array(N * N);           // 0 = GRASS, walkable
    const roadMask = new Uint8Array(N * N);
    if (opts.roadCol != null) for (let y = 0; y < N; y++) roadMask[y * N + opts.roadCol] = 1;
    if (opts.water) for (const [x, y] of opts.water) grid[y * N + x] = 3;   // T.WATER
    return {
      grid, roadMask, cellsPerEdge: N, tileEdgeM: TILE_M,
      buildingShapes: shapes, creatures: [],
      _spawnOpts: { roadMask },      // what spawnInTile stashes for this pass
    };
  }

  // A square footprint of `sizeM` metres centred on the tile-local point.
  function mkShape(tier, cxM, cyM, sizeM, key) {
    const h = sizeM / 2;
    return {
      tier, areaM2: sizeM * sizeM, key: key || (tier === 12 ? 'citadel' : `k_${tier}_${Math.round(cxM)}_${Math.round(cyM)}`),
      ring: new Float32Array([cxM - h, cyM - h, cxM + h, cyM - h, cxM + h, cyM + h, cxM - h, cyM + h]),
    };
  }

  // Home far enough away that nothing on the tile is demoted (past every band).
  const FAR_HOME_M = 5000;
  const HOME = { x: -FAR_HOME_M, y: 0 };
  const CENTRE = { x: 20 * CELL_M, y: 20 * CELL_M };

  // Run one residency pass over a single-tile ring with the player at `at`.
  function step(entry, at, over = {}) {
    return Lairs.stepResidency([{ entry, tx: 0, ty: 0 }], Object.assign({
      cellM: CELL_M, tileEdgeM: TILE_M, playerM: at, homeM: HOME,
      isClaimed: () => false, isCitadelActive: () => true, caughtSet: new Set(),
    }, over));
  }
  const guardsOf = (entry) => entry.creatures.filter((c) => c.lair);

  // Does a structure of `tier` centred here actually ROLL HELD? Occupancy is
  // the first draw of the structure's own stream (garrisonFor), so a fixture
  // that just plants a wreck gets an empty ruin two times in three. This runs
  // the REAL roll — same key, same hash, same rng, same rate — so a fixture
  // built on it cannot drift from the shipping decision.
  const heldAt = (tier, cxM, cyM, thin) => {
    const sid = Lairs.structureKey(0, 0, Math.floor(cxM / CELL_M), Math.floor(cyM / CELL_M));
    return WorldGen.makeRng(Lairs.hashKey(sid))() < Lairs.occupancyFor(tier, thin);
  };
  // …and a shape of `tier` as near (cxM, cyM) as a HELD one gets: the centre is
  // walked a cell at a time until the roll says held. Tests about seating,
  // residency and the chase should not also be tests of a 1-in-3 coin.
  function mkHeldShape(tier, cxM, cyM, sizeM, key) {
    for (let i = 0; i < 60; i++) {
      const dx = ((i % 2) ? -1 : 1) * Math.ceil(i / 2) * CELL_M;
      if (heldAt(tier, cxM + dx, cyM)) return mkShape(tier, cxM + dx, cyM, sizeM, key);
    }
    throw new Error(`no held seat for tier ${tier} near ${cxM},${cyM}`);
  }
  // …and a held one that takes the PLAIN garrison rather than an authored
  // group (Lairs.GROUPS — guard_groups.test.js is theirs): the first three
  // draws of the structure's stream, as garrisonFor takes them (held?,
  // strength, group?).
  const plainAt = (tier, cxM, cyM) => {
    const sid = Lairs.structureKey(0, 0, Math.floor(cxM / CELL_M), Math.floor(cyM / CELL_M));
    const rng = WorldGen.makeRng(Lairs.hashKey(sid));
    if (rng() >= Lairs.occupancyFor(tier)) return false;
    const t = rng();
    return Lairs.groupFor(tier, t, rng, true) == null;
  };
  function mkPlainShape(tier, cxM, cyM, sizeM, key) {
    for (let i = 0; i < 80; i++) {
      const dx = ((i % 2) ? -1 : 1) * Math.ceil(i / 2) * CELL_M;
      if (plainAt(tier, cxM + dx, cyM)) return mkShape(tier, cxM + dx, cyM, sizeM, key);
    }
    throw new Error(`no plain held seat for tier ${tier} near ${cxM},${cyM}`);
  }

  test('lairs: only citadels have castle guards; houses and forts keep theirs', () => {
    const base = mkHeldShape(12, 20 * CELL_M, 20 * CELL_M, 5 * CELL_M);
    let bastionKey;
    for (let i = 0; i < 100; i++) {
      const key = `castle-bastion-fixture-${i}`;
      if (CastleStyles.variantFor(key) === 'bastion') { bastionKey = key; break; }
    }
    assert.truthy(bastionKey, 'fixture uses a real hashed owner identity');
    for (const key of ['citadel', 'ruin', 'archive', bastionKey]) {
      const shape = { ...base, key }, entry = mkEntry([shape]);
      const index = Lairs.buildIndex(entry, 0, 0, CELL_M, TILE_M);
      const cand = [...index.buckets.values()].flat()[0];
      assert.eq(cand.key, key, 'the footprint owner selects the family');
      const guards = Lairs.garrisonFor(entry, cand, { tileEdgeM: TILE_M, homeM: HOME });
      if (key === 'citadel') assert.gt(guards.length, 0, 'the same held site can wake a citadel');
      else {
        assert.eq(guards.length, 0, 'bastions never get the held-site guards');
        step(entry, CENTRE);
        assert.eq(guardsOf(entry).length, 0, 'residency also leaves the bastion empty');
      }
    }
    for (const tier of [9, 11]) {
      const shape = mkHeldShape(tier, 20 * CELL_M, 20 * CELL_M, 5 * CELL_M, bastionKey);
      const entry = mkEntry([shape]);
      const cand = [...Lairs.buildIndex(entry, 0, 0, CELL_M, TILE_M).buckets.values()].flat()[0];
      assert.gt(Lairs.garrisonFor(entry, cand, { tileEdgeM: TILE_M, homeM: HOME }).length, 0,
        `castle family policy does not change tier ${tier} guards`);
    }
  });

  test('lairs: dormant citadels never spawn or unlock before Fight, even on return', () => {
    const shape = mkHeldShape(12, CENTRE.x, CENTRE.y, 5 * CELL_M, 'citadel');
    const entry = mkEntry([shape]), save = {}, claimed = new Set();
    const opts = { isCitadelActive: key => Houses.citadelBattleActive(save, key),
      onCitadelCleared: key => claimed.add(key) };
    step(entry, CENTRE, opts);
    step(entry, { x: CENTRE.x + 1000, y: CENTRE.y }, opts);
    step(entry, CENTRE, opts);
    assert.eq(guardsOf(entry).length, 0);
    assert.falsy(entry._citadelGuards?.has('citadel'));
    assert.eq(claimed.size, 0);
    Houses.startCitadelBattle(save, 'citadel');
    step(entry, CENTRE, opts);
    assert.gt(guardsOf(entry).length, 0);
    const ids = guardsOf(entry).map(c => c.id).join();
    step(entry, CENTRE, opts);
    assert.eq(guardsOf(entry).map(c => c.id).join(), ids, 'no duplicate garrison');
    const reloaded = mkEntry([shape]), restored = JSON.parse(JSON.stringify(save));
    step(reloaded, CENTRE, { ...opts, isCitadelActive: key => Houses.citadelBattleActive(restored, key) });
    assert.eq(guardsOf(reloaded).map(c => c.id).join(), ids, 'accepted battle survives reload');
  });

  test('lairs: choosing Fight makes the citadel garrison visible near Home in both modes', () => {
    const previous = Difficulty.mode();
    try {
      for (const mode of [Difficulty.EASY, Difficulty.HARD]) {
        Difficulty.setMode(mode);
        const shape = mkHeldShape(12, CENTRE.x, CENTRE.y, 5 * CELL_M, 'citadel');
        const entry = mkEntry([shape]), save = {};
        const scene = { save, startWorldM: CENTRE, homeWorldPos: () => CENTRE };
        const opts = { homeM: CENTRE, isCitadelActive: key => Houses.citadelBattleActive(save, key) };
        step(entry, CENTRE, opts);
        assert.eq(guardsOf(entry).length, 0, 'the encounter stays opt-in');
        assert.truthy(Houses.startCitadelBattle(save, 'citadel'));
        step(entry, CENTRE, opts);
        const guards = guardsOf(entry);
        assert.gt(guards.length, 0, mode + ': the accepted encounter actually spawns');
        for (const guard of guards) {
          assert.eq(guard.castle, 'citadel');
          assert.truthy(EnemySpawns.surfaceActive(scene, guard), 'accepted guards reach renderer and AI');
          assert.falsy(guard._surfaceInactive);
          assert.truthy(Combat.isEnemy(guard), 'the visible guard can be fought');
        }
        const ordinary = { kind: 'skeleton', lair: 'ordinary', lairX: CENTRE.x, lairY: CENTRE.y };
        const checkAt = mode === Difficulty.HARD ? { ...ordinary, lairX: CENTRE.x + 150 } : ordinary;
        if (mode === Difficulty.HARD) {
          assert.truthy(EnemySpawns.surfaceActive(scene, ordinary), 'hard: <100m ambient guard demotes rather than hiding');
          assert.eq(ordinary.kind, 'goblin_runt');
          assert.falsy(EnemySpawns.surfaceActive(scene, checkAt), 'hard: 100-250m enforces regular T1 band');
        } else {
          assert.falsy(EnemySpawns.surfaceActive(scene, checkAt), 'ambient guards still respect 0-100m Home sanctuary');
        }
        assert.falsy(EnemySpawns.surfaceActive(scene, { ...checkAt, castle: 'another-citadel' }),
          'accepting one castle never enables a different castle');
        if (mode !== Difficulty.HARD) {
          save.citadelBattles.citadel.startedAt = Date.now() - Houses.CITADEL_BATTLE_MS;
          for (const guard of guards) assert.falsy(EnemySpawns.surfaceActive(scene, guard), 'expired battles lose the exception');
        }
      }
    } finally { Difficulty.setMode(previous); }
  });

  test('lairs: timed out citadels despawn descendants and restart with every guard healthy', () => {
    const shape = mkHeldShape(12, CENTRE.x, CENTRE.y, 5 * CELL_M, 'citadel');
    const entry = mkEntry([shape]), save = {}, now = 1000000;
    const hpMemo = new Map(), caughtSet = new Set();
    Houses.startCitadelBattle(save, 'citadel', now);
    const opts = { hpMemo, caughtSet,
      isCitadelActive: key => Houses.citadelBattleActive(save, key, now),
      onCitadelGenerated: (key, ids) => { save.citadelBattles[key].guardIds = ids; } };
    step(entry, CENTRE, opts);
    const original = guardsOf(entry).slice(), ids = original.map(c => c.id);
    assert.gt(ids.length, 0);
    caughtSet.add(ids[0]);
    hpMemo.set(ids[0], 1);
    const neighbour = { creatures: [{ id: 'child', castle: 'citadel', lair: original[0].lair },
      { id: 'other', lair: 'unrelated' }] };
    const restored = JSON.parse(JSON.stringify(save));
    assert.truthy(Houses.citadelBattleActive(restored, 'citadel', now + Houses.CITADEL_BATTLE_MS - 1));
    assert.falsy(Houses.citadelBattleActive(restored, 'citadel', now + Houses.CITADEL_BATTLE_MS));
    const expired = Houses.expireCitadelBattles(save, now + Houses.CITADEL_BATTLE_MS);
    assert.eq(expired.length, 1);
    Lairs.resetCitadel([entry, neighbour], 'citadel', expired[0].guardIds, hpMemo);
    for (const id of expired[0].guardIds) caughtSet.delete(id);
    assert.eq(guardsOf(entry).length, 0);
    assert.eq(neighbour.creatures.map(c => c.id).join(), 'other');
    assert.eq(hpMemo.size, 0);
    step(entry, CENTRE, opts);
    assert.eq(guardsOf(entry).length, 0, 'timeout leaves the gate dormant');
    Houses.startCitadelBattle(save, 'citadel', now);
    step(entry, CENTRE, opts);
    assert.eq(guardsOf(entry).map(c => c.id).join(), ids.join());
    assert.truthy(guardsOf(entry).every(c => c._hp !== 1));
    Houses.claimCastle(save, { castle: 'citadel' });
    assert.eq(Houses.expireCitadelBattles(save, now + Houses.CITADEL_BATTLE_MS).length, 0,
      'victory never resets');
    assert.truthy(Houses.isCastleClaimed(save, { castle: 'citadel' }));
  });

  test('lairs: citadel unlock waits for generation and every reachable guard defeat', () => {
    const shape = mkHeldShape(12, CENTRE.x, CENTRE.y, 5 * CELL_M, 'citadel');
    const entry = mkEntry([shape]), ring = [{ entry, tx: 0, ty: 0 }];
    const caughtSet = new Set(), claimed = new Set();
    const onCitadelCleared = key => claimed.add(key);
    Lairs.claimClearedCitadels(ring, caughtSet, onCitadelCleared);
    assert.eq(claimed.size, 0, 'unknown garrison does not unlock');
    step(entry, CENTRE, { caughtSet, onCitadelCleared, buildings: false });
    const guards = guardsOf(entry);
    assert.gt(guards.length, 1, 'citadel has a garrison even with other building lairs off');
    assert.eq(claimed.size, 0);
    for (const guard of guards.slice(1)) caughtSet.add(guard.id);
    Lairs.claimClearedCitadels(ring, caughtSet, onCitadelCleared);
    assert.eq(claimed.size, 0, 'one living member keeps the gate closed');
    caughtSet.add(guards[0].id);
    const child = { id: guards[0].id + '_s1', _splitRoot: guards[0].id };
    ring.push({ entry: { creatures: [child] } });
    Lairs.claimClearedCitadels(ring, caughtSet, onCitadelCleared);
    assert.eq(claimed.size, 0, 'living split offspring on another tile still guard the keep');
    caughtSet.add(child.id);
    const escort = { id: guards[0].id + '_summon_0', castle: 'citadel' };
    ring[1].entry.creatures.push(escort);
    Lairs.claimClearedCitadels(ring, caughtSet, onCitadelCleared);
    assert.eq(claimed.size, 0, 'summoned escorts also keep the gate closed');
    caughtSet.add(escort.id);
    Lairs.claimClearedCitadels(ring, caughtSet, onCitadelCleared);
    assert.truthy(claimed.has('citadel'));
    const reloaded = mkEntry([shape]);
    claimed.clear();
    step(reloaded, CENTRE, { caughtSet, onCitadelCleared });
    assert.truthy(claimed.has('citadel'), 'prior defeats survive reload');
    assert.eq(guardsOf(reloaded).length, 0);
  });

  test('lairs: blocked citadels open after generation; deferred ones stay sealed', () => {
    const shape = mkHeldShape(12, CENTRE.x, CENTRE.y, 5 * CELL_M, 'citadel');
    const entry = mkEntry([shape]);
    entry.grid.fill(3);
    const claimed = new Set(), onCitadelCleared = key => claimed.add(key);
    step(entry, CENTRE, { onCitadelCleared, liveMax: 0 });
    assert.eq(claimed.size, 0, 'live cap is not proof the garrison is empty');
    step(entry, CENTRE, { onCitadelCleared, homeM: null });
    assert.eq(claimed.size, 0, 'waiting for Home is not proof the garrison is empty');
    step(entry, CENTRE, { onCitadelCleared });
    assert.truthy(claimed.has('citadel'), 'unreachable seats cannot lock the castle forever');
  });

  test('lairs: rebuilt resident citadels recover their complete garrison before opening', () => {
    const shape = mkHeldShape(12, CENTRE.x, CENTRE.y, 5 * CELL_M, 'citadel');
    const original = mkEntry([shape]);
    step(original, CENTRE);
    const guards = guardsOf(original), entry = mkEntry([shape]);
    entry.creatures = guards.slice(0, 1);
    const caughtSet = new Set(guards.slice(1).map(g => g.id));
    const claimed = new Set(), onCitadelCleared = key => claimed.add(key);
    step(entry, CENTRE, { caughtSet, onCitadelCleared });
    assert.eq(claimed.size, 0);
    assert.eq(entry._citadelGuards.get('citadel').length, guards.length);
    caughtSet.add(guards[0].id);
    step(entry, CENTRE, { caughtSet, onCitadelCleared });
    assert.truthy(claimed.has('citadel'));
  });

  test('lairs: a building garrison is never rooted plants; a road variant may be', () => {
    assert.truthy(EnemyRoster.isRooted('plant'), 'the plant is rooted');
    assert.falsy(EnemyRoster.isRooted('spider'), 'the spider walks');
    const EH = EnemyHabitats, keep = EH.buildingKinds;
    const wake = (tier, family) => {
      const shape = mkPlainShape(tier, 20 * CELL_M, 20 * CELL_M, 4 * CELL_M);
      const c = [...Lairs.buildIndex({ buildingShapes: [shape] }, 0, 0, CELL_M, TILE_M).buckets.values()].flat()[0];
      EH.buildingKinds = () => family;
      try { return Lairs.garrisonFor(mkEntry([shape]), c, { tileEdgeM: TILE_M, homeM: HOME }); }
      finally { EH.buildingKinds = keep; }
    };
    for (const tier of Lairs.TIERS) {
      const gs = wake(tier, ['plant', 'spider']);
      assert.gt(gs.length, 0, `tier ${tier}: the building woke empty`);
      for (const g of gs) assert.falsy(EnemyRoster.isRooted(g.kind), `tier ${tier}: a building guard was a ${g.kind}`);
      // An all-rooted family falls back to the building's own ladder.
      for (const g of wake(tier, ['plant'])) assert.truthy(Lairs.KIND_ORDER[tier].includes(g.kind), `tier ${tier}: fell back to ${g.kind}`);
    }
    // The road variant's own stretch keeps its plants.
    assert.eq(StreetVariants.CREATURE_REQUEST_RULES.street_overgrown[0].kind, 'plant', 'ordinary street residents retain their rooted plants');
  });

  test('lairs: an excluded ring keeps its guards on the remaining legal seats', () => {
    const shape = mkPlainShape(9, CENTRE.x, CENTRE.y, 4 * CELL_M);
    const cand = [...Lairs.buildIndex({ buildingShapes: [shape] }, 0, 0, CELL_M, TILE_M).buckets.values()].flat()[0];
    const wake = e => Lairs.garrisonFor(e, cand, { tileEdgeM: TILE_M, homeM: HOME });
    const pristine = wake(mkEntry([shape]));
    assert.gt(pristine.length, 0);
    const e = mkEntry([shape]);
    const reasons = new Uint16Array(N * N).fill(WorldGen.SPAWN_WHY.RESTRICTED);
    e._spawnOpts.spawnWhy = reasons;
    // A small legal arc inside the declared building ring, deliberately
    // away from the ordinary polar seats. Exhaustive fallback must find it.
    const cells = [-1, 0, 1].map(dy => (cand.iy + dy) * N + cand.ix + 4);
    for (const cell of cells) reasons[cell] = 0;
    const out = wake(e);
    assert.eq(out.length, pristine.length);
    assert.eq(out[0].id, pristine[0].id);
    for (const g of out) {
      const cell = Math.floor(g.y / CELL_M) * N + Math.floor(g.x / CELL_M);
      assert.truthy(cells.includes(cell));
    }
    assert.eq(JSON.stringify(out), JSON.stringify(wake(e)));
    for (const cell of cells) reasons[cell] = WorldGen.SPAWN_WHY.RESTRICTED;
    assert.eq(wake(e).length, 0);
  });
  // ── The kerb buffer (Sep 2026 safety pass) ───────────────────────────────
  test('lairs: no guard of any lair seats inside the major roads\' kerb buffer (WorldGen.isSpawnCell at the guard\'s spawn class)', () => {
    const castle = mkHeldShape(12, 20 * CELL_M, 20 * CELL_M, 5 * CELL_M);
    const cand = () => Lairs.buildIndex({ buildingShapes: [castle] }, 0, 0, CELL_M, TILE_M);
    const wake = (entry) => {
      const idx = cand();
      const c = [...idx.buckets.values()].flat()[0];
      return Lairs.garrisonFor(entry, c, { tileEdgeM: TILE_M, homeM: HOME });
    };
    // No buffer: the garrison as it always was.
    const plain = mkEntry([castle]);
    const before = wake(plain);
    assert.gt(before.length, 1, 'the castle holds a garrison');
    // Paint the buffer over the castle's WEST half, carried on the spawn
    // options exactly as spawnInTile carries entry.roadClass.
    const rc = new Uint8Array(N * N);
    for (let y = 0; y < N; y++) for (let x = 0; x < 20; x++) rc[y * N + x] = WorldGen.ROAD_CLASS_MAJOR_BUFFER;
    const buf = mkEntry([castle]);
    buf._spawnOpts.roadClass = rc;
    const after = wake(buf);
    for (const g of after) {
      const ix = Math.floor(g.x / CELL_M), iy = Math.floor(g.y / CELL_M);
      assert.falsy(rc[iy * N + ix], `${g.id} is seated outside the kerb buffer`);
    }
    // The verdict changed, not the stream: the first guard, if its old seat
    // was already clear of the buffer, keeps it exactly.
    const g0 = before[0];
    if (!rc[Math.floor(g0.y / CELL_M) * N + Math.floor(g0.x / CELL_M)]) {
      assert.eq(`${after[0].id} ${after[0].x},${after[0].y}`, `${g0.id} ${g0.x},${g0.y}`, 'same guard, same seat');
    }
    // An entry whose options carry no roadClass reads the entry's own.
    const legacy = mkEntry([castle]);
    legacy.roadClass = rc;
    assert.eq(wake(legacy).map((g) => `${g.x},${g.y}`).join('|'), after.map((g) => `${g.x},${g.y}`).join('|'),
      'entry.roadClass is the same buffer');
    // All buffer: nobody is seated (dropped, never forced into it).
    const all = mkEntry([castle]);
    all._spawnOpts.roadClass = new Uint8Array(N * N).fill(WorldGen.ROAD_CLASS_MAJOR_BUFFER);
    assert.eq(wake(all).length, 0, 'a lair wholly inside the buffer seats no guard');
    assert.truthy(/root\.CreatureSpawns\.isSpawnCell\(genGrid, N, N, ix, iy, foeOpts, kind\)/.test(ALL_SRC['lairs.js']),
      'the generated-grid seat derives its shared policy from the actual guard kind');
  });

  test('lairs: a live-grid blocker drops its guard without moving the others', () => {
    const castle = mkHeldShape(12, CENTRE.x, CENTRE.y, 5 * CELL_M, 'citadel');
    const wake = (entry) => {
      const idx = Lairs.buildIndex(entry, 0, 0, CELL_M, TILE_M);
      const cand = [...idx.buckets.values()].flat()[0];
      return Lairs.garrisonFor(entry, cand, { tileEdgeM: TILE_M, homeM: HOME });
    };
    const generated = mkEntry([castle]);
    generated.baseGrid = generated.grid.slice();
    generated.genObjects = [];
    const before = wake(generated);
    assert.gt(before.length, 1, 'the castle needs several guards to prove later draws stay fixed');

    const seats = new Map();
    for (const guard of before) {
      const ix = Math.floor(guard.seatX / CELL_M), iy = Math.floor(guard.seatY / CELL_M);
      const key = iy * N + ix;
      seats.set(key, (seats.get(key) || 0) + 1);
    }
    const blocked = before.find((guard) => {
      const ix = Math.floor(guard.seatX / CELL_M), iy = Math.floor(guard.seatY / CELL_M);
      return seats.get(iy * N + ix) === 1;
    });
    assert.truthy(blocked, 'the fixture has no unique guard seat to block');
    const bx = Math.floor(blocked.seatX / CELL_M), by = Math.floor(blocked.seatY / CELL_M);

    const edited = mkEntry([castle]);
    edited.baseGrid = edited.grid.slice();
    edited.genObjects = [];
    edited.grid[by * N + bx] = WorldGen.T.WATER;
    const after = wake(edited);
    const sig = (guard) => `${guard.id}:${guard.kind}:${guard.seatX},${guard.seatY}`;
    const expected = before.filter((guard) => guard.id !== blocked.id).map(sig);
    assert.eq(after.map(sig).join('|'), expected.join('|'),
      'a player overlay rerolled or moved an unaffected guard');
    assert.eq(after.length, before.length - 1, 'the blocked seat did not drop exactly its guard');
  });

  // ── Is it held at all ────────────────────────────────────────────────────

  test('lairs: the odds a ruin is held are the tier\'s — castle, fort, wreck', () => {
    // The numbers the design states, read off the table the roll uses.
    assert.eq(Lairs.OCCUPANCY[12].rate, 0.95, 'a castle is nearly always held');
    assert.eq(Lairs.OCCUPANCY[11].rate, 2 / 3, 'a fort usually is');
    assert.eq(Lairs.OCCUPANCY[9].rate, 1 / 2, 'a wrecked house half the time');
    // Strictly ordered, and the wreck is the only one the tile budget may thin
    // — a castle in a city must not quietly become a 5% chance.
    assert.gt(Lairs.OCCUPANCY[12].rate, Lairs.OCCUPANCY[11].rate, 'castle over fort');
    assert.gt(Lairs.OCCUPANCY[11].rate, Lairs.OCCUPANCY[9].rate, 'fort over wreck');
    assert.truthy(Lairs.OCCUPANCY[9].thinned, 'the commons are what the budget thins');
    assert.falsy(Lairs.OCCUPANCY[11].thinned, 'a fort keeps its rate');
    assert.falsy(Lairs.OCCUPANCY[12].thinned, 'and so does a castle');
    // Every tier that holds a garrison has odds, and nothing else does.
    assert.eq(Object.keys(Lairs.OCCUPANCY).sort().join(),
              Object.keys(Lairs.TIER_GUARDS).sort().join(),
              'OCCUPANCY and TIER_GUARDS name different tiers');
    assert.eq(Lairs.occupancyFor(7, 1), 0, 'a tier that holds no lair is never held');
  });

  test('lairs: guard-eligible ruins retain their tier occupancy rate', () => {
    // The roll drives the shipping garrisonFor, not a reimplementation of it:
    // plant the same wreck at 600 different places and count how many hold.
    const far = { x: -FAR_HOME_M, y: 0 };
    const rateOf = (tier) => {
      let held = 0, n = 0;
      for (let i = 0; i < 600; i++) {
        const cx = (3 + (i % 30)) * CELL_M, cy = (3 + Math.floor(i / 30)) * CELL_M;
        const entry = mkEntry([mkShape(tier, cx, cy, CELL_M)]);
        const idx = Lairs.buildIndex(entry, 0, 0, CELL_M, TILE_M);
        const [cand] = [...idx.buckets.values()][0];
        cand.sid = Lairs.structureKey(cand.tx, cand.ty, cand.ix, cand.iy);
        // Intact bastions deliberately have no guards; occupancy still owns
        // the chance for the other families, independently of their palette.
        if (tier === 12 && !CastleStyles.get(cand.key).guards) {
          assert.eq(Lairs.garrisonFor(entry, cand, { tileEdgeM: TILE_M }).length, 0);
          continue;
        }
        n++;
        if (Lairs.garrisonFor(entry, cand, {
          cellM: CELL_M, tileEdgeM: TILE_M, homeM: far, caughtSet: new Set(),
        }).length) held++;
      }
      return held / n;
    };
    // Generous bands — this is a coin, not a constant. What it is defending is
    // that the rates are DIFFERENT and in the right order, not their decimals.
    const wreck = rateOf(9), fort = rateOf(11), castle = rateOf(12);
    assert.truthy(Math.abs(wreck - 1 / 2) < 0.08, `a wreck held ${wreck.toFixed(2)}, not ~1/2`);
    assert.truthy(Math.abs(fort - 2 / 3) < 0.08, `a fort held ${fort.toFixed(2)}, not ~2/3`);
    assert.gt(castle, 0.88, `a castle held only ${castle.toFixed(2)}`);
  });

  test('lairs: an empty ruin STAYS empty — the roll is the structure\'s own', () => {
    // The traps.js contract applied to the occupancy roll: a ruin that woke
    // empty must be empty on every later wake, every rebuild and every reload,
    // or a player who looked away would find it garrisoned when they looked
    // back. It is the first draw of the structure's own seeded stream, so
    // nothing outside the building can move it.
    let empty = null;
    for (let i = 0; i < 60 && !empty; i++) {
      const cx = (5 + i) * CELL_M;
      if (!heldAt(9, cx, 20 * CELL_M)) empty = cx;
    }
    assert.truthy(empty != null, 'no empty wreck in 60 tries — the roll is not rolling');
    const shape = mkShape(9, empty, 20 * CELL_M, CELL_M);
    const at = { x: empty, y: 20 * CELL_M };
    for (let pass = 0; pass < 3; pass++) {
      const entry = mkEntry([shape]);          // a fresh entry each time = a rebuild
      step(entry, at);
      step(entry, at);
      assert.eq(guardsOf(entry).length, 0, `pass ${pass}: the empty ruin filled up`);
    }
  });

  test('lairs: the same building holds the same garrison in EVERY playthrough', () => {
    // THERE IS NO WORLD SEED. A lair is seeded from hashKey(structureKey) and
    // structureKey is the tile plus the footprint centre's cell on that
    // tile's own grid — a
    // fact about a real building on a real map. Nothing about the save, the
    // session, the device or the order the tiles loaded reaches the stream, so
    // two players standing at the same ruin meet the same monsters, and one
    // player meets them again on a new save.
    assert.falsy(/save|Date|now\(|Math\.random/.test(Lairs.structureKey.toString()),
      'structureKey reached for something that is not the building');
    assert.falsy(/save|Date|now\(|Math\.random/.test(Lairs.hashKey.toString()),
      'hashKey reached for something that is not the key');
    // makeRng is a pure function of one integer — the same seed, the same
    // stream, forever.
    const a = WorldGen.makeRng(12345), b = WorldGen.makeRng(12345);
    for (let i = 0; i < 20; i++) assert.eq(a(), b(), 'makeRng is not deterministic');
    // And end to end: build the SAME ruin from two unrelated tile entries, in
    // opposite orders, with different neighbours, and read back the same
    // guards — kinds, ids and seats.
    const far = { x: -FAR_HOME_M, y: 0 };
    const target = mkHeldShape(12, CENTRE.x, CENTRE.y, 4 * CELL_M, 'citadel');
    const decoys = [
      mkShape(9, 6 * CELL_M, 6 * CELL_M, CELL_M),
      mkShape(11, 30 * CELL_M, 12 * CELL_M, 2 * CELL_M),
    ];
    const guardsFrom = (shapes) => {
      const entry = mkEntry(shapes);
      const idx = Lairs.buildIndex(entry, 0, 0, CELL_M, TILE_M);
      for (const bucket of idx.buckets.values()) {
        for (const cand of bucket) {
          cand.sid = Lairs.structureKey(cand.tx, cand.ty, cand.ix, cand.iy);
          if (cand.key !== 'citadel') continue;
          return Lairs.garrisonFor(entry, cand, {
            cellM: CELL_M, tileEdgeM: TILE_M, homeM: far, caughtSet: new Set(),
          }).map((g) => `${g.id}:${g.kind}:${g.seatX.toFixed(3)},${g.seatY.toFixed(3)}`);
        }
      }
      return null;
    };
    const first = guardsFrom([target, ...decoys]);
    const second = guardsFrom([...decoys.slice().reverse(), target]);
    assert.truthy(first && first.length, 'the target castle woke empty');
    assert.eq(first.join('|'), second.join('|'),
      'the same ruin handed back a different garrison on a differently-built tile');
  });

  // ── The same world for every player ──────────────────────────────────────

  // One ruin, seen from one save frame: a tile (tx, ty) of `edgeM` metres
  // with the tile's own N cells, the footprint at tile-local cell (fx, fy)
  // (fractional, so it scales with the frame), and a Home at `homeM`.
  // Returns every guard as its frame-free facts — id, kind, elite flag and
  // seat as a TILE-LOCAL CELL — plus the nerf it carries.
  function garrisonIn(edgeM, tx, ty, fx, fy, sizeCells, homeM) {
    const cM = edgeM / N;
    const entry = mkEntry([mkShape(12, fx * cM, fy * cM, sizeCells * cM, 'citadel')]);
    entry.tileEdgeM = edgeM;
    const idx = Lairs.buildIndex(entry, tx, ty, cM, edgeM);
    const [cand] = [...idx.buckets.values()][0];
    const ox = tx * edgeM, oy = ty * edgeM;
    const gs = Lairs.garrisonFor(entry, cand, {
      cellM: cM, tileEdgeM: edgeM, homeM, caughtSet: new Set(),
    });
    return {
      facts: gs.map((g) => `${g.id}:${g.kind}:${g.shiny ? 'elite' : 'plain'}:`
        + `${Math.floor((g.seatX - ox) / cM)},${Math.floor((g.seatY - oy) / cM)}`).join('|'),
      n: gs.length, elites: gs.filter((g) => g.shiny).length,
    };
  }

  test('lairs: easy wakes at most lairGuardMax guards of a garrison — the SAME first ones hard meets', () => {
    const prev = Difficulty.mode();
    try {
      const cap = Difficulty.PROFILES.easy.lairGuardMax;
      assert.eq(cap, 4, 'easy: four');
      assert.falsy(Difficulty.PROFILES.hard.lairGuardMax, 'hard: no cap');
      let found = null;
      Difficulty.setMode('hard');
      for (let fx = 8; fx < 60 && !found; fx += 3) for (let fy = 8; fy < 60 && !found; fy += 3) {
        const r = garrisonIn(TILE_M, 0, 0, fx, fy, 5, HOME);
        if (r.n > cap) found = { fx, fy, hard: r };
      }
      assert.truthy(found, 'the harness bites: some castle rolls more than cap on hard');
      Difficulty.setMode('easy');
      const easy = garrisonIn(TILE_M, 0, 0, found.fx, found.fy, 5, HOME);
      assert.eq(easy.n, cap, `easy wakes ${cap} of the ${found.hard.n}`);
      assert.eq(easy.facts, found.hard.facts.split('|').slice(0, cap).join('|'),
        'and they are the first ones of hard\'s garrison — same ids, kinds, elites and seats');
      // A garrison within cap is the same in both modes.
      Difficulty.setMode('hard');
      let small = null;
      for (let fx = 8; fx < 60 && !small; fx += 3) for (let fy = 8; fy < 60 && !small; fy += 3) {
        const r = garrisonIn(TILE_M, 0, 0, fx, fy, 5, HOME);
        if (r.n > 0 && r.n <= cap) small = { fx, fy, hard: r };
      }
      assert.truthy(small, 'the harness bites: some castle rolls <= cap on hard');
      Difficulty.setMode('easy');
      assert.eq(garrisonIn(TILE_M, 0, 0, small.fx, small.fy, 5, HOME).facts, small.hard.facts, 'nothing to trim, nothing changes');
    } finally { Difficulty.setMode(prev); }
  });

  test('lairs: the garrison is identical for any Home and any save frame', () => {
    // THE DETERMINISM PIN. Two players' saves project the world at different
    // latitudes (tileEdgeM differs) and live different distances from the
    // ruin — yet the tile's own grid (entry.cellsPerEdge) is the same, so
    // the garrison must be too: held or not, count, kinds, elites, seats.
    const TX = 1043, TY = -377;
    const frames = [280, 331.7];                       // metres per tile edge
    const homes = (edgeM) => [
      { x: TX * edgeM + 20 * edgeM / N, y: TY * edgeM + 20 * edgeM / N },   // on the doorstep
      { x: TX * edgeM - 5000, y: TY * edgeM },                              // five km off
    ];
    let checked = 0, withElite = 0;
    for (let k = 0; k < 40; k++) {
      const fx = 12.37 + (k % 8) * 2, fy = 11.61 + Math.floor(k / 8) * 3;
      const runs = [];
      for (const edgeM of frames) for (const h of homes(edgeM)) runs.push(garrisonIn(edgeM, TX, TY, fx, fy, 4, h));
      for (const r of runs) {
        assert.eq(r.facts, runs[0].facts, `ruin ${k}: the garrison differs between players`);
      }
      if (runs[0].n) checked++;
      if (runs[0].elites) withElite++;
      // Only the nerf differs: the doorstep Home softens, the far one does not.
    }
    assert.gt(checked, 20, 'too few of the fixture castles were held to prove anything');
    assert.gt(withElite, 0, 'no guard in 40 castles was an elite — the elite roll is not rolling');
  });

  test('lairs: a guard is an elite off its own id, the cave monsters\' way', () => {
    // Static: the elite flag is isShiny(id, SHINY_RATE.monster), a hash of the
    // stable id — never a roll, never hard-coded off. The wreck's surface
    // slime is never one (only a MONSTER can be an elite).
    let seen = 0;
    for (let k = 0; k < 60; k++) {
      const entry = mkEntry([mkShape(k % 2 ? 12 : 9, (8 + (k % 24)) * CELL_M, (8 + Math.floor(k / 24) * 8) * CELL_M, 2 * CELL_M)]);
      step(entry, { x: (8 + (k % 24)) * CELL_M, y: (8 + Math.floor(k / 24) * 8) * CELL_M });
      for (const g of guardsOf(entry)) {
        seen++;
        // An authored group's `elite` member is the one stamp that is not
        // the id's (Lairs.GROUPS — guard_groups.test.js).
        const authored = !!g.group && Lairs.expandGroup(g.group, k % 2 ? 12 : 9).some((m) => m.kind === g.kind && m.elite);
        const want = Combat.monster(g.kind).eliteEligible && (authored || isShiny(g.id, SHINY_RATE.monster));
        assert.eq(!!g.shiny, want, `${g.id} (${g.kind}): elite flag is not its id's`);
        if (Combat.monster(g.kind).variantType === 'Giant') assert.falsy(g.shiny, 'giants cannot be elites');
      }
    }
    assert.gt(seen, 10, 'the fixture woke too few guards');
  });

  test('lairs: the key is the tile plus the tile-grid cell, never frame metres', () => {
    assert.eq(Lairs.structureKey(3, -4, 17, 9), '3_-4_17_9', 'the key shape');
    // The same footprint under two frames lands on the same key.
    const key = (edgeM) => {
      const cM = edgeM / N;
      const entry = mkEntry([mkShape(12, 20.4 * cM, 7.2 * cM, 3 * cM)]);
      const idx = Lairs.buildIndex(entry, 9, 2, cM, edgeM);
      const [cand] = [...idx.buckets.values()][0];
      return Lairs.structureKey(cand.tx, cand.ty, cand.ix, cand.iy);
    };
    assert.eq(key(280), '9_2_20_7', 'the key reads the tile grid');
    assert.eq(key(412.9), key(280), 'a different frame moved the key');
    assert.eq(Lairs.tileCellM({ cellsPerEdge: 40 }, 400, 7), 10, 'the tile cell is tileEdgeM / cellsPerEdge');
  });

  // ── The per-tile budget ──────────────────────────────────────────────────

  test('lairs: a village is not thinned; a city is, and only its wrecks', () => {
    const wrecks = (n) => {
      const shapes = [];
      for (let i = 0; i < n; i++) shapes.push(mkShape(9, (i % 30) * CELL_M, Math.floor(i / 30) * CELL_M, CELL_M));
      return mkEntry(shapes);
    };
    // A village: 100 wrecks, 50 expected held — inside the budget, untouched.
    const village = wrecks(100);
    assert.eq(Lairs.tileThin(village).common, 1, 'a village should not be thinned');
    assert.eq(Lairs.occupancyFor(9, Lairs.tileThin(village)), 1 / 2,
      'and one house in two really is held there');
    // A city: 3000 wrecks, 1500 expected — thinned back to the ceiling.
    const city = wrecks(3000);
    const thin = Lairs.tileThin(city);
    assert.truthy(Math.abs(thin.common - 1 / 3) < 1e-9, 'a city tile keeps a third of its base odds');
    assert.truthy(Math.abs(3000 * Lairs.occupancyFor(9, thin) - Lairs.LAIR_MAX_PER_TILE) < 1e-6,
      'the thinned rate does not land on the ceiling');
    assert.eq(Lairs.LAIR_MAX_PER_TILE, 500, 'the ceiling is the figure the design named');
    // THE LANDMARKS ARE NOT THINNED. This is the whole reason the budget is
    // spent on the rare tiers first: scaling everything equally would make a
    // castle in a city a 5% chance, which is the opposite of what it promises.
    assert.eq(Lairs.occupancyFor(12, thin), Lairs.OCCUPANCY[12].rate, 'a castle in a city');
    assert.eq(Lairs.occupancyFor(11, thin), Lairs.OCCUPANCY[11].rate, 'a fort in a city');
    // Memoised on the entry — it is a fact about the tile, asked once per
    // structure that ever wakes.
    assert.eq(city._lairThin, thin, 'the factor is cached on the entry');
  });

  test('lairs: the budget is spent on the landmarks FIRST', () => {
    // 400 castles (380 expected) leave 120 of the 500 for 400 wrecks (200 expected).
    // The castles are paid in full and the wrecks take what is left — never
    // the other way round, and never both scaled equally, which is what would
    // quietly turn a castle into a coin flip on a busy tile.
    const shapes = [];
    for (let i = 0; i < 400; i++) shapes.push(mkShape(12, (i % 30) * CELL_M, Math.floor(i / 30) * CELL_M, CELL_M));
    for (let i = 0; i < 400; i++) shapes.push(mkShape(9, (i % 30) * CELL_M, (10 + Math.floor(i / 30)) * CELL_M, CELL_M));
    const entry = mkEntry(shapes);
    const thin = Lairs.tileThin(entry);
    assert.eq(thin.landmark, 1, 'the castles were scaled while there was still room');
    assert.eq(Lairs.occupancyFor(12, thin), Lairs.OCCUPANCY[12].rate, 'every castle keeps its odds');
    assert.lt(Lairs.occupancyFor(9, thin), Lairs.OCCUPANCY[9].rate, 'and the wrecks paid for it');
    assert.gt(Lairs.occupancyFor(9, thin), 0, 'but were not zeroed while there was room');
    assert.truthy(Math.abs(Lairs.tileHeldExpected(entry) - Lairs.LAIR_MAX_PER_TILE) < 1e-9,
      'and between them they land exactly on the ceiling');
  });

  test('lairs: the ceiling WINS — no composition of buildings can beat it', () => {
    // The cap is a hard ceiling, not a target: the tier odds decide who gets
    // the room, never whether the room can be exceeded. Swept over random
    // compositions rather than the two cases the author thought of.
    const rng = WorldGen.makeRng(20260907);
    for (let trial = 0; trial < 200; trial++) {
      const shapes = [];
      const n = 1 + Math.floor(rng() * 1000);
      for (let i = 0; i < n; i++) {
        const tier = Lairs.TIERS[Math.floor(rng() * Lairs.TIERS.length)];
        shapes.push(mkShape(tier, (i % 30) * CELL_M, Math.floor(i / 30) * CELL_M, CELL_M));
      }
      const entry = mkEntry(shapes);
      const held = Lairs.tileHeldExpected(entry);
      assert.lte(held, Lairs.LAIR_MAX_PER_TILE + 1e-9,
        `trial ${trial}: ${n} buildings expected ${held.toFixed(1)} held`);
    }
    // Including the pathological one: a tile of nothing but castles is over
    // budget on its landmarks alone, and they are scaled back onto the ceiling
    // rather than allowed through it.
    const castles = [];
    for (let i = 0; i < 800; i++) castles.push(mkShape(12, (i % 30) * CELL_M, Math.floor(i / 30) * CELL_M, CELL_M));
    const heavy = mkEntry(castles);
    assert.lt(Lairs.tileThin(heavy).landmark, 1, 'the landmarks were let through the ceiling');
    assert.truthy(Math.abs(Lairs.tileHeldExpected(heavy) - Lairs.LAIR_MAX_PER_TILE) < 1e-9,
      'and they do not land ON it either');
    // A tile inside its budget scales nothing at all.
    const few = mkEntry([mkShape(12, 0, 0, CELL_M), mkShape(9, 3 * CELL_M, 0, CELL_M)]);
    assert.eq(Lairs.tileThin(few).common, 1, 'a two-building tile is not thinned');
    assert.eq(Lairs.tileThin(few).landmark, 1, 'in either direction');
  });


  // ── The families, end to end ─────────────────────────────────────────────

  test('lairs: real buildings wake their tier family, with bugbears in citadels', () => {
    // The ladder tests above run kindsAt/kindFor directly; this one drives the
    // shipping wake for each tier so the tier actually REACHES the roll —
    // `cand.tier` comes off the footprint in indexChunk, and a garrison seeded
    // from the wrong one would still look right in every unit test above.
    const want = { 9: /slime$/, 11: /^goblin/, 12: /skeleton$/ };
    for (const tier of Lairs.TIERS) {
      // A HELD one, with the PLAIN garrison — a wreck is a 1-in-3 and this
      // test is about the ladder's families, not the authored groups.
      const shape = mkPlainShape(tier, CENTRE.x, CENTRE.y, 4 * CELL_M);
      const entry = mkEntry([shape]);
      step(entry, CENTRE);
      const guards = guardsOf(entry);
      assert.gt(guards.length, 0, `tier ${tier}: the ruin woke empty`);
      for (const g of guards) {
        const family = tier === 12 && CastleStyles.get(shape.key).id === 'citadel' ? /^bugbear$/ : want[tier];
        assert.truthy(family.test(g.kind),
          `tier ${tier}: woke a ${g.kind}`);
      }
    }
  });

  // ── The rings ────────────────────────────────────────────────────────────

  test('lairs: the wake ring clears the sim bubble, the sprite cull and bow range', () => {
    // Every number here is owned by another module. A garrison woken inside
    // any of these rings is one the player was already able to see or shoot.
    const cullCorner = (VIEW_CELLS / 2 + 1) * Math.SQRT2;      // render.js halfM box
    const bow = Combat.SHOT.bow.rangeCells;
    assert.gt(Lairs.LAIR_WAKE_CELLS, CREATURE_SIM_CELLS,
      'a guard could start thinking before it exists');
    assert.gt(Lairs.LAIR_WAKE_CELLS, cullCorner,
      'a guard could be woken inside the viewport — the player watches it appear');
    assert.gt(Lairs.LAIR_WAKE_CELLS, bow,
      'an arrow could reach a ruin that has not been woken yet');
    assert.gt(Lairs.LAIR_SLEEP_CELLS, Lairs.LAIR_WAKE_CELLS,
      'one ring instead of two would thrash a garrison on and off in place');
    // And the module agrees with this file about what it is clearing.
    assert.truthy(Lairs.assertRingsClear(CREATURE_SIM_CELLS, cullCorner, bow),
      'the module\'s own ring check disagrees with the numbers');
  });

  test('lairs: a ruin outside the wake ring holds nothing until you approach', () => {
    const entry = mkEntry([mkShape(12, CENTRE.x, CENTRE.y, 4 * CELL_M)]);
    const far = { x: CENTRE.x + (Lairs.LAIR_WAKE_CELLS + 3) * CELL_M, y: CENTRE.y };
    step(entry, far);
    assert.eq(guardsOf(entry).length, 0, 'a ruin woke from outside the wake ring');
    step(entry, CENTRE);
    assert.truthy(guardsOf(entry).length > 0, 'standing on the ruin did not wake it');
  });

  test('lairs: walking away sleeps the garrison, walking back brings the same one', () => {
    const entry = mkEntry([mkShape(12, CENTRE.x, CENTRE.y, 4 * CELL_M)]);
    step(entry, CENTRE);
    const woke = JSON.stringify(guardsOf(entry));
    assert.truthy(guardsOf(entry).length > 0, 'nothing woke — the test proves nothing');
    // Inside the sleep ring: still standing. Hysteresis is the whole point —
    // a garrison must not blink out the moment the wake ring is crossed.
    step(entry, { x: CENTRE.x + (Lairs.LAIR_WAKE_CELLS + 1) * CELL_M, y: CENTRE.y });
    assert.truthy(guardsOf(entry).length > 0, 'slept inside the sleep ring');
    step(entry, { x: CENTRE.x + (Lairs.LAIR_SLEEP_CELLS + 2) * CELL_M, y: CENTRE.y });
    assert.eq(guardsOf(entry).length, 0, 'walking away did not sleep the garrison');
    step(entry, CENTRE);
    assert.eq(JSON.stringify(guardsOf(entry)), woke,
      'the ruin held different monsters the second time you walked up to it');
  });

  test('lairs: a repeated pass in place neither duplicates nor re-rolls', () => {
    const entry = mkEntry([mkShape(12, CENTRE.x, CENTRE.y, 4 * CELL_M)]);
    step(entry, CENTRE);
    const first = JSON.stringify(guardsOf(entry));
    for (let i = 0; i < 5; i++) step(entry, CENTRE);
    assert.eq(JSON.stringify(guardsOf(entry)), first,
      'standing still duplicated or re-rolled the garrison');
  });

  // ── The seed belongs to the building ─────────────────────────────────────

  test('lairs: a garrison depends on its own building and nothing else', () => {
    // Same footprint, wildly different neighbours and list order. If the seed
    // had any tile-level ordering left in it, these would differ.
    const target = mkShape(12, CENTRE.x, CENTRE.y, 4 * CELL_M, 'citadel');
    const alone = mkEntry([target]);
    const crowded = mkEntry([
      mkShape(9, 8 * CELL_M, 8 * CELL_M, CELL_M),
      mkShape(11, 12 * CELL_M, 30 * CELL_M, 2 * CELL_M),
      target,
      mkShape(9, 31 * CELL_M, 9 * CELL_M, CELL_M),
    ]);
    step(alone, CENTRE);
    step(crowded, CENTRE);
    const mine = (e) => JSON.stringify(e.creatures.filter((c) => c.lair === guardsOf(alone)[0].lair));
    assert.truthy(guardsOf(alone).length > 0, 'nothing woke — the test proves nothing');
    assert.eq(mine(crowded), mine(alone),
      'the neighbours moved this ruin\'s garrison — the seed is not the building');
  });

  test('lairs: killing a guard removes THAT guard and moves no other', () => {
    // Per-structure seeding makes this structural rather than a discipline:
    // there is no shared stream for a defeated guard to take numbers out of.
    const entry = mkEntry([mkShape(12, CENTRE.x, CENTRE.y, 4 * CELL_M)]);
    step(entry, CENTRE);
    const before = guardsOf(entry);
    assert.truthy(before.length >= 2, 'need a few guards for this to mean anything');
    const victim = before[0].id;
    const fresh = mkEntry([mkShape(12, CENTRE.x, CENTRE.y, 4 * CELL_M)]);
    step(fresh, CENTRE, { caughtSet: new Set([victim]) });
    const after = guardsOf(fresh);
    assert.eq(after.length, before.length - 1, 'exactly one guard should be gone');
    assert.falsy(after.some((g) => g.id === victim), 'the defeated guard came back');
    assert.eq(JSON.stringify(after), JSON.stringify(before.filter((g) => g.id !== victim)),
      'clearing one guard moved the others');
  });

  test('lairs: the id is keyed on the building, not on its index in the tile', () => {
    // The polygon list is not stable — a rebuild that adds an Overpass
    // building shifts every index after it — so an index-keyed id would let a
    // guard the player had killed come back under a new name.
    const target = mkShape(12, CENTRE.x, CENTRE.y, 4 * CELL_M, 'citadel');
    const first = mkEntry([target]);
    const shifted = mkEntry([mkShape(9, 8 * CELL_M, 8 * CELL_M, CELL_M), target]);
    step(first, CENTRE);
    step(shifted, CENTRE);
    const idsAt = (e) => guardsOf(e).filter((g) => g.lair === guardsOf(first)[0].lair)
      .map((g) => g.id).sort().join();
    assert.eq(idsAt(shifted), idsAt(first), 'the ids moved with the polygon order');
    for (const g of guardsOf(first)) {
      assert.truthy(/^lair_-?\d+_-?\d+_-?\d+_-?\d+_\d+$/.test(g.id), `id is not building-keyed: ${g.id}`);
      // save.caught keeps a defeat forever, so an id must never look tamed.
      assert.falsy(g.id.startsWith('released_'), 'a guard id must not read as a pet');
    }
    assert.eq(new Set(guardsOf(first).map((g) => g.id)).size, guardsOf(first).length,
      'two guards share an id — one kill would drop both');
  });

  // ── Where they stand ─────────────────────────────────────────────────────

  test('lairs: a garrison is immobile, and a house is ringed while a fort is held from INSIDE', () => {
    // A wrecked house's slimes sit on a ring just off its footing; a fort's
    // garrison stands in a knot about the footprint's centre (CORE_SEATED_TIERS),
    // while an active citadel's challengers appear at the edge of the screen.
    for (const tier of [9, 11]) {
      const entry = mkEntry([mkPlainShape(tier, CENTRE.x, CENTRE.y, 4 * CELL_M)]);
      step(entry, CENTRE);
      const gs = guardsOf(entry);
      assert.truthy(gs.length > 0, `tier ${tier}: the ruin woke empty`);
      const core = Lairs.CORE_SEATED_TIERS.has(tier);
      for (const g of gs) {
        assert.truthy(g.immobile === true, 'a guard that can walk is not a garrison');
        assert.truthy(g.x >= 0 && g.x < TILE_M && g.y >= 0 && g.y < TILE_M,
          'a guard was seated outside the tile it belongs to');
        const d = Math.hypot(g.x - g.lairX, g.y - g.lairY);
        if (core) {
          assert.lte(d, Lairs.LAIR_CORE_SPREAD_CELLS * CELL_M + 1e-6, `tier ${tier}: a guard outside the knot`);
          assert.eq(g.aggroCells, Lairs.LAIR_CORE_AGGRO_CELLS, 'a keep notices only the near player');
        } else {
          const half = 2 * CELL_M;
          assert.falsy(Math.abs(g.x - g.lairX) < half && Math.abs(g.y - g.lairY) < half,
            'a house guard was seated on the building it guards');
          assert.eq(g.aggroCells, undefined, 'a house keeps the ordinary ring');
        }
      }
    }
  });

  test('lairs: active citadel battle spawns guards at screen edge even on T.BUILDING_LARGE ground', () => {
    const shape = mkShape(12, CENTRE.x, CENTRE.y, 5 * CELL_M, 'citadel');
    const entry = mkEntry([shape]);
    const r = shape.ring;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const cx = (x + 0.5) * CELL_M, cy = (y + 0.5) * CELL_M;
      if (cx > r[0] && cx < r[2] && cy > r[1] && cy < r[5]) entry.grid[y * N + x] = 12;
    }
    const claimed = new Set();
    step(entry, CENTRE, { viewHalfCellsX: 5, viewHalfCellsY: 5, onCitadelCleared: k => claimed.add(k) });
    const gs = guardsOf(entry);
    assert.gt(gs.length, 0, 'active citadel spawns guards even when its footprint is T.BUILDING_LARGE');
    assert.eq(claimed.size, 0, 'citadel must not auto-claim with live edge guards');
    for (const g of gs) {
      const ix = Math.floor(g.x / CELL_M), iy = Math.floor(g.y / CELL_M);
      assert.falsy(entry.grid[iy * N + ix] === 12, 'edge-spawned guard stands outside building terrain');
      const dCheb = Math.max(Math.abs(g.x - CENTRE.x), Math.abs(g.y - CENTRE.y)) / CELL_M;
      assert.gte(dCheb, 3, 'citadel challenger spawns near the viewport edge');
      assert.lte(dCheb, 8, 'citadel challenger stays near the viewport edge');
    }
  });

  test('lairs: a fort keep cannot seat guards on Excluded building ground', () => {
    // Authored ownership cannot bypass the shared geographic spawn policy.
    const shape = mkHeldShape(11, CENTRE.x, CENTRE.y, 5 * CELL_M);
    const entry = mkEntry([shape]);
    const r = shape.ring;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const cx = (x + 0.5) * CELL_M, cy = (y + 0.5) * CELL_M;
      if (cx > r[0] && cx < r[2] && cy > r[1] && cy < r[5]) entry.grid[y * N + x] = 11;
    }
    step(entry, CENTRE);
    const gs = guardsOf(entry);
    assert.eq(gs.length, 0, 'Excluded building cells never host a garrison');
  });

  test('chase: a keep notices only a player near its knot', () => {
    const lairR = Lairs.LAIR_CORE_SPREAD_CELLS * CELL_M;
    const g = { kind: 'skeleton', lair: 'K', lairX: 0, lairY: 0, lairR, seatX: 0, seatY: 0,
      x: 0, y: 0, aggroCells: Lairs.LAIR_CORE_AGGRO_CELLS };
    const near = lairR + Lairs.LAIR_CORE_AGGRO_CELLS * CELL_M;
    assert.eq(Lairs.guardState(g, { x: near - 1, y: 0 }, CELL_M), 'hunt', 'close in, it comes');
    assert.eq(Lairs.guardState(g, { x: near + 1, y: 0 }, CELL_M), 'hold', 'passing by, it holds');
    assert.lt(Lairs.LAIR_CORE_AGGRO_CELLS, Lairs.LAIR_AGGRO_CELLS, 'a keep is quieter than a wreck');
  });

  test('chase: a citadel garrison rushes the player once its Fight is on', () => {
    // A citadel's guards exist only during its battle, so the keep's quiet
    // knot ring does not apply: they come from anywhere within the leash of
    // the keep's WALLS — a big keep's gate is not out of sight of its centre.
    const halfW = 12 * CELL_M, halfH = 8 * CELL_M;
    const lairR = Lairs.LAIR_CORE_SPREAD_CELLS * CELL_M;
    const g = { kind: 'bugbear', lair: 'C', castle: 'citadel', lairX: 0, lairY: 0, lairR,
      keepHW: halfW, keepHH: halfH, seatX: 0, seatY: 0, x: 0, y: 0,
      aggroCells: Lairs.LAIR_CORE_AGGRO_CELLS };
    const wallR = Math.hypot(halfW, halfH);
    assert.eq(Lairs.guardState(g, { x: halfW + CELL_M, y: 0 }, CELL_M), 'hunt',
      'a player at the gate is rushed');
    assert.eq(Lairs.guardState(g, { x: wallR + Lairs.LAIR_LEASH_CELLS * CELL_M - 1, y: 0 }, CELL_M), 'hunt',
      'out to the leash');
    assert.eq(Lairs.guardState(g, { x: wallR + Lairs.LAIR_LEASH_CELLS * CELL_M + 1, y: 0 }, CELL_M), 'hold',
      'and no further');
    assert.eq(Lairs.guardState(g, { x: halfW + CELL_M, y: 0 }, CELL_M, false), 'hold',
      'an unnoticed player is still not chased');
    const plain = Object.assign({}, g, { castle: undefined });
    assert.eq(Lairs.guardState(plain, { x: halfW + CELL_M, y: 0 }, CELL_M), 'hold',
      'an ordinary keep still holds while the player passes its gate');
  });

  test('lairs: NOTHING is seated on a road cell (the shared spawn rule, mask included)', () => {
    // The road invariant (CLAUDE.md): a spawner that reads terrain instead of
    // the mask is told "grass" for a cell the overlay paints as asphalt. This
    // tile's mask covers a column the GRID still calls grass.
    const shapes = [];
    for (let i = 0; i < 6; i++) shapes.push(mkShape(12, (18 + i) * CELL_M, (16 + i) * CELL_M, 3 * CELL_M));
    const entry = mkEntry(shapes, { roadCol: 20 });
    step(entry, CENTRE);
    const gs = guardsOf(entry);
    assert.truthy(gs.length > 0, 'nothing was placed — the test proves nothing');
    for (const g of gs) {
      const ix = Math.floor(g.x / CELL_M), iy = Math.floor(g.y / CELL_M);
      assert.falsy(entry.roadMask[iy * N + ix], `guard on a road cell at ${ix},${iy}`);
      assert.truthy(WorldGen.isSpawnCell(entry.grid, N, N, ix, iy, entry._spawnOpts),
        `guard on a cell the shared rule refuses at ${ix},${iy}`);
    }
  });

  test('lairs: a ruin with nowhere to stand holds fewer, not somewhere wrong', () => {
    const water = [];
    for (let y = 14; y <= 26; y++) for (let x = 14; x <= 26; x++) water.push([x, y]);
    const entry = mkEntry([mkShape(11, CENTRE.x, CENTRE.y, 4 * CELL_M)], { water });
    step(entry, CENTRE);
    assert.eq(guardsOf(entry).length, 0, 'a guard was seated on water');
  });

  test('lairs: a claimed structure holds nothing', () => {
    const shapes = [mkShape(12, CENTRE.x, CENTRE.y, 4 * CELL_M, 'citadel')];
    const open = mkEntry(shapes);
    step(open, CENTRE);
    assert.truthy(guardsOf(open).length > 0, 'unclaimed, it is held');
    const claimed = mkEntry(shapes);
    step(claimed, CENTRE, { isClaimed: (k) => k === 'citadel' });
    assert.eq(guardsOf(claimed).length, 0, 'a ruin the player has taken back still held monsters');
  });

  test('lairs: a structure next to Home has identical shared guard stats', () => {
    // No safe ring: presence is the world's. Home on the ruin's doorstep wakes
    // the very garrison a far Home does, each guard stamped with the nerf.
    const shape = mkHeldShape(12, CENTRE.x, CENTRE.y, 4 * CELL_M);
    const far = mkEntry([shape]);
    step(far, CENTRE);
    const near = mkEntry([shape]);
    step(near, CENTRE, { homeM: { x: CENTRE.x, y: CENTRE.y } });
    const sig = (e) => guardsOf(e).map((g) => `${g.id}:${g.kind}:${g.shiny}:${g.seatX},${g.seatY}`).join('|');
    assert.truthy(guardsOf(far).length > 0, 'the far-Home ruin is held');
    assert.eq(sig(near), sig(far), 'a Home next door changed the garrison');
    for (const g of guardsOf(near)) {
      assert.eq(g._genKind, undefined, 'generation demotes nothing — Home is applied later, per player');
    }
  });

  test('lairs: no anchor yet means no wake yet, not a crash', () => {
    for (const home of [null, undefined, {}, { x: NaN, y: 0 }]) {
      const entry = mkEntry([mkShape(12, CENTRE.x, CENTRE.y, 4 * CELL_M)]);
      step(entry, CENTRE, { homeM: home });
      assert.eq(guardsOf(entry).length, 0, 'woke before the nerf could be read');
    }
  });

  test('lairs: a tile whose spawn pass has not run is skipped, not approximated', () => {
    // Without the tile's shared spawn options there is no road mask, and the
    // road rule is not something to guess at — the pass waits a beat instead.
    const entry = mkEntry([mkShape(12, CENTRE.x, CENTRE.y, 4 * CELL_M)]);
    entry._spawnOpts = null;
    step(entry, CENTRE);
    assert.eq(guardsOf(entry).length, 0, 'woke a tile before its spawn options existed');
  });

  // ── Population ───────────────────────────────────────────────────────────

  test('lairs: what is alive tracks the PLAYER, not what the tile contains', () => {
    // The whole point of residency. Every tier-9 house is a wreck, so a city
    // tile is thousands of eligible ruins; only the ones around the player may
    // ever be creatures.
    const shapes = [];
    for (let y = 2; y < N - 2; y += 2) {
      for (let x = 2; x < N - 2; x += 2) shapes.push(mkShape(9, x * CELL_M, y * CELL_M, CELL_M));
    }
    const entry = mkEntry(shapes);
    assert.truthy(shapes.length > 200, 'the fixture should be a dense tile');
    step(entry, CENTRE);
    const gs = guardsOf(entry);
    assert.truthy(gs.length > 0, 'a dense tile woke nothing at all');
    assert.lte(gs.length, Lairs.LAIR_LIVE_MAX + Lairs.LAIR_MAX_PER_STRUCTURE,
      'the live cap did not hold');
    // And every one of them is inside the wake ring, not scattered over the tile.
    const wakeM = Lairs.LAIR_WAKE_CELLS * CELL_M;
    for (const g of gs) {
      assert.lte(Math.hypot(g.lairX - CENTRE.x, g.lairY - CENTRE.y), wakeM + 1e-6,
        'a guard is alive for a ruin outside the wake ring');
    }
  });

  test('lairs: the cap refuses new wakes — it never un-wakes what is standing', () => {
    // A garrison already in front of the player must not blink out because
    // they walked toward a different ruin.
    const shapes = [];
    for (let y = 2; y < N - 2; y += 2) {
      for (let x = 2; x < N - 2; x += 2) shapes.push(mkShape(9, x * CELL_M, y * CELL_M, CELL_M));
    }
    const entry = mkEntry(shapes);
    step(entry, CENTRE);
    const held = new Set(guardsOf(entry).map((g) => g.id));
    assert.truthy(held.size > 0, 'nothing woke — the test proves nothing');
    // A short step: everything still inside the sleep ring must still be here.
    const near = { x: CENTRE.x + 3 * CELL_M, y: CENTRE.y };
    step(entry, near);
    const sleepM = Lairs.LAIR_SLEEP_CELLS * CELL_M;
    const now = new Set(guardsOf(entry).map((g) => g.id));
    for (const g of guardsOf(entry)) held.delete(g.id);
    // Anything that left must have left by DISTANCE, never to make room.
    for (const id of held) {
      assert.falsy(now.has(id), 'bookkeeping error in the test');
    }
    const stillNear = guardsOf(entry).every((g) =>
      Math.hypot(g.lairX - near.x, g.lairY - near.y) <= sleepM + 1e-6);
    assert.truthy(stillNear, 'a guard survived past the sleep ring');
  });

  test('lairs: a cleared ruin is not re-rolled on every pass', () => {
    // A ruin whose guards are all dead holds no creatures, and one ringed by
    // water never had any. Neither may be woken again and again for the rest
    // of the session — that is a wasted roll per ruin per pass, forever.
    const water = [];
    for (let y = 14; y <= 26; y++) for (let x = 14; x <= 26; x++) water.push([x, y]);
    const entry = mkEntry([mkShape(11, CENTRE.x, CENTRE.y, 4 * CELL_M)], { water });
    const first = step(entry, CENTRE);
    assert.eq(first.woken, 0, 'the drowned ruin seated somebody');
    for (let i = 0; i < 3; i++) {
      assert.eq(step(entry, CENTRE).woken, 0, 'a ruin that woke empty was woken again');
    }
    assert.truthy(entry._lairResident.size > 0, 'an empty wake left no record of itself');
  });

  test('lairs: a wound survives a sleep and a wake', () => {
    // Within a session, stepping out of the wake ring and back must not heal
    // a garrison — that would make retreating a free reset. Across a reload it
    // does heal, like every other creature (combat.js `_hp` is in memory only).
    const entry = mkEntry([mkShape(12, CENTRE.x, CENTRE.y, 4 * CELL_M)]);
    const hpMemo = new Map();
    step(entry, CENTRE, { hpMemo });
    const hurt = guardsOf(entry)[0];
    hurt._hp = 3;
    const id = hurt.id;
    step(entry, { x: CENTRE.x + (Lairs.LAIR_SLEEP_CELLS + 2) * CELL_M, y: CENTRE.y }, { hpMemo });
    assert.eq(guardsOf(entry).length, 0, 'the garrison did not sleep');
    step(entry, CENTRE, { hpMemo });
    const back = guardsOf(entry).find((g) => g.id === id);
    assert.truthy(back, 'the wounded guard did not come back');
    assert.eq(back._hp, 3, 'walking out of range and back healed the garrison');
  });

  // ── The chase ────────────────────────────────────────────────────────────

  const guardAt = (x, y, over = {}) => Object.assign({
    lair: 'L', lairX: 0, lairY: 0, lairR: 0, seatX: 0, seatY: 0, x, y, _hunting: false,
  }, over);
  const AGGRO_M = Lairs.LAIR_AGGRO_CELLS * CELL_M;
  const LEASH_M = Lairs.LAIR_LEASH_CELLS * CELL_M;

  test('chase: a garrison holds until the player is near its ruin, then hunts', () => {
    const g = guardAt(0, 0);
    assert.eq(Lairs.guardState(g, { x: LEASH_M * 2, y: 0 }, CELL_M), 'hold',
      'a ruin nobody is near holds');
    assert.eq(Lairs.guardState(g, { x: AGGRO_M + 1, y: 0 }, CELL_M), 'hold',
      'a step outside the aggro ring is still unnoticed');
    assert.eq(Lairs.guardState(g, { x: AGGRO_M - 1, y: 0 }, CELL_M), 'hunt',
      'inside it, the ruin notices');
    // A creature that is not a guard has no state here at all.
    assert.eq(Lairs.guardState({ kind: 'slime', x: 0, y: 0 }, { x: 0, y: 0 }, CELL_M), null,
      'a wild slime is not a garrison');
  });

  test('chase: the rings are measured from the RUIN, and offset by its size', () => {
    // A castle footprint is tens of metres across; a ring measured from the
    // centre would have the player on the battlements before anyone looked up.
    const big = guardAt(0, 0, { lairR: 10 * CELL_M });
    assert.eq(Lairs.guardState(big, { x: 10 * CELL_M + AGGRO_M - 1, y: 0 }, CELL_M), 'hunt',
      'the aggro ring stands clear of the footprint, not of its centre');
    assert.eq(Lairs.guardState(big, { x: 10 * CELL_M + AGGRO_M + 1, y: 0 }, CELL_M), 'hold',
      'and still ends');
    // THE GARRISON MOVES AS ONE: every guard of a lair asks the same distance
    // question, so they notice and give up together rather than trickling.
    const near = guardAt(0, 0), far = guardAt(5 * CELL_M, 5 * CELL_M);
    const p = { x: AGGRO_M - 1, y: 0 };
    assert.eq(Lairs.guardState(near, p, CELL_M), Lairs.guardState(far, p, CELL_M),
      'two guards of one ruin disagreed about whether it had noticed');
  });

  test('chase: it holds past the aggro ring and breaks at the LEASH — hysteresis', () => {
    // Once hunting, a guard keeps hunting out to the leash; a guard that never
    // noticed keeps holding in the same band. One ring would have a garrison
    // flickering while the player walked the boundary.
    const mid = (AGGRO_M + LEASH_M) / 2;
    assert.eq(Lairs.guardState(guardAt(0, 0, { _hunting: true }), { x: mid, y: 0 }, CELL_M), 'hunt',
      'a chase in progress carries past the aggro ring');
    assert.eq(Lairs.guardState(guardAt(0, 0, { _hunting: false }), { x: mid, y: 0 }, CELL_M), 'hold',
      'but the same band does not START one');
    assert.gt(Lairs.LAIR_LEASH_CELLS, Lairs.LAIR_AGGRO_CELLS, 'there has to BE a band');
    // Past the leash it gives up: home if it has wandered, hold if it is there.
    const away = { x: LEASH_M + 1, y: 0 };
    assert.eq(Lairs.guardState(guardAt(4 * CELL_M, 0, { _hunting: true }), away, CELL_M), 'return',
      'off its seat and given up — it walks back');
    assert.eq(Lairs.guardState(guardAt(0, 0, { _hunting: true }), away, CELL_M), 'hold',
      'already home — it just holds');
    // The arrival test is a fraction of a cell, not an exact match: a guard
    // that had to land on its seat to the metre would orbit it forever.
    const eps = Lairs.LAIR_SEAT_EPS_CELLS * CELL_M;
    assert.eq(Lairs.guardState(guardAt(eps * 0.5, 0, { _hunting: true }), away, CELL_M), 'hold',
      'close enough is home');
    assert.eq(Lairs.guardState(guardAt(eps * 2, 0, { _hunting: true }), away, CELL_M), 'return',
      'and not-close-enough is not');
  });

  test('chase: a struck guard hunts from wherever it was hit, out to the leash', () => {
    // Its notice ring is a distance from the ruin; a blow from past it (a
    // bow, a spell, a keep guard's short ring) must still start the chase.
    const dmg = SCENE_SRC.slice(SCENE_SRC.indexOf("_damageEnemy(c, amount, source = 'player', options = {}) {"));
    assert.truthy(/if \(dealt > 0 && c\.lair && \(Combat\.isSharedHit\(source\) \|\| Combat\.isPeerHit\(source\)\)\) c\._hunting = true;/.test(dmg),
      'a player-side hit marks a lair guard as hunting');
    const mid = (AGGRO_M + LEASH_M) / 2;
    const struck = guardAt(0, 0, { _hunting: false });
    assert.eq(Lairs.guardState(struck, { x: mid, y: 0 }, CELL_M), 'hold', 'unstruck, it ignores a shooter past its ring');
    struck._hunting = true;
    assert.eq(Lairs.guardState(struck, { x: mid, y: 0 }, CELL_M), 'hunt', 'struck, it comes after them');
    assert.eq(Lairs.guardState(struck, { x: LEASH_M + 1, y: 0 }, CELL_M), 'hold', 'and still not past the leash');
  });

  test('chase: a player nobody can notice is not chased — the garrison goes home', () => {
    // Shadow Powder, or a bar run to zero (app.js `unnoticed`). The chase is
    // switched off exactly where the bite is, and a garrison that has lost the
    // player walks home rather than milling about where they vanished.
    const onTop = { x: 0, y: 0 };
    assert.eq(Lairs.guardState(guardAt(0, 0), onTop, CELL_M, true), 'hunt', 'noticed: hunted');
    assert.eq(Lairs.guardState(guardAt(0, 0), onTop, CELL_M, false), 'hold',
      'unnoticed, and already home');
    assert.eq(Lairs.guardState(guardAt(4 * CELL_M, 0, { _hunting: true }), onTop, CELL_M, false),
      'return', 'unnoticed mid-chase: it walks back, standing still is not an option');
  });

  test('chase: the sleep ring is DERIVED from the leash, and still clears the cull', () => {
    // A guard is slept on its RUIN'S distance from the player, but by then it
    // may be a whole leash away from that ruin on the way home — so the gap
    // has to cover that, or a pursuer blinks out in plain sight.
    assert.eq(Lairs.LAIR_SLEEP_CELLS, Lairs.LAIR_WAKE_CELLS + Lairs.LAIR_LEASH_CELLS,
      'the sleep ring is not derived from the leash any more');
    const cullCorner = (VIEW_CELLS / 2 + 1) * Math.SQRT2;
    assert.gt(Lairs.LAIR_SLEEP_CELLS - Lairs.LAIR_LEASH_CELLS, cullCorner,
      'a guard on its way home can be slept while still on screen');
    assert.truthy(Lairs.assertRingsClear(CREATURE_SIM_CELLS, cullCorner, Combat.SHOT.bow.rangeCells),
      'the module disagrees that its own rings are clear');
    // The leash is short enough that the whole chase happens inside the ring
    // the guards were woken in — nothing is ever pursued out of residency.
    assert.lt(Lairs.LAIR_LEASH_CELLS, Lairs.LAIR_WAKE_CELLS,
      'a guard could chase past the ring that woke it');
    // AND INSIDE THE SIM BUBBLE, which is the one that makes the walk home
    // actually happen: beyond CREATURE_SIM_CELLS wanderCreatures does not run
    // for a creature at all, so a guard whose leash broke out there would
    // freeze mid-street rather than turn round. It is never VISIBLE frozen
    // (the bubble is outside the sprite cull, so it starts walking again
    // before it can be seen), but the leash being the smaller number is what
    // means it does not come up. lair_chase_sim.test.js runs that walk home
    // for real, and only inside this ring.
    assert.lt(Lairs.LAIR_LEASH_CELLS, CREATURE_SIM_CELLS,
      'a guard could give up somewhere nothing is thinking, and freeze there');
  });

  test('chase: a hunting garrison really does leave its seat, and comes back', () => {
    // End to end on the shipping wake: the guards a real ruin seats carry the
    // three facts the state machine needs, and the machine answers with them.
    const shape = mkHeldShape(12, CENTRE.x, CENTRE.y, 4 * CELL_M);
    const entry = mkEntry([shape]);
    step(entry, CENTRE);
    const gs = guardsOf(entry);
    assert.gt(gs.length, 0, 'the castle woke empty');
    for (const g of gs) {
      assert.truthy(Number.isFinite(g.seatX) && Number.isFinite(g.seatY), 'a guard with no seat to return to');
      assert.eq(g.seatX, g.x, 'a guard starts on its seat');
      assert.eq(g.seatY, g.y, 'a guard starts on its seat');
      assert.gt(g.lairR, 0, 'a guard with no ruin radius to measure the rings from');
      assert.truthy(g.immobile, 'a guard still declares itself a non-wanderer');
      // Standing on the ruin: hunting. A tile away: home.
      assert.eq(Lairs.guardState(g, { x: g.lairX, y: g.lairY }, CELL_M), 'hunt',
        'the garrison did not notice a player standing on it');
      g._hunting = true;
      g.x = g.seatX + 3 * CELL_M;       // dragged off its seat by the chase
      assert.eq(Lairs.guardState(g, { x: g.lairX + 40 * CELL_M, y: g.lairY }, CELL_M), 'return',
        'the garrison did not give up on a player who got clear');
    }
  });

  // ── The index ────────────────────────────────────────────────────────────

  test('lairs: the index holds structures, not creatures, and buckets them', () => {
    const shapes = [];
    for (let y = 2; y < N - 2; y += 2) {
      for (let x = 2; x < N - 2; x += 2) shapes.push(mkShape(9, x * CELL_M, y * CELL_M, CELL_M));
    }
    shapes.push(mkShape(7, 5 * CELL_M, 5 * CELL_M, CELL_M));   // not a lair tier
    const idx = Lairs.buildIndex(mkEntry(shapes), 0, 0, CELL_M, TILE_M);
    let n = 0;
    for (const b of idx.buckets.values()) n += b.length;
    assert.eq(n, shapes.length - 1, 'the index took in a tier that holds no lair');
    assert.truthy(idx.buckets.size > 1, 'every structure landed in one bucket — the grid is not gridding');
    assert.eq(idx.bucketM, Lairs.LAIR_BUCKET_CELLS * CELL_M, 'the bucket is the documented size');
  });

  test('lairs: the index is SLICED — no pass walks a whole city in one frame', () => {
    // The only pass over every building on the tile, and it runs in update(),
    // which has no slicer of its own. A dense tile built in one go is a dropped
    // frame the first time the player walks into a city.
    const shapes = [];
    for (let i = 0; i < Lairs.LAIR_INDEX_CHUNK * 3 + 7; i++) {
      const x = 2 + (i % (N - 4)), y = 2 + (Math.floor(i / (N - 4)) % (N - 4));
      shapes.push(mkShape(9, x * CELL_M, y * CELL_M, CELL_M));
    }
    const entry = mkEntry(shapes);
    let passes = 0;
    while (!(entry._lairIndex && entry._lairIndex.done)) {
      Lairs.indexFor(entry, 0, 0, CELL_M, TILE_M);
      if (++passes > 50) break;
    }
    assert.gte(passes, 4, 'the whole tile was indexed in one pass — the slicing is gone');
    assert.truthy(entry._lairIndex.done, 'the index never finished');
    let n = 0;
    for (const b of entry._lairIndex.buckets.values()) n += b.length;
    assert.eq(n, shapes.length, 'slicing dropped or double-counted footprints');
    // And a half-built index is usable, not a crash or an empty answer: the
    // ruins it has taken in already wake normally.
    const half = mkEntry(shapes);
    Lairs.indexFor(half, 0, 0, CELL_M, TILE_M);
    assert.falsy(half._lairIndex.done, 'the fixture should not finish in one slice');
    step(half, CENTRE);        // must not throw
  });

  test('lairs: a footprint over the seam is seated against its OWN tile', () => {
    // A building whose centre sits a hair the wrong side of the tile boundary
    // must still be measured against the grid it was indexed from, or its
    // guards land against the neighbour's origin.
    const edge = mkShape(12, (N - 1) * CELL_M, 20 * CELL_M, 4 * CELL_M);
    const entry = mkEntry([edge]);
    const idx = Lairs.buildIndex(entry, 3, -2, CELL_M, TILE_M);
    const [cand] = [...idx.buckets.values()][0];
    assert.eq(cand.ox, 3 * TILE_M, 'the candidate forgot its own tile origin (x)');
    assert.eq(cand.oy, -2 * TILE_M, 'the candidate forgot its own tile origin (y)');
  });

  // ── The two call sites (app.js, scene_creatures.js) ──────────────────────

  test('lairs: the residency pass runs in both modes, the ruins hard-only, surface, throttled, off the feet', () => {
    const call = APP.slice(APP.indexOf('// DERELICT LAIRS — the ruins are hard mode'),
                           APP.indexOf('this.wanderCreatures();'));
    assert.truthy(call.includes('buildings: !!Difficulty.get().derelictLairs'),
      'the pass must read the mode flag — easy wakes no ruins (the street structures wake in both)');
    assert.truthy(call.includes('Lairs.stepResidency'), 'the module owns residency');
    assert.truthy(call.includes('(this.depth || 0) === 0'),
      'the world is GPS-mirrored — a cave level must not wake the ruins above it');
    assert.truthy(/_lastLairT/.test(call), 'the pass must be throttled, not run every frame');
    // The camera rule: a peek drag must not wake a ruin the player has not
    // walked to, so the pass is measured off playerM and never the anchor.
    assert.truthy(call.includes('playerWorldM(this)'),
      'residency must be measured from the feet');
    assert.falsy(/viewAnchor|peekM|viewCenter/.test(call), 'the camera crept into the wake ring');
    assert.truthy(call.includes('this._starterTrailAnchor()'),
      'distance must come from the FROZEN anchor, not a live Home that can move');
    assert.falsy(call.includes('homeWorldPos'),
      'the live Home resolver would re-rank every ruin the moment Home moves');
    assert.truthy(call.includes('caughtSet'), 'a defeated guard must not be woken again');
    assert.truthy(Difficulty.PROFILES.easy.derelictLairs, 'Easy shares garrisons with Hard');
    assert.truthy(Difficulty.PROFILES.hard.derelictLairs, 'hard: a ruin is held');
  });

  test('lairs: spawnInTile seats no garrison — it only stashes the spawn options', () => {
    // The eager pass is gone. What the tile build owes residency is the ONE
    // shared spawn options object (the road rule must not be re-derived), and
    // nothing else.
    const spawn = SCENE_SRC.slice(SCENE_SRC.indexOf('  spawnInTile(entry, tx, ty) {'),
                            SCENE_SRC.indexOf('entry._spawned = true;'));
    assert.truthy(spawn.includes('entry._spawnOpts = _spawnOpts;'),
      'residency has no road mask without this');
    assert.falsy(/Lairs\.(spawnForTile|garrisonFor|stepResidency)/.test(spawn),
      'the tile build is seating garrisons again — that is the population bug');
  });

  test('lairs: at rest a guard cancels the STEP only — it still bites', () => {
    // Order is the whole test. The line has to sit BELOW the slime leech and
    // the monster attack (or a garrison is harmless furniture) and ABOVE every
    // movement branch (or a HOLDING garrison does not hold its ruin).
    const w = APP.slice(APP.indexOf('  wanderCreatures() {'));
    const body = w.slice(0, w.indexOf('\n  }\n'));
    const at = (needle, what) => {
      const i = body.indexOf(needle);
      assert.gte(i, 0, `could not find ${what} in wanderCreatures — update this test`);
      return i;
    };
    const leech = at('rosterEnemyAttack(this, c, rosterRow', 'the roster attack');
    const attack = leech;
    const immobile = at("if (c.immobile && !frightened && !psychotic && lairState !== 'hunt' && lairState !== 'return') return;",
      'the at-rest branch');
    const crow = at("if (c.kind === 'crow' && !isTame) {", 'the wild-crow flight');
    const stepAt = at('if (now >= c._nextChooseT) {', 'the movement step');
    assert.gt(immobile, leech, 'at-rest above the leech — a guard that cannot drain you');
    assert.gt(immobile, attack, 'at-rest above the monster attack — a guard that cannot hit you');
    assert.lt(immobile, crow, 'at-rest below the crow tick — a guard that flies');
    assert.lt(immobile, stepAt, 'at-rest below the movement step — a garrison that wanders off');
    // And the state that decides it is resolved ABOVE the attack blocks, since
    // `standDown` — the one read those blocks ask — is built from it.
    const state = at("const lairState = c.lair && !frightened && !psychotic ? enemyGuardState(", 'the guard state');
    assert.lt(state, leech, 'the state is resolved before anything reads standDown');
    // `!unnoticed`, optionally AND further reasons to stand down (the kerb
    // turn of the Sep 2026 safety pass) — never a lane that drops unnoticed.
    // A shared guard after another player (Multiplayer.enemyTarget's peer
    // body) measures from THAT player, noticed — their device judges them.
    assert.truthy(/enemyGuardState\(this, c, peerTarget \|\| \{ x: px, y: py \},\s*!!peerTarget \|\| \(!unnoticed(?: && [^)]+)?\)\)/.test(body),
      'measured from the FEET, and told whether the player is worth noticing at all');
    assert.truthy(/c\._hunting = lairState === 'hunt';/.test(body),
      'the hysteresis is stored back on the creature');
  });

  test('lairs: hunting and walking home are branches of the ONE movement chain', () => {
    // Not a mover of their own: a chase and a walk back are ordinary steps of
    // rosterEnemyMove's one chain (creature_ai.js) — which is what keeps them
    // subject to the blocked-cell, placed-rock, water and kerb rules every
    // foe obeys (enemySweep → creatureStepRefused).
    const body = CREATURE_AI_SRC.slice(CREATURE_AI_SRC.indexOf('function rosterEnemyMove('));
    const home = body.indexOf("} else if (lairState === 'return') {");
    const ward = body.indexOf('if (routed) {');
    const idle = body.indexOf('} else if (!sees) {');
    assert.gt(home, ward, "Home's ward outranks a garrison's walk home");
    assert.lt(home, idle, 'and it is asked before the kinds\' own idle logic');
    // The walk home aims at the SEAT and lands on it — an away-from-player
    // angle would scatter the garrison, and a full stride would overshoot and
    // orbit forever.
    const branch = body.slice(home, idle);
    assert.truthy(/angle = Math\.atan2\(c\.seatY - c\.y, c\.seatX - c\.x\);/.test(branch), 'toward its own seat');
    assert.falsy(/px - c\.x|py - c\.y/.test(branch), 'not away from the player');
    assert.truthy(/maxDistance = Math\.hypot\(c\.seatX - c\.x, c\.seatY - c\.y\);/.test(branch),
      'the last step lands exactly on the seat');
    assert.truthy(/let step = Math\.min\(maxDistance, pace\);/.test(body),
      'and the step the chain takes is that one');
  });

  test('lairs: a creature\'s instance art scale seats everything on it', () => {
    assert.eq(SpriteLayout.creatureInstScale({ kind: 'goblin', _artScale: 0.5 }), 0.5, 'the instance scale');
    assert.eq(SpriteLayout.creatureInstScale({ kind: 'goblin', lairMul: 0.2 }), 1, 'no Home shrink any more');
    // Everything seated on the art follows the drawn size.
    const k = 'goblin';
    assert.eq(SpriteLayout.creatureScale(k, 0.5), SpriteLayout.creatureScale(k) / 2, 'the sprite');
    const g = SpriteLayout.CREATURE_GROUND_DY - SpriteLayout.creatureFloat(k);
    const barGap = SpriteLayout.HEALTH_BAR_GAP + SpriteLayout.HEALTH_BAR_H;
    assert.inRange((SpriteLayout.creatureHealthBarTop(k, 0.5) + barGap - g)
                 - (SpriteLayout.creatureHealthBarTop(k) + barGap - g) / 2, -1e-9, 1e-9,
      'the health bar rides a crown half as high');
    const full = SpriteLayout.creatureTapSpanPx(k), half = SpriteLayout.creatureTapSpanPx(k, 0.5);
    assert.lt(half.bottom - half.top, full.bottom - full.top, 'and the tap box shrinks');
    // Art-dependent readers pass the instance; work wheels use the cell centre.
    assert.truthy(/const visualKind = SL\.creatureVisualKind\(c\);/.test(RENDER_SRC), 'SpriteLayout resolves the visual identity');
    assert.eq(SpriteLayout.creatureVisualKind({ kind: 'goblin', _artScale: 0.5 }), 'goblin');
    assert.truthy(/setScale\(creatureScale\(visualKind, creatureInstScale\(c\)\)\)/.test(RENDER_SRC), 'render draws the visual art with the original instance scale');
    assert.eq((SCENE_SRC.match(/creatureHealthBarTop\([^)]*, SpriteLayout\.creatureInstScale\(/g) || []).length,
      (SCENE_SRC.match(/creatureHealthBarTop\(/g) || []).length, 'every health bar seat passes it');
  });

})();
