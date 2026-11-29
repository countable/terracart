// CompassHUD panels and controls are immediately active without power-circuit
// shutter lockouts; CompassModules has been retired and removed.
(function () {
  const CompassHUD = (0, eval)(COMPASS_HUD_SRC + ';CompassHUD');

  test('compass hud: CompassModules is removed and shutter lockouts are gone', () => {
    assert.eq(typeof CompassModules, 'undefined', 'CompassModules global is removed');
    assert.eq(ALL_SRC['compass_modules.js'], undefined, 'compass_modules.js file is removed');
    assert.falsy(/compass-inventory-shutter|compass-closed|compass-stick-seal|CompassModules/.test(COMPASS_HUD_SRC),
      'CompassHUD has no shutter overlays or power-circuit gating');
  });

  test('compass hud: owns energy dial and road odometer wheels cleanly', () => {
    assert.truthy(typeof CompassHUD.updateEnergy === 'function', 'CompassHUD owns energy DOM updates');
    assert.truthy(typeof CompassHUD.updateRoad === 'function', 'CompassHUD owns road odometer updates');
    assert.truthy(typeof CompassHUD.coinRoll === 'function' && typeof CompassHUD.moneyGain === 'function',
      'CompassHUD keeps coin roll & hop animation');
    const prev = document.getElementById;
    const label = { style: {}, textContent: '' };
    const attrs = {}, props = {};
    const energy = {
      title: '',
      style: { setProperty(k, v) { props[k] = v; } },
      setAttribute(k, v) { attrs[k] = v; },
    };
    document.getElementById = id => (id === 'energy' ? energy : id === 'energy-label' ? label : null);
    try {
      const scene = { save: { energy: 40 }, getMaxEnergy: () => 100 };
      CompassHUD.updateEnergy(scene);
      assert.eq(label.textContent, '40 / 100');
      assert.eq(energy.title, 'Energy 40 of 100');
      assert.eq(attrs['aria-label'], 'Energy 40 of 100');
      assert.truthy(props['--energy-angle'], 'sets dial needle angle');
    } finally {
      document.getElementById = prev;
    }
  });
})();
