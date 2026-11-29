// Home lift repair and floor-local route parts share one saved state.
(function (root) {
  'use strict';
  const REPAIR_COST = Object.freeze({ wood: 9, rubble: 9 });
  const FLOORS = Object.freeze([0, 1, 2, 3]);
  const CHESTS_REQUIRED = 10;
  const PARTS_STORY = 'You found the elevator parts for this floor! Now you can return here from home.';
  const dungeonFloor = depth => Number.isInteger(depth) && depth > 0;

  const homeKey = (save, home) => `${save.starterShopId || 'home'}@${home.x},${home.y}`;
  function travelPosition(save, home) {
    const seat = save.homeElevator;
    return home && seat?.homeKey === homeKey(save, home) ? seat : home;
  }

  function isRepaired(save) { return save?.elevators?.repaired === true; }
  function hasParts(save) { return save?.elevators?.partsFound === true; }
  function normalize(save) {
    if (!save.elevators || typeof save.elevators !== 'object' || Array.isArray(save.elevators)) save.elevators = {};
    const state = save.elevators;
    if (!state.chests || typeof state.chests !== 'object' || Array.isArray(state.chests)) state.chests = {};
    for (const key of Object.keys(state.chests)) {
      if (!dungeonFloor(Number(key)) || !Number.isInteger(state.chests[key]) || state.chests[key] < 0) delete state.chests[key];
    }
    // Migrate legacy level1Chests into chests[1] once.
    if (Number.isInteger(state.level1Chests) && state.level1Chests > 0) {
      state.chests[1] = Math.max(state.chests[1] || 0, state.level1Chests);
    }
    delete state.level1Chests;
    if (!Array.isArray(state.floors)) state.floors = [];
    if (state.repaired === true) {
      state.floors.push(1);
      if (state.partsFound === true) for (const d of FLOORS) if (d > 0) state.floors.push(d);
    }
    state.floors = [...new Set(state.floors.filter(dungeonFloor))].sort((a, b) => a - b);
    return state;
  }
  function unlockedFloors(save) {
    if (!save?.elevators) return [];
    return normalize(save).floors.slice();
  }
  // With no floor argument this is the original L1 repair-parts lane. With a
  // floor and quota tier it is the independent permanent route for that floor.
  function partsDue(save, depth, tier) {
    const e = save?.elevators;
    if (depth == null) return !hasParts(save) && Math.max(e?.chests?.[1] || 0, e?.level1Chests || 0) >= CHESTS_REQUIRED - 1;
    return dungeonFloor(depth) && (tier === 1 || tier === 2)
      && !unlockedFloors(save).includes(depth)
      && (e?.chests?.[depth] || 0) >= CHESTS_REQUIRED - 1;
  }
  function recordChest(save, depth, tier) {
    const legacy = depth == null && tier == null;
    if (!legacy && !dungeonFloor(depth)) return false;
    const state = normalize(save);
    const floor = legacy ? 1 : depth;
    const found = legacy ? partsDue(save) : partsDue(save, depth, tier);
    const repairFound = floor === 1 && partsDue(save);
    state.chests[floor] = (state.chests[floor] || 0) + 1;
    if (repairFound) state.partsFound = true;
    if (!legacy && found) state.floors.push(depth);
    normalize(save);
    return found;
  }
  function canRepair(save) {
    return !isRepaired(save) && Object.entries(REPAIR_COST).every(([id, n]) => Inventory.count(save, id) >= n);
  }
  function repair(save) {
    if (!canRepair(save)) return false;
    for (const [id, n] of Object.entries(REPAIR_COST)) Inventory.remove(save, id, n);
    save.elevators = { ...save.elevators, repaired: true };
    normalize(save);
    save.selSlot = -1;
    return true;
  }
  root.Elevators = { REPAIR_COST, FLOORS, CHESTS_REQUIRED, PARTS_STORY, normalize,
    hasParts, partsDue, recordChest, isRepaired, unlockedFloors, canRepair, repair, homeKey, travelPosition };
})(typeof globalThis !== 'undefined' ? globalThis : window);
