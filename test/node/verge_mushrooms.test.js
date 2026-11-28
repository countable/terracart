// Roadside mushrooms (BiomeProfiles.VERGE_MUSHROOMS): a share of the
// Major-and-Medium road verge cells grows a pickable mushroom.
(function () {
  const W = WorldGen, N = 64, edge = N * W.CELL_M;
  const full = [[{ x: 0, y: 0 }, { x: 4096, y: 0 }, { x: 4096, y: 4096 }, { x: 0, y: 4096 }, { x: 0, y: 0 }]];
  const layers = road => [
    { name: 'landcover', features: [{ type: 3, tags: { class: 'grass' }, geom: full }] },
    { name: 'transportation', extent: 4096, features: [{ type: 2, tags: { class: road },
      geom: [[{ x: -64, y: 2048 }, { x: 4160, y: 2048 }]] }] },
  ];
  const build = road => W.rasterizeTile(layers(road), N, 12, 5615, edge);

  test('verge mushrooms: a primary road grows mushrooms on its verge, never on road ground', () => {
    const r = build('primary');
    const verge = r.wildplants.filter(p => p._verge && p.crop === 'mushroom');
    assert.gt(verge.length, 0, 'the verge holds roadside mushrooms');
    for (const p of verge) {
      assert.eq(p.crop, 'mushroom');
      // The cell is the id's own (cellId('wv', tx, ty, ix, iy)).
      const [ix, iy] = p.id.split('_').slice(-2).map(Number);
      const bits = r.roadClass[iy * N + ix];
      assert.truthy(bits & W.ROAD_CLASS_MAJOR_VERGE, `${p.id} sits on a verge cell`);
      assert.falsy(r.roadMask[iy * N + ix], `${p.id} is off road ground`);
    }
    const vergeCells = Array.from(r.roadClass).filter(b => b & W.ROAD_CLASS_MAJOR_VERGE).length;
    assert.lte(verge.length, vergeCells * BiomeProfiles.VERGE_MUSHROOMS.share * 2.5, 'about the table share, not every cell');
    assert.eq(JSON.stringify(build('primary').wildplants.filter(p => p._verge).map(p => p.id)),
      JSON.stringify(verge.map(p => p.id)), 'the same tile seats the same mushrooms');
  });

  test('verge berries: medium (MD) roads scatter berry bushes on the verge; large (LG) roads do not', () => {
    const bush = p => p._verge && (p.crop === 'berry' || p.crop === 'goldenberry');
    const md = build('secondary').wildplants.filter(bush);
    assert.gt(md.length, 0, 'a secondary road grows roadside berry bushes');
    for (const p of md) assert.truthy(p.id.startsWith('wvb_'), `${p.id} keeps its own id prefix`);
    assert.eq(build('primary').wildplants.filter(bush).length, 0, 'none beside a primary road');
    // The berry row never takes a cell the mushroom row already holds.
    const mdAll = build('secondary').wildplants.filter(p => p._verge);
    assert.eq(new Set(mdAll.map(p => p.id.split('_').slice(-2).join())).size, mdAll.length);
  });

  test('verge mushrooms: minor streets have no Major-and-Medium verge mushrooms', () => {
    assert.eq(build('minor').wildplants.filter(p => p._verge).length, 0);
  });

  test('verge mushrooms: the biome still blocks them (golf, wasteland, parks)', () => {
    const T = W.T;
    assert.truthy(BiomeProfiles.vergeAllows('mushroom', T.GRASS));
    assert.falsy(BiomeProfiles.vergeAllows('mushroom', T.GOLF));
    assert.falsy(BiomeProfiles.vergeAllows('mushroom', T.WASTELAND));
  });
})();
