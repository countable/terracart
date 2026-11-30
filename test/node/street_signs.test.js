// Street lamp silhouettes (all 9 styles preserved after dropping 3D fingerposts).
(function () {
test('street lamps: all 9 approved silhouettes retain restoration and suppression rules', () => {
  assert.eq(Object.keys(StreetLights.LAMP_SPECS).length, 9, 'all 9 lamp styles preserved');
  assert.eq(StreetLights.forVariant('hedgerow'), 'hanging_lantern');
  assert.eq(StreetLights.forVariant('lantern'), 'wooden_lantern');
  assert.eq(StreetLights.forVariant('pilgrim'), 'fire_pedestal');
  assert.eq(StreetLights.forVariant('poison_path'), 'green_orb');
  assert.eq(StreetLights.forVariant('parkpath'), 'street_lantern');
  assert.eq(StreetLights.forVariant('promenade'), 'tall_lantern');
  assert.eq(StreetLights.forVariant('golden_path'), 'paired_candles');
  assert.eq(StreetLights.forVariant('burned'), 'flame_pillar');
  assert.eq(StreetLights.forVariant('fire_path'), 'upright_flame');
  assert.truthy(StreetLights.ART.paired_candles.rise < StreetLights.ART.flame_pillar.rise, 'low candles emit nearer the ground than the standing pillar');
  for (const key of Object.keys(StreetLights.ART)) {
    assert.eq(StreetLights.key({ _streetArt: key, lit: true }), 'street_decor_' + key);
    assert.eq(StreetLights.key({ _streetArt: key, lit: false }), 'street_decor_' + key + '_unlit');
    assert.eq(StreetLights.key({ _streetArt: key, lit: false, suppressed: true }), 'rogue_lamp_unlit');
    let tint = null;
    StreetLights.after({ setTint: n => tint = n, clearTint: () => tint = null }, { _streetArt: key, lit: false });
    assert.eq(tint, null);
    StreetLights.after({ clearTint: () => tint = null }, { _streetArt: key, lit: true });
    assert.eq(tint, null);
  }
});
})();

test('street signs: each named variant gets a Look that opens its painting, then returns', () => {
  const SV = StreetVariants, modals = [];
  const scene = { showMessageModal(m) { modals.push(m); } };
  const sign = { kind: 'roadsign', _street: 'thorny', directions: [
    { direction: 'East', title: 'Hedgerow', variant: 'hedgerow' },
    { direction: 'North', title: 'Thorny Way', variant: 'thorny' },
    { direction: 'South', title: 'Unknown', variant: 'no_such_variant' }] };
  runInteractable({ scene, save: {}, sx: 0, sy: 0 }, sign);
  const board = modals[0];
  const looks = SV.signLooks(sign).map(r => r.id);
  assert.eq(looks[0], 'thorny', 'the sign\'s own road comes first');
  assert.eq(new Set(looks).size, looks.length, 'each variant once');
  assert.falsy(looks.includes('no_such_variant'));
  assert.eq(board.actions.length, looks.length, 'one Look per variant');
  assert.eq(board.actions[0].label, `Look: ${SV.VARIANT_BY_ID.thorny.title}`);
  board.actions[0].onClick();
  const story = modals[1], row = SV.VARIANT_BY_ID.thorny;
  assert.eq(story.art, row.art || row.story); assert.eq(story.title, row.title); assert.eq(story.body, row.body);
  story.onDismiss();
  assert.eq(modals[2].title, 'Roadside directions', 'Back returns to the directions');
});

test('street signs: a variant street\'s first entry says its line and pops no painting', () => {
  const start = SCENE_SRC.indexOf('  _tickStreetFeet() {');
  const tick = new Function(SCENE_SRC.slice(SCENE_SRC.indexOf('{', start) + 1, SCENE_SRC.indexOf('\n  }', start)));
  const key = WorldGen.tileKey(0, 0), previous = WorldGen.tileCache.get(key);
  const row = StreetVariants.VARIANT_BY_ID.thorny, N = 4;
  const entry = { _spawned: true, cellsPerEdge: N, tileEdgeM: 40, grid: new Uint8Array(N * N),
    streetMarks: new Uint8Array(N * N).fill(row.code) };
  const stories = [], flashes = [];
  const scene = { save: { storySeen: {} }, depth: 0, startWorldM: { x: 0, y: 0 },
    cellM: 10, tileEdgeM: 40, playerToWorldCell: () => ({ tx: 0, ty: 0, cx: 0, cy: 0 }),
    _tickStreetSight() {}, flash(t) { flashes.push(t); }, _storySplashOnce(k) { stories.push(k); return true; } };
  try {
    WorldGen.tileCache.set(key, entry);
    tick.call(scene);
    assert.eq(stories.length, 0, 'no painting on entry');
    assert.truthy(scene.save.storySeen[row.story], 'the street is marked met');
    assert.eq(flashes[0], row.flash, 'its map line is said');
  } finally {
    if (previous) WorldGen.tileCache.set(key, previous); else WorldGen.tileCache.delete(key);
  }
});
