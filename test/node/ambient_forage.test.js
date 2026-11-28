// Ambient forage (BiomeProfiles.AMBIENT_FORAGE): a uniform share of ordinary
// landcover cells grows a forage plant; Excluded ground stays bare.
(function () {
  const W = WorldGen, N = 64, edge = N * W.CELL_M;
  const full = [[{ x: 0, y: 0 }, { x: 4096, y: 0 }, { x: 4096, y: 4096 }, { x: 0, y: 4096 }, { x: 0, y: 0 }]];
  const build = (layer, klass) => W.rasterizeTile([
    { name: 'landcover', features: [{ type: 3, tags: { class: 'grass' }, geom: full }] },
    { name: layer, features: [{ type: 3, tags: { class: klass }, geom: full }] },
  ], N, 12, 5615, edge);
  const forage = r => r.wildplants.filter(p => p.id.startsWith(BiomeProfiles.AMBIENT_FORAGE.prefix + '_'));

  test('ambient forage: ordinary ground grows the table share of forage, from the table crops', () => {
    const r = build('landuse', 'commercial'), got = forage(r);
    assert.gt(got.length, 0, 'commercial ground grows ambient forage');
    const crops = new Set(BiomeProfiles.AMBIENT_FORAGE.crops.map(([c]) => c).concat('goldenberry'));
    for (const p of got) assert.truthy(crops.has(p.crop), `${p.id} is a table crop (${p.crop})`);
    assert.lte(got.length, N * N * BiomeProfiles.AMBIENT_FORAGE.share * 1.5, 'about the share, never every cell');
    assert.eq(JSON.stringify(forage(build('landuse', 'commercial')).map(p => p.id)), JSON.stringify(got.map(p => p.id)),
      'the same tile seats the same forage');
  });

  test('ambient forage: deliberately empty farmland stays bare', () => {
    assert.eq(forage(build('landuse', 'farmland')).length, 0);
  });

  test('ambient forage: residential is left to its small-road variants', () => {
    const r = build('landuse', 'residential');
    assert.eq(forage(r).filter(p => r.grid[p.id.split('_').slice(-1)[0] * N + +p.id.split('_').slice(-2)[0]] === W.T.RESIDENTIAL).length, 0);
  });

  test('ambient forage: Nexus and Road Variant replacement treat it as ambient scatter', () => {
    assert.truthy(W.isGeneralAmbientRecord({ id: W.cellId('wa', 1, 2, 3, 4) }));
  });
})();
