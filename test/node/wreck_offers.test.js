// Unified Shining / Shiny Site wreck offer rule (src/houses.js):
// 15% of tier-9 wrecks are Shiny Sites; restoring one stamps save.shinyHouses.
(() => {
  const house = id => ({ kind: 'house', id, tier: 9 });
  function shinySite() {
    for (let i = 0; i < 10000; i++) {
      const o = house(`offer-${i}`);
      if (Houses.wreckOffer({}, o)) return o;
    }
    throw new Error('No shiny site fixture found');
  }

  test('wreck offers: deterministic 15% single Shiny Site offer rule', () => {
    let shiny = 0;
    for (let i = 0; i < 20000; i++) {
      const o = house(`h_${i}_${i * 17}`), a = Houses.wreckOffer({}, o);
      assert.eq(Houses.wreckOffer({}, JSON.parse(JSON.stringify(o)))?.key, a?.key);
      if (a) {
        assert.eq(a.key, 'shiny');
        shiny++;
      }
    }
    assert.inRange(shiny, 2700, 3300, 'about 15% of wrecks are shiny sites: ' + shiny);
    assert.eq(Houses.WRECK_OFFER_CHANCE, 0.15);
    assert.eq(Houses.WRECK_OFFERS.length, 1);
  });

  test('wreck offers: forts and castles never receive wreck site offers', () => {
    for (let i = 0; i < 1000; i++) {
      const fort = { ...house(`offer-${i}`), tier: 11 };
      const castle = { kind: 'tower', id: `offer-${i}`, castle: `b_${i}_41` };
      assert.eq(Houses.wreckOffer({}, fort), null);
      assert.eq(Houses.wreckOffer({}, castle), null);
      assert.eq(Houses.fortUnlockCost({}, fort), 6);
      const save = { unlockedForts: { [fort.id]: true }, restoredCastles: { [castle.castle]: true } };
      assert.eq(Houses.completeWreckOffer(save, fort), null);
      assert.eq(Houses.completeWreckOffer(save, castle), null);
    }
  });

  test('wreck offers: restoring a shiny site merges into shinyHouses with unified benefits', () => {
    const o = shinySite(), save = { inv: [] };
    assert.falsy(Houses.isShinyHouse(save, o));
    assert.eq(Houses.completeWreckOffer(save, o), null, 'unfinished wreck stamps nothing');
    assert.truthy(Houses.restoreAs(save, o, 'plain'));
    assert.truthy(Houses.isShinyHouse(save, o), 'restored shining wreck is shiny');
    assert.eq(Houses.priceMul(save, o), Houses.HAMMER_PRICE_MUL, 'unified shiny shop discount');
    assert.eq(Houses.wreckOffer(save, o), null, 'no longer advertised once restored');
    const loaded = SaveState.defaults(JSON.parse(JSON.stringify(save)));
    assert.truthy(Houses.isShinyHouse(loaded, o), 'survives reload');
    assert.eq(Houses.completeWreckOffer(loaded, o), null);
  });

  test('wreck offers: legacy blessed saves still resolve as shiny houses', () => {
    const o = house('legacy-blessed');
    const save = { restoredHouses: { [o.id]: 'plain' }, wreckOffers: { [o.id]: 'blessed' } };
    assert.truthy(Houses.isShinyHouse(save, o));
  });

  test('wreck offers: Home, active Hives and Citadels never advertise a construction offer', () => {
    const o = shinySite();
    assert.eq(Houses.wreckOffer({ starterShopId: o.id }, o), null);
    assert.eq(Houses.wreckOffer({}, { ...o, hive: 'mushroom' }), null);
    assert.eq(Houses.wreckOffer({}, { kind: 'tower', castle: 'citadel' }), null);
    assert.eq(Houses.wreckOffer({ restoredHouses: { [o.id]: 'plain' } }, o), null);
  });
})();
