// STREET RESTORATION's ladder — ONE for the whole world (src/trail.js), the
// counter that reports it, and the sweep that feeds it. Prizes used to be per
// named way per tile, each with its own segment length, remainder and "too
// short to pay" floor; now a metre is a metre wherever it is restored.
//
// app.js can't load headlessly (it needs Phaser), which is exactly why the
// arithmetic lives in trail.js and streets.js: these run the real shipping
// numbers — and, through run.js's lift, the real shipping SWEEP — rather than
// a copy that would drift the moment someone retunes the feel.

// ── The ladder, in METRES ─────────────────────────────────────────────────
(() => {
  const T = Trail;
  const S = T.GOAL_STEP_M;

  test('trail: the first prize wants two hundred metres of street', () => {
    // The user-facing promise. Pinned as a literal so a retune is a deliberate
    // edit here — and it is the walk the ladder always asked for: the counter
    // used to want ten lit pebbles at one per 20 m, which is this number said
    // in the unit that was underneath it all along (see the stones→metres fold
    // in save_state.js).
    assert.eq(S, 200, 'GOAL_STEP_M');
    assert.eq(T.goalFor(0), 200, 'the first goal');
  });

  test('trail: each prize asks two hundred metres more than the last', () => {
    for (const [won, want] of [[0, 200], [1, 400], [2, 600], [9, 2000]]) {
      assert.eq(T.goalFor(won), want, `after ${won} prizes the goal is ${want} m`);
    }
  });

  test('trail: the stones vocabulary is gone', () => {
    // The ladder counts restored METRES. A `GOAL_STEP` left behind as an
    // alias would let a caller bank pebble counts against a metre goal.
    assert.eq(T.GOAL_STEP, undefined, 'Trail.GOAL_STEP is gone');
    assert.eq(T.bank(0, 0, 5).stones, undefined, 'and bank() reports metres, not stones');
    assert.eq(T.bank(0, 0, 5).metres, 5, 'which is what it is called');
  });

  test('trail: ONE formatter draws every number the walk shows', () => {
    // The counter that pops on the street and the prize ceremony's sub-line
    // print the same walk. Two formatters is how the two came to disagree
    // about which rung had just been paid.
    assert.eq(T.label(137, 200), '137/200 m', 'the notation');
    assert.eq(T.progress(137.4183, 0).label, '137/200 m',
      'a float position rounds — restoration is exact, the toast is not');
    assert.eq(T.progress(137.6, 0).label, '138/200 m', 'rounded, not floored');
    assert.eq(T.readout(T.bank(150, 0, 60)).label, T.label(200, 200),
      'and the paying sweep reads through the same one');
  });

  test('trail: the counter reads metres banked over the current goal', () => {
    assert.eq(T.progress(0, 0).target, 200, 'a fresh save wants 200 m');
    assert.eq(T.progress(70, 0).pos, 70, 'and reads what has been banked');
    assert.eq(T.progress(30, 2).target, 600, 'after two prizes it wants 600');
    // The position is the exact float; only the label rounds it.
    assert.eq(T.progress(12.5, 0).pos, 12.5, 'fractional metres survive');
  });

  test('trail: the counter on a paying sweep reads the goal it completed, full', () => {
    // The ladder grows by GOAL_STEP_M a rung, so the moment the first prize
    // opened the counter read "60/400 m" — the carried remainder against the
    // next goal — beside a ceremony that had paid at 200. The paying sweep's
    // readout is the completed goal, full; the remainder shows next sweep.
    assert.eq(T.readout(T.bank(160, 0, 100)).pos, 200, 'the first goal, complete');
    assert.eq(T.readout(T.bank(160, 0, 100)).target, 200, 'and the target is that goal');
    const next = T.bank(160, 0, 100);
    const after = { metres: next.metres, prizes: next.prizes, owed: 0 };
    assert.eq(T.readout(after).target, 400, 'the next sweep reads against the next rung');
    assert.eq(T.readout(after).pos, 60, 'with the carried remainder');
    // A sweep that crosses two goals at once reads the LAST one it completed.
    const two = T.bank(190, 0, 420);
    assert.eq(two.owed, 2);
    assert.eq(T.readout(two).target, 400, 'the second rung, full');
    assert.eq(T.readout(two).pos, 400);
    // No payout: plain progress.
    const p = T.readout(T.bank(0, 0, 140));
    assert.eq(p.pos, 140); assert.eq(p.target, 200);
    assert.eq(T.readout(null).target, 200, 'nothing banked reads as a fresh rung');
    assert.eq(T.readout(null).label, '0/200 m', 'and says so');
  });

  test('trail: banking metres counts them and pays on the goal', () => {
    let st = T.bank(0, 0, 180);
    assert.eq(st.metres, 180, 'a hundred and eighty banked');
    assert.eq(st.owed, 0, 'and nothing owed yet');
    st = T.bank(st.metres, st.prizes, 20);
    assert.eq(st.owed, 1, 'the two-hundredth metre pays');
    assert.eq(st.prizes, 1, 'one prize won');
    assert.eq(st.metres, 0, 'and the count starts again');
  });

  test('trail: the ladder is measured, not counted', () => {
    // Restoration is exact float arclength (src/streets.js), so a sweep
    // routinely banks a fraction of a metre. Rounding it away would lose most
    // of a short walk; rounding it up would pay for street nobody restored.
    const st = T.bank(150.5, 0, 30.25);
    assert.eq(st.metres, 180.75, 'the fraction is kept, to the metre and past it');
    const pay = T.bank(199.5, 0, 1.25);
    assert.eq(pay.owed, 1, 'and it still crosses the goal exactly on the metre');
    assert.inRange(pay.metres, 0.749, 0.751, 'with the fraction carried over');
  });

  test('trail: the remainder carries into the next goal', () => {
    // A sweep restores a whole disc of street at once, so a goal is routinely
    // crossed mid-sweep — the metres past it belong to the next walk, not to
    // the bin.
    const st = T.bank(160, 0, 100);
    assert.eq(st.prizes, 1, 'the goal was crossed');
    assert.eq(st.metres, 60, 'and the sixty metres past it carried over');
    assert.eq(st.owed, 1, 'one prize owed');
  });

  test('trail: one sweep can cross more than one goal', () => {
    // 200 for the first, 400 for the second, 600 for the third = 1200, and
    // each crossing lengthens the next goal — so this is a loop over the NEW
    // goal, not a division.
    const st = T.bank(0, 0, 1200);
    assert.eq(st.prizes, 3, 'three prizes');
    assert.eq(st.owed, 3, 'all three owed at once');
    assert.eq(st.metres, 0, 'exactly consumed');
    const one = T.bank(0, 0, 580);
    assert.eq(one.prizes, 1, '580 m is one prize');
    assert.eq(one.metres, 380, 'and 380 toward the next');
  });

  test('trail: banking is defensive about junk', () => {
    // A hand-edited or half-migrated save must not mint prizes.
    assert.eq(T.bank(0, 0, 0).owed, 0, 'no metres, no prize');
    assert.eq(T.bank(-5, -5, -5).owed, 0, 'negatives read as zero');
    assert.eq(T.bank(NaN, 0, 40).metres, 40, 'a NaN total starts from nothing');
    assert.eq(T.bank(40, 0, NaN).metres, 40, 'and a NaN gain adds nothing');
    assert.eq(T.bank(0, 0, Infinity).owed, 0, 'an infinite sweep mints no prizes at all');
    assert.eq(T.bank(0, 0, 20000).prizes, 13, 'a huge walk still walks the ladder');
    assert.eq(T.progress(NaN, 0).pos, 0, 'and the counter never reads NaN');
  });

  test('trail: the reward improves gradually with every prize, then stops climbing', () => {
    // opts.rollBonus is extra tier steps: none for the first prize, then
    // PRIZE_TIER_PER_PRIZE per prize won, the fraction a coin. Capped.
    const lo = () => 0, hi = () => 0.999;
    assert.eq(T.PRIZE_ROLL_BONUS, 0, 'the first prize rolls the base T1');
    assert.eq(T.rollBonusFor(0, hi), 0, 'prize 1: no step, whatever the coin');
    assert.eq(T.rollBonusFor(1, lo), 1, 'prize 2: a 30% coin for a step (won)');
    assert.eq(T.rollBonusFor(1, hi), 0, '(lost)');
    assert.eq(T.rollBonusFor(9, hi), 2, 'prize 10: two steps sure');
    assert.eq(T.rollBonusFor(9, lo), 3, '…and a 70% coin for the third — T4');
    assert.eq(T.rollBonusFor(10, hi), 3, 'prize 11: T4 for sure');
    assert.eq(T.rollBonusFor(99, hi), T.PRIZE_ROLL_BONUS_MAX, 'up to the cap');
  });

  test('trail: rolled prizes start at T1 and T4 is common by prize 10', () => {
    let seed = 1;
    const rng = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
    const shareAt = (n, tier) => {
      let hit = 0, all = 0;
      for (let i = 0; i < 3000; i++) {
        const r = pickReward(T.PRIZE_CONTEXT, { relics: {}, armor: {} }, rng,
          { rollBonus: T.rollBonusFor(n - 1, rng), classes: ['cash'] });
        if (!r) continue;
        all++; if (r.tier === tier) hit++;
      }
      return hit / all;
    };
    assert.gt(shareAt(1, 1), 0.85, 'prize 1 is T1 (bar the odd jackpot)');
    assert.gt(shareAt(4, 2), 0.6, 'prize 4 is mostly T2');
    assert.gt(shareAt(7, 3), 0.6, 'prize 7 is mostly T3');
    assert.gt(shareAt(10, 4), 0.55, 'prize 10: T4 is common');
    assert.lt(shareAt(5, 4), 0.1, 'and still rare at prize 5');
  });

  test('trail: nothing per-path survives', () => {
    // No segment cap, per-trail counter, minimum trail length or
    // prizes-earned-per-trail sum: their absence is the feature.
    for (const gone of ['SEGMENT_CELLS', 'MIN_TRAIL_CELLS', 'segmentIndex',
                        'segmentTarget', 'maxPrizes', 'prizesEarned', 'qualifies']) {
      assert.eq(T[gone], undefined, `Trail.${gone} is gone`);
    }
  });
})();

// ── The prize is a CHOICE ─────────────────────────────────────────────────
// A prize pays three rolls and the player keeps ONE. Two rules carry it:
// the options must actually differ (Trail.rollCardRow), and NOTHING may be
// granted until the player picks — the roll they turn down was never theirs.
// The second rule is the one that would silently break: the option not taken
// still has to be drawn, so the drawing half must pay nothing at all. Both
// halves are the real app.js methods, lifted by run.js and run on a stub
// scene, so this tests what ships rather than a transcription of it.
(() => {
const T = Trail;
const { _trailRewardCard, _claimTrailReward } = __trailPrize;

// A scene stub carrying just what the two methods touch.
const scene = (over = {}) => ({
  save: { money: 0, inv: [], relics: {} },
  taken: [],
  addToInv(id, qty) { this.taken.push([id, qty]); },
  iconSpanHTML: (id) => `<i>${id}</i>`,
  gearIconHTML: (kind, slot, tier) => `<i>${kind}:${slot}:${tier}</i>`,
  markRelicsDirty() {},
  // The real equip path (app.js _equipGear is a one-line Gear.equip).
  _equipGear(kind, slot, tier) { Gear.equip(this.save, kind, slot, tier); },
  _trailRewardCard, _claimTrailReward,
  ...over,
});

test('trail prize: two of a kind is not a choice', () => {
  // Gold is gold and the same item is the same card, however the quantity
  // lands — rolling either twice has to keep looking rather than offer the
  // player a decision with one answer.
  const gold = () => ({ kind: 'gold', amount: 7 });
  assert.eq(T.rollCardRow(gold).length, 1, 'gold twice collapses to one option');
  let n = 0;
  const sameItem = () => ({ kind: 'item', id: 'potato', qty: ++n });
  assert.eq(T.rollCardRow(sameItem).length, 1, 'the same item at a new qty is the same card');
});

test('trail prize: two different finds are offered as two', () => {
  const rolls = [{ kind: 'gold', amount: 7 }, { kind: 'item', id: 'potato', qty: 2 }];
  let i = 0;
  const out = T.rollCardRow(() => rolls[i++] || null);
  assert.eq(out.length, 2, 'both are offered');
  assert.eq(out[0].kind, 'gold', 'in the order they rolled');
  assert.eq(out[1].id, 'potato', 'and the second is the other one');
});

test('trail prize: a gold roll and a gear roll are told apart by slot and tier', () => {
  const pairs = [
    [{ kind: 'relic', slot: 'axe', tier: 2 }, { kind: 'relic', slot: 'axe', tier: 2 }, 1],
    [{ kind: 'relic', slot: 'axe', tier: 2 }, { kind: 'relic', slot: 'axe', tier: 3 }, 2],
    [{ kind: 'relic', slot: 'axe', tier: 2 }, { kind: 'armor', slot: 'axe', tier: 2 }, 2],
  ];
  for (const [a, b, want] of pairs) {
    let i = 0;
    const got = T.rollCardRow(() => [a, b][i++] ?? b);
    assert.eq(got.length, want, `${T.rewardKey(a)} vs ${T.rewardKey(b)} → ${want} option(s)`);
  }
});

test('trail prize: a picker with nothing to give ends the search', () => {
  assert.eq(T.rollCardRow(() => null).length, 0, 'no rolls, no prize');
  let i = 0;
  assert.eq(T.rollCardRow(() => (i++ ? null : { kind: 'gold', amount: 3 })).length, 1,
    'one roll then empty → one option, not an infinite retry');
  assert.eq(T.rollCardRow(null).length, 0, 'no picker at all is survivable');
});

test('trail prize: an unkeyable roll is never folded into another', () => {
  // A reward shape trail.js does not recognise must not be treated as a
  // duplicate — that would drop a prize the player earned.
  const odd = () => ({ kind: 'mystery' });
  assert.eq(T.rollCardRow(odd).length, T.PRIZE_CHOICES, 'both odd rolls survive');
});

test('trail prize: rolling stops at PRIZE_CHOICES even when every roll differs', () => {
  let n = 0;
  const out = T.rollCardRow(() => ({ kind: 'item', id: `x${n++}`, qty: 1 }));
  assert.eq(out.length, T.PRIZE_CHOICES, 'never more than the offer');
  assert.eq(T.PRIZE_CHOICES, 3, 'and the offer is three');
});

test('trail prize: DRAWING an option grants nothing', () => {
  // The whole point: the option the player does not take is rendered too.
  const s = scene();
  for (const reward of [{ kind: 'item', id: 'potato', qty: 3 },
                        { kind: 'gold', amount: 50 },
                        { kind: 'relic', slot: 'axe', tier: 4 }]) {
    const card = s._trailRewardCard(reward);
    assert.truthy(card && card.name, `${reward.kind} draws a card`);
  }
  assert.eq(s.taken.length, 0, 'nothing reached the bag');
  assert.eq(s.save.money, 0, 'no money moved');
  assert.falsy(s.save.relics.axe, 'no gear was equipped');
});

test('trail prize: CLAIMING pays exactly the option taken', () => {
  const s = scene();
  const card = s._claimTrailReward({ kind: 'item', id: 'potato', qty: 3 });
  assert.eq(s.taken.length, 1, 'one payout');
  assert.eq(s.taken[0][0], 'potato', 'the item taken');
  assert.eq(s.taken[0][1], 3, 'at its rolled quantity');
  assert.truthy(card && card.name, 'and the claim hands back the card to announce');
  assert.eq(card.qty, '× 3', 'quantity shown as the player sees it');

  const g = scene();
  g._claimTrailReward({ kind: 'gold', amount: 50 });
  assert.eq(g.save.money, 50, 'gold lands in the purse');

  const r = scene();
  r._claimTrailReward({ kind: 'relic', slot: 'axe', tier: 4 });
  assert.eq(r.save.relics.axe?.tier, 4, 'gear is equipped');

  // Armour goes through the same equip path as a chest's: it lands under
  // save.armor, never in save.relics (the old fallback's bug).
  const a = scene();
  a._claimTrailReward({ kind: 'armor', slot: 'helmet', tier: 3 });
  assert.eq(a.save.armor?.helmet?.tier, 3, 'armour is worn');
  assert.falsy(a.save.relics.helmet, 'and not filed as a relic');
});

test('trail prize: consolation coins ride with the option taken, not the other', () => {
  const s = scene();
  s._claimTrailReward({ kind: 'item', id: 'potato', qty: 1, consolation: 9 });
  assert.eq(s.save.money, 9, 'the claimed roll pays its consolation');
  const d = scene();
  d._trailRewardCard({ kind: 'item', id: 'potato', qty: 1, consolation: 9 });
  assert.eq(d.save.money, 0, 'the drawn-but-unclaimed roll pays nothing');
});

test('trail prize: an unrecognised reward draws no card and pays nothing', () => {
  const s = scene();
  assert.falsy(s._trailRewardCard({ kind: 'mystery' }), 'no card');
  assert.falsy(s._claimTrailReward({ kind: 'mystery' }), 'no claim');
  assert.falsy(s._trailRewardCard(null), 'and null is survivable');
  assert.eq(s.save.money, 0, 'nothing paid out');
});

test('trail prize: a selected card\'s line says what it does, off the lines the item already carries', () => {
  const { _trailRewardBlurb } = __trailPrize;
  const fxId = Object.keys(ITEM_EFFECTS)[0];
  assert.eq(_trailRewardBlurb({ kind: 'item', id: fxId, qty: 1 }), `✦ ${ITEM_EFFECTS[fxId]}`,
    'an item reads its own ✦ line');
  const plain = ITEMS.find((it) => !ITEM_EFFECTS[it.id]);
  if (plain) assert.eq(_trailRewardBlurb({ kind: 'item', id: plain.id, qty: 1 }), null,
    'an item with no ✦ line leaves the line empty');
  assert.eq(_trailRewardBlurb({ kind: 'relic', slot: 'axe', tier: 3 }), RELIC_DEFS.axe.blurb,
    'a relic reads its blurb');
  assert.eq(_trailRewardBlurb({ kind: 'armor', slot: 'helmet', tier: 4 }),
    ARMOR_DEFS.helmet.blurb, 'armour shares its story description');
  assert.eq(_trailRewardBlurb({ kind: 'gold', amount: 5 }), null, 'gold has nothing to explain');
});

// Oct 2026: a tap on a card SELECTS it (outline + its line under the row) and
// one Take button pays — no ⓘ per card, no irreversible tap on the card itself.
test('trail prize: the pick lays its cards out in one row; a tap selects, Take pays', () => {
  const app = SCENE_SRC;
  const pat = app.indexOf('\n  _offerTreasurePick({');
  const pick = app.slice(pat, app.indexOf('\n  }\n', pat));
  assert.truthy(/cards: true,/.test(pick), 'the pick asks for the card row');
  assert.truthy(/confirmLabel: 'Take',/.test(pick), 'and names its one button');
  assert.truthy(/info: this\._trailRewardBlurb\(reward\),/.test(pick), 'each card carries its description as info');
  assert.falsy(/ⓘ/.test(pick), 'no ⓘ on the cards');
  const shell = SCENE_SRC;
  const mat = shell.indexOf('\n  showChestRewardModal(');
  const modal = shell.slice(mat, shell.indexOf('\n  }\n', mat));
  assert.falsy(/ⓘ/.test(modal), 'the shell draws no ⓘ');
  assert.truthy(/if \(!cards\) \{ choose\(a\); return; \}/.test(modal), 'word buttons still act on a tap');
  assert.truthy(/selected = a;\s*\n\s*for \(const other of row\.children\) other\.style\.outline = other === b \? `2px solid \$\{accent\}` : '';\s*\n\s*infoLine\.innerHTML = a\.info \|\| '';/.test(modal),
    'a tap on a card selects it: outline and its line, nothing paid');
  assert.truthy(/take\._setEnabled\(false\);/.test(modal), 'Take starts disabled');
  assert.truthy(/if \(selected\) choose\(selected\);/.test(modal), 'and pays the selected card only');
  assert.truthy(/infoLine\.innerHTML = `<span style="opacity:\.6">\$\{pickHint\}<\/span>`;/.test(modal), 'the hint sits on the line until a tap');
});

// app.js can't load headlessly, so the wiring AROUND those two methods — that
// the pick is what pays, and that the modal offering it can't be dismissed
// without choosing — is pinned as source text.
test('trail prize: the payout hangs off the button, not the offer', () => {
  const app = SCENE_SRC;
  const at = app.indexOf('_fireTrailPrize(n, onDismiss) {');
  assert.gt(at, 0, 'found the prize path');
  const body = app.slice(at, app.indexOf('\n  _trailChoiceLabel', at));
  // The pick itself is its own method (_offerTreasurePick), so the button
  // wiring is pinned there.
  assert.truthy(/this\._offerTreasurePick\(\{/.test(body), 'the choice opens the shared pick');
  const pat = app.indexOf('\n  _offerTreasurePick({');
  const pick = app.slice(pat, app.indexOf('\n  }\n', pat));
  assert.truthy(/actions: choices\.map\(/.test(pick), 'the choice opens as an actions modal');
  assert.truthy(/onClick: \(\) => \{\s*\n\s*const card = this\._claimTrailReward\(reward, \{ deferBookRead: true \}\);/.test(pick),
    'and each option only pays when its own button is clicked');
  assert.truthy(/Choose one gift/.test(pick), 'the offer names itself as a pick of one');
  // The modal shell gives an actions dialog no tap-to-dismiss, so a stray tap
  // can't drop the prize — pin that the offer really is the actions variant.
  // The header: the survivors' thanks, one constant for all three shapes of
  // the ceremony, with the count it paid at on the pick's flavour line.
  assert.truthy(/const TRAIL_PRIZE_HEADER = 'Thank you for repairing the roads!';/.test(app),
    'the header constant');
  assert.truthy(/const header = n === 1 \? 'The survivors are watching' : TRAIL_PRIZE_HEADER;/.test(body), 'the first reward introduces survivors; later rewards thank the player');
  assert.eq((body.match(/header,/g) || []).length, 3, 'all three shapes carry the header');
  assert.falsy(/sub: 'Your neighbours offer/.test(body), 'no flavour line under the pick: header, row, line, button');
  assert.falsy(/\$\{walked\}|\$\{next\}/.test(body), 'the ceremony does not duplicate road counters');

});

test('trail prize: the first row is exactly the three Wood starting weapons', () => {
  const row = Trail.firstWeaponChoices();
  assert.eq(row.map(r => r.slot).join(','), 'sword,bow,staff');
  assert.eq(row.length, 3);
  for (const reward of row) {
    assert.eq(reward.kind, 'relic'); assert.eq(reward.tier, 1);
    assert.truthy(reward.starterWeapon);
  }
  row[0].tier = 7;
  assert.eq(Trail.firstWeaponChoices()[0].tier, 1, 'offers are fresh records');
});

test('trail prize: each first weapon choice grants only that weapon and persists one claim', () => {
  for (const reward of Trail.firstWeaponChoices()) {
    const s = scene(); s.save.trail = { firstWeaponPending: true, prizes: 1 };
    const card = s._claimTrailReward(reward);
    assert.truthy(card);
    assert.eq(Object.keys(s.save.relics).join(','), reward.slot);
    assert.eq(s.save.relics[reward.slot].tier, 1);
    assert.eq(s.save.activeWeapon, reward.slot);
    assert.truthy(s.save.trail.firstWeaponClaimed);
    assert.falsy(s.save.trail.firstWeaponPending);
    s.save = JSON.parse(JSON.stringify(s.save));
    assert.eq(s._claimTrailReward(Trail.firstWeaponChoices()[0]), null, 'reloaded choice cannot pay twice');
  }
});

test('trail prize: a saved first weapon choice recovers once and waits for introductions', () => {
  const resume = liftSceneMethod('_resumeFirstWeaponPrize');
  const oldReady = Quests.starterIntroductionsReady;
  let ready = false;
  Quests.starterIntroductionsReady = () => ready;
  try {
    let queued = [], fired = 0;
    const s = { save: { trail: { prizes: 1, firstWeaponPending: true } },
      _enqueueCeremony(kind, open, options) { queued.push({ open, ...options }); },
      _fireTrailPrize(n) { assert.eq(n, 1); fired++; } };
    resume.call(s); resume.call(s);
    assert.eq(queued.length, 1, 'repeated update ticks queue one offer');
    assert.truthy(queued[0].hold());
    ready = true;
    assert.falsy(queued[0].hold(), 'arrival releases the choice without another road repair');
    queued[0].open(() => {});
    assert.eq(fired, 1);
    s.save = JSON.parse(JSON.stringify(s.save));
    delete s._firstWeaponQueued; queued = [];
    resume.call(s);
    assert.eq(queued.length, 1, 'reload reconstructs earned but unclaimed choice');
    s.save.trail.firstWeaponClaimed = true; delete s._firstWeaponQueued; queued = [];
    resume.call(s);
    assert.eq(queued.length, 0, 'claimed choices do not return');
    s.save.trail = { prizes: 4 }; resume.call(s);
    assert.eq(queued.length, 0, 'legacy paid first prizes are not granted again');
  } finally { Quests.starterIntroductionsReady = oldReady; }
});

test('trail prize: selecting an already better first weapon preserves it and equips it', () => {
  const s = scene();
  s.save.relics.sword = { tier: 3 }; s.save.activeWeapon = null;
  s._claimTrailReward(Trail.firstWeaponChoices()[0]);
  assert.eq(s.save.relics.sword.tier, 3);
  assert.eq(s.save.activeWeapon, 'sword');
});

test('trail prize: the ceremony rolls the ROAD pool, and rung one skips the roll', () => {
  const app = SCENE_SRC;
  const at = app.indexOf('_fireTrailPrize(n, onDismiss) {');
  const body = app.slice(at, app.indexOf('\n  _trailChoiceLabel', at));
  assert.truthy(/pickReward\(Trail\.PRIZE_CONTEXT, this\.save, undefined,\s*\{ rollBonus: bonus, classes, classMaxTier: \{ boots: bootsCap, gear: bootsCap \},\s*classFallbacks: \{ boots: 'magic', gear: 'magic' \} \}\)/.test(body),
    'the pool is trail.js\'s, never a chest context named here, one card group at a time');
  assert.falsy(/chest:lowtier/.test(body), 'the ladder no longer borrows the lowtier chest curve');
  assert.truthy(/const fixed = Trail\.fixedPrize\(n, this\.save\);/.test(body),
    'a fixed rung is asked for first');
  assert.truthy(/fixed\?\.sole \? \[fixed\] : Trail\.rollCardRow\(rollFor, fixed \? \[fixed\] : \[\]\)/.test(body),
    'rung one takes its card in the rolled row; a sole rung stands alone');
});

test('trail prize: rung five is the Wood Serpent Idol, alone, and nowhere else', () => {
  const p = Trail.fixedPrize(5);
  assert.eq(p.id, 'wood_serpent_idol');
  assert.eq(p.tier, 1, 'the ladder\'s first rung');
  assert.eq(p.qty, 1);
  assert.truthy(p.sole, 'offered alone: it cannot be picked past');
  assert.eq(Trail.fixedPrize(1), null, 'the first weapon row is separate from later fixed rewards');
  for (const n of [2, 4, 8]) assert.eq(Trail.fixedPrize(n), null);
  assert.truthy(ITEM_BY_ID.wood_serpent_idol.findOnly && !ITEM_BY_ID.wood_serpent_idol.progressionOnly, 'a scarce find elsewhere, never a ware');
  Trail.fixedPrize(5).qty = 9;
  assert.eq(Trail.fixedPrize(5).qty, 1, 'callers get a copy');
});

test('trail prize: first row bypasses mixed road prizes and grants nothing before selection', () => {
  const fire = liftSceneMethod('_fireTrailPrize');
  let offered;
  const s = scene({ _offerTreasurePick(options) { offered = options; } });
  fire.call(s, 1, () => {});
  assert.eq(offered.choices.map(r => r.slot).join(','), 'sword,bow,staff');
  assert.eq(Object.keys(s.save.relics).length, 0);
  assert.eq(s.taken.length, 0);
});

test('trail prize: story hint leaves the next threshold to the road counter', () => {
  assert.eq(Trail.readout({ metres: 0, prizes: 1 }).target, Trail.goalFor(1),
    'the road counter retains the exact next goal');
});

test('trail counter: the street reads Trail.readout of the bank, not raw progress', () => {
  const app = SCENE_SRC;
  const at = app.indexOf('  _bankStreetMetres(addedM, at, now, opts) {');
  assert.gt(at, 0, 'found the bank');
  const body = app.slice(at, app.indexOf('\n  }\n', at));
  assert.truthy(/const label = Trail\.readout\(out(?:, [^)]+)?\)\.label;/.test(body)
    && /this\._afterRestoreBeat\(\(\) => this\._toast\(label, \{/.test(body),
    'the paying sweep reads the completed goal, full — and through the one formatter (a beat later)');
  assert.falsy(/Trail\.progress\(/.test(body), 'raw progress is not what the street shows');
});
})();
// ── The counter lands ON the street ───────────────────────────────────────
// The "N/M m" is drawn over the stretch that just came back, in the colour a
// restored street is made of. The seating (_worldToastAt) is lifted out of
// app.js and run for real, because it is a PROJECTION — the thing a peek drag breaks when
// someone measures it off the player instead of the camera anchor.
(() => {
const { _worldToastAt, _cellToastAt } = __trailCounter;
const near = (a, b, eps, m) => assert.inRange(a, b - eps, b + eps, m);

// Same shape as peek_drag.test.js's scene — round numbers, shipping cellM.
const counterScene = (over) => Object.assign({
  startWorldM: { x: 10000, y: 20000 },
  mPerPx: 10,
  originPx: { x: 1000, y: 2000 },
  cellsPerTile: 51,
  cellM: 7,
  playerM: { x: 0, y: 0 },
  peekM: { x: 0, y: 0 },
  viewCenterX: 176,
  viewCenterY: 200,
  worldMetersToScreen(wmx, wmy) { return worldMetersToScreen(this, wmx, wmy); },
  _worldToastAt,
  _cellToastAt,
}, over || {});

test('street counter: it sits on the stretch, lifted clear of the carriageway', () => {
  const s = counterScene();
  // A point 30 m east and 12 m south of where the world starts — an arbitrary
  // place ALONG A WAY, not a cell centre: that is the whole point of the world
  // seating, since a restored stretch ends where the dwell ended.
  const wx = s.startWorldM.x + 30, wy = s.startWorldM.y + 12;
  const out = s._worldToastAt(wx, wy, STREET_COUNTER_LIFT_PX);
  const at = worldMetersToScreen(s, wx, wy);
  assert.eq(out.x, Math.round(at.x), 'horizontally on the stretch');
  // The note tier hangs its text from `y`, so the number sits ABOVE the
  // carriageway rather than across it — about half a cell up, never a whole one.
  assert.lt(out.y, at.y, 'above the street');
  near(at.y - out.y, CELL_PX * 0.6, CELL_PX * 0.25, 'by about half a cell');
});

test('street counter: a peek moves the number with the street, not with the player', () => {
  // The QC rule that keeps biting: a draw pass measured off the body tears its
  // layer off the ground under a peek drag. The counter is drawn AT a world
  // point, so it must slide with the ground exactly as the band under it does.
  const s = counterScene();
  const wx = s.startWorldM.x + 30, wy = s.startWorldM.y + 12;
  const before = s._worldToastAt(wx, wy, STREET_COUNTER_LIFT_PX);
  s.peekM = { x: 3 * s.cellM, y: 0 };      // camera three cells east
  const after = s._worldToastAt(wx, wy, STREET_COUNTER_LIFT_PX);
  near(before.x - after.x, 3 * CELL_PX, 1, 'the street slid three cells west on screen');
  assert.eq(before.y, after.y, 'and not vertically');
});

test('street counter: an unprojectable point falls back to the centred toast', () => {
  // A sweep before the camera exists, or a headless scene: an empty options
  // object is the toast's own default, which is where the counter used to pop.
  const s = counterScene({ startWorldM: null });
  assert.eq(Object.keys(s._worldToastAt(4, 4, 10)).length, 0, 'no override');
  const ok = counterScene();
  assert.eq(Object.keys(ok._worldToastAt(NaN, 4, 10)).length, 0, 'no point, no override');
  assert.eq(Object.keys(ok._cellToastAt(null, null, 10)).length, 0, 'nor a missing cell');
});

test('street counter: the number wears the restored street\'s own ink', () => {
  // One constant, three readers: the chips and the sparks a restoration throws
  // (particles.js) and the number counting it are all UI_STREET_INK, so the
  // debris and the figure over it can never end up different colours. Pinned
  // as source text — app.js needs Phaser and can't load headlessly.
  assert.eq(typeof UI_TRAIL_LIT, 'undefined', 'and the lit-pebble violet is gone');
  assert.truthy(/color: UI_STREET_INK,\s*\n\s*\.\.\.\(at \? this\._worldToastAt\(/.test(SCENE_SRC),
    'the counter is drawn in it, on the stretch');
  assert.falsy(/`\$\{pos\}\/\$\{target\}`, \{ tier: 'note', color: UI_TREASURE_INK \}/
    .test(SCENE_SRC), 'the old centred treasure-ink toast is gone');
});
})();

// ── A STREET has to be IN SIGHT, and the walk home doesn't count ──────────
// A stretch of road comes back by SIGHT, not by clipping the edge of the
// bubble in passing: it must sit inside the lit reach, CONTINUOUSLY, for
// PATH_STONE_DWELL_MS. Two things fall out of that and both are pinned here —
// leaving the reach restarts the clock from zero, and the auto-walk home (the
// character walking ITSELF back to the GPS fix) earns no sight at all, because
// that is the game moving the body rather than the player looking at anything.
//
// The whole sweep is lifted out of app.js and run for real against the
// shipping reach maths (coords.js) and the shipping interval algebra
// (streets.js), over a synthetic MVT transportation layer — so a rule that
// drifts here is a rule that drifted in the game.
(() => {
const SW = __trailCounter;
const N = 51;
const CELL_M = 7;
const TILE_EDGE_M = N * CELL_M;              // 357 m — one tile, 51 cells of 7 m
const EXTENT = 4096;
// The projection and the cell grid have to AGREE, exactly as they do in the
// game: cellPxSize × mPerPx is cellM there (tileEdgeM / cellsPerEdge), so the
// stub derives mPerPx from the same identity rather than picking a number.
const M_PER_PX = CELL_M * N / WorldGen.TILE_PX;
// The player stands at the centre of cell (25, 25).
const MID_M = 25.5 * CELL_M;

// ONE straight way, right across the tile through the player's row, as MVT
// integers. Arclength along it IS its x in metres, which is what makes the
// expected intervals readable.
const straightWay = () => ({
  id: 7, type: 2, tags: { class: 'minor' },
  geom: [[{ x: 0, y: EXTENT / 2 }, { x: EXTENT, y: EXTENT / 2 }]],
});

const sweepScene = (over) => Object.assign({
  depth: 0,
  save: { energy: 10, reachUpgrades: 0 },
  cellM: CELL_M,
  cellsPerTile: N,
  mPerPx: M_PER_PX,
  originPx: { x: 0, y: 0 },
  startWorldM: { x: 0, y: 0 },
  feetOffsetM: 0,
  playerM: { x: MID_M, y: MID_M },
  peekM: { x: 0, y: 0 },
  // A GPS fix under the feet: walked there, so the ladder pays in full
  // (app.js _roadMetresMul — the stick's share is its own test).
  gpsM: { x: MID_M, y: MID_M },
  toasts: [],
  _toast(text, opts) { this.toasts.push({ text, opts }); },
  // A prize is a `prize` ceremony (the queue is lifted with the sweep): the
  // ceremony itself is stubbed and counted.
  drained: 0, prizes: [],
  _fireTrailPrize(n, done) { this.drained += 1; this.prizes.push(n); done(); },
  // The one-time first-repair dialog (app.js _showTrailIntro → showMessageModal).
  // Recorded and dismissed straight away, so the sweep's prize queue drains
  // through the same path it does in the game.
  intros: [],
  showMessageModal(o) { this.intros.push(o); if (typeof o.onDismiss === 'function') o.onDismiss(); },
  // The BLAST (app.js _blastAt) the sweep fires: the real method, with only
  // its particle half stubbed, so the test reads what the sweep actually threw
  // and where.
  bursts: [],
  _burstAtWorld(kind, wmx, wmy, opts) { this.bursts.push({ kind, wmx, wmy, opts }); return 1; },
  ...SW,
  _offerRoadRepair: liftSceneMethod('_offerRoadRepair'),
}, over || {}, {
  // Existing restoration tests exercise an already-started legacy save that
  // carries the Engineer's Ring — the automatic sweep is the ring's.
  save: { streetsEpoch: 1, energy: 10, reachUpgrades: 0, inv: [{ id: 'engineer_ring', count: 1 }],
    starter: { sequence: 'first-neighbour', step: STARTER_CHAIN.length, chickenArrived: true }, ...over?.save },
});

// Run `fn` with the clock frozen, over a tile carrying one transportation way.
const withStreet = (fn, feature) => {
  const key = WorldGen.tileKey(0, 0);
  WorldGen.tileCache.set(key, {
    cellsPerEdge: N,
    tileEdgeM: TILE_EDGE_M,
    layers: [{
      name: 'transportation', extent: EXTENT,
      features: [feature || straightWay()],
    }],
  });
  const realNow = Date.now;
  let t = 1e12;
  Date.now = () => t;
  try { return fn({ at: (ms) => { t = 1e12 + ms; }, tileKey: key }); }
  finally { Date.now = realNow; WorldGen.tileCache.delete(key); }
};

// Total metres of street restored in the save, however many lines it spans.
const restoredM = (s) => {
  let sum = 0;
  for (const tile of Object.values(s.save.streets || {})) {
    for (const flat of Object.values(tile)) sum += Streets.totalM(Streets.unflatten(flat));
  }
  return sum;
};
const restoredIvs = (s, tileKey) => {
  const tile = (s.save.streets || {})[tileKey] || {};
  return Object.values(tile).map((flat) => Streets.unflatten(flat));
};

test('streets: fresh saves repair nothing at startup or while following GPS/body movement', () => {
  withStreet(clock => {
    const s = sweepScene({ save: { streetsEpoch: 0 } });
    for (const [time, x] of [[0, MID_M], [5000, MID_M], [10000, MID_M + CELL_M * 5], [15000, MID_M + CELL_M * 5]]) {
      s.playerM.x = x; s.gpsM.x = x;
      clock.at(time); s._sweepStreets();
    }
    assert.eq(restoredM(s), 0, 'no road intervals were written');
    assert.eq(s.toasts.length, 0, 'no reward metres were banked');
    assert.eq(s.intros.length, 0, 'no unsolicited repair story');
    assert.falsy(s._streetSight, 'no dwell accumulated before consent');
  });
});

test('streets: No leaves repair disabled; Yes opens the story immediately and enables the sweep', () => {
  withStreet(clock => {
    const s = sweepScene({ save: { streetsEpoch: 0 } }), decisions = [];
    s.showConfirmModal = decision => decisions.push(decision);
    assert.truthy(s._offerRoadRepair());
    assert.eq(decisions[0].body, 'Road is in disrepair. Fix it?');
    assert.eq(decisions[0].acceptLabel, 'Yes'); assert.eq(decisions[0].cancelLabel, 'No');
    decisions[0].onCancel?.();
    clock.at(10000); s._sweepStreets();
    assert.eq(restoredM(s), 0); assert.falsy(Trail.repairEnabled(s.save));
    assert.truthy(s._offerRoadRepair(), 'a later tap asks again');
    decisions[1].onAccept();
    assert.truthy(Trail.repairEnabled(s.save));
    assert.truthy(Trail.repairEnabled(JSON.parse(JSON.stringify(s.save))), 'consent survives reload');
    assert.eq(s.intros.length, 1, 'Yes opens the story before any dwell or metres');
    assert.eq(s.intros[0].title, TRAIL_INTRO_TITLE); assert.eq(s.intros[0].art, 'road_repair');
    assert.eq(restoredM(s), 0, 'repair still uses the normal dwell');
    clock.at(10000 + PATH_STONE_DWELL_MS); s._sweepStreets();
    assert.gt(restoredM(s), 0, 'the normal automatic sweep repairs after consent');
    decisions[1].onAccept();
    assert.falsy(s._offerRoadRepair()); assert.eq(s.intros.length, 1, 'no duplicate introduction');
  });
});

test('streets: accepting the first road tap shows the repair before the introduction', () => {
  withStreet(() => {
    const s = sweepScene({ save: { streetsEpoch: 0 },
      _streetLampsForTile: __streetLampPasses._streetLampsForTile });
    let decision, finish;
    s.showConfirmModal = modal => { decision = modal; };
    s._runRepairAnimation = (kind, duration, draw, done) => { finish = done; };
    const hit = s._roadSectionAt(MID_M, TILE_EDGE_M / 2);
    s._offerRoadRepair(hit);
    decision.onAccept();
    s._sweepStreets();
    assert.eq(s.intros.length, 0);
    assert.eq(restoredM(s), 0);
    finish();
    assert.eq(s.intros.length, 1);
    assert.truthy(Trail.repairEnabled(s.save));
    assert.inRange(restoredM(s), 99.99, 100.01);
  });
});

test("streets: without the Engineer's Ring the sweep mends nothing, however long the dwell", () => {
  withStreet(clock => {
    const s = sweepScene();
    s.save.inv = [];
    for (const t of [0, PATH_STONE_DWELL_MS, 10 * PATH_STONE_DWELL_MS]) { clock.at(t); s._sweepStreets(); }
    assert.eq(restoredM(s), 0, 'no automatic repair');
    assert.falsy(s._streetSight && s._streetSight.keys().length, 'no dwell accumulates');
    s.save.inv = [{ id: 'engineer_ring', count: 1 }];
    clock.at(20 * PATH_STONE_DWELL_MS); s._sweepStreets();
    clock.at(21 * PATH_STONE_DWELL_MS); s._sweepStreets();
    assert.gt(restoredM(s), 0, 'carried, the sweep repairs again');
  });
});

test('streets: a road tap mends exactly its 100 m section and banks it', () => {
  withStreet(clock => {
    const s = sweepScene({ _streetLampsForTile: __streetLampPasses._streetLampsForTile,
      flashes: [], flash(t) { this.flashes.push(t); } });
    s.save.inv = [];
    const hit = s._roadSectionAt(MID_M, TILE_EDGE_M / 2);
    assert.truthy(hit, 'the tap is on the band');
    assert.eq(JSON.stringify(hit.section.map(iv => iv.map(Math.round))), '[[100,200]]', 'the fixed 100 m rung under the tap');
    assert.eq(JSON.stringify(hit.todo), JSON.stringify(hit.section), 'all of it still dilapidated');
    assert.falsy(s._roadSectionAt(MID_M, TILE_EDGE_M / 2 + 20), 'well off the band: no section');
    let finish;
    s._runRepairAnimation = (kind, duration, draw, done) => { finish = done; };
    assert.truthy(s._tapRoadSection(hit));
    assert.eq(restoredM(s), 0, 'still dilapidated while hammering');
    finish();
    assert.inRange(restoredM(s), 100 - 1e-6, 100 + 1e-6, 'exactly the section');
    assert.inRange(s.save.trail.metres, 100 - 1e-6, 100 + 1e-6, 'banked in full on the ladder');
    const again = s._roadSectionAt(MID_M, TILE_EDGE_M / 2);
    assert.eq(again.todo.length, 0, 'mended');
    clock.at(1000);
    s._tapRoadSection(again);
    assert.inRange(s.save.trail.metres, 100 - 1e-6, 100.01, 'a second tap never re-pays the repair (only a second of lamp fade)');
    const next = s._roadSectionAt(MID_M + 100, TILE_EDGE_M / 2);
    assert.eq(Math.round(next.section[0][0]), 200, 'the neighbouring rung is its own section');
  });
});

test('streets: legacy progress retains automatic repair without a new save flag', () => {
  for (const save of [{ trail: { greeted: true } }, { trail: { metres: 1 } }, { trail: { prizes: 1 } }, { streetsEpoch: 1 }]) {
    assert.truthy(Trail.repairEnabled(save));
  }
  assert.falsy(Trail.repairEnabled({ trail: { greeted: false, metres: 0, prizes: 0 }, streetsEpoch: 0 }));
});

test('streets: a stretch seen for less than two seconds is not rebuilt', () => {
  withStreet((clock) => {
    const s = sweepScene();
    clock.at(0);                       s._sweepStreets();
    clock.at(PATH_STONE_DWELL_MS - 1); s._sweepStreets();
    assert.eq(restoredM(s), 0, 'still derelict a millisecond short');
    assert.eq(s.toasts.length, 0, 'and nothing banked');
  });
});

test('streets: two seconds in the bubble and the stretch in reach comes back', () => {
  withStreet((clock, ) => {
    const s = sweepScene();
    clock.at(0);                   s._sweepStreets();
    clock.at(PATH_STONE_DWELL_MS); s._sweepStreets();
    const got = restoredM(s);
    assert.gt(got, 0, 'the reach really does cover some street');
    // EXACTLY the cells the lit reach area covers, no more: the reach is
    // 2.5 cells + 1 m, overlapping cells 23..27 on the player's row — five
    // cells, 35 m — and the arclength along this way IS its x in metres.
    const iv = restoredIvs(s, WorldGen.tileKey(0, 0));
    assert.eq(iv.length, 1, 'one line, one row in the save');
    assert.eq(iv[0].length, 1, 'and one unbroken stretch of it');
    const [a, b] = iv[0][0];
    assert.inRange(a, 23 * CELL_M - 0.01, 23 * CELL_M + 0.01, 'starts at the western rim cell');
    assert.inRange(b, 28 * CELL_M - 0.01, 28 * CELL_M + 0.01, 'and ends at the eastern one');
    assert.inRange(got, 35 - 0.01, 35 + 0.01, 'five partially or fully lit cells of street');
    // Every restored metre is inside the lit reach, measured the way the
    // outline is: no metre may come back that the player could not have
    // touched.
    const reachM = reachRadiusM(s);
    const p = playerReachCell(s);
    assert.lte(Math.abs(b - MID_M), reachM + CELL_M, 'nothing past the bubble');
    assert.truthy(cellInReach(s, p.cellIX + 2, p.cellIY), 'the rim cell is in reach');
    assert.falsy(cellInReach(s, p.cellIX + 3, p.cellIY), 'the one past it is not');

    // The ladder banked exactly what came back.
    assert.inRange(s.save.trail.metres, got - 0.01, got + 0.01, 'the metres are the ladder');
    assert.eq(s.toasts.length, 1, 'one counter for the whole step, not one per piece');
    assert.eq(s.toasts[0].text, Trail.progress(s.save.trail.metres, 0).label, 'reading the walk');
    assert.eq(s.toasts[0].opts.color, UI_STREET_INK, 'in the street ink');
    assert.eq(s.toasts[0].opts.tier, 'note');

    // ONE blast for the step — chips, sparks, the gathering setts and the
    // lightmap flash — at a point ON the way, not at the player and not at a
    // cell centre.
    const chips = s.bursts.filter((x) => x.kind === 'stone');
    const sparks = s.bursts.filter((x) => x.kind === 'trailspark');
    const gather = s.bursts.filter((x) => x.kind === 'stonegather');
    assert.eq(chips.length, 1, 'one chip burst per sweep');
    assert.eq(sparks.length, 1, 'one spark ring per sweep');
    assert.eq(gather.length, 1, 'one gather per sweep — the setts pulling back together');
    assert.eq(s.bursts.length, 3, 'nothing else');
    assert.eq((s._blasts || []).length, 1, 'and one lightmap flash');
    assert.eq(s._blasts[0].radiusCells, BLAST_STONE_R_CELLS, 'a restoration\'s own width');
    assert.eq(s._blasts[0].durationMs, STREET_SHINE_MS,
      'the flash runs on the shine\'s own (longer) clock, not the generic default');
    assert.eq(chips[0].wmx, s._blasts[0].wmx, 'the chips and the flash share the point');
    assert.eq(chips[0].wmy, s._blasts[0].wmy);
    assert.eq(gather[0].wmx, s._blasts[0].wmx, 'the gather converges on the same point');
    assert.eq(gather[0].wmy, s._blasts[0].wmy);
    assert.inRange(chips[0].wmx, a, b, 'which sits on the stretch that came back');
    assert.inRange(chips[0].wmy, MID_M - 0.01, MID_M + 0.01, 'on the way itself');

    // Standing there longer restores nothing more — the stretch is spent.
    clock.at(PATH_STONE_DWELL_MS * 5); s._sweepStreets();
    assert.inRange(restoredM(s), got - 0.01, got + 0.01, 'a rebuilt street stays rebuilt');
    assert.eq(s.toasts.length, 1, 'and banks nothing twice');
  });
});

test('streets: reach rescans reuse the tile line catalogue and bounds', () => {
  let farReads = 0;
  const watched = (x, y, count) => new Proxy({ x, y }, {
    get(target, key) {
      if (key === 'x' || key === 'y') count();
      return target[key];
    },
  });
  const feature = straightWay();
  feature.geom.push([
    watched(0, 0, () => { farReads++; }),
    watched(EXTENT / 2, 0, () => { farReads++; }),
    watched(EXTENT, 0, () => { farReads++; }),
  ]);
  withStreet((clock) => {
    const s = sweepScene();
    clock.at(0); s._sweepStreets();
    const entry = WorldGen.tileCache.get(clock.tileKey);
    const catalogue = entry._streetReachLines;
    const firstReads = farReads;
    assert.eq(catalogue.length, 2, 'the entry catalogues both eligible lines once');
    assert.gt(firstReads, 0, 'the first scan derives the far line bounds');

    // Force another reach-cell scan. The far line fails the cached bbox, so
    // neither the catalogue nor its vertices should be touched again.
    s.playerM.x += CELL_M;
    clock.at(1); s._sweepStreets();
    assert.eq(entry._streetReachLines, catalogue, 'the next cell reuses the catalogue object');
    assert.eq(farReads, firstReads, 'the next cell does not reread far vertices');

    // Sandbox and a tile rebuild replace `layers`. Object identity is the
    // invalidation epoch, so the new decoded feature derives fresh bounds.
    let rebuiltReads = 0;
    const rebuilt = straightWay();
    rebuilt.geom.push([
      watched(0, 0, () => { rebuiltReads++; }),
      watched(EXTENT, 0, () => { rebuiltReads++; }),
    ]);
    entry.layers = [{ name: 'transportation', extent: EXTENT, features: [rebuilt] }];
    s.playerM.x += CELL_M;
    clock.at(2); s._sweepStreets();
    assert.truthy(entry._streetReachLines !== catalogue, 'replacement layers rebuild the catalogue');
    assert.gt(rebuiltReads, 0, 'replacement geometry derives fresh bounds');
  }, feature);
});

test('streets: a distant neighbour tile is rejected before its catalogue builds', () => {
  let reads = 0;
  const watched = (x, y) => new Proxy({ x, y }, {
    get(target, key) {
      if (key === 'x' || key === 'y') reads++;
      return target[key];
    },
  });
  const neighbourKey = WorldGen.tileKey(1, 0);
  const neighbour = {
    cellsPerEdge: N,
    tileEdgeM: TILE_EDGE_M,
    layers: [{ name: 'transportation', extent: EXTENT, features: [{
      id: 88, type: 2, tags: { class: 'minor' },
      geom: [[watched(0, EXTENT / 2), watched(EXTENT, EXTENT / 2)]],
    }] }],
  };
  WorldGen.tileCache.set(neighbourKey, neighbour);
  try {
    withStreet((clock) => {
      const s = sweepScene();
      clock.at(0); s._sweepStreets();
      assert.eq(reads, 0, 'the out-of-reach tile never walks a vertex');
      assert.eq(neighbour._streetReachLines, undefined, 'nor allocates a line catalogue');
    });
  } finally {
    WorldGen.tileCache.delete(neighbourKey);
  }
});

test('streets: a peek drag does not widen the sweep', () => {
  // The camera rule, both directions: a reach test moved onto the anchor would
  // let a peek rebuild three cells further than the arm reaches.
  const runOne = (peek) => withStreet((clock) => {
    const s = sweepScene({ peekM: peek });
    clock.at(0);                   s._sweepStreets();
    clock.at(PATH_STONE_DWELL_MS); s._sweepStreets();
    return restoredM(s);
  });
  const plain = runOne({ x: 0, y: 0 });
  const peeked = runOne({ x: 3 * CELL_M, y: 0 });
  assert.gt(plain, 0, 'the plain sweep restored something');
  assert.eq(peeked, plain, 'and a three-cell peek restores exactly the same metres');
  assert.truthy(/const p = playerReachCell\(this\);/.test(SCENE_SRC),
    'the sweep measures from the reach cell');
  const scan = SCENE_SRC.slice(SCENE_SRC.indexOf('  _rescanStreets(p, reachM, now, sight) {'));
  assert.falsy(/peekM|viewAnchor/.test(scan.slice(0, scan.indexOf('\n  }\n'))),
    'and the scan never reads the camera anchor');
});

test('streets: leaving the bubble restarts the clock from zero', () => {
  withStreet((clock) => {
    const s = sweepScene();
    clock.at(0);    s._sweepStreets();
    // Walk well clear along the way, then come back: the stretch by the start
    // is new again.
    clock.at(1500); s.playerM.x += 12 * CELL_M; s._sweepStreets();
    clock.at(1600); s.playerM.x -= 12 * CELL_M; s._sweepStreets();
    clock.at(PATH_STONE_DWELL_MS); s._sweepStreets();
    assert.eq(restoredM(s), 0, 'the first look bought nothing');
    clock.at(1600 + PATH_STONE_DWELL_MS); s._sweepStreets();
    assert.gt(restoredM(s), 0, 'the dwell from the RETURN, not from the first glimpse');
  });
});

test('streets: the auto-walk home earns none of it', () => {
  withStreet((clock) => {
    const s = sweepScene({ _driftingHome: true });
    clock.at(0);                       s._sweepStreets();
    clock.at(PATH_STONE_DWELL_MS * 3); s._sweepStreets();
    assert.eq(restoredM(s), 0, 'a character walking itself home rebuilds nothing');
    assert.eq(s.toasts.length, 0, 'and banks nothing');
  });
});

test('streets: a drift home mid-watch drops the clock it was holding', () => {
  withStreet((clock) => {
    const s = sweepScene();
    clock.at(0);    s._sweepStreets();
    // One frame of the walk home, then the player takes over again.
    clock.at(1900); s._driftingHome = true;  s._sweepStreets();
    clock.at(1901); s._driftingHome = false; s._sweepStreets();
    clock.at(PATH_STONE_DWELL_MS); s._sweepStreets();
    assert.eq(restoredM(s), 0, 'the interrupted watch bought nothing');
    clock.at(1901 + PATH_STONE_DWELL_MS); s._sweepStreets();
    assert.gt(restoredM(s), 0, 'the clock restarted when the player did');
  });
});

test('streets: no light, no watch — a cave and a flat battery rebuild nothing', () => {
  withStreet((clock) => {
    for (const over of [{ depth: 2 }, { save: { energy: 0, reachUpgrades: 0 } }]) {
      const s = sweepScene(over);
      clock.at(0);                       s._sweepStreets();
      clock.at(PATH_STONE_DWELL_MS * 2); s._sweepStreets();
      assert.eq(restoredM(s), 0, 'nothing rebuilt');
      assert.eq(s._streetSweepKey, null, 'and no watch list left behind');
      assert.eq(s._streetLines, null);
    }
  });
});

test('streets: rail is never rebuilt, and neither is a parking aisle', () => {
  // A parking aisle is not a street at all (WorldGen.isParkingAisle): no
  // band to rebuild, no metres to pay. A railway is not a street to rebuild
  // either.
  const run = (cls) => withStreet((clock) => {
    const s = sweepScene();
    clock.at(0);                   s._sweepStreets();
    clock.at(PATH_STONE_DWELL_MS); s._sweepStreets();
    return restoredM(s);
  }, { id: 9, type: 2, tags: { class: cls, service: 'parking_aisle' }, geom: straightWay().geom });
  assert.eq(run('rail'), 0, 'a railway is left alone');
  assert.eq(run('transit'), 0, 'and so is a tramway');
  assert.eq(run('service'), 0, 'and so is a parking aisle');
});

test('streets: only the tile SQUARE is ever paid for', () => {
  // MVT geometry runs past the tile edge into the buffer, and the same metres
  // come back inside the neighbour tile's copy of the way. Restoring buffer
  // metres would pay twice for every way that crosses a tile edge.
  const buffered = {
    id: 11, type: 2, tags: { class: 'minor' },
    // Starts a quarter-tile OUTSIDE the square (negative x) and runs east.
    geom: [[{ x: -EXTENT / 4, y: EXTENT / 2 }, { x: EXTENT, y: EXTENT / 2 }]],
  };
  withStreet((clock) => {
    const s = sweepScene({ playerM: { x: 1.5 * CELL_M, y: MID_M } });
    clock.at(0);                   s._sweepStreets();
    clock.at(PATH_STONE_DWELL_MS); s._sweepStreets();
    const iv = restoredIvs(s, WorldGen.tileKey(0, 0))[0];
    assert.truthy(iv && iv.length, 'the near end of the way came back');
    // Arclength is measured from the line's FIRST vertex, which is a quarter
    // tile west of the square, so nothing under that offset may be restored.
    const buffer = EXTENT / 4 * (TILE_EDGE_M / EXTENT);
    assert.gte(iv[0][0], buffer - 0.01, 'not one metre of the buffer');
  }, buffered);
});

test('streets: the prize fires at two hundred metres, wherever they were restored', () => {
  withStreet((clock) => {
    // 180 m already banked: one sweep of the 35 m in reach carries it past the
    // first goal, which is what the ceremony queue is for.
    const s = sweepScene({ save: { energy: 10, reachUpgrades: 0, trail: { metres: 180, prizes: 0 } } });
    clock.at(0);                   s._sweepStreets();
    clock.at(PATH_STONE_DWELL_MS); s._sweepStreets();
    assert.eq(s.save.trail.prizes, 1, 'the first prize is won');
    assert.eq(s._ceremonies.filter((c) => c.kind === 'prize').length, 1, 'one ceremony queued');
    // This save has never been greeted, so a greeting is owed and the ceremony
    // waits behind it — through the greeting's own beat (TRAIL_INTRO_DELAY_MS)
    // and out the far side on the dialog's dismiss.
    assert.eq(s.drained, 0, 'nothing drains while the greeting is still owed');
    clock.at(PATH_STONE_DWELL_MS + TRAIL_INTRO_DELAY_MS); s._sweepStreets();
    assert.eq(s.drained, 1, 'the queue is drained once, behind the dialog');
    assert.eq(s.prizes[0], 1, 'and it is the FIRST prize\'s ordinal');
    // The counter on a paying sweep reads the goal it completed, full, so the
    // street and the ceremony beside it print the same rung.
    assert.eq(s.toasts[0].text, Trail.label(Trail.GOAL_STEP_M, Trail.GOAL_STEP_M),
      'the counter reads the completed goal');
    assert.inRange(s.save.trail.metres, 14.99, 15.01, 'with the remainder carried');
  });
});

test('streets: two parallel ways come back together but pay as ONE road', () => {
  // A street and its neighbour (or its drawn pavement) both in reach: both are
  // rebuilt, but the ladder banks only the way that restored the most
  // (app.js _oneRoadPay, ONE_ROAD_WINDOW_MS).
  const off = Math.round(5 * EXTENT / TILE_EDGE_M);          // 5 m apart
  const a = straightWay();
  const b = { id: 8, type: 2, tags: { class: 'minor' },
    geom: [[{ x: 0, y: EXTENT / 2 + off }, { x: EXTENT, y: EXTENT / 2 + off }]] };
  const key = WorldGen.tileKey(0, 0);
  WorldGen.tileCache.set(key, { cellsPerEdge: N, tileEdgeM: TILE_EDGE_M,
    layers: [{ name: 'transportation', extent: EXTENT, features: [a, b] }] });
  const realNow = Date.now;
  let t = 1e12;
  Date.now = () => t;
  try {
    const s = sweepScene({ save: { energy: 10, reachUpgrades: 0, trail: { metres: 0, prizes: 0 } } });
    s._sweepStreets();
    t += PATH_STONE_DWELL_MS; s._sweepStreets();
    const len = (f) => Streets.restoredList(s.save, key, Streets.lineKey(f, 0))
      .reduce((m, iv) => m + (iv[1] - iv[0]), 0);
    const la = len(a), lb = len(b);
    assert.gt(la, 10, 'the first way is rebuilt');
    assert.gt(lb, 10, 'and so is its neighbour');
    const banked = Trail.totalMetres(s.save.trail.metres, s.save.trail.prizes);
    assert.gt(banked, 0, 'the ladder moved');
    assert.lte(banked, Math.max(la, lb) + 1e-6, 'by one way\'s metres, not both');
    // Later in the same window, the neighbour catching up pays nothing more.
    t += 10; s._sweepStreets();
    assert.lte(Trail.totalMetres(s.save.trail.metres, s.save.trail.prizes), Math.max(la, lb) + 1e-6);
  } finally { Date.now = realNow; WorldGen.tileCache.delete(key); }
});

test('streets: off the GPS the stick banks Trail.STICK_METRES_MUL of the road', () => {
  assert.eq(Trail.STICK_METRES_MUL, 0.4, 'a 60% penalty');
  const bankedFor = (over) => withStreet((clock) => {
    const s = sweepScene({ save: { energy: 10, reachUpgrades: 0, trail: { metres: 0, prizes: 0 } }, ...over });
    clock.at(0);                   s._sweepStreets();
    clock.at(PATH_STONE_DWELL_MS); s._sweepStreets();
    return s.save.trail.metres;
  });
  const walked = bankedFor({});
  const steered = bankedFor({ gpsM: { x: MID_M - 30, y: MID_M }, _manualOffsetM: { x: 30, y: 0 } });
  const noFix = bankedFor({ gpsM: null });
  assert.gt(walked, 10, 'walked there: the whole stretch');
  assert.inRange(steered, walked * 0.4 - 1e-6, walked * 0.4 + 1e-6, 'steered there: 40%');
  assert.inRange(noFix, walked * 0.4 - 1e-6, walked * 0.4 + 1e-6, 'no fix at all: 40%');
});

test('streets: the counter is throttled, but a paying sweep never waits', () => {
  // Walking along a street restores metres on nearly every frame; a number
  // redrawn sixty times a second is a flicker, not a readout. The ladder banks
  // regardless — only the toast waits.
  const s = sweepScene();
  s.save.trail = { metres: 0, prizes: 0 };
  s._bankStreetMetres(10, null, 1000);
  assert.eq(s.toasts.length, 1, 'the first step shows');
  s._bankStreetMetres(10, null, 1000 + STREET_COUNTER_MIN_MS - 1);
  assert.eq(s.toasts.length, 1, 'a step inside the window is silent');
  assert.inRange(s.save.trail.metres, 19.99, 20.01, 'but it still banked');
  s._bankStreetMetres(10, null, 1000 + STREET_COUNTER_MIN_MS);
  assert.eq(s.toasts.length, 2, 'and the next one past it shows');
  // A sweep that PAYS jumps the queue: its readout is the goal just completed,
  // which is the number the ceremony opening beside it also prints.
  s._bankStreetMetres(Trail.GOAL_STEP_M, null, 1000 + STREET_COUNTER_MIN_MS + 1);
  assert.eq(s.toasts.length, 3, 'a paying sweep is never throttled away');
  assert.eq(s.toasts[2].text, Trail.label(Trail.GOAL_STEP_M, Trail.GOAL_STEP_M));
});

test('streets: a restore\'s blast and counter play a beat after it, the ladder moves at once', () => {
  const app = SCENE_SRC;
  const i = app.indexOf('  _afterRestoreBeat(fn) {');
  const body = app.slice(i, app.indexOf('\n  }\n', i));
  assert.truthy(/this\.time\.delayedCall\(RESTORE_FX_DELAY_MS, fn\)/.test(body), 'on the scene clock');
  assert.truthy(/\} else \{\s*fn\(\);/.test(body), 'at once where there is none');
  assert.truthy(RESTORE_FX_DELAY_MS > 0 && RESTORE_FX_DELAY_MS <= 100, 'a couple of frames, not a visible lag');
  const s = sweepScene();
  s.save.trail = { metres: 0, prizes: 0 };
  const later = [];
  s.time = { delayedCall: (ms, fn) => later.push(fn) };
  s._bankStreetMetres(10, null, 1000);
  assert.inRange(s.save.trail.metres, 9.99, 10.01, 'banked on the restore\'s own frame');
  assert.eq(s.toasts.length, 0, 'the counter has not drawn yet');
  later.forEach((fn) => fn());
  assert.eq(s.toasts.length, 1, 'it draws a beat later');
});

test('streets: the live pass previews the dwell and shines on the rebuild', () => {
  // Two things the baked canvases can't carry, because they change every
  // frame: the clean carriageway creeping in while the dwell runs, and the
  // white run down a stretch the instant it comes back.
  const real = RoadOverlay.drawLive;
  let seen = [];
  RoadOverlay.drawLive = (scene, runs) => { seen = runs.map((r) => ({ ...r })); };
  // The live pass runs from drawRoadGeometry, AFTER RoadOverlay.draw has moved
  // the container it strokes into — so a frame is the sweep and then the draw.
  const frame = (s) => { s._sweepStreets(); s._drawStreetLive(); };
  try {
    withStreet((clock) => {
      const s = sweepScene();
      clock.at(0); frame(s);
      assert.eq(seen.length, 0, 'nothing to preview in the frame sight opened');

      clock.at(PATH_STONE_DWELL_MS / 2); frame(s);
      // STREET_PREVIEW_ALPHA is the preview's SWITCH as well as its ceiling —
      // it ships at 0, so mid-dwell draws nothing at all and the shine below
      // is the first the player sees of a stretch coming back. Both sides are
      // pinned so putting 0.55 back needs no edit here.
      if (STREET_PREVIEW_ALPHA > 0) {
        assert.eq(seen.length, 1, 'one preview run');
        assert.inRange(seen[0].alpha, STREET_PREVIEW_ALPHA / 2 - 0.01, STREET_PREVIEW_ALPHA / 2 + 0.01,
          'at half the dwell, half the preview alpha');
        assert.eq(seen[0].colour, STREET_PREVIEW_COLOR, 'in the pale street ink, not the road\'s own near-black');
        assert.eq(seen[0].tags.class, 'minor', 'carrying the class the width is read from');
        assert.gte(seen[0].pts.length, 2, 'as a polyline');
        // WORLD metres, on the way: this tile's origin is (0,0), so the
        // preview sits on the row the street runs along.
        for (const q of seen[0].pts) {
          assert.inRange(q.y, MID_M - 0.01, MID_M + 0.01, 'every point is on the way');
        }
      } else {
        assert.eq(seen.length, 0, 'the preview is switched off — the dwell runs unannounced');
      }

      clock.at(PATH_STONE_DWELL_MS); frame(s);
      const shine = seen.filter((r) => r.colour === 0xffffff);
      // STREET_SHINE_ALPHA is the shine's SWITCH as well as its ceiling, the
      // twin of the preview's above — it ships at 0, so a rebuilt stretch
      // comes back unshone and the blast's flash is the whole of the moment.
      // Both sides are pinned so putting 0.4 back needs no edit here.
      if (STREET_SHINE_ALPHA > 0) {
        assert.eq(shine.length, 1, 'the rebuilt stretch shines white');
        // STREET_SHINE_ALPHA, not white: the gleam is a nod over the new
        // surface, and at the width a trunk road is stroked at a full-white run
        // whited the carriageway out every few paces of an ordinary walk.
        assert.inRange(shine[0].alpha, STREET_SHINE_ALPHA - 0.01, STREET_SHINE_ALPHA + 0.01,
          'brightest at the instant it lands, at the shine\'s own ceiling');
        assert.lt(STREET_SHINE_ALPHA, 1, 'which is well under full white');
      } else {
        assert.eq(shine.length, 0, 'the shine is switched off — the stretch comes back unshone');
      }
      assert.eq(seen.filter((r) => r.colour !== 0xffffff).length, 0,
        'and the preview stops drawing over the clean band the same frame');

      clock.at(PATH_STONE_DWELL_MS + STREET_SHINE_MS / 2); frame(s);
      if (STREET_SHINE_ALPHA > 0) {
        // Eased out (the square of the remaining life), so the gleam spends most
        // of its clock on the way to gone rather than half-lit behind the player.
        assert.inRange(seen[0].alpha, STREET_SHINE_ALPHA * 0.25 - 0.01,
                       STREET_SHINE_ALPHA * 0.25 + 0.01, 'the shine fades over its own clock');
      } else {
        assert.eq(seen.length, 0, 'nothing left on the layer mid-clock either');
      }
      clock.at(PATH_STONE_DWELL_MS + STREET_SHINE_MS); frame(s);
      assert.eq(seen.length, 0, 'and is gone when it burns out');
    });
    // Walking into a cave forgets the sight (_resetStreetSight), so a dwell in
    // progress leaves nothing frozen on the ground. With the preview switched
    // on this is what clears it; with it off there was never anything there.
    withStreet((clock) => {
      const s = sweepScene();
      clock.at(0); frame(s);
      clock.at(PATH_STONE_DWELL_MS / 2); frame(s);
      assert.eq(seen.length, STREET_PREVIEW_ALPHA > 0 ? 1 : 0, 'mid-dwell, above ground');
      s.depth = 2; frame(s);
      assert.eq(seen.length, 0, 'and the cave leaves nothing on the layer');
    });
  } finally {
    RoadOverlay.drawLive = real;
  }
});

test('streets: the sweep is memoised on the quarter-cell player point, and the ripen runs every frame', () => {
  // The SCAN is the expensive half — a grid traversal per line of every way in
  // the 3×3 tiles — and standing still can't bring fresh street into the
  // bubble. The RIPEN half is waiting on the clock, not the player, so it runs
  // regardless. The key follows movement INSIDE a cell (reach is continuous)
  // but not the body's per-frame easing toward a fix: that ran the scan sixty
  // times a second while walking.
  const src = SCENE_SRC.slice(SCENE_SRC.indexOf('  _sweepStreets() {'));
  const body = src.slice(0, src.indexOf('\n  }\n'));
  assert.truthy(/const sweepKey = `\$\{this\._streetSweepPoint\(\)\},\$\{reachM\}`;/.test(body),
    'the memo key is the quantised player point and the exact radius');
  assert.truthy(/const STREET_SWEEP_STEP_CELLS = 0\.25;/.test(SCENE_SRC), 'a quarter cell between looks');
  const pointSrc = SCENE_SRC.slice(SCENE_SRC.indexOf('  _streetSweepPoint() {'));
  const point = new Function('STREET_SWEEP_STEP_CELLS', 'playerWorldM',
    'return function ' + pointSrc.slice(2, pointSrc.indexOf('\n  }\n') + 4))(0.25, (s) => s.player);
  const at = (x, y) => point.call({ cellM: 4, player: { x, y } });
  assert.eq(at(10, 10), at(10.3, 10.4), 'a third of a metre of easing is the same look');
  assert.truthy(at(10, 10) !== at(11, 10), 'a metre on (a quarter of a 4 m cell) is a new one');
  const lamp = SCENE_SRC.slice(SCENE_SRC.indexOf('  _visitStreetLamps(now) {'));
  assert.truthy(/const key = `\$\{this\._streetSweepPoint\(\)\}\|\$\{reachM\}\|\$\{Streets\.epoch\(this\.save\)\}\|\$\{ring\}`;/.test(lamp),
    'the lamp visit looks on the same step');
  assert.truthy(/if \(this\._streetSweepKey !== sweepKey\) \{[\s\S]*?this\._rescanStreets\(/.test(body),
    'and only a change rescans');
  assert.truthy(/this\._ripenStreets\(now, sight\);/.test(body),
    'while the ripen runs every frame');
  // The live pass is NOT in the sweep: it strokes into the container
  // RoadOverlay.draw positions, and the sweep runs earlier in update() — so it
  // hangs off drawRoadGeometry, after the draw.
  assert.truthy(/drawRoadGeometry\(\) \{[\s\S]{0,600}?if \(typeof RoadOverlay === 'undefined'\) return;\n\s+RoadOverlay\.draw\(this\);[\s\S]{0,400}?this\._drawStreetLive\(\);/.test(SCENE_SRC),
    'and the live pass runs after the overlay draw, every frame');
  assert.falsy(/_drawStreetLive/.test(body), 'never from the sweep itself');
});

// ── THE FIRST REPAIR ──────────────────────────────────────────────────────
// One sweep of the shipping pass.
const sweep = (s) => { s._sweepStreets(); };

// Restoration has no tap and no tool, so the first stretch to come back under
// a new player is an unexplained flash and a number. The one-time dialog is
// what turns it into an invitation — once per SAVE, and never for someone
// already halfway up the ladder. It waits for TRAIL_INTRO_MIN_M of road,
// though: the first reach or two play unexplained, so the greeting lands on
// a repair the player has already watched happen more than once.
test('streets: the one-time dialog opens once enough road is repaired', () => {
  withStreet((clock) => {
    const s = sweepScene();
    clock.at(0); sweep(s);
    clock.at(PATH_STONE_DWELL_MS); sweep(s);
    // The first stretch: one reach of street, 35 m, and short of the mark.
    assert.gt(s.save.trail.metres, 0, 'the first metres banked');
    assert.lt(Trail.restoredMetres(s.save.trail), TRAIL_INTRO_MIN_M, 'and they are not yet enough');
    assert.eq(s.intros.length, 0, 'nothing opens over the first repair');
    clock.at(PATH_STONE_DWELL_MS + TRAIL_INTRO_DELAY_MS); sweep(s);
    assert.eq(s.intros.length, 0, 'nor a beat after it — this save is not owed a greeting yet');
    assert.falsy(s._trailIntroAt, 'nothing was armed');
    assert.falsy(s.save.trail.greeted, 'and the greeting is not spent');
    // Five cells on: a fresh reach of street past the first, and the save
    // crosses the mark on this sweep.
    s.playerM = { x: MID_M + CELL_M * 5, y: MID_M };
    clock.at(PATH_STONE_DWELL_MS * 3); sweep(s);
    clock.at(PATH_STONE_DWELL_MS * 4); sweep(s);
    assert.gte(Trail.restoredMetres(s.save.trail), TRAIL_INTRO_MIN_M, 'the second stretch carries it over');
    // Not yet: the repair it is about — the flash, the chips, the counter on
    // the street — gets its own beat first.
    assert.eq(s.intros.length, 0, 'nothing opens over the repair itself');
    assert.falsy(s.save.trail.greeted, 'and the greeting is not spent early');
    clock.at(PATH_STONE_DWELL_MS * 4 + TRAIL_INTRO_DELAY_MS); sweep(s);
    assert.eq(s.intros.length, 1, 'the dialog opened a beat after the metres that crossed the mark');
    assert.eq(s.intros[0].title, TRAIL_INTRO_TITLE, 'with the greeting title');
    assert.truthy(s.save.trail.greeted, 'and the save remembers it');
    assert.falsy(/\d/.test(s.intros[0].body), 'thresholds stay on the road counter');
    assert.eq(s.intros[0].title, 'You Start Fixing The Roads', 'the first beat introduces road repair');
    assert.eq(s.intros[0].body, 'They are the arteries of civilization.', 'the repair stands on its own before neighbours arrive');
    assert.eq(s.intros[0].art, 'road_repair', 'the painting shows the player repairing the road');
    // …and never again.
    s.playerM = { x: MID_M + CELL_M * 10, y: MID_M };
    clock.at(PATH_STONE_DWELL_MS * 6); sweep(s);
    clock.at(PATH_STONE_DWELL_MS * 7); sweep(s);
    clock.at(PATH_STONE_DWELL_MS * 7 + TRAIL_INTRO_DELAY_MS); sweep(s);
    assert.eq(s.intros.length, 1, 'and never opens a second time');
  });
});

test('streets: the mark is more than one reach of road, and short of the first prize', () => {
  // More than a single stretch: one reach of street (35 m here, the sweep
  // test above) must NOT be enough, or the greeting is back on the first
  // flash it was moved off. And under the first goal for EVERY class — the
  // dialog introduces the neighbours who leave gifts, so it has to land
  // before the first gift does, and the ceremony waits behind it (the test
  // below) only when the greeting is owed on the sweep that pays.
  assert.gt(TRAIL_INTRO_MIN_M, 35, 'more road than one reach restores');
  assert.lt(TRAIL_INTRO_MIN_M, Trail.goalFor(0, 'runner'), 'and short of the shortest first goal');
  assert.lt(TRAIL_INTRO_MIN_M, Trail.goalFor(0), 'and of the ordinary one');
  // The mark is read off the road chip's number, TRUE metres: a scenic path's
  // ladder bonus (save.trail.bonusM) does not hurry the greeting.
  withStreet(() => {
    const s = sweepScene({ save: { energy: 10, reachUpgrades: 0,
                                   trail: { metres: TRAIL_INTRO_MIN_M, prizes: 0, bonusM: 1 } } });
    assert.falsy(s._armTrailIntro(Date.now(), s.save.trail), 'a bonus metre short: not owed');
    s.save.trail.bonusM = 0;
    assert.truthy(s._armTrailIntro(Date.now(), s.save.trail), 'on the mark in true metres: owed');
  });
});

test('streets: the greeting is armed ONCE and read by the pass that runs every frame', () => {
  // A walker banks metres on nearly every frame, so the beat has to be a
  // deadline set once — re-arming per sweep would push the dialog out ahead of
  // anyone who keeps walking, which is everyone.
  withStreet(() => {
    const s = sweepScene();
    const t0 = Date.now();
    const st = { metres: 0, prizes: 0 };
    assert.falsy(s._armTrailIntro(t0, st), 'nothing restored: no greeting owed');
    assert.falsy(s._trailIntroAt, 'and no deadline set');
    st.metres = TRAIL_INTRO_MIN_M;
    assert.truthy(s._armTrailIntro(t0, st), 'on the mark, arming says a greeting is owed');
    assert.eq(s._trailIntroAt, t0 + TRAIL_INTRO_DELAY_MS, 'the beat is TRAIL_INTRO_DELAY_MS out');
    assert.truthy(s._armTrailIntro(t0 + 500, st), 'a later sweep is still owed one');
    assert.eq(s._trailIntroAt, t0 + TRAIL_INTRO_DELAY_MS, 'but the deadline does not move');
    assert.truthy(s._armTrailIntro(t0 + 600, { metres: 0, prizes: 0 }), 'and, armed, it stays owed whatever that sweep reads');
  });
  // …and it is read from the TOP of _sweepStreets, before that pass's own
  // surface and reach gates: a greeting armed by a repair the player then
  // walked away from (into a cave, onto an empty bar) is still owed.
  const body = SCENE_SRC.slice(SCENE_SRC.indexOf('  _sweepStreets() {'));
  assert.truthy(/_sweepStreets\(\) \{\n\s+if \(typeof Streets === 'undefined'\) return;\n\s+if \(!Trail.repairEnabled\(this.save\)\) \{ this\._resetStreetSight\(\); return; \}\n\s+this\._openTrailIntroIfDue\(\);/
    .test(body), 'the wait is read before the sweep gates on depth or reach');
});

// A save one reach short of the mark: the first sweep's 35 m carry it over,
// so the greeting is owed on that sweep.
const nearMark = () => ({ energy: 10, reachUpgrades: 0,
                          trail: { metres: TRAIL_INTRO_MIN_M - 30, prizes: 0 } });

test('streets: the beat lets the repair be seen — nothing opens until it has passed', () => {
  withStreet((clock) => {
    const s = sweepScene({ save: nearMark() });
    clock.at(0); sweep(s);
    clock.at(PATH_STONE_DWELL_MS); sweep(s);
    assert.gte(Trail.restoredMetres(s.save.trail), TRAIL_INTRO_MIN_M, 'the metres banked, and over the mark');
    assert.eq(s.toasts.length, 1, 'and the counter popped on the street');
    // One millisecond short: still nothing over the moment it explains.
    clock.at(PATH_STONE_DWELL_MS + TRAIL_INTRO_DELAY_MS - 1); sweep(s);
    assert.eq(s.intros.length, 0, 'a millisecond short of the beat, nothing');
    clock.at(PATH_STONE_DWELL_MS + TRAIL_INTRO_DELAY_MS); sweep(s);
    assert.eq(s.intros.length, 1, 'and on the beat, the dialog');
    // Two seconds: long enough to outlast the repair's own moment (the blast
    // runs on STREET_SHINE_MS), short enough to still read as part of it.
    assert.gte(TRAIL_INTRO_DELAY_MS, 1000, 'a beat, not a blink');
    assert.lte(TRAIL_INTRO_DELAY_MS, 4000, 'and not a wait the player forgets it is in');
  });
});

test('streets: the greeting waits for a clear screen, and asks again', () => {
  // The first sweep can land seconds into a brand new session — exactly when
  // the how-to card is up. A dialog opened behind that one is a dialog nobody
  // reads, and the save's one greeting would be spent on it.
  withStreet((clock) => {
    const s = sweepScene({ save: nearMark() });
    const body = { classList: { has: true, contains(c) { return c === 'modal-open' && this.has; } } };
    const realBody = document.body;
    document.body = body;
    try {
      clock.at(0); sweep(s);
      clock.at(PATH_STONE_DWELL_MS); sweep(s);
      // The card is asked about at the moment the dialog would OPEN — a beat
      // after the metres banked — not when the greeting was armed.
      clock.at(PATH_STONE_DWELL_MS + TRAIL_INTRO_DELAY_MS); sweep(s);
      assert.eq(s.intros.length, 0, 'nothing opens behind the card');
      assert.falsy(s.save.trail.greeted, 'and the greeting is not spent');
      assert.gte(Trail.restoredMetres(s.save.trail), TRAIL_INTRO_MIN_M, 'though the metres still bank');
      // Queued, not dropped (the ceremony queue): the modal-gate tick opens
      // it the moment the screen clears, no fresh metres needed.
      body.classList.has = false;
      s._drainCeremonies();
      assert.eq(s.intros.length, 1, 'and it opens once the screen is clear');
      assert.truthy(s.save.trail.greeted, 'spending it then');
    } finally { document.body = realBody; }
  });
});

test('streets: a save already up the ladder is never introduced to it', () => {
  withStreet((clock) => {
    const s = sweepScene({ save: { energy: 10, reachUpgrades: 0,
                                   trail: { metres: 40, prizes: 2, greeted: true } } });
    clock.at(0); sweep(s);
    clock.at(PATH_STONE_DWELL_MS); sweep(s);
    clock.at(PATH_STONE_DWELL_MS + TRAIL_INTRO_DELAY_MS); sweep(s);
    assert.gt(s.save.trail.metres, 40, 'it still banks');
    assert.eq(s.intros.length, 0, 'but says nothing, then or a beat later');
  });
});

test('streets: a prize on the greeting sweep waits for the dialog to close', () => {
  withStreet((clock) => {
    // A save one metre short of a rung, greeted for the first time on the very
    // sweep that pays it. The ceremony must not open on top of the dialog.
    const s = sweepScene({ save: { energy: 10, reachUpgrades: 0,
                                   trail: { metres: Trail.GOAL_STEP_M - 1, prizes: 0 } } });
    const order = [];
    s.showMessageModal = (o) => { order.push('intro'); s.intros.push(o); o.onDismiss?.(); };
    s._fireTrailPrize = (n, done) => { order.push('prize'); s.drained += 1; done(); };
    clock.at(0); sweep(s);
    clock.at(PATH_STONE_DWELL_MS); sweep(s);
    assert.eq(s.save.trail.prizes, 1, 'the sweep really did pay a rung');
    assert.eq(order.length, 0, 'and nothing opened on the repair\'s own beat');
    clock.at(PATH_STONE_DWELL_MS + TRAIL_INTRO_DELAY_MS); sweep(s);
    assert.eq(s.intros.length, 1, 'the dialog opened a beat later');
    assert.eq(order.join(','), 'intro,prize', 'and the ceremony followed it, never beside it');
  });
});
})();

// ── The RUNNER's ladder: every goal halved, everywhere a goal is read ─────
test('trail: a runner\'s goals are halved — goalFor, progress, bank and readout agree', () => {
  const T = Trail;
  assert.eq(T.RUNNER_GOAL_DIV, 2, 'twice as often');
  for (const won of [0, 1, 4, 9]) {
    assert.eq(T.goalFor(won, 'runner'), T.goalFor(won) / 2, `goal after ${won} prizes`);
    assert.eq(T.goalFor(won, 'hunter'), T.goalFor(won), 'another class keeps the full ladder');
  }
  assert.eq(T.progress(50, 0, 'runner').label, '50/100 m', 'the counter reads the halved goal');
  // 100 m pays a runner's first rung (not a walker's), carrying nothing.
  const a = T.bank(0, 0, 100, 'runner');
  assert.eq(a.owed, 1, 'paid'); assert.eq(a.prizes, 1); assert.eq(a.metres, 0);
  assert.eq(T.readout(a, 'runner').label, '100/100 m', 'the paying sweep reads the rung just paid');
  assert.eq(T.bank(0, 0, 100).owed, 0, 'the same walk pays a non-runner nothing yet');
  // A long sweep crosses several halved rungs: 100 + 200 = 300 m, 50 over.
  const b = T.bank(0, 0, 350, 'runner');
  assert.eq(b.owed, 2); assert.eq(b.metres, 50);
  assert.eq(T.readout(b, 'runner').label, '200/200 m', 'the second, halved rung');
  assert.eq(T.readout({ metres: 50, prizes: 2, owed: 0 }, 'runner').label, '50/300 m',
    'and the next sweep counts toward the third');
});


test('trail prize: third rung offers a wooden pick only when no pick is owned', () => {
  for (const save of [{}, { relics: {} }, { relics: { pickaxe: { tier: 0 } } }]) {
    const fixed = Trail.fixedPrize(3, save);
    const rolledGroups = [];
    const row = Trail.rollCardRow(g => {
      rolledGroups.push(g);
      return g === 0 ? { kind: 'gold', amount: 5 } : { kind: 'item', id: 'onion_seed', qty: 3 };
    }, [fixed]);
    assert.eq(row.length, 3);
    assert.eq(rolledGroups.join(','), '0,1', 'cash and seeds roll; magic is replaced');
    assert.eq(row[2].kind, 'relic');
    assert.eq(row[2].slot, 'pickaxe');
    assert.eq(row[2].tier, 1);
    assert.falsy(row[2].sole, 'the player still chooses a card');
    assert.falsy(save.relics?.pickaxe?.tier > 0, 'offering does not equip the pick');
  }
  for (const tier of [1, 2, 3, 4, 5, 6, 7]) {
    assert.eq(Trail.fixedPrize(3, { relics: { pickaxe: { tier } } }), null,
      'an owned wooden or better pick keeps the normal roll');
  }
  for (const n of [2, 4]) assert.eq(Trail.fixedPrize(n, {}), null);
});

test("trail prize: the Engineer's Ring is offered alone at its rung, and later until carried", () => {
  const R = Trail.ENGINEER_RING_RUNG;
  const p = Trail.fixedPrize(R, {});
  assert.eq(p.id, 'engineer_ring'); assert.truthy(p.sole, 'offered alone');
  assert.eq(Trail.fixedPrize(4, {}), null, 'not before its rung');
  assert.eq(Trail.fixedPrize(R + 2, {}).id, 'engineer_ring', 'a save past the rung without one is offered it');
  const carrying = { inv: [{ id: 'engineer_ring', count: 1 }] };
  for (const n of [R, R + 2]) assert.eq(Trail.fixedPrize(n, carrying), null, 'carried: never again');
  assert.eq(Trail.fixedPrize(5, {}).id, 'wood_serpent_idol', 'a fixed row keeps its rung');
  const item = ITEM_BY_ID.engineer_ring;
  assert.truthy(item && item.kind === 'unique_relic' && item.uniqueJewelry);
  assert.truthy(UNIQUE_JEWELRY.engineer_ring.roadAutoRepair);
  assert.falsy(Gear.roadAutoRepair({}));
  assert.truthy(Gear.roadAutoRepair(carrying));
});

test('trail prize: the cash card pays 15 × √(km walked + 1)', () => {
  // Rung 1 is 200 m; rung 10 is 200 + 400 + … + 2000 = 11 km.
  assert.eq(Trail.cashPrize(1).amount, Math.round(15 * Math.sqrt(0.2 + 1)));
  assert.eq(Trail.cashPrize(10).amount, Math.round(15 * Math.sqrt(11 + 1)));
  assert.gt(Trail.cashPrize(1).amount, 10, 'the first rung is no longer a single coin');
  assert.eq(Trail.cashPrize(10, 'runner').amount, Math.round(15 * Math.sqrt(5.5 + 1)),
    'a runner\'s halved rungs are a shorter walk');
  const c = Trail.cashPrize(5);
  assert.eq(c.kind, 'gold');
  assert.eq(c.cls, 'cash', 'it takes the cash card in rollCardRow');
});


test('trail relic milestones: three distinct relics at the exact promised tier', () => {
  const before = JSON.stringify({ relics: {} });
  for (const tier of [1, 2, 3, 4, 5, 6, 7]) {
    const save = JSON.parse(before);
    const choices = Trail.relicChoices(tier, save, () => 0);
    assert.eq(choices.length, 3);
    assert.eq(new Set(choices.map(r => r.slot)).size, 3, 'even a constant RNG yields distinct slots');
    for (const r of choices) {
      assert.eq(r.kind, 'relic');
      assert.eq(r.tier, tier);
      assert.truthy(Gear.canUpgrade(save, r.kind, r.slot, r.tier));
    }
    assert.eq(JSON.stringify(save), before, 'offers grant nothing');
    Gear.equip(save, choices[1].kind, choices[1].slot, choices[1].tier);
    assert.eq(Object.keys(save.relics).length, 1, 'only the selected relic is equipped');
  }
});

test('trail relic milestones: prefer useful relics and never downgrade owned gear', () => {
  const save = { relics: Object.fromEntries(Object.keys(RELIC_DEFS).map(slot => [slot, { tier: 7 }])) };
  for (const slot of ['axe', 'hoe', 'bag']) delete save.relics[slot];
  const choices = Trail.relicChoices(2, save, () => .5);
  assert.eq(choices.map(r => r.slot).sort().join(','), 'axe,bag,hoe');
  for (const r of choices) { assert.eq(r.kind, 'relic'); assert.eq(r.tier, 2); }
  for (const slot of ['axe', 'hoe', 'bag']) save.relics[slot] = { tier: 7 };
  const before = JSON.stringify(save);
  for (const r of Trail.relicChoices(2, save, () => .5)) {
    assert.eq(r.kind, 'gold', 'fully equipped players receive the normal duplicate cash-out');
    assert.gt(r.amount, 0);
  }
  assert.eq(JSON.stringify(save), before);
});


test('trail relic milestones: exact distances replace one rung each for every class', () => {
  const expected = [[2000, 1], [5000, 2], [10000, 3], [20000, 4], [40000, 5], [100000, 6], [200000, 7]];
  assert.eq(JSON.stringify(Trail.RELIC_MILESTONES.map(m => [m.metres, m.tier])), JSON.stringify(expected));
  for (const pc of [undefined, 'runner']) {
    for (const [metres, tier] of expected) {
      const before = Trail.bank(0, 0, metres - .5, pc);
      const first = before.prizes + 1;
      assert.eq(Trail.rewardsBetween(metres - .5, metres - .01, first, pc).length, 0, 'not early');
      const events = Trail.rewardsBetween(metres - .5, metres, first, pc);
      assert.eq(events.length, 1, 'exactly one reward on the boundary');
      assert.eq(events[0].relicTier, tier);
      assert.eq(events[0].metres, metres);
      const after = Trail.bank(0, 0, metres, pc);
      assert.eq(Trail.rewardsBetween(metres, metres + .01, after.prizes + 1, pc).length, 0, 'no replay after reload');
      const oldBoundary = Trail.totalMetres(0, events[0].n, pc);
      assert.eq(Trail.rewardsBetween(metres, oldBoundary, after.prizes + 1, pc).length, 0, 'no second payout at the old rung');
      const progress = Trail.rewardProgress(before.metres, before.prizes, pc);
      assert.eq(progress.target - progress.pos, .5, 'HUD counts down to the exact milestone');
      const readout = Trail.readout({ ...after, rewards: events }, pc);
      assert.eq(readout.pos, readout.target, 'paying toast is full');
    }
    const events = Trail.rewardsBetween(0, 210000, 1, pc);
    assert.eq(events.filter(e => e.relicTier).length, 7, 'a long sweep queues every tier');
    assert.eq(new Set(events.map(e => e.n)).size, events.length, 'no duplicate ordinal');
    assert.eq(events.length, Trail.bank(0, 0, 210000, pc).prizes, 'same total payouts as the original ladder');
    for (let i = 1; i < events.length; i++) assert.gt(events[i].metres, events[i - 1].metres);
  }
});

test('trail relic milestones: the ceremony offers the exact tier without paying or rolling normal loot', () => {
  const signature = '_fireTrailPrize(n, onDismiss) {';
  const start = SCENE_SRC.indexOf(signature) + signature.length;
  const body = SCENE_SRC.slice(start, SCENE_SRC.indexOf('\n  }\n', start));
  const fire = new Function('Trail', 'pickReward', 'TRAIL_PRIZE_HEADER', 'TRAIL_PRIZE_THANKS', 'UI_GOLD',
    'return function(n, onDismiss) {' + body + '};')(Trail,
      () => { throw new Error('milestones must not roll ordinary loot'); }, 'Thanks', 'Thanks', '#fff');
  for (const milestone of Trail.RELIC_MILESTONES) {
    const event = Trail.rewardsBetween(milestone.metres - 1, milestone.metres, 1)[0];
    let offered;
    const save = { relics: {} };
    const done = () => {};
    fire.call({ save, _offerTreasurePick: options => { offered = options; } }, event.n, done);
    assert.eq(offered.choices.length, 3);
    assert.eq(offered.onDismiss, done);
    for (const choice of offered.choices) { assert.eq(choice.kind, 'relic'); assert.eq(choice.tier, milestone.tier); }
    assert.eq(Object.keys(save.relics).length, 0, 'nothing equipped before a selection');
  }
});


test('trail relic milestones: an older save in the shifted gap receives its unpaid reward once', () => {
  const calls = [];
  const scene = {
    save: { trail: { metres: 900, prizes: 6, greeted: true } }, // 5.1 km; old rung 7 still unpaid
    _afterRestoreBeat(fn) { fn(); }, _toast() {},
    _enqueueCeremony(kind, open) { open(() => {}); },
    _fireTrailPrize(n) { calls.push(n); },
  };
  __trailCounter._bankStreetMetres.call(scene, 1, null, 10000);
  assert.eq(calls.join(','), '7', 'the moved 5 km reward is delivered');
  assert.eq(scene.save.trail.rewardSchedule, 1);
  scene.save = JSON.parse(JSON.stringify(scene.save));
  __trailCounter._bankStreetMetres.call(scene, 1, null, 11000);
  assert.eq(calls.join(','), '7', 'reload cannot pay it again');
  __trailCounter._bankStreetMetres.call(scene, 498, null, 12000);
  assert.eq(scene.save.trail.prizes, 7);
  assert.eq(calls.join(','), '7', 'the old 5.6 km boundary does not pay again');
  __trailCounter._bankStreetMetres.call(scene, 1600, null, 13000);
  assert.eq(calls.join(','), '7,8', 'the ordinary ladder resumes');
});
