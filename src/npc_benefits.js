// A furnished neighbour's help. Persistent clocks use epoch time; Tilly
// passively waters dry surface crops around her home, a scout rotates daily
// directions, and every other role gives a daily gift sized by home luxury.
const NPCBenefits = (() => {
  const HOUR_MS = 60 * 60 * 1000;
  const MINUTE_MS = 60 * 1000;
  const DAY_MS = 24 * HOUR_MS;
  const RANGE_CELLS = 15;
  const WATER_INTERVAL_MS = 1200;
  const REWARD_STEPS = Object.freeze([4, 12, 20, 28]);
  const GIFTS = Object.freeze({
    warden: { id: 'wood', label: 'Wood', line: 'I saved some timber for you.' },
    witness: { id: 'apple', label: 'Apple', line: 'I put aside something to eat.' },
    believer: { id: 'flowers', label: 'Flowers', line: 'A few flowers to brighten your day.' },
    archaeologist: { id: 'rubble', label: 'Rock', line: 'Useful stone from my digging. No potsherds, I checked.' },
    miner: { id: 'torch', label: 'Torch', line: 'Never go down without a light. I made these.' },
    resident: { id: 'berry', label: 'Berry', line: 'A little something from your neighbour.' },
  });
  const dayOf = now => new Date(now).toISOString().slice(0, 10);
  function homeOf(scene, c) {
    return c?.kind === 'npc' && (scene.depth || 0) === 0 ? scene.save?.npcHomes?.[c.id] : null;
  }
  function homed(scene, c) { return !!homeOf(scene, c)?.houseId; }
  function luxuryOf(scene, c) {
    const home = homeOf(scene, c);
    return home?.houseId ? Furniture.luxuryOf(scene.save, home.houseId) : 0;
  }
  function rewardSize(luxury) {
    return luxury > 0 ? 1 + REWARD_STEPS.filter(step => luxury >= step).length : 0;
  }
  // A scout's daily directions: deterministic UTC-day rotation over sorted
  // sightings, pinned for the day on first talk (no per-sighting LRU cache).
  function directions(scene, c, candidates, now = Date.now()) {
    const size = rewardSize(luxuryOf(scene, c));
    if (!homed(scene, c) || c.role !== 'scout' || size <= 0) return null;
    const state = stateOf(scene, c), day = dayOf(now);
    if (state.directionsDay !== day || !Array.isArray(state.directionIds)) {
      const ordered = [...candidates].sort((a, b) => String(a.o.id).localeCompare(String(b.o.id)));
      const n = ordered.length;
      const offset = n ? ((Math.floor(now / DAY_MS) * size) % n + n) % n : 0;
      const picks = [];
      for (let i = 0; i < Math.min(size, n); i++) picks.push(ordered[(offset + i) % n]);
      state.directionsDay = day;
      state.directionIds = picks.map(p => p.o.id);
      delete state.directed;
      persist(scene);
    }
    return state.directionIds.map(id => candidates.find(p => p.o.id === id)).filter(Boolean);
  }
  // Loaded-home exception for Tilly so passive watering still runs when the
  // player is gardening just beyond the ordinary 12-cell creature bubble.
  function shouldSimulate(scene, c) {
    if (c?.kind !== 'npc' || c.role !== 'wanderer') return false;
    const home = homeOf(scene, c);
    if (!home?.houseId || (!scene.save.npcBenefits?.[c.id]?.wateringUntil && luxuryOf(scene, c) <= 0)) return false;
    const centre = centreOf(home, c);
    return Number.isFinite(centre.x) && Number.isFinite(centre.y)
      && !!scene.cellAt(centre.x, centre.y).loaded;
  }
  function stateOf(scene, c) {
    const states = scene.save.npcBenefits ||= {};
    if (!states[c.id] || typeof states[c.id] !== 'object') states[c.id] = {};
    return states[c.id];
  }
  function centreOf(home, c) {
    return { x: home.houseX ?? c._homeHouseX ?? home.x ?? c.homeX ?? c.x,
      y: home.houseY ?? c._homeHouseY ?? home.y ?? c.homeY ?? c.y };
  }
  function dryCrops(scene, home, c) {
    const centre = centreOf(home, c), radius = RANGE_CELLS * scene.cellM, crops = [];
    Crops.forEachInBox(scene.save, 0, centre.x - radius, centre.y - radius,
      centre.x + radius, centre.y + radius, p => {
        if (!p.watered_t && !Crops.isMature(p) && !PlacedFloor.placedDepth(p)
          && Math.hypot(p.x - centre.x, p.y - centre.y) <= radius) crops.push(p);
      });
    return crops;
  }
  function persist(scene) { Save.persist(scene.save); }
  // Tilly waters nearby dry crops passively on her cadence while keeping her
  // ordinary neighbourhood stroll (always returns false so NPC.tick walks her).
  function tick(scene, c, now, dt, epoch = Date.now()) {
    const home = homeOf(scene, c);
    if (c.role !== 'wanderer' || !home?.houseId) return false;
    const luxury = luxuryOf(scene, c), state = stateOf(scene, c);
    if (state.wateringUntil && (state.wateringUntil <= epoch || luxury <= 0)) {
      state.nextWateringAt = state.wateringUntil + HOUR_MS;
      state.wateringUntil = 0;
      persist(scene);
    }
    let crops;
    if (!state.wateringUntil && luxury > 0 && epoch >= (state.nextWateringAt || 0)) {
      crops = dryCrops(scene, home, c);
      if (crops.length) {
        state.wateringUntil = epoch + luxury * MINUTE_MS;
        persist(scene);
      }
    }
    if (!(state.wateringUntil > epoch) || !(dt > 0)) return false;
    if (now < (c._npcBenefitWaterAt || 0)) return false;
    const targets = crops || dryCrops(scene, home, c);
    if (!targets.length) return false;
    const centre = centreOf(home, c);
    let nearest = targets[0], best = Math.hypot(nearest.x - centre.x, nearest.y - centre.y);
    for (let i = 1; i < targets.length; i++) {
      const d = Math.hypot(targets[i].x - centre.x, targets[i].y - centre.y);
      if (d < best) { best = d; nearest = targets[i]; }
    }
    if ((scene.save.planted || []).includes(nearest) && Crops.waterOne(scene.save, nearest, null, epoch)) {
      state.wateredDay = dayOf(epoch);
      state.wateredAt = epoch;
      scene._burstAtWorld?.('water', nearest.x, nearest.y);
      persist(scene);
    }
    c._npcBenefitWaterAt = now + WATER_INTERVAL_MS;
    return false;
  }
  function summary(scene, c) {
    const luxury = luxuryOf(scene, c), size = rewardSize(luxury);
    if (!homeOf(scene, c)?.houseId) return '';
    if (c.role === 'wanderer') return `Tilly waters crops within ${RANGE_CELLS} cells of home for ${luxury} minute${luxury === 1 ? '' : 's'} per round, resting an hour between rounds.`;
    if (c.role === 'scout') return `${size} new direction${size === 1 ? '' : 's'} each day. Talk to hear them.`;
    const gift = GIFTS[c.role] || GIFTS.resident;
    return `${size} ${gift.label} each day. Visit or talk to collect.`;
  }
  function dialogue(scene, c, now = Date.now()) {
    if (!homeOf(scene, c)?.houseId) return '';
    const state = scene.save.npcBenefits?.[c.id];
    if (c.role === 'wanderer') return state?.wateredDay === dayOf(now)
      ? 'Hey, I watered your crops today.' : summary(scene, c);
    return summary(scene, c);
  }
  function visit(scene, c, now = Date.now()) {
    const luxury = luxuryOf(scene, c);
    if (!homeOf(scene, c)?.houseId || NPC.isDormant(c, now)) return { message: '' };
    if (c.role === 'wanderer' || c.role === 'scout') return { message: dialogue(scene, c, now) };
    const gift = GIFTS[c.role] || GIFTS.resident, state = stateOf(scene, c), day = dayOf(now);
    const collected = state.giftDay === day ? Math.max(0, state.giftCollected || 0) : 0;
    const quantity = state.giftDay === day && Number.isFinite(state.giftQuantity)
      ? state.giftQuantity : rewardSize(luxury);
    if (state.giftDay !== day || !Number.isFinite(state.giftQuantity)) {
      Object.assign(state, { giftDay: day, giftQuantity: quantity, giftCollected: collected });
      persist(scene);
    }
    const wanted = Math.max(0, quantity - collected), room = Inventory.roomFor(scene.save, gift.id);
    const accepted = wanted > 0 && room > 0
      ? scene.addToInv(gift.id, Math.min(wanted, room), false, { notWild: true }) : 0;
    if (accepted > 0) {
      Object.assign(state, { giftCollected: collected + accepted });
      persist(scene);
      return { message: `${gift.line}\n+${accepted} ${gift.label}`, id: gift.id, qty: accepted };
    }
    return { message: wanted > 0 ? `I have ${wanted} ${gift.label} for you. Make a little room in your bag.`
      : collected > 0 ? 'That was today’s gift. Come by tomorrow.' : summary(scene, c), qty: 0 };
  }
  return { HOUR_MS, MINUTE_MS, RANGE_CELLS, WATER_INTERVAL_MS, REWARD_STEPS, GIFTS,
    homed, luxuryOf, rewardSize, directions, shouldSimulate, tick, summary, dialogue, visit, claim: visit };
})();
