(function () {
  const lift = (name, args = '') => SCENE_SRC.match(new RegExp('\\n  ' + name + '\\(' + args + '\\) \\{([\\s\\S]*?)\\n  \\}\\n'))[1];
  const hold = new Function('WALK_M_S', 'SLOW_BODY_M_S', lift('_bodyHold'));
  function body() {
    return { save: { energy: 100, conditions: {} }, playerM: { x: 0, y: 0 }, startWorldM: { x: 0, y: 0 },
      cellM: 5, _targetM: { x: 1000, y: 1000 }, gpsM: { x: 2000, y: 2000 }, _cellBlocked: () => false, _playDirected() {} };
  }
  test('confused: active canonical condition with steering takeover and cure', () => {
    const save = { energy: 100, conditions: { confused: { remainingMs: 20000 } } };
    Conditions.normalize(save);
    assert.truthy(Conditions.active(save, 'confused'));
    assert.eq(Conditions.confusionSteering(save), 1);
    const fresh = { energy: 100 };
    assert.truthy(Conditions.apply(fresh, 'confused'));
    assert.eq(Conditions.confusionSteering(fresh), 0.5);
    assert.truthy(Conditions.cure(fresh, 'confused'));
    assert.eq(Conditions.confusionSteering(fresh), 0);
  });
  test('obstacle balance: Slowed is contextual', () => {
    const balanced = body();
    balanced._obstacleStep = { liftPx: 3 };
    const state = hold.call(balanced, 2, 1.2);
    assert.truthy(state.slowed);
    assert.eq(state.capMS, null, 'balance is a multiplier, not another cap');
    balanced._obstacleStep = { liftPx: 0 };
    assert.falsy(hold.call(balanced, 2, 1.2).slowed);
  });
  test('cube contact: nearby live overlap slows and paralysis alias holds the body', () => {
    const s = body(), cube = { kind: 'gelatinous_cube', id: 'cube', x: 1, y: 0 };
    s._foeBodies = [cube];
    let state = hold.call(s, 2, 1.2); assert.eq(state.capMS, 1); assert.truthy(state.slowed);
    cube.x = 20; assert.falsy(hold.call(s, 2, 1.2).slowed);
    cube.x = 1; s.save.caught = ['cube']; assert.falsy(hold.call(s, 2, 1.2).slowed);
    s.save.caught = []; Conditions.apply(s.save, 'jellyfish_stun'); state = hold.call(s, 2, 1.2);
    assert.truthy(state.blocked); assert.falsy(state.slowed, 'paralysis holds the body directly');
  });
})();
