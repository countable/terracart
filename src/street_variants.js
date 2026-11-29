// StreetVariants — Small-road themes, path sections and fixed road identities.
//
// Small roads retain name/parish selection and compact patches on long roads.
// Walking paths join connected source geometry (keeping bridge/tunnel levels
// separate), then balance source endpoints, terrain affinity and a soft
// 300 m length target. Each section has one deterministic theme; short true
// ends, forks and tile-edge remnants stay intact.
// Every Small road has a common variant or a special theme. Common variants
// also fill short roads and the gaps between compact special-theme patches.
// Source line records carry variantSegments so paving, lamps, stories and
// review tools share the same boundaries. Section keys own dressing budgets.
// Geographic scenic credit remains exact; a majority-scenic section takes
// its landscape's look without introducing extra assignment boundaries.
//
// ROAD_MD is always Old Trade Road; ROAD_LG is always Ancient Highway. Neither
// rolls a variant or receives variant dressing. Both retain their suppression
// and kerb rules. Selected mapped bus stops beside MD roads
// may offer mercenary hiring; LG roads never get hiring wagons.
//
// The shared spawn gate controls every piece. Path barriers can cross their
// own path band, but never MD/LG roads or their buffers. Generation uses only
// this tile's source bytes, never neighbour load order or player state. Saved
// interactions retain position-derived ids and the existing delta lists.
// Pure: no Phaser or DOM. WorldGen / Streets are read at call time.
(function (root) {
  'use strict';

  // ── The key ──────────────────────────────────────────────────────────────
  // A parish is PARISH_TILES z14 tiles on an edge (~25 km: a town). A street
  // changes variant only where it crosses a parish line.
  const PARISH_TILES = 16;
  // A name word multiplies its row's share by this, capped per row.
  const NAME_NUDGE = 4;
  const NUDGED_SHARE_MAX = 0.9;
  // Share of normal MINOR street keys lined with rock clusters.
  const ROCK_STREET_SHARE = 0.25;
  const MINOR_VARIANT_SHARE = 0.40;
  // Plain Small-road verge cells (one sample every 21 m a side): the share
  // that grows a herb, the nettle's share of those, and — above the herbs —
  // a sparse bush: mostly ordinary, then berry and poisonberry bushes
  // (cumulative roll bounds, each above the last). Owner, Oct 2026: every
  // bush kind about two and a half times its first share (8% shrub, 2.5%
  // berry, 1.5% poisonberry of the seats) — still fewer than the herbs.
  const PLAIN_NETTLE_P = 0.055, PLAIN_HERB_P = 0.38, PLAIN_BUSH_P = 0.50;
  // Residential verges keep PetNip uncommon (12% of seats); its remaining
  // former seats grow clipped hedges, preserving total greenery density.
  const RESIDENTIAL_PETNIP_P = 0.12;
  const PLAIN_BUSHES = [{ crop: 'shrub', below: 0.46 }, { crop: 'berry', below: 0.485 },
    { crop: 'poisonberry', below: PLAIN_BUSH_P }];
  // ── Pottery Road ─────────────────────────────────────────────────────────
  // Clay pots line both verges (VERGE_ROWS.pottery): a sample every cell,
  // POTTERY_GAP of them left empty (the row's stream), each front pot in the
  // adjacent verge cell on the reward gate. Existing occupancy and the
  // shared road safety rules still apply. Every pot is a generated clay pot (loot.js
  // CLAY_POT_LOOT: a coin a quarter of the time) — no guards, no POI. The
  // only street that stands pots: plain Small streets stand barrels alone.
  // A second full rank stands one cell behind it (k = 2). Neither row
  // leaves random gaps; existing obstacles still win.
  const POTTERY_GAP = 0;
  const POTTERY_BACK_GAP = 0;
  // ── Trade Row ────────────────────────────────────────────────────────────
  // Barrels of goods line both verges (VERGE_ROWS.trade: a sample every cell,
  // TRADE_BARREL_GAP left empty, directly beside the road on the reward
  // gate — wooden barrels, loot.js BARREL_LOOT) and goblin grunts pick
  // through them: a post every TRADE_GRUNT_STEP_M, TRADE_GRUNT_CHANCE of
  // them held off the street key and the post's index, each the
  // street_trade garrison (lairs.js GROUPS: a thief and two runts), seated
  // a cell behind the barrel row on the fast-foe gate.
  const TRADE_BARREL_GAP = 0.3;
  const TRADE_GRUNT_STEP_M = 25, TRADE_GRUNT_CHANCE = 2 / 3;
  // ── Berry Lane / Berry Trail ─────────────────────────────────────────────
  // Berry Lane has two verge rows, with a single cell-keyed roll for its
  // exact mix: 48% plain, 25% berry, 15% poison, 10% thorn and 2% golden.
  // Both road and trail share this table; gold is not a second promotion.
  const BERRY_LANE_BUSHES = [{ crop: 'shrub', below: .48 }, { crop: 'berry', below: .73 },
    { crop: 'poisonberry', below: .88 }, { crop: 'shrub', art: 'bramble', below: .98 },
    { crop: 'goldenberry', below: 1 }];
  const BERRY_LANE_THORN_MAX = 1 / 3;
  const BERRY_LANE_GAP = 0.25;
  const BERRY_RUNT_STEP_M = 40, BERRY_RUNT_CHANCE = 1 / 3;
  const BERRY_VARIANTS = new Set(['berry', 'berry_trail']);

  // ── The verge ────────────────────────────────────────────────────────────
  // All themed placements, including fallback seats and guards, stay within
  // this distance of the road edge. Verge rows search outward inside the cap.
  const VERGE_MAX_CELLS = 3;
  // A bus stop is on a MAJOR road when a Major-and-Medium road band touches a cell within
  // this many cells (Chebyshev) of its own.
  const BUS_STOP_MAJOR_CELLS = 2;
  // Only this share of the stops on a road in the Major-and-Medium road group wear the broken wagon; the
  // rest stay ordinary bus-stop chests. Decided per stop off a hash of the
  // chest's own id (its POI cell — generated, the same for every player),
  // never a draw. A LOOK only: no guard (the owner, Sep 2026 — no wagon
  // goblins at all).
  const WAGON_STOP_SHARE = 1 / 3;

  // ── The kerb buffer: seating a foe BACK ─────────────────────────────────
  // A foe the dressing seats (barricade goblin, burned-row fire slime, café
  // giant) takes the nearest cell within this many cells of its natural spot
  // that takes an 'enemy' spawn (the spawn gate: OPEN ground — outside the
  // kerb buffer ROAD_CLASS_MAJOR_BUFFER and every other buffer) and is
  // reached by a straight walk crossing no Major-and-Medium road band cell — so it stays on
  // its own side of the road. None → the foe is dropped.
  const FOE_SEAT_BACK_CELLS = 4;

  // ── Bandit stretches ─────────────────────────────────────────────────────
  // The bandits do not work a road in the Major-and-Medium road group end to end: each street in the Major-and-Medium road group is cut
  // into STRETCHES and BANDIT_STRETCH_SHARE of them are theirs, stamped as
  // the roadClass bit WorldGen.ROAD_CLASS_BANDIT_VERGE. Until Sep 2026 the
  // surface traps sat on those verges; they read footpaths and park edges now
  // (traps.js) and NOTHING reads this bit for a foe or a trap — it stays for
  // the look and the story (and the burned row's per-stretch key).
  // A stretch is (street key, lattice square): the squares are
  // BANDIT_STRETCH_UNITS on an edge in GLOBAL MVT units (tile·4096 + local —
  // ~200 m at play latitudes), aligned to the tile grid, so every square lies
  // inside exactly one tile and a named street's stretch is the same from
  // either side of a seam (the key is; the square is). An unnamed way keys
  // off its own piece (anonKey), so it may disagree at a seam — accepted, as
  // for its variant.
  const BANDIT_STRETCH_UNITS = 512;
  const BANDIT_STRETCH_SHARE = 1 / 3;

  // ── Café hoards ─────────────────────────────────────────────────────────
  // The POI classes a hoard is buried beside: a coffee shop, or — on a tile
  // with no café point of its own — the other commercial food / shop classes.
  const HOARD_POI_CLASSES = new Set(['cafe']);
  const HOARD_POI_FALLBACK = new Set(['bakery', 'ice_cream', 'restaurant', 'fast_food', 'grocery', 'shop']);
  // At most this many hoards per tile (~2.5 km²): lowest hash of the POI's
  // GLOBAL point first, so a tile's pick is a pure function of its own bytes
  // and a seam café is only ever the owning tile's. Keeps the guarded hoards
  // under ~1 per km² even in Berlin (353 cafés over nine tiles).
  const HOARDS_PER_TILE = 2;
  // How far from the POI's cell a hoard may be seated (cells).
  const HOARD_SEAT_CELLS = 5;

  // Relocate reach for a barricade or dead-end crate off its line end.
  const END_SEAT_CELLS = 4;

  // ── Dressing density (generation metres along the way) ───────────────────
  // The hedge encounter's seat samples, every so many cells along the lane
  // (seated one cell BEHIND the hedge row, so the hedges stay unbroken).
  const HEDGE_GATE_EVERY_CELLS = 6;
  // ── House barrels (plain Small streets) ─────────────────────────────────
  // Every house fronting an unthemed Small street stands 0..HOUSE_BARRELS_MAX
  // loot barrels on the verge before it (dressSteps, the house barrels pass),
  // clustered side by side a cell back from the kerb.
  // A house is a run of T.BUILDING cells (the roof tier; forts and castles
  // are not houses) that a ray out from the band's edge reaches within
  // HOUSE_FRONT_REACH_CELLS. One house's frontage is at most
  // HOUSE_FRONT_SPAN_CELLS samples long: a terrace of joined footprints
  // counts a house per span, not one for the whole row.
  const HOUSE_BARRELS_MAX = 2;
  // The share of houses standing 0, 1 and 2 barrels: 0.6 a house on average.
  const HOUSE_BARREL_ODDS = [0.5, 0.4, 0.1];
  const HOUSE_FRONT_REACH_CELLS = 5;
  const HOUSE_FRONT_SPAN_CELLS = 6;
  // This share of the seated house barrels stand as a tier-1 crate instead
  // (restocking, like a dead-end crate): a hash of the seat's id decides.
  const HOUSE_CRATE_SHARE = 0.1;
  // ── How much of a street wears its theme ────────────────────────────────
  // Complete short streets wear their theme end to end. Longer or clipped
  // streets keep the middle sectionShare of each tile-aligned patch, measured
  // along the road. This leaves real plain gaps even between adjacent patches
  // and bounds coverage per road, rather than only across random street keys.
  // Section min/max limits still apply; unusually short or winding fragments
  // may therefore wear less than the target share. Long roads use wider patches.
  const MAX_VARIANT_LENGTH_M = 500;
  const MIN_VARIANT_LENGTH_M = 75;
  const LONG_ROAD_M = 1000;
  const LONG_ROAD_SECTION_SHARE = 0.4;
  const VARIANT_PATCH_UNITS = 512;
  const LONG_PATCH_UNITS = 1024;
  function sectionLimits(variant) {
    const row = variant ? VARIANT_BY_ID[variant] : null;
    return {
      maxM: row?.sectionMaxM ?? MAX_VARIANT_LENGTH_M,
      minM: row?.sectionMinM ?? MIN_VARIANT_LENGTH_M,
      share: row?.sectionShare ?? LONG_ROAD_SECTION_SHARE,
    };
  }
  // Half-cell samples fill the available painted verge on both sides.
  const GOLDEN_STEP_M = 3.5;
  const ORCHARD_STEP_M = 12, ORCHARD_MAX = 80;
  const TOADSTOOL_STEP_M = 6, TOADSTOOL_MAX = 100;
  const TOADSTOOL_COVER_MAX = 200;
  const TOADSTOOL_GIANT_EVERY_GROUPS = 3, TOADSTOOL_GIANT_GROUPS = 2;
  const BURNED_STEP_M = 8, BURNED_MAX = 100;
  const BURNED_TORCH_STEP_M = 32;
  // Stop starting new barricade lines at this budget; finish the last line
  // so a count cutoff cannot leave a gap halfway across its road.
  const BARRICADE_STEP_M = 50, BARRICADE_MAX = 80;
  const BARRICADE_VERGE_MAX_CELLS = VERGE_MAX_CELLS;
  // How finely a burned row is walked for its one fire slime per stretch.
  const BURNED_GUARD_STEP_M = 10;
  // Lantern Row: NOT a prop of its own — the street lamps, denser. A lantern
  // street stands its restoration lamps at its way's usual spacing / this
  // (road_overlay.js lampSitesForTile), same art, same lit-when-restored rule,
  // one lane. On a path (16.7 m) that is one lamp every 8.3 m, just over a
  // cell; at 4 they stood under a cell apart, post against post.
  const LANTERN_SPACING_DIV = 2;
  // Normal lamp spacing leaves the hedges as the lane's defining feature.
  const HEDGE_LAMP_DENSITY = 1;
  // A variant's ownership claim reaches two cells past its road band.
  // Terrain influence uses each row's separate terrainVergeCells override.
  const TERRAIN_VERGE_CELLS = 2;
  const THORNY_SHRINE_RADIUS_CELLS = 1;
  const THORNY_VERGE_MAX_CELLS = VERGE_MAX_CELLS;
  const THORNY_CLUSTER_DENSITY = 0.6;
  // Stray brambles scattered past and between the thickets: each verge cell
  // out to THORNY_SCATTER_CELLS from the road takes one at this chance, on
  // the same ray rules (nothing behind a building, road or occupied seat).
  const THORNY_SCATTER_CELLS = VERGE_MAX_CELLS;
  const THORNY_SCATTER_DENSITY = 0.2;
  const SNARE_CHEST_TIER = 3;
  const SNARE_TRAP_RADIUS_CELLS = 2;
  const SNARE_MIN_TRAPS = 8;
  // A few lone snares scattered down the rest of the lane, on the band or its
  // first verge cell: the lowest-hash eligible cells, kept apart from the
  // cluster and from each other so they read as strays, not a second nest.
  // THE ROAD'S END: a Small road whose end inside the tile meets no other
  // vehicle way (a cul-de-sac, a dead end) holds one humble supply crate — a
  // tier-1 chest, opened once (no poiClass, so it never restocks). An end
  // within DEAD_END_JOIN_CELLS of another way's segment is a junction. At most
  // DEAD_END_CRATES_PER_TILE, lowest hash of the end's global point first.
  const DEAD_END_CRATE_TIER = 1;
  const DEAD_END_CRATES_PER_TILE = 12;
  const DEAD_END_JOIN_CELLS = 1;
  const SNARE_STRAYS = 12;
  const SNARE_STRAY_GAP_CELLS = 2;

  // What a burned row's verge holds — the two props that SLOW the body
  // (app.js _bodyHold). One table both sides read: dressing lays these kinds,
  // and the slow gate asks isSlowKind.
  const SLOW_KINDS = new Set(['tar', 'stakes']);

  // ── The rows ─────────────────────────────────────────────────────────────
  // `lampGlow` is the colour its lamps shed (lampGlowFor — light and art read
  // the one value); `fauna` { species: [min, max] } supplies the local
  // resident budget and mixture read by HabitatSpawns. Plain scenic paths
  // have no population profile.
  // `share` is the neutral-name probability for a key of that size. Minor
  // selection stays at 40%; name nudges redistribute ordinary themes inside that
  // fixed budget, while Golden Road remains 2% of all Variant-eligible Small road keys.
  // `story` is the _storySplashOnce key AND the painting stem (sceneArtUrl);
  // `flash` is the ≤30-char map line a later visit gets.
  const STREET_VARIANTS = [
    { id: 'hedgerow', terrain: 'PARK', influenceVergeCells: 3, materialLooks: { tree: 'mossy_tree' }, affinities: ['cultivated', 'formal'], size: 'minor', share: 0.08, nudge: 2, rung: 'find',
      stone: { weathered: '#77746a', restored: '#898a80' }, lampDensity: HEDGE_LAMP_DENSITY,
      words: /\b(lane|ln|close|court|ct|place|pl|mews|circle|cir|crescent|cres|cove|row|gasse|hecke|weg)\b/i,
      lampGlow: '#ffffff', fauna: { rabbit: [2, 5] },
      story: 'street_hedgerow', title: 'The hedged lane',
      body: 'Clipped hedges hug both sides of the road, with white lamps along the edge. You look through as you pass.',
      flash: 'A hedged lane, still kept.' },
    { id: 'overgrown', cacheTheme: 'overgrown', materialLooks: { tree: 'conifer_tree' }, terrain: 'FOREST', terrainPuddles: true, treeSpecies: 'pine', affinities: ['woodland'], size: 'minor', share: 0.04, rung: 'common',
      // EXTRA ENCOUNTERS beside the plant guard, each its own finite post
      // (CREATURE_REQUEST_RULES below), rolled off the
      // street key: a sounder of wild boars on every overgrown street, a
      // giant bear on a third of them.
      extraEncounters: [{ tier: 'street_wild_boar', chance: 1 }, { tier: 'street_forest_bear', chance: 1 / 3 }],
      stone: { weathered: '#737f69', restored: '#8c9b7f' }, lampDensity: 1,
      words: /(park|wood|forest|grove|glen|heath|moor|green|meadow|wald|heide|hain|wiese|garten|garden|fern|brook)/i,
      lampGlow: '#9be08a', fauna: { rabbit: [2, 5], butterfly: [2, 5] },
      story: 'street_overgrown', title: 'Gone to seed', label: 'Overgrown Lane',
      body: 'Seedlings grow into tall pines along the verge, then give way to bare trunks and stumps.',
      flash: 'The green is taking it back.' },
    { id: 'orchard', cacheTheme: 'orchard', materialLooks: { tree: 'mossy_tree' }, terrain: 'GRASS', terrainVergeCells: 1, placementVergeCells: 1, treeSpecies: 'maple', rareFruitSpecies: ['worldpeach', 'orange'], affinities: ['cultivated'], size: 'minor', share: 0.08, rung: 'uncommon',
      stone: { weathered: '#8a7c69', restored: '#a49376' }, lampDensity: 0.5,
      words: /(orchard|apple|cherry|plum|pear|peach|fruit|obst|kirsch|apfel|birn|pflaum|vine|berry)/i,
      lampGlow: '#ffa6c9', fauna: { rabbit: [2, 5] },
      story: 'street_orchard', title: 'Orchard Lane',
      body: 'Apples hang from the old orchard trees.',
      flash: 'Old trees, still fruiting.' },
    { id: 'pilgrim', cacheTheme: 'pilgrim', materialLooks: { tree: 'conifer_tree' }, terrain: 'CHURCHYARD', affinities: ['sacred'], size: 'minor', share: 0.06, rung: 'uncommon',
      stone: { weathered: '#929084', restored: '#aaa798' }, lampDensity: 1,
      words: /(church|chapel|abbey|kirch|kloster|pilgrim|cross|saint|\bst\b|priest|minster|\bdom\b|mission)/i,
      lampGlow: '#f2eee0', fauna: { crow: [2, 5] },
      story: 'street_pilgrim', title: "Pilgrim's Way",
      body: 'A neat row of smooth stones lines the verge. Step on each to keep them glowing together.',
      flash: 'Stones await your footsteps.' },
    // Lantern Row and Barricade are path themes; vehicle arterials stay plain.
    { id: 'lantern', materialLooks: { tree: 'mossy_tree' }, pathWeight: .10, terrain: 'COMMERCIAL', affinities: ['formal', 'destination'], size: 'path', share: 0.12, rung: 'common',
      stone: { weathered: '#91836a', restored: '#ae9a72' }, lampDensity: LANTERN_SPACING_DIV,
      words: /(lantern|lamp|light|candle|latern)/i,
      // No `attracts`: the theme adds lamps without a separate fauna profile.
      // Legacy note: road marks used to lie on the major band + verge, inside
      // the kerb buffer — the road is never a lure, and the spawn gate
      // (WorldGen.isSpawnCell(…, creatureSpawnClass(kind))) keeps every fast
      // animal out of it.
      lampGlow: '#ffb347',
      story: 'street_lantern', title: 'Lantern Row',
      body: 'Lamp posts line the road, close enough to light the whole street. You walk between the rows of lamps.',
      flash: 'Lamp posts, cold and waiting.' },
    { id: 'burned', materialLooks: { tree: 'dead_tree' }, terrain: 'INDUSTRIAL', affinities: ['ruined'], size: 'minor', share: 0.05, rung: 'uncommon',
      stone: { weathered: '#321b18', restored: '#49241b', pattern: 'embers', accent: '#ff6a20' }, lampDensity: 0.5,
      hotRoad: true,
      words: /(mill|forge|smith|ash|burn|brand|kiln|furnace|cinder|coal|ember|kohle|schmied|asche)/i,
      lampGlow: '#ff5a3c',
      story: 'street_burned', title: 'Burned Row',
      body: 'Hot embers glow between the road stones, burning like lava underfoot. Tar fills the gutters, and iron stakes jut from the verge.',
      flash: 'Hot embers burn underfoot.' },
    { id: 'barricade', materialLooks: { tree: 'dead_tree' }, pathWeight: .03, terrain: 'WASTELAND', terrainVergeCells: 3, pathTerrainInfluence: true, affinities: ['ruined'], size: 'path', share: 0.04, rung: 'rare',
      stone: { weathered: '#8c806b', restored: '#a19276' }, lampDensity: 1,
      words: /(gate|wall|fort|\btor\b|mauer|castle|burg|bastion|guard|wache|barrack|kaserne|armou?ry)/i,
      lampGlow: '#ffc171',
      story: 'street_barricade', title: 'The barricade',
      body: 'Rough barricades cross the road and reach into the verges. Iron spikes stand between the wooden barriers.',
      flash: 'Barricades. Goblins held it.' },
    // Appended LAST so no older row's code (index + 1) moves; the roll walks
    // the minor rows in order, so a street that rolled an older minor row
    // still does — only plain streets can become a toadstool lane.
    // Weathered paving keeps the fly-agaric red and cream spots. Restored
    // setts turn muted with a red undertone, so the common bevel lights
    // read as polished stone like the default repaired road. Lamps stay orange.
    { id: 'toadstool', materialLooks: { tree: 'mossy_tree' }, terrain: 'WETLAND', affinities: ['damp', 'woodland'], size: 'minor', share: 0.05, rung: 'uncommon',
      stone: { weathered: '#8a756a', restored: '#9b857b', pattern: 'spots', accent: '#f0dfb4' }, lampDensity: 1,
      words: /(mushroom|toadstool|fung|pilz|fairy|\bring|moss|damp|mycel|spore|schwamm|elfen|feen)/i,
      lampGlow: '#ff8c2a', fauna: { butterfly: [2, 5] },
      hives: { kind: 'mushroom', count: 1, wreckReachCells: 3 },
      story: 'street_toadstool', title: 'Toadstool Lane',
      body: 'Red toadstools crowd the verge, and the air smells of damp earth. You step around their spotted caps.',
      flash: 'Toadstools. They glow at dusk.' },
    // SCENIC PATHS (src/scenic.js) — a third SIZE, 'path', appended LAST so
    // no older row's code moves. pathWeight supplies the light path pool;
    // share stays zero for the Small-road pool. Scenic classification reads a
    // way's SCENIC CLASS (Scenic.rowFor — shore → promenade, greenway,
    // park → parkpath). The columns are the street rows' own: `lampGlow` (the
    // lamps on the scenic metres shed it — lampGlowFor), and the story — one
    // shared ledger key with a painting per landscape, told on the first scenic metre
    // restored (app.js _ripenStreets), the `flash` on later walks.
    { id: 'promenade', materialLooks: { tree: 'conifer_tree' }, pathWeight: .12, terrain: 'SAND', affinities: ['coastal', 'formal'], size: 'path', share: 0, rung: 'uncommon',
      pathFauna: { metal_slime: { perPathM: 300, max: 2, salt: 'pathfauna|metal_slime' } },
      stone: { weathered: '#9c8d70', restored: '#b1a07c' },
      lampGlow: '#ffd16a',
      story: 'street_scenic', title: 'The promenade',
      body: 'The path runs along the water. You listen to it lapping against the shore as you walk.',
      flash: 'The promenade. Walk it slow.' },
    { id: 'greenway', materialLooks: { tree: 'mossy_tree' }, pathWeight: .20, terrain: 'GRASS', affinities: ['woodland'], size: 'path', share: 0, rung: 'uncommon',
      pathFauna: { deer: { perPathM: 100, max: 4, salt: 'pathfauna|deer' } },
      stone: { weathered: '#74866c', restored: '#91a084' },
      lampGlow: '#a8e07a',
      story: 'street_scenic', art: 'street_greenway', title: 'A greenway',
      body: "Branches hang low over the path. You duck beneath them as leaves brush your hood.",
      flash: 'A greenway. The green holds.' },
    { id: 'parkpath', pathFauna: { butterfly: { count: [1, 3], kinds: 'BUTTERFLY_VARIANTS',
        perPath: true, salt: 'pathfauna|butterfly' } }, materialLooks: { tree: 'mossy_tree' }, pathWeight: .27, terrain: 'PARK', affinities: ['formal', 'cultivated'], size: 'path', share: 0, rung: 'uncommon',
      stone: { weathered: '#7b756b', restored: '#898a80' },
      lampGlow: '#a8e07a',
      story: 'street_scenic', art: 'street_parkpath', title: 'The park path',
      body: "Weeds crowd the old park path, and dry leaves cover its edges. You follow it through the overgrowth.",
      flash: 'The park path winds on.' },
    // Retain the row/code and reward handlers for saved roads; new gold routes are paths only.
    { id: 'golden', retired: true, materialLooks: { tree: 'mossy_tree' }, terrain: 'ROCK', affinities: ['formal'], size: 'minor', share: 0, rung: 'rare',
      stone: { weathered: '#96866b', restored: '#af9c75' }, lampDensity: 1,
      // A coin spree half the usual section long (sectionLimits): a whole
      // 500 m of coins on every long road would be a purse, not a find.
      sectionMaxM: 250,
      lampGlow: '#efc46a',
      story: 'street_golden', art: 'street_golden', title: 'Golden Road',
      body: 'A gilded shrine stands beside the road. Touch it each day, and green coins spill along both sides of the road.',
      flash: 'A gilded shrine waits ahead.' },
    { id: 'snare', materialLooks: { tree: 'dead_tree' }, terrain: 'WASTELAND', terrainVergeCells: 3, affinities: ['ruined'], size: 'minor', share: 0.03, rung: 'rare',
      stone: { weathered: '#80776c', restored: '#94897b' }, lampDensity: 1,
      lampGlow: '#d58b52', story: 'street_snare', art: 'street_snare', title: 'Snare Lane',
      body: 'A chest sits beside the lane, surrounded by iron traps. Open jaws stretch across the road and both verges.',
      flash: 'Iron teeth around a chest.' },
    // Append so saved mark codes retain their existing meanings.
    // Dry khaki scrub ground (WASTELAND's dusty ochre), not the forest floor:
    // a thorn lane reads parched (owner, Oct 2026).
    { id: 'thorny', materialLooks: { tree: 'dead_tree' }, terrain: 'WASTELAND', terrainVergeCells: THORNY_VERGE_MAX_CELLS, affinities: ['woodland'], size: 'minor', share: 0.04, rung: 'uncommon',
      stone: { weathered: '#827967', restored: '#998c73' }, lampDensity: 1,
      sectionMaxM: 250, words: /(thorn|bramble|briar|brier)/i,
      lampGlow: '#b1bd78', story: 'street_thorny', art: 'street_thorny', title: 'Thorny Way',
      body: 'Tangled brambles crowd both sides of the road. You follow the narrow opening between their thorns.',
      flash: 'Brambles crowd the road.' },
    { id: 'goblin_gang', materialLooks: { tree: 'dead_tree' }, terrain: 'WASTELAND', affinities: ['ruined'], size: 'minor', share: 0.04, rung: 'rare',
      stone: { weathered: '#877b68', restored: '#9d8f75' }, lampDensity: 1,
      sectionMaxM: 250, clusters: 6, barrelsPerCluster: 5,
      lampGlow: '#dca452', story: 'street_goblin_gang', art: 'street_goblin_gang', title: 'Goblin Gang Street',
      body: 'Goblin grunts gather in little gangs beside stacks of barrels along the street.',
      flash: 'Goblins and barrel stacks.' },
    { id: 'golden_path', materialLooks: { tree: 'mossy_tree' }, pathWeight: 0.02, terrain: 'ROCK', affinities: ['formal'], size: 'path', share: 0, rung: 'rare',
      stone: { weathered: '#96866b', restored: '#af9c75' }, lampGlow: '#efc46a',
      coinPlacement: 'centerline', shrinePlacement: 'ends',
      story: 'street_golden_path', art: 'street_golden_path', title: 'Golden Path',
      body: 'A gilded shrine stands beside the path. Touch it each day, and green coins appear in a line down the path.',
      flash: 'Gold glimmers along the path.' },
    { id: 'slime_trail', materialLooks: { tree: 'mossy_tree' }, pathWeight: .05, terrain: 'WETLAND', affinities: ['damp', 'hostile'], size: 'path', share: 0, rung: 'uncommon',
      stone: { weathered: '#566746', restored: '#71835a', pattern: 'slime', accent: '#b3d77c' },
      lampGlow: '#b3d77c', enemyKinds: ['slime', 'purple_slime', 'fire_slime', 'split_slime'],
      enemyStepM: 70, guardsPerPost: 2,
      story: 'street_slime_trail', art: 'street_slime_trail', title: 'Slime Trail',
      body: 'Wet slime gleams across the path. A colony of slimes has claimed this trail.',
      flash: 'A glistening trail of slime.' },
    { id: 'spider_path', cacheTheme: 'spider_path', materialLooks: { tree: 'dead_tree' }, pathWeight: .05, terrain: 'CAVE_FLOOR', pathTerrainInfluence: true, affinities: ['woodland', 'ruined'], size: 'path', share: 0, rung: 'uncommon',
      stone: { weathered: '#747079', restored: '#96909a' }, lampGlow: '#d5d2e4', webDensity: .35, vergeWebDensity: .20,
      story: 'street_spider_path', art: 'street_spider_path', title: 'Spider Path',
      body: 'Lasting webs lie scattered across the path. Spiders lurk nearby; touching silk briefly pins you in place.',
      flash: 'Silk glistens across the path.' },
    { id: 'poison_path', materialLooks: { tree: 'dead_tree' }, pathWeight: .03, terrain: 'WETLAND', pathTerrainInfluence: true, affinities: ['damp', 'hostile'], size: 'path', share: 0, rung: 'rare',
      stone: { weathered: '#62704e', restored: '#899768' }, lampGlow: '#8fcc65',
      ventKind: 'poison', ventStepM: 42,
      story: 'street_poison_path', art: 'street_poison_path', title: 'Poison Path',
      body: 'Poison geysers erupt beside the path. A shrine offers a daily boon along the way.',
      flash: 'Poison geysers line the path.' },
    { id: 'fire_path', materialLooks: { tree: 'dead_tree' }, pathWeight: .03, terrain: 'ROCK', affinities: ['ruined', 'hostile'], size: 'path', share: 0, rung: 'rare',
      stone: { weathered: '#80644f', restored: '#a77d5b' }, lampGlow: '#ff754b',
      ventKind: 'fire', ventStepM: 42,
      story: 'street_fire_path', art: 'street_fire_path', title: 'Fire Path',
      body: 'Fire geysers erupt beside the path. A shrine offers a daily boon along the way.',
      flash: 'Fire geysers line the path.' },
    { id: 'paralysis_path', cacheTheme: 'paralysis_path', materialLooks: { tree: 'lavender_tree' }, pathWeight: .03, terrain: 'ROCK', affinities: ['hostile'], size: 'minor', share: .02, rung: 'rare',
      stone: { weathered: '#827947', restored: '#b2a362' }, lampGlow: '#e5cc62',
      ventKind: 'paralysis', ventStepM: 42,
      story: 'street_paralysis_path', art: 'street_paralysis_path', title: 'Paralysis Path',
      body: 'Creeping vines spread beneath the paralysis geysers. Their tendrils sting on contact. A shrine offers a daily boon along the way.',
      flash: 'Paralysis geysers hiss.' },
    { id: 'confusion_path', cacheTheme: 'confusion_path', materialLooks: { tree: 'lavender_tree' }, pathWeight: .03, terrain: 'FOREST', affinities: ['woodland', 'hostile'], size: 'path', share: 0, rung: 'rare',
      stone: { weathered: '#716278', restored: '#9a85a2' }, lampGlow: '#c49ddd',
      ventKind: 'confusion', ventStepM: 42,
      story: 'street_confusion_path', art: 'street_confusion_path', title: 'Confusion Path',
      body: 'Confusion geysers erupt beside the path. A shrine offers a daily boon along the way.',
      flash: 'Confusion geysers hiss.' },
    // BERRY LANE (Small road) and BERRY TRAIL (path): every kind of bush along
    // both verges (BERRY_LANE_BUSHES), the rare golden berry bush among them,
    // and goblin runts hiding behind (street_berry). Appended last.
    { id: 'berry', materialLooks: { tree: 'mossy_tree' }, terrain: 'GRASS', affinities: ['cultivated', 'woodland'], size: 'minor', share: 0.05, rung: 'uncommon',
      stone: { weathered: '#7d7a64', restored: '#948f74' }, lampDensity: 1,
      words: /(berr(?:y|ies)|beere|bush|busch|strauch|currant|bramble)/i,
      lampGlow: '#f2c14e', fauna: { rabbit: [2, 5] },
      story: 'street_berry', art: 'street_berry', title: 'Berry Lane',
      body: 'Ordinary and berry bushes line both verges, with occasional poison berries, thorns and golden berries. Something small may be hiding behind them.',
      flash: 'Berry bushes line the lane.' },
    { id: 'berry_trail', materialLooks: { tree: 'mossy_tree' }, pathWeight: .04, terrain: 'GRASS', affinities: ['cultivated', 'woodland'], size: 'path', share: 0, rung: 'uncommon',
      bushMix: BERRY_LANE_BUSHES, encounterVergeCell: 2,
      extraEncounters: [{ tier: 'street_forest_bear', chance: 1 }],
      stone: { weathered: '#7d7a64', restored: '#948f74' }, lampGlow: '#f2c14e',
      story: 'street_berry_trail', art: 'street_berry_trail', title: 'Berry Trail',
      body: 'Berry bushes crowd the trail edge, with a few poison berries and thorns. A large bear watches the fruit.',
      flash: 'Berry bushes line the trail.' },
    // POTTERY ROAD (Small road): clay pots along both verges, a cell back
    // from the kerb (POTTERY_GAP, VERGE_ROWS.pottery). Appended last.
    { id: 'pottery', materialLooks: { tree: 'mossy_tree' }, terrain: 'ROCK', affinities: ['cultivated', 'formal'], size: 'minor', share: 0.05, rung: 'uncommon',
      stone: { weathered: '#8a7664', restored: '#a48a6f' }, lampDensity: 1,
      sectionMaxM: 250, words: /(pott|clay|kiln|ceram|t[öo]pfer|crock)/i,
      lampGlow: '#e0a060', story: 'street_pottery', art: 'street_pottery', title: 'Pottery Road',
      body: 'Clay pots stand along both sides of the road. Most are empty, but a coin rolls out of the odd one you smash.',
      flash: 'Clay pots line the road.' },
    // TRADE ROW (Small road): barrels of goods along both verges and goblin
    // grunts picking through them in twos (VERGE_ROWS.trade, the trade
    // grunt posts, lairs.js street_trade). Appended last.
    { id: 'trade', materialLooks: { tree: 'dead_tree' }, terrain: 'WASTELAND', affinities: ['ruined', 'destination'], size: 'minor', share: 0.04, rung: 'rare',
      stone: { weathered: '#857a66', restored: '#9b8d72' }, lampDensity: 1,
      sectionMaxM: 250, words: /(trade|market|merchant|handel|markt|bazaar)/i,
      lampGlow: '#dca452', story: 'street_trade', art: 'street_trade', title: 'Trade Row',
      body: 'Barrels of goods line both sides of the road, and goblin grunts pick through them in twos.',
      flash: 'Barrels and goblin grunts.' },
    { id: 'rocky_path', caveIns: { chance: .08, clusterMinCells: 2, clusterMaxCells: 5 }, materialLooks: { tree: 'conifer_tree' }, baseline: true, size: 'minor', share: 0.24, pathWeight: 0.24, rung: 'common',
      terrain: 'ROCK', placementVergeCells: 1, affinities: ["ruined"],
      stone: { weathered: '#929088', restored: '#929088' }, lampGlow: '#d8cf9c',
      story: 'street_rocky_path', art: 'street_rocky_path', title: 'Rocky Road / Path', label: 'Rocky Road',
      body: 'Loose stones and low rocks line this simple route.', flash: 'Rocky Road / Path.' },
    // GRASSY LANE: long grass over the road and two verge cells a side
    // (VERGE_ROWS.grassy_lane), and ONE PET HIDING IN IT per street and owning
    // tile (`hiddenPets`: the species off the street key — a slow one, since
    // the verge is Passing ground and the spawn gate refuses fast fauna
    // there), seated in the grass before the grass rows walk, and HIDDEN
    // (HiddenObjects: still and invisible) until the feet reach a
    // neighbouring cell. Caught, its seat stays empty (save.caught).
    { id: 'grassy_lane', materialLooks: { tree: 'mossy_tree' }, baseline: true, size: 'minor', share: 0.28, pathWeight: 0.28, rung: 'common',
      terrain: 'GRASS', pathTerrainInfluence: true, affinities: ["cultivated"],
      hiddenPets: ['cat', 'dog', 'chicken'],
      stone: { weathered: '#83916c', restored: '#83916c' }, lampGlow: '#d8cf9c',
      story: 'street_grassy_lane', art: 'street_grassy_lane', title: 'Grassy Lane',
      body: 'Grass covers the road and its grassy verges.', flash: 'Grassy Lane.' },
    { id: 'old_growth_path', cacheTheme: 'old_growth_path', materialLooks: { tree: 'conifer_tree' }, baseline: true, size: 'minor', share: 0.2, pathWeight: 0.2, rung: 'common',
      terrain: 'FOREST', pathTerrainInfluence: true, affinities: ["woodland"],
      stone: { weathered: '#69745b', restored: '#69745b' }, lampGlow: '#d8cf9c',
      story: 'street_old_growth_path', art: 'street_old_growth_path', title: 'Old Growth Path',
      body: 'Mature trees shade a path edged with mushrooms.', flash: 'Old Growth Path.' },
    { id: 'haunted_forest_path', cacheTheme: 'haunted_forest_path', graveAmbush: { chance: 1 / 3, radiusCells: 1 }, materialLooks: { tree: 'dead_tree' }, haunting: true, baseline: true, size: 'minor', share: 0.12, pathWeight: 0.12, rung: 'common',
      terrain: 'FOREST', groundFamily: 'brownSoil', affinities: ["woodland", "ruined"],
      stone: { weathered: '#524f5c', restored: '#524f5c' }, lampGlow: '#d8cf9c',
      story: 'street_haunted_forest_path', art: 'street_haunted_forest_path', title: 'Haunt',
      body: 'Dead trees crowd the way. Old headstones stand among the mushrooms.', flash: 'Haunt.' },
    { id: 'way_of_variety', habitatEnemies: { kinds: ['snake'], count: 3 }, materialLooks: { tree: 'mossy_tree' }, baseline: true, size: 'minor', share: 0.16, pathWeight: 0.16, rung: 'common',
      terrain: 'GRASS', affinities: ["cultivated", "woodland"],
      stone: { weathered: '#9a9278', restored: '#9a9278' }, lampGlow: '#d8cf9c',
      story: 'street_way_of_variety', art: 'street_way_of_variety', title: 'Way of Variety',
      body: 'Herbs, crops, mushrooms, rocks and pots crowd the way, with occasional copper and rose quartz.', flash: 'Way of Variety.' },
    { id: 'causeway', materialLooks: { tree: 'mossy_tree' }, terrain: 'ROCK', poolTerrain: 'WATER', terrainVergeCells: 3,
      terrainPools: true, affinities: ['damp', 'coastal'], size: 'minor', share: 0.03, rung: 'rare',
      stone: { weathered: '#858b83', restored: '#a2aaa0' }, lampDensity: 1, lampGlow: '#d9e5bf',
      words: /(causeway|wetland|marsh)/i,
      story: 'street_causeway', art: 'street_causeway', title: 'Causeway',
      body: 'Pools of water flank the raised road. The crossing stays dry.',
      flash: 'Water beside a dry crossing.' },
  ];
  // Cave occupancy predates Paralysis Path becoming a small-road theme.
  // Its rock-length gate must use that selection table, independently of
  // the surface theme's current weights and bounds.
  const SUBSTRATE_SECTION_ROWS = STREET_VARIANTS.filter(row => !['paralysis_path', 'causeway'].includes(row.id))
    .map(row => row.id === 'golden' ? { ...row, share: 0.02 } : row);
  const VARIANT_BY_ID = {};
  STREET_VARIANTS.forEach((r, i) => { VARIANT_BY_ID[r.id] = r; r.code = i + 1; });
  // The extra-encounter tiers of every row (the bear's, the boars'): a post
  // whose garrison is authored by its own ladder, so Lairs.garrisonFor never
  // re-themes it through the street's building family.
  const EXTRA_ENCOUNTER_TIERS = new Set(STREET_VARIANTS.flatMap((r) => (r.extraEncounters || []).map((e) => e.tier)));
  // ── THE VERGE DRESSING (VERGE_ROWS) ──────────────────────────────────────
  // What a variant lays along its verges: rows walked by dressSteps'
  // dressVerge, one sampleLine over each line piece (every `step` metres from
  // step / 2), each sample taking THE FIRST FREE VERGE CELL on its chosen side
  // the same way (verge(): k = 1..walk cells out from the band's edge, the
  // spawn gate's 'minor' class, claimed as it is laid). The columns:
  //   step     metres between samples (a function: read at call time — the
  //            hedgerow's cell width is WorldGen's, which loads after this);
  //   max      pieces per line piece (none: no cap);
  //   offset / samples  optional length-derived start and sample count;
  //   side     1 (the left verge), -1, 'both', or a function of the sample
  //            ({ s: arclength, n: sample index, rng: the row's stream });
  //   walk     verge cells out the first free one is taken from (default 1;
  //            fill rows default to VERGE_MAX_CELLS); 1 is the hedgerow's
  //            tidy row, where an obstacle leaves a GAP rather than pushing a
  //            hedge out of line;
  //   fill     EVERY free verge cell within walk, not the first (the golden
  //            road's ribbon of coins);
  //   retry    the other side when the chosen one has no free cell (the
  //            burned row's torches: a torch every so often, whichever side);
  //   start    an additional row behind the primary roadside row;
  //   gate     the spawn class a seat must pass (default 'minor' — scenery;
  //            the pottery row's pots are 'reward', off the Major-and-Medium
  //            kerb like every loot container);
  //   skip     a sample that lays nothing (the toadstool's breathing gap);
  //   stream   the row's own rng for `draw` (true: keyed by the variant; a
  //            string keys a second row's draws apart, Pottery Road's back rank);
  //   draw     per-sample draws off the row's `stream`, taken BEFORE the
  //            covers test so an uncovered sample spends them too (the burned
  //            row's side and tar rolls — the stream is pinned);
  //   emit(D, at, c, side)  lays the piece at cell c — D is the dressing
  //            (WG, res, tx, ty, cx, cy, rec, v, N, lengthM()).
  // A variant may have several rows (burned: the debris, then the torches),
  // walked in order; what is not a verge walk (the snare cache, the thorny
  // thickets, the barricade's cross-sections, the guards) stays in dressSteps.
  // The shared five-way roll already includes golden bushes.
  const berryLaneBush = (D, at, c) => {
    const id = D.WG.cellId('wp_berrylane', D.tx, D.ty, c.ix, c.iy);
    const mix = VARIANT_BY_ID[D.v].bushMix || BERRY_LANE_BUSHES;
    const pick = mix.find(b => hash01(id + '|kind') < b.below) || mix.at(-1);
    const crop = pick.crop;
    const art = crop === pick.crop && pick.art ? { _streetArt: pick.art } : {};
    D.res.wildplants.push(D.WG.makeWildplant(crop, D.cx(c.ix), D.cy(c.iy), id, { _street: D.v, ...art }));
  };
  const BERRY_LANE_ROWS = [1, 2].map(start => ({
    step: () => root.WorldGen.CELL_M, side: 'both', start: () => start, walk: start,
    stream: start === 1 ? true : 'berry-back-row',
    draw: (at) => { at.gap = at.rng() < BERRY_LANE_GAP; }, skip: (at) => at.gap,
    emit: berryLaneBush }));
  // One Pottery Road pot at cell c: a generated clay pot (loot.js isBarrel,
  // barrelStyle fixes the look and the CLAY_POT_LOOT table).
  const potteryPot = (D, at, c) => D.res.objects.push(D.WG.makeObject('chest', D.cx(c.ix), D.cy(c.iy),
    D.WG.cellId('pot', D.tx, D.ty, c.ix, c.iy), { barrel: true, barrelStyle: 'clay_pot', _street: D.v }));
  const POTTERY_ROWS = [{ step: () => root.WorldGen.CELL_M * 2, onRoad: true, gate: 'reward', emit: potteryPot },
  { step: () => root.WorldGen.CELL_M, side: 'both', walk: 1, gate: 'reward',
    stream: true, draw: (at) => { at.gap = at.rng() < POTTERY_GAP; }, skip: (at) => at.gap,
    emit: potteryPot },
  { step: () => root.WorldGen.CELL_M, side: 'both', start: () => 2, walk: 2, gate: 'reward',
    stream: 'pottery_back', draw: (at) => { at.gap = at.rng() < POTTERY_BACK_GAP; }, skip: (at) => at.gap,
    emit: potteryPot }];
  // One Trade Row barrel at cell c: a generated wooden barrel.
  const tradeBarrel = (D, at, c) => D.res.objects.push(D.WG.makeObject('chest', D.cx(c.ix), D.cy(c.iy),
    D.WG.cellId('trade_barrel', D.tx, D.ty, c.ix, c.iy), { barrel: true, barrelStyle: 'barrel', _street: D.v }));
  const TRADE_ROWS = [{ step: () => root.WorldGen.CELL_M, side: 'both', walk: 1, gate: 'reward',
    stream: true, draw: (at) => { at.gap = at.rng() < TRADE_BARREL_GAP; }, skip: (at) => at.gap,
    emit: tradeBarrel }];
  // Common route finds share the normal factories and cell-derived identity.
  const commonFind = (choices) => (D, at, c) => {
    const id = D.WG.cellId('route_' + D.v, D.tx, D.ty, c.ix, c.iy);
    const choice = choices[Math.floor(hash01(id + '|find') * choices.length)];
    const extra = { _street: D.v, ...choice.extra };
    const ambush = VARIANT_BY_ID[D.v].graveAmbush;
    if (choice.kind === 'headstone' && ambush && hash01(id + '|grave-ghost') < ambush.chance)
      extra.graveGhostRadiusCells = ambush.radiusCells;
    if (choice.kind === 'tree' && extra.variant == null) extra.variant = 1 + Math.floor(hash01(id + '|size') * 3);
    if (choice.crop) D.res.wildplants.push(D.WG.makeWildplant(choice.crop, D.cx(c.ix), D.cy(c.iy), id, extra));
    else D.res.objects.push(D.WG.makeObject(choice.kind, D.cx(c.ix), D.cy(c.iy), id, extra));
  };
  // Approved scout sprites share gameplay identities across every suggested route.
  // Source/crop attribution lives in StreetDecorationArt; these rows own placement.
  const APPROVED_DECORATIONS = [
    { art:'stump', variants:['orchard'], kind:'tree_stump', extra:{_streetArt:'stump'}, weight:.25 },
    {"art": "white_flower", "variants": ["parkpath", "greenway", "hedgerow"], "extra": {"_streetArt": "white_flower"}, "crop": "white_flower"},
    {"art": "mossy_tree", "variants": ["orchard", "old_growth_path"], "extra": {"_streetArt": "mossy_tree", "species": "maple", "treeSpeciesFixed": true, "_objectArt": "mossy_tree"}, "kind": "tree"},
    {"art": "grass_clump", "variants": ["grassy_lane"], "extra": {"_streetArt": "grass_clump"}, "crop": "longgrass"},
    {"art": "young_fern", "variants": ["old_growth_path"], "extra": {"_streetArt": "young_fern"}, "crop": "young_fern"},
    {"art": "conifer_tree", "variants": ["old_growth_path"], "extra": {"_streetArt": "conifer_tree", "species": "pine", "treeSpeciesFixed": true, "_objectArt": "conifer_tree"}, "kind": "tree"},
    {"art": "mossy_rock", "variants": ["old_growth_path"], "extra": {"_streetArt": "mossy_rock", "requiredTier": 1, "yieldTier": 1}, "kind": "mineralrock"},
    {"art": "yellow_flowers", "variants": ["orchard", "parkpath"], "extra": {"_streetArt": "yellow_flowers"}, "crop": "yellow_flower"},
    {"art": "muted_stones", "variants": ["barricade"], "extra": {"_streetArt": "muted_stones"}, "crop": "rubble"},
    {"art": "dead_tree", "variants": ["burned", "haunted_forest_path", "spider_path", "thorny"], "extra": {"_streetArt": "dead_tree", "species": "maple", "treeSpeciesFixed": true, "_objectArt": "dead_tree"}, "kind": "tree"},
    {"art": "fire_rock", "variants": ["fire_path", "burned"], "extra": {"_streetArt": "fire_rock", "requiredTier": 1, "yieldTier": 1}, "kind": "mineralrock"},
    {"art": "plank_fragments", "variants": ["barricade", "goblin_gang", "snare", "burned"], "extra": {"_streetArt": "plank_fragments"}, "crop": "driftwood"},
    {"art": "toadstool_cluster", "variants": ["toadstool", "old_growth_path", "way_of_variety"], "extra": {"_streetArt": "toadstool_cluster"}, "crop": "mushroom"},
    {"art": "spotted_mushroom", "variants": ["toadstool"], "extra": {"_streetArt": "spotted_mushroom"}, "crop": "giant_mushroom"},
    {"art": "red_mushroom", "variants": ["toadstool", "poison_path"], "extra": {"_streetArt": "red_mushroom"}, "crop": "mushroom_bush"},
    {"art": "healing_mushrooms", "variants": ["confusion_path", "paralysis_path", "toadstool"], "extra": {"_streetArt": "healing_mushrooms", "gasEmitter": true, "gasKind": "healing"}, "crop": "mushroom", "weight": 0.08},
    {"art": "luminous_bulbs", "variants": ["toadstool", "old_growth_path", "confusion_path"], "extra": {"_streetArt": "luminous_bulbs"}, "crop": "mushroom"},
    {"art": "bone_fragments", "variants": ["haunted_forest_path", "spider_path", "snare"], "extra": {"_streetArt": "bone_fragments"}, "crop": "bone_fragments"},
    {"art": "dusty_stones", "variants": ["barricade", "snare"], "extra": {"_streetArt": "dusty_stones", "requiredTier": 1, "yieldTier": 1}, "kind": "mineralrock"},
    {"art": "golden_bowl", "variants": ["golden", "golden_path"], "extra": {"_streetArt": "golden_bowl"}, "crop": "golden_bowl", "weight": 0.3},
    {"art": "golden_flowers", "variants": ["golden", "golden_path", "promenade"], "extra": {"_streetArt": "golden_flowers"}, "crop": "golden_flower"},
    {"art": "green_slick", "variants": ["slime_trail", "poison_path"], "extra": {"_streetArt": "green_slick"}, "crop": "slime_slick"},
    {"art": "dark_rubble", "variants": ["haunted_forest_path", "spider_path"], "extra": {"_streetArt": "dark_rubble"}, "crop": "flint"},
    {"art": "lavender_tree", "variants": ["confusion_path", "paralysis_path"], "extra": {"_streetArt": "lavender_tree", "species": "maple", "treeSpeciesFixed": true, "_objectArt": "lavender_tree", "variant": 3}, "kind": "tree"},
    {"art": "dark_urn", "variants": ["pottery", "haunted_forest_path", "confusion_path"], "extra": {"_streetArt": "dark_urn", "barrel": true, "barrelStyle": "street_decor_dark_urn"}, "kind": "chest", "weight": 0.08},
    {"art": "pottery_stack", "variants": ["pottery", "trade", "way_of_variety"], "extra": {"_streetArt": "pottery_stack", "barrel": true, "barrelStyle": "street_decor_pottery_stack"}, "kind": "chest"}
  ];
  function approvedDecorationRows(variant) {
    const available = APPROVED_DECORATIONS.filter(p => p.variants.includes(variant));
    return [false, true].map(trees => {
      const choices = available.filter(p => (p.kind === 'tree') === trees);
      const weight = choices.reduce((sum,p) => sum + (p.weight ?? 1),0);
      const scatter = ['snare', 'barricade'].includes(variant) && !trees;
      const dense = variant === 'way_of_variety' && !trees;
      return { step: dense ? () => root.WorldGen.CELL_M / 2 : scatter ? () => root.WorldGen.CELL_M : trees ? 35 : 14,
        fill: dense,
        max: dense ? null : trees ? 12 : 70, side: scatter ? at => at.side : 'both',
        start: at => scatter ? at.start : trees ? 3 : 1, walk: VERGE_MAX_CELLS, groundOnly:true,
        stream:'approved-decorations-' + (trees ? 'trees' : 'ground'),
        // Weight also limits absolute frequency when a rare prop is the only choice.
        draw: at => {
          at.gap = !dense && at.rng() >= (trees ? .65 : .72) * Math.min(1, weight / Math.max(1, choices.length));
          if (scatter) {
            at.side = at.rng() < .5 ? -1 : 1;
            at.start = 1 + Math.floor(at.rng() * VARIANT_BY_ID[variant].terrainVergeCells);
          }
        },
        skip:at => at.gap || !choices.length,
        emit: (D,at,c) => {
          const id=D.WG.cellId('route_'+D.v,D.tx,D.ty,c.ix,c.iy);
          let pick=hash01(id+'|approved')*weight, choice=choices[choices.length-1];
          for(const p of choices) {pick-=p.weight??1;if(pick<0){choice=p;break;}}
          commonFind([choice])(D,at,c);
        } };
    });
  }
  const COMMON_ROCK = { kind: 'mineralrock', extra: { requiredTier: 1, yieldTier: 1 } };
  const OLD_TREE = { kind: 'tree', extra: { species: 'maple', treeSpeciesFixed: true, variant: 3 } };
  const DARK_TREE = { kind: 'tree', extra: { species: 'maple', treeSpeciesFixed: true, variant: 3, _objectArt: 'dead_tree' } };
  const BARRICADE_STRAY_MAX = 6;
  const BARRICADE_STAKE_SCATTER = {
    step: 14, max: BARRICADE_STRAY_MAX, stream: 'barricade-stake-scatter', walk: 3, gate: 'streetObstacle',
    draw: at => { at.gap = at.rng() < .5; at.side = at.rng() < .5 ? -1 : 1; at.start = 1 + Math.floor(at.rng() * 3); },
    skip: at => at.gap, side: at => at.side, start: at => at.start,
    emit: (D, at, c) => D.res.objects.push(D.WG.makeObject('stakes', D.cx(c.ix), D.cy(c.iy),
      D.WG.cellId('stakes_barr_scatter', D.tx, D.ty, c.ix, c.iy),
      { _street: D.v, _streetScenery: true, _streetScatter: true, _spawnClass: 'streetObstacle' })),
  };
  const OVERGROWN_STAGES = [
    { kind: 'tree', variant: 1, _objectArt: 'conifer_tree' },
    { kind: 'tree', variant: 2, _objectArt: 'conifer_tree' },
    { kind: 'tree', variant: 3, _objectArt: 'conifer_tree' },
    { kind: 'tree', variant: 3, _objectArt: 'dead_tree' },
    { kind: 'tree_stump', _streetArt: 'stump' },
  ];
  function overgrownLayout(length) {
    const cell = root.WorldGen.CELL_M, step = cell * 2;
    const perStage = Math.floor((length + cell) / (step * OVERGROWN_STAGES.length));
    const count = perStage * OVERGROWN_STAGES.length;
    // Leave one empty cell between seats; the shrine follows the last stump.
    const span = count ? count * step - cell : 0;
    const offset = (length - span) / 2;
    return { step, perStage, count, offset, shrineM: offset + span };
  }
  const VERGE_ROWS = {
    // One colony seed per section. Its subsequent growth is saved local state,
    // advanced only by CreepingVines while a living patch is on screen.
    paralysis_path: [{ step:21, max:1, side:at => at.side, retry:true, walk:1,
      gate:'hazard', groundOnly:true, stream:'creeping-vine-seed',
      draw:at => {at.side=at.rng()<.5 ? -1 : 1;},
      emit:(D,at,c) => {
        const id=D.WG.cellId('vine_seed',D.tx,D.ty,c.ix,c.iy);
        D.res.wildplants.push(D.WG.makeWildplant('creeping_vine',D.cx(c.ix),D.cy(c.iy),id,
          {_street:D.v,_creepingVine:true,_vineColony:id,_plantArt:'creeping_vine',_ix:c.ix,_iy:c.iy}));
      } }],
    // Two clear cross-sections per eight samples leave connected interior
    // ground for cave-ins; rocks keep their ordinary occupancy protection.
    rocky_path: [{ step: () => root.WorldGen.CELL_M, crossRoad: true, walk: 1,
      skip: at => at.n % 8 === 3 || at.n % 8 === 4,
      emit: commonFind([COMMON_ROCK, { crop: 'flint' }, { crop: 'rubble' }]) }],
    grassy_lane: [{ step: () => root.WorldGen.CELL_M / 2, crossRoad: true, walk: 2,
      emit: commonFind([{ crop: 'longgrass' }]) }],
    old_growth_path: [{ step: 21, side: 'both', walk: 1, emit: commonFind([OLD_TREE]) },
      { step: 14, side: 'both', walk: 1, emit: commonFind([{ crop: 'mushroom' }]) }],
    // Permanent one-cell maws alternate between the route and its verge:
    // one opportunity every 70 m, with occupied or unsafe cells left empty.
    haunted_forest_path: [{ step: 140, offset: () => 35, onRoad: true, gate: 'hazard',
      emit: commonFind([{ kind: 'ground_hole', extra: { depth: 0 } }]) },
      { step: 140, offset: () => 105, side: at => at.n % 2 ? -1 : 1, walk: 2, gate: 'hazard', groundOnly: true,
        emit: commonFind([{ kind: 'ground_hole', extra: { depth: 0 } }]) },
      { step: 21, side: 'both', walk: 1, emit: commonFind([DARK_TREE]) },
      { step: 49, side: 'both', walk: 2, gate: 'headstone', emit: commonFind([{ kind: 'headstone' }]) },
      { step: 21, side: 'both', walk: 1, emit: commonFind([{ crop: 'mushroom' }]) }],
    // Finds stand on the road or path itself and two verge cells either side
    // (Grassy Lane's cross-section); none blocks movement.
    way_of_variety: [{ step: () => root.WorldGen.CELL_M / 2, crossRoad: true, walk: 2,
      gate: 'reward', emit: (D, at, c) => {
        const id = D.WG.cellId('route_' + D.v, D.tx, D.ty, c.ix, c.iy);
        const rare = hash01(id + '|variety-special');
        const choices = rare < .12
          ? ['potato', 'cress', 'onion', 'nut'].map(crop => ({ crop }))
          : rare < .18
            ? [{ kind: 'mineralrock', extra: { yieldTier: 2, requiredTier: 1 } },
              { kind: 'mineralrock', extra: { deposit: GEM_DEPOSITS.quartz.item,
                yieldTier: GEM_DEPOSITS.quartz.yieldTier, requiredTier: GEM_DEPOSITS.quartz.requiredTier } }]
            : [{ crop: 'petnip' }, { crop: 'berry' }, { crop: 'shrub' }, { crop: 'mushroom' },
              { crop: 'flint' }, { crop: 'rubble' }, COMMON_ROCK,
              { kind: 'chest', extra: { barrel: true, barrelStyle: 'clay_pot' } },
              { kind: 'chest', extra: { barrel: true, barrelStyle: 'barrel' } }];
        commonFind(choices)(D, at, c);
      } }],
    berry: BERRY_LANE_ROWS, berry_trail: BERRY_LANE_ROWS, pottery: POTTERY_ROWS, trade: TRADE_ROWS,
    // FULLY HEDGED: half-cell samples so a diagonal lane's kerb cells are all
    // reached (a claimed cell is simply skipped), no gate stations. Both rows
    // adjoin the road; occupied cells leave gaps instead of displacing hedges.
    hedgerow: [{ step: () => root.WorldGen.CELL_M / 2, side: 'both', walk: 1,
      emit: (D, at, c) => D.res.wildplants.push(D.WG.makeWildplant('shrub', D.cx(c.ix), D.cy(c.iy),
        D.WG.cellId('hedge', D.tx, D.ty, c.ix, c.iy), { _street: D.v, _ix:c.ix, _iy:c.iy, _streetArt: 'clipped' })) }],
    // One aligned life-cycle row. Blocked cells leave gaps without moving
    // later stages or pushing trees out into an extra row.
    overgrown: [{ step: () => overgrownLayout(0).step,
      offset: D => overgrownLayout(D.lengthM()).offset,
      samples: D => overgrownLayout(D.lengthM()).count, side: () => 1, walk: 1,
      emit: (D, at, c) => {
        const stage = Math.floor(at.n / overgrownLayout(D.lengthM()).perStage);
        const { kind, ...look } = OVERGROWN_STAGES[stage];
        D.res.objects.push(D.WG.makeObject(kind, D.cx(c.ix), D.cy(c.iy),
          D.WG.cellId('tree_og', D.tx, D.ty, c.ix, c.iy),
          { ...look, _street: D.v, ...(kind === 'tree'
            ? { species: VARIANT_BY_ID[D.v].treeSpecies, treeSpeciesFixed: true } : {}) }));
      } }],
    // Repeating loose scallops: three caps, a breathing gap, then the opposite
    // verge. Two of every three groups have a giant in their centre.
    toadstool: [{ step: () => root.WorldGen.CELL_M * 2, onRoad: true,
      emit: (D, at, c) => {
        if (hash01(D.WG.cellId('wp_ts', D.tx, D.ty, c.ix, c.iy) + '|density') < .30) return;
        const medium = at.n % 2 === 1;
        D.res.wildplants.push(D.WG.makeWildplant(medium ? 'mushroom_bush' : 'mushroom',
          D.cx(c.ix), D.cy(c.iy), D.WG.cellId('wp_ts', D.tx, D.ty, c.ix, c.iy),
          { _street: D.v, ...(medium ? { _streetArt: 'red_mushroom' } : { _plantArt: 'ordinary' }) }));
      } }, { step: TOADSTOOL_STEP_M, max: TOADSTOOL_MAX,
      skip: (at) => at.n % 4 === 3,
      side: (at) => Math.floor(at.n / 4) % 2 ? -1 : 1,
      walk: 1,
      emit: (D, at, c) => {
        if (hash01(D.WG.cellId('wp_ts', D.tx, D.ty, c.ix, c.iy) + '|density') < .30) return;
        const giant = at.n % 4 === 1 && Math.floor(at.n / 4) % TOADSTOOL_GIANT_EVERY_GROUPS < TOADSTOOL_GIANT_GROUPS;
        const look = giant ? { _streetArt: 'spotted_mushroom' }
          : at.n % 4 === 0 ? { _plantArt: 'ordinary' } : { _streetArt: 'red_mushroom' };
        D.res.wildplants.push(D.WG.makeWildplant(giant ? 'giant_mushroom' : look._plantArt ? 'mushroom' : 'mushroom_bush',
          D.cx(c.ix), D.cy(c.iy), D.WG.cellId('wp_ts', D.tx, D.ty, c.ix, c.iy), { _street: D.v, ...look }));
      } },
      // Mix small caps and medium clusters across both two-cell verges.
      // Earlier plants, lamps and blocked cells keep their existing seats.
      { step: () => root.WorldGen.CELL_M / 2, max: TOADSTOOL_COVER_MAX,
        side: 'both', walk: 2, fill: true, groundOnly: true,
        emit: (D, at, c) => {
        if (hash01(D.WG.cellId('wp_ts', D.tx, D.ty, c.ix, c.iy) + '|density') < .30) return;
          const look = at.n % 31 === 17 ? { _streetArt:'healing_mushrooms', gasEmitter:true, gasKind:'healing' }
            : (c.ix + c.iy) % 2 === 0 ? { _plantArt: 'ordinary' }
            : { _streetArt: at.n % 2 ? 'toadstool_cluster' : 'red_mushroom' };
          // A cluster of small caps picks like a single cap; only the big red
          // one is woody enough to want the axe.
          const crop = look._streetArt === 'red_mushroom' ? 'mushroom_bush' : 'mushroom';
          D.res.wildplants.push(D.WG.makeWildplant(crop,
            D.cx(c.ix), D.cy(c.iy), D.WG.cellId('wp_ts', D.tx, D.ty, c.ix, c.iy), { _street: D.v, ...look }));
        } }],
    // Alternate along each verge, with the opposite species across the road:
    // half apples, half mature deciduous maples on clear ground.
    orchard: [{ step: ORCHARD_STEP_M, max: ORCHARD_MAX, side: 'both',
      emit: (D, at, c, side) => {
        const apple = (Math.floor(at.s / ORCHARD_STEP_M) + (side === 1 ? 0 : 1)) % 2 === 0;
        D.res.objects.push(D.WG.makeObject(apple ? 'fruittree' : 'tree', D.cx(c.ix), D.cy(c.iy),
          D.WG.cellId(apple ? 'ft_lane' : 'tree_lane', D.tx, D.ty, c.ix, c.iy),
          apple ? { species: D.WG.fruitTreeSpecies(D.WG.cellHash(D.tx, D.ty, c.ix, c.iy), undefined, VARIANT_BY_ID[D.v].rareFruitSpecies), wild: true, _street: D.v }
            : { species: VARIANT_BY_ID[D.v].treeSpecies, treeSpeciesFixed: true, variant: 3, _street: D.v }));
      } }],
    // Dense ribbons of COIN SEATS on both verges, one per free cell; sampling
    // below cell width also covers diagonal roads. Nothing lies there until
    // the road's golden shrine is visited (Shrines.SHRINE_KINDS.golden_idol —
    // the coin spree, app.js _coinBurstInteract): the seats ride on the shrine
    // (`coinSeats`). They claim no cell, so the shrine and the day's coins may
    // stand on the verge they line.
    golden: [{ step: GOLDEN_STEP_M, side: 'both', fill: true, claim: false,
      emit: (D, at, c) => {
        const seats = D.res.coinSeats.get(D.rec.key) || new Map();
        D.res.coinSeats.set(D.rec.key, seats);
        const id = D.WG.cellId('golden_coin', D.tx, D.ty, c.ix, c.iy);
        if (!seats.has(id)) seats.set(id, { x: D.cx(c.ix), y: D.cy(c.iy), id });
      } }],
    burned: [
      // The debris: tar pits and stakes, side and kind off the row's stream.
      { step: BURNED_STEP_M, max: BURNED_MAX, stream: true, gate: 'streetObstacle',
        draw: (at) => { at.side = at.rng() < 0.5 ? 1 : -1; at.tar = at.rng() < 0.5; },
        side: (at) => at.side,
        emit: (D, at, c) => {
          const kind = at.tar ? 'tar' : 'stakes';
          D.res.objects.push(D.WG.makeObject(kind, D.cx(c.ix), D.cy(c.iy),
            D.WG.cellId(kind, D.tx, D.ty, c.ix, c.iy), { _street: D.v }));
          D.res.slowCells.set(c.iy * D.N + c.ix, kind);
        } },
      // Placed torches reuse the cave torch's animated art and warm light,
      // dressed after the debris without disturbing its stream or seats.
      { step: BURNED_TORCH_STEP_M, retry: true,
        side: (at) => Math.floor(at.s / BURNED_TORCH_STEP_M) % 2 ? -1 : 1,
        emit: (D, at, c) => D.res.objects.push(D.WG.makeObject('torch', D.cx(c.ix), D.cy(c.iy),
          D.WG.cellId('torch_burned', D.tx, D.ty, c.ix, c.iy), { _street: D.v })) },
    ],
  };
  // The OLD TRADE ROAD (internally "bandit"): fixed MD road identity.
  // Not a row of the table (it dresses nothing of its own — the wagon
  // look is loot.js chestLook's); its story is here beside the others. A LOOK
  // and a story only: no `attracts` (the dogs no longer work Major-and-Medium road verges —
  // the owner's safety pass, Sep 2026), no foe, no trap.
  // Shared roadside ground/lamp palette; MD/LG paving is owned by
  // RoadSurfaces. This palette never enters variant selection or dressing.
  const SUPPRESSED_STYLE = {
    id: 'suppressed', lampGlow: '#87c6b9', lampSpacingMul: 2,
    stone: { weathered: '#485553', restored: '#485553', pattern: 'rift', accent: '#66a99e' },
  };
  function pavementFor(variant) {
    return (variant === SUPPRESSED_STYLE.id ? SUPPRESSED_STYLE : VARIANT_BY_ID[variant])?.stone || null;
  }
  function pavementVariantFor(tags, variant) {
    return sizeOfTags(tags) === 'major' ? null : variant;
  }
  const BANDIT_STORY = {
    story: 'street_bandit', title: 'Old Trade Road',
    body: 'Deep wheel ruts run past the remains of broken wagons. You follow the old trade road.',
    flash: 'Old trade road. Wheel ruts.',
    // Medium road lamps stay torch orange.
    lampGlow: '#ff8c2a',
  };
  const HIGHWAY_STORY = {
    story: 'street_highway', art: 'street_highway', title: 'Ancient Highway',
    body: 'The ancient highway lies empty. After dark, its curse drains your strength.',
    flash: 'An ancient, cursed highway.', lampGlow: '#b2a8cf',
  };
  function roadStoryFor(rec) {
    const WG = root.WorldGen;
    if (!WG || !rec) return null;
    const tier = WG.classifyLine('transportation', rec.tags || rec);
    return tier === WG.T.ROAD_LG ? HIGHWAY_STORY : tier === WG.T.ROAD_MD ? BANDIT_STORY : null;
  }
  function roadStoryAt(entry, ix, iy) {
    const WG = root.WorldGen, N = entry?.cellsPerEdge;
    if (!WG || !(N > 0) || ix < 0 || iy < 0 || ix >= N || iy >= N) return null;
    let best = null, distance = Infinity;
    const scale = N / (entry.streetIndex?.extent || 4096), x = ix + .5, y = iy + .5;
    for (const rec of entry.streetIndex?.lines || []) {
      const story = roadStoryFor(rec);
      if (!story) continue;
      for (let i = 1; i < rec.line.length; i++) {
        const a = rec.line[i - 1], b = rec.line[i];
        const ax = a.x * scale, ay = a.y * scale, dx = (b.x - a.x) * scale, dy = (b.y - a.y) * scale;
        const len2 = dx * dx + dy * dy, u = len2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2)) : 0;
        const d = Math.hypot(x - ax - u * dx, y - ay - u * dy);
        if (d < distance || d === distance && story === HIGHWAY_STORY) { distance = d; best = story; }
      }
    }
    const terrain = entry.grid?.[iy * N + ix];
    return best || (terrain === WG.T.ROAD_LG ? HIGHWAY_STORY : terrain === WG.T.ROAD_MD ? BANDIT_STORY : null);
  }
  // The story row of the street at a tile cell: a Major/Medium band's own
  // road story, else the cell's variant mark. The feet's story (app.js
  // _tickStreetStory) and a road tap's name (interact.js flavor) share it.
  function streetStoryAt(entry, ix, iy) {
    const N = entry?.cellsPerEdge;
    if (!(N > 0) || ix < 0 || iy < 0 || ix >= N || iy >= N) return null;
    const i = iy * N + ix;
    if (entry.roadClass && (entry.roadClass[i] & root.WorldGen.ROAD_CLASS_MAJOR_BAND)) return roadStoryAt(entry, ix, iy);
    const code = entry.streetMarks ? entry.streetMarks[i] : 0;
    return code ? variantByCode(code) : null;
  }
  // The street a tapped cell names. A Nexus clears the dressing marks it
  // covers (WorldGen clearZoneAmbientSteps) yet a path keeps its theme there
  // (only minor roads are cut, suppressNexusRoadThemesSteps), so an unmarked
  // cell falls back to mark()'s own test: the cell's owner is a dressing
  // line whose band and verge reach it.
  const _ownerByIndex = new WeakMap();
  function streetNameAt(entry, ix, iy) {
    const row = streetStoryAt(entry, ix, iy);
    const idx = entry?.streetIndex, N = entry?.cellsPerEdge;
    if (row || !idx?.dressingLines || !(N > 0) || ix < 0 || iy < 0 || ix >= N || iy >= N) return row;
    let cached = _ownerByIndex.get(idx);
    if (!cached || cached.N !== N) _ownerByIndex.set(idx, cached = { N, at: variantOwner(idx, N) });
    const v = cached.at(ix, iy), owned = v && VARIANT_BY_ID[v];
    if (!owned) return null;
    const CELL_M = root.WorldGen.CELL_M, scale = N / (idx.extent || 4096), x = ix + .5, y = iy + .5;
    for (const rec of idx.dressingLines) {
      if (rec.variant !== v) continue;
      const reach = (rec.halfW + CELL_M) / CELL_M;
      for (let i = 1; i < rec.line.length; i++) {
        const a = rec.line[i - 1], b = rec.line[i];
        const ax = a.x * scale, ay = a.y * scale, dx = (b.x - a.x) * scale, dy = (b.y - a.y) * scale;
        const len2 = dx * dx + dy * dy, u = len2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2)) : 0;
        if (Math.hypot(x - ax - u * dx, y - ay - u * dy) <= reach) return owned;
      }
    }
    return null;
  }
  // The road a tap at a FRACTIONAL tile cell (fx, fy) actually lands on. A
  // cell can be crossed by several bands (a junction, a path beside a road)
  // or only clipped by one, so each way that reaches the cell is tested at
  // the tap's own point against the band the overlay strokes (round-capped,
  // WorldGen.roadOverlayWidthM wide; lot lanes are never drawn). The nearest
  // centreline holding the point wins. Its name: an MD/LG road's story, else
  // the themed dressing section drawn over it there (dressingLines, after any
  // Nexus cut), else none. Returns { tier, row } on a band, null off every
  // band, or undefined when the tile has no line geometry to test.
  // A band narrower than a fingertip (a 2 m footway is under a third of a
  // 7 m cell) is hit within TAP_MIN_HALF_M of its centreline instead, so a
  // tap on a drawn path names it; wider bands keep their own edge.
  function roadAtPoint(entry, fx, fy) {
    const WG = root.WorldGen, N = entry?.cellsPerEdge, E = entry?.tileEdgeM;
    const layer = entry?.layers?.find(l => l.name === 'transportation');
    if (!WG || !layer || !(N > 0) || !(E > 0)) return undefined;
    const mvtToM = E / (layer.extent || 4096), px = fx * E / N, py = fy * E / N;
    const distM = (line, k) => {
      let best = Infinity;
      for (let i = 1; i < line.length; i++) {
        const ax = line[i - 1].x * k, ay = line[i - 1].y * k;
        const dx = line[i].x * k - ax, dy = line[i].y * k - ay, len2 = dx * dx + dy * dy;
        const u = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
        best = Math.min(best, Math.hypot(px - ax - u * dx, py - ay - u * dy));
      }
      return best;
    };
    let hit = null;
    for (let fi = 0; fi < layer.features.length; fi++) {
      const f = layer.features[fi];
      if (f.type !== 2 || !f.geom || WG.isLotLane(f.tags)) continue;
      const tier = WG.classifyLine('transportation', f.tags || {});
      const halfM = WG.roadOverlayWidthM(f.tags || {}) / 2;
      if (tier == null || !(halfM > 0)) continue;
      for (const line of f.geom) {
        if (!line || line.length < 2) continue;
        const d = distM(line, mvtToM);
        if (d <= Math.max(halfM, TAP_MIN_HALF_M) && (!hit || d < hit.d)) hit = { d, fi, halfM, tier, tags: f.tags };
      }
    }
    if (!hit) return null;
    let row = roadStoryFor({ tags: hit.tags });
    const idx = entry.streetIndex;
    if (!row && idx?.dressingLines) {
      // A dressing section is cut from the hit's own way: the same feature
      // (fi, the index's own), or — a path rebuilt from several fragments —
      // a band of the hit's width whose centreline agrees with it at the
      // point. A themed neighbour's band that merely overlaps the point (a
      // path at a junction's centre) names nothing on the road.
      const k = E / (idx.extent || 4096);
      let best = Infinity;
      for (const rec of idx.dressingLines) {
        const owned = VARIANT_BY_ID[rec.variant];
        if (!owned) continue;
        const d = distM(rec.line, k);
        const same = rec.fi === hit.fi
          || (Math.abs(rec.halfW - hit.halfM) < 1e-6 && Math.abs(d - hit.d) <= DRESSING_MATCH_M);
        if (d <= Math.max(rec.halfW, TAP_MIN_HALF_M) && same && d < best) { best = d; row = owned; }
      }
    }
    return { tier: hit.tier, row };
  }
  const DRESSING_MATCH_M = 0.5;
  const TAP_MIN_HALF_M = 2.5;
  // Per-cell marks (dress().marks): a variant's code 1..n, BANDIT_CODE for a
  // plain Major-and-Medium road cell (resolved from roadClass by the caller).
  function variantByCode(code) { return STREET_VARIANTS[code - 1] || null; }
  // Compact map suffix after the official street name; story titles stay full.
  function labelName(row) {
    if (!row) return '';
    return String(row.label || row.title || '').replace(/^(the|a)\s+/i, '')
      .replace(/^Way of /i, '')
      .replace(/\s+(Road|Lane|Way|Row|Street|Path|Trail)$/i, '')
      .replace(/(^|\s)(\S+)/g, (m, gap, word) => gap +
        (gap && /^(of|the|and)$/i.test(word) ? word.toLowerCase() : word[0].toUpperCase() + word.slice(1)));
  }

  // ── Names and keys ──────────────────────────────────────────────────────
  function normName(name) {
    return String(name || '').toLowerCase().replace(/ß/g, 'ss')
      .normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/\s+/g, ' ').trim();
  }
  function parishOf(tx, ty) { return `${Math.floor(tx / PARISH_TILES)},${Math.floor(ty / PARISH_TILES)}`; }
  function streetKey(name, tx, ty) { return `${normName(name)}|${parishOf(tx, ty)}`; }
  // An unnamed way: its own geometry in the tile (tile-local MVT ends).
  function anonKey(tx, ty, line) {
    const path = canonicalPaths([line])[0] || line;
    const a = path[0], z = path[path.length - 1];
    return `~${tx},${ty}|${a.x},${a.y}|${z.x},${z.y}|${path.length}`;
  }

  // Which size a way is, off its terrain tier. Rail/transit/ferry are not
  // streets (classifyLine's fallback would call them ROAD).
  const NON_STREET = new Set(['rail', 'transit', 'ferry', 'aerialway']);
  function sizeOfTags(tags) {
    const WG = root.WorldGen;
    const t = tags || {};
    const c = t.class || '';
    if (root.Streets?.isWalkingPath(t)) return 'path';
    if (NON_STREET.has(c)) return null;
    const tier = WG.classifyLine('transportation', t);
    if (tier === WG.T.ROAD_MD || tier === WG.T.ROAD_LG) return 'major';
    if (tier === WG.T.ROAD) return 'minor';
    return null;
  }
  // Is this a way a vehicle drives (junction / dead-end tests)?
  function isVehicleTags(tags) {
    const WG = root.WorldGen;
    const c = (tags && tags.class) || '';
    if (c === 'rail' || c === 'transit' || c === 'ferry' || c === 'aerialway') return false;
    const tier = WG.classifyLine('transportation', tags || {});
    return tier === WG.T.ROAD || tier === WG.T.ROAD_MD || tier === WG.T.ROAD_LG;
  }

  // Rarity and choice have independent hash lanes. Names and surroundings
  // redistribute the special roads; they never increase their total share.
  function selectionWeights(name, size, context, baseline = false, rows = STREET_VARIANTS) {
    const baseWeightFor = row => size === 'path' ? row.pathWeight || 0 : row.share;
    const weights = rows.filter(row => (size === 'path' ? row.pathWeight > 0 : row.size === size && !!row.baseline === baseline) && baseWeightFor(row) > 0).map(row => {
      const baseWeight = baseWeightFor(row);
      const named = !!(name && row.words && row.words.test(name));
      const nameMultiplier = named ? Math.max(1, Math.min(NUDGED_SHARE_MAX, baseWeight * (row.nudge || NAME_NUDGE)) / baseWeight) : 1;
      const contextMultiplier = root.ZoneVariants?.affinityMultiplier(row.affinities, context) || 1;
      return { id: row.id, baseWeight, nameMultiplier, contextMultiplier,
        weight: baseWeight * nameMultiplier * contextMultiplier };
    });
    const golden = size === 'minor' && weights.find(row => row.id === 'golden');
    const goldenShare = golden ? golden.baseWeight / MINOR_VARIANT_SHARE : 0;
    const total = weights.reduce((sum, row) => sum + (row === golden ? 0 : row.weight), 0);
    for (const row of weights) row.probability = row === golden ? goldenShare : (1 - goldenShare) * row.weight / total;
    return weights;
  }
  function variantFor(key, name, size, context, rows = STREET_VARIANTS) {
    if (!key || !size || size === 'major') return null;
    const baseline = size === 'minor' && hash01('street|' + key) >= MINOR_VARIANT_SHARE;
    const weights = selectionWeights(name, size, context, baseline, rows);
    if (!weights.length) return null;
    let ticket = hash01(size === 'minor' ? 'street-kind|' + key : 'street-choice|' + key);
    const golden = size === 'minor' && weights.find(row => row.id === 'golden');
    if (golden) {
      if (ticket < golden.probability) return golden.id;
      ticket -= golden.probability;
    }
    for (const row of weights) {
      if (row === golden) continue;
      ticket -= row.probability;
      if (ticket < 0) return row.id;
    }
    return weights[weights.length - 1].id;
  }

  function baselineVariantFor(key, name, context) {
    const weights = selectionWeights(name, 'minor', context, true);
    let ticket = hash01('street-kind|' + key);
    for (const row of weights) {
      ticket -= row.probability;
      if (ticket < 0) return row.id;
    }
    return weights[weights.length - 1]?.id || null;
  }

  // Preserve the original rock substrate used to derive existing caves.
  // Surface rocks are reconciled against the final theme after Nexus coverage.
  function substrateVariantFor(key, name, size) {
    let cumulative = 0;
    const roll = hash01('street|' + key);
    for (const row of STREET_VARIANTS) {
      if (row.baseline || row.size !== size || row.id === 'golden' || row.id === 'thorny') continue;
      const share = row.id === 'hedgerow' || row.id === 'overgrown' ? 0.10 : row.share;
      cumulative += name && row.words && row.words.test(name)
        ? Math.min(NUDGED_SHARE_MAX, share * (row.nudge || NAME_NUDGE)) : share;
      if (roll < cumulative) return row.id;
    }
    return null;
  }

  const AFFINITY_SAMPLE_M = 20;
  const NEXUS_EXIT_AFFINITY_M = 150;
  // Influence travels along connected ways, never across the gap to a nearby
  // parallel road. Keep bridge/tunnel levels and road/path networks separate.
  function* nexusExitAffinitySteps(index, zone, N, mvtToM) {
    const coverage = zone?.coverage || zone?.idx;
    const empty = () => ({});
    if (!coverage || !zone?.anchors?.length) return empty;
    const groups = new Map(), graphs = new Map(), ext = index.extent;
    const networkKey = (size, tags = {}) => `${size}|${tags.layer || 0}|${tags.brunnel || ''}`;
    for (const rec of index.lines || []) {
      if (rec.size !== 'minor' && rec.size !== 'path') continue;
      const key = networkKey(rec.size, rec.tags);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(rec.line);
    }
    let work = 0;
    for (const [key, lines] of groups) {
      const nodes = new Map(), edges = new Map(), buckets = new Map();
      const node = p => {
        const id = `${p.x.toFixed(6)},${p.y.toFixed(6)}`;
        if (!nodes.has(id)) nodes.set(id, { ...p, id, edges: [], distance: Infinity, source: '', traits: [] });
        return nodes.get(id);
      };
      const cell = p => ({ x: Math.floor(p.x * N / ext), y: Math.floor(p.y * N / ext) });
      for (const line of yield* nodePathEndsSteps(lines)) for (let j = 1; j < line.length; j++) {
        let a = line[j-1], b = line[j];
        if (a.x > b.x || (a.x === b.x && a.y > b.y)) [a,b] = [b,a];
        const length = Math.hypot(b.x-a.x,b.y-a.y)*mvtToM;
        if (!length) continue;
        const count = Math.ceil(length / AFFINITY_SAMPLE_M);
        let previous = node(a);
        for (let k = 1; k <= count; k++) {
          const next = node({ x: a.x+(b.x-a.x)*k/count, y: a.y+(b.y-a.y)*k/count });
          const edgeKey = `${previous.id}|${next.id}`;
          if (!edges.has(edgeKey)) {
            const edge = { a: previous, b: next, length: length/count };
            edges.set(edgeKey, edge); previous.edges.push(edge); next.edges.push(edge);
            const ca = cell(previous), cb = cell(next);
            for (let y = Math.min(ca.y,cb.y); y <= Math.max(ca.y,cb.y); y++)
              for (let x = Math.min(ca.x,cb.x); x <= Math.max(ca.x,cb.x); x++) {
                const bucket = `${x},${y}`;
                if (!buckets.has(bucket)) buckets.set(bucket, []);
                buckets.get(bucket).push(edge);
              }
          }
          previous = next;
          if ((++work & 255) === 0) yield 'nexus exit graph';
        }
      }
      const heap = [];
      const before = (a,b) => a.distance < b.distance || (a.distance === b.distance && a.source < b.source);
      const push = item => {
        heap.push(item);
        for (let i = heap.length-1; i > 0;) {
          const parent = (i-1)>>1;
          if (!before(heap[i],heap[parent])) break;
          [heap[i],heap[parent]]=[heap[parent],heap[i]]; i=parent;
        }
      };
      const pop = () => {
        const first=heap[0], last=heap.pop();
        if (heap.length) {
          heap[0]=last;
          for (let i=0;;) {
            let next=i;
            for (const child of [i*2+1,i*2+2]) if (child<heap.length&&before(heap[child],heap[next])) next=child;
            if(next===i)break;
            [heap[i],heap[next]]=[heap[next],heap[i]];i=next;
          }
        }
        return first;
      };
      for (const n of nodes.values()) {
        const c=cell(n), slot=c.x>=0&&c.y>=0&&c.x<N&&c.y<N ? coverage[c.y*N+c.x] : 0;
        const anchor=slot&&zone.anchors[slot-1];
        if (!anchor) continue;
        const traits=root.ZoneVariants?.traitsFor(root.ZoneVariants.pick(anchor)) || [];
        if (!traits.length) continue;
        n.distance=0; n.source=`${anchor.kind}|${anchor.gx ?? slot},${anchor.gy ?? ''}`; n.traits=traits;
        push({ node:n, distance:0, source:n.source });
      }
      while (heap.length) {
        const item=pop(), n=item.node;
        if (item.distance!==n.distance||item.source!==n.source) continue;
        for (const edge of n.edges) {
          const next=edge.a===n?edge.b:edge.a, distance=n.distance+edge.length;
          if (distance>NEXUS_EXIT_AFFINITY_M) continue;
          if (distance>next.distance || (distance===next.distance && next.source<=n.source)) continue;
          next.distance=distance;next.source=n.source;next.traits=n.traits;
          push({node:next,distance,source:next.source});
        }
        if ((++work & 255) === 0) yield 'nexus exit affinity';
      }
      graphs.set(key,buckets);
    }
    return (p, size, tags) => {
      const bucket=graphs.get(networkKey(size,tags))?.get(`${Math.floor(p.x*N/ext)},${Math.floor(p.y*N/ext)}`);
      let best=null;
      for (const edge of bucket || []) {
        const {a,b}=edge, dx=b.x-a.x,dy=b.y-a.y,len2=dx*dx+dy*dy;
        const t=((p.x-a.x)*dx+(p.y-a.y)*dy)/len2;
        if(t < -1e-7 || t > 1+1e-7) continue;
        if(Math.hypot(p.x-a.x-t*dx,p.y-a.y-t*dy)>1e-5) continue;
        for (const [n,along] of [[a,t*edge.length],[b,(1-t)*edge.length]]) {
          const distance=n.distance+Math.max(0,along);
          if(distance>=NEXUS_EXIT_AFFINITY_M)continue;
          if(!best||distance<best.distance||(distance===best.distance&&n.source<best.source))best={...n,distance};
        }
      }
      const context={};
      if(best)for(const trait of best.traits)context[trait]=(1-best.distance/NEXUS_EXIT_AFFINITY_M)/best.traits.length;
      return context;
    };
  }


  // Final coverage is the same ownership field as Nexus art and lamp tint.
  // Eligible roads are wholly inside this tile; never consult loaded neighbours.
  // Canonical, unique segments make reversal and duplicate features immaterial.
  function* applyAffinitiesSteps(index, zone, N, mvtToM, geography = {}) {
    if (!index || !(N > 0) || !(mvtToM > 0)) return;
    const exitAffinity = yield* nexusExitAffinitySteps(index, zone, N, mvtToM);
    const localPathContext = pathContextSampler(index, zone, N, geography);
    const pathContext = (p, level = '0|') => {
      const [layer, brunnel] = level.split('|'), local = localPathContext(p);
      const influence = exitAffinity(p, 'path', { layer, brunnel });
      for (const [trait, amount] of Object.entries(influence)) local[trait] = (local[trait] || 0) + amount;
      const sum = Object.values(local).reduce((a,b) => a+b,0);
      for (const trait of Object.keys(local)) local[trait] /= sum;
      return local;
    };
    if (Number.isFinite(index.tx) && Number.isFinite(index.ty))
      yield* buildPathSectionsSteps(index, index.tx, index.ty, mvtToM, pathContext);
    const coverage = zone && (zone.coverage || zone.idx);
    const groups = new Map(), zoneTraits = new Map();
    const WG = root.WorldGen, nearby = new Map();
    const poiCells = new Set((geography.pois || []).filter(p => p.ix >= 0 && p.iy >= 0 && p.ix < N && p.iy < N).map(p => p.iy * N + p.ix));
    // Reuse public-frontage ground and reach. Roads and paths are routes,
    // not destinations: a road alone must not favour its own Lantern Row.
    const destinationAt = (x, y) => {
      if (x < 0 || y < 0 || x >= N || y >= N) return false;
      const key = y * N + x;
      if (nearby.has(key)) return nearby.get(key);
      const radius = WG.SPAWN_FRONTAGE;
      for (let iy = Math.max(0, y - radius); iy <= Math.min(N - 1, y + radius); iy++) {
        for (let ix = Math.max(0, x - radius); ix <= Math.min(N - 1, x + radius); ix++) {
          const i = iy * N + ix;
          const land = geography.grid && (root.Zones
            ? root.Zones.landAt(geography.grid, zone && zone.under, i) : geography.grid[i]);
          const publicArea = WG.PUBLIC_NEAR.has(land)
            && ![WG.T.ROAD, WG.T.ROAD_MD, WG.T.ROAD_LG, WG.T.PATH].includes(land);
          if (poiCells.has(i) || publicArea) { nearby.set(key, true); return true; }
        }
      }
      nearby.set(key, false);
      return false;
    };
    const cell = p => ({ x: Math.floor(p.x * N / index.extent), y: Math.floor(p.y * N / index.extent) });
    for (const rec of [...index.lines, ...(index.pathSections || [])]) {
      if (!rec.variantEligible || rec.size === 'major') continue;
      const key = rec.size + '|' + rec.affinityKey;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(rec);
    }
    for (const records of groups.values()) {
      const segments = new Map(), context = {}, ends = new Map();
      let total = 0, samples = 0;
      for (const rec of records) for (let i = 1; i < rec.line.length; i++) {
        let a = rec.line[i - 1], b = rec.line[i];
        if (a.x > b.x || (a.x === b.x && a.y > b.y)) [a, b] = [b, a];
        segments.set(`${a.x},${a.y}|${b.x},${b.y}`, [a, b, rec.tags]);
      }
      for (const [, [a, b, tags]] of [...segments].sort((a, b) => a[0].localeCompare(b[0]))) {
        for (const p of [a, b]) {
          const key = `${p.x},${p.y}`, end = ends.get(key);
          ends.set(key, { p, degree: (end ? end.degree : 0) + 1 });
        }
        const metres = Math.hypot(b.x - a.x, b.y - a.y) * mvtToM;
        if (!metres) continue;
        const count = Math.ceil(metres / AFFINITY_SAMPLE_M), weight = metres / count;
        for (let i = 0; i < count; i++) {
          const t = (i + .5) / count;
          const x = Math.floor((a.x + (b.x - a.x) * t) * N / index.extent);
          const y = Math.floor((a.y + (b.y - a.y) * t) * N / index.extent);
          const slot = coverage && x >= 0 && y >= 0 && x < N && y < N ? coverage[y * N + x] : 0;
          if (!zoneTraits.has(slot)) {
            const anchor = slot && zone.anchors[slot - 1];
            zoneTraits.set(slot, anchor && root.ZoneVariants ? root.ZoneVariants.traitsFor(root.ZoneVariants.pick(anchor)) : []);
          }
          if (records[0].size === 'path') {
            const nearby = pathContext({ x: a.x + (b.x-a.x)*t, y: a.y + (b.y-a.y)*t }, `${tags?.layer || 0}|${tags?.brunnel || ''}`);
            for (const [trait, amount] of Object.entries(nearby)) context[trait] = (context[trait] || 0) + weight * amount;
            total += weight;
            if ((++samples & 127) === 0) yield 'path affinity samples';
            continue;
          }
          const influence = exitAffinity({ x: a.x+(b.x-a.x)*t, y: a.y+(b.y-a.y)*t }, records[0].size, tags);
          const traits = zoneTraits.get(slot).slice();
          if (destinationAt(x, y)) traits.push('destination');
          if (traits.length) for (const trait of traits) context[trait] = (context[trait] || 0) + weight / traits.length;
          else context.neutral = (context.neutral || 0) + weight;
          total += weight;
          for (const [trait, amount] of Object.entries(influence)) {
            context[trait] = (context[trait] || 0) + weight * amount;
            total += weight * amount;
          }
          if ((++samples & 127) === 0) yield 'street affinity samples';
        }
      }
      // An actual road end near a destination favours the whole approach,
      // even when most of that approach runs through ordinary residential land.
      // Unique segment degrees ignore duplicates and internal feature cuts.
      const leadsSomewhere = [...ends.values()].some(({ p, degree }) => {
        const c = cell(p);
        return degree === 1 && destinationAt(c.x, c.y);
      });
      if (leadsSomewhere) { context.destination = (context.destination || 0) + total; total *= 2; }
      for (const trait of Object.keys(context)) context[trait] /= total;
      const first = records[0];
      const variant = root.StreetVariants.variantFor(first.affinityKey, first.name, first.size, context);
      for (const rec of records) {
        rec.affinityContext = context;
        rec.selectedVariant = variant;
        if (rec.fallbackVariant) rec.fallbackVariant = baselineVariantFor(rec.key, rec.name, context);
        rec.variant = !rec.variantRanges || rec.variantRanges.length ? variant : rec.fallbackVariant;
        rec.rocks = rocksFor(rec.key, rec.size, variant);
      }
      for (const rec of index.dressingLines || []) if ((rec.key === first.affinityKey
          || rec.affinityKey === first.affinityKey
          || (rec.baselineGap && (rec.key === first.affinityKey + '|baseline'
            || rec.affinityKey === first.affinityKey + '|baseline'))) && rec.size === first.size) {
        const selected = rec.baselineGap ? baselineVariantFor(first.affinityKey, first.name, context) : variant;
        rec.variant = rec.boundedAlternate ? alternateSectionVariant(selected, rec.size, rec.key) : selected;
        rec.affinityContext = context;
      }
      yield 'street affinities';
    }
    syncPathVariants(index);
    yield* boundSectionsSteps(index, mvtToM);
  }
  // Original substrate roll is retained only while building cave inputs.
  function substrateRocksFor(key, size, variant) {
    return size === 'minor' && variant !== 'hedgerow' && !!key
      && hash01('rocks|' + key) < ROCK_STREET_SHARE;
  }

  // Generic roadside rocks belong only to normal streets.
  function rocksFor(key, size, variant) {
    return !variant && substrateRocksFor(key, size, variant);
  }

  // Is the stretch of street `key` through lattice square (sx, sy) a bandit
  // stretch? A pure hash of the pair — the same for every player and tile.
  function stretchOf(gx, gy) {
    return { sx: Math.floor(gx / BANDIT_STRETCH_UNITS), sy: Math.floor(gy / BANDIT_STRETCH_UNITS) };
  }
  function isBanditStretch(key, sx, sy) {
    return !!key && hash01(`bandit|${key}|${sx},${sy}`) < BANDIT_STRETCH_SHARE;
  }

  // ── The name vote ───────────────────────────────────────────────────────
  const vkey = (x, y) => (x + 16384) * 65536 + (y + 16384);
  function nameVote(tnLayer) {
    const m = new Map();
    if (!tnLayer) return m;
    for (const f of tnLayer.features) {
      const name = f.tags && f.tags.name;
      if (!name || !f.geom) continue;
      for (const line of f.geom) for (const p of line) m.set(vkey(p.x, p.y), name);
    }
    return m;
  }
  // The name most of the line's vertices hit, or null.
  function lineName(line, vote) {
    if (!vote || !vote.size) return null;
    let best = null, bestN = 0;
    const counts = new Map();
    for (const p of line) {
      const n = vote.get(vkey(p.x, p.y));
      if (!n) continue;
      const c = (counts.get(n) || 0) + 1;
      counts.set(n, c);
      if (c > bestN) { bestN = c; best = n; }
    }
    return best;
  }

  // ── Walking a line ──────────────────────────────────────────────────────
  // Calls cb(s, x, y, nx, ny) every `step` metres of arclength from `s0`,
  // with the point and the LEFT normal of its segment (streets.js's
  // convention: left of (dx, dy) is (dy, -dx)). One pass over the vertices —
  // never Streets.pointAtM per sample, which walks from the start each time.
  function sampleLine(line, mToM, step, s0, cb) {
    const steps = sampleLineSteps(line, mToM, step, s0, cb);
    while (!steps.next().done) {}
  }

  // A long, densely sampled road must not monopolize a raster slice. Preserve
  // callback order (including off-tile RNG draws and early termination).
  function* sampleLineSteps(line, mToM, step, s0, cb) {
    if (!line || line.length < 2 || !(step > 0)) return;
    let acc = 0, next = s0 > 0 ? s0 : 0, samples = 0;
    for (let i = 1; i < line.length; i++) {
      if ((i & 127) === 0) yield 'street sampling vertices';
      const ax = line[i - 1].x * mToM, ay = line[i - 1].y * mToM;
      const dx = line[i].x * mToM - ax, dy = line[i].y * mToM - ay;
      const seg = Math.hypot(dx, dy);
      if (!(seg > 0)) continue;
      const ux = dx / seg, uy = dy / seg;
      while (next <= acc + seg) {
        const u = next - acc;
        if (cb(next, ax + ux * u, ay + uy * u, uy, -ux) === false) return;
        next += step;
        if ((++samples & 31) === 0) yield 'street sampling';
      }
      acc += seg;
    }
  }

  // ── The index (built in rasterizeTileSteps, pure MVT) ────────────────────
  // lines: every MAJOR line and every MINOR line of the transportation layer
  //   { fi, li, line, tags, size, name, key, variant, rocks, halfW, lineKey }
  //   (halfW in metres, WorldGen.roadOverlayWidthM / 2: the drawn band's).
  // hoardPois: the POI points a café hoard may be buried beside — the tile's
  //   OWN café points (inside the square: point ownership, never a neighbour
  //   scan), or its own commercial points when it has no café — each
  //   { x, y, gk } (tile-local MVT, gk the GLOBAL point), sorted by
  //   hoardPick(gk). dress seats the first HOARDS_PER_TILE that seat.
  // roadClass: stamped on by stampBanditStretchesSteps (the tile's resolved
  //   roadClass, kerb buffer included) so the dressing can read the buffer.
  // A generator for the tile-build rule: one yield per INDEX_YIELD_LINES.
  const INDEX_YIELD_LINES = 256;
  // Reconstruct canonical paths before sampling. Splitting a line into MVT
  // features, reversing it, or repeating a reversed segment cannot reroll
  // its dressing or restart the coin/plant spacing at artificial cuts.
  function canonicalPaths(lines, throughJunctions = false) {
    const nodes = new Map(), edges = new Set();
    const pointKey = p => `${p.x},${p.y}`;
    const compare = (a, b) => a.x - b.x || a.y - b.y;
    const node = p => {
      const key = pointKey(p);
      if (!nodes.has(key)) nodes.set(key, { key, p, next: new Set() });
      return nodes.get(key);
    };
    const edgeKey = (a, b) => a < b ? `${a}|${b}` : `${b}|${a}`;
    for (const line of lines) for (let i = 1; i < line.length; i++) {
      const a = node(line[i - 1]), b = node(line[i]);
      if (a.key === b.key) continue;
      a.next.add(b.key); b.next.add(a.key); edges.add(edgeKey(a.key, b.key));
    }
    const sorted = [...nodes.values()].sort((a, b) => compare(a.p, b.p));
    const out = [];
    const walk = (start, next) => {
      const path = [start.p];
      let a = start, b = nodes.get(next);
      while (edges.delete(edgeKey(a.key, b.key))) {
        path.push(b.p);
        if ((!throughJunctions && b.next.size !== 2) || b.key === start.key) break;
        const dx = b.p.x - a.p.x, dy = b.p.y - a.p.y;
        const forward = [...b.next].filter(k => k !== a.key && edges.has(edgeKey(b.key, k)))
          .sort((ka,kb) => {
            const score = k => { const p = nodes.get(k).p, x = p.x-b.p.x, y = p.y-b.p.y; return (dx*x+dy*y)/Math.hypot(x,y); };
            return score(kb)-score(ka) || compare(nodes.get(ka).p,nodes.get(kb).p);
          })[0];
        if (!forward) break;
        a = b; b = nodes.get(forward);
      }
      // Remove redundant collinear vertices introduced by fragmentation.
      const clean = [];
      for (const p of path) {
        while (clean.length > 1) {
          const a = clean[clean.length - 2], b = clean[clean.length - 1];
          const turn = PolygonGeometry.cross(a, b, p);
          const dot = (b.x - a.x) * (p.x - b.x) + (b.y - a.y) * (p.y - b.y);
          if (Math.abs(turn) > 1e-7 || dot < 0) break;
          clean.pop();
        }
        clean.push(p);
      }
      if (clean.length > 1) out.push(clean);
    };
    for (const n of sorted.filter(n => throughJunctions ? n.next.size === 1 : n.next.size !== 2)) {
      for (const k of [...n.next].sort((a, b) => compare(nodes.get(a).p, nodes.get(b).p))) {
        if (edges.has(edgeKey(n.key, k))) walk(n, k);
      }
    }
    // Closed rings have no endpoint; start at their smallest coordinate.
    for (const n of sorted) for (const k of [...n.next].sort((a, b) => compare(nodes.get(a).p, nodes.get(b).p))) {
      if (edges.has(edgeKey(n.key, k))) walk(n, k);
    }
    return out;
  }

  function clipPath(line, left, top, right, bottom) {
    const paths = [];
    let path = null;
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1], b = line[i], dx = b.x - a.x, dy = b.y - a.y;
      // Half-open ownership: a line along a grid boundary belongs only to
      // the patch on its right/bottom, never both neighbouring patches.
      if ((!dx && a.x >= right) || (!dy && a.y >= bottom)) { path = null; continue; }
      let lo = 0, hi = 1;
      for (const [p, q] of [[-dx, a.x - left], [dx, right - a.x], [-dy, a.y - top], [dy, bottom - a.y]]) {
        if (p === 0) { if (q < 0) { lo = 2; break; } continue; }
        const t = q / p;
        if (p < 0) lo = Math.max(lo, t); else hi = Math.min(hi, t);
      }
      if (lo >= hi) { path = null; continue; }
      const p = { x: a.x + dx * lo, y: a.y + dy * lo };
      const q = { x: a.x + dx * hi, y: a.y + dy * hi };
      const last = path && path[path.length - 1];
      if (!last || Math.hypot(last.x - p.x, last.y - p.y) > 1e-7) {
        path = [p]; paths.push(path);
      }
      path.push(q);
    }
    return paths;
  }

  // MVT-arclength intervals of an original source line covered by canonical theme
  // paths. The renderer/lamp pass reads these same intervals as the dressing.
  function* themeRanges(line, themed, mvtToM) {
    const ranges = [];
    let comparisons = 0;
    let metres = 0;
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1], b = line[i], dx = b.x - a.x, dy = b.y - a.y;
      const len = Math.hypot(dx, dy), len2 = len * len;
      if (!len) continue;
      for (const path of themed) for (let j = 1; j < path.length; j++) {
        if ((++comparisons & 511) === 0) yield 'street theme interval geometry';
        const p = path[j - 1], q = path[j];
        const dist = r => Math.abs((r.x - a.x) * dy - (r.y - a.y) * dx) / len;
        if (dist(p) > 1e-5 || dist(q) > 1e-5) continue;
        const t = r => ((r.x - a.x) * dx + (r.y - a.y) * dy) / len2;
        const lo = Math.max(0, Math.min(t(p), t(q))), hi = Math.min(1, Math.max(t(p), t(q)));
        if (hi > lo + 1e-9) ranges.push([metres + lo * len * mvtToM, metres + hi * len * mvtToM]);
      }
      metres += len * mvtToM;
    }
    ranges.sort((a, b) => a[0] - b[0]);
    const merged = [];
    for (const span of ranges) {
      const last = merged[merged.length - 1];
      if (last && span[0] <= last[1] + 1e-6) last[1] = Math.max(last[1], span[1]);
      else merged.push(span.slice());
    }
    return merged;
  }

  // Join source fragments before assigning themes. Tile boundaries remain
  // explicit local ends: generation never depends on which neighbour loaded.
  const PATH_SECTION_MIN_M = 180, PATH_SECTION_TARGET_M = 300, PATH_SECTION_MAX_M = 500;
  const PATH_CONTEXT_PERSIST_M = 40;
  const PATH_FRAGMENT_MIN_M = 75;
  // Use the same surroundings for boundary choice and theme affinity. Sample
  // beside the centre cell so the path's own paving cannot select its theme.
  function pathContextSampler(index, zone, N, geography) {
    const WG = root.WorldGen, T = WG.T, coverage = zone && (zone.coverage || zone.idx);
    const landTraits = new Map([
      [T.FOREST, 'woodland'], [T.GROVE, 'woodland'], [T.WETLAND, 'damp'],
      [T.WATER, 'damp'], [T.SAND, 'coastal'], [T.FARMLAND, 'cultivated'],
      [T.ORCHARD, 'cultivated'], [T.PARK, 'cultivated'], [T.COMMERCIAL, 'formal'],
    ]);
    return p => {
      const cx = Math.floor(p.x * N / index.extent), cy = Math.floor(p.y * N / index.extent), context = {};
      for (const [dx, dy] of [[-2,0],[2,0],[0,-2],[0,2]]) {
        const x = cx + dx, y = cy + dy;
        if (x < 0 || y < 0 || x >= N || y >= N) continue;
        const i = y * N + x, slot = coverage?.[i];
        const anchor = slot && zone.anchors[slot - 1];
        const traits = anchor && root.ZoneVariants ? root.ZoneVariants.traitsFor(root.ZoneVariants.pick(anchor)) : [];
        const land = geography.grid && (root.Zones ? root.Zones.landAt(geography.grid, zone?.under, i) : geography.grid[i]);
        const trait = landTraits.get(land);
        const all = [...new Set([...traits, ...(trait ? [trait] : [])])];
        for (const t of all.length ? all : ['neutral']) context[t] = (context[t] || 0) + 1 / Math.max(1, all.length);
      }
      const total = Object.values(context).reduce((a,b) => a+b, 0);
      for (const t of Object.keys(context)) context[t] /= total;
      return context;
    };
  }
  // Pick a set of cuts together, rather than leaving a tiny final remainder.
  // Candidate rewards express geography preference; the length cost gives a
  // soft 300 m target. Ends and well-spaced forks partition the optimisation.
  function choosePathCuts(candidates, pointAt, identity) {
    // Keep the physical junction, but do not make its tiny approach a separate
    // theme. Canonical chains already choose connected, same-level continuations.
    const structural = [...candidates.values()].filter(p => p.required).sort((a,b) => a.distance-b.distance);
    let previous = structural[0].distance;
    const end = structural[structural.length-1].distance;
    for (const point of structural.slice(1, -1)) {
      if (point.fork && (point.distance-previous < PATH_FRAGMENT_MIN_M
          || end-point.distance < PATH_FRAGMENT_MIN_M)) point.required = false;
      else previous = point.distance;
    }
    const required = [...candidates.values()].filter(p => p.required).sort((a,b) => a.distance-b.distance);
    for (let i = 1; i < required.length; i++) {
      const start = required[i-1].distance, span = required[i].distance-start;
      const count = Math.max(1, Math.round(span / PATH_SECTION_TARGET_M));
      for (let j = 1; j < count; j++) {
        const distance = start + span*j/count, key = distance.toFixed(6);
        if (!candidates.has(key)) candidates.set(key, { distance, reason: 'Length balance', inferred: true });
      }
    }
    const points = [...candidates.values()].sort((a,b) => a.distance-b.distance);
    const mandatory = points.filter(p => p.required), chosen = [];
    for (let k = 1; k < mandatory.length; k++) {
      const start = mandatory[k-1], end = mandatory[k], span = end.distance-start.distance;
      if (span < PATH_SECTION_MIN_M * 2) { chosen.push(start); continue; }
      const options = points.filter(p => p.distance >= start.distance && p.distance <= end.distance);
      const cost = options.map(() => Infinity), previous = options.map(() => -1); cost[0] = 0;
      for (let j = 1; j < options.length; j++) {
        for (let i = j-1; i >= 0; i--) {
          const metres = options[j].distance-options[i].distance;
          if (metres > PATH_SECTION_MAX_M) break;
          if (metres < PATH_SECTION_MIN_M) continue;
          const a = pointAt(options[i].distance), b = pointAt(options[j].distance);
          const target = PATH_SECTION_TARGET_M + 25 * (hash01(`${identity}|${a.x.toFixed(4)},${a.y.toFixed(4)}|${b.x.toFixed(4)},${b.y.toFixed(4)}`) - .5);
          const score = cost[i] + .45 + 4 * ((metres-target)/target)**2 - (options[j].reward || 0);
          if (score < cost[j]) { cost[j] = score; previous[j] = i; }
        }
      }
      const selected = []; let j = options.length-1;
      while (j > 0 && previous[j] >= 0) { selected.push(options[previous[j]]); j = previous[j]; }
      if (j !== 0) throw new Error('Path section candidates cannot cover their chain');
      chosen.push(...selected.reverse());
    }
    chosen.push(mandatory[mandatory.length-1]);
    return chosen;
  }
  // The physical road may be clipped or very short, but its theme is not a
  // fresh tiny roll. Short branches inherit the nearest full section in this
  // tile; all consumers then read the same source intervals. No neighbour
  // cache or load order participates in the choice.
  function alternateSectionVariant(variant, size, key) {
    const alternatives = STREET_VARIANTS.filter(r => r.baseline && r.id !== variant
      && (size === 'path' ? r.pathWeight > 0 : r.size === size));
    return alternatives[Math.floor(hash01(key + '|bounded-theme') * alternatives.length)]?.id || variant;
  }
  function* boundSectionsSteps(index, mvtToM) {
    const S = root.Streets;
    if (!index?.dressingLines?.length || !(mvtToM > 0)) return;
    const original = index.dressingLines;
    const rows = [];
    for (const rec of original) {
      if (!rec.variant || rec.size === 'major') { rows.push(rec); continue; }
      const length = S.lineLengthM(rec.line, mvtToM);
      const maxM = Math.min(MAX_VARIANT_LENGTH_M, sectionLimits(rec.variant).maxM);
      const count = Math.max(1, Math.ceil((length - 1e-6) / maxM));
      for (let n = 0; n < count; n++) {
        const line = count === 1 ? rec.line : S.subLineM(rec.line,mvtToM,length*n/count,length*(n+1)/count)
          .map(p=>({x:p.x/mvtToM,y:p.y/mvtToM}));
        const key = count === 1 ? rec.key : `${rec.key}|section:${line[0].x.toFixed(4)},${line[0].y.toFixed(4)}`;
        // Long ordinary roads must change appearance at their boundary,
        // not merely split into records bearing the same unbroken theme.
        const variant = n % 2 ? alternateSectionVariant(rec.variant, rec.size, key) : rec.variant;
        rows.push(count === 1 ? rec : {...rec,line,key,lineKey:key,affinityKey:rec.affinityKey || rec.key,variant,
          boundedAlternate:!!(n % 2),
          segmentLengthM:length/count,streetLengthM:length/count});
      }
      yield 'street section bounds';
    }
    const valid = rows.filter(r=>r.variant && S.lineLengthM(r.line,mvtToM)>=MIN_VARIANT_LENGTH_M-1e-6);
    const distance2 = (a,b) => {
      let best=Infinity;
      for(const p of [a.line[0],a.line.at(-1)]) for(let i=1;i<b.line.length;i++) {
        const x=b.line[i-1],y=b.line[i],dx=y.x-x.x,dy=y.y-x.y,len=dx*dx+dy*dy;
        const t=len?Math.max(0,Math.min(1,((p.x-x.x)*dx+(p.y-x.y)*dy)/len)):0;
        best=Math.min(best,(p.x-x.x-t*dx)**2+(p.y-x.y-t*dy)**2);
      }
      return best;
    };
    for(const rec of rows) {
      if(!rec.variant || S.lineLengthM(rec.line,mvtToM)>=MIN_VARIANT_LENGTH_M-1e-6) continue;
      const neighbours=valid.filter(r=>r!==rec && r.size===rec.size &&
        (r.tags?.layer||0)===(rec.tags?.layer||0) && (r.tags?.brunnel||'')===(rec.tags?.brunnel||''));
      neighbours.sort((a,b)=>distance2(rec,a)-distance2(rec,b)||a.key.localeCompare(b.key));
      const neighbour=neighbours[0];
      if(neighbour) {rec.variant=neighbour.variant;rec.subsumedBy=neighbour.key;}
      yield 'street short section inheritance';
    }
    index.dressingLines=rows;
    index.pathSections=rows.filter(r=>r.size==='path');
    for(const rec of index.lines||[]) {
      if(rec.size==='major')continue;
      const segments=[];
      for(const section of rows) {
        if(section.size!==rec.size || !section.variant)continue;
        if(rec.size==='minor' && section.key!==rec.key && !section.key.startsWith(rec.key+'|baseline') && !section.key.startsWith(rec.key+'|section:'))continue;
        const ranges=yield* themeRanges(rec.line,[section.line],1);
        for(const [a,b] of ranges)segments.push({a,b,variant:section.variant,key:section.key,
          lengthM:S.lineLengthM(section.line,mvtToM),subsumedBy:section.subsumedBy});
      }
      segments.sort((a,b)=>a.a-b.a||a.b-b.b||a.key.localeCompare(b.key));
      rec.variantSegments=segments;
      rec.variant=segments.find(s=>s.variant)?.variant||rec.variant;
    }
  }

  function syncPathVariants(index) {
    const byKey = new Map((index.pathSections || []).map(p => [p.key, p]));
    for (const rec of index.lines || []) {
      if (rec.size !== 'path' || !rec.variantSegments) continue;
      for (const part of rec.variantSegments) part.variant = byKey.get(part.key)?.variant || null;
      rec.variant = rec.variantSegments.find(p => p.variant)?.variant || null;
    }
  }
  // MVT may terminate one path on the interior of another segment without
  // inserting a vertex there. Node exact T-junctions before walking chains;
  // never bridge a gap merely because two disconnected endpoints are close.
  function* nodePathEndsSteps(lines) {
    const ends = new Map();
    for (const line of lines) for (const p of [line[0], line[line.length - 1]]) ends.set(`${p.x},${p.y}`, p);
    const points = [...ends.values()], out = [];
    let segments = 0;
    for (const line of lines) {
      const split = [line[0]];
      for (let i = 1; i < line.length; i++) {
        if ((++segments & 63) === 0) yield 'path junction vertices';
        const a = line[i - 1], b = line[i], dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy;
        const cuts = [];
        if (len2) for (const p of points) {
          const u = ((p.x-a.x)*dx + (p.y-a.y)*dy) / len2;
          if (u <= 1e-9 || u >= 1-1e-9) continue;
          if (Math.abs((p.x-a.x)*dy - (p.y-a.y)*dx) > 1e-7) continue;
          cuts.push({u,p});
        }
        cuts.sort((a,b)=>a.u-b.u);
        split.push(...cuts.map(c=>c.p), b);
      }
      out.push(split);
    }
    return out;
  }
  function* buildPathSectionsSteps(index, tx, ty, mvtToM, contextAt = null) {
    const S = root.Streets, groups = new Map(), ext = index.extent;
    index.pathSections = [];
    index.dressingLines = index.dressingLines.filter(rec => rec.size !== 'path');
    for (const rec of index.lines) {
      if (rec.size !== 'path') continue;
      rec.variantSegments = []; rec.variantEligible = false; rec.rocks = false;
      // Crossing bridges/tunnels do not join paths on different levels.
      const level = `${rec.tags?.layer || 0}|${rec.tags?.brunnel || ''}`;
      if (!groups.has(level)) groups.set(level, []);
      groups.get(level).push(rec);
    }
    for (const [level, records] of [...groups].sort((a,b) => a[0].localeCompare(b[0]))) {
      const clipped = records.flatMap(rec => clipPath(rec.line, 0, 0, ext, ext));
      const endpoints = new Map();
      for (const line of clipped) for (const p of [line[0], line[line.length - 1]]) endpoints.set(`${p.x},${p.y}`, p);
      const lines = yield* nodePathEndsSteps(clipped);
      // Forks prefer structural boundaries; tiny approaches merge into the through chain.
      const neighbours = new Map();
      for (const line of lines) for (let j = 1; j < line.length; j++) {
        const a = `${line[j-1].x},${line[j-1].y}`, b = `${line[j].x},${line[j].y}`;
        if (!neighbours.has(a)) neighbours.set(a, new Set());
        if (!neighbours.has(b)) neighbours.set(b, new Set());
        neighbours.get(a).add(b); neighbours.get(b).add(a);
      }
      for (const chain of canonicalPaths(lines, true)) {
        const length = S.lineLengthM(chain, mvtToM);
        if (!(length > 1e-6)) continue;

        const candidates = new Map();
        let offset = 0;
        for (let j = 1; j < chain.length; j++) {
          const a = chain[j-1], b = chain[j], dx = b.x-a.x, dy = b.y-a.y;
          const len = Math.hypot(dx,dy);
          for (const [key,p] of endpoints) {
            const u = ((p.x-a.x)*dx+(p.y-a.y)*dy)/(len*len);
            if (u < -1e-9 || u > 1+1e-9 || Math.abs((p.x-a.x)*dy-(p.y-a.y)*dx) > 1e-7) continue;
            const distance = offset + Math.max(0,Math.min(1,u))*len*mvtToM;
            if (distance <= 1e-6 || distance >= length-1e-6) continue;
            candidates.set(distance.toFixed(6), { distance, fork: neighbours.get(key)?.size > 2,
              required: neighbours.get(key)?.size > 2, reason: neighbours.get(key)?.size > 2 ? 'Junction' : 'Source endpoint', inferred: false, reward: .5 });
          }
          offset += len*mvtToM;
        }
        const pointCache = new Map([[0, chain[0]]]);
        const pointAt = distance => {
          if (pointCache.has(distance)) return pointCache.get(distance);
          const piece = S.subLineM(chain, mvtToM, 0, Math.max(1e-8, distance));
          const point = { x: piece[piece.length-1].x / mvtToM, y: piece[piece.length-1].y / mvtToM };
          pointCache.set(distance, point);
          return point;
        };
        const put = row => {
          const key = row.distance.toFixed(6), old = candidates.get(key);
          if (!old || (!old.required && (row.required || (row.reward || 0) > (old.reward || 0)))) candidates.set(key, row);
        };
        for (const distance of [0, length]) {
          const p = pointAt(distance), boundary = p.x <= 0 || p.y <= 0 || p.x >= ext || p.y >= ext;
          const degree = neighbours.get(`${p.x},${p.y}`)?.size;
          const loop = chain[0].x === chain[chain.length-1].x && chain[0].y === chain[chain.length-1].y;
          put({ distance, required: true, reason: boundary ? 'Tile-edge cut' : degree > 2 ? 'Junction' : loop ? 'Loop seam' : 'Path end',
            inferred: boundary || (loop && !(degree > 2)) });
        }
        const dominant = p => Object.entries(contextAt?.(p, level) || {}).sort((a,b) => b[1]-a[1] || a[0].localeCompare(b[0]))[0]?.[0] || 'neutral';
        const samples = [];
        for (let d = 0; d < length; d += AFFINITY_SAMPLE_M) {
          samples.push({ distance: d, trait: dominant(pointAt(Math.min(length, d + AFFINITY_SAMPLE_M / 2))) });
          if (d > 0) put({ distance: d, reason: 'Length balance', inferred: true, reward: 0 });
          if (samples.length % 128 === 0) yield 'path context samples';
        }
        const persistence = Math.ceil(PATH_CONTEXT_PERSIST_M / AFFINITY_SAMPLE_M);
        for (let j = persistence; j <= samples.length-persistence; j++) {
          const before = samples[j-1].trait, after = samples[j].trait;
          if (before === after || length - samples[j].distance < PATH_CONTEXT_PERSIST_M) continue;
          if (samples.slice(j-persistence,j).every(p => p.trait === before)
              && samples.slice(j,j+persistence).every(p => p.trait === after))
            put({ distance: samples[j].distance, reason: `${before} → ${after}`, inferred: true, reward: .65 });
        }
        let bendDistance = 0;
        for (let j = 1; j < chain.length-1; j++) {
          const a = chain[j-1], b = chain[j], c = chain[j+1];
          bendDistance += Math.hypot(b.x-a.x,b.y-a.y)*mvtToM;
          const cosine = ((b.x-a.x)*(c.x-b.x)+(b.y-a.y)*(c.y-b.y)) / (Math.hypot(b.x-a.x,b.y-a.y)*Math.hypot(c.x-b.x,c.y-b.y));
          if (cosine < .7) put({ distance: bendDistance, reason: 'Bend', inferred: true, reward: .15 });
        }
        const boundaries = choosePathCuts(candidates, pointAt, `path|${tx},${ty}|${level}`);
        const cuts = boundaries.map(p => p.distance);
        for (let i = 0; i < cuts.length-1; i++) {
          yield 'path assignment sections';
          const sectionLength = cuts[i+1]-cuts[i];
          const line = S.subLineM(chain, mvtToM, cuts[i], cuts[i+1])
            .map(p => ({ x: p.x / mvtToM, y: p.y / mvtToM }));
          const boundaryKey = p => `${p.x.toFixed(4)},${p.y.toFixed(4)}`;
          const key = `path|${tx},${ty}|${level}|${boundaryKey(line[0])}|${boundaryKey(line[line.length-1])}`, ids = new Set(), names = new Map(), matches = [];
          let source = null, halfW = 0;
          for (const rec of records) {
            const ranges = yield* themeRanges(rec.line, [line], 1);
            if (!ranges.length) continue;
            matches.push({ rec, ranges });
            if (!source || rec.lineKey < source.lineKey) source = rec;
            halfW = Math.max(halfW, rec.halfW);
            if (rec.featureId) ids.add(rec.featureId);
            if (rec.name) names.set(rec.name, (names.get(rec.name) || 0) + ranges.reduce((sum,[a,b]) => sum+b-a, 0));
          }
          if (!source) continue;
          const name = [...names].sort((a,b) => b[1]-a[1] || a[0].localeCompare(b[0]))[0]?.[0] || null;
          const variant = root.StreetVariants.variantFor(key, name, 'path');
          const section = { ...source, size: 'path', line, key, name, halfW, variant,
            lineKey: key, featureIds: [...ids].sort((a,b)=>a-b), segmentLengthM: sectionLength,
            streetLengthM: sectionLength, variantEligible: true, affinityKey: key,
            startReason: boundaries[i].reason, endReason: boundaries[i+1].reason,
            startInferred: !!boundaries[i].inferred, endInferred: !!boundaries[i+1].inferred };
          delete section.variantSegments;
          index.pathSections.push(section);
          if (variant) index.dressingLines.push(section);
          for (const {rec,ranges} of matches) for (const [a,b] of ranges) {
            rec.variantSegments.push({a,b,variant,key,lengthM:section.segmentLengthM});
          }
        }
      }
    }
    for (const rec of index.lines) if (rec.variantSegments) rec.variantSegments.sort((a,b)=>a.a-b.a || a.b-b.b);
    syncPathVariants(index);
  }

  // Scenic credit still follows exact geography. A majority-scenic assigned
  // section wears that landscape's look end to end; it is not fragmented at
  // every five-metre classification sample.
  function* applyPathScenicSteps(index, scenic) {
    if (!index?.pathSections?.length || !scenic?.lines) return;
    const totals = new Map();
    for (const rec of index.lines) {
      if (!rec.variantSegments) continue;
      for (const part of rec.variantSegments) {
        if (!totals.has(part.key)) totals.set(part.key, { length: 0, kinds: {} });
        const total = totals.get(part.key);
        total.length += part.b - part.a;
        for (const [a,b,kind] of scenic.lines.get(rec.lineKey) || []) {
          const length = Math.max(0, Math.min(b,part.b)-Math.max(a,part.a));
          total.kinds[kind] = (total.kinds[kind] || 0) + length;
        }
      }
      yield 'path scenic sections';
    }
    for (const section of index.pathSections) {
      const total = totals.get(section.key);
      const best = Object.entries(total?.kinds || {}).sort((a,b)=>b[1]-a[1] || a[0].localeCompare(b[0]))[0];
      if (best && best[1] >= total.length / 2) section.variant = root.Scenic.KIND_ROW[best[0]];
    }
    syncPathVariants(index);
    yield* boundSectionsSteps(index, index.mvtToM || 1);
  }

  function variantAt(rec, metres, mvtToM = 1) {
    if (!rec || rec.size === 'major' || (rec.tags && sizeOfTags(rec.tags) === 'major')) return null;
    metres /= mvtToM;
    if (rec.homeSuppressedRanges?.some(([a, b]) => metres >= a && metres < b)) return null;
    if (rec.nexusSuppressedRanges?.some(([a, b]) => metres >= a && metres < b)) return null;
    if (rec.variantSegments) return rec.variantSegments.find(p => metres >= p.a - 1e-6 && metres < p.b - 1e-6)?.variant || null;
    if (!rec.variant) return rec.fallbackVariant || null;
    return !rec.variantRanges || rec.variantRanges.some(([a, b]) => metres >= a - 1e-6 && metres <= b + 1e-6)
      ? rec.variant : rec.fallbackVariant || null;
  }

  function lineParts(rec, mvtToM) {
    const length = root.Streets.lineLengthM(rec.line, mvtToM);
    const cuts = [0, length];
    for (const ranges of [rec.nexusSuppressedRanges, rec.homeSuppressedRanges])
      for (const span of ranges || []) cuts.push(...span.map(end => end * mvtToM));
    for (const part of rec.variantSegments || []) cuts.push(part.a * mvtToM, part.b * mvtToM);
    for (const span of rec.variantRanges || []) for (const end of span) {
      cuts.push(Math.max(0, Math.min(length, end * mvtToM)));
    }
    cuts.sort((a, b) => a - b);
    const out = [];
    for (let i = 1; i < cuts.length; i++) {
      const a = cuts[i - 1], b = cuts[i];
      if (b - a < 1e-6) continue;
      const segment = rec.variantSegments?.find(p => (a + b) / (2 * mvtToM) >= p.a && (a + b) / (2 * mvtToM) <= p.b);
      out.push({ a, b, variant: variantAt(rec, (a + b) / 2, mvtToM),
        ...(segment ? { key: segment.key, segmentLengthM: segment.lengthM } : {}) });
    }
    return out;
  }

  // Traverse cell boundaries exactly so even a narrow nexus crossing interrupts
  // the theme. Distances are MVT units, matching variantRanges/variantSegments.
  function* nexusRangesSteps(line, coverage, N, extent) {
    const ranges = [], cell = extent / N;
    let distance = 0;
    for (let j = 1; j < line.length; j++) {
      yield 'nexus road intervals';
      const a = line[j - 1], b = line[j], dx = b.x - a.x, dy = b.y - a.y;
      const length = Math.hypot(dx, dy), cuts = [0, 1];
      if (!length) continue;
      for (const [start, delta] of [[a.x, dx], [a.y, dy]]) {
        if (!delta) continue;
        const end = start + delta;
        for (let k = Math.max(0, Math.ceil(Math.min(start, end) / cell));
          k <= Math.min(N, Math.floor(Math.max(start, end) / cell)); k++) {
          const t = (k * cell - start) / delta;
          if (t > 0 && t < 1) cuts.push(t);
        }
      }
      cuts.sort((a, b) => a - b);
      for (let k = 1; k < cuts.length; k++) {
        const lo = cuts[k - 1], hi = cuts[k];
        if (hi <= lo) continue;
        const t = (lo + hi) / 2, x = Math.floor((a.x + dx * t) / cell), y = Math.floor((a.y + dy * t) / cell);
        if (x < 0 || y < 0 || x >= N || y >= N || !coverage[y * N + x]) continue;
        const start = distance + lo * length, end = distance + hi * length;
        const last = ranges[ranges.length - 1];
        if (last && Math.abs(last[1] - start) < 1e-6) last[1] = end;
        else ranges.push([start, end]);
      }
      distance += length;
    }
    return ranges;
  }

  function* suppressNexusRoadThemesSteps(index, zone, N) {
    if (!index || !zone?.coverage || !(N > 0)) return;
    index.nexusCoverage = zone.coverage;
    const extent = index.extent || 4096;
    for (const rec of index.lines || []) {
      if (rec.size === 'minor') rec.nexusSuppressedRanges = yield* nexusRangesSteps(rec.line, zone.coverage, N, extent);
    }
    const dressing = [];
    for (const rec of index.dressingLines || []) {
      if (rec.size !== 'minor') { dressing.push(rec); continue; }
      const ranges = yield* nexusRangesSteps(rec.line, zone.coverage, N, extent);
      if (!ranges.length) { dressing.push(rec); continue; }
      let start = 0;
      const length = root.Streets.lineLengthM(rec.line, 1);
      for (const [a, b] of [...ranges, [length, length]]) {
        if (a - start > 1e-6) dressing.push({ ...rec, line: root.Streets.subLineM(rec.line, 1, start, a) });
        start = b;
      }
    }
    index.dressingLines = dressing;
  }

  // Home uses the same coverage-boundary traversal as Nexuses, on a live
  // copy. Shared generation and underground consumers retain their source index.
  function* homeIndexSteps(index, coverage, N) {
    if (!index) return null;
    const lines = [];
    for (const rec of index.lines || []) {
      const homeSuppressedRanges = yield* nexusRangesSteps(rec.line, coverage, N, index.extent || 4096);
      lines.push({ ...rec, homeSuppressedRanges });
    }
    return { ...index, lines, homeCoverage: coverage };
  }
  function indexFor(entry) {
    return (entry?.depth || 0) === 0 && !entry?._homeVariantGenerating
      ? entry?.homeStreetIndex || entry?.streetIndex : entry?.streetIndex;
  }

  // Same split geometry for the map-review overlay and in-game QC labels.
  function displayLines(index, mvtToM) {
    const out = [];
    for (const rec of index.lines || []) for (const part of lineParts(rec, mvtToM)) {
      const line = root.Streets.subLineM(rec.line, mvtToM, part.a, part.b)
        .map(p => ({ x: p.x / mvtToM, y: p.y / mvtToM }));
      out.push({ ...rec, ...part, line });
    }
    return out;
  }

  function* buildIndexSteps(layers, tx, ty, mvtToM) {
    const WG = root.WorldGen, S = root.Streets;
    const out = { lines: [], dressingLines: [], hoardPois: [], extent: 4096, tx, ty, mvtToM };
    if (!layers || !WG) return out;
    let tr = null, tn = null, poi = null;
    for (const l of layers) {
      if (l.name === 'transportation') tr = l;
      else if (l.name === 'transportation_name') tn = l;
      else if (l.name === 'poi') poi = l;
    }
    if (tr) {
      const ext = tr.extent || 4096;
      out.extent = ext;
      const vote = nameVote(tn);
      yield 'street names';
      let n = 0;
      // Every vehicle way's geometry, for the dead-end test (dress).
      out.vehicleLines = [];
      for (let fi = 0; fi < tr.features.length; fi++) {
        const f = tr.features[fi];
        if (f.type !== 2 || !f.geom) continue;
        if (isVehicleTags(f.tags)) for (const line of f.geom) if (line && line.length >= 2) out.vehicleLines.push(line);
        const size = sizeOfTags(f.tags);
        if (!size) continue;
        for (let li = 0; li < f.geom.length; li++) {
          const line = f.geom[li];
          if (!line || line.length < 2) continue;
          if ((++n % INDEX_YIELD_LINES) === 0) yield 'street index lines';
          const rec = { fi, li, line, tags: f.tags, size, featureId: f.id };
          const name = f.tags?.name || lineName(line, vote);
          const key = name ? streetKey(name, tx, ty) : anonKey(tx, ty, line);
          const variant = size === 'major' ? null : root.StreetVariants.variantFor(key, name, size);
          rec.name = name;
          rec.key = key;
          rec.variant = variant;
          rec.rocks = substrateRocksFor(key, size, variant);
          rec.halfW = WG.roadOverlayWidthM(f.tags || {}) / 2;
          rec.lineKey = S ? S.lineKey(f, li) : `${fi}:${li}`;
          out.lines.push(rec);
        }
      }
      // MVT supplies tile-local fragments, not whole OSM ways. Pool named
      // fragments, and join unnamed fragments at their shared endpoints; a
      // split feature must not evade the length cap. No loaded-tile state.
      const groups = new Map(), unnamedEnds = new Map();
      const parent = out.lines.map((_, i) => i);
      const find = (i) => { while (parent[i] !== i) i = parent[i]; return i; };
      const join = (a, b) => { parent[find(a)] = find(b); };
      out.lines.forEach((rec, i) => {
        if (rec.size === 'path') return;
        if (rec.name) {
          const groupKey = rec.size + '|' + rec.key;
          if (groups.has(groupKey)) join(i, groups.get(groupKey));
          else groups.set(groupKey, i);
        } else for (const p of [rec.line[0], rec.line[rec.line.length - 1]]) {
          const k = `${rec.size}|${p.x},${p.y}`;
          if (unnamedEnds.has(k)) join(i, unnamedEnds.get(k));
          else unnamedEnds.set(k, i);
        }
      });
      const lengths = new Map();
      out.lines.forEach((rec, i) => {
        if (rec.size === 'path') return;
        const k = find(i);
        let group = lengths.get(k);
        if (!group) lengths.set(k, group = { metres: 0, clipped: false, segments: new Set(), records: [] });
        group.records.push(rec);
        if (rec.line.some((p) => p.x <= 0 || p.y <= 0 || p.x >= ext || p.y >= ext)) group.clipped = true;
        for (let j = 1; j < rec.line.length; j++) {
          const a = rec.line[j - 1], b = rec.line[j];
          const ak = `${a.x},${a.y}`, bk = `${b.x},${b.y}`;
          const edge = ak < bk ? `${ak}|${bk}` : `${bk}|${ak}`;
          if (group.segments.has(edge)) continue;
          group.segments.add(edge);
          group.metres += Math.hypot(b.x - a.x, b.y - a.y) * mvtToM;
        }
      });
      // Every selected street remains eligible. Long/unknown streets use
      // compact tile-aligned patches instead of silently losing their theme.
      // Canonical paths make the geometry independent of feature order/cuts.
      for (const group of lengths.values()) {
        yield 'street theme paths';
        const records = group.records;
        const canonical = canonicalPaths(records.map(rec => rec.line));
        const source = records.slice().sort((a, b) => a.key.localeCompare(b.key))[0];
        const key = source.name ? source.key : canonical.map(line => anonKey(tx, ty, line)).join(';');
        const selected = source.size === 'major' ? null : root.StreetVariants.variantFor(key, source.name, source.size);
        const prototype = { ...source, key, variant: selected, halfW: Math.max(...records.map(r => r.halfW)) };
        const limits = sectionLimits(selected);
        const substrateTheme = variantFor(key, source.name, source.size, undefined, SUBSTRATE_SECTION_ROWS);
        const substrateBounded = group.clipped || group.metres > sectionLimits(substrateTheme).maxM;
        const bounded = group.clipped || group.metres > limits.maxM;
        const long = group.clipped || group.metres > LONG_ROAD_M;
        const paths = [];
        const baseline = !!VARIANT_BY_ID[selected]?.baseline;
        if (selected && (baseline || group.metres >= limits.minM)) {
          if (baseline || !bounded) paths.push(...canonical.map(line => ({ line, patch: null })));
          else {
            const units = long ? LONG_PATCH_UNITS : VARIANT_PATCH_UNITS;
            for (let py = 0; py < ext; py += units) {
              for (let px = 0; px < ext; px += units) {
                yield 'street theme patch';
                const patch = `${tx * ext + px},${ty * ext + py}`;
                let budget = limits.maxM;
                for (const path of canonical) {
                  for (const line of clipPath(path, px, py, px + units, py + units)) {
                    if (budget <= 1e-6) break;
                    const length = S.lineLengthM(line, mvtToM);
                    // Trim ALONG the road, never perpendicular to it: otherwise
                    // a road following a lattice boundary would disappear.
                    const keptLength = Math.min(length * limits.share, budget);
                    const trim = (length - keptLength) / 2;
                    if (keptLength < limits.minM) continue;   // too short to read as a section
                    const kept = S.subLineM(line, mvtToM, trim, trim + keptLength)
                      .map(p => ({ x: p.x / mvtToM, y: p.y / mvtToM }));
                    paths.push({ line: kept, patch });
                    budget -= keptLength;
                  }
                }
              }
            }
          }
        }
        for (const { line, patch } of paths) {
          const lineKey = line.map(p => `${p.x},${p.y}`).join('|');
          out.dressingLines.push({ ...prototype, line, lineKey, patch,
            variant: selected, streetLengthM: group.metres });
        }
        const fallbackVariant = source.size === 'minor' ? baselineVariantFor(key, source.name) : null;
        // Fill every interval omitted by the special theme with an ordinary variant.
        // Work on canonical geometry so duplicate/reversed source fragments cannot
        // multiply dressing or change its stable identity.
        if (fallbackVariant && !baseline) for (const line of canonical) {
          const spans = yield* themeRanges(line, paths.map(p => p.line), 1);
          const length = S.lineLengthM(line, 1);
          let start = 0;
          for (const [a, b] of [...spans, [length, length]]) {
            if (a - start > 1e-6) {
              const gap = S.subLineM(line, 1, start, a);
              out.dressingLines.push({ ...prototype, key: key + '|baseline',
                line: gap, lineKey: gap.map(p => `${p.x},${p.y}`).join('|'),
                variant: fallbackVariant, baselineGap: true, streetLengthM: group.metres });
            }
            start = b;
          }
        }
        for (const rec of records) {
          yield 'street theme intervals';
          const substrateKey = rec.key;
          rec.key = key;
          rec.affinityKey = key;
          rec.variantEligible = !bounded;
          rec.rocks = substrateRocksFor(substrateKey, rec.size, substrateVariantFor(substrateKey, rec.name, rec.size));
          rec.streetLengthM = group.metres;
          rec.selectedVariant = selected;
          rec.variantRanges = yield* themeRanges(rec.line, paths.map(p => p.line), 1);
          rec.fallbackVariant = fallbackVariant;
          rec.variant = rec.variantRanges.length ? selected : fallbackVariant;
          // Keep the independent rock treatment compact too; it is not one
          // of the themed dressing rows and has no interval consumer.
          if (substrateBounded) rec.rocks = false;
        }
      }
      yield* buildPathSectionsSteps(out, tx, ty, mvtToM);
      yield* boundSectionsSteps(out, mvtToM);
      yield 'street index';
    }
    out.hoardPois = hoardPoisOf(poi, tx, ty, out.extent);
    yield 'street hoard pois';
    return out;
  }
  function buildIndex(layers, tx, ty, mvtToM) {
    return root.WorldGen.runSteps(buildIndexSteps(layers, tx, ty, mvtToM));
  }

  // Squared distance from a line segment to one cell square. A clipped MVT
  // centreline may sit outside the tile while its band and verge cross it, so
  // the test must use the full segment, not tileSpans of its centreline.
  function segmentCellD2(ax, ay, bx, by, ix, iy) {
    const dx = bx - ax, dy = by - ay;
    // Liang-Barsky clipping: intersection makes the distance zero.
    let lo = 0, hi = 1;
    for (const [p, q] of [[-dx, ax - ix], [dx, ix + 1 - ax],
      [-dy, ay - iy], [dy, iy + 1 - ay]]) {
      if (p === 0) { if (q < 0) { lo = 2; break; } continue; }
      const t = q / p;
      if (p < 0) lo = Math.max(lo, t);
      else hi = Math.min(hi, t);
    }
    if (lo <= hi) return 0;
    const pointBoxD2 = (x, y) => {
      const ox = Math.max(ix - x, 0, x - ix - 1);
      const oy = Math.max(iy - y, 0, y - iy - 1);
      return ox * ox + oy * oy;
    };
    let best = Math.min(pointBoxD2(ax, ay), pointBoxD2(bx, by));
    const len2 = dx * dx + dy * dy;
    for (const x of [ix, ix + 1]) for (const y of [iy, iy + 1]) {
      const t = len2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2)) : 0;
      const ex = x - ax - t * dx, ey = y - ay - t * dy;
      best = Math.min(best, ex * ex + ey * ey);
    }
    return best;
  }

  // One cell, one road theme. Query only cells used by terrain/dressing and
  // memoize their exact nearest centerline; a bounding-volume tree prunes
  // distant segments. Plain road intervals compete too, so a theme cannot cross them.
  // Dressing may bound that owner by its road-edge distance; terrain ownership
  // retains the unbounded nearest-theme query and applies its own reach.
  function placementVergeCellsFor(variant, maximum = VERGE_MAX_CELLS, size) {
    const row = VARIANT_BY_ID[variant];
    const paintsTerrain = (size || row?.size) === 'minor' || row?.pathTerrainInfluence;
    const influence = (paintsTerrain ? row?.terrainVergeCells : row?.influenceVergeCells) ?? TERRAIN_VERGE_CELLS;
    return Math.min(maximum, influence, row?.placementVergeCells ?? maximum);
  }
  // Population budgets can request the winning section identity as well as its theme.
  function variantOwner(index, N, maxVergeCells = Infinity, withIdentity = false) {
    const scale = N / (index.extent || 4096), segments = [], cache = new Map();
    const records = [...(index.dressingLines || index.lines || [])];
    if (index.dressingLines) {
      for (const rec of index.lines || []) for (const part of lineParts(rec, 1)) {
        if (part.variant) continue;
        records.push({ ...rec, variant: 'plain', line: root.Streets.subLineM(rec.line, 1, part.a, part.b) });
      }
    }
    for (const rec of records) {
      const variant = rec.variant || 'plain', identity = `${rec.key || ''}|${variant}`;
      for (let j = 1; j < rec.line.length; j++) {
        const a = rec.line[j - 1], b = rec.line[j];
        const ax=a.x*scale, ay=a.y*scale, bx=b.x*scale, by=b.y*scale;
        const dx=bx-ax, dy=by-ay;
        segments.push({ax,ay,dx,dy,len2:dx*dx+dy*dy,
          left:Math.min(ax,bx),right:Math.max(ax,bx),top:Math.min(ay,by),bottom:Math.max(ay,by),variant,identity,
          halfW:(rec.halfW || 0) / root.WorldGen.CELL_M,size:rec.size});
      }
    }
    const tree = parts => {
      if (!parts.length) return null;
      const node={left:Infinity,right:-Infinity,top:Infinity,bottom:-Infinity};
      for (const p of parts) {
        node.left=Math.min(node.left,p.left);node.right=Math.max(node.right,p.right);
        node.top=Math.min(node.top,p.top);node.bottom=Math.max(node.bottom,p.bottom);
      }
      if (parts.length <= 8) { node.parts=parts; return node; }
      const wide=node.right-node.left >= node.bottom-node.top;
      parts.sort((a,b)=>wide ? a.left+a.right-b.left-b.right : a.top+a.bottom-b.top-b.bottom);
      const middle=parts.length>>1;
      node.a=tree(parts.slice(0,middle));node.b=tree(parts.slice(middle));
      return node;
    };
    const rootNode=tree(segments);
    return (ix, iy) => {
      if (ix < 0 || iy < 0 || ix >= N || iy >= N) return null;
      const i=iy*N+ix;
      if (cache.has(i)) return cache.get(i);
      const x=ix+.5,y=iy+.5;
      let distance=Infinity, identity='', variant=null, halfW=0, size;
      const boxDistance = p => {
        const ex=Math.max(p.left-x,0,x-p.right),ey=Math.max(p.top-y,0,y-p.bottom);
        return ex*ex+ey*ey;
      };
      const visit = node => {
        if (!node || boxDistance(node)>distance+1e-10) return;
        if (!node.parts) {
          const near=boxDistance(node.a)<=boxDistance(node.b) ? node.a : node.b;
          visit(near);visit(near===node.a ? node.b : node.a);return;
        }
        for (const p of node.parts) {
          if (boxDistance(p)>distance+1e-10) continue;
          const t=p.len2 ? Math.max(0,Math.min(1,((x-p.ax)*p.dx+(y-p.ay)*p.dy)/p.len2)) : 0;
          const d=(x-p.ax-t*p.dx)**2+(y-p.ay-t*p.dy)**2;
          if (d < distance-1e-10 || Math.abs(d-distance)<=1e-10 && p.identity<identity) {
            distance=d;identity=p.identity;variant=p.variant;halfW=p.halfW;size=p.size;
          }
        }
      };
      visit(rootNode);
      const reach = Number.isFinite(maxVergeCells) ? placementVergeCellsFor(variant, maxVergeCells, size) : maxVergeCells;
      if (distance > (halfW + reach) ** 2 + 1e-10) variant=null;
      const result = withIdentity && variant ? { variant, key: identity } : variant;
      cache.set(i,result);
      return result;
    };
  }

  // Reuse the bounded query for runtime growth and guard formation searches.
  function placementOwner(entry, N = entry?.cellsPerEdge) {
    const index = entry?.streetIndex;
    if (!index || !(N > 0)) return null;
    const cached = entry._streetSpawnOwner;
    if (cached?.index !== index || cached.N !== N
        || cached.lines !== index.lines || cached.dressingLines !== index.dressingLines)
      entry._streetSpawnOwner = { index, N, lines: index.lines,
        dressingLines: index.dressingLines, at: variantOwner(index, N, VERGE_MAX_CELLS) };
    return entry._streetSpawnOwner.at;
  }

  // Reserve the full band and themed verge of each themed street,
  // including deliberate gaps between furniture. Test cell squares against
  // the geometry; sample spacing or a missed loop endpoint cannot make holes.
  function* areaSteps(index, N) {
    const area = new Uint8Array(N * N);
    const variants = new Uint8Array(N * N);
    Object.defineProperty(area, 'variants', { value: variants });

    const WG = root.WorldGen;
    if (!index || !WG || !(N > 0)) return area;
    const ext = index.extent || 4096;
    const cellM = WG.CELL_M;
    const toCell = N / ext, owner = variantOwner(index, N);
    let segments = 0;
    let candidates = 0;
    for (const rec of (index.dressingLines || index.lines)) {
      if (!rec.variant) continue;
      yield 'street area';
      const radius = rec.halfW / cellM + (VARIANT_BY_ID[rec.variant]?.influenceVergeCells ?? TERRAIN_VERGE_CELLS);
      for (let j = 1; j < rec.line.length; j++) {
        if ((++segments & 127) === 0) yield 'street area segments';
        const a = rec.line[j - 1], b = rec.line[j];
        const ax = a.x * toCell, ay = a.y * toCell;
        const bx = b.x * toCell, by = b.y * toCell;
        const left = Math.max(0, Math.floor(Math.min(ax, bx) - radius - 1));
        const right = Math.min(N - 1, Math.floor(Math.max(ax, bx) + radius));
        const top = Math.max(0, Math.floor(Math.min(ay, by) - radius - 1));
        const bottom = Math.min(N - 1, Math.floor(Math.max(ay, by) + radius));
        const r2 = radius * radius;
        for (let iy = top; iy <= bottom; iy++) for (let ix = left; ix <= right; ix++) {
          if ((++candidates & 511) === 0) yield 'street area cells';
          const distance = segmentCellD2(ax, ay, bx, by, ix, iy), i = iy * N + ix;
          if (rec.size === 'minor' && index.nexusCoverage?.[i]) continue;
          if (distance > r2 || owner(ix, iy) !== rec.variant) continue;
          area[i] = 1;
          variants[i] = VARIANT_BY_ID[rec.variant]?.code || 0;
        }
      }
    }
    return area;
  }
  function area(index, N) { return root.WorldGen.runSteps(areaSteps(index, N)); }

  function terrainFor(variant) {
    return root.WorldGen?.T[VARIANT_BY_ID[variant]?.terrain] ?? null;
  }

  // Small-road themes and explicitly opted-in path themes paint eligible
  // ground out to their verge limit. Preserve pavement codes and store their underlay as
  // terrain + 1, so GRASS (zero) remains distinct from an unset streetGround.
  // Pick the nearest road edge before mutation; stable keys settle overlaps.
  function* paintTerrainSteps({ index, grid, N, spawnWhy, zone, streetGround, roadClass, roadMask, occupied }) {
    const WG = root.WorldGen;
    const painted = new Uint8Array(N * N);
    if (!WG || !grid || !(N > 0)) return painted;
    const records = (index?.dressingLines || index?.lines || []).filter(rec => {
      const row = VARIANT_BY_ID[rec.variant], size = rec.size || row?.size;
      return (size === 'minor' || size === 'path' && row?.pathTerrainInfluence) && terrainFor(rec.variant) != null;
    });
    if (!records.length) return painted;
    const ordinal = (a, b) => a < b ? -1 : a > b ? 1 : 0;
    records.sort((a, b) => ordinal(String(a.key), String(b.key)) || ordinal(a.variant, b.variant));
    const ext = index.extent || 4096, toCell = N / ext;
    const nearest = new Float64Array(N * N).fill(Infinity), original = grid.slice();
    const owner = variantOwner(index, N);
    const classes = roadClass || index.roadClass;
    // A water cell must clear the whole painted road band, including diagonal
    // corners and other roads crossing the themed section.
    const dryRoad = new Uint8Array(N * N);
    if (records.some(rec => VARIANT_BY_ID[rec.variant].terrainPools || VARIANT_BY_ID[rec.variant].terrainPuddles)) {
      for (const rec of [...(index.lines || []), ...(index.dressingLines || [])]) {
        const half = (rec.halfW || 0) / WG.CELL_M;
        for (let j = 1; j < rec.line.length; j++) {
          const a = rec.line[j - 1], b = rec.line[j];
          const ax = a.x * toCell, ay = a.y * toCell, bx = b.x * toCell, by = b.y * toCell;
          for (let y = Math.max(0, Math.floor(Math.min(ay, by) - half)); y <= Math.min(N - 1, Math.floor(Math.max(ay, by) + half)); y++) {
            for (let x = Math.max(0, Math.floor(Math.min(ax, bx) - half)); x <= Math.min(N - 1, Math.floor(Math.max(ax, bx) + half)); x++) {
              if (segmentCellD2(ax, ay, bx, by, x, y) <= half * half + 1e-9) dryRoad[y * N + x] = 1;
            }
          }
          yield 'street pool dry bands';
        }
      }
    }
    let candidates = 0;
    for (const rec of records) {
      yield 'street terrain lines';
      const reach = VARIANT_BY_ID[rec.variant].terrainVergeCells ?? TERRAIN_VERGE_CELLS;
      const pathInfluence = rec.size === 'path' && VARIANT_BY_ID[rec.variant].pathTerrainInfluence;
      const half = rec.halfW / WG.CELL_M, radius = half + reach;
      const terrain = terrainFor(rec.variant);
      for (let j = 1; j < rec.line.length; j++) {
        const a = rec.line[j - 1], b = rec.line[j];
        const ax = a.x * toCell, ay = a.y * toCell, bx = b.x * toCell, by = b.y * toCell;
        const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
        for (let y = Math.max(0, Math.floor(Math.min(ay, by) - radius)); y <= Math.min(N - 1, Math.floor(Math.max(ay, by) + radius)); y++) {
          for (let x = Math.max(0, Math.floor(Math.min(ax, bx) - radius)); x <= Math.min(N - 1, Math.floor(Math.max(ax, bx) + radius)); x++) {
            if ((++candidates & 511) === 0) yield 'street terrain cells';
            const i = y * N + x, here = original[i];
            if (owner(x, y) !== rec.variant) continue;
            if (zone?.coverage?.[i] || zone?.under?.present?.[i] || zone?.under?.[i]
                || index.nexusCoverage?.[i]) continue;
            if ((!WG.isWalkable(here) && !WG.isCobbleTerrain(here))
                || WG.isBuildingTerrain(here) || here === WG.T.PIER
                || (here === WG.T.PATH && !pathInfluence) || here === WG.T.ROAD_MD || here === WG.T.ROAD_LG
                || ((classes?.[i] || 0) & WG.ROAD_CLASS_MAJOR_BUFFER)
                || ((spawnWhy?.[i] || 0) & WG.SPAWN_WHY_LAND)) continue;
            const t = len2 ? Math.max(0, Math.min(1, ((x + .5 - ax) * dx + (y + .5 - ay) * dy) / len2)) : 0;
            const distance = Math.hypot(x + .5 - ax - t * dx, y + .5 - ay - t * dy) - half;
            if (distance > reach || distance >= nearest[i] - 1e-6) continue;
            let cellTerrain = terrain;
            if (VARIANT_BY_ID[rec.variant].terrainPools
                && !dryRoad[i] && !roadMask?.[i] && !WG.isRoadTerrain(here) && !occupied?.has(i)) {
              // Dry gaps keep the row's base terrain; pools have their own
              // material, independent of the dry crossing and road underlay.
              const along = Math.abs(dx) >= Math.abs(dy) ? x + .5 : y + .5;
              const block = Math.floor(along / 6), phase = along - block * 6;
              const inset = .5 + hash01(rec.key + '|pool|' + block);
              if (phase >= inset && phase <= 6 - inset)
                cellTerrain = WG.T[VARIANT_BY_ID[rec.variant].poolTerrain] ?? terrain;
            }
            // Life-cycle trees use the right-hand normal (dy, -dx).
            // Small separated puddles occupy the opposite verge, leaving the
            // road, crossings, claimed cells and the tree row dry.
            if (VARIANT_BY_ID[rec.variant].terrainPuddles
                && dx * (y + .5 - ay) - dy * (x + .5 - ax) > 0
                && distance > 0 && distance <= Math.min(2, reach)
                && !dryRoad[i] && !roadMask?.[i] && !WG.isRoadTerrain(here) && !occupied?.has(i)) {
              const along = Math.abs(dx) >= Math.abs(dy) ? x + .5 : y + .5;
              const block = Math.floor(along / 6), phase = along - block * 6;
              const inset = 1.5 + hash01(rec.key + '|pool|' + block);
              if (phase >= inset && phase <= 6 - inset) cellTerrain = WG.T.WATER;
            }
            nearest[i] = distance;
            if (WG.isCobbleTerrain(here)) {
              if (streetGround) streetGround[i] = cellTerrain + 1;
            } else {
              grid[i] = cellTerrain;
              painted[i] = 1;
            }
          }
        }
      }
    }
    return painted;
  }

  // The café hoard's pick: a pure hash of the POI's GLOBAL MVT point, the
  // same for every player and whichever tile asks.
  function hoardPick(gk) { return hash01('hoard|' + gk); }
  // The tile's own hoard POIs (see buildIndexSteps' hoardPois). Linear in
  // the poi layer.
  function hoardPoisOf(poiLayer, tx, ty, ext) {
    const cafes = [], other = [];
    if (!poiLayer || !poiLayer.features) return cafes;
    const seen = new Set();
    for (const f of poiLayer.features) {
      if (f.type !== 1 || !f.geom) continue;
      const cls = (f.tags && f.tags.class) || '';
      const isCafe = HOARD_POI_CLASSES.has(cls);
      if (!isCafe && !HOARD_POI_FALLBACK.has(cls)) continue;
      for (const ring of f.geom) {
        const p = ring && ring[0];
        if (!p || p.x < 0 || p.y < 0 || p.x >= ext || p.y >= ext) continue;   // the neighbour's
        const gk = `${tx * ext + p.x},${ty * ext + p.y}`;
        if (seen.has(gk)) continue;
        seen.add(gk);
        (isCafe ? cafes : other).push({ x: p.x, y: p.y, gk, u: hoardPick(gk) });
      }
    }
    const list = cafes.length ? cafes : other;
    list.sort((a, b) => a.u - b.u || (a.gk < b.gk ? -1 : 1));
    return list;
  }

  // ── Stamping the bandit stretches (rasterizeTileSteps, after roadClass) ──
  // For every MAJOR line piece in the tile, walk its arclength (buffer
  // included), and wherever the WAY is on a bandit stretch mark the cells
  // across the band out to its verge (halfW + BANDIT_STAMP_OUT_CELLS). A
  // Major-and-Medium road verge cell (WorldGen.ROAD_CLASS_MAJOR_VERGE) under a mark gains
  // ROAD_CLASS_BANDIT_VERGE. Generation cells throughout (gM = N·CELL_M/ext),
  // never frame metres. A generator: one yield per Major-and-Medium road line.
  const BANDIT_STAMP_OUT_CELLS = 2;
  function* stampBanditStretchesSteps(index, roadClass, N, tx, ty) {
    const WG = root.WorldGen, S = root.Streets;
    if (!index || !roadClass || !WG || !S || !(N > 0)) return 0;
    // The tile's resolved roadClass, kept on the index so the dressing (run
    // later in the same build) can read the kerb buffer when its caller's
    // spawn options carry none — one array, never a second reading.
    index.roadClass = roadClass;
    const ext = index.extent || 4096;
    const CELL_M = WG.CELL_M;
    const gM = (N * CELL_M) / ext;
    const VERGE = WG.ROAD_CLASS_MAJOR_VERGE, BANDIT = WG.ROAD_CLASS_BANDIT_VERGE;
    const ox = tx * ext, oy = ty * ext;
    let n = 0;
    for (const rec of index.lines) {
      if (rec.size !== 'major') continue;
      yield 'bandit stretches';
      const r = rec.halfW + BANDIT_STAMP_OUT_CELLS * CELL_M;
      const memo = new Map();
      // The WHOLE piece, buffer included (no tileSpans cut): a way running
      // just past the tile edge still has its verge inside — and the stretch
      // is the square the WAY is in, the same from either tile.
      sampleLine(rec.line, gM, CELL_M * 0.7, 0, (s, x, y, nx, ny) => {
        const st = stretchOf(ox + x / gM, oy + y / gM);
        const mk = st.sx * 65536 + st.sy;
        let on = memo.get(mk);
        if (on === undefined) memo.set(mk, on = isBanditStretch(rec.key, st.sx, st.sy));
        if (!on) return;
        for (let o = -r; o <= r; o += CELL_M * 0.7) {
          const ix = Math.floor((x + nx * o) / CELL_M), iy = Math.floor((y + ny * o) / CELL_M);
          if (ix < 0 || iy < 0 || ix >= N || iy >= N) continue;
          const i = iy * N + ix;
          if ((roadClass[i] & VERGE) && !(roadClass[i] & BANDIT)) { roadClass[i] |= BANDIT; n++; }
        }
      });
    }
    return n;
  }

  // ── Bandit stops (the old trade road's wagons — a LOOK) ─────────────────
  // Stamp `banditStop` on the bus-stop chests within BUS_STOP_MAJOR_CELLS of
  // a Major-and-Medium road band (roadClass bit 1) that isWagonStop picks (WAGON_STOP_SHARE).
  // The chest itself is untouched otherwise: same id, tier, contents and
  // `opened` semantics; loot.js chestLook reads the flag to wear the wagon.
  // Its memoised look is dropped so a stop drawn before this pass re-resolves.
  // NO GUARD (the owner, Sep 2026: no wagon goblins at all — a stop is on the
  // kerb of a road in the Major-and-Medium road group by definition). Returns the lair candidates it adds
  // — always NONE now; kept an (empty) array so a caller that still iterates
  // it (scene_creatures.js spawnInTile) needs no change.
  function isWagonStop(id) { return !!id && hash01('wagon|' + id) < WAGON_STOP_SHARE; }
  function markBanditStops(objects, roadClass, N, tx, ty, tileEdgeM, entry) {
    const WG = root.WorldGen;
    const lairs = [];
    if (!objects || !roadClass || !(N > 0)) return lairs;
    const cellM = tileEdgeM / N;
    const R = BUS_STOP_MAJOR_CELLS;
    for (const o of objects) {
      if (!o || o.kind !== 'chest' || o.poiClass !== 'bus' || o.depth > 0) continue;
      const ix = Math.floor((o.x - tx * tileEdgeM) / cellM);
      const iy = Math.floor((o.y - ty * tileEdgeM) / cellM);
      if (ix < 0 || iy < 0 || ix >= N || iy >= N) continue;
      // Fixed road identities do not dress LG roads with hiring wagons.
      // Keep the existing mapped bus-stop seat: never move a reward onto a road.
      delete o.banditStop;
      delete o._chestLook;
      const ownBits = roadClass[iy * N + ix];
      if (ownBits & (WG.ROAD_CLASS_MAJOR_BAND | WG.ROAD_CLASS_JUNCTION_EXCLUDE)) continue;
      const nearby = [];
      WG.boxCells(N, N, ix, iy, R, (x, y, i) => {
        if (roadClass[i] & WG.ROAD_CLASS_MAJOR_BAND) nearby.push(roadStoryAt(entry, x, y));
        return false;
      });
      if (!nearby.includes(BANDIT_STORY) || nearby.includes(HIGHWAY_STORY) || !isWagonStop(o.id)) continue;
      o.banditStop = true;
      delete o._chestLook;
    }
    return lairs;
  }

  // ── Seating a foe back from the kerb ────────────────────────────────────
  // The offsets within FOE_SEAT_BACK_CELLS / HOARD_SEAT_CELLS, nearest first
  // (ties row-major) — WorldGen.discOffsets, built once per radius, so the
  // search order is a constant. Read at call time (worldgen.js loads after).
  const backOffsets = () => root.WorldGen.discOffsets(FOE_SEAT_BACK_CELLS);
  const hoardOffsets = () => root.WorldGen.discOffsets(HOARD_SEAT_CELLS);
  // Does the straight walk from cell (x0, y0) to (x1, y1) touch a Major-and-Medium road band
  // cell? Sampled four times a cell, so a band a cell wide is never stepped
  // over. The "same side of the road" test: a seat reached without crossing
  // the band is on the side it started. The START cell is not asked: the
  // band bit covers every cell the band so much as grazes (wider than
  // roadMask), so a verge cell or a café's own cell may carry it, and a walk
  // AWAY from the road must still be allowed out of it.
  function crossesMajorBand(roadClass, N, x0, y0, x1, y1) {
    if (!roadClass) return false;
    const WG = root.WorldGen;
    const dx = x1 - x0, dy = y1 - y0;
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) * 4));
    for (let k = 1; k <= steps; k++) {
      const x = Math.floor(x0 + 0.5 + dx * k / steps), y = Math.floor(y0 + 0.5 + dy * k / steps);
      if (x === x0 && y === y0) continue;
      if (x < 0 || y < 0 || x >= N || y >= N) continue;
      if (WG.onMajorBand(roadClass, N, x, y)) return true;
    }
    return false;
  }
  // The first cell of `offsets` round (ix, iy) that passes `ok` and is
  // reached without crossing a Major-and-Medium road band, or null.
  function nearestSeat(ix, iy, N, roadClass, offsets, ok) {
    for (const o of offsets) {
      const x = ix + o.dx, y = iy + o.dy;
      if (x < 0 || y < 0 || x >= N || y >= N) continue;
      if (!ok(x, y)) continue;
      if (crossesMajorBand(roadClass, N, ix, iy, x, y)) continue;
      return { ix: x, iy: y };
    }
    return null;
  }

  // The first verge cell may retain a small strip of this road's paint.
  // This is a placement distance, not the shared road-mask or tier policy.
  const VERGE_ROAD_OVERLAP_MAX = 0.2;
  function vergeCellAt(rec, x, y, nx, ny, side, k, cellM) {
    const half = rec.halfW / cellM, dx = nx * side, dy = ny * side;
    const bx = x / cellM + dx * half, by = y / cellM + dy * half;
    const eps = 1e-10;
    let ix = Math.floor(bx + dx * eps), iy = Math.floor(by + dy * eps), row = 0;
    // Clip in cell-local units to avoid cancellation at large world positions.
    // The strip is the sampled segment's own drawn width, not a rounded raster.
    const coverage = () => {
      const offset = (ix - x / cellM) * nx + (iy - y / cellM) * ny;
      let poly = [[0,0],[1,0],[1,1],[0,1]];
      for (const sign of [1,-1]) {
        const out = [];
        for (let i = 0; i < poly.length; i++) {
          const a = poly[i], b = poly[(i + 1) % poly.length];
          const da = sign * (offset + a[0] * nx + a[1] * ny) - half;
          const db = sign * (offset + b[0] * nx + b[1] * ny) - half;
          if (da <= 0) out.push(a);
          if ((da <= 0) !== (db <= 0)) {
            const t = da / (da - db);
            out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
          }
        }
        poly = out;
      }
      let area = 0;
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i], b = poly[(i + 1) % poly.length];
        area += a[0] * b[1] - a[1] * b[0];
      }
      return Math.abs(area) / 2;
    };
    // A ray can cross at most four edge cells before leaving a unit square's
    // projected reach; then every traversed cell is wholly outside the strip.
    for (let visits = 0; visits < k + 4; visits++) {
      const roadOverlap = coverage();
      if (roadOverlap <= VERGE_ROAD_OVERLAP_MAX + eps && ++row === k)
        return { ix, iy, roadOverlap };
      const tx = dx ? (ix + (dx > 0 ? 1 : 0) - bx) / dx : Infinity;
      const ty = dy ? (iy + (dy > 0 ? 1 : 0) - by) / dy : Infinity;
      if (tx <= ty + eps) ix += Math.sign(dx);
      if (ty <= tx + eps) iy += Math.sign(dy);
    }
    throw new Error('Road verge ray did not reach its bounded cell row');
  }

  // Finite street populations share the main creature allocator. Geometry
  // supplies request anchors; this table owns counts and behaviour, never a
  // second building-garrison draw or a lazy lair wake.
  // STREET GANGS (owner, Nov 2026: "on hard, every street should have a gang
  // (random group)"; "on easy mode too, just smaller and often zero"): every
  // themed street gets one gang post per owning tile, its group drawn off the
  // street's identity (rec.key), so every player's world holds the same gang
  // in the same seats. Rows list the leader first; how many a mode SHOWS is
  // Difficulty `streetGangShown` (gangVisible: hard all, easy a few from the
  // tail, often none) — hidden, never rerolled. Posts are requested after
  // every other street request and claim no dressing cell, so no existing
  // seat moves.
  const STREET_GANGS = Object.freeze({
    street_gang_runts: [{ kind: 'goblin_runt', count: 3 }],
    street_gang_clubs: [{ kind: 'club_goblin', count: 1 }, { kind: 'goblin_runt', count: 2 }],
    street_gang_spears: [{ kind: 'spear_goblin', count: 1 }, { kind: 'archer_goblin', count: 1 }, { kind: 'goblin_runt', count: 1 }],
    street_gang_bombers: [{ kind: 'bomb_goblin', count: 1 }, { kind: 'goblin_runt', count: 2 }],
    street_gang_bones: [{ kind: 'skeleton_soldier', count: 1 }, { kind: 'skeleton', count: 2 }],
    street_gang_thieves: [{ kind: 'thief', count: 1 }, { kind: 'goblin_runt', count: 2 }],
  });
  const STREET_GANG_RULES = Object.keys(STREET_GANGS);
  const streetGangRule = key => STREET_GANG_RULES[Math.floor(u01(avalanche32(fnv1a(`street-gang|${key}`))) * STREET_GANG_RULES.length)];
  // STREET HORDES (owner, Nov 2026: "in hardmode i want more and larger
  // hordes of enemies in road variants; flocks of ravens would be neat
  // sometimes or bats; hordes are in half of variants based on seeded roll"):
  // STREET_HORDE_SHARE of themed streets, drawn off rec.key, also hold a horde
  // post per owning tile — a larger group from these rows, seated mid-street,
  // away from the gang. Difficulty `streetHordes` shows them (hard only); a
  // `night` row shows only after dark (EnemySpawns.surfaceActive `_nightOnly`).
  const STREET_HORDE_SHARE = 0.5;
  const STREET_HORDES = Object.freeze({
    street_horde_warband: [{ kind: 'club_goblin', count: 1 }, { kind: 'spear_goblin', count: 1 }, { kind: 'archer_goblin', count: 1 }, { kind: 'goblin_runt', count: 4 }],
    street_horde_mob: [{ kind: 'goblin_runt', count: 8 }],
    street_horde_bones: [{ kind: 'skeleton_soldier', count: 2 }, { kind: 'skeleton', count: 4 }],
    street_horde_bombers: [{ kind: 'bomb_goblin', count: 2 }, { kind: 'goblin_runt', count: 4 }],
    street_horde_thieves: [{ kind: 'thief', count: 2 }, { kind: 'goblin_runt', count: 4 }],
    street_horde_ravens: [{ kind: 'raven', count: 7 }],
    street_horde_bats: [{ kind: 'vampire_bat', count: 1, night: true }, { kind: 'bat', count: 6, night: true }],
  });
  const STREET_HORDE_RULES = Object.keys(STREET_HORDES);
  function streetHordeRule(key) {
    if (u01(avalanche32(fnv1a(`street-horde|${key}`))) >= STREET_HORDE_SHARE) return null;
    return STREET_HORDE_RULES[Math.floor(u01(avalanche32(fnv1a(`street-horde-kind|${key}`))) * STREET_HORDE_RULES.length)];
  }
  // Whether this mode shows a gang member: `shown` is the mode's list of
  // equally likely gang sizes (null: the whole gang); the size is drawn per
  // post and shows the members nearest the tail (the followers, not the leader).
  function gangVisible(creature, modeProfile) {
    const g = creature?._streetGang, shown = modeProfile?.streetGangShown;
    if (g?.horde) return !!modeProfile?.streetHordes;
    if (!g || !shown) return true;
    const size = shown[Math.floor(u01(avalanche32(fnv1a(`street-gang-shown|${g.sid}`))) * shown.length)];
    return g.n >= g.of - size;
  }
  const CREATURE_REQUEST_RULES = Object.freeze({
    ...STREET_GANGS,
    ...STREET_HORDES,
    street_hedgerow: [{ kind: 'goblin_runt', count: 2, ambush: true }],
    street_overgrown: [{ kind: 'plant', count: 1 }],
    street_orchard: [{ kind: 'farmer_goblin', count: 1 }],
    street_toadstool: [{ kind: 'spider', count: 1 }],
    street_wild_boar: [{ kind: 'boar', count: 2 }],
    street_forest_bear: [{ kind: 'giant_bear', count: 1 }],
    street_berry: [{ kind: 'goblin_runt', count: 1, ambush: true }],
    street_trade: [{ kind: 'thief', count: 1 }, { kind: 'goblin_runt', count: 2 }],
    street_spider_path: [{ kind: 'spider', count: 2 }],
    burned: [{ kind: 'fire_slime', count: 1 }],
    barricade: [{ kind: 'spear_goblin', count: 1 }, { kind: 'archer_goblin', count: 1, modeReserve: true }],
    ...Object.fromEntries(VARIANT_BY_ID.slime_trail.enemyKinds.map(kind =>
      [`street_slime_trail_${kind}`, [{ kind, count: VARIANT_BY_ID.slime_trail.guardsPerPost }]])),
  });
  function creatureRequestMembers(request) {
    const members = (CREATURE_REQUEST_RULES[request.rule] || []).flatMap(row =>
      Array.from({ length: row.count }, () => ({ kind: row.kind,
        ...(row.ambush ? { ambush: true } : {}),
        ...(row.night ? { _nightOnly: true } : {}),
        ...(row.modeReserve ? { _landEnemyReserve: true } : {}) })));
    const horde = !!STREET_HORDES[request.rule];
    if (STREET_GANGS[request.rule] || horde)
      members.forEach((m, n) => { m._streetGang = { sid: request.sid, n, of: members.length, ...(horde ? { horde: true } : {}) }; });
    return members;
  }

  // ── Dressing (the end of rasterizeTileSteps; laid by spawnInTile) ─────────
  // ctx: { index, tx, ty, N, tileEdgeM, grid (the GENERATED grid), spawnOpts
  //        (roadMask + occupied + pois [+ roadClass] — occupied GROWS: each
  //        placed piece claims its cell, so later spawners and later pieces
  //        see it; roadClass, when absent, is read off index.roadClass) }
  // Returns { objects, wildplants, treasures, lairs, guards (authored
  // residents — a row's `hiddenPets` — laid by spawnInTile on the zone
  // guards' lane), slowCells (Map cell index → 'tar' | 'stakes'), marks } —
  // marks is a Uint8Array (N*N) of variant codes on each dressed line's band
  // and verge (the story trigger reads it), or null when nothing is dressed.
  function dress(ctx) { return root.WorldGen.runSteps(dressSteps(ctx)); }

  // A road's fragments share one hive budget per tile. First reclaim nearby
  // ordinary buildings; only a road with no suitable wreck raises a new one.
  // Existing buildings retain their ids and footprints, so saved restoration
  // and hive defeats can resolve against the same identity after a rebuild.
  function dressHives(ctx, out) { return root.WorldGen.runSteps(dressHivesSteps(ctx, out)); }

  function* dressHivesSteps(ctx, out) {
    const WG = root.WorldGen, S = root.Streets;
    const { index, N, tx, ty, grid } = ctx;
    if (!index) return;
    const frame = WG.dressFrame(ctx), scale = N * WG.CELL_M / (index.extent || 4096);
    const owner = variantOwner(index, N, VERGE_MAX_CELLS), groups = new Map();
    for (const rec of index.dressingLines || index.lines || []) {
      const policy = VARIANT_BY_ID[rec.variant]?.hives;
      if (!policy) continue;
      const key = `${rec.key}|${rec.variant}`;
      if (!groups.has(key)) groups.set(key, { policy, variant: rec.variant, seats: new Map() });
      const group = groups.get(key), spans = S.tileSpans(rec.line, scale, index.extent || 4096);
      yield* sampleLineSteps(rec.line, scale, WG.CELL_M, WG.CELL_M / 2, (s, x, y, nx, ny) => {
        if (!S.covers(spans, s)) return;
        for (const side of [1, -1]) for (let k = 1; k <= VERGE_MAX_CELLS; k++) {
          const c = vergeCellAt(rec, x, y, nx, ny, side, k, WG.CELL_M);
          if (owner(c.ix, c.iy) !== rec.variant
            || !WG.isSpawnCell(grid, N, N, c.ix, c.iy, ctx.spawnOpts, 'enemy')) continue;
          if (WG.isRoadTerrain(grid[c.iy * N + c.ix])) continue;
          group.seats.set(c.iy * N + c.ix, c);
        }
      });
    }
    for (const [key, group] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
      const { policy, variant } = group;
      const seats = [...group.seats.values()].sort((a, b) =>
        hash01(`hive|${key}|${tx}|${ty}|${a.ix}|${a.iy}`) - hash01(`hive|${key}|${tx}|${ty}|${b.ix}|${b.iy}`));
      if (!seats.length) continue;
      const candidates = [];
      for (const o of ctx.objects || []) {
        if (o.kind !== 'house' || o.tier !== WG.T.BUILDING || o.hive || o.templeZone) continue;
        const ix = Math.floor((o.x - frame.ox) / frame.cellM), iy = Math.floor((o.y - frame.oy) / frame.cellM);
        if (owner(ix, iy) !== variant || ctx.zone?.coverage?.[iy * N + ix]) continue;
        const distance = Math.min(...seats.map(c => Math.max(Math.abs(c.ix - ix), Math.abs(c.iy - iy))));
        if (distance <= policy.wreckReachCells) candidates.push({ o, distance });
      }
      candidates.sort((a, b) => a.distance - b.distance || String(a.o.id).localeCompare(String(b.o.id)));
      if (candidates.length) {
        for (const { o } of candidates.slice(0, policy.count)) {
          const at = ctx.objects.indexOf(o);
          // Cave substrate snapshots share the original records: replace,
          // rather than mutating, so surface hives cannot leak underground.
          ctx.objects[at] = { ...o, hive: policy.kind, hiveStreet: key };
        }
        continue;
      }
      for (const c of seats.slice(0, policy.count)) {
        if (!WG.isSpawnCell(grid, N, N, c.ix, c.iy, ctx.spawnOpts, 'enemy')) continue;
        frame.claim(c.ix, c.iy);
        out.push(WG.makeObject('house', frame.cx(c.ix), frame.cy(c.iy),
          WG.cellId('street_hive', tx, ty, c.ix, c.iy),
          { tier: WG.T.BUILDING, area: frame.cellM * frame.cellM, hive: policy.kind,
            hiveStreet: key, _street: variant, _hiveSynthetic: true }));
      }
    }
  }
  // RasterizeTileSteps drives the bounded line and sample batches, so
  // dressing is paid inside the sliced tile build and
  // never in the unsliced spawn pass (CLAUDE.md, the worst-block rule).
  function* dressSteps(ctx) {
    const WG = root.WorldGen, S = root.Streets;
    const res = { objects: [], wildplants: [], treasures: [], coinSeats: new Map(), traps: [], webs: [], vents: [], lairs: [], creatureRequests: [], guards: [], slowCells: new Map(), marks: null };
    const idx = ctx && ctx.index;
    if (!idx || !WG || !S) return res;
    const { tx, ty, N, grid, spawnOpts } = ctx;
    const ext = idx.extent || 4096;
    const CELL_M = WG.CELL_M;
    const gM = (N * CELL_M) / ext;            // GENERATION metres per MVT unit
    // The dressing frame (WorldGen.dressFrame): the tile's cells in frame
    // metres and the occupancy this pass claims into.
    const { cellM: frameCellM, cx, cy, claim } = WG.dressFrame(ctx);
    yield* dressHivesSteps(ctx, res.objects);
    const owner = variantOwner(idx, N, VERGE_MAX_CELLS);
    // Each phase sets its source theme before searching. Relocation predicates
    // apply ownership and the three-cell edge limit while searching, so blocked
    // props, shrines and guards cannot relocate beyond their road corridor.
    let activeVariant = null;
    const owns = (ix, iy) => activeVariant == null || owner(ix, iy) === activeVariant;
    const spawnCell = (grid, w, h, ix, iy, opts, spClass) => owns(ix, iy)
      && WG.isSpawnCell(grid, w, h, ix, iy, opts, spClass);
    // The verge dressing is scenery — a MINOR spawn (the spawn gate).
    const cellOk = (ix, iy) => ix >= 0 && iy >= 0 && ix < N && iy < N
      && spawnCell(grid, N, N, ix, iy, spawnOpts, 'minor');
    // A hoard is an ATTRACTOR: OPEN ground only.
    const hoardOk = (ix, iy) => ix >= 0 && iy >= 0 && ix < N && iy < N
      && spawnCell(grid, N, N, ix, iy, spawnOpts, 'attractor');
    // Reserve a possible encounter point using the ordinary enemy profile.
    // Lairs gates each actual member with its roster-derived profile, so a
    // slow guard can inhabit Passing without granting access to a fast guard.
    const rc = spawnOpts.roadClass || idx.roadClass || null;
    const foeOpts = rc && !spawnOpts.roadClass ? Object.assign({}, spawnOpts, { roadClass: rc }) : spawnOpts;
    const foeOk = (ix, iy) => spawnCell(grid, N, N, ix, iy, foeOpts, 'enemy');
    // Seat a foe BACK: its natural cell if it is a foe cell, else the nearest
    // within FOE_SEAT_BACK_CELLS on the same side of any Major-and-Medium road band — or null
    // (the foe is dropped).
    const foeSeat = (ix, iy) => nearestSeat(ix, iy, N, rc, backOffsets(), foeOk);
    const cellOfM = (m) => Math.floor(m / CELL_M);
    // The k-th verge cell out from the band's edge at arclength point (x, y)
    // with left normal (nx, ny), on `side` (1 the left, -1 the right).
    const vergeCell = (rec, x, y, nx, ny, side, k) => vergeCellAt(rec, x, y, nx, ny, side, k, CELL_M);
    // Only this Small road's lightly painted edge can relax a ground-only
    // row. Masked crossings, MD/LG terrain and unrelated road cells stay out.
    const lightlyPaintedVerge = c => c && grid[c.iy * N + c.ix] === WG.T.ROAD
      && !spawnOpts.roadMask?.[c.iy * N + c.ix]
      && c.roadOverlap > 0 && c.roadOverlap <= VERGE_ROAD_OVERLAP_MAX + 1e-10;
    // The first spawnable verge cell k = start..kMax out from the band.
    const verge = (rec, x, y, nx, ny, side, start = 1, kMax = VERGE_MAX_CELLS) => {
      for (let k = start; k <= Math.min(kMax, placementVergeCellsFor(rec.variant, VERGE_MAX_CELLS, rec.size)); k++) {
        const c = vergeCell(rec, x, y, nx, ny, side, k);
        if (cellOk(c.ix, c.iy)) return c;
      }
      return null;
    };
    // ONE WALK of a VERGE_ROWS row down a line piece (the table says how).
    const dressVerge = function* (rec, spans, row) {
      const v = rec.variant;
      let lengthM = null;
      const D = { WG, res, tx, ty, cx, cy, rec, v, N,
        lengthM: () => (lengthM ??= rec.line.slice(1).reduce((m, p, i) => m + Math.hypot(p.x - rec.line[i].x, p.y - rec.line[i].y) * gM, 0)) };
      const rng = row.stream ? streamFor(rec, typeof row.stream === 'string' ? row.stream : v) : null;
      const step = typeof row.step === 'function' ? row.step(D) : row.step;
      const offset = row.offset ? row.offset(D) : step / 2;
      const samples = row.samples ? row.samples(D) : Infinity;
      const spClass = row.gate || 'minor';
      const ok = (ix, iy, c) => ix >= 0 && iy >= 0 && ix < N && iy < N
        && (!row.groundOnly || !WG.isRoadTerrain(grid[iy * N + ix]) || lightlyPaintedVerge(c))
        && spawnCell(grid, N, N, ix, iy, spawnOpts, spClass);
      const seat = (x, y, nx, ny, side, k0, kMax) => {
        for (let k = k0; k <= kMax; k++) {
          const c = vergeCell(rec, x, y, nx, ny, side, k);
          if (ok(c.ix, c.iy, c)) return c;
        }
        return null;
      };
      let placed = 0, n = 0;
      const crossSeats = new Set();
      yield* sampleLineSteps(rec.line, gM, step, offset, (s, x, y, nx, ny) => {
        const at = { s, n: n++, rng };
        if (at.n >= samples || row.max != null && placed >= row.max) return false;
        if (row.draw) row.draw(at);
        if (!S.covers(spans, s)) return;
        if (row.skip && row.skip(at)) return;
        if (row.onRoad) {
          const ix = cellOfM(x), iy = cellOfM(y);
          if (!ok(ix, iy)) return;
          claim(ix, iy); row.emit(D, at, { ix, iy }); placed++;
          return;
        }
        if (row.crossRoad) {
          crossSection(rec, x, y, nx, ny, () => row.walk, crossSeats, (ix, iy) => {
            claim(ix, iy); row.emit(D, at, { ix, iy }); placed++;
          }, cellOk, spClass);
          return;
        }
        const sides = row.side === 'both' ? [1, -1] : [row.side(at)];
        const k0 = row.start ? row.start(at) : 1;
        const kMax = Math.min(row.walk || (row.fill ? VERGE_MAX_CELLS : 1), placementVergeCellsFor(v, VERGE_MAX_CELLS, rec.size));
        for (const side of sides) {
          if (row.fill) {
            for (let k = k0; k <= kMax; k++) {
              const c = vergeCell(rec, x, y, nx, ny, side, k);
              if (!ok(c.ix, c.iy, c)) continue;
              if (row.claim !== false) claim(c.ix, c.iy);
              row.emit(D, at, c, side); placed++;
            }
            continue;
          }
          const c = seat(x, y, nx, ny, side, k0, kMax)
            || (row.retry ? seat(x, y, nx, ny, -side, k0, kMax) : null);
          if (!c) continue;
          claim(c.ix, c.iy); row.emit(D, at, c, side); placed++;
        }
      });
    };
    // Cross the authored road only, then extend along each normal.
    // Existing pieces from this pass are transparent to repeated samples;
    // every unrelated obstacle terminates the ray instead of being skipped.
    const crossSection = (rec, x, y, nx, ny, depth, owned, emit, groundOk = cellOk, spClass = 'streetObstacle') => {
      for (const side of [1, -1]) {
        const start = 0;
        for (let distance = start; distance <= rec.halfW + Math.min(depth(side), placementVergeCellsFor(rec.variant, VERGE_MAX_CELLS, rec.size)) * CELL_M - CELL_M / 2; distance += CELL_M / 2) {
          const ix = cellOfM(x + nx * side * distance), iy = cellOfM(y + ny * side * distance);
          if (ix < 0 || iy < 0 || ix >= N || iy >= N) break;
          const i = iy * N + ix;
          if (owned.has(i)) continue;
          // Include diagonal road cells when choosing where the authored
          // cross-section ends; the shared tier policy still gates each cell.
          const normalDistance = Math.abs(((ix + .5) * CELL_M - x) * nx + ((iy + .5) * CELL_M - y) * ny);
          const cellReach = (rec.variant === 'barricade' || spClass === 'minor') && WG.isRoadTerrain(grid[i])
            ? CELL_M / 2 * (Math.abs(nx) + Math.abs(ny)) : 0;
          const road = normalDistance <= rec.halfW + cellReach;
          if (!spawnCell(grid,N,N,ix,iy,foeOpts,spClass)
            || !road && !groundOk(ix,iy)) break;
          owned.add(i); emit(ix,iy);
        }
      }
    };
    const seat = (px, py) => {
      const ix = cellOfM(px * gM), iy = cellOfM(py * gM);
      if (ix < -END_SEAT_CELLS || iy < -END_SEAT_CELLS
          || ix >= N + END_SEAT_CELLS || iy >= N + END_SEAT_CELLS) return null;
      return WG.nearestRingCell(ix, iy, 0, END_SEAT_CELLS, cellOk);
    };
    const marks = new Uint8Array(N * N);
    let marked = false;
    const mark = function* (rec, code) {
      const r = rec.halfW + CELL_M;
      const spans = S.tileSpans(rec.line, gM, ext);
      // A cell's width along the way and ~¾ of one across it: dense enough
      // that no cell of the band + verge is skipped (a diagonal cell is
      // √2·CELL_M wide); sample batches keep this dense walk interruptible.
      yield* sampleLineSteps(rec.line, gM, CELL_M * 0.7, 0, (s, x, y, nx, ny) => {
        if (!S.covers(spans, s)) return;
        for (let o = -r; o <= r; o += CELL_M * 0.7) {
          const ix = cellOfM(x + nx * o), iy = cellOfM(y + ny * o);
          if (ix < 0 || iy < 0 || ix >= N || iy >= N) continue;
          if (owner(ix, iy) === rec.variant) marks[iy * N + ix] = code;
        }
      });
      marked = true;
    };
    const streamFor = (rec, what) =>
      WG.makeRng(fnv1a(`dress|${what}|${rec.key}|${tx},${ty}|${rec.lineKey}`));
    // Every barricade piece end inside the tile square.
    const ownedEnds = (rec) => {
      const L = rec.line, out = [];
      for (const p of [L[0], L[L.length - 1]]) {
        if (p.x >= 0 && p.y >= 0 && p.x < ext && p.y < ext) out.push(p);
      }
      return out;
    };

    if (root.StreetSigns) for (const sign of (yield* root.StreetSigns.candidatesSteps({ ...idx, mvtToM:gM }, CELL_M))) {
      const rec=sign.rec;
      // The sign belongs to the junction, not to one road's corridor: either
      // road's verge will seat it. Gone to seed keeps its life-cycle row
      // continuous, so its sign keeps to the opposite verge.
      activeVariant=null;
      const c = root.StreetSigns.cornerSeats(sign, CELL_M, rec.variant === 'overgrown' ? { lineSide: -1 } : {})
        .find(c => cellOk(c.ix, c.iy));
      if(!c)continue;
      claim(c.ix,c.iy);
      res.objects.push(WG.makeObject('roadsign',
        cx(c.ix) + (c.x / CELL_M - c.ix - .5) * frameCellM,
        cy(c.iy) + (c.y / CELL_M - c.iy - .5) * frameCellM,
        WG.cellId('street_sign',tx,ty,c.ix,c.iy),
        { _street:rec.variant,directions:sign.directions }));
    }
    const burnedSeen = new Set();
    // Barricade street key → every owned piece end in the
    // square (tile-local MVT points), in line order.
    const pilgrimSeats = new Map();
    const streetEnds = new Map(), habitatSeats = new Set(), snareSeats = new Set();
    // Snare street key → its pieces here and its cluster cells, for the strays.
    const snareStreets = new Map(), gangStreets = new Map(), gangRequests = [];
    // Street key → its dressed pieces here, for the street shrines.
    const shrineStreets = new Map(), thornyShrines = new Set();
    for (const rec of (idx.dressingLines || idx.lines)) {
      const v = rec.variant;
      activeVariant=v;
      if (!v) continue;
      yield 'street dressing';
      const row = VARIANT_BY_ID[v];
      yield* mark(rec, row.code);
      const spans = S.tileSpans(rec.line, gM, ext);
      if (!spans.length) continue;
      if (v === 'golden' || v === 'golden_path')
        for (const decoration of approvedDecorationRows(v)) yield* dressVerge(rec, spans, decoration);
      if (v === 'goblin_gang') {
        if (!gangStreets.has(rec.key)) gangStreets.set(rec.key, []);
        for (const [a, b] of spans) gangStreets.get(rec.key).push({ rec, a, b });
      }
      if (v !== 'thorny' && root.Shrines && root.Shrines.kindForStreet(v)) {
        if (!shrineStreets.has(rec.key)) shrineStreets.set(rec.key, { v, recs: [] });
        shrineStreets.get(rec.key).recs.push({ rec, spans });
      }
      if (row.coinPlacement === 'centerline') {
        const seats = res.coinSeats.get(rec.key) || new Map();
        res.coinSeats.set(rec.key, seats);
        yield* sampleLineSteps(rec.line, gM, CELL_M, CELL_M / 2, (s, x, y) => {
          if (!S.covers(spans, s)) return;
          const ix = cellOfM(x), iy = cellOfM(y);
          if (!cellOk(ix, iy)) return;
          const id = WG.cellId('golden_path_coin', tx, ty, ix, iy);
          // Keep the exact point on the polyline: snapping to a cell centre
          // would put coins beside narrow and diagonal paths.
          if (!seats.has(id)) seats.set(id, {
            x: cx(ix) + (x / CELL_M - ix - 0.5) * frameCellM,
            y: cy(iy) + (y / CELL_M - iy - 0.5) * frameCellM, id });
        });
      }
      // One finite encounter per themed street and owning tile, independent
      // of how many geometry fragments represent the street. Scenery streams
      // keep their draws; members join the main creature population pass.
      const encounters = ['hedgerow', 'overgrown', 'orchard', 'toadstool'].includes(v) ? [`street_${v}`] : [];
      // An extra encounter's roll belongs to the street identity, not its
      // tile fragments or the scenery RNG. Each has its own post and leaves
      // the ordinary guard intact; chance 1 lands on every street.
      for (const extra of row.extraEncounters || []) {
        if (hash01(`street-encounter|${extra.tier}|${rec.key}`) < extra.chance) encounters.push(extra.tier);
      }
      for (const tier of encounters) {
        const sid = tier === `street_${v}` ? `street_habitat_${tx}_${ty}_${v}_${rec.key}`
          : `street_habitat_${tx}_${ty}_${tier}_${rec.key}`;
        // A hedge encounter sits one cell BEHIND the hedge row (verge k = 2),
        // so the clipped rows stay unbroken; its samples pace by the old gate
        // spacing.
        const step = v === 'hedgerow' ? CELL_M * HEDGE_GATE_EVERY_CELLS : BURNED_GUARD_STEP_M;
        const start = v === 'hedgerow' ? step - CELL_M / 2 : step / 2;
        if (!habitatSeats.has(sid)) yield* sampleLineSteps(rec.line, gM, step, start, (s, x, y, nx, ny) => {
          if (habitatSeats.has(sid)) return false;
          if (!S.covers(spans, s)) return;
          for (const side of v === 'overgrown' ? [-1] : [1, -1]) {
            const candidate = verge(rec, x, y, nx, ny, side, v === 'hedgerow' ? 2 : (row.encounterVergeCell || 1));
            const c = candidate && (v === 'overgrown'
              ? (foeOk(candidate.ix, candidate.iy) ? candidate : null) : foeSeat(candidate.ix, candidate.iy));
            if (!c) continue;
            claim(c.ix, c.iy); habitatSeats.add(sid);
            res.creatureRequests.push({ rule: tier, sid, _street: v,
              lx: (c.ix + 0.5) * frameCellM, ly: (c.iy + 0.5) * frameCellM });
            break;
          }
        });
      }
      // The street's gang post (STREET_GANGS): the first verge cell a foe
      // could hold, read but not claimed, so scenery keeps every cell.
      const gangRule = streetGangRule(rec.key), gangSid = `street_gang_${tx}_${ty}_${rec.key}`;
      if (!habitatSeats.has(gangSid)) sampleLine(rec.line, gM, BURNED_GUARD_STEP_M, BURNED_GUARD_STEP_M / 2, (s, x, y, nx, ny) => {
        if (habitatSeats.has(gangSid)) return false;
        if (!S.covers(spans, s)) return;
        for (const side of [1, -1]) {
          const candidate = verge(rec, x, y, nx, ny, side, row.encounterVergeCell || 1);
          const c = candidate && foeSeat(candidate.ix, candidate.iy);
          if (!c) continue;
          habitatSeats.add(gangSid);
          gangRequests.push({ rule: gangRule, sid: gangSid, _street: v,
            lx: (c.ix + 0.5) * frameCellM, ly: (c.iy + 0.5) * frameCellM });
          return false;
        }
      });
      // The street's horde post (STREET_HORDES), on half the streets: the
      // legal verge seat nearest the fragment's middle, read but not claimed.
      const hordeRule = streetHordeRule(rec.key), hordeSid = `street_horde_${tx}_${ty}_${rec.key}`;
      if (hordeRule && !habitatSeats.has(hordeSid)) {
        const seats = [];
        sampleLine(rec.line, gM, BURNED_GUARD_STEP_M, BURNED_GUARD_STEP_M / 2, (s, x, y, nx, ny) => {
          if (!S.covers(spans, s)) return;
          for (const side of [-1, 1]) {
            const candidate = verge(rec, x, y, nx, ny, side, row.encounterVergeCell || 1);
            const c = candidate && foeSeat(candidate.ix, candidate.iy);
            if (c) { seats.push(c); break; }
          }
        });
        if (seats.length) {
          const c = seats[Math.floor(seats.length / 2)];
          habitatSeats.add(hordeSid);
          gangRequests.push({ rule: hordeRule, sid: hordeSid, _street: v,
            lx: (c.ix + 0.5) * frameCellM, ly: (c.iy + 0.5) * frameCellM });
        }
      }
      // A HIDDEN PET (the row's `hiddenPets` — Grassy Lane): one per themed
      // street and owning tile, shared by the street's fragments here. Its
      // SPECIES is the street's (off rec.key, the same for every player) and
      // its SEAT one of the OUTER grass cells (the second verge cell either
      // side — the grass cross-section stops at an occupant, so a pet in the
      // inner cell would bare the cell behind it too; the inner cell only
      // when no outer one seats) picked off the street and tile, on the
      // species' own fauna gate. Seated BEFORE the verge rows walk, so the
      // grass leaves it just its one cell. A `guards` record — spawnInTile
      // lays it like a zone guard; `hidden` keeps it still and unseen until
      // the feet reach a neighbouring cell (HiddenObjects).
      if (row.hiddenPets?.length) {
        const sid = `street_pet_${tx}_${ty}_${rec.key}`;
        if (!habitatSeats.has(sid)) {
          const kind = row.hiddenPets[Math.floor(hash01(`street-pet|${rec.key}`) * row.hiddenPets.length)];
          const petCls = root.creatureSpawnClass ? root.creatureSpawnClass(kind) : 'fauna';
          const petOpts = root.CreatureSpawns.passableOpts(null,
            { cellsPerEdge: N, tileEdgeM: ctx.tileEdgeM, objects: [...(ctx.objects || []), ...res.objects] },
            { ...spawnOpts, waterOnly: !!root.EnemyRoster?.get(kind)?.movement?.waterOnly },
            new Set(res.guards.map(g => g._iy * N + g._ix)), tx, ty);
          const petOk = (ix, iy) => ix >= 0 && iy >= 0 && ix < N && iy < N
            && spawnCell(grid, N, N, ix, iy, petOpts, petCls)
            && (!root.BiomeProfiles || root.BiomeProfiles.faunaAllows(kind, grid[iy * N + ix]));
          const outer = [], inner = [], seen = new Set();
          yield* sampleLineSteps(rec.line, gM, CELL_M, CELL_M / 2, (s, x, y, nx, ny) => {
            if (!S.covers(spans, s)) return;
            for (const side of [1, -1]) for (const [k, list] of [[2, outer], [1, inner]]) {
              const c = vergeCell(rec, x, y, nx, ny, side, k);
              const key = c.iy * N + c.ix;
              if (seen.has(key) || !petOk(c.ix, c.iy)) continue;
              seen.add(key); list.push(c);
            }
          });
          const seats = outer.length ? outer : inner;
          if (seats.length) {
            const c = seats[Math.floor(hash01(`street-pet-seat|${rec.key}|${tx},${ty}`) * seats.length)];
            claim(c.ix, c.iy); habitatSeats.add(sid);
            res.guards.push({ kind, id: WG.cellId('street_pet', tx, ty, c.ix, c.iy),
              x: cx(c.ix), y: cy(c.iy), homeX: cx(c.ix), homeY: cy(c.iy),
              hidden: true, _street: v, _ix: c.ix, _iy: c.iy });
          }
        }
      }
      if (BERRY_VARIANTS.has(v)) {
        // THE RUNTS BEHIND THE BUSHES: a post every BERRY_RUNT_STEP_M, held at
        // BERRY_RUNT_CHANCE off the street key and the post's index (the same
        // for every player), seated one cell behind the bush row (verge
        // k = 2) on the fast-foe gate — the street_berry garrison's one
        // ambusher, which lurkSeat slips into the nearest bush.
        yield* sampleLineSteps(rec.line, gM, BERRY_RUNT_STEP_M, BERRY_RUNT_STEP_M / 2, (s, x, y, nx, ny) => {
          if (!S.covers(spans, s)) return;
          const post = Math.floor(s / BERRY_RUNT_STEP_M);
          if (hash01(`berry-runt|${rec.key}|${post}`) >= BERRY_RUNT_CHANCE) return;
          const side = hash01(`berry-runt-side|${rec.key}|${post}`) < 0.5 ? 1 : -1;
          const candidate = verge(rec, x, y, nx, ny, side, 2) || verge(rec, x, y, nx, ny, -side, 2);
          const c = candidate && foeSeat(candidate.ix, candidate.iy);
          if (!c) return;
          const sid = WG.cellId('berry_runt', tx, ty, c.ix, c.iy);
          if (habitatSeats.has(sid)) return;
          claim(c.ix, c.iy); habitatSeats.add(sid);
          res.creatureRequests.push({ rule: 'street_berry', sid, _street: v,
            lx: (c.ix + 0.5) * frameCellM, ly: (c.iy + 0.5) * frameCellM });
        });
      }
      if (v === 'trade') {
        // THE GRUNTS AMONG THE BARRELS: a post every TRADE_GRUNT_STEP_M, held
        // at TRADE_GRUNT_CHANCE off the street key and the post's index (the
        // same for every player), seated a cell behind the barrel row (verge
        // k = 2, the barrels stand at k = 1) on the fast-foe gate — the
        // street_trade garrison's thief and pair of runts.
        yield* sampleLineSteps(rec.line, gM, TRADE_GRUNT_STEP_M, TRADE_GRUNT_STEP_M / 2, (s, x, y, nx, ny) => {
          if (!S.covers(spans, s)) return;
          const post = Math.floor(s / TRADE_GRUNT_STEP_M);
          if (hash01(`trade-grunt|${rec.key}|${post}`) >= TRADE_GRUNT_CHANCE) return;
          const side = hash01(`trade-grunt-side|${rec.key}|${post}`) < 0.5 ? 1 : -1;
          const candidate = verge(rec, x, y, nx, ny, side, 2) || verge(rec, x, y, nx, ny, -side, 2);
          const c = candidate && foeSeat(candidate.ix, candidate.iy);
          if (!c) return;
          const sid = WG.cellId('trade_grunt', tx, ty, c.ix, c.iy);
          if (habitatSeats.has(sid)) return;
          claim(c.ix, c.iy); habitatSeats.add(sid);
          res.creatureRequests.push({ rule: 'street_trade', sid, _street: v,
            lx: (c.ix + 0.5) * frameCellM, ly: (c.iy + 0.5) * frameCellM });
        });
      }
      if (v === 'slime_trail') {
        // One species per stable section, independent of its source fragments.
        const kind = row.enemyKinds[Math.floor(hash01(`slime-species|${rec.key}`) * row.enemyKinds.length)];
        const length = S.lineLengthM(rec.line, gM);
        yield* sampleLineSteps(rec.line, gM, row.enemyStepM, Math.min(row.enemyStepM / 2, length / 2), (s, x, y) => {
          if (!S.covers(spans, s)) return;
          const c = foeSeat(cellOfM(x), cellOfM(y));
          if (!c) return;
          const sid = WG.cellId(`slime_trail_${kind}`, tx, ty, c.ix, c.iy);
          if (habitatSeats.has(sid)) return;
          claim(c.ix, c.iy); habitatSeats.add(sid);
          res.creatureRequests.push({ rule: `street_slime_trail_${kind}`, sid, _street: v,
            lx: (c.ix + 0.5) * frameCellM, ly: (c.iy + 0.5) * frameCellM });
        });
      }
      if (v === 'spider_path') {
        const sid = `street_spider_path_${tx}_${ty}_${rec.key}`;
        if (!habitatSeats.has(sid)) yield* sampleLineSteps(rec.line, gM, CELL_M * 4,
          Math.min(CELL_M * 2, S.lineLengthM(rec.line, gM) / 2), (s, x, y, nx, ny) => {
          if (habitatSeats.has(sid)) return false;
          if (!S.covers(spans, s)) return;
          for (const side of [1, -1]) {
            const c = vergeCell(rec, x, y, nx, ny, side, 2);
            const seat = foeSeat(c.ix, c.iy);
            if (!seat) continue;
            claim(seat.ix, seat.iy); habitatSeats.add(sid);
            res.creatureRequests.push({ rule: 'street_spider_path', sid, _street: v,
              lx: (seat.ix + .5) * frameCellM, ly: (seat.iy + .5) * frameCellM });
            break;
          }
        });
      }
      if (v === 'snare') {
        if (!snareStreets.has(rec.key)) snareStreets.set(rec.key, { recs: [], cluster: [] });
        snareStreets.get(rec.key).recs.push(rec);
      }
      if (v === 'snare' && !snareSeats.has(rec.key)) {
        // Keep the reward on a verge, but span the Small road with the traps:
        // the road must not form a clear bypass through the encounter.
        // Cross-sections retain land, occupancy and Major-and-Medium road exclusions.
        const length = S.lineLengthM(rec.line, gM);
        yield* sampleLineSteps(rec.line, gM, length + CELL_M, length / 2, (s, x, y, nx, ny) => {
          if (!S.covers(spans, s)) return;
          for (const side of [1, -1]) {
            const { ix, iy } = vergeCell(rec, x, y, nx, ny, side, 1);
            if (!hoardOk(ix, iy) || !foeOk(ix, iy)) continue;
            const traps = [], seats = new Set([iy * N + ix]);
            // Sample densely along the tangent so diagonal roads also have
            // a solid cluster, deduplicated by the same cross-section helper.
            for (let along = -SNARE_TRAP_RADIUS_CELLS; along <= SNARE_TRAP_RADIUS_CELLS; along += 0.5) {
              crossSection(rec, x + ny * along * CELL_M, y - nx * along * CELL_M, nx, ny,
                () => SNARE_TRAP_RADIUS_CELLS + 1, seats, (ax, ay) => {
                  traps.push({ id: WG.cellId('trap_snare', tx, ty, ax, ay),
                    x: cx(ax), y: cy(ay), _ix: ax, _iy: ay, _street: v });
                }, foeOk);
            }
            // Do not generate an undefended reward on cramped ground.
            if (traps.length < SNARE_MIN_TRAPS) continue;
            claim(ix, iy);
            for (const trap of traps) claim(trap._ix, trap._iy);
            res.traps.push(...traps);
            snareStreets.get(rec.key).cluster.push([ix, iy], ...traps.map(t => [t._ix, t._iy]));
            res.objects.push(WG.makeObject('chest', cx(ix), cy(iy),
              WG.cellId('chest_snare', tx, ty, ix, iy), { _street: v, name: 'Snare cache' }));
            snareSeats.add(rec.key);
            break;
          }
        });
      } else if (VERGE_ROWS[v]) {
        for (const row of VERGE_ROWS[v]) yield* dressVerge(rec, spans, row);
        if (v === 'burned') {
          // ONE FIRE SLIME PER STRETCH (lairs.js 'burned' tier): the first
          // spawnable verge cell of each (street key, stretch square) this piece
          // walks through inside the tile. The squares are tile-aligned, so a
          // stretch belongs to one tile; `burnedSeen` keeps a street that is
          // several line pieces here to one guard per stretch. No draws.
          yield* sampleLineSteps(rec.line, gM, BURNED_GUARD_STEP_M, BURNED_GUARD_STEP_M / 2, (s, x, y, nx, ny) => {
            if (!S.covers(spans, s)) return;
            const st = stretchOf(tx * ext + x / gM, ty * ext + y / gM);
            const sk = `burned:${rec.key}|${st.sx},${st.sy}`;
            if (burnedSeen.has(sk)) return;
            // Seated BACK beyond the kerb buffer (foeSeat), from whichever
            // verge side seats; neither → try the stretch's next sample.
            let c = null;
            for (const side of [1, -1]) {
              const v = verge(rec, x, y, nx, ny, side);
              c = v && foeSeat(v.ix, v.iy);
              if (c) break;
            }
            if (!c) return;
            burnedSeen.add(sk);
            res.creatureRequests.push({ rule: 'burned', sid: sk, _street: v,
              lx: (c.ix + 0.5) * frameCellM, ly: (c.iy + 0.5) * frameCellM });
          });
        }
      } else if (v === 'thorny') {
        const brambleSeats = new Set();
        const bramble = (ix, iy) => {
          brambleSeats.add(iy * N + ix);
          claim(ix, iy);
          res.wildplants.push(WG.makeWildplant('shrub', cx(ix), cy(iy),
            WG.cellId('bramble', tx, ty, ix, iy), { _street: v, _streetArt: 'bramble', _spawnClass: 'streetObstacle' }));
        };
        // Reserve the shrine inside one complete shrub ring, fitting all seats
        // within the shared road corridor and clear of the road.
        // Cutting or burning an approach uses the ordinary shrub picked ledger.
        if (!thornyShrines.has(rec.key) && streetShrineChosen(rec.key, v)) {
          const length = S.lineLengthM(rec.line, gM), radius = THORNY_SHRINE_RADIUS_CELLS;
          yield* sampleLineSteps(rec.line, gM, length + CELL_M, length / 2, (s, x, y, nx, ny) => {
            if (!S.covers(spans, s)) return;
            for (const side of [1, -1]) {
              const { ix, iy } = vergeCell(rec, x, y, nx, ny, side, radius + 1);
              if (!hoardOk(ix, iy)) continue;
              const ring = [];
              for (let dy = -radius; dy <= radius; dy++) for (let dx = -radius; dx <= radius; dx++) {
                if (dx || dy) ring.push({ ix: ix + dx, iy: iy + dy });
              }
              if (!ring.every(c => !WG.isRoadTerrain(grid[c.iy * N + c.ix])
                && spawnCell(grid,N,N,c.ix,c.iy,spawnOpts,'streetObstacle'))) continue;
              claim(ix, iy);
              res.objects.push(WG.makeObject('grove_shrine', cx(ix), cy(iy),
                WG.cellId('street_shrine', tx, ty, ix, iy),
                { _shrineStreet: v, shrineKind: root.Shrines.kindForStreet(v) }));
              for (const c of ring) bramble(c.ix, c.iy);
              thornyShrines.add(rec.key);
              break;
            }
          });
        }
        // Irregular thickets leave gaps within each cluster, ending at the first
        // obstruction. A ray never jumps a building, occupied seat or road.
        yield* sampleLineSteps(rec.line, gM, CELL_M / 2, CELL_M / 4, (s, x, y, nx, ny) => {
          if (!S.covers(spans, s)) return;
          const depth = side => 2 + Math.floor(hash01(`thorny-depth|${rec.key}|${Math.floor(s / CELL_M)}|${side}`) * (THORNY_VERGE_MAX_CELLS - 1));
          crossSection(rec,x,y,nx,ny,depth,brambleSeats,(ix,iy)=>{
            if (hash01(WG.cellId('bramble-density',tx,ty,ix,iy)) < THORNY_CLUSTER_DENSITY) bramble(ix,iy);
          });
        });
        // Strays: a sparse scatter over the verges out to THORNY_SCATTER_CELLS,
        // between the thickets and past them. Seated brambles are transparent
        // to these rays; the road band takes none.
        const strayRays = new Set(brambleSeats);
        yield* sampleLineSteps(rec.line, gM, CELL_M, CELL_M / 2, (s, x, y, nx, ny) => {
          if (!S.covers(spans, s)) return;
          crossSection(rec,x,y,nx,ny,()=>THORNY_SCATTER_CELLS,strayRays,(ix,iy)=>{
            if (spawnOpts.roadMask?.[iy * N + ix] || brambleSeats.has(iy * N + ix)) return;
            if (hash01(WG.cellId('bramble-stray',tx,ty,ix,iy)) < THORNY_SCATTER_DENSITY) bramble(ix,iy);
          });
        });
      } else if (v === 'pilgrim') {
        // Pool actual corridor cells, so splitting or reversing geometry cannot
        // shift the candidate seats. The shared owner keeps them in painted ground.
        if (!pilgrimSeats.has(rec.key)) pilgrimSeats.set(rec.key, new Map());
        const seats = pilgrimSeats.get(rec.key), scale = N / ext;
        const reach = (rec.halfW || 0) / CELL_M + placementVergeCellsFor(v, VERGE_MAX_CELLS, rec.size);
        let candidates = 0;
        for (let j = 1; j < rec.line.length; j++) {
          const a = rec.line[j - 1], b = rec.line[j];
          const ax = a.x * scale, ay = a.y * scale, bx = b.x * scale, by = b.y * scale;
          const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
          for (let iy = Math.max(0, Math.floor(Math.min(ay, by) - reach)); iy < Math.min(N, Math.ceil(Math.max(ay, by) + reach)); iy++) {
            // Restrict the search to a strip around this row's segment portion.
            // A diagonal's full bounding box otherwise scans quadratic empty
            // area. The exact distance predicate and accepted order stay intact.
            const t0 = dy ? Math.max(0, Math.min((iy + .5 - reach - ay) / dy, (iy + .5 + reach - ay) / dy)) : 0;
            const t1 = dy ? Math.min(1, Math.max((iy + .5 - reach - ay) / dy, (iy + .5 + reach - ay) / dy)) : 1;
            if (t0 > t1) continue;
            const x0 = ax + t0 * dx, x1 = ax + t1 * dx;
            for (let ix = Math.max(0, Math.floor(Math.min(x0, x1) - reach)); ix < Math.min(N, Math.ceil(Math.max(x0, x1) + reach)); ix++) {
              if ((++candidates & 255) === 0) yield 'pilgrim corridor cells';
              const t = len2 ? Math.max(0, Math.min(1, ((ix + .5 - ax) * dx + (iy + .5 - ay) * dy) / len2)) : 0;
              if ((ix + .5 - ax - t * dx) ** 2 + (iy + .5 - ay - t * dy) ** 2 > reach ** 2 + 1e-10) continue;
              if (cellOk(ix, iy)) seats.set(iy * N + ix, { ix, iy });
            }
          }
        }
      } else if (v === 'barricade') {
        let placed = 0;
        const barricadeSeats = new Set();
        yield* sampleLineSteps(rec.line, gM, BARRICADE_STEP_M, BARRICADE_STEP_M / 2, (s, x, y, nx, ny) => {
          if (placed >= BARRICADE_MAX) return false;
          if (!S.covers(spans, s)) return;
          crossSection(rec,x,y,nx,ny,()=>BARRICADE_VERGE_MAX_CELLS,barricadeSeats,(ix,iy)=>{
            claim(ix,iy);
            const extra = { _street: v, _streetScenery: true, _spawnClass: 'streetObstacle' };
            if (hash01(WG.cellId('barr-kind',tx,ty,ix,iy)) < 1/3) res.objects.push(WG.makeObject('stakes',cx(ix),cy(iy),
              WG.cellId('stakes_barr',tx,ty,ix,iy),extra));
            else res.wildplants.push(WG.makeWildplant('barricade',cx(ix),cy(iy),
              WG.cellId('barr_scenery',tx,ty,ix,iy),extra));
            placed++;
          });
        });
        yield* dressVerge(rec, spans, BARRICADE_STAKE_SCATTER);
        // ONE PER STREET PER TILE: the ends are pooled by street key and
        // seated after this loop (see `streetEnds` below) — a road in the Major-and-Medium road group cut
        // into many short pieces stood a barricade at every cut.
        let arr = streetEnds.get(v + '|' + rec.key);
        if (!arr) streetEnds.set(v + '|' + rec.key, arr = { v, key: rec.key, ends: [] });
        for (const p of ownedEnds(rec)) arr.ends.push(p);
      }
      if (v !== 'golden' && v !== 'golden_path')
        for (const decoration of approvedDecorationRows(v)) yield* dressVerge(rec, spans, decoration);
      // Lanterns are supplied by the shared street-lamp pass.
    }

    if(root.ZoneDressing) root.ZoneDressing.stampHedges(res.wildplants,N);

    // Pool street fragments before distributing barrel stacks. Creatures
    // use the regular density pipeline independently of this decoration.
    for (const parts of gangStreets.values()) {
      activeVariant='goblin_gang';
      yield 'goblin gang clusters';
      const row = VARIANT_BY_ID.goblin_gang;
      const length = parts.reduce((sum, p) => sum + p.b - p.a, 0);
      for (let group = 0; group < row.clusters; group++) {
        let offset = length * (group + 0.5) / row.clusters;
        const part = parts.find(p => {
          if (offset < p.b - p.a) return true;
          offset -= p.b - p.a;
          return false;
        });
        if (!part) continue;
        const { rec } = part;
        yield* sampleLineSteps(rec.line, gM, S.lineLengthM(rec.line, gM) + CELL_M, part.a + offset, (s, x, y, nx, ny) => {
          const side = group % 2 ? -1 : 1;
          // A compact two-row stack on the opposite verge.
          let barrels = 0;
          for (const along of [-1, 0, 1, -2, 2]) for (const k of [1, 2]) {
            if (barrels >= row.barrelsPerCluster) break;
            const c = vergeCell(rec, x + ny * along * CELL_M, y - nx * along * CELL_M, nx, ny, -side, k);
            if (!hoardOk(c.ix, c.iy)) continue;
            claim(c.ix, c.iy); barrels++;
            res.objects.push(WG.makeObject('chest', cx(c.ix), cy(c.iy),
              WG.cellId('gang_barrel', tx, ty, c.ix, c.iy), { barrel: true, _street: rec.variant,
                ...(barrels === 1 ? { redBarrel: true, barrelStyle: 'barrel' } : {}) }));
          }
          return false;
        });
      }
    }

    // Seeded scatter keeps two cells between stones. Commit a complete set
    // together; blocked corridors with fewer than three spaced seats get none.
    for (const key of [...pilgrimSeats.keys()].sort()) {
      activeVariant='pilgrim';
      yield 'pilgrim waystones';
      const waystoneSet = `pilgrim:${tx},${ty}:${key}`;
      const target = 3 + Math.floor(hash01(waystoneSet) * 4);
      const candidates = [...pilgrimSeats.get(key).values()].filter(c => cellOk(c.ix, c.iy));
      const rank = c => hash01(`${waystoneSet}|${c.ix},${c.iy}`);
      candidates.sort((a, b) => rank(a) - rank(b) || a.iy - b.iy || a.ix - b.ix);
      let chosen = [];
      for (let start = 0; start < candidates.length && chosen.length < target; start++) {
        const attempt = [];
        for (let offset = 0; offset < candidates.length && attempt.length < target; offset++) {
          const c = candidates[(start + offset) % candidates.length];
          if (attempt.every(p => (c.ix - p.ix) ** 2 + (c.iy - p.iy) ** 2 >= 4)) attempt.push(c);
        }
        if (attempt.length > chosen.length) chosen = attempt;
      }
      if (chosen.length < 3) continue;
      for (const c of chosen) {
        claim(c.ix, c.iy);
        res.objects.push(WG.makeObject('waystone', cx(c.ix), cy(c.iy),
          WG.cellId('waystone', tx, ty, c.ix, c.iy),
          { _street: 'pilgrim', waystoneSet, waystoneCount: chosen.length }));
      }
    }

    // Barricades retain one owned endpoint per street and tile, selected by
    // the stable global endpoint hash, with one guard seated off the kerb.
    for (const grp of streetEnds.values()) {
      activeVariant=grp.v;
      yield 'street end pieces';
      const seen = new Set();
      const cands = [];
      for (const p of grp.ends) {
        const gk = `${tx * ext + p.x},${ty * ext + p.y}`;
        if (seen.has(gk)) continue;
        seen.add(gk);
        cands.push({ p, u: hash01(`end|${grp.v}|${grp.key}|${gk}`) });
      }
      cands.sort((a, b) => a.u - b.u);
      for (const { p } of cands) {
        const c = seat(p.x, p.y);
        if (!c) continue;
        claim(c.ix, c.iy);
        res.wildplants.push(WG.makeWildplant('barricade', cx(c.ix), cy(c.iy),
          WG.cellId('barricade', tx, ty, c.ix, c.iy), { _street: grp.v }));
        // Its goblin stands BACK from the kerb (foeSeat), keyed on the
        // barricade — or there is none.
        const g = foeSeat(c.ix, c.iy);
        if (g) {
          res.creatureRequests.push({ rule: 'barricade', _street: grp.v, sid: WG.cellId('barricade', tx, ty, c.ix, c.iy),
            lx: (g.ix + 0.5) * frameCellM, ly: (g.iy + 0.5) * frameCellM });
        }
        break;
      }
    }

    // Independently choose half of eligible special streets, keyed by the
    // canonical street identity so fragments and adjacent tiles agree.
    // Hash order gives competing streets stable priority for safe seats.
    // A shrine stands back from the road on an ATTRACTOR cell, on the same
    // side of every Major-and-Medium road band. Unsafe streets simply receive no shrine.
    const shrineKeys = [...shrineStreets.keys()].sort((a, b) => hash01('shrine|' + a) - hash01('shrine|' + b));
    for (const key of shrineKeys) {
      if (!streetShrineChosen(key, shrineStreets.get(key).v)) continue;
      yield 'street shrines';
      const { v, recs } = shrineStreets.get(key);
      activeVariant=v;
      if (VARIANT_BY_ID[v].shrinePlacement === 'ends') {
        const rec = idx.pathSections?.find(section => section.key === key) || recs[0].rec;
        const length = S.lineLengthM(rec.line, gM);
        for (const end of [0, length]) {
          let c = null;
          // A junction may block the exact endpoint; look a short way inward
          // while keeping the two activations near opposite ends.
          for (let inset = 0; inset <= Math.min(6 * CELL_M, length / 3); inset += CELL_M) {
            for (const side of [1, -1, 0]) {
              const p = S.pointAtM(rec.line, gM, end === 0 ? inset : length - inset,
                side * ((rec.halfW || 1) + CELL_M / 2));
              c = nearestSeat(cellOfM(p.x), cellOfM(p.y), N, rc, hoardOffsets(), hoardOk);
              if (c) break;
            }
            if (c) break;
          }
          if (!c) continue;
          claim(c.ix, c.iy);
          res.objects.push(WG.makeObject('grove_shrine', cx(c.ix), cy(c.iy),
            WG.cellId('street_shrine', tx, ty, c.ix, c.iy), {
              _shrineStreet: v, shrineKind: root.Shrines.kindForStreet(v),
              dailyVisitId: `path_shrine:${key}`,
              coinSeats: [...(res.coinSeats.get(key)?.values() || [])],
            }));
        }
        continue;
      }
      let c = null;
      for (const { rec, spans } of recs) {
        const length = S.lineLengthM(rec.line, gM);
        if (v === 'overgrown') {
          const layout = overgrownLayout(length);
          yield* sampleLineSteps(rec.line, gM, length + CELL_M, layout.shrineM, (s, x, y, nx, ny) => {
            if (!S.covers(spans, s)) return;
            const end = vergeCell(rec, x, y, nx, ny, 1, 1);
            if (hoardOk(end.ix, end.iy)) c = end;
          });
          if (c) break;
          continue;
        }
        const searchAll = !!VARIANT_BY_ID[v].ventKind;
        yield* sampleLineSteps(rec.line, gM, searchAll ? CELL_M : length + CELL_M,
          searchAll ? Math.min(CELL_M / 2, length / 2) : length / 2, (s, x, y, nx, ny) => {
          if (c) return false;
          if (!S.covers(spans, s)) return;
          for (const side of [1, -1]) {
            // The search origin may already be occupied. Let nearestSeat
            // test surrounding legal cells instead of dropping the shrine.
            const k = vergeCell(rec, x, y, nx, ny, side, 1);
            c = nearestSeat(k.ix, k.iy, N, rc, hoardOffsets(), hoardOk);
            if (c) break;
          }
        });
        if (c) break;
      }
      if (!c) continue;
      claim(c.ix, c.iy);
      // A coin-spree shrine carries its road's verge seats on this tile.
      const seats = res.coinSeats.get(key);
      res.objects.push(WG.makeObject('grove_shrine', cx(c.ix), cy(c.iy),
        WG.cellId('street_shrine', tx, ty, c.ix, c.iy), { _shrineStreet: v, shrineKind: root.Shrines.kindForStreet(v),
          ...(seats ? { coinSeats: [...seats.values()] } : {}) }));
    }

    // Seat geysers after shrines so their hazards cannot occupy the section's
    // daily activation. Cell claims and the shared hazard gate own every gap.
    for (const rec of (idx.dressingLines || idx.lines)) {
      const row = VARIANT_BY_ID[rec.variant];
      activeVariant=rec.variant;
      if (!row?.ventKind) continue;
      const spans = S.tileSpans(rec.line, gM, ext);
      const length = S.lineLengthM(rec.line, gM);
      const start = Math.min(length / 2,
        row.ventStepM * (.25 + .5 * hash01(`vent-start|${rec.key}`)));
      yield* sampleLineSteps(rec.line, gM, row.ventStepM, start, (s, x, y, nx, ny) => {
        if (!S.covers(spans, s)) return;
        const side = hash01(`vent-side|${rec.key}|${Math.floor(s / row.ventStepM)}`) < .5 ? 1 : -1;
        for (const direction of [side, -side]) {
          let placed = false;
          for (let k = 1; k <= VERGE_MAX_CELLS; k++) {
            const { ix, iy } = vergeCell(rec, x, y, nx, ny, direction, k);
            if (!spawnCell(grid, N, N, ix, iy, foeOpts, 'hazard')) continue;
            claim(ix, iy);
            res.vents.push({ id: WG.cellId(`path_vent_${row.ventKind}`, tx, ty, ix, iy),
              x: cx(ix), y: cy(iy), kind: row.ventKind, _street: rec.variant });
            placed = true; break;
          }
          if (placed) break;
        }
      });
      yield 'path geysers';
    }

    // One concealed cache per opted-in street/tile, after shrines and geysers.
    // Gone to Seed uses the opposite verge to preserve its ordered tree row.
    const concealedCaches = new Set();
    for (const rec of (idx.dressingLines || idx.lines)) {
      const cacheTheme = VARIANT_BY_ID[rec.variant]?.cacheTheme;
      const cacheKey = rec.key + '|' + rec.variant;
      if (!cacheTheme || concealedCaches.has(cacheKey)) continue;
      activeVariant = rec.variant;
      const spans = S.tileSpans(rec.line, gM, ext), candidates = new Map();
      yield* sampleLineSteps(rec.line, gM, CELL_M / 2, CELL_M / 2, (s, x, y, nx, ny) => {
        if (!S.covers(spans, s)) return;
        for (const side of rec.variant === 'overgrown' ? [-1] : [-1, 1])
        for (let k = 1; k <= placementVergeCellsFor(rec.variant, VERGE_MAX_CELLS, rec.size); k++) {
          const c = vergeCell(rec, x, y, nx, ny, side, k);
          if (!hoardOk(c.ix, c.iy) || WG.isRoadTerrain(grid[c.iy * N + c.ix])
              || spawnOpts.roadMask?.[c.iy * N + c.ix]) continue;
          candidates.set(c.iy * N + c.ix, c);
        }
      });
      const seats = [...candidates.values()].sort((a,b) =>
        hash01(rec.key + '|seed-cache|' + a.ix + ',' + a.iy) - hash01(rec.key + '|seed-cache|' + b.ix + ',' + b.iy));
      const c = seats[0];
      if (!c) continue;
      claim(c.ix, c.iy); concealedCaches.add(cacheKey);
      res.objects.push(WG.makeObject('chest', cx(c.ix), cy(c.iy),
        WG.cellId(rec.variant === 'overgrown' ? 'seed_cache' : 'cache_' + rec.variant, tx, ty, c.ix, c.iy), {
          _street: rec.variant, name: 'Concealed cache', cache: true, cacheTheme, concealed: true,
        }));
    }

    // Supply caches and other authored objects take priority over silk.
    // Reuse the normal permanent-web records for both path and verge cells.
    const spiderRecords = (idx.dressingLines || idx.lines).filter(rec => rec.variant === 'spider_path');
    if (spiderRecords.length) {
      const roadCells = new Uint8Array(N * N), toCell = N / ext;
      for (const road of [...(idx.lines || []), ...(idx.dressingLines || [])]) {
        const half = (road.halfW || 0) / CELL_M;
        for (let j = 1; j < road.line.length; j++) {
          const a = road.line[j - 1], b = road.line[j];
          const ax = a.x * toCell, ay = a.y * toCell, bx = b.x * toCell, by = b.y * toCell;
          for (let iy = Math.max(0, Math.floor(Math.min(ay, by) - half)); iy <= Math.min(N - 1, Math.floor(Math.max(ay, by) + half)); iy++) {
            for (let ix = Math.max(0, Math.floor(Math.min(ax, bx) - half)); ix <= Math.min(N - 1, Math.floor(Math.max(ax, bx) + half)); ix++) {
              if (segmentCellD2(ax, ay, bx, by, ix, iy) <= half * half + 1e-9) roadCells[iy * N + ix] = 1;
            }
          }
          yield 'spider web road footprints';
        }
      }
      for (const rec of spiderRecords) {
        const v = rec.variant, row = VARIANT_BY_ID[v], spans = S.tileSpans(rec.line, gM, ext);
        activeVariant = v;
        // Seeded gaps leave walkable choices; cell IDs deduplicate shared pieces.
        const webSeats = new Set(res.webs.map(w => w.id));
        yield* sampleLineSteps(rec.line, gM, CELL_M, CELL_M / 2, (s, x, y, nx, ny) => {
          if (!S.covers(spans, s)) return;
          const slot = Math.floor(s / CELL_M);
          const offset = (hash01(`web-offset|${rec.key}|${slot}`) - .5) * CELL_M;
          const ix = cellOfM(x + nx * offset), iy = cellOfM(y + ny * offset);
          const id = WG.cellId('path_web', tx, ty, ix, iy);
          if (webSeats.has(id) || hash01(`web-density|${rec.key}|${ix},${iy}`) >= row.webDensity
            || !spawnCell(grid, N, N, ix, iy, foeOpts, 'hazard')) return;
          webSeats.add(id); claim(ix, iy);
          res.webs.push({ id, x: cx(ix), y: cy(iy), _street: v, permanent: true });
        });
        // Visit the whole bounded influence once per cell, rather than evenly
        // spaced samples. The roll depends only on its world cell identity.
        const visited = new Set(), reach = (rec.halfW || 0) / CELL_M
          + placementVergeCellsFor(v, VERGE_MAX_CELLS, rec.size);
        let candidates = 0;
        for (let j = 1; j < rec.line.length; j++) {
          const a = rec.line[j - 1], b = rec.line[j];
          const ax = a.x * toCell, ay = a.y * toCell, bx = b.x * toCell, by = b.y * toCell;
          const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
          for (let iy = Math.max(0, Math.floor(Math.min(ay, by) - reach)); iy < Math.min(N, Math.ceil(Math.max(ay, by) + reach)); iy++) {
            for (let ix = Math.max(0, Math.floor(Math.min(ax, bx) - reach)); ix < Math.min(N, Math.ceil(Math.max(ax, bx) + reach)); ix++) {
              const i = iy * N + ix;
              if (visited.has(i)) continue;
              if ((++candidates & 255) === 0) yield 'spider web corridor cells';
              const t = len2 ? Math.max(0, Math.min(1, ((ix + .5 - ax) * dx + (iy + .5 - ay) * dy) / len2)) : 0;
              if ((ix + .5 - ax - t * dx) ** 2 + (iy + .5 - ay - t * dy) ** 2 > reach ** 2 + 1e-10) continue;
              visited.add(i);
              const id = WG.cellId('verge_web', tx, ty, ix, iy);
              if (roadCells[i] || spawnOpts.roadMask?.[i] || WG.isRoadTerrain(grid[i]) || idx.nexusCoverage?.[i]
                  || webSeats.has(id) || hash01(id + '|density') >= row.vergeWebDensity
                  || !spawnCell(grid, N, N, ix, iy, foeOpts, 'hazard')) continue;
              webSeats.add(id); claim(ix, iy);
              res.webs.push({ id, x: cx(ix), y: cy(iy), _street: v, permanent: true });
            }
          }
          yield 'spider verge webs';
        }
      }
    }

    // THE CAFÉ HOARDS: the index's hoard POIs in hash order, the first
    // HOARDS_PER_TILE that seat. A hoard lies BESIDE its POI on public ground
    // within HOARD_SEAT_CELLS, on the POI's side of any Major-and-Medium road band
    // (nearestSeat). A hoard is an ATTRACTOR (the spawn gate: every hard
    // reason plus the sensitive buffer — the kerb does not refuse it). GUARDED
    // when the hoard's own cell is a foe cell: a lair candidate on it
    // (lairs.js 'cafe' tier — Lairs seats the giant as an 'enemy' too). With
    // the mask an attractor's ground IS a foe's, so every seated hoard is
    // guarded; the unguarded fallback remains for an entry built without
    // one (the legacy parts). Else nothing, and the next café may take it.
    // Keyed on the POI's GLOBAL point; the id from the hoard's cell.
    activeVariant=null;
    let hoards = 0;
    for (const hp of idx.hoardPois || []) {
      if (hoards >= HOARDS_PER_TILE) break;
      yield 'street hoards';
      const pix = cellOfM(hp.x * gM), piy = cellOfM(hp.y * gM);
      let h = nearestSeat(pix, piy, N, rc, hoardOffsets(), foeOk);
      const guarded = !!h;
      if (!h) h = nearestSeat(pix, piy, N, rc, hoardOffsets(), hoardOk);
      if (!h) continue;
      claim(h.ix, h.iy);
      hoards++;
      res.treasures.push({ x: cx(h.ix), y: cy(h.iy),
        id: WG.cellId('treasure_cafe', tx, ty, h.ix, h.iy), rollBonus: 1, guarded });
      if (guarded) {
        res.lairs.push({ tier: 'cafe', sid: `cafe:${hp.gk}`,
          lx: (h.ix + 0.5) * frameCellM, ly: (h.iy + 0.5) * frameCellM });
      }
    }
    // THE DEAD-END CRATES (DEAD_END_CRATE_TIER): seated like an end piece
    // (seat — a minor cell within END_SEAT_CELLS), after the waystones and
    // barricades have taken theirs; a Pilgrim's Way or barricade street's
    // ends are already dressed. Needs the index's vehicleLines: without them
    // (a hand-built index) no end can be told from a junction.
    if (idx.vehicleLines) {
      yield 'dead-end crates';
      const lines = idx.vehicleLines.map(L => {
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const p of L) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
        return { L, x0, y0, x1, y1 };
      });
      const pad = DEAD_END_JOIN_CELLS * CELL_M / gM;
      // Does any vehicle way other than the end's own last segment (p–q) come
      // within DEAD_END_JOIN_CELLS of the end p?
      const joined = (p, q) => {
        for (const { L, x0, y0, x1, y1 } of lines) {
          if (p.x < x0 - pad || p.x > x1 + pad || p.y < y0 - pad || p.y > y1 + pad) continue;
          for (let i = 1; i < L.length; i++) {
            const a = L[i - 1], b = L[i];
            if ((a.x === p.x && a.y === p.y && b.x === q.x && b.y === q.y)
              || (b.x === p.x && b.y === p.y && a.x === q.x && a.y === q.y)) continue;
            const dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy;
            const t = len2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0;
            if (Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t) * gM < DEAD_END_JOIN_CELLS * CELL_M) return true;
          }
        }
        return false;
      };
      const ends = [], seenEnds = new Set();
      for (const rec of idx.lines) {
        if (rec.size !== 'minor' || rec.variant === 'pilgrim' || rec.variant === 'barricade') continue;
        const L = rec.line;
        for (const [p, q] of [[L[0], L[1]], [L[L.length - 1], L[L.length - 2]]]) {
          if (!(p.x >= 0 && p.y >= 0 && p.x < ext && p.y < ext)) continue;
          const gk = `${tx * ext + p.x},${ty * ext + p.y}`;
          if (seenEnds.has(gk) || joined(p, q)) continue;
          seenEnds.add(gk);
          ends.push({ p, u: hash01('dead-end|' + gk) });
        }
      }
      ends.sort((a, b) => a.u - b.u);
      let crates = 0;
      for (const { p } of ends) {
        if (crates >= DEAD_END_CRATES_PER_TILE) break;
        const c = seat(p.x, p.y);
        if (!c) continue;
        claim(c.ix, c.iy); crates++;
        res.objects.push(WG.makeObject('chest', cx(c.ix), cy(c.iy),
          WG.cellId('crate_end', tx, ty, c.ix, c.iy), { crate: true, tierSeed: DEAD_END_CRATE_TIER }));
      }
    }
    // THE STRAY SNARES: per snare street, every cell whose centre lies on the
    // band or within its first verge cell is a candidate — a pure distance to
    // the street's pieces, so fragmenting or reversing the geometry keeps them.
    // Band cells pass the street-obstacle gate, verge cells the cluster's
    // fast-foe gate; then lowest cell hash first, spaced from the cluster.
    for (const [key, { recs, cluster }] of snareStreets) {
      activeVariant='snare';
      yield 'snare strays';
      const near = new Map();
      for (const rec of recs) {
        const L = rec.line.map(p => ({ x: p.x * gM, y: p.y * gM }));
        const reach = rec.halfW + CELL_M * 1.5;
        const xs = L.map(p => p.x), ys = L.map(p => p.y);
        const x0 = Math.max(0, cellOfM(Math.min(...xs) - reach)), x1 = Math.min(N - 1, cellOfM(Math.max(...xs) + reach));
        const y0 = Math.max(0, cellOfM(Math.min(...ys) - reach)), y1 = Math.min(N - 1, cellOfM(Math.max(...ys) + reach));
        for (let iy = y0; iy <= y1; iy++) for (let ix = x0; ix <= x1; ix++) {
          const px = (ix + 0.5) * CELL_M, py = (iy + 0.5) * CELL_M;
          let d = Infinity;
          for (let i = 1; i < L.length; i++) {
            const a = L[i - 1], b = L[i], dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy;
            const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / len2)) : 0;
            d = Math.min(d, Math.hypot(px - a.x - dx * t, py - a.y - dy * t));
          }
          if (d > reach) continue;
          const i = iy * N + ix, road = d <= rec.halfW;
          near.set(i, (near.get(i) || false) || road);
        }
      }
      const cands = [];
      for (const [i, road] of near) {
        const ix = i % N, iy = (i - ix) / N;
        // The shared hazard policy excludes Passing and Excluded cells.
        const ok = road
          ? spawnCell(grid, N, N, ix, iy, foeOpts, 'streetObstacle')
          : spawnCell(grid, N, N, ix, iy, foeOpts, 'hazard');
        if (ok) cands.push({ ix, iy, u: hash01(WG.cellId('snare_stray', tx, ty, ix, iy) + '|' + key) });
      }
      cands.sort((a, b) => a.u - b.u);
      const kept = cluster.slice();
      let strays = 0;
      for (const { ix, iy } of cands) {
        if (strays >= SNARE_STRAYS) break;
        if (kept.some(([kx, ky]) => Math.max(Math.abs(kx - ix), Math.abs(ky - iy)) < SNARE_STRAY_GAP_CELLS)) continue;
        claim(ix, iy); kept.push([ix, iy]); strays++;
        res.traps.push({ id: WG.cellId('trap_snare', tx, ty, ix, iy),
          x: cx(ix), y: cy(iy), _ix: ix, _iy: iy, _street: 'snare' });
      }
    }
    // ── HOUSE BARRELS: plain Small streets ──────────────────────────────────
    // Every house fronting an unthemed Small street (a line's plain parts —
    // lineParts, as the herbs below) stands 0..HOUSE_BARRELS_MAX loot
    // barrels on the verge before it, beside the street. A sample every cell
    // along the way casts a ray out from the band's edge on each side: the
    // first T.BUILDING cell within HOUSE_FRONT_REACH_CELLS names the house
    // (its connected footprint, houseOf), the cells the ray crossed are that
    // sample's frontage; a fort, a castle or another road in the way ends the
    // ray with no house. A house's rays on one side, in line order, are cut
    // into spans of HOUSE_FRONT_SPAN_CELLS (a terrace is a house per span).
    // The span's count is a hash of the tile and its first wall cell (the
    // same for every player; a house cut by a seam rolls once per side), its
    // seats a CLUSTER about the span's middle (two: adjacent samples), each
    // the first free verge cell out on its ray PAST THE KERB CELL — a cell
    // back from the street, not on its edge and not at the wall (owner, Oct
    // 2026: a barrel on the kerb reads as street furniture; these are loot).
    // The kerb cell is the last resort, for a frontage one cell deep or
    // with every deeper cell taken. All on the reward gate, so none stands
    // on a Major-and-Medium kerb.
    // HOUSE_CRATE_SHARE of the seats stand a tier-1 crate instead of a
    // barrel; the rest are WOODEN barrels (barrelStyle — the clay pot is
    // Pottery Road's). Before the herbs, which fill what is left.
    activeVariant='plain';
    const T = WG.T;
    const barrelOk = (ix, iy) => ix >= 0 && iy >= 0 && ix < N && iy < N
      && spawnCell(grid, N, N, ix, iy, spawnOpts, 'reward');
    const isBuildingCell = (t) => t === T.BUILDING || t === T.BUILDING_MED || t === T.BUILDING_LARGE;
    // A building cell's house: the lowest cell index of its 4-connected run
    // of T.BUILDING cells (a flood per house, memoised).
    const houseLabel = new Map();
    const houseOf = (i0) => {
      if (houseLabel.has(i0)) return houseLabel.get(i0);
      const run = [i0];
      houseLabel.set(i0, -1);
      let lo = i0;
      for (let q = 0; q < run.length; q++) {
        const i = run[q], ix = i % N, iy = (i - ix) / N;
        if (i < lo) lo = i;
        for (const j of [ix > 0 ? i - 1 : -1, ix + 1 < N ? i + 1 : -1, iy > 0 ? i - N : -1, iy + 1 < N ? i + N : -1]) {
          if (j < 0 || houseLabel.has(j) || grid[j] !== T.BUILDING) continue;
          houseLabel.set(j, -1); run.push(j);
        }
      }
      for (const i of run) houseLabel.set(i, lo);
      return lo;
    };
    for (const rec of idx.lines || []) {
      if (rec.size !== 'minor') continue;
      const spans = lineParts(rec, gM).filter(p => !p.variant).map(p => [p.a, p.b]);
      if (!spans.length) continue;
      yield 'house barrels';
      // `${side}|${house}` → that house's rays on that side, in line order.
      const fronts = new Map();
      yield* sampleLineSteps(rec.line, gM, CELL_M, CELL_M / 2, (s, x, y, nx, ny) => {
        if (!S.covers(spans, s)) return;
        for (const side of [1, -1]) {
          const ray = [];
          let wall = -1;
          for (let k = 1; k <= HOUSE_FRONT_REACH_CELLS; k++) {
            const c = vergeCell(rec, x, y, nx, ny, side, k);
            if (c.ix < 0 || c.iy < 0 || c.ix >= N || c.iy >= N) break;
            const i = c.iy * N + c.ix, t = grid[i];
            if (t === T.BUILDING) { wall = i; break; }
            if (isBuildingCell(t)) break;
            // This street's own band may raster a cell past halfW (a
            // diagonal); another road past the verge ends the ray.
            if (WG.isRoadTerrain(t) && !lightlyPaintedVerge(c)) { if (ray.length) break; continue; }
            ray.push(c);
          }
          if (wall < 0 || !ray.length) continue;
          const key = `${side}|${houseOf(wall)}`;
          if (!fronts.has(key)) fronts.set(key, []);
          fronts.get(key).push({ wall, ray });
        }
      });
      for (const rays of fronts.values()) {
        for (let at = 0; at < rays.length; at += HOUSE_FRONT_SPAN_CELLS) {
          const span = rays.slice(at, at + HOUSE_FRONT_SPAN_CELLS);
          const wx = span[0].wall % N, wy = (span[0].wall - wx) / N;
          const roll = hash01(`house-barrels|${WG.cellId('h', tx, ty, wx, wy)}`);
          let n = 0, acc = 0;
          while (n < HOUSE_BARRELS_MAX && roll >= (acc += HOUSE_BARREL_ODDS[n])) n++;
          // The cluster: n adjacent samples centred on the span's middle.
          const first = Math.floor((span.length - n) / 2);
          for (let b = 0; b < n; b++) {
            const want = Math.min(span.length - 1, Math.max(0, first + b));
            let seated = false;
            for (let d = 0; d < span.length && !seated; d++) {
              for (const r of d ? [want + d, want - d] : [want]) {
                if (r < 0 || r >= span.length) continue;
                // Past the kerb cell first; the kerb cell is the last resort.
                const ray = span[r].ray;
                const c = [...ray.slice(1), ray[0]].find(c => barrelOk(c.ix, c.iy));
                if (!c) continue;
                claim(c.ix, c.iy);
                const crate = hash01(WG.cellId('hcrate', tx, ty, c.ix, c.iy)) < HOUSE_CRATE_SHARE;
                res.objects.push(crate
                  ? WG.makeObject('chest', cx(c.ix), cy(c.iy), WG.cellId('hcrate', tx, ty, c.ix, c.iy),
                    { crate: true, tierSeed: DEAD_END_CRATE_TIER, _houseFront: true })
                  : WG.makeObject('chest', cx(c.ix), cy(c.iy), WG.cellId('hbarrel', tx, ty, c.ix, c.iy),
                    // Always the wooden barrel (owner, Oct 2026): clay pots
                    // belong to Pottery Road, not to a plain street.
                    { barrel: true, barrelStyle: 'barrel', _houseFront: true }));
                seated = true; break;
              }
            }
          }
        }
      }
    }
    // Plain Small-road verges share the normal safe spawn/occupancy lane.
    // Run last so herbs fill gaps without taking a themed encounter's seat.
    // One roll per verge cell: below PLAIN_HERB_P a herb (the rarer nettle
    // under PLAIN_NETTLE_P), then a sparse bush up to PLAIN_BUSH_P (owner,
    // Oct 2026): mostly the yard's shrub (chopped for wood, maybe a nest),
    // with berry and poisonberry bushes mixed in (PLAIN_BUSHES).
    for (const rec of idx.lines || []) {
      if (rec.size !== 'minor') continue;
      const spans = lineParts(rec, gM).filter(p => !p.variant).map(p => [p.a, p.b]);
      if (!spans.length) continue;
      yield 'plain road herbs';
      yield* sampleLineSteps(rec.line, gM, 21, 10.5, (s, x, y, nx, ny) => {
        if (!S.covers(spans, s)) return;
        for (const side of [1, -1]) {
          const c = verge(rec, x, y, nx, ny, side);
          if (!c) continue;
          const i = c.iy * N + c.ix;
          if (idx.nexusCoverage?.[i] || marks[i]) continue;
          const id = WG.cellId('wp_herb', tx, ty, c.ix, c.iy);
          const roll = hash01(id);
          if (roll >= PLAIN_BUSH_P) continue;
          let crop = roll < PLAIN_NETTLE_P ? 'nettle' : roll < PLAIN_HERB_P ? 'petnip'
            : PLAIN_BUSHES.find(b => roll < b.below).crop;
          const residential = grid[i] === T.RESIDENTIAL;
          if (residential && crop === 'petnip' && roll >= PLAIN_NETTLE_P + RESIDENTIAL_PETNIP_P) crop = 'shrub';
          // A verge bush is an ambient bush placement: the wild golden roll.
          if (typeof goldenBushCrop === 'function') crop = goldenBushCrop(crop, id);
          claim(c.ix, c.iy);
          res.wildplants.push(WG.makeWildplant(crop, cx(c.ix), cy(c.iy), id,
            { _street: 'plain', ...(residential && crop === 'shrub' ? { _streetArt: 'clipped' } : {}) }));
        }
      });
    }
    res.creatureRequests.push(...gangRequests);
    if (marked) res.marks = marks;
    return res;
  }

  // Scenic paths show their distance-credit bonus through lantern density.
  // Resolve the owning table at call time: Scenic loads after this module.
  // Non-scenic street themes keep their authored density (e.g. Lantern Row).
  function lampSpacingFor(variant, baseSpacingM) {
    const S = root.Streets, scenic = root.Scenic;
    const base = baseSpacingM || (S ? S.lampSpacingM() : 100);
    const kind = Object.keys(scenic?.KIND_ROW || {}).find(k => scenic.KIND_ROW[k] === variant);
    const density = kind ? scenic.SCENIC_MUL[kind] : VARIANT_BY_ID[variant]?.lampDensity;
    return base / (density || 1);
  }

  function stoneColorFor(variant, restored = true) {
    return pavementFor(variant)?.[restored ? 'restored' : 'weathered'] || null;
  }

  // Use the same source intervals and round-ended band as the paving, not
  // dressing marks (which include the safe verge) or the coarser road mask.
  function hotRoadAt(entry, cx, cy) {
    const N = entry?.cellsPerEdge, index = indexFor(entry);
    if (!index || !(N > 0) || !(entry.tileEdgeM > 0)
        || cx < 0 || cy < 0 || cx >= N || cy >= N) return false;
    if (index.homeCoverage?.[Math.floor(cy) * N + Math.floor(cx)]) return false;
    const t = entry.grid?.[Math.floor(cy) * N + Math.floor(cx)];
    if (t == null || t === root.WorldGen.T.WATER || root.WorldGen.isBuildingTerrain(t)) return false;
    const cellM = entry.tileEdgeM / N, scale = entry.tileEdgeM / (index.extent || 4096);
    const x = cx * cellM, y = cy * cellM;
    for (const rec of index.lines || []) {
      if (rec.size === 'minor' && index.nexusCoverage?.[Math.floor(cy) * N + Math.floor(cx)]) continue;
      if (!VARIANT_BY_ID[rec.variant]?.hotRoad) continue;
      for (const part of lineParts(rec, scale)) {
        if (!VARIANT_BY_ID[part.variant]?.hotRoad) continue;
        const line = root.Streets.subLineM(rec.line, scale, part.a, part.b);
        for (let i = 1; i < line.length; i++) {
          const a = line[i - 1], b = line[i], dx = b.x - a.x, dy = b.y - a.y;
          const len2 = dx * dx + dy * dy;
          const u = len2 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / len2)) : 0;
          if (Math.hypot(x - a.x - u * dx, y - a.y - u * dy) <= rec.halfW) return true;
        }
      }
    }
    return false;
  }

  // One line's themed metre intervals, shared by paving, lamps and previews.
  // Scenic classifications can change partway along a path; never let one
  // scenic stretch repaint or change the lamp spacing on its plain remainder.
  function lineStyles(entry, feature, fi, li, mvtToM) {
    const S = root.Streets, line = feature.geom[li];
    const length = S.lineLengthM(line, mvtToM);
    // Medium/Large roads have fixed restoration surfaces, never variants.
    if (sizeOfTags(feature.tags) === 'major') return [{ a: 0, b: length, variant: null, size: 'major' }];
    const rec = indexFor(entry)?.lines?.find((r) => r.fi === fi && r.li === li);
    if (rec) return lineParts(rec, mvtToM).map(part => ({ ...part, size: rec.size }));
    const ivs = entry.scenic?.lines?.get(S.lineKey(feature, li));
    const cuts = [0, length];
    for (const iv of ivs || []) for (const u of [iv[0], iv[1]]) {
      const m = Math.max(0, Math.min(length, u * mvtToM));
      cuts.push(m);
    }
    cuts.sort((a, b) => a - b);
    const out = [];
    for (let i = 1; i < cuts.length; i++) {
      const a = cuts[i - 1], b = cuts[i];
      if (b - a < 1e-6) continue;
      const kind = ivs && root.Scenic?.kindAt(ivs, (a + b) / 2, mvtToM);
      out.push({ a, b, variant: rec?.variant || (kind && root.Scenic.KIND_ROW[kind]) || null, size: rec?.size });
    }
    return out;
  }

  // Art and lighting share the street/nexus glow. Suppressed MD/LG roads
  // retain the rift palette, even if an old record carries a variant.
  function lampGlowFor(rec) {
    if (!rec) return null;
    if (rec.size === 'major' || (rec.tags && sizeOfTags(rec.tags) === 'major')) return SUPPRESSED_STYLE.lampGlow;
    const row = rec.variant ? VARIANT_BY_ID[rec.variant] : null;
    if (row && row.lampGlow) return row.lampGlow;
    return null;
  }

  // Whether street `key` (variant `v`) gets its shrine: STREET_SHRINE_CHANCE,
  // or the kind's own `streetChance` (the Golden Road's shrine is always there —
  // the road's coins are its).
  function streetShrineChosen(key, v) {
    if (!root.Shrines) return false;
    const row = root.Shrines.SHRINE_KINDS[root.Shrines.kindForStreet(v)];
    return hash01('shrine|' + key) < (row?.streetChance ?? root.Shrines.STREET_SHRINE_CHANCE);
  }

  function isSlowKind(kind) { return SLOW_KINDS.has(kind); }

  root.StreetVariants = {
    CREATURE_REQUEST_RULES, STREET_GANGS, streetGangRule, STREET_HORDES, STREET_HORDE_SHARE, streetHordeRule, gangVisible, creatureRequestMembers, APPROVED_DECORATIONS, approvedDecorationRows, VERGE_ROAD_OVERLAP_MAX, vergeCellAt, TOADSTOOL_COVER_MAX, SNARE_STRAYS, SNARE_STRAY_GAP_CELLS, BARRICADE_STRAY_MAX,
    SUPPRESSED_STYLE, pavementFor, pavementVariantFor, VERGE_ROWS, PARISH_TILES, NAME_NUDGE, NUDGED_SHARE_MAX, ROCK_STREET_SHARE, MINOR_VARIANT_SHARE, PLAIN_HERB_P, PLAIN_BUSH_P, PLAIN_BUSHES, VERGE_MAX_CELLS,
    BANDIT_STRETCH_UNITS, BANDIT_STRETCH_SHARE, BANDIT_STAMP_OUT_CELLS,
    stretchOf, isBanditStretch, stampBanditStretchesSteps,
    BUS_STOP_MAJOR_CELLS, WAGON_STOP_SHARE, isWagonStop, END_SEAT_CELLS,
    FOE_SEAT_BACK_CELLS, HOARD_POI_CLASSES, HOARD_POI_FALLBACK, HOARDS_PER_TILE, HOARD_SEAT_CELLS,
    hoardPick, hoardPoisOf, crossesMajorBand, nearestSeat, variantOwner, placementOwner,
    BERRY_LANE_BUSHES, BERRY_LANE_THORN_MAX, BERRY_LANE_GAP, BERRY_RUNT_STEP_M, BERRY_RUNT_CHANCE, BERRY_VARIANTS, POTTERY_GAP, POTTERY_BACK_GAP, TRADE_BARREL_GAP, TRADE_GRUNT_STEP_M, TRADE_GRUNT_CHANCE, HOUSE_BARREL_ODDS,
    HEDGE_GATE_EVERY_CELLS, HOUSE_BARRELS_MAX, HOUSE_FRONT_REACH_CELLS, HOUSE_FRONT_SPAN_CELLS, HOUSE_CRATE_SHARE, TERRAIN_VERGE_CELLS, ORCHARD_STEP_M,
    ORCHARD_MAX, TOADSTOOL_STEP_M, TOADSTOOL_MAX, MAX_VARIANT_LENGTH_M, MIN_VARIANT_LENGTH_M, LONG_ROAD_M, LONG_ROAD_SECTION_SHARE, LONG_PATCH_UNITS, sectionLimits, VARIANT_PATCH_UNITS, GOLDEN_STEP_M, BARRICADE_STEP_M, BARRICADE_MAX, BARRICADE_VERGE_MAX_CELLS, BURNED_STEP_M, BURNED_MAX, BURNED_TORCH_STEP_M, BURNED_GUARD_STEP_M, LANTERN_SPACING_DIV, HEDGE_LAMP_DENSITY, SLOW_KINDS,
    THORNY_SHRINE_RADIUS_CELLS, THORNY_VERGE_MAX_CELLS, THORNY_CLUSTER_DENSITY, THORNY_SCATTER_CELLS, THORNY_SCATTER_DENSITY, SNARE_CHEST_TIER, DEAD_END_CRATE_TIER, DEAD_END_CRATES_PER_TILE, SNARE_TRAP_RADIUS_CELLS, SNARE_MIN_TRAPS, STREET_VARIANTS, VARIANT_BY_ID, EXTRA_ENCOUNTER_TIERS, BANDIT_STORY, HIGHWAY_STORY, roadStoryFor, roadStoryAt, streetStoryAt, streetNameAt, roadAtPoint, TAP_MIN_HALF_M, variantByCode, labelName,
    normName, streetKey, anonKey, parishOf, sizeOfTags, isVehicleTags, variantFor, rocksFor,
    boundSectionsSteps, PATH_SECTION_MIN_M, PATH_SECTION_TARGET_M, PATH_SECTION_MAX_M, PATH_FRAGMENT_MIN_M, buildPathSectionsSteps, applyPathScenicSteps, syncPathVariants, selectionWeights, applyAffinitiesSteps, nexusExitAffinitySteps, NEXUS_EXIT_AFFINITY_M, AFFINITY_SAMPLE_M, terrainFor, paintTerrainSteps,
    homeIndexSteps, indexFor, nameVote, lineName, sampleLine, sampleLineSteps, canonicalPaths, variantAt, lineParts, displayLines, buildIndexSteps, buildIndex, areaSteps, area, suppressNexusRoadThemesSteps,
    markBanditStops, streetShrineChosen, dress, dressSteps, dressHives, lampSpacingFor, lampGlowFor, stoneColorFor, lineStyles, hotRoadAt, isSlowKind,
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
