// Live BuildingLowPoly recipes, geometry, double-stacked Home skins, and landmark placement.
(() => {
  const api = new Function('window', BUILDING_LOWPOLY_SRC + '\nreturn window.BuildingLowPoly;')({});

  test('low-poly recipes: every role resolves valid palette, stories and variant', () => {
    for (const role of Object.keys(api.ROLES)) {
      const recipe = api.recipeFor(role);
      assert.eq(recipe.role, role);
      assert.truthy(Number.isFinite(recipe.body) && Number.isFinite(recipe.roof) && Number.isFinite(recipe.trim), role + ' colors');
      assert.gte(recipe.stories, 1, role + ' stories');
    }
    assert.eq(api.recipeFor('home', undefined, 2).stories, 2, 'home respects explicit storey count');
    assert.eq(api.recipeFor('wreck').shape, 'wreck');
  });

  test('low-poly geometry: rectangle and L-shaped footprints emit walls and pitched roofs', () => {
    const rect = [{ x: 0, y: 0 }, { x: 112, y: 0 }, { x: 112, y: 80 }, { x: 0, y: 80 }];
    const ell = [{ x: 0, y: 0 }, { x: 112, y: 0 }, { x: 112, y: 56 }, { x: 56, y: 56 }, { x: 56, y: 112 }, { x: 0, y: 112 }];
    for (const [name, ring] of [['rect', rect], ['ell', ell]]) {
      const mesh = api.geometry(ring, 'ridge', 30, 5, 0);
      assert.gt(mesh.faces.filter(f => f.kind === 'wall').length, 0, name + ' walls');
      const roof = mesh.faces.filter(f => f.kind === 'roof');
      assert.gt(roof.length, 0, name + ' roof');
      assert.gt(Math.max(...roof.flatMap(f => f.points.map(p => p.z))), 30, name + ' pitched ridge rises above eaves');
    }
  });

  test('low-poly authoredOutline: two-storey Home double-stacks facade rows inside and out', () => {
    const ring = [{ x: 0, y: 0 }, { x: 120, y: 0 }, { x: 120, y: 80 }, { x: 0, y: 80 }];
    const skin = {
      key: 'pp_cabin', texel: .5, flat: false,
      facade: { v: 700, rows: 40 }, roof: { u: 256, v: 616, w: 256, h: 256 },
      door: { u: 24, v: 102, w: 16, h: 24, bottom: 0 }, wall: [14, 110], trim: [3.5, 100.5],
      spec: AuthoredBuildings.SPECS.pp_cabin, template: {}, recolor() {}
    };
    const one = api.authoredOutline(skin, ring, null, null, 1);
    const two = api.authoredOutline(skin, ring, null, null, 2);
    assert.lt(Math.abs((two.height - one.height) - skin.facade.rows * skin.texel), 1e-6);
    const room = api.interiorGeometry(two, api.LOOK.wallThickness);
    assert.eq(room.faces.filter(f => f.kind === 'roof').length, 0, 'interior drops roof');
    assert.gt(room.faces.filter(f => f.interior).length, 0, 'interior mirrors double-stacked walls');
  });
})();
