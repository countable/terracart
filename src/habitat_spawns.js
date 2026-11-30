// Surface populations belong to their landcover or winning authored variant.
// Species rates apply to eligible cells of the most-specific owner.
(function (root) {
  'use strict';
  // Shoreline-length fauna still scales by FAUNA_DENSITY via faunaCount.
  const FAUNA_DENSITY = 0.7;
  const faunaCount = count => Math.round(count * FAUNA_DENSITY);
  const FAUNA_SPACING_CELLS = 3;
  // Terrain enemies roll at 1.5x their base table rate in both modes (owner, Nov 2026).
  const LAND_ENEMY_MUL = 1.5;
  // One shared field for all species and habitat owners. Capped clearance
  // makes each candidate lookup constant-time, even on a crowded shore.
  function faunaSpacing(N, indices = []) {
    const clearance = new Uint8Array(N * N).fill(FAUNA_SPACING_CELLS);
    function add(index) {
      if (index < 0 || index >= N * N) return;
      const cx = index % N, cy = Math.floor(index / N), radius = FAUNA_SPACING_CELLS - 1;
      for (let y = Math.max(0, cy - radius); y <= Math.min(N - 1, cy + radius); y++) {
        for (let x = Math.max(0, cx - radius); x <= Math.min(N - 1, cx + radius); x++) {
          const i = y * N + x;
          clearance[i] = Math.min(clearance[i], Math.max(Math.abs(x - cx), Math.abs(y - cy)));
        }
      }
    }
    for (const index of indices) add(index);
    return { add, clearance: index => clearance[index] ?? 0 };
  }
  // FAUNA RESERVE (Difficulty faunaCountMul — Casual doubles the peaceful
  // animals): rolled for every mode, seated LAST without claiming any seat
  // another population could use, so the shared world is unchanged; only a
  // mode whose share covers a reserve animal's roll keeps it
  // (scene_creatures.js _habitatPopulationVisible).
  const maxFaunaMul = () => Math.max(1, ...Object.values(root.Difficulty?.PROFILES || {})
    .map(p => p.faunaCountMul || 1));
  function faunaReserveVisible(creature, modeProfile) {
    if (!creature?._faunaReserve) return true;
    const spare = maxFaunaMul() - 1;
    const share = spare > 0 ? ((modeProfile?.faunaCountMul || 1) - 1) / spare : 0;
    return root.EnemySpawns.roll(creature.id + ':fauna') < share;
  }
  function reserveVisible(creature, modeProfile) {
    return faunaReserveVisible(creature, modeProfile);
  }
  const HAUNTED_LAND = new Set(['GRASS', 'FOREST', 'ROCK', 'SAND', 'RESIDENTIAL',
    'COMMERCIAL', 'INDUSTRIAL', 'WETLAND', 'ORCHARD']);
  const HAUNTED_VARIANTS = new Set(['ordered_graves', 'overgrown_graves', 'silent_circle', 'black_ring']);
  const landCache = new Map(), variantCache = new Map(), roadCache = new Map();
  const nameOf = type => root.SpawnPipeline.terrainName(type);
  // Finalise nearby slot keys so sequential ordinals do not select long
  // runs of the same species or neighbouring seats.
  const unit = key => u01(avalanche32(root.EnemySpawns.hash('habitat|' + key)));
  function pick(rows, value, weight) {
    return weightedPickAt(rows, weight, value);
  }
  function landProfile(type) {
    const name = nameOf(type);
    if (!name || !DENSITY_ROWS['Terrain:' + name]?.some(row => row.category === 'fauna')) return null;
    if (!landCache.has(name)) landCache.set(name, Object.freeze({ id: name, owner: 'land', haunting: HAUNTED_LAND.has(name) }));
    return landCache.get(name);
  }
  function shoreProfile(type) {
    const name = nameOf(type), base = landProfile(type);
    if (!base && name !== 'WATER') return null;
    const key = `${name}:shore`;
    if (!landCache.has(key)) landCache.set(key, Object.freeze({ id: key, owner: 'land', haunting: !!base?.haunting }));
    return landCache.get(key);
  }
  function variantProfile(id, kind) {
    kind ||= root.ZoneVariants?.byId(id)?.zone;
    const key = `${kind || ''}:${id}`;
    if (!variantCache.has(key)) variantCache.set(key, Object.freeze({ id, owner: 'zone', kind, haunting: HAUNTED_VARIANTS.has(id) }));
    return variantCache.get(key);
  }
  function roadProfile(id) {
    const row = root.StreetVariants?.VARIANT_BY_ID?.[id];
    if (!row || row.size === 'path') return null;
    if (!roadCache.has(id)) roadCache.set(id, Object.freeze({ id, owner: 'road',
      habitatEnemies: row.habitatEnemies, haunting: row.haunting === true || id === 'pilgrim' }));
    return roadCache.get(id);
  }
  function resolve(entry, index) {
    const grid = entry?.baseGrid || entry?.grid;
    const liveDiscard = (entry?.depth || 0) === 0 && !entry?._homeVariantGenerating && entry?.variantDiscarded?.[index];
    const type = liveDiscard ? (entry.grid?.[index] ?? grid?.[index]) : grid?.[index];
    if (type == null || index < 0 || index >= grid.length) return { key: null, profile: null, type };
    const coverage = entry.zone?.coverage || entry.zone?.idx;
    const owner = root.WorldGen.variantOwnerAt(entry, index);
    if (owner === 'home') return { key: 'home', profile: null, type, variant: 'home' };
    if (owner === 'zone') {
      const slot = coverage?.[index], anchor = root.WorldGen.zoneAnchorAt(entry, index);
      if (!anchor) return { key: null, profile: null, type };
      const variant = anchor.variant || root.ZoneVariants?.pick?.(anchor)?.id
        || root.ZoneVariants?.forKind(anchor.kind)?.[0]?.id;
      const identity = anchor.key != null ? `${anchor.kind}|${anchor.key}`
        : anchor.id != null ? `${anchor.kind}|${anchor.id}`
          : Number.isFinite(anchor.gx) && Number.isFinite(anchor.gy)
            ? `${anchor.kind}|${anchor.gx}|${anchor.gy}`
            : `${anchor.kind}|cell:${coverage.indexOf(slot)}`;
      return { key: `zone:${identity}`, profile: variantProfile(variant, anchor.kind), type, zoneSlot: slot, variant };
    }
    if (owner === 'road') {
      // Marks name the winning road profile. The full corridor reserves gaps
      // between marks too, so consult nearby marks without falling back to land.
      const marks = entry.streetMarks || entry.streetDress?.marks, N = entry.cellsPerEdge;
      const codes = entry.streetAreaVariants || entry.streetArea?.variants;
      let row = root.StreetVariants?.variantByCode(codes ? codes[index] : marks?.[index]);
      if (!codes && !row && marks) {
        const cx = index % N, cy = Math.floor(index / N);
        let distance = Infinity;
        for (let y = Math.max(0, cy - 12); y <= Math.min(N - 1, cy + 12); y++) {
          for (let x = Math.max(0, cx - 12); x <= Math.min(N - 1, cx + 12); x++) {
            const candidate = root.StreetVariants.variantByCode(marks[y * N + x]);
            const d = (x - cx) ** 2 + (y - cy) ** 2;
            if (candidate && d < distance) { distance = d; row = candidate; }
          }
        }
      }
      return { key: row ? `street:${row.id}` : null, profile: row ? roadProfile(row.id) : null,
        type, variant: row?.id };
    }
    if (owner) return { key: null, profile: null, type };
    const beach = !!entry.scenic?.shore?.mask?.[index];
    const profile = beach ? shoreProfile(type) : landProfile(type);
    return { key: profile ? `land:${root.WorldGen.T[nameOf(type)]}${beach ? ':shore' : ''}` : null,
      profile, type, beach };
  }
  function allows(kind, type, profile) {
    const name = nameOf(type);
    if (kind === 'cat' && name === 'WASTELAND') return false;
    if (kind === 'deer') return name === 'FOREST' || name === 'RESIDENTIAL';
    if (kind === 'butterfly' && (name === 'FOREST' || name === 'ORCHARD')) return false;
    // Crows are the open country's corvid (GRASS; a park is always a Nexus,
    // so the grove profiles carry them there); ravens are the houses'.
    if (kind === 'crow') return name === 'GRASS' || name === 'PARK' || name === 'GROVE'
      || ((profile?.owner === 'road' || (profile?.owner === 'zone' && profile.kind === 'grove'))
        && faunaRows(profile).some(row => row.kind === kind));
    if (kind === 'raven') return name === 'RESIDENTIAL';
    return root.BiomeProfiles?.faunaAllows(kind, type) ?? true;
  }
  function keyOrder(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
  function counts(requested = 0) { return { requested, placed: 0, shortfall: requested }; }
  // Candidates per 1,000 eligible cells, one independent row per species.
  // No tile allowance or normalization against other owners.
  // Approved zone tuning: explicit rates are expected individuals per 1,000
  // eligible cells. Rare signatures are already final rates, not multipliers.
  const DENSITY_ROWS = Object.freeze({
    "Terrain:GRASS": Object.freeze([{"kind":"chicken","category":"fauna","per1000":3.195652173913043},{"kind":"cow","category":"fauna","per1000":2.556521739130435},{"kind":"butterfly","category":"fauna","per1000":2.556521739130435},{"kind":"rabbit","category":"fauna","per1000":1.9173913043478261},{"kind":"crow","category":"fauna","per1000":1.2782608695652176},{"kind":"horse","category":"fauna","per1000":0.2556521739130435},{"kind":"slime","category":"enemy","per1000":0.9527777777777778,"signature":true},{"kind":"snake","category":"enemy","per1000":0.19055555555555556},{"kind":"plant","category":"enemy","per1000":2.2866666666666666},{"kind":"sheep","category":"fauna","per1000":2}]),
    "Terrain:RESIDENTIAL": Object.freeze([{"kind":"cat","category":"fauna","per1000":2.52},{"kind":"dog","category":"fauna","per1000":2.52},{"kind":"chicken","category":"fauna","per1000":1.8900000000000001},{"kind":"deer","category":"fauna","per1000":1.26},{"kind":"cow","category":"fauna","per1000":0.315},{"kind":"raven","category":"fauna","per1000":0.315},{"kind":"zombie","category":"enemy","per1000":0.6125},{"kind":"thief","category":"enemy","per1000":0.6125,"signature":true},{"kind":"ogre","category":"enemy","per1000":1.225}]),
    "Terrain:FOREST": Object.freeze([{"kind":"deer","category":"fauna","per1000":7.056000000000001},{"kind":"rabbit","category":"fauna","per1000":3.5280000000000005},{"kind":"dog","category":"fauna","per1000":1.1760000000000002},{"kind":"spider","category":"enemy","per1000":0.588},{"kind":"plant","category":"enemy","per1000":2.352},{"kind":"boar","category":"enemy","per1000":0.588,"signature":true},{"kind":"giant_bear","category":"enemy","per1000":2.352}]),
    "Terrain:FARMLAND": Object.freeze([{"kind":"chicken","category":"fauna","per1000":6.300000000000001},{"kind":"cow","category":"fauna","per1000":5.25},{"kind":"rabbit","category":"fauna","per1000":2.1},{"kind":"horse","category":"fauna","per1000":1.05},{"kind":"snake","category":"enemy","per1000":0.6533333333333333,"signature":true},{"kind":"farmer_goblin","category":"enemy","per1000":1.3066666666666666}]),
    "Terrain:WASTELAND": Object.freeze([{"kind":"dog","category":"fauna","per1000":3.6750000000000003},{"kind":"rabbit","category":"fauna","per1000":1.4700000000000002},{"kind":"chicken","category":"fauna","per1000":0.7350000000000001},{"kind":"ash_zombie","category":"enemy","per1000":0.5,"signature":true,"time":"night"}]),
    "Terrain:PARK": Object.freeze([{"kind":"butterfly","category":"fauna","per1000":5.88},{"kind":"rabbit","category":"fauna","per1000":4.704000000000001},{"kind":"crow","category":"fauna","per1000":3.5279999999999996},{"kind":"chicken","category":"fauna","per1000":2.3520000000000003},{"kind":"cat","category":"fauna","per1000":1.1760000000000002},{"kind":"plant","category":"enemy","per1000":0.5,"signature":true}]),
    "Terrain:GROVE": Object.freeze([{"kind":"butterfly","category":"fauna","per1000":5.25},{"kind":"rabbit","category":"fauna","per1000":4.2},{"kind":"crow","category":"fauna","per1000":3.1500000000000004},{"kind":"chicken","category":"fauna","per1000":2.1},{"kind":"treant","category":"enemy","per1000":0.5,"signature":true}]),
    "Terrain:WETLAND": Object.freeze([{"kind":"butterfly","category":"fauna","per1000":5.88},{"kind":"rabbit","category":"fauna","per1000":1.96},{"kind":"dog","category":"fauna","per1000":0.98},{"kind":"slime","category":"enemy","per1000":0.735},{"kind":"spider","category":"enemy","per1000":0.294},{"kind":"snake","category":"enemy","per1000":0.147},{"kind":"zombie","category":"enemy","per1000":2.352},{"kind":"golden_slime","category":"enemy","per1000":2.352,"signature":true},{"kind":"pig","category":"fauna","per1000":2}]),
    "Terrain:ORCHARD": Object.freeze([{"kind":"chicken","category":"fauna","per1000":7.3500000000000005},{"kind":"rabbit","category":"fauna","per1000":5.5125},{"kind":"dog","category":"fauna","per1000":1.8375000000000001},{"kind":"farmer_goblin","category":"enemy","per1000":2.9399999999999995,"signature":true}]),
    "Terrain:ROCK": Object.freeze([{"kind":"rabbit","category":"fauna","per1000":2.646},{"kind":"dog","category":"fauna","per1000":1.7639999999999998},{"kind":"skeleton","category":"enemy","per1000":3.43},{"kind":"skeleton_soldier","category":"enemy","per1000":3.43,"signature":true}]),
    "Terrain:SAND": Object.freeze([{"kind":"rabbit","category":"fauna","per1000":2.94},{"kind":"dog","category":"fauna","per1000":1.47},{"kind":"giant_crab","category":"enemy","per1000":0.5,"signature":true}]),
    "Terrain:SCHOOL": Object.freeze([{"kind":"chicken","category":"fauna","per1000":3.5280000000000005},{"kind":"butterfly","category":"fauna","per1000":3.5280000000000005},{"kind":"cat","category":"fauna","per1000":2.3520000000000003},{"kind":"rabbit","category":"fauna","per1000":2.3520000000000003},{"kind":"goblin_runt","category":"enemy","per1000":0.5,"signature":true}]),
    "Terrain:COMMERCIAL": Object.freeze([{"kind":"cat","category":"fauna","per1000":3.3600000000000003},{"kind":"dog","category":"fauna","per1000":2.5200000000000005},{"kind":"goblin","category":"enemy","per1000":0.5880000000000001,"signature":true},{"kind":"goblin_archer","category":"enemy","per1000":0.196},{"kind":"thief","category":"enemy","per1000":0.49000000000000005},{"kind":"club_goblin","category":"enemy","per1000":0.49000000000000005},{"kind":"sword_spirit","category":"enemy","per1000":0.196}]),
    "Terrain:INDUSTRIAL": Object.freeze([{"kind":"dog","category":"fauna","per1000":3.5279999999999996},{"kind":"rabbit","category":"fauna","per1000":0.8819999999999999},{"kind":"zombie","category":"enemy","per1000":2.45},{"kind":"marsh_zombie","category":"enemy","per1000":1.6333333333333335,"signature":true,"time":"night"},{"kind":"ash_zombie","category":"enemy","per1000":0.8166666666666668}]),
    "Terrain:PLAYGROUND": Object.freeze([{"kind":"butterfly","category":"fauna","per1000":7.3500000000000005},{"kind":"rabbit","category":"fauna","per1000":5.5125},{"kind":"cat","category":"fauna","per1000":1.8375000000000001},{"kind":"mini_slime","category":"enemy","per1000":0.5,"signature":true}]),
    "Terrain:PITCH": Object.freeze([{"kind":"rabbit","category":"fauna","per1000":5.880000000000001},{"kind":"butterfly","category":"fauna","per1000":4.41},{"kind":"cow","category":"fauna","per1000":1.4700000000000002},{"kind":"goblin_runt","category":"enemy","per1000":0.5,"signature":true}]),
    "Terrain:CHURCHYARD": Object.freeze([{"kind":"rabbit","category":"fauna","per1000":4.41},{"kind":"cat","category":"fauna","per1000":1.4700000000000002},{"kind":"ghost","category":"enemy","per1000":0.5,"signature":true,"time":"night"}]),
    "Terrain:TAR_YARD": Object.freeze([{"kind":"dog","category":"fauna","per1000":3.3075},{"kind":"rabbit","category":"fauna","per1000":1.1025},{"kind":"fire_slime","category":"enemy","per1000":0.5,"signature":true}]),
    "Nexus:meadow": Object.freeze([{"kind":"rabbit","category":"fauna","per1000":8.25},{"kind":"butterfly","category":"fauna","per1000":8.25},{"kind":"slime","category":"enemy","per1000":6.041666666666667,"signature":true},{"kind":"plant","category":"enemy","per1000":6.041666666666667}]),
    "Nexus:mushroom_grove": Object.freeze([{"kind":"crow","category":"fauna","per1000":9.9},{"kind":"butterfly","category":"fauna","per1000":6.6000000000000005},{"kind":"mushroom_monster","category":"enemy","per1000":33.333333333333336,"signature":true}]),
    "Nexus:orchard": Object.freeze([{"kind":"chicken","category":"fauna","per1000":12.375},{"kind":"dog","category":"fauna","per1000":4.125},{"kind":"farmer_goblin","category":"enemy","per1000":6.041666666666667,"signature":true},{"kind":"club_goblin","category":"enemy","per1000":6.041666666666667}]),
    "Nexus:formal_garden": Object.freeze([{"kind":"butterfly","category":"fauna","per1000":13.200000000000001},{"kind":"cat","category":"fauna","per1000":3.3000000000000003},{"kind":"slime","category":"enemy","per1000":6.041666666666667},{"kind":"plant","category":"enemy","per1000":6.041666666666667,"signature":true}]),
    "Nexus:hedge_garden": Object.freeze([{"kind":"rabbit","category":"fauna","per1000":13.200000000000001},{"kind":"cat","category":"fauna","per1000":3.3000000000000003},{"kind":"plant","category":"enemy","per1000":6.041666666666667},{"kind":"spider","category":"enemy","per1000":6.041666666666667,"signature":true}]),
    "Nexus:ancient_grove": Object.freeze([{"kind":"crow","category":"fauna","per1000":16.5},{"kind":"treant","category":"enemy","per1000":4.027777777777778,"signature":true},{"kind":"spider","category":"enemy","per1000":4.027777777777778},{"kind":"giant_bear","category":"enemy","per1000":4.027777777777778}]),
    "Nexus:sacred_grove": Object.freeze([{"kind":"butterfly","category":"fauna","per1000":16.5},{"kind":"dryad","category":"enemy","per1000":0.5,"signature":true}]),
    "Nexus:stone_garden": Object.freeze([{"kind":"cat","category":"fauna","per1000":16.5},{"kind":"slime","category":"enemy","per1000":6.041666666666667},{"kind":"skeleton","category":"enemy","per1000":6.041666666666667,"signature":true}]),
    "Nexus:ordered_graves": Object.freeze([{"kind":"cat","category":"fauna","per1000":16.5},{"kind":"zombie","category":"enemy","per1000":4.027777777777778},{"kind":"skeleton","category":"enemy","per1000":4.027777777777778},{"kind":"skeleton_soldier","category":"enemy","per1000":4.027777777777778,"signature":true}]),
    "Nexus:overgrown_graves": Object.freeze([{"kind":"butterfly","category":"fauna","per1000":16.5},{"kind":"zombie","category":"enemy","per1000":4.027777777777778,"signature":true,"time":"night"},{"kind":"spider","category":"enemy","per1000":4.027777777777778},{"kind":"skeleton","category":"enemy","per1000":4.027777777777778}]),
    "Nexus:broken_masonry": Object.freeze([{"kind":"dog","category":"fauna","per1000":16.5},{"kind":"club_goblin","category":"enemy","per1000":12.083333333333334,"signature":true}]),
    "Nexus:silent_circle": Object.freeze([{"kind":"cat","category":"fauna","per1000":16.5},{"kind":"skeleton","category":"enemy","per1000":6.041666666666667,"signature":true},{"kind":"skeleton_soldier","category":"enemy","per1000":6.041666666666667}]),
    "Nexus:flint_field": Object.freeze([{"kind":"dog","category":"fauna","per1000":16.5},{"kind":"club_goblin","category":"enemy","per1000":12.083333333333334,"signature":true}]),
    "Nexus:broken_depot": Object.freeze([{"kind":"dog","category":"fauna","per1000":16.5},{"kind":"skeleton","category":"enemy","per1000":6.041666666666667,"signature":true},{"kind":"club_goblin","category":"enemy","per1000":6.041666666666667}]),
    "Nexus:seep": Object.freeze([{"kind":"butterfly","category":"fauna","per1000":16.5},{"kind":"slime","category":"enemy","per1000":4.027777777777778},{"kind":"plant","category":"enemy","per1000":4.027777777777778},{"kind":"golden_slime","category":"enemy","per1000":4.027777777777778,"signature":true}]),
    "Nexus:work_yard": Object.freeze([{"kind":"dog","category":"fauna","per1000":12.375},{"kind":"chicken","category":"fauna","per1000":4.125},{"kind":"club_goblin","category":"enemy","per1000":12.083333333333334,"signature":true}]),
    "Nexus:black_ring": Object.freeze([{"kind":"dog","category":"fauna","per1000":16.5},{"kind":"skeleton","category":"enemy","per1000":6.041666666666667},{"kind":"skeleton_soldier","category":"enemy","per1000":6.041666666666667,"signature":true}]),
    "Nexus:quarry-abandoned": Object.freeze([{"kind":"rabbit","category":"fauna","per1000":9.0},{"kind":"cave_slime","category":"enemy","per1000":0.5,"signature":true}]),
    "Nexus:quarry-strip-mine": Object.freeze([{"kind":"dog","category":"fauna","per1000":9.0},{"kind":"goblin","category":"enemy","per1000":0.5,"signature":true},{"kind":"horned_sheep","category":"enemy","per1000":3}]),
    "Nexus:quarry-stronghold": Object.freeze([{"kind":"dog","category":"fauna","per1000":9.0},{"kind":"spear_goblin","category":"enemy","per1000":0.5,"signature":true}]),
    "Nexus:spooky_woods": Object.freeze([{"kind":"crow","category":"fauna","per1000":16.5}]),
    "Roads and paths:hedgerow": Object.freeze([{"kind":"rabbit","category":"fauna","per1000":7.5}]),
    "Roads and paths:overgrown": Object.freeze([{"kind":"rabbit","category":"fauna","per1000":7.5},{"kind":"butterfly","category":"fauna","per1000":7.5}]),
    "Roads and paths:orchard": Object.freeze([{"kind":"rabbit","category":"fauna","per1000":7.5}]),
    "Roads and paths:pilgrim": Object.freeze([{"kind":"crow","category":"fauna","per1000":7.5},{"kind":"sword_spirit","category":"enemy","per1000":0.5,"signature":true}]),
    "Roads and paths:toadstool": Object.freeze([{"kind":"butterfly","category":"fauna","per1000":7.5},{"kind":"mushroom_monster","category":"enemy","per1000":0.5,"signature":true}]),
    "Roads and paths:berry": Object.freeze([{"kind":"rabbit","category":"fauna","per1000":7.5}]),
    "Nexus:pirate_cove": Object.freeze([{"kind":"pirate_grunt","category":"enemy","per1000":12.083333333333334,"signature":true}]),
    "Nexus:mystic_reef": Object.freeze([{"kind":"giant_crab","category":"enemy","per1000":6.041666666666667},{"kind":"jellyfish","category":"enemy","per1000":6.041666666666667,"signature":true}]),
    "Nexus:shellwater_strand": Object.freeze([{"kind":"giant_crab","category":"enemy","per1000":6.041666666666667,"signature":true},{"kind":"jellyfish","category":"enemy","per1000":6.041666666666667}]),
    "Terrain:ROCKY_GROUND": Object.freeze([{"kind":"sand_skeleton","category":"enemy","per1000":0.5,"signature":true}]),
    "Terrain:GOLF": Object.freeze([{"kind":"slime","category":"enemy","per1000":0.5,"signature":true}]),
    "Terrain:WATER": Object.freeze([{"kind":"jellyfish","category":"enemy","per1000":0.5,"signature":true}]),
    "Terrain:PIER": Object.freeze([{"kind":"pirate_grunt","category":"enemy","per1000":0.5,"signature":true}]),
    "Park character:park_character_meadow": Object.freeze([{"kind":"slime","category":"enemy","per1000":0.5,"signature":true}]),
    "Park character:park_character_wooded": Object.freeze([{"kind":"boar","category":"enemy","per1000":0.5,"signature":true}]),
    "Park character:park_character_formal": Object.freeze([{"kind":"plant","category":"enemy","per1000":0.5,"signature":true}]),
    "Park character:park_character_common": Object.freeze([{"kind":"goblin_runt","category":"enemy","per1000":0.5,"signature":true}]),
    "Nexus:marine_meadow": Object.freeze([{"kind":"crab","category":"enemy","per1000":0.5,"signature":true}]),
    "Nexus:quarry-crater": Object.freeze([{"kind":"wurm","category":"enemy","per1000":0.5,"signature":true}]),
    "Roads and paths:lantern": Object.freeze([{"kind":"cat","category":"fauna","per1000":16},{"kind":"ghost","category":"enemy","per1000":0.5,"signature":true,"time":"night"}]),
    "Roads and paths:barricade": Object.freeze([{"kind":"dog","category":"fauna","per1000":14},{"kind":"spear_goblin","category":"enemy","per1000":0.5,"signature":true},{"kind":"goblin_runt","category":"enemy","per1000":0.5}]),
    "Roads and paths:greenway": Object.freeze([{"kind":"rabbit","category":"fauna","per1000":14},{"kind":"butterfly","category":"fauna","per1000":6},{"kind":"moss_slime","category":"enemy","per1000":0.5,"signature":true}]),
    "Roads and paths:parkpath": Object.freeze([{"kind":"plant","category":"enemy","per1000":0.5,"signature":true}]),
    "Roads and paths:snare": Object.freeze([{"kind":"goblin_trapper","category":"enemy","per1000":0.5,"signature":true},{"kind":"goblin_runt","category":"enemy","per1000":0.5}]),
    "Roads and paths:goblin_gang": Object.freeze([{"kind":"goblin_runt","category":"enemy","per1000":0.5,"signature":true}]),
    "Roads and paths:thorny": Object.freeze([{"kind":"plant","category":"enemy","per1000":0.5,"signature":true}]),
    "Roads and paths:golden_path": Object.freeze([{"kind":"golden_slime","category":"enemy","per1000":0.5,"signature":true}]),
    "Roads and paths:slime_trail": Object.freeze([{"kind":"split_slime","category":"enemy","per1000":0.5,"signature":true}]),
    "Roads and paths:poison_path": Object.freeze([{"kind":"purple_slime","category":"enemy","per1000":0.5,"signature":true}]),
    "Roads and paths:fire_path": Object.freeze([{"kind":"fire_slime","category":"enemy","per1000":0.5,"signature":true}]),
    "Roads and paths:paralysis_path": Object.freeze([{"kind":"spider","category":"enemy","per1000":0.5,"signature":true}]),
    "Roads and paths:confusion_path": Object.freeze([{"kind":"pink_ghost","category":"enemy","per1000":0.5,"signature":true,"time":"night"}]),
    "Roads and paths:pottery": Object.freeze([{"kind":"snake","category":"enemy","per1000":0.5,"signature":true}]),
    "Roads and paths:trade": Object.freeze([{"kind":"thief","category":"enemy","per1000":0.5,"signature":true}]),
    "Roads and paths:rocky_path": Object.freeze([{"kind":"rabbit","category":"fauna","per1000":10},{"kind":"dog","category":"fauna","per1000":6},{"kind":"sand_skeleton","category":"enemy","per1000":0.5,"signature":true}]),
    "Roads and paths:grassy_lane": Object.freeze([{"kind":"rabbit","category":"fauna","per1000":10},{"kind":"butterfly","category":"fauna","per1000":6},{"kind":"chicken","category":"fauna","per1000":5},{"kind":"snake","category":"enemy","per1000":0.5,"signature":true}]),
    "Roads and paths:old_growth_path": Object.freeze([{"kind":"deer","category":"fauna","per1000":10},{"kind":"rabbit","category":"fauna","per1000":8},{"kind":"treant","category":"enemy","per1000":0.5,"signature":true},{"kind":"owlbear","category":"enemy","per1000":0.5}]),
    "Roads and paths:haunted_forest_path": Object.freeze([{"kind":"crow","category":"fauna","per1000":16},{"kind":"ghost","category":"enemy","per1000":0.5,"signature":true,"time":"night"}]),
    // PATH-THEME ANIMALS (owner, Nov 2026: "more animals along paths
    // depending on variant", through this table rather than another spawner):
    // the fauna rows on lantern, barricade, greenway, berry_trail and the five
    // baseline themes. A theme with its own fauna row no longer borrows the
    // land's (densityRows), so these rates sit above the land rows they replace.
    "Roads and paths:berry_trail": Object.freeze([{"kind":"rabbit","category":"fauna","per1000":18}]),
    "Roads and paths:way_of_variety": Object.freeze([{"kind":"chicken","category":"fauna","per1000":8},{"kind":"rabbit","category":"fauna","per1000":6},{"kind":"butterfly","category":"fauna","per1000":5}]),
    "Roads and paths:causeway": Object.freeze([{"kind":"giant_crab","category":"enemy","per1000":0.5,"signature":true}]),
  });
  const SHORE_ENEMY_ROWS = Object.freeze([
    { kind: 'giant_crab', category: 'enemy', per1000: .98, beach: true },
  ]);
  function densityRows(owner, entry, index, shore = false) {
    const key = typeof owner === 'string' ? owner : owner?.key;
    let rows = DENSITY_ROWS[key] || [];
    // A ROAD THEME WITH NO ANIMALS LENDS ITS GROUND BACK (owner, Nov 2026:
    // "have the empty rows fall back"): its cells take the fauna rows of the
    // land underneath (the generated grid's own terrain), so the five
    // baseline themes no longer empty a town's verges of wildlife. Only
    // fauna, only roads; the theme's own enemy rows stand, and a theme with
    // any fauna row of its own keeps exactly those.
    if (key?.startsWith('Roads and paths:') && entry && index != null && !rows.some(row => row.category === 'fauna')) {
      const land = nameOf((entry.baseGrid || entry.grid)?.[index]);
      if (land) rows = rows.concat(densityRows('Terrain:' + land, entry, index).filter(row => row.category === 'fauna'));
    }
    // Park character replaces only the base park signature; it never adds a
    // second owner allowance, and cannot reach through Nexus/road ownership.
    if (key === 'Terrain:PARK' && entry && index != null) {
      const character = root.BiomeProfiles.PARK_CHARACTER_IDS[entry.parkCharacters?.[index] - 1];
      const replacement = character && DENSITY_ROWS['Park character:park_character_' + character];
      if (replacement) rows = rows.filter(row => !row.signature).concat(replacement);
    }
    if (key !== 'Terrain:SAND') return rows;
    // The signature applies to sand, while beach geometry adds the shoreline
    // density. Fold matching species into one roll to keep each ID unique.
    if (!(entry && index != null ? beachCell(entry, entry.baseGrid || entry.grid, entry.cellsPerEdge, index) : shore)) return rows;
    return SHORE_ENEMY_ROWS.reduce((out, shore) => {
      const match = out.findIndex(row => row.kind === shore.kind && row.category === shore.category);
      if (match < 0) return out.concat(shore);
      const copy = out.slice(); copy[match] = { ...out[match], per1000: out[match].per1000 + shore.per1000 };
      return copy;
    }, rows);
  }
  function enemyDeclaration(creature) {
    const key = creature?._spawnSource === 'zone-density' ? creature._spawnOwner
      : creature?._spawnSource === 'party-scaling' && creature._densityParent ? creature._densityOwner : null;
    if (!key) return null;
    let rows = DENSITY_ROWS[key] || [];
    if (key === 'Terrain:PARK' && creature._parkCharacter) {
      const character = root.BiomeProfiles.PARK_CHARACTER_IDS[creature._parkCharacter - 1];
      const replacement = DENSITY_ROWS['Park character:park_character_' + character];
      if (replacement) rows = rows.filter(row => !row.signature).concat(replacement);
    }
    const enemyRow = kind => rows.find(row => row.category === 'enemy' && row.kind === kind);
    return enemyRow(creature.kind) || enemyRow(creature._spawnRowKind) || null;
  }
  // Aquatic beach rows belong to water itself, never borrow a neighbouring
  // Nexus/road table. Require an actual adjacent residual sand beach.
  function beachCell(entry, grid, N, index) {
    if (grid[index] !== root.WorldGen.T.WATER) return !!entry.scenic?.shore?.mask?.[index];
    const x=index%N,y=Math.floor(index/N);
    return [[-1,0],[1,0],[0,-1],[0,1]].some(([dx,dy])=>{
      const nx=x+dx,ny=y+dy;if(nx<0||ny<0||nx>=N||ny>=N)return false;
      const i=ny*N+nx;
      return grid[i]===root.WorldGen.T.SAND && entry.scenic?.shore?.mask?.[i]
        && root.SpawnPipeline.ownerAt(entry,i)?.key==='Terrain:SAND';
    });
  }
  function profileKey(profile) {
    if (!profile) return null;
    return profile.owner === 'land' ? 'Terrain:' + profile.id.split(':')[0]
      : profile.owner === 'zone' ? 'Nexus:' + profile.id : 'Roads and paths:' + profile.id;
  }
  function faunaRows(profile) {
    return densityRows(profileKey(profile)).filter(row => row.category === 'fauna')
      .map(row => ({ kind: row.kind, weight: row.per1000 }));
  }
  function pickFauna(profile, id) { return pick(faunaRows(profile), unit(id + ':fauna'), row => row.weight)?.kind || null; }
  function enemyRows(profile, type, context) {
    return densityRows(profileKey(profile), null, null, context?.beach).filter(row => row.category === 'enemy' && (!row.beach || context?.beach))
      .map(row => root.EnemyRoster.get(row.kind)).filter(Boolean);
  }
  function enemyKind(profile, id, type, context) {
    const rows = densityRows(profileKey(profile)).filter(row => row.category === 'enemy' && (!row.beach || context?.beach));
    return pick(rows, unit(id + ':enemy'), row => row.per1000)?.kind || null;
  }
  // Rates describe individuals. Grouping changes their spatial distribution,
  // not the expected population: roll fewer anchors by the mean group size.
  const PACK_PROFILE = Object.freeze({ chance: .65, min: 2, max: 4, radiusCells: 3 });
  const ENEMY_PACKS = Object.freeze(Object.fromEntries([
    'rat', 'goblin', 'goblin_runt', 'goblin_archer', 'club_goblin', 'spear_goblin',
    'archer_goblin', 'goblin_trapper', 'farmer_goblin', 'bomb_goblin',
    'skeleton', 'skeleton_soldier', 'pirate_grunt', 'pirate_gunner',
  ].map(kind => [kind, PACK_PROFILE])));
  function packMean(kind) {
    const rule = ENEMY_PACKS[kind];
    return rule ? 1 - rule.chance + rule.chance * (rule.min + rule.max) / 2 : 1;
  }
  function packSize(kind, key) {
    const rule = ENEMY_PACKS[kind], roll = unit(key + '|pack-size');
    if (!rule || roll >= rule.chance) return 1;
    return rule.min + Math.min(rule.max - rule.min, Math.floor(roll / rule.chance * (rule.max - rule.min + 1)));
  }
  function packCells(kind, key, index, N, count = packSize(kind, key)) {
    if (count <= 1) return [index];
    const rule = ENEMY_PACKS[kind], cx = index % N, cy = Math.floor(index / N), nearby = [];
    for (let y = Math.max(0, cy - rule.radiusCells); y <= Math.min(N - 1, cy + rule.radiusCells); y++)
      for (let x = Math.max(0, cx - rule.radiusCells); x <= Math.min(N - 1, cx + rule.radiusCells); x++) {
        const i = y * N + x;
        if (i !== index) nearby.push(i);
      }
    nearby.sort((a, b) => unit(`${key}|pack-seat|${a}`) - unit(`${key}|pack-seat|${b}`) || a - b);
    return [index, ...nearby.slice(0, count - 1)];
  }
  function packMemberId(anchorId, ordinal, nexus) {
    if (!ordinal) return anchorId;
    // Nexus party encounters reserve their last ordinal for party extras.
    return nexus ? `${anchorId.slice(0, -2)}p${ordinal}_0` : `${anchorId}_p${ordinal}`;
  }
  function packTag(kind, anchorId, ordinal, size, cx, cy) {
    return ENEMY_PACKS[kind] ? { _spawnPack: { id: anchorId, ordinal, requested: size, cx, cy } } : {};
  }
  // Shared pack-seating generator for surface density rows and cave habitats.
  // Anchors ordinal 0 first; pack followers only seat when their anchor lands.
  function* spawnPackSteps({ kind, key, anchorId, index, size, N, tx, ty, tileM, cellM, nexus = false, legal, create, onPlaced }) {
    const candidates = packCells(kind, key, index, N, size);
    let anchorPlaced = false;
    return yield* root.SpawnPipeline.generateSteps(null, {
      count: size,
      member: ordinal => ({ ordinal, index: candidates[ordinal], id: packMemberId(anchorId, ordinal, nexus) }),
      seat: member => {
        if (member.index == null || (member.ordinal && !anchorPlaced)) return null;
        const cx = member.index % N, cy = Math.floor(member.index / N);
        if (!legal(member.index, cx, cy, member)) return null;
        return { index: member.index, cx, cy,
          x: tx * tileM + (cx + .5) * cellM, y: ty * tileM + (cy + .5) * cellM };
      },
      create,
      onPlaced: (record, member, seat) => {
        if (!member.ordinal) anchorPlaced = true;
        onPlaced?.(record, member, seat);
      },
    });
  }
  // Independent cell/row draws: changing another owner's area cannot top up
  // this owner, and failed eligibility never moves a request to another cell.
  function* populationSteps(scene, entry, tx, ty, opts = {}) {
    const WG = root.WorldGen, N = opts.N || entry.cellsPerEdge;
    const grid = opts.grid || entry.baseGrid || entry.grid;
    const tileM = entry.tileEdgeM || scene.tileEdgeM;
    const cellM = opts.cellM || tileM / N;
    const spawnOpts = opts.spawnOpts || WG.spawnOptsOf(entry);
    const occupied = spawnOpts.occupied || new Set();
    spawnOpts.occupied = occupied;
    const reserved = new Set(opts.guardCells || []), spacing = faunaSpacing(N, [...reserved]);
    const frame = WG.tileFrame(entry, tx, ty, tileM);
    for (const creature of opts.authoredCreatures || []) {
      const index = frame.idxOf(creature.x, creature.y);
      if (index >= 0) { reserved.add(index); spacing.add(index); }
    }
    spawnOpts.creatureCells = reserved;
    const regions = new Map(), owners = new Array(N * N), habitats = new Array(N * N);
    // Passable props may share creature seats; preserve the full occupancy
    // ledger for later prop placement.
    const creatureOpts = root.CreatureSpawns.passableOpts(scene, entry, spawnOpts, reserved, tx, ty);
    for (let index = 0; index < N * N; index++) {
      if ((index & 2047) === 0) yield 'spawn owner coverage';
      const owner = owners[index] = root.SpawnPipeline.ownerAt(entry, index);
      const habitat = habitats[index] = resolve(entry, index);
      if (!owner || !densityRows(owner, entry, index).length || opts.ownerType && owner.type !== opts.ownerType) continue;
      const key = habitat.key || owner.key;
      if (!regions.has(key)) regions.set(key, { key, profile: owner.id, owner: owner.key, rawCells: 0,
        fauna: counts(), enemies: counts(), faunaReserve: counts() });
      regions.get(key).rawCells++;
    }
    const sectionAt = entry.streetIndex ? root.StreetVariants.variantOwner(entry.streetIndex, N, Infinity, true) : null;
    const rowCellGate = (kind, cx, cy) => {
      const movement = root.EnemyRoster.get(kind)?.movement;
      const waterOnly = root.SpawnPipeline.isWaterOnly(kind);
      if (waterOnly && movement?.shoreOnly && !WG.isShoreWaterCell(grid, N, N, cx, cy, spawnOpts)) return null;
      return { ...creatureOpts, waterOnly };
    };
    const out = [], requests = [], faunaReserves = [], faunaReserveSeats = new Set();
    for (let index = 0; index < N * N; index++) {
      if ((index & 1023) === 0) yield 'spawn zone rate rows';
      const owner = owners[index], habitat = habitats[index];
      if (!owner || opts.ownerType && owner.type !== opts.ownerType) continue;
      const region = regions.get(habitat.key || owner.key);
      if (!region) continue;
      const cx = index % N, cy = Math.floor(index / N);
      for (const row of densityRows(owner, entry, index)) {
        if (opts.category && row.category !== opts.category) continue;
        if (row.beach && !beachCell(entry, grid, N, index)) continue;
        const fauna = row.category === 'fauna';
        if (fauna && !allows(row.kind, grid[index], habitat.profile)) continue;
        const gate = rowCellGate(row.kind, cx, cy);
        const cls = root.creatureSpawnClass(row.kind);
        if (!gate) continue;
        if (!WG.isSpawnCell(grid, N, N, cx, cy, gate, cls)) continue;
        const key = `${tx}|${ty}|${owner.key}|${row.category}|${row.kind}|${index}`;
        const ownerHash = fnv1a(owner.key).toString(36);
        const id = fauna ? `${row.kind}_zone_${tx}_${ty}_${ownerHash}_${index}`
          : owner.type === 'zone' ? `zone_encounter_density_${tx}_${ty}_${ownerHash}_${row.kind}_${index}_0`
            : `enemy_habitat_density_${tx}_${ty}_${ownerHash}_${row.kind}_${index}`;
        const mean = fauna ? 1 : packMean(row.kind);
        const mul = !fauna && owner.type === 'terrain' ? LAND_ENEMY_MUL : 1;
        if (root.SpawnPipeline.roll(key, row.per1000 * mul / 1000 / mean)) {
          const field = fauna ? 'fauna' : 'enemies';
          const size = fauna ? 1 : packSize(row.kind, key);
          region[field].requested += size;
          requests.push({ row, owner, habitat, region, field, index, cx, cy, id, key, size });
        }
        if (fauna && !root.Combat?.isEnemyKind?.(row.kind)
            && root.SpawnPipeline.roll(key + '|faunaReserve', row.per1000 / 1000 * (maxFaunaMul() - 1))) {
          region.faunaReserve.requested += 1;
          faunaReserves.push({ row, owner, habitat, region, field: 'faunaReserve', index, cx, cy,
            id: id + '_x', key: key + '|faunaReserve', size: 1 });
        }
      }
    }
    requests.sort((a, b) => (a.row.category === 'fauna' ? 0 : 1) - (b.row.category === 'fauna' ? 0 : 1)
      || keyOrder(a.id, b.id));
    function* placeRequests(list) { for (const request of list) {
      const { row, owner, habitat, region, field, index, cx, cy, id, size, key } = request;
      // A fauna-reserve animal claims only its own ledger (see maxFaunaMul).
      const reserveOnly = field === 'faunaReserve';
      const fauna = row.category === 'fauna';
      const records = yield* spawnPackSteps({
        kind: row.kind, key, anchorId: id, index, size, N, tx, ty, tileM, cellM,
        nexus: owner.type === 'zone',
        legal: (i, x, y) => {
          if (reserved.has(i) || faunaReserveSeats.has(i)) return false;
          if (owners[i]?.key !== owner.key || habitats[i]?.key !== habitat.key) return false;
          if (owner.type === 'road' && sectionAt && sectionAt(x, y)?.key !== sectionAt(cx, cy)?.key) return false;
          if (!densityRows(owners[i], entry, i).some(c => c.kind === row.kind && c.category === row.category)) return false;
          if (row.beach && !beachCell(entry, grid, N, i)) return false;
          // Twice the animals cannot keep the full spacing: a reserve animal stands one cell closer.
          const gap = reserveOnly ? FAUNA_SPACING_CELLS - 1 : FAUNA_SPACING_CELLS;
          if (fauna && (!allows(row.kind, grid[i], habitats[i].profile) || spacing.clearance(i) < gap)) return false;
          const gate = rowCellGate(row.kind, x, y), cls = root.creatureSpawnClass(row.kind);
          return !!gate && WG.isSpawnCell(grid, N, N, x, y, gate, cls);
        },
        create: (member, seat) => {
          const kind = !fauna && typeof Weather !== 'undefined'
            ? Weather.enemyBirthKind(row.kind, member.id, scene) : row.kind;
          const point = { key: habitat.key || owner.key, profile: owner.id, tx, ty, ...seat };
          const hostile = !fauna || !!root.EnemyRoster.get(kind)?.surface && root.Combat?.isEnemyKind(kind);
          return WG.makeCreature(kind, seat.x, seat.y, member.id, {
            shiny: fauna && typeof faunaShiny === 'function' ? faunaShiny(kind, member.id) : false,
            _spawnOwner: owner.key, _spawnSource: 'zone-density', _habitatSpawn: point,
            _spawnTime: row.time || 'any', _spawnRowKind: row.kind, _parkCharacter: entry.parkCharacters?.[seat.index],
            ...(!fauna ? packTag(row.kind, id, member.ordinal, size, cx, cy) : {}),
            ...(member.ordinal ? { _legacyDefeatIds: [owner.type === 'zone'
              ? `zone_encounter_density_${tx}_${ty}_${fnv1a(owner.key).toString(36)}_${row.kind}_${seat.index}_0`
              : `enemy_habitat_density_${tx}_${ty}_${fnv1a(owner.key).toString(36)}_${row.kind}_${seat.index}`] } : {}),
            ...(owner.type === 'zone' ? { zoneVariant: owner.id,
              ...(root.EnemyHabitats.emergesFromGround(kind, owner.id) ? { emergeFromGround: true, _burrowed: true } : {}) } : {}),
            ...(hostile ? { _surfaceSpawn: { tx, ty, ...seat },
              ...root.EnemySpawns.concealment(kind, member.id, owner.id) } : {}),
            ...(reserveOnly ? { _faunaReserve: true } : {}),
          });
        },
        onPlaced: (_, __, seat) => {
          if (reserveOnly) faunaReserveSeats.add(seat.index);
          else { reserved.add(seat.index); occupied.add(seat.index); }
          if (fauna) spacing.add(seat.index);
          region[field].placed++;
        },
      });
      for (const c of records) {
        out.push(c);
        // Each base body receives party scaling exactly once. The pack itself
        // is not registered again as another population allowance.
        if (!fauna && owner.type === 'zone') root.EnemyHabitats.registerDensityEncounter(entry, c, reserved);
      }
      if (size > 1) yield 'spawn enemy pack';
    } }
    yield* placeRequests(requests);
    // Finite road populations use explicit section requests, not ambient
    // density or a tile allowance. The current map's section keys are bounded
    // by its canonical geometry (including tile-boundary cuts).
    const features = new Map();
    for (let index = 0; index < N * N; index++) {
      const owner = owners[index], row = owner?.type === 'road' && root.StreetVariants.VARIANT_BY_ID[owner.id]?.habitatEnemies;
      if (!row || opts.category === 'fauna' || opts.ownerType && opts.ownerType !== 'road') continue;
      const section = sectionAt?.(index % N, Math.floor(index / N));
      const key = section?.variant === owner.id ? section.key : `${owner.key}|${tx},${ty}`;
      if (!features.has(key)) features.set(key, { key, row, owner, cells: [] });
      features.get(key).cells.push(index);
    }
    for (const feature of [...features.values()].sort((a, b) => keyOrder(a.key, b.key))) {
      const h = habitats[feature.cells[0]], regionKey = h.key || feature.owner.key;
      let region = regions.get(regionKey);
      if (!region) regions.set(regionKey, region = { key: regionKey, profile: feature.owner.id, owner: feature.owner.key,
        rawCells: feature.cells.length, fauna: counts(), enemies: counts(), faunaReserve: counts() });
      region.enemies.requested += feature.row.count;
      const candidates = feature.cells.slice().sort((a, b) => unit(feature.key + ':' + a) - unit(feature.key + ':' + b));
      const records = yield* root.SpawnPipeline.generateSteps({ frequency: { count: feature.row.count } }, {
        member: n => ({ kind: feature.row.kinds[n % feature.row.kinds.length], n,
          id: `enemy_habitat_section_${fnv1a(feature.key).toString(36)}_${n}` }),
        seat: member => {
          const cls = root.creatureSpawnClass(member.kind);
          const index = candidates.find(i => !reserved.has(i) && WG.isSpawnCell(grid, N, N, i % N, Math.floor(i / N),
            creatureOpts, cls));
          if (index == null) return null;
          return { index, cx: index % N, cy: Math.floor(index / N),
            x: tx * tileM + (index % N + .5) * cellM, y: ty * tileM + (Math.floor(index / N) + .5) * cellM };
        },
        create: (member, seat) => WG.makeCreature(member.kind, seat.x, seat.y, member.id, {
          shiny: false, _spawnSource: 'feature-encounter', _spawnOwner: feature.key,
          _habitatSpawn: { key: regionKey, profile: feature.owner.id, tx, ty, ...seat },
          _surfaceSpawn: { tx, ty, ...seat },
        }),
        onPlaced: (_, __, seat) => { reserved.add(seat.index); occupied.add(seat.index); region.enemies.placed++; },
      });
      out.push(...records);
    }
    // Street geometry supplies finite requests, while the same population
    // lifecycle owns their allocation, reservations and saved identities.
    // They follow ambient draws so moving them here does not spend that budget.
    if (opts.category !== 'fauna' && (!opts.ownerType || opts.ownerType === 'road')) {
      const roadOwner = root.StreetVariants.placementOwner(entry, N);
      for (const request of entry.streetCreatureRequests || entry.streetDress?.creatureRequests || []) {
        const members = root.StreetVariants.creatureRequestMembers(request);
        if (!members.length) continue;
        const cx = Math.floor(request.lx / cellM), cy = Math.floor(request.ly / cellM);
        const ownerKey = 'Roads and paths:' + request._street;
        const regionKey = habitats[cy * N + cx]?.key || ownerKey;
        let region = regions.get(regionKey);
        if (!region) regions.set(regionKey, region = { key: regionKey, profile: request._street,
          owner: ownerKey, rawCells: 0, fauna: counts(), enemies: counts(), faunaReserve: counts() });
        const candidates = [];
        for (let y = Math.max(0, cy - 6); y <= Math.min(N - 1, cy + 6); y++)
          for (let x = Math.max(0, cx - 6); x <= Math.min(N - 1, cx + 6); x++) {
            const i = y * N + x;
            if (roadOwner ? roadOwner(x, y) !== request._street : owners[i]?.key !== ownerKey) continue;
            if (root.WorldGen.variantOwnerAt(entry, i) === 'zone') continue;
            candidates.push(i);
          }
        candidates.sort((a, b) => {
          const distance = i => (i % N - cx) ** 2 + (Math.floor(i / N) - cy) ** 2;
          return distance(a) - distance(b) || unit(request.sid + ':' + a) - unit(request.sid + ':' + b);
        });
        const result = root.EnvironmentalPopulations.run(scene,
          { entry, creatures: out, N, tx, ty, cellM, grid, opts: spawnOpts, reserved, caughtSet: new Set() }, {
            source: 'street-residents', owner: request.sid, count: members.length, surfaceActive: false,
            member: n => ({ ...members[n], id: `lair_${request.sid}_${n}` }),
            candidates: () => candidates,
            extra: (member, seat) => ({ _sharedId: true, _street: request._street, _streetRequest: request.rule,
              _featureHome: { x: tx * tileM + request.lx, y: ty * tileM + request.ly, quiet: true },
              ...(member.ambush ? { ambush: true } : {}),
              ...(member._landEnemyReserve ? { _landEnemyReserve: true } : {}),
              ...(member._streetGang ? { _streetGang: member._streetGang } : {}),
              ...(member._nightOnly ? { _nightOnly: true } : {}),
              _habitatSpawn: { key: regionKey, profile: request._street, tx, ty, ...seat },
              _surfaceSpawn: { tx, ty, ...seat },
            }),
            onPlaced: (_, __, seat) => { occupied.add(seat.cell); },
          });
        region.enemies.requested += result.requested;
        region.enemies.placed += result.placed;
        yield 'street resident population';
      }
    }
    // Last of all, so no shared population above lost a seat to it.
    yield* placeRequests(faunaReserves);
    const totals = { fauna: counts(), enemies: counts(), faunaReserve: counts() };
    for (const region of regions.values()) for (const field of ['fauna', 'enemies', 'faunaReserve']) {
      region[field].shortfall = region[field].requested - region[field].placed;
      for (const name of ['requested', 'placed', 'shortfall']) totals[field][name] += region[field][name];
    }
    entry.habitatPopulation = { regions: [...regions.values()], totals,
      faunaRequested: totals.fauna.requested, enemyRequested: totals.enemies.requested };
    return out;
  }
  const api = { FAUNA_DENSITY, faunaCount, FAUNA_SPACING_CELLS, faunaSpacing, LAND_ENEMY_MUL, reserveVisible, faunaReserveVisible, landProfile, shoreProfile, variantProfile, roadProfile, resolve,
    faunaRows, pickFauna, allows, enemyRows, enemyKind, DENSITY_ROWS, densityRows, enemyDeclaration, ENEMY_PACKS, packMean, packSize, packCells, packMemberId, packTag, spawnPackSteps, populationSteps };
  root.HabitatSpawns = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
