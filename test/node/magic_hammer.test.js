// SHINY SITES & THE HAMMER TOOL: consumable magic_hammer was retired in favour
// of the permanent `hammer` tool type (relics.hammer, Gear.hasHammer) and
// upgrade tree progression. Legacy magic_hammer stacks migrate into the
// permanent hammer tool, while shiny buildings keep their gleam bonuses.
(function () {
const h = (id) => ({ kind: 'house', tier: 9, id });

test('hammer tool: consumable magic_hammer retired and migrated to permanent hammer tool', () => {
  assert.eq(ITEM_BY_ID.magic_hammer, undefined, 'consumable magic_hammer removed from ITEMS');
  assert.eq(MINERAL_ICON_SHEET.magic_hammer, undefined, 'removed from MINERAL_ICON_SHEET');
  assert.falsy(Shops.THEME_POOL.potion().includes('magic_hammer'), 'removed from Magic Shop stock');
  assert.truthy(/icon_hammer:\s*\{\s*url:\s*'assets\/Icons\/Items\/Hammer\.png'/.test(SCENE_SRC), 'Hammer icon sheet registered');
  assert.truthy(RELIC_DEFS.hammer, 'hammer registered as a tool slot');

  const save = { inv: [{ id: 'magic_hammer', count: 2 }], relics: {} };
  SaveState.normalize(save);
  assert.eq(Inventory.count(save, 'magic_hammer'), 0, 'legacy stack cleared from bag');
  assert.eq(save.relics.hammer.tier, 2, 'two retired hammers migrate into T2 Hammer tool');
  assert.truthy(Gear.hasHammer(save), 'Gear.hasHammer reports owned');
  assert.truthy(KeyItems.isFound(save, 'hammer'), 'KeyItems tracks Hammer discovery');
});

test('shiny sites: shiny houses read priceMul while plain houses take no shiny discount', () => {
  const save = SaveState.defaults({ restoredHouses: {} });
  Houses.restoreAs(save, h('b'), 'plain');
  assert.falsy(Houses.isShinyHouse(save, h('b')));
  assert.eq(Houses.priceMul(save, h('b')), 1);
  (save.shinyHouses ||= {}).a = 1;
  Houses.restoreAs(save, h('a'), 'blacksmith:1');
  assert.truthy(Houses.isShinyHouse(save, h('a')));
  assert.eq(Houses.priceMul(save, h('a')), Houses.HAMMER_PRICE_MUL);
  assert.eq(Houses.HAMMER_PRICE_MUL, 0.8);
  save.shopCharm = { a: Date.now() + 60000 };
  assert.inRange(Houses.priceMul(save, h('a')), 0.4 - 1e-9, 0.4 + 1e-9, 'the charm stacks for its hour');
  assert.truthy(/finalPrice\(house, n\)[\s\S]*Math\.ceil\(n \* this\.priceMul\(house\)\)/.test(SCENE_SRC), 'one price helper reads priceMul');
  assert.truthy(/this\.finalPrice\(house, offer\.price\)/.test(SCENE_SRC), 'relic offers use it');
  assert.truthy(/this\.finalPrice\(opts\.house,[\s\S]*ShopsMath\.buyPrice\(this\.save, baseValue, priceRng\)/.test(SCENE_SRC), 'cash buys use it');
  assert.truthy(/const target = baseValue \* \(1\.0 \+ rng\(\)\) \* this\.priceMul\(house\);/.test(SCENE_SRC), 'the trader\'s ask');
  assert.truthy(/&& this\.shopCharmMul\(house\) === 1\)/.test(SCENE_SRC), 'the flower gift still asks the charm alone');
});

test('shiny sites: a shiny turret shoots double, in arrows of light', () => {
  const CELL = 5;
  const foe = { id: 'g', kind: 'goblin', x: 0, y: -2 * CELL, hp: 999 };
  const plain = Combat.turretShot(0, 0, [foe], CELL);
  const shiny = Combat.turretShot(0, 0, [foe], CELL, true);
  assert.eq(plain.damage, Combat.turretShotDamage(), 'an ordinary turret: the Wood bow');
  assert.falsy(plain.shiny); assert.eq(plain.color, undefined);
  assert.eq(shiny.damage, Combat.shinyTurretDamage());
  assert.eq(shiny.damage, Combat.turretShotDamage() * Combat.powerMul({ shiny: true }), 'through the shiny powerMul');
  assert.eq(shiny.damage, plain.damage * 2, 'double');
  assert.truthy(shiny.shiny, 'stamped for the draw');
  assert.eq(shiny.color, Combat.SHINY_ARROW_COLOR, 'in the shine\'s gold');
  assert.eq(Combat.SHINY_ARROW_COLOR, Lighting.KINDS.shiny.colour, 'the same gold the shiny row lights with');
  assert.eq(shiny.source, 'turret', 'still the turret\'s, not the player\'s');
  assert.eq(shiny.slot, 'bow'); assert.falsy(shiny.dotPx, 'an arrow, not a bolt');
  const clocks = {};
  const t = { id: 't', x: 0, y: 0, castle: 'c', shiny: true };
  const first = Combat.turretTick([t], clocks, 0, [foe], CELL);
  const fired = Combat.turretTick([t], clocks, clocks.t + 1, [foe], CELL);
  assert.eq(first.length + fired.length, 1);
  assert.truthy((first[0] || fired[0]).shiny, 'the scan row\'s shine reaches the arrow');
  assert.truthy(/list\.push\(\{ id: o\.id, x: o\.x, y: o\.y, castle: o\.id, shiny: Houses\.isShinyHouse\(this\.save, o\), tier: Houses\.buildingTier\(this\.save, o\) \}\);/.test(SCENE_SRC), 'the scan reads the ledger');
  const sc = { cellM: CELL, _shots: [shiny, plain], _lights: [] };
  assert.eq(Lighting.collectBolts(sc, 0, 0, 100), 1, 'the shiny arrow lights, the plain one does not');
  const L = sc._lights[0];
  assert.eq(L.kind, 'bolt');
  assert.eq(L.r, Lighting.radiusCells('shiny'));
  assert.eq(L.a, Lighting.KINDS.shiny.peak);
  assert.eq(L.colour, Combat.SHINY_ARROW_COLOR);
  assert.truthy(/if \(s\.shiny\) \{\s*const key = this\._boltGlowKey\(s\.color != null \? s\.color : spec\.color\);/.test(SCENE_SRC), 'the draw halos it');
});

test('shiny sites: gleaming houses render glint and sprite shine', () => {
  const house = h('hammer-glow');
  const save = { restoredHouses: { [house.id]: 'shop' }, shinyHouses: { [house.id]: true } };
  assert.truthy(Render.buildingShines(save, house), 'the shiny building retains its sprite glint');
  const sparks = Render.buildingShineItems({ save }, [{ o: house, dx: 3, dy: 4 }]);
  assert.eq(sparks.length, 1, 'the shiny building retains its shiny light');
  assert.eq(sparks[0].id, house.id);
  assert.eq(sparks[0].dx, 3);
  assert.eq(sparks[0].dy, 4);
  assert.truthy(sparks[0].building, 'marked as a building, so it draws no sparkle star');
  delete save.shinyHouses[house.id];
  assert.falsy(Render.buildingShines(save, house), 'an ordinary restored building has no glint');
  assert.eq(Render.buildingShineItems({ save }, [{ o: house, dx: 3, dy: 4 }]).length, 0);
});
})();
