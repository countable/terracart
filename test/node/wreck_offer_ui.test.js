// Offer presentation and the shared reroll purchase route.
(() => {
  function method(name, deps = {}) {
    const start = SCENE_SRC.indexOf('\n  ' + name + '(');
    const end = SCENE_SRC.indexOf('\n  }\n', start);
    return new Function(...Object.keys(deps), 'return ({' + SCENE_SRC.slice(start + 1, end + 4) + '});')(...Object.values(deps))[name];
  }
  const offer = { key: 'contract', reward: 50, name: 'Private Contract', blurb: 'Private Contract: earn $50 for building anything here.' };

  test('wreck offers: single-screen restore shows the Shiny Site offer without multi-building picker', () => {
    const siteHouses = Object.assign({}, Houses, { wreckOffer: () => offer });
    const present = method('presentWreckRestoreModal', { Houses: siteHouses });
    let modal;
    const save = { starterShopId: 'home', restoredHouses: {}, inv: [{ id: 'rubble', count: 5 }] };
    const scene = {
      save, showOfferModal(o) { modal = o; }, iconSpanHTML: () => '', worldIconHTML: () => '',
      _repairEnergyCost: liftSceneMethod('_repairEnergyCost'),
    };
    present.call(scene, 0, 0, { kind: 'house', tier: 9, id: 'site' });
    assert.truthy(modal.blurb.includes('This wreck shines') && modal.blurb.includes(offer.blurb), 'the screen says the wreck shines and names the offer');
    assert.falsy(modal.choices, 'initial restore always repairs into a plain House');
    assert.falsy(modal.secondary, 'no consumable hammer toggle');
    assert.eq(modal.title, 'Repair this house?');
    assert.truthy(modal.cost.includes('27⚡'), 'quotes the bare-handed price');
  });

  test('wreck offers: borrowed house materials cannot start a rewarded build', () => {
    let modal, worked = false;
    const scene = {
      save: { inv: [{ id: 'rubble', count: 9 }], scholarLoans: { rubble: 9 }, restoredHouses: {} },
      showOfferModal(o) { modal = o; }, iconSpanHTML: () => '', worldIconHTML: () => '', flash() {},
      _repairEnergyCost: liftSceneMethod('_repairEnergyCost'), _afterWreckGather() { worked = true; },
    };
    method('presentWreckRestoreModal').call(scene, 0, 0, { kind: 'house', tier: 9, id: 'loan-site' });
    assert.eq(modal.title, 'Repair this house?');
    assert.falsy(modal.choices);
    assert.falsy(modal.secondary);
    assert.falsy(modal.canAfford);
    modal.onAccept('plain');
    assert.falsy(worked); assert.falsy(scene.save.restoredHouses['loan-site']);
  });

  test('wreck offers: restoring a shiny site stamps shinyHouses once and clears the site offer', () => {
    let modal;
    const save = { inv: [{ id: 'rubble', count: 9 }], restoredHouses: {} };
    let house;
    for (let i = 0; i < 1000; i++) {
      const candidate = { kind: 'house', tier: 9, id: 'ui-shiny-' + i };
      if (Houses.wreckOffer(save, candidate)?.key === 'shiny') { house = candidate; break; }
    }
    assert.truthy(house, 'fixture finds a shiny site');
    const scene = {
      save, showOfferModal(o) { modal = o; }, iconSpanHTML: () => '', worldIconHTML: () => '', flash() {},
      _repairEnergyCost: liftSceneMethod('_repairEnergyCost'), _afterWreckGather: fn => fn(), _clampSelSlot() {}, buildInventoryDOM() {}, questEvent() {},
      _houseBlastGeometry: () => ({ x: 0, y: 0 }), _blastAt() {},
      flashLoot() {},
    };
    method('presentWreckRestoreModal').call(scene, 0, 0, house);
    assert.includes(modal.blurb, Houses.WRECK_OFFER.blurb, 'modal names the Shiny Site offer');
    modal.onAccept('plain');
    assert.eq(save.restoredHouses[house.id], 'plain');
    assert.truthy(Houses.isShinyHouse(save, house), 'restored building is stamped shiny');
    assert.eq(Houses.wreckOffer(save, house), null, 'offer is spent once restored');
    assert.falsy(save.starterShopId);
    assert.falsy(save.firstHomeId);
    const rubbleAfter = Inventory.count(save, 'rubble');
    modal.onAccept('plain');
    assert.eq(Inventory.count(save, 'rubble'), rubbleAfter, 'a stale action cannot restore twice');
  });

  test('first house: visiting shows its art and request; moving in is an explicit, single action', () => {
    let modal;
    let saves = 0;
    const house = { kind: 'house', tier: 9, id: 'vacant' };
    const save = { restoredHouses: { vacant: 'plain' } };
    const scene = {
      save, showMessageModal(o) { modal = o; }, wantedProduce: () => ['potato'],
      _moveIntoHouse: h => Houses.moveIn(save, h),
      flashAtPlayer() {}, flash() {},
    };
    const visit = method('presentResidentialHouse', { persistSave() { saves++; } });
    visit.call(scene, 0, 0, house);
    assert.eq(modal.art, 'restore_house'); assert.includes(modal.body, 'Potato'); assert.includes(modal.body, 'fort');
    assert.eq(modal.okLabel, 'Later'); assert.eq(modal.actions[0].label, 'Move in');
    assert.falsy(save.starterShopId, 'looking inside or closing the dialog leaves it available');
    visit.call(scene, 0, 0, house);
    modal.actions[0].onClick();
    modal.actions[0].onClick();
    assert.eq(save.starterShopId, house.id); assert.eq(saves, 1);
  });

  test('rerolls: flat reroll cost is charged only when a new offer exists', () => {
    const make = method('_makeRerollSecondary');
    let presentCount = 0;
    const cur = { rerolls: 0 };
    const scene = {
      save: { money: 100 }, shopBucketState: () => cur, moneyHTML: n => String(n), flash() {},
    };
    const args = [0, 0, 'Empty', () => presentCount++, { current: { id: 'old' }, peek: () => ({ id: 'new' }) }];
    const btn = make.call(scene, { id: 'shop-1' }, ...args);
    assert.truthy(btn.label.includes(`>${ShopsMath.REROLL_COST}</span>`));
    btn.onClick();
    assert.eq(scene.save.money, 100 - ShopsMath.REROLL_COST); assert.eq(presentCount, 1);
    const custom = make.call(scene, { id: 'shop-2' }, 0, 0, 'Empty', () => presentCount++, { cost: () => 10, current: { id: 'old' }, peek: () => ({ id: 'new' }) });
    custom.onClick();
    assert.eq(scene.save.money, 100 - ShopsMath.REROLL_COST - 10, 'explicit cost hook is honoured');
    const empty = make.call(scene, { id: 'shop-1' }, 0, 0, 'Empty', () => presentCount++, { peek: () => null });
    empty.onClick();
    assert.eq(scene.save.money, 100 - ShopsMath.REROLL_COST - 10, 'failed reroll is free');
    scene.save.money = ShopsMath.REROLL_COST - 1;
    const poor = make.call(scene, { id: 'shop-1' }, ...args);
    assert.truthy(poor.disabled); poor.onClick(); assert.eq(scene.save.money, ShopsMath.REROLL_COST - 1);
  });
})();
