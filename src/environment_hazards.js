// Foreground-only hazard clocks. Placement uses canonical cells and the shared spawn gate.
(function (root) {
  'use strict';
  const CONFIG = Object.freeze({ contactMs: 1000, damage: 8, maxStepMs: 100,
    // The dark leafless tree: a stun, and a dizziness that outlasts it.
    deadTree: Object.freeze({ stun: 'paralysis', stunMs: 3000, dizzy: 'confused' }),
    quicksand: Object.freeze({ sinkMs: 4000, riseMs: 2000, escapeMps: 1, hatPixels: 4, damage: 2, damageMs: 1000 }),
    vent: Object.freeze({ texture: 'vent_cycle', chance: .12, inactiveMs: 5000, gasInactiveMs: 20000, warningMs: 3000, activeMs: 3000,
      frameSize: 24, renderAnchor: [0.5, 18.5 / 24], widthCells: 1, heightCells: 1, maxPresent: 24, retainRadiusCells: 24 }),
    cavein: Object.freeze({ texture: 'cavein', chance: .08, warningMs: 5000, crackStages: 3, openTexture: 'cave_chasm', openFrame: 15, frameSize: 24, renderAnchor: [0.5, 0.5],
      widthCells: 1, heightCells: 1, clusterMinCells: 2, clusterMaxCells: 5, dungeonDepth: 1 }),
    sinkhole: Object.freeze({ texture: 'sinkhole', chance: .035, warningMs: 5000, openingMs: 240, openMinMs: 5000, openMaxMs: 20000,
      closingMs: 600, frameSize: 48, renderAnchor: [0.5, 0.5], widthCells: 2, heightCells: 2, maxPresent: 2 }),
  });
  // One row per vent kind: its sheet row and what an eruption does. Which
  // kinds a cave floor erupts is that floor's `vents` (WorldGen.floorProfile);
  // the surface has no ambient vents (a quarry is peaceful ground); seeded
  // paths author any row below.
  // - A `gas` vent deals no contact hit: each eruption bursts that kind of
  //   gas (MushroomGas.KINDS: its condition and colour), which spreads to the
  //   adjacent cells. Gas vents rest `gasInactiveMs` instead of the shared
  //   quiet phase: one burst takes ~21 s to clear from a one-cell passage
  //   (5 s in the open), so a shorter cycle stacks bursts into a cloud that
  //   never disperses.
  // - The fire vent strikes on contact and applies `condition`, and each
  //   eruption lights its own cell and the four beside it as burning ground
  //   (GroundFire) for `groundFireMs`; fuel there can catch and spread.
  const VENTS = Object.freeze({ poison: { row: 0, gas: 'poison' },
    fire: { row: 1, condition: 'burning', durationMs: 6000, groundFireMs: 5000 },
    paralysis: { row: 2, gas: 'paralysis' },
    confusion: { row: 3, gas: 'confusion' } });
  function ventKinds(depth) { return depth ? [...(root.WorldGen.floorProfile(depth).vents || [])] : []; }
  function state(scene) {
    return depthMapState(scene, '_environmentHazards', depth => {
      const s = { vents: [], sinkholes: [], caveins: [], visits: new Set(), elapsedMs: 0 };
      for (const [id, saved] of Object.entries(scene.save?.caveIns || {})) {
        if (saved.depth !== depth || !Number.isInteger(saved.cellIX) || !Number.isInteger(saved.cellIY)) continue;
        const h = create(scene, 'cavein', saved, id);
        h.elapsedMs = Math.max(0, Number(saved.elapsedMs) || 0);
        update(h); s.caveins.push(h);
      }
      return s;
    });
  }
  function lists(scene) { return state(scene); }
  function footprint(scene, h) {
    const cells = [];
    for (let y = 0; y < h.heightCells; y++) for (let x = 0; x < h.widthCells; x++) {
      const abs = absCellOffset(scene, h.cellIX, h.cellIY, x, y);
      const point = absCellCenterMeters(scene, abs.cellIX, abs.cellIY);
      cells.push({ ...scene.cellAt(point.x, point.y), ...abs, ...point });
    }
    return cells;
  }
  function suitable(type, depth) {
    const T = root.WorldGen.T;
    return depth > 0 ? type === T.CAVE_FLOOR
      : [T.GRASS, T.FOREST, T.PARK, T.ROCK, T.SAND, T.WETLAND].includes(type);
  }
  function eligible(scene, h, checkCharacters = true) {
    const W = root.WorldGen;
    if (h.depth !== scene.depth) return false;
    const pathVent = h.type === 'vent' && !!h._street && !!VENTS[h.kind] && (h.depth > 0 ? ventKinds(h.depth).includes(h.kind)
      : root.StreetVariants?.VARIANT_BY_ID[h._street]?.ventKind === h.kind);
    if (h.type === 'vent' && !pathVent && !ventKinds(scene.depth).includes(h.kind)) return false;
    const arenaDepth = W.ARENA_DEPTH;
    if (h.type !== 'vent' && (h.depth === arenaDepth || h.depth + 1 === arenaDepth)) return false;
    // Nothing falls out of a sealed floor (DungeonProgression.ROPE_SEALED_FLOORS,
    // docs/design/floors.md): its descent is gated - elevator, dig or key.
    if (h.type !== 'vent' && root.DungeonProgression && !root.DungeonProgression.ropeCanDescend(h.depth)) return false;
    return footprint(scene, h).every(p => {
      // Cave-ins also open in tar pits (a variant row's `caveIns`).
      const streetCollapse = h.type === 'cavein' && scene.depth === 0 && streetCaveInRule(W.tileCache.get(W.tileKey(p.tx, p.ty)), p.ix, p.iy);
      const ground = streetCollapse ? W.isWalkable(p.type) || W.isCobbleTerrain(p.type)
        : pathVent ? W.isWalkable(p.type) : suitable(p.type, scene.depth)
        || (h.type === 'cavein' && p.type === W.T.TAR_YARD);
      if (!p.loaded || !ground) return false;
      const e = W.tileCache.get(W.tileKey(p.tx, p.ty));
      if (!e?._spawnOpts) return false;
      // Saved pits retain the current ground/tier policy; old interior
      // strip-mine pits therefore remain inert.
      if (h.type === 'cavein' && !caveInGround(scene, p)) return false;
      // Authored seats own their generation occupancy, but never bypass land
      // safety or a structure subsequently placed over the vent.
      return isHazardCellFree(scene, e, p, { ignoreOwnSeat: pathVent, checkProps: ['objects'], checkCharacters });
    });
  }
  function create(scene, type, cell, id, rng = () => .5, kind = 'poison') {
    const cfg = CONFIG[type];
    const h = { id, type, kind, depth: scene.depth, cellIX: cell.cellIX, cellIY: cell.cellIY,
      cellM: scene.cellM, widthCells: cfg.widthCells, heightCells: cfg.heightCells, elapsedMs: 0, nextContactMs: 0,
      phase: type === 'vent' ? 'inactive' : 'warning', frame: 0 };
    if (type === 'sinkhole') h.openMs = cfg.openMinMs + Math.floor(rng() * (cfg.openMaxMs - cfg.openMinMs + 1));
    const cells = footprint(scene, h), first = cells[0], last = cells.at(-1);
    h.x = (first.x + last.x) / 2; h.y = (first.y + last.y) / 2;
    h.footprintCells = cells.map(({ cellIX, cellIY }) => ({ cellIX, cellIY }));
    update(h); return h;
  }
  function update(h) {
    const t = h.elapsedMs, c = CONFIG[h.type];
    if (h.type === 'vent') {
      const quietMs = VENTS[h.kind].gas ? c.gasInactiveMs : c.inactiveMs;
      const phase = t % (quietMs + c.warningMs + c.activeMs);
      h.phase = phase < quietMs ? 'inactive' : phase < quietMs + c.warningMs ? 'warning' : 'active';
      const col = h.phase === 'inactive' ? 0 : h.phase === 'warning'
        ? 1 + Math.min(1, Math.floor((phase - quietMs) / (c.warningMs / 2)))
        : 3 + Math.floor((phase - quietMs - c.warningMs) / 180) % 2;
      h.frame = VENTS[h.kind].row * 5 + col;
    } else if (h.type === 'cavein') {
      h.phase = t < c.warningMs ? 'warning' : 'open';
      h.frame = h.phase === 'open' ? c.openFrame : Math.min(c.crackStages - 1, Math.floor(t * c.crackStages / c.warningMs));
    } else {
      const openAt = c.warningMs + c.openingMs, closeAt = openAt + h.openMs;
      h.phase = t < c.warningMs ? 'warning' : t < openAt ? 'opening' : t < closeAt ? 'open'
        : t < closeAt + c.closingMs ? 'closing' : 'closed';
      h.frame = h.phase === 'warning' ? Math.min(2, Math.floor(t * 3 / c.warningMs))
        : h.phase === 'opening' ? 3 + Math.min(1, Math.floor((t - c.warningMs) * 2 / c.openingMs))
        : h.phase === 'open' ? 5 + Math.floor((t - openAt) / 220) % 2
        : h.phase === 'closing' ? 7 + Math.min(3, Math.floor((t - closeAt) * 4 / c.closingMs)) : 11;
    }
    return h.frame;
  }
  function overlaps(scene, h) {
    const f = playerFeetWorldM(scene), p = scene.cellAt(f.x, f.y);
    return (h.footprintCells || footprint(scene, h)).some(c => c.cellIX === p.cellIX && c.cellIY === p.cellIY);
  }
  function zoneAnchorAt(entry, ix, iy) {
    return root.WorldGen.zoneAnchorAt(entry, iy * entry?.cellsPerEdge + ix);
  }
  function quarryVariant(entry, ix, iy) {
    const anchor = zoneAnchorAt(entry, ix, iy);
    if (anchor?.kind !== 'quarry') return null;
    return root.ZoneVariants.pick(anchor)?.id || null;
  }
  // The surface Nexus row covering a cell, when its row opens cave-ins.
  function caveInVariant(entry, ix, iy) {
    const anchor = zoneAnchorAt(entry, ix, iy), row = anchor && root.ZoneVariants.pick(anchor);
    return row?.caveIns ? row.id : null;
  }
  // Roads opt in through their own row; bounded ownership keeps adjoining
  // routes and unthemed land out. Nexus ownership always wins.
  function streetCaveInRule(entry, ix, iy) {
    if (!entry) return null;
    const i = iy * entry.cellsPerEdge + ix;
    if (zoneAnchorAt(entry, ix, iy) || entry.zone?.coverage?.[i] || entry.zone?.idx?.[i]
        || entry.streetIndex?.nexusCoverage?.[i]) return null;
    const variant = root.StreetVariants?.placementOwner(entry)?.(ix, iy);
    const row = root.StreetVariants?.VARIANT_BY_ID[variant];
    return row?.caveIns ? { ...CONFIG.cavein, ...row.caveIns, streetVariant: variant } : null;
  }
  const quarryExteriors = new WeakMap();
  function quarryExterior(entry) {
    const field = entry.zone, coverage = field?.coverage || field?.idx, N = entry.cellsPerEdge;
    let cached = quarryExteriors.get(entry);
    if (cached && cached.coverage === coverage && cached.anchors === field?.anchors) return cached.cells;
    const quarry = i => field?.anchors?.[coverage?.[i] - 1]?.kind === 'quarry';
    const cells = new Uint8Array(N * N), seeds = [];
    // Flood from the outside, so a building/private hole inside a quarry
    // never becomes a second rim. Ownership masks are fixed after generation.
    for (let n = 0; n < N; n++) for (const i of [n, (N - 1) * N + n, n * N, n * N + N - 1]) if (!quarry(i)) seeds.push(i);
    gridBFS(seeds, (i, _d, add) => {
      const x = i % N, y = Math.floor(i / N);
      if (x && !quarry(i - 1)) add(i - 1); if (x + 1 < N && !quarry(i + 1)) add(i + 1);
      if (y && !quarry(i - N)) add(i - N); if (y + 1 < N && !quarry(i + N)) add(i + N);
    }, { seen: cells });
    quarryExteriors.set(entry, { coverage, anchors: field?.anchors, cells });
    return cells;
  }
  function outerQuarryCaveIn(scene, cell, entry) {
    const W = root.WorldGen, N = entry.cellsPerEdge;
    if (W.spawnTierAt(entry.grid, cell.iy * N + cell.ix, mergeTileSpawnOpts(entry)) !== root.GameplayTiers.CALM) return null;
    const here = zoneAnchorAt(entry, cell.ix, cell.iy);
    const own = here?.kind === 'quarry' && root.ZoneVariants.pick(here);
    if (own && own.caveIns?.edge !== 'outer') return null;
    if (!own && !quarryExterior(entry)[cell.iy * N + cell.ix]) return null;
    for (const [dx, dy] of [[0,-1],[1,0],[0,1],[-1,0]]) {
      const abs = absCellOffset(scene, cell.cellIX, cell.cellIY, dx, dy);
      const point = absCellCenterMeters(scene, abs.cellIX, abs.cellIY), other = scene.cellAt(point.x, point.y);
      if (!other.loaded) continue; // An unloaded tile is not an outer boundary.
      const neighbour = W.tileCache.get(W.tileKey(other.tx, other.ty));
      if (!neighbour) continue;
      const anchor = zoneAnchorAt(neighbour, other.ix, other.iy);
      if (own) {
        if (anchor?.kind !== 'quarry' && quarryExterior(neighbour)[other.iy * neighbour.cellsPerEdge + other.ix]) return own;
      } else if (anchor?.kind === 'quarry') {
        const row = root.ZoneVariants.pick(anchor);
        if (row.caveIns?.edge === 'outer') return row;
      }
    }
    return null;
  }
  function saveCaveIn(scene, h) {
    scene.save.caveIns ||= {};
    scene.save.caveIns[h.id] = { depth: h.depth, cellIX: h.cellIX, cellIY: h.cellIY,
      elapsedMs: Math.min(CONFIG.cavein.warningMs, h.elapsedMs) };
  }
  // Surface rows may allow their whole footprint or only its calm outer rim.
  function caveInRule(scene, cell) {
    if (scene.depth === CONFIG.cavein.dungeonDepth) return CONFIG.cavein;
    if (scene.depth !== 0) return null;
    const e = root.WorldGen.tileCache.get(root.WorldGen.tileKey(cell.tx, cell.ty));
    if (!e) return null;
    const id = caveInVariant(e, cell.ix, cell.iy), row = id && root.ZoneVariants.byId(id);
    if (row?.caveIns && row.caveIns.edge !== 'outer') return CONFIG.cavein;
    const edge = outerQuarryCaveIn(scene, cell, e);
    return edge ? { ...CONFIG.cavein, ...edge.caveIns } : streetCaveInRule(e, cell.ix, cell.iy);
  }
  function caveInGround(scene, cell) { return !!caveInRule(scene, cell); }
  function reservedHazardCells(scene, s) {
    const pressure = root.PressureTraps?.lists(scene), reserved = new Set();
    for (const h of [...s.vents, ...s.sinkholes, ...s.caveins]) {
      for (const c of footprint(scene, h)) reserved.add(`${c.cellIX}:${c.cellIY}`);
    }
    for (const h of [...(pressure?.plates || []), ...(pressure?.traps || [])]) {
      const c = scene.cellAt(h.x, h.y); reserved.add(`${c.cellIX}:${c.cellIY}`);
    }
    return reserved;
  }
  function observeCaveIn(scene, s, at, key) {
    const cfg = caveInRule(scene, at);
    if (!cfg) return;
    const id = `environment:cavein:${key}`;
    if (s.visits.has(id) || s.caveins.some(h => h.id === id)) return;
    s.visits.add(id);
    const rng = root.WorldGen.makeRng(fnv1a(id));
    if (rng() >= cfg.chance) return;
    const count = cfg.clusterMinCells + Math.min(cfg.clusterMaxCells - cfg.clusterMinCells,
      Math.floor(rng() * (cfg.clusterMaxCells - cfg.clusterMinCells + 1)));
    const reserved = reservedHazardCells(scene, s);
    const pending = [at], seen = new Set(), cluster = [];
    while (pending.length && cluster.length < count) {
      const cell = pending.splice(Math.floor(rng() * pending.length), 1)[0];
      const cellKey = `${cell.cellIX}:${cell.cellIY}`;
      if (seen.has(cellKey)) continue;
      seen.add(cellKey);
      const point = absCellCenterMeters(scene, cell.cellIX, cell.cellIY), tileCell = scene.cellAt(point.x, point.y);
      const cellId = `environment:cavein:${scene.depth}:${tileCell.tx}:${tileCell.ty}:${tileCell.ix}:${tileCell.iy}`;
      const h = create(scene, 'cavein', cell, cellId);
      if (reserved.has(cellKey) || !caveInGround(scene, tileCell)
          || (cfg.streetVariant && caveInRule(scene, tileCell)?.streetVariant !== cfg.streetVariant)
          || !eligible(scene, h, false)) continue;
      cluster.push(h);
      // Only accepted cells extend the frontier, so a blocked cell never bridges a cluster.
      for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]])
        pending.push(absCellOffset(scene, cell.cellIX, cell.cellIY, dx, dy));
    }
    if (cluster.length < cfg.clusterMinCells) return;
    for (const h of cluster) { s.caveins.push(h); saveCaveIn(scene, h); }
    if (typeof persistSave === 'function') persistSave(scene.save);
  }
  // Hidden seats are seeded by cell, not by the body which discovers them.
  // Materialize a patch on first contact; no invisible sprites or idle clocks.
  function touch(scene, actor, x0, y0, x1 = x0, y1 = y0) {
    if (![0, CONFIG.cavein.dungeonDepth].includes(scene.depth || 0)
        || !scene.cellAt || !scene.save || !(scene.cellM > 0) || root.Conditions.flying?.(actor)
        || actor?._spent || actor?._surfaceInactive || ![x0, y0, x1, y1].every(Number.isFinite)) return;
    const s = state(scene);
    let previous = null;
    sweepSegmentSteps(x0, y0, x1, y1, scene.cellM * .2, (x, y) => {
      const at = scene.cellAt(x, y);
      if (!at.loaded) return;
      const key = `${scene.depth}:${at.tx}:${at.ty}:${at.ix}:${at.iy}`;
      if (key === previous) return;
      previous = key;
      observeCaveIn(scene, s, at, key);
    }, { includeStart: true });
  }
  // Visible warning cells and permanent gaps use the same AI detour lane as
  // walk hazards, without pretending that harmless cracks deal contact damage.
  function exposure(scene, x0, y0, x1, y1) {
    if (!scene.cellAt || !(scene.cellM > 0)) return 0;
    const start = scene.cellAt(x0, y0), dx = x1 - x0, dy = y1 - y0;
    for (const h of scene._environmentHazards?.get(scene.depth || 0)?.caveins || []) {
      if (h.blocked || !['warning', 'open'].includes(h.phase)) continue;
      // An actor already standing on a cracking cell must be able to escape.
      if ((dx || dy) && start.cellIX === h.cellIX && start.cellIY === h.cellIY) continue;
      let lo = 0, hi = 1;
      const half = h.cellM / 2;
      for (const [origin, delta, centre] of [[x0, dx, h.x], [y0, dy, h.y]]) {
        if (!delta) { if (origin < centre - half || origin >= centre + half) { hi = -1; break; } }
        else {
          const a = (centre - half - origin) / delta, b = (centre + half - origin) / delta;
          lo = Math.max(lo, Math.min(a, b)); hi = Math.min(hi, Math.max(a, b));
        }
      }
      if (hi >= lo && hi >= 0 && lo <= 1) return 1;
    }
    return 0;
  }
  // Path seats are tile data, never ambient discovery rolls or saved hazards.
  // Returning to an evicted seat restarts its harmless warning cycle.
  function syncPathVents(scene, s, px, py) {
    const seats = entry => scene.depth === 0 ? entry.pathVents : entry.underground?.vents;
    const live = new Map(), radius = CONFIG.vent.retainRadiusCells * scene.cellM;
    for (const entry of root.WorldGen.tileCache.values()) for (const vent of seats(entry) || []) {
      if (!VENTS[vent.kind] || !vent._street || Math.hypot(vent.x - px, vent.y - py) > radius) continue;
      const cell = scene.cellAt(vent.x, vent.y);
      if (cell.loaded) live.set(vent.id, { vent, cell });
    }
    s.vents = s.vents.filter(h => !h._street || live.has(h.id));
    const existing = new Map(s.vents.map(h => [h.id, h]));
    for (const [id, { vent, cell }] of live) {
      const old = existing.get(id);
      if (old && old.kind === vent.kind && old.cellIX === cell.cellIX && old.cellIY === cell.cellIY) continue;
      if (old) s.vents.splice(s.vents.indexOf(old), 1);
      const h = create(scene, 'vent', cell, id, undefined, vent.kind);
      h._street = vent._street;
      // Cave seats start partway through their quiet phase, so a passage is
      // already breathing when reached; the warning still precedes each burst.
      if (vent.startShare) { h.elapsedMs = vent.startShare * (VENTS[h.kind].gas ? CONFIG.vent.gasInactiveMs : CONFIG.vent.inactiveMs); update(h); }
      if (!eligible(scene, h, false)) continue;
      if (s.vents.some(other => other.cellIX === h.cellIX && other.cellIY === h.cellIY)) continue;
      s.vents.push(h);
    }
  }
  function observe(scene) {
    const s = state(scene), { x: px, y: py } = playerFeetWorldM(scene), at = scene.cellAt(px, py);
    syncPathVents(scene, s, px, py);
    if (!at.loaded) return;
    const key = `${scene.depth}:${at.tx}:${at.ty}:${at.ix}:${at.iy}`;
    const e = root.WorldGen.tileCache.get(root.WorldGen.tileKey(at.tx, at.ty));
    if (!e?._spawnOpts) return;
    // Sinkholes keep off peaceful quarries and cave-in ground.
    const noSinkhole = (entry, ix, iy) => !!(quarryVariant(entry, ix, iy) || caveInVariant(entry, ix, iy));
    const noSinkholeHere = scene.depth === 0 && (noSinkhole(e, at.ix, at.iy) || caveInGround(scene, at));
    touch(scene, scene.save, px, py);
    for (const actor of scene._characterBodies || []) {
      if (actor.id !== 'player') touch(scene, actor, actor.x, actor.y);
    }
    // Keep the vent budget local. A deterministic evicted seat can be
    // rediscovered in its harmless inactive phase when the player returns.
    s.vents = retainHazardsNear(scene, s.vents, px, py, CONFIG.vent.retainRadiusCells * scene.cellM, h => {
      if (h.visitKey) s.visits.delete(h.visitKey);
    });
    const kinds = ventKinds(scene.depth);
    let reserved = null;
    for (const type of ['vent', 'sinkhole']) {
      if (type === 'vent' && !kinds.length) continue;
      if (type === 'sinkhole' && (noSinkholeHere || scene.depth === CONFIG.cavein.dungeonDepth)) continue;
      const visitKey = `${type}:${key}`;
      if (s.visits.has(visitKey)) continue;
      const cfg = CONFIG[type], list = type === 'vent' ? s.vents : s.sinkholes;
      if (list.length >= cfg.maxPresent) continue;
      s.visits.add(visitKey);
      const id = `environment:${type}:${key}`, rng = root.WorldGen.makeRng(fnv1a(id));
      if (rng() >= cfg.chance) continue;
      const draw = rng();
      const kind = type === 'vent' ? kinds[Math.min(kinds.length - 1, Math.floor(draw * kinds.length))] : 'poison';
      reserved ||= reservedHazardCells(scene, s);
      for (let attempt = 0; attempt < 12; attempt++) {
        const cell = absCellOffset(scene, at.cellIX, at.cellIY, Math.floor(rng() * 5) - 2, Math.floor(rng() * 5) - 2);
        const h = create(scene, type, cell, id, rng, kind);
        if (!eligible(scene, h)) continue;
        const fp = footprint(scene, h);
        if (type === 'sinkhole' && fp.some(p =>
          noSinkhole(root.WorldGen.tileCache.get(root.WorldGen.tileKey(p.tx, p.ty)), p.ix, p.iy))) continue;
        if (fp.some(c => reserved.has(`${c.cellIX}:${c.cellIY}`))) continue;
        h.visitKey = visitKey; list.push(h);
        for (const c of fp) reserved.add(`${c.cellIX}:${c.cellIY}`);
        break;
      }
    }
  }
  // The moment a vent turns active: a gas vent's one mushroom-sized burst, or
  // the fire vent's ring of burning ground on the cells fit to hold a vent.
  function erupt(scene, h) {
    const row = VENTS[h.kind];
    if (row.gas && root.MushroomGas) root.MushroomGas.emit(scene, h.cellIX, h.cellIY, undefined, row.gas);
    if (!row.groundFireMs || !scene._igniteGroundCell) return;
    const now = Date.now();
    for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const cell = absCellOffset(scene, h.cellIX, h.cellIY, dx, dy);
      const point = absCellCenterMeters(scene, cell.cellIX, cell.cellIY);
      const at = scene.cellAt(point.x, point.y);
      if (!at.loaded || !suitable(at.type, scene.depth)) continue;
      scene._igniteGroundCell({ ...cell, depth: h.depth }, now, { durationMs: row.groundFireMs, relight: true });
    }
  }
  function land(scene, id, options) {
    if (scene._applyCondition) scene._applyCondition(id, options);
    else root.Conditions.apply(scene.save, id, Date.now(), options);
  }
  // Walking into a dead tree's cell stuns once per entry, so a body standing
  // there is never held in a loop; paralysis' own recovery window covers GPS
  // wobble across the edge. Dizziness lands only with a stun that took hold.
  function deadTreeContact(scene, e, c) {
    const rule = CONFIG.deadTree, C = root.Conditions;
    if (C.active(scene.save, rule.stun)) return;
    let spent = null;
    for (const tree of e.objects || []) {
      if (tree.kind !== 'tree' || treeStumpLook(tree) !== 'dead') continue;
      const at = worldMetersToTileCell(scene, tree.x, tree.y);
      if (at.ix !== c.ix || at.iy !== c.iy || at.tx !== c.tx || at.ty !== c.ty) continue;
      spent ||= typeof spentSets === 'function' ? spentSets(scene, scene.save) : {};
      if (tree.chopped || (typeof isSpent === 'function' && isSpent(tree, spent))) continue;
      if (root.HomeVariant && !root.HomeVariant.allows(scene, tree)) continue;
      land(scene, rule.stun, { durationMs: rule.stunMs });
      if (C.active(scene.save, rule.stun)) land(scene, rule.dizzy);
      return;
    }
  }
  // Authored ground pickups can be a contact surface rather than a harvest.
  // Reuse the plant rule and canonical feet cell; a slick never poisons from a neighbouring cell.
  function wildplantContact(scene, s) {
    if (root.Conditions.flying(scene.save) || root.Combat.playerDowned(scene.save.energy)) {
      s.contactPlantCell = null; // landing is a fresh contact
      return;
    }
    const p = playerFeetWorldM(scene), c = worldMetersToTileCell(scene, p.x, p.y);
    const e = root.WorldGen.tileCache.get(root.WorldGen.tileKey(c.tx, c.ty));
    if (!e || e.status !== 'ready' || (e.depth || 0) !== (scene.depth || 0)) return;
    const key = `${c.tx}:${c.ty}:${c.ix}:${c.iy}`;
    if (s.contactPlantCell === key && s.elapsedMs < (s.nextPlantContactMs || 0)) return;
    if (s.contactPlantCell !== key) deadTreeContact(scene, e, c);
    s.contactPlantCell = key; s.nextPlantContactMs = s.elapsedMs + CONFIG.contactMs;
    const spent = typeof spentSets === 'function' ? spentSets(scene, scene.save) : null;
    for (const plant of e.wildplants || []) {
      const rule = wildplantRule(plant.crop)?.contactCondition;
      if (!rule || (spent && isSpent(plant, spent))) continue;
      const at = worldMetersToTileCell(scene, plant.x, plant.y);
      if (at.ix !== c.ix || at.iy !== c.iy || at.tx !== c.tx || at.ty !== c.ty) continue;
      if (root.HomeVariant && !root.HomeVariant.allows(scene, plant)) continue;
      land(scene, rule.id, { durationMs: rule.durationMs });
    }
  }

  function quicksandAt(scene, cell) {
    if (!(scene.depth > 0) || !cell?.loaded) return false;
    const entry = root.WorldGen.tileCache.get(root.WorldGen.tileKey(cell.tx, cell.ty));
    return entry?.depth === scene.depth && cell.type === root.WorldGen.T.SAND
      && !!entry.caveAreas?.quicksand?.has(cell.iy * entry.cellsPerEdge + cell.ix);
  }
  function quicksandTick(scene, dt) {
    if (!Number.isFinite(dt) || dt <= 0) return;
    const point = playerWorldM(scene), cell = scene.cellAt(point.x, point.y);
    const previous = scene._quicksand;
    const airborne = root.Conditions.flying(scene.save) || scene.isDragonActive?.();
    if (!quicksandAt(scene, cell) || airborne || root.Combat.playerDowned(scene.save.energy)
        || scene._obstacleStep?.liftPx > 0) {
      scene._quicksand = null;
      return;
    }
    const sameFloor = previous?.depth === scene.depth;
    const distance = sameFloor ? Math.hypot(point.x - previous.x, point.y - previous.y) : 0;
    // Sample actual world feet after movement, so GPS, steering and blocked
    // motion agree. Teleports reset exposure instead of becoming escape speed.
    const teleported = sameFloor && distance >= scene.cellM;
    const s = sameFloor && !teleported ? previous : { depth: scene.depth, amount: 0, damageMs: 0 };
    s.x = point.x; s.y = point.y;
    const cfg = CONFIG.quicksand, ms = Math.min(CONFIG.maxStepMs, dt * 1000);
    const escaping = !teleported && sameFloor && distance / dt >= cfg.escapeMps - 1e-9;
    s.amount = Math.max(0, Math.min(1, s.amount + (escaping ? -ms / cfg.riseMs : ms / cfg.sinkMs)));
    if (s.amount < 1) s.damageMs = 0;
    else {
      s.damageMs += ms;
      if (s.damageMs >= cfg.damageMs) {
        s.damageMs -= cfg.damageMs;
        applyEnvironmentalDamage(scene, cfg.damage);
      }
    }
    scene._quicksand = root.Combat.playerDowned(scene.save.energy) ? null : s;
  }

  function tick(scene, dt) {
    if (!scene.startWorldM || !scene.playerM || !Number.isFinite(dt) || dt <= 0) return;
    quicksandTick(scene, dt);
    const s = state(scene), ms = Math.min(CONFIG.maxStepMs, dt * 1000);
    s.elapsedMs += ms; observe(scene);
    wildplantContact(scene, s);
    const hazards = [...s.vents, ...s.sinkholes, ...s.caveins], previous = new Map();
    let persistCaveIns = false;
    // Advance every cluster cell before a fall can switch floors.
    for (const h of hazards) {
      const before = h.phase; previous.set(h, before);
      h.elapsedMs += ms; update(h);
      if (h.type === 'cavein' && before !== 'open') {
        saveCaveIn(scene, h);
        persistCaveIns ||= h.phase === 'open' || Math.floor(h.elapsedMs / 1000) !== Math.floor((h.elapsedMs - ms) / 1000);
      }
    }
    if (persistCaveIns && typeof persistSave === 'function') persistSave(scene.save);
    for (const h of hazards) {
      const before = previous.get(h);
      const touching = overlaps(scene, h);
      // Permanent pits remain dangerous on every return, not only their first fall.
      if (h.type === 'cavein') h.fallTriggered = false;
      const contactDue = touching && (h.type === 'vent' ? h.phase === 'active' && h.elapsedMs >= h.nextContactMs
        : h.phase === 'open' && !h.fallTriggered && !h.fallPending && h.elapsedMs >= (h.nextFallMs || 0));
      // Scan live object lists at most once per second while idle. A phase
      // becoming dangerous or a contact always rechecks the whole footprint.
      if (h.elapsedMs >= (h.nextValidationMs || 0) || contactDue
          || (before !== h.phase && ['opening', 'open', 'active'].includes(h.phase))) {
        h.nextValidationMs = h.elapsedMs + CONFIG.contactMs;
        if (footprint(scene, h).every(c => c.loaded) && !eligible(scene, h, false)) {
          h.blocked = true;
          if (h.type !== 'cavein') h.phase = 'closed';
          continue;
        }
        h.blocked = false;
      }
      if (h.type === 'vent' && h.phase === 'active' && before !== 'active' && !h.blocked) erupt(scene, h);
      if (h.blocked || !touching || root.Combat.playerDowned(scene.save.energy)) continue;
      if (root.Conditions.flying(scene.save) && (h.type !== 'vent' || h.kind === 'fire')) continue;
      if (h.type === 'vent' && VENTS[h.kind].gas) continue;   // its gas does the harm
      if (h.type === 'vent' && h.phase === 'active' && h.elapsedMs >= h.nextContactMs) {
        h.nextContactMs = h.elapsedMs + CONFIG.contactMs;
        const now = Date.now();
        applyEnvironmentalDamage(scene, CONFIG.damage, { fire: h.kind === 'fire' ? 'only' : false, checkImmune: h.kind !== 'fire', now });
        const v = VENTS[h.kind];
        // Standing in the eruption is CONTACT: it lights or tops the row up
        // each contact beat and never banks (the fire vent's burning grows
        // by exposure on its ring of burning ground, like any fire).
        root.Conditions.apply(scene.save, v.condition, now, { durationMs: v.durationMs, stack: false });
      } else if (h.type !== 'vent' && h.phase === 'open' && !h.fallTriggered
          && !h.fallPending && !scene._hazardFallPending && h.elapsedMs >= (h.nextFallMs || 0)) {
        h.fallPending = true;
        h.nextFallMs = h.elapsedMs + CONFIG.contactMs;
        // Capture the opening edge now: loading the landing may outlast this
        // tick. Returning later to the same cave-in is an already-open pit.
        Promise.resolve(root.HazardFalls.fall(scene, h, { collapsing: before !== 'open' })).then(ok => { h.fallTriggered = ok === true; })
          .catch(() => {}).finally(() => { h.fallPending = false; });
        break; // A depth transition must not process the old floor again.
      }
    }
    s.vents = s.vents.filter(h => !h.blocked);
    s.sinkholes = s.sinkholes.filter(h => h.phase !== 'closed');
  }
  root.EnvironmentHazards = { CONFIG, VENTS, ventKinds, state, lists, footprint, suitable, eligible, create, update, erupt, overlaps, quarryVariant, caveInVariant, touch, exposure, observe, wildplantContact, quicksandAt, quicksandTick, tick };
})(typeof globalThis !== 'undefined' ? globalThis : this);
