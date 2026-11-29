// PARK CHARACTERS, THE PARK FRINGE and THE ZONE GROUND (Sep 2026).
//
// What is pinned:
//   · PARK CHARACTERS (BiomeProfiles.PARK_CHARACTERS): one table, a pure hash
//     of a GLOBAL point picks the row at its share; a park polygon holding a
//     named-park POI wears THAT POI's character, and so does the grove the POI
//     anchors (src/zones.js); park density on the Kelowna fixtures is ~40%
//     under the old single PARK row.
//   · THE PARK FRINGE (Zones.fringeSteps): a ragged ≤ 20 m band of GROVE
//     (CHURCHYARD round a cemetery) over lot / commercial ground only, the
//     land recorded in `under`; the same band from either side of a seam; a
//     light smattering of the character's filler out to FRINGE_FILL_M.
//   · THE GRAVES: a ghost anchor's headstones are a per-cell rule over its
//     walkable CHURCHYARD cells on the grave-row lattice — they wrap the
//     church building (Kelowna Gospel Fellowship, whose POI sits inside its
//     footprint, kept 2 of a fixed pattern's 8 pieces); every churchyard rock
//     wears the one look.
//   · RESCUE: a blocked pattern piece walks outward along its ray.
//   · SYMMETRIC FIGURES: laid whole about the POI cell, shifted outward
//     together when blocked, or dropped — never lopsided, never by a
//     neighbour tile.
(function () {
const Z = Zones;
const BP = BiomeProfiles;
const T = WorldGen.T;
const EXT = 4096;
function near(a, b, eps, m) { assert.truthy(Math.abs(a - b) <= eps, `${m}: ${a} vs ${b}`); }

test('zone paint: registered tiers own access while road bands keep their paving', () => {
  const N=3, grid=new Uint8Array(N*N).fill(T.GRASS);
  const spawnWhy=new Uint32Array(N*N).fill(WorldGen.SPAWN_WHY.SENSITIVE);
  const tiers=new Uint8Array(N*N).fill(1), roadMask=new Uint8Array(N*N);
  tiers[1]=4; roadMask[2]=1;
  const field={anchors:[{kind:'grove',variant:'meadow'}],coverage:new Uint16Array(N*N).fill(1)};
  WorldGen.registerGameplayTiers(grid,spawnWhy,tiers);
  WorldGen.runSteps(ZoneCoverage.paintSteps(field,grid,N,{},roadMask,spawnWhy));
  const ground=T[ZoneVariants.byId('meadow').ground] ?? Z.terrainOf('grove');
  assert.eq(grid[0],ground,'eligible tier wins over old typed evidence');
  assert.eq(grid[1],T.GRASS,'Excluded remains outside nexus paint');
  assert.eq(grid[2],T.GRASS,'road-band appearance remains geometry-owned');
  assert.eq(spawnWhy[0],WorldGen.SPAWN_WHY.SENSITIVE,'paint leaves evidence untouched');
});

// ── Park characters ─────────────────────────────────────────────────────────
test('park characters: one table, picked off a global point at its shares', () => {
  const ids = BP.PARK_CHARACTER_IDS;
  assert.eq(ids.join(), 'meadow,wooded,formal,common');
  near(ids.reduce((t, id) => t + BP.PARK_CHARACTERS[id].share, 0), 1, 1e-9, 'the shares sum to one');
  for (const id of ids) {
    const row = BP.PARK_CHARACTERS[id];
    assert.truthy(row.patch === BP.FLORA_PATCH, `${id} keeps the clumps`);
    assert.includes(['longgrass', 'shrub'], row.filler, `${id}: a filler for its fringe`);
    assert.truthy(row.pad && row.pad.shrub >= 0 && row.pad.longgrass >= 0, `${id}: a POI pad row`);
    assert.eq(BP.flora(T.PARK, id), row.flora, `${id}: flora(T.PARK, id) reads the row`);
  }
  assert.truthy(BP.PARK_CHARACTERS.wooded.trees, 'a wooded park grows trees');
  assert.truthy(BP.PARK_CHARACTERS.formal.hedgeRows, 'a formal park is clipped into hedge rows');
  assert.eq(BP.flora(T.PARK), BP.PARK_CHARACTERS.common.flora, 'no character: the plain lawn');
  const got = {};
  const M = 20000;
  for (let i = 0; i < M; i++) {
    const c = BP.parkCharacterAt(2754 * EXT + (i % 200) * 37, 5566 * EXT + Math.floor(i / 200) * 41);
    got[c] = (got[c] || 0) + 1;
  }
  for (const id of ids) near(got[id] / M, BP.PARK_CHARACTERS[id].share, 0.02, `${id} at its share`);
  assert.eq(BP.parkCharacterAt(100.2, 200.4), BP.parkCharacterAt(100, 200), 'integer MVT points');
  // Basic parks have no mushrooms, including forest/residential overlap.
  // Authored nexus fungi use their separate declarative material lane.
  assert.falsy(BP.allows('mushroom', T.PARK));
  assert.falsy(BP.allows('mushroom', T.GROVE));
  assert.truthy(BP.allows('mushroom', T.RESIDENTIAL), 'residential mushrooms remain');
  assert.falsy(BP.allows('mushroom', T.GRASS), 'a plain lawn keeps its old verdict');
});

// A whole-tile synthetic park polygon + optional POIs, on tile (TX, TY).
const TX = 2754, TY = 5566;
const N0 = WorldGen.cellsPerEdgeForTile(TY), EDGE0 = WorldGen.tileEdgeMeters(WorldGen.latOfRowCentre(TY));
const rect = (x0, y0, x1, y1) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }, { x: x0, y: y0 }];

test('park characters: a named park keeps its character while declarative coverage replaces its old hedge rows', () => {
  // Find a compact rectangle whose centroid is not formal, then place a
  // formal park POI inside it. The baseline proves the POI changes the park.
  const HALF = 600;
  let scenario = null;
  for (let cy = HALF; cy <= EXT - HALF && !scenario; cy += 73) {
    for (let cx = HALF; cx <= EXT - HALF && !scenario; cx += 71) {
      if (BP.parkCharacterAt(TX * EXT + cx, TY * EXT + cy) === 'formal') continue;
      for (let y = cy - HALF + 40; y < cy + HALF - 40 && !scenario; y += 29) {
        for (let x = cx - HALF + 40; x < cx + HALF - 40; x += 37) {
          if (BP.parkCharacterAt(TX * EXT + x, TY * EXT + y) !== 'formal') continue;
          scenario = { cx, cy, poi: { x, y } };
          break;
        }
      }
    }
  }
  assert.truthy(scenario, 'the fixture contains a non-formal park with a formal POI cell');
  const { cx, cy, poi } = scenario;
  const ring = rect(cx - HALF, cy - HALF, cx + HALF, cy + HALF);
  assert.falsy(BP.parkCharacterAt(TX * EXT + cx, TY * EXT + cy) === 'formal',
    'the no-POI park keeps its non-formal centroid character');
  const build = (withPoi) => WorldGen.rasterizeTile([
    { name: 'landcover', features: [{ type: 3, tags: { class: 'grass', subclass: 'park' }, geom: [ring] }] },
    { name: 'poi', features: withPoi ? [{ type: 1, tags: { class: 'park', subclass: 'park', name: 'Test Park' }, geom: [[poi]] }] : [] },
  ], N0, TX, TY, EDGE0);
  const hedges = (r) => r.wildplants.filter((w) => /^hr_/.test(w.id)).length;
  let legacy;
  const coverage = globalThis.ZoneCoverage;
  try {
    globalThis.ZoneCoverage = undefined;
    legacy = build(true);
  } finally { globalThis.ZoneCoverage = coverage; }
  const on = build(true);
  assert.gt(hedges(legacy), 20, 'the legacy formal character generated hedge rows');
  assert.eq(hedges(on), 0, 'the declared variant replaces those rows throughout its park');
  assert.gt(on.zoneDress.wildplants.length + on.zoneDress.objects.length, 0, 'the replacement has interactables');
  assert.eq(hedges(build(false)), 0, 'without it the park keeps its own character');
  // Every hedge on the row lattice.
  for (const w of legacy.wildplants.filter((x) => /^hr_/.test(x.id))) {
    const iy = +w.id.split('_')[4];
    assert.eq((TY * N0 + iy) % BP.PARK_CHARACTERS.formal.hedgeRows.period, 0, `${w.id} on a hedge row`);
  }
  const a = on.zone.anchors.find((x) => x.kind === 'grove');
  assert.truthy(a, 'the grove');
  assert.eq(a.character, 'formal', 'the grove reads the same character');
});

test('park density: covered parks replace ambience and unrelated park ground keeps it', () => {
  // MEASURED before the characters (rasterize + zone dressing, the nine
  // Kelowna fixtures): 1797 of 10277 park cells held something — 0.1749.
  const BEFORE = 0.1749;
  let park = 0, held = 0, outsideHeld = 0;
  for (const key of Object.keys(FIXTURE_TILES).sort()) {
    const [tx, ty] = key.split('_').map(Number);
    const N = WorldGen.cellsPerEdgeForTile(ty), edge = WorldGen.tileEdgeMeters(WorldGen.latOfRowCentre(ty));
    const r = WorldGen.rasterizeTile(MVT.decodeTile(FIXTURE_TILES[key]), N, tx, ty, edge);
    const occ = new Set();
    const zd = r.zoneDress || { objects: [], wildplants: [] };
    for (const o of [...r.objects, ...r.wildplants]) {
      occ.add(Math.floor((o.y - ty * edge) / (edge / N)) * N + Math.floor((o.x - tx * edge) / (edge / N)));
    }
    for (let i = 0; i < N * N; i++) if ((r.zone?.under?.[i] || r.grid[i]) === T.PARK) {
      park++;
      if (occ.has(i)) { held++; if (!r.zone?.coverage?.[i]) outsideHeld++; }
    }
    for (const o of [...r.objects, ...r.wildplants].filter(o => /^(wp|hr|ptree)_/.test(o.id))) {
      const i = Math.floor((o.y - ty * edge) / (edge / N)) * N + Math.floor((o.x - tx * edge) / (edge / N));
      assert.falsy(r.zone?.coverage?.[i], `${o.id}: no old ambience under a declared pattern`);
    }
  }
  assert.gt(park, 5000, 'the fixtures have parks');
  const now = held / park;
  assert.lte(now, BEFORE * 0.62, `park occupancy ${now.toFixed(4)} vs ${BEFORE} before`);
  assert.gt(outsideHeld, 0, 'uncovered parks retain their ambient decoration');
});

// ── The park fringe ─────────────────────────────────────────────────────────
// A residential tile with one park rectangle (cells ~[PX0, PX1)), no roads.
function fringeTile(tx, ty, parkRing, cls) {
  const N = WorldGen.cellsPerEdgeForTile(ty), edge = WorldGen.tileEdgeMeters(WorldGen.latOfRowCentre(ty));
  const tags = cls === 'cemetery' ? { class: 'cemetery' } : { class: 'grass', subclass: 'park' };
  const layers = [
    { name: 'landcover', features: parkRing ? [{ type: 3, tags, geom: [parkRing] }] : [] },
    { name: 'landuse', features: [{ type: 3, tags: { class: 'residential' }, geom: [rect(-64, -64, 4160, 4160)] }] },
  ];
  if (cls === 'cemetery') {
    layers[0].features = [];
    layers.push({ name: 'park', features: [] });
    layers[1].features.push({ type: 3, tags, geom: [parkRing] });
  }
  return { r: WorldGen.rasterizeTile(layers, N, tx, ty, edge), N, edge };
}
// Exact generation metres from cell (ix, iy)'s centre to an MVT rectangle.
function distToRect(N, ix, iy, x0, y0, x1, y1) {
  const u = EXT / N, gM = N * WorldGen.CELL_M / EXT;
  const cx = (ix + 0.5) * u, cy = (iy + 0.5) * u;
  const dx = Math.max(x0 - cx, 0, cx - x1), dy = Math.max(y0 - cy, 0, cy - y1);
  return Math.hypot(dx, dy) * gM;
}

test('park fringe: the Nexus owns source park ground and its placement fringe, retaining underlay', () => {
  const [x0, y0, x1, y1] = [1500, 1500, 2500, 2300];
  const { r, N } = fringeTile(TX, TY, rect(x0, y0, x1, y1), 'park');
  const baseline = fringeTile(TX, TY, null, 'park').r.variantBaseGrid;
  const roundTemples = new Set(r.objects.filter(o => o.kind === 'temple' && o.round).map(o => o.id));
  let outside = 0, inside = 0;
  for (let iy = 0; iy < N; iy++) for (let ix = 0; ix < N; ix++) {
    const i = iy * N + ix, slot = r.zone.coverage[i];
    const d = distToRect(N, ix, iy, x0, y0, x1, y1);
    if (!slot) {
      assert.eq(r.variantBaseGrid[i], T.RESIDENTIAL, 'outside union keeps its mapped residential substrate');
      if (r.grid[i] === T.EXCLUSION_ROCK) {
        assert.truthy(r.spawnWhy[i] & (WorldGen.SPAWN_WHY.PRIVATE | WorldGen.SPAWN_WHY.BEHIND_HOUSE),
          'bedrock belongs to an already excluded private lot');
        assert.falsy(WorldGen.isWalkable(r.grid[i]), 'bedrock is physically blocked');
      } else assert.eq(r.grid[i], T.RESIDENTIAL, 'public lot stays residential');
      continue;
    }
    // The grove's own round temple (it has no building to claim) stands on its ring.
    if (roundTemples.has(r.ownerKeys[r.owners[i]])) continue;
    const a = r.zone.anchors[slot - 1];
    assert.eq(a.kind, 'grove'); assert.truthy(a.polygonAnchor);
    assert.eq(r.grid[i], T[ZoneVariants.pick(a).ground] ?? Z.terrainOf(a.kind), 'Nexus variant owns visible ground');
    assert.lte(d, Z.FRINGE_FILL_M + WorldGen.CELL_M, 'coverage stays within its placement fringe');
    // The source park polygon supplies coverage even where this fixture's
    // later residential layer wins the terrain. Preserve that original land,
    // measured independently without the park/Nexus source polygon.
    assert.eq(Z.landAt(r.grid, r.zone.under, i), baseline[i], 'Nexus underlay retains the actual source terrain');
    if (d > WorldGen.CELL_M) outside++;
    else if (d === 0) inside++;
  }
  assert.gt(outside, 40, 'Nexus coverage extends beyond the park');
  assert.gt(inside, 40, 'entire source park is covered');
  // Real cemetery access stays Excluded, including its former churchyard fringe.
  const c = fringeTile(TX, TY, rect(x0, y0, x1, y1), 'cemetery');
  assert.gt(c.r.grid.filter(t => t === T.CHURCHYARD).length, 40, 'Excluded cemetery retains its churchyard surface');
  assert.gt(c.r.gameplayTiers.filter(t => t === GameplayTiers.EXCLUDED).length, 40, 'cemetery remains excluded');
  for (let i=0;i<c.r.grid.length;i++) if (c.r.quietMask[i])
    assert.eq(c.r.grid[i], c.r.variantBaseGrid[i], 'cemetery keeps its original ground');
  assert.falsy(c.r.zone?.anchors.some(a => a.polygonAnchor), 'cemetery mints no park Nexus');
});

test('park fringe: the Nexus pattern replaces legacy filler throughout its coverage', () => {
  const { r, N, edge } = fringeTile(TX, TY, rect(1200, 1200, 2800, 2800), 'park');
  const all = [...r.zoneDress.objects, ...r.zoneDress.wildplants];
  assert.gt(all.filter(o => o.zoneLayer === 'background').length, 3, 'the declared pattern dresses the park');
  for (const o of all) {
    const ix = Math.floor((o.x - TX * edge) / (edge / N)), iy = Math.floor((o.y - TY * edge) / (edge / N));
    const a = r.zone.anchors[r.zone.coverage[iy * N + ix] - 1];
    assert.truthy(a, `${o.id}: Nexus owns its seat`);
    assert.eq(o.zoneVariant, a.variant, `${o.id}: its owning pattern`);
    assert.falsy(o.fringe, 'legacy ambient fringe filler yields to Nexus');
    assert.truthy(WorldGen.isSpawnCell(r.grid, N, N, ix, iy,
      { roadMask: r.roadMask, spawnWhy: r.spawnWhy }, o.kind === 'grove_shrine' ? 'attractor' : 'minor'));
  }
});

test('park fringe: the same band from either side of a seam (the park in the neighbour\'s buffer)', () => {
  // A park in tile TX whose east edge stops 5 units short of the seam; tile
  // TX+1 sees it in its landcover buffer, clipped at −64.
  const east = TX + 1;
  const clipped = fringeTile(east, TY, rect(-64, 1500, -5, 2600), 'park');
  const whole = fringeTile(east, TY, rect(-2400, 1500, -5, 2600), 'park');
  const N = clipped.N;
  let painted = 0;
  for (let i = 0; i < N * N; i++) {
    assert.eq(clipped.r.grid[i], whole.r.grid[i], `cell ${i % N},${(i / N) | 0}: the clip changes nothing`);
    if (clipped.r.grid[i] === T.GROVE) painted++;
  }
  assert.gt(painted, 10, `the neighbour paints its side of the band (${painted})`);
  // …and the ragged edge is one plane: no step at the seam.
  const gx = east * EXT, gy = TY * EXT + 2000;
  near(Z.fringeReach(gx - 0.01, gy), Z.fringeReach(gx + 0.01, gy), 1e-3, 'continuous across the seam');
});

// ── The graves and the churchyard rocks ─────────────────────────────────────
test('churchyards: the selected variant dresses the Gospel Fellowship coverage beyond its POI', () => {
  const tx = 2754, ty = 5567;
  const N = WorldGen.cellsPerEdgeForTile(ty), edge = WorldGen.tileEdgeMeters(WorldGen.latOfRowCentre(ty));
  const build = () => WorldGen.rasterizeTile(MVT.decodeTile(FIXTURE_TILES[`${tx}_${ty}`]), N, tx, ty, edge);
  const r = build(), f = r.zone, d = r.zoneDress;
  const cellOf = o => Math.floor((o.y - ty * edge) / (edge / N)) * N + Math.floor((o.x - tx * edge) / (edge / N));
  const gospel = f.anchors.findIndex(a => a.lx === 1747 && a.ly === 655);
  assert.gte(gospel, 0);
  assert.truthy(ZoneVariants.byId(f.anchors[gospel].variant));
  const mine = [...d.objects, ...d.wildplants].filter(o => f.coverage[cellOf(o)] === gospel + 1);
  assert.gt(mine.filter(o => o.zoneLayer === 'background').length, 6, 'recognizable background beyond the old six POI pieces');
  const pois = f.caveSource.objects.filter(o => o.kind === 'chest').map(o => {
    const i = cellOf(o); return { ix: i % N, iy: Math.floor(i / N) };
  });
  for (const o of mine) {
    const i = cellOf(o), cls = o.kind === 'headstone' ? 'headstone' : 'minor';
    assert.truthy(WorldGen.isSpawnCell(r.grid, N, N, i % N, Math.floor(i / N), { roadMask: r.roadMask, spawnWhy: r.spawnWhy, pois }, cls));
    assert.eq(o.zoneVariant, f.anchors[gospel].variant);
    if (o.kind === 'mineralrock' && (o.yieldTier || 1) === 1) {
      assert.eq(o.rockVariant, SpriteLayout.CHURCHYARD_ROCK_VARIANT);
      assert.eq(SpriteLayout.plainRockStones(o), 1);
    }
  }
  assert.eq(JSON.stringify(build().zoneDress.objects), JSON.stringify(d.objects), 'rebuild keeps geometry and identities');
});
})();
