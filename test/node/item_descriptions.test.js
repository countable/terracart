// Narrative descriptions hint at a use; gameplay numbers remain in their owners.
test('item descriptions: real items carry brief story hints without numeric effects', () => {
  for (const [id, line] of Object.entries(ITEM_EFFECTS)) {
    assert.truthy(ITEM_BY_ID[id], `${id}: a real item`);
    assert.truthy(typeof line === 'string' && line.length > 0, `${id}: a description`);
    assert.falsy(/[0-9%⚡×]|;/.test(line), `${id}: no numeric effect or list of effects`);
  }
  for (const [slot, def] of Object.entries(RELIC_DEFS)) {
    assert.truthy(def.blurb, `${slot}: a story hint`);
    assert.falsy(/[0-9%⚡×]|;| · /.test(def.blurb), `${slot}: no numeric effect or list`);
  }
  assert.eq(ITEM_EFFECTS.dragon_powder,
    'The powder lets you soar in dragon form, for a short time.', 'approved dragon wording');
});

test('item guides: each guide belongs to the Book and keeps exact effects out of prose', () => {
  for (const [id, tip] of Object.entries(ITEM_GUIDE_TIPS)) {
    assert.truthy(PLAY_TIPS.includes(tip), `${id}: guide is in the Book`);
    assert.falsy(/[0-9%⚡×]|;/.test(tip), `${id}: story rather than an effect list`);
  }
  for (const recipe of HOME_RECIPES) {
    assert.truthy(ITEM_GUIDE_TIPS[recipe.id], `${recipe.id}: a craftable has a guide`);
  }
  assert.falsy(/sapphire/i.test(ITEM_GUIDE_TIPS.slime), 'the slime guide preserves the riddle');
});

test('consumable confirmations: outcomes stay brief and enigmatic', () => {
  for (const [id, row] of Object.entries(CONSUMABLE_SPEC)) {
    if (!row.verb) continue;
    const scene = { isTorchActive: () => false, depth: 0 };
    const line = typeof row.get === 'function' ? row.get(scene, row) : row.get;
    assert.truthy(typeof line === 'string' && line.length > 0, `${id}: an outcome`);
    assert.falsy(/[0-9%⚡×]|;/.test(line), `${id}: no exact effects in confirmation`);
  }
});

test('consumables: one action row names every button method', () => {
  const ids = [
    'portal_stone', 'orb', 'egg', 'book', 'sugar_potion', 'reach_potion', 'antidote', 'elixir',
    'healing_potion', 'speed_potion', 'shielding_potion', 'raven_scroll', 'bones_scroll', 'wraith_scroll',
    'giant_potion', 'fire_resistance_potion', 'flight_potion', 'protection_potion', 'time_potion', 'immortal_potion', 'shrinking_potion',
    'thunder_scroll', 'blight_potion', 'revival_potion', 'stoneskin_potion', 'evertorch',
    'resurrection_potion', 'dragon_powder', 'growth_powder', 'shadow_powder',
    'frost_powder', 'torch', 'starflower', 'sapphire', 'rope', 'throwing_spear', 'javelin', 'rubble', 'forgetmenot', 'wildrose', 'shiny_egg',
    'tome_reach', 'tome_raven', 'tome_thunder', 'tome_speed', 'tome_shielding', 'tome_healing', 'tome_blight', 'tome_fire_wall', 'tome_frost_aura',
    'fireball_scroll', 'explosive_flask', 'fear_scroll', 'wind_scroll', 'moonbeam_scroll', 'treasure_map', 'sleep_powder', 'psychosis_powder', 'hardworking_potion', 'grip_potion', 'poison_flask', ...SERPENT_IDOLS.map(i => i.id),
    ...Object.keys(WAND_SPEC).filter(id => WAND_SPEC[id].of),
  ];
  const actionIds = Object.keys(CONSUMABLE_SPEC).filter(id => CONSUMABLE_SPEC[id].verb);
  assert.eq(actionIds.slice().sort().join('|'), ids.slice().sort().join('|'),
    'the button action set and the spec are the same set');
  for (const id of ids) {
    const row = CONSUMABLE_SPEC[id];
    assert.truthy(ITEM_BY_ID[id], `${id}: real item`);
    assert.truthy(row && row.verb && row.title, `${id}: complete action row`);
    assert.truthy(row.buff || row.tome || row.wand || row.method || /\n  \w+_(scroll|powder): \{ noun:/.test(SCENE_SRC), `${id}: routed by a column or a method`);
    // _useConsumable routes by column: a `buff` row to _useTimedBuff, a `tome`
    // row to _readTome, a `wand` row to _castWand, a CAST_ROWS row to
    // _castOnFoes; the rest by `method`.
    if (row.buff) assert.truthy(Buffs.KINDS[row.buff], `${id}: a timed buff (Buffs row ${row.buff})`);
    else if (row.tome) assert.truthy(CONSUMABLE_SPEC[row.tome.of], `${id}: a tome of ${row.tome.of}`);
    else if (row.wand) assert.truthy(CONSUMABLE_SPEC[row.wand] && ITEM_BY_ID[row.wand].scroll, `${id}: a wand of ${row.wand}`);
    else if (new RegExp(`\\n  ${id}: \\{ noun:`).test(SCENE_SRC)) assert.truthy(true, `${id}: a CAST_ROWS row`);
    else assert.truthy(new RegExp(`\\n  (?:async )?${row.method}\\(`).test(SCENE_SRC), `${id}: MapScene implements ${row.method}`);
  }
  assert.truthy(/const cfg = sel && CONSUMABLE_SPEC\[sel\.id\];/.test(SCENE_SRC),
    'the button reads the static owner instead of rebuilding a local registry');
  assert.falsy(/const CONSUMABLE = \{/.test(SCENE_SRC),
    'app.js has no second action registry');
});

test('consumables: gameplay numbers read the owning spec rows', () => {
  assert.eq(CONSUMABLE_SPEC.torch.radiusMul, 2, 'torch range remains in the gameplay spec');
  assert.eq(CONSUMABLE_SPEC.growth_powder.radiusM, CONSUMABLE_SPEC.rainberry.radiusM,
    'growth powder reuses the rainberry crop radius');
  assert.truthy(/const DRAGON_WALK_COST_TIER = CONSUMABLE_SPEC\.dragon_powder\.movementTier;/.test(SCENE_SRC),
    'dragon walking derives from the row');
  assert.truthy(/const SPEED_POTION_WALK_COST_TIER = CONSUMABLE_SPEC\.speed_potion\.movementTier;/.test(SCENE_SRC),
    'speed-potion walking derives from the row');
});

test('effect line: the ✦ line arms the plate with the whole description', () => {
  // The tap itself belongs to the whole plate, through the one opener
  // (_openSelectedDescription) — inventory_description_plate.test.js drives it.
  const m = SCENE_SRC.match(/\n  _effectLineEl\(nameLbl, text, titleHTML, statLines = \[\]\) \{[\s\S]*?\n  \}\n/);
  assert.truthy(m, '_effectLineEl exists');
  assert.truthy(/this\._selectedDescription = \{ title: titleHTML, body: \[`✦ \$\{text\}`, \.\.\.statLines\]\.join\('\\n'\) \};/.test(m[0]),
    'it records the dialog the plate opens: the sentence, then the piece\'s stat sheet');
  assert.truthy(/nameLbl\.style\.pointerEvents = 'auto';/.test(m[0]), 'and opts the plate back into taps');
  assert.falsy(/showMessageModal\(/.test(m[0]), 'it opens nothing itself');
  const uses = SCENE_SRC.match(/this\._effectLineEl\(/g) || [];
  assert.eq(uses.length, 2, 'both ✦ lines (item and relic) go through it');
  assert.eq((SCENE_SRC.match(/textContent = `✦/g) || []).length, 1, 'the helper builds the only ✦ line');
});
