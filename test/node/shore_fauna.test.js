// THE SHORE'S OWN FAUNA — the crab (the chicken of the beach) and the gull
// (a waterfront thief whose swoop takes FOOD out of the bag, not energy).
//   · a KIND is a ROW: art + behaviour in SpriteLayout, hostility only in the
//     roster / monster table (the gull), the spawn class off speed data;
//   · seated by their own rule (scene_creatures.js spawnShoreFauna, off
//     biome_profiles.js SHORE_FAUNA): shore sand (+ piers for the gull), a
//     count that follows the waterline, each species on its own stream, ids
//     from the seat cell;
//   · the gull's snatch is the THIEVES' lane (test/node/thieves.test.js —
//     rosterEnemyAttack → Combat.incomingTheft → scene._losePlayerToThief),
//     shared with the raven's coins: one snatch per bird per UTC day, then
//     it is sated and flies off.
(function () {

// ── The rows ────────────────────────────────────────────────────────────────
test('shore fauna: the crab is an animal row — art, behaviour, a shell when fed, caught with a shell', () => {
  const art = SpriteLayout.creatureArt('crab');
  assert.truthy(art, 'the crab draws');
  assert.eq(art.sheet, 'crab');
  assert.eq(art.fw, 16);
  assert.truthy(SpriteLayout.creatureWanders('crab'), 'it wanders');
  assert.eq(SpriteLayout.creatureProduce('crab').item, 'shell', 'a fed crab gives the beach pickup');
  assert.truthy(ITEM_BY_ID.crab && ITEM_BY_ID.crab.kind === 'animal', 'a species eligible for the pet roster');
  assert.truthy(ITEM_BY_ID.shiny_crab, 'shiny variant has catalogue art');
  assert.truthy(animalLikesFood('crab', 'shell'), 'a shell is its favourite');
  assert.truthy(ITEM_EFFECTS.minnow, 'the minnow has its own story hint');
  assert.truthy(Combat.isEnemyKind('crab'), 'wild crabs attack');
  assert.falsy(Combat.isEnemy({kind:'crab',id:'pet_crab',pet:true}), 'tamed crabs remain friendly');
  const save = { released: [] }, crab = {kind:'crab',id:'wild_crab'};
  assert.truthy(Pets.likes(crab, 'shell'), 'giving it a shell starts the catch');
  assert.falsy(Combat.isTame(crab), 'a wild crab is not tame');
  assert.truthy(Pets.canCatch(save, crab));
  assert.falsy(SpriteLayout.isGame('crab'), 'never game');
  assert.eq(creatureSpawnClass('crab'), 'enemy', 'a slow shore enemy');
});

test('shore fauna: the gull is a roster foe on the crow\'s sheet, fast, off the board, thieving food not biting', () => {
  const row = EnemyRoster.get('gull');
  assert.truthy(row, 'a roster row');
  assert.eq(row.steals, 'food', 'its damage kind is food — a piece out of the bag (the raven takes the coins)');
  assert.eq(Combat.theftKind('gull'), 'food');
  assert.eq(row.dmg, 0, 'it lands no blow on the bar');
  assert.eq(row.surface, null, 'never in the slime-seat roll');
  assert.eq(row.cave, null, 'never underground');
  assert.truthy(Combat.isEnemy({ kind: 'gull', id: 'gull_0_0_1_1' }), 'hostile through the monster table');
  assert.falsy(Combat.onQuestBoard('gull'), 'off the quest board');
  assert.falsy(Combat.spawnsUnderground('gull'));
  assert.falsy(SpriteLayout.isGame('gull'), 'a foe, not game');
  assert.eq(creatureSpawnClass('gull'), 'fastEnemy', 'it out-flies a brisk walk: a FAST foe (kerb rules)');
  assert.gt(foeChaseMps({ kind: 'gull' }, WorldGen.CELL_M), BRISK_WALK_MPS);
  const a = SpriteLayout.creatureArt('gull'), crow = SpriteLayout.creatureArt('crow');
  assert.eq(a.sheet, 'gull', 'its own recoloured texture');
  for (const k of ['fw', 'fh', 'scale', 'foot', 'float', 'minY', 'maxY', 'airborne']) {
    assert.eq(a[k], crow[k], `one body, one ground line: ${k} matches the crow`);
  }
  assert.truthy(row.palette, 'recoloured by its row\'s palette');
  assert.gt(Combat.enemyBounty('gull', 0), 0, 'felling one pays');
});

// ── The seats ───────────────────────────────────────────────────────────────
// spawnShoreFauna, lifted and RUN on a synthetic beach.
const lift = () => {
  const i = SCENE_SRC.indexOf('  spawnShoreFauna(');
  const j = SCENE_SRC.indexOf('\n  }\n', i);
  return new Function(`return ({ ${SCENE_SRC.slice(i, j + 4)} });`)().spawnShoreFauna;
};
const T = WorldGen.T, NB = 80, CM = WorldGen.CELL_M;
function beach() {
  // Grass everywhere; a sand strip down the east side (cols 60..69), the
  // shore being its seaward half (cols 65..69); an inland sandpit (cols
  // 10..14) the shore mask does not hold; a pier out along row 40.
  const grid = new Uint8Array(NB * NB).fill(T.GRASS);
  const shoreCells = [];
  for (let y = 0; y < NB; y++) {
    for (let x = 60; x < 70; x++) grid[y * NB + x] = T.SAND;
    for (let x = 65; x < 70; x++) shoreCells.push(y * NB + x);
    if (y >= 20 && y < 30) for (let x = 10; x < 15; x++) grid[y * NB + x] = T.SAND;
  }
  const pierCells = [];
  for (let x = 70; x < 78; x++) { grid[40 * NB + x] = T.PIER; pierCells.push(40 * NB + x); }
  return { grid, shore: { cells: shoreCells, shoreM: NB * CM }, pierCells };
}
function seat(b, caught = new Set(), order) {
  const fn = lift();
  const creatures = [];
  const was = globalThis.SHORE_FAUNA_ORDER;
  if (order) globalThis.SHORE_FAUNA_ORDER = order;
  try {
    fn.call({ tileEdgeM: NB * CM }, creatures, b.shore, b.pierCells, NB, 3, 4, CM, b.grid, {spawnWhy:b.spawnWhy || new Uint16Array(NB*NB)}, {spawnWhy:b.spawnWhy || new Uint16Array(NB*NB)}, caught, b.coverage, b.entry || null, b.authored || []);
  } finally { globalThis.SHORE_FAUNA_ORDER = was; }
  return creatures;
}
const cellOf = (c) => Math.floor((c.y - 4 * NB * CM) / CM) * NB + Math.floor((c.x - 3 * NB * CM) / CM);

test('shore fauna: metal slimes never belong to beach or pier populations', () => {
  assert.falsy(SHORE_FAUNA.metal_slime);
  assert.falsy(seat(beach()).some(c => c.kind === 'metal_slime'));
});

const pathLift = () => {
  const i = SCENE_SRC.indexOf('  spawnPathVariantFauna(');
  const j = SCENE_SRC.indexOf('\n  }\n', i);
  return new Function(`return ({ ${SCENE_SRC.slice(i, j + 4)} });`)().spawnPathVariantFauna;
};
function pathPopulation(block = false, caught = new Set(), variant = 'promenade') {
  const grid = new Uint8Array(NB * NB).fill(T.SAND), pathCells = [];
  for (let y = 0; y < NB; y++) { grid[y * NB + 30] = T.PATH; pathCells.push(y * NB + 30); }
  const spawnWhy = new Uint16Array(NB * NB);
  if (block) for (let y = 0; y < NB - 5; y++) for (const x of [29, 31]) spawnWhy[y * NB + x] = WorldGen.SPAWN_WHY.RESTRICTED;
  const entry = { grid, cellsPerEdge: NB, streetArea: new Uint8Array(NB * NB).fill(1),
    streetAreaVariants: new Uint8Array(NB * NB).fill(StreetVariants.VARIANT_BY_ID[variant]?.code || 0) };
  return pathLift().call({ tileEdgeM: NB * CM }, [], pathCells, NB, 3, 4, CM, grid, { spawnWhy }, caught, entry);
}
test('path fauna: promenade-defined metal slimes stand beside paths with stable defeat identities', () => {
  const slimes = (...args) => pathPopulation(...args).filter(c => c.kind === 'metal_slime');
  const ordinary = slimes(), relocated = slimes(true);
  assert.eq(ordinary.length, Math.min(2, Math.floor(NB * CM / 300)));
  assert.gt(ordinary.length, 0);
  assert.eq(StreetVariants.VARIANT_BY_ID.promenade.pathFauna.metal_slime.perPathM, 300);
  for (const variant of ['greenway', 'parkpath', 'slime_trail', ''])
    assert.eq(pathPopulation(false, new Set(), variant).filter(c => c.kind === 'metal_slime').length, 0, `${variant || 'plain'} paths have no metal slimes`);
  assert.eq(ordinary.map(c => c.id).join(), relocated.map(c => c.id).join(), 'safety leaves identities intact');
  for (const c of [...ordinary, ...relocated]) assert.eq(Math.abs(cellOf(c) % NB - 30), 1, 'every slime is adjacent to the path');
  for (const c of relocated) assert.gte(Math.floor(cellOf(c) / NB), NB - 5, 'restricted path verges remain empty');
  assert.eq(slimes(false, new Set(ordinary.map(c => c.id))).length, 0, 'defeated slimes remain gone');
  assert.eq(pathLift().call({ tileEdgeM: NB * CM }, [], [], NB, 3, 4, CM, new Uint8Array(NB * NB).fill(T.SAND), {}, new Set()).length, 0, 'a pathless beach has no metal slime');
});

test('path fauna: Greenway deer use safe verges and stable catch identities', () => {
  const deer=(...args)=>pathPopulation(...args).filter(c=>c.kind==='deer');
  const a=deer(false,new Set(),'greenway'), b=deer(true,new Set(),'greenway');
  assert.eq(a.length,Math.min(4,Math.floor(NB*CM/100)));
  assert.gt(a.length,0);
  assert.eq(a.map(c=>c.id).join(),b.map(c=>c.id).join());
  for(const c of b) {
    assert.eq(Math.abs(cellOf(c)%NB-30),1);
    assert.gte(Math.floor(cellOf(c)/NB),NB-5);
  }
  assert.eq(deer(false,new Set(a.map(c=>c.id)),'greenway').length,0);
});

// Owner, Nov 2026: "there should be more animals along paths depending on
// variant". Each friendly path theme declares its own animals as pathFauna
// rows; the hostile themes stay bare, and a plain path adds none.
test('path fauna: each path theme seats its own declared animals beside the path', () => {
  const expected = { lantern: ['cat'], barricade: ['dog'], promenade: ['crab', 'metal_slime'], greenway: ['deer', 'rabbit'],
    berry_trail: ['rabbit'], rocky_path: ['rabbit'], grassy_lane: ['rabbit'], old_growth_path: ['deer'],
    haunted_forest_path: ['crow'], way_of_variety: ['chicken'] };
  for (const [variant, kinds] of Object.entries(expected)) {
    const rows = StreetVariants.VARIANT_BY_ID[variant].pathFauna, placed = pathPopulation(false, new Set(), variant);
    assert.eq(Object.keys(rows).sort().join(), kinds.join(), `${variant} declares its animals`);
    for (const kind of kinds) {
      const mine = placed.filter(c => c.kind === kind);
      assert.eq(mine.length, Math.min(rows[kind].max, Math.floor(NB * CM / rows[kind].perPathM)), `${variant} ${kind} count follows its row`);
      for (const c of mine) assert.eq(Math.abs(cellOf(c) % NB - 30), 1, `${variant} ${kind} stands beside the path`);
    }
    assert.eq(new Set(placed.map(c => c.id)).size, placed.length, `${variant} ids are unique`);
    assert.eq(new Set(placed.map(cellOf)).size, placed.length, `${variant} seats are distinct`);
    assert.eq(placed.map(c => c.id).join(), pathPopulation(false, new Set(), variant).map(c => c.id).join(), `${variant} is deterministic`);
    assert.eq(pathPopulation(false, new Set(placed.map(c => c.id)), variant).length, 0, `${variant} caught animals stay gone`);
  }
  for (const variant of ['golden_path', 'slime_trail', 'spider_path', 'poison_path', 'fire_path', 'paralysis_path', 'confusion_path', ''])
    assert.eq(pathPopulation(false, new Set(), variant).length, 0, `${variant || 'plain'} paths add no animals`);
});

test('path fauna: each Park Path keeps one butterfly type, 1–3 seats and stable catches', () => {
  const run = (keys, caught = new Set(), reverse = false, blocked = false) => {
    const grid = new Uint8Array(NB * NB).fill(T.PARK), cells = [], lines = [];
    const spawnWhy = new Uint16Array(NB * NB);
    keys.forEach((key, n) => {
      const x = 20 + n * 30;
      for (let y = 5; y < NB - 5; y++) {
        const i = y * NB + x; grid[i] = T.PATH; cells.push(i);
        if (blocked && y < NB - 12) for (const dx of [-1, 1]) spawnWhy[i + dx] = WorldGen.SPAWN_WHY.RESTRICTED;
      }
      const rec = { key, variant: 'parkpath', size: 'path', halfW: 2,
        line: [{ x: x + .5, y: 5.5 }, { x: x + .5, y: NB - 5.5 }] };
      lines.push(rec, { ...rec }); // Duplicate source fragments cannot multiply the budget.
    });
    const entry = { grid, cellsPerEdge: NB, streetArea: new Uint8Array(NB * NB).fill(1),
      streetAreaVariants: new Uint8Array(NB * NB).fill(StreetVariants.VARIANT_BY_ID.parkpath.code),
      streetIndex: { extent: NB, dressingLines: reverse ? lines.reverse() : lines } };
    return pathLift().call({ tileEdgeM: NB * CM }, [], reverse ? cells.reverse() : cells,
      NB, 3, 4, CM, grid, { spawnWhy }, caught, entry);
  };
  const seen = new Set();
  for (let seed = 0; seed < 16; seed++) {
    const keys = ['park-a-' + seed, 'park-b-' + seed], a = run(keys), b = run(keys, new Set(), true);
    const signature = list => list.map(c => `${c.id}@${c.x},${c.y}`).sort().join('|');
    assert.eq(signature(a), signature(b), 'input order does not change a path population');
    for (const x of [20, 50]) {
      const residents = a.filter(c => Math.abs(cellOf(c) % NB - x) === 1);
      assert.gte(residents.length, 1); assert.lte(residents.length, 3);
      assert.eq(new Set(residents.map(c => c.kind)).size, 1, 'one type per path');
      assert.truthy(SpriteLayout.BUTTERFLY_VARIANTS.some(row => row.id === residents[0].kind));
      seen.add(residents[0].kind);
    }
    const relocated = run(keys, new Set(), false, true);
    assert.eq(a.map(c => c.id).sort().join(), relocated.map(c => c.id).sort().join(), 'safety keeps catch identities');
    assert.eq(run(keys, new Set(a.map(c => c.id))).length, 0, 'caught butterflies stay caught');
  }
  assert.gt(seen.size, 1, 'different path keys select different butterfly types');
});

test('shore fauna: crabs on shore sand only, gulls on the beach only, counted off the waterline', () => {
  const b = beach();
  const out = seat(b);
  const crabs = out.filter((c) => c.kind === 'crab'), gulls = out.filter((c) => c.kind === 'gull');
  const shore = new Set(b.shore.cells), pier = new Set(b.pierCells);
  const want = (k, lenM) => HabitatSpawns.faunaCount(Math.min(SHORE_FAUNA[k].max, Math.floor(lenM / SHORE_FAUNA[k].perShoreM)));
  assert.eq(crabs.length, want('crab', b.shore.shoreM), 'waterline budget uses the shared animal density');
  assert.eq(gulls.length, want('gull', b.shore.shoreM), 'gulls count the beach waterline only');
  assert.gt(crabs.length, 14, 'ordinary beaches have a common crab population');
  for (const c of crabs) assert.eq(c.shiny, faunaShiny(c.kind, c.id), 'hostile crabs retain their animal shiny chance');
  assert.gt(gulls.length, 0);
  for (const c of crabs) {
    assert.truthy(shore.has(cellOf(c)), `crab ${c.id} on shore sand`);
    assert.eq(b.grid[cellOf(c)], T.SAND);
  }
  for (const g of gulls) assert.truthy(shore.has(cellOf(g)), `gull ${g.id} on the beach`);
  for (const c of out) {
    const at = c._habitatSpawn;
    assert.eq(c.id, WorldGen.cellId(c.kind, 3, 4, at.sourceCx, at.sourceCy), 'the canonical cell keeps the saved identity when occupancy relocates its seat');
    assert.truthy(shore.has(at.sourceCy * NB + at.sourceCx) || pier.has(at.sourceCy * NB + at.sourceCx), 'the identity belongs to its raw shore habitat');
  }
  assert.eq(new Set(out.map((c) => c.id)).size, out.length, 'each canonical identity is unique');
  assert.eq(new Set(out.map(cellOf)).size, out.length, 'all shore species share physical seat reservations');
});

test('shore fauna: animals of different species share a spacing preference', () => {
  const out = seat(beach());
  for (let a = 0; a < out.length; a++) for (let b = a + 1; b < out.length; b++) {
    const ia = cellOf(out[a]), ib = cellOf(out[b]);
    assert.gte(Math.max(Math.abs(ia % NB - ib % NB), Math.abs(Math.floor(ia / NB) - Math.floor(ib / NB))),
      HabitatSpawns.FAUNA_SPACING_CELLS, 'a spacious beach spreads animals across species');
  }
});

test('shore fauna: no shore, no crabs — inland sand and a tile without water hold none', () => {
  const b = beach();
  assert.eq(seat({ ...b, shore: null, pierCells: [] }).length, 0, 'the sandpit alone seats nothing');
  const pierOnly = seat({ ...b, shore: null });
  assert.falsy(pierOnly.some((c) => c.kind === 'crab' || c.kind === 'gull'), 'a pier holds neither crabs nor gulls');
});

test('shore fauna: deterministic, each species on its own stream, a catch hides without moving the rest', () => {
  const b = beach();
  const a = seat(b), again = seat(beach());
  assert.eq(a.map((c) => c.id).join(), again.map((c) => c.id).join(), 'two builds, the same seats');
  const crabsOnly = seat(b, new Set(), ['crab']);
  assert.eq(crabsOnly.map((c) => c.id).join(), a.filter((c) => c.kind === 'crab').map((c) => c.id).join(),
    'the crabs do not move whether or not the gull draws');
  const gullsOnly = seat(b, new Set(), ['gull']);
  assert.eq(gullsOnly.map((c) => c.id).join(), a.filter((c) => c.kind === 'gull').map((c) => c.id).join(),
    'nor the gulls whether or not the crab draws');
  const gone = a[0].id;
  const after = seat(b, new Set([gone]));
  assert.eq(after.map((c) => c.id).join(), a.filter((c) => c.id !== gone).map((c) => c.id).join(),
    'a caught crab is hidden; every other seat stays');
});

test('shore fauna: the shore pass runs inside spawnInTile, after every shared draw (source pin)', () => {
  const s = SPAWN_IN_TILE_SRC;
  const call = s.indexOf('this.spawnShoreFauna(creatures, shore, pierCells');
  assert.gt(call, 0, 'spawnInTile seats the shore fauna');
  assert.lt(call, s.indexOf('this._cullOffLiveGround('), 'before the per-player cull');
  assert.gt(call, s.indexOf('const EXTRA_X_COUNT'), 'after the tile stream\'s last draw');
  assert.truthy(/else if \(t === WorldGen\.T\.PIER\) pierCells\.push/.test(s), 'the pier cells come out of the one grid pass');
});

test('shore fauna: beach nexus coverage excludes ambient shore and pier animals', () => {
  const b = beach(); b.coverage = new Uint16Array(NB * NB);
  for (const i of b.shore.cells) b.coverage[i] = 1;
  for (const i of b.pierCells) b.coverage[i] = 1;
  assert.eq(seat(b).length, 0);
  for (const i of b.shore.cells) if (i < NB * 20) b.coverage[i] = 0;
  const animals = seat(b);
  assert.gt(animals.length, 0);
  assert.truthy(animals.every(c => !b.coverage[cellOf(c)]));
});

// The shoreline length owns abundance; safety removes destinations only.
test('shore fauna: restricted shore holes preserve population counts when legal fringe remains', () => {
  const baseline = seat(beach()), b = beach();
  b.spawnWhy = new Uint16Array(NB * NB);
  for (const i of [...b.shore.cells, ...b.pierCells]) if (Math.floor(i / NB) < 70)
    b.spawnWhy[i] = WorldGen.SPAWN_WHY.RESTRICTED;
  const relocated = seat(b);
  for (const kind of SHORE_FAUNA_ORDER)
    assert.eq(relocated.filter(c => c.kind === kind).length, baseline.filter(c => c.kind === kind).length,
      `${kind}: holes do not suppress the shoreline budget`);
  for (const c of relocated) assert.eq(b.spawnWhy[cellOf(c)], 0, 'shore fauna choose a legal seat');
});

function nativeBeach() {
  const b = beach(); b.coverage = new Uint16Array(NB * NB);
  for (const i of [...b.shore.cells, ...b.pierCells]) b.coverage[i] = 1;
  b.entry = { cellsPerEdge: NB, tileEdgeM: NB * CM, grid: b.grid,
    zone: { coverage: b.coverage, anchors: [
      { key: 'native_beach', kind: 'beach', variant: 'shellwater_strand', gx: 10, gy: 10 }] } };
  return b;
}
test('shore fauna: every Nexus excludes generic shore top-ups, including after authored captures', () => {
  for (const variant of ['pirate_cove', 'shellwater_strand', 'mystic_reef', 'marine_meadow']) {
    const b = nativeBeach();
    b.entry.zone.anchors[0].variant = variant;
    b.entry.zone.anchors[0].kind = variant === 'marine_meadow' ? 'grove' : 'beach';
    b.authored = [{ kind: 'crab', id: 'authored_crab', x: 3 * NB * CM + CM / 2, y: 4 * NB * CM + CM / 2 }];
    assert.eq(seat(b).length, 0, variant + ' keeps its own population');
    assert.eq(seat(b, new Set(['authored_crab'])).length, 0, 'capture never triggers generic replenishment');
    assert.eq(b.entry.shorePopulation.length, 0, 'no ambient budget belongs to a Nexus');
  }
});

test('shore fauna: safety relocation preserves canonical identities and captured animals stay gone', () => {
  const original = seat(beach());
  const holes = beach(); holes.spawnWhy = new Uint16Array(NB * NB);
  for (const i of [...holes.shore.cells, ...holes.pierCells]) if (Math.floor(i / NB) < 70)
    holes.spawnWhy[i] = WorldGen.SPAWN_WHY.RESTRICTED;
  const relocated = seat(holes);
  assert.eq(relocated.map(c => c.id).join('|'), original.map(c => c.id).join('|'),
    'safety may move seats, but cannot mint different animal identities');
  const caught = original.find(c => c._habitatSpawn.sourceCy < 70).id;
  const after = seat(holes, new Set([caught]));
  assert.eq(after.map(c => `${c.id}@${c.x},${c.y}`).join('|'),
    relocated.filter(c => c.id !== caught).map(c => `${c.id}@${c.x},${c.y}`).join('|'),
    'an original captured animal stays gone without releasing its relocated seat');
});


test('shore fauna: foreign cave and unresolved Road Variant owners cannot receive ordinary shore populations', () => {
  for (const owner of ['cave', 'road']) {
    const b = nativeBeach(); delete b.entry.zone; b.coverage = null;
    if (owner === 'cave') b.entry.caveAreas = { reserved: new Set([...b.shore.cells, ...b.pierCells]) };
    else b.entry.streetArea = new Uint8Array(NB * NB).fill(1);
    const out = seat(b);
    assert.eq(out.length, 0, `${owner}: absence of a population profile cannot reopen a claimed shore`);
  }
});

})();
