// Current-save initialization, validation and bounded runtime cleanup.
// This module does not translate retired save formats or track schema versions.
// normalize returns true when initializing durable defaults that need saving.
(function (root) {
  'use strict';
  // THE COLLECTIONS THE GAME WRITES INTO: an id list or a keyed map, empty
  // until the first entry. normalize seeds every one, so no writer carries a
  // `save.x = save.x || []` of its own (the player's marks — caught, opened,
  // picked —, the placed things, the rolling ledgers and the per-building
  // stamps). A field already holding the right shape is left alone.
  const SAVE_DEFAULTS = Object.freeze({
    caught: [], released: [], wildAnimals: [], picked: [], opened: [], chopped: [], treeStumps: [], fires: [], scarecrows: [], fruittrees: [],
    creepingVines: [], vineGrowth: {}, magicTraps: [], barricades: [], furniture: [], houseFurniture: {}, houseLuxury: {}, donated: [],
    usedScrolls: [],
    npcHomes: {}, npcVillagePins: {}, npcBenefits: {},
    waystoneUntil: {}, waystoneSets: {},
    lastProduce: {}, fruitPicked: {}, chestHold: {}, coinBurstClaimed: {},
    grassRegrowth: {}, trainingDrills: {}, training: {}, quarryMined: {}, npcRestUntil: {}, boonUntil: {},
    castleServiceClaimed: {}, claimedCastles: {}, restoredCastles: {}, restoredHouses: {}, unlockedForts: {}, temples: {},
    wreckOffers: {}, shinyHouses: {}, shopLines: {}, shopTiers: {}, shopState: {}, dragonStory: {}, tilledQuality: {},
    relics: {}, keyItems: {}, houseWishlists: {}, discovered: {}, foundWild: {}, trail: {}, streets: {},
    activeWeapon: null, selGear: null, reachUpgrades: 0, luckUpgrades: 0, qtyUpgrades: 0, deliveryCount: 0,
  });
  function defaults(save) {
    for (const [k, def] of Object.entries(SAVE_DEFAULTS)) {
      const v = save[k];
      if (Array.isArray(def)) { if (!Array.isArray(v)) save[k] = []; }
      else if (def && typeof def === 'object') { if (!v || typeof v !== 'object' || Array.isArray(v)) save[k] = {}; }
      else if (v === undefined) save[k] = def;
    }
    return save;
  }
  function normalize(save) {
    let needsPersist = false;
    defaults(save);
    // Retired portable stations cannot remain as unknown bag items or placements.
    for (const [key, field] of [['inv', 'id'], ['furniture', 'itemId']]) {
      if (!Array.isArray(save[key])) continue;
      if (!save[key].some(row => row?.[field] === 'workbench')) continue;
      save[key] = save[key].filter(row => row?.[field] !== 'workbench');
      if (key === 'inv') save.selSlot = -1;
      needsPersist = true;
    }

    if (regrowGrass(save)) needsPersist = true;
    if (Campfires.migrate(save)) needsPersist = true;
    save.released = save.released.filter(row => row?.pet === true && typeof row.id === 'string'
      && !(typeof SpriteLayout !== 'undefined' && SpriteLayout.isUntameable(String(row.kind || '').replace(/^shiny_|^baby_/, ''))));
    if (typeof Conditions !== 'undefined') Conditions.normalize(save);
    if (typeof Shrines !== 'undefined') Shrines.normalize(save);
    const relicSlots = (typeof RELIC_DEFS !== 'undefined') ? Object.keys(RELIC_DEFS)
      : ['hammer', 'pickaxe', 'axe', 'sword', 'bow', 'staff', 'watering_can', 'hoe', 'net', 'fishing_rod', 'bag'];
    for (const slot of relicSlots) {
      if (save.relics[slot] === undefined) save.relics[slot] = null;
    }
    // Migrate retired consumable magic_hammer stacks into the permanent hammer tool.
    if (Array.isArray(save.inv)) {
      const mhCount = save.inv.reduce((sum, row) => sum + (row?.id === 'magic_hammer' ? Math.max(0, row.count || 0) : 0), 0);
      if (mhCount > 0) {
        save.inv = save.inv.filter(row => row?.id !== 'magic_hammer');
        save.selSlot = -1;
        const curTier = save.relics?.hammer?.tier || 0;
        const nextTier = Math.min(7, Math.max(1, curTier + mhCount));
        save.relics.hammer = { tier: nextTier };
        if (typeof KeyItems !== 'undefined') KeyItems.markFound(save, 'hammer');
        needsPersist = true;
      }
    }
    if (typeof KeyItems !== 'undefined') KeyItems.state(save);
    // Once per save, for repairs made before the hammer existed. Bare hands
    // mend too now, so a later repair is no proof of owning one.
    const hammerChecked = save.hammerChecked;
    save.hammerChecked = 1;
    if (!hammerChecked && (Object.keys(save.restoredHouses || {}).length > 0 || (save.streetsEpoch || 0) > 0
        || (save.trail?.metres || 0) > 0 || (save.trail?.prizes || 0) > 0)) {
      if (!(save.relics?.hammer?.tier > 0)) {
        save.relics.hammer = { tier: 1 };
        needsPersist = true;
      }
      if (typeof KeyItems !== 'undefined') KeyItems.markFound(save, 'hammer');
    }
    save.invCat = normalizeInventoryCategory(save.invCat);
    // Self-heal: pre-fix, id-less trees pushed `undefined` into save.chopped,
    // and a choppedSet.has(undefined) match wiped whole groves. Strip falsy ids.
    if (save.chopped.some((id) => !id)) save.chopped = save.chopped.filter((id) => !!id);
    // Once-per-save salt keeps per-shop offers independent.
    if (save.offerSalt == null) {
      save.offerSalt = (Math.floor(Math.random() * 0xffffffff)) >>> 0;
    }
    // GC spent per-house shop-state entries once per boot (ShopsMath.pruneShopState).
    if (typeof ShopsMath !== 'undefined') {
      ShopsMath.pruneShopState(save, Date.now());
    }
    // Backfill armor slots (spread, not ||, so a save missing one slot key still
    // gets defaults rather than carrying gaps that crash armorReduction).
    save.armor = { helmet: null, chestplate: null, leggings: null, boots: null, ...(save.armor || {}) };
    // Derive the energy maximum from current equipment, then clamp the reading.
    const _fallbackMaxE = (typeof STARTING_ENERGY !== 'undefined' ? STARTING_ENERGY : 100);
    let maxE = (typeof Energy !== 'undefined' && typeof Energy.maxEnergy === 'function')
      ? Energy.maxEnergy(save)
      : _fallbackMaxE;
    if (!Number.isFinite(maxE)) maxE = _fallbackMaxE;
    save.maxEnergy = maxE;
    if (!Number.isFinite(save.energy)) save.energy = maxE;
    // Whole numbers only — heals a bar a pre-fix revive left at a quarter of
    // an odd max (22.25⚡), see Energy.reviveLevel.
    save.energy = Math.round(Math.min(maxE, Math.max(0, save.energy)));
    // Soft cap on unbounded history fields so a heavy player can't balloon the
    // save past the localStorage quota. `placedRocks` and `furniture` are exempt.
    const HISTORY_CAP = 5000;
    for (const k of ['opened', 'picked', 'foundTreasures', 'caught', 'brokenRocks', 'chopped',
                     'sprungTraps']) {
      const arr = save[k];
      if (Array.isArray(arr) && arr.length > HISTORY_CAP) {
        save[k] = arr.slice(arr.length - HISTORY_CAP);
      }
    }

    if (!Number.isFinite(save.trail.metres)) save.trail.metres = 0;
    if (!Number.isFinite(save.trail.prizes)) save.trail.prizes = 0;
    if (save.trail.greeted === undefined) save.trail.greeted = false;
    if (!Number.isFinite(save.trail.exploredM)) {
      save.trail.exploredM = typeof Trail !== 'undefined' ? Trail.restoredMetres(save.trail, save.playerClass) : 0;
    }
    if (!Number.isFinite(save.memories) || save.memories < 0) save.memories = 0;
    save.memories = Math.floor(save.memories);
    if (!Number.isFinite(save.startedAt)) {
      save.startedAt = Date.now();
      needsPersist = true;
    }
    if (save.hasHarvested === undefined) {
      save.hasHarvested = false;
      needsPersist = true;
    }
    return needsPersist;
  }

  // THE WILD PLANTS THAT GROW BACK (WILD_REGROWTH): a crop → the mean of its
  // exponential waiting time. Long grass, the herbs (the wild flowers,
  // PetNip, the nettle) and the berry bushes (berry, poisonberry — the bush
  // stands bare meanwhile, items.js WILDPLANT_RULES pickedCrop, and fruits
  // again when its id leaves `picked`; owner, Oct 2026) share the
  // two-real-day mean, independent of play frequency. Only these crops:
  // generated wildplant ids can also name valuable crops, bushes and
  // barriers, so a prefix test on `picked` would revive those too — the
  // golden berry bush is a one-time find and has no row. Persist the roll
  // once; reloads must never reroll its deadline. The save field keeps its
  // grass name (`grassRegrowth`).
  const GRASS_REGROWTH_MEAN_MS = 2 * 24 * 60 * 60 * 1000;
  const WILD_REGROWTH = Object.freeze({
    longgrass: GRASS_REGROWTH_MEAN_MS,
    flowers: GRASS_REGROWTH_MEAN_MS, forgetmenot: GRASS_REGROWTH_MEAN_MS, marigold: GRASS_REGROWTH_MEAN_MS,
    wildrose: GRASS_REGROWTH_MEAN_MS, starflower: GRASS_REGROWTH_MEAN_MS,
    petnip: GRASS_REGROWTH_MEAN_MS, nettle: GRASS_REGROWTH_MEAN_MS,
    berry: GRASS_REGROWTH_MEAN_MS, poisonberry: GRASS_REGROWTH_MEAN_MS,
  });
  // Does a cleared plant of this crop grow back on its own (a row above)?
  function regrows(crop) { return Object.hasOwn(WILD_REGROWTH, crop); }
  // Crop identity is discovered from the generated plant and remains runtime
  // only. Deadlines keep their existing numeric save shape; cold-weather pause
  // therefore cannot alter a generated id or require a save migration.
  const regrowthKinds = new WeakMap();
  function rememberClearedGrass(save, plant, now = Date.now(), random = Math.random, pauseElapsedMs = 0) {
    if (!plant || !regrows(plant.crop) || !plant.id || plant.playerOwned) return false;
    let kinds = regrowthKinds.get(save);
    if (!kinds) { kinds = new Map(); regrowthKinds.set(save, kinds); }
    if (!kinds.has(plant.id)) kinds.set(plant.id, { crop: plant.crop, pauseBase: Math.max(0, Number(pauseElapsedMs) || 0) });
    const deadlines = save.grassRegrowth ||= {};
    if (Number.isFinite(deadlines[plant.id])) return false;
    const roll = Math.max(0, Math.min(1 - Number.EPSILON, random()));
    deadlines[plant.id] = now + Math.max(1, -Math.log1p(-roll) * WILD_REGROWTH[plant.crop]);
    return true;
  }
  // Tilled ground keeps its bed (owner, Oct 2026): a cleared tuft or herb
  // whose cell the hoe has turned never grows back. The mark is a deadline
  // that never comes, so it persists, never rerolls, and regrowGrass keeps it
  // while the plant stays cleared.
  const NEVER_REGROWS = Number.MAX_VALUE;
  function stopRegrowth(save, plant) {
    if (!plant || !regrows(plant.crop) || !plant.id || plant.playerOwned) return false;
    const deadlines = save.grassRegrowth ||= {};
    if (deadlines[plant.id] === NEVER_REGROWS) return false;
    deadlines[plant.id] = NEVER_REGROWS;
    return true;
  }
  function regrowGrass(save, now = Date.now(), paused = null) {
    const deadlines = save.grassRegrowth;
    if (!deadlines || typeof deadlines !== 'object' || Array.isArray(deadlines)) return false;
    const cleared = new Set([...(save.picked || []), ...(save.burnedObjects || [])]);
    const grown = new Set();
    let changed = false;
    const kinds = regrowthKinds.get(save);
    for (const [id, until] of Object.entries(deadlines)) {
      const known = kinds?.get(id);
      const effectiveNow = paused?.crop && known?.crop === paused.crop
        ? now - Math.max(0, (Number(paused.elapsedMs) || 0) - known.pauseBase) : now;
      if (!cleared.has(id) || !Number.isFinite(until) || until <= effectiveNow) {
        if (cleared.has(id) && Number.isFinite(until) && until <= effectiveNow) grown.add(id);
        delete deadlines[id];
        regrowthKinds.get(save)?.delete(id);
        changed = true;
      }
    }
    if (grown.size) {
      // Replace the arrays to invalidate the shared setOf membership cache.
      for (const field of ['picked', 'burnedObjects']) {
        if (Array.isArray(save[field])) save[field] = save[field].filter(id => !grown.has(id));
      }
    }
    return changed;
  }

  // Used by the fresh-game welcome flow, not to infer missing save history.
  function hasPlayed(save) {
    if (!save) return false;
    return (save.tilled?.length ?? 0) > 0
        || (save.planted?.length ?? 0) > 0
        || (save.opened?.length ?? 0) > 0
        || Object.keys(save.restoredHouses || {}).length > 0
        || (typeof STARTING_MONEY === 'number'
            && (save.money ?? STARTING_MONEY) !== STARTING_MONEY);
  }

  // Once the player uses the world, its latitude-dependent projection
  // must stay fixed. Automatically provisioned starter terrain is disposable.
  function worldPlaced(save) {
    return !!(save.starterShopId || save.starterTrailer || save.tilled?.length
      || save.planted?.length || save.opened?.length || Object.keys(save.restoredHouses || {}).length);
  }

  root.SaveState = { SAVE_DEFAULTS, defaults, normalize, hasPlayed, worldPlaced,
    GRASS_REGROWTH_MEAN_MS, WILD_REGROWTH, regrows, rememberClearedGrass, stopRegrowth, regrowGrass };
})(typeof globalThis !== 'undefined' ? globalThis : this);
