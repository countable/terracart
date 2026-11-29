// The Comet & Meteor Rings (items.js UNIQUE_JEWELRY `cometAura`): a steady
// fixed-radius fire aura round the wearer's feet (scene_consumables.js
// _tickCometAura), worn by choice through Gear.wearJewelry.
(function () {
  const S = UNIQUE_JEWELRY.comet_ring.cometAura;
  const bag = (...ids) => ({ inv: ids.map(id => ({ id, count: 1 })) });
  const T0 = 1700000000000;

  test('comet ring: a carried unique relic — icon, tier, price, drop and copy', () => {
    const item = ITEM_BY_ID.comet_ring;
    assert.truthy(item && item.kind === 'unique_relic' && item.uniqueJewelry, 'a carried unique relic');
    assert.eq(inventoryIconSource('comet_ring').sheet, 'icon_rings');
    assert.eq(inventoryIconSource('comet_ring').frame, 14);
    assert.eq(item.baseTier, 6);
    assert.eq(ITEM_BY_ID.meteor_ring.baseTier, 3, 'the Meteor Ring is the lesser rung');
    assert.gt(PRICES.comet_ring, PRICES.meteor_ring, 'and priced as such');
    assert.gt(PRICES.meteor_ring, 0);
    assert.eq(inventoryIconSource('meteor_ring').sheet, 'icon_rings');
    assert.eq(inventoryIconSource('meteor_ring').frame, 17);
    assert.truthy(Gear.uniqueRelics().some(i => i.id === 'comet_ring'), 'in the rare unique-relic lane');
    assert.eq(jewelryCometAura({}), null);
    assert.eq(jewelryCometAura(bag('ember_ring')), null);
    assert.eq(jewelryCometAura(bag('comet_ring')), S, 'the spec rides the carried ring');
    assert.eq(jewelryCometAura({ inv: [{ id: 'comet_ring', count: 0 }] }), null, 'an empty stack is absent');
    assert.truthy(/never touches you/.test(ITEM_EFFECTS.comet_ring), 'copy says the wearer is immune to their own fire');
    const drops = Combat.monster('fire_elemental').eliteDrops;
    assert.eq(drops[2].id, 'meteor_ring', 'the Fire Elemental\'s 10% signature');
    assert.falsy(drops[2].qtyBonus, 'a unique relic is always one');
    assert.eq(Combat.monster('fiend').eliteDrops[2].id, 'comet_ring', 'the Fiend\'s');
    for (const id of ['meteor_ring', 'comet_ring']) {
      assert.truthy(ITEM_BY_ID[id].uniqueJewelry && UNIQUE_JEWELRY[id].equippable, id + ': worn by choice');
      assert.truthy(ITEM_EFFECTS[id], id + ': effect copy');
    }
  });

  test('meteor ring: the same fire, a third of the burn; worn with the Comet, the Comet\'s burn is the one', () => {
    const M = UNIQUE_JEWELRY.meteor_ring.cometAura;
    for (const k of Object.keys(S)) if (k !== 'burnDurationMul') assert.eq(M[k], S[k], k + ': one shared fire (COMET_AURA)');
    assert.eq(S.burnDurationMul, 1);
    assert.inRange(M.burnDurationMul, 1 / 3 - 1e-9, 1 / 3 + 1e-9);
    assert.eq(jewelryCometAura(bag('meteor_ring')), M);
    assert.eq(jewelryCometAura(bag('meteor_ring', 'comet_ring')), S, 'the longer burn wins, nothing stacks');
    const both = bag('meteor_ring', 'comet_ring');
    Gear.wearJewelry(both, 'comet_ring', false);
    assert.eq(jewelryCometAura(both), M, 'the Comet taken off leaves the Meteor\'s fire');
    const def = Conditions.DEFINITIONS.burning;
    const a = { kind: 'skeleton' }, b = { kind: 'skeleton' };
    assert.truthy(Combat.ignite(a, 0, 'player', { durationMul: M.burnDurationMul }));
    assert.eq(a._burnState.remainingMs, Math.round(def.durationMs / 3), 'a third of the burn');
    assert.truthy(Combat.ignite(b, 0, 'player', { durationMul: S.burnDurationMul }));
    assert.eq(b._burnState.remainingMs, def.durationMs, 'the whole of it');
    assert.eq(Combat.ignite({ kind: 'skeleton' }, 0, 'player')._burnState, undefined);
    const plain = { kind: 'skeleton' }; Combat.ignite(plain, 0, 'player');
    assert.eq(plain._burnState.remainingMs, def.durationMs, 'no option: the row\'s duration, as the torch lights it');
    assert.truthy(Combat.ignite(a, 100, 'player', { durationMul: 1 }), 'already alight: a hit banks on top');
    assert.eq(a._burnState.remainingMs, Math.round(def.durationMs / 3) + def.durationMs);
    assert.truthy(/Combat\.ignite\(c, nowT, 'player', \{ durationMul: spec\.burnDurationMul \}\)/.test(SCENE_SRC), 'the tick lights for the worn ring\'s share');
    assert.truthy(/c\._cometLitT = nowT;/.test(SCENE_SRC) && /Conditions\.DEFINITIONS\.burning\.intervalMs/.test(SCENE_SRC),
      'one dose a burn interval while the foe stays inside, banked like any hit');
  });

  test('comet ring: steady fixed-radius fire aura burns enemies from the feet without GPS velocity or wind-snuff', () => {
    const start = SCENE_SRC.indexOf('\n  _tickCometAura(');
    const end = SCENE_SRC.indexOf('\n  }\n', start);
    assert.truthy(start > 0 && end > start, 'found _tickCometAura');
    const body = SCENE_SRC.slice(start, end);
    assert.truthy(/jewelryCometAura\(this\.save\)/.test(body), 'the carried ring gates it');
    assert.truthy(/playerWorldM\(this\)/.test(body), 'measured from the feet');
    assert.truthy(/Combat\.isEnemy\(c\)/.test(body) && /caughtSet\.has\(c\.id\)/.test(body) && /Combat\.canBurn\(c\)/.test(body),
      'enemies only, never a caught one, never one fire cannot touch');
    assert.truthy(/Combat\.ignite\(c, nowT, 'player', \{ durationMul: spec\.burnDurationMul \}\)/.test(body), 'alight as the player\'s own kill');
    assert.falsy(/CometRing|cometSnuffed|_speedGate/.test(body), 'no GPS velocity or overspeed snuff logic');
    assert.truthy(/this\._tickCometAura\(\);/.test(SCENE_SRC), 'the update loop runs it');

    const creatures = [], hits = [];
    const deps = { WorldGen: { forEachItemNear: (kind, tx, ty, fn) => creatures.forEach(fn) } };
    const tick = new Function(...Object.keys(deps), 'return ({' + SCENE_SRC.slice(start, end + 4) + '})._tickCometAura')(...Object.values(deps));
    const radiusCells = S.radiusCells ?? S.maxRadiusCells;
    const dps = S.dps ?? S.maxDps;
    const scene = {
      save: { inv: [{ id: 'comet_ring', count: 1 }], caught: [], energy: 100 },
      startWorldM: { x: 0, y: 0 }, playerM: { x: 0, y: 0 }, depth: 0, cellM: 10,
      playerToWorldCell: () => ({ tx: 0, ty: 0 }),
      _damageEnemy(c, amount, source, options) { hits.push({ c, amount, source, options }); return false; },
    };
    const near = { id: 'near', kind: 'slime', x: 5, y: 0, _hp: 20 };
    const edge = { id: 'edge', kind: 'slime', x: (radiusCells - 0.5) * 10, y: 0, _hp: 20 };
    const outside = { id: 'outside', kind: 'slime', x: (radiusCells + 0.5) * 10, y: 0, _hp: 20 };
    const fireSlime = { id: 'fire', kind: 'fire_slime', x: 3, y: 0, _hp: 20 };
    const pet = { id: 'pet', kind: 'slime', x: 2, y: 0, pet: true, _hp: 20 };
    creatures.push(near, edge, outside, fireSlime, pet);
    const oldNow = Date.now; let now = T0; Date.now = () => now;
    try {
      const frame = () => { now += 100; tick.call(scene); };
      tick.call(scene);                 // first frame starts the clock and lights the steady aura
      assert.eq(hits.length, 0);
      assert.truthy(scene._cometAura && scene._cometAura.lit);
      assert.eq(scene._cometAura.radiusCells, radiusCells);
      assert.eq(scene._cometAura.dps, dps);
      frame();
      assert.eq(hits.map(h => h.c.id).sort().join(','), 'edge,near', 'every burnable enemy inside fixed radius');
      const expected = Combat.mitigate(dps, 0) * 0.1;
      for (const h of hits) {
        assert.eq(h.source, 'player'); assert.truthy(h.options.bypassArmor);
        assert.inRange(h.amount, expected - 1e-6, expected + 1e-6, 'steady mitigated DPS × dt');
      }
      assert.truthy(Combat.burning(near, now), 'set alight');
      assert.eq(near._burnState.remainingMs, Conditions.DEFINITIONS.burning.durationMs, 'the Comet\'s whole dose');
      for (let i = 0; i < 25; i++) frame();
      const burnDef = Conditions.DEFINITIONS.burning;
      assert.eq(near._burnState.remainingMs, burnDef.durationMs * 3, 'three doses banked, one a burn interval');
      assert.falsy(Combat.burning(fireSlime, now), 'fire cannot touch a fire slime');
      assert.falsy(Combat.burning(pet, now), 'never a pet');
      assert.falsy(Combat.burning(outside, now), 'outside fixed radius untouched');
      // Dropping the ring puts the fire out at once.
      scene.save.inv = [];
      frame();
      assert.eq(scene._cometAura, null);
    } finally { Date.now = oldNow; }
  });

  test('comet ring: worn by choice — Equip / Unequip through Gear.wearJewelry, found rings worn at once, the choice kept', () => {
    const save = bag('comet_ring', 'ember_ring');
    assert.truthy(UNIQUE_JEWELRY.comet_ring.equippable);
    assert.truthy(jewelryWorn(save, 'comet_ring'), 'a ring just found is worn');
    assert.eq(jewelryCometAura(save), S);
    assert.truthy(Gear.wearJewelry(save, 'comet_ring', false), 'taken off');
    assert.eq(save.wornJewelry.comet_ring, false);
    assert.falsy(jewelryWorn(save, 'comet_ring'));
    assert.eq(jewelryCometAura(save), null, 'off, no fire');
    const reloaded = SaveState.defaults(JSON.parse(JSON.stringify(save)));
    assert.falsy(jewelryWorn(reloaded, 'comet_ring'), 'a reload keeps it off');
    assert.truthy(Gear.wearJewelry(reloaded, 'comet_ring', true), 'put back on');
    assert.falsy('comet_ring' in reloaded.wornJewelry, 'worn is the absent default');
    assert.eq(jewelryCometAura(reloaded), S);
    assert.falsy(Gear.wearJewelry(save, 'ember_ring', false), 'the other jewelry has no Unequip');
    assert.eq(jewelryFireDamageMul(save), UNIQUE_JEWELRY.ember_ring.fireDamageMul, 'and works while carried');
    assert.truthy(jewelryWorn(save, 'ember_ring'));
    assert.falsy(Gear.wearJewelry({ inv: [] }, 'comet_ring', false), 'nothing to take off');
    assert.falsy(jewelryWorn({ inv: [], wornJewelry: {} }, 'comet_ring'));
    const btn = SCENE_SRC.slice(SCENE_SRC.indexOf('syncEquipButton() {'), SCENE_SRC.indexOf('_makeEatButton() {'));
    assert.truthy(/UNIQUE_JEWELRY\[jewel\]\?\.equippable/.test(btn), 'a highlighted equippable piece shows the button');
    assert.truthy(/Gear\.wearJewelry\(this\.save, ring, !jewelryWorn\(this\.save, ring\)\)/.test(btn), 'the press toggles it through the one writer');
    assert.truthy(/jewelryWorn\(this\.save, item\.id\)\) slot\.appendChild\(this\._equippedBadge\('Equipped'\)\)/.test(SCENE_SRC), 'worn jewelry wears the E badge');
  });

  test('comet ring: cometSnuffed buff row is removed; the fire keeps its light row and baked disc', () => {
    assert.eq(Buffs.KINDS.cometSnuffed, undefined, 'no wind-snuff buff row');
    const light = Lighting.KINDS.comet_aura;
    assert.truthy(light && light.flicker > 0, 'a fire breathes');
    assert.eq(Lighting.radiusCells('comet_aura'), (S.radiusCells ?? S.maxRadiusCells) + 0.75, 'as wide as the aura burns, plus its pad');
    assert.truthy(new RegExp(`\\[UNIQUE_JEWELRY\\.comet_ring\\.cometAura\\.texture, 0x[0-9a-f]{6}\\]`).test(SCENE_SRC), 'the disc is baked off the spec\'s texture');
    assert.truthy(/jewelryCometAura\(scene\.save\)[\s\S]{0,400}radiusCells: cometR/.test(RENDER_SRC), 'the drawn disc uses the steady worn aura radius');
  });
})();
