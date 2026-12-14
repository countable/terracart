(function () {
  function mkSave() {
    return SaveState.normalize ? (() => { const s = {}; SaveState.normalize(s); return s; })() : { inv: [], opened: [], relics: {}, armor: {}, keyItems: { rolls: 0, found: {} } };
  }

  test('key items: 5th non-quest treasure roll across chest, X and elite drops grants Hammer', () => {
    const save = mkSave();
    assert.falsy(Gear.hasHammer(save));

    // Rolls 1..4 do not trigger hammer pity.
    for (const src of ['chest', 'x', 'elite', 'monster']) {
      assert.eq(KeyItems.checkPity(save, { source: src, depth: 0, tier: 1 }), null);
      KeyItems.recordRoll(save, { source: src, depth: 0, tier: 1 }, null);
    }
    assert.eq(save.keyItems.rolls, 4);

    // Quest rolls never trigger or increment key-item pity.
    assert.eq(KeyItems.checkPity(save, { source: 'chest', depth: 0, tier: 1, isQuest: true }), null);
    KeyItems.recordRoll(save, { source: 'chest', depth: 0, tier: 1, isQuest: true }, null);
    assert.eq(save.keyItems.rolls, 4);

    // 5th non-quest roll replaces reward with hammer.
    const pity = KeyItems.checkPity(save, { source: 'x', depth: 0 });
    assert.truthy(pity && pity.id === 'hammer');
    KeyItems.grant(save, pity);
    KeyItems.recordRoll(save, { source: 'x', depth: 0 }, pity.id);
    assert.truthy(Gear.hasHammer(save));
    assert.truthy(KeyItems.isFound(save, 'hammer'));
    assert.eq(KeyItems.checkPity(save, { source: 'chest', depth: 0, tier: 1 }), null, 'never grants a duplicate');
  });

  test('key items: 200m hammer chest is placed deterministically, grants hammer once, then becomes regular T2 chest', () => {
    const N = 64, cellM = 7, edgeM = N * cellM;
    const entry = {
      cellsPerEdge: N, tileEdgeM: edgeM,
      grid: new Uint8Array(N * N).fill(WorldGen.T.GRASS),
      roadMask: new Uint8Array(N * N),
      objects: [], wildplants: [],
    };
    const anchor = { x: 10, y: 10 };
    const scene = { tileEdgeM: edgeM, save: { starterCratesAt: anchor } };
    const chest = Starter.placeHammerChest(scene, entry, 0, 0);
    assert.truthy(chest, 'hammer chest placed in 200m ring tile');
    assert.eq(chest.keyItemId, 'hammer');
    assert.inRange(Math.hypot(chest.x - anchor.x, chest.y - anchor.y), 175, 225);

    const fresh = mkSave();
    const first = KeyItems.resolveDedicatedChest(fresh, chest);
    assert.truthy(first && first.keyItem && first.keyItem.id === 'hammer');
    KeyItems.grant(fresh, first.keyItem);
    const second = KeyItems.resolveDedicatedChest(fresh, chest);
    assert.eq(second.keyItem, undefined);
    assert.eq(second.fallbackTier, 2, 'once hammer is found, original chest becomes a regular T2 chest');
  });

  test('key items: grantTreasureRoll intercepts 5th non-quest roll and chest interaction downgrades after pity', () => {
    const save = mkSave();
    const scene = makeScene({ save, depth: 0 });
    for (let i = 0; i < 4; i++) {
      grantTreasureRoll(scene, save, 0, 0, '✕', 'treasure:default', { keyItemSource: 'x' });
      assert.falsy(Gear.hasHammer(save), `roll ${i + 1} does not force hammer early`);
    }
    grantTreasureRoll(scene, save, 0, 0, '💀', Combat.ELITE_TREASURE_CONTEXT, { keyItemSource: 'elite' });
    assert.truthy(Gear.hasHammer(save), '5th non-quest treasure roll grants hammer');

    // Now open the dedicated 200m hammer chest via interactables: it rolls as a regular T2 chest (not a second hammer).
    const hammerChest = { kind: 'chest', id: 'chest_key_hammer', keyItemId: 'hammer', tierSeed: 2, x: 10, y: 10 };
    const modals = [];
    const chestScene = makeScene({
      save,
      showChestRewardModal: m => modals.push(m),
      showMessageModal: m => modals.push(m),
    });
    const prevTier = save.relics.hammer.tier;
    assert.truthy(runInteractable(makeCtx(chestScene, save), hammerChest));
    assert.eq(save.relics.hammer.tier, prevTier, 'already-owned hammer is not re-granted by original chest');
    assert.truthy(save.opened.includes('chest_key_hammer'));
  });
})();
