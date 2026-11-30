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
  test('wreck shine: only house wreck offers produce a site light and rising golden motes, never a sparkle or gilded wreck tint', () => {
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
    assert.truthy(Render.wreckShines(save, house), 'unrestored shiny wreck uses wreckShines');
    assert.falsy(Render.buildingMaterialShines(save, house), 'unrestored wreck does not take the gilded building material');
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
    assert.truthy(sparks[0].wreck, 'marked as a wreck so it drifts golden motes');
    assert.includes(RENDER_SRC, 'sparkList.filter(it => !it.building && (!canShine || it.glint != null))');
    assert.truthy(Render.WRECK_SHINE_MOTES.count >= 3 && Render.WRECK_SHINE_MOTES.risePx > 0, 'mote table populated');
    assert.includes(RENDER_SRC, 'const wreckShines = sparkList.filter(it => it.wreck);');
  });
  test('wreck shine: restored shiny houses wear the gilded material while wrecks stay un-tinted', () => {
    const S = Render.SHINY_BUILDING;
    assert.truthy(S.mix > 0 && S.mix < 1 && S.strength > 0, 'a lean, not a repaint');
    const tint = Render.shinyBuildingSpriteTint;
    assert.truthy(tint !== 0xffffff && (tint >> 16) >= (tint & 255), 'the sprite tint leans warm');
    const pal = Render.shinyBuildingPalette({ wall: 0xddb49b, roof: 0xb45c3a, name: 'x' });
    assert.eq(pal.wall, mulTint(0xddb49b, tint));
    assert.eq(pal.name, 'x');
    const restored = { kind: 'house', id: 'restored-shiny', tier: 9 };
    const restoredSave = { restoredHouses: { [restored.id]: 'plain' }, shinyHouses: { [restored.id]: 1 } };
    assert.truthy(Render.buildingMaterialShines(restoredSave, restored), 'restored shiny house wears gilded material');
    assert.falsy(Render.wreckShines(restoredSave, restored), 'restored shiny house does not emit wreck motes');
    assert.includes(Render.shinyBuildingGlsl, 'vec3 shinyBuildingPaint(');
    assert.includes(BUILDING_LOWPOLY_SRC, 'materialPipeline(scene, renderer, src._roguePalette, src._shiny)');
    assert.includes(BUILDING_LOWPOLY_SRC, 'obj._shiny = !!recipe.shiny');
    assert.eq((BUILDING_OVERLAY_SRC.match(/Render\.buildingMaterialShines\(scene\.save, object\)/g) || []).length, 1,
      'only the restored WebGL low-poly path reads the gilded building material predicate');
    assert.falsy(/role === 'wreck'[\s\S]{0,400}recipe\.shiny/.test(BUILDING_OVERLAY_SRC),
      'wreck low-poly path never stamps recipe.shiny');
  });
})();
