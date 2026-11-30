(function () {
  const house = () => ({ kind: 'house', id: 'hive_render_test', tier: 9, hive: 'mushroom', x: 0, y: 0 });
  function scene() {
    return { save: { restoredHouses: {}, hives: {} }, cellM: 7, depth: 0,
      textures: { exists: () => true, get: () => ({ get: () => ({ width: 96, height: 96 }) }) },
      _proceduralBuildings: new Map([['hive_render_test', { height: 20 }]]) };
  }
  test('hive art: living house stays upright in the standing billboard layer at every heading', () => {
    const o = house(), s = scene();
    for (const heading of [0, Math.PI / 2, Math.PI, Math.PI * 1.5]) {
      s._headingUp = true; s._headingAngle = heading;
      const art = Render.objectAppearance(s, new Map([[o, 'wreck']])).resolveAppearance(o);
      assert.eq(art.texKey, 'hive_mushroom');
      assert.eq(art.frameVal, 0);
      assert.eq(art.layer, WorldLayers.STANDING_PROP);
      assert.eq(art.scaleYMul, 1);
      assert.eq(art.scl, houseArtScale(o.area, 96, 'wreck', s.cellM, CELL_PX) * 1.3);
      assert.eq(Render.proceduralHouse(o, s), false);
    }
    assert.eq(Render.hiveLabel(o, s), 'Mushroom House · 120/120 HP');
  });
  test('hive art: each roadside colony has a separate frame and its wounded bar follows the roof', () => {
    const asset = new Function('window', ASSETS_SRC + '\nreturn ASSETS.hive_road;')({});
    const size = pngDims(asset.path);
    const rows = Object.entries(Hives.KINDS).filter(([, row]) => row.texture === 'hive_road');
    assert.eq(size.w, rows.length * asset.frameWidth);
    assert.eq(size.h, asset.frameHeight);
    assert.eq(new Set(rows.map(([, row]) => row.frame)).size, rows.length);
    const draw = liftSceneMethod('_drawEnemyHealth');
    for (const [kind, row] of rows) {
      const o = { ...house(), hive: kind, footDx: .25, footDy: -.5 }, s = scene();
      s.isClaimedKey = () => false;
      const art = Render.objectAppearance(s, new Map([[o, 'wreck']])).resolveAppearance(o);
      assert.eq(art.texKey, 'hive_road');
      assert.eq(art.frameVal, row.frame);
      assert.eq(Render.spriteTint(o, s, art.texKey), 0xffffff, 'the occupied building keeps its original colours');
      const bars = [];
      s.enemyHealthGfx = { clear() {} };
      s.worldMetersToScreen = () => ({ x: 100, y: 200 });
      s._drawEnemyHealthBar = (g, x, y, fraction) => bars.push({ x, y, fraction });
      draw.call(s, [o]);
      assert.eq(bars.length, 0);
      Hives.damage(s, o, row.hp / 4);
      draw.call(s, [o]);
      assert.eq(bars.length, 1);
      assert.eq(bars[0].fraction, .75);
      assert.eq(bars[0].x, 108);
      const bounds = SpriteLayout.ART_BOUNDS['hive_road:' + row.frame];
      assert.eq(bars[0].y, Math.round(184 - (bounds.fh - bounds.minY) * art.scl
        - SpriteLayout.HEALTH_BAR_H - SpriteLayout.HEALTH_BAR_GAP));
      Hives.damage(s, o, row.hp);
      draw.call(s, [o]);
      assert.eq(bars.length, 1, 'destroyed hives lose their health bar');
    }
  });
  test('hive art: damage updates its sign and destruction restores ordinary wreck appearance', () => {
    const o = house(), s = scene();
    s.save.hives[o.id] = { hp: 35 };
    assert.eq(Render.hiveLabel(o, s), 'Mushroom House · 35/120 HP');
    s.save.hives[o.id].hp = 34.125;
    assert.eq(Render.hiveLabel(o, s), 'Mushroom House · 35/120 HP');
    s.save.hives[o.id].hp = 0;
    assert.eq(Render.houseTextureKey('wreck', o, s), 'house_wreck');
    assert.eq(Render.hiveLabel(o, s), null);
    const pass = Render.objectAppearance(s, new Map([[o, 'wreck']]));
    assert.eq(pass.RENDER_SPEC.house.layer(o, s, pass), WorldLayers.GROUND_DECAL);
    assert.eq(pass.RENDER_SPEC.house.scaleYMul(o, s, pass), 0.4);
  });
  test('hive art: L3 goblin hive is an upright labelled house and clears to a wreck', () => {
    const o={...house(),hive:'goblin',depth:3},s=scene();s.depth=3;
    const art=Render.objectAppearance(s,new Map([[o,'wreck']])).resolveAppearance(o);
    assert.eq(art.texKey,'house');assert.eq(art.frameVal,'front');
    assert.eq(art.layer,WorldLayers.STANDING_PROP);assert.eq(art.scaleYMul,1);
    assert.eq(Render.hiveLabel(o,s),'Goblin Hive · 120/120 HP');
    s.save.hives[o.id]={hp:0};
    assert.eq(Render.houseTextureKey('wreck',o,s),'house_wreck');
  });
})();
