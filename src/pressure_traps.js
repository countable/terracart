// Cave plates release rolling balls, spike walls or grate gas; grove plates awaken a ghost once.
(function (root) {
  'use strict';
  const CONFIG = Object.freeze({ chance: .065, maxPresent: 8, retainRadiusCells: 24,
    speedCellsPerSecond: .25, pushCellsPerSecond: .4, travelCells: 6,
    contactDps: 5, plateRevealCells: 1, plateAlpha: .32, frameSize: 24, ballRadiusPixels: 10, ballFrames: 8, maxStepSeconds: .1,
    ballContactCells: .62, wallHalfWidthCells: .62, wallHalfDepthCells: .35 });
  const DIRECTIONS = [[0, -1], [Math.SQRT1_2, -Math.SQRT1_2], [1, 0], [Math.SQRT1_2, Math.SQRT1_2],
    [0, 1], [-Math.SQRT1_2, Math.SQRT1_2], [-1, 0], [-Math.SQRT1_2, -Math.SQRT1_2]];
  function lists(scene) {
    scene._pressureTraps ||= { plates: [], traps: [], visits: new Set() };
    if (root.WorldGen.floorProfile(scene.depth).pressureTraps) return scene._pressureTraps;
    return { plates: grovePlates(scene), traps: [] };
  }
  function grovePlates(scene) {
    if ((scene.depth || 0) !== 0 || !scene.startWorldM || !scene.playerM) return [];
    const p = feet(scene), cell = scene.cellAt(p.x, p.y), plates = [];
    const radius = CONFIG.retainRadiusCells * scene.cellM;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const entry = root.WorldGen.tileCache.get(root.WorldGen.tileKey(cell.tx + dx, cell.ty + dy));
      if (!entry) continue;
      // Keep the same coarse chunk query and order as the object stream,
      // but only index plates. Their live pressed state is resolved below.
      if (!derivedObjects(entry, '_grovePlates', o => o.kind === 'pressure_plate' || o.kind === 'headstone' && o.graveGhostRadiusCells != null).length) continue;
      root.WorldGen.forEachItemInBox(entry, '_grovePlates', p.x - radius, p.y - radius, p.x + radius, p.y + radius, o => {
        if ((o.depth || 0) !== (scene.depth || 0)) return;
        // A grave supplies a hidden trigger proxy; its ordinary headstone art
        // and tap behaviour remain untouched.
        const plate = o.kind === 'headstone' ? {
          id: 'graveghost:' + o.id, kind: 'pressure_plate', effect: 'ghost',
          x: o.x, y: o.y, depth: o.depth || 0,
          graveProxy: true, triggerRadiusCells: o.graveGhostRadiusCells,
        } : o;
        Object.assign(plate, worldMetersToAbsCell(scene, plate.x, plate.y));
        plate.pressed = !!scene.save.pressedPlates?.[plate.id];
        plate.frame = plate.pressed ? 3 : 2;
        plates.push(plate);
      });
    }
    return plates;
  }
  function pressGrove(scene, plate) {
    if (plate.pressed || scene.save.pressedPlates?.[plate.id] || root.Conditions.flying(scene.save)) return false;
    const cell = scene.cellAt(plate.x, plate.y), W = root.WorldGen;
    const entry = W.tileCache.get(W.tileKey(cell.tx, cell.ty));
    const cls = typeof root.creatureSpawnClass === 'function' ? root.creatureSpawnClass('ghost') : 'fastEnemy';
    if (!cell.loaded || !isHazardCellFree(scene, entry, cell, { cls, ignoreOccupied: true })) return false;
    // A temporarily full ghost budget leaves the plate available on a later step.
    if (!root.raiseGhostAt(scene, plate.x, plate.y, scene.time?.now ?? 0, plate.id)) return false;
    (scene.save.pressedPlates ||= {})[plate.id] = true;
    plate.pressed = true;
    plate.frame = 3;
    persistSave(scene.save);
    return true;
  }
  function feet(scene) { return playerFeetWorldM(scene); }
  function ground(scene, x, y) {
    if (!root.WorldGen.floorProfile(scene.depth).pressureTraps) return false;
    const p = scene.cellAt(x, y), W = root.WorldGen;
    if (!p.loaded || p.type !== W.T.CAVE_FLOOR) return false;
    const e = W.tileCache.get(W.tileKey(p.tx, p.ty));
    if (!e?._spawnOpts) return false;
    const index = p.iy * e.cellsPerEdge + p.ix;
    const city = e.caveAreas?.areas?.find(a => a.city && a.reserved.has(index));
    // The city reserves its entire footprint against ambient dressing. Empty
    // passages can still house mechanisms; landmark halos and real props cannot.
    if (city?.protected?.has(index)) return false;
    return isHazardCellFree(scene, e, p, {
      ignoreOccupied: !!(city?.passages?.has(index) && !city.protected?.has(index)),
      checkProps: ['objects', 'wildplants'],
    });
  }
  function clearSegment(scene, from, to) {
    let point = { x: from.x, y: from.y };
    sweepSegmentSteps(from.x, from.y, to.x, to.y, scene.cellM * .25, (x, y) => {
      if (!ground(scene, x, y)) return false;
      point = { x, y };
    });
    return point;
  }
  function create(scene, plateCell, launcherCell, kind, id) {
    const p = absCellCenterMeters(scene, plateCell.cellIX, plateCell.cellIY);
    const at = absCellCenterMeters(scene, launcherCell.cellIX, launcherCell.cellIY);
    const plate = { id: id + ':plate', trapId: id, ...p, ...plateCell, pressed: false, frame: 2 };
    const trap = { id, kind, ...at, state: 'parked', frame: 0, direction: 0, travelled: 0, elapsedMs: 0 };
    if (kind === 'gas') {
      trap.cellIX = launcherCell.cellIX; trap.cellIY = launcherCell.cellIY;
      trap.gasKind = 'poison'; trap.depth = scene.depth;
    }
    return { plate, trap };
  }
  function observe(scene) {
    if (!root.WorldGen.floorProfile(scene.depth).pressureTraps) return;
    const s = lists(scene), p = feet(scene), cell = scene.cellAt(p.x, p.y);
    if (!cell.loaded || !ground(scene, p.x, p.y)) return;
    s.traps = retainHazardsNear(scene, s.traps, p.x, p.y, CONFIG.retainRadiusCells * scene.cellM, h => {
      if (h.state === 'parked') s.visits.delete(h.visitKey);
    });
    const retained = new Set(s.traps.map(h => h.id));
    s.plates = s.plates.filter(h => retained.has(h.trapId));
    const key = `${cell.tx}:${cell.ty}:${cell.ix}:${cell.iy}`;
    if (s.visits.has(key) || s.traps.length >= CONFIG.maxPresent) return;
    s.visits.add(key);
    const rng = root.WorldGen.makeRng(fnv1a('pressure:' + key));
    if (rng() >= CONFIG.chance) return;
    const choice = rng(), kind = choice < .25 ? 'ball' : choice < .65 ? 'wall' : 'gas';
    for (let attempt = 0; attempt < 12; attempt++) {
      const facing = Math.floor(rng() * 4) * 2, [dx, dy] = DIRECTIONS[facing];
      const plateCell = absCellOffset(scene, cell.cellIX, cell.cellIY, dx * 2, dy * 2);
      const distance = 2 + Math.min(2, Math.floor(rng() * 3));
      const launcherCell = absCellOffset(scene, plateCell.cellIX, plateCell.cellIY, dx * distance, dy * distance);
      const pair = create(scene, plateCell, launcherCell, kind, 'pressure:' + key);
      if (![pair.plate, pair.trap].every(h => ground(scene, h.x, h.y))) continue;
      if ([pair.plate, pair.trap].some(h => {
        const at = scene.cellAt(h.x, h.y), e = root.WorldGen.tileCache.get(root.WorldGen.tileKey(at.tx, at.ty));
        return (e.creatures || []).some(c => !c._spent && !c._surfaceInactive
          && Math.hypot(c.x - h.x, c.y - h.y) < scene.cellM);
      })) continue;
      if (kind === 'gas') {
        const gases = root.EnvironmentHazards.ventKinds(scene.depth).filter(k => root.EnvironmentHazards.VENTS[k].gas);
        if (!gases.length) continue;
        pair.trap.gasKind = gases[Math.min(gases.length - 1, Math.floor(rng() * gases.length))];
      }
      const end = clearSegment(scene, pair.trap, pair.plate);
      if (Math.hypot(end.x - pair.plate.x, end.y - pair.plate.y) > .001) continue;
      const env = root.EnvironmentHazards.lists(scene);
      if ([...s.plates, ...s.traps, ...env.vents, ...env.sinkholes, ...env.caveins].some(h =>
        Math.hypot(h.x - pair.plate.x, h.y - pair.plate.y) < scene.cellM * 1.5
        || Math.hypot(h.x - pair.trap.x, h.y - pair.trap.y) < scene.cellM * 1.5)) continue;
      pair.trap.visitKey = key;
      s.plates.push(pair.plate);
      s.traps.push(pair.trap);
      break;
    }
  }
  function trigger(trap, target) {
    if (trap.state !== 'parked') return;
    if (trap.kind === 'gas') { trap.state = 'active'; trap.elapsedMs = 0; return; }
    const dx = target.x - trap.x, dy = target.y - trap.y;
    let direction = (Math.round(Math.atan2(dx, -dy) * 4 / Math.PI) + 8) % 8;
    if (trap.kind === 'wall') direction = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 2 : 6) : (dy > 0 ? 4 : 0);
    trap.direction = direction;
    if (trap.kind === 'wall') [trap.vx, trap.vy] = DIRECTIONS[direction];
    else {
      const d = Math.hypot(dx, dy) || 1;
      trap.vx = dx / d;
      trap.vy = dy / d;
    }
    trap.frame = trap.kind === 'wall' ? direction / 2 : (direction % 4) * CONFIG.ballFrames;
    trap.state = 'moving';
  }
  function plateVisible(scene, plate) {
    if (plate.graveProxy) return false;
    if (plate.effect === 'ghost') return true;
    const p = feet(scene), cell = scene.cellAt(p.x, p.y);
    return Math.max(Math.abs(plate.cellIX - cell.cellIX), Math.abs(plate.cellIY - cell.cellIY)) <= CONFIG.plateRevealCells;
  }
  function ballFrame(trap, cellM) {
    const circumference = 2 * Math.PI * CONFIG.ballRadiusPixels / CONFIG.frameSize * cellM;
    const phase = Math.floor(trap.travelled / circumference * CONFIG.ballFrames) % CONFIG.ballFrames;
    const directed = trap.direction >= 4 ? (CONFIG.ballFrames - phase) % CONFIG.ballFrames : phase;
    return (trap.direction % 4) * CONFIG.ballFrames + directed;
  }
  function touching(scene, trap) {
    const p = feet(scene), dx = (p.x - trap.x) / scene.cellM, dy = (p.y - trap.y) / scene.cellM;
    if (trap.kind === 'ball') return Math.hypot(dx, dy) <= CONFIG.ballContactCells;
    return Math.abs(dx * trap.vx + dy * trap.vy) <= CONFIG.wallHalfDepthCells
      && Math.abs(dx * trap.vy - dy * trap.vx) <= CONFIG.wallHalfWidthCells;
  }
  function contact(scene, trap, dt) {
    if (trap.kind === 'gas' || !ground(scene, trap.x, trap.y)) return;
    if (root.Conditions.flying(scene.save)) { scene._pressureDamageFraction = 0; return; }
    if (trap.state === 'parked' || !touching(scene, trap) || root.Combat.playerDowned(scene.save.energy)) return;
    if (!root.Conditions.damageImmune(scene.save)) {
      const damage = bankWhole(scene, '_pressureDamageFraction', CONFIG.contactDps * dt);
      if (damage > 0) applyEnvironmentalDamage(scene, damage, { direct: true });
    } else scene._pressureDamageFraction = 0;
    // A stopped trap can hurt on contact, but cannot propel the player.
    if (trap.state !== 'moving') return;
    const p = feet(scene), distance = CONFIG.pushCellsPerSecond * scene.cellM * dt;
    const end = clearSegment(scene, p, { x: p.x + trap.vx * distance, y: p.y + trap.vy * distance });
    root.Whirlwinds.displacePlayer(scene, { x: end.x, y: end.y - (scene.feetOffsetM || 0) });
  }
  function tick(scene, dt) {
    if (!scene.startWorldM || !Number.isFinite(dt) || dt <= 0) return;
    dt = Math.min(CONFIG.maxStepSeconds, dt);
    observe(scene);
    const s = lists(scene), p = feet(scene), cell = scene.cellAt(p.x, p.y);
    for (const plate of s.plates) {
      const delta = absCellDelta(scene, cell.cellIX, cell.cellIY, plate.cellIX, plate.cellIY);
      const radius = plate.graveProxy ? plate.triggerRadiusCells : 0;
      if (!root.Conditions.flying(scene.save) && Math.max(Math.abs(delta.dx), Math.abs(delta.dy)) <= radius && !plate.pressed) {
        if (plate.effect === 'ghost') { pressGrove(scene, plate); continue; }
        if (!ground(scene, plate.x, plate.y)) continue;
        plate.pressed = true;
        plate.frame = 3;
        const trap = s.traps.find(h => h.id === plate.trapId);
        if (trap) trigger(trap, p);
      }
    }
    for (const h of s.traps) {
      if (h.kind === 'gas') {
        if (h.state === 'active') {
          if (!h.emitted && ground(scene, h.x, h.y)) {
            root.EnvironmentHazards.erupt(scene, { ...h, kind: h.gasKind });
            h.emitted = true;
          }
          h.elapsedMs += dt * 1000;
          if (h.elapsedMs >= root.EnvironmentHazards.CONFIG.vent.activeMs) h.state = 'spent';
        }
        continue;
      }
      if (h.state === 'moving') {
        const distance = Math.min(CONFIG.speedCellsPerSecond * scene.cellM * dt,
          Math.max(0, CONFIG.travelCells * scene.cellM - h.travelled));
        const end = clearSegment(scene, h, { x: h.x + h.vx * distance, y: h.y + h.vy * distance });
        const moved = Math.hypot(end.x - h.x, end.y - h.y);
        h.x = end.x;
        h.y = end.y;
        h.travelled += moved;
        h.elapsedMs += dt * 1000;
        if (moved < distance - .00001 || h.travelled >= CONFIG.travelCells * scene.cellM - .00001) h.state = 'spent';
        if (h.kind === 'ball') h.frame = ballFrame(h, scene.cellM);
      }
      contact(scene, h, dt);
    }
  }
  root.PressureTraps = { CONFIG, DIRECTIONS, lists, grovePlates, pressGrove, feet, ground, clearSegment, create, observe,
    trigger, plateVisible, ballFrame, touching, contact, tick };
})(typeof globalThis !== 'undefined' ? globalThis : this);
