// Key Items — centralized progression item discovery and pity-replacement system.
// Tracks non-quest treasure rolls across chests, X marks, elite drops and cave
// monster drops so players never become blocked on essential progression finds.
(function (root) {
  'use strict';

  const NON_QUEST_SOURCES = new Set(['chest', 'x', 'elite', 'monster']);
  const HAMMER_PITY_ROLLS = 5;
  const DUNGEON_PITY_ROLLS = 10;

  function state(save) {
    if (!save) return { rolls: 0, found: {} };
    if (!save.keyItems || typeof save.keyItems !== 'object' || Array.isArray(save.keyItems)) save.keyItems = {};
    if (!Number.isInteger(save.keyItems.rolls) || save.keyItems.rolls < 0) save.keyItems.rolls = 0;
    if (!save.keyItems.found || typeof save.keyItems.found !== 'object' || Array.isArray(save.keyItems.found)) save.keyItems.found = {};
    return save.keyItems;
  }

  function hasItemInBag(save, id) {
    if (typeof Inventory !== 'undefined' && typeof Inventory.count === 'function') {
      return Inventory.count(save, id) > 0;
    }
    return !!(save?.inv || []).some(s => s && s.id === id && (s.count || 0) > 0);
  }

  const ITEMS = Object.freeze({
    hammer: {
      id: 'hammer',
      kind: 'relic',
      slot: 'hammer',
      tier: 1,
      pityAfter: HAMMER_PITY_ROLLS,
      sources: ['chest', 'x', 'elite', 'monster'],
      fallbackChestTier: 2,
      owned: save => !!(root.Gear?.hasHammer?.(save) || save?.relics?.hammer?.tier > 0 || save?.keyItems?.found?.hammer),
      countOf: save => state(save).rolls,
      header: 'Key Item',
      sub: 'You found a Hammer! Repairs now take far less out of you, and you can upgrade buildings.',
    },
    commerce_key: {
      id: 'commerce_key',
      kind: 'item',
      qty: 1,
      pityAfter: DUNGEON_PITY_ROLLS,
      depth: 1,
      chestTier: 2,
      sources: ['chest'],
      owned: save => !!(save?.dungeonProgression?.treasures?.[1] || hasItemInBag(save, 'commerce_key') || save?.keyItems?.found?.commerce_key),
      countOf: (save, ctx) => root.DungeonProgression?.treasureCount?.(save, ctx.depth) || 0,
      header: 'Progression treasure',
      sub: 'The Key of Commerce increases the items offered in shops from one to two.',
    },
    portal_stone: {
      id: 'portal_stone',
      kind: 'item',
      qty: 1,
      pityAfter: DUNGEON_PITY_ROLLS,
      depth: 4,
      chestTier: 2,
      sources: ['chest'],
      owned: save => !!(save?.dungeonProgression?.treasures?.[4] || save?.dungeonProgression?.portalStoneFound || hasItemInBag(save, 'portal_stone') || save?.keyItems?.found?.portal_stone),
      countOf: (save, ctx) => root.DungeonProgression?.treasureCount?.(save, ctx.depth) || 0,
      header: 'Progression treasure',
      sub: 'Bring the portal stone to the surface, at least 50 metres from a road. Beyond its light waits the Transcendent Arena: five different victories earn the key to Level 5.',
    },
  });

  function isFound(save, id) {
    const row = ITEMS[id];
    if (!row) return !!save?.keyItems?.found?.[id];
    return !!row.owned(save);
  }

  function markFound(save, id) {
    if (!save || !id) return false;
    state(save).found[id] = true;
    return true;
  }

  function isEligible(row, save, ctx) {
    if (!row || !ctx || ctx.isQuest) return false;
    if (!row.sources.includes(ctx.source)) return false;
    if (row.depth != null && ctx.depth !== row.depth) return false;
    if (row.chestTier != null && ctx.tier !== row.chestTier) return false;
    if (isFound(save, row.id)) return false;
    return true;
  }

  function checkPity(save, ctx) {
    if (!save || !ctx || ctx.isQuest) return null;
    if (!NON_QUEST_SOURCES.has(ctx.source)) return null;
    // Check dungeon progression treasures first when on their exact floor+tier,
    // or hammer whenever global non-quest rolls reach pityAfter.
    for (const row of Object.values(ITEMS)) {
      if (!isEligible(row, save, ctx)) continue;
      if (row.countOf(save, ctx) >= row.pityAfter - 1) return row;
    }
    return null;
  }

  function recordRoll(save, ctx, awardedId = null) {
    if (!save) return;
    if (ctx && !ctx.isQuest && NON_QUEST_SOURCES.has(ctx.source)) {
      const s = state(save);
      s.rolls += 1;
    }
    if (awardedId) markFound(save, awardedId);
  }

  function toReward(row) {
    if (!row) return null;
    return row.kind === 'relic'
      ? { kind: 'relic', slot: row.slot, tier: row.tier || 1, consolation: 0 }
      : { kind: 'item', id: row.id, qty: row.qty || 1, consolation: 0 };
  }

  function grant(save, row) {
    if (!save || !row) return false;
    if (row.kind === 'relic') {
      if (root.Gear?.equip) root.Gear.equip(save, 'relic', row.slot, row.tier || 1);
      else {
        save.relics = save.relics || {};
        if ((save.relics[row.slot]?.tier || 0) < (row.tier || 1)) save.relics[row.slot] = { tier: row.tier || 1 };
      }
    } else if (typeof Inventory !== 'undefined' && typeof Inventory.add === 'function') {
      Inventory.add(save, row.id, row.qty || 1);
    }
    markFound(save, row.id);
    return true;
  }

  function resolveDedicatedChest(save, chest) {
    const id = chest?.keyItemId;
    if (!id || !ITEMS[id]) return null;
    const row = ITEMS[id];
    if (!isFound(save, id)) return { keyItem: row };
    return { fallbackTier: row.fallbackChestTier || 2 };
  }

  root.KeyItems = {
    NON_QUEST_SOURCES,
    HAMMER_PITY_ROLLS,
    DUNGEON_PITY_ROLLS,
    ITEMS,
    state,
    isFound,
    markFound,
    isEligible,
    checkPity,
    recordRoll,
    toReward,
    grant,
    resolveDedicatedChest,
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
