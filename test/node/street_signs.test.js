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
