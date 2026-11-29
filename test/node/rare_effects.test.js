(function () {
  test('rare effects: retired 1-off player conditions (mute, slime_form) are dropped', () => {
    const save = { energy: 100, activeWeapon: 'bow', relics: { bow: { tier: 2 } } };
    assert.falsy(Conditions.apply(save, 'mute', 0, { durationMs: 120000 }));
    assert.falsy(Conditions.apply(save, 'slime_form', 0));
    assert.eq(Conditions.spellsBlocked(save), false);
    assert.eq(Conditions.meleeOnly(save), false);
    assert.eq(Gear.activeWeapon(save), 'bow');
  });
  test('rare effects: paralysis dose and curse debuffs draw only from the 6 unified conditions', () => {
    const save = { energy: 100 };
    Conditions.apply(save, 'paralysis', 0, { durationMs: 3000 });
    assert.eq(save.conditions.paralysis.remainingMs, 3000);
    assert.eq(Conditions.DEFINITIONS.paralysis.durationMs, 5000);
    assert.eq(Conditions.CURSE_DEBUFFS.join(','), 'poison,blinded,frozen,paralysis');
    for (let i = 0; i < Conditions.CURSE_DEBUFFS.length; i++) {
      const target = { energy: 100 }, id = Conditions.curseDebuff(i);
      assert.truthy(Conditions.DEFINITIONS[id], `${id} is one of the 6 canonical conditions`);
      const maxMs = Conditions.DEFINITIONS[id].maxDurationMs || Conditions.DEFINITIONS[id].durationMs;
      const expected = Math.min(10000, maxMs);
      Conditions.apply(target, id, 0, { durationMs: 10000 });
      assert.eq(target.conditions[id].remainingMs, expected);
      Conditions.tick(target, expected);
      assert.eq(Conditions.active(target, id), false);
    }
    assert.eq(Conditions.DEFINITIONS.poison.durationMs, 60000);
  });
  test('rare effects: venom folds to stronger poison and antidote removes it', () => {
    const save = { energy: 100 };
    Conditions.apply(save, 'venom', 0);
    assert.truthy(Conditions.active(save, 'poison'));
    assert.eq(save.conditions.poison.remainingMs, 80000, 'stronger than ordinary 60s poison');
    Conditions.tick(save, 2000);
    assert.eq(save.energy, 99);
    assert.truthy(Conditions.useAntidote(save));
    assert.eq(Conditions.active(save, 'venom'), false);
    assert.eq(Conditions.active(save, 'poison'), false);
  });
  test('rare effects: hit dispatch preserves the roster-derived shot duration', () => {
    const body = SCENE_SRC.match(/\n  _shotHitsPlayer\(shot\) \{([\s\S]*?)\n  \}\n/)[1];
    const hit = new Function('shot', 'Conditions', 'Combat', 'foeBlowLands', body);
    let received;
    const land = (scene, source, damage, options) => { received = options; return 1; };
    hit.call({ save: {} }, { projectile: 'curse_star', curseSeed: 4, conditionDurationMs: 37000, damage: 3 }, Conditions,
      { incomingProjectileDamage: () => 3 }, land);
    assert.eq(received.condition, Conditions.curseDebuff(4));
    assert.eq(received.conditionDurationMs, 37000);
  });
  test('rare effects: illusion damage dissolves its actual HP without a defeat reward or capture', () => {
    const body = SCENE_SRC.match(/\n  _damageEnemy\(c, amount, source = 'player', options = \{\}\) \{([\s\S]*?)\n  \}\n/)[1];
    const hit = new Function('c', 'amount', body);
    const c = { id: 'copy', kind: 'spectrus', _rareIllusion: true, _hp: 1, _illusionUntil: 5000 };
    const scene = { save: { caught: [], money: 0 } };
    assert.truthy(hit.call(scene, c, 1));
    assert.eq(Combat.hp(c), 0); assert.truthy(c.dead);
    assert.eq(scene.save.caught.length, 0); assert.eq(scene.save.money, 0);
    assert.eq(Pets.catchable(c), false); assert.eq(Pets.bond(scene.save, c), false);
  });
  test('rare effects: actual pet contact dissolves an illusion before retaliation or rewards', () => {
    const start = SCENE_SRC.indexOf('        // Fight resolution: if chasing pet is in fight range, deal damage.');
    const end = SCENE_SRC.indexOf('        for (let attempt = 0; attempt < 6; attempt++)', start);
    assert.truthy(start > 0 && end > start);
    const contact = new Function('c', 'Combat', 'Multiplayer', 'creatureMeleeSwing', SCENE_SRC.slice(start, end));
    const damageBody = SCENE_SRC.match(/\n  _damageEnemy\(c, amount, source = 'player', options = \{\}\) \{([\s\S]*?)\n  \}\n/)[1];
    const target = { id: 'spectrus-copy', kind: 'spectrus', _rareIllusion: true, _hp: 1, x: 1, y: 0 };
    const pet = { id: 'pet-goblin', kind: 'goblin', pet: true, _hp: 8, x: 0, y: 0, _chaseTarget: target };
    let swings = 0;
    const scene = { cellM: 7, save: { caught: [], money: 0 },
      _damageEnemy: new Function('c', 'amount', damageBody),
      resolveDefeat() { throw Error('illusion must not enter pet reward path'); },
      _popDamageNumber() { throw Error('illusion must not retaliate'); } };
    contact.call(scene, pet, Combat, { shouldApplyDamage: () => true }, () => swings++);
    assert.truthy(target.dead); assert.eq(target._hp, 0);
    assert.eq(pet._hp, 8); assert.eq(pet._chaseTarget, null); assert.eq(swings, 1);
    assert.eq(scene.save.caught.length, 0); assert.eq(scene.save.money, 0);
  });
  test('rare effects: direct defeat of an illusion never enters the reward or permanent capture ledger', () => {
    const body = SCENE_SRC.match(/\n  resolveDefeat\(victim, source = 'player'\) \{([\s\S]*?)\n  \}\n/)[1];
    const defeat = new Function('victim', 'source', body);
    const target = { id: 'copy', _rareIllusion: true, _hp: 1 };
    let dissolved = 0;
    const scene = { save: { money: 7 }, _damageEnemy(victim, amount, source) {
      assert.eq(victim, target); assert.eq(amount, 1); assert.eq(source, 'pet'); dissolved++;
    } };
    defeat.call(scene, target, 'pet');
    assert.eq(dissolved, 1); assert.eq(scene.save.caught, undefined); assert.eq(scene.save.money, 7);
  });
})();
