// World-fixed encounter context. Geography chooses a family; roster rows own
// strength and behaviour. Player progress never rerolls a habitat or its seats.
(function (root) {
  'use strict';
  const EXT = 4096, REGION = 1024;
  const FAMILIES = {
    natural: ['rat', 'slime', 'cave_slime', 'split_slime', 'bat', 'spider', 'purple_slime', 'gelatinous_cube', 'troll'],
    // The sewer's own vermin (its floor row's enemyHabitat): rats, bats and
    // six slimes, the moss and mini slimes (signature-only on the surface)
    // admitted because this family names them.
    sewer: ['rat', 'bat', 'slime', 'cave_slime', 'moss_slime', 'mini_slime', 'split_slime', 'purple_slime'],
    roots: ['plant', 'spider', 'poison_spider', 'dryad', 'bone_plant'],
    warren: ['club_goblin', 'spear_goblin', 'archer_goblin', 'goblin_trapper', 'bomb_goblin', 'orc'],
    crypt: ['zombie', 'skeleton', 'skeleton_soldier', 'necromancer', 'lich', 'bone_plant', 'vampire_bat', 'sword_spirit'],
    stronghold: ['orc', 'orc_mage', 'orc_shaman', 'minotaur', 'spear_goblin', 'brute'],
    infernal: ['fire_elemental', 'red_demon', 'purple_demon', 'armoured_demon', 'fiend', 'succubus', 'hell_brute'],
    roost: ['red_demon', 'armoured_demon'],
    dragon: ['red_dragon', 'red_demon'],
  };
  const FAMILY_WEIGHTS = { dragon: { red_dragon: 4, red_demon: 1 },
    // Rats stay the heaviest draw; bats and the slimes share the rest.
    sewer: { rat: 9, bat: 6, cave_slime: 5, slime: 3, moss_slime: 3, mini_slime: 3, purple_slime: 3, split_slime: 2 } };
  // Floor 1 is slime country: one region in eight is a goblin warren.
  const THEME_BANDS = [
    // L1 is all natural: no goblin walks the first level (owner, Oct 2026;
    // the roster and worldgen's L1 cave areas agree).
    { max: 1, themes: ['natural'] },
    { max: 2, themes: ['warren', 'warren', 'warren', 'natural'] },
    { max: 4, themes: ['natural', 'roots', 'warren', 'crypt', 'stronghold'] },
    { max: 5, themes: ['crypt'] },
    { max: 6, themes: ['roots', 'warren', 'crypt', 'stronghold', 'infernal'] },
    { max: 7, themes: ['crypt', 'stronghold', 'infernal', 'infernal', 'roots'] },
    { max: Infinity, themes: ['crypt', 'stronghold', 'infernal', 'infernal', 'roost'] },
  ];
  const GRAVEYARD_THEMES = ['ordered_graves', 'overgrown_graves'];
  function emergesFromGround(kind, theme) {
    return kind === 'zombie' && GRAVEYARD_THEMES.includes(theme);
  }
  const BUILDING_FAMILIES = {
    pirate_cove: ['pirate_grunt', 'pirate_gunner', 'pirate_captain'],
    mystic_reef: ['giant_crab', 'jellyfish'],
    orchard: ['farmer_goblin', 'club_goblin'],
    hedge_garden: ['plant', 'spider'], ancient_grove: ['treant', 'spider', 'giant_bear'],
    overgrown: ['plant', 'spider'], ordered_graves: ['zombie', 'skeleton', 'skeleton_soldier'],
    stone_garden: ['slime', 'skeleton'],
    silent_circle: ['skeleton', 'skeleton_soldier'], overgrown_graves: ['zombie', 'spider', 'skeleton'],
    broken_masonry: ['club_goblin', 'spear_goblin', 'archer_goblin'],
    barricade: ['spear_goblin', 'archer_goblin'],
    hungry_marsh: ['plant', 'slime'], orc_stronghold: ['orc', 'orc_shaman', 'orc_mage'],
  };
  const CASTLE_FAMILIES = { citadel: ['bugbear'] };
  const SURFACE_FAMILIES = {
    ...BUILDING_FAMILIES,
    meadow: ['slime', 'plant'], mushroom_grove: ['mushroom_monster'],
    formal_garden: ['slime', 'plant'],
    flint_field: ['club_goblin', 'spear_goblin'], broken_depot: ['skeleton', 'club_goblin'],
    seep: ['slime', 'plant', 'golden_slime'], work_yard: ['club_goblin'],
    black_ring: ['skeleton', 'skeleton_soldier'], shellwater_strand: ['giant_crab', 'jellyfish'],
  };
  // PROVOKED ONLY: a zone whose native foes leave the player alone until
  // provoked — struck by the player's side (app.js _damageEnemy), or one of
  // the zone's `crops` picked or chopped inside the same zone (interact.js
  // 'wildplant' → provokeZone). Until then wanderCreatures counts them among
  // `standDown`: no chase, no puff, no blow. `_provoked` is session state on
  // the creature, like `_hp`; a reload calms the grove again.
  const PROVOKED_ONLY = { mushroom_grove: { crops: ['mushroom', 'giant_mushroom'] } };
  function provokedOnly(c) {
    const kinds = PROVOKED_ONLY[c?.zoneVariant] && SURFACE_FAMILIES[c.zoneVariant];
    return !!kinds && kinds.includes(root.EnemyRoster.get(c.kind)?.variantOf || c.kind);
  }
  function unprovoked(c) { return !c._provoked && provokedOnly(c); }
  // The zone anchor covering a world point on the surface: `{ key, variant }`,
  // the key global across tiles (a grove that straddles a tile edge is one).
  function zoneAnchorAt(tileEdgeM, x, y) {
    const WG = root.WorldGen, tx = Math.floor(x / tileEdgeM), ty = Math.floor(y / tileEdgeM);
    const entry = WG.tileCache.get(WG.tileKey(tx, ty));
    if (!entry || entry.depth > 0) return null;
    const N = entry.cellsPerEdge, cellM = entry.tileEdgeM / N;
    const ix = Math.floor((x - tx * entry.tileEdgeM) / cellM), iy = Math.floor((y - ty * entry.tileEdgeM) / cellM);
    if (ix < 0 || iy < 0 || ix >= N || iy >= N) return null;
    const a = WG.zoneAnchorAt(entry, iy * N + ix);
    return a ? { key: `${a.kind}|${a.gx}|${a.gy}`, variant: a.variant } : null;
  }
  // A harvest of `crop` at (x, y): if that point lies in a provoked-only zone
  // that guards this crop, every native foe seated in the same zone (its
  // spawn seat's anchor) is provoked. Returns how many were newly provoked.
  function provokeZone(tileEdgeM, x, y, crop) {
    const zone = zoneAnchorAt(tileEdgeM, x, y);
    if (!zone || !PROVOKED_ONLY[zone.variant]?.crops.includes(crop)) return 0;
    let n = 0;
    const tx = Math.floor(x / tileEdgeM), ty = Math.floor(y / tileEdgeM);
    root.WorldGen.forEachItemNear('creatures', tx, ty, c => {
      if (!unprovoked(c) || c.zoneVariant !== zone.variant) return;
      const seat = c._surfaceSpawn || c._habitatSpawn || c;
      if (zoneAnchorAt(tileEdgeM, seat.x, seat.y)?.key !== zone.key) return;
      c._provoked = true; n++;
    });
    return n;
  }
  // Avalanche FNV (util.js avalanche32 over fnv1a): nearby spatial keys
  // must not form long same-theme runs.
  function unit(key) { return u01(avalanche32(root.EnemySpawns.hash(key))); }
  // One creature on one cell: claims the cell, seats the creature at the
  // cell's centre and stamps `extra` (a function of the seat's world point,
  // or a plain record) — what every seater below does.
  function seatCreature(entry, tx, ty, cx, cy, kind, id, extra, occupied) {
    const N = entry.cellsPerEdge, cellM = entry.tileEdgeM / N;
    const x = tx * entry.tileEdgeM + (cx + .5) * cellM;
    const y = ty * entry.tileEdgeM + (cy + .5) * cellM;
    occupied.add(cy * N + cx);
    const data = typeof extra === 'function' ? extra(x, y) : extra;
    const source = id.startsWith('dragon_roost_') ? 'dragon-roost' : 'zone-formations';
    return root.CreatureSpawns.createOwned(source, data?._habitatRegion || id, kind, x, y, id, data);
  }
  function caveAt(entry, tx, ty, cx, cy, depth) {
    const N = entry.cellsPerEdge, gx = tx * EXT + (cx + .5) * EXT / N, gy = ty * EXT + (cy + .5) * EXT / N;
    const bx = Math.floor(gx / REGION), by = Math.floor(gy / REGION);
    let best = null;
    for (let y = by - 1; y <= by + 1; y++) for (let x = bx - 1; x <= bx + 1; x++) {
      const id = `habitat_${depth}_${x}_${y}`;
      const ax = (x + .2 + unit(id + ':x') * .6) * REGION;
      const ay = (y + .2 + unit(id + ':y') * .6) * REGION;
      const distance = (gx - ax) ** 2 + (gy - ay) ** 2;
      if (!best || distance < best.distance) best = { id, gx: ax, gy: ay, distance };
    }
    const band = THEME_BANDS.find(b => depth <= b.max);
    const theme = root.WorldGen.floorProfile(depth).enemyHabitat
      || band.themes[Math.floor(unit(best.id + ':theme') * band.themes.length)];
    return { ...best, theme, kinds: FAMILIES[theme] };
  }
  function variantAt(entry, cx, cy) {
    const N = entry.cellsPerEdge, i = cy * N + cx;
    if (cx < 0 || cy < 0 || cx >= N || cy >= N) return null;
    const field = entry.zone;
    const slot = field && (field.coverage || field.idx)?.[i];
    if (slot) return field.anchors[slot - 1]?.variant || null;
    const sites = entry.habitatSites || [];
    const site = sites.find(s => Math.hypot(cx - s.cx, cy - s.cy) <= s.radiusCells);
    return site?.theme || null;
  }
  function surfaceAt(entry, cx, cy) {
    const N = entry.cellsPerEdge, i = cy * N + cx;
    return { theme: variantAt(entry, cx, cy), beach: !!entry.scenic?.shore?.mask?.[i] };
  }

  // Aquatic foes stay in the first water cell alongside walkable land. The
  // same geometry owns generated seats and movement along the water's edge.
  function shoreWater(typeAt, cx, cy, sourceBankProof = 0) {
    const WG = root.WorldGen;
    return typeAt(cx, cy) === WG.T.WATER && WG.WATER_BANK_DIRECTIONS
      .some(([dx,dy,bit]) => { const type=typeAt(cx+dx,cy+dy);
        return type == null ? !!(sourceBankProof&bit) : WG.isWalkable(type); });
  }
  function surfaceSeat(entry, cx, cy, kind, opts) {
    const WG = root.WorldGen, N = entry.cellsPerEdge, grid = entry.baseGrid || entry.grid;
    const movement = root.EnemyRoster.get(kind)?.movement;
    if (!movement?.waterOnly) return root.CreatureSpawns.isSpawnCell(grid, N, N, cx, cy, opts, kind) ? { cx, cy } : null;
    const typeAt = (x, y) => x < 0 || y < 0 || x >= N || y >= N ? null : grid[y * N + x];
    const waterOpts = { ...opts, waterOnly: true };
    // A shore candidate can be several cells inland. Search nearest-first;
    // a denied water seat is lost, never given permission by its dry neighbour.
    const radius = root.Scenic?.SCENIC_SHORE_CELLS || 3;
    for (let r = 0; r <= radius; r++) for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x++) {
      if (Math.max(Math.abs(x - cx), Math.abs(y - cy)) !== r) continue;
      if (movement.shoreOnly && !WG.isShoreWaterCell(grid, N, N, x, y, waterOpts)) continue;
      const owner = WG.variantOwnerAt(entry, y * N + x);
      if (owner && !(owner === 'zone' && opts.zoneSlot === entry.zone?.coverage?.[y * N + x])) continue;
      if (root.CreatureSpawns.isSpawnCell(grid, N, N, x, y, waterOpts, kind)) return { cx: x, cy: y };
    }
    return null;
  }
  // Density rows opt into the existing party policy as stable singleton
  // encounters. Extras remain bounded by their original owner and geography.
  function scaleDensityEncounter(entry, group, n) {
    const creature = group.creature;
    if (!creature) return null;
    const N = entry.cellsPerEdge, at = creature._surfaceSpawn;
    const id = group.id, ownerKey = creature._spawnOwner;
    const occupied = group.occupied || entry._spawnOpts?.creatureCells || new Set();
    const kind = creature.kind, origin = at.cy * N + at.cx;
    const seatOpts = root.CreatureSpawns.passableOpts(null, entry,
      { ...entry._spawnOpts, gameplayTiers: entry.gameplayTiers, spawnWhy: entry.spawnWhy,
        waterOnly: !!root.EnemyRoster.get(kind)?.movement?.waterOnly },
      occupied, at.tx, at.ty);
    const candidates = [];
    for (let radius = 1; radius <= 6; radius++) {
      for (let cy = Math.max(0, at.cy - radius); cy <= Math.min(N - 1, at.cy + radius); cy++) {
        for (let cx = Math.max(0, at.cx - radius); cx <= Math.min(N - 1, at.cx + radius); cx++) {
          if (Math.max(Math.abs(cx - at.cx), Math.abs(cy - at.cy)) !== radius) continue;
          const index = cy * N + cx;
          if (index === origin || occupied.has(index) || group.seated.has(index)) continue;
          if (root.SpawnPipeline.ownerAt(entry, index)?.key !== ownerKey) continue;
          if (root.HabitatSpawns.resolve(entry, index).key !== creature._habitatSpawn.key) continue;
          if (root.CreatureSpawns.isSpawnCell(entry.baseGrid || entry.grid, N, N, cx, cy,
              seatOpts, kind)) candidates.push({ cx, cy, index });
        }
      }
      if (candidates.length) break;
    }
    if (!candidates.length) return null;
    const seat = candidates[Math.floor(unit(`${id}:${n}:seat`) * candidates.length)];
    group.seated.add(seat.index);
    const cellM = entry.tileEdgeM / N, x = at.tx * entry.tileEdgeM + (seat.cx + .5) * cellM;
    const y = at.ty * entry.tileEdgeM + (seat.cy + .5) * cellM, childId = `${id}_${n}`;
    return root.CreatureSpawns.createOwned('party-scaling', id, creature.kind, x, y, childId, {
      zoneVariant: creature.zoneVariant, shiny: root.EnemySpawns.rollsElite(entry, creature.kind, childId, x, y, cellM),
      _densityParent: creature.id, _densityOwner: ownerKey,
      _spawnTime: creature._spawnTime, _spawnRowKind: creature._spawnRowKind,
      _parkCharacter: creature._parkCharacter,
      ...(emergesFromGround(creature.kind, creature.zoneVariant) ? { emergeFromGround: true, _burrowed: true } : {}),
      ...root.EnemySpawns.concealment(creature.kind, childId, creature.zoneVariant),
      _surfaceSpawn: { tx: at.tx, ty: at.ty, cx: seat.cx, cy: seat.cy, x, y },
    });
  }
  class DensityGroup {
    constructor(entry, creature, occupied) {
      this._entry = entry;
      this.id = creature.id.slice(0, -2);
      this.count = 1;
      this.baseKind = creature.kind;
      this.players = 1;
      this.extras = 0;
      this.elite = false;
      this.seated = new Set();
      this.creature = creature;
      this.occupied = occupied;
    }
    extra(n) { return scaleDensityEncounter(this._entry, this, n); }
  }
  function registerDensityEncounter(entry, creature, occupied) {
    const id = creature.id.slice(0, -2), records = groupsOf(entry);
    if (records.some(group => group.id === id)) return;
    records.push(new DensityGroup(entry, creature, occupied));
  }

  // ── MORE PLAYERS, BIGGER GROUPS ─────────────────────────────────────────
  // A zone encounter group grows with the number of players fighting near it,
  // on each player's device: Multiplayer counts P (this player plus peers near
  // on this depth) and calls scaleEncounters; offline P = 1 and nothing runs.
  //   A group of c ≥ 2 grows to c × (1 + PARTY_GROWTH × (P − 1)), its
  // fraction rounded up when unit(`${id}:mp:${P}`) falls under it. A single
  // (c = 1) draws once per extra player k: under PARTY_ELITE_CHANCE on
  // unit(`${id}:mp:${k}`) it becomes an elite (the shiny flag and its rank
  // roll, Combat.rollEliteRank — the world's own elite) if it is not one
  // already and its kind may be; otherwise it gains a member. Every draw is
  // off the group id, so devices that agree on P agree on everything.
  //   STICKY: a group remembers the most players it has seen while its tile
  // is loaded and never shrinks — extras do not vanish when a friend steps
  // away mid-fight. A rebuilt tile is a new entry and starts again.
  const PARTY_GROWTH = 0.5;
  const PARTY_ELITE_CHANCE = 0.5;
  function groupsOf(entry) {
    return (entry._encounterGroups ||= []);
  }
  // The size a group of base `count` (its first member `kind`) reaches with
  // `players` players (pure).
  function partySize(id, count, players, kind) {
    if (!(players > 1)) return count;
    if (count < 2) return count + singleDraws(id, kind, players).extras;
    const exact = count * (1 + PARTY_GROWTH * (players - 1));
    const whole = Math.floor(exact);
    return whole + (unit(`${id}:mp:${players}`) < exact - whole ? 1 : 0);
  }
  // A single's draws for players 2..P: { elite, extras } (pure). `kind`
  // decides whether an upgrade is possible at all.
  function singleDraws(id, kind, players) {
    const C = root.Combat;
    const eligible = typeof kind === 'string' && !!C && C.isEnemyKind(kind) && C.monster(kind)?.eliteEligible !== false;
    let elite = false, extras = 0;
    for (let k = 1; k < players; k++) {
      if (unit(`${id}:mp:${k}`) < PARTY_ELITE_CHANCE && !elite && eligible) elite = true;
      else extras++;
    }
    return { elite, extras };
  }
  // Grow every group on `entry` to `players` (a number or per-group resolver,
  // sticky). Returns the NEW creatures to add (shared-marked, minus `caught`;
  // ids `${group}_${n}` continuing the numbering) and the base members upgraded
  // to elite in place.
  function scaleEncounters(entry, players, caught) {
    const added = [], upgraded = [];
    for (const g of entry?._encounterGroups || []) {
      const size = typeof players === 'function' ? players(g) : players;
      if (!Number.isInteger(size) || !(size > g.players)) continue;
      g.players = size;
      let want;
      if (g.count >= 2) want = partySize(g.id, g.count, size) - g.count;
      else {
        const base = (entry.creatures || []).find(c => c.id === `${g.id}_0`);
        const draws = singleDraws(g.id, g.baseKind, size);
        want = draws.extras;
        if (draws.elite && !g.elite) {
          g.elite = true;
          if (base && !base.shiny && !caught?.has(base.id)) { upgradeElite(base); upgraded.push(base); }
        }
      }
      for (let n = g.count + g.extras; n < g.count + want; n++) {
        g.extras++;
        const c = typeof g.extra === 'function' ? g.extra(n) : scaleDensityEncounter(entry, g, n);
        if (!c) continue;
        if (caught?.has(c.id)) continue;
        added.push(root.EnemySpawns.markShared(c));
      }
    }
    return { added, upgraded };
  }
  // The world's elite, granted: the shiny flag and the rank its id rolls
  // (worldgen.js makeCreature's own roll), its wounds kept as a share.
  function upgradeElite(c) {
    const C = root.Combat;
    const before = C.maxHp(c), hp = c._hp;
    c.shiny = true;
    const rank = C.rollEliteRank(c.kind, c.id);
    if (rank) c.eliteRank = rank;
    if (Number.isFinite(hp)) c._hp = Math.max(1, Math.round(hp * C.maxHp(c) / before));
  }
  function buildingKinds(entry, cand) {
    const castle = cand.tier === 12 && root.CastleStyles?.get(cand.key);
    if (CASTLE_FAMILIES[castle?.id]) return CASTLE_FAMILIES[castle.id];
    const N = entry.cellsPerEdge, cellM = entry.tileEdgeM / N;
    const cx = Number.isFinite(cand.ix) ? cand.ix : Math.floor(cand.lx / cellM);
    const cy = Number.isFinite(cand.iy) ? cand.iy : Math.floor(cand.ly / cellM);
    const theme = variantAt(entry, cx, cy) || cand.variant;
    if (theme) return BUILDING_FAMILIES[theme] || null;
    // Frontage may sit outside its street's narrow visual band. Read the
    // nearest authored street mark around the building footprint, once when
    // its garrison wakes, rather than rerolling a second local theme.
    const marks = entry.streetMarks || entry.streetDress?.marks;
    if (!marks) return null;
    const radius = Math.min(12, Math.ceil(Math.max(cand.halfW || 0, cand.halfH || 0) / cellM) + 3);
    let nearest = null;
    root.WorldGen.boxCells(N, N, cx, cy, radius, (x, y, i) => {
      const row = root.StreetVariants?.variantByCode(marks[i]);
      if (!row || !BUILDING_FAMILIES[row.id]) return;
      const distance = (x - cx) ** 2 + (y - cy) ** 2;
      if (!nearest || distance < nearest.distance) nearest = { distance, kinds: BUILDING_FAMILIES[row.id] };
    });
    return nearest?.kinds || null;
  }
  // Finite optional surface sites — a wetland's HUNGRY MARSH, a rock
  // outcrop's ORC STRONGHOLD: one owner per sub-tile block, each a LAIR
  // CANDIDATE (entry.streetLairs — the barricade's lane: { tier, sid, lx, ly })
  // whose garrison is its GROUPS row (lairs.js HABITAT_TIER_GUARDS: marsh /
  // stronghold), so it shares the garrison lifecycle — the wake ring, the
  // mode's guard cap, the kerb-aware seat rule, the quiet home and the safe
  // area — instead of seating its own. The sites are recorded on the entry
  // (variantAt reads their theme by radius). No rewards or background
  // objects are added. Returns the candidates; a caller that hands in the
  // entry's streetLairs list gets them pushed there too.
  const HABITAT_TIER = { hungry_marsh: 'habitat_marsh', orc_stronghold: 'habitat_stronghold' };
  function habitatLairs(entry, tx, ty) {
    const WG = root.WorldGen, N = entry.cellsPerEdge, grid = entry.baseGrid || entry.grid;
    const cellM = entry.tileEdgeM / N, sites = [], lairs = [];
    for (let by = 0; by < 4; by++) for (let bx = 0; bx < 4; bx++) {
      const id = WG.cellId('habitat_surface', tx, ty, bx, by);
      if (unit(id + ':present') >= .18) continue;
      const cx = Math.floor((bx + .5) * N / 4), cy = Math.floor((by + .5) * N / 4);
      const land = root.Zones?.landAt ? root.Zones.landAt(grid, entry.zone?.under, cy * N + cx) : grid[cy * N + cx];
      const theme = land === WG.T.WETLAND ? 'hungry_marsh' : land === WG.T.ROCK ? 'orc_stronghold' : null;
      if (!theme || WG.variantOwnerAt(entry, cy * N + cx)) continue;
      sites.push({ id, theme, cx, cy, radiusCells: 7 });
      lairs.push({ tier: HABITAT_TIER[theme], sid: id, lx: (cx + .5) * cellM, ly: (cy + .5) * cellM });
    }
    entry.habitatSites = sites;
    if (Array.isArray(entry.streetLairs)) entry.streetLairs.push(...lairs);
    return lairs;
  }
  // Roost habitats retain one dragon chamber seat. L7's dragon habitat
  // instead uses the ordinary ambient budget and has no extra roost seats.
  // Jittered habitat centres own seats, even when their territory crosses a
  // tile seam. Missing space means no roost; another tile never retries it.
  // The caller filters saved defeats/live edits AFTER reserving this seat.
  function caveSites(entry, tx, ty, depth, occupied) {
    if (depth < root.EnemyRoster.get('red_dragon').cave.minDepth) return [];
    const WG = root.WorldGen, N = entry.cellsPerEdge;
    const grid = entry.baseGrid || entry.grid, cellM = entry.tileEdgeM / N;
    const objects = (entry.genObjects || entry.objects || []).filter(o => !o._synthetic);
    const stairs = objects.filter(o => o.kind === 'staircase').map(o => ({
      x: (o.x - tx * entry.tileEdgeM) / cellM - .5,
      y: (o.y - ty * entry.tileEdgeM) / cellM - .5,
    }));
    const opts = { roadMask: null, spawnWhy: entry.spawnWhy, gameplayTiers: entry.gameplayTiers, occupied, pois: [] }, out = [];
    const cls = root.creatureSpawnClass?.('red_dragon') || 'enemy';
    for (let by = 0; by < EXT / REGION; by++) for (let bx = 0; bx < EXT / REGION; bx++) {
      const rx = tx * EXT / REGION + bx, ry = ty * EXT / REGION + by;
      const regionId = `habitat_${depth}_${rx}_${ry}`;
      const gx = (rx + .2 + unit(regionId + ':x') * .6) * REGION;
      const gy = (ry + .2 + unit(regionId + ':y') * .6) * REGION;
      const cx = Math.floor((gx - tx * EXT) * N / EXT);
      const cy = Math.floor((gy - ty * EXT) * N / EXT);
      const habitat = caveAt(entry, tx, ty, cx, cy, depth);
      if (habitat.id !== regionId || habitat.theme !== 'roost') continue;
      const candidates = [];
      for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
        candidates.push({ x: cx + dx, y: cy + dy, distance: dx * dx + dy * dy });
      }
      candidates.sort((a, b) => a.distance - b.distance || a.y - b.y || a.x - b.x);
      for (const { x, y } of candidates) {
        if (x < 1 || y < 1 || x >= N - 1 || y >= N - 1) continue;
        if (caveAt(entry, tx, ty, x, y, depth).id !== regionId) continue;
        if (stairs.some(s => Math.hypot(x - s.x, y - s.y) < 5)) continue;
        // Room: the whole 3 × 3 is open cave floor.
        if (WG.boxCells(N, N, x, y, 1, (nx, ny, i) => grid[i] !== WG.T.CAVE_FLOOR
          || !WG.isSpawnCell(grid, N, N, nx, ny, opts, cls))) continue;
        out.push(seatCreature(entry, tx, ty, x, y, 'red_dragon', `dragon_roost_${depth}_${rx}_${ry}`, (wx, wy) => ({
          _cave: true, habitat: 'roost', _habitatRegion: regionId,
          homeX: wx, homeY: wy, shiny: false,
        }), occupied));
        break;
      }
    }
    return out;
  }
  root.EnemyHabitats = { FAMILIES, FAMILY_WEIGHTS, THEME_BANDS, BUILDING_FAMILIES, CASTLE_FAMILIES, SURFACE_FAMILIES, HABITAT_TIER,
    unit, caveAt, surfaceAt, shoreWater, surfaceSeat, scaleDensityEncounter, registerDensityEncounter, variantAt,
    PARTY_GROWTH, PARTY_ELITE_CHANCE, partySize, singleDraws, scaleEncounters, groupsOf, emergesFromGround, buildingKinds, habitatLairs, caveSites,
    PROVOKED_ONLY, provokedOnly, unprovoked, zoneAnchorAt, provokeZone };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.EnemyHabitats;
})(typeof window !== 'undefined' ? window : globalThis);
