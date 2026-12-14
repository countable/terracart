// Hives retain their wreck identity on their generated floor. Only health
// and birth serials survive reloads; clocks advance while nearby in play.
(function (root) {
  'use strict';
  // `bodyCells`: how far the house's body reaches out from its centre cell.
  // A blade measures to that body, not the centre (meleeReachPadM), so a
  // swing from any neighbouring cell, diagonals included, lands. `artScale`
  // multiplies the drawn size over the house's footprint fit (render.js
  // _houseScale).
  function colony(name, enemy, texture, frame, artScale = 1) {
    return Object.freeze({ name, enemy, texture, frame, artScale, hp: 120,
      intervalMs: 20000, maxAlive: 4, bodyCells: 1 });
  }
  const KINDS = Object.freeze({
    mushroom: colony('Mushroom House', 'mushroom_monster', 'hive_mushroom', 0, 1.3),
    goblin:   colony('Goblin Hive', 'goblin_runt', 'house', 'front'),
    briar:    colony('Briar Nursery', 'plant', 'hive_road', 0),
    kiln:     colony('Cinder Kiln', 'fire_slime', 'hive_road', 1),
    barrow:   colony('Wayside Crypt', 'skeleton', 'hive_road', 2),
    stockade: colony('Goblin Stockade', 'goblin_runt', 'hive_road', 3),
    hideout:  colony('Tollhouse Hideout', 'thief', 'hive_road', 4),
  });
  const CONFIG = Object.freeze({ activeCells: 24, spawnRadiusCells: 4, spawnClearanceCells: .7, observeMs: 1000, maxFrameMs: 100, initialDelayMs: 1000, maxTrackedClocks: 64 });
  // Older Toadstool Lanes could create a house even when no mapped wreck
  // existed. Its ID records the original tile and cell. These IDs can no
  // longer be minted, so index the player's retained sites once per save.
  const legacySitesBySave = new WeakMap();
  function restoreLegacyHouses(scene, entry, tx, ty) {
    const save = scene.save, W = root.WorldGen;
    let tiles = legacySitesBySave.get(save);
    if (!tiles) {
      tiles = new Map();
      const ids = new Set([save.starterShopId]);
      for (const id in save.restoredHouses) if (save.restoredHouses[id]) ids.add(id);
      for (const id in save.hives) if (save.hives[id]?.hp === 0) ids.add(id);
      for (const id of ids) {
        const match = /^street_hive_(-?\d+)_(-?\d+)_(\d+)_(\d+)$/.exec(id);
        if (!match) continue;
        const [, x, y, ix, iy] = match;
        const key = W.tileKey(Number(x), Number(y));
        if (!tiles.has(key)) tiles.set(key, []);
        tiles.get(key).push({ id, ix: Number(ix), iy: Number(iy) });
      }
      legacySitesBySave.set(save, tiles);
    }
    const sites = tiles.get(W.tileKey(tx, ty));
    if (!sites) return;
    const frame = W.tileFrame(entry, tx, ty, scene.tileEdgeM);
    const existing = new Set(entry.objects.map(o => o.id));
    const houses = [];
    for (const { id, ix, iy } of sites) {
      if (existing.has(id) || !frame.inTile(ix, iy)) continue;
      const { x, y } = frame.centre(ix, iy);
      houses.push(W.makeObject('house', x, y, id, { tier: W.T.BUILDING, area: frame.cellM ** 2, playerOwned: true }));
    }
    if (!houses.length) return;
    entry.objects = entry.objects.concat(houses);
    root.SpawnOwnership.reconcileEntry(scene, entry, houses);
  }
  function isActive(save, house) {
    return !!(save && house?.kind === 'house' && KINDS[house.hive]
      && (house.hiveRoll == null || house.hiveRoll < root.Difficulty.of(save).roadHiveShare)
      && root.Houses.isHouseWreck(save, house) && !root.Houses.isClaimedKey(save, house.id)
      && !root.SpawnOwnership?.isProtected(house, save)
      && save.hives?.[house.id]?.hp !== 0);
  }
  function health(save, house) {
    const max = KINDS[house?.hive]?.hp || 0;
    const hp = save?.hives?.[house?.id]?.hp;
    return Number.isFinite(hp) ? clamp(hp, 0, max) : max;
  }
  function meleeReachPadM(house, cellM) { return (KINDS[house?.hive]?.bodyCells || 0) * cellM; }
  // Weapon targeting reuses the last local observation between simulation ticks.
  function nearby(scene) {
    return (scene._hives?.near || []).filter(house =>
      (house.depth || 0) === (scene.depth || 0) && isActive(scene.save, house));
  }
  function record(save, house) {
    return (save.hives ||= {})[house.id] ||= { hp: KINDS[house.hive].hp, serial: 0 };
  }
  // The weapon supplies its already calculated damage. Return
  // whether this blow destroyed the hive, leaving the original wreck intact.
  function damage(scene, house, amount) {
    if (!isActive(scene.save, house) || !(amount > 0) || !Number.isFinite(amount)) return false;
    const state = record(scene.save, house);
    const before = health(scene.save, house);
    state.hp = Math.max(0, before - amount);
    house._hurtUntilT = performance.now() + SpriteLayout.HEALTH_BAR_MS;
    const visibleDamage = Math.ceil(before) - Math.ceil(state.hp);
    if (visibleDamage) scene._popDamageNumber?.(house, visibleDamage);
    if (!state.hp) {
      scene._hives?.clocks.delete(house.id);
      scene._hivesByDepth?.[house.depth || 0]?.clocks.delete(house.id);
      scene.flashAtWorld?.('Hive cleared. Restore wreck.', house.x, house.y);
    }
    persistSave(scene.save);
    return state.hp === 0;
  }
  function living(scene, house) {
    const caught = setOf(scene.save.caught), seen = new Set(), out = [];
    root.WorldGen.forEachItem('creatures', c => {
      if (c._hiveId !== house.id || seen.has(c.id) || caught.has(c.id) || c._spent
          || c._hp <= 0) return;
      seen.add(c.id); out.push(c);
    });
    return out;
  }
  function spawn(scene, house) {
    const row = KINDS[house?.hive];
    if (!row || (house.depth || 0) !== (scene.depth || 0)) return false;
    const W = root.WorldGen, edge = scene.tileEdgeM || scene.cellsPerTile * scene.cellM;
    if (!(edge > 0)) return false;
    const generated = W.runSteps(root.CreatureSpawns.generateOwnedSteps('mushroom-hive', house.id, {
      when: () => isActive(scene.save, house), count: 1,
      maxAlive: row.maxAlive, liveCount: () => living(scene, house).length,
      member: () => ({ kind: row.enemy }),
      seat(member) {
        const caught = setOf(scene.save.caught);
        const player = playerWorldM(scene), clearance = CONFIG.spawnClearanceCells * scene.cellM;
        // The ordinary gate and live collision checks remain the seat policy.
        // The common executor handles the source's activation and living cap.
        const centre = worldMetersToAbsCell(scene, house.x, house.y);
        for (let r = 1; r <= CONFIG.spawnRadiusCells; r++) {
          for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
            if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
            const cell = absCellOffset(scene, centre.cellIX, centre.cellIY, dx, dy);
            const { x, y } = absCellCenterMeters(scene, cell.cellIX, cell.cellIY);
            const { tx, ty } = absCellToTile(scene, cell.cellIX, cell.cellIY);
            const entry = W.tileCache.get(W.tileKey(tx, ty));
            if (!entry?.creatures || entry.status !== 'ready' || (entry.depth || 0) !== (scene.depth || 0)
                || !root.HomeVariant.allows(scene, member, x, y)
                || !root.CreatureSpawns.canPlaceAt(scene, entry, x, y, member.kind, { overrides: W.spawnOptsOf(entry) })
                || scene._cellBlocked?.(x, y)
                || Math.hypot(player.x - x, player.y - y) < clearance) continue;
            let blocked = false;
            W.forEachItemNear('creatures', tx, ty, c => {
              if (!c._spent && !caught.has(c.id) && Math.hypot(c.x - x, c.y - y) < clearance) blocked = true;
            });
            if (!blocked) return { x, y, entry };
          }
        }
        return null;
      },
      create(member, seat) {
        const state = record(scene.save, house);
        const serial = state.serial = (Number.isSafeInteger(state.serial) ? state.serial : 0) + 1;
        return W.makeCreature(member.kind, seat.x, seat.y, `${house.id}_hive_${serial}`, {
          depth: scene.depth || 0, _hiveId: house.id, _provoked: true, shiny: false,
        });
      },
      onPlaced(child, member, seat) {
        root.CreatureSpawns.register(seat.entry, child);
        persistSave(scene.save);
      },
    }));
    return generated[0] || false;
  }
  function tick(scene, dt) {
    if (!scene.save || !scene.startWorldM || !scene.playerM
        || !(dt > 0) || !Number.isFinite(dt) || typeof document !== 'undefined' && document.hidden) return;
    const depth = scene.depth || 0;
    const byDepth = (scene._hivesByDepth ||= {});
    if (scene._hives && scene._hives.depth === depth && !byDepth[depth]) byDepth[depth] = scene._hives;
    const state = scene._hives = (byDepth[depth] ||= { clocks: new Map(), elapsedMs: 0, nextObserveMs: 0, depth });
    state.elapsedMs += Math.min(CONFIG.maxFrameMs, dt * 1000);
    if (state.elapsedMs < state.nextObserveMs) return;
    const elapsed = state.elapsedMs - (state.lastObserveMs ?? state.elapsedMs);
    state.lastObserveMs = state.elapsedMs;
    state.nextObserveMs = state.elapsedMs + CONFIG.observeMs;
    const p = playerWorldM(scene), edge = scene.tileEdgeM || scene.cellsPerTile * scene.cellM;
    if (!(edge > 0)) return;
    const { tx, ty } = worldMetersToTileCell(scene, p.x, p.y), seen = new Set();
    state.near = [];
    root.WorldGen.forEachItemNear('objects', tx, ty, (house, entry) => {
      if (seen.has(house.id) || entry.status !== 'ready' || (entry.depth || 0) !== depth
          || (house.depth || 0) !== depth || !isActive(scene.save, house)
          || root.HomeVariant?.contains(scene, house.x, house.y)
          || root.HomeVariant?.discardedAt(scene, house.x, house.y)
          || Math.hypot(house.x - p.x, house.y - p.y) > CONFIG.activeCells * scene.cellM) return;
      seen.add(house.id);
      state.near.push(house);
      const mul = root.Difficulty?.of?.(scene.save)?.hiveIntervalMul ?? 1;
      const intervalMs = Math.max(1000, Math.round(KINDS[house.hive].intervalMs * mul));
      let remaining = state.clocks.get(house.id);
      if (remaining == null) {
        remaining = living(scene, house).length === 0 ? Math.min(CONFIG.initialDelayMs, intervalMs) : intervalMs;
      } else {
        remaining -= elapsed;
      }
      if (remaining <= 0) { spawn(scene, house); remaining = intervalMs; }
      state.clocks.delete(house.id);
      state.clocks.set(house.id, remaining);
    });
    // Keep unseen hives' timers paused instead of wiping progress on brief exits;
    // cap the map only to prevent unbounded growth across long walks.
    while (state.clocks.size > CONFIG.maxTrackedClocks) {
      const oldest = state.clocks.keys().next().value;
      if (seen.has(oldest)) break;
      state.clocks.delete(oldest);
    }
  }
  root.Hives = { KINDS, CONFIG, isActive, active: isActive, health, damage, living, spawn, tick, meleeReachPadM, nearby,
    restoreLegacyHouses };
})(globalThis);
