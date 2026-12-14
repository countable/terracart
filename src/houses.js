// House/building identity and role core — starter blacksmith, restored-house
// shop roles, wreck restoration, fort unlocking and castle claiming, extracted
// from app.js so they're testable headlessly (no scene, no DOM).
//
// This is NOT the shop pricing/scheduling engine (shops_math.js ShopsMath) nor
// the OSM-address → role lookup (shops.js Shops.shopType) — this module is
// "what IS this building, and has the player made it theirs", the layer those
// two sit on top of. Castle quests and citadel garrisons record claims here;
// this module reads ownership without deciding quest or combat progress.
//
// Depends on globals from interactables.js (isCastle), shops.js (Shops),
// and items.js (wreckRestoreQty) - all resolved
// at CALL time, so load order only needs this module after those modules (and
// after shops_math.js, which shops.js itself depends on).
//
// FORT_UNLOCK_WOOD / FORT_UNLOCK_WOOD_START / FORT_UNLOCK_WOOD_STEP are kept as
// top-level (lexical, not just Houses.*) consts because the browser test
// harness (test/tests.js) reads them by bare name — see
// test/node/lexical_globals.test.js for why a top-level const can't be reached
// as root.X/window.X instead.

// A fort, by contrast, is unsealed with materials — like restoring a wreck
// house, the player pays a one-time stack of wood to open the quartermaster.
// Recorded per-fort in save.unlockedForts.
//
// The wood price ALSO FOLLOWS A PROGRESSION: the first fort you unseal costs
// FORT_UNLOCK_WOOD_START (6) wood and each later fort steps up by
// FORT_UNLOCK_WOOD_STEP (6) — 6, 12, 12 … — capped at FORT_UNLOCK_WOOD
// (12). The step index is "how many forts already unsealed" (save.unlockedForts).
const FORT_UNLOCK_WOOD = 12;
const FORT_UNLOCK_WOOD_START = 6;
const FORT_UNLOCK_WOOD_STEP = 6;

(function (root) {
  'use strict';

  // WHAT A WRECK CAN BECOME is the player's pick (Oct 2026, owner's call —
  // until then a fixed opening run and the OSM address digit decided). The
  // cards unlock by how many wrecks already stand, in the order a player can
  // use them: the first rebuild is a plain house, the second adds the
  // Blacksmith and Workshop, the third a Shop, the fifth a Trader, the eighth a Turret;
  // the Book Shop is on offer from the fifteenth (once), the Wizard Tower from
  // the thirtieth, and his second tower from the fifty-second once the first
  // stands and 21 memories are home (MemoryStory LEAVE_MEMORIES — the first
  // tower is abandoned by then). A lane with no smithy has
  // no wooden tools, which is the player's own call (the Blacksmith card is
  // `suggested` until one stands). Numbers are 1-based RESTORE NUMBERS ("the
  // 2nd rebuild may be a Blacksmith"); `earlyMending` and `childHome` are the
  // story's restoration-count gates (memory_story.js).
  const STORY_RESTORES = Object.freeze({
    house: 1, blacksmith: 2, workshop: 2, shop: 3, trader: 5, turret: 8, petshop: 12, bookshop: 15,
    firstTower: 30, secondTower: 52, earlyMending: 2, childHome: 1,
  });
  // Old unstamped saves retain the tower identities their original schedule
  // gave them (wizardTowerIds): restore index 14 was the first tower, 25+ the second.
  const LEGACY_FIRST_TOWER_INDEX = 14, LEGACY_SECOND_TOWER_INDEX = 25;

  // ONE TABLE for every card on the restore modal and for the Restored! card
  // that follows: the role string frozen into save.restoredHouses[id] (the
  // one thing every renderer, shop and story reader consults), the restore
  // number it unlocks at (`from`), the painting and the Restored! card's
  // blurb (the pick card itself shows only the name and rarity badge). The
  // player-facing NAME is Shops.roleLabel (the sign, the card and the offer
  // modal call it the same thing); `name` overrides it where the label is a
  // line, not a building.
  //   bookshop, petshop — ONE-OFF SHOPS (`solo`: the line, a key of
  //              shops.js SOLO_LINES): stored as a 'shop' plus the stamp
  //              that table names (save.bookshopId / save.petshopId —
  //              registerSoloShop; lineFor sells the line off it), so old
  //              readers of the role string never meet a new one. Once built
  //              the card leaves the offer for good, and the line never
  //              returns at a higher tier.
  //   turret   — a single castle tower on a house lot: it draws the castle
  //              tower sheet (render.js houseTextureKey) and its archer
  //              fires through the castle turret lane (app.js _turretFire).
  //              Any number may stand.
  //   wizard   — Tim's tower; `offered` reads the tower ledger and the
  //              memory ledger, never a count of its own. Its row sits
  //              right after the House so canon leads the type screen
  //              whenever the story offers it.
  // A RANKED role (`ranked`: a smithy, a shop, a trader) is laid out by
  // `variants(save, order)` as ONE CARD PER RANK the ladder has unlocked
  // (Shops.tierCap — by MEMORIES: T2 at five, a rank more every five), a
  // Shop's per line it may still open at that rank (Shops.lineBuildable:
  // LINE_RULES' ceiling and per-tier cap). Each card carries its numeric
  // `tier` (the badge on it and on the Restored! card, its price per rank in
  // buildCost, the rank restoreAs stamps) and, for a Shop, its `theme`. Any
  // number of a card may stand — the modal tells a NEW one from a duplicate
  // (isNewPick). THE PICK IS TWO STEPS (owner, Oct 2026): the building TYPE
  // first (buildTypes — the catalogue grouped by typeKey), then the RANK
  // where more than one is open; nothing rotates and nothing is windowed.
  const BUILD_OPTIONS = Object.freeze([
    { key: 'plain', role: 'plain', from: STORY_RESTORES.house, name: 'House', art: 'restore_house',
      blurb: 'The roof is sound again. A household request hangs beside the door.' },
    { key: 'wizard', role: 'wizard', from: STORY_RESTORES.firstTower, name: 'Wizard Tower', art: 'restore_wizard',
      blurb: 'You step into the tower. An old wizard asks about your memories.',
      offered: (save, order) => {
        const towers = wizardTowerIds(save);
        if (!towers.firstId) return true;
        return !towers.secondId && order >= STORY_RESTORES.secondTower - 1
          && MemoryStory.total(save) >= MemoryStory.LEAVE_MEMORIES;
      } },
    { key: 'blacksmith', role: 'blacksmith', ranked: true, from: STORY_RESTORES.blacksmith, art: 'restore_blacksmith',
      blurb: 'A family returns to the forge. They offer to make the tools you need.',
      variants: (save) => ranks(save).map((tier) => ({
        key: 'blacksmith:' + tier, tier,
        // The T1 card is SUGGESTED (outlined) while the lane has no smithy:
        // the wooden tools come from nowhere else. Any number may stand.
        suggested: (s) => tier === 1 && !hasBlacksmith(s),
      })) },
    { key: 'workshop', role: 'workshop', from: STORY_RESTORES.workshop, art: 'kind_craft',
      blurb: 'The repaired workshop is ready. Craft tools, supplies and remembered scrolls here.' },
    { key: 'shop', role: 'shop', ranked: true, from: STORY_RESTORES.shop, art: 'restore_market',
      blurb: 'A family opens the shop shutters again. ',
      variants: (save) => Shops.THEMES.flatMap((theme) => ranks(save)
        .filter((tier) => Shops.lineBuildable(save, theme, tier))
        .map((tier) => ({ key: `shop:${theme}:${tier}`, theme, tier }))) },
    { key: 'trader', role: 'trader', ranked: true, from: STORY_RESTORES.trader, art: 'restore_trader',
      blurb: 'The trader and his family unpack beside the hearth. They offer to share their supplies.',
      variants: (save) => ranks(save).map((tier) => ({ key: 'trader:' + tier, tier })) },
    { key: 'turret', role: 'turret', from: STORY_RESTORES.turret, art: 'castle_claim',
      blurb: 'Masons raise a single tower on the old footings. An archer climbs to the battlement and strings a bow.' },
    { key: 'petshop', role: 'shop', solo: 'pet', from: STORY_RESTORES.petshop, name: 'Pet Shop', art: 'restore_market',
      blurb: 'A family opens the shop shutters again. You hear paws and hooves shuffling nearby.',
      offered: (save) => save.petshopId == null },
    { key: 'bookshop', role: 'shop', solo: 'book', from: STORY_RESTORES.bookshop, name: 'Book Shop', art: 'restore_market',
      blurb: 'A family opens the shop shutters again. Shelves of books line the walls.',
      offered: (save) => save.bookshopId == null },
  ]);
  // The ranks on offer: 1..Shops.tierCap(save) — the memory ladder.
  function ranks(save) {
    return Array.from({ length: Shops.tierCap(save) }, (_, i) => i + 1);
  }
  // ── BUILDING RESTORATION & UPGRADE TREE ──────────────────────────────────
  // Every tier-9 wreck first restores to a plain House. Once delivered, a
  // House branches along UPGRADE_TREE; any restored building can upgrade its
  // tier using tier-appropriate materials (or a Renovation Permit for free)
  // while carrying the Hammer tool.
  const UPGRADE_TREE = Object.freeze({
    plain: {
      key: 'plain', role: 'plain', name: 'House', art: 'restore_house', maxTier: 7, material: 'stone_or_bar',
      requiresDelivery: true,
      blurb: 'Strengthen the homestead’s timber and hearth.',
      branches: ['workshop', 'shop:supply', 'turret'],
    },
    workshop: {
      key: 'workshop', role: 'workshop', name: 'Workshop', art: 'kind_craft', maxTier: 7, material: 'bar',
      blurb: 'Craft tools, supplies and remembered scrolls here.',
      branches: ['blacksmith'],
    },
    turret: {
      key: 'turret', role: 'turret', name: 'Turret', art: 'castle_claim', maxTier: 7, material: 'bar',
      blurb: 'Masons raise a watchtower whose archer fires at nearby foes.',
      branches: ['wizard'],
    },
    'shop:supply': {
      key: 'shop:supply', role: 'shop', theme: 'supply', name: 'Market', art: 'restore_market', maxTier: 3, material: 'stone_or_bar',
      blurb: 'A tool and supply market for the road.',
      branches: ['trader', 'shop:potion', 'shop:seed'],
    },
    blacksmith: {
      key: 'blacksmith', role: 'blacksmith', name: 'Blacksmith', art: 'restore_blacksmith', maxTier: 7, material: 'bar',
      blurb: 'A family returns to the forge to craft weapons and tools.',
      branches: [],
    },
    wizard: {
      key: 'wizard', role: 'wizard', name: 'Wizard Tower', art: 'restore_wizard', maxTier: 7, material: 'gem',
      blurb: 'An old wizard studies your memories from the upper room.',
      branches: [],
    },
    trader: {
      key: 'trader', role: 'trader', name: 'Trader', art: 'restore_trader', maxTier: 7, material: 'stone_or_bar',
      blurb: 'A travelling trader barters rare goods beside the hearth.',
      branches: ['shop:relic'],
    },
    'shop:potion': {
      key: 'shop:potion', role: 'shop', theme: 'potion', name: 'Magic Shop', art: 'restore_market', maxTier: 7, tiers: [1, 3, 5, 7], material: 'gem',
      blurb: 'Strange colours swirl in bottles behind the counter.',
      branches: ['bookshop'],
    },
    'shop:seed': {
      key: 'shop:seed', role: 'shop', theme: 'seed', name: 'Seed Shop', art: 'restore_market', maxTier: 3, material: 'stone_or_bar',
      blurb: 'Packets of seeds line the shelves.',
      branches: ['petshop'],
    },
    'shop:relic': {
      key: 'shop:relic', role: 'shop', theme: 'relic', name: 'Relic Shop', art: 'restore_market', maxTier: 6, tiers: [2, 4, 6], startTier: 2, material: 'gem',
      blurb: 'Tools and armour hang behind the counter.',
      branches: [],
    },
    bookshop: {
      key: 'bookshop', role: 'shop', solo: 'book', name: 'Book Shop', art: 'restore_market', maxTier: 7, material: 'gem', soloKey: 'bookshopId',
      blurb: 'Shelves of books line the walls.',
      branches: [],
    },
    petshop: {
      key: 'petshop', role: 'shop', solo: 'pet', name: 'Pet Shop', art: 'restore_market', maxTier: 7, material: 'stone_or_bar', soloKey: 'petshopId',
      blurb: 'Soft collars and little charms hang above the counter.',
      branches: [],
    },
  });

  function nodeKey(save, house) {
    if (!house || house.kind !== 'house') return null;
    const role = houseShopRole(save, house);
    if (!role) return save?.restoredHouses?.[house.id] ? 'plain' : null;
    if (role === 'shop') {
      const solo = Shops.soloLine(save, house.id);
      if (solo === 'book') return 'bookshop';
      if (solo === 'pet') return 'petshop';
      const theme = Shops.lineFor(save, house).theme;
      return UPGRADE_TREE[`shop:${theme}`] ? `shop:${theme}` : 'shop:supply';
    }
    return UPGRADE_TREE[role] ? role : null;
  }

  function buildingTier(save, house) {
    if (!house || house.id == null) return 1;
    const role = houseShopRole(save, house) || 'plain';
    const ranked = Shops.shopTier(save, house, role);
    if (ranked != null) return ranked;
    return Shops.storedTier(save, house.id) || 1;
  }

  function upgradeMaterialFor(node, tier) {
    const t = Math.max(1, Math.min(7, (tier || 1) | 0));
    const kind = node?.material || 'stone_or_bar';
    if (kind === 'bar') return barForTier(t);
    if (kind === 'gem') return gemForTier(t);
    return t <= 1 ? 'rubble' : barForTier(t);
  }

  function upgradeCost(targetKey, tier = 1) {
    const node = UPGRADE_TREE[targetKey];
    const t = Math.max(1, Math.min(7, (tier || 1) | 0));
    const id = upgradeMaterialFor(node, t);
    if (id === 'rubble') return { id: 'rubble', qty: Math.max(3, 3 * t), material: 'stone' };
    if (node?.material === 'gem') return { id, qty: Math.max(1, node.role === 'shop' ? 2 * t : t) };
    const per = node?.role === 'blacksmith' ? 4 : (node?.role === 'turret' || node?.role === 'workshop' ? 3 : 2);
    return { id, qty: Math.max(2, per * t) };
  }

  // THE RENOVATION PERMIT (items.js renovation_permit): acts as a free upgrade
  // token on any building's Upgrade tab, waiving the material cost.
  const PERMIT_ID = 'renovation_permit';
  function tierUpgradeOption(save, house, opts = {}) {
    const key = nodeKey(save, house);
    const node = key ? UPGRADE_TREE[key] : null;
    if (!node) return { tier: null, why: 'unranked' };
    const now = buildingTier(save, house);
    const allowed = node.tiers || (node.theme ? Shops.LINE_RULES[node.theme]?.tiers : null);
    const next = allowed ? allowed.find(tier => tier > now) : now + 1;
    if (next == null || next > (node.maxTier || Shops.SHOP_TIER_MAX)) {
      return { tier: null, why: now >= Shops.SHOP_TIER_MAX ? 'top' : 'line' };
    }
    if (next > Shops.SHOP_TIER_MAX) return { tier: null, why: 'top' };
    if (next > Shops.tierCap(save)) return { tier: null, why: 'memories', need: Shops.tierUnlockMemories(next) };
    if (node.theme && !Shops.lineBuildable(save, node.theme, next)) return { tier: null, why: 'line' };
    const hasHammer = opts.ignoreHammer || !!(typeof Gear !== 'undefined' ? Gear.hasHammer?.(save) : save?.relics?.hammer?.tier > 0);
    const cost = upgradeCost(key, next);
    const canAfford = opts.usePermit
      ? (typeof Inventory !== 'undefined' && Inventory.count(save, PERMIT_ID) > 0)
      : (typeof Inventory !== 'undefined' ? Inventory.ownedCount(save, cost.id) >= cost.qty : false);
    return {
      key, role: node.role, theme: node.theme || null, solo: node.solo || null,
      name: node.name, art: node.art, blurb: node.blurb,
      tier: next, now, cost,
      locked: !hasHammer,
      why: !hasHammer ? 'hammer' : null,
      reason: !hasHammer ? 'Requires a Hammer.' : null,
      canAfford: hasHammer && canAfford,
    };
  }

  function branchOptions(save, house, opts = {}) {
    const key = nodeKey(save, house);
    const node = key ? UPGRADE_TREE[key] : null;
    if (!node || !node.branches?.length) return [];
    const hasHammer = opts.ignoreHammer || !!(typeof Gear !== 'undefined' ? Gear.hasHammer?.(save) : save?.relics?.hammer?.tier > 0);
    const delivered = !node.requiresDelivery || (typeof Delivery !== 'undefined' && Delivery.isSatisfied(save, house));
    const cap = Shops.tierCap(save);
    const out = [];
    for (const targetKey of node.branches) {
      const target = UPGRADE_TREE[targetKey];
      if (!target) continue;
      if (target.soloKey && save?.[target.soloKey] != null && String(save[target.soloKey]) !== String(house?.id)) continue;
      let startTier = target.startTier || 1;
      let locked = false, reason = null;
      if (target.tiers && target.theme) {
        const openTier = target.tiers.find(t => t <= cap && Shops.lineBuildable(save, target.theme, t));
        if (openTier != null) startTier = openTier;
        else {
          const nextNeeded = target.tiers.find(t => Shops.lineBuildable(save, target.theme, t));
          locked = true;
          reason = nextNeeded ? `Needs ${Shops.tierUnlockMemories(nextNeeded)} memories.` : 'No tier available.';
        }
      } else if (startTier > cap) {
        locked = true;
        reason = `Needs ${Shops.tierUnlockMemories(startTier)} memories.`;
      }
      if (target.role === 'wizard') {
        const towers = wizardTowerIds(save);
        if (towers.firstId && towers.secondId) continue;
        if (towers.firstId && typeof MemoryStory !== 'undefined' && MemoryStory.total(save) < MemoryStory.LEAVE_MEMORIES) {
          locked = true;
          reason = `Needs ${MemoryStory.LEAVE_MEMORIES} memories for a second tower.`;
        }
      }
      if (!delivered) {
        locked = true;
        reason = 'Complete a delivery here first.';
      } else if (!hasHammer) {
        locked = true;
        reason = 'Requires a Hammer.';
      }
      const cost = upgradeCost(targetKey, startTier);
      const canAfford = !locked && (opts.usePermit
        ? (typeof Inventory !== 'undefined' && Inventory.count(save, PERMIT_ID) > 0)
        : (typeof Inventory !== 'undefined' ? Inventory.ownedCount(save, cost.id) >= cost.qty : false));
      out.push({
        key: targetKey, role: target.role, theme: target.theme || null, solo: target.solo || null,
        name: target.name, art: target.art, blurb: target.blurb,
        tier: startTier, cost, locked, reason, canAfford, isBranch: true,
      });
    }
    return out;
  }

  function upgradeBuilding(save, house, targetKey, opts = {}) {
    if (!save || !house || house.id == null) return null;
    const curKey = nodeKey(save, house);
    if (!curKey) return null;
    const isSame = targetKey === curKey;
    const opt = isSame
      ? tierUpgradeOption(save, house, opts)
      : branchOptions(save, house, opts).find(b => b.key === targetKey);
    if (!opt || !opt.tier || opt.locked) return null;
    if (opts.usePermit) {
      if (typeof Inventory === 'undefined' || Inventory.count(save, PERMIT_ID) < 1) return null;
      Inventory.remove(save, PERMIT_ID, 1);
    } else if (opts.charge !== false) {
      if (typeof Inventory === 'undefined' || Inventory.ownedCount(save, opt.cost.id) < opt.cost.qty) return null;
      Inventory.remove(save, opt.cost.id, opt.cost.qty);
    }
    save.restoredHouses = save.restoredHouses || {};
    save.restoredHouses[house.id] = opt.role;
    save.shopTiers = save.shopTiers || {};
    save.shopTiers[house.id] = opt.tier;
    if (save.shopState) delete save.shopState[house.id];
    if (opt.theme) {
      save.shopLines = save.shopLines || {};
      save.shopLines[house.id] = opt.theme;
    } else if (save.shopLines) {
      delete save.shopLines[house.id];
    }
    if (opt.role === 'blacksmith' && save.starterBlacksmithId == null) save.starterBlacksmithId = house.id;
    if (opt.solo) registerSoloShop(save, house, opt.solo);
    if (opt.role === 'wizard') registerWizardTower(save, house);
    return opt;
  }

  function renovateTo(save, house) {
    return tierUpgradeOption(save, house, { ignoreHammer: true });
  }
  function renovate(save, house) {
    const to = renovateTo(save, house);
    if (!to.tier) return null;
    (save.shopTiers ||= {})[house.id] = to.tier;
    return to.tier;
  }
  const buildOption = (key) => BUILD_OPTIONS.find((row) => row.key === key) || null;
  // THE NEW BADGE (owner, Oct 2026): a card is NEW when nothing the player has
  // raised matches it — no building of its role at all, or, for a ranked
  // role, none at the rank the card carries: a shop's LINE and tier
  // (Shops.lineFor), a smithy's or a trader's tier (Shops.shopTier — the one
  // tier every badge reads). A solo shop (`solo`) is a line of its own and
  // is only offered while none stands. `row` is a card as buildOptions lays
  // it out.
  function isNewPick(save, row) {
    if (!row) return false;
    const rh = (save && save.restoredHouses) || {};
    const tier = row.tier || null;
    const theme = row.role === 'shop' ? (row.solo || row.theme || null) : null;
    for (const id of Object.keys(rh)) {
      if (rh[id] !== row.role) continue;
      const house = { kind: 'house', id };
      if (theme) {
        const line = Shops.lineFor(save, house);
        if (line.theme !== theme || (tier != null && line.tier !== tier)) continue;
        return false;
      }
      if (tier == null || Shops.shopTier(save, house, row.role) === tier) return false;
    }
    return true;
  }
  // How many wrecks already stand: the 0-based restore ORDER of the next one.
  function restoredCount(save) { return Object.keys(save?.restoredHouses || {}).length; }
  // THE CATALOGUE: every card that may be raised at restore `order`. Pure:
  // reads the ledgers, never writes. restoreAs validates a pick against it;
  // the modal lays it out by type (buildTypes).
  function buildOptions(save, house, order = restoredCount(save)) {
    save = save || {};
    const out = [];
    for (const row of BUILD_OPTIONS) {
      if (order < row.from - 1 || (row.offered && !row.offered(save, order, house))) continue;
      if (row.variants) for (const v of row.variants(save, order)) out.push({ ...row, ...v });
      else out.push(row);
    }
    return out;
  }
  // THE TYPE SCREEN (owner, Oct 2026): the player picks WHAT the wreck
  // becomes first, then — for a ranked type with more than one rank open —
  // WHICH rank. typeKey names a type: a ranked role with its line
  // ('blacksmith', 'shop:seed', 'trader'), any other card by its own key.
  // buildTypes groups the catalogue by it, in table order, each type with
  // its rank rows (one row for an unranked type). Every type the catalogue
  // unlocks is listed every time — no slots, no window, no rotation.
  function typeKey(row) {
    return row.ranked ? [row.role, row.theme].filter(Boolean).join(':') : row.key;
  }
  function buildTypes(save, house, order = restoredCount(save)) {
    const out = new Map();
    for (const row of buildOptions(save, house, order)) {
      const key = typeKey(row);
      if (!out.has(key)) out.set(key, { key, role: row.role, ranked: !!row.ranked, ranks: [] });
      out.get(key).ranks.push(row);
    }
    return [...out.values()];
  }
  // UNIFIED SHINY / BLESSED WRECK OFFER RULE:
  // 15% of tier-9 house wrecks are Shiny Sites. Restoring a shining wreck
  // (or spending a Magic Hammer on any eligible restore) stamps save.shinyHouses,
  // granting one consistent gleaming-building bonus: 20% off shop prices,
  // +50% luxury on plain houses / adopted Home, or double turret damage.
  const WRECK_OFFER_CHANCE = 0.15;
  const BLESSED_BONUS_MUL = 1.5;
  const HAMMER_ID = 'magic_hammer';
  const HAMMER_PRICE_MUL = 0.8;
  const WRECK_OFFER = Object.freeze({
    key: 'shiny',
    name: 'Shiny Site',
    blurb: 'Shiny Site: restores as a gleaming building with 20% off shop prices, +50% house luxury, or double turret damage.',
    done: 'The shining site gleams: better prices, richer luxury, and fiercer turrets.',
  });
  const WRECK_OFFERS = Object.freeze([WRECK_OFFER]);
  const wreckSiteKey = house => house?.id;
  function generatedWreckOffer(house) {
    const key = wreckSiteKey(house);
    if (!key || house.kind !== 'house' || house.tier !== 9 || house.castle) return null;
    return hash01('wreck-offer:' + key) < WRECK_OFFER_CHANCE ? WRECK_OFFER : null;
  }
  function wreckOffer(save, house) {
    if (!isBuildingWreck(save, house) || isShinyHouse(save, house)) return null;
    return generatedWreckOffer(house);
  }
  function completeWreckOffer(save, house) {
    const key = wreckSiteKey(house);
    if (!key || isShinyHouse(save, house) || isBuildingWreck(save, house)) return null;
    const offer = generatedWreckOffer(house);
    if (!offer) return null;
    (save.shinyHouses ||= {})[key] = 1;
    return offer;
  }
  function hammerTakes(row) {
    return !!row && row.role != null && row.role !== 'plain';
  }
  function isShinyHouse(save, house) {
    const id = wreckSiteKey(house);
    return !!(id != null && (save?.shinyHouses?.[id] || save?.wreckOffers?.[id] === 'blessed'));
  }
  // Kept as false-returning shim for unowned app.js/render.js callers (merged into isShinyHouse).
  function isBlessedSite() { return false; }
  function priceMul(save, house, now = Date.now()) {
    return shopCharmMul(save, house, now) * (isShinyHouse(save, house) ? HAMMER_PRICE_MUL : 1);
  }

  // Wooden-tool blacksmith: the FIRST blacksmith the player raises (stamped
  // save.starterBlacksmithId by restoreAs) forges T1 tools out of a flat 5
  // wood each (see starterBlacksmithRecipe), then falls through to the
  // normal relic forge once the bootstrap pair is owned.
  function isStarterBlacksmith(save, house) {
    if (!house || !house.id) return false;
    return save.starterBlacksmithId != null
      && save.starterBlacksmithId === house.id;
  }

  // The role a (restored) house plays: 'blacksmith' | 'trader' | 'shop'
  // | 'wizard' | 'turret', or null for a plain residential house. Single
  // source of truth for both the renderer and the interaction handler. Once a
  // wreck is restored its role is frozen into save.restoredHouses[id] as a
  // role string and read straight back here. Legacy `true` entries (saved
  // before role-freezing, and the sandbox's) and any house consulted before
  // restore fall back to the address-derived Shops.shopType, plus the
  // starter blacksmith.
  function houseShopRole(save, house) {
    if (!house || house.kind !== 'house') return null;
    const stored = save.restoredHouses && save.restoredHouses[house.id];
    if (typeof stored === 'string') return stored === 'plain' ? null : stored;
    if (save.starterBlacksmithId && save.starterBlacksmithId === house.id) return 'blacksmith';
    return (typeof Shops !== 'undefined' && Shops.shopType(house)) || null;
  }

  // The guild whose badge discounts deals at `place` (items.js
  // guildDiscounted): a house's role, or a peddling neighbour's — a merchant
  // keeps a themed shop (role key 'shop'), a trader barters.
  const NPC_GUILD = { merchant: 'shop', trader: 'trader' };
  function guildRole(save, place) {
    if (place?.kind === 'npc') return NPC_GUILD[place.role] || null;
    return houseShopRole(save, place);
  }

  // Does this save have a smithy? The stamped starter smithy, or any restored
  // house frozen as one.
  function hasBlacksmith(save) {
    if (save.starterBlacksmithId != null) return true;
    return Object.values(save.restoredHouses || {}).includes('blacksmith');
  }

  // RESTORE THIS WRECK AS THE PICKED CARD. The one writer of the restoration
  // ledger: freezes the row's role onto the house, then stamps what the pick
  // owns — its line (shopLines) and rank (shopTiers), the first blacksmith
  // (starterBlacksmithId), a solo shop (the Book Shop's bookshopId, the Pet
  // Shop's petshopId), a wizard tower (wizardTowers). Refuses (null) a card not on
  // offer, so a stale modal can't raise a tower early. Returns the row.
  // `opts.hammer` marks the house shiny (the caller spends the Magic Hammer).
  function restoreAs(save, house, key, opts = {}) {
    if (!house || house.id == null) return null;
    const row = buildOptions(save, house).find((r) => r.key === key);
    if (!row) return null;
    save.restoredHouses = save.restoredHouses || {};
    if (typeof save.restoredHouses[house.id] === 'string') return null;   // never relabel a restored house
    save.restoredHouses[house.id] = row.role;
    if (row.theme) (save.shopLines ||= {})[house.id] = row.theme;
    if (row.tier) (save.shopTiers ||= {})[house.id] = row.tier;
    if (opts.hammer && hammerTakes(row)) (save.shinyHouses ||= {})[house.id] = 1;
    if (row.role === 'blacksmith' && save.starterBlacksmithId == null) save.starterBlacksmithId = house.id;
    if (row.solo) registerSoloShop(save, house, row.solo);
    if (row.role === 'wizard') registerWizardTower(save, house);
    completeWreckOffer(save, house);
    return row;
  }

  function hasResident(save, house) {
    return !!house?.id && Object.values(save.npcHomes || {}).some(home => home.houseId === house.id);
  }

  function canMoveIn(save, house) {
    return !save.starterShopId && house?.tier === 9 && displayRole(save, house) === 'plain'
      && !hasResident(save, house);
  }

  function moveIn(save, house) {
    if (!canMoveIn(save, house)) return false;
    save.firstHomeId = house.id;
    save.starterShopId = house.id;
    return true;
  }

  // Identity is separate from shop art: old saves can contain extra randomly
  // assigned wizard buildings, which must not become additional story doors.
  // The ledger's insertion order is the same restore order used by the shop
  // schedule. Queries never mutate a save; restoration freezes the result.
  function wizardTowerIds(save) {
    const stamped = save.wizardTowers || {};
    if (stamped.firstId && Object.prototype.hasOwnProperty.call(stamped, 'secondId')) return { firstId: stamped.firstId, secondId: stamped.secondId };
    const entries = Object.entries(save.restoredHouses || {});
    const firstId = stamped.firstId || (entries[LEGACY_FIRST_TOWER_INDEX]?.[1] === 'wizard'
      ? entries[LEGACY_FIRST_TOWER_INDEX][0] : entries.find(([, role]) => role === 'wizard')?.[0]) || null;
    const secondId = stamped.secondId || (firstId && MemoryStory.total(save) >= MemoryStory.LEAVE_MEMORIES
      ? entries.find(([id, role], order) => order >= LEGACY_SECOND_TOWER_INDEX && role === 'wizard' && id !== firstId)?.[0]
      : null) || null;
    return { firstId, secondId };
  }

  function wizardTowerIdentity(save, house) {
    if (!house || house.id == null) return null;
    const towers = wizardTowerIds(save);
    const id = String(house.id);
    if (id === towers.firstId) return 'first';
    if (id === towers.secondId) return 'second';
    return null;
  }

  // Stamp a solo shop (shops.js SOLO_LINES: the Book Shop's bookshopId, the
  // Pet Shop's petshopId): the shop the player picked that card for — once
  // per save (the card leaves the offer once it is stamped). A save that
  // restored a shop before the card existed is never re-labelled; its next
  // pick is the one.
  function registerSoloShop(save, house, theme) {
    const key = Shops.SOLO_LINES[theme];
    if (!key) return null;
    if (save[key] != null || house?.id == null) return save[key] ?? null;
    if (save.restoredHouses?.[house.id] !== 'shop') return null;
    save[key] = String(house.id);
    return save[key];
  }
  // Stamp a tower the player just raised: the first if none stands, else the
  // second. Whether a second may be raised at all is the wizard card's
  // `offered` rule (BUILD_OPTIONS), checked by restoreAs before this runs.
  function registerWizardTower(save, house) {
    const towers = wizardTowerIds(save);
    if (house?.id != null && save.restoredHouses?.[house.id] === 'wizard') {
      const id = String(house.id);
      if (!towers.firstId) towers.firstId = id;
      else if (!towers.secondId && id !== towers.firstId) towers.secondId = id;
    }
    save.wizardTowers = towers;
    return towers;
  }

  // Flower charm: 0.5 while this building holds an unexpired charm (bought
  // with a Flowers gift — see the flower-gift branch in shopInteract), else 1.
  // Every cash price a shop quotes multiplies by this in one of two places:
  // buildShopOffer (seed/produce storefronts) and presentRelicOffer (castle /
  // relic-swap offers).
  function shopCharmMul(save, house, now = Date.now()) {
    const until = house && house.id != null && save.shopCharm
      ? save.shopCharm[house.id] : 0;
    return until && now < until ? 0.5 : 1;
  }

  // Ordinary houses use the build-choice restoration flow. Fixed-purpose
  // forts and castles have their own payment routes; isBuildingWreck unifies
  // their appearance without changing their interactions.
  function isHouseWreck(save, house) {
    if (!house || house.kind !== 'house') return false;
    if (house.tier !== 9) return false;
    if (save.starterShopId && save.starterShopId === house.id) return false;
    return !save.restoredHouses?.[house.id];
  }

  // Resolve the one role every visual surface reads. Home wins before tier so
  // a starter building always keeps its trailer identity; isHouseWreck owns
  // whether a tier-9 house still needs restoration; houseShopRole then names
  // the frozen shop behind a restored facade.
  function displayRole(save, house) {
    save = save || {};
    if (!house || house.kind !== 'house') return null;
    if (save.starterShopId && save.starterShopId === house.id) return 'trailer';
    if (isBuildingWreck(save, house)) return 'wreck';
    if (house.tier === 11) return 'fort';
    return houseShopRole(save, house) || 'plain';
  }

  // Restoration cost: stone (rubble — wild residential debris, gatherable
  // bare-handed): 2 for the first rebuild, one more per three houses already
  // restored, capped at 20 (wreckRestoreQty in items.js). A whole price, so
  // the dialog's quote is the accept's charge. Themed shops and plain
  // residential alike rebuild from the same masonry.
  function wreckRestoreCost(save) {
    return { id: 'rubble', qty: wreckRestoreQty(restoredCount(save)), material: 'stone' };
  }
  const BUILD_ROCKS_PER_TIER = Object.freeze({ trader: 2, shop: 3, blacksmith: 4 });
  const TURRET_ROCKS = 5;
  function buildMaterial(row, tier) {
    if (row.role === 'blacksmith') return barForTier(tier);
    if (row.role === 'shop' && row.theme === 'potion') return gemForTier(tier);
    return 'rubble';
  }
  function buildCost(save, house, row) {
    if (!row || row.role === 'plain' || row.role === 'wizard') return wreckRestoreCost(save, house);
    if (row.role === 'turret') return { id: 'rubble', qty: TURRET_ROCKS, material: 'stone' };
    const per = BUILD_ROCKS_PER_TIER[row.role];
    if (!per) return wreckRestoreCost(save, house);
    const tier = Math.max(1, (row.tier || 1) | 0);
    const id = buildMaterial(row, tier);
    const qty = per * tier;
    return id === 'rubble' ? { id, qty, material: 'stone' } : { id, qty };
  }

  // Wood this fort demands to unseal, following the per-fort progression
  // (see FORT_UNLOCK_WOOD_START): START + STEP×(forts already unsealed), capped
  // at FORT_UNLOCK_WOOD. A locked fort isn't yet in save.unlockedForts, so the
  // map's size is the 0-based index of the fort about to be paid for.
  function fortUnlockCost(save) {
    const unlocked = Object.keys(save.unlockedForts || {}).length;
    return Math.min(
      FORT_UNLOCK_WOOD_START + FORT_UNLOCK_WOOD_STEP * unlocked,
      FORT_UNLOCK_WOOD,
    );
  }

  // True iff `house` is a fort the player hasn't unsealed yet. Forts (tier 11)
  // open with a one-time wood payment (FORT_UNLOCK_WOOD), tracked per-fort in
  // save.unlockedForts — the wood analogue of isHouseWreck for tier-9 homes.
  function isFortLocked(save, house) {
    if (!house || house.tier !== 11) return false;
    return !save.unlockedForts?.[house.id];
  }

  // WHICH CASTLE this is. A castle emits no house object of its own — it is a
  // block of tier-12 cells with a scatter of `tower` objects round its rim,
  // one per ~5 perimeter cells, each carrying its own id. So a tower id names
  // A TURRET, not a castle, and anything recorded against one made the same
  // castle read as claimed from one corner and unclaimed from another.
  // worldgen stamps every turret with its footprint's stable key (`castle`);
  // that is the only thing that means "this castle".
  function castleKey(house) {
    return (house && house.castle) || null;
  }

  const CASTLE_RESTORE_STONE = 9;
  function isCastleWreck(save, house) {
    const key = castleKey(house);
    return !!key && isCastle(house) && !CastleStyles.get(key).guards
      && !isCastleClaimed(save, house) && !save.restoredCastles?.[key];
  }

  // Visual ruin state includes the fixed-purpose buildings. Their interactions
  // keep separate restoration routes; active hives are occupied buildings.
  function isBuildingWreck(save, house) {
    if (!house || (save.starterShopId && save.starterShopId === house.id)) return false;
    if (typeof Hives !== 'undefined' && Hives.isActive(save, house)) return false;
    return isHouseWreck(save, house) || isFortLocked(save, house) || isCastleWreck(save, house);
  }

  function restoreCastle(save, house) {
    const cost = CASTLE_RESTORE_STONE;
    if (!save.starterShopId || !isCastleWreck(save, house) || Inventory.ownedCount(save, 'rubble') < cost) return false;
    Inventory.remove(save, 'rubble', cost);
    (save.restoredCastles ||= {})[castleKey(house)] = true;
    return true;
  }

  // Quest castles open on their assigned job; citadels open when their
  // generated garrison is cleared. Both record the same permanent claim.
  function isBuildingSealed(save, house) {
    return !!house && isCastle(house) && !isCastleClaimed(save, house);
  }

  // IS THE BUILDING UNDER THIS CELL THE PLAYER'S? One predicate over every way
  // a building can become yours, keyed by whatever worldgen stamped on the
  // cell (see ownerKeys): a house by its own id, a fort by its own id, a
  // castle by its footprint key. Home counts however it was adopted — a real
  // house or the synthetic trailer.
  //
  // Everything else is somebody else's, and the renderer washes it toward
  // dark green so the map reads at a glance as what you have taken back.
  function isClaimedKey(save, key) {
    if (!key) return false;
    const sv = save;
    if (sv.starterShopId && sv.starterShopId === key) return true;   // Home
    if (sv.restoredHouses && sv.restoredHouses[key]) return true;    // rebuilt wreck
    if (sv.unlockedForts && sv.unlockedForts[key]) return true;      // unsealed fort
    if (sv.claimedCastles && sv.claimedCastles[key] != null) return true;
    return false;
  }

  // Claims belong to this footprint, whether earned by a quest or a battle.
  function isCastleClaimed(save, house) {
    const key = castleKey(house);
    // PRESENCE, not truthiness: the value is the last hearth draw and a castle
    // claimed but never drawn from stores 0, which is falsy.
    return !!key && save.claimedCastles?.[key] != null;
  }

  // Record the claim. Stores the last hearth draw (0 = never drawn), so the
  // one map carries both "is it claimed" and "when did it last feed you".
  function claimCastle(save, house) {
    const key = castleKey(house);
    if (!key) return false;
    save.claimedCastles ||= {};
    if (save.claimedCastles[key] != null) return false;
    save.claimedCastles[key] = 0;
    return true;
  }

  // A citadel battle is a BossEncounters fight of kind 'citadel' (its
  // duration, its liveness and its resets are that routine's); what is the
  // citadel's own is here: which castles hold one, and the claim.
  const CITADEL_BATTLE_MS = BossEncounters.KINDS.citadel.durationMs;
  function citadelBattleActive(save, key, now = Date.now()) {
    return BossEncounters.active(save, 'citadel', key, now);
  }
  function startCitadelBattle(save, key, now = Date.now()) {
    if (!key || !CastleStyles.get(key).guards || isCastleClaimed(save, { castle: key })) return false;
    return !!BossEncounters.start(save, 'citadel', key, { guardIds: [] }, now);
  }
  // A SHARED BATTLE (multiplayer.js): a nearby player's battle at a castle
  // arrives as its key and the epoch-ms it started. A castle key is the
  // footprint's anchor cell (worldgen.js ownerKeys: `b_<x>_<y>`), and only a
  // citadel (CastleStyles guards) holds a battle, so anything else off the
  // wire is refused. Adopting copies the START, never a fresh one, so every
  // participant's deadline is the same wall-clock instant and every save
  // expires — and undoes its guards' deaths — together. Two starts for one
  // castle merge to the EARLIER (deterministic whichever arrives first). A
  // castle this save has claimed takes no battle; one that has already run
  // out, or starts further ahead than clocks plausibly drift
  // (CITADEL_BATTLE_SKEW_MS), is refused.
  // Returns 'adopted' (no battle here before), 'earlier' (ours moved back to
  // theirs) or false (nothing changed — ours is the same or earlier).
  const CASTLE_KEY_RE = /^b_-?\d{1,9}_-?\d{1,9}$/;   // mirrored in server/index.js
  const CITADEL_BATTLE_SKEW_MS = 60 * 1000;
  function isCitadelKey(key) {
    return typeof key === 'string' && CASTLE_KEY_RE.test(key) && CastleStyles.get(key).guards === true;
  }
  function adoptCitadelBattle(save, key, startedAt, now = Date.now()) {
    if (!isCitadelKey(key) || isCastleClaimed(save, { castle: key })) return false;
    if (!Number.isSafeInteger(startedAt) || startedAt <= 0
        || startedAt > now + CITADEL_BATTLE_SKEW_MS || now >= startedAt + CITADEL_BATTLE_MS) return false;
    const cur = save.citadelBattles?.[key];
    if (!cur) {
      (save.citadelBattles ||= {})[key] = { startedAt, guardIds: [] };
      return 'adopted';
    }
    if (!(startedAt < cur.startedAt)) return false;
    cur.startedAt = startedAt;
    return 'earlier';
  }
  // Timed out or abandoned (BossEncounters.expire); a claimed castle's
  // record just goes, its fight won.
  function expireCitadelBattles(save, now = Date.now()) {
    for (const key of Object.keys(save.citadelBattles || {})) {
      if (isCastleClaimed(save, { castle: key })) delete save.citadelBattles[key];
    }
    return BossEncounters.expire(save, 'citadel', now)
      .map(({ key, record }) => ({ key, guardIds: record.guardIds || [] }));
  }

  // The castle's favour, gated to once per castle per CASTLE_SERVICE_MS —
  // twelve hours (Sep 2026, owner's call: it was once per UTC day, and it is
  // the ONE timer left on any building the player trades at; shops never
  // wait — shops_math.js header). save.castleServiceClaimed[key] holds the
  // ms stamp of the last favour; anything else is no stamp (and is pruned).
  // The row is the recurring-site table's (Macros.DAILY_VISIT_KINDS.castle —
  // its cooldownMs) and the map is a rolling ledger (save.js Ledger: stamp +
  // cooldown). macros.js loads before this module.
  const CASTLE_SERVICE_MS = Macros.DAILY_VISIT_KINDS.castle.cooldownMs;
  // Milliseconds until this castle's favour is on offer again (0 = now). The
  // one number its refusal and its blurb print (shortDuration).
  function castleServiceWaitMs(save, house, now = Date.now()) {
    const key = castleKey(house);
    return key ? Ledger.waitMs(save.castleServiceClaimed, key, now, CASTLE_SERVICE_MS) : 0;
  }
  function castleServiceUsed(save, house, now = Date.now()) {
    return castleServiceWaitMs(save, house, now) > 0;
  }
  function markCastleServiceUsed(save, house, now = Date.now()) {
    const key = castleKey(house);
    if (key) Ledger.stamp(save, 'castleServiceClaimed', key, now, now, CASTLE_SERVICE_MS);
  }

  // Does this castle's guard hire out a sword (Macros.offerMercenary, the
  // wagon's price and contract)? Only the player's own castle — claimed —
  // and only the castles CastleStyles.hiresMercenaries picks from the key.
  function castleHiresMercenaries(save, house) {
    return isCastleClaimed(save, house) && CastleStyles.hiresMercenaries(castleKey(house));
  }

  // TAX (owner, Nov 2026): what the player's restored places pay them, once
  // per UTC day each — the day ledger the recurring sites share (Macros
  // usedToday / markToday, under 'tax:<id>'). A restored house pays a coin
  // when the feet walk through it (scene_streets.js _houseMutter); a claimed
  // castle pays its crown's take when its gate is tapped
  // (presentCastleServiceOffer). Home pays nothing: it is the player's own.
  // Either way the coins fly from the building to the player
  // (app.js _flyTaxCoins). The amounts are this table, nowhere else.
  const TAX_GOLD = { house: 1, castle: 10 };
  // Which row of TAX_GOLD `house` pays under, or null: a claimed castle, or
  // a rebuilt tier-9 wreck that is not Home.
  // (A castle is reached through any of its turrets — kind 'tower' — so the
  // castle key is asked before the kind.)
  function taxKind(save, house) {
    if (!house || !save) return null;
    if (castleKey(house)) return isCastleClaimed(save, house) ? 'castle' : null;
    if (house.kind !== 'house' || house.tier !== 9 || house.id == null || displayRole(save, house) === 'trailer') return null;
    return save.restoredHouses?.[house.id] ? 'house' : null;
  }
  const taxLedgerId = (house) => 'tax:' + (castleKey(house) || house.id);
  // Coins `house` owes today (0 when it pays nothing or has paid).
  function taxDue(save, house, now = Date.now()) {
    const kind = taxKind(save, house);
    if (!kind || Macros.usedToday(save, taxLedgerId(house), now)) return 0;
    return TAX_GOLD[kind];
  }
  // Pay today's tax into the purse; returns the coins paid (0 = nothing due).
  function collectTax(save, house, now = Date.now()) {
    const due = taxDue(save, house, now);
    if (!due) return 0;
    Macros.markToday(save, taxLedgerId(house), now);
    addMoney(save, due);
    return due;
  }

  root.Houses = {
    WRECK_OFFER_CHANCE, WRECK_OFFER, WRECK_OFFERS, BLESSED_BONUS_MUL, wreckOffer, completeWreckOffer, isBlessedSite,
    STORY_RESTORES, BUILD_OPTIONS, buildOption, buildOptions, restoredCount, restoreAs, hasResident, canMoveIn, moveIn,
    BUILD_ROCKS_PER_TIER, TURRET_ROCKS, buildCost,
    isNewPick, typeKey, buildTypes, ranks, PERMIT_ID, renovateTo, renovate,
    UPGRADE_TREE, nodeKey, buildingTier, upgradeCost, tierUpgradeOption, branchOptions, upgradeBuilding,
    HAMMER_ID, HAMMER_PRICE_MUL, hammerTakes, isShinyHouse, priceMul,
    isStarterBlacksmith, houseShopRole, displayRole, hasBlacksmith,
    wizardTowerIds, wizardTowerIdentity, registerWizardTower, registerSoloShop,
    shopCharmMul,
    guildRole,
    isHouseWreck, isBuildingWreck, isCastleWreck, restoreCastle, CASTLE_RESTORE_STONE, wreckRestoreCost,
    fortUnlockCost, isFortLocked,
    castleKey, isBuildingSealed, isClaimedKey, isCastleClaimed, claimCastle, citadelBattleActive, startCitadelBattle, expireCitadelBattles, CITADEL_BATTLE_MS,
    CASTLE_KEY_RE, CITADEL_BATTLE_SKEW_MS, isCitadelKey, adoptCitadelBattle,
    CASTLE_SERVICE_MS, castleServiceWaitMs, castleServiceUsed, markCastleServiceUsed, castleHiresMercenaries,
    TAX_GOLD, taxKind, taxDue, collectTax,
  };
})(typeof window !== 'undefined' ? window : globalThis);
