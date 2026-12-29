// Exercise the live scene method with a manual Phaser event clock.
(function () {
  const repair = liftSceneMethod('_afterWreckGather', { WRECK_GATHER_MS: 3000 });
  function fixture() {
    const listeners = new Map();
    const shape = () => ({
      x: 0, y: 0, depth: 10, displayHeight: 30, anims: { timeScale: 1 },
      setPosition(x, y) { this.x = x; this.y = y; return this; },
      setRotation(angle) { this.angle = angle; return this; }, setScale() { return this; },
      setDepth() { return this; }, clear() { return this; },
      fillStyle() { return this; }, fillRect() { return this; },
      destroy() { this.destroyed = true; },
    });
    const tool = shape();
    const scene = {
      depth: 0, cellM: 10, save: { energy: 100, relics: { hammer: { tier: 1 } } }, playerM: { x: 0, y: 30 },
      startWorldM: { x: 0, y: 0 },
      _runRepairAnimation: liftSceneMethod('_runRepairAnimation'),
      spendEnergy(cost) { return Energy.spend(this.save, cost).ok; }, getMaxEnergy: () => 100,
      player: shape(), playerShadow: shape(), hits: [], modes: [],
      events: {
        on(k, fn) { listeners.set(k, fn); }, once(k, fn) { listeners.set(k, fn); },
        off(k) { listeners.delete(k); },
      },
      add: { graphics: () => tool },
      _houseBlastGeometry: () => ({ x: 0, y: 0, halfW: 10, halfH: 10 }),
      playerScreen: () => ({ x: 0, y: 30 }), playerBodyDy: () => -8,
      playerBodyRotation: () => 0,
      worldMetersToScreen: (x, y) => ({ x, y }),
      _playDirected(p, mode) { this.modes.push(mode); },
      _burstAtWorld(kind, x, y) { this.hits.push({ kind, x, y }); },
    };
    return { scene, tool, listeners, advance: ms => listeners.get('postupdate')?.(0, ms) };
  }
  test('wreck repair: four walls, three seconds, one completion and no GPS movement', () => {
    const f = fixture(); let finished = 0;
    repair.call(f.scene, () => finished++, { id: 'wreck' });
    f.advance(100);
    assert.eq(f.scene.modes.at(-1), 'walk');
    f.advance(400);
    f.advance(750); f.advance(750); f.advance(750);
    assert.eq(finished, 0, 'house remains a wreck while working');
    assert.eq(f.scene.hits.length, 4, 'the sampled hammer phase hits every side');
    assert.truthy(f.scene.hits[0].y > 0 && f.scene.hits[1].x > 0
      && f.scene.hits[2].y < 0 && f.scene.hits[3].x < 0, 'all four sides visited');
    assert.eq(f.scene.playerM.x, 0); assert.eq(f.scene.playerM.y, 30);
    f.advance(250);
    assert.eq(finished, 1);
    assert.eq(f.scene._repairWork, null);
    assert.eq(f.scene.player.x, 0); assert.eq(f.scene.player.y, 22);
    assert.eq(f.scene.player.anims.timeScale, 1);
    assert.truthy(f.tool.destroyed);
    assert.eq(f.listeners.size, 0);
    f.advance(3000); assert.eq(finished, 1);
  });
  test('road repair: the hammer swings at the tap for 1.5 seconds while the player stays put', () => {
    const f = fixture(), s = f.scene;
    const tap = liftSceneMethod('_tapRoadSection');
    const hit = { wx: 12, wy: 23, key: 'road', meta: {}, todo: [[0, 100]] };
    s.save.trail = { greeted: true };
    s.save.relics = { hammer: { tier: 1 } };
    const restores = [];
    s._restoreStreetRuns = runs => restores.push(runs);
    s.player.setPosition(0, 22);
    assert.truthy(tap.call(s, hit));
    f.advance(1800); // first frame includes loading time before the tap
    f.advance(50);
    const raised = f.tool.angle;
    assert.lte(Math.hypot(f.tool.x - s.player.x, f.tool.y - s.player.y), 12, 'hammer stays in the player\'s hand');
    f.advance(150);
    assert.truthy(f.tool.angle !== raised);
    assert.eq(s.hits[0].kind, 'stone');
    assert.eq(s.hits[0].x, hit.wx); assert.eq(s.hits[0].y, hit.wy);
    const busy = TAP_HANDLERS.find(h => h.name === 'work-progress');
    assert.truthy(busy.try({ scene: s }), 'another tap is consumed');
    f.advance(1299);
    assert.eq(restores.length, 0);
    assert.eq(s.player.x, 0); assert.eq(s.player.y, 22);
    assert.eq(s.playerM.x, 0); assert.eq(s.playerM.y, 30);
    assert.truthy(s.modes.every(mode => mode === 'idle'));
    f.advance(1);
    assert.eq(restores.length, 1); assert.eq(restores[0][0].intervals, hit.todo);
    assert.eq(s._repairWork, null);
    assert.truthy(f.tool.destroyed);
    assert.eq(f.listeners.size, 0);
  });
  test('wreck repair: shutdown, depth transition and downed cancel without completion', () => {
    for (const reason of ['shutdown', 'depth', 'downed']) {
      const f = fixture(); let finished = false;
      repair.call(f.scene, () => { finished = true; }, { id: 'wreck' });
      f.advance(500);
      if (reason === 'shutdown') f.listeners.get('shutdown')();
      if (reason === 'depth') { f.scene.depth = 1; f.advance(10); }
      if (reason === 'downed') { f.scene.save.energy = 0; f.advance(10); }
      assert.falsy(finished, reason);
      assert.eq(f.scene._repairWork, null, reason);
      assert.truthy(f.tool.destroyed, reason);
      assert.eq(f.listeners.size, 0, reason);
    }
  });
  test('wreck repair: a duplicate request cannot replace active work', () => {
    const f = fixture(); let first = 0, second = 0;
    repair.call(f.scene, () => first++, { id: 'one' });
    repair.call(f.scene, () => second++, { id: 'two' });
    f.advance(3000);
    assert.eq(first, 1); assert.eq(second, 0);
    assert.eq(f.scene.save.energy, 91, 'and is charged once');
  });
  test('repair: bare hands pay 27 and take 2.25 times as long; a Frost hammer pays 3', () => {
    for (const [relics, cost, ms] of [[{}, 27, 6750], [{ hammer: { tier: 7 } }, 3, 225]]) {
      const f = fixture(); let done = 0;
      f.scene.save.relics = relics;
      repair.call(f.scene, () => done++, { id: 'wreck' });
      assert.eq(f.scene.save.energy, 100 - cost);
      f.advance(ms - 1); assert.eq(done, 0);
      f.advance(1); assert.eq(done, 1);
      assert.eq(f.scene.save.energy, 100 - cost, 'a finished repair refunds nothing');
    }
  });
  test('repair: cut short hands the energy back; too tired never starts', () => {
    const f = fixture();
    repair.call(f.scene, () => {}, { id: 'wreck' });
    f.scene.depth = 1; f.advance(10);
    assert.eq(f.scene.save.energy, 100);
    const tired = fixture();
    tired.scene.save = { energy: 20, relics: {} };
    repair.call(tired.scene, () => {}, { id: 'wreck' });
    assert.falsy(tired.scene._repairWork);
    assert.eq(tired.scene.save.energy, 20);
  });
})();

test('wreck repair: castle work uses the entire footprint rather than a turret cell', () => {
  const geometry = liftSceneMethod('_houseBlastGeometry', { BLAST_HOUSE_PAD_CELLS: 2 });
  const old = WorldGen.tileCache;
  WorldGen.tileCache = new Map([['16/2/3', { tileEdgeM: 100, buildingShapes: [
    { key: 'b_42_8', ring: [0, 0, 40, 0, 40, 60, 0, 60] },
  ] }]]);
  try {
    const a = geometry.call({ cellM: 5 }, { id: 'tower-a', castle: 'b_42_8', x: 1, y: 2 });
    const b = geometry.call({ cellM: 5 }, { id: 'tower-b', castle: 'b_42_8', x: 3, y: 4 });
    assert.eq(a.x, 220); assert.eq(a.y, 330);
    assert.eq(a.halfW, 20); assert.eq(a.halfH, 30);
    assert.eq(JSON.stringify(a), JSON.stringify(b));
  } finally { WorldGen.tileCache = old; }
});
