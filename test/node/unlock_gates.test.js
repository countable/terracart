(function () {
  test('unlock gates: boots require 300m explored road and gate ghost walking', () => {
    const save = {};
    SaveState.normalize(save);
    assert.falsy(Gear.hasBoots(save), 'new save starts without boots');
    assert.eq(save.trail.exploredM, 0);

    // Walking 42 unique road cells of 7m each = 294m (not yet unlocked).
    for (let i = 0; i < 42; i++) {
      const r = Trail.recordExploredCell(save, `0_0_${i}_1`, 7);
      assert.falsy(r.unlockedBoots);
    }
    assert.eq(save.trail.exploredM, 294);
    // Re-stepping on the same cell does not advance exploration.
    assert.falsy(Trail.recordExploredCell(save, '0_0_0_1', 7).unlockedBoots);
    assert.eq(save.trail.exploredM, 294);

    // Next new road cell crosses 300m -> unlocks Wood Boots exploration flag.
    const crossed = Trail.recordExploredCell(save, '0_0_42_1', 7);
    assert.truthy(crossed.unlockedBoots);
    assert.eq(crossed.exploredM, 301);
    Gear.equip(save, 'armor', 'boots', 1);
    assert.truthy(Gear.hasBoots(save));
  });

  test('unlock gates: first road repair milestone guarantees Wood Boots', () => {
    const first = Trail.firstWeaponChoices()[0];
    const scene = Object.assign(new SceneStreets(), {
      save: SaveState.defaults({ trail: { firstWeaponPending: true, prizes: 1 } }),
      syncMovePad() {},
      markRelicsDirty() {},
      questEvent() {},
    });
    assert.falsy(Gear.hasBoots(scene.save));
    scene._claimTrailReward(first);
    assert.truthy(Gear.hasBoots(scene.save), 'first road repair milestone equips Wood Boots');
    assert.eq(scene.save.armor.boots.tier, 1);
    assert.truthy(scene._pendingMilestoneBoots);
  });

  test('unlock gates: bare hands may repair, and only pre-hammer repairs earn the migrated Hammer', () => {
    const fresh = {};
    SaveState.normalize(fresh);
    assert.falsy(Gear.hasHammer(fresh));
    assert.falsy(Trail.repairEnabled(fresh));

    Gear.equip(fresh, 'relic', 'hammer', 1);
    assert.truthy(Gear.hasHammer(fresh));

    // A bare-handed repair opts in to road work, and a reload grants nothing.
    const bare = {};
    SaveState.normalize(bare);
    bare.trail = { metres: 50, prizes: 0 };
    assert.truthy(Trail.repairEnabled(bare));
    SaveState.normalize(bare);
    assert.falsy(Gear.hasHammer(bare), 'no free hammer for repairing without one');

    // Legacy save with existing repairs receives T1 Hammer automatically on normalize.
    const legacy = { restoredHouses: { h1: 'plain' }, trail: { metres: 50, prizes: 0 } };
    SaveState.normalize(legacy);
    assert.truthy(Gear.hasHammer(legacy));
    assert.truthy(KeyItems.isFound(legacy, 'hammer'));
    assert.gte(legacy.trail.exploredM, 50);
  });
})();
