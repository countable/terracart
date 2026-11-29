// Passive discovery follows the player's feet, never camera peek. Hidden uses
// neighbouring cells; stealthy or Perception uses vision. Concealed requires
// the same cell or a direct tap within ordinary reach; physical cover still wins.
(function (root) {
  'use strict';
  const KINDS = {
    shrine_spirit: { discover: (scene, object) => root.Temples.discoverSpirit(scene, object) },
  };
  function mode(object) {
    if (object?.concealed || object?.revealOnCell || object?.hidden || object?.kind === 'treasure') return 'hidden';
    return object?.stealthy ? 'stealthy' : null;
  }
  function isHidden(save, object) {
    return !!mode(object) && !save?.hiddenDiscoveries?.[object.id];
  }
  // An X mark's records carry no kind; this is the one question the drawer
  // and the dig ask. Like every hidden thing it waits for tick(): the feet on
  // a neighbouring cell, or the vision disc with Perception.
  function treasureHidden(save, treasure) {
    return !!treasure && isHidden(save, { id: treasure.id, kind: 'treasure' });
  }
  function cellDelta(scene, object) {
    const player = worldMetersToAbsCell(scene,
      scene.startWorldM.x + scene.playerM.x, scene.startWorldM.y + scene.playerM.y);
    const target = worldMetersToAbsCell(scene, object.x, object.y);
    return absCellDelta(scene, player.cellIX, player.cellIY, target.cellIX, target.cellIY);
  }
  function adjacent(scene, object) {
    if ((object.depth || 0) !== (scene.depth || 0)) return false;
    const delta = cellDelta(scene, object);
    return Math.abs(delta.dx) <= 1 && Math.abs(delta.dy) <= 1;
  }
  function inVision(scene, object) {
    if ((object.depth || 0) !== (scene.depth || 0)) return false;
    const delta = cellDelta(scene, object);
    return delta.dx * delta.dx + delta.dy * delta.dy <= (root.PotionEffects?.REACH_CELLS || 3) ** 2;
  }
  // Authored ambushes can require an exact body-distance trigger. Ordinary
  // discoveries keep their neighbouring-cell / Perception rules.
  function proximity(scene, object) {
    if ((object.depth || 0) !== (scene.depth || 0)) return false;
    const x = scene.startWorldM.x + scene.playerM.x;
    const y = scene.startWorldM.y + scene.playerM.y;
    return Math.hypot(x - object.x, y - object.y) <= object.revealDistanceCells * scene.cellM;
  }
  function markDiscovered(object) {
    object._discovered = true;
    if (object.dormant) {
      object.dormant = false;
      object._hunting = true;
    }
  }
  function reveal(scene, object, tap = null) {
    if (object.coverRockId && !root.treasureExposed?.(object, scene)) return false;
    if (!isHidden(scene.save, object)) {
      if (mode(object)) markDiscovered(object);
      return false;
    }
    const bySight = object.kind !== 'pit_trap'
      && (mode(object) === 'stealthy' || root.Gear.hasPerception(scene.save));
    const exactProximity = Number.isFinite(object.revealDistanceCells) && object.revealDistanceCells >= 0;
    // Legacy exact-cell records share the concealed rule. Perception never
    // reveals these; an explicit tap must hit the object's own cell.
    const concealed = object.concealed || object.revealOnCell;
    const sameDepth = (object.depth || 0) === (scene.depth || 0);
    const delta = concealed && sameDepth ? cellDelta(scene, object) : null;
    const tapCell = concealed && sameDepth && tap ? worldMetersToAbsCell(scene, tap.x, tap.y) : null;
    const own = tapCell ? worldMetersToAbsCell(scene, object.x, object.y) : null;
    const tapped = own && own.cellIX === tapCell.cellIX && own.cellIY === tapCell.cellIY;
    if (!(concealed ? tapped || delta && delta.dx === 0 && delta.dy === 0
      : exactProximity ? proximity(scene, object)
      : bySight ? inVision(scene, object) : adjacent(scene, object))) return false;
    (scene.save.hiddenDiscoveries ||= {})[object.id] = true;
    markDiscovered(object);
    scene._hiddenDiscoveryTick = null;
    persistSave(scene.save);
    KINDS[object.discovery || object.kind]?.discover?.(scene, object);
    return true;
  }
  function saved(scene) {
    return (scene.save.hiddenObjects || []).filter(o => (o.depth || 0) === (scene.depth || 0)
      && (!root.HomeVariant || root.HomeVariant.allows(scene, o)));
  }
  function tick(scene) {
    if (!scene.startWorldM || !scene.playerM) return;
    const pc = scene.playerToWorldCell();
    const key = `${scene.depth || 0}:${pc.tx}:${pc.ty}:${Math.floor(pc.cx)}:${Math.floor(pc.cy)}:${scene.save.hiddenObjects?.length || 0}:${root.Gear.hasPerception(scene.save)}:${scene.save.brokenRocks?.length || 0}`;
    const entries = [];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const entry = root.WorldGen.tileCache.get(root.WorldGen.tileKey(pc.tx + dx, pc.ty + dy));
      entries.push(entry?.status === 'ready' ? entry : null);
    }
    const last = scene._hiddenDiscoveryTick;
    // Match the chunk index's mutation signals: runtime spawns can append or
    // replace lists without replacing the ready tile or moving the player.
    const sources = [scene.save.hiddenObjects];
    for (const entry of entries) {
      sources.push(entry?.treasure);
      for (const prop of ['objects', 'wildplants', 'traps', 'parkingTreasures', 'extraTreasures']) {
        const list = entry?.[prop];
        sources.push(list, list?.length, list?.[list.length - 1]);
      }
    }
    if (last?.key === key && entries.every((e, i) => e === last.entries[i])
        && sources.every((source, i) => source === last.sources[i])) return;
    scene._hiddenDiscoveryTick = { key, entries, sources };
    // Saved discoveries are few; generated objects use the existing chunk index.
    for (const o of saved(scene)) if (reveal(scene, o)) return;
    const x = scene.startWorldM.x + scene.playerM.x, y = scene.startWorldM.y + scene.playerM.y;
    const pad = scene.cellM * ((root.PotionEffects?.REACH_CELLS || 3) + 1);
    const found = setOf(scene.save.foundTreasures);
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const entry = root.WorldGen.tileCache.get(root.WorldGen.tileKey(pc.tx + dx, pc.ty + dy));
      if (!entry || entry.status !== 'ready') continue;
      let revealed = false;
      root.WorldGen.forEachItemInBox(entry, 'objects', x - pad, y - pad, x + pad, y + pad, o => {
        if (!revealed && reveal(scene, o)) revealed = true;
      });
      if (revealed) return;
      root.WorldGen.forEachItemInBox(entry, 'wildplants', x - pad, y - pad, x + pad, y + pad, plant => {
        if (!revealed && reveal(scene, plant)) revealed = true;
      });
      if (revealed) return;
      for (const trap of entry.traps || []) {
        if (!root.Traps.isTrapDisarmed(scene.save, trap) && reveal(scene, trap)) return;
      }
      // X marks have their own small per-tile lists rather than the object index.
      for (const tr of [entry.treasure, ...(entry.parkingTreasures || []), ...(entry.extraTreasures || [])]) {
        if (!tr || found.has(tr.id)) continue;
        if (reveal(scene, { ...tr, kind: 'treasure', depth: tr.depth ?? (scene.depth || 0) })) return;
      }
    }
  }
  function ensureSpirit(scene, temple, state) {
    if (!state.ready || state.hadEnemies || state.active) return null;
    const id = `shrine_spirit_${temple.templeZone}`;
    const records = scene.save.hiddenObjects ||= [];
    const previous = records.find(o => o.id === id);
    if (previous) return !root.HomeVariant || root.HomeVariant.allows(scene, previous) ? previous : null;
    const region = root.Temples.coverage(temple, root.WorldGen.tileCache, scene.tileEdgeM);
    if (!region.complete) return null;
    let best = null;
    for (const { entry, tx, ty } of region.entries) {
      const N = entry.cellsPerEdge, cellM = scene.tileEdgeM / N;
      const mask = entry.zone.coverage || entry.zone.idx;
      const occupied = new Set();
      for (const o of [...(entry.objects || []), ...(entry.wildplants || [])]) {
        const x = Math.floor((o.x / scene.tileEdgeM - tx) * N);
        const y = Math.floor((o.y / scene.tileEdgeM - ty) * N);
        if (x >= 0 && y >= 0 && x < N && y < N) occupied.add(y * N + x);
      }
      for (let i = 0; i < mask.length; i++) {
        if (root.WorldGen.variantOwnerAt(entry, i) === 'home') continue;
        const anchor = entry.zone.anchors[mask[i] - 1];
        if (!anchor || String(anchor.key) !== String(temple.templeZone) || occupied.has(i)) continue;
        const ix = i % N, iy = Math.floor(i / N);
        if (!root.WorldGen.isSpawnCell(entry.grid, N, N, ix, iy,
            { roadMask: entry.roadMask, spawnWhy: entry.spawnWhy, gameplayTiers: entry.gameplayTiers }, 'attractor')) continue;
        const rank = fnv1a(`${id}:${tx},${ty},${ix},${iy}`);
        if (best && (rank > best.rank || (rank === best.rank && `${tx},${ty},${i}` >= best.tie))) continue;
        best = { rank, tie: `${tx},${ty},${i}`, x: (tx * N + ix + .5) * cellM, y: (ty * N + iy + .5) * cellM };
      }
    }
    if (!best) return null;
    const object = { id, kind: 'shrine_spirit', hidden: true, discovery: 'shrine_spirit',
      templeZone: temple.templeZone, x: best.x, y: best.y, depth: 0 };
    records.push(object);
    persistSave(scene.save);
    return object;
  }
  root.HiddenObjects = { KINDS, mode, isHidden, treasureHidden, adjacent, inVision, reveal, saved, tick, ensureSpirit };
})(typeof globalThis !== 'undefined' ? globalThis : this);
