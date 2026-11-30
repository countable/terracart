// The horse (an individually owned mount) and the sea turtle (the rabbit of
// the beach). Riding reads one row, items.js HORSE_RIDE.
test('horse: riding requires an owned horse that is not resting', () => {
  const horse = kind => ({ id: 'pet_horse', pet: true, kind, hp: 4, carried: true });
  assert.falsy(isRiding({ riding: true, inv: [{ id: 'horse', count: 1 }] }), 'retired stacks cannot ride');
  for (const kind of ['horse', 'shiny_horse']) {
    const save = { released: [horse(kind)] };
    assert.falsy(isRiding(save));
    save.riding = true;
    assert.truthy(isRiding(save));
    save.released[0].recoverUntil = Date.now() + 60000;
    assert.falsy(isRiding(save), 'resting mounts cannot ride');
  }
});

test('horse: the rider wears the knight skin the bike rack lends', () => {
  const save = { playerClass: 'farmer', riding: true, released: [{ id: 'pet_horse', kind: 'horse', pet: true, hp: 4 }] };
  assert.eq(SpriteLayout.playerArt(save), SpriteLayout.PLAYER_ART.mounted);
  save.released = [];
  assert.eq(SpriteLayout.playerArt(save), SpriteLayout.PLAYER_ART.farmer, 'released: back on foot');
});

test('horse: the stick walk goes speedMul as fast and costs energyMul as much', () => {
  const { speedMul, energyMul } = HORSE_RIDE;
  assert.eq(speedMul, 2); assert.eq(energyMul, 2);
  for (const tier of [0, 3, 7]) {
    assert.inRange(steerSpeedMul({ boots: { tier, boost: speedMul } }) / steerSpeedMul({ boots: { tier } }),
      speedMul - 1e-9, speedMul + 1e-9, `boots T${tier}: speed`);
    assert.inRange(steerEnergyCost({ boots: { tier, costTier: tier, costMul: energyMul } }) / steerEnergyCost({ boots: { tier, costTier: tier } }),
      energyMul - 1e-9, energyMul + 1e-9, `boots T${tier}: cost`);
  }
  assert.truthy(/const costMul = riding \? HORSE_RIDE\.energyMul : 1;/.test(SCENE_SRC), '_walkRelics charges the ride');
  assert.truthy(/return \{ boots: \{ tier: speedTier, costTier, boost, costMul \} \};/.test(SCENE_SRC),
    'on the boots (the amulet slot retired), to steerEnergyCost');
  assert.falsy(CONSUMABLE_SPEC.horse, 'individual mounts have no inventory action');
  assert.falsy(CONSUMABLE_SPEC.shiny_horse, 'shiny mounts use the same pet panel');
});

test('horse: a T4 mount with a premium sale value and no milk', () => {
  assert.eq(ITEM_BY_ID.horse.kind, 'animal');
  assert.eq(ITEM_BY_ID.horse.baseTier, 4);
  assert.eq(itemValue('horse'), 200);
  assert.eq(BIOME_FAUNA.horse.base + BIOME_FAUNA.horse.range, 5, 'five a tile');
  assert.eq(FAUNA_ORDER[FAUNA_ORDER.length - 1], 'horse', 'appended last: no older seat moves');
  assert.eq(SpriteLayout.creatureProduce('horse'), null, 'no produce');
  assert.eq(Pets.catchMs({ relics: {} }, { kind: 'horse' }), Pets.catchMs({ relics: {} }, { kind: 'cow' }),
    'the cow\'s netting: the same HP, so the same catch');
  assert.eq(ANIMAL_FOOD.horse.join(), ANIMAL_FOOD.cow.join(), 'the cow\'s favourite');
});

test('turtle: the rabbit\'s habits, seated on the shore', () => {
  // One gait row — the turtle's is the rabbit's copied, differing only in
  // what a hunt drops (the rabbit's pelt is the rabbit's alone) and so in
  // being game: with nothing to drop, a bare-handed tap names its favourite.
  const { drop: turtleDrop, game: turtleGame, ...turtleGait } = SpriteLayout.CREATURE_BEHAVIOUR.sea_turtle;
  const { drop: rabbitDrop, ...rabbitGait } = SpriteLayout.CREATURE_BEHAVIOUR.rabbit;
  assert.eq(JSON.stringify(turtleGait), JSON.stringify(rabbitGait), 'one gait row');
  assert.eq(rabbitDrop, 'rabbit_pelt'); assert.eq(turtleDrop, null, 'no pelt from a turtle');
  assert.eq(turtleGame, false, 'not game: nothing to hunt it for');
  assert.eq(ITEM_BY_ID.sea_turtle.kind, 'animal');
  assert.eq(ITEM_BY_ID.sea_turtle.baseTier, 3);
  assert.truthy(SHORE_FAUNA.sea_turtle, 'a shore species');
  assert.eq(SHORE_FAUNA_ORDER[SHORE_FAUNA_ORDER.length - 1], 'sea_turtle', 'appended last: no older seat moves');
  assert.falsy(Object.values(BIOME_FAUNA).some((r, i) => Object.keys(BIOME_FAUNA)[i] === 'sea_turtle'), 'never inland');
});
