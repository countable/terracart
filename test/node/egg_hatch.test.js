// Carried eggs incubate off the shared Trail distance counter (PetStories),
// with EggHatch kept as a lightweight bridge for legacy callers.
const eggSave = (count = 1, trailMetres = 0) => ({
  inv: count ? [{ id: 'egg', count }] : [],
  eggHatchM: 0,
  trail: { metres: trailMetres, prizes: 0 },
});

test('egg: Trail walking accumulates incubation distance and survives reload', () => {
  const save = eggSave(1, 100);
  assert.eq(PetStories.eggRemaining(save), PetStories.EGG_METERS, 'earlier trail distance before pickup does not count');
  assert.falsy(PetStories.eggReady(save));
  save.trail.metres += 125;
  assert.eq(PetStories.eggProgress(save), 125);
  assert.eq(PetStories.eggRemaining(save), PetStories.EGG_METERS - 125);
  const restored = JSON.parse(JSON.stringify(save));
  assert.eq(PetStories.eggProgress(restored), 125, 'progress survives save/reload');
  restored.trail.metres += 375;
  assert.truthy(PetStories.eggReady(restored));
  assert.eq(EggHatch.remaining(restored), 0, 'EggHatch bridge reads the same Trail counter');
});

test('egg: Trail prize rollovers (Trail.bank) keep incubation climbing monotonically', () => {
  const save = eggSave(1, 0);
  assert.eq(PetStories.eggRemaining(save), 500);
  const banked = Trail.bank(save.trail.metres, save.trail.prizes, 250);
  save.trail.metres = banked.metres;
  save.trail.prizes = banked.prizes;
  assert.eq(PetStories.eggProgress(save), 250, 'crossed first 200m trail prize seamlessly');
  const banked2 = Trail.bank(save.trail.metres, save.trail.prizes, 250);
  save.trail.metres = banked2.metres;
  save.trail.prizes = banked2.prizes;
  assert.truthy(PetStories.eggReady(save));
});

test('egg: remaining distance rounds up and only one stacked egg incubates', () => {
  const save = eggSave(3, 50);
  PetStories.eggProgress(save); // establish baseline at 50m
  save.trail.metres = 50 + PetStories.EGG_METERS - 0.1;
  assert.eq(PetStories.eggRemaining(save), 1);
  assert.falsy(PetStories.eggReady(save));
  save.trail.metres = 50 + PetStories.EGG_METERS;
  assert.truthy(PetStories.eggReady(save));
  assert.truthy(PetStories.hatchEgg(save, () => 0).ok);
  assert.eq(Inventory.count(save, 'egg'), 2);
  assert.eq(save.wildAnimals.length, 1);
  assert.falsy(save.wildAnimals[0].pet);
  assert.eq(PetStories.eggProgress(save), 0);
  assert.falsy(PetStories.eggReady(save), 'hatching resets baseline for next stacked egg');
  assert.eq(PetStories.eggRemaining(save), PetStories.EGG_METERS);
});

test('egg: each baby kind can hatch, consuming exactly one egg', () => {
  const pets = babyItems();
  pets.forEach((petId, i) => {
    const save = eggSave(1, 0);
    PetStories.eggProgress(save);
    save.trail.metres = PetStories.EGG_METERS;
    const result = PetStories.hatchEgg(save, () => (i + 0.5) / pets.length);
    assert.truthy(result.ok);
    assert.eq(result.petId, petId);
    assert.eq(Inventory.count(save, petId), 0);
    assert.eq(result.creature.kind, ITEM_BY_ID[petId].base);
    assert.truthy(result.creature.raised);
    assert.falsy(result.creature.pet); assert.eq(Pets.list(save).length, 0);
    assert.truthy(Pets.canCatch(save, result.creature), 'a wild baby is caught with its favourite');
    assert.eq(Inventory.count(save, 'egg'), 0);
    assert.eq(save.eggHatchM, 0);
  });
});

test('egg: unavailable hatches leave inventory and progress intact', () => {
  assert.eq(PetStories.hatchEgg(eggSave()).reason, 'not_ready');
  assert.eq(PetStories.hatchEgg({ inv: [], eggHatchM: PetStories.EGG_METERS }).reason, 'no_egg');
});

test('egg: losing the last egg clears incubation before another egg arrives', () => {
  const save = eggSave(1, 0);
  PetStories.eggProgress(save);
  save.trail.metres = 300;
  assert.eq(PetStories.eggProgress(save), 300);
  Inventory.remove(save, 'egg');
  assert.eq(PetStories.eggProgress(save), 0);
  Inventory.add(save, 'egg');
  assert.eq(PetStories.eggRemaining(save), PetStories.EGG_METERS);
});

test('shiny egg: separate stack incubates independently and hatches a non-shiny green dragon baby', () => {
  const save = eggSave(2, 0);
  PetStories.eggProgress(save, 'egg');
  save.trail.metres = 123;
  Inventory.add(save, 'shiny_egg', 2);
  assert.eq(PetStories.eggProgress(save, 'egg'), 123);
  assert.eq(PetStories.eggProgress(save, 'shiny_egg'), 0);
  save.trail.metres = 123 + PetStories.EGG_METERS;
  assert.truthy(PetStories.eggReady(save, 'shiny_egg'));
  const result = PetStories.hatchEgg(save, () => 0, { x: 1, y: 2, tx: 0, ty: 0 }, 'shiny_egg');
  assert.truthy(result.ok);
  assert.eq(result.petId, 'baby_green_dragon');
  assert.eq(result.creature.kind, 'green_dragon');
  assert.eq(result.creature.shiny, false);
  assert.truthy(SpriteLayout.isBabyPet(result.creature));
  assert.truthy(Pets.canCatch(save, result.creature));
  assert.truthy(Pets.likes(result.creature, 'meat'));
  assert.eq(Inventory.count(save, 'egg'), 2);
  assert.eq(Inventory.count(save, 'shiny_egg'), 1);
  assert.truthy(PetStories.eggReady(save, 'egg'), 'ordinary egg keeps its own progress');
  assert.eq(PetStories.eggProgress(save, 'shiny_egg'), 0);
});
