// The screen wake lock is held only while the player is present (scene_geo.js WakeIdle).
(function () {
  const WakeIdle = new Function(SCENE_GEO_SRC + '; return WakeIdle;')();
  const MIN = 60 * 1000;

  test('wake idle: a phone left alone lets the lock go; resting GPS jitter does not hold it', () => {
    const s = WakeIdle.create(0);
    assert.truthy(WakeIdle.present(s, 0, { x: 0, y: 0 }));
    assert.truthy(WakeIdle.present(s, WakeIdle.IDLE_MS - 1, { x: 6, y: -5 }), 'still inside the window');
    assert.falsy(WakeIdle.present(s, WakeIdle.IDLE_MS, { x: -7, y: 4 }), 'jitter under MOVE_M is not a walk');
    assert.falsy(WakeIdle.present(s, 60 * MIN, { x: 3, y: 3 }));
  });

  test('wake idle: walking without touching the screen keeps the lock', () => {
    const s = WakeIdle.create(0);
    let held = true;
    for (let m = 0; m <= 30; m++) held = held && WakeIdle.present(s, m * MIN, { x: m * 60, y: 0 });
    assert.truthy(held, 'a metre a second for half an hour');
    assert.truthy(WakeIdle.present(s, 30 * MIN + WakeIdle.IDLE_MS - 1, { x: 1800, y: 0 }));
    assert.falsy(WakeIdle.present(s, 30 * MIN + WakeIdle.IDLE_MS, { x: 1800, y: 0 }), 'and it lapses once they stop');
  });

  test('wake idle: a touch takes the lock back and restarts the window where they stand', () => {
    const s = WakeIdle.create(0);
    WakeIdle.present(s, 0, { x: 0, y: 0 });
    assert.falsy(WakeIdle.present(s, 10 * MIN, { x: 15, y: 0 }));
    WakeIdle.touch(s, 10 * MIN);
    assert.truthy(WakeIdle.present(s, 10 * MIN, { x: 15, y: 0 }));
    assert.falsy(WakeIdle.present(s, 10 * MIN + WakeIdle.IDLE_MS, { x: 30, y: 0 }),
      'the anchor moved with the touch: 15 m from it is still jitter');
    assert.truthy(WakeIdle.present(WakeIdle.create(0), 1, null), 'no body yet: the window alone decides');
  });

  test('wake idle: the lifecycle polls the rule, releases the lock and re-arms on presence', () => {
    assert.includes(SCENE_GEO_SRC, 'WakeIdle.present(wakeIdle, Date.now(), this.playerM)');
    assert.includes(SCENE_GEO_SRC, 'lock.release()');
    assert.includes(SCENE_GEO_SRC, "document.addEventListener('pointerdown', onPresence, { capture: true, passive: true });");
    assert.truthy(WakeIdle.POLL_MS * 2 < WakeIdle.IDLE_MS);
  });
})();
