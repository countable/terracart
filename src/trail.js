// ─────────────────────────────────────────────────────────────────────────
// Trail — the arithmetic behind the restoration ladder (separate from the starter trail).
//
// The world is walked in METRES. A stretch of street or footpath that has sat
// inside the player's lit reach for the dwell turns from dilapidated to clean
// cobble (src/streets.js owns which metres those are), and every metre newly
// restored — anywhere in the world, on any way, in any tile — adds to ONE
// running total. Reach the goal and a treasure lands; the next goal is
// GOAL_STEP_M longer and rolls a step better.
//
// ONE LADDER, NOT ONE PER STREET. A metre is a metre, wherever it is
// restored: the same walk pays the same however OSM splits the ways under it,
// and the counter reads progress along the ladder, not along one way.
//
// METRES, NOT COUNTS. Restoration is exact float arclength, so the ladder is
// too; counting rendered pebbles would pay by where the renderer's thinning
// dropped a stone.
//
// Pure arithmetic on purpose: app.js can't load headlessly (it needs Phaser),
// so keeping the rule here is what lets test/node/trail.test.js pin the real
// shipping numbers instead of a copy of them.
// ─────────────────────────────────────────────────────────────────────────
(function (root) {
  'use strict';

  // The ladder, in METRES of street restored. The first prize wants
  // GOAL_STEP_M, the second GOAL_STEP_M more than that, and so on: 200, 400,
  // 600, … The first prize is a couple of hundred metres of walking and the
  // tenth is a proper expedition.
  const GOAL_STEP_M = 200;

  // ── The RUNNER's ladder ──────────────────────────────────────────────────
  // The wizard's Runner calling (src/wizard.js CLASSES, save.playerClass)
  // pays road treasure twice as often: every goal is divided by
  // RUNNER_GOAL_DIV — 100, 200, 300 … instead of 200, 400, 600 … . It is the
  // GOAL that moves, never the metres banked, so a runner's counter, payout
  // and ceremony line all read the same halved rung.
  //
  // EVERY function below that derives a goal takes the same optional trailing
  // `playerClass` and resolves it through goalDiv — pass it to all of them or
  // to none, or the counter and the payout disagree about which rung paid.
  // The prize count (and so rollBonusFor) is unchanged: a runner reaches each
  // rung sooner, not a better rung.
  const RUNNER_GOAL_DIV = 2;
  function goalDiv(playerClass) {
    return playerClass === 'runner' ? RUNNER_GOAL_DIV : 1;
  }

  // Metres the NEXT prize wants, given how many are already won. (The nth
  // prize, 1-based, wants GOAL_STEP_M × n — over goalDiv for a runner.)
  function goalFor(prizes, playerClass) {
    return GOAL_STEP_M * (Math.max(0, prizes | 0) + 1) / goalDiv(playerClass);
  }

  // ONE FORMATTER. The counter that pops on the street and the prize
  // ceremony's sub-line both print the same walk, so they both print it from
  // here — a second `${x}/${y} m` anywhere else is how the two came to
  // disagree about which rung had just been paid.
  //
  // Rounded, because the position is a float: restoration is exact arclength,
  // and "137.4183/200 m" is noise on a toast read at a glance.
  function label(pos, target) {
    return `${Math.round(pos)}/${target} m`;
  }

  // Every metre of road restored so far: the goals already paid, plus what is
  // banked toward the next. (save.trail keeps only the remainder and the prize
  // count; the ladder is arithmetic, so the total is re-derived, never stored.)
  function totalMetres(metres, prizes, playerClass) {
    let sum = Math.max(0, Number.isFinite(metres) ? metres : 0);
    for (let k = 0; k < Math.max(0, prizes | 0); k++) sum += goalFor(k, playerClass);
    return sum;
  }
  // Every metre of road TRULY restored — the road chip's number. The ladder
  // banks a SCENIC path's metres heavier (src/scenic.js SCENIC_MUL, through
  // app.js _bankStreetMetres), and keeps that extra apart in
  // save.trail.bonusM, so the total here is the ladder's less the bonus: a
  // kilometre walked by the water is one kilometre on the chip and more than
  // one toward the next prize. `trail` is save.trail.
  function restoredMetres(trail, playerClass) {
    const t = trail || {};
    const bonus = Math.max(0, Number.isFinite(t.bonusM) ? t.bonusM : 0);
    return Math.max(0, totalMetres(t.metres, t.prizes, playerClass) - bonus);
  }
  // The first repair story is the player's opt-in: once given, a road tap
  // repairs (or relights) its section straight away, without the question.
  // Existing road progress counts as that opt-in. It never starts the
  // automatic sweep by itself — that is the Engineer's Ring
  // (Gear.roadAutoRepair).
  const BOOTS_EXPLORE_M = 300;
  function canRepairRoads(save) {
    return !!(typeof root.Gear !== 'undefined' ? root.Gear.hasHammer?.(save) : save?.relics?.hammer?.tier > 0);
  }
  function repairEnabled(save) {
    if (!canRepairRoads(save)) return false;
    const t = save?.trail;
    return !!t?.greeted || (t?.metres || 0) > 0 || (t?.prizes || 0) > 0 || (save?.streetsEpoch || 0) > 0;
  }
  function recordExploredCell(save, cellKey, stepM) {
    if (!save || !cellKey || !(stepM > 0)) return { unlockedBoots: false, exploredM: save?.trail?.exploredM || 0 };
    const t = save.trail = save.trail || {};
    if (!Number.isFinite(t.exploredM)) t.exploredM = 0;
    const hasBoots = !!(typeof root.Gear !== 'undefined' ? root.Gear.hasBoots?.(save) : save?.armor?.boots?.tier > 0);
    if (t.exploredM >= BOOTS_EXPLORE_M) {
      if (t.exploredCells) delete t.exploredCells;
      return { unlockedBoots: !hasBoots, exploredM: t.exploredM };
    }
    const seen = Array.isArray(t.exploredCells) ? t.exploredCells : (t.exploredCells = []);
    if (seen.includes(cellKey)) return { unlockedBoots: false, exploredM: t.exploredM };
    seen.push(cellKey);
    t.exploredM += stepM;
    const unlockedBoots = t.exploredM >= BOOTS_EXPLORE_M && !hasBoots;
    if (t.exploredM >= BOOTS_EXPLORE_M) delete t.exploredCells;
    return { unlockedBoots, exploredM: t.exploredM };
  }
  // A distance at a glance: kilometres to TWO significant figures (0.72km,
  // 1.5km, 26km, 130km) — the road chip's number and the tap hint both print
  // the running total through this one formatter. FLOORED, never rounded up
  // past what is done; under 10 m that reads 0km (resolution 0.01 km).
  function distanceLabel(m) {
    const km = Math.max(0, m || 0) / 1000;
    if (km < 1) return `${(Math.floor(km * 100 + 1e-9) / 100).toFixed(km < 0.01 ? 0 : 2)}km`;
    if (km < 10) return `${(Math.floor(km * 10 + 1e-9) / 10).toFixed(1)}km`;
    const step = Math.pow(10, Math.floor(Math.log10(km)) - 1);
    return `${Math.round(Math.floor(km / step + 1e-9) * step)}km`;
  }

  // Metres banked toward the current goal — the "N/M m" the player sees.
  function progress(metres, prizes, playerClass) {
    const pos = Math.max(0, Number.isFinite(metres) ? metres : 0);
    const target = goalFor(prizes, playerClass);
    return { pos, target, label: label(pos, target) };
  }

  // The readout for the sweep that produced `out` (a bank() result). Normally
  // the running progress toward the NEXT goal — but on a sweep that PAYS, the
  // counter reads the goal just completed, full ("200/200 m"), not the carried
  // remainder against the goal after it ("60/400 m"). The ladder grows by
  // GOAL_STEP_M each rung, so showing the goal after it would read "out of
  // 400" at the moment a 200 prize opens. The remainder is still banked and
  // shows on the next sweep; only the readout of the paying sweep changes.
  function readout(out, playerClass) {
    if (out?.rewards) {
      const last = out.rewards[out.rewards.length - 1];
      if (!last) return rewardProgress(out.metres, out.prizes, playerClass);
      const target = last.metres - rewardFor(last.n - 1, playerClass).metres;
      return { pos: target, target, label: label(target, target) };
    }
    if (out && (out.owed | 0) > 0) {
      const goal = goalFor((out.prizes | 0) - 1, playerClass);
      return { pos: goal, target: goal, label: label(goal, goal) };
    }
    return progress(out ? out.metres : 0, out ? out.prizes : 0, playerClass);
  }

  // Bank `addM` newly restored metres. Returns the new running total, the new
  // prize count and how many prizes that crossing owes.
  //
  // FLOATS, not counts: a sweep restores whatever arclength was in reach, so
  // the total carries fractions and the remainder that carries into the next
  // goal is a fraction too.
  //
  // A LOOP, not an `if`: a wide reach can restore more street in one step than
  // a goal is long, and each goal crossed makes the next one longer, so the
  // remainder has to be re-tested against the NEW goal. (The goals grow, so it
  // always terminates; the guard is belt and braces.)
  function bank(metres, prizes, addM, playerClass) {
    const base = Math.max(0, Number.isFinite(metres) ? metres : 0);
    const add = Math.max(0, Number.isFinite(addM) ? addM : 0);
    let s = base + add;
    let p = Math.max(0, prizes | 0);
    let owed = 0;
    for (let guard = 0; guard < 1000; guard++) {
      const goal = goalFor(p, playerClass);
      if (s < goal) break;
      s -= goal; p += 1; owed += 1;
    }
    return { metres: s, prizes: p, owed };
  }

  // ── THE STICK PAYS 40% ───────────────────────────────────────────────────
  // Road metres earned off the GPS — the stick or keyboard carried the body
  // there, or there is no fix at all — bank at this share (a 60% penalty;
  // app.js _roadMetresMul). The ladder rewards walking, not steering.
  const STICK_METRES_MUL = 0.4;

  // ── Which pool the prize comes out of ────────────────────────────────────
  // Its OWN context (loot_contexts.js › 'treasure:road'), not the lowtier chest curve:
  // what the survivors hand over for a rebuilt
  // street includes seeds, walking supplies, fruit, boots and coins.
  // The key lives here rather than in app.js so trail.test.js pins the pool
  // the shipping ceremony actually rolls.
  const PRIZE_CONTEXT = 'treasure:road';

  // The first repaired-road milestone teaches one weapon choice. It is a
  // complete row, independent of the ordinary mixed road-prize groups.
  const FIRST_WEAPON_SLOTS = Object.freeze(['sword', 'bow', 'staff']);
  function firstWeaponChoices() {
    return FIRST_WEAPON_SLOTS.map(slot => ({ kind: 'relic', slot, tier: 1,
      cls: 'magic', jackpot: 0, consolation: 0, starterWeapon: true }));
  }
  // The second road gift supplies an early throw, a useful boots upgrade,
  // or a short run of treasure-finding fruit. Boots never step backwards.
  function secondDistanceChoices(save) {
    const owned = Math.max(0, save?.armor?.boots?.tier || 0);
    const tier = MATERIAL_TIERS.map(row => row.tier).find(t => t > owned);
    const boots = tier
      ? { kind: 'armor', slot: 'boots', tier, cls: 'boots', jackpot: 0, consolation: 0 }
      : { ...reconcileRelicOffer({ kind: 'armor', slot: 'boots', tier: owned }, save, () => 0),
          cls: 'boots', consolation: 0 };
    return [
      { kind: 'item', id: 'throwing_spear', qty: 9, tier: 1, cls: 'supply', jackpot: 0, consolation: 0 },
      boots,
      { kind: 'item', id: 'pairy', qty: 3, tier: itemTierOf('pairy'), cls: 'fruit', jackpot: 0, consolation: 0 },
    ];
  }
  // Rung five offers the Wood Serpent Idol alone (the first rung of the
  // serpent ladder, items.js SERPENT_IDOLS): it cannot be picked past.
  const FIXED_PRIZES = {
    5: { kind: 'item', id: 'wood_serpent_idol', qty: 1, tier: 1, cls: 'magic', jackpot: 0, consolation: 0, sole: true },
  };
  // The Engineer's Ring (items.js UNIQUE_JEWELRY roadAutoRepair) is the road's
  // own gift: until it is carried, a street mends only where it is tapped.
  // Offered alone at ENGINEER_RING_RUNG, and at every later free rung (no
  // FIXED_PRIZES row; a relic milestone still wins in _fireTrailPrize) while
  // the save does not carry one — a save already past the rung is not left
  // tapping forever.
  const ENGINEER_RING_RUNG = 6;
  const ENGINEER_RING_PRIZE = Object.freeze({ kind: 'item', id: 'engineer_ring', qty: 1, tier: 3, cls: 'magic',
    jackpot: 0, consolation: 0, sole: true });
  function carriesEngineerRing(save) {
    return (save?.inv || []).some(s => s && s.id === 'engineer_ring' && s.count > 0);
  }
  function fixedPrize(n, save) {
    // The third choice supplies the first pick; a better pick also counts.
    // cls places this equipment offer in the magic card's group.
    if ((n | 0) === 3 && !(save?.relics?.pickaxe?.tier > 0)) {
      return { kind: 'relic', slot: 'pickaxe', tier: 1, cls: 'magic', jackpot: 0, consolation: 0 };
    }
    if (FIXED_PRIZES[n | 0]) return { ...FIXED_PRIZES[n | 0] };
    if ((n | 0) === ENGINEER_RING_RUNG || ((n | 0) > ENGINEER_RING_RUNG && save)) {
      return carriesEngineerRing(save) ? null : { ...ENGINEER_RING_PRIZE };
    }
    return null;
  }

  // ── The prize is a CHOICE ────────────────────────────────────────────────
  // A prize pays PRIZE_CHOICES rolls and the player keeps ONE. Walking is the
  // one reward loop with no decision in it — a chest is what it is, a shop is
  // a price you accept or don't — so the trail is where a pick costs nothing
  // and makes the walk yours.
  //
  // The offer has to be a real choice, which means the options must DIFFER.
  // Two piles of gold, or the same item twice, is a decision with one answer,
  // so rollCardRow keeps rolling for a distinct option and gives up rather
  // than presenting a fake one: it returns 1..PRIZE_CHOICES rewards and the
  // caller shows the plain single-reward ceremony when it gets one. Distinct
  // means "reads differently to the player" (rewardKey) — the same item at a
  // different quantity is still the same card, and gold is gold.
  // Three, not two: with two the pick was usually "the seed or the coins".
  // A third card makes it a real comparison while the row still fits across
  // the ceremony (app.js lays the cards three across and shows a card's
  // description only once it is selected, so the row stays one line of pictures).
  // ONE CARD PER GROUP (see rollCardRow): money, something to grow or carry,
  // and something to wear or drink.
  const PRIZE_CARDS = [['cash'], ['seed', 'supply'], ['boots', 'gear', 'magic']];
  const PRIZE_CHOICES = PRIZE_CARDS.length;
  // Rolls to spend looking for a distinct option before settling for fewer.
  // Rolls can land on the same card, so a few retries per option is the
  // difference between an offer and a formality; past that it's just burning
  // entropy. Three tries per card offered.
  const PRIZE_ROLL_TRIES = 3 * PRIZE_CHOICES;

  // Special distance gifts use an exact tier, sampled without replacement.
  // Prefer slots the player can upgrade; normal gear reconciliation handles
  // a fully equipped player's remaining offers without downgrading anything.
  const RELIC_MILESTONES = [
    { metres: 2000, tier: 1 },
    { metres: 5000, tier: 2 },
    { metres: 10000, tier: 3 },
    { metres: 20000, tier: 4 },
    { metres: 40000, tier: 5 },
    { metres: 100000, tier: 6 },
    { metres: 200000, tier: 7 },
  ];
  // Move the first ordinary reward at/after each milestone to its exact
  // distance. The saved arithmetic ladder stays intact: no lost metres,
  // extra payout, or second reward when its old boundary is reached later.
  function rewardFor(n, playerClass) {
    if (n <= 0) return { n: 0, metres: 0, relicTier: 0 };
    const before = totalMetres(0, n - 1, playerClass);
    const after = totalMetres(0, n, playerClass);
    const milestone = RELIC_MILESTONES.find(m => before < m.metres && m.metres <= after);
    return { n, metres: milestone?.metres ?? after, relicTier: milestone?.tier || 0 };
  }
  function rewardsBetween(beforeM, afterM, firstPrize, playerClass) {
    const rewards = [];
    for (let n = firstPrize; ; n++) {
      const reward = rewardFor(n, playerClass);
      if (reward.metres > afterM) break;
      if (reward.metres > beforeM) rewards.push(reward);
    }
    return rewards;
  }
  function rewardProgress(metres, prizes, playerClass) {
    const total = totalMetres(metres, prizes, playerClass);
    let n = Math.max(0, prizes | 0) + 1;
    while (rewardFor(n, playerClass).metres <= total) n++;
    const previous = rewardFor(n - 1, playerClass).metres;
    const pos = total - previous, target = rewardFor(n, playerClass).metres - previous;
    return { pos, target, label: label(pos, target) };
  }
  function relicChoices(tier, save, rng = Math.random) {
    const slots = Object.keys(RELIC_DEFS).filter(slot =>
      !RELIC_DEFS[slot].tiers || RELIC_DEFS[slot].tiers.includes(tier));
    const upgrades = slots.filter(slot => Gear.canUpgrade(save, 'relic', slot, tier));
    const owned = slots.filter(slot => !Gear.canUpgrade(save, 'relic', slot, tier));
    shuffleInPlace(upgrades, rng);
    shuffleInPlace(owned, rng);
    return [...upgrades, ...owned].slice(0, PRIZE_CHOICES).map(slot =>
      reconcileRelicOffer({ kind: 'relic', slot, tier }, save, rng, tier));
  }

  // ── The prize gets BETTER as the walks get longer ────────────────────────
  // Extra tier steps the roll gets (app.js hands them to pickReward as
  // opts.rollBonus). THE GRADUAL LADDER (owner, Oct 2026): the road's own curve
  // takes no chain step ('treasure:road' chainSteps 0), so the first prize
  // rolls T1, and each prize already won adds PRIZE_TIER_PER_PRIZE of a tier
  // — the fraction a seeded coin (rng) — so prize 4 is mostly T2, prize 7
  // mostly T3, and by prize 10 (~2.7 steps) T4 is the common find.
  //
  // BETTER, NOT BIGGER. A bonus step buys TIER only (see the bonus loop in
  // rarity.js pickReward). As an ordinary chain step it fell through to a
  // quantity bracket whenever the tier had nowhere left to climb — which, on
  // the curve the trail rolls at its own chainMax, was nearly every prize: the
  // ceremony handed over "× 2" so reliably that the quantity read as fixed.
  // The walk is meant to change WHAT you find: finer gear or seeds, not a taller
  // stack of the same one.
  //
  // Capped, because a bonus step stops buying tiers once the context's own
  // ceiling is reached and turns into consolation coins after that; past
  // PRIZE_ROLL_BONUS_MAX the ladder would be paying in small change and
  // pretending it was an upgrade.
  const PRIZE_ROLL_BONUS = 0;
  const PRIZE_TIER_PER_PRIZE = 0.3;
  const PRIZE_ROLL_BONUS_MAX = 6;

  function rollBonusFor(prizes, rng = Math.random) {
    const steps = Math.min(PRIZE_ROLL_BONUS + PRIZE_TIER_PER_PRIZE * Math.max(0, prizes | 0), PRIZE_ROLL_BONUS_MAX);
    const whole = Math.floor(steps + 1e-9), frac = steps - whole;
    return whole + (frac > 1e-9 && rng() < frac ? 1 : 0);
  }

  // What makes two rewards the same OFFER. Null for a reward with no shape we
  // recognise — an unkeyable roll is never treated as a duplicate, because
  // silently folding it into another would drop a prize the player earned.
  function rewardKey(r) {
    if (!r || !r.kind) return null;
    if (r.kind === 'item')  return r.id ? `item:${r.id}` : null;
    if (r.kind === 'gold')  return 'gold';
    if (r.kind === 'relic' || r.kind === 'armor') return `${r.kind}:${r.slot}:${r.tier}`;
    return null;
  }

  // ── ONE CARD PER GROUP ───────────────────────────────────────────────────
  // The three cards are three different KINDS of thing, never three rolls of
  // one bag (Sep 2026: boots came up so often, and so strong, that the pick
  // was always the boots): PRIZE_CARDS, above. Each card rolls pickReward on PRIZE_CONTEXT narrowed to
  // its group (opts.classes); the context's classBias still weighs the
  // classes inside a group, so it stays the one owner of those numbers.

  // Ordinary rolled boots are capped at one tier per 10 kilometres banked
  // to reach this rung (prize `n`, 1-based): T1 from 10 km, T2 from 20 km … T7.
  // The fixed second-distance gift is the early boots introduction and
  // deliberately uses secondDistanceChoices instead of this rolled cap.
  // The general gear/unique-relic card uses this same cap.
  const BOOTS_M_PER_TIER = 10000;
  function bootsTierCap(n, playerClass) {
    const walked = totalMetres(0, Math.max(0, n | 0), playerClass);
    return Math.max(0, Math.min(7, Math.floor(walked / BOOTS_M_PER_TIER + 1e-9)));
  }
  // ── THE CASH CARD GROWS WITH THE WALK ────────────────────────────────────
  // The cash card is not a rarity roll: the road context's purse (cashMul)
  // rounded the early rungs down to a single coin. It pays
  // CASH_PER_SQRT_KM × √(km + 1), km being everything banked to reach rung
  // `n` (the same total bootsTierCap reads): 16 coins at the first rung,
  // ~52 by the tenth, ~150 at 100 km. A square root, so a long walker's
  // purse keeps growing without outrunning the shops.
  const CASH_PER_SQRT_KM = 15;
  function cashPrize(n, playerClass) {
    const km = totalMetres(0, Math.max(0, n | 0), playerClass) / 1000;
    return { kind: 'gold', amount: Math.max(1, Math.round(CASH_PER_SQRT_KM * Math.sqrt(km + 1))),
             tier: 0, cls: 'cash', jackpot: 0, consolation: 0 };
  }
  // The classes card `groupIdx` may roll for prize `n`: the boots drop out
  // while the cap is 0 or the player already wears boots at the cap (nothing
  // to offer but a cash-out, and the cash card is the next card over).
  function prizeCardClasses(groupIdx, n, playerClass, ownedBootsTier) {
    const group = PRIZE_CARDS[groupIdx] || [];
    const cap = bootsTierCap(n, playerClass);
    return group.filter(c => c === 'boots' ? cap > (ownedBootsTier | 0) : c !== 'gear' || cap > 0);
  }

  // Roll the row: one card per PRIZE_CARDS group, in order. `rollFor(idx)`
  // rolls card idx's group (null = nothing to give). A `preset` reward (the
  // third rung's pickaxe) takes the card of the group naming its class.
  // A duplicate of an earlier card is re-rolled up to PRIZE_ROLL_TRIES / count
  // times, then dropped rather than shown twice.
  function rollCardRow(rollFor, preset = []) {
    const out = [], keys = new Set();
    // A preset's key is taken up front, so no earlier card can roll its twin.
    for (const r of preset || []) { const k = rewardKey(r); if (k !== null) keys.add(k); }
    const tries = Math.max(1, Math.floor(PRIZE_ROLL_TRIES / PRIZE_CARDS.length));
    for (let g = 0; g < PRIZE_CARDS.length; g++) {
      let card = (preset || []).find(r => r && PRIZE_CARDS[g].includes(r.cls)) || null;
      for (let i = 0; !card && i < tries; i++) {
        const r = typeof rollFor === 'function' ? rollFor(g) : null;
        if (!r) break;
        const k = rewardKey(r);
        if (k !== null && keys.has(k)) continue;
        card = r;
      }
      if (!card) continue;
      const k = rewardKey(card);
      // (a preset's key is already in `keys`; re-adding is a no-op)
      if (k !== null) keys.add(k);
      out.push(card);
    }
    return out;
  }

  root.Trail = {
    STICK_METRES_MUL, PRIZE_CARDS, BOOTS_M_PER_TIER, bootsTierCap, CASH_PER_SQRT_KM, cashPrize, prizeCardClasses, rollCardRow,
    GOAL_STEP_M, RUNNER_GOAL_DIV, BOOTS_EXPLORE_M, goalDiv, goalFor, totalMetres, restoredMetres, canRepairRoads, repairEnabled, recordExploredCell, distanceLabel, progress, bank, readout, label,
    PRIZE_CONTEXT, FIRST_WEAPON_SLOTS, firstWeaponChoices, secondDistanceChoices, FIXED_PRIZES, fixedPrize,
    ENGINEER_RING_RUNG, ENGINEER_RING_PRIZE,
    PRIZE_CHOICES, PRIZE_ROLL_TRIES, rewardKey, RELIC_MILESTONES, relicChoices, rewardFor, rewardsBetween, rewardProgress,
    PRIZE_ROLL_BONUS, PRIZE_TIER_PER_PRIZE, PRIZE_ROLL_BONUS_MAX, rollBonusFor,
  };
})(typeof window !== 'undefined' ? window : globalThis);
