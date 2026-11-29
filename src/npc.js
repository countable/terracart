// Seeded neighbours. Identity is world data; conversation rotates by UTC day.
// Keep this stream separate from fauna so adding people never moves animals.
const NPC = (() => {
  // Residents an inhabited tile draws (bounded attempts below keep a sparse
  // tile cheap). Far residents cost the sim loop one distance check a frame
  // (scene_creatures.js wanderCreatures) and the draw a viewport cull, so a
  // tile of fifty is a few hundred multiply-adds — the NPC count is not a
  // frame budget.
  const COUNT = 50;
  // ROLES are what a neighbour has to say when tapped (dialogue below): the
  // scout points at things, the scholar reads the Book, merchant and trader
  // sell, the MASON talks wrecks off the restoration ledger, the LAMPLIGHTER
  // reads the street-lamp ledger, the KEEPER tells the story of the zone it
  // stands in (Zones.ZONE_KINDS[kind].keeper — the zone row owns its copy).
  // The story neighbours in the starting area (STORY_ROLES) are placed,
  // not drawn, and speak through MemoryStory.npcDialogue.
  // CULTURES: the resident profile (names, colours, roles, shop theme) a
  // neighbour is drawn from, picked by cultureFor() off the ground and any
  // influence zone. A culture is not a zone: the influence zone a resident
  // stands in is its separate zoneKind.
  const CULTURES = {
    village: { prefixes: ['Al', 'Bel', 'Mar', 'Ros'], roots: ['an', 'ell', 'in', 'or'], suffixes: ['a', 'en', 'ie', 'wyn'], menSuffixes: ['ard', 'ric', 'on', 'wick'], colors: [0xe8bb91, 0xbfc8ee, 0xeeb3cb], roles: ['scout', 'scout', 'scout', 'scout', 'merchant', 'merchant', 'trader', 'trader', 'trader', 'scholar', 'mason', 'lamplighter'], theme: 'supply' },
    farm: { prefixes: ['Br', 'Fen', 'Haz', 'Row'], roots: ['am', 'ell', 'in', 'or'], suffixes: ['a', 'en', 'ie', 'wyn'], menSuffixes: ['ard', 'ock', 'on', 'wick'], colors: [0xdec58d, 0xe9ba96, 0xc6ce9c], roles: ['scout', 'scout', 'merchant', 'trader', 'mason'], theme: 'seed' },
    market: { prefixes: ['Cal', 'Dar', 'Mer', 'Val'], roots: ['an', 'ell', 'in', 'or'], suffixes: ['a', 'en', 'ie', 'is'], menSuffixes: ['ar', 'ic', 'on', 'us'], colors: [0xe7b1d8, 0xaacde9, 0xe5d593], roles: ['merchant', 'trader', 'merchant', 'scout', 'mason', 'lamplighter'], theme: 'supply' },
    woodland: { prefixes: ['Syl', 'Lin', 'Fa', 'El'], roots: ['ar', 'eth', 'ir', 'ow'], suffixes: ['a', 'iel', 'en', 'yn'], menSuffixes: ['an', 'orn', 'ric', 'on'], colors: [0xacc79a, 0xc3bf8c, 0xa4c8bd], roles: ['scout', 'scout', 'scout', 'scout', 'scout', 'trader', 'trader', 'trader', 'trader', 'scholar'], theme: 'seed' },
    shrine: { prefixes: ['Ae', 'Eli', 'Gala', 'Syl'], roots: ['lan', 'riel', 'thar', 'wen'], suffixes: ['iel', 'ia', 'eth', 'wyn'], menSuffixes: ['ion', 'or', 'os', 'dor'], colors: [0x70cf86, 0x87db96, 0x59bc78, 0x9bdd7f], roles: ['scout', 'scout', 'scholar', 'trader', 'keeper', 'keeper'], theme: 'potion' },
    // The fox people of the groves (Oct 2026, owner's call): their own culture
    // and role names, so they never read as the shrine's neighbours.
    grove: { prefixes: ['Ru', 'Vix', 'Tod', 'Sor'], roots: ['an', 'el', 'in', 'ow'], suffixes: ['a', 'en', 'ie', 'y'], menSuffixes: ['ick', 'o', 'on', 'us'], colors: [0xe0b48a, 0xd9a77c, 0xe8c49b], roles: ['scout', 'scout', 'scholar', 'trader', 'keeper', 'keeper'], theme: 'potion' },
  };
  // LABELS, keyed by culture: every culture labels every role. A keeper
  // reseated by the zone guarantee in spawn(), or a role added to one culture
  // later, must never title as
  // "undefined".
  const LABELS = {
    village: { scout: 'Wayfinder', scholar: 'Storykeeper', merchant: 'Peddler', trader: 'Barterer', mason: 'Mason', lamplighter: 'Lamplighter', keeper: 'Keeper' },
    farm: { scout: 'Fieldwalker', scholar: 'Almanac Keeper', merchant: 'Seed Seller', trader: 'Harvest Trader', mason: 'Barn Raiser', lamplighter: 'Lamplighter', keeper: 'Keeper' },
    market: { scout: 'Town Guide', scholar: 'Scribe', merchant: 'Peddler', trader: 'Market Trader', mason: 'Stonemason', lamplighter: 'Lamplighter', keeper: 'Keeper' },
    woodland: { scout: 'Ranger', scholar: 'Lorekeeper', merchant: 'Herbalist', trader: 'Forager', mason: 'Woodwright', lamplighter: 'Lamplighter', keeper: 'Grove Keeper' },
    shrine: { scout: 'Shrine Warden', scholar: 'Shrine Lorekeeper', merchant: 'Herbalist', trader: 'Shrine Trader', mason: 'Shrine Mason', lamplighter: 'Lantern Keeper', keeper: 'Shrine Keeper' },
    grove: { scout: 'Fox Tracker', scholar: 'Fox Storyteller', merchant: 'Fox Herbalist', trader: 'Fox Trader', mason: 'Den Builder', lamplighter: 'Fox Lantern Bearer', keeper: 'Den Keeper' },
  };
  // The name agrees with the art the resident wears (SpriteLayout.NPC_SHEETS
  // `presents`): suffixes for women, menSuffixes for men. `role` overrides the
  // drawn one for a caller that reseats a saved role, so the name follows it;
  // the draw order is unchanged, so women keep the names they always had.
  function identity(id, culture = 'village', role = null) {
    if (!CULTURES[culture]) culture = 'village';
    const p = CULTURES[culture], rng = WorldGen.makeRng(fnv1a(`${id}:identity:${culture}`));
    const pick = a => a[Math.floor(rng() * a.length)];
    const stem = pick(p.prefixes) + pick(p.roots), suffixRoll = rng();
    const drawn = pick(p.roles);
    role = role || drawn;
    const npcVariant = Math.floor(rng() * 3);
    const man = SpriteLayout.npcSheet({ role, culture, npcVariant }).presents === 'man';
    const suffixes = man ? p.menSuffixes : p.suffixes;
    const name = stem + suffixes[Math.floor(suffixRoll * suffixes.length)];
    return { name, role, culture, roleLabel: LABELS[culture][role], npcVariant, tint: pick(p.colors), shopTheme: p.theme };
  }
  function cultureFor(type, nearShrine = false, influence = null) {
    const T = WorldGen.T;
    // Zone influence also covers ground that the halo cannot repaint.
    // Hostile yards stay empty even when a shrine stands nearby.
    if (type === T.TAR_YARD || influence?.kind === 'tar') return null;
    if (type === T.GROVE || influence?.kind === 'grove') return 'grove';
    if (nearShrine || type === T.CHURCHYARD || influence?.kind === 'stones') return 'shrine';
    if (type === T.RESIDENTIAL || type === T.SCHOOL) return 'village';
    if (type === T.FARMLAND || type === T.ORCHARD) return 'farm';
    if (type === T.COMMERCIAL) return 'market';
    if (type === T.PARK) return 'woodland';
    return null;
  }
  function isShrine(o) {
    return o.kind === 'grove_shrine' || o.poiClass === 'place_of_worship' || o.role === 'wizard';
  }
  function spawn(scene, entry, tx, ty, opts) {
    const N = entry.cellsPerEdge, cellM = scene.tileEdgeM / N;
    const grid = entry.baseGrid || entry.grid;
    const objects = entry.genObjects || entry.objects || [];
    const shrines = objects.filter(isShrine);
    const rng = WorldGen.makeRng(fnv1a(`npc:${tx}:${ty}`));
    const result = [], used = new Set();
    // Bounded attempts keep sparse/water tiles cheap. Uninhabited terrain
    // stays empty; shrine surroundings are the exception, within six cells.
    for (let attempt = 0; attempt < COUNT * 30 && result.length < COUNT; attempt++) {
      let cx = Math.floor(rng() * N), cy = Math.floor(rng() * N);
      // Sample around landmarks too: a small shrine grove should not need
      // to win a lottery against an entire kilometre-wide tile.
      if (shrines.length && attempt % 5 === 0) {
        const anchor = shrines[Math.floor(rng() * shrines.length)];
        cx = Math.floor((anchor.x / scene.tileEdgeM - tx) * N) + Math.floor(rng() * 11) - 5;
        cy = Math.floor((anchor.y / scene.tileEdgeM - ty) * N) + Math.floor(rng() * 11) - 5;
      }
      if (cx < 0 || cy < 0 || cx >= N || cy >= N) continue;
      const idx = cy * N + cx;
      if (used.has(idx)) continue;
      const x = (tx + (cx + 0.5) / N) * scene.tileEdgeM;
      const y = (ty + (cy + 0.5) / N) * scene.tileEdgeM;
      const shrine = shrines.some(o => Math.hypot(o.x - x, o.y - y) <= cellM * 6);
      const influence = typeof Zones !== 'undefined' ? Zones.at(entry, cx, cy) : null;
      const culture = cultureFor(grid[idx], shrine, influence);
      // A villager is someone a player walks up to (a shop, the day's talk):
      // an 'npc' spawn (the spawn gate) — by the houses is fine but never
      // against a wall (the gate's BUILDING_MOAT), not on school or
      // sensitive ground, not in a field.
      if (!culture || !WorldGen.isSpawnCell(grid, N, N, cx, cy, opts, 'npc')) continue;
      used.add(idx);
      const id = `npc_${tx}_${ty}_${cx}_${cy}`;
      // zoneKind: the named zone (Zones.ZONE_KINDS) the resident stands in,
      // if any — what a keeper tells the story of.
      result.push(CreatureSpawns.createOwned('npcs', id, 'npc', x, y, id, { ...identity(id, culture), zoneKind: influence?.kind || null, homeX: x, homeY: y }));
    }
    seatKeepers(result);
    return result;
  }
  // EVERY NAMED ZONE WITH RESIDENTS HAS A KEEPER: the zone's story should not
  // depend on the role lottery. The first shrine- or grove-culture resident drawn on
  // each zone kind (the draw order above is seeded, so the same one every
  // build, for every player) becomes its keeper when the roll seated none.
  function seatKeepers(people) {
    const kept = new Set(people.filter(c => c.role === 'keeper' && c.zoneKind).map(c => c.zoneKind));
    for (const c of people) {
      if (!c.zoneKind || kept.has(c.zoneKind) || (c.culture !== 'shrine' && c.culture !== 'grove')) continue;
      Object.assign(c, identity(c.id, c.culture, 'keeper'));
      kept.add(c.zoneKind);
    }
  }
  // Restoration is a per-save overlay, like the shrine itself. Give it a
  // separate per-house stream: restoring a shrine cannot reroll neighbours.
  function shrineResidents(scene, entry, tx, ty) {
    const N = entry.cellsPerEdge, cellM = scene.tileEdgeM / N;
    const grid = entry.baseGrid || entry.grid;
    const people = entry.creatures || (entry.creatures = []);
    const ids = new Set(people.map(c => c.id));
    for (const house of entry.objects || []) {
      if (house.kind !== 'house' || scene.houseShopRole?.(house) !== 'wizard') continue;
      const rng = WorldGen.makeRng(fnv1a(`npc:shrine:${house.id}`));
      const used = new Set();
      for (let attempt = 0; attempt < 120 && used.size < 4; attempt++) {
        const cx = Math.floor((house.x / scene.tileEdgeM - tx) * N) + Math.floor(rng() * 11) - 5;
        const cy = Math.floor((house.y / scene.tileEdgeM - ty) * N) + Math.floor(rng() * 11) - 5;
        if (cx < 0 || cy < 0 || cx >= N || cy >= N || used.has(cy * N + cx)) continue;
        const influence = typeof Zones !== 'undefined' ? Zones.at(entry, cx, cy) : null;
        if (!cultureFor(grid[cy * N + cx], true, influence)) continue;
        if (!WorldGen.isSpawnCell(grid, N, N, cx, cy, entry._spawnOpts, 'npc')) continue;
        used.add(cy * N + cx);
        const id = `npc_shrine_${house.id}_${cx}_${cy}`;
        if (ids.has(id)) continue;
        const x = (tx + (cx + 0.5) / N) * scene.tileEdgeM;
        const y = (ty + (cy + 0.5) / N) * scene.tileEdgeM;
        people.push(CreatureSpawns.createOwned('npcs', id, 'npc', x, y, id, { ...identity(id, 'shrine'), homeX: x, homeY: y }));
        ids.add(id);
      }
    }
  }
  function restoreShrine(scene, house) {
    const cell = scene.cellAt(house.x, house.y);
    const entry = WorldGen.tileCache.get(WorldGen.tileKey(cell.tx, cell.ty));
    if (entry?._spawned && entry._spawnOpts) shrineResidents(scene, entry, cell.tx, cell.ty);
  }
  // A neighbour's stroll: a slow walking pace (m/s, well under the brisk-walk
  // fast-mover line) in short legs, a few seconds' rest between, never more
  // than WANDER_CELLS from where it was seated.
  const WALK_MPS = 0.8;
  const WANDER_CELLS = 4;
  const REST_MS = [2500, 6000];     // [base, spread]
  const REST_MS_AFTER_HIT = 60000;
  const RESTING_LINE = '<em>One hand pressed to the wound, waving you off.</em>\n“I’m all right. Just resting my wounds.”';
  function restore(scene, c) {
    const until = scene.save.npcRestUntil?.[c.id] || 0;
    if (until > (c._npcRestUntilEpoch || 0)) c._npcRestUntilEpoch = until;
    return c;
  }
  function isDormant(c, now = Date.now()) {
    return c?.kind === 'npc' && (c._npcRestUntilEpoch || 0) > now;
  }
  // A neighbour back on their feet (their rest over) stands at full health.
  function standUp(c) { if (c._hp <= 0) c._hp = Combat.maxHp(c); }
  function hit(scene, c, now = Date.now(), damage = Combat.creatureMaxHp('npc')) {
    if (c?.kind !== 'npc') return false;
    restore(scene, c);
    if (isDormant(c, now)) return false;
    standUp(c);
    const lost = Combat.damageDealt(c, damage);
    if (!(lost > 0)) return false;
    if (Combat.hp(c) > 0) return true;
    c._npcRestUntilEpoch = now + REST_MS_AFTER_HIT;
    c._moving = false;
    c._npcSteps = 0;
    Ledger.stamp(scene.save, 'npcRestUntil', c.id, c._npcRestUntilEpoch, now);
    Save.persist(scene.save);
    return true;
  }
  function canTarget(scene, c) {
    if (isDormant(c)) return false;
    const wards = scene._npcWardContext;
    if (wards && wardTrip(c, wards.home, wards.castles, wards.radius2)) return false;
    if (typeof inKerbAt === 'function' && inKerbAt(scene, c.x, c.y)) return false;
    return !scene._nearAny?.('fires', c.x, c.y, FIRE_REST_R);
  }
  // Refresh membership four times a second, not once per enemy per frame.
  // Objects remain live: a moving or newly wounded neighbour is checked at use.
  function prepareTargets(scene, pc, px, py, radius, now) {
    if (scene._npcTargetDepth === scene.depth && now < (scene._npcTargetsNext || 0)) return;
    scene._npcTargetDepth = scene.depth;
    scene._npcTargetsNext = now + 250;
    const targets = scene._npcCombatTargets = [];
    WorldGen.forEachItemNear('creatures', pc.tx, pc.ty, c => {
      if (c.kind === 'npc' && Math.hypot(c.x - px, c.y - py) <= radius + scene.cellM) {
        restore(scene, c); targets.push(c);
      }
    });
  }
  // The neighbour a foe goes for: the nearest it can target (canTarget) within
  // its vision less the neighbour's own visionReduction, with a line of fire
  // — and nearer than the player unless the player is hidden. The one
  // nearest scan (creature_ai.js nearestCreature) over the prepared list.
  function enemyTarget(scene, enemy, row, px, py, playerHidden) {
    playerHidden ||= !Combat.seesTarget(scene, enemy, px, py);
    const limit = Math.min(row.visionCells * scene.cellM,
      playerHidden ? Infinity : Math.hypot(enemy.x - px, enemy.y - py));
    return nearestCreature(scene, enemy, limit, (c, d) => {
      if (typeof PotionEffects !== 'undefined'
          && d > Math.max(0, row.visionCells - PotionEffects.visionReduction(c)) * scene.cellM) return false;
      return canTarget(scene, c) && Combat.seesTarget(scene, enemy, c.x, c.y,
        row.visionCells - PotionEffects.visionReduction(c)) && !enemySightBlocked(scene, enemy, c.x, c.y);
    }, { los: true, pool: scene._npcCombatTargets || [] });
  }
  // WALKING OUT OF A BUILDING. Nobody is seated on a footprint or in the
  // BUILDING MOAT (creature_ai.js inBuildingMoatAt — the cells touching one,
  // Home's stamped house and restored houses included), and the step test
  // never lets a neighbour in from outside. A neighbour who is there all the
  // same (a footprint stamped under them, a save from before the moat) cannot
  // stroll: every footprint and moat cell refuses the ordinary step. So they
  // walk out: one bounded breadth-first search, in whole-cell offsets from
  // where they stand, through footprint and moat cells to the nearest cell
  // the NPC spawn gate would seat them on; they follow it at their walking
  // pace and take it as their wander centre when the old one is unreachable.
  const EXIT_SEARCH_CELLS = 12;
  const EXIT_RETRY_MS = 2000;
  const DIRS_4 = [[1, 0], [0, 1], [-1, 0], [0, -1]];
  const DIRS_8 = [...DIRS_4, [1, 1], [1, -1], [-1, 1], [-1, -1]];
  function cellOpen(entry, ix, iy, opts = WorldGen.spawnOptsOf(entry)) {
    const N = entry.cellsPerEdge;
    return ix >= 0 && iy >= 0 && ix < N && iy < N
      && !Combat.faunaBlocksCell(entry.grid[iy * N + ix])
      && WorldGen.isSpawnCell(entry.grid, N, N, ix, iy, opts, 'npc');
  }
  function canStandAt(scene, c, x, y, { anchor, maxDistM = Infinity, checkMoat, checkStep, requireEntry, depth = scene.depth || 0, spawnOpts } = {}) {
    const cell = scene.cellAt(x, y);
    if (!cell?.loaded || cell.underRoad || Combat.faunaBlocksCell(cell.type) || WorldGen.isRoadTerrain(cell.type)) return false;
    if (anchor && Math.hypot(x - anchor.x, y - anchor.y) > maxDistM) return false;
    if ((checkMoat && inBuildingMoatAt(scene, x, y)) || (checkStep && creatureStepRefused(scene, c, x, y))) return false;
    const entry = cell.tx != null && WorldGen.tileCacheFor(depth).get(WorldGen.tileKey(cell.tx, cell.ty));
    if (!entry?.grid) return !requireEntry;
    return WorldGen.isSpawnCell(entry.grid, entry.cellsPerEdge, entry.cellsPerEdge, cell.ix, cell.iy, spawnOpts || WorldGen.spawnOptsOf(entry), 'npc');
  }
  function findGridRoute(scene, start, isGoal, allow, { radius = Infinity, maxNodes = 1600, diagonal = false, absCell = false, includeStart = false } = {}) {
    const dirs = diagonal ? DIRS_8 : DIRS_4, cellM = scene.cellM;
    const startNode = absCell ? worldMetersToAbsCell(scene, start.x, start.y) : { dx: 0, dy: 0 };
    const keyOf = absCell ? n => cellKeyFromAbsCell(n.cellIX, n.cellIY) : n => `${n.dx},${n.dy}`;
    const ptOf = absCell ? n => absCellCenterMeters(scene, n.cellIX, n.cellIY) : n => ({ x: start.x + n.dx * cellM, y: start.y + n.dy * cellM });
    const stepOf = absCell ? (n, dx, dy) => absCellOffset(scene, n.cellIX, n.cellIY, dx, dy) : (n, dx, dy) => ({ dx: n.dx + dx, dy: n.dy + dy });
    const openCache = diagonal ? new Map() : null;
    const isOpen = (n, pt) => {
      if (!openCache) return allow(pt.x, pt.y, n);
      const k = keyOf(n);
      if (!openCache.has(k)) openCache.set(k, !!allow(pt.x, pt.y, n));
      return openCache.get(k);
    };
    const queue = [{ node: startNode, pt: ptOf(startNode), parent: -1 }], seen = new Set([keyOf(startNode)]);
    const hitAt = idx => {
      const hit = isGoal(queue[idx].pt, queue[idx].node);
      if (hit === false || hit === undefined) return null;
      const path = [];
      for (let j = idx; j >= 0 && (includeStart || queue[j].parent >= 0); j = queue[j].parent) path.push(queue[j].pt);
      return { path: path.reverse(), goal: hit };
    };
    if (includeStart) { const r = hitAt(0); if (r) return r; }
    for (let head = 0; head < queue.length && head < maxNodes; head++) {
      const cur = queue[head];
      for (const [dx, dy] of dirs) {
        const next = stepOf(cur.node, dx, dy);
        if (!absCell && (Math.abs(next.dx) > radius || Math.abs(next.dy) > radius)) continue;
        const nk = keyOf(next);
        if (seen.has(nk)) continue;
        const pt = ptOf(next);
        if (!isOpen(next, pt)) { seen.add(nk); continue; }
        if (diagonal && dx && dy) {
          const a = stepOf(cur.node, dx, 0), b = stepOf(cur.node, 0, dy);
          if (!(isOpen(a, ptOf(a)) && isOpen(b, ptOf(b)))) continue;
        }
        seen.add(nk);
        const r = hitAt(queue.push({ node: next, pt, parent: head }) - 1);
        if (r) return r;
      }
    }
    return null;
  }
  function stepRoute(c, route, speed, dt, { scene = null, now = 0, allow = null } = {}) {
    let budget = speed * Math.min(0.1, Math.max(0, dt || 0)) * Combat.paceMul(c);
    if (scene && allow) {
      while (route.length && Math.hypot(c.x - route[0].x, c.y - route[0].y) < 0.08) route.shift();
      return (c._moving = route.length ? characterMove(scene, c, route[0].x, route[0].y, now, { pace: budget, allow }) : false);
    }
    const sx = c.x, sy = c.y;
    while (budget > 0 && route.length) {
      const goal = route[0], d = Math.hypot(goal.x - c.x, goal.y - c.y);
      if (d <= budget) { c.x = goal.x; c.y = goal.y; budget -= d; route.shift(); }
      else { c.x += (goal.x - c.x) / d * budget; c.y += (goal.y - c.y) / d * budget; budget = 0; }
    }
    c._moving = c.x !== sx || c.y !== sy;
    if (c._moving) SpriteLayout.updateCreatureFacing(c, c.x - sx, c.y - sy, now);
    return c._moving;
  }
  function exitRoute(scene, c) {
    return findGridRoute(scene, c,
      pt => canStandAt(scene, c, pt.x, pt.y, { checkMoat: true, checkStep: true }),
      (x, y) => {
        const cell = scene.cellAt(x, y);
        return cell.loaded && !cell.underRoad && !WorldGen.isRoadTerrain(cell.type)
          && (WorldGen.isBuildingTerrain(cell.type) || !Combat.faunaBlocksCell(cell.type));
      },
      { radius: EXIT_SEARCH_CELLS, maxNodes: (2 * EXIT_SEARCH_CELLS + 1) ** 2, diagonal: true })?.path || null;
  }
  // True while this tick was spent leaving (or waiting to retry the search).
  // Out: an unreachable wander centre (inside, or past the leash) moves here.
  function settleOutside(scene, c) {
    c._npcExit = null;
    c._npcSteps = 0;
    const hx = c.homeX ?? c.x, hy = c.homeY ?? c.y;
    if (inBuildingMoatAt(scene, hx, hy) || Math.hypot(c.x - hx, c.y - hy) > scene.cellM * WANDER_CELLS) {
      c.homeX = c.x; c.homeY = c.y;
    }
  }
  function walkOut(scene, c, now, dt) {
    if (!inBuildingMoatAt(scene, c.x, c.y)) {
      if (c._npcExit) settleOutside(scene, c);
      return false;
    }
    if (!c._npcExit?.length) {
      if (now < (c._npcExitRetry || 0)) { c._moving = false; return true; }
      c._npcExit = exitRoute(scene, c);
      if (!c._npcExit) { c._npcExitRetry = now + EXIT_RETRY_MS; c._moving = false; return true; }
    }
    stepRoute(c, c._npcExit, WALK_MPS, dt, { now });
    if (!c._npcExit.length || !inBuildingMoatAt(scene, c.x, c.y)) settleOutside(scene, c);
    return true;
  }
  function tick(scene, c, now, dt) {
    restore(scene, c);
    if (Combat.isParalyzed(c)) { Combat.cancelCreatureAction(c); return; }
    if (isDormant(c)) { c._moving = false; return; }
    standUp(c);
    if (walkOut(scene, c, now, dt)) return;
    if (typeof NPCBenefits !== 'undefined' && NPCBenefits.tick(scene, c, now, dt)) return;
    // Integrate only active time: returning to a neighbour never jumps them
    // across their old path. Small steps cannot skip a road cell or building.
    dt = Math.min(0.1, Math.max(0, dt));
    c._moving = false;
    // The home leash and the road band are this closure's; terrain, the
    // building moat and every other refusal are THE ONE STEP TEST's
    // (creature_ai.js creatureStepRefused), asked on every swept sample.
    const anchor = { x: c.homeX ?? c.x, y: c.homeY ?? c.y };
    const allow = (x, y) => canStandAt(scene, c, x, y, { anchor, maxDistM: scene.cellM * WANDER_CELLS });
    if (now < (c._npcRestUntil || 0)) {
      c._moving = characterMove(scene, c, c.x, c.y, now, { pace: WALK_MPS * dt * Combat.paceMul(c), allow });
      return;
    }
    if (!c._npcRng) c._npcRng = WorldGen.makeRng(fnv1a(`${c.id}:walk`));
    if (!c._npcSteps || c._npcSteps <= 0) {
      const angle = c._npcRng() * Math.PI * 2;
      c._npcDX = Math.cos(angle); c._npcDY = Math.sin(angle);
      c._npcSteps = 2 + c._npcRng() * 5;
      c._startX = c.x; c._startY = c.y;
      c._targetX = c.x + c._npcDX * scene.cellM;
      c._targetY = c.y + c._npcDY * scene.cellM;
    }
    const step = WALK_MPS * dt * Combat.paceMul(c);
    const x = c.x + c._npcDX * step, y = c.y + c._npcDY * step;
    const moved = characterMove(scene, c, x, y, now, { pace: step, allow });
    const blocked = dt > 0 && !moved;
    c._moving = moved;
    c._npcSteps -= dt;
    if (blocked || c._npcSteps <= 0) {
      c._npcSteps = 0;
      c._npcRestUntil = now + REST_MS[0] + c._npcRng() * REST_MS[1];
      c._moving = false;
    }
  }
  // THE SAFE AREA'S WARDEN — the one placed neighbour (Starter
  // placeSafeAreaWarden), standing in the starting area on every save. Its
  // one line is the explanation for EnemySpawns.homeAllows: near Home only
  // weak monsters are ever met, and nobody knows why (the bible: memory 30
  // answers it). The one owner of that sentence; MemoryStory.npcDialogue
  // closes the warden's first talk with it.
  const WARDEN_LINE = '“It’s less dangerous around here. Almost as if danger is afraid to come near.”';
  // THE STORY NEIGHBOURS — placed in the starting area (Starter
  // placeSafeAreaWarden seats them in this order, the warden first so its
  // seat never moves). What each says is MemoryStory.npcDialogue's, by act:
  // the WITNESS tells of the night the Warmonger took the roofs, the
  // WANDERER may move into a delivered house once you meet them,
  // the BELIEVER lauds the wise wizard and the tower that might bring him back.
  // `minMemories` is WHEN each one is here (storyNeighbourDue): on a new save
  // the wanderer, Tilly, is the one neighbour on screen; the others come in
  // as the past does, at that many recovered memories (MemoryStory.total) —
  // the warden at three, the survivor at six, the believer at nine (Oct 2026,
  // owner's call). `arrives: 'rescue'` keeps a row out of the starting area: the
  // survivor arrives through StoryEncounters, hunted by a goblin archer, and
  // stays where she was saved. `name` is the character's own; each named
  // neighbour wears its own untinted sheet (SpriteLayout.NPC_SHEETS `role`
  // rows). `artScale` is the row's INSTANCE size
  // (SpriteLayout.creatureInstScale — the sprite, its shadow, the tap box and
  // the bar seats all read it): the wanderer is a child, drawn at
  // CHILD_SCALE of a grown neighbour.
  //   THE STRANGER is Ayo in human form (story bible §2): white hair, no
  // name given — the lane calls her the white-haired woman — in town from
  // eleven memories. She is `transient`: passing through, so no talk ever
  // assigns her a restored house.
  //   THE MINER, Cobb, `arrives: 'underground'`: lost in the shafts under
  // the lane since before the Breaking (LostMiner seats him on the first
  // level down), due in the lane only once the player has found him
  // there (storyNeighbourDue reads LostMiner.found), never by memory count.
  const CHILD_SCALE = 0.77;
  const STORY_ROLES = {
    warden: { label: 'Warden', name: 'Bryn', art: 'npc_bryn', minMemories: 3 },
    witness: { label: 'Survivor', name: 'Maud', art: 'npc_maud', minMemories: 6,
      gift: Object.freeze({ kind: 'item', id: 'starfruit_seed', qty: 1 }),
      giftBody: 'You made the lane safe again. Thank you! Take this starfruit seed.',
      giftFullBody: 'Thank you for helping clear the lane. Make room in your bag; I have a starfruit seed for you.' },
    wanderer: { label: 'Wanderer', name: 'Tilly', art: 'npc_tilly', housedArt: 'npc_tilly_happy', artScale: CHILD_SCALE, minMemories: 0 },
    believer: { label: 'Believer', name: 'Edda', art: 'npc_edda', minMemories: 9 },
    archaeologist: { label: 'Dragon Archaeologist', name: 'Orrin', art: 'npc_orrin', minMemories: 0, radiusM: 250 },
    stranger: { label: 'Newcomer', name: 'White-haired woman', minMemories: 11, transient: true },
    miner: { label: 'Miner', name: 'Cobb', minMemories: 5,
      introPages: Object.freeze([
        '<em>Shields his eyes from your light.</em>\n“A face! Fifty years, give or take, and all I have met down below is rock and worse. Cobb. I came down for ore before the roofs fell, and the way up… went.”',
        '“I followed the noise of the mended street back to the sky. Find me a roof on the lane and I will keep you in torches. A man learns to make them, down there.”',
      ]),
      waitingLines: Object.freeze([
        '<em>Squints at the sky.</em>\n“Daylight. I had stopped believing in it. Find me a roof on the lane and I will keep you in torches.”',
        '“Fifty years of rock, and now a street. I would take any roof that stands.”',
      ]),
      housedLines: Object.freeze([
        '“A roof, and the sky where it belongs. I still make torches; old habits keep a man alive.”',
        '<em>Turns a torch in his hands.</em>\n“Down there a light is the difference between a man and a ghost. Take mine.”',
      ]) },
  };
  const STORY_NEIGHBOURS = Object.keys(STORY_ROLES);
  function storyNeighbour(id, role) {
    const row = STORY_ROLES[role];
    return { ...identity(id, 'village'), ...(row?.name ? { name: row.name } : {}), role, roleLabel: row?.label || 'Neighbour', ...(row?.artScale ? { artScale: row.artScale } : {}) };
  }
  function warden(id) { return storyNeighbour(id, 'warden'); }
  function memoriesOf(save) { return MemoryStory.total(save); }
  // "One roof stands" / "3 roofs stand": a counted noun and its verb, the
  // roof/lamp nouns in the local dialogue.
  function countOf(n, noun, verb) {
    return `${n === 1 ? 'One' : n} ${n === 1 ? noun : noun + 's'} ${n === 1 ? verb + 's' : verb}`;
  }
  function storyNeighbourDue(save, role) {
    const row = STORY_ROLES[role];
    if (role === 'miner' && save?.lostMiner?.status === 'found') return true;
    return memoriesOf(save) >= (row?.minMemories ?? 0);
  }

  // Memories bring two ordinary neighbours back per tile. Waiting people
  // have fixed, evenly spread wander centres around the first GPS fix.
  // Away from the starting area they wait near restoration;
  // that waiting anchor never owns a house. Keepers stay in their named zones.
  // A successful delivery opens one restored plain house after a short delay;
  // only a live, unhoused neighbour may move in. Assigned identities and safe
  // entrance-side wander centres survive unloaded origins and tile rebuilds.
  const RETURN_PER_MEMORY = 2;
  const LINGER_CELLS = WANDER_CELLS;
  const ARRIVALS_MS = 2000;
  function returnedCount(save) { return memoriesOf(save) * RETURN_PER_MEMORY; }
  function stayers(residents) {
    const kept = new Set(), ids = new Set();
    for (const c of residents) {
      if (c.role !== 'keeper' || !c.zoneKind || kept.has(c.zoneKind)) continue;
      kept.add(c.zoneKind); ids.add(c.id);
    }
    return ids;
  }
  // Returning neighbours prefer the starting area, then restored buildings.
  function anchorsIn(scene, entry, tx, ty) {
    const tx0 = tx * scene.tileEdgeM, ty0 = ty * scene.tileEdgeM;
    const inside = (x, y) => x >= tx0 && x < tx0 + scene.tileEdgeM && y >= ty0 && y < ty0 + scene.tileEdgeM;
    const anchors = [];
    const start = scene.save.starterCratesAt || scene._starterTrailAnchor?.();
    if (start && inside(start.x, start.y)) anchors.push({ key: '', x: start.x, y: start.y, start: true });
    for (const o of (entry.objects || [])) {
      if (o.kind !== 'house' || !scene.save.restoredHouses?.[o.id] || o.id === scene.save.starterShopId) continue;
      anchors.push({ key: String(o.id), x: o.x, y: o.y });
    }
    anchors.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    return anchors;
  }
  function lingerSeat(scene, entry, tx, ty, r, anchors, occupied, spawnOpts) {
    const N = entry.cellsPerEdge, cellM = scene.tileEdgeM / N;
    const tx0 = tx * scene.tileEdgeM, ty0 = ty * scene.tileEdgeM;
    const rng = WorldGen.makeRng(fnv1a(`${r.id}:return`));
    const a = anchors.find(a => a.start) || anchors[Math.floor(rng() * anchors.length)];
    const ax = Math.floor((a.x - tx0) / cellM), ay = Math.floor((a.y - ty0) / cellM);
    const inner = HOME_R + WANDER_CELLS;
    const outer = inner + LINGER_CELLS;
    const reach = a.start ? outer + 1 : LINGER_CELLS;
    const reserved = new Set(Object.entries(scene.save.npcVillagePins || {}).filter(([id]) => id !== r.id)
      .map(([, p]) => `${Math.floor((p.x - tx0) / cellM)},${Math.floor((p.y - ty0) / cellM)}`));
    const cells = [];
    for (let cy = ay - reach; cy <= ay + reach; cy++) {
      for (let cx = ax - reach; cx <= ax + reach; cx++) {
        if ((cx === ax && cy === ay) || occupied.has(cx + ',' + cy) || reserved.has(cx + ',' + cy)
          || !cellOpen(entry, cx, cy, spawnOpts)) continue;
        const x = tx0 + (cx + 0.5) * cellM, y = ty0 + (cy + 0.5) * cellM;
        if (a.start) {
          const distance = Math.hypot(x - a.x, y - a.y) / cellM;
          if (distance <= inner || distance > outer) continue;
        }
        cells.push({ x, y, cx, cy, anchorKey: a.key });
      }
    }
    if (a.start) return spreadSeat(cells, entry.creatures, cellM, a);
    return cells.length ? cells[Math.floor(rng() * cells.length)] : null;
  }
  // Maximise the distance between fixed wander centres. Existing pins never
  // move as new neighbours arrive, and the final tie break is world position.
  function spreadSeat(cells, people = [], cellM, anchor) {
    const pins = people.filter(c => c.kind === 'npc' && c._homeAnchor === '')
      .map(c => ({ x: c.homeX ?? c.x, y: c.homeY ?? c.y }));
    const score = p => pins.length ? Math.min(...pins.map(c => Math.hypot(c.x - p.x, c.y - p.y)))
      : -Math.abs(Math.hypot(p.x - anchor.x, p.y - anchor.y) - cellM * WANDER_CELLS);
    cells.sort((a, b) => score(b) - score(a) || a.y - b.y || a.x - b.x);
    return cells[0] || null;
  }
  function startingSeat(scene, entry, tx, ty, anchor, minCells, maxCells, opts, id) {
    const f = WorldGen.tileFrame(entry, tx, ty, scene.tileEdgeM), cells = [];
    const { ix: ax, iy: ay } = f.cellOf(anchor.x, anchor.y);
    const reserved = new Set(Object.entries(scene.save.npcVillagePins || {}).filter(([otherId]) => otherId !== id)
      .map(([, p]) => { const c = f.cellOf(p.x, p.y); return `${c.ix},${c.iy}`; }));
    for (let iy = ay - maxCells; iy <= ay + maxCells; iy++) for (let ix = ax - maxCells; ix <= ax + maxCells; ix++) {
      if (Math.max(Math.abs(ix - ax), Math.abs(iy - ay)) < minCells || reserved.has(`${ix},${iy}`) || !cellOpen(entry, ix, iy, opts)) continue;
      cells.push({ ...f.centre(ix, iy), ix, iy });
    }
    const pin = id && scene.save.npcVillagePins?.[id];
    return (pin && cells.find(c => c.x === pin.x && c.y === pin.y)) || spreadSeat(cells, entry.creatures, f.cellM, anchor);
  }
  function rememberPin(scene, c) {
    const pins = scene.save.npcVillagePins ||= {}, old = pins[c.id];
    if (old?.x === c.homeX && old?.y === c.homeY) return false;
    pins[c.id] = { x: c.homeX, y: c.homeY };
    return true;
  }
  // Seat the residents of `entry` that are due and not yet about. Idempotent
  // by id; returns the newcomers. `opts.offscreen(x, y)` may refuse a seat the
  // player would watch fill (tickArrivals passes it; a tile just spawned has
  // no such worry and passes none).
  function arrivals(scene, entry, tx, ty, residents = entry?._residents, opts = {}) {
    if (!entry || !entry.grid || !entry._spawned || !Array.isArray(residents)) return [];
    const due = returnedCount(scene.save), stayed = stayers(residents);
    if (!residents.some((r, i) => (i < due || stayed.has(r.id)) && !scene.save.npcHomes?.[r.id]?.houseId)) return [];
    const N = entry.cellsPerEdge, cellM = scene.tileEdgeM / N;
    const tx0 = tx * scene.tileEdgeM, ty0 = ty * scene.tileEdgeM;
    const people = entry.creatures || (entry.creatures = []);
    const present = new Set(people.map(c => c.id));
    const cellKey = (x, y) => Math.floor((x - tx0) / cellM) + ',' + Math.floor((y - ty0) / cellM);
    // Most polls have no missing resident, or no restored anchor to return to.
    // Build occupancy only when a returning neighbour actually needs a seat.
    // A keeper added earlier is already in people when this first runs.
    let occupied = null;
    const occupancy = () => {
      if (!occupied) {
        occupied = new Set();
        for (const o of (entry.objects || [])) occupied.add(cellKey(o.x, o.y));
        for (const w of (entry.wildplants || [])) occupied.add(cellKey(w.x, w.y));
        for (const c of people) occupied.add(cellKey(c.x, c.y));
      }
      return occupied;
    };
    const spawnOpts = WorldGen.spawnOptsOf(entry);
    const housed = new Set(Object.values(scene.save.npcHomes || {}).map(h => h.houseId).filter(Boolean));
    let anchors = null;
    const added = [];
    let pinned = false;
    residents.forEach((r, i) => {
      if (present.has(r.id) || scene.save.npcHomes?.[r.id]?.houseId) return;
      let seat;
      if (stayed.has(r.id)) seat = { x: r.x, y: r.y };
      else {
        if (i >= due) return;
        if (!anchors) anchors = anchorsIn(scene, entry, tx, ty).filter(a => a.start || !housed.has(a.key));
        if (!anchors.length) return;
        const pin = scene.save.npcVillagePins?.[r.id];
        if (pin) {
          const cx = Math.floor((pin.x - tx0) / cellM), cy = Math.floor((pin.y - ty0) / cellM);
          if (!occupancy().has(cx + ',' + cy) && cellOpen(entry, cx, cy, spawnOpts)) seat = pin;
        }
        seat ||= lingerSeat(scene, entry, tx, ty, r, anchors, occupancy(), spawnOpts);
        if (!seat) return;
      }
      if (opts.offscreen && !opts.offscreen(seat.x, seat.y)) return;
      const c = { ...r, x: seat.x, y: seat.y, homeX: seat.x, homeY: seat.y, _homeAnchor: stayed.has(r.id) ? undefined : '' };
      people.push(c);
      present.add(c.id);
      occupied?.add(cellKey(c.x, c.y));
      added.push(c);
      if (!stayed.has(r.id)) pinned = rememberPin(scene, c) || pinned;
    });
    if (pinned) Save.persist(scene.save);
    return added;
  }
  // Talking records a durable meeting (the archaeologist's and the miner's
  // own talks stamp it too). Existing assignments remain valid when older
  // saves lack this ledger.
  function meetHomeNeighbour(scene, c) {
    if (!c?.id || c.kind !== 'npc' || STORY_ROLES[c.role]?.transient || (scene.depth || 0) !== 0) return false;
    const met = scene.save.npcMet ||= {};
    if (met[c.id]) return false;
    met[c.id] = true;
    Save.persist(scene.save);
    return true;
  }
  function residentOf(save, house) {
    const id = typeof house === 'string' ? house : house?.id;
    if (!id || save?.restoredHouses?.[id] !== 'plain' || !Delivery.isSatisfied(save, { id })) return null;
    const found = Object.entries(save?.npcHomes || {}).find(([, row]) => row.houseId === id);
    if (!found) return null;
    const [npcId, record] = found;
    return { ...(STORY_ROLES[record.role] ? storyNeighbour(npcId, record.role)
      : identity(npcId, record.culture, record.role)), ...record, id: npcId, kind: 'npc' };
  }
  function houseResident(scene, house) {
    const resident = residentOf(scene.save, house);
    if (!resident) return null;
    for (const entry of WorldGen.tileCacheFor(0).values()) {
      const live = entry.creatures?.find(c => c.id === resident.id);
      if (live) return restore(scene, live);
    }
    return restore(scene, { ...resident, x: resident.x, y: resident.y, homeX: resident.x, homeY: resident.y, _homeAnchor: resident.houseId });
  }
  // Source geometry is in tile-local metres. Ask the same door selector as
  // the renderer at its native pixel scale, then return world metres.
  function houseFront(scene, entry, tx, ty, house) {
    const shape = entry.buildingShapes?.find(s => s.key === house.id);
    if (!shape) return null;
    const origin = { x: tx * scene.tileEdgeM, y: ty * scene.tileEdgeM };
    if (shape.door) return { x: origin.x + shape.door.x, y: origin.y + shape.door.y };
    if (typeof BuildingLowPoly === 'undefined' || typeof RoadOverlay === 'undefined' || !RoadOverlay.transportLines) return null;
    const scale = (typeof CELL_PX === 'number' ? CELL_PX : 48) / (scene.tileEdgeM / entry.cellsPerEdge);
    const points = [];
    for (let i = 0; i < shape.ring.length; i += 2) points.push({ x: (origin.x + shape.ring[i]) * scale, y: (origin.y + shape.ring[i + 1]) * scale });
    const streets = [];
    const tiles = [...WorldGen.tileCacheFor(0)].map(([key, entry]) => { const [, tx, ty] = key.split('/').map(Number); return { entry, tx, ty }; });
    for (const { line, mvtToM, originMx, originMy } of RoadOverlay.transportLines(tiles.filter(t => t.entry.layers))) {
      for (let i = 1; i < line.length; i++) streets.push([line[i - 1], line[i]].map(p => ({ x: (originMx + p.x * mvtToM) * scale, y: (originMy + p.y * mvtToM) * scale })));
    }
    const door = BuildingLowPoly.streetDoor(points, streets);
    return door ? { x: door.center.x / scale, y: door.center.y / scale } : null;
  }
  // THE HOUSING SURVEY: the loaded surface tiles, the live neighbours, and
  // the delivered plain houses (Delivery.isSatisfied — a roof opens only
  // after its delivery) with who claims them. Conversation-era claims that
  // no longer name a delivered plain house are released first, so neither
  // spawner decides the owner is absent. `move` is the one writer of a
  // `save.npcHomes` assignment; houseNeighbours replays saved ones and
  // offerHome (the dialog's "(offer home)") makes new ones.
  function housingSurvey(scene) {
    const homes = scene.save.npcHomes ||= {};
    const invalid = new Set(), playerHomeId = scene.save.starterShopId;
    const survey = { homes, tiles: [], houses: new Map(), live: new Map(), claimed: null, dirty: false };
    for (const [id, record] of Object.entries(homes)) {
      if (!record.houseId || (record.houseId !== playerHomeId
        && scene.save.restoredHouses?.[record.houseId] === 'plain'
        && Delivery.isSatisfied(scene.save, { id: record.houseId }))) continue;
      delete record.houseId; delete record.houseX; delete record.houseY;
      invalid.add(id); survey.dirty = true;
    }
    const hasDeliveredHouse = Object.keys(scene.save.restoredHouses || {}).some(id =>
      id !== playerHomeId && scene.save.restoredHouses[id] === 'plain' && Delivery.isSatisfied(scene.save, { id }));
    for (const [key, entry] of WorldGen.tileCacheFor(0)) {
      if (!entry?._spawned || !entry.grid) continue;
      const [, tx, ty] = key.split('/').map(Number), tile = { entry, tx, ty };
      survey.tiles.push(tile);
      for (const c of entry.creatures || []) if (c.kind === 'npc') {
        if (invalid.has(c.id)) {
          c._homeAnchor = '';
          const pin = scene.save.npcVillagePins?.[c.id];
          if (pin) {
            const frame = WorldGen.tileFrame(entry, tx, ty, scene.tileEdgeM), p = frame.cellOf(pin.x, pin.y);
            if (frame.inTile(p.ix, p.iy) && WorldGen.isSpawnCell(entry.grid, frame.N, frame.N, p.ix, p.iy, WorldGen.spawnOptsOf(entry), 'npc'))
              Object.assign(c, { x: pin.x, y: pin.y, homeX: pin.x, homeY: pin.y, _npcSteps: 0, _moving: false });
          }
        }
        survey.live.set(c.id, { c, tile });
      }
      for (const a of hasDeliveredHouse ? anchorsIn(scene, entry, tx, ty) : []) {
        if (a.start || scene.save.restoredHouses?.[a.key] !== 'plain') continue;
        const object = entry.objects.find(o => o.id === a.key);
        if (!Delivery.isSatisfied(scene.save, object)) continue;
        survey.houses.set(a.key, { ...a, object, tile });
      }
    }
    survey.claimed = new Set(Object.values(homes).map(h => h.houseId).filter(Boolean));
    // Waiting beside a restored house never reserves it: only saved assignments do.
    for (const [id, { c }] of survey.live) if (c._homeAnchor && !homes[id]?.houseId) c._homeAnchor = '';
    const seatAt = (id, record, house) => {
      const { entry, tx, ty } = house.tile;
      const frame = WorldGen.tileFrame(entry, tx, ty, scene.tileEdgeM);
      const occupied = WorldGen.occupiedIndexSet(frame, entry.objects, entry.wildplants, (entry.creatures || []).filter(c => c.id !== id));
      const opts = WorldGen.spawnOptsOf(entry, { occupied });
      const legal = (x, y) => {
        const { ix, iy } = frame.cellOf(x, y);
        return cellOpen(entry, ix, iy, opts);
      };
      if (record.houseId && legal(record.x, record.y)) return { x: record.x, y: record.y };
      const front = houseFront(scene, entry, tx, ty, house.object) || house;
      const { ix: ax, iy: ay } = frame.cellOf(front.x, front.y), cells = [];
      for (let iy = ay - LINGER_CELLS; iy <= ay + LINGER_CELLS; iy++) for (let ix = ax - LINGER_CELLS; ix <= ax + LINGER_CELLS; ix++) {
        const point = frame.centre(ix, iy), distance = Math.hypot(point.x - front.x, point.y - front.y);
        if (distance <= LINGER_CELLS * frame.cellM && legal(point.x, point.y)) cells.push({ ...point, distance });
      }
      cells.sort((a, b) => a.distance - b.distance || a.y - b.y || a.x - b.x);
      return cells[0] || null;
    };
    survey.move = (id, record, house, current) => {
      const seat = seatAt(id, record, house);
      if (!seat) return false;
      const c = current?.c || CreatureSpawns.createOwned('npcs', id, 'npc', seat.x, seat.y, id,
        STORY_ROLES[record.role] ? storyNeighbour(id, record.role) : { ...identity(id, record.culture, record.role), zoneKind: record.zoneKind });
      Object.assign(record, { houseId: house.key, x: seat.x, y: seat.y, houseX: house.x, houseY: house.y });
      homes[id] = record;
      if (scene.save.npcVillagePins) delete scene.save.npcVillagePins[id];
      survey.claimed.add(house.key);
      for (const { entry } of survey.tiles) entry.creatures = (entry.creatures || []).filter(other => other.id !== id);
      Object.assign(c, { x: seat.x, y: seat.y, homeX: seat.x, homeY: seat.y,
        _homeHouseX: house.x, _homeHouseY: house.y, _homeAnchor: house.key, _moving: false, _npcSteps: 0 });
      restore(scene, c);
      house.tile.entry.creatures.push(c);
      survey.dirty = true;
      return c;
    };
    return survey;
  }
  // Replays saved assignments: only these may reconstruct an NPC whose
  // origin tile is unloaded. Nobody moves in here: a new resident is the
  // player's offer (offerHome), never a timer.
  function houseNeighbours(scene) {
    if ((scene.depth || 0) !== 0) return 0;
    const survey = housingSurvey(scene);
    let moved = 0;
    for (const [id, record] of Object.entries(survey.homes)) {
      if (!record.houseId) continue;
      const current = survey.live.get(id), house = survey.houses.get(record.houseId);
      if (!house || current?.c._homeAnchor === record.houseId || (current && isDormant(current.c))) continue;
      if (survey.move(id, record, house, current)) moved++;
    }
    if (survey.dirty) Save.persist(scene.save);
    return moved;
  }
  // Could this neighbour take a roof today? A live, unhoused, unwounded,
  // non-transient surface neighbour; Maud only after her rescue reward.
  function homeSeeker(scene, c, now = Date.now()) {
    return c?.kind === 'npc' && !!c.id && (scene.depth || 0) === 0 && !STORY_ROLES[c.role]?.transient
      && !scene.save.npcHomes?.[c.id]?.houseId && !isDormant(c, now)
      && (c.role !== 'witness' || scene.save.storyEncounter?.status === 'rewarded');
  }
  // THE HOME OFFER: the delivered plain house, unclaimed, nearest the
  // neighbour (ties by id) that a talk may offer them, or null. Read by the
  // conversation to show "(offer home)"; offerHome takes the same house.
  function homeOfferIn(survey, c) {
    let best = null;
    for (const house of survey.houses.values()) {
      if (survey.claimed.has(house.key)) continue;
      const d = Math.hypot(house.x - c.x, house.y - c.y);
      if (!best || d < best.d || (d === best.d && house.key < best.house.key)) best = { house, d };
    }
    return best?.house || null;
  }
  function homeOffer(scene, c, now = Date.now()) {
    if (!homeSeeker(scene, c, now)) return null;
    const survey = housingSurvey(scene);
    if (survey.dirty) Save.persist(scene.save);
    if (!survey.live.has(c.id)) return null;
    return homeOfferIn(survey, c)?.object || null;
  }
  // The player offers the roof: the neighbour moves in now, met by this
  // talk. Returns the house taken, or null when none is open or no safe
  // seat stands by its door.
  function offerHome(scene, c, now = Date.now()) {
    if (!homeSeeker(scene, c, now)) return null;
    meetHomeNeighbour(scene, c);
    const survey = housingSurvey(scene), current = survey.live.get(c.id);
    const house = current && homeOfferIn(survey, current.c);
    const moved = house && survey.move(c.id, { role: c.role, culture: c.culture, zoneKind: c.zoneKind }, house, current);
    if (survey.dirty) Save.persist(scene.save);
    return moved ? house.object : null;
  }
  // What a neighbour says on taking the offered roof. Tilly's thanks is
  // her own (MemoryStory.wandererLine, now housed); everyone else's is here.
  const MOVE_IN_LINE = '<em>Looks up at the mended roof, then at you.</em>\n“A door of my own again? Thank you, Hood. I will move in today.”';
  function moveInLine(scene, c) {
    return (c.role === 'wanderer' && typeof MemoryStory !== 'undefined' && MemoryStory.npcDialogue(scene, c)) || MOVE_IN_LINE;
  }
  const OFFER_HOME_LABEL = '(offer home)';

  // Is the world point out of the player's sight — past the viewport's half
  // width, plus a cell — so a neighbour seated there is found, not watched
  // appearing? A scene with no viewport (a test) hides nothing.
  function offscreenAt(scene) {
    if (!(scene.viewSize > 0) || !(scene.mPerPx > 0) || !scene.playerM || !scene.startWorldM) return () => true;
    const half = (scene.viewSize / 2) * scene.mPerPx + scene.cellM;
    const { x: px, y: py } = playerWorldM(scene);
    return (x, y) => Math.max(Math.abs(x - px), Math.abs(y - py)) > half;
  }
  // The arrivals pass (app.js update, on the modal-gate cadence): every
  // surface tile that has spawned seats whoever is due since — a memory
  // recovered, a house restored — off screen; the starter tile also seats
  // the story neighbours that are due (Starter.placeSafeAreaWarden).
  function tickArrivals(scene, now = Date.now()) {
    if ((scene.depth || 0) !== 0 || now < (scene._npcArrivalsNext || 0)) return 0;
    scene._npcArrivalsNext = now + ARRIVALS_MS;
    const offscreen = offscreenAt(scene);
    let n = houseNeighbours(scene);
    for (const entry of WorldGen.tileCacheFor(0).values()) {
      const at = entry?._residentsTile;
      if (!at || !entry._spawned || !entry.grid) continue;
      n += arrivals(scene, entry, at.tx, at.ty, entry._residents, { offscreen }).length;
      if (entry._starterTile && typeof Starter !== 'undefined') n += Starter.placeSafeAreaWarden(scene, entry, at.tx, at.ty, { offscreen }) | 0;
    }
    if (typeof Starter !== 'undefined') n += Starter.placeDistantStoryNeighbours(scene, { offscreen }) | 0;
    return n;
  }
  // Where a thing stands, from the speaker: compass point and paces (a pace
  // is three quarters of a metre; the scout, the mason and the keeper share it).
  function whereabouts(c, o, d) {
    const angle = (Math.atan2(o.y - c.y, o.x - c.x) * 180 / Math.PI + 450) % 360;
    const dir = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'][Math.round(angle / 45) % 8];
    return `about ${Math.max(1, Math.round(d / 0.75))} paces ${dir} of here`;
  }
  // The nearest wreck still waiting (Houses.isHouseWreck — the one wreck
  // verdict) within a walk of the speaker, or null.
  function nearestWreck(scene, c, radius = 250) {
    if (typeof Houses === 'undefined') return null;
    let best = null;
    for (const entry of WorldGen.tileCache.values()) WorldGen.forEachItemInBox(entry, 'objects', c.x - radius, c.y - radius, c.x + radius, c.y + radius, o => {
      if (!Houses.isHouseWreck(scene.save, o)) return;
      const d = Math.hypot(o.x - c.x, o.y - c.y);
      if (d <= radius && (!best || d < best.d || (d === best.d && String(o.id) < String(best.o.id)))) best = { o, d };
    });
    return best;
  }
  const KEEPER_DEFAULT = [
    '<em>Does not stop sweeping.</em>\n“This shrine is older than the town. The Breaking never touched it. I sweep the step each morning and light the lantern each night. Someone has to.”',
    '“The Breaking took the roofs, not the stone. Someone has to keep the old places, so I do.”',
  ];
  // NEIGHBOUR COPY (CLAUDE.md, Dialogs): spoken words in curly quotes, an
  // action in <em> on its own line, the body HTML (showMessageModal), the
  // vocabulary the story bible's (the Breaking, fifty years, the road as safe
  // ground). A talk keeps its authored sections in `pages` and joins them
  // into one scrolling conversation. `body` also serves shop blurbs via
  // offerArt. A wait a neighbour SAYS is spokenDuration.
  function talkOf(title, pages) {
    pages = (Array.isArray(pages) ? pages : [pages]).filter(p => p != null && p !== '');
    return { title, pages, body: pages.join('\n\n') };
  }
  // What the scout saw, by what it was; `where` is whereabouts() below.
  const SIGHTINGS = {
    shrine: where => `“A shrine, ${where}. The Breaking never touched it.”`,
    chest: where => `“A chest, ${where}. Nobody has touched it since the Breaking.”`,
    foe: where => `“Something roams ${where}. Keep to the road if it turns on you.”`,
    elite: where => `“Something big roams ${where}. Keep to the road if it turns on you.”`,
  };
  // What the scout can see from here: unspent shrines, unseen chests and
  // the foes about, within 250 m, in stable id order.
  function sightings(scene, c) {
    const radius = 250, candidates = [];
    const sets = spentSets(scene, scene.save), caught = setOf(scene.save.caught || []);
    const add = (o, label) => {
      const d = Math.hypot(o.x - c.x, o.y - c.y);
      if (d <= radius) candidates.push({ o, label, d });
    };
    for (const entry of WorldGen.tileCache.values()) WorldGen.forEachItemInBox(entry, 'objects', c.x - radius, c.y - radius, c.x + radius, c.y + radius, o => {
      if (isShrine(o) || (o.kind === 'house' && scene.houseShopRole(o) === 'wizard')) add(o, 'shrine');
      else if (o.kind === 'chest' && !isSpent(o, sets) && chestLook(o).texKey === 'chest') {
        add(o, 'chest');
      }
    });
    WorldGen.forEachItem('creatures', o => {
      if (!caught.has(o.id) && Combat.isEnemy(o)) add(o, Combat.isElite(o) ? 'elite' : 'foe');
    });
    return candidates.sort((a, b) => String(a.o.id).localeCompare(String(b.o.id)));
  }
  function dialogue(scene, c, now = Date.now()) {
    const day = utcDayIndex(now), seed = fnv1a(`${c.id}:talk`);
    const title = `${c.name}, ${c.roleLabel || LABELS[c.culture || 'village'][c.role]}`;
    const daily = a => a[((seed + day) >>> 0) % a.length];
    let body, targets = [];
    restore(scene, c);
    const firstStrangerMeeting = c.role === 'stranger' && !scene.save.memoryStory?.stranger?.met;
    const story = !isDormant(c, now) && typeof MemoryStory !== 'undefined'
      && MemoryStory.npcDialogue(scene, c);
    // A HOUSED scout's directions are their help (NPCBenefits.directions):
    // new ones every day, as many as the home's luxury earns, whatever act
    // the story is in — the story's line is a page after them, not instead.
    const housedScout = c.role === 'scout' && !isDormant(c, now) && typeof NPCBenefits !== 'undefined' && NPCBenefits.homed(scene, c);
    if (isDormant(c, now)) {
      body = RESTING_LINE;
    } else if (story && !housedScout) {
      body = story;
    } else if (c.role === 'miner') {
      const housed = typeof NPCBenefits !== 'undefined' && NPCBenefits.homed(scene, c);
      body = daily(housed ? STORY_ROLES.miner.housedLines : STORY_ROLES.miner.waitingLines);
    } else if (c.role === 'warden') {
      body = WARDEN_LINE;
    } else if (c.role === 'scholar') {
      body = `<em>Thumbs a scorched page.</em>\n“Listen to this. I read it in a book:”\n“${daily(PLAY_TIPS)}”`;
    } else if (c.role === 'merchant' || c.role === 'trader') {
      body = daily(c.role === 'merchant'
        ? ['<em>Lifts the cloth off the basket.</em>\n“Fresh in this morning, stranger. Have a look.”',
          '“A little stock for the road. The road is the one safe place left, they say.”',
          '<em>Glances at your hood, and says nothing of it.</em>\n“Anything you need before you head out?”']
        : ['<em>Weighs a jar in one hand.</em>\n“Maybe you have what I need, and I you.”',
          '“Fifty years of making do teaches a fair swap. Let us see what we can exchange.”',
          '“A fair trade makes the walk worthwhile.”']);
    } else if (c.role === 'keeper') {
      // The zone row owns its keeper's copy; a keeper off a plain shrine grove
      // (no named zone) has the default lines.
      const row = typeof Zones !== 'undefined' && c.zoneKind ? Zones.ZONE_KINDS[c.zoneKind] : null;
      body = daily(row?.keeper?.length ? row.keeper : KEEPER_DEFAULT);
    } else if (c.role === 'mason') {
      // Off the restoration ledger (save.restoredHouses) and the wreck
      // verdict, never a count of its own.
      const mended = Houses.restoredCount(scene.save);
      const wreck = nearestWreck(scene, c);
      const where = wreck ? `“The nearest wreck still waiting is ${whereabouts(c, wreck.o, wreck.d)}.”` : '“No wreck near here still waits, that I know of.”';
      body = (mended
        ? `“${countOf(mended, 'roof', 'stand')} again since you came. Fifty years nobody laid a stone here, and then you.”\n<em>Nods up the street.</em>`
        : daily(['<em>Runs a hand along a cracked wall.</em>\n“Every roof on the lane came down in one night. Stone remembers its shape, though. Mend one wreck and the street will follow.”',
          '“Nobody has laid a stone here since the Breaking. The wrecks are waiting for hands.”'])) + '\n' + where;
    } else if (c.role === 'lamplighter') {
      // The living lamps (Streets lampVisits: pruned at LAMP_FADE_MS, so the
      // count is the lamps still burning brighter for the player).
      const lit = Object.keys(scene.save.lampVisits || {}).length;
      const fade = typeof Streets !== 'undefined' && Streets.LAMP_FADE_MS ? spokenDuration(Streets.LAMP_FADE_MS) : 'a day';
      body = lit
        ? `<em>Squints down the lane.</em>\n“${countOf(lit, 'lamp', 'burn')} brighter for your passing tonight. Stay away ${fade} and they forget you. Lamps are like that.”`
        : daily(['<em>Taps a dark lamp post.</em>\n“Dark since the Breaking, every one. The roads were spared, but nobody was left to light them. Walk under one. It remembers you.”',
          '“A lamp only wants company. Pass under one and watch what it does.”']);
    } else {
      const candidates = sightings(scene, c);
      const picks = (housedScout && NPCBenefits.directions(scene, c, candidates, now))
        || (candidates.length ? [daily(candidates)] : []);
      if (picks.length) {
        targets = picks.map(({ o, label }) => ({ targetId: o.id, x: o.x, y: o.y, depth: scene.depth || 0,
          category: label, type: label === 'foe' || label === 'elite' ? 'creature' : 'object' }));
        body = `${daily(['<em>Points past the wrecks.</em>', '<em>Nods down the lane.</em>', '<em>Lowers their voice.</em>'])}\n${picks.map(({ o, label, d }) => SIGHTINGS[label](whereabouts(c, o, d))).join('\n')}`;
      } else body = daily(['“Quiet lanes today. Nothing new to show you. Come back tomorrow.”', '<em>Shrugs.</em>\n“Nothing new on this stretch today. Try me tomorrow.”', '“No fresh sightings today. I will keep looking.”']);
      if (story) body = [body, ...(Array.isArray(story) ? story : [story])];
    }
    const benefit = !isDormant(c, now) && typeof NPCBenefits !== 'undefined' ? NPCBenefits.dialogue(scene, c, now) : '';
    const talk = talkOf(title, benefit ? [...(Array.isArray(body) ? body : [body]), benefit] : body);
    if (story && firstStrangerMeeting) talk.art = 'story_ayo_arrival';
    if (targets.length) { talk.target = targets[0]; talk.targets = targets; }
    return talk;
  }
  // Portrait identity follows the same role/culture sheet as the map sprite.
  function portrait(scene, c) {
    return CharacterPortraits.npc(c, { housed: c.role === 'wanderer'
      && typeof MemoryStory !== 'undefined' && MemoryStory.wandererHoused(scene.save, c) });
  }
  function offerArt(scene, c) {
    if (c?.kind !== 'npc') return {};
    const talk = dialogue(scene, c);
    return { portrait: portrait(scene, c), title: talk.title, blurb: talk.body };
  }
  // A neighbour's name and role share the dialogue header beside the chat icon.
  function speech(c) {
    const role = c.roleLabel || LABELS[c.culture || 'village'][c.role];
    return { kind: 'talk', kindLabel: [c.name, role].filter(Boolean).join(', ') };
  }
  // Follow the speaking neighbour through heading, zoom and CSS game scaling.
  function dialogSource(scene, c) {
    return () => {
      const rect = gameScreenRect();
      if (!rect) return null;
      const feet = scene.worldMetersToScreen(c.x, c.y);
      const head = HeadingUp.toOverlayPt(scene, feet.x, feet.y, -CELL_PX * .65);
      const sx = rect.width / W, sy = rect.height / H;
      return { left: rect.left + head.x * sx - 8 * sx,
        top: rect.top + head.y * sy - 8 * sy, width: 16 * sx, height: 16 * sy };
    };
  }
  function interact(scene, c, sx, sy) {
    // A dialog SHOWN, not merely present: index.html's static overlays
    // (#story, #howto, …) always carry .game-modal and only toggle display,
    // so a presence test swallowed every tap on every neighbour.
    if (MemoryStory.dialogOpen(scene)) return;
    meetHomeNeighbour(scene, c);
    c._moving = false;
    c._npcRestUntil = performance.now() + 12000;
    const benefit = !isDormant(c) && typeof NPCBenefits !== 'undefined' ? NPCBenefits.visit(scene, c) : null;
    const talk = dialogue(scene, c);
    if (benefit?.message && !talk.body.includes(benefit.message)) { talk.pages.push(benefit.message); talk.body = talk.pages.join('\n\n'); }
    // THE HOME OFFER (homeOffer): a delivered, unclaimed roof is the
    // player's to give — a choice in the talk, never a timer. Taking it
    // moves the neighbour in and answers in their new (housed) voice.
    const offer = homeOffer(scene, c);
    const offerAction = offer ? { label: OFFER_HOME_LABEL, onClick: () => {
      if (!offerHome(scene, c)) return;
      MemoryStory.showPages(scene, [moveInLine(scene, c)], { ...speech(c), portrait: portrait(scene, c), source: dialogSource(scene, c) });
    } } : null;
    // All sections share one scrolling conversation and its painting or portrait.
    const say = (extra = []) => {
      if (talk.targets?.length && !isDormant(c)) {
        // The rim label names who gave the directions (Wayfinder, Fieldwalker…).
        // Each neighbour's directions join the others' (Buffs.withMark).
        for (const target of talk.targets) {
          scene.save.wayfarerCompass = Buffs.withMark(scene.save.wayfarerCompass, { ...target,
            source: c.roleLabel || LABELS[c.culture || 'village'][c.role],
            until: Date.now() + Scenic.TELESCOPE_DURATION_MS });
        }
        persistSave(scene.save);
      }
      const actions = [offerAction, ...extra].filter(Boolean);
      MemoryStory.showPages(scene, talk.pages, { ...speech(c),
        ...(talk.art ? { art: talk.art } : { portrait: portrait(scene, c) }), source: dialogSource(scene, c),
        ...(actions.length ? { actions } : {}) });
    };
    if (isDormant(c)) { say(); return; }
    if (c.role === 'archaeologist' && typeof MemoryStory !== 'undefined') {
      const conversation = MemoryStory.archaeologistConversation(scene.save);
      const face = portrait(scene, c);
      let answered = false;
      scene.showChestRewardModal({
        kind: 'talk', header: speech(c).kindLabel, name: conversation.title,
        sub: [conversation.body, benefit?.message || (typeof NPCBenefits !== 'undefined' && NPCBenefits.dialogue(scene, c))].filter(Boolean).join('\n\n'), portrait: face, source: dialogSource(scene, c),
        actions: [
          ...conversation.choices.map(choice => ({
            label: choice.label,
            onClick: () => {
              if (answered) return;
              answered = true;
              // Validate before granting: a stale dialog cannot duplicate a gift.
              if (MemoryStory.archaeologistConversation(scene.save).id !== conversation.id) return;
              MemoryStory.grantGiftDialog(scene, {
                speaker: c, gift: conversation.gift, portrait: face,
                fullBody: 'Make room in your bag. I will keep the table here for you.',
                onCommit: () => MemoryStory.acknowledgeArchaeologist(scene.save, conversation.id, choice.id)?.body ?? null,
              });
            },
          })),
          ...(offerAction ? [{ label: offerAction.label, onClick: () => { answered = true; offerAction.onClick(); } }] : []),
          // Leaving or reloading does not consume an introduction or a topic.
          { label: 'Another time', onClick: () => { answered = true; } },
        ],
      });
      return;
    }
    if (c.role === 'witness' && scene.save.storyEncounter?.status !== 'rewarded' && typeof MemoryStory !== 'undefined') {
      const row = STORY_ROLES.witness;
      MemoryStory.grantGiftDialog(scene, {
        speaker: c, gift: row.gift, body: row.giftBody, fullBody: row.giftFullBody,
        onCommit: () => {
          scene.save.storyEncounter = { ...(scene.save.storyEncounter || {}), key: 'fourth_home', npcId: c.id, status: 'rewarded', greeted: true };
        },
        onFull: () => {
          scene.save.storyEncounter = { ...(scene.save.storyEncounter || {}), key: 'fourth_home', npcId: c.id, status: 'grateful', greeted: true };
          Save.persist(scene.save);
        },
      });
      return;
    }
    if (c.role === 'miner' && scene.save.lostMiner?.status !== 'found' && typeof MemoryStory !== 'undefined') {
      scene.save.lostMiner = { status: 'found', foundAt: Date.now() };
      Save.persist(scene.save);
      MemoryStory.showPages(scene, STORY_ROLES.miner.introPages, {
        ...speech(c), portrait: portrait(scene, c), source: dialogSource(scene, c),
        ...(offerAction ? { actions: [offerAction] } : {}),
      });
      return;
    }
    if (c.role !== 'merchant' && c.role !== 'trader') { say(); return; }
    // No per-hour deal cap (shops_math.js header), but a peddling trader
    // rests briefly after a closed deal (ShopsMath.DEAL_COOLDOWN_MS — the same
    // row and number the trader's house flashes in shopInteract), and says
    // the wait in a speaking voice. The deal is banked through recordDeal for
    // the trader's stock turnover and that cooldown.
    const trade = () => {
      const dealWait = ShopsMath.dealWaitMs(scene.save, c, c.role);
      if (dealWait > 0) {
        scene.showMessageModal({ title: talk.title, body: `I have just traded. Come back in ${spokenDuration(dealWait)}.`, portrait: portrait(scene, c), ...speech(c), source: dialogSource(scene, c) });
        return;
      }
      const record = () => { ShopsMath.recordDeal(scene.save, c); };
      if (c.role === 'trader') scene.presentTraderOffer(sx, sy, c, record);
      else scene.presentThemedShop(sx, sy, c, record);
    };
    // A peddler with a roof on offer talks first; the wares are a choice.
    if (offerAction) say([{ label: 'Trade', onClick: trade }]);
    else trade();
  }
  return { REST_MS_AFTER_HIT, RESTING_LINE, restore, isDormant, hit, canTarget, prepareTargets, enemyTarget, canStandAt, findGridRoute, stepRoute, COUNT, CULTURES, LABELS, WALK_MPS, WANDER_CELLS, WARDEN_LINE, CHILD_SCALE, STORY_ROLES, STORY_NEIGHBOURS, storyNeighbour, warden, storyNeighbourDue, RETURN_PER_MEMORY, LINGER_CELLS, returnedCount, stayers, anchorsIn, arrivals, spreadSeat, startingSeat, rememberPin, meetHomeNeighbour, residentOf, houseResident, houseFront, houseNeighbours, homeOffer, offerHome, moveInLine, MOVE_IN_LINE, OFFER_HOME_LABEL, offscreenAt, tickArrivals, KEEPER_DEFAULT, nearestWreck, identity, cultureFor, spawn, seatKeepers, shrineResidents, restoreShrine, tick, sightings, dialogue, portrait, speech, dialogSource, offerArt, interact };
})();
