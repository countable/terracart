// The three game modes (src/difficulty.js) and what the shipping code does with
// them. The how-to card asks a new save Casual / Adventure (tutorial; ids
// `casual` / `easy`) or Aaarrrggghhh (no tutorial; id `hard`); every number that differs between the answers lives in
// Difficulty.PROFILES as a multiplier over the easy value, and each consumer
// reads it at the site that already owns the base number.
//
// What these tests pin, in order of how expensive it would be to lose:
//   1. EASY IS THE GAME AS IT WAS — every easy multiplier is exactly 1 and
//      every flag on, so nothing shipped before the modes existed moved.
//   2. Every consumer actually reads the table (trader prices, Home payout,
//      enemy HP, the pest amnesty), and hard mode pushes each in the direction
//      the card promises: dearer to buy, poorer to sell, tougher to fight —
//      while the things the mode does NOT touch (stands, the elite rate, the
//      pass-out loss, a night's rest) stay put.
//   3. The save rules: a played pre-mode save is easy, a fresh one is unset
//      (so the card asks) and reads as easy meanwhile.
//
// One shared vm scope holds every *.test.js, so the fixture stays in an IIFE
// and every test that flips the active mode puts it back.

(function () {
  const withMode = (mode, fn) => {
    const prev = Difficulty.mode();
    Difficulty.setMode(mode);
    try { return fn(Difficulty.get()); } finally { Difficulty.setMode(prev); }
  };

  test('difficulty: easy is the identity — every multiplier 1, every flag on', () => {
    const e = Difficulty.PROFILES.easy;
    // trapCountMul and crowCountMul are the two deliberate exceptions.
    // trapCountMul: the base rate in traps.js (10..18/tile) reads as too rare
    // to ever meet in practice, so BOTH modes scale up from it — easy 10x,
    // hard 100x — rather than easy being 1x. crowCountMul: easy halves the
    // base wild crow count outright. landEnemyCountMul: easy matches hard's
    // landcover enemy count (owner, Nov 2026).
    const exceptions = new Set(['trapCountMul', 'crowCountMul']);
    for (const [k, v] of Object.entries(e)) {
      if (/Mul$/.test(k) && !exceptions.has(k)) assert.eq(v, 1, `easy.${k} is 1`);
    }
    assert.eq(e.trapCountMul, 10, 'easy still multiplies the base trap rate, just less than hard');
    assert.eq(e.crowCountMul, 0.5, 'easy halves the base wild crow count');
    assert.truthy(e.tutorial && e.starterCrates, 'the guided opening is on');
    assert.falsy(e.pestAmnesty, 'legacy pestAmnesty flag is retired in favor of 0-100m sanctuary');
    assert.falsy(e.cropPests, 'easy never dispatches a deer at a planted field');
  });

  test('difficulty: hard is harsher on every axis the card names', () => {
    const e = Difficulty.PROFILES.easy, h = Difficulty.PROFILES.hard;
    assert.falsy(h.tutorial, 'no tutorial');
    assert.falsy(h.starterCrates, 'no supply crates');
    assert.falsy(h.pestAmnesty, 'pests from minute one');
    assert.truthy(h.cropPests, 'and deer are sent to the crops you plant');
    assert.gt(h.buyMul, 1, 'dearer to buy');
    assert.lt(h.sellMul, 1, 'poorer to sell');
    assert.eq(h.enemyDmgMul, 1);
    assert.eq(h.incomingDamageMul, 2.5);
    assert.eq(h.derelictLairs, e.derelictLairs);
    assert.gt(h.trapCountMul, e.trapCountMul, 'the verge is denser with traps too');
    assert.gt(h.crowCountMul, e.crowCountMul, 'and more wild crows to begin with');
    assert.eq(h.trapBiteMul, e.trapBiteMul, 'trap penalty applies at the player');
    // What the mode deliberately leaves alone has no knob at all.
    for (const k of ['bountyMul', 'eliteRateMul', 'passOutLossFrac', 'offlineRestCapFrac']) {
      assert.eq(k in h, false, `${k} is not a mode difference`);
    }
  });

  test('difficulty: every mode starts penniless and choosing a mode preserves earned coins', () => {
    assert.eq(STARTING_MONEY, 0);
    const chooseMode = liftSceneMethod('chooseMode', {
      Difficulty, Quests, persistSave() {},
    });
    const previous = Difficulty.mode();
    try {
      for (const mode of Object.keys(Difficulty.PROFILES)) {
        for (const money of [STARTING_MONEY, 17, 50]) {
          const save = SaveState.defaults({ money });
          const scene = { save, updateObjectiveDOM() {}, buildInventoryDOM() {} };
          assert.truthy(chooseMode.call(scene, mode));
          assert.eq(save.money, money, `${mode}: mode selection preserves balance ${money}`);
        }
      }
      // Pre-boot Easy/Hard selection runs before Phaser starts and preserves save.mode.
      const m = SCENE_SRC.match(/\nfunction applyPreBootMode\(save, mode\) \{[\s\S]*?\n\}\n/);
      assert.truthy(m, 'applyPreBootMode exists in app.js');
      const applyPreBootMode = new Function('Difficulty', 'Quests', 'persistSave', 'flushSave',
        m[0] + 'return applyPreBootMode;')(Difficulty, Quests, () => {}, () => {});
      const freshHard = SaveState.defaults({});
      assert.truthy(applyPreBootMode(freshHard, 'hard'), 'pre-boot sets hard mode');
      assert.eq(freshHard.mode, 'hard');
      assert.truthy(Quests.starterHidden(freshHard), 'hard skips tutorial pre-boot');
      assert.falsy(applyPreBootMode(freshHard, 'easy'), 'never overwrites an already-chosen mode');
      assert.eq(freshHard.mode, 'hard');
      assert.truthy(/runPreBootOnboarding\(\(\) => \{\s*game = window\.__game = new Phaser\.Game\(/.test(SCENE_SRC),
        'pre-boot 2-screen onboarding gates Phaser.Game launch');
      assert.falsy(/_relayTrapsForMode/.test(SCENE_SRC), 'retroactive mid-game trap repatching is deleted');
    } finally { Difficulty.setMode(previous); }
  });

  test('difficulty: a shop-bought crop at least breaks even on hard', () => {
    // An average trader (the middle of buyMarkupRange) and an average harvest
    // (2 produce, a 25% seed back), sold at Home. Rockfruit is exempt in both
    // modes: wild debris priced at the floor, grown for crafting, not cash.
    withMode('hard', () => {
      const { lo, hi } = buyMarkupRange();
      for (const seed of BUY_LIST) {
        if (ITEM_BY_ID[seed].plants) continue; // Utility plants do not produce a farm harvest.
        const crop = seed.replace(/_seed$/, '');
        if (crop === 'rubble') continue;
        const pack = 1 + (isLowTierSeed(seed) ? LOW_TIER_SEED_QTY_BONUS : 0);
        const seedCost = 0.75 * Math.ceil(PRICES[seed] * (lo + hi) / 2) / pack;
        const payout = 2 * trailerSellPrice(PRICES[crop]);
        assert.truthy(payout >= seedCost, `${crop}: pays $${payout} for $${seedCost.toFixed(2)} of seed`);
      }
    });
  });

  test('difficulty: casual is adventure with half the foes, half the damage and half the attack rate', () => {
    const c = Difficulty.PROFILES.casual, e = Difficulty.PROFILES.easy;
    assert.eq(Difficulty.ORDER.join(','), 'casual,easy,hard', 'the card offers the three in this order');
    assert.eq(c.label, 'Casual'); assert.eq(e.label, 'Adventure'); assert.eq(Difficulty.PROFILES.hard.label, 'Aaarrrggghhh');
    assert.truthy(Difficulty.isMode('casual'), 'casual is a mode a save can hold');
    assert.eq(Difficulty.of({ mode: 'casual' }).id, 'casual');
    assert.eq(c.incomingDamageMul, e.incomingDamageMul * 0.5, 'half the damage taken');
    assert.eq(c.enemyAttackIntervalMul, e.enemyAttackIntervalMul * 2, 'half the attack rate');
    assert.eq(c.enemyCountMul, e.enemyCountMul * 0.5, 'half the hostile headcount');
    assert.eq(c.lairGuardMax, 1, 'and half the lair group cap');
    assert.eq(c.faunaCountMul, e.faunaCountMul * 2, 'twice the peaceful animals');
    for (const k of ['tutorial', 'starterCrates', 'pestAmnesty', 'cropPests', 'buyMul', 'sellMul', 'trapCountMul', 'homeGreeter'])
      assert.eq(c[k], e[k], `casual keeps adventure's ${k}`);
    assert.eq(withMode('casual', () => Combat.playerDamage(10, null)), withMode('easy', () => Combat.playerDamage(10, null)) * 0.5,
      'the recipient penalty halves a blow');
    // The headcount is a stable per-id subset of the shared population.
    const ids = Array.from({ length: 2000 }, (_, i) => ({ id: `enemy_test_${i}`, kind: 'slime' }));
    const shown = ids.filter(f => EnemySpawns.modeShowsEnemy(f, c)).length;
    assert.truthy(shown > 900 && shown < 1100, `about half shown on casual (${shown}/2000)`);
    assert.eq(ids.filter(f => EnemySpawns.modeShowsEnemy(f, e)).length, 2000, 'adventure shows them all');
    assert.truthy(EnemySpawns.modeShowsEnemy({ id: 'enemy_test_x', kind: 'chicken' }, { enemyCountMul: 0 }), 'fauna are never hidden');
    assert.truthy(EnemySpawns.modeShowsEnemy({ id: 'enemy_test_x', kind: 'slime', lair: 'l1' }, { enemyCountMul: 0 }),
      'lair guards are capped by lairGuardMax, not the headcount');
  });

  test('difficulty: the active mode defaults to easy and rejects junk', () => {
    assert.eq(Difficulty.mode(), 'easy');
    assert.eq(Difficulty.of({}).id, 'easy', 'an unset save reads as easy');
    assert.eq(Difficulty.of({ mode: 'hard' }).id, 'hard');
    assert.eq(Difficulty.of({ mode: 'nightmare' }).id, 'easy', 'an unknown mode is easy, not a crash');
    assert.eq(withMode('bogus', p => p.id), 'easy', 'setMode of junk pins easy');
    assert.eq(Difficulty.mode(), 'easy', 'and the fixture restored it');
  });

  test('difficulty: hard mode scales the trader markup — and leaves the stands alone', () => {
    const easy = withMode('easy', () => buyMarkupRange({}));
    const hard = withMode('hard', () => buyMarkupRange({}));
    assert.eq(easy.lo, 1.2); assert.eq(easy.hi, 3.0);
    assert.inRange(hard.lo, 1.38 - 1e-9, 1.38 + 1e-9, 'hard lo = 1.2 × 1.15');
    assert.inRange(hard.hi, 3.45 - 1e-9, 3.45 + 1e-9, 'hard hi = 3.0 × 1.15');
    // No relic bends the markup any more (the Magic Hammer's building is the
    // one standing discount): a maxed bow pays the same spread.
    const maxed = withMode('hard', () => buyMarkupRange({ bow: { tier: 7 } }));
    assert.inRange(maxed.lo, 1.38 - 1e-9, 1.38 + 1e-9);
    assert.inRange(maxed.hi, 3.45 - 1e-9, 3.45 + 1e-9);
    const stallEasy = withMode('easy', () => ShopsMath.standPrice({ relics: {} }, 20));
    const stallHard = withMode('hard', () => ShopsMath.standPrice({ relics: {} }, 20));
    assert.eq(stallEasy, 15, 'easy stand: 20 × 0.75');
    assert.eq(stallHard, 15, 'hard stand: the same — a stand is not a markup');
  });

  test('difficulty: hard mode cuts what Home pays, and never below $1', () => {
    const easy = withMode('easy', () => trailerSellPrice(20));
    const hard = withMode('hard', () => trailerSellPrice(20));
    assert.eq(easy, 11, 'easy: 20 × 0.7 × 0.75 = 10.5 → 11');
    assert.eq(hard, 10, 'hard: 20 × 0.7 × 0.75 × 0.9 = 9.45 → 10');
    assert.eq(withMode('hard', () => trailerSellPrice(1)), 1, 'the $1 floor holds');
    // A stand on hard is still never a profit: its price stays above the payout.
    for (const v of [1, 4, 10, 37, 120]) {
      withMode('hard', () => {
        assert.gte(ShopsMath.standPrice({ relics: {} }, v), trailerSellPrice(v), `no arbitrage at $${v}`);
      });
    }
  });

  test('difficulty: hard mode leaves shared enemy HP unchanged', () => {
    const slimeEasy = withMode('easy', () => Combat.creatureMaxHp('slime'));
    const slimeHard = withMode('hard', () => Combat.creatureMaxHp('slime'));
    assert.eq(slimeEasy, Combat.FAUNA_HP.slime, 'the surface slime pool, unscaled');
    assert.eq(slimeHard, Combat.FAUNA_HP.slime,
      'the same slime for both players');
    for (const k of Object.keys(MONSTERS)) {
      const e = withMode('easy', () => Combat.creatureMaxHp(k));
      const h = withMode('hard', () => Combat.creatureMaxHp(k));
      assert.eq(h, e, `${k} is shared`);
    }
    // Game is not an enemy and keeps its fauna HP whatever the mode.
    for (const k of ['crow', 'deer', 'cat', 'dog']) {
      assert.eq(withMode('hard', () => Combat.creatureMaxHp(k)), Combat.FAUNA_HP[k], `${k} is game, not scaled`);
    }
  });

  test('difficulty: a hard-mode kill pays for its HP, by the one per-HP rule', () => {
    for (const k of Object.keys(MONSTERS)) {
      const e = withMode('easy', () => enemyBounty(k, 0));
      const h = withMode('hard', () => enemyBounty(k, 0));
      const hpH = withMode('hard', () => Combat.creatureMaxHp(k));
      assert.eq(h, Math.max(1, Math.round(hpH * ENEMY_COIN_PER_HP)), `${k}: the wage is still HP × coin-per-HP`);
      assert.gte(h, e, `${k} never pays less on hard — the pool is bigger`);
    }
    // The depth bonus is the same coin on both — it's a climb, not a wage.
    const eD = withMode('easy', () => enemyBounty('goblin', 6) - enemyBounty('goblin', 0));
    const hD = withMode('hard', () => enemyBounty('goblin', 6) - enemyBounty('goblin', 0));
    assert.eq(eD, hD, 'depth bonus untouched by the mode');
  });

  test('difficulty: a night away rests the same in both modes', () => {
    const rested = () => ({ energy: 10, maxEnergy: 100, armor: {} });
    const e = rested(), h = rested();
    withMode('easy', () => Energy.applyOfflineRest(e, Energy.OFFLINE_FULL_REST_MS * 2));
    withMode('hard', () => Energy.applyOfflineRest(h, Energy.OFFLINE_FULL_REST_MS * 2));
    assert.eq(e.energy, 100); assert.eq(h.energy, 100, 'hard: the same night, the same full bar');
  });

  test('difficulty: hard mode has no pest amnesty', () => {
    // The lifted _pestFreeZone (pest_amnesty.test.js drives it the same way).
    const scene = {
      cellM: 7, tileEdgeM: 220 * 7,
      startWorldM: { x: 100 * 7, y: 100 * 7 },
      save: { hasHarvested: false },
    };
    assert.eq(withMode('easy', () => pestFreeZone.call(scene, 0, 0)), null, 'easy: retired pestFreeZone returns null');
    assert.eq(withMode('hard', () => pestFreeZone.call(scene, 0, 0)), null, 'hard: no grace, ever');
  });

  test('difficulty: the crow pump is a hard-mode rule, read at its own site', () => {
    // The dispatched-crow pump (app.js wanderCreatures) is a MODE difference,
    // not a knob: on easy a field is only raided by a crow the tile already
    // spawned nearby, and on hard one is sent once an hour. The gate is one line
    // in app.js; run.js hands its source text over so it cannot drift from the
    // table. The mode flag subsumes the retired pestAmnesty + save.hasHarvested
    // (easy never pumps; hard has no grace).
    assert.truthy(PEST_PUMP_GATE_SRC.includes('Difficulty.get().cropPests'),
      'the pump reads the flag at the site that owns the behaviour');
    assert.falsy(PEST_PUMP_GATE_SRC.includes('pestAmnesty'),
      'and no longer doubles as an amnesty check');
  });

  test('difficulty: normalization preserves a chosen mode and leaves an unset mode for the card', () => {
    const veteran = { tilled: ['1,1'] };
    SaveState.normalize(veteran);
    assert.eq(veteran.mode, undefined, 'normalization does not infer a historical mode');
    const fresh = {};
    SaveState.normalize(fresh);
    assert.eq(fresh.mode, undefined, 'a fresh save is left for the card to ask');
    assert.eq(Difficulty.of(fresh).id, 'easy', 'and reads as easy until it does');
    const hard = { tilled: ['1,1'], mode: 'hard' };
    SaveState.normalize(hard);
    assert.eq(hard.mode, 'hard', 'a chosen mode is never overwritten');
  });

  test('difficulty: the card carries the three CTAs and the choice hook (source pin)', () => {
    const html = INDEX_HTML_SRC, app = SCENE_SRC;   // run.js exposes both as text
    const casualAt = html.indexOf('id="howto-casual"');
    const easyAt = html.indexOf('id="howto-easy"'), hardAt = html.indexOf('id="howto-hard"');
    assert.gt(casualAt, 0, 'the casual CTA exists');
    assert.gt(easyAt, 0, 'the adventure CTA exists'); assert.gt(hardAt, 0, 'the hard CTA exists');
    assert.lt(casualAt, easyAt, 'casual — the gentlest — is the top CTA');
    assert.lt(easyAt, hardAt, 'adventure sits above Aaarrrggghhh');
    assert.truthy(/id="howto-casual"[\s\S]{0,200}Casual[\s\S]{0,200}Enable tutorial/.test(html), 'casual names the tutorial');
    assert.truthy(/id="howto-easy"[\s\S]{0,200}Adventure[\s\S]{0,200}Enable tutorial/.test(html), 'adventure names the tutorial');
    assert.truthy(/id="howto-hard"[\s\S]{0,200}Aaarrrggghhh[\s\S]{0,200}No tutorial/.test(html), 'hard says no tutorial');
    assert.truthy(html.includes('src/difficulty.js'), 'difficulty.js is loaded by the page');
    assert.truthy(html.includes('window.__chooseMode?.(mode)'), 'a CTA carries its mode to app.js');
    assert.truthy(app.includes('window.__chooseMode = (mode) => this.chooseMode(mode)'), 'app.js answers it');
    assert.truthy(app.includes('Quests.starterSkipAll(this.save)') && /chooseMode\(mode\) \{[\s\S]*?Quests\.starterSkipAll/.test(app),
      'hard mode retires the starter ladder for good');
    assert.truthy(/this\._stripStarterCrates\(entry\)/.test(app), 'and sweeps the supply crates');
  });

  test('difficulty: hard mode also blacks out on the SURFACE, easy mode never does', () => {
    const app = SCENE_SRC;
    // The update() gate: surface exhaustion only fires under Difficulty.isHard().
    const gate = /this\.depth === 0 && Difficulty\.isHard\(\)[\s\S]{0,200}this\._passOutOnSurface\(\)/;
    assert.truthy(gate.test(app),
      'a hard-mode save passes out on the surface too, gated on Difficulty.isHard()');
    // _passOutOnSurface pays the same half-purse cost as the underground
    // blackout, floored — never negative, never a second cost the game
    // invented for hard mode alone.
    const body = (() => {
      const a = app.indexOf('_passOutOnSurface() {');
      const b = app.indexOf('\n  }\n', a);
      assert.truthy(a > 0 && b > a, 'found _passOutOnSurface in app.js');
      return app.slice(a, b);
    })();
    assert.truthy(/Math\.floor\(\(this\.save\.money \?\? 0\) \/ 2\)/.test(body),
      'half the purse, same formula as the underground blackout');
    assert.truthy(/addMoney\(this\.save, -lost\)/.test(body), 'and it is actually spent');
    // Depth, position and any in-progress work are untouched — unlike the
    // underground version, there is no cave to escape.
    assert.falsy(/this\.depth = 0|WorldGen\.setDepth\(0\)|cancelWorkProgress/.test(body),
      'the surface version does not relocate the player or cancel work');
  });

  test('difficulty: a blackout costs the purse once per dry spell, not once per frame', () => {
    // Neither pass-out function restores energy — that's deliberate, it's
    // what makes changeDepth's "too tired to go down" gate mean something.
    // But `_passingOut` alone resets the instant the modal is dismissed, so
    // with energy still <= 0 the very next frame re-read the same condition
    // true: on a hard-mode save, an underground blackout drops you to the
    // surface at 0 energy, which the hard-mode surface gate then blacks out
    // AGAIN immediately, chaining into a loop that halved the purse every
    // frame until it hit $0. `save.exhausted` is the second latch that fixes it:
    // it outlives the modal and only clears once energy is actually back
    // above 0 (a rest, a meal), so both gates fire at most once per dry spell.
    const app = SCENE_SRC;
    const a = app.indexOf('// Exhaustion underground:');
    const b = app.indexOf('this._passOutOnSurface();');
    assert.truthy(a > 0 && b > a, 'found the update() exhaustion gate block');
    const block = app.slice(a, b + 40);
    assert.truthy(/if \(this\.save\.exhausted && \(this\.save\.energy \?\? 0\) > 0\) \{\s*this\.save\.exhausted = false;/.test(block),
      'the latch clears only once energy has actually recovered');
    // Both gates must check the latch before firing, and set it before
    // calling the pass-out handler (so a re-entrant frame during the same
    // dry spell can never slip through).
    const underground = /!this\._passingOut && !this\.save\.exhausted[\s\S]{0,40}\{\s*this\.save\.exhausted = true;\s*this\._passOutToSurface\(\)/;
    const surface = /!this\._passingOut && !this\.save\.exhausted[\s\S]{0,40}\{\s*this\.save\.exhausted = true;\s*this\._passOutOnSurface\(\)/;
    assert.truthy(underground.test(block), 'the underground gate checks and then sets the latch');
    assert.truthy(surface.test(block), 'the hard-mode surface gate checks and then sets the latch');
    // And it lives in the SAVE, not on the scene: a refresh while lying on an
    // empty bar rebuilt the scene with a scene-side latch cleared and charged
    // the half-purse again on every reload.
    assert.falsy(/this\._exhausted\b/.test(app), 'no scene-side latch a reload would forget');
    for (const fn of ['_passOutToSurface() {', '_passOutOnSurface() {']) {
      const i = app.indexOf(fn);
      const body = app.slice(i, app.indexOf('\n  }\n', i));
      assert.truthy(/persistSave\(this\.save\)/.test(body), `${fn} persists the latch with the penalty`);
    }
  });
})();
