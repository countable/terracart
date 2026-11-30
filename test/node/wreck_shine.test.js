(function () {
  function withSites(fn) {
    const oldOffer = Houses.wreckOffer;
    Houses.wreckOffer = (save, o) => save.offers?.[Houses.castleKey(o) || o.id] || null;
    try { fn(); } finally { Houses.wreckOffer = oldOffer; }
  }
  test('wreck shine: shiny site wrecks share the shine cue before restoration', () => withSites(() => {
    const house = { kind: 'house', id: 'site', tier: 9 };
    const save = { offers: { site: Houses.WRECK_OFFER } };
    assert.truthy(Render.buildingShines(save, house), 'unrestored shiny site shines');
    assert.falsy(Houses.isShinyHouse(save, house), 'unrestored wreck is not yet a shiny house');
    assert.eq(Houses.priceMul(save, house), 1, 'no trading discount before restore');
    assert.falsy(Render.buildingShines({}, house), 'ordinary wreck remains unmarked');
    assert.falsy(Render.buildingShines({ offers: { site: Houses.WRECK_OFFER } }, { kind: 'tree', id: 'site' }));
  }));
  test('wreck shine: restored shiny sites and legacy blessed sites keep their glow while ordinary builds stop shining', () => withSites(() => {
    const house = { kind: 'house', id: 'site', tier: 9 };
    const save = { restoredHouses: { site: 'plain' }, shinyHouses: { site: 1 } };
    assert.truthy(Render.buildingShines(save, house), 'shinyHouses keeps the glow');
    assert.truthy(Houses.isShinyHouse(save, house));
    delete save.shinyHouses.site;
    assert.falsy(Render.buildingShines(save, house), 'ordinary restored house stops shining');
    save.wreckOffers = { site: 'blessed' };
    assert.truthy(Houses.isShinyHouse(save, house), 'legacy blessed save stays shiny');
    assert.truthy(Render.buildingShines(save, house), 'legacy blessed save keeps its glow');
  }));
  test('wreck shine: shining wrecks and restored shiny houses emit warm light and rising golden motes without sparkle stars or gilded tinting', () => {
    const save = {};
    let house;
    for (let i = 0; i < 1000; i++) {
      const candidate = { kind: 'house', id: 'shine-site-' + i, tier: 9 };
      if (Houses.wreckOffer(save, candidate)) { house = candidate; break; }
    }
    assert.truthy(house, 'fixture finds a deterministically marked house');
    const fort = { ...house, tier: 11 };
    const castle = { kind: 'tower', id: house.id, castle: house.id, flagPost: true };
    assert.falsy(Houses.wreckOffer(save, fort), 'forts do not receive house offers');
    assert.falsy(Houses.wreckOffer(save, castle), 'castles do not receive house offers');
    assert.falsy(Render.buildingShines(save, fort));
    assert.falsy(Render.buildingShines(save, castle));
    const items = [
      { o: castle, dx: 0, dy: 1 },
      { o: fort, dx: 2, dy: 3 },
      { o: house, dx: 4, dy: 5 },
    ];
    const sparks = Render.buildingShineItems({ save }, items);
    assert.eq(sparks.length, 1, 'only the marked house shines');
    assert.eq(sparks[0].id, house.id);
    assert.eq(sparks[0].dx, 4);
    assert.eq(sparks[0].dy, 5);
    assert.truthy(sparks[0].building);
    const restored = { kind: 'house', id: 'restored-shiny', tier: 9 };
    const restoredSave = { restoredHouses: { [restored.id]: 'plain' }, shinyHouses: { [restored.id]: 1 } };
    const restoredSparks = Render.buildingShineItems({ save: restoredSave }, [{ o: restored, dx: 1, dy: 2 }]);
    assert.eq(restoredSparks.length, 1, 'restored shiny house emits the same shine item');
    assert.truthy(restoredSparks[0].building);
    assert.includes(RENDER_SRC, 'sparkList.filter(it => !it.building && (!canShine || it.glint != null))');
    assert.truthy(Render.BUILDING_SHINE_MOTES.count >= 3 && Render.BUILDING_SHINE_MOTES.risePx > 0, 'mote table populated');
    assert.includes(RENDER_SRC, 'const shinyBuildings = sparkList.filter(it => it.building);');
    assert.falsy(BUILDING_OVERLAY_SRC.includes('recipe.shiny = true'),
      'neither wrecks nor restored low-poly houses stamp the gilded foil shader');
    assert.falsy(RENDER_SRC.includes('Render.shinyBuildingSpriteTint'),
      'building sprites stay natural without a multiply gold tint');
  });
})();
