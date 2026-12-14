// Entity-driven interactable registry.
//
// World objects the player taps (trees, ore rocks, fruit trees, …) are
// described here, not in an if/else chain on `o.kind`. Three orthogonal
// concerns per kind:
//   1. GATE   — is this object spent / does the player have the right tool tier?
//   2. TIMER  — how long is the work wheel (driven by the equipped tool tier)?
//   3. PAYOUT — what loot drops when the work completes?
//
// This module pulls those concerns into a declarative table so adding a new
// interactable is a matter of describing it as data, not threading another
// branch through the dispatcher. Each entry declares:
//
//   tool          relic slot that drives the work-wheel duration + speed
//                 (toolDurationMs). null/absent ⇒ not a tool interaction.
//   spent(o,ctx)  optional: object already consumed this session?
//   spentAction   what a spent object does: 'skip' (let the tap fall through to
//                 the next object / handler — used for chopped tree stumps so
//                 they don't block tilling) or 'consume' (default — eat the tap).
//   gate(o,save)  optional: return a flash string to BLOCK + consume the tap
//                 (e.g. "Need a Wood pick…"), or null/undefined to allow.
//   energy(save,o) optional: energy spent up-front; if unaffordable the tap is
//                 consumed without starting work (mirrors spendEnergy guard).
//   complete(ctx,o) loot/side-effects fired when the work wheel finishes.
//   custom(ctx,o) escape hatch for interactables that aren't the tool pipeline
//                 (e.g. fruit harvest: instant, no tool, respawn-timer gated).
//                 Returns the handler result directly (true = consumed).
//
// All gate/energy callbacks are PURE over (object, save), so the driver can
// recompute derived values (tier requirements, isPlain, …) independently in
// `complete` without smuggling state through closures.
//
// Helpers referenced here (treeAxeReqTier, effectiveChopCost, effectivePickCost,
// TIER_BY_NUM, chestTier (loot.js), isShiny, SHINY_RATE, randInt, pickFromArray, ITEM_BY_ID,
// persistSave, toolDurationMs) are globals from util.js / items.js / save.js,
// all loaded before this module.

// ── Shared world-object predicates ─────────────────────────────────────────
// Three kind tests that were spelled out as `o.kind === 'a' || o.kind === 'b'`
// in render.js / interact.js / worldgen.js / multiplayer.js / shops_math.js.
// They live here because interactables.js is the registry every consumer
// already loads before itself, and because a new kind that joins one of these
// groups has to join it EVERYWHERE at once — a tower that is a castle to the
// shop but not to the renderer is the drift these replace.
// Each says what it is NOT, so the next reason lands in the right lane.

// The CASTLE — the one building that never gates a deal and wears the tier-12
// rampart. NOT "big" (a fort is tier 11 and gates at 5/hour) and NOT "has a
// turret sprite": a `tower` IS the castle's turret, so the kind and the tier
// are two spellings of the same building, not two conditions.
function isCastle(o) {
  return !!o && o.kind !== 'temple' && (o.kind === 'tower' || o.tier === 12);
}

// The two kinds that draw as a TREE — a shiny sheen, a canopy against a wall,
// a name in the peer readout. NOT "you can chop it" (a fruittree is harvested,
// never felled — see INTERACTABLES.fruittree) and NOT "wooden".
function isTreeLike(kind) {
  return kind === 'tree' || kind === 'fruittree';
}

// The house/tower PAIR — the two object kinds that are a building you tap to
// open a shop. NOT "has a footprint" (BUILDING_TYPES is the terrain-side test,
// and a market stall / shrine / pot-of-gold has art without being either of
// these) and NOT "exempt from the one-cell seat rule", which is a longer list.
function isBuilding(kind) {
  return kind === 'house' || kind === 'tower';
}

// What counts as hiding the player (and so shows its ghost, Render.syncPlayerGhost)
// while it stands behind it: buildings and trees of medium canopy or larger
// (treeSizeClass). Every other prop — small trees, rocks, lamps, stalls — never does.
function fadesOverPlayer(o) {
  return !!o && (isBuilding(o.kind) || (isTreeLike(o.kind) && treeSizeClass(o) !== 'small'));
}

// Each ordinary surface chest keeps its disguise across reloads and visits.
// A separate seeded stream leaves its loot and all world placement unchanged.
function chestHidesMimic(o) {
  return !!o && o.kind === 'chest' && !!o.id && !(o.depth > 0)
    && !o.cache && !o.fixedLoot && !o.crate && !restocks(o) && !macroFor(o)
    && !isBikeRack(o) && !isBarrel(o) && !produceStandFor(o)
    && chestTier(o) === 2 && makeRng32(fnv1a(o.id + '#mimic'))() < 0.15;
}

// A CLAY POT may hold a SNAKE (the roster's grass lurker): one surface clay
// pot in five (loot.js barrelProfile's clay-pot row — never a barrel, an
// urn or a pottery stack, and never a cave store), on a stream of its own so
// the pot's loot and the world's placement are untouched. The smash still
// rolls the pot's take; the snake comes out on top of it (scene_creatures.js
// _revealMimic with the snake kind — the chest mimic's ledger).
function potHidesSnake(o) {
  return isBarrel(o) && !!o.id && !(o.depth > 0) && barrelProfile(o).name === 'clay pot'
    && makeRng32(fnv1a(o.id + '#snake'))() < 0.2;
}

// Bone-cache loot and disturbance use independent stable streams. Retrying
// with a full bag cannot reroll either outcome.
function boneCacheReward(o) {
  const rng = makeRng32(fnv1a(o.id + '#bone-loot')), roll = rng();
  if (roll < .5) return { kind: 'empty' };
  return { kind: 'item', id: roll < .9
    ? ['torch', 'rope', 'trap_disarm_kit'][Math.floor(rng() * 3)] : 'bones_scroll', qty: 1 };
}
function boneCacheSkeleton(o) {
  return makeRng32(fnv1a(o.id + '#bone-skeleton'))() < .25;
}

// A chest's HARDCODED payload → the reward shape pickReward would have
// returned, so both kinds of chest leave the handler down the same paths.
//
// Two payload shapes exist. `{id, qty}` is a stack of an item (the four spawn
// supply crates). `{kind:'relic'|'armor', slot, tier}` is a piece of gear (the
// spawn relic chest's wooden tool) — and gear cannot simply be handed over the
// way an item can: the player may already be wearing something better in that
// slot by the time they open it, and equipping the fixed payload regardless
// would DOWNGRADE them for opening a chest. reconcileRelicOffer is the rule
// the rest of the game settles that with (walk the slot up from what's owned,
// cash out to gold along the way), so a fixed gear payload goes through it too
// — meaning the payload names the FLOOR of what the chest is worth, not a
// promise that this exact tier is what comes out.
function fixedChestReward(fixedLoot, save) {
  if (!fixedLoot) return null;
  if (fixedLoot.kind === 'relic' || fixedLoot.kind === 'armor') {
    const offer = { kind: fixedLoot.kind, slot: fixedLoot.slot, tier: fixedLoot.tier, jackpot: 0 };
    // reconcileRelicOffer handles both gear kinds (rolled.kind picks the right
    // save table — relics vs armor) — see rarity.js. Route BOTH here, not just
    // relic, so a fixed armor payload can't downgrade equipped armor either.
    if (typeof reconcileRelicOffer === 'function') {
      const out = reconcileRelicOffer(offer, save, Math.random);
      if (out) { out.consolation = 0; return out; }
    }
    return offer;
  }
  return { kind: 'item', id: fixedLoot.id, qty: fixedLoot.qty, consolation: 0 };
}

// Plain-rock base drop: rockfruit + a 10% chance of one coal. Shared by the
// mineralrock 'isPlain' branch below AND the cave-wall dig handler in
// interact.js (loaded after this module, so the runtime reference is safe) —
// both used to hardcode this table separately. Only the BASE table lives
// here: mineralrock layers its own bar-chance loop on top afterward, while
// cave walls take the base table as-is — that split is deliberate, not an
// oversight.
//
// `stones` is HOW MANY STONES THE SPRITE SHOWS (SpriteLayout.plainRockStones —
// 2 for the pair variant, 1 for the singles); the rock pays out EXACTLY that
// many — no roll, so a pair is always 2 and a single always 1, and what you
// see is what you get.
// Flint on PLAIN_ROCK_FLINT_P of breaks.
const PLAIN_ROCK_FLINT_P = 0.10;
// Copper stays at 1/8; the extra rarity rises smoothly to 3x at Frost.
// These are independent bonus rolls on ordinary rocks, not the guaranteed
// primary bar paid by a named ore deposit.
function plainRockBarChance(tier) {
  if (!Number.isInteger(tier) || tier < 2 || tier > 7) return 0;
  return 1 / (2 * tier * tier * Math.pow(3, (tier - 2) / 5));
}
function plainRockBaseDrop(scene, stones, flintBearing = false) {
  const qty = stones == null ? 1 : stones;
  scene.addToInv('rubble', qty);
  if (flintBearing || Math.random() < PLAIN_ROCK_FLINT_P) scene.addToInv('flint_shard', 1);
  return qty;
}
// A PLAIN rock: a cave rock or a T1 surface rock with no named deposit —
// bare-hand-breakable, drawn off SpriteLayout.PLAIN_ROCK_VARIANTS, paid off
// the base table above. The one test the gate, the tier-shortfall, the
// completion and the glint below all read.
function isPlainRock(o) {
  return !!o && !mineralDeposit(o) && (o.caveVariant != null || (o.yieldTier || 1) <= 1);
}

// Quarry rubble takes more work for one stone; ore deposits and walls keep
// their own costs and yields. Bonus finds still use the ordinary rock rolls.
const QUARRY_ROCK_RULES = Object.freeze({ energyMul: 1.5, stones: 1 });
function quarryRockRules(o) {
  return o?.kind === 'mineralrock' && o.zoneKind === 'quarry' && isPlainRock(o) ? QUARRY_ROCK_RULES : null;
}

// One first find per surface quarry, shared by every tile seeing its anchor.
// A matching gem already paid by mining satisfies the find without duplication.
const QUARRY_GEM_CHANCE = 0.10;
function quarryGemContext(scene, rock) {
  const depth = scene.depth || 0;
  if (depth === 1 && rock.quarryId) return rock.quarryId;
  if (depth !== 0 || !scene.cellAt || typeof Zones === 'undefined') return null;
  const cell = scene.cellAt(rock.x, rock.y);
  const entry = WorldGen.tileCache.get(WorldGen.tileKey(cell.tx, cell.ty));
  const zone = Zones.at(entry, cell.ix, cell.iy);
  return zone?.kind === 'quarry' ? `${zone.anchor.gx},${zone.anchor.gy}` : null;
}
function quarryGem(ctx, rock, foundItems = new Set(), rng = Math.random) {
  const { scene, save } = ctx;
  const key = quarryGemContext(scene, rock);
  if (key == null) return false;
  const gem = GEM_DEPOSITS[quarryGemDeposit(key)].item;
  const alreadyFound = foundItems.has(gem);
  // Cave deposits pay their pictured gem, but do not roll the surface bonus.
  if ((scene.depth || 0) !== 0 && !alreadyFound) return false;
  const mined = save.quarryMined;
  const reward = !mined[key] || rng() < QUARRY_GEM_CHANCE;
  mined[key] = true;
  if (!reward && !alreadyFound) return false;
  const name = ITEM_BY_ID[gem].name;
  if (!alreadyFound) {
    scene.addToInv(gem, 1);
    scene.flashLoot(`+1 ${name}`, '#a7ffb0', 1, gem);
  }
  const icon = scene.renderItemIcon?.(gem, 64, 'inline') || '';
  scene.showMessageModal?.({ art: gem === 'sapphire' ? 'quarry_sapphire' : undefined,
    kind: 'story', title: 'Inside the rock',
    body: `${icon ? icon + '\n' : ''}Inside the rock... ${name}.\n<em>precious...</em>` });
  return true;
}

// The gem an ORE rock (T4+) may hold beside its bar, per yield tier, and how
// often. The T7 (frost) rock's headline gem is the diamond — listed FIRST so
// it reads as the primary — with the emerald as its secondary. pickFromArray
// rolls the list uniformly. Both tables are also what the glint rock's
// crystal odds derive from (GLINT_ROCK_FINDS).
const GEM_BY_TIER = { 4: ['sapphire'], 5: ['ruby'], 6: ['emerald'], 7: ['diamond', 'emerald'] };
const GEM_P_BY_TIER = { 4: 0.25, 5: 0.35, 6: 0.40, 7: 0.50 };

// ── The GLINT ROCK ────────────────────────────────────────────────────────
// One plain rock in twenty (SHINY_RATE.rock, off the rock's id like every
// shiny — the same rocks glint for every player, and a cave rock's id is its
// cell too) catches the light for a moment every 10-60 s. Breaking it pays
// what any plain rock pays PLUS ONE GUARANTEED FIND, drawn from the plain
// rock's own rarity ladder: flint at its base chance, each bar at its bonus
// chance, and a crystal — the sapphire, the T4 gem — at the gold rock's own
// gem odds against its bar (GEM_P_BY_TIER[4] × the T4 bar chance). So a
// glint rock's find is most often flint or copper, sometimes iron, rarely a
// gem — the ordinary luck of a hundred rocks, promised on this one.
// Identity and drop are ONE predicate (isGlintRock); render.js reads it for
// the glint and never keeps a list of glinting rocks.
function isGlintRock(o) {
  return isPlainRock(o) && isShiny(o.id, SHINY_RATE.rock);
}
const GLINT_ROCK_FINDS = Object.freeze([
  Object.freeze({ id: 'flint_shard', weight: PLAIN_ROCK_FLINT_P }),
  ...[2, 3, 4, 5, 6, 7].map(t => Object.freeze({ id: mineralBarId(t), weight: plainRockBarChance(t) })),
  Object.freeze({ id: GEM_BY_TIER[4][0], weight: GEM_P_BY_TIER[4] * plainRockBarChance(4) }),
]);
function glintRockFind(rng) {
  return weightedPickBy(GLINT_ROCK_FINDS, f => f.weight, rng).id;
}
// When a glint rock glints: its own BEAT (util.js beatPhase) — a period of
// 10-60 s off the rock's id, the glint showing GLINT_ROCK_SHOW_MS once per
// period. Returns the glint's progress 0..1 while it shows, else -1.
const GLINT_ROCK_PERIOD_MS = Object.freeze({ min: 10000, max: 60000 });
const GLINT_ROCK_SHOW_MS = 700;
const GLINT_ROCK_BEAT = Object.freeze({ salt: 'glint', minMs: GLINT_ROCK_PERIOD_MS.min, maxMs: GLINT_ROCK_PERIOD_MS.max, showMs: GLINT_ROCK_SHOW_MS });
function glintRockPeriodMs(id) { return beatPeriodMs(id, GLINT_ROCK_BEAT); }
function glintRockPhase(id, nowMs, revealStartedMs) { return beatPhase(id, nowMs, GLINT_ROCK_BEAT, revealStartedMs); }

// A CAVE WALL dug out — by a tap (interact.js cave-wall) or by walking into
// it (app.js auto-mine), both through here: always one stone, and flint on
// CAVE_WALL_FLINT_P of digs (a wall is where the flint is — a plain rock
// gives it a third as often).
const CAVE_WALL_FLINT_P = 0.30;
function caveWallDrop(scene) {
  scene.addToInv('rubble', 1);
  if (Math.random() < CAVE_WALL_FLINT_P) scene.addToInv('flint_shard', 1);
  return 1;
}

// THE TOOL-GATE LINE (the tree, the rock, a thorny bush): the tool TIER is
// the only actionable half — the player is looking at the thing they just
// tapped, so naming it and the verb spent twenty characters restating the
// obvious (util.js MAP_MSG_MAX).
function needToolLine(reqTier, tool) {
  const need = TIER_BY_NUM[reqTier]?.name || 'better';
  return `Requires ${need} ${tool}.`;
}
// The pick tier an ORE rock asks for: its deposit's, its own, else one under
// its yield tier. A plain rock is ungated (the gate tests that first).
function rockReqTier(o) {
  return mineralDeposit(o)?.requiredTier || o.requiredTier || Math.max(1, (o.yieldTier || 1) - 1);
}

// A PAGE STONE (INTERACTABLES.infoboard / .bottle): one Book page a UTC
// day, the waystone's lane — a recurring site (its row of
// Macros.DAILY_VISIT_KINDS: the day ledger, the glow, the one refusal shape).
// Until Oct 2026 the board and the bottle were once-ever in save.opened.
function pageStone(row) {
  return {
    custom: (ctx, o) => {
      const { scene, sx, sy } = ctx;
      if (typeof scene._bookRead !== 'function') return true;
      const visit = Macros.beginDailyVisit(ctx, o, { row });
      if (!visit || !visit.claim()) return true;
      visit.finish();
      const { body } = scene._bookRead();
      if (typeof scene.showMessageModal === 'function') {
        scene.showMessageModal({ title: row.name, body, kind: 'story', art: row.art });
      } else {
        scene.flash(row.read, sx, sy);
      }
      return true;
    },
  };
}

const INTERACTABLES = {
  furniture: { custom: (ctx, o) => ctx.scene.presentFurniture(o) },
  temple: { custom: (ctx, o) => Temples.interact(ctx, o) },
  shrine_spirit: { custom: ({ scene, sx, sy }) => {
    scene.flash('The spirit guards the shrine.', sx, sy);
    return true;
  } },
  // ---- Tree: chop with an axe for wood -------------------------------------
  // Bigger / harder trees demand a sturdier axe and pay out proportionally more
  // wood (treeWoodMul); softwood fells a tier easier, hardwood a tier harder
  // (treeAxeReqTier). A chopped stump is skipped so its cell stays tillable.
  tree: {
    tool: 'axe',
    spent: (o, ctx) => isSpent(o, spentSets(ctx.scene, ctx.save)),
    spentAction: 'skip',
    gate: (o, save) => {
      const reqTier = treeAxeReqTier(o);
      return (save.relics?.axe?.tier || 0) < reqTier ? needToolLine(reqTier, 'axe') : null;
    },
    energy: (save, o) => (typeof effectiveChopCost === 'function')
      ? effectiveChopCost(save.relics, o) : 0,
    complete: (ctx, o) => {
      const { scene, save, sx, sy } = ctx;
      const woodMul = treeWoodMul(o);
      const wood = randInt(2, 3) * woodMul;
      o.chopped = true;
      if (!save.chopped.includes(o.id)) save.chopped.push(o.id);
      // A tree the player PLANTED (an acorn) lives in save.fruittrees and is
      // re-injected into its tile on every load. Felling it has to retire the
      // record, or spawnInTile keeps rebuilding a tree that only the chopped
      // list hides — and the list grows a dead entry per fell, forever.
      if (o.planted && save.fruittrees) {
        save.treeStumps ||= [];
        if (!save.treeStumps.some(p => p.id === o.id)) save.treeStumps.push({ id: o.id, x: o.x, y: o.y, depth: o.depth || 0, species: o.species, _objectArt: o._objectArt });
        save.fruittrees = save.fruittrees.filter(f => f.id !== o.id);
      }
      scene.addToInv('wood', wood);
      // ACORN — the axe tier's other reward (acornDropChance, items.js): a
      // sapling that plants a new timber tree, so a felled wood can be
      // replanted. ACORN_P_BASE bare-handed, climbing geometrically to
      // ACORN_P_FROST with a Frost axe (10% → certain, today).
      const gotAcorn = Math.random() < acornDropChance(save.relics);
      if (gotAcorn) scene.addToInv('acorn', 1);
      persistSave(save);
      // Say what came off the tree, like mining / harvesting / fishing do.
      // The glyph follows the species: conifers keep 🌲,
      // everything else gets the broadleaf 🌳.
      const conifer = /pine|fir|spruce|cedar/i.test(treeSpeciesName(o) || '');
      scene.flash(o.size === 'bush' ? `🌿 Cleared a bush.`
                : `${conifer ? '🌲' : '🌳'} Felled ${treeSpeciesName(o)} tree.`, sx, sy);
      scene.flashLoot(`+${wood} ${ITEM_BY_ID.wood?.name || 'Wood'}`, undefined, 1, 'wood');
      if (gotAcorn) scene.flashLoot(`+1 ${ITEM_BY_ID.acorn?.name || 'Acorn'}`, '#d9b382', 1.1, 'acorn');
      // Rare shiny tree — 10× wood value in cash + a memory.
      if (isShiny(o.id, SHINY_RATE.tree)) scene.awardShinyBonus('wood', sx, sy);
    },
  },

  // ---- Mineral rock: mine with a pick for stone / ore / gems ---------------
  // "Plain rock" (a cave variant or a T1 deposit) is bare-hand-breakable and
  // drops stone + a small chance of a sliver of ore. Ore rock (T2+) is pick-tier
  // gated and drops exactly one namesake bar + coal + tier-rolled gems.
  mineralrock: {
    tool: 'pickaxe',
    spent: (o, ctx) => isSpent(o, spentSets(ctx.scene, ctx.save)),
    spentAction: 'consume',
    gate: (o, save) => {
      if (isPlainRock(o)) return null;   // plain rock is ungated
      return (save.relics?.pickaxe?.tier || 0) < rockReqTier(o) ? needToolLine(rockReqTier(o), 'pick') : null;
    },
    // Shared tool-tier baseline (9 bare → 1 Frost via effectivePickCost) OR a
    // +9-per-tier surcharge when the rock out-tiers the pick, whichever is more.
    energy: (save, o) => {
      const pickTier = save.relics?.pickaxe?.tier || 0;
      const rockTier = mineralDeposit(o)?.yieldTier || o.yieldTier || 1;
      const cost = Math.max(effectivePickCost(save.relics), 9 * (rockTier - pickTier));
      // Energy uses whole pips; preserve the 50% increase in expectation.
      return probEnergy(cost * (quarryRockRules(o)?.energyMul || 1));
    },
    complete: (ctx, o) => {
      const { scene, save } = ctx;
      scene.brokenRockSet.add(o.id);
      const foundItems = new Set();
      const quarryId = quarryGemContext(scene, o);
      const quarryItem = quarryId == null ? null : GEM_DEPOSITS[quarryGemDeposit(quarryId)].item;
      const addLoot = (id, n) => {
        foundItems.add(id);
        scene.addToInv(id, n);
      };
      const deposit = mineralDeposit(o);
      if (deposit) {
        addLoot(deposit.item, deposit.quantity);
        // Only the assigned gem participates in this quarry's discovery.
        if (quarryItem === deposit.item)
          quarryGem(ctx, o, foundItems);
        persistSave(save);
        scene.flashLoot(`+${deposit.quantity} ${ITEM_BY_ID[deposit.item]?.name || deposit.item}`, '#a7ffb0', 1, deposit.item);
        return;
      }
      if (isPlainRock(o)) {
        // Plain rock — stone, coal on ~10% (shared base table, see
        // plainRockBaseDrop), plus the shared, tier-steepened bonus-bar
        // chances, on top of the base — and, on a GLINT rock, one
        // guaranteed find off that same ladder (glintRockFind).
        // Quarry rubble pays one stone regardless of its pile silhouette.
        // Elsewhere the original pair/single artwork still owns the quantity.
        const flintBearing = mineralRockMaterial(o) === 'flint';
        const qty = plainRockBaseDrop(scene, quarryRockRules(o)?.stones ?? SpriteLayout.plainRockStones(o), flintBearing);
        let flashId = flintBearing ? 'flint_shard' : 'rubble';
        for (let t = 2; t <= 7; t++) {
          if (Math.random() < plainRockBarChance(t)) {
            const bar = mineralBarId(t);
            if (bar) { addLoot(bar, 1); flashId = bar; }
          }
        }
        if (isGlintRock(o)) {
          // The glint's promise: one find, always, rolled AFTER the chance
          // rolls so it upstages them in the toast. A crystal is a gem find
          // and takes the ore rock's jackpot fanfare.
          let find = glintRockFind();
          if (find === 'sapphire' && quarryItem) find = quarryItem;
          addLoot(find, 1);
          flashId = find;
          if (GEM_BY_TIER[4].includes(find) && typeof scene.flashJackpot === 'function') scene.flashJackpot(1);
        }
        quarryGem(ctx, o, foundItems);
        persistSave(save);
        const item = ITEM_BY_ID[flashId];
        // Report the REAL count. A bar upstages the stones in the toast and
        // only ever drops one at a time, so it stays "+1"; stones say how many
        // actually went in the bag — this line read "+1 Rock" while handing
        // over three, the one loot path that under-reported itself (the cave
        // wall's own toast in interact.js has always flashed its qty).
        const flashQty = (flashId === 'rubble') ? qty : 1;
        scene.flashLoot(`+${flashQty} ${item?.name || flashId}`, '#a7ffb0', 1, flashId);
        return;
      }
      // Ore-bearing rock — exactly ONE bar of the indicated type, plus a coal
      // nugget and a tier-rolled gem on T4+.
      addLoot('flint_shard', randInt(1, 2));
      const t = o.yieldTier || 1;
      const primaryBar = mineralBarId(t) || mineralBarId(2);
      addLoot(primaryBar, 1);
      let flashId = primaryBar;
      let gemsFound = 0;
      // One gem per tier of the ladder (GEM_BY_TIER / GEM_P_BY_TIER above).
      const gems = GEM_BY_TIER[t];
      if (gems && Math.random() < (GEM_P_BY_TIER[t] || 0)) {
        const gemId = quarryItem || pickFromArray(gems);
        addLoot(gemId, 1);
        flashId = gemId;
        gemsFound++;
      }
      // T7 rocks have a bonus 25% chance for a second ruby on top — a lesser
      // gem, so the diamond stays the T7 headline.
      if (t === 7 && !quarryItem && Math.random() < 0.25) {
        addLoot('ruby', 1);
        flashId = 'ruby';
        gemsFound++;
      }
      quarryGem(ctx, o, foundItems);
      persistSave(save);
      // Finding a gem fires the jackpot fanfare on top of the loot flash.
      if (gemsFound >= 1 && typeof scene.flashJackpot === 'function') {
        scene.flashJackpot(gemsFound);
      }
      const item = ITEM_BY_ID[flashId];
      scene.flashLoot(`+1 ${item?.name || flashId}`, '#a7ffb0', 1, flashId);
    },
  },

  // ---- Fruit tree: instant harvest, respawn-timer gated --------------------
  // Not a tool interaction (no axe/pick, no work wheel, no energy) — handled
  // via `custom`. A planted sapling must mature (PLANTED_TREE_GROW_MS, a day)
  // before its first pick,
  // and each tree fruits once per 24h.
  fruittree: {
    custom: (ctx, o) => {
      const { scene, save, sx, sy } = ctx;
      const now = Date.now();
      const state = Crops.fruitTreeState(o, Ledger.until(save.fruitPicked, o.id), now);
      if (!state.ready) {
        scene.flash(Macros.waitLine(state.mature ? 'Picked' : 'Still growing', state.remainingMs), sx, sy);
        return true;
      }
      Crops.markFruitPicked(save, o.id, now);
      // A fruit tree's species IS the item it hands out, so it must be one.
      // The starter provisioning once tamed the fruit tree nearest spawn into
      // species 'pine' (home.js makeStarterUsable — fixed there), and 'pine'
      // is not an item: the pick flashed "harvested pine" and Inventory.add
      // dropped it on the floor. The source is fixed, but the bin objects a
      // tile is rebuilt from are shared for the session and a stale cached
      // home.js can still stamp them, so the tree repairs itself here: a
      // species that is not a produce item reverts to apple, in place, so the
      // pick, the flash and the shiny bonus all agree on one real fruit.
      if (!ITEM_BY_ID[o.species] || ITEM_BY_ID[o.species].kind !== 'produce') o.species = 'apple';
      const n = randInt(1, 2);
      scene.addToInv(o.species, n);
      ctx.dirty = true;
      const item = ITEM_BY_ID[o.species];
      scene.flashLoot(`harvested ${item?.name || o.species}`, '#a7ffb0', 1, o.species);
      // Rare shiny fruit tree — 10× fruit value in cash + a memory.
      if (isShiny(o.id, SHINY_RATE.tree)) scene.awardShinyBonus(o.species, sx, sy);
      return true;
    },
  },

  // ---- Ground stack: a loose pile of items, tap to pick up -----------------
  // Already-picked stacks are filtered at render time, but the tap loop walks
  // all objects regardless of save state, so guard again (returns 'skip' so the
  // tap falls through to the next object in case a tap races a re-render).
  groundstack: {
    custom: (ctx, o) => {
      const { scene, save } = ctx;
      if (isSpent(o, spentSets(scene, save))) return 'skip';
      const qty = Math.max(1, o.qty || 1);
      if (Inventory.roomFor(save, o.itemId) < qty) {
        scene.flash(`Make room for ${qty} ${ITEM_BY_ID[o.itemId]?.name || o.itemId}.`, ctx.sx, ctx.sy);
        return true;
      }
      scene.addToInv(o.itemId, qty);
      scene.questEvent?.('pickup');
      save.picked = [...save.picked, o.id];
      ctx.dirty = true;
      const item = ITEM_BY_ID[o.itemId];
      scene.flashLoot(`+${qty} ${item?.name || o.itemId}`, undefined, 1, o.itemId);
      return true;
    },
  },

  roadsign: {
    custom: (ctx, o) => {
      const { scene } = ctx, SV = typeof StreetVariants !== 'undefined' ? StreetVariants : null;
      const looks = SV ? SV.signLooks(o) : [];
      const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      // A street continuing through the junction can have several bearings.
      const routes = [];
      for (const { direction, title, variant } of o.directions || []) {
        let route = routes.find(r => r.variant === variant && r.title === title);
        if (!route) { route = { title, variant, headings: [] }; routes.push(route); }
        if (!route.headings.includes(direction)) route.headings.push(direction);
      }
      const own = looks.find(row => row.id === o._street);
      if (own && !routes.some(r => r.variant === own.id))
        routes.unshift({ title: own.label || own.title, variant: own.id, headings: ['Here'] });
      const placed = new Set();
      const rows = routes.map(({ title, variant, headings }) => {
        const index = looks.findIndex(row => row.id === variant);
        const slot = index >= 0 && !placed.has(index) ? `<span data-modal-action="${index}"></span>` : '';
        if (slot) placed.add(index);
        return `<li><div><strong>${esc(title)}</strong><small>${headings.map(esc).join(' · ')}</small></div>${slot}</li>`;
      });
      const open = () => scene.showMessageModal({ kind: 'note', kindLabel: 'Roadside directions', art: 'roadside_directions',
        body: rows.length ? `<ul class="roadsign-routes">${rows.join('')}</ul>`
          : '<p class="roadsign-routes">No connecting routes are mapped nearby.</p>',
        actions: looks.map(row => ({ label: 'Look', inline: true,
          onClick: () => scene.showMessageModal({ ...SV.lookStory(row), okLabel: 'Back', onDismiss: open }) })) });
      open();
      return true;
    },
  },

  // ---- Chest: the full open-and-loot ceremony ------------------------------
  // Handles the recurring sites on a chest's rails (a bike
  // rack, a wagon, the chapel's blessing, a crate — Macros.DAILY_VISIT_KINDS),
  // left-for-later held loot, fixed starter payloads, produce-stand items,
  // and the rarity-rolled item / relic / armor / gold results, with a
  // bag-full TAKE/LEAVE modal.
  chest: {
    // Chest loot IS luck-aware, but not from here: pickReward() (rarity.js)
    // reads permanent luck straight off `save`. The GATHER drops in this
    // registry (wood, ore, gems, fruit) are not — the declarative `luck` field
    // that would have made them so shipped switched OFF and was removed.
    custom: (ctx, o) => {
      const { scene, save, sx, sy } = ctx;
      // A RECURRING SITE whose row owns the whole tap (the pot's burst, the
      // rack's push, the wagon's hire). A hook answering null hands the tap
      // back (a scene without the burst wired — a plain chest then).
      const row = Macros.visitKindForObject(o);
      if (row?.open) {
        const done = row.open(ctx, o);
        if (done != null) return done;
      }
      // Pots and barrels smash once. Keep their broken remains and record
      // the take in the permanent chest ledger, including empty rolls.
      if (isBarrel(o)) {
        if (save.opened.includes(o.id)) {
          scene.flash('Already smashed.', sx, sy);
          return true;
        }
        if (isExplosiveBarrel(o) && typeof ExplosiveBarrels !== 'undefined' && ExplosiveBarrels.arm(scene, o)) return true;
        save.opened.push(o.id);
        ctx.dirty = true;
        const sting = barrelProfile(o).openingSting;
        if (sting) scene._sting?.(sting, o.x, o.y);
        if (potHidesSnake(o) && scene._revealMimic?.(o, 'snake')) scene.flash('A snake slips out of the pot!', sx, sy);
        const got = rollBarrel(o);
        if (got.kind === 'empty') { scene.flash(barrelFlash(got), sx, sy); return true; }
        // A small container (isSmallContainer): a new item opens the card, an
        // already-carried one toasts. A Book read deferred behind the card is
        // released by whichever presentation runs — the card's onDismiss, or
        // the toast at once (Rewards.present fires onDismiss in toast mode) —
        // so a scene without the card never strands the read.
        const newItem = got.kind === 'item' && !carriesItem(save, got.id);
        Rewards.apply(save, got, scene, { deferBookRead: newItem });
        const onDismiss = () => scene._revealPendingBookReads?.();
        const art = chestOpeningArt(o);
        const look = chestLook(o);
        const kindIcon = scene.worldIconHTML?.(look.texKey, 26, look.frame);
        if (!(newItem && Rewards.present(scene, got, { extra: { kind: 'treasure',
          header: `Inside the ${look.barrelName}`,
          kindIcon, art: art || undefined, onDismiss } }))) {
          Rewards.present(scene, got, { mode: 'toast', text: barrelFlash(got), extra: { onDismiss } });
        }
        return true;
      }
      // Produce/food stands are MARKETS, not one-shot chests: tapping opens a
      // repeatable buy modal that SELLS the themed produce (loot.js
      // produceStandFor) at par value (PRICES[item], no shop markup). The stall
      // never goes into save.opened — a market doesn't get "picked clean".
      const stand = (typeof produceStandFor === 'function') ? produceStandFor(o) : null;
      if (stand && typeof scene.presentMarketStandOffer === 'function') {
        scene.presentMarketStandOffer(sx, sy, stand);
        return true;
      }
      // Macro venues reopen their own services. Chapels use the daily reward
      // ceremony below; the other venues present their own dialog.
      const macro = (typeof macroFor === 'function') ? macroFor(o) : null;
      if (macro) {
        if (macro.kind !== 'chapel') {
          if (typeof scene.presentMacro === 'function') scene.presentMacro(sx, sy, o, macro);
          return true;
        }
      }
      const chapel = row === Macros.DAILY_VISIT_KINDS.chapel;
      const held0 = save.chestHold[o.id];
      if (row) {
        // A recurring row (the chapel's service lane, a crate's restock days)
        // is read through the table. A left-for-later roll is still this
        // place's (claimed when taken), so it replays whatever the day.
        if (!held0 && Macros.rowUsed(save, row, o)) {
          scene.flash(Macros.waitLine(row.spent, Macros.rowWaitMs(save, row, o)), sx, sy);
          return true;
        }
        // The chapel's first visit tells what the place is, and the blessing
        // follows when the story is tapped away (a story never opens on top
        // of a dialog).
        if (chapel && typeof scene._macroStory === 'function' && scene._macroStory('chapel', () => {
          const again = { scene, save, sx, sy, dirty: false };
          INTERACTABLES.chest.custom(again, o);
          if (again.dirty) Save.persist(save);
        }, o)) return true;
      } else if (save.opened.includes(o.id)) { scene.flash('Picked clean already.', sx, sy); return true; }
      // Dedicated progression chests must deliver their key item; their stable
      // ids are not eligible for the ordinary mimic replacement roll.
      if (!held0 && !o.keyItemId && chestHidesMimic(o) && scene._revealMimic?.(o)) {
        // The disguise is spent before another tap can open it or roll loot.
        // Defeating the revealed creature pays the ordinary monster reward.
        save.opened.push(o.id);
        ctx.dirty = true;
        scene.flash('The chest snaps at you!', sx, sy);
        return true;
      }
      // The hero glyph every ceremony below opens with: the sprite this chest
      // was standing as, off the SAME resolver render.js draws it from
      // (loot.js chestLook), so a crate opens under a crate and a trunk under
      // a trunk instead of both under the TREASURE diamond. '' falls back to
      // the kind's emoji — a market stand and a coin-burst pot never reach
      // here (both return above), so in practice it is the trunk or the box.
      const iconLook = typeof chestLook === 'function' ? chestLook(o) : null;
      const kindIcon = (iconLook && scene.worldIconHTML)
        ? scene.worldIconHTML(iconLook.texKey, 26, iconLook.frame) : '';
      // The chapel's blessing opens on the chapel's own painting and name the place.
      const dress = (chapel && typeof Macros !== 'undefined')
        ? { art: Macros.KIND_TRANSACTION.chapel.art, header: Macros.KIND_TRANSACTION.chapel.title }
        : { art: chestOpeningArt(o) || undefined, ...(o.cache ? { header: 'Inside the ' + cacheType(o).name.toLowerCase() } : {}) };
      // Every path below that actually spends the chest goes through this, so
      // the starter ladder's "open a crate" step is credited exactly once no
      // matter which branch (item / relic / gold / partial take) claimed it.
      // A recurring row spends into its ledger lane (Macros.markUsed), never
      // save.opened. The chapel is no chest for the 'chest' quest (its visit
      // has its own daily reward). Chest openings still advance the starter tutorial.
      const liftDepth = o.depth ?? scene.depth ?? 0;
      const liftTier = o.tierSeed || 1;
      const dedicated = (typeof KeyItems !== 'undefined') ? KeyItems.resolveDedicatedChest(save, o) : null;
      const liftChest = !row && !stand && o.kind === 'chest' && !isBarrel(o) && liftDepth > 0;
      const progressionChest = !row && !stand && !o.fixedLoot && !o.crate && !dedicated
        && !iconLook?.macro && !iconLook?.barrel && !iconLook?.bike && !iconLook?.wagon
        && (iconLook?.texKey === 'chest' || !!iconLook?.box);
      const progressionTier = chestBaseTier(o);
      const pityRow = progressionChest && (typeof KeyItems !== 'undefined')
        ? KeyItems.checkPity(save, { source: 'chest', depth: liftDepth, tier: progressionTier })
        : null;
      const legacyProgId = !pityRow && progressionChest ? DungeonProgression.treasureDue(save, { depth: liftDepth, tier: progressionTier }) : null;
      const progressionItem = pityRow?.kind === 'item' ? pityRow.id : legacyProgId;
      const routeParts = liftChest && Elevators.partsDue(save, liftDepth, liftTier);
      const repairParts = liftChest && liftDepth === 1 && Elevators.partsDue(save);
      const markOpened = (discarded = false) => {
        if (row) Macros.markUsed(save, row, o);
        else save.opened.push(o.id);
        if (progressionChest) DungeonProgression.recordTreasure(save, liftDepth, progressionTier);
        if (typeof KeyItems !== 'undefined') {
          if (dedicated?.keyItem) KeyItems.markFound(save, dedicated.keyItem.id);
          else if (progressionChest || dedicated?.fallbackTier) {
            KeyItems.recordRoll(save, { source: 'chest', depth: liftDepth, tier: progressionTier },
              discarded ? null : (pityRow?.id || progressionItem || null));
          }
        }
        if (liftChest) Elevators.recordChest(save, liftDepth, liftTier);
        if (chapel) return;
        if (typeof DungeonProgression !== 'undefined' && Inventory.count(save, 'portal_stone') > 0) DungeonProgression.state(save).portalStoneFound = true;
        scene.questEvent?.('chest');

      };
      if ((routeParts || repairParts) && !progressionItem && !pityRow && !dedicated?.keyItem) {
        markOpened();
        delete save.chestHold[o.id];
        ctx.dirty = true;
        scene.showMessageModal({ kind: routeParts ? 'story' : 'note', header: 'Elevator parts', art: 'progression_elevator',
          body: routeParts ? Elevators.PARTS_STORY : (Elevators.isRepaired(save)
            ? 'You found the missing elevator parts. The lift can now reach levels 2 and 3.'
            : 'You found the missing elevator parts. Repair the lift with 9 wood and 9 stone to reach all three underground levels.') });
        return true;
      }
      // A chest previously left-for-later has its exact loot saved in chestHold;
      // reopening replays that same roll. Fresh opens go through pickReward
      // which handles items AND relics (biome-specific weights).
      const held = held0;
      // A chest at a treasure trail's end (HomeArea.isTrailChest) rolls
      // CHEST_TRAIL_TIER_BONUS tiers higher, within its depth's cap.
      const trailEnd = !o.cache && !chapel && !held0 && typeof HomeArea !== 'undefined' && HomeArea.isTrailChest?.(scene, o);
      const chestT = dedicated?.fallbackTier ? dedicated.fallbackTier
        : (chapel ? Macros.chapelRollTier(o)
        : Math.min(typeof chestTierMaxFor === 'function' ? chestTierMaxFor(o.depth) : 7,
          ((typeof chestTier === 'function') ? chestTier(o) : 2) + (trailEnd ? HomeArea.CHEST_TRAIL_TIER_BONUS : 0)));
      if (trailEnd) dress.sub = 'The trail’s end holds a richer find.';
      const theme = chestThemeFor(o);
      let result = held
        ? { kind: 'item', id: held.id, qty: held.n, consolation: held.consolation || 0 }
        : (dedicated?.keyItem
            ? KeyItems.toReward(dedicated.keyItem)
            : (o.fixedLoot && !dedicated?.fallbackTier
            ? fixedChestReward(o.fixedLoot, save)
            : (stand
                ? { kind: 'item', id: stand.item, qty: 2 + Math.floor(Math.random() * 3), consolation: 0 }
                : ((typeof pickReward === 'function')
                    ? pickReward('chest:' + theme, save, undefined, { tier: chestT, depth: chestLootDepth(o),
                        venueProduct: venueProductFor(o) })
                    : null))));
      if (dedicated?.keyItem) {
        if (dedicated.keyItem.header) dress.header = dedicated.keyItem.header;
        if (dedicated.keyItem.sub) dress.sub = dedicated.keyItem.sub;
      } else if (pityRow) {
        result = KeyItems.toReward(pityRow);
        if (pityRow.header) dress.header = pityRow.header;
        if (pityRow.sub) dress.sub = pityRow.sub;
      } else if (progressionItem) {
        result = { kind: 'item', id: progressionItem, qty: 1, consolation: 0 };
      }
      if (result?.id === 'portal_stone') {
        dress.art = 'progression_portal';
        dress.header = 'Progression treasure';
        dress.sub = 'Bring the portal stone to the surface, at least 50 metres from a road. Beyond its light waits the Transcendent Arena: five different victories earn the key to Level 5.';
      } else if (result?.id === 'commerce_key') {
        dress.header = 'Progression treasure';
        dress.sub = 'The Key of Commerce increases the items offered in shops from one to two.';
      }
      result = Rewards.reconcileUnique(save, result);
      if (!result) {
        addMoney(save, 1);
        markOpened();
        ctx.dirty = true;
        scene.flash(`${chapel ? 'A quiet blessing. Go well.' : 'Chest had nothing useful.'}`, sx, sy);
        if (chapel) scene._macroTransaction?.('chapel', `You received ${scene.moneyHTML(1)} as today’s blessing.`);
        return true;
      }
      if (result.kind !== 'item') {
        // GEAR (equipped), PLAIN CASH (the 'cash' class — a purse, no slot)
        // and a BEATEN gear roll (a gold result WITH a slot: reconcileRelicOffer
        // walked the slot up and cashed out): paid, marked and shown by the
        // one presenter (Rewards.present — the card, its line, the fanfare).
        Rewards.apply(save, result, scene);
        markOpened();
        delete save.chestHold[o.id];
        ctx.dirty = true;
        Rewards.present(scene, result, { extra: { ...dress, kindIcon } });
        return true;
      }
      // kind === 'item'
      const lootId  = result.id;
      const lootQty = result.qty;
      const lootCard = Rewards.card(scene, result);
      // A starter supply crate is not treasure. `o.crate` is the same test the
      // renderer uses to draw the box sprite instead of the tier-2 trunk, and
      // the same one the label pass uses to keep its name horizontal — so the
      // ceremony now agrees with both. Everything else, the spawn relic chest
      // included, keeps the treasure header.
      const rewardKind = o.crate ? 'supplies' : 'treasure';
      // A small container (isSmallContainer) acknowledges an already-carried
      // item with a viewport toast. Check before the grant; a spent stack
      // counts as new again. A chest with a line of its own (`dress.sub`: the
      // trail's end, the portal stone) keeps the card — a toast shows no line.
      const toastOnly = isSmallContainer(o) && !dress.sub && carriesItem(save, lootId);
      // If the loot won't fully fit, don't silently drop the overflow — let the
      // player TAKE what fits (chest emptied, rest lost) or LEAVE it for later
      // (chest kept, its exact contents remembered in save.chestHold). Modal
      // buttons fire after this handler returns, so they persist themselves.
      const room = (typeof scene.invRoomFor === 'function') ? scene.invRoomFor(lootId) : Infinity;
      if (lootQty > room) {
        let resolved = false;
        scene.showChestRewardModal({ ...dress,
          ...(chapel ? { art: Macros.KIND_DIALOG.chapel.art, header: Macros.KIND_DIALOG.chapel.label } : {}),
          ...lootCard, kind: rewardKind, kindIcon,
          sub: room > 0
            ? `Bag full — room for only ${room} of ${lootQty}.`
            : 'Your bag is full.',
          actions: [
            { label: 'Leave for later', primary: true, onClick: () => {
              if (resolved) return;
              resolved = true;
              save.chestHold[o.id] = { id: lootId, n: lootQty, consolation: result.consolation || 0 };
              persistSave(save);
              scene.flash?.('Left it in the chest.', sx, sy);
            } },
            { label: room > 0 ? `Take ${room}` : 'Discard', onClick: () => {
              if (resolved) return;
              resolved = true;
              // Discard still claims the chest's coins, without attempting
              // an item grant into a full bag.
              const granted = Rewards.apply(save, room > 0 ? result : { kind: 'gold', amount: result.consolation || 0 }, scene, { deferBookRead: chapel });
              markOpened(room <= 0);
              delete save.chestHold[o.id];
              persistSave(save);
              if (chapel && (granted.accepted > 0 || granted.money > 0)) {
                const gifts = [];
                if (granted.accepted > 0) gifts.push(`${lootCard.name} ×${granted.accepted}`);
                if (granted.money > 0) gifts.push(scene.moneyHTML(granted.money));
                scene._macroTransaction?.('chapel', `You received ${gifts.join(' and ')} as today’s blessing.`,
                  () => scene._revealPendingBookReads?.());
              }
            } },
          ],
        });
        Rewards.jackpot(scene, result);
        return true;
      }
      // Fits fully — take it and empty the chest.
      // deferBookRead: a Book grant would otherwise pop its read modal right
      // here, before showChestRewardModal below even mounts — two modals at
      // once. Queue it and reveal once the "you found a Book" ceremony is
      // dismissed instead (see addToInv / _revealPendingBookReads in app.js);
      // a no-op for every other loot id. A toast fires onDismiss at once.
      Rewards.apply(save, result, scene, { deferBookRead: true });
      markOpened();
      delete save.chestHold[o.id];
      ctx.dirty = true;
      Rewards.present(scene, result, { mode: toastOnly ? 'toast' : 'card', extra: { ...dress, kind: rewardKind, kindIcon,
        onDismiss: () => scene._revealPendingBookReads?.() } });
      return true;
    },
  },

  // ---- Well / fountain: a landmark on the quest trail ----------------------
  // OSM amenity=fountain — a water source on dry land that cures conditions.
  well: {
    custom: (ctx, o) => {
      const { scene, save, sx, sy } = ctx;
      const cleared = Conditions.clearDebuffs(save);
      if (cleared) ctx.dirty = true;
      if (cleared) scene.flash('Debuffs cleared.', sx, sy);
      else scene.flash('Cool, clear water.', sx, sy);
      return true;
    },
  },

  // Tapping hints at the stepping puzzle; only grounded feet light a stone.
  waystone: {
    custom: (ctx, o) => {
      if (!Waystones.isLit(o, ctx.save)) ctx.scene.flash('closer...', ctx.sx, ctx.sy);
      return true;
    },
  },
  infoboard: pageStone(Macros.DAILY_VISIT_KINDS.board),
  // A MESSAGE BOTTLE on the waterline (src/scenic.js BEACH_BOTTLES_PER_TILE):
  // the notice board's lane — one Book page a day — and, unlike the board,
  // picked up: isSpent hides it until the next day's tide.
  bottle: pageStone(Macros.DAILY_VISIT_KINDS.bottle),

  // ---- Influence zones (src/zones.js) --------------------------------------
  // A HEADSTONE (an Old Stones churchyard — churches and cemeteries only).
  // Every tap may raise a ghost (Zones.HEADSTONE_GHOST_P, at any hour — the
  // night's own ghost, creature_ai.js raiseGhostAt); Zones.headstoneHoards
  // (a hash of the stone's id — the same stones for every player) says which
  // hold a one-off find, rolled once from the low-tier chest table and spent
  // in save.opened, the POI delta. The stone itself stays. A variant may
  // keep its pillars quiet through its optional headstones policy.
  headstone: {
    custom: (ctx, o) => {
      const { scene, save, sx, sy } = ctx;
      const policy = typeof ZoneVariants !== 'undefined' && ZoneVariants.byId(o.zoneVariant)?.headstones;
      let paid = false;
      if (policy?.hoards !== false && typeof Zones !== 'undefined' && Zones.headstoneHoards(o.id)
          && !save.opened.includes(o.id)) {
        save.opened = [...save.opened, o.id];
        ctx.dirty = true;
        paid = true;
        grantTreasureRoll(scene, save, sx, sy, '\u{1FAA6}', Zones.HEADSTONE_CONTEXT, { tier: Zones.HEADSTONE_TIER });
      }
      const ghostP = policy?.ghostChance ?? ((typeof Zones !== 'undefined') ? Zones.HEADSTONE_GHOST_P : 0);
      const ghost = ghostP > 0 && Math.random() < ghostP && typeof raiseGhostAt === 'function'
        && raiseGhostAt(scene, o.x, o.y, performance.now(), 'hs');
      if (ghost) scene.flash('The grave stirs\u2026', sx, sy - (paid ? 22 : 0));
      else if (!paid) scene.flash('Here lies someone. At rest.', sx, sy);
      return true;
    },
  },
  // A GROVE SHRINE (one per named park's grove). Once per UTC day per shrine
  // it leaves a gift: one roll of Zones.SHRINE_CONTEXT, claimed in the
  // coin-burst daily ledger (Macros.usedToday / markToday —
  // save.coinBurstClaimed[id + dayKey], pruned of other days), the plain lane
  // the daily crate shares. The chapel uses the same ledger's service lane.
  // While the gift is there it wears the
  // POI light (poiLit) on top of its own; not a rest ring, not a ward — its
  // own light (Lighting.KINDS.shrine) is what keeps the night off.
  bone_cache: {
    custom: (ctx, o) => {
      const { scene, save, sx, sy } = ctx;
      if ((save.opened || []).includes(o.id)) {
        scene.flash('Already searched.', sx, sy); return true;
      }
      const got = boneCacheReward(o);
      if (got.kind === 'item' && Inventory.roomFor(save, got.id) < 1) {
        scene.flash('Make room in your bag first.', sx, sy); return true;
      }
      (save.opened ||= []).push(o.id);
      ctx.dirty = true;
      if (got.kind === 'item') {
        Rewards.apply(save, got, scene);
        scene.flashLoot?.(`Found ${ITEM_BY_ID[got.id].name}.`, '#e5dfc5', 1, got.id);
      } else scene.flash('Only old bones remain.', sx, sy);
      if (boneCacheSkeleton(o)) scene._raiseBoneCacheSkeleton?.(o);
      return true;
    },
  },
  hive: {
    custom: (ctx, o) => {
      const { scene, save, sx, sy } = ctx;
      const visit = Macros.beginDailyVisit(ctx, o);
      if (!visit) return true;
      if (Inventory.roomFor(save, 'syrup') < WorldGen.HIVE_SPEC.syrup) {
        visit.finish();
        scene.flash(`Make room for ${WorldGen.HIVE_SPEC.syrup} syrup.`, sx, sy);
        return true;
      }
      // Reserve the whole swarm before claiming the day: a blocked site must
      // never award syrup without its three defenders.
      const bees = planHiveBees(scene, o);
      if (bees.length !== WorldGen.HIVE_SPEC.bees) {
        visit.finish();
        scene.flash('No room around the hive.', sx, sy);
        return true;
      }
      if (!visit.claim()) { visit.finish(); return true; }
      scene.addToInv('syrup', WorldGen.HIVE_SPEC.syrup);
      for (const { entry, creature } of bees) (entry.creatures ||= []).push(creature);
      scene.flashLoot(`${WorldGen.HIVE_SPEC.syrup} syrup; bees awaken!`, '#f4ce75', WorldGen.HIVE_SPEC.syrup, 'syrup');
      visit.present();
      return true;
    },
  },
  grove_shrine: {
    custom: (ctx, o) => {
      const { scene, save, sx, sy } = ctx;
      const row = Shrines.kindForObject(o);
      if (row.reward === 'coins') {
        scene._coinBurstInteract(sx, sy, o);
        return true;
      }
      return Macros.dailyVisit(ctx, o, {
        row: row.reward ? row : { ...row, body: Shrines.cardBody(o.shrineKind) },
        grant: row.reward ? null : () => {
          Shrines.grant(save, o.shrineKind, Date.now(), scene);
          scene.flash(Shrines.boonFlash(o.shrineKind), sx, sy);
        },
        afterStory: row.reward === 'treasure'
          ? () => grantTreasureRoll(scene, save, sx, sy, '\u{1F33F}', Zones.SHRINE_CONTEXT)
          : null,
      });
    },
  },

  // The looking glass finds a target; only the first visit grants a bag.
  vista_scope: {
    custom: (ctx, o) => {
      const { scene, save, sx, sy } = ctx;
      if (typeof Scenic === 'undefined') return true;
      const st = Scenic.VISTA_STORY;
      const menu = () => scene.presentTelescopeMenu?.(sx, sy, o);
      const prize = Scenic.firstVistaPrize(save);
      let next = menu;
      if (prize) {
        save.vistaRelic = 1;
        ctx.dirty = true;
        const got = (typeof reconcileRelicOffer === 'function') ? reconcileRelicOffer(prize, save, Math.random) : prize;
        Rewards.apply(save, got, scene);
        next = () => {
          const shown = Rewards.present(scene, got, { extra: {
            kind: 'treasure', header: 'For the journey', art: st.story,
            sub: "You'll need this for all the things you'll find with this looking glass!",
            onDismiss: menu,
          } });
          if (!shown) menu();
        };
      }
      const told = scene._storySplashOnce?.(st.story, {
        art: st.story, title: st.title, body: st.body, onDismiss: next,
      });
      if (!told) next();
      return true;
    },
  },

  // ---- Buildings: open their UIs ------------------------------------------
  // House / tower (castle turret) route to the shop. Tall sprites — their
  // wider reach is handled by the tap loop before dispatch.
  house: {
    custom: (ctx, o) => { ctx.scene.shopInteract(ctx.sx, ctx.sy, o); return true; },
  },
  tower: {
    custom: (ctx, o) => { ctx.scene.shopInteract(ctx.sx, ctx.sy, o); return true; },
  },
};

// Ruin masonry uses the same pick work, stone payout and persistent broken
// ledger as loose quarry rocks; its connected artwork only changes its look.
INTERACTABLES.stronghold_wall = INTERACTABLES.mineralrock;

// ── "Already spent", in ONE place ──────────────────────────────────────────
// An opened chest, a chopped tree, a mined-out mineralrock and a picked-up
// groundstack are one state wearing four names: the object is still GENERATED
// (the world is a pure function of where it is), and the save carries only the
// id that says "…except that one" (CLAUDE.md, bucket 2). render.js drops them
// from the draw list and the registry's `spent` rows refuse the tap.
//
// It takes the SETS, not the save, because render.js runs it over every object
// of the 3×3 tile ring EVERY FRAME: the sets are built once for the frame and
// the same object is handed to every call, where a `save` shape would rebuild
// four Sets per object per frame. A tap path builds one with spentSets(), whose
// three `setOf` reads are memoised on the arrays anyway.
//
// It is NOT the `spent` CALLBACK, which is the TAP's question and carries
// `spentAction` with it — those rows are readers of this, not a second lane.
// And it is not "can this be worked": an unopened chest, a fruit tree between
// harvests and a house are all un-spent.
// THE DAY LEDGER, read once per frame: ledger id -> whole UTC days since it
// was last taken (0 = today), for every take the ledger still keeps. Plain
// ids cover crates and recurring gifts; `macro:` ids cover services such as
// the chapel's blessing (macros.js). A recurring site's row says how many
// days a take keeps it (Macros.takenBy). Keys are the id plus an 8-digit
// day, so the id is all but the last eight characters (Macros.ledgerKeyDay
// remembers each day tail it has parsed).
function dayLedgerAges(save) {
  const out = new Map();
  const m = save && save.coinBurstClaimed;
  if (!m || typeof Macros === 'undefined') return out;
  const today = utcDayIndex(Date.now());
  for (const k of Object.keys(m)) {
    if (m[k] !== 1 || k.length <= 8) continue;
    const age = today - Macros.ledgerKeyDay(k);
    if (!(age >= 0)) continue;
    const id = k.slice(0, -8);
    const prev = out.get(id);
    if (prev === undefined || age < prev) out.set(id, age);
  }
  return out;
}

function burnedGroundLookup(scene, save) {
  if (!scene?._groundFireAtWorld || !scene.startWorldM || !scene.originPx ||
      !(scene.mPerPx > 0) || typeof GroundFire === 'undefined') return null;
  // Avoid coordinate work before the first ignition, without enumerating a
  // potentially large permanent history into an array each frame.
  let hasHistory = false;
  for (const key in save?.groundFire) { hasHistory = true; break; }
  if (!hasHistory) return null;
  const now = Date.now();
  return o => {
    if (!GroundFire.flammable(o) || GroundFire.survives(o) ||
        !Number.isFinite(o.x) || !Number.isFinite(o.y)) return false;
    const fire = scene._groundFireAtWorld(o.x, o.y);
    return !!fire && (fire.extinguished || fire.until <= now);
  };
}

function spentSets(scene, save) {
  const s = save || (scene && scene.save) || {};
  return {
    opened: setOf(s.opened),
    burst: dayLedgerAges(s),
    chopped: setOf(s.chopped),
    picked: setOf(s.picked),
    burned: setOf(s.burnedObjects),
    burnedGround: burnedGroundLookup(scene, s),
    // The broken-rock ids live on the scene as a Set already (app.js rebuilds
    // it from save.brokenRocks), so it is passed through rather than rebuilt.
    broken: (scene && scene.brokenRockSet) || new Set(),
    // The UTC day the tide line is laid for (Scenic.tideLive).
    day: utcDayKey(),
  };
}
// Was `o` taken today, by the frame's ledger ages?
function takenToday(o, sets) {
  return !!(sets && sets.burst && sets.burst.get(o.id) === 0);
}
function chestNeverSpent(o) {
  return !!((typeof produceStandFor === 'function' && produceStandFor(o))
    || (typeof macroFor === 'function' && macroFor(o)));
}
// ── What is a SMALL CONTAINER ─────────────────────────────────────────────
// A barrel or clay pot (loot.js isBarrel) and the crate-look box: a starter
// or quarry crate, a tier-1 chest, a bus stop's crate (loot.js chestLook
// `box`, the flag the renderer draws the box sprite from) — never a trunk, a
// wagon, a stall, a bike rack or a macro venue. Its item find opens the loot
// card only when the item is new to the bag; an already-carried item is
// acknowledged with the viewport loot toast (INTERACTABLES.chest, both the
// barrel lane and the chest lane; docs/design/presentation.md).
function isSmallContainer(o) {
  if (!o || o.kind !== 'chest') return false;
  if (isBarrel(o)) return true;
  if (typeof chestLook !== 'function') return false;
  const L = chestLook(o);
  return !!(L.box && !L.stand);
}
// ── What RESTOCKS ─────────────────────────────────────────────────────────
// Most chests are offered ONCE (save.opened, the delta, forever — that is what
// keeps a dense city from being a fountain). What comes back is the CRATE — a
// surface POI chest wearing the crate look (loot.js chestLook `box`: tier 1,
// i.e. one the tile's quota pyramid left unseated, with no nexus bonus)
// — never a starter supply crate
// (`o.crate`, fixedLoot), never a cave copy (depth / caveOf), never a wagon,
// stall, macro or bike rack. Taking one is written to the DAY LEDGER
// (Macros.markToday — save.coinBurstClaimed[id + dayKey], kept a week), the
// lane the bike rack and the grove shrine's gift already
// share (the chapel's blessing takes the macro: service lane above), and it
// stands bare for crateRestoreDays UTC
// days (1 for an ordinary crate, up to CRATE_RESTORE_MAX_DAYS for a class
// the tile is crowded with) before it restocks at its normal tier.
// Crate availability reads the day ledger, independently of save.opened.
// X marks, headstones, trunks, nexus chests and cave chests never restock.
// The crate is a row of the recurring-site table (Macros.DAILY_VISIT_KINDS
// .crate, `days`), resolved by visitKindForObject like the pot and the wagon.
function restocks(o) {
  if (!o || o.kind !== 'chest' || !o.poiClass || o.cache || o.crate || o.fixedLoot) return false;
  if (o.depth > 0 || o.caveOf) return false;
  if (typeof chestLook !== 'function') return false;
  const L = chestLook(o);
  if (L.barrel) return false;
  return !!(L.box && !L.stand && !L.bike && !L.macro && !L.wagon);
}

// Fruit picking leaves a bare plant that can still be chopped. Rendering and
// taps share this view; the generated fruit record and its picked id stay intact.
function wildplantRemnant(plant, sets) {
  if (plant.tide || !sets.picked.has(plant.id) || sets.chopped?.has(plant.id)
      || sets.burned?.has(plant.id) || sets.burnedGround?.(plant)) return null;
  const crop = wildplantRule(plant.crop)?.pickedCrop;
  return crop ? { ...plant, crop, _pickedRemnant: true, _plantArt: 'ordinary',
    _hedgeFrame: undefined, _zoneObjectFrame: undefined, _streetArt: undefined } : null;
}

function isSpent(o, sets) {
  if (o && sets.burned?.has(o.id)) return true;
  if (o && sets.burnedGround?.(o)) return true;
  switch (o && (o.kind || (o.crop ? 'wildplant' : undefined))) {
    // A bike rack used TODAY is spent until the UTC day
    // rolls. A market stall and a macro stall (loot.js produceStandFor /
    // macroFor) are never spent: a counter is not a chest, and an id a save
    // put in save.opened while that POI was still a crate, or in the day
    // ledger for the inn's rest, leaves the building standing.
    // A recurring crate uses the day ledger; smashed pots and barrels use
    // save.opened forever. Only pots retain broken art (render.js).
    case 'chest': {
      if (chestNeverSpent(o)) return false;
      if (isBarrel(o)) return sets.opened.has(o.id);
      // A recurring site (a crate, a pot, a rack, a wagon) is spent while
      // its row's take is (Macros.takenBy — a crate for its restock days).
      const row = Macros.visitKindForObject(o);
      if (row) return Macros.takenBy(row, o, sets.burst);
      return sets.opened.has(o.id) || takenToday(o, sets);
    }
    // o.chopped is the in-memory flag the chop wheel sets; save.chopped is the
    // source of truth that survives a tile re-rasterize. Both, as both sites
    // always checked both.
    case 'tree':        return !!o.chopped || sets.chopped.has(o.id);
    case 'stronghold_wall':
    case 'mineralrock': return sets.broken.has(o.id);
    // Same key (save.picked) as the wildplant pickup tracking, so a save
    // doesn't grow a field for it.
    case 'stakes': return sets.picked.has(o.id);
    case 'furniture': return !!o.generatedFurniture && sets.picked.has(o.id);
    // Starter material crates became loose piles. Their old opened ids still
    // spend every pile from that supply, so upgrading never refills the kit.
    case 'groundstack': return sets.picked.has(o.id)
      || (!!o.legacyChestId && sets.opened.has(o.legacyChestId));
    case 'bone_cache': return sets.opened.has(o.id);
    // A message bottle is picked up as it is read (INTERACTABLES.bottle),
    // back with the next day's tide (its daily row).
    case 'bottle':      return takenToday(o, sets);
    // A wild plant is spent once picked (save.picked) — except a TIDE pickup
    // (src/scenic.js): the day's, so it is spent when it is not on the
    // waterline today (Scenic.tideLive, which also sets its crop to the day's
    // find) or was taken today (the day ledger — never save.picked).
    case 'wildplant':
      if (sets.chopped?.has(o.id)) return true;
      if (o.tide) {
        const live = typeof Scenic === 'undefined' || Scenic.tideLive(o, sets.day);
        return !live || takenToday(o, sets);
      }
      return sets.picked.has(o.id);
    default:            return false;
  }
}

// ── Does this glow as "something to take here"? ────────────────────────────
// The POI light (Lighting.KINDS.poi) is the one mark for it. A chest wears it
// until it is spent; the RECURRING places (Macros.DAILY_VISIT_KINDS — a
// crate, dark until it restocks; a bike rack, the chapel's
// blessing, a page stone and a grove shrine's gift) wear it exactly while
// the take is there (the day ledger), and go dark once it is taken. Every
// other stall and market stays lit (a counter is always open). Takes the
// frame's sets, like isSpent. Loose starter crates are no place and never
// lit.
function poiLit(o, sets) {
  if (!o) return false;
  if (o.kind === 'vista_scope') return true;
  // A recurring site wears it exactly while its row's take is there.
  const row = Macros.visitKindForObject(o);
  if (row) return !Macros.takenBy(row, o, sets.burst);
  return o.kind === 'chest' && !o.crate && !isSpent(o, sets);
}

// ── One chest per cell ─────────────────────────────────────────────────────
// A chest's id is already cell-snapped (`c_<cellX>_<cellY>`), so the same POI
// duplicated across adjacent tiles — and any two chests that land in the same
// cell — collapse to a single crate. The key is derived from WORLD POSITION,
// so *which* copy survives no longer depends on tile-iteration or load order:
// that order-dependence is what made crates blink in and out as you walked.
// Distinct POIs that merely share a name within ~40 m are NOT collapsed —
// those are different crates and both stay visible.
//
// The draw pass (render.js) and the tap pass (interact.js) have to collapse
// identically or you get a crate you can see and cannot tap, so both take
// their first-seen-wins predicate from here instead of each keeping a copy.
// Returns a stateful predicate: build ONE per pass, then ask it in the pass's
// own iteration order.
// The grid is `scene.cellM` METRES — a dedup bucket, not a coordinate, so it
// is deliberately not coords.js' tile-pixel abs-cell key.
function chestCellDedup(cellM) {
  const seen = new Set();
  return (o) => {
    const k = Math.floor(o.x / cellM) + '_' + Math.floor(o.y / cellM);
    if (seen.has(k)) return true;
    seen.add(k);
    return false;
  };
}

// Generic driver for a registered interactable. Returns:
//   'skip'  — caller should `continue` to the next object (spent + spentAction
//             'skip', e.g. a chopped tree stump that shouldn't block the cell)
//   true    — the tap was consumed (gate blocked, work started, or custom done)
//   false   — `o.kind` is not registered (caller falls through to other blocks)
// ── THE TOOL JOB ───────────────────────────────────────────────────────────
// The one pipeline for work on a wheel (the registry's jobs and interact.js's
// chop, cave wall, till, cast and placed stone): spend `cost` up front (an
// unaffordable tap is consumed without starting), tell `action`'s first-time
// story (app.js _toolActionStory, after the spend), capture `tool`'s tier as
// the wheel starts, run the wheel with `refund` (the cost unless said
// otherwise) handed back on a cancel, then `onDone` and — unless it answered
// false — `after(startingTier)`, the bare-handed story. Returns true.
function startToolJob(ctx, { x, y, tool = null, durationMs, cost = 0, refund = cost || 0, action = null, onDone, after }) {
  const { scene, save, sx, sy } = ctx;
  if (cost && !scene.spendEnergy(cost, sx, sy)) return true;
  if (action) scene._toolActionStory?.(action);
  const startingTier = tool ? (save.relics?.[tool]?.tier || 0) : 0;
  scene.startWorkProgress(x, y, () => {
    if (onDone() === false) return;
    after?.(startingTier);
  }, durationMs, refund, tool);
  return true;
}
// Strict tool-tier refusal: trees, ore rocks and thorny bushes all flash
// "Requires <Tier> <tool>." when the player's tool is below the required tier.
function refuseToolGate(ctx, blockMsg) {
  ctx.scene.flash(blockMsg, ctx.sx, ctx.sy);
  return true;
}

function runInteractable(ctx, o, definition) {
  if (setOf(ctx.save?.burnedObjects).has(o.id)) return 'skip';
  if (burnedGroundLookup(ctx.scene, ctx.save)?.(o)) return 'skip';
  const def = definition || INTERACTABLES[o.kind];
  if (!def) return false;
  const { scene, save } = ctx;

  if (def.spent && def.spent(o, ctx)) {
    return def.spentAction === 'skip' ? 'skip' : true;
  }
  // Non-tool interactables (fruit harvest, …) own their whole flow.
  if (def.custom) return def.custom(ctx, o);

  // Tool pipeline: strict gate → spend energy → start the tier-driven work wheel.
  const blockMsg = def.gate ? def.gate(o, save) : null;
  if (blockMsg) return refuseToolGate(ctx, blockMsg);

  // `workMul(o)`, when a row declares it, scales the tool's time for this
  // object (the smallest rock art mines at double speed).
  const workMul = def.workMul ? def.workMul(o) : 1;
  return startToolJob(ctx, {
    x: o.x, y: o.y, tool: def.tool,
    durationMs: toolDurationMs(save.relics, def.tool) * workMul,
    cost: def.energy ? def.energy(save, o) : 0,
    action: { axe: 'chop', pickaxe: 'dig', hoe: 'till' }[def.tool] || null,
    onDone: () => {
      if (def.spent && def.spent(o, ctx)) return false;
      def.complete(ctx, o);
    },
    after: (startingTier) => scene._barehandWorkStory?.(def.tool, startingTier, o.kind === 'tree' && o.size !== 'bush'),
  });
}


// A timber wildplant shares tree work, retaining its own spent ledger and loot.
function runWildplantTimber(ctx, plant) {
  const timber = { ...plant, ...wildplantRule(plant.crop).timber };
  const tree = INTERACTABLES.tree;
  return runInteractable(ctx, plant, {
    tool: tree.tool,
    spent: (o, c) => isSpent(o, spentSets(c.scene, c.save)),
    spentAction: 'skip',
    gate: (_o, save) => tree.gate(timber, save),
    energy: (save) => tree.energy(save, timber),
    complete: ({ scene, save, sx, sy }, o) => {
      save.picked = [...(save.picked || []), o.id];
      const salvage = o.playerOwned && o.crop === 'barricade'
        ? HOME_RECIPES.find(recipe => recipe.id === 'barricade').cost.find(cost => cost.id === 'wood').qty : null;
      const wood = salvage ?? randInt(2, 3) * treeWoodMul(timber);
      scene.addToInv('wood', wood);
      persistSave(save);
      scene.flashLoot(`+${wood} ${itemName('wood')}`, undefined, 1, 'wood');
      if (!o.playerOwned && isShiny(o.id, SHINY_RATE.flora)) scene.awardShinyBonus('wood', sx, sy);
    },
  });
}
