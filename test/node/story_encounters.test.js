// Maud the Survivor is folded into NPC.STORY_ROLES.witness (arrives by memories
// via Starter.placeSafeAreaWarden, grants her starfruit seed on first talk, then
// speaks as the survivor and can be offered a home).
(function () {
  const T = WorldGen.T;
  const N = 40, CELL_M = 7, EDGE_M = N * CELL_M;
  const ANCHOR = { x: 20.5 * CELL_M, y: 20.5 * CELL_M };
  const remembered = n => Object.fromEntries(Array.from({ length: n }, (_, i) => [`m${i}`, 1]));

  function scene(memories = NPC.STORY_ROLES.witness.minMemories) {
    const s = {
      save: { discovered: remembered(memories), restoredHouses: {}, caught: [], inv: [], starterCratesAt: ANCHOR },
      _starterTrailAnchor: () => ANCHOR,
      depth: 0, cellM: CELL_M, tileEdgeM: EDGE_M,
      _dialogOpen: () => false,
      showMessageModal: p => { s.lastDialog = p; },
      showChestRewardModal: card => { s.lastCard = card; },
      addToInv: (id, n) => {
        const accepted = Inventory.add(s.save, id, n).accepted;
        s.gifts = (s.gifts || 0) + accepted; s.giftId = id; return accepted;
      },
    };
    return s;
  }

  test('Maud: arrives at 6 memories through NPC.STORY_ROLES.witness without a standalone rescue spawner', () => {
    const row = NPC.STORY_ROLES.witness;
    assert.eq(row.name, 'Maud'); assert.eq(row.label, 'Survivor');
    assert.eq(row.minMemories, 6);
    assert.falsy(row.arrives, 'unified memory arrival');
    assert.falsy(NPC.storyNeighbourDue({ discovered: remembered(5) }, 'witness'));
    assert.truthy(NPC.storyNeighbourDue({ discovered: remembered(6) }, 'witness'));

    const entry = { grid: new Uint8Array(N * N).fill(T.GRASS), cellsPerEdge: N, _spawned: true,
      objects: [], wildplants: [], creatures: [], roadMask: new Uint8Array(N * N), spawnWhy: new Uint8Array(N * N) };
    const s = scene(6);
    Starter.placeSafeAreaWarden(s, entry, 0, 0);
    const maud = entry.creatures.find(c => c.id === 'npc_witness_0_0');
    assert.truthy(maud, 'Maud seated by the trailer at 6 memories');
    assert.eq(maud.name, 'Maud'); assert.eq(maud.roleLabel, 'Survivor');
  });

  test('Maud: first talk grants starfruit seed once; subsequent talks speak as the Survivor', () => {
    const s = scene();
    const maud = { id: 'npc_witness_0_0', kind: 'npc', x: 0, y: 0, ...NPC.storyNeighbour('npc_witness_0_0', 'witness') };
    const portrait = NPC.portrait; NPC.portrait = () => 'portrait';
    try {
      NPC.interact(s, maud, 0, 0);
      assert.eq(s.gifts, 1); assert.eq(s.giftId, 'starfruit_seed');
      assert.eq(s.save.storyEncounter?.status, 'rewarded');
      assert.eq(s.lastCard.name, itemName('starfruit_seed'));
      assert.eq(s.lastCard.sub, NPC.STORY_ROLES.witness.giftBody);
      assert.eq(s.lastCard.portrait, 'portrait');
      assert.eq(s.lastCard.kind, 'talk');

      // Reload & second talk: no duplicate seed, speaks MemoryStory survivor lines.
      s.save = JSON.parse(JSON.stringify(s.save));
      NPC.interact(s, maud, 0, 0);
      assert.eq(s.gifts, 1, 'starfruit seed is given exactly once across reloads');
      assert.truthy(s.lastDialog.body.includes(MemoryStory.NEIGHBOURS.witness[1][0]));
    } finally { NPC.portrait = portrait; }
  });

  test('Maud: full bag keeps starfruit seed claimable on next visit', () => {
    const s = scene();
    const maud = { id: 'npc_witness_0_0', kind: 'npc', x: 0, y: 0, ...NPC.storyNeighbour('npc_witness_0_0', 'witness') };
    s.addToInv = () => 0;
    const portrait = NPC.portrait; NPC.portrait = () => 'portrait';
    try {
      NPC.interact(s, maud, 0, 0);
      assert.eq(s.save.storyEncounter?.status, 'grateful');
      assert.truthy(s.lastDialog.body.includes('Make room'));
    } finally { NPC.portrait = portrait; }
  });

  test('starfruit reward uses the real seed, planting, growth and harvest path', () => {
    const save = { inv: [], selSlot: 0, planted: [], tilled: ['0,0'] };
    assert.eq(Inventory.add(save, 'starfruit_seed', 1).accepted, 1);
    assert.eq(ITEM_BY_ID.starfruit_seed.grows, 'starfruit');
    assert.eq(ITEM_BY_ID.starfruit.kind, 'produce');
    const sc = { save, depth: 0, cellM: 7, tilledSet: new Set(['0,0']),
      spendEnergy: () => true, flash() {}, flashLoot() {}, buildInventoryDOM() {},
      addToInv: (id, n) => Inventory.add(save, id, n).accepted };
    const ctx = { scene: sc, save, sx: 0, sy: 0, cellKey: '0,0', cwmx: 0, cwmy: 0 };
    assert.truthy(TAP_HANDLERS.find(h => h.name === 'plant').try(ctx));
    assert.eq(Inventory.count(save, 'starfruit_seed'), 0);
    assert.eq(save.planted[0].crop, 'starfruit');
    for (let stage = 0; stage < MAX_GROWTH_STAGE; stage++) {
      const now = 1000000 + stage * Crops.stageHoldMs('starfruit');
      Crops.waterWithin(save, 0, 0, 1, now);
      Crops.advanceGrowth(save, now + Crops.stageHoldMs('starfruit'));
    }
    assert.truthy(Crops.isMature(save.planted[0]));
    assert.truthy(TAP_HANDLERS.find(h => h.name === 'planted').try({ ...ctx, at: undefined }));
    assert.eq(save.planted.length, 0);
    assert.inRange(Inventory.count(save, 'starfruit'), 1, 3);
    assert.eq(inventoryIconSource('starfruit').frame, 10 * 9 + 7);
    assert.falsy(JSON.stringify(inventoryIconSource('starfruit')) === JSON.stringify(inventoryIconSource('gemfruit')));
    assert.eq(iconBadgeItem('starfruit_seed'), 'starfruit');
    for (const id of ['starfruit', 'starfruit_seed']) {
      const icon = inventoryIconSource(id);
      assert.truthy(icon); assert.eq(icon.sheet, 'crops');
    }
  });
})();
