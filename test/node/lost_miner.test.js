// Cobb the Miner is folded into NPC.STORY_ROLES.miner (arrives by memories,
// keeps his intro/waiting/housed dialogue and daily torches via NPCBenefits).
(function () {
  const T = WorldGen.T;
  const N = 40, CELL_M = 7, EDGE_M = N * CELL_M;
  const ANCHOR = { x: 20.5 * CELL_M, y: 20.5 * CELL_M };
  const remembered = n => Object.fromEntries(Array.from({ length: n }, (_, i) => [`m${i}`, 1]));

  test('cobb: arrives via NPC.STORY_ROLES.miner memory gate (and honors legacy found saves)', () => {
    const row = NPC.STORY_ROLES.miner;
    assert.eq(row.name, 'Cobb');
    assert.eq(row.label, 'Miner');
    assert.eq(row.minMemories, 5);
    assert.falsy(row.arrives, 'unified memory arrival, no separate underground spawner');
    assert.falsy(NPC.storyNeighbourDue({ discovered: remembered(4) }, 'miner'));
    assert.truthy(NPC.storyNeighbourDue({ discovered: remembered(5) }, 'miner'));
    assert.truthy(NPC.storyNeighbourDue({ discovered: {}, lostMiner: { status: 'found' } }, 'miner'),
      'legacy found save remains immediately due');
  });

  test('cobb: seated by the trailer, delivers his shafts intro on first talk, then talks of roofs and torches', () => {
    const entry = { grid: new Uint8Array(N * N).fill(T.GRASS), cellsPerEdge: N, _spawned: true,
      objects: [], wildplants: [], creatures: [], roadMask: new Uint8Array(N * N), spawnWhy: new Uint8Array(N * N) };
    const s = { tileEdgeM: EDGE_M, cellM: CELL_M, depth: 0,
      save: { caught: [], opened: [], discovered: remembered(5), starterCratesAt: ANCHOR },
      _starterTrailAnchor: () => ANCHOR,
      _dialogOpen: () => false,
      showMessageModal(p) { this.shown = p; } };
    Starter.placeSafeAreaWarden(s, entry, 0, 0);
    const cobb = entry.creatures.find(c => c.id === 'npc_miner_0_0');
    assert.truthy(cobb, 'Cobb seated by the trailer at 5 memories');
    assert.eq(cobb.name, 'Cobb'); assert.eq(cobb.roleLabel, 'Miner');
    assert.eq(SpriteLayout.npcSheet(cobb).idle, 'npc_stonemason_idle');
    assert.eq(SpriteLayout.npcSheet(cobb).tint, 0xffffff);
    assert.eq(NPC.portrait(s, cobb), 'assets/portraits/stonemason.png');

    // First talk shows his two-page shafts intro and marks lostMiner.status = 'found'.
    NPC.interact(s, cobb, 0, 0);
    assert.eq(s.save.lostMiner?.status, 'found');
    assert.truthy(s.save.npcMet?.['npc_miner_0_0']);
    assert.eq(s.shown.kind, 'talk'); assert.eq(s.shown.kindLabel, 'Cobb, Miner');
    assert.truthy(s.shown.body.includes('Fifty years') && s.shown.body.includes('torches'));

    // Subsequent talk while unhoused shows waitingLines.
    const talk = NPC.dialogue(s, cobb, Date.UTC(2026, 10, 1));
    assert.eq(talk.title, 'Cobb, Miner');
    assert.truthy(NPC.STORY_ROLES.miner.waitingLines.includes(talk.body), 'waiting for a roof');

    // Housed, he talks of torches and gives daily torches via NPCBenefits.
    s.save.npcHomes = { npc_miner_0_0: { houseId: 'roof' } };
    s.save.houseLuxury = { roof: { score: 2 } };
    const housed = NPC.dialogue(s, cobb, Date.UTC(2026, 10, 1));
    assert.truthy(NPC.STORY_ROLES.miner.housedLines.some(line => housed.pages[0] === line), 'under a roof');
    assert.eq(housed.pages[1], '1 Torch each day. Visit or talk to collect.');
    assert.eq(NPCBenefits.GIFTS.miner.id, 'torch');
  });

  test('cobb: no standalone cave LostMiner.seatSteps hook remains in scene_creatures', () => {
    assert.eq(ALL_SRC['scene_creatures.js'].indexOf('LostMiner.seatSteps'), -1);
  });
})();
