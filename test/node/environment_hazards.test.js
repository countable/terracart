(function () {
  async function fixture(run) {
    const W = WorldGen, originals = new Map(), veto = W.privateVetoAt, rng = W.makeRng;
    const entries = [];
    for (let tx = 0; tx < 2; tx++) {
      const key = W.tileKey(tx, 0); originals.set(key, W.tileCache.get(key));
      const entry = { cellsPerEdge: 8, grid: new Uint8Array(64).fill(W.T.CAVE_FLOOR), objects: [], creatures: [],
        _spawnOpts: { roadMask: new Uint8Array(64), spawnWhy: new Uint32Array(64), occupied: new Set() } };
      W.tileCache.set(key, entry); entries.push(entry);
    }
    W.privateVetoAt = () => false; W.makeRng = () => () => .99;
    const scene = { depth: 1, cellsPerTile: 8, cellM: 8, mPerPx: 64 / W.TILE_PX,
      originPx: { x: 0, y: 0 }, startWorldM: { x: 0, y: 0 }, playerM: { x: 28, y: 28 },
      save: { energy: 100 },
      cellAt(x, y) { const tx = Math.floor(x / 64), ty = Math.floor(y / 64);
        const ix = Math.floor(x / 8) - tx * 8, iy = Math.floor(y / 8) - ty * 8;
        const e = W.tileCache.get(W.tileKey(tx, ty));
        return { tx, ty, ix, iy, cellIX: tx * 8 + ix, cellIY: ty * 8 + iy,
          loaded: !!e, type: e?.grid[iy * 8 + ix] }; },
      _losePlayerEnergy(n) { this.save.energy -= n; return n; }, _popEnergy() {},
    };
    try { await run(scene, entries); } finally {
      for (const [key, before] of originals) { if (before) W.tileCache.set(key, before); else W.tileCache.delete(key); }
      W.privateVetoAt = veto; W.makeRng = rng;
    }
  }
  const advance = (s, ms) => { for (let t = 0; t < ms; t += 100) EnvironmentHazards.tick(s, Math.min(100, ms - t) / 1000); };
  test('quicksand: standing and slow motion sink; actual speed at 1 m/s lifts the player', () => fixture((s, entries) => {
    s.depth = 2; entries[0].depth = 2;
    entries[0].grid[27] = WorldGen.T.SAND;
    entries[0].caveAreas = { quicksand: new Set([27]) };
    const step = (seconds, speed=0) => {
      for(let t=0;t<Math.round(seconds*10);t++) {
        s.playerM.x += speed*.1;
        EnvironmentHazards.quicksandTick(s,.1);
      }
    };
    step(2); assert.inRange(s._quicksand.amount,.499,.501); assert.eq(s.save.energy,100);
    step(1,.5); assert.inRange(s._quicksand.amount,.749,.751);
    step(1,1); assert.inRange(s._quicksand.amount,.249,.251, 'exact threshold rises');
    step(1,1); assert.eq(s._quicksand.amount,0);
    step(4); assert.eq(s._quicksand.amount,1); assert.eq(s.save.energy,100, 'no damage before fully sunk');
    step(1); assert.lt(s.save.energy,100, 'full sink starts damage');
    const energy=s.save.energy;
    step(.2,1);assert.lt(s._quicksand.amount,1);assert.eq(s.save.energy,energy, 'rising stops damage');
    s.playerM.y+=8;EnvironmentHazards.quicksandTick(s,.1);assert.eq(s._quicksand,null,'ordinary ground clears exposure');
  }));
  test('quicksand: mask, depth, flight and death gates prevent stale exposure', () => fixture((s, entries) => {
    s.depth=entries[0].depth=2;entries[0].grid[27]=WorldGen.T.SAND;
    entries[0].caveAreas={quicksand:new Set([27])};
    EnvironmentHazards.quicksandTick(s,.1);assert.gt(s._quicksand.amount,0);
    entries[0].caveAreas.quicksand.clear();EnvironmentHazards.quicksandTick(s,.1);assert.eq(s._quicksand,null,'ordinary sand is safe');
    entries[0].caveAreas.quicksand.add(27);EnvironmentHazards.quicksandTick(s,.1);
    s.depth=3;EnvironmentHazards.quicksandTick(s,.1);assert.eq(s._quicksand,null,'old floor mask cannot follow player');
    s.depth=2;s.isDragonActive=()=>true;EnvironmentHazards.quicksandTick(s,.1);assert.eq(s._quicksand,null);
    s.isDragonActive=()=>false;s.save.energy=0;EnvironmentHazards.quicksandTick(s,.1);assert.eq(s._quicksand,null);
    s.save.energy=100;s._obstacleStep={liftPx:3};EnvironmentHazards.quicksandTick(s,.1);assert.eq(s._quicksand,null,'support stays above the sand');
    s._obstacleStep=null;s.depth=0;EnvironmentHazards.quicksandTick(s,.1);assert.eq(s._quicksand,null,'surface is safe');
  }));

  test('environment hazards: vent cycles repeat exact inactive warning active intervals', () => fixture(s => {
    s.depth = 3;   // poison, fire and paralysis vent from the third floor down
    const h = EnvironmentHazards.create(s, 'vent', { cellIX: 3, cellIY: 3 }, 'v', () => .5, 'fire');
    const list = EnvironmentHazards.lists(s); list.vents.push(h);
    const cases = [[0, 'inactive', 5], [4999, 'inactive', 5], [5000, 'warning', 6],
      [6500, 'warning', 7], [7999, 'warning', 7], [8000, 'active', 8], [11000, 'inactive', 5]];
    for (const [ms, phase, frame] of cases) {
      h.elapsedMs = ms; EnvironmentHazards.update(h); assert.eq(h.phase, phase); assert.eq(h.frame, frame);
    }
    h.elapsedMs = 0; advance(s, 7900); assert.eq(s.save.energy, 100, 'warning does no damage');
    advance(s, 100); assert.lt(s.save.energy, 100);
    const after = s.save.energy; advance(s, 900); assert.eq(s.save.energy, after, 'one-second contact cadence');
    advance(s, 100); assert.lt(s.save.energy, after);
    assert.eq(s.save.conditions.burning.remainingMs, 6000);
  }));
  test('environment hazards: poison and paralysis vents burst their own gas and strike nothing', () => fixture(s => {
    s.depth = 3;   // poison, fire and paralysis vent from the third floor down
    const C = EnvironmentHazards.CONFIG.vent;
    for (const kind of ['poison', 'paralysis']) {
      s.save.conditions = {}; s._mushroomGas = null;
      const h = EnvironmentHazards.create(s, 'vent', { cellIX: 3, cellIY: 3 }, kind, () => .5, kind);
      h.elapsedMs = C.gasInactiveMs + C.warningMs - 100; EnvironmentHazards.lists(s).vents = [h]; EnvironmentHazards.tick(s, .1);
      assert.eq(h.phase, 'active');
      assert.eq(s.save.energy, 100, kind + ' vent never strikes');
      assert.eq(MushroomGas.cells(s).map(c => c.kind).join(), kind, 'one burst of ' + kind + ' gas');
      MushroomGas.contact(s, MushroomGas.state(s));
      assert.eq(s.save.conditions[MushroomGas.KINDS[kind].condition].remainingMs, MushroomGas.KINDS[kind].durationMs);
    }
  }));
  test('environment hazards: a fire vent eruption lights burning ground on its cell and the four beside it, every cycle', () => fixture((s, entries) => {
    s.depth = 3;
    const lit = [];
    s._igniteGroundCell = (cell, now, opts) => {
      const ok = GroundFire.ignite(s.save, cell.depth, cell.cellIX, cell.cellIY, now, Math.random, opts);
      if (ok) lit.push(`${cell.cellIX},${cell.cellIY}`);
      return ok;
    };
    entries[0].grid[3 * 8 + 4] = WorldGen.T.CAVE_WALL;   // east of the vent is rock
    const C = EnvironmentHazards.CONFIG.vent, row = EnvironmentHazards.VENTS.fire;
    const h = EnvironmentHazards.create(s, 'vent', { cellIX: 3, cellIY: 3 }, 'fire', () => .5, 'fire');
    EnvironmentHazards.lists(s).vents = [h];
    s.playerM = { x: 60, y: 60 };   // well away: the vent's own strike is not under test
    h.elapsedMs = C.inactiveMs + C.warningMs - 100; EnvironmentHazards.tick(s, .1);
    assert.eq(lit.sort().join(' '), '2,3 3,2 3,3 3,4', 'the vent cell and its floor neighbours, never the rock');
    const fire = s.save.groundFire[GroundFire.key(3, 3, 3)];
    assert.eq(fire.until - fire.litAt, row.groundFireMs);
    EnvironmentHazards.tick(s, .1);
    assert.eq(lit.length, 4, 'one lighting per eruption, not per frame');
    // Out and burnt, the same cells light again at the next eruption.
    for (const f of Object.values(s.save.groundFire)) f.extinguished = true;
    h.elapsedMs = 2 * (C.inactiveMs + C.warningMs + C.activeMs) - C.activeMs - 100;
    EnvironmentHazards.update(h);   // the next cycle's warning
    EnvironmentHazards.tick(s, .1);
    assert.eq(lit.length, 8, 'relit each cycle');
    assert.falsy(GroundFire.ignite(s.save, 3, 3, 3, Date.now()), 'ordinary fire still burns a cell only once');
  }));
  test('environment hazards: sealed floors never open sinkholes', () => fixture((s) => {
    s.depth = 2;
    const sealed = EnvironmentHazards.create(s, 'sinkhole', { cellIX: 3, cellIY: 3 }, 'hole');
    assert.falsy(EnvironmentHazards.eligible(s, sealed), '2 -> 3 belongs to the elevator');
    s.depth = 6;
    const wizard = EnvironmentHazards.create(s, 'sinkhole', { cellIX: 3, cellIY: 3 }, 'hole');
    assert.falsy(EnvironmentHazards.eligible(s, wizard), '6 -> 7 belongs to the wizard key');
    s.depth = 5;
    const open = EnvironmentHazards.create(s, 'sinkhole', { cellIX: 3, cellIY: 3 }, 'hole');
    assert.truthy(EnvironmentHazards.eligible(s, open), '5 -> 6 keeps its pits');
  }));
  test('environment hazards: sinkhole 2x2 footprint crosses seams and refuses every blocked cell', () => fixture((s, entries) => {
    const h = EnvironmentHazards.create(s, 'sinkhole', { cellIX: 7, cellIY: 3 }, 'hole');
    assert.eq(h.x, 64); assert.eq(h.y, 32);
    assert.eq(EnvironmentHazards.footprint(s, h).length, 4);
    assert.truthy(EnvironmentHazards.eligible(s, h));
    entries[1].grid[4 * 8] = WorldGen.T.BUILDING;
    assert.falsy(EnvironmentHazards.eligible(s, h), 'far corner across seam blocks whole region');
    entries[1].grid[4 * 8] = WorldGen.T.CAVE_FLOOR;
    for (const why of ['RESTRICTED', 'FARM_INTERIOR', 'QUIET', 'KERB', 'JUNCTION_SOFT']) {
      entries[1]._spawnOpts.spawnWhy[4 * 8] = WorldGen.SPAWN_WHY[why];
      assert.falsy(EnvironmentHazards.eligible(s, h), why);
    }
    entries[1]._spawnOpts.spawnWhy.fill(0); entries[1]._spawnOpts.roadMask[4 * 8] = 1;
    assert.falsy(EnvironmentHazards.eligible(s, h)); entries[1]._spawnOpts.roadMask.fill(0);
    entries[1].objects.push({ x: 68, y: 36, kind: 'house' });
    assert.falsy(EnvironmentHazards.eligible(s, h), 'newly placed structure blocks');
  }));
  test('environment hazards: cave-ins refuse the shared parking/road suppression reason', () => fixture((s, entries) => {
    s.depth = 0; entries[0].grid.fill(WorldGen.T.TAR_YARD);
    entries[0].zone = { anchors: [{ kind: 'tar', variant: 'seep' }], coverage: new Uint16Array(64).fill(1) };
    const h = EnvironmentHazards.create(s, 'cavein', { cellIX: 3, cellIY: 3 }, 'parking-cavein');
    assert.truthy(EnvironmentHazards.eligible(s, h), 'Seep ground can collapse');
    entries[0]._spawnOpts.spawnWhy[3 * 8 + 3] = WorldGen.SPAWN_WHY.KERB;
    assert.falsy(EnvironmentHazards.eligible(s, h), 'parking or MD/LG suppression excludes collapse');
  }));
  test('environment hazards: clocks pause with foreground ticks and retain depth-local state', () => fixture(s => {
    const h = EnvironmentHazards.create(s, 'sinkhole', { cellIX: 3, cellIY: 3 }, 'hole', () => 0);
    EnvironmentHazards.lists(s).sinkholes.push(h);
    assert.eq(h.openMs, 5000); h.elapsedMs = 4900;
    EnvironmentHazards.tick(s, 0); assert.eq(h.elapsedMs, 4900);
    s.playerM = { x: 4, y: 4 }; EnvironmentHazards.tick(s, 600); assert.eq(h.elapsedMs, 5000, 'suspension contributes at most one bounded foreground slice');
    assert.eq(h.phase, 'opening'); assert.eq(h.frame, 3); s.depth = 2; advance(s, 1000); assert.eq(h.elapsedMs, 5000);
    s.depth = 1; h.elapsedMs = 10240; EnvironmentHazards.update(h); assert.eq(h.phase, 'closing');
    advance(s, 600); assert.eq(EnvironmentHazards.lists(s).sinkholes.length, 0);
  }));
  test('environment hazards: falling retries failed destinations and only marks a successful descent', () => fixture(async s => {
    const old = globalThis.HazardFalls, h = EnvironmentHazards.create(s, 'sinkhole', { cellIX: 3, cellIY: 3 }, 'hole', () => 1);
    let calls = 0; globalThis.HazardFalls = { fall: async () => { calls++; return calls > 1; } };
    try {
      EnvironmentHazards.lists(s).sinkholes.push(h); h.elapsedMs = 5140;
      EnvironmentHazards.tick(s, .1); await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
      assert.eq(calls, 1); assert.falsy(h.fallTriggered);
      advance(s, 900); assert.eq(calls, 1);
      advance(s, 100); await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
      assert.eq(calls, 2); assert.truthy(h.fallTriggered);
      advance(s, 1000); assert.eq(calls, 2);
    } finally { globalThis.HazardFalls = old; }
  }));
  test('environment hazards: seeded visit generation is stable and vents never appear on surface', () => fixture(s => {
    WorldGen.makeRng = () => () => 0;
    EnvironmentHazards.observe(s);
    const before = JSON.stringify(EnvironmentHazards.lists(s).vents);
    assert.eq(EnvironmentHazards.lists(s).vents.length, 1);
    EnvironmentHazards.lists(s).vents = []; EnvironmentHazards.observe(s);
    assert.eq(EnvironmentHazards.lists(s).vents.length, 0, 'standing cannot reroll');
    s._environmentHazards = new Map(); EnvironmentHazards.observe(s);
    assert.eq(JSON.stringify(EnvironmentHazards.lists(s).vents), before);
    s.depth = 0; EnvironmentHazards.observe(s); assert.eq(EnvironmentHazards.lists(s).vents.length, 0);
  }));
  test('environment hazards: immunity protects contact damage and live structures cancel warning holes', () => fixture((s, entries) => {
    const v = EnvironmentHazards.create(s, 'vent', { cellIX: 3, cellIY: 3 }, 'v', () => .5, 'fire');
    EnvironmentHazards.lists(s).vents = [v]; s.save.fireResistancePotionUntil = Date.now() + 100000;
    v.elapsedMs = 7900; EnvironmentHazards.tick(s, .1);
    assert.eq(s.save.energy, 100); assert.falsy(Conditions.active(s.save, 'burning'));
    v.kind = 'poison'; v.nextContactMs = 0; s.save.immortalPotionUntil = Date.now() + 100000;
    EnvironmentHazards.tick(s, .1); assert.eq(s.save.energy, 100);
    const h = EnvironmentHazards.create(s, 'sinkhole', { cellIX: 3, cellIY: 3 }, 'hole');
    EnvironmentHazards.lists(s).sinkholes.push(h); h.elapsedMs = 4900;
    entries[0].objects.push({ x: 36, y: 36, kind: 'house' });
    EnvironmentHazards.tick(s, .1); assert.eq(h.phase, 'closed');
    assert.eq(EnvironmentHazards.lists(s).sinkholes.length, 0);
  }));
  test('environment hazards: sinkholes cannot enter or occupy the reserved arena floor', () => fixture(s => {
    for (const depth of [WorldGen.ARENA_DEPTH - 1, WorldGen.ARENA_DEPTH]) {
      s.depth = depth;
      const h = EnvironmentHazards.create(s, 'sinkhole', { cellIX: 3, cellIY: 3 }, 'arena');
      assert.falsy(EnvironmentHazards.eligible(s, h));
    }
  }));
  test('environment hazards: a full vent budget follows travel and revisits restore deterministic seats', () => fixture((s, entries) => {
    WorldGen.makeRng = () => () => 0;
    EnvironmentHazards.observe(s);
    const first = EnvironmentHazards.lists(s).vents[0], id = first.id;
    for (let i = 1; i < EnvironmentHazards.CONFIG.vent.maxPresent; i++) {
      EnvironmentHazards.lists(s).vents.push(EnvironmentHazards.create(s, 'vent', { cellIX: 4, cellIY: 4 }, `old${i}`));
    }
    const key = WorldGen.tileKey(8, 0), old = WorldGen.tileCache.get(key);
    WorldGen.tileCache.set(key, entries[1]);
    try {
      s.playerM.x += 512; EnvironmentHazards.observe(s);
      const nearby = EnvironmentHazards.lists(s).vents;
      assert.eq(nearby.length, 1, 'old distant vents release the full budget');
      assert.truthy(nearby[0].x > 512, 'walking into the next region still discovers vents');
      s.playerM.x -= 512; EnvironmentHazards.observe(s);
      assert.eq(EnvironmentHazards.lists(s).vents[0].id, id);
      assert.eq(EnvironmentHazards.lists(s).vents[0].phase, 'inactive');
    } finally { if (old) WorldGen.tileCache.set(key, old); else WorldGen.tileCache.delete(key); }
  }));
  test('environment hazards: idle validation is throttled but dangerous transitions always recheck', () => fixture((s, entries) => {
    s.depth = 3;   // poison, fire and paralysis vent from the third floor down
    const gate = WorldGen.isSpawnCell; let checks = 0;
    WorldGen.isSpawnCell = (...args) => { checks++; return gate(...args); };
    try {
      const h = EnvironmentHazards.create(s, 'vent', { cellIX: 3, cellIY: 3 }, 'v', () => .5, 'fire');
      EnvironmentHazards.lists(s).vents.push(h);
      for (let i = 0; i < 60; i++) EnvironmentHazards.tick(s, 1 / 60);
      assert.eq(checks, 1, 'one object/spawn scan per second, not one per rendered frame');
      h.elapsedMs = 7900; h.nextValidationMs = 99999;
      entries[0].objects.push({ x: 28, y: 28, kind: 'house' });
      EnvironmentHazards.tick(s, .1);
      assert.eq(checks, 2, 'active transition bypasses the validation timer');
      assert.eq(EnvironmentHazards.lists(s).vents.length, 0);
      assert.eq(s.save.energy, 100);
    } finally { WorldGen.isSpawnCell = gate; }
  }));
  test('environment hazards: sinkhole plays both opening frames before its timed open hold', () => fixture(s => {
    const h = EnvironmentHazards.create(s, 'sinkhole', { cellIX: 3, cellIY: 3 }, 'opening', () => 0);
    for (const [time, phase, frame] of [[4999, 'warning', 2], [5000, 'opening', 3],
      [5120, 'opening', 4], [5240, 'open', 5], [10240, 'closing', 7], [10840, 'closed', 11]]) {
      h.elapsedMs = time; EnvironmentHazards.update(h); assert.eq(h.phase, phase); assert.eq(h.frame, frame);
    }
  }));
  function quarry(s, entries, variant = 'quarry-strip-mine') {
    s.depth = 0;
    for (const e of entries) {
      e.grid.fill(WorldGen.T.ROCK);
      e.zone = { anchors: [{ kind: 'quarry', variant }], coverage: new Uint16Array(64).fill(1) };
    }
    WorldGen.makeRng = () => () => 0;
  }
  // Cave-ins belong to the dungeon floor (L1) only.
  function dungeon(s, entries) {
    s.depth = EnvironmentHazards.CONFIG.cavein.dungeonDepth;
    for (const e of entries) { e.grid.fill(WorldGen.T.CAVE_FLOOR); delete e.zone; }
    WorldGen.makeRng = () => () => 0;
  }
  test('environment hazards: quarry interiors remain free of ambient vents, cave-ins and sinkholes', () => fixture((s, entries) => {
    for (const row of ZoneVariants.forKind('quarry')) {
      s.save.caveIns = {}; s._environmentHazards = new Map(); quarry(s, entries, row.id); EnvironmentHazards.observe(s);
      const state = EnvironmentHazards.lists(s);
      assert.eq(state.vents.length, 0, row.id); assert.eq(state.caveins.length, 0, row.id);
      assert.eq(state.sinkholes.length, 0, row.id);
      const h = EnvironmentHazards.create(s, 'vent', { cellIX: 3, cellIY: 3 }, 'quarry-vent', () => .5, 'fire');
      assert.falsy(EnvironmentHazards.eligible(s, h), `${row.id}: no ambient surface vent seat`);
    }
  }));
  function stripRim(s, entries) {
    quarry(s, entries);
    for (const e of entries) {
      e.zone.coverage.fill(0);
      e.gameplayTiers = new Uint8Array(64).fill(GameplayTiers.CALM);
    }
    const e = entries[0];
    for (let y = 2; y <= 5; y++) for (let x = 2; x <= 5; x++) {
      e.zone.coverage[y * 8 + x] = 1;
      e.gameplayTiers[y * 8 + x] = GameplayTiers.PASSING;
    }
    // A calm pocket enclosed by the footprint is not its outer edge.
    e.zone.coverage[3 * 8 + 3] = 0;
    e.gameplayTiers[3 * 8 + 3] = GameplayTiers.CALM;
    return e;
  }
  const stepOn = (s, x, y) => EnvironmentHazards.touch(s, s.save, (x + .5) * 8, (y + .5) * 8);
  function rockyRoute(s, entries, type = WorldGen.T.ROAD, variant = 'rocky_path') {
    s.depth=0; WorldGen.makeRng=()=>()=>0;
    for(const e of entries) {
      e.grid.fill(WorldGen.T.GRASS);
      const rec={key:'rocky-collapse',variant,size:type===WorldGen.T.PATH?'path':'minor',halfW:3.5,
        line:[{x:.5,y:3.5},{x:7.5,y:3.5}]};
      e.streetIndex={extent:8,lines:[rec],dressingLines:[rec]};
      for(let x=0;x<8;x++) {e.grid[3*8+x]=type;e._spawnOpts.roadMask[3*8+x]=1;}
    }
  }
  test('rocky cave-ins: road and path contact starts the shared persistent five-second collapse',()=>fixture((s,entries)=>{
    for(const type of [WorldGen.T.ROAD,WorldGen.T.PATH]) {
      s.save.caveIns={};s._environmentHazards=new Map();rockyRoute(s,entries,type);
      assert.eq(StreetVariants.placementOwner(entries[0])(3,3),'rocky_path','road owner');
      assert.truthy(EnvironmentHazards.eligible(s,EnvironmentHazards.create(s,'cavein',{cellIX:3,cellIY:3},'probe'),false),'eligible road seat');
      stepOn(s,3,3);
      const pits=EnvironmentHazards.lists(s).caveins;
      assert.inRange(pits.length,2,5);assert.eq(pits[0].cellIY,3,'actual road contact');
      for(const h of pits) {
        const at=s.cellAt(h.x,h.y),e=entries[at.tx];
        assert.eq(StreetVariants.placementOwner(e)(at.ix,at.iy),'rocky_path');
        assert.inRange(at.iy,2,4,'one-cell verge limit');
      }
      s.playerM={x:4,y:4};WorldGen.makeRng=()=>()=>.99;
      advance(s,4900);assert.eq(pits[0].phase,'warning');
      advance(s,100);assert.eq(pits[0].phase,'open');
      s._environmentHazards=new Map();
      assert.eq(EnvironmentHazards.lists(s).caveins[0].phase,'open','saved pit remains open');
    }
  }));
  test('rocky cave-ins: real route dressing leaves connected interior collapse seats without bypassing rocks',()=>fixture((s,entries)=>{
    const N=64,cellM=7,edge=N*cellM,e=entries[0];s.depth=0;
    Object.assign(s,{cellM,cellsPerTile:N,tileEdgeM:edge,mPerPx:edge/WorldGen.TILE_PX});
    s.cellAt=(x,y)=>{const tx=Math.floor(x/edge),ty=Math.floor(y/edge),ix=Math.floor(x/cellM)-tx*N,iy=Math.floor(y/cellM)-ty*N;
      const tile=WorldGen.tileCache.get(WorldGen.tileKey(tx,ty));
      return{tx,ty,ix,iy,cellIX:tx*N+ix,cellIY:ty*N+iy,loaded:tx===0&&ty===0,type:tile?.grid[iy*N+ix]};};
    e.cellsPerEdge=N;e.grid=new Uint8Array(N*N).fill(WorldGen.T.GRASS);e.wildplants=[];
    e._spawnOpts={roadMask:new Uint8Array(N*N),spawnWhy:new Uint32Array(N*N),occupied:new Set()};
    const rec={key:'rocky-real-dressing',variant:'rocky_path',size:'minor',halfW:3.5,
      line:[{x:8.5,y:32.5},{x:55.5,y:32.5}]};
    e.streetIndex={extent:N,lines:[rec],dressingLines:[rec],hoardPois:[]};
    for(let x=8;x<=55;x++){e.grid[32*N+x]=WorldGen.T.ROAD;e._spawnOpts.roadMask[32*N+x]=1;}
    const dressing=StreetVariants.dress({index:e.streetIndex,tx:0,ty:0,N,tileEdgeM:edge,grid:e.grid,spawnOpts:e._spawnOpts});
    e.objects=dressing.objects;e.wildplants=dressing.wildplants;
    // This is the real spawned-tile occupancy rule, including ordinary loose finds.
    e._spawnOpts.occupied=WorldGen.occupiedIndexSet(WorldGen.tileFrame(e,0,0,edge),e.objects,e.wildplants);
    const owner=StreetVariants.placementOwner(e),eligible=[],blocked=[];
    for(let iy=0;iy<N;iy++)for(let ix=0;ix<N;ix++)if(owner(ix,iy)==='rocky_path'){
      const h=EnvironmentHazards.create(s,'cavein',{cellIX:ix,cellIY:iy},'rocky-probe');
      (EnvironmentHazards.eligible(s,h,false)?eligible:blocked).push({ix,iy});
    }
    assert.gt(blocked.length,0,'rocks and loose finds keep their normal occupancy');
    const interior=eligible.filter(c=>c.ix>9 && c.ix<54);
    assert.gt(interior.length,0,'clear stretches exist well away from route ends');
    assert.truthy(interior.some(a=>interior.some(b=>a.iy===32 && b.iy===32 && b.ix===a.ix+1)),
      'at least two consecutive road cells remain clear');
    WorldGen.makeRng=()=>()=>0;
    for(const {ix,iy}of interior)EnvironmentHazards.touch(s,s.save,(ix+.5)*cellM,(iy+.5)*cellM);
    const pits=EnvironmentHazards.lists(s).caveins;
    assert.gt(pits.length,0,'walking an interior gap forms an actual collapse cluster');
    assert.truthy(pits.every(h=>!e._spawnOpts.occupied.has(s.cellAt(h.x,h.y).iy*N+s.cellAt(h.x,h.y).ix)),
      'no pit bypasses a rock or loose find');
  }));
  test('rocky cave-ins: only owned eligible corridor cells collapse',()=>fixture((s,entries)=>{
    const attempt=(setup)=>{
      s.save.caveIns={};s._environmentHazards=new Map();rockyRoute(s,entries);setup(entries[0]);stepOn(s,3,3);
      assert.eq(EnvironmentHazards.lists(s).caveins.length,0);
    };
    attempt(e=>{WorldGen.makeRng=()=>()=>.08;});
    attempt(e=>{e.streetIndex.lines[0].variant='grassy_lane';});
    attempt(e=>{e.streetIndex.dressingLines.push({key:'a-crossing',variant:'grassy_lane',size:'minor',halfW:3.5,line:[{x:3.5,y:.5},{x:3.5,y:7.5}]});});
    attempt(e=>{e.grid.fill(WorldGen.T.ROAD_MD);});
    attempt(e=>{e.streetIndex.lines[0].line=[{x:.5,y:.5},{x:7.5,y:.5}];});
    attempt(e=>{e.gameplayTiers=new Uint8Array(64).fill(GameplayTiers.PASSING);});
    attempt(e=>{delete e.gameplayTiers;e._spawnOpts.spawnWhy.fill(WorldGen.SPAWN_WHY.RESTRICTED);});
    attempt(e=>{e._spawnOpts.spawnWhy.fill(0);e._spawnOpts.occupied=new Set(Array.from({length:64},(_,i)=>i));});
    attempt(e=>{e._spawnOpts.occupied.clear();e.zone={coverage:new Uint8Array(64).fill(1),anchors:[{kind:'grove',variant:'ancient_grove'}]};});
    attempt(e=>{delete e.zone;WorldGen.privateVetoAt=()=>true;});
  }));
  test('strip mine cave-ins: common calm rim seeds stay on the very edge, excluding interior holes', () => fixture((s, entries) => {
    const e = stripRim(s, entries), cfg = ZoneVariants.byId('quarry-strip-mine').caveIns;
    assert.eq(cfg.chance, .6);
    WorldGen.makeRng = () => () => .59;
    for (const [x, y] of [[3,3],[4,4],[0,3]]) stepOn(s, x, y);
    assert.eq(EnvironmentHazards.lists(s).caveins.length, 0, 'inner holes, passing interior and distant calm ground stay clear');
    stepOn(s, 1, 3);
    const cluster = EnvironmentHazards.lists(s).caveins;
    assert.inRange(cluster.length, 1, 3);
    for (const h of cluster) {
      const at = s.cellAt(h.x, h.y);
      assert.eq(e.gameplayTiers[at.iy * 8 + at.ix], GameplayTiers.CALM);
      assert.truthy(at.ix === 1 && at.iy >= 2 && at.iy <= 5, 'the cluster follows the outside left edge');
      assert.truthy(EnvironmentHazards.eligible(s, h, false));
    }
    assert.eq(Object.keys(s.save.caveIns).length, cluster.length, 'the ordinary cave-in ledger persists edge pits');
    s.save.caveIns = {}; s._environmentHazards = new Map();
    WorldGen.makeRng = () => () => .61;
    stepOn(s, 1, 3);
    assert.eq(EnvironmentHazards.lists(s).caveins.length, 0, 'the configured 60% roll is not guaranteed');
  }));
  test('strip mine cave-ins: Tier 2 boundary seats work while Tier 1/3, roads, paths and occupancy remain protected', () => fixture((s, entries) => {
    const e = stripRim(s, entries), i = 3 * 8 + 1;
    const clear = () => { s.save.caveIns = {}; s._environmentHazards = new Map(); };
    for (const tier of [GameplayTiers.CORE, GameplayTiers.PASSING, GameplayTiers.EXCLUDED]) {
      clear(); e.gameplayTiers[i] = tier; stepOn(s, 1, 3);
      assert.eq(EnvironmentHazards.lists(s).caveins.length, 0, 'only actual calm ground');
    }
    e.gameplayTiers[i] = GameplayTiers.CALM;
    for (const type of [WorldGen.T.ROAD, WorldGen.T.PATH, WorldGen.T.WATER, WorldGen.T.BUILDING]) {
      clear(); e.grid[i] = type; stepOn(s, 1, 3);
      assert.eq(EnvironmentHazards.lists(s).caveins.length, 0, 'transport, water and structures stay clear');
    }
    e.grid[i] = WorldGen.T.ROCK;
    clear(); e._spawnOpts.occupied.add(i); stepOn(s, 1, 3);
    assert.eq(EnvironmentHazards.lists(s).caveins.length, 0, 'occupied rim seat');
    e._spawnOpts.occupied.clear();
    clear(); WorldGen.privateVetoAt = () => true; stepOn(s, 1, 3);
    assert.eq(EnvironmentHazards.lists(s).caveins.length, 0, 'private rim seat');
    WorldGen.privateVetoAt = () => false;
    clear(); e.gameplayTiers[2 * 8 + 3] = GameplayTiers.CALM; stepOn(s, 3, 2);
    assert.eq(EnvironmentHazards.lists(s).caveins.length, 1, 'an explicitly calm inside boundary cell can collapse');
  }));
  test('strip mine cave-ins: tile seams and unloaded neighbours never invent an outer edge', () => fixture((s, entries) => {
    quarry(s, entries);
    for (const e of entries) e.gameplayTiers = new Uint8Array(64).fill(GameplayTiers.CALM);
    stepOn(s, 7, 3);
    assert.eq(EnvironmentHazards.lists(s).caveins.length, 0, 'the quarry continues through the loaded neighbour');
    WorldGen.tileCache.delete(WorldGen.tileKey(1, 0));
    s.save.caveIns = {}; s._environmentHazards = new Map();
    stepOn(s, 7, 3);
    assert.eq(EnvironmentHazards.lists(s).caveins.length, 0, 'missing coverage is not evidence of the physical rim');
  }));
  function tarPit(s, entries, variant) {
    s.depth = 0;
    for (const e of entries) {
      e.grid.fill(WorldGen.T.TAR_YARD);
      e.zone = { anchors: [{ kind: 'tar', variant }], coverage: new Uint16Array(64).fill(1) };
    }
    WorldGen.makeRng = () => () => 0;
  }
  test('environment hazards: Seep tar pits cave in; other tar yards do not', () => fixture((s, entries) => {
    for (const row of ZoneVariants.forKind('tar')) {
      s.save.caveIns = {}; s._environmentHazards = new Map(); tarPit(s, entries, row.id); EnvironmentHazards.observe(s);
      const state = EnvironmentHazards.lists(s), expected = row.id === 'seep';
      assert.eq(!!row.caveIns, expected, row.id);
      if (expected) assert.inRange(state.caveins.length, 2, 5, row.id);
      else assert.eq(state.caveins.length, 0, row.id);
      if (expected) assert.eq(state.sinkholes.length, 0, `${row.id}: no sinkhole beside a collapsing patch`);
    }
  }));
  test('environment hazards: a pit saved on strip-mine ground is inert, not a live hole', () => fixture((s, entries) => {
    quarry(s, entries);
    s.save.caveIns = { old: { depth: 0, cellIX: 3, cellIY: 3, elapsedMs: 5000 } };
    s._environmentHazards = new Map();
    const h = EnvironmentHazards.lists(s).caveins[0];
    assert.truthy(h, 'the saved record is kept');
    s.playerM = { x: 28, y: 28 }; advance(s, 1000);
    assert.truthy(h.blocked, 'off cave-in ground it never swallows the player');
  }));
  test('environment hazards: stepped L1 cluster cells become permanent pits after exactly five foreground seconds', () => fixture((s, entries) => {
    dungeon(s, entries);
    assert.eq(EnvironmentHazards.lists(s).caveins.length, 0, 'hidden until stepped on');
    EnvironmentHazards.observe(s);
    const h = EnvironmentHazards.lists(s).caveins[0];
    assert.truthy(h); assert.eq(h.cellIX, 3); assert.eq(h.cellIY, 3);
    assert.eq(EnvironmentHazards.footprint(s, h).length, 1);
    assert.eq(h.phase, 'warning'); assert.eq(h.frame, 0);
    WorldGen.makeRng = () => () => .99; s.playerM = { x: 4, y: 4 };
    advance(s, 4900); assert.eq(h.phase, 'warning'); assert.eq(h.frame, 2, 'chunks fall away before collapse');
    advance(s, 100); assert.eq(h.phase, 'open'); assert.eq(h.frame, 15);
    advance(s, 30000); assert.eq(h.phase, 'open', 'pit never closes');
    const saved = JSON.parse(JSON.stringify(s.save));
    s.save = saved; s._environmentHazards = new Map();
    const restored = EnvironmentHazards.lists(s).caveins[0];
    assert.eq(restored.id, h.id); assert.eq(restored.phase, 'open'); assert.eq(restored.frame, 15);
    assert.eq(restored.cellIX, 3); assert.eq(restored.widthCells, 1);
  }));
  test('environment hazards: saved cluster warnings resume their foreground clock without a new roll', () => fixture((s, entries) => {
    dungeon(s, entries); EnvironmentHazards.observe(s);
    const h = EnvironmentHazards.lists(s).caveins[0];
    WorldGen.makeRng = () => () => .99; s.playerM = { x: 4, y: 4 };
    advance(s, 2200); s.save = JSON.parse(JSON.stringify(s.save)); s._environmentHazards = new Map();
    const restored = EnvironmentHazards.lists(s).caveins[0];
    assert.eq(restored.elapsedMs, 2200); assert.eq(restored.id, h.id);
    advance(s, 2700); assert.eq(restored.phase, 'warning');
    advance(s, 100); assert.eq(restored.phase, 'open');
  }));
  test('environment hazards: cluster cave-ins keep shared spawn exclusions and live structure protection', () => fixture((s, entries) => {
    dungeon(s, entries); const e = entries[0];
    for (const reason of ['PRIVATE', 'BEHIND_HOUSE', 'RESTRICTED', 'FARMLAND', 'GOLF']) {
      s._environmentHazards = new Map(); e._spawnOpts.spawnWhy[27] = WorldGen.SPAWN_WHY[reason];
      EnvironmentHazards.observe(s); assert.eq(EnvironmentHazards.lists(s).caveins.length, 0, reason);
    }
    e._spawnOpts.spawnWhy.fill(0); e.objects.push({ kind: 'house', x: 28, y: 28 });
    s._environmentHazards = new Map(); EnvironmentHazards.observe(s);
    assert.eq(EnvironmentHazards.lists(s).caveins.length, 0, 'occupied floor remains protected');
    e.objects.length = 0; e.grid[27] = WorldGen.T.CAVE_LAVA;
    s._environmentHazards = new Map(); EnvironmentHazards.observe(s);
    assert.eq(EnvironmentHazards.lists(s).caveins.length, 0, 'lava cannot cave in');
  }));
  test('environment hazards: only L1 triggers deterministic connected cave-in clusters', () => fixture((s, entries) => {
    dungeon(s, entries); EnvironmentHazards.observe(s);
    const cluster = EnvironmentHazards.lists(s).caveins;
    assert.inRange(cluster.length, 2, 5);
    assert.eq(EnvironmentHazards.lists(s).sinkholes.length, 0, 'temporary holes cannot swallow a collapsing patch');
    const first = JSON.stringify(cluster);
    s.save.caveIns = {}; s._environmentHazards = new Map(); EnvironmentHazards.observe(s);
    assert.eq(JSON.stringify(EnvironmentHazards.lists(s).caveins), first);
    const joined = new Set([`${cluster[0].cellIX}:${cluster[0].cellIY}`]);
    for (let n = 0; n < cluster.length; n++) for (const h of cluster)
      if (cluster.some(c => joined.has(`${c.cellIX}:${c.cellIY}`) && Math.abs(c.cellIX - h.cellIX) + Math.abs(c.cellIY - h.cellIY) === 1))
        joined.add(`${h.cellIX}:${h.cellIY}`);
    assert.eq(joined.size, cluster.length, 'every patch cell has a cardinal connection');
    for (const variant of ['quarry-abandoned', 'quarry-crater', 'quarry-stronghold', 'quarry-strip-mine']) {
      s.save.caveIns = {}; s._environmentHazards = new Map(); quarry(s, entries, variant); EnvironmentHazards.observe(s);
      assert.eq(EnvironmentHazards.lists(s).caveins.length, 0, variant);
    }
    for (const depth of [1, 2, 3]) {
      s.save.caveIns = {}; s._environmentHazards = new Map(); s.depth = depth;
      entries.forEach(e => { e.grid.fill(WorldGen.T.CAVE_FLOOR); delete e.zone; });
      EnvironmentHazards.observe(s);
      assert.eq(EnvironmentHazards.lists(s).caveins.length > 0, depth === 1, `floor ${depth}`);
    }
  }));
  test('environment hazards: cave-in clusters never cross exclusions', () => fixture((s, entries) => {
    dungeon(s, entries);
    entries[0]._spawnOpts.spawnWhy.fill(WorldGen.SPAWN_WHY.RESTRICTED);
    entries[0]._spawnOpts.spawnWhy[27] = 0;
    EnvironmentHazards.observe(s);
    assert.eq(EnvironmentHazards.lists(s).caveins.length, 0, 'one isolated cell is not a cluster');
    s._environmentHazards = new Map();
    entries[0]._spawnOpts.spawnWhy[27] = entries[0]._spawnOpts.spawnWhy[28] = 0;
    EnvironmentHazards.observe(s);
    assert.eq(EnvironmentHazards.lists(s).caveins.length, 2);
    for (const h of EnvironmentHazards.lists(s).caveins)
      assert.truthy(h.cellIY === 3 && (h.cellIX === 3 || h.cellIX === 4), 'only joined eligible cells collapse');
  }));
  test('environment hazards: live obstructions suppress permanent pits without erasing their save', () => fixture((s, entries) => {
    dungeon(s, entries); EnvironmentHazards.observe(s);
    const h = EnvironmentHazards.lists(s).caveins[0];
    WorldGen.makeRng = () => () => .99; s.playerM = { x: 4, y: 4 };
    entries[0].objects.push({ kind: 'house', x: 28, y: 28 });
    advance(s, 5000);
    assert.eq(h.phase, 'open'); assert.truthy(h.blocked);
    assert.eq(s.save.caveIns[h.id].elapsedMs, 5000);
    assert.inRange(EnvironmentHazards.lists(s).caveins.length, 2, 5);
    entries[0].objects.length = 0; advance(s, 1000);
    assert.falsy(h.blocked); assert.eq(h.phase, 'open');
    assert.eq(EnvironmentHazards.lists(s).caveins[0].id, h.id);
  }));
  test('environment hazards: permanent cave-ins can cause another fall after returning', () => fixture(async (s, entries) => {
    dungeon(s, entries); EnvironmentHazards.observe(s);
    const h = EnvironmentHazards.lists(s).caveins[0], old = globalThis.HazardFalls;
    for (const member of EnvironmentHazards.lists(s).caveins) member.elapsedMs = 4900;
    let calls = 0; const collapsing = [];
    globalThis.HazardFalls = { fall: async (scene, hole, reason) => { calls++; collapsing.push(reason.collapsing); s.depth = 2; return true; } };
    try {
      EnvironmentHazards.tick(s, .1); await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
      assert.eq(calls, 1); assert.eq(h.phase, 'open');
      assert.eq(collapsing[0], true, 'the opening beneath the player is a fresh collapse');
      for (const member of s._environmentHazards.get(1).caveins) {
        assert.eq(member.phase, 'open', 'whole cluster opens before descent');
        assert.eq(s.save.caveIns[member.id].elapsedMs, 5000);
      }
      s.depth = 1; advance(s, 1000);
      await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
      assert.eq(calls, 2, 'returning to the same open pit falls again');
      assert.eq(collapsing[1], false, 'returning to an existing cave-in is an open-pit fall');
      assert.eq(s.save.caveIns[h.id].elapsedMs, 5000);
    } finally { globalThis.HazardFalls = old; }
  }));
  test('environment hazards: cave-ins cannot consume a live pressure feature', () => fixture((s, entries) => {
    dungeon(s, entries);
    const original = PressureTraps.lists;
    PressureTraps.lists = () => ({ plates: [{ x: 28, y: 28 }], traps: [] });
    try {
      EnvironmentHazards.observe(s);
      assert.eq(EnvironmentHazards.lists(s).caveins.length, 0);
    } finally { PressureTraps.lists = original; }
  }));
  test('flight: fire vents are harmless but poison and paralysis gas still affect the player', () => fixture(s => {
    s.depth = 3;   // poison, fire and paralysis vent from the third floor down
    s.save.flightPotionUntil = Date.now() + 60000;
    const C = EnvironmentHazards.CONFIG.vent;
    for (const kind of ['fire', 'poison', 'paralysis']) {
      s.save.energy = 100; s.save.conditions = {}; s._mushroomGas = null;
      const h = EnvironmentHazards.create(s, 'vent', { cellIX: 3, cellIY: 3 }, kind, () => .5, kind);
      h.elapsedMs = (kind === 'fire' ? C.inactiveMs : C.gasInactiveMs) + C.warningMs;
      EnvironmentHazards.lists(s).vents = [h];
      EnvironmentHazards.tick(s, .1);
      if (kind === 'fire') {
        assert.eq(s.save.energy, 100); assert.falsy(s.save.conditions.burning);
      } else {
        MushroomGas.contact(s, MushroomGas.state(s));
        assert.truthy(s.save.conditions[kind]);
      }
    }
  }));

  test('vents: each floor vents its own kinds; the first floor vents confusion only', () => fixture(s => {
    assert.eq(EnvironmentHazards.ventKinds(0).join(), '', 'the surface has no ambient vents');
    assert.eq(EnvironmentHazards.ventKinds(1).join(), 'confusion');
    assert.eq(EnvironmentHazards.ventKinds(2).join(), 'confusion');
    for (const depth of [3, 4, 7]) assert.eq(EnvironmentHazards.ventKinds(depth).join(), 'poison,fire,paralysis');
    for (const kind of ['poison', 'fire', 'paralysis']) {
      const h = EnvironmentHazards.create(s, 'vent', { cellIX: 3, cellIY: 3 }, kind, () => .5, kind);
      assert.falsy(EnvironmentHazards.eligible(s, h), kind + ' never vents on L1');
    }
    const yellow = EnvironmentHazards.create(s, 'vent', { cellIX: 3, cellIY: 3 }, 'c', () => .5, 'confusion');
    assert.truthy(EnvironmentHazards.eligible(s, yellow));
    assert.eq(yellow.frame, 15, 'the yellow confusion row is the fourth sheet row');
    s.depth = 3;
    assert.falsy(EnvironmentHazards.eligible(s, { ...yellow, depth: 3 }), 'confusion stays on the shallow sewer and natural floors');
  }));
  test('vents: a confusion eruption bursts mushroom gas onto the adjacent cells and deals no hit', () => fixture(s => {
    s._mushroomGas = null;
    const h = EnvironmentHazards.create(s, 'vent', { cellIX: 3, cellIY: 3 }, 'c', () => .5, 'confusion');
    EnvironmentHazards.lists(s).vents = [h];
    const C = EnvironmentHazards.CONFIG.vent, quietMs = C.gasInactiveMs;
    h.elapsedMs = quietMs + C.warningMs - 100; EnvironmentHazards.tick(s, .1);
    assert.eq(h.phase, 'active');
    assert.eq(s.save.energy, 100, 'the vent itself never strikes');
    const cells = () => MushroomGas.cells(s);
    assert.eq(cells().length, 1, 'one burst at the vent cell');
    assert.eq(cells()[0].density, MushroomGas.CONFIG.burstMass, 'a mushroom-sized burst');
    EnvironmentHazards.tick(s, .1);
    assert.eq(cells()[0].density, MushroomGas.CONFIG.burstMass, 'one burst per eruption, not per frame');
    const g = MushroomGas.state(s).gases.confusion;
    Gas.advance(g, Gas.STEP_MS, () => 'open');
    const adjacent = cells().filter(c => Math.abs(c.cellIX - 3) + Math.abs(c.cellIY - 3) === 1);
    assert.eq(adjacent.length, 4, 'one diffusion step later the four neighbours are gassed');
    // Briefly: in a ventilated pocket the burst thins below the floor and clears.
    const pocket = (x, y) => Math.abs(x - 3) + Math.abs(y - 3) > 4 ? 'unknown' : 'open';
    let steps = 1;
    while (cells().length && steps < 30) { Gas.advance(g, Gas.STEP_MS, pocket); steps++; }
    assert.eq(cells().length, 0, 'the gas clears');
    assert.lt(steps * Gas.STEP_MS, 16000, `cleared within sixteen seconds (${steps} steps)`);
  }));
  test('vents: a confusion burst clears from a one-cell passage while allowing overlapping eruptions', () => fixture(s => {
    const C = EnvironmentHazards.CONFIG.vent;
    const periodMs = C.gasInactiveMs + C.warningMs + C.activeMs;
    const g = Gas.create();
    Gas.inject(g, 0, 0, MushroomGas.CONFIG.burstMass);
    const passage = (x, y) => Math.abs(x) > 30 ? 'unknown' : y ? 'wall' : 'open';
    let ms = 0;
    while (g.cells.size && ms < 120000) { Gas.advance(g, Gas.STEP_MS, passage); ms += Gas.STEP_MS; }
    assert.eq(g.cells.size, 0, 'the gas clears');
    assert.gt(ms, periodMs, 'slower diffusion lets successive eruptions overlap in narrow passages');
    assert.eq(ms, 42000, 'an isolated burst still fully clears after forty-two seconds');
  }));

  test('cave-in contact: grounded NPC and enemy bodies trigger the same seeded L1 patch', () => fixture((s, entries) => {
    WorldGen.makeRng = () => () => 0;
    let first;
    for (const kind of ['npc', 'goblin', 'deer']) {
      s.save.caveIns = {}; s._environmentHazards = new Map();
      const actor = { id: kind, kind, x: 28, y: 28 };
      entries[0].creatures = [actor];
      EnvironmentHazards.touch(s, actor, actor.x, actor.y);
      const cluster = EnvironmentHazards.lists(s).caveins;
      assert.inRange(cluster.length, 2, 5, 'occupying actor does not veto its own trigger');
      const cells = cluster.map(h => h.id).join(',');
      if (first) assert.eq(cells, first); else first = cells;
      assert.truthy(cluster.every(h => h.phase === 'warning' && h.elapsedMs === 0));
    }
  }));
  test('cave-in contact: natural and potion flight never start a countdown', () => fixture(s => {
    WorldGen.makeRng = () => () => 0;
    for (const actor of [{ kind: 'bat' }, { kind: 'goblin', flightPotionUntil: Date.now() + 60000 }]) {
      EnvironmentHazards.touch(s, actor, 28, 28);
      assert.eq(EnvironmentHazards.lists(s).caveins.length, 0);
    }
    EnvironmentHazards.touch(s, { kind: 'goblin' }, 28, 28);
    assert.truthy(EnvironmentHazards.lists(s).caveins.length >= 2, 'flying passage does not consume hidden seed');
  }));
  test('cave-in contact: standing bodies trigger and accepted paths cannot skip a seeded cell', () => fixture((s, entries) => {
    WorldGen.makeRng = () => () => 0;
    entries[0]._spawnOpts.spawnWhy.fill(WorldGen.SPAWN_WHY.RESTRICTED);
    entries[0]._spawnOpts.spawnWhy[27] = entries[0]._spawnOpts.spawnWhy[28] = 0;
    const actor = { kind: 'npc', id: 'resident', x: 28, y: 28 };
    s.playerM = { x: 4, y: 4 }; s._characterBodies = [actor];
    EnvironmentHazards.observe(s);
    assert.eq(EnvironmentHazards.lists(s).caveins.length, 2);
    s._environmentHazards = new Map(); s.save.caveIns = {};
    EnvironmentHazards.touch(s, actor, 12, 28, 44, 28);
    assert.eq(EnvironmentHazards.lists(s).caveins.length, 2);
  }));
  test('cave-in exposure: cracks and holes divert entrants but permit escape', () => fixture(s => {
    const h = EnvironmentHazards.create(s, 'cavein', { cellIX: 3, cellIY: 3 }, 'visible');
    EnvironmentHazards.lists(s).caveins.push(h);
    for (const elapsed of [0, 2500, 5000]) {
      h.elapsedMs = elapsed; EnvironmentHazards.update(h);
      assert.eq(EnvironmentHazards.exposure(s, 12, 28, 44, 28), 1, 'swept crossing sees warning or gap');
      assert.eq(EnvironmentHazards.exposure(s, 28, 28, 20, 28), 0, 'escape from underneath is allowed');
      assert.eq(EnvironmentHazards.exposure(s, 12, 12, 44, 12), 0);
    }
    h.blocked = true;
    assert.eq(EnvironmentHazards.exposure(s, 12, 28, 44, 28), 0);
  }));

  test('poison slicks: only feet contact applies three seconds; flight and spent surfaces do not', () => fixture((s, entries) => {
    const e = entries[0]; e.status = 'ready'; e.depth = 1;
    e.wildplants = [{ id: 'slick', kind: 'wildplant', crop: 'slime_slick', x: 28, y: 28 }];
    const state = EnvironmentHazards.state(s);
    EnvironmentHazards.wildplantContact(s, state);
    assert.eq(s.save.conditions.poison.remainingMs, 3000);
    s.save.conditions.poison.remainingMs = 60000;
    state.elapsedMs += 1000; EnvironmentHazards.wildplantContact(s, state);
    assert.eq(s.save.conditions.poison.remainingMs, 60000, 'short dose never truncates longer poison');
    s.save.conditions = {}; s.playerM.x = 36;
    state.elapsedMs += 1000; EnvironmentHazards.wildplantContact(s, state);
    assert.falsy(s.save.conditions.poison, 'adjacent cell is safe');
    s.playerM.x = 28; s.save.picked = ['slick'];
    state.elapsedMs += 1000; EnvironmentHazards.wildplantContact(s, state);
    assert.falsy(s.save.conditions.poison, 'removed surface cannot apply a condition');
    s.save.picked = []; s.save.flightPotionUntil = Date.now() + 100000;
    state.elapsedMs += 1000; EnvironmentHazards.wildplantContact(s, state);
    assert.falsy(s.save.conditions.poison, 'flight avoids a ground surface');
  }));

  test('dark dead trees: one entry stuns three seconds and leaves a longer dizziness', () => fixture((s, entries) => {
    const e = entries[0]; e.status = 'ready'; e.depth = s.depth;
    const tree = { id: 'snag', kind: 'tree', species: 'maple', variant: 3, _objectArt: 'dead_tree', x: 28, y: 28 };
    e.objects = [tree];
    const state = EnvironmentHazards.state(s), C = Conditions;
    const step = (x, ms = 1000) => { C.tick(s.save, ms); state.elapsedMs += ms; s.playerM.x = x; EnvironmentHazards.wildplantContact(s, state); };
    const clear = () => { step(36, 100); C.clearDebuffs(s.save); C.tick(s.save, 4000); };
    step(36);
    assert.falsy(C.hasDebuffs(s.save), 'the neighbouring cell is safe');
    step(28);
    assert.eq(s.save.conditions.paralysis.remainingMs, 3000);
    assert.eq(s.save.conditions.confused.remainingMs, C.DEFINITIONS.confused.durationMs);
    step(28, 3000);
    assert.falsy(C.movementBlocked(s.save), 'free after three seconds');
    assert.truthy(C.active(s.save, 'confused'), 'still dizzy');
    for (let i = 0; i < 12; i++) step(28);
    assert.falsy(C.hasDebuffs(s.save), 'standing in the tree never stuns again');
    clear(); step(28);
    assert.truthy(C.active(s.save, 'paralysis'), 'walking back in does');
    clear(); s.save.chopped = ['snag']; step(28);
    assert.falsy(C.hasDebuffs(s.save), 'a felled tree is harmless');
    clear(); s.save.chopped = []; delete tree._objectArt; step(28);
    assert.falsy(C.hasDebuffs(s.save), 'a living tree is harmless');
    clear(); tree._objectArt = 'dead_tree'; s.save.flightPotionUntil = Date.now() + 100000; step(28);
    assert.falsy(C.hasDebuffs(s.save), 'flight passes over');
    s.save.flightPotionUntil = 0; step(28);
    assert.truthy(C.active(s.save, 'paralysis'), 'landing in it is a touch');
  }));

})();
