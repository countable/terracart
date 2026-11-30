// Real strike and work methods, with a controllable clock and moving player.
(function () {
  let now = 1000;
  function lift(signature) {
    const start = SCENE_SRC.indexOf('\n  ' + signature);
    assert.gte(start, 0, signature);
    return SCENE_SRC.slice(start + 1, SCENE_SRC.indexOf('\n  }\n', start) + 4);
  }
  const methods = new Function('performance', 'return ({' + [
    'startCombat(victim, opts = {}) {', '_busyWheel() {',
    '_stopDownedActions() {', 'cancelWorkProgress() {', '_drawWorkProgress() {',
    'startWorkProgress(worldX, worldY, onComplete, durationMs = 3000, energyRefund = 0, toolSlot = null, trackCreature = null) {',
    '_consumeFoodEffects(id, featherRevive = false, now = Date.now()) {',
  ].map(lift).join(',') + '});')({ now: () => now });
  const start = SCENE_SRC.indexOf('    // ── Melee: auto-engage');
  const end = SCENE_SRC.indexOf('    this._drawEnemyHealth(enemies);', start);
  const tick = new Function('visibleEnemies', 'px', 'py', SCENE_SRC.slice(start, end));
  function scene() {
    now = 1000;
    return Object.assign({
      save: { energy: 50, relics: { sword: { tier: 3 } }, activeWeapon: 'sword' }, cellM: 10,
      startWorldM: { x: 0, y: 0 }, playerM: { x: 0, y: 0 }, hits: [],
      isShadowActive: () => false, isTorchActive: () => false, isEvertorchActive: () => false,
      _toolActionStory() {}, _toolTexture: () => null,
      _attackMul: () => 1, _attackFlat: () => 0,
      _damageEnemy(c, damage) { this.hits.push({ c, damage }); return false; },
      _drawSwordSwing() {}, _drawWatering() {},
      getMaxEnergy() { return Energy.maxEnergy(this.save); },
      _applyCondition(id, opts) { return Conditions.apply(this.save, id, Date.now(), opts); },
    }, methods);
  }
  const foe = (id, x) => ({ id, kind: 'slime', x, y: 0 });

  test('melee: a nearby hive takes the swing once mobile foes leave weapon reach', () => {
    const s = scene(), hive = { kind: 'house', hive: 'mushroom', id: 'occupied-house', tier: 9, x: 10, y: 10 };
    const enemy = foe('approaching', 4);
    tick.call(s, [enemy, hive], 0, 0);
    assert.eq(s.hits[0].c, enemy);
    assert.eq(Hives.health(s.save, hive), Hives.KINDS.mushroom.hp);
    now = s._nextBlowT;
    enemy.x = 60;
    tick.call(s, [enemy, hive], 0, 0);
    assert.lt(Hives.health(s.save, hive), Hives.KINDS.mushroom.hp, 'melee reaches the building body diagonally');
  });

  test('melee: each strike is immediate and never creates a work item or movement hold', () => {
    const s = scene(), a = foe('a', 3);
    assert.truthy(s.startCombat(a));
    assert.eq(s.hits.length, 1);
    assert.truthy(s.hits[0].damage > 0);
    assert.falsy(s._workProgress);
    assert.falsy(s._busyWheel());
    s._drawWorkProgress();
    assert.eq(s.hits.length, 1, 'drawing work cannot repeat the strike');
    s.playerM.x = 100;
    now = s._nextBlowT;
    assert.eq(s.startCombat(a), false, 'moving away prevents the next strike');
    const ready = s._nextBlowT;
    s.playerM.x = 0;
    assert.truthy(s.startCombat(a), 'returning to reach allows the due strike');
    assert.truthy(s._nextBlowT > ready);
  });

  test('melee: auto-strikes select the current closest foe without resetting cooldown', () => {
    const s = scene(), a = foe('a', 8), b = foe('b', 4);
    tick.call(s, [a, b], 0, 0);
    assert.eq(s.hits[0].c, b);
    a.x = 2;
    tick.call(s, [a, b], 0, 0);
    assert.eq(s.hits.length, 1, 'retargeting grants no extra blow');
    now = s._nextBlowT;
    tick.call(s, [a, b], 0, 0);
    assert.eq(s.hits[1].c, a);
    a.x = b.x = 100;
    now = s._nextBlowT;
    tick.call(s, [a, b], 0, 0);
    assert.eq(s.hits.length, 2);
  });

  test('melee: ordinary work and equipped ranged weapons retain priority', () => {
    const s = scene(), job = { durationMs: 1000 };
    s._workProgress = job;
    tick.call(s, [foe('a', 1)], 0, 0);
    assert.eq(s._workProgress, job);
    assert.eq(s.hits.length, 0);
    s._workProgress = null;
    s.save.relics.bow = { tier: 3 };
    s.save.activeWeapon = 'bow';
    tick.call(s, [foe('a', 1)], 0, 0);
    assert.eq(s.hits.length, 0);
  });

  test('melee: a player with no weapon at all fights bare-handed', () => {
    const s = scene(), target = foe('slime', 1);
    s.save.relics = {}; s.save.activeWeapon = null;
    tick.call(s, [target], 0, 0);
    assert.eq(s.hits.length, 1, 'bare hands auto-engage an enemy in reach');
    assert.truthy(s.hits[0].damage > 0, 'a fist lands real damage');
  });

  test('melee: manual unequip keeps a nearby catch target alive until re-equipped', () => {
    const s = scene(), target = foe('catch-me', 1);
    Gear.unequipWeapon(s.save);
    tick.call(s, [target], 0, 0);
    assert.eq(s.hits.length, 0, 'owning a sword cannot attack with an empty hand');
    assert.eq(s.startCombat(target), false, 'an explicit melee attempt respects unequip too');
    assert.falsy(s.save.caught?.includes(target.id), 'target remains available for feeding/catching');
    assert.truthy(Gear.selectWeapon(s.save, 'sword'));
    tick.call(s, [target], 0, 0);
    assert.eq(s.hits.length, 1, 'explicit equip resumes normal strikes');
  });

  test('catch: a released butterfly resumes from where the net left it, not its stale hop', () => {
    // The flee writes x/y directly; the hop it was in when the catch began
    // must not pull it back toward the player once the wheel lets go.
    const s = scene();
    const bfly = { id: 'b', kind: 'amber_butterfly', x: 30, y: 0, _beingCaught: true,
      _startX: 10, _startY: 0, _targetX: 5, _targetY: 0, _stepT0: 900 };
    s._workProgress = { startT: 1000, durationMs: 3000, flee: bfly, onComplete() {} };
    s.cancelWorkProgress();
    assert.eq(bfly._beingCaught, false);
    assert.eq([bfly._startX, bfly._targetX, bfly._startY, bfly._targetY].join(), '30,30,0,0');
  });

  test('catch: every butterfly colour flees the net at butterfly pace', () => {
    const s = scene();
    // Out of Home's fauna circle: that ward is homeFaunaAllows' own test.
    const saved = { cellInReach: globalThis.cellInReach, worldMetersToAbsCell: globalThis.worldMetersToAbsCell };
    const allows = EnemySpawns.homeFaunaAllows;
    EnemySpawns.homeFaunaAllows = () => true;
    globalThis.cellInReach = () => true;
    globalThis.worldMetersToAbsCell = () => ({ cellIX: 0, cellIY: 0 });
    try {
      const fled = kind => {
        const c = { id: kind, kind, x: 10, y: 0 };
        now = 1000;
        s._workProgress = { startT: 1000, _lastT: 1000, durationMs: 50, flee: c, onComplete() {} };  // completes this frame, after the flee step
        now = 1100;
        s._drawWorkProgress();
        s.cancelWorkProgress();
        return c.x - 10;
      };
      const base = fled('butterfly');
      assert.gt(base, 0.3, 'the azure butterfly bolts at its net pace');
      for (const row of SpriteLayout.BUTTERFLY_VARIANTS) assert.eq(fled(row.id).toFixed(3), base.toFixed(3), row.id);
    } finally { Object.assign(globalThis, saved); EnemySpawns.homeFaunaAllows = allows; }
  });

  test('death: cancels overdue work without completion or refund, releases catch, clears attacks', () => {
    const s = scene(), caught = { _beingCaught: true };
    s._workProgress = { startT: 1, durationMs: 100, energyRefund: 10, flee: caught,
      onComplete() { throw Error('Dead player completed work'); } };
    s._swing = {}; s._staffCharge = 1; s._autoMineKey = 'rock';
    Energy.set(s.save, 0);
    s._drawWorkProgress();
    assert.eq(s._workProgress, null);
    assert.eq(caught._beingCaught, false);
    assert.eq(s.save.energy, 0);
    assert.eq(s._swing, null); assert.eq(s._staffCharge, null); assert.eq(s._autoMineKey, null);
    assert.eq(s.startCombat(foe('a', 1)), false);
    assert.eq(s.startWorkProgress(0, 0, () => {}), false);
    tick.call(s, [foe('a', 1)], 0, 0);
    assert.eq(s.hits.length, 0);
    Energy.set(s.save, 20);
    s._drawWorkProgress();
    assert.eq(s._workProgress, null, 'revival cannot resume the job');
    assert.truthy(s.startCombat(foe('a', 1)));
  });

  test('death: ranged weapons refuse even an enemy standing on the player', () => {
    const a = SCENE_SRC.indexOf('    const rangedArmed =');
    const b = SCENE_SRC.indexOf('    if (rangedArmed)', a);
    const armed = new Function('px', 'py', 'visibleEnemies', 'reachCells',
      SCENE_SRC.slice(a, b) + 'return rangedArmed;');
    const s = scene(), enemy = foe('near', 0);
    assert.truthy(armed.call(s, 0, 0, [enemy], () => 2));
    Energy.set(s.save, 0);
    assert.falsy(armed.call(s, 0, 0, [enemy], () => 2));
  });

  test('mushroom food: raw mushroom blinds for three seconds and preserves longer blindness', () => {
    const s = scene();
    const result = s._consumeFoodEffects('mushroom');
    assert.truthy(result.gained > 0);
    assert.falsy(result.extra.includes('Blinded'), 'food receipt leaves blindness to the shared status announcement');
    assert.eq(s.save.conditions.blinded.remainingMs, 3000);
    Conditions.tick(s.save, 2999);
    assert.truthy(Conditions.active(s.save, 'blinded'));
    Conditions.tick(s.save, 1);
    assert.falsy(Conditions.active(s.save, 'blinded'));
    Conditions.apply(s.save, 'blinded', Date.now(), { durationMs: 10000 });
    s._consumeFoodEffects('mushroom');
    assert.eq(s.save.conditions.blinded.remainingMs, 10000);
    const cooked = scene();
    cooked._consumeFoodEffects('grilled_mushroom');
    assert.falsy(Conditions.active(cooked.save, 'blinded'));
  });
})();
