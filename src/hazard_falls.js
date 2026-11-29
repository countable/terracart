// Resolve a landing before changing floors; loading never swaps the active world.
(function (root) {
  'use strict';
  const LANDING_RADIUS = 8;
  function landing(entry, point, tileEdgeM, radius = LANDING_RADIUS) {
    if (!entry?.grid || !(entry.cellsPerEdge > 0)) return null;
    const N = entry.cellsPerEdge, edge = entry.tileEdgeM || tileEdgeM;
    const tx = Math.floor(point.x / edge), ty = Math.floor(point.y / edge), cell = edge / N;
    const blocked = new Set();
    for (const name of ['objects', 'wildplants', 'creatures', 'traps', 'laidTraps']) {
      for (const o of entry[name] || []) {
        const ix = Math.floor((o.x - tx * edge) / cell), iy = Math.floor((o.y - ty * edge) / cell);
        if (ix >= 0 && iy >= 0 && ix < N && iy < N) blocked.add(iy * N + ix);
      }
    }
    const hx = Math.floor((point.x - tx * edge) / cell), hy = Math.floor((point.y - ty * edge) / cell);
    let best = null, distance = Infinity;
    for (let iy = Math.max(0, hy - radius); iy <= Math.min(N - 1, hy + radius); iy++) {
      for (let ix = Math.max(0, hx - radius); ix <= Math.min(N - 1, hx + radius); ix++) {
        const i = iy * N + ix;
        if (entry.grid[i] !== root.WorldGen.T.CAVE_FLOOR || blocked.has(i) || entry.spawnWhy?.[i]) continue;
        const x = (tx * N + ix + .5) * cell, y = (ty * N + iy + .5) * cell;
        const d = (x - point.x) ** 2 + (y - point.y) ** 2;
        if (d < distance) { best = { x, y }; distance = d; }
      }
    }
    return best;
  }
  function isPending(scene) { return !!(scene._hazardFallPending || scene._caveFallPending); }
  function over(scene, hole) { return root.EnvironmentHazards.overlaps(scene, hole); }
  function groundHoleAt(scene, entry, cell, depth) {
    if (!entry) return null;
    const centre = absCellCenterMeters(scene, cell.cellIX, cell.cellIY), half = scene.cellM / 2;
    let hole = null;
    root.WorldGen.forEachItemInBox(entry, 'objects', centre.x - half, centre.y - half, centre.x + half, centre.y + half, o => {
      if (hole || o.kind !== 'ground_hole' || (o.depth || 0) !== depth) return;
      const c = scene.cellAt ? scene.cellAt(o.x, o.y) : worldMetersToAbsCell(scene, o.x, o.y);
      if (c.cellIX === cell.cellIX && c.cellIY === cell.cellIY) hole = o;
    });
    return hole;
  }
  async function fall(scene, hole, { collapsing = false, energyFraction = 0, latitude = null, radius = LANDING_RADIUS } = {}) {
    const chasm = energyFraction > 0, lock = chasm ? '_caveFallPending' : '_hazardFallPending';
    const valid = () => scene.depth === (hole.depth || 0) && !root.Conditions.flying(scene.save)
      && (chasm ? scene.depth > 0 : (hole.phase === 'open' && over(scene, hole) && !root.Combat.playerDowned(scene.save.energy)));
    if (isPending(scene) || !valid()) return false;
    const depth = scene.depth;
    if (!chasm && (depth + 1 === root.WorldGen.ARENA_DEPTH || depth === root.WorldGen.ARENA_DEPTH)) return false;
    // A sealed floor never opens beneath the player either (same table the
    // minting side reads - DungeonProgression.ROPE_SEALED_FLOORS).
    if (root.DungeonProgression && !root.DungeonProgression.ropeCanDescend(depth)) return false;
    scene[lock] = true;
    let awaitingAcknowledgement = false;
    try {
      const edge = scene.tileEdgeM, tx = Math.floor(hole.x / edge), ty = Math.floor(hole.y / edge);
      const lat = latitude ?? (typeof START_LAT === 'number' ? START_LAT : 0);
      let entry = await root.WorldGen.loadTile.atDepth(depth + 1, tx, ty, lat);
      if (entry?.status === 'loading') {
        await entry.promise;
        entry = root.WorldGen.tileCacheFor?.(depth + 1)?.get(root.WorldGen.tileKey(tx, ty)) || entry;
      }
      if (!valid()) return false;
      // Include the destination's seeded enemies and traps in occupancy before
      // choosing a landing. This pass accepts an explicit depth, so it does not
      // switch the current floor or reroll actors on arrival.
      if (entry?.grid && !entry._spawned) {
        if (chasm) { scene._ensureHomeUpStair?.(entry, tx, ty); scene._ensureLadderUpStairs?.(entry, tx, ty); }
        const ready = scene._spawnCaveCreaturesSliced
          ? await scene._spawnCaveCreaturesSliced(entry, tx, ty, depth + 1)
          : (scene.spawnCaveCreatures?.(entry, tx, ty, depth + 1), true);
        if (!ready) return false;
      }
      if (!valid()) return false;
      const destination = landing(entry, hole, edge, radius);
      if (!destination) {
        if (chasm) scene.flash?.('No safe landing below.', scene.viewCenterX, scene.viewCenterY);
        return false;
      }
      if (chasm) {
        awaitingAcknowledgement = true;
        scene.showMessageModal({ kind: 'story', art: 'fall_open_pit', title: 'Into the pit',
          body: 'Your foot slips over the broken edge. You fall through the dark and strike the stone floor below.',
          okLabel: 'Continue', mustAcknowledge: true,
          onDismiss() {
            if (!awaitingAcknowledgement) return;
            awaitingAcknowledgement = false;
            try {
              if (scene.depth !== depth || root.Conditions.flying(scene.save)) return;
              const raw = root.Energy.maxEnergy(scene.save) * energyFraction;
              const lost = scene._losePlayerEnergy(root.Conditions.damageImmune(scene.save) ? 0
                : root.Combat.incomingDamage(scene.save, raw));
              scene.changeDepth(1, destination, { fall: true });
              if (lost > 0) scene._popEnergy(-lost);
              persistSave(scene.save);
            } finally { scene[lock] = false; }
          } });
        return true;
      }
      const changed = scene.changeDepth(1, { ...destination, descentSource: 'sinkhole' });
      if (changed === false || scene.depth !== depth + 1) return false;
      const story = collapsing
        ? { art: 'fall_cave_in', title: 'The ground gives way',
          body: 'Cracks split beneath your boots. The floor breaks apart, dropping you with the rubble into the dark below.' }
        : { art: 'fall_open_pit', title: 'Into the pit',
          body: 'Your foot slips over the open edge. You fall through the dark and land on the floor below.' };
      if (scene.showMessageModal) {
        // Keep both fall lanes locked until the landing story is acknowledged.
        // The transition has already succeeded; dismissal never repeats it.
        awaitingAcknowledgement = true;
        scene.showMessageModal({ kind: 'story', ...story, okLabel: 'Continue', mustAcknowledge: true,
          onDismiss() {
            if (!awaitingAcknowledgement) return;
            awaitingAcknowledgement = false; scene[lock] = false;
          } });
      } else scene.flashAtPlayer?.(story.title);
      return true;
    } catch (_) {
      awaitingAcknowledgement = false;
      if (chasm) scene.flash?.('The floor below is unavailable.', scene.viewCenterX, scene.viewCenterY);
      return false;
    } finally { if (!awaitingAcknowledgement) scene[lock] = false; }
  }
  // ── CREATURES FALL TOO ────────────────────────────────────────────────
  // The open floor gap under (x, y) on the current floor, or null: an opened
  // cave-in or open sinkhole (EnvironmentHazards; a blocked one is not open)
  // or an L1 chasm (the ground_hole CaveHazards drops the player through).
  function gapAt(scene, x, y) {
    const W = root.WorldGen, depth = scene.depth || 0, at = scene.cellAt?.(x, y);
    if (!at?.loaded) return null;
    const s = scene._environmentHazards?.get(depth);
    for (const h of [...(s?.caveins || []), ...(s?.sinkholes || [])]) {
      if (!h.blocked && h.phase === 'open'
          && (h.footprintCells || []).some(c => c.cellIX === at.cellIX && c.cellIY === at.cellIY)) return h;
    }
    return groundHoleAt(scene, W.tileCache.get(W.tileKey(at.tx, at.ty)), at, depth);
  }
  // Who a gap takes: a grounded foe, pet or charmed creature still standing
  // in the world (not buried, mid-catch or down). Fliers cross; neighbours,
  // calmed animals and hired allies never fall.
  function fallsThrough(c) {
    if (!c || c._spent || c._surfaceInactive || c._beingCaught || root.Conditions.flying(c)
        || root.Combat.hp(c) <= 0) return false;
    return root.Combat.isTame(c) || root.Combat.isCharmed(c) || root.Combat.isEnemy(c);
  }
  function dropCreatures(scene, creatures) {
    const fell = [];
    for (const c of creatures) {
      if (fallsThrough(c) && gapAt(scene, c.x, c.y)) fell.push(c);
    }
    for (const c of fell) dropCreature(scene, c);
    return fell;
  }
  function dropCreature(scene, c) {
    const W = root.WorldGen, depth = scene.depth || 0, edge = scene.tileEdgeM;
    const { x, y } = c;
    for (const e of W.tileCache.values()) {
      const i = e.creatures?.indexOf(c) ?? -1;
      if (i >= 0) { e.creatures.splice(i, 1); break; }
    }
    const below = W.tileCacheFor(depth + 1)?.get(W.tileKey(Math.floor(x / edge), Math.floor(y / edge)));
    const at = below?._spawned && below.creatures ? landing(below, c, edge) : null;
    if (at) {
      Object.assign(c, { x: at.x, y: at.y, _startX: at.x, _startY: at.y, _targetX: at.x, _targetY: at.y,
        _nextChooseT: 0, _chaseTarget: null });
      below.creatures.push(c);
    }
    scene.flashAtWorld?.('It fell through!', x, y);
  }
  root.HazardFalls = { LANDING_RADIUS, landing, isPending, over, groundHoleAt, fall, gapAt, fallsThrough, dropCreatures };
})(typeof globalThis !== 'undefined' ? globalThis : this);
