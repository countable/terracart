// Visit-owned encounters are deliberately absent from ambient density pools.
(function (root) {
  'use strict';
  const rows = [];
  // Per-visit odds (owner, Nov 2026: doubled from .15/.35/.6, then doubled
  // again from .3/.7/.9). A rare encounter is never certain, so every row
  // stops at CHANCE_CAP.
  const CHANCE_CAP = .9;
  const add = (kind, owners, extra = {}) => rows.push(Object.freeze({ kind, owners, ...extra, chance: Math.min(CHANCE_CAP, extra.chance ?? .6) }));
  add('thorn_ball', ['Roads and paths:berry'], { trigger: true });
  add('dire_toad', ['Roads and paths:causeway'], { water: true });
  add('sproutling', ['Roads and paths:overgrown']);
  add('wolfling', ['Nexus:meadow']);
  add('butterfairy', ['Terrain:SCHOOL'], { chance: .9 });
  add('nighthop', ['tar'], { night: true });
  // Mapped wetland is Excluded ground, so the mushroom groves carry it.
  add('fungusaur', ['Terrain:WETLAND', 'Nexus:mushroom_grove']);
  add('corrupticore', ['Terrain:RESIDENTIAL']);
  add('tidal_force', ['Nexus:mystic_reef'], { water: true });
  add('leviathan', ['Nexus:pirate_cove'], { water: true, chance: .9 });
  add('lichling', ['stones'], { chance: .9 });
  add('velox', ['Terrain:FOREST', 'Nexus:ancient_grove']);
  add('watcher', ['Roads and paths:promenade']);
  add('gremling', ['Terrain:COMMERCIAL']);
  add('tortadon', ['Roads and paths:pottery']);
  add('swordasaurus', ['Nexus:quarry-stronghold']);
  add('spectrus', ['Terrain:RESIDENTIAL'], { rain: true, chance: .9 });
  add('roc', ['Nexus:marine_meadow']);
  add('judge', ['tar']);
  for (const [kind, floors, chance, water] of [
    ['giant_rat', [1], .9], ['locylady', [1], .9, true], ['beheld', [5]],
    ['cockathrice', [4]], ['craggan', [6]], ['shadow_scorpion', [3], .9],
    ['gargirl', [3]], ['infernal', [6]], ['stirgling', [4, 5], .9],
    ['ifrit', [6]], ['darkling', [2]], ['spook', [1], .9], ['nocturnus', [2]],
    ['grey_mage', [5]], ['portacular', [2]], ['black_dragon', [7]],
    ['blue_dragon', [7]], ['white_dragon', [7]], ['yellow_dragon', [7]],
  ]) add(kind, [], { floors, chance: chance ?? .6, water: !!water });
  const ROWS = Object.freeze(rows), BY_KIND = Object.fromEntries(rows.map(r => [r.kind, r]));
  const familyVariants = {
    tar: ['flint_field', 'broken_depot', 'seep', 'work_yard', 'black_ring'],
    stones: ['stone_garden', 'ordered_graves', 'overgrown_graves', 'broken_masonry', 'silent_circle'],
  };
  function position(scene) { return { x: (scene.startWorldM?.x || 0) + (scene.playerM?.x || 0), y: (scene.startWorldM?.y || 0) + (scene.playerM?.y || 0) }; }
  // variantOwner builds a segment index per call; the seat search asks for
  // thousands of cells, so keep one per tile entry (rebuilt entries are new).
  const sectionOwners = new WeakMap();
  function sectionOwner(entry, N) {
    let fn = sectionOwners.get(entry);
    if (!fn || fn.index !== entry.streetIndex) {
      fn = root.StreetVariants.variantOwner(entry.streetIndex, N, Infinity, true);
      fn.index = entry.streetIndex; sectionOwners.set(entry, fn);
    }
    return fn;
  }
  function locate(scene, x, y) {
    const WG = root.WorldGen, edge = scene.tileEdgeM || scene.cellsPerTile * scene.cellM;
    if (!(edge > 0)) return null;
    const tx = Math.floor(x / edge), ty = Math.floor(y / edge), depth = scene.depth || 0;
    const entry = WG.tileCacheFor(depth).get(WG.tileKey(tx, ty));
    if (!entry?.grid || !entry.cellsPerEdge) return null;
    const N = entry.cellsPerEdge, cellM = edge / N, cx = Math.floor((x - tx * edge) / cellM), cy = Math.floor((y - ty * edge) / cellM);
    const owner = depth ? null : root.SpawnPipeline.ownerAt(entry, cy * N + cx);
    let area;
    if (depth) area = root.EnemyHabitats.caveAt(entry, tx, ty, cx, cy, depth).id;
    else if (owner?.anchor) area = owner.key + ':' + (owner.anchor.key || owner.anchor.id || `${owner.anchor.x},${owner.anchor.y}`);
    else {
      let section;
      if (owner?.type === 'road' && entry.streetIndex) section = sectionOwner(entry, N)(cx, cy)?.key;
      area = `${owner?.key}:${section || `${Math.floor(x / (cellM * 16))},${Math.floor(y / (cellM * 16))}`}`;
    }
    return { key: `${depth}:${area}`, owner, entry, tx, ty, cx, cy, cellM, depth };
  }
  function matches(row, at) {
    if (!at) return false;
    if (at.depth) return !!row.floors?.includes(at.depth);
    return !row.floors && row.owners.some(key => key === at.owner?.key ||
      (familyVariants[key]?.includes(at.owner?.id) && at.owner?.type === 'zone'));
  }
  function environment(scene, row) {
    if (row.night && (!root.Lighting || root.Lighting.daylight(scene, Date.now()) >= root.EnemySpawns.SURFACE_NIGHT_DAYLIGHT)) return false;
    if (row.rain && !['rain', 'drizzle'].includes(root.Weather?.state?.()?.kind)) return false;
    return true;
  }
  function data(scene) { return scene.save.rareEncounters ||= { areas: {}, active: null, elapsedMs: 0 }; }
  const identity = (key, visit, kind, suffix = '') => `rare:${root.EnemySpawns.hash(key).toString(36)}:${visit}:${kind}${suffix}`;
  function isEncounter(c) { return !!(c && BY_KIND[c.kind] && c._rareEncounter?.key && Number.isInteger(c._rareEncounter.visit) && c.id === identity(c._rareEncounter.key, c._rareEncounter.visit, c.kind, c._rareEncounter.suffix || '')); }
  function stateFor(scene, c) { return isEncounter(c) ? scene.save?.rareEncounters?.areas?.[c._rareEncounter.key]?.seats?.[c.id] : null; }
  function retire(scene, c) { const seat = stateFor(scene, c); if (seat) seat.finished = true; c._rareInactive = true; root.EnemySpawns.surfaceActive(scene, c); flush(scene); if (typeof flushSave === 'function') flushSave(); }
  function flush(scene) { if (typeof persistSave === 'function') persistSave(scene.save); }
  function eligible(scene, c) {
    if (!isEncounter(c) || c.pet) return true;
    const state = scene.save?.rareEncounters, area = state?.areas?.[c._rareEncounter.key];
    return !!(state?.active === c._rareEncounter.key && area?.visit === c._rareEncounter.visit && !area.seats?.[c.id]?.finished && environment(scene, BY_KIND[c.kind]));
  }
  function blocksSeat(scene, creature) {
    if (creature._hp != null && creature._hp <= 0) return false;
    if (creature.pet) return true;
    if (creature._surfaceInactive || (scene.save.caught || []).includes(creature.id)) return false;
    // A visit change precedes the visibility refresh, so consult current save
    // eligibility rather than waiting for the old body's inactive stamp.
    return !isEncounter(creature) || eligible(scene, creature);
  }
  // A water rare's habitat zone (a reef, a cove, a causeway) maps the beach
  // or the road; the water beside it belongs to the plain water owner. So a
  // water row also owns water within SHORE_REACH_CELLS of its area: the
  // shoreline it swims. The spawn gate still keeps it off open water.
  const SHORE_REACH_CELLS = 3;
  const isWaterAt = target => target.entry.grid?.[target.cy * target.entry.cellsPerEdge + target.cx] === root.WorldGen.T.WATER;
  function inArea(at, row, target) { return !!target && target.key === at.key && matches(row, target); }
  function besideArea(scene, at, row, x, y) {
    for (let dy = -SHORE_REACH_CELLS; dy <= SHORE_REACH_CELLS; dy++) for (let dx = -SHORE_REACH_CELLS; dx <= SHORE_REACH_CELLS; dx++)
      if ((dx || dy) && inArea(at, row, locate(scene, x + dx * at.cellM, y + dy * at.cellM))) return true;
    return false;
  }
  // `placeable` runs the spawn gate between the cheap own-area test and the
  // shoreline scan, so open water never pays for the neighbourhood search.
  function seatTarget(scene, at, row, x, y, placeable) {
    const target = locate(scene, x, y);
    if (!target) return null;
    if (inArea(at, row, target)) return placeable(target) ? target : null;
    if (!row.water || !isWaterAt(target) || !placeable(target)) return null;
    return besideArea(scene, at, row, x, y) ? target : null;
  }
  function materialize(scene, at, area, seat) {
    if (seat.finished || (scene.save.caught || []).includes(seat.id)) return;
    const row = BY_KIND[seat.kind];
    const target = seatTarget(scene, at, row, seat.x, seat.y, () => true);
    if (!target) return;
    const creatures = target.entry.creatures ||= [];
    for (const [body, entry] of scene._rareBodies || []) if (body.id === seat.id && scene._rareLoadedEntries?.has(entry) && entry.creatures?.includes(body)) return;
    for (const entry of root.WorldGen.tileCacheFor(at.depth).values()) {
      const existing = (entry.creatures || []).find(c => c.id === seat.id);
      if (existing) { (scene._rareBodies ||= new Map()).set(existing, entry); return; }
    }
    if (!environment(scene, row)) return;
    // Restoring the same seat never finds a substitute or rolls again.
    const overrides = { waterOnly: !!row.water };
    // Passable props may share this seat; a living creature still may not.
    if (!root.CreatureSpawns.canPlaceAt(scene, target.entry, seat.x, seat.y, seat.kind,
      { id: seat.id, clearance: target.cellM, blocks: c => blocksSeat(scene, c), overrides })) return;
    const extra = { _rareEncounter: { key: at.key, visit: area.visit, suffix: seat.suffix || '' },
      _sharedId: false, depth: at.depth, homeX: seat.x, homeY: seat.y, ...(seat.extra || {}) };
    if (root.EnemyRoster.get(seat.kind)?.rareBehaviour?.hiddenUntilAdjacent) extra.hidden = true;
    if (!at.depth) extra._surfaceSpawn = { x: seat.x, y: seat.y, tx: target.tx, ty: target.ty };
    else extra._cave = true;
    // The world's elite roll, off the seat's stable id (EnemySpawns.rollsElite).
    if (extra.shiny === undefined) extra.shiny = root.EnemySpawns.rollsElite(target.entry, seat.kind, seat.id, seat.x, seat.y, at.cellM);
    const c = root.CreatureSpawns.createOwned('rare-encounters', at.key, seat.kind, seat.x, seat.y, seat.id, extra);
    if (root.CreatureSpawns.register(target.entry, c)) { root.EnemySpawns.surfaceActive(scene, c); (scene._rareBodies ||= new Map()).set(c, target.entry); }
  }
  // The near ring (3-8 cells from the entry point) is tried first, then the
  // rest of the area ring by ring across the loaded 3x3 tiles around the
  // entry, so any eligible cell of the whole area can hold the seat. Each
  // ring is ordered by a stable per-encounter hash; the first fit wins. A
  // generator, so tick() can spread a large area over frames: the outcome
  // depends only on the cells, never on how many steps a frame allowed.
  const SEAT_NEAR_CELLS = 8, SEAT_STEP_CELLS = 128, SEAT_BUDGET_MS = 4;
  function* chooseSeatSteps(scene, at, row, id, player) {
    const ox = Math.floor(player.x / at.cellM), oy = Math.floor(player.y / at.cellM);
    const N = at.entry.cellsPerEdge, lx = ox - at.tx * N, ly = oy - at.ty * N;
    const maxRing = Math.max(lx + N, 2 * N - 1 - lx, ly + N, 2 * N - 1 - ly);
    const fits = (dx, dy) => {
      const x = (ox + dx + .5) * at.cellM, y = (oy + dy + .5) * at.cellM;
      const placeable = target => root.CreatureSpawns.canPlaceAt(scene, target.entry, x, y, row.kind,
        { id, clearance: at.cellM, blocks: c => blocksSeat(scene, c), overrides: { waterOnly: !!row.water } });
      return seatTarget(scene, at, row, x, y, placeable) ? { id, kind: row.kind, x, y, behaviour: {} } : null;
    };
    // One string hash per encounter, then an integer mix per cell: a string
    // hash per cell dominated a whole-area scan.
    const seed = root.EnemySpawns.hash(id) >>> 0;
    const mix = (dx, dy) => {
      let h = (seed ^ Math.imul(dx, 0x9e3779b1) ^ Math.imul(dy, 0x85ebca77)) >>> 0;
      h = Math.imul(h ^ (h >>> 16), 0x7feb352d); h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
      return (h ^ (h >>> 16)) >>> 0;
    };
    const ranked = cells => cells.map(([dx, dy]) => ({ dx, dy, rank: mix(dx, dy) })).sort((a, b) => a.rank - b.rank);
    const near = [];
    for (let dy = -SEAT_NEAR_CELLS; dy <= SEAT_NEAR_CELLS; dy++) for (let dx = -SEAT_NEAR_CELLS; dx <= SEAT_NEAR_CELLS; dx++)
      if (Math.max(Math.abs(dx), Math.abs(dy)) >= 3) near.push([dx, dy]);
    let n = 0;
    for (const c of ranked(near)) { const seat = fits(c.dx, c.dy); if (seat) return seat; if (++n % SEAT_STEP_CELLS === 0) yield; }
    for (let r = SEAT_NEAR_CELLS + 1; r <= maxRing; r++) {
      const ring = [];
      for (let d = -r; d < r; d++) ring.push([d, -r], [r, d], [-d, r], [-r, -d]);
      for (const c of ranked(ring)) { const seat = fits(c.dx, c.dy); if (seat) return seat; if (++n % SEAT_STEP_CELLS === 0) yield; }
    }
    return { id, kind: row.kind, finished: true };
  }
  // Advance a pending seat search within this tick's budget; null while it
  // is still running. The search lives on the scene, never in the save: a
  // reload restarts it and reaches the same seat.
  function seatSearch(scene, at, area, row, id) {
    const searches = scene._rareSeatSearches ||= new Map();
    let job = searches.get(id);
    if (!job || job.visit !== area.visit) {
      job = { visit: area.visit, steps: chooseSeatSteps(scene, at, row, id, { x: area.originX, y: area.originY }) };
      searches.set(id, job);
    }
    const clock = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const until = clock() + SEAT_BUDGET_MS;
    for (;;) {
      const step = job.steps.next();
      if (step.done) { searches.delete(id); return step.value; }
      if (clock() >= until) return null;
    }
  }
  function tick(scene, now = 0, force = false) {
    if (!scene.save || !scene.playerM) return;
    const previous = scene._rareTickAt;
    if (!force && previous != null && now - previous >= 0 && now - previous < 250) return;
    scene._rareTickAt = now;
    const state = data(scene), player = position(scene), at = locate(scene, player.x, player.y);
    // Unknown cache cells cannot manufacture an exit, even across reloads.
    if (!at) return;
    state.elapsedMs += previous == null ? 0 : Math.max(0, Math.min(1000, now - previous));
    scene._rareLoadedEntries = new Set(root.WorldGen.tileCacheFor(at.depth).values());
    scene._rarePendingDepartures ||= new Set(Object.keys(state.areas).filter(key => state.areas[key].leftAt != null && !state.areas[key].farAway));
    let changed = false;
    if (state.active !== at.key) {
      const old = state.areas[state.active];
      if (old) {
        old.farAway = false; old.leftAt = state.elapsedMs; old.leftX = player.x; old.leftY = player.y; old.leftDepth = Number(state.active.split(':')[0]);
        (scene._rarePendingDepartures ||= new Set()).add(state.active);
      }
      let area = state.areas[at.key];
      const reentry = area && area.leftAt != null && state.elapsedMs - area.leftAt >= 30000 &&
        (area.leftDepth !== at.depth || Math.hypot(player.x - area.leftX, player.y - area.leftY) >= at.cellM * 8 || area.farAway);
      if ((!area || reentry) && ROWS.some(row => matches(row, at))) state.areas[at.key] = { visit: (area?.visit || 0) + 1, seats: {}, rolls: {}, originX: player.x, originY: player.y };
      state.active = at.key; changed = true;
    }
    // Only departures which have not yet crossed the distance threshold need
    // observation; the complete save history is not a per-tick work queue.
    for (const key of scene._rarePendingDepartures) {
      const departed = state.areas[key];
      if (!departed || departed.farAway) { scene._rarePendingDepartures.delete(key); continue; }
      if (key !== at.key && departed.leftAt != null && (departed.leftDepth !== at.depth || Math.hypot(player.x - departed.leftX, player.y - departed.leftY) >= at.cellM * 8)) {
        departed.farAway = true; scene._rarePendingDepartures.delete(key);
      }
    }
    const area = state.areas[at.key];
    for (const row of ROWS) {
      if (row.trigger || !matches(row, at)) continue;
      const id = identity(at.key, area.visit, row.kind);
      if (!(id in area.rolls)) { area.rolls[id] = root.SpawnPipeline.roll(id, row.chance); changed = true; }
      if (!area.rolls[id] || !environment(scene, row)) continue;
      if (!area.seats[id]) {
        const seat = seatSearch(scene, at, area, row, id);
        if (!seat) continue;
        area.seats[id] = seat; changed = true;
      }
      materialize(scene, at, area, area.seats[id]);
    }
    for (const seat of Object.values(area?.seats || {})) if (seat.kind === 'thorn_ball') materialize(scene, at, area, seat);
    const loaded = scene._rareLoadedEntries;
    for (const [c, entry] of scene._rareBodies || []) {
      if (!loaded.has(entry) || !entry.creatures?.includes(c)) { scene._rareBodies.delete(c); continue; }
      if (isEncounter(c)) { c._rareInactive = !eligible(scene, c); root.EnemySpawns.surfaceActive(scene, c); }
    }
    if (changed || !scene._rareFlushedAt || now - scene._rareFlushedAt >= 5000) { flush(scene); scene._rareFlushedAt = now; }
  }
  function berryPicked(scene, wp) {
    if (wp?.crop !== 'goldenberry') return [];
    tick(scene, typeof performance !== 'undefined' ? performance.now() : 0, true);
    const player = position(scene), at = locate(scene, player.x, player.y), source = locate(scene, wp.x, wp.y), row = BY_KIND.thorn_ball;
    if (!matches(row, at) || source?.key !== at.key) return [];
    const area = data(scene).areas[at.key], event = identity(at.key, area.visit, 'thorn_ball', ':' + root.EnemySpawns.hash(wp.id).toString(36));
    if (event in area.rolls) return [];
    area.rolls[event] = root.SpawnPipeline.roll(event, row.chance);
    if (!area.rolls[event]) { flush(scene); return []; }
    const used = new Set(), result = [], chopped = new Set(scene.save.chopped || []), picked = new Set(scene.save.picked || []);
    const bushes = [];
    for (const entry of root.WorldGen.tileCacheFor(0).values()) for (const bush of entry.wildplants || []) {
      if (chopped.has(bush.id) || !(bush.crop === 'shrub' || (['berry', 'poisonberry', 'goldenberry'].includes(bush.crop) && picked.has(bush.id)))) continue;
      if (Math.hypot(bush.x - player.x, bush.y - player.y) > at.cellM * 6) continue;
      bushes.push(bush);
    }
    bushes.sort((a, b) => String(a.id).localeCompare(String(b.id)));
    for (const bush of bushes) {
      const target = locate(scene, bush.x, bush.y), sector = Math.floor((Math.atan2(bush.y - player.y, bush.x - player.x) + Math.PI) / (Math.PI / 2)) % 4;
      if (target?.key !== at.key || used.has(sector)) continue;
      const sharesSeat = item => item.id !== bush.id && Math.floor(item.x / at.cellM) === Math.floor(bush.x / at.cellM) && Math.floor(item.y / at.cellM) === Math.floor(bush.y / at.cellM);
      if ((target.entry.creatures || []).some(c => blocksSeat(scene, c) && sharesSeat(c))) continue;
      if (!root.CreatureSpawns.gateAtEntry(scene, target.entry, bush.x, bush.y, row.kind)) continue;
      const suffix = ':' + root.EnemySpawns.hash(`${wp.id}:${bush.id}`).toString(36), id = identity(at.key, area.visit, row.kind, suffix);
      const seat = { id, kind: row.kind, suffix, bushId: bush.id, x: bush.x, y: bush.y, behaviour: {}, extra: { _rareSurround: { group: event, x: player.x, y: player.y, cells: 2, ordinal: sector, count: 4 } } };
      area.seats[id] = seat; materialize(scene, at, area, seat);
      if ((target.entry.creatures || []).some(c => c.id === id)) { chopped.add(bush.id); used.add(sector); result.push(id); }
      else seat.finished = true;
    }
    scene.save.chopped = [...chopped]; flush(scene); return result;
  }
  root.RareEncounters = Object.freeze({ ROWS, matches, locate, environment, tick, berryPicked, isEncounter, eligible, stateFor, retire });
})(typeof window !== 'undefined' ? window : globalThis);
