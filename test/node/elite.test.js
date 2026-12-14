// Elite (shiny) monsters — src/combat.js › ELITE_MUL / isElite / maxHp, the
// spawn stamp and kill payout in app.js. Signature loot is covered in
// elite_drops.test.js. Plus the first-delivery memory.

function seeded(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('elite: every shiny row doubles HP and damage; armour remains the same', () => {
  assert.eq(Combat.ELITE_MUL, 2);
  for (const row of EnemyRoster.ROWS) {
    const plain = { kind: row.id, shiny: false };
    const elite = { kind: row.id, shiny: true, _disguiseRevealed: true };
    const multiplier = 2;
    assert.eq(Combat.isElite(elite), row.eliteEligible);
    assert.eq(Combat.maxHp(plain), row.hp);
    assert.eq(Combat.maxHp(elite), row.hp * multiplier);
    assert.eq(Combat.powerMul(elite), multiplier);
    // The serpent's head and tail tip are never struck (Combat.isConcealed).
    if (row.untargetable) { assert.eq(Combat.damageDealt(elite, row.hp), 0, `${row.id} takes no blow`); continue; }
    const removed = Combat.damageDealt(elite, row.hp);
    assert.eq(removed, Math.min(row.hp * multiplier, Combat.mitigate(row.hp, row.armor)));
    assert.eq(Combat.hpFraction(elite), (row.hp * multiplier - removed) / (row.hp * multiplier));
  }
  assert.falsy(Combat.isElite({ kind: 'deer', shiny: true }));
});

test('elite: the bounty pays per HP, so an elite pays double the wage', () => {
  for (const kind of Object.keys(MONSTERS)) {
    const plain = enemyBounty(kind, 0);
    const elite = enemyBounty(kind, 0, Combat.ELITE_MUL);
    if (MONSTERS[kind].bountyCoins != null) {
      assert.eq(elite,plain,kind+' keeps its authored fixed payout');
      continue;
    }
    assert.eq(elite, Math.max(1, Math.round(MONSTERS[kind].hp * 2 * ENEMY_COIN_PER_HP)),
      kind + ' elite bounty is the doubled pool at the per-HP rate');
    assert.gt(elite, plain, kind + ' elite pays more than plain');
  }
  assert.eq(enemyBounty('goblin', 0), enemyBounty('goblin', 0, 1), 'the default multiplier is 1');
});

test('elite: the shipping code stamps, scales, heals and pays the elite', () => {
  // The spawn and the monster's hit are the SceneCreatures mixin's
  // (scene_creatures.js); the kill and the heal are app.js's.
  const app = SCENE_SRC;
  assert.inRange(SHINY_RATE.monster, 0.001, 0.5, 'monsters have a shiny rate');
  const spawn = app.slice(app.indexOf('spawnCaveCreatures(entry, tx, ty, depth) {'));
  assert.truthy(/shiny: EnemySpawns\.rollsElite\(entry, group\.row\.kind, member\.id, seat\.x, seat\.y, cellSizeM\)/.test(spawn),
    'spawnCaveCreatures stamps shiny off the stable id at the monster rate (EnemySpawns.rollsElite)');
  // The melee formula is typed ONCE (Combat.meleeBlow: the row's dmg × powerMul
  // — elite × lair — plus the Giant bonus, times the Shrinking multiplier).
  assert.truthy(/\? Combat\.meleeBlow\(c, row\.dmg\)\s*: row\.dmg \* Combat\.powerMul\(c\)\) \* rareEnemyDamageMul\(c, row\);/.test(CREATURE_AI_SRC),
    'the monster hit is scaled by Combat.powerMul — elite × lair (and the mode)');
  assert.eq(Combat.meleeBlow({ kind: 'goblin', shiny: true }, 9), 18, 'an elite goblin swings double');
  assert.eq(Combat.petBlow({ kind: 'dog', id: 'released_dog' }), Combat.meleeBlow({ kind: 'dog' }, Combat.PET_BITE), 'a pet bites by the same formula');
  assert.falsy(/\* Combat\.powerMul\(c\) \+ PotionEffects\.meleeBonus\(c\)\) \* PotionEffects\.meleeMul\(c\)/.test(SCENE_CREATURES_SRC + CREATURE_AI_SRC),
    'no second copy of the formula in the sim');
  // The rested heal is ONE rule (Combat.healIfRested), asked by both movers.
  assert.eq((app + CREATURE_AI_SRC).match(/Combat\.healIfRested\(c\);/g).length, 2, 'both movers ask the one heal');
  const rested = { kind: 'goblin', shiny: true, _hp: 3, _lastDamagedT: 1 };
  assert.truthy(Combat.healIfRested(rested, 1 + Combat.REST_HEAL_MS));
  assert.eq(rested._hp, Combat.maxHp(rested), 'the heal refills to the instance max');
  assert.eq(rested._lastDamagedT, null);
  assert.falsy(Combat.healIfRested({ kind: 'goblin', _hp: 3, _lastDamagedT: 1000 }, 1000 + Combat.REST_HEAL_MS - 1), 'not before');
  assert.falsy(/c\._hp = Combat\.creatureMaxHp\(c\.kind\)/.test(app),
    'nothing refills a creature from the KIND max any more');
  const kill = app.slice(app.indexOf("resolveDefeat(victim, source = 'player') {"), app.indexOf('_busyWheel() {'));
  assert.truthy(/Combat\.enemyBounty\(victim\.kind, this\.depth, Combat\.powerMul\(victim\) \* \(victim\._splitShare \?\? 1\)\)/.test(kill),
    'the bounty is paid at the power multiplier (elite × lair), by a split slime\'s share');
  assert.truthy(/if \(this\._bankDiscovery\(victim\.kind, /.test(kill),
    'an elite kill banks the kind\'s memory the first time');
  assert.truthy(/grantTreasureRoll\(this, save, [^;]*Combat\.ELITE_TREASURE_CONTEXT,\s*\{ monsterKind: victim\.kind,\s*eliteRank: victim\.eliteRank,\s*keyItemSource: 'elite',\s*ceremony: \{ kind: 'treasure', header: `\$\{Combat\.eliteRank\(victim\)\.label\} slain`,/.test(kill),
    'and passes the monster identity and elite rank to its signature reward card');
  // The relic-capable roll has somewhere to land: grantTreasureRoll equips a
  // relic / armor reward and cashes out a beaten one.
  const grant = INTERACT_SRC.slice(INTERACT_SRC.indexOf('function grantTreasureRoll('));
  assert.truthy(/reward\.kind === 'relic' \|\| reward\.kind === 'armor'/.test(Rewards.present.toString()), 'gear rewards handled by the one presenter');
  assert.truthy(/Rewards\.apply\(save, reward, scene\)/.test(grant), 'and equipped');
});

test('delivery: the first delivery to a house banks a memory, once', () => {
  const app = SCENE_SRC;
  const start = app.indexOf('presentDeliveryOffer(sx, sy, house, recordDeal) {');
  assert.gt(start, 0, 'the delivery handler exists');
  const accept = app.slice(start, app.indexOf('\n  }\n', app.indexOf('onAccept: () =>', start)));
  assert.truthy(/const firstHere = this\._bankDiscovery\(`house:\$\{house\.id\}`,/.test(accept),
    'the accept handler banks house:<id> through the shared ledger');
  assert.truthy(/if \(firstHere\) this\.flashShiny\(gain, true, '🏠 NEW DOOR 🏠'\);/.test(accept),
    'and gets the same fanfare as any other memory');
  // The ledger itself: one memory per key, ever.
  const lStart = app.indexOf('_bankDiscovery(key, label) {');
  const ledger = app.slice(lStart, app.indexOf('flashShiny(money, isNew = true', lStart));
  assert.truthy(/if \(found\[key\]\) return false;/.test(ledger), 'a banked key is refused');
  assert.truthy(/this\.save\.memories = this\.memoriesUnspent\(\) \+ 1;/.test(ledger), 'a new key pays a memory');
  assert.eq((app.match(/this\.save\.memories = this\.memoriesUnspent\(\) \+ 1/g) || []).length, 1,
    'the ledger is the ONLY place a memory is handed out');
  assert.falsy(/addToInv\('discovery'/.test(app), 'and no bag stack is');
});

test('elite: every world enemy spawner asks the shared elite roll, not a hard-coded plain', () => {
  // Zone guards, finite cave seats, bone-cache skeletons, revealed pot
  // snakes, nest foes, fished slimes and party extras each roll
  // EnemySpawns.rollsElite off their stable id; kind eligibility stays the
  // roster's eliteEligible column.
  const scene = SCENE_SRC, ai = CREATURE_AI_SRC;
  assert.truthy(/: EnemySpawns\.rollsElite\(entry, guard\.kind, guard\.id, guard\.x, guard\.y, cellM\)/.test(scene), 'zone guards');
  assert.truthy(/shiny: EnemySpawns\.rollsElite\(entry, seat\.kind, seat\.id, seat\.x, seat\.y, cellSizeM\), caveArea/.test(scene), 'finite cave seats');
  assert.truthy(/function registerHuntingHostile\([\s\S]*?shiny: EnemySpawns\.rollsElite\(entry, kind, id, x, y,/.test(scene), 'shared hunting-hostile helper rolls elite');
  assert.eq((scene.match(/(?<!function )registerHuntingHostile\(entry,/g) || []).length, 3, 'bone-cache skeleton, revealed and restored container foes share it');
  assert.truthy(/shiny: enemy && EnemySpawns\.rollsElite\(point\.entry, kind, id,/.test(ai), 'nest foes');
  assert.truthy(/shiny: EnemySpawns\.rollsElite\(entry, 'slime', id,/.test(ai), 'fished slimes');
  assert.truthy(/shiny: root\.EnemySpawns\.rollsElite\(entry, creature\.kind, childId,/.test(String(EnemyHabitats.scaleDensityEncounter)), 'party extras');
});
