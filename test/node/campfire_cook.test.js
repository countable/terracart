// Campfire work (interact.js 'fire-held', items.js CAMPFIRE_MAKES): a held
// item tapped onto a lit campfire is MADE into something (meat → grilled
// meat, wood → torch) or, for anything else, offered to the fire behind a
// "Burn <name>?" confirm. Empty-handed, the tap still puts the fire out.

const fireHeld = TAP_HANDLERS.find(h => h.name === 'fire-held');

function fireScene(over = {}) {
  const calls = { burn: [], loot: [] };
  const scene = makeScene(Object.assign({
    cellM: 2, depth: 0,
    buildInventoryDOM: () => {},
    presentBurnConfirm: (id) => calls.burn.push(id),
    flashLoot: (text, _c, _d, id) => calls.loot.push([text, id]),
  }, over));
  // The shared stub's addToInv returns nothing; the handler reads the
  // accepted count, as the real one returns it.
  const add = scene.addToInv;
  if (!over.addToInv) scene.addToInv = (id, n = 1) => { add(id, n); return n; };
  return { scene, calls };
}
function fireCtx(scene, inv, fires = [{ x: 0, y: 0 }]) {
  const save = { inv, selSlot: inv.length ? 0 : -1, fires, planted: [] };
  return Object.assign(makeCtx(scene, save), { cwmx: 0, cwmy: 0 });
}

test('campfire: the table both sides read — meat grills; wood just burns (no torch since Oct 2026)', () => {
  assert.eq(CAMPFIRE_MAKES.meat, 'grilled_meat');
  assert.falsy(CAMPFIRE_MAKES.wood, 'a branch over the fire is a burn question, not a torch');
  for (const out of Object.values(CAMPFIRE_MAKES)) assert.truthy(ITEM_BY_ID[out], `${out} is a real item`);
});

test('campfire: grilled meat is 1.5× the raw energy and price', () => {
  assert.eq(GRILL_ENERGY_MUL, 1.5);
  assert.eq(FOOD_ENERGY.grilled_meat, Math.round(FOOD_ENERGY.meat * 1.5));
  assert.eq(PRICES.grilled_meat, Math.round(PRICES.meat * 1.5));
  assert.eq(ITEM_BY_ID.grilled_meat.kind, 'produce');
  assert.truthy(ITEM_BY_ID.grilled_meat.cooked, 'flagged cooked');
  assert.eq(MINERAL_ICON_SHEET.grilled_meat.sheet, 'icon_meat', 'drawn from Beef.png');
  assert.eq(MINERAL_ICON_SHEET.grilled_meat.frame, 2, 'the cooked steak, not the raw cut');
});

test('campfire: every COOKED_FOODS raw cooks through the same lane as meat', () => {
  for (const [raw, c] of Object.entries(COOKED_FOODS)) {
    assert.eq(CAMPFIRE_MAKES[raw], c.id, `${raw} cooks into ${c.id}`);
    const it = ITEM_BY_ID[c.id];
    assert.truthy(it && it.kind === 'produce' && it.cooked, `${c.id} is cooked produce`);
    assert.eq(it.baseTier, ITEM_BY_ID[raw].baseTier, `${c.id} keeps the raw food rarity`);
    assert.eq(it.dropWeight ?? 1, ITEM_BY_ID[raw].dropWeight ?? 1, `${c.id} keeps the raw food drop weight`);
    assert.eq(FOOD_ENERGY[c.id], Math.round(FOOD_ENERGY[raw] * GRILL_ENERGY_MUL), `${c.id} energy`);
    assert.eq(PRICES[c.id], Math.round(PRICES[raw] * GRILL_ENERGY_MUL), `${c.id} price`);
  }
  const rare = ITEMS.filter((i) => i.cooked).map((i) => i.id);
  assert.eq(rare.length, Object.keys(COOKED_FOODS).length + 1, 'every dish is flagged cooked, meat included');
});

test('campfire: the cooked icons are one baked sheet, a frame per dish, all art', () => {
  const ids = Object.values(COOKED_FOODS).map((c) => c.id);
  ids.forEach((id, i) => {
    assert.eq(MINERAL_ICON_SHEET[id].sheet, 'icon_cooked');
    assert.eq(MINERAL_ICON_SHEET[id].frame, i, `${id} sits at frame ${i}`);
  });
  const dims = pngDims('assets/Icons/Food Icons/Cooked.png');
  assert.truthy(dims, 'Cooked.png exists');
  assert.eq(dims.w, 16 * ids.length, 'one 16px frame per dish');
  assert.eq(dims.h, 16);
  assert.truthy(/icon_cooked:\s*\{ url: 'assets\/Icons\/Food Icons\/Cooked\.png',\s*cols: Object\.keys\(COOKED_FOODS\)\.length/.test(SCENE_SRC),
    'ICON_SHEETS loads the sheet');
});

test('campfire: a held potato becomes a baked potato', () => {
  const { scene, calls } = fireScene();
  const ctx = fireCtx(scene, [{ id: 'potato', count: 2 }]);
  assert.eq(fireHeld.try(ctx), true);
  assert.eq(scene.invCount('baked_potato'), 1);
  assert.eq(calls.burn.length, 0, 'no burn question');
});

test('campfire: meat on the fire becomes grilled meat, one per tap', () => {
  const { scene, calls } = fireScene();
  const ctx = fireCtx(scene, [{ id: 'meat', count: 3 }]);
  assert.eq(fireHeld.try(ctx), true, 'the tap is the fire\'s');
  assert.eq(ctx.save.inv[0].count, 2, 'one meat spent');
  assert.eq(scene.invCount('grilled_meat'), 1, 'one grilled meat made');
  assert.eq(calls.burn.length, 0, 'no burn question for a recipe');
  assert.eq(calls.loot[0][1], 'grilled_meat', 'the flash shows the product');
  assert.truthy(ctx.dirty, 'saved');
});

test('campfire: the last of a stack frees its slot for the product', () => {
  const { scene } = fireScene();
  const ctx = fireCtx(scene, [{ id: 'meat', count: 1 }]);
  assert.eq(fireHeld.try(ctx), true);
  assert.eq(ctx.save.inv.length, 0, 'the last meat is gone');
  assert.eq(scene.invCount('grilled_meat'), 1, 'a grilled meat made');
});

test('campfire: wood over the fire is a burn question, not a torch (Oct 2026)', () => {
  const { scene, calls } = fireScene();
  const ctx = fireCtx(scene, [{ id: 'wood', count: 1 }]);
  assert.eq(fireHeld.try(ctx), true);
  assert.eq(calls.burn.length, 1, 'asks before burning the branch');
  assert.eq(ctx.save.inv[0].count, 1, 'nothing spent until the player says so');
  assert.eq(scene.invCount('torch'), 0, 'no torch');
});

test('campfire: a full bag keeps the input when the product has no room', () => {
  const { scene } = fireScene({ addToInv: () => 0 });
  const ctx = fireCtx(scene, [{ id: 'meat', count: 3 }]);
  assert.eq(fireHeld.try(ctx), true);
  assert.eq(ctx.save.inv[0].count, 3, 'nothing spent when nothing fits');
});

test('campfire: anything else asks to BURN it and spends nothing yet', () => {
  const { scene, calls } = fireScene();
  const ctx = fireCtx(scene, [{ id: 'berry', count: 2 }]);
  assert.eq(fireHeld.try(ctx), true);
  assert.eq(calls.burn[0], 'berry', 'the burn confirm is asked about the held item');
  assert.eq(ctx.save.inv[0].count, 2, 'the confirm spends, not the tap');
});

test('campfire: empty-handed or off the fire, the handler stands aside', () => {
  const { scene } = fireScene();
  assert.eq(fireHeld.try(fireCtx(scene, [])), false, 'empty hand falls through to extinguish-fire');
  assert.eq(fireHeld.try(fireCtx(scene, [{ id: 'meat', count: 1 }], [])), false, 'no fire here');
  assert.eq(fireHeld.try(fireCtx(scene, [{ id: 'meat', count: 1 }], [{ x: 0, y: 0, depth: 1 }])), false,
    'a fire on another level is not this one');
});

test('campfire: fire-held runs before extinguish-fire', () => {
  const names = TAP_HANDLERS.map(h => h.name);
  assert.truthy(names.indexOf('fire-held') < names.indexOf('extinguish-fire'), 'holding something never just puts it out');
});

test('campfire: two potions TRANSMUTE through fixed recipes; the rest EXPLODE', () => {
  for (const [from, to] of Object.entries(POTION_FIRE_TRANSMUTE)) {
    assert.truthy(isPotion(from) && isPotion(to), `${from} → ${to} are both potions`);
    assert.eq(fireBurnOutcome(from).transmute, to);
  }
  assert.eq(POTION_FIRE_TRANSMUTE.revival_potion, 'healing_potion');
  assert.eq(POTION_FIRE_TRANSMUTE.speed_potion, 'reach_potion');
  assert.eq(Object.keys(POTION_FIRE_TRANSMUTE).length, 2, 'a couple, not all');
  const potions = ITEMS.filter(i => isPotion(i.id)).map(i => i.id);
  assert.gt(potions.length, 4, 'the potion predicate finds the potions');
  for (const id of potions) {
    if (POTION_FIRE_TRANSMUTE[id]) continue;
    assert.eq(fireBurnOutcome(id).blastDmg, POTION_BLAST_DMG_PER_TIER * ITEM_BY_ID[id].baseTier,
      `${id} explodes for its tier's blast`);
  }
  assert.eq(JSON.stringify(fireBurnOutcome('potato')), '{}', 'not a potion: plain ash');
  assert.truthy(isPotion('taming_potion'), 'the legacy honey id is Potion of Taming');
});

test('campfire: a potion blast is a blow on the body — armour soaks it', () => {
  // Mirrors scene_consumables.js _potionBlast → applyPlayerEnvDamage: through Combat.playerDamage, never raw.
  const src = SCENE_SRC.match(/_potionBlast\(rawDmg, fire\) \{[\s\S]*?\n  \}/)[0];
  const helper = SCENE_SRC.match(/function applyPlayerEnvDamage[\s\S]*?\n\}/)[0];
  assert.truthy(/Combat\.playerDamage\(rawDmg, this\.save\.armor, 1, this\.save\.mode, Combat\.armorBonus\(this\.save\)\)/.test(src), 'worn armour and Stoneskin soak the blast');
  assert.truthy(/applyPlayerEnvDamage\(this,/.test(src) && /Combat\.playerDowned\(before\)/.test(helper), 'nothing off an empty bar');
  assert.truthy(/_flashPlayerHit\(/.test(helper) && /_popEnergy\(-lost\)/.test(helper), 'flinch + −N⚡ pop');
  const worn = { chestplate: { tier: 7 }, helmet: { tier: 7 } };
  const raw = fireBurnOutcome('resurrection_potion').blastDmg;
  assert.truthy(Combat.playerDamage(raw, worn) < raw, 'heavy armour takes the edge off');
});

test('flint: the coal item is called Flint everywhere the player reads it', () => {
  assert.eq(ITEM_BY_ID.flint_shard.name, 'Flint', 'id kept (saves carry it), name changed');
  assert.falsy(/\bcoal\b/i.test(ITEM_EFFECTS.flint_shard), 'no "flint_shard" in its ✦ line');
  const quoted = SCENE_SRC.match(/(['`])[^'`\n]*\bcoal\b[^'`\n]*\1/gi) || [];
  const shown = quoted.filter(q => !/^['`](coal|coal_icon)['`]$/.test(q) && !/assets\//.test(q));
  assert.eq(shown.length, 0, 'no player-facing "flint_shard" string in app.js: ' + shown.join(' | '));
});

test('every src/*.js module PARSES (a stray brace once shipped app.js dead)', () => {
  // Compiled in run.js (vm.Script, never executed) — see SRC_PARSE_ERRORS.
  assert.eq(JSON.stringify(SRC_PARSE_ERRORS), '{}', 'modules that fail to parse');
});

test('campfire: the first fire lit tells its story, through the story ledger', () => {
  const src = INTERACT_SRC;
  const place = src.slice(src.indexOf("{ name: 'light-fire'"), src.indexOf("{ name: 'place-magic-trap'"));
  assert.truthy(/scene\._storySplashOnce\?\.\('fire', \{\s*art: 'fire_first'/.test(place),
    'light-fire opens the fire story once per save');
  assert.truthy(/body:\s*['`][^'`]+/.test(place), 'the fire story has narrative copy');
  assert.truthy(webpDims('assets/art/fire_first.webp'), 'the banner exists');
});

// A campfire needs clear ground, not soil (interact.js isFireGroundCell): a
// parking lot / plaza / cave floor takes one; water, a pier, lava, a
// building, cave rock, a road cell and any object standing on the cell do not.
(function () {
  const lightFire = TAP_HANDLERS.find(h => h.name === 'light-fire');
  function fixture(type, over = {}) {
    const scene = Object.assign(makeScene(), {
      depth: 0, cellM: 5, tilledSet: new Set(), placedRockSet: new Set(),
      buildInventoryDOM() {},
    });
    const save = { inv: [{ id: 'flint_shard', count: 2 }], selSlot: 0, fires: [], scarecrows: [],
      magicTraps: [], planted: [], picked: [] };
    scene.save = save;
    const ctx = Object.assign(makeCtx(scene, save), { cwmx: 1002.5, cwmy: 1002.5, cellKey: 'k',
      cell: Object.assign({ type, underRoad: false }, over) });
    return { scene, save, ctx };
  }
  const T = WorldGen.T;
  test('campfire: lights on paved and bare ground alike — parking lot, plaza, grass, cave floor', () => {
    for (const [type, over] of [[T.COMMERCIAL], [T.INDUSTRIAL], [T.PATH], [T.ROCK], [T.GRASS], [T.CAVE_FLOOR]]) {
      const { save, ctx } = fixture(type, over);
      assert.eq(lightFire.try(ctx), true, `type ${type} takes a fire`);
      assert.eq(save.fires.length, 1);
      assert.eq(save.inv[0].count, 1, 'one flint spent');
    }
  });
  test('campfire: refuses water, pier, lava, buildings, cave rock, road cells and an occupied cell', () => {
    const cases = [
      fixture(T.WATER), fixture(T.PIER), fixture(T.CAVE_LAVA), fixture(T.BUILDING_MED), fixture(T.CAVE_WALL),
      fixture(T.ROAD), fixture(T.ROAD_MD), fixture(T.ROAD_LG), fixture(T.COMMERCIAL, { underRoad: true }),
    ];
    const occupied = fixture(T.COMMERCIAL);
    occupied.save.scarecrows.push({ x: 1002.5, y: 1002.5 });
    cases.push(occupied);
    for (const { save, ctx } of cases) {
      assert.falsy(lightFire.try(ctx));
      assert.eq(save.fires.length, 0);
      assert.eq(save.inv[0].count, 2, 'flint kept');
    }
    const key = WorldGen.tileKey(999, 999);
    WorldGen.tileCache.set(key, { objects: [{ kind: 'tree', id: 't', x: 1002.5, y: 1002.5 }], wildplants: [] });
    try {
      const { save, ctx } = fixture(T.GRASS);
      assert.falsy(lightFire.try(ctx), 'a tree stands here');
      assert.eq(save.fires.length, 0);
    } finally { WorldGen.tileCache.delete(key); }
  });
  // Home's cold firepit: a bare tap names the item it needs; holding it, the
  // tap falls past the firepit to this same light-fire, and the fire burns on
  // the ring (drawn a quarter cell off its cell's centre), spending one.
  test('campfire: the item that lights any ground lights Home\'s firepit, on the ring', () => {
    const firepit = TAP_HANDLERS.find(h => h.name === 'firepit');
    const geo = { startWorldM: { x: 0, y: 0 }, originPx: { x: 0, y: 0 },
      cellsPerTile: 256, mPerPx: 5 / (WorldGen.TILE_PX / 256) };
    const pit = { x: 1003.75, y: 1001.25 };   // inside the tapped cell, off its centre
    const flashes = [];
    const bare = fixture(T.GRASS);
    Object.assign(bare.scene, geo, { flash: (m) => flashes.push(m) });
    bare.save.homeFirepit = pit;
    bare.save.selSlot = -1;
    assert.truthy(firepit.try(bare.ctx), 'empty-handed, the firepit answers');
    assert.truthy(flashes[0].includes(itemName('flint_shard')), `names what lights it: ${flashes[0]}`);
    assert.truthy(flashes[0].length <= MAP_MSG_MAX, 'fits a map line');
    const { scene, save, ctx } = fixture(T.GRASS);
    Object.assign(scene, geo);
    save.homeFirepit = pit;
    assert.falsy(firepit.try(ctx), 'holding it, the tap goes on to light-fire');
    assert.eq(lightFire.try(ctx), true, 'and lights');
    assert.eq(save.fires.length, 1);
    assert.eq(save.fires[0].x, pit.x, 'on the ring');
    assert.eq(save.fires[0].y, pit.y);
    assert.eq(save.inv[0].count, 1, 'one spent');
  });
})();

// Home's empty firepit (save.homeFirepit) claims its cell while it is cold:
// a tap says how to light it, nothing is tilled or set down in it, and flint
// in hand falls through to light-fire. Once lit, the fire's own taps win.
test('campfire: the empty firepit hints, keeps its cell, and lets flint light it', () => {
  const firepit = TAP_HANDLERS.find(h => h.name === 'firepit');
  const flashes = [];
  const { scene } = fireScene({ flash: (msg) => flashes.push(msg),
    startWorldM: { x: 0, y: 0 }, originPx: { x: 0, y: 0 },
    cellsPerTile: 256, mPerPx: 2 / (WorldGen.TILE_PX / 256) });
  const cold = (inv, fires = []) => {
    const ctx = fireCtx(scene, inv, fires);
    ctx.save.homeFirepit = { x: 0, y: 0 };
    return ctx;
  };
  assert.truthy(firepit.try(cold([])), 'an empty-handed tap is the firepit\'s');
  assert.truthy(flashes.length === 1 && flashes[0].length <= MAP_MSG_MAX, 'one short hint');
  assert.truthy(firepit.try(cold([{ id: 'potato_seed', count: 1 }])), 'a seed is not sown in it');
  assert.falsy(firepit.try(cold([{ id: 'flint_shard', count: 1 }])), 'flint falls through to light-fire');
  assert.falsy(firepit.try(cold([], [{ x: 0, y: 0 }])), 'a lit fire answers its own taps');
  const elsewhere = fireCtx(scene, []);
  elsewhere.save.homeFirepit = { x: 50, y: 50 };
  assert.falsy(firepit.try(elsewhere), 'another cell is not the firepit');
});
