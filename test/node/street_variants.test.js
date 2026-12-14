// Street variants (src/street_variants.js) and the old trade roads.
//
// What this file holds still:
//   · THE KEY: a street is a name inside a parish — the same on both sides of
//     a tile seam (its lineKeys differ), different across a parish line, and
//     an unnamed way keys off its own geometry.
//   · THE ROLL: minor streets retain their rarity; paths have a separate light theme pool.
//   · ROCKS line only the chosen minor streets, never a hedgerow.
//   · DRESSING sits off the band and off anything already there, from
//     position-derived ids, the same set every time.
//   · THE OLD TRADE ROAD (internally "bandit"): a LOOK only since the Sep 2026
//     safety pass — a bus stop by a medium band wears the wagon with its id
//     unchanged and holds NO guard, no dog is pulled onto a major verge, no
//     trap sits in the kerb buffer, and no copy says "bandit".
//   · THE KERB BUFFER: a barricade's goblin and a burned row's fire slime are
//     seated back beyond WorldGen.ROAD_CLASS_MAJOR_BUFFER, same side.
//   · CAFÉ HOARDS: beside a café (commercial fallback), on its side of any
//     major band, guarded only outside the buffer, HOARDS_PER_TILE a tile.
//   · SLOW: tar / stakes cap the body's pace, and the cap lets go.
(function () {
const SV = StreetVariants;
const T = WorldGen.T;
const CPE = 64;
const TILE_EDGE_M = CPE * 7;
const EXTENT = 4096;
const CELL_MVT = EXTENT / CPE;
const cellToMvt = (c) => c * CELL_MVT + CELL_MVT / 2;
const pts = (cells) => cells.map(([cx, cy]) => ({ x: cellToMvt(cx), y: cellToMvt(cy) }));
const wholeTile = () => pts([[0, 0], [CPE - 1, 0], [CPE - 1, CPE - 1], [0, CPE - 1]]);
const TX = 5, TY = 7;

// Run finite street requests through the main population, with ambient
// probability disabled to isolate the feature's unchanged count contract.
function streetResidents(entry, requests, caughtSet = new Set(), tx = 0, ty = 0) {
  const N = entry.cellsPerEdge, edge = entry.tileEdgeM || N * 7;
  const variantOf = r => r._street || ({street_wild_boar:'overgrown',street_forest_bear:'overgrown',
    burned:'burned',barricade:'barricade'}[r.rule || r.tier]) || (r.rule || r.tier).replace(/^street_/, '');
  const normalized = requests.map(r => ({...r, rule:r.rule || r.tier, _street:variantOf(r)}));
  const copy = {...entry, tileEdgeM:edge, streetCreatureRequests:normalized,
    streetArea:entry.streetArea || new Uint8Array(N*N).fill(1),
    streetAreaVariants:entry.streetAreaVariants || new Uint8Array(N*N).fill(SV.VARIANT_BY_ID[variantOf(requests[0])].code)};
  const oldRoll=SpawnPipeline.roll;SpawnPipeline.roll=()=>false;
  try { return WorldGen.runSteps(HabitatSpawns.populationSteps({tileEdgeM:edge,save:{}},copy,tx,ty,
    {category:'enemy',skipLegacy:true,spawnOpts:entry._spawnOpts})).filter(c=>!caughtSet.has(c.id)); }
  finally {SpawnPipeline.roll=oldRoll;}
}

// A name whose street key rolls what we want (searched, so the test does not
// depend on which literal happens to hash where).
function nameWhere(pred, stem) {
  for (let i = 0; i < 5000; i++) {
    const name = `${stem} ${i}`;
    if (pred(name, SV.streetKey(name, TX, TY))) return name;
  }
  throw new Error('no name found for ' + stem);
}
// Build legacy saved-road fixtures with their original selection weight.
function withLegacyGoldenSelection(fn) {
  const row = SV.VARIANT_BY_ID.golden, share = row.share;
  try { row.share = .02; return fn(); } finally { row.share = share; }
}
const HEDGE = nameWhere((n, k) => SV.variantFor(k, n, 'minor') === 'hedgerow', 'Hedge Road');
const ROCKY = nameWhere((n, k) => SV.variantFor(k, n, 'minor') === 'rocky_path', 'Rock Road');

// The fixture's two cafés: one in the open meadow (row 40, col 25), one
// hugging the trade road's EAST kerb (col 47, row 56).
const CAFE_OPEN = [25, 40], CAFE_KERB = [47, 56];
const CAFES = [
  { type: 1, tags: { class: 'cafe', name: 'Open Cup' }, geom: [pts([CAFE_OPEN])] },
  { type: 1, tags: { class: 'cafe', name: 'Kerb Cup' }, geom: [pts([CAFE_KERB])] },
];
// Meadow ground (no private-yard rule in the way) with: a rock-lined minor
// street along row 12, a hedgerow minor street along row 50 from a junction
// with an unnamed minor street down col 10 to a DEAD END at col 30, a
// trade road down col 44, and two bus stops — one beside the motorway, one far
// from any major way.
function layers() {
  const tr = [
    { type: 2, tags: { class: 'minor' }, geom: [pts([[0, 12], [CPE - 1, 12]])] },
    { type: 2, tags: { class: 'minor' }, geom: [pts([[10, 20], [10, CPE - 1]])] },
    { type: 2, tags: { class: 'minor' }, geom: [pts([[10, 50], [20, 50], [30, 50]])] },
    { type: 2, tags: { class: 'secondary' }, geom: [pts([[44, 0], [44, CPE - 1]])] },
  ];
  const tn = [
    { type: 2, tags: { name: ROCKY }, geom: [pts([[0, 12], [CPE - 1, 12]])] },
    { type: 2, tags: { name: HEDGE }, geom: [pts([[10, 50], [20, 50], [30, 50]])] },
  ];
  return [
    { name: 'landcover', features: [{ type: 3, tags: { class: 'meadow' }, geom: [wholeTile()] }] },
    { name: 'transportation', extent: EXTENT, features: tr },
    { name: 'transportation_name', extent: EXTENT, features: tn },
    { name: 'poi', features: [
      { type: 1, tags: { class: 'bus', name: 'Stop A' }, geom: [pts([[46, 30]])] },
      { type: 1, tags: { class: 'bus', name: 'Stop B' }, geom: [pts([[20, 30]])] },
      ...CAFES,
    ] },
  ];
}
// Street placement tests need open ground. Ordinary meadow flora has its
// own coverage tests; keep its fill from obscuring road densities and café
// seats while retaining the real terrain, roads, shared gates and dressing.
function openStreetTile(sourceLayers) {
  const flora = BiomeProfiles.flora, fill = { ...BiomeProfiles.GRASS_FILL };
  try {
    BiomeProfiles.flora = (terrain, ...args) => terrain === T.GRASS ? [] : flora(terrain, ...args);
    Object.assign(BiomeProfiles.GRASS_FILL, { dMin: 0, dMax: 0, dense: 0 });
    return WorldGen.rasterizeTile(sourceLayers, CPE, TX, TY, TILE_EDGE_M);
  } finally {
    BiomeProfiles.flora = flora;
    Object.assign(BiomeProfiles.GRASS_FILL, fill);
  }
}
const rasterize = () => openStreetTile(layers());
const cellOf = (v, t) => Math.floor((v - t * TILE_EDGE_M) / (TILE_EDGE_M / CPE));
// Use the production occupancy rule: grass covers a seat but does not reserve it.
const occupiedOf = r => WorldGen.occupiedIndexSet(
  WorldGen.tileFrame({ cellsPerEdge: CPE }, TX, TY, TILE_EDGE_M), r.objects, r.wildplants);
const dressed = (r) => {
  const spawnOpts = { roadMask: r.roadMask, occupied: occupiedOf(r), pois: [] };
  const before = new Set(spawnOpts.occupied);
  const d = SV.dress({ index: r.streetIndex, tx: TX, ty: TY, N: CPE, tileEdgeM: TILE_EDGE_M,
    grid: r.grid, spawnOpts });
  return { d, before, spawnOpts };
};

// ── The key ─────────────────────────────────────────────────────────────
test('street key: the same street keys alike across a seam, its lineKeys do not', () => {
  const name = 'Cherry  Lane';
  assert.eq(SV.streetKey(name, 100, 200), SV.streetKey('cherry lane', 101, 200),
    'neighbouring tiles in one parish share the key (case / spaces normalised)');
  assert.eq(SV.variantFor(SV.streetKey(name, 100, 200), name, 'minor'),
    SV.variantFor(SV.streetKey(name, 101, 200), name, 'minor'), 'and so the variant');
  const a = { id: 1, tags: { class: 'minor' }, geom: [[{ x: 4000, y: 10 }, { x: 4200, y: 10 }]] };
  const b = { id: 1, tags: { class: 'minor' }, geom: [[{ x: -96, y: 10 }, { x: 104, y: 10 }]] };
  assert.truthy(Streets.lineKey(a, 0) !== Streets.lineKey(b, 0),
    'the restoration lineKey is tile-local — it could never key a street');
  const P = SV.PARISH_TILES;
  assert.truthy(SV.streetKey(name, P - 1, 0) !== SV.streetKey(name, P, 0),
    'a parish line is the one place a street changes key');
  assert.eq(SV.normName('Straße'), SV.normName('STRASSE'), 'ß folds to ss');
  assert.eq(SV.normName('Café Row'), 'cafe row', 'diacritics strip');
});

// ── Map labels ──────────────────────────────────────────────────────────
// A road label reads "<official first word> <variant name>"; every variant
// that can mark a road cell has a short, article-free name for it.
test('labels: each variant names itself for a road label after the official name', () => {
  assert.eq(SV.labelName(SV.VARIANT_BY_ID.pottery), 'Pottery');
  assert.eq(SV.labelName(SV.VARIANT_BY_ID.hedgerow), 'Hedged', 'the leading article drops');
  assert.eq(SV.labelName(SV.VARIANT_BY_ID.way_of_variety), 'Variety', 'the introductory phrase drops');
  assert.eq(SV.labelName(SV.VARIANT_BY_ID.overgrown), 'Overgrown', 'a row label overrides a story title');
  assert.eq(SV.labelName(SV.variantByCode(SV.STREET_VARIANTS.indexOf(SV.VARIANT_BY_ID.pottery) + 1)), 'Pottery',
    'the per-cell mark code resolves to the same name');
  assert.eq(SV.labelName(null), '', 'a plain street adds nothing');
  for (const row of SV.STREET_VARIANTS) {
    const name = SV.labelName(row);
    assert.truthy(/^[A-Z][\w'-]*( ([A-Z][\w'-]*|of|the|and))*$/.test(name), `${row.id}: "${name}" reads as a name`);
  }
});

test('street key: an unnamed way keys off its own geometry in its own tile', () => {
  const line = pts([[0, 3], [9, 3]]);
  assert.eq(SV.anonKey(1, 2, line), SV.anonKey(1, 2, pts([[0, 3], [9, 3]])), 'deterministic');
  assert.truthy(SV.anonKey(1, 2, line) !== SV.anonKey(2, 2, line), 'and tile-local');
});

// ── The roll ────────────────────────────────────────────────────────────
test('variants: minor streets and path sections use their normalized theme pools over 40k keys', () => {
  const N = 40000;
  for (const size of ['minor', 'major', 'path']) {
    const got = {};
    for (let i = 0; i < N; i++) {
      const v = SV.variantFor(`plain street ${i}|0,0`, null, size);
      if (v) got[v] = (got[v] || 0) + 1;
    }
    for (const row of SV.STREET_VARIANTS) {
      const share = (got[row.id] || 0) / N;
      if (size === 'path' ? !row.pathWeight : row.size !== size) {
        assert.eq(share, 0, `${row.id} never rolls on a ${size} street`); continue;
      }
      const weights = SV.selectionWeights(null, size, null, !!row.baseline);
      const totalShare = size === 'path' ? 1 : size === 'minor' ? (row.baseline ? 1 - SV.MINOR_VARIANT_SHARE : SV.MINOR_VARIANT_SHARE) : 0;
      const expected = (weights.find(w => w.id === row.id)?.probability || 0) * totalShare;
      assert.inRange(share, expected - 0.015, expected + 0.015, `${row.id} share on ${size}`);
    }
  }
  assert.eq(SV.variantFor('x|0,0', 'x', null), null, 'a way of neither size is plain');
});

test('variants: paths select authored path and shared ordinary themes', () => {
  const expected = SV.STREET_VARIANTS.filter(row => row.pathWeight > 0);
  const weights = SV.selectionWeights(null, 'path');
  assert.eq(weights.length, expected.length);
  const total = expected.reduce((sum, row) => sum + row.pathWeight, 0);
  for (const row of weights) assert.inRange(row.probability,
    SV.VARIANT_BY_ID[row.id].pathWeight / total - 1e-9,
    SV.VARIANT_BY_ID[row.id].pathWeight / total + 1e-9);
  for (const context of [null, { hostile: 1 }, { woodland: 1 }, { coastal: 1 }]) {
    for (let i = 0; i < 1000; i++) {
      const variant = SV.variantFor(`path-only-${i}`, 'Ember Kiln Cherry Golden Road', 'path', context);
      assert.truthy(SV.VARIANT_BY_ID[variant]?.pathWeight > 0);
    }
  }
});

test('variants: medium and large roads stay plain; Lantern Row and barricades belong to paths', () => {
  assert.eq(SV.VARIANT_BY_ID.burned.size, 'minor');
  assert.eq(SV.VARIANT_BY_ID.lantern.size, 'path');
  assert.eq(SV.VARIANT_BY_ID.barricade.size, 'path');
  assert.eq(SV.VARIANT_BY_ID.lantern.share, 0.12);
  for (const klass of ['motorway', 'trunk', 'primary', 'secondary', 'tertiary']) {
    const size = SV.sizeOfTags({ class: klass });
    for (let i = 0; i < 1000; i++) {
      assert.eq(SV.variantFor(`burn-swap-${i}`, 'Ember Kiln Lantern Gate Road', size), null,
        'names cannot put any variant on a medium or large road');
    }
  }
});

test('variants: a name word nudges its row (the sign foreshadows the street)', () => {
  let plain = 0, cherry = 0;
  for (let i = 0; i < 20000; i++) {
    if (SV.variantFor(`s${i}|0,0`, `Maple ${i}`, 'minor') === 'orchard') plain++;
    if (SV.variantFor(`s${i}|0,0`, `Cherry ${i}`, 'minor') === 'orchard') cherry++;
  }
  assert.gt(cherry, plain * 2, `a cherry street is far likelier an orchard (${cherry} vs ${plain})`);
});

test('variants: sizes follow the terrain tiers — major = ROAD_MD + ROAD_LG, minor = ROAD streets', () => {
  assert.eq(SV.sizeOfTags({ class: 'primary' }), 'major');
  assert.eq(SV.sizeOfTags({ class: 'tertiary' }), 'major');
  assert.eq(SV.sizeOfTags({ class: 'minor' }), 'minor');
  assert.eq(SV.sizeOfTags({ class: 'service' }), 'minor', 'driveways and alleys receive ordinary variants');
  assert.eq(SV.sizeOfTags({ class: 'footway' }), 'path', 'footpaths receive section variants');
  assert.eq(SV.sizeOfTags({ class: 'rail' }), null, 'a railway is not a street');
});

test('variants: only normal minor streets roll generic roadside rocks', () => {
  let rocks = 0;
  const N = 20000;
  for (let i = 0; i < N; i++) {
    const k = `st ${i}|0,0`;
    if (SV.rocksFor(k, 'minor', null)) rocks++;
    for (const row of SV.STREET_VARIANTS) {
      assert.falsy(SV.rocksFor(k, 'minor', row.id), `${row.id} excludes generic rocks`);
    }
  }
  assert.inRange(rocks / N, SV.ROCK_STREET_SHARE - 0.02, SV.ROCK_STREET_SHARE + 0.02);
  assert.falsy(SV.rocksFor('st 1|0,0', 'major', null), 'a major road never is');
});

// ── The index and the rocks ─────────────────────────────────────────────
test('index: the fixture\'s streets roll as searched, and its cafés are the hoard POIs', () => {
  const r = rasterize();
  const byName = (n) => r.streetIndex.lines.find((l) => l.name === n);
  assert.eq(byName(ROCKY).variant, 'rocky_path', 'ordinary roads have a named variant');
  assert.eq(byName(HEDGE).variant, 'hedgerow', 'the hedge street is a hedgerow');
  const major = r.streetIndex.lines.filter((l) => l.size === 'major');
  assert.eq(major.length, 1, 'the secondary road is the one major line');
  assert.eq(r.streetIndex.closes, undefined, 'no dead-end closes any more — the hoard left the hedgerow');
  const hp = r.streetIndex.hoardPois;
  assert.eq(hp.length, 2, 'both cafés, and nothing else (the bus stops are not commercial)');
  for (const p of hp) {
    assert.eq(p.gk, `${TX * EXTENT + p.x},${TY * EXTENT + p.y}`, 'keyed on the GLOBAL MVT point');
  }
  assert.truthy(SV.hoardPick(hp[0].gk) <= SV.hoardPick(hp[1].gk), 'sorted by the point\'s own hash');
  assert.truthy(r.streetIndex.roadClass === r.roadClass, 'the stamp pass leaves the tile\'s roadClass on the index');
});

function dressRockyRoute(r) {
  return dressed({ ...r, streetIndex: { ...r.streetIndex,
    lines: r.streetIndex.lines.filter(rec => rec.name === ROCKY),
    dressingLines: r.streetIndex.dressingLines.filter(rec => rec.name === ROCKY),
  } }).d;
}
test('rocks: the rocky route puts common stone on the road and first verge row', () => {
  const r = rasterize();
  const rocks = dressRockyRoute(r).objects.filter((o) => o.kind === 'mineralrock' && o._street === 'rocky_path');
  assert.gt(rocks.length, 5, 'the rock street is lined');
  for (const o of rocks) {
    assert.truthy(o._street, `${o.id} is a street rock`);
    assert.truthy(o.id.includes('rocky_path'), `${o.id} belongs to the rocky variant`);
    assert.eq(o.requiredTier, 1);
    assert.eq(o.yieldTier, 1);
    const iy = cellOf(o.y, TY);
    assert.inRange(iy, 12 - 5, 12 + 5, `${o.id} sits on the rock street's verge, not elsewhere`);
    assert.eq(SV.variantOwner(r.streetIndex, CPE, 1)(cellOf(o.x, TX), iy), 'rocky_path', 'rock stays in the first-row cap');
  }
});

// ── Dressing ────────────────────────────────────────────────────────────
test('rocks: the simple rocky route scatters common stone finds along both verges', () => {
  const r = rasterize(), d = dressRockyRoute(r);
  const finds = [...d.objects, ...d.wildplants].filter(o => o._street === 'rocky_path' && o.kind !== 'roadsign');
  const lenM = (CPE - 1) * WorldGen.CELL_M;
  assert.gt(finds.length, 0, 'the street is lined');
  const per = lenM / finds.length;
  assert.inRange(per, 1, 5, `one common find per ${per.toFixed(1)} m on open ground`);
  assert.truthy(finds.every(o => o.kind === 'mineralrock' || ['flint', 'rubble'].includes(o.crop)), 'only common stone finds');
});

test('dressing: clipped bushes line the hedgerow, off the band and off anything already there', () => {
  const r = rasterize();
  const { d, before } = dressed(r);
  // A hedge IS a shrub — the ordinary bush (no square hedge kind of its own);
  // its id keeps the 'hedge' prefix so a save's cut hedges stay cut.
  const hedges = d.wildplants.filter((p) => /^hedge_/.test(p.id));
  assert.gt(hedges.length, 4, 'the hedgerow is hedged');
  for (const h of hedges) assert.eq(h.crop, 'shrub', `${h.id} is a bush`);
  assert.falsy(d.wildplants.some((p) => p.crop === 'hedge'), 'no square hedge kind');
  assert.truthy(hedges.every(h => h._streetArt === 'clipped' && ['zone_hedge','zone_hedge_single'].includes(h._plantArt)), 'all roadside hedges share connected geometry and the bushy material');
  assert.falsy(hedges.some(h => h._streetArt === 'hedge_strip'), 'no standalone strip decoration');
  const seen = new Set();
  for (const p of [...d.wildplants, ...d.objects]) {
    const ix = cellOf(p.x, TX), iy = cellOf(p.y, TY), i = iy * CPE + ix;
    assert.truthy(GameplayTiers.allowed(r.gameplayTiers[i], 'minor'), `${p.id} on eligible tier`);
    assert.falsy(before.has(i), `${p.id} on a cell something already held`);
    assert.falsy(seen.has(i), `${p.id} stacked on another piece`);
    seen.add(i);
    assert.truthy(WorldGen.isSpawnCell(r.grid, CPE, CPE, ix, iy, { roadMask: r.roadMask }),
      `${p.id} passes the shared spawn rule`);
    assert.eq(p.id.split('_').slice(-4).join('_'), `${TX}_${TY}_${ix}_${iy}`, `${p.id} is minted from its cell`);
  }
  assert.eq(wildplantOutput('shrub'), 'wood', 'a hedge is chopped for wood — it is a shrub');
  assert.eq(wildplantWorkRelic('shrub'), 'axe');
  assert.eq(wildplantOutput('barricade'), 'wood', 'and a barricade is broken up the same way');
});

test('hedgerow: fully hedged on both verges, no gaps, and tidy around obstacles', () => {
  const rec = {variant:'hedgerow', key:'manicured', halfW:4, line:pts([[5,30],[47,30]])};
  const grid = new Uint8Array(CPE * CPE).fill(T.GRASS);
  const build = (occupied = new Set(), spawnWhy = new Uint16Array(CPE * CPE)) => SV.dress({
    index:{extent:EXTENT,lines:[rec]}, tx:TX,ty:TY,N:CPE,tileEdgeM:TILE_EDGE_M,grid,
    spawnOpts:{occupied,spawnWhy,roadMask:new Uint8Array(CPE * CPE)},
  });
  const draw = (...args) => build(...args).wildplants.filter(p => /^hedge_/.test(p.id));
  const rows = draw();
  assert.falsy(build().wildplants.some(p => p.crop === 'longgrass'), 'the hedged lane has no grass clumps');
  assert.falsy(build().objects.some(o => o.kind === 'tree'), 'the hedged lane only restyles detected trees');
  const signs = build().objects.filter(o => o.kind === 'roadsign');
  const north = rows.filter(p => cellOf(p.y,TY) < 30).map(p => cellOf(p.x,TX));
  const south = rows.filter(p => cellOf(p.y,TY) > 30).map(p => cellOf(p.x,TX));
  for (const sign of signs) (cellOf(sign.y,TY) < 30 ? north : south).push(cellOf(sign.x,TX));
  north.sort((a,b)=>a-b); south.sort((a,b)=>a-b);
  assert.eq(north.join(','),south.join(','),'the two edge rows match except for sign seats');
  for (const hedge of rows) {
    const side = cellOf(hedge.y,TY) < 30 ? -1 : 1;
    const edge = SV.vergeCellAt(rec, 10.5 * WorldGen.CELL_M, 30.5 * WorldGen.CELL_M, 0, 1, side, 1, WorldGen.CELL_M);
    assert.eq(cellOf(hedge.y,TY), edge.iy, 'hedge occupies the first adjacent verge cell');
  }
  assert.eq(new Set(rows.map(p => cellOf(p.y,TY))).size,2,'one fixed row on each side');
  const sorted = north.slice().sort((a,b)=>a-b);
  assert.eq(new Set(sorted).size, sorted.length, 'one hedge per row cell');
  assert.eq(sorted.length, sorted[sorted.length-1]-sorted[0]+1, 'no gaps: every row cell along the lane is hedged');
  assert.gt(sorted.length, 30, 'the whole covered length');
  const target=rows[2], ix=cellOf(target.x,TX),iy=cellOf(target.y,TY),idx=iy*CPE+ix;
  const expected=rows.filter(p=>p.id!==target.id).map(p=>p.id).join(',');
  assert.eq(draw(new Set([idx])).map(p=>p.id).join(','),expected,'an obstacle removes only its slot');
  const reasons=new Uint16Array(CPE*CPE);reasons[idx]=WorldGen.SPAWN_WHY.RESTRICTED;
  assert.eq(draw(new Set(),reasons).map(p=>p.id).join(','),expected,'hard spawn gates leave a gap too');
  assert.eq(draw().map(p=>p.id).join(','),rows.map(p=>p.id).join(','),'rebuild is deterministic');
});

// ── Café hoards ─────────────────────────────────────────────────────────
const inBuf = (r, i) => !!(r.roadClass[i] & WorldGen.ROAD_CLASS_MAJOR_BUFFER);
const onBand = (r, i) => !!(r.roadClass[i] & WorldGen.ROAD_CLASS_MAJOR_BAND);
test('café hoards: beside the café on eligible ground, with shared guard reservations', () => {
  const r = rasterize();
  const { d } = dressed(r);
  assert.eq(d.treasures.length, 2, 'one hoard per café (both under the per-tile cap)');
  const cafeLairs = d.lairs.filter((L) => L.tier === 'cafe');
  const hp = r.streetIndex.hoardPois;
  for (const t of d.treasures) {
    const ix = cellOf(t.x, TX), iy = cellOf(t.y, TY), i = iy * CPE + ix;
    assert.eq(t.rollBonus, 1, 'worth more than a plain X');
    assert.eq(t.id, WorldGen.cellId('treasure_cafe', TX, TY, ix, iy), 'id from tile + local cell');
    assert.truthy(WorldGen.isSpawnCell(r.grid, CPE, CPE, ix, iy, { roadMask: r.roadMask }), 'on public ground, off the band');
    const near = hp.find((p) => Math.max(Math.abs(Math.floor(p.x / CELL_MVT) - ix), Math.abs(Math.floor(p.y / CELL_MVT) - iy)) <= SV.HOARD_SEAT_CELLS);
    assert.truthy(near, `${t.id} is beside its café`);
    assert.falsy(SV.crossesMajorBand(r.roadClass, CPE, Math.floor(near.x / CELL_MVT), Math.floor(near.y / CELL_MVT), ix, iy),
      `${t.id} is on its café's side of the road`);
    if (t.guarded) {
      assert.truthy(GameplayTiers.allowed(r.gameplayTiers[i], 'enemy'), `${t.id}: post permits a slow guard; roster gates each birth`);
      const L = cafeLairs.find((c) => cellOf(TX * TILE_EDGE_M + c.lx, TX) === ix && cellOf(TY * TILE_EDGE_M + c.ly, TY) === iy);
      assert.truthy(L, `${t.id}: its guard post is the hoard's cell`);
      assert.eq(L.sid, `cafe:${near.gk}`, 'keyed on the café\'s global point');
    }
  }
  assert.eq(cafeLairs.length, d.treasures.filter((t) => t.guarded).length, 'one guard post per guarded hoard, none for the rest');
  const open = d.treasures.find((t) => Math.abs(cellOf(t.x, TX) - CAFE_OPEN[0]) <= SV.HOARD_SEAT_CELLS
    && Math.abs(cellOf(t.y, TY) - CAFE_OPEN[1]) <= SV.HOARD_SEAT_CELLS);
  assert.truthy(open && open.guarded, 'the café in the open meadow holds a guarded hoard');
  const kerb = d.treasures.find((t) => t !== open);
  assert.gt(cellOf(kerb.x, TX), 44, 'the kerb café\'s hoard stays EAST of the motorway (never across the band)');
});

test('café hoards: actual guards require their own permitted tier', () => {
  assert.eq(Lairs.capFor('cafe', 1), 1, 'a strong hoard is still one guard');
  assert.truthy(Lairs.KIND_ORDER.cafe.every((kind) => {
    const row = EnemyRoster.get(kind);
    return row && !row.variantType && row.tier <= 4;
  }), 'a café hoard holds a distinct authored guard capped at T4');
  assert.truthy(Lairs.ALWAYS_AWAKE_TIERS.has('cafe'), 'every mode');
  assert.eq(Lairs.KIND_ORDER.close, undefined, 'the hedgerow close tier is gone');
  const r = rasterize();
  const { d, spawnOpts } = dressed(r);
  const posts = d.lairs.filter((L) => L.tier === 'cafe');
  assert.gt(posts.length, 0, 'a guarded hoard');
  const entry = { grid: r.grid, cellsPerEdge: CPE, buildingShapes: [], _spawnOpts: spawnOpts,
    roadClass: r.roadClass, streetLairs: posts, creatures: [] };
  const playerM = { x: TX * TILE_EDGE_M + posts[0].lx, y: TY * TILE_EDGE_M + posts[0].ly };
  const coreTiers = new Uint8Array(CPE*CPE).fill(1);
  entry._spawnOpts = { ...entry._spawnOpts, gameplayTiers: coreTiers };
  const rep = Lairs.stepResidency([{ entry, tx: TX, ty: TY }], {
    cellM: TILE_EDGE_M / CPE, tileEdgeM: TILE_EDGE_M, playerM, homeM: { x: 0, y: 0 },
    caughtSet: new Set(), buildings: false });
  assert.gt(rep.woken, 0, 'easy (buildings off) still wakes the hoard\'s giant');
  for (const g of entry.creatures) {
    const i = cellOf(g.y, TY) * CPE + cellOf(g.x, TX);
    assert.truthy(GameplayTiers.allowed(coreTiers[i], creatureSpawnClass(g.kind)), `${g.id} respects its roster class`);
  }
});

test('café hoards: HOARDS_PER_TILE a tile, lowest hash first; commercial fallback only without a café', () => {
  const poi = (cls, cells) => ({ name: 'poi', features: cells.map((c, k) =>
    ({ type: 1, tags: { class: cls, name: cls + k }, geom: [pts([c])] })) });
  const five = [[5, 5], [15, 5], [25, 5], [35, 5], [5, 25]];
  const hp = SV.hoardPoisOf(poi('cafe', five), TX, TY, EXTENT);
  assert.eq(hp.length, 5, 'every owned café is a candidate');
  const layers5 = [{ name: 'landcover', features: [{ type: 3, tags: { class: 'meadow' }, geom: [wholeTile()] }] },
    { name: 'transportation', extent: EXTENT, features: [] }, poi('cafe', five)];
  const r = openStreetTile(layers5);
  const { d } = dressed(r);
  assert.eq(d.treasures.length, SV.HOARDS_PER_TILE, `capped at ${SV.HOARDS_PER_TILE} a tile`);
  const want = hp.slice(0, SV.HOARDS_PER_TILE).map((p) => `cafe:${p.gk}`).sort().join();
  assert.eq(d.lairs.filter((L) => L.tier === 'cafe').map((L) => L.sid).sort().join(), want,
    'the lowest-hash cafés (a pure function of the points)');
  // Fallback: a tile with no café buries beside a bakery; a café wins when present.
  const mixed = { name: 'poi', features: [...poi('bakery', [[5, 5]]).features, ...poi('cafe', [[40, 40]]).features] };
  assert.eq(SV.hoardPoisOf(mixed, TX, TY, EXTENT).length, 1, 'a café present → cafés only');
  assert.eq(SV.hoardPoisOf(poi('bakery', [[5, 5]]), TX, TY, EXTENT).length, 1, 'no café → the bakery');
  assert.eq(SV.hoardPoisOf(poi('bus', [[5, 5]]), TX, TY, EXTENT).length, 0, 'a bus stop is no shop');
  // POINT OWNERSHIP: a café in the MVT buffer (outside the square) is the neighbour's.
  const seam = { name: 'poi', features: [{ type: 1, tags: { class: 'cafe' }, geom: [[{ x: -20, y: 100 }]] },
    { type: 1, tags: { class: 'cafe' }, geom: [[{ x: EXTENT + 5, y: 100 }]] }] };
  assert.eq(SV.hoardPoisOf(seam, TX, TY, EXTENT).length, 0, 'a seam café is only its owner\'s');
  const own = SV.hoardPoisOf({ name: 'poi', features: [{ type: 1, tags: { class: 'cafe' }, geom: [[{ x: EXTENT - 20, y: 100 }]] }] }, TX - 1, TY, EXTENT);
  assert.eq(own[0].gk, `${(TX - 1) * EXTENT + EXTENT - 20},${TY * EXTENT + 100}`, 'and its owner keys it globally');
});

test('dressing: the same tile dresses the same way every time (generated, never stored)', () => {
  const a = dressed(rasterize()).d, b = dressed(rasterize()).d;
  const ids = (x) => [...x.objects, ...x.wildplants, ...x.treasures].map((o) => o.id).join('|');
  assert.eq(ids(b), ids(a), 'same pieces, same ids, same order');
});

// ── The old trade road ──────────────────────────────────────────────────
test('old trade road: no trap on this tile sits on a major verge or inside the kerb buffer', () => {
  const r = rasterize();
  const occ = occupiedOf(r);
  const traps = Traps.spawnSurface(r.grid, r.roadClass, CPE, CPE, TX, TY, TILE_EDGE_M,
    { roadMask: r.roadMask, occupied: occ, pois: [] }, 25);
  for (const tp of traps) {
    const i = tp._iy * CPE + tp._ix;
    assert.falsy(r.roadClass[i] & WorldGen.ROAD_CLASS_MAJOR_VERGE, `${tp.id} off the major verge`);
    assert.falsy(inBuf(r, i), `${tp.id} outside the kerb buffer`);
    assert.eq(r.roadMask[i], 0, `${tp.id} not on the band`);
  }
});

test('old trade road: the copy says "Old trade road" — no player-facing string says bandit', () => {
  assert.eq(SV.BANDIT_STORY.title, 'Old Trade Road');
  for (const row of [...SV.STREET_VARIANTS, SV.BANDIT_STORY]) {
    for (const f of ['title', 'body', 'flash']) {
      assert.falsy(/bandit/i.test(row[f] || ''), `${row.story} ${f} never says bandit`);
    }
  }
  assert.falsy(/keeps this close|something keeps it/i.test(SV.VARIANT_BY_ID.hedgerow.body),
    'the hedgerow no longer promises a guarded hoard behind a gate');
});

test('old trade road: a bus stop by a major band wears the wagon — same id, NO guard; the other stays a chest', () => {
  const r = rasterize();
  const stops = r.objects.filter((o) => o.kind === 'chest' && o.poiClass === 'bus');
  assert.eq(stops.length, 2, 'both stops are chests');
  const idsBefore = stops.map((o) => o.id).join('|');
  const looksBefore = stops.map((o) => chestLook(o).texKey);
  const lairs = SV.markBanditStops(r.objects, r.roadClass, CPE, TX, TY, TILE_EDGE_M, { grid: r.grid, streetIndex: r.streetIndex, cellsPerEdge: CPE });
  assert.eq(stops.map((o) => o.id).join('|'), idsBefore, 'ids untouched');
  const near = stops.find((o) => cellOf(o.x, TX) > 40), far = stops.find((o) => cellOf(o.x, TX) < 40);
  assert.truthy(near.banditStop, 'the trade-road stop is stamped');
  assert.eq(chestLook(near).texKey, 'wagon', 'the trade-road stop is a broken wagon');
  assert.truthy(chestLook(near).wagon && !chestLook(near).box, 'and nothing else');
  assert.eq(chestLook(far).texKey, looksBefore[stops.indexOf(far)], 'the park stop keeps its look');
  assert.eq(lairs.length, 0, 'NO guard post — no wagon goblins at all (the owner, Sep 2026)');
  assert.truthy(SV.isWagonStop(near.id), 'this fixture\'s trade-road stop is one the hash picks');
  assert.eq(Lairs.KIND_ORDER.wagon, undefined, 'the wagon tier is gone from the lair tables');
  assert.eq(Lairs.capFor('wagon', 1), 0, 'and holds nobody');
  assert.falsy('wagon' in Lairs.OCCUPANCY, 'no occupancy row either');
});

test('old trade road: only about a third of the major-road stops are wagons, by the stop\'s own id', () => {
  assert.inRange(SV.WAGON_STOP_SHARE, 0.3, 0.34, 'about one in three');
  let n = 0;
  for (let i = 0; i < 3000; i++) if (SV.isWagonStop(WorldGen.cellId('c', 2000 + (i % 50), 3000 + ((i / 50) | 0), i % 97, i % 89))) n++;
  assert.inRange(n / 3000, 0.28, 0.39, `a third of stops (${n} / 3000)`);
  const r = rasterize();
  const near = r.objects.find((o) => o.kind === 'chest' && o.poiClass === 'bus' && cellOf(o.x, TX) > 40);
  const plain = Object.assign({}, near, { id: nameWhere((nm) => !SV.isWagonStop(nm), 'c_stop') });
  const objs = r.objects.map((o) => (o === near ? plain : o));
  SV.markBanditStops(objs, r.roadClass, CPE, TX, TY, TILE_EDGE_M, { grid: r.grid, streetIndex: r.streetIndex, cellsPerEdge: CPE });
  assert.falsy(plain.banditStop, 'not stamped');
  assert.eq(chestLook(plain).texKey, chestLook(Object.assign({}, near, { banditStop: false, id: plain.id })).texKey,
    'it wears the bus-stop look');
  assert.eq(SV.isWagonStop(near.id), SV.isWagonStop(String(near.id)), 'the id decides');
});

test('ancient highway: bus stops retain their chest appearance', () => {
  const ls = layers();
  ls.find(l => l.name === 'transportation').features.find(f => f.tags.class === 'secondary').tags.class = 'motorway';
  const r = openStreetTile(ls);
  const stops = r.objects.filter(o => o.kind === 'chest' && o.poiClass === 'bus');
  assert.gt(stops.length, 0);
  SV.markBanditStops(r.objects, r.roadClass, CPE, TX, TY, TILE_EDGE_M, { grid: r.grid, streetIndex: r.streetIndex, cellsPerEdge: CPE });
  assert.truthy(stops.every(o => !o.banditStop), 'large highways have no themed wagon stops');
});

test('old trade road: ordinary Major road ground has no population profile', () => {
  assert.falsy(HabitatSpawns.landProfile(T.ROAD_MAJOR));
  for (const row of SV.STREET_VARIANTS.filter(row => row.size === 'major'))
    assert.eq(HabitatSpawns.faunaRows(HabitatSpawns.roadProfile(row.id)).length, 0);
});

test('Road Variant fauna: declared residents have valid species and local count ranges', () => {
  const known = new Set([...FAUNA_ORDER, ...SHORE_FAUNA_ORDER, 'rabbit']);
  for (const row of SV.STREET_VARIANTS) for (const [kind, range] of Object.entries(row.fauna || {})) {
    assert.truthy(known.has(kind), `${row.id}: declared resident is a creature`);
    assert.truthy(range.length === 2 && range.every(n => Number.isInteger(n) && n >= 0) && range[0] <= range[1]);
  }
  assert.eq(JSON.stringify(SV.VARIANT_BY_ID.orchard.fauna.rabbit), '[2,5]');
  assert.eq(JSON.stringify(SV.VARIANT_BY_ID.pilgrim.fauna.crow), '[2,5]');
  for (const row of SV.STREET_VARIANTS.filter(row => row.size === 'path'))
    assert.falsy(HabitatSpawns.roadProfile(row.id), 'scenic paths are not population owners');
});


test('sports pitches keep generated Deer on their Forest habitat', () => {
  const N = 32, grid = new Uint8Array(N * N).fill(T.FOREST);
  for (let i = 0; i < N * N; i++) if (i % N < N / 2) grid[i] = T.PITCH;
  let deerCount = 0;
  // Density rolls can leave a small forest empty. Exercise several independent
  // deterministic tiles without turning a species rate back into a tile quota.
  for (let tx = 0; tx < 12; tx++) {
    const e = { cellsPerEdge: N, tileEdgeM: N * 7, grid, spawnWhy: new Uint16Array(N * N) };
    const out = WorldGen.runSteps(HabitatSpawns.populationSteps({ tileEdgeM: N * 7, cellM: 7 }, e, tx, 0,
      { category: 'fauna', spawnOpts: { spawnWhy: e.spawnWhy, occupied: new Set() } }));
    for (const c of out.filter(c => c.kind === 'deer')) {
      deerCount++;
      assert.eq(grid[c._habitatSpawn.cy * N + c._habitatSpawn.cx], T.FOREST,
        `tile ${tx}: deer must never occupy the neighbouring pitch`);
    }
  }
  assert.gt(deerCount, 0, 'the sample must exercise actual forest deer');
});

// ── Toadstool Lane, the barricade's goblins, the burned row's fire slimes ──
const TOAD = nameWhere((n, k) => SV.variantFor(k, n, 'minor') === 'toadstool', 'Pale Lane');
const BARR = 'Gate Path';
function withBarricadePaths(build) {
  const original = SV.variantFor;
  try {
    SV.variantFor = (key, name, size, context) => size === 'path' ? 'barricade' : original(key, name, size, context);
    return build();
  } finally { SV.variantFor = original; }
}
const BURN = nameWhere((n, k) => SV.variantFor(k, n, 'minor') === 'burned', 'Kiln Road');
function variantLayers() {
  const toad = pts([[0, 20], [CPE - 1, 20]]);
  // Keep crossing samples clear of lamp feet at the denser path spacing.
  const barr = pts([[40, 30], [40, CPE - 2]]);     // one owned end inside (row 30)
  const burn = pts([[20, 0], [20, CPE - 1]]);
  return [
    { name: 'landcover', features: [{ type: 3, tags: { class: 'meadow' }, geom: [wholeTile()] }] },
    { name: 'transportation', extent: EXTENT, features: [
      { type: 2, tags: { class: 'minor' }, geom: [toad] },
      { type: 2, tags: { class: 'path' }, geom: [barr] },
      { type: 2, tags: { class: 'minor' }, geom: [burn] },
    ] },
    { name: 'transportation_name', extent: EXTENT, features: [
      { type: 2, tags: { name: TOAD }, geom: [toad] },
      { type: 2, tags: { name: BARR }, geom: [barr] },
      { type: 2, tags: { name: BURN }, geom: [burn] },
    ] },
  ];
}
const dressedVariants = () => {
  const r = withBarricadePaths(() => WorldGen.rasterizeTile(variantLayers(), CPE, TX, TY, TILE_EDGE_M));
  return Object.assign({ r }, dressed(r));
};

test('toadstool lane: a minor row at 5%, its verge holds glowing mushrooms with occasional giant caps', () => {
  const row = SV.VARIANT_BY_ID.toadstool;
  assert.eq(row.size, 'minor'); assert.eq(row.share, 0.05);
  assert.eq(row.story, 'street_toadstool', 'its painting stem');
  // Appended after the seven older rows (code 8), and only the never-rolled
  // scenic 'path' rows (src/scenic.js) after it: no older row's code moves.
  assert.eq(row.code, 8, 'appended: no older row\'s code moves');
  assert.truthy(SV.STREET_VARIANTS.slice(row.code).every((r) => r.baseline || r.size === 'path' || r.id === 'paralysis_path' || r.id === 'golden' || r.id === 'snare' || r.id === 'thorny' || r.id === 'goblin_gang' || r.id === 'berry' || r.id === 'pottery' || r.id === 'trade' || r.id === 'causeway'), 'new rows append without changing existing codes');
  let plain = 0, named = 0;
  for (let i = 0; i < 20000; i++) {
    if (SV.variantFor(`s${i}|0,0`, `Maple ${i}`, 'minor') === 'toadstool') plain++;
    if (SV.variantFor(`s${i}|0,0`, `Mushroom ${i}`, 'minor') === 'toadstool') named++;
  }
  assert.gt(named, plain * 2, `a mushroom street is likelier a toadstool lane (${named} vs ${plain})`);
  const { d, r, before } = dressedVariants();
  const plants = d.wildplants.filter((w) => w._street === 'toadstool');
  assert.gt(plants.length, 4, 'the lane is dressed');
  const mush = plants.filter((w) => ['mushroom', 'mushroom_bush'].includes(w.crop)).length;
  assert.truthy(plants.every((w) => ['mushroom', 'mushroom_bush', 'giant_mushroom'].includes(w.crop)), 'mushrooms only');
  assert.inRange(plants.filter((w) => w.crop === 'giant_mushroom').length / plants.length, 0.02, 0.25,
    'large caps remain among the denser small-mushroom cover');
  assert.gt(mush, plants.length / 2, `mostly mushrooms (${mush} of ${plants.length})`);
  for (const w of plants) assert.eq(wildplantSprite(w).sheet,
    w._plantArt === 'ordinary' ? 'selected_mushroom' : w._streetArt === 'red_mushroom' ? 'zone_objects' : 'street_decor_' + w._streetArt, 'selected mushroom art reaches the map');
  const roadside = plants.filter(w => Math.abs(cellOf(w.y, TY) - 20) === 1 && !w.gasEmitter && ['mushroom', 'mushroom_bush'].includes(w.crop));
  const small = roadside.filter(w => w._plantArt === 'ordinary'), medium = roadside.filter(w => w._streetArt === 'red_mushroom');
  const clusters = roadside.filter(w => w._streetArt === 'toadstool_cluster');
  assert.gt(small.length, 0, 'small mushrooms reach the immediate roadside');
  assert.gt(medium.length, 0, 'medium mushrooms remain mixed into the roadside');
  assert.truthy(medium.every(w => w.crop === 'mushroom_bush'), 'medium caps have bush behavior');
  assert.truthy(small.every(w => w.crop === 'mushroom'), 'small caps remain quick pickups');
  assert.gt(clusters.length, 0, 'triple toadstool clusters reach the roadside');
  assert.truthy(clusters.every(w => w.crop === 'mushroom'), 'a triple cluster picks by hand like a cap, not chopped like a bush');
  assert.truthy(plants.filter(w => w.gasEmitter).every(w => w.crop === 'mushroom'), 'healing caps retain their existing crop');
  assert.inRange(small.length / roadside.length, .25, .75, 'small mushrooms are a substantial part of the roadside mix');
  assert.lt(wildplantSprite(small[0]).scale, wildplantSprite(medium[0]).scale, 'small caps use the smaller existing art');
  assert.truthy(plants.some(w => w.gasEmitter && w.gasKind === 'healing'), 'rare healing clusters survive the dense cover');
  assert.truthy(wildplantLight('mushroom'), 'and a mushroom glows');
  assert.truthy(plants.some(w => r.roadMask[cellOf(w.y, TY) * CPE + cellOf(w.x, TX)]), 'mushrooms also grow on the road');
  for (const w of plants) {
    const i = cellOf(w.y, TY) * CPE + cellOf(w.x, TX);
    assert.falsy(before.has(i), 'off anything already there');
  }
});

test('street gangs: every themed street holds one gang, all of it on hard, a few or none on easy', () => {
  const rules = Object.keys(SV.STREET_GANGS);
  assert.gt(rules.length, 3, 'several groups to draw from');
  const easy = Difficulty.PROFILES.easy, hard = Difficulty.PROFILES.hard;
  const shownOnEasy = [];
  for (const rule of rules) {
    assert.gt(SV.creatureRequestMembers({ rule, sid: 'x' }).length, 1, `${rule} is a group`);
    for (let i = 0; i < 200; i++) {
      const members = SV.creatureRequestMembers({ rule, sid: `gang-${rule}-${i}` });
      const bodies = members.map((m, n) => ({ ...m, id: `lair_gang-${i}_${n}` }));
      for (const m of members) {
        assert.truthy(EnemyRoster.get(m.kind), `${rule}: ${m.kind} is a roster kind`);
        assert.falsy(m._landEnemyReserve, 'not the land reserve: easy sees some');
      }
      assert.truthy(bodies.every(c => SV.gangVisible(c, hard)), 'hard shows the whole gang');
      const seen = bodies.map(c => SV.gangVisible(c, easy));
      assert.truthy(seen.every((v, n) => !v || seen.slice(n).every(Boolean)), 'easy shows a tail of the gang');
      shownOnEasy.push(seen.filter(Boolean).length);
    }
  }
  const none = shownOnEasy.filter(n => n === 0).length / shownOnEasy.length;
  const zeroShare = easy.streetGangShown.filter(n => n === 0).length / easy.streetGangShown.length;
  assert.inRange(none, zeroShare - 0.08, zeroShare + 0.08, `easy empty gang share matches profile (${none})`);
  assert.truthy(shownOnEasy.every(n => n <= Math.max(...easy.streetGangShown)), 'easy gangs stay small');
  assert.gt(Math.max(...shownOnEasy), 0, 'easy sometimes meets one');
  const drawn = new Set();
  for (let i = 0; i < 400; i++) drawn.add(SV.streetGangRule(`street-${i}`));
  assert.eq(drawn.size, rules.length, 'every group is drawn somewhere');
  assert.eq(SV.streetGangRule('a street'), SV.streetGangRule('a street'), 'the same street, the same gang');
  const { d } = dressedVariants();
  const hordeRules = Object.keys(SV.STREET_HORDES), late = q => rules.includes(q.rule) || hordeRules.includes(q.rule);
  const requests = d.creatureRequests, gangs = requests.filter(q => rules.includes(q.rule));
  const first = requests.findIndex(late);
  assert.gt(gangs.length, 0, 'the fixture streets hold gangs');
  assert.truthy(requests.slice(first).every(late), 'gang and horde posts follow every older request');
  assert.eq(new Set(gangs.map(q => q.sid)).size, gangs.length, 'one gang per street and tile');
  const themed = new Set(requests.filter(q => !late(q)).map(q => q._street));
  for (const v of themed) assert.truthy(gangs.some(q => q._street === v), `${v} has a gang`);
});

test('street hordes: half the themed streets add a larger hard-only horde; ravens and night bats among them', () => {
  const rules = Object.keys(SV.STREET_HORDES), easy = Difficulty.PROFILES.easy, hard = Difficulty.PROFILES.hard;
  const gangMax = Math.max(...Object.keys(SV.STREET_GANGS).map(rule => SV.creatureRequestMembers({ rule, sid: 'g' }).length));
  for (const rule of rules) {
    const members = SV.creatureRequestMembers({ rule, sid: 'h-' + rule });
    assert.gt(members.length, gangMax, `${rule} outnumbers any gang`);
    for (const m of members) {
      assert.truthy(EnemyRoster.get(m.kind), `${rule}: ${m.kind} is a roster kind`);
      assert.truthy(Combat.isEnemyKind(m.kind), `${rule}: ${m.kind} is hostile`);
      const c = { ...m, id: 'x' };
      assert.falsy(SV.gangVisible(c, easy), 'never on easy');
      assert.truthy(SV.gangVisible(c, hard), 'always on hard');
    }
  }
  assert.truthy(SV.creatureRequestMembers({ rule: 'street_horde_ravens', sid: 'r' }).every(m => m.kind === 'raven'), 'a raven flock');
  assert.truthy(SV.creatureRequestMembers({ rule: 'street_horde_bats', sid: 'b' }).every(m => m._nightOnly), 'bats keep to the night');
  let held = 0; const kinds = new Set();
  for (let i = 0; i < 2000; i++) { const r = SV.streetHordeRule('street-' + i); if (r) { held++; kinds.add(r); } }
  assert.inRange(held / 2000, 0.45, 0.55, `about half the streets hold a horde (${held / 2000})`);
  assert.eq(kinds.size, rules.length, 'every horde is drawn somewhere');
  const { d } = dressedVariants();
  const hordes = d.creatureRequests.filter(q => rules.includes(q.rule));
  assert.gt(hordes.length, 0, 'the fixture streets hold hordes');
  assert.eq(new Set(hordes.map(q => q.sid)).size, hordes.length, 'one horde per street and tile');
});

test('street hordes: a night-only resident is hidden by day and shown after dark', () => {
  const old = globalThis.Lighting;
  try {
    const bat = { kind: 'bat', id: 'night-bat', _nightOnly: true, _featureHome: { x: 0, y: 0, quiet: true }, _surfaceSpawn: { tx: 0, ty: 0, cx: 0, cy: 0, x: 0, y: 0 } };
    const scene = { save: {}, _pestFreeZone: null };
    globalThis.Lighting = { ...old, daylight: () => 1 };
    assert.falsy(EnemySpawns.surfaceActive(scene, bat), 'by day it is away');
    globalThis.Lighting = { ...old, daylight: () => 0 };
    assert.truthy(EnemySpawns.surfaceActive(scene, bat), 'after dark it is out');
  } finally { globalThis.Lighting = old; }
});

test('barricade road: shared guards use the existing mode reserve', () => {
  const easy=SV.creatureRequestMembers({rule:'barricade'},'easy');
  const hard=SV.creatureRequestMembers({rule:'barricade'},'hard');
  assert.eq(easy.map(r=>r.kind).join(), 'spear_goblin,archer_goblin');
  assert.eq(JSON.stringify(hard),JSON.stringify(easy),'every mode builds the same shared bodies');
  const archer=easy.find(r=>r.kind==='archer_goblin');
  assert.truthy(archer._landEnemyReserve);
  assert.truthy(HabitatSpawns.reserveVisible({...archer,id:'barricade_archer'},Difficulty.PROFILES.easy), 'easy shows the whole reserve too');
  assert.truthy(HabitatSpawns.reserveVisible({...archer,id:'barricade_archer'},Difficulty.PROFILES.hard));
  assert.falsy(Lairs.STREET_TIER_GUARDS.barricade, 'no lair population');
  const { d, r, spawnOpts } = dressedVariants();
  const bars = d.wildplants.filter((w) => w.crop === 'barricade' && !w._streetScenery);
  const posts = d.creatureRequests.filter((L) => L.rule === 'barricade');
  assert.gt(bars.length, 0, 'the owned end stands a barricade');
  assert.eq(posts.length, bars.length, 'one guard post per barricade');
  for (const b of bars) {
    assert.truthy(posts.some((L) => L.sid === b.id), `the post keys off its barricade (${b.id})`);
  }
  // THE KERB BUFFER: the goblin's post is seated BACK, on the barricade's
  // side of the road, within FOE_SEAT_BACK_CELLS of it.
  for (const L of posts) {
    const ix = Math.floor(L.lx / (TILE_EDGE_M / CPE)), iy = Math.floor(L.ly / (TILE_EDGE_M / CPE));
    assert.falsy(inBuf(r, iy * CPE + ix), `${L.sid}: the post is outside the kerb buffer`);
    const b = bars.find((w) => w.id === L.sid);
    const bx = cellOf(b.x, TX), by = cellOf(b.y, TY);
    assert.truthy(Math.max(Math.abs(bx - ix), Math.abs(by - iy)) <= SV.FOE_SEAT_BACK_CELLS, 'close behind its barricade');
    assert.falsy(SV.crossesMajorBand(r.roadClass, CPE, bx, by, ix, iy), 'never across the band');
  }
  const entry = { grid: r.grid, cellsPerEdge: CPE, buildingShapes: [], _spawnOpts: spawnOpts,
    roadClass: r.roadClass, streetLairs: posts, creatures: [] };
  entry.creatures = streetResidents(entry,posts,new Set(),TX,TY);
  assert.gt(entry.creatures.length,0);
  assert.eq(entry.creatures[0].kind, 'spear_goblin');
  for (const g of entry.creatures) {
    assert.falsy(inBuf(r, cellOf(g.y, TY) * CPE + cellOf(g.x, TX)), `${g.id} stands outside the kerb buffer`);
  }
});

test('barricade support uses shared bodies with local mode visibility', () => {
  const previous = Difficulty.mode(), shared=[];
  try {
    for (const mode of ['easy', 'hard']) {
      Difficulty.setMode(mode);
      const { d, r, spawnOpts } = dressedVariants();
      const post = d.creatureRequests.find((L) => L.rule === 'barricade');
      const entry = { grid: r.grid, cellsPerEdge: CPE, buildingShapes: [], _spawnOpts: spawnOpts,
        roadClass: r.roadClass, streetLairs: [post], creatures: [] };
      entry.creatures = streetResidents(entry,[post],new Set(),TX,TY);
      shared.push(entry.creatures.map(c=>`${c.id}:${c.kind}:${!!c._landEnemyReserve}`).sort().join('|'));
      const visible=entry.creatures.filter(c=>HabitatSpawns.reserveVisible(c,Difficulty.get()));
      assert.eq(visible.map(c=>c.kind).sort().join(), 'archer_goblin,spear_goblin');
    }
    assert.eq(shared[0],shared[1],'difficulty cannot change shared barricade identities');
  } finally { Difficulty.setMode(previous); }
});

test('Passing tier: street dressing suppresses hazards and fast guard births', () => {
  const { r, spawnOpts } = dressedVariants();
  const gameplayTiers = new Uint8Array(CPE*CPE).fill(3);
  const opts = { ...spawnOpts, gameplayTiers, occupied: new Set() };
  const d = SV.dress({ index: r.streetIndex, tx: TX, ty: TY, N: CPE, tileEdgeM: TILE_EDGE_M,
    grid: r.grid, spawnOpts: opts });
  assert.eq(d.traps.length,0,'Passing has no traps');
  assert.eq(d.objects.filter(o=>SV.isSlowKind(o.kind)).length,0,'Passing has no tar or stakes');
  assert.eq(d.slowCells.size,0,'Passing has no slowing debris seats');
  const entry = { grid:r.grid, cellsPerEdge:CPE, buildingShapes:[], _spawnOpts:opts,
    gameplayTiers, roadClass:r.roadClass, streetLairs:d.lairs, creatures:[] };
  for(const post of d.creatureRequests) {
    const guards = streetResidents(entry,[post],new Set(),TX,TY);
    for(const guard of guards) assert.truthy(GameplayTiers.allowed(3,creatureSpawnClass(guard.kind)),
      guard.kind+' must be eligible in Passing');
  }
});

test('burned row: placed torches share the spawn gate and red lamps have twice the spacing', () => {
  assert.eq(SV.lampSpacingFor('burned', 100), 200);
  assert.eq(SV.VARIANT_BY_ID.burned.lampGlow, '#ff5a3c');
  const { d, r, before } = dressedVariants();
  const torches = d.objects.filter(o => o.kind === 'torch' && o._street === 'burned');
  assert.gt(torches.length, 4, 'several placed torches light the burned verge');
  assert.eq(JSON.stringify(torches), JSON.stringify(dressedVariants().d.objects.filter(o => o.kind === 'torch' && o._street === 'burned')));
  const cells = new Set();
  for (const o of d.objects) {
    const ix = cellOf(o.x, TX), iy = cellOf(o.y, TY), cell = iy*CPE+ix;
    assert.falsy(cells.has(cell), 'torches and debris never overlap');
    cells.add(cell);
    if (o.kind !== 'torch') continue;
    assert.eq(r.roadMask[cell], 0, 'torch stays off the roadway');
    assert.falsy(before.has(cell), 'preexisting occupants stay clear');
    assert.eq(o.id, WorldGen.cellId('torch_burned', TX, TY, ix, iy));
    assert.falsy(d.slowCells.has(cell), 'a torch is not slowing debris');
  }
  const blocked = withBarricadePaths(() => WorldGen.rasterizeTile(variantLayers(), CPE, TX, TY, TILE_EDGE_M));
  blocked.spawnWhy.fill(WorldGen.SPAWN_WHY.RESTRICTED);
  blocked.gameplayTiers.fill(GameplayTiers.EXCLUDED);
  const blockedResult = SV.dress({ index: blocked.streetIndex, tx: TX, ty: TY, N: CPE,
    tileEdgeM: TILE_EDGE_M, grid: blocked.grid,
    spawnOpts: { roadMask: blocked.roadMask, spawnWhy: blocked.spawnWhy, occupied: new Set() } });
  assert.eq(blockedResult.objects.filter(o => o.kind === 'torch').length, 0);
});

test('burned row: one fire slime per stretch, keyed on the street and the square', () => {
  assert.eq(SV.creatureRequestMembers({rule:'burned'}).length,1);
  assert.eq(SV.creatureRequestMembers({rule:'burned'}).map(r=>r.kind).join(),'fire_slime');
  assert.falsy(Lairs.STREET_TIER_GUARDS.burned, 'no lair population');
  const { d } = dressedVariants();
  const posts = d.creatureRequests.filter((L) => L.rule === 'burned');
  // The burned row runs down col 20 of tile (TX, TY): 8 squares of
  // BANDIT_STRETCH_UNITS, all inside this tile — one post each.
  const squares = EXTENT / SV.BANDIT_STRETCH_UNITS;
  assert.eq(posts.length, squares, `one per stretch (${posts.length})`);
  assert.eq(new Set(posts.map((L) => L.sid)).size, posts.length, 'distinct keys');
  const key = SV.streetKey(BURN, TX, TY);
  for (const L of posts) assert.truthy(L.sid.startsWith(`burned:${key}|`), 'keyed on the street');
  // Seated BACK: every fire slime's post is outside the kerb buffer.
  const { r } = dressedVariants();
  for (const L of posts) {
    const ix = Math.floor(L.lx / (TILE_EDGE_M / CPE)), iy = Math.floor(L.ly / (TILE_EDGE_M / CPE));
    assert.falsy(inBuf(r, iy * CPE + ix), `${L.sid}: outside the kerb buffer`);
    assert.eq(r.roadMask[iy * CPE + ix], 0, 'off the band');
  }
  // The same from a rebuild (no draws, no stored state).
  const again = dressedVariants().d.creatureRequests.filter((L) => L.rule === 'burned').map((L) => L.sid).join();
  assert.eq(again, posts.map((L) => L.sid).join(), 'generated, the same every build');
});

// ── Slow going ──────────────────────────────────────────────────────────
test('slow: tar or stakes underfoot cap the body at SLOW_BODY_M_S, and the cap lets go', () => {
  const app = SCENE_SRC;
  const lift = (sig) => {
    const s = app.indexOf('\n  ' + sig), e = app.indexOf('\n  }\n', s);
    assert.truthy(s > 0 && e > s, `found ${sig}`);
    return app.slice(s + 1, e + 4);
  };
  const num = (n) => parseFloat(app.match(new RegExp(`const ${n} = ([\\d.]+);`))[1]);
  const SLOW = num('SLOW_BODY_M_S');
  assert.truthy(SLOW < num('WALK_M_S'), 'slower than a walk');
  const clock = { t: 0, now() { return this.t; } };
  const M = new Function('WALK_M_S', 'DEBUG_SPEED_MUL', 'FOLLOW_RAMP_M', 'DETOUR_COMMIT_MS',
    'performance', 'steerSpeedMul', 'SLOW_BODY_M_S',
    `return {\n${lift('_followStep(dt, capMS) {')},\n${lift('_bodyHold() {')}\n};`)(
    num('WALK_M_S'), num('DEBUG_SPEED_MUL'), num('FOLLOW_RAMP_M'), num('DETOUR_COMMIT_MS'),
    clock, () => 1, SLOW);
  const body = () => Object.assign({
    cellM: 7, feetOffsetM: 0, startWorldM: { x: 0, y: 0 },
    playerM: { x: 0, y: 0 }, _targetM: { x: 100, y: 0 },
    compassDeg: 0, _followPaused: false, _stickHeading: null,
    _busyWheel: () => null, _stickPushed: () => false, _walkRelics: () => [],
    _playDirected() {}, _startAutoMine() {}, _detourDir: () => null, _cellBlocked: () => false,
  }, M);
  const step = (s, secs) => {
    for (let i = 0; i < secs * 30; i++) {
      clock.t += 1000 / 30;
      const h = s._bodyHold();
      if (!h.blocked) s._followStep(1 / 30, h.capMS);
    }
  };
  const free = body(); step(free, 2);
  const slowed = body(); slowed._slowHere = 'tar'; step(slowed, 2);
  assert.inRange(slowed.playerM.x, SLOW * 2 - 0.1, SLOW * 2 + 0.1, 'on tar the body covers SLOW_BODY_M_S a second');
  assert.gt(free.playerM.x, slowed.playerM.x * 3, 'a free body chasing the same fix is far ahead');
  slowed._slowHere = null;
  const x0 = slowed.playerM.x; step(slowed, 1);
  assert.gt(slowed.playerM.x - x0, SLOW * 3, 'off the patch it catches up on the ordinary ramp');
  // One gate: the pin still wins over the slow.
  const pinned = body(); pinned._slowHere = 'stakes'; pinned.save = { conditions: { pinned: { remainingMs: 5000 } } };
  assert.truthy(pinned._bodyHold().blocked && pinned._bodyHold().capMS == null, 'a pinned body is held, not capped');
  assert.truthy(SV.isSlowKind('tar') && SV.isSlowKind('stakes') && !SV.isSlowKind('waystone'),
    'the slow props are one table');
});

test('slow: the feet cell is read off playerToWorldCell, and the first contact flashes', () => {
  const src = SCENE_SRC.slice(SCENE_SRC.indexOf('\n  _tickStreetFeet() {'),
    SCENE_SRC.indexOf('\n  _bodyHold() {'));
  assert.truthy(/this\.playerToWorldCell\(\)/.test(src), 'the FEET, never the camera anchor');
  assert.truthy(/entry\.slowCells\.get\(i\)/.test(src), 'the dressing\'s slow cells');
  for (const m of src.matchAll(/say\('([^']+)'/g)) {
    assert.truthy(m[1].length <= MAP_MSG_MAX, `"${m[1]}" fits the map`);
  }
  for (const row of [...SV.STREET_VARIANTS, SV.BANDIT_STORY]) {
    assert.truthy(row.flash.length <= MAP_MSG_MAX, `${row.story} flash fits the map`);
    assert.truthy(/^street_/.test(row.story), `${row.story} is a street story stem`);
  }
});

test('street sight: a told variant entering the lit radius pops its map line once, at its nearest lit cell', () => {
  const start = SCENE_SRC.indexOf('\n  _tickStreetSight() {');
  const body = SCENE_SRC.slice(SCENE_SRC.indexOf('{', start) + 1, SCENE_SRC.indexOf('\n  }\n', start));
  const tick = new Function('reachRadiusM', 'playerReachCell', 'cellInReach', 'absCellToTile', 'WorldGen', 'StreetVariants', 'STREET_FLASH_GAP_MS', body);
  const row = SV.VARIANT_BY_ID.snare, N = 32, marks = new Uint8Array(N * N);
  const entry = { _spawned: true, streetMarks: marks };
  const WG = { tileKey: () => 'k', tileCache: new Map([['k', entry]]) };
  const scene = { cellM: 7, save: { storySeen: {} }, at: { cellIX: 10, cellIY: 10 }, pops: [],
    flashAtCell(text, ix, iy) { this.pops.push({ text, ix, iy }); } };
  const reach = 2.5 * 7 + 1;
  const inReach = (sc, ix, iy) => Math.hypot(ix - sc.at.cellIX, iy - sc.at.cellIY) * 7 <= reach;
  const toTile = (sc, ix, iy, o) => Object.assign(o, { tx: 0, ty: 0, ix, iy, n: N });
  const run = () => tick.call(scene, () => reach, (sc) => sc.at, inReach, toTile, WG, SV, 60000);
  for (let x = 0; x < N; x++) marks[14 * N + x] = row.code;   // a snare street along row 14
  run(); assert.eq(scene.pops.length, 0, 'out of reach');
  scene.at = { cellIX: 10, cellIY: 12 }; run();
  assert.eq(scene.pops.length, 0, 'an untold variant waits for the feet\'s story');
  scene.save.storySeen[row.story] = 1; scene.at = { cellIX: 10, cellIY: 10 }; run();
  scene.at = { cellIX: 10, cellIY: 12 }; run();
  assert.eq(scene.pops.length, 1, 'a told one pops as it comes into the light');
  assert.eq(scene.pops[0].text, row.flash);
  assert.eq(scene.pops[0].ix, 10); assert.eq(scene.pops[0].iy, 14);
  scene.at = { cellIX: 11, cellIY: 12 }; run();
  assert.eq(scene.pops.length, 1, 'walking along it in the light does not repeat');
  scene.at = { cellIX: 11, cellIY: 10 }; run(); scene.at = { cellIX: 11, cellIY: 12 }; run();
  assert.eq(scene.pops.length, 1, 'back within the street gap stays quiet');
  assert.truthy(/this\._tickStreetSight\(\)/.test(SCENE_SRC.slice(SCENE_SRC.indexOf('\n  _tickStreetFeet() {'))), 'read on every feet-cell change');
});

// ── One end piece per street per tile (Sep 2026) ───────────────────────────
// A path arrives cut into many short lines. The ends are pooled by street key and ONE seats per (street, tile): the end
// whose hash endPick is lowest and that seats. Pilgrim fragments share a puzzle set.
const PILG = nameWhere((n, k) => SV.variantFor(k, n, 'minor') === 'pilgrim', 'Chapel Walk');
function piecewiseLayers() {
  // The barricade road down col 40 in FOUR pieces, the pilgrim way along
  // row 20 in THREE — every cut an owned end.
  const cuts = (a, b, n, at) => {
    const out = [];
    for (let k = 0; k < n; k++) {
      const p0 = Math.round(a + (b - a) * k / n), p1 = Math.round(a + (b - a) * (k + 1) / n);
      out.push(pts(at === 'col' ? [[40, p0], [40, p1]] : [[p0, 20], [p1, 20]]));
    }
    return out;
  };
  const barr = cuts(4, CPE - 5, 4, 'col'), pilg = cuts(4, CPE - 5, 3, 'row');
  return [
    { name: 'landcover', features: [{ type: 3, tags: { class: 'meadow' }, geom: [wholeTile()] }] },
    { name: 'transportation', extent: EXTENT, features: [
      ...barr.map((g) => ({ type: 2, tags: { class: 'path' }, geom: [g] })),
      ...pilg.map((g) => ({ type: 2, tags: { class: 'minor' }, geom: [g] })),
    ] },
    { name: 'transportation_name', extent: EXTENT, features: [
      ...barr.map((g) => ({ type: 2, tags: { name: BARR }, geom: [g] })),
      ...pilg.map((g) => ({ type: 2, tags: { name: PILG }, geom: [g] })),
    ] },
  ];
}
test('barricade + pilgrim: fragmented streets share one barricade and one scattered waystone set', () => {
  const r = withBarricadePaths(() => WorldGen.rasterizeTile(piecewiseLayers(), CPE, TX, TY, TILE_EDGE_M));
  const lines = r.streetIndex.lines;
  assert.eq(lines.filter((l) => l.variant === 'barricade').length, 4, 'four barricade pieces');
  assert.eq(lines.filter((l) => l.variant === 'pilgrim').length, 3, 'three pilgrim pieces');
  const { d } = dressed(r);
  const bars = d.wildplants.filter((w) => w.crop === 'barricade' && !w._streetScenery);
  const ways = d.objects.filter((o) => o.kind === 'waystone');
  assert.eq(bars.length, 1, 'one barricade for the street in this tile');
  assert.eq(d.creatureRequests.filter((L) => L.rule === 'barricade').length, 1, 'and one goblin');
  assert.truthy(ways.length >= 3 && ways.length <= 6, 'three to six stones for this pilgrim way');
  assert.eq(new Set(ways.map(o => o.waystoneSet)).size, 1, 'fragments share one puzzle');
  assert.truthy(ways.every(o => o.waystoneCount === ways.length), 'actual set count travels with every stone');
  assert.eq(new Set(ways.map(o => o.id)).size, ways.length, 'distinct occupied cells');
  const owner = SV.variantOwner(r.streetIndex, CPE, SV.VERGE_MAX_CELLS);
  assert.truthy(ways.every(o => owner(cellOf(o.x, TX), cellOf(o.y, TY)) === 'pilgrim'),
    'all stones stay in the painted influence');
  // Deterministic, and off a hash of the street + the end's GLOBAL point.
  const again = dressed(withBarricadePaths(() => WorldGen.rasterizeTile(piecewiseLayers(), CPE, TX, TY, TILE_EDGE_M))).d;
  assert.eq(JSON.stringify(again.objects.filter(o => o.kind === 'waystone')), JSON.stringify(ways), 'stable puzzle across rebuilds');
  assert.eq(again.wildplants.filter((w) => w.crop === 'barricade' && !w._streetScenery)[0].id, bars[0].id, 'the same end every build');
  assert.truthy(/hash01\(`end\|\$\{grp\.v\}\|\$\{grp\.key\}\|\$\{gk\}`\)/.test(ALL_SRC['street_variants.js']),
    'the pick hashes variant, street key and the global end point');
});

test('Pilgrim waystones scatter within influence and choose a complete fallback when blocked', () => {
  const build = (occupied = [], reverse = false, duplicate = false, split = false) => {
    const f = vergeFixture('pilgrim'), rec = f.index.dressingLines[0];
    if (reverse) rec.line = rec.line.slice().reverse();
    if (duplicate) f.index.dressingLines.push({ ...rec, line: rec.line.slice().reverse() });
    if (split) f.index.dressingLines = [{ ...rec, line: [rec.line[0], { x: 5.3, y: 6.5 }] },
      { ...rec, line: [{ x: 5.3, y: 6.5 }, rec.line[1]] }];
    return SV.dress({ ...f, tx: 0, ty: 0, tileEdgeM: f.N * 7,
      spawnOpts: { roadMask: f.roadMask, spawnWhy: f.spawnWhy, occupied: new Set(occupied) } });
  };
  const ways = result => result.objects.filter(o => o.kind === 'waystone');
  const tidy = stones => {
    assert.inRange(stones.length, 3, 6, 'one complete puzzle');
    const owner = SV.variantOwner(vergeFixture('pilgrim').index, 12, SV.VERGE_MAX_CELLS);
    assert.truthy(stones.every(o => owner(Math.floor(o.x / 7), Math.floor(o.y / 7)) === 'pilgrim'),
      'every stone stays inside the painted influence');
    assert.truthy(stones.every((o, i) => stones.slice(i + 1).every(p => Math.hypot(o.x - p.x, o.y - p.y) >= 14)),
      'stones have at least two cells of separation');
    assert.truthy(stones.every(o => o.waystoneCount === stones.length), 'reported count matches the complete set');
  };
  const result = build(), original = ways(result);
  tidy(original);
  assert.gt(new Set(original.map(o => o.y)).size, 1, 'scatter uses several verge rows');
  assert.eq(result.wildplants.length, 0, 'no rubble or bowl scatter');
  const blocked = original[Math.floor(original.length / 2)];
  const next = ways(build([Math.floor(blocked.y / 7) * 12 + Math.floor(blocked.x / 7)]));
  tidy(next);
  assert.falsy(next.some(o => o.id === blocked.id), 'blocked cells stay empty');
  assert.eq(JSON.stringify(ways(build())), JSON.stringify(original), 'repeat generation is stable');
  assert.eq(JSON.stringify(ways(build([], true))), JSON.stringify(original), 'line reversal retains the scatter');
  assert.eq(JSON.stringify(ways(build([], false, true))), JSON.stringify(original), 'duplicate fragments retain one set');
  assert.eq(JSON.stringify(ways(build([], false, false, true))), JSON.stringify(original), 'splitting geometry retains the scatter');
});

test('pilgrim sets: insufficient safe seats create no stones or partial occupancy', () => {
  const r = withBarricadePaths(() => WorldGen.rasterizeTile(piecewiseLayers(), CPE, TX, TY, TILE_EDGE_M));
  const baseline = dressed(r).d.objects.filter(o => o.kind === 'waystone');
  const free = new Set(baseline.slice(0, 2).map(o => cellOf(o.y, TY) * CPE + cellOf(o.x, TX)));
  const occupied = new Set(Array.from({ length: CPE * CPE }, (_, i) => i).filter(i => !free.has(i)));
  const countBefore = occupied.size;
  const d = SV.dress({ index: { ...r.streetIndex,
    lines: r.streetIndex.lines.filter(l => l.variant === 'pilgrim'),
    dressingLines: r.streetIndex.dressingLines?.filter(l => l.variant === 'pilgrim'),
    hoardPois: [], vehicleLines: [] },
    tx: TX, ty: TY, N: CPE, tileEdgeM: TILE_EDGE_M, grid: r.grid,
    spawnOpts: { roadMask: r.roadMask, occupied, pois: [] } });
  assert.eq(d.objects.filter(o => o.kind === 'waystone').length, 0, 'two legal seats cannot form a set');
  assert.eq(occupied.size, countBefore + d.objects.filter(o => o.cache || ['roadsign', 'grove_shrine'].includes(o.kind)).length,
    'only independent signs, shrines and caches claim seats when the puzzle is rejected');
});

test('short street dressing: fixed timber species with mixed orchard rows and an ordered tree life cycle', () => {
  for (const v of ['orchard', 'overgrown']) {
    const name = nameWhere((n, k) => SV.variantFor(k, n, 'minor') === v, v);
    const line = pts([[2, 30], [60, 30]]);
    const ls = [
      { name: 'landcover', features: [{ type: 3, tags: { class: 'meadow' }, geom: [wholeTile()] }] },
      { name: 'transportation', extent: EXTENT, features: [{ type: 2, tags: { class: 'minor' }, geom: [line] }] },
      { name: 'transportation_name', features: [{ type: 2, tags: { name }, geom: [line] }] },
    ];
    const r = WorldGen.rasterizeTile(ls, CPE, TX, TY, TILE_EDGE_M);
    const d = dressed(r).d;
    const trees = d.objects.filter(o => o._street === v && /^(tree_og|tree_lane|ft_lane)_/.test(o.id));
    assert.gt(trees.length, 15, v + ' dresses the full short street');
    const timber = trees.filter(o => o.kind === 'tree');
    assert.truthy(timber.every(o => o.treeSpeciesFixed === true && o.species === SV.VARIANT_BY_ID[v].treeSpecies),
      'the variant owns every timber tree species');
    if (v === 'orchard') {
      const apples = trees.filter(o => o.kind === 'fruittree');
      assert.truthy(apples.every(o => o.species === WorldGen.fruitTreeSpecies(WorldGen.cellHash(TX, TY, cellOf(o.x, TX), cellOf(o.y, TY)), undefined, SV.VARIANT_BY_ID.orchard.rareFruitSpecies)));
      const maples = trees.filter(o => o.kind === 'tree' && o.species === 'maple');
      assert.lte(Math.abs(apples.length - maples.length), trees.length % 2 + d.objects.filter(o => o.kind === 'roadsign').length,
        'alternating species stay balanced but for an odd row and occupied sign seats');
      assert.eq(apples.length + maples.length, trees.length, 'only fruit trees and maples');
      assert.truthy(maples.every(o => treeGrowthStage(o) === 3), 'deciduous trees are mature');
      assert.eq(new Set(trees.map(o => o.id)).size, trees.length, 'tree identities remain distinct');
      assert.truthy(trees.some((o) => cellOf(o.y, TY) < 30) && trees.some((o) => cellOf(o.y, TY) > 30), 'both verges');
    } else {
      const stage = o => o.kind === 'tree_stump' ? 4 : o._objectArt === 'dead_tree' ? 3 : o.variant - 1;
      assert.eq([...new Set(trees.map(stage))].join(), '0,1,2,3,4', 'seedlings, young pines, large pines, dead trees, then stumps');
      assert.truthy(trees.every((o, i) => i === 0 || stage(o) >= stage(trees[i - 1])), 'life-cycle stages stay in order');
      assert.truthy(timber.every(o => o.species === 'pine'), 'overgrown timber retains its pine species');
      assert.truthy(trees.filter(o => o.kind === 'tree_stump').every(o => o._streetArt === 'stump'), 'stumps use the approved art');
      assert.eq(new Set(trees.map(o => cellOf(o.y, TY))).size, 1, 'one aligned verge row');
      assert.falsy(d.objects.some(o => o._street === v && o.kind === 'mineralrock'), 'no roadside rocks');
      assert.eq(d.objects.filter(o => o._street === v && ['tree', 'tree_stump'].includes(o.kind)).length, trees.length,
        'no extra trees or scattered stumps');
    }
  }
});

function indexOfLines(lines, name = HEDGE, tx = TX, ty = TY, mvtToM = 1) {
  return SV.buildIndex([
    { name: 'transportation', extent: EXTENT, features: lines.map(line => ({ type: 2, tags: { class: 'minor' }, geom: [line] })) },
    { name: 'transportation_name', extent: EXTENT, features: name ? lines.map(line => ({ type: 2, tags: { name }, geom: [line] })) : [] },
  ], tx, ty, mvtToM);
}
const specialLines = index => index.dressingLines.filter(r => !r.baselineGap);
const themeGeometry = index => JSON.stringify(index.dressingLines.map(r => ({ key: r.key, variant: r.variant, line: r.line, patch: r.patch })));

function pathIndex(features) {
  return SV.buildIndex([{ name: 'transportation', extent: EXTENT, features:
    features.map(f => ({ type: 2, tags: { class: 'path' }, ...f })) }], TX, TY, 1);
}
const pathSectionGeometry = index => JSON.stringify(index.pathSections.map(rec => ({
  key: rec.key, line: rec.line, variant: rec.variant, segmentLengthM: rec.segmentLengthM,
})));

test('path sections: geographic scenic majority overrides selection without fragmenting the section', () => {
  const index = pathIndex([{ id: 8, geom: [[{x:100,y:100},{x:220,y:100}]] }]);
  assert.eq(index.pathSections.length, 1);
  const section = index.pathSections[0];
  section.variant = 'lantern';
  SV.syncPathVariants(index);
  const rec = index.lines[0], originalKey = section.key;
  const classify = length => {
    const scenic = { lines: new Map([[rec.lineKey, [[0,length,'shore']]]]) };
    for (const _ of SV.applyPathScenicSteps(index, scenic)) {}
  };
  classify(50);
  assert.eq(section.variant, 'lantern', 'minority scenery retains the chosen path theme');
  classify(80);
  assert.eq(section.variant, 'promenade', 'majority shore scenery chooses the light coastal path');
  assert.eq(index.pathSections.length, 1);
  assert.eq(section.key, originalKey);
  assert.truthy(rec.variantSegments.every(part => part.variant === 'promenade'),
    'rendered source intervals inherit the whole-section geographic choice');
});

test('path sections: source endpoints guide assignment and reversed duplicates are stable', () => {
  const a = {x:100,y:100}, b = {x:400,y:100}, c = {x:750,y:100};
  const whole = pathIndex([{ id: 10, geom: [[a,c]] }]);
  const split = pathIndex([{ id: 12, geom: [[c,b]] }, { id: 11, geom: [[b,a]] }, { id: 12, geom: [[b,c]] }]);
  assert.gt(whole.pathSections.length, 1, 'long source spans gain inferred splits');
  assert.truthy(split.pathSections.some(rec => rec.line.some(p => p.x === b.x)),
    'a well-spaced source endpoint remains available as a boundary');
  assert.eq(pathSectionGeometry(split), pathSectionGeometry(pathIndex([{id:11,geom:[[a,b]]},{id:12,geom:[[b,c]]}])));
  assert.gt(split.pathSections.length, 0);
  assert.eq(split.pathSections.reduce((sum,rec) => sum + rec.segmentLengthM, 0), 650, 'duplicate source lines add no length');
  assert.eq([...new Set(split.pathSections.flatMap(rec => rec.featureIds))].sort().join(), '11,12',
    'joined sections retain identifiers of their contributing features');
  assert.truthy(split.lines.every(rec => rec.size === 'path' && Array.isArray(rec.variantSegments)),
    'source fragments keep section intervals for rasterization');
});

test('path sections: adding an earlier fork preserves downstream boundary identities', () => {
  const features = [
    {id:1,geom:[[{x:100,y:100},{x:1300,y:100}]]},
    {id:2,geom:[[{x:700,y:100},{x:700,y:180}]]},
  ];
  const before = pathIndex(features);
  const after = pathIndex([...features, {id:3,geom:[[{x:200,y:100},{x:200,y:180}]]}]);
  const downstream = index => index.pathSections.filter(rec =>
    rec.line.every(p => p.x >= 700 && p.y === 100));
  assert.gt(after.pathSections.length, before.pathSections.length, 'the new fork adds earlier boundaries');
  assert.gt(downstream(before).length, 0, 'there are downstream sections to compare');
  assert.eq(JSON.stringify(downstream(after).map(rec => [rec.key, rec.variant, rec.line])),
    JSON.stringify(downstream(before).map(rec => [rec.key, rec.variant, rec.line])),
    'an earlier split cannot renumber or reroll unchanged downstream sections');
});

test('path sections: a branch preserves the straight route and is stable under source ordering', () => {
  const a={x:100,y:100}, b={x:500,y:100}, c={x:900,y:100}, d={x:500,y:400};
  const features=[{id:1,geom:[[a,b]]},{id:2,geom:[[b,c]]},{id:3,geom:[[b,d]]}];
  const index=pathIndex(features);
  const reversed=pathIndex(features.slice().reverse().map(f=>({...f,geom:f.geom.map(line=>line.slice().reverse())})));
  assert.eq(pathSectionGeometry(index),pathSectionGeometry(reversed));
  assert.inRange(index.pathSections.reduce((sum,rec)=>sum+rec.segmentLengthM,0),1099.999999,1100.000001);
  assert.truthy(index.pathSections.every(rec=>rec.line.every(p=>p.y===100)||rec.line.every(p=>p.x===500)),
    'the branch never turns the straight route into a bent assignment');
});

test('path sections: an interior T junction matches an explicit vertex without bending the through route', () => {
  const a={x:100,y:100}, b={x:1200,y:100}, c={x:2300,y:100}, d={x:1200,y:700};
  const implicit=pathIndex([{id:1,geom:[[a,c]]},{id:2,geom:[[b,d]]}]);
  const explicit=pathIndex([{id:2,geom:[[d,b]]},{id:1,geom:[[c,b,a]]}]);
  assert.eq(pathSectionGeometry(implicit),pathSectionGeometry(explicit),
    'an endpoint on a segment interior connects identically to an authored vertex');
  assert.inRange(implicit.pathSections.reduce((sum,rec)=>sum+rec.segmentLengthM,0),2799.999999,2800.000001);
  for(const rec of implicit.pathSections) {
    assert.gt(rec.segmentLengthM,0);
    assert.truthy(rec.line.every(p=>p.y===100)||rec.line.every(p=>p.x===1200),
      'the straight through route never turns into the side branch');
  }
});

test('path sections: a closed loop has an inferred seam, not a trail end', () => {
  const line = [{x:100,y:100},{x:400,y:100},{x:400,y:400},{x:100,y:400},{x:100,y:100}];
  const index = pathIndex([{id:46,geom:[line]}]);
  const reversed = pathIndex([{id:46,geom:[line.slice().reverse()]}]);
  assert.eq(pathSectionGeometry(index), pathSectionGeometry(reversed), 'loop cuts are direction independent');
  assert.inRange(index.pathSections.reduce((sum,rec) => sum + rec.segmentLengthM, 0),1199.999999,1200.000001);
  assert.truthy(index.pathSections.every(rec => rec.segmentLengthM <= 500), 'loop sections obey the length limit');
  const boundaries = index.pathSections.flatMap(rec => [
    {reason:rec.startReason,inferred:rec.startInferred},
    {reason:rec.endReason,inferred:rec.endInferred},
  ]);
  assert.eq(boundaries.filter(p => p.reason === 'Loop seam').length, 2, 'both sides identify the loop seam');
  assert.truthy(boundaries.filter(p => p.reason === 'Loop seam').every(p => p.inferred), 'the seam is inferred');
  assert.truthy(boundaries.every(p => p.reason !== 'Path end'), 'closed loops have no true trail ends');
});

test('path sections: disconnected lines and different bridge levels stay separate', () => {
  const index = pathIndex([
    { id: 31, geom: [[{x:100,y:100},{x:400,y:100}]] },
    { id: 32, tags: {class:'path',layer:1,brunnel:'bridge'}, geom: [[{x:400,y:100},{x:700,y:100}]] },
    { id: 31, geom: [[{x:100,y:600},{x:400,y:600}]] },
  ]);
  assert.eq(index.pathSections.length, 3, 'neither an identifier nor a projected endpoint joins disconnected levels');
  assert.truthy(index.pathSections.every(rec => rec.featureIds.length === 1 && rec.segmentLengthM === 300));
});

test('path sections: long uniform spans balance length and preserve all geometry', () => {
  for (const length of [179, 180, 1000, 1001, 2199, 3500]) {
    const index = pathIndex([{id:44,geom:[[{x:100,y:100},{x:100+length,y:100}]]}]);
    const sections = index.pathSections;
    if (length <= 180) assert.eq(sections.length, 1, 'short true-end spans survive');
    else assert.inRange(length / sections.length, 250, 380, 'uniform spans average near 300 m');
    assert.inRange(sections.reduce((sum,rec) => sum + rec.segmentLengthM, 0), length-1e-6, length+1e-6,
      'all path length is assigned to sections');
    for (const rec of sections) {
      assert.inRange(rec.segmentLengthM, Math.min(length,180)-1e-6, 550+1e-6);
      assert.inRange(Streets.lineLengthM(rec.line,1), rec.segmentLengthM-1e-6, rec.segmentLengthM+1e-6);
    }
    const reversed = pathIndex([{id:44,geom:[[{x:100+length,y:100},{x:100,y:100}]]}]);
    assert.eq(pathSectionGeometry(index), pathSectionGeometry(reversed), 'inferred cuts are direction independent');
  }
});

function pathIndexWithContext(contextAt) {
  const index = pathIndex([{id:45,geom:[[{x:100,y:100},{x:900,y:100}]]}]);
  for (const _ of SV.buildPathSectionsSteps(index, TX, TY, 1, contextAt)) {}
  return index;
}

test('path sections: a sustained affinity transition attracts a nearby split', () => {
  const index = pathIndexWithContext(p => p.x < 400 ? {woodland:1} : {coastal:1});
  const boundaries = index.pathSections.flatMap(rec => [rec.line[0], rec.line[rec.line.length-1]]);
  assert.truthy(boundaries.some(p => Math.abs(p.x-400) <= 20),
    'a sustained woodland-to-coast transition near 300 m gets a boundary');
  assert.truthy(index.pathSections.every(rec => rec.segmentLengthM >= 180 && rec.segmentLengthM <= 500));
  const before = pathSectionGeometry(index);
  const dressingCount = index.dressingLines.length;
  for (const _ of SV.buildPathSectionsSteps(index, TX, TY, 1,
    p => p.x < 400 ? {woodland:1} : {coastal:1})) {}
  assert.eq(pathSectionGeometry(index), before, 'rebuilding affinity sections is deterministic');
  assert.eq(index.dressingLines.length, dressingCount, 'rebuilding does not duplicate path dressing');
});

test('path sections: a brief affinity patch does not create a transition split', () => {
  const plain = pathIndexWithContext(() => ({woodland:1}));
  const patch = pathIndexWithContext(p => p.x >= 390 && p.x < 410 ? {coastal:1} : {woodland:1});
  assert.eq(pathSectionGeometry(patch), pathSectionGeometry(plain),
    'a 20 m terrain patch is too brief to redirect boundaries');
});

test('path sections: tiny junction approaches merge without dropping branches or joining gaps', () => {
  const features = [
    {id: 51, geom: [[{x:100,y:100},{x:900,y:100}]]},
    {id: 52, geom: [[{x:110,y:100},{x:110,y:125}]]},
    {id: 53, geom: [[{x:120,y:100},{x:120,y:125}]]},
    {id: 54, geom: [[{x:890,y:100},{x:890,y:125}]]},
  ];
  const index = pathIndex(features);
  const through = index.pathSections.filter(r => r.line.every(p => p.y === 100));
  assert.truthy(through.every(r => r.segmentLengthM >= SV.PATH_SECTION_MIN_M),
    '10 m approaches and the gap between close forks belong to longer through sections');
  assert.inRange(index.pathSections.reduce((n,r)=>n+r.segmentLengthM,0),874.999,875.001,
    'merging preserves every metre of the main path and all three branches');
  assert.eq(index.pathSections.filter(r => Math.abs(r.segmentLengthM-25)<1e-6).length,3,
    'actual short dead ends remain separate');
  assert.eq(pathSectionGeometry(index), pathSectionGeometry(pathIndex(features.slice().reverse()
    .map(f=>({...f,geom:[f.geom[0].slice().reverse()]})))), 'source direction and ordering cannot change merges');
  const separate = pathIndex([
    {id:61,geom:[[{x:100,y:100},{x:120,y:100}]]},
    {id:62,geom:[[{x:121,y:100},{x:500,y:100}]]},
  ]);
  assert.truthy(separate.pathSections.some(r=>r.segmentLengthM===20), 'a one-metre gap is never bridged');
});

test('path sections: close optional endpoints are thinned deterministically and forks stay short', () => {
  const xs=[100,350,400,450,700,950];
  const features=xs.slice(1).map((x,i)=>({id:i+1,geom:[[{x:xs[i],y:100},{x,y:100}]]}));
  const index=pathIndex(features);
  assert.eq(pathSectionGeometry(index),pathSectionGeometry(pathIndex(features.slice().reverse().map(f=>({...f,geom:[f.geom[0].slice().reverse()]})))));
  assert.truthy(index.pathSections.length < features.length, 'close boundaries are removed');
  assert.truthy(index.pathSections.every(r=>r.segmentLengthM>=180-1e-6));
  assert.inRange(index.pathSections.reduce((n,r)=>n+r.segmentLengthM,0),849.999,850.001);
  const fork=pathIndex([{id:1,geom:[[{x:100,y:100},{x:900,y:100}]]},
    {id:2,geom:[[{x:200,y:100},{x:200,y:180}]]}]);
  assert.gt(fork.pathSections.length,3, 'fork and length boundaries both split the through path');
  assert.truthy(fork.pathSections.some(r=>Math.abs(r.segmentLengthM-80)<1e-6), 'short branch survives');
  assert.truthy(fork.pathSections.some(r=>Math.abs(r.segmentLengthM-100)<1e-6), 'short approach to fork survives');
});

test('street themes: 40% of all minor keys, with name bias only selecting identity', () => {
  let plain = 0, named = 0, golden = 0, namedGolden = 0;
  const n = 40000;
  for (let i = 0; i < n; i++) {
    const key = `road eligibility ${i}|0,0`;
    const a = SV.variantFor(key, null, 'minor');
    const b = SV.variantFor(key, 'Cherry Church Golden Lane', 'minor');
    plain += !SV.VARIANT_BY_ID[a]?.baseline; named += !SV.VARIANT_BY_ID[b]?.baseline; golden += a === 'golden'; namedGolden += b === 'golden';
    assert.eq(!!a, !!b, 'names cannot change eligibility');
  }
  assert.inRange(plain / n, .39, .41, '40% overall');
  assert.eq(named, plain);
  assert.eq(golden, 0, 'Golden Road no longer rolls on minor roads');
  assert.eq(golden, namedGolden, 'name nudges cannot inflate the rare coin-road share');
});

test('street themes: exactly 500m, reversed duplicates and feature cuts keep identical dressing paths', () => {
  const a = { x: 100, y: 100 }, b = { x: 350, y: 100 }, c = { x: 600, y: 100 };
  const whole = indexOfLines([[a, c]]);
  const split = indexOfLines([[c, b], [a, b], [b, c]]);
  assert.eq(themeGeometry(whole), themeGeometry(split));
  assert.truthy(split.lines.every(r => r.variant === 'hedgerow' && r.streetLengthM === 500));
  assert.eq(split.dressingLines[0].patch, null, 'a complete compact road needs no artificial gaps');
  assert.eq(themeGeometry(indexOfLines([[a, c]], null)), themeGeometry(indexOfLines([[c, b], [b, a]], null)),
    'anonymous joined geometry is stable too');
});

const patchKey = (px, py) => `${TX * EXTENT + px},${TY * EXTENT + py}`;
const rowSquares = [0, 1024, 2048, 3072];
const LONG_HEDGE = nameWhere((n, k) => SV.variantFor(k, n, 'minor') === 'hedgerow', 'Long Hedge Road');

test('street themes: long and clipped roads wear their theme in sections, with plain gaps between', () => {
  const a = { x: -50, y: 100 }, b = { x: 1800, y: 100 }, c = { x: 4146, y: 100 };
  const whole = indexOfLines([[a, c]], LONG_HEDGE), split = indexOfLines([[c, b], [b, a]], LONG_HEDGE);
  assert.eq(themeGeometry(whole), themeGeometry(split), 'cuts and direction do not change theme geometry');
  const themedSquares = rowSquares;
  assert.eq(specialLines(whole).map(r => r.patch).sort().join(';'), themedSquares.map(px => patchKey(px, 0)).sort().join(';'),
    'exactly the themed squares carry a section, each once');
  const patches = new Map();
  for (const rec of specialLines(whole)) {
    assert.eq(rec.variant, 'hedgerow');
    patches.set(rec.patch, (patches.get(rec.patch) || 0) + Streets.lineLengthM(rec.line, 1));
    for (const p of rec.line) assert.inRange(p.x % SV.LONG_PATCH_UNITS,
      SV.LONG_PATCH_UNITS * .3 - 1e-6, SV.LONG_PATCH_UNITS * .7 + 1e-6);
  }
  for (const length of patches.values()) assert.inRange(length, SV.MIN_VARIANT_LENGTH_M, SV.MAX_VARIANT_LENGTH_M, 'a section is between the min and the cap');
  const parts = SV.lineParts(whole.lines[0], 1);
  assert.gt(parts.filter(p => SV.VARIANT_BY_ID[p.variant]?.baseline && p.b - p.a >= SV.MIN_VARIANT_LENGTH_M).length, 1,
    'plain intervals visibly separate themes');
  assert.truthy(SV.VARIANT_BY_ID[SV.variantAt(whole.lines[0], 1024 + 50, 1)]?.baseline, 'lattice boundary has an ordinary variant');
  for (const [line, squares] of [
    [[{x:-50,y:512},{x:4146,y:512}], rowSquares.map(px => patchKey(px, 0))],
    [[{x:512,y:-50},{x:512,y:4146}], rowSquares.map(py => patchKey(0, py))],
  ]) {
    const aligned = indexOfLines([line], LONG_HEDGE);
    const want = squares;
    assert.eq(specialLines(aligned).map(r => r.patch).sort().join(';'), want.sort().join(';'),
      'a road following a patch boundary belongs to each themed patch exactly once');
  }
  const next = indexOfLines([[{x:-50,y:100},{x:4146,y:100}]], LONG_HEDGE, TX + 1);
  assert.truthy(specialLines(next).every(r => r.variant === 'hedgerow'), 'named road keeps its identity across the tile seam');
});

test('street themes: each bounded road themes 40% of in-tile arclength', () => {
  const roads = [
    [{x:0,y:100},{x:4096,y:100}],
    [{x:1024,y:0},{x:1024,y:4096}],
    [{x:0,y:0},{x:4096,y:4096}],
    [{x:100,y:100},{x:900,y:100}],
    [{x:100,y:100},{x:450,y:100},{x:450,y:450},{x:100,y:450}],
  ];
  for (const line of roads) for (const scale of [.4, .7]) {
    if (line[0].x > 0 && line[0].y > 0 && Streets.lineLengthM(line, scale) <= 500) continue;
    const index = indexOfLines([line], LONG_HEDGE, TX, TY, scale);
    const themed = specialLines(index).reduce((sum, rec) => sum + Streets.lineLengthM(rec.line, scale), 0);
    assert.inRange(themed / Streets.lineLengthM(line, scale), .399999, .400001,
      'coverage follows road length regardless of direction, bends or tile scale');
    assert.truthy(SV.lineParts(index.lines[0], scale).every(p => p.variant), 'every road interval has a variant');
    assert.inRange(index.dressingLines.reduce((sum, rec) => sum + Streets.lineLengthM(rec.line, scale), 0) / Streets.lineLengthM(line, scale), .999999, 1.000001, 'special and ordinary dressing together cover the whole road');
    const styled = SV.lineParts(index.lines[0], scale).filter(p => p.variant && !SV.VARIANT_BY_ID[p.variant]?.baseline)
      .reduce((sum, p) => sum + p.b - p.a, 0);
    assert.inRange(styled / Streets.lineLengthM(line, scale), .399999, .400001,
      'paving and lamps use the same coverage');
  }
});

test('street themes: nothing shorter than MIN_VARIANT_LENGTH_M — not a street, not a section', () => {
  assert.eq(SV.MIN_VARIANT_LENGTH_M, 75);
  const stub = indexOfLines([[{ x: 100, y: 100 }, { x: 140, y: 100 }]]);
  assert.eq(specialLines(stub).length, 0, 'a 40 m lane gets no special theme');
  assert.truthy(SV.VARIANT_BY_ID[stub.lines[0].variant]?.baseline, 'short lanes receive an ordinary variant');
  assert.eq(stub.lines[0].selectedVariant, 'hedgerow', 'though it rolled one');
  const fine = indexOfLines([[{ x: 100, y: 100 }, { x: 175, y: 100 }]]);
  assert.eq(specialLines(fine).length, 1, 'a 75 m lane does');
  // A long road clipping a themed square's corner leaves a piece too short to lay.
  const clipped = indexOfLines([[{ x: -50, y: 100 }, { x: 1024 + 60, y: 100 }]], LONG_HEDGE);
  assert.eq(specialLines(clipped).length, 1, 'the final 60 m fragment would theme only 24 m: omitted');
  const longer = indexOfLines([[{ x: -50, y: 100 }, { x: 1024 + 187.5, y: 100 }]], LONG_HEDGE);
  assert.eq(specialLines(longer).length, 2, 'a 187.5 m fragment can fit a 75 m section');
});

test('street themes: a row may set its own limits — the Golden Road keeps its carpet to 250 m', () => withLegacyGoldenSelection(() => {
  assert.eq(SV.sectionLimits('golden').maxM, 250);
  assert.eq(JSON.stringify(SV.sectionLimits('hedgerow')), JSON.stringify({ maxM: 500, minM: 75, share: 0.4 }), 'the defaults');
  assert.eq(JSON.stringify(SV.sectionLimits(null)), JSON.stringify(SV.sectionLimits('hedgerow')));
  const GOLD = nameWhere((n, k) => SV.variantFor(k, n, 'minor') === 'golden', 'Gold Road');
  const short = indexOfLines([[{ x: 100, y: 100 }, { x: 340, y: 100 }]], GOLD);
  assert.eq(short.dressingLines.length, 1, 'a 240 m golden road is carpeted end to end');
  assert.eq(short.dressingLines[0].patch, null);
  const over = indexOfLines([[{ x: 100, y: 100 }, { x: 500, y: 100 }]], GOLD);
  const themed = specialLines(over).reduce((n, r) => n + Streets.lineLengthM(r.line, 1), 0);
  assert.truthy(specialLines(over).every(r => r.patch !== null), 'a 400 m one is bounded by its own cap');
  assert.lte(themed, 250 + 1e-6, 'and no square carpets more than the row allows');
  assert.gt(themed, 0);
}));

test('street themes: a winding patch caps total arclength and yields during interval matching', () => {
  const points=[];
  for(let y=32;y<450;y++) points.push({x:40,y},{x:450,y});
  const WINDING = nameWhere((n, k) => SV.variantFor(k, n, 'minor') === 'hedgerow', 'Winding Road');
  const layers=[
    {name:'transportation',extent:EXTENT,features:[{type:2,tags:{class:'minor'},geom:[points]}]},
    {name:'transportation_name',extent:EXTENT,features:[{type:2,tags:{name:WINDING},geom:[points]}]},
  ];
  const it=SV.buildIndexSteps(layers,TX,TY,1); let r, yields=0;
  do { r=it.next(); if(r.value === 'street theme interval geometry') yields++; } while(!r.done);
  const total=specialLines(r.value).reduce((n,rec)=>n+Streets.lineLengthM(rec.line,1),0);
  assert.inRange(total,499.99,500.01,'one patch cannot hide more than500m of winding street');
  // Additional short source segments are tested against its clipped theme.
  assert.gt(yields,0,'the interval comparison loop cooperates with sliced world generation');
});

test('Haunt: permanent maws are sparse, bounded, deterministic and use the shared hazard gate', () => {
  const line = pts([[5, 30], [55, 30]]);
  for (const size of ['minor', 'path']) {
    const rec = { key: 'haunt-maws', line, variant: 'haunted_forest_path', size, halfW: size === 'path' ? 1 : 3.5 };
    const build = (tier = 1, occupied = new Set()) => {
      const grid = new Uint8Array(CPE * CPE).fill(T.FOREST);
      for (let x = 5; x <= 55; x++) grid[30 * CPE + x] = size === 'path' ? T.PATH : T.ROAD;
      const index = { extent: EXTENT, lines: [rec], dressingLines: [rec], hoardPois: [] };
      return SV.dress({ index, tx: TX, ty: TY, N: CPE, tileEdgeM: TILE_EDGE_M, grid,
        spawnOpts: { occupied: new Set(occupied), gameplayTiers: new Uint8Array(CPE * CPE).fill(tier) } })
        .objects.filter(o => o.kind === 'ground_hole');
    };
    const holes = build();
    assert.inRange(holes.length, 3, 5, 'roughly one opening every 70 m');
    assert.eq(JSON.stringify(build()), JSON.stringify(holes));
    assert.truthy(holes.some(o => cellOf(o.y, TY) === 30), 'openings can sit on the route');
    assert.truthy(holes.some(o => cellOf(o.y, TY) !== 30), 'openings can sit on the verge');
    for (const hole of holes) {
      assert.eq(hole.depth, 0); assert.eq(hole._street, 'haunted_forest_path');
      assert.eq(GameplayTiers.classForRecord(hole), 'hazard');
      assert.lte(Math.abs(cellOf(hole.y, TY) - 30), 2);
      assert.falsy(hole.hidden, 'the dark opening is always visible');
    }
    const blocked = new Set(holes.map(o => cellOf(o.y, TY) * CPE + cellOf(o.x, TX)));
    assert.falsy(build(1, blocked).some(o => blocked.has(cellOf(o.y, TY) * CPE + cellOf(o.x, TX))));
    assert.eq(build(3).length, 0, 'Passing excludes maws');
    assert.eq(build(4).length, 0, 'Excluded cells stay clear');
  }
});

test('golden path: exact diagonal centreline seats, no verge coins, and blocked cells leave gaps', () => {
  const line = pts([[10, 15], [40, 35]]);
  const rec = { key: 'golden-path-test', line, variant: 'golden_path', size: 'path', halfW: 1 };
  const build = (blocked = false, occupied = new Set(), roadMask = new Uint8Array(CPE * CPE)) => {
    const spawnWhy = new Uint16Array(CPE * CPE);
    if (blocked) spawnWhy.fill(WorldGen.SPAWN_WHY.RESTRICTED);
    const index = { extent: EXTENT, lines: [rec], dressingLines: [rec], hoardPois: [] };
    return SV.dress({ index, tx: TX, ty: TY, N: CPE, tileEdgeM: TILE_EDGE_M,
      grid: new Uint8Array(CPE * CPE).fill(T.PATH),
      spawnOpts: { spawnWhy, occupied, roadMask, roadClass: new Uint8Array(CPE * CPE),
        gameplayTiers: Uint8Array.from(roadMask, bit => blocked || bit ? 4 : 1) } });
  };
  const result = build(), seats = [...result.coinSeats.get(rec.key).values()];
  assert.truthy(seats.length > 20, 'a line of coins along the path');
  const a = { x: TX * TILE_EDGE_M + 10.5 * 7, y: TY * TILE_EDGE_M + 15.5 * 7 };
  for (const seat of seats) {
    assert.inRange(Math.abs((seat.x - a.x) * 20 - (seat.y - a.y) * 30), 0, 1e-8,
      'coins stay exactly on the diagonal, not at off-path cell centres');
  }
  const idol = result.objects.find(o => o.shrineKind === 'golden_path_idol');
  assert.truthy(idol, 'the path gets its daily shrine');
  const shrines = result.objects.filter(o => o.shrineKind === 'golden_path_idol');
  assert.eq(shrines.length, 2, 'one activation shrine at each end');
  assert.eq(shrines[0].dailyVisitId, shrines[1].dailyVisitId, 'both share one daily reward');
  assert.falsy(shrines[0].id === shrines[1].id, 'each shrine has its own object identity');
  const end = { x: TX * TILE_EDGE_M + 40.5 * 7, y: TY * TILE_EDGE_M + 35.5 * 7 };
  for (const p of [a, end]) assert.truthy(shrines.some(o => Math.hypot(o.x - p.x, o.y - p.y) < 30),
    'a shrine is close to each end, not the midpoint');
  assert.eq(idol.coinSeats.length, seats.length);
  assert.eq(Shrines.kindForStreet('golden_path'), 'golden_path_idol');
  const cell = cellOf(seats[0].y, TY) * CPE + cellOf(seats[0].x, TX);
  assert.eq(build(false, new Set([cell])).coinSeats.get(rec.key).size, seats.length - 1);
  const roadMask = new Uint8Array(CPE * CPE); roadMask[cell] = 1;
  assert.eq(build(false, new Set(), roadMask).coinSeats.get(rec.key).size, seats.length - 1,
    'vehicle-road crossings remain clear');
  assert.eq(build(true).coinSeats.get(rec.key).size, 0, 'restricted ground stays clear');
});

test('golden road: coin seats line both verges, ride on its idol, and claim no cell', () => withLegacyGoldenSelection(() => {
  const name = nameWhere((n,k) => SV.variantFor(k,n,'minor') === 'golden', 'Golden Street');
  // Cells 10–42: a 224 m lane, inside the Golden Road's own 250 m section
  // cap (sectionLimits), so the seats run end to end.
  const line = pts([[10,25],[42,25]]), split = [line[0], pts([[26,25]])[0], line[1]];
  const build = (lines, blocked = false, occupied = new Set(), roadMask = new Uint8Array(CPE*CPE)) => {
    const index = indexOfLines(lines, name, TX, TY, TILE_EDGE_M / EXTENT);
    const spawnWhy = new Uint16Array(CPE*CPE);
    if (blocked) spawnWhy.fill(WorldGen.SPAWN_WHY.RESTRICTED);
    const opts = { roadMask, roadClass: new Uint8Array(CPE*CPE), spawnWhy, occupied };
    const grid = new Uint8Array(CPE*CPE).fill(T.PARK);
    const result = SV.dress({ index, tx:TX, ty:TY, N:CPE, tileEdgeM:TILE_EDGE_M, grid, spawnOpts:opts });
    return { result, opts };
  };
  const seatsOf = (result) => [...result.coinSeats.values()].flatMap((m) => [...m.values()]);
  const { result, opts } = build([line]);
  assert.eq(SV.VARIANT_BY_ID.golden.story, 'street_golden');
  assert.eq(SV.VARIANT_BY_ID.golden.art, 'street_golden', 'show coins along both verges');
  assert.eq(SV.VARIANT_BY_ID.snare.art, 'street_snare', 'show the chest and its traps');
  assert.eq(result.coins, undefined, 'the road lays no coins of its own');
  const seats = seatsOf(result);
  const decorativeCells = new Set([...result.wildplants,...result.objects.filter(o=>o.kind!=='grove_shrine')].map(o=>cellOf(o.y,TY)*CPE+cellOf(o.x,TX)));
  const seatCells = new Set(seats.map(o=>cellOf(o.y,TY)*CPE+cellOf(o.x,TX)));
  const reach=SV.VARIANT_BY_ID.golden.terrainVergeCells ?? SV.TERRAIN_VERGE_CELLS;
  const available=33*reach*2;
  assert.inRange(seats.length,available*.7,available,'dense coins fit the influence and yield to decorations');
  assert.truthy(seats.every(o=>Math.abs(cellOf(o.y,TY)-25)<=reach),'coin seats stay on painted ground');
  for(let y=25-reach;y<=25+reach;y++) if(y!==25) for(let x=10;x<=42;x++)
    assert.truthy(seatCells.has(y*CPE+x)||decorativeCells.has(y*CPE+x),'every verge cell has a coin seat or approved decoration');
  assert.eq(new Set(seats.map(c => c.id)).size, seats.length, 'one seat per cell');
  assert.eq(JSON.stringify(seats.map(c => c.id).sort()),
    JSON.stringify(seatsOf(build([[split[2],split[1]],[split[1],split[0]]]).result).map(c => c.id).sort()));
  const idols = result.objects.filter(o => o.kind === 'grove_shrine' && o.shrineKind === 'golden_idol');
  assert.eq(idols.length, 1, 'every Golden Road gets its idol');
  assert.eq(idols[0].coinSeats.length, seats.length, 'the idol carries all remaining seats');
  assert.eq(Shrines.kindForObject(idols[0]).reward, 'coins', 'its tap is the coin spree');
  const rows = new Map();
  for (const seat of seats) {
    const iy = cellOf(seat.y, TY);
    if (!rows.has(iy)) rows.set(iy, []);
    rows.get(iy).push(cellOf(seat.x, TX));
  }
  assert.eq(rows.size, reach*2, 'dense rows fill both painted verges');
  for (const [iy, xs] of rows) {
    assert.falsy(iy === 25, 'roadway stays clear');
    assert.gt(xs.length,0,'all painted verge rows retain rewards');
  }
  const occupiedCell = cellOf(seats[0].y, TY)*CPE + cellOf(seats[0].x, TX);
  const occupiedSeats = seatsOf(build([line], false, new Set([occupiedCell])).result);
  assert.truthy(occupiedSeats.length <= seats.length,'existing occupants cannot add seats');
  assert.falsy(occupiedSeats.some(c => c.id === seats[0].id));
  const crossingRoad = new Uint8Array(CPE*CPE);
  for (let y=0; y<CPE; y++) crossingRoad[y*CPE+26] = 1;
  const crossingSeats = seatsOf(build([line], false, new Set(), crossingRoad).result);
  assert.truthy(crossingSeats.length < seats.length, 'crossing roadway removes seat cells');
  assert.falsy(crossingSeats.some(c => cellOf(c.x, TX) === 26));
  const idolCell = cellOf(idols[0].y, TY)*CPE + cellOf(idols[0].x, TX);
  for (const seat of seats) {
    const ix=cellOf(seat.x,TX), iy=cellOf(seat.y,TY);
    assert.eq(seat.id,WorldGen.cellId('golden_coin',TX,TY,ix,iy));
    if (iy*CPE+ix !== idolCell) assert.falsy(opts.occupied.has(iy*CPE+ix), 'a seat claims no cell');
  }
  assert.eq(seatsOf(build([line],true).result).length,0,'hard restrictions prevent seats');
}));



test('thorny path: dense deterministic brambles cross their minor road and enclose selected shrines', () => {
  const nameFor = shrine => nameWhere((n,k) => SV.variantFor(k,n,'minor') === 'thorny'
    && SV.streetShrineChosen(k) === shrine, 'Bramble Lane');
  const line = pts([[10,25],[42,25]]), mid = pts([[26,25]])[0];
  const build = (name, lines = [line], blocked = false, occupied = new Set(), crossing = false) => {
    const index = indexOfLines(lines, name, TX, TY, TILE_EDGE_M / EXTENT);
    const roadMask = new Uint8Array(CPE*CPE), spawnWhy = new Uint16Array(CPE*CPE);
    for (let x=10; x<=42; x++) roadMask[25*CPE+x] = 1;
    if (crossing) for (let y=0; y<CPE; y++) roadMask[y*CPE+26] = 1;
    if (blocked) spawnWhy.fill(WorldGen.SPAWN_WHY.PRIVATE);
    const opts = { roadMask, spawnWhy, occupied, roadClass: new Uint8Array(CPE*CPE) };
    const grid = new Uint8Array(CPE*CPE).fill(T.PARK);
    for(let x=10;x<=42;x++) { grid[25*CPE+x]=T.ROAD; spawnWhy[25*CPE+x] |= WorldGen.SPAWN_WHY.ROAD | WorldGen.SPAWN_WHY.TERRAIN; }
    const result = SV.dress({ index, tx:TX, ty:TY, N:CPE, tileEdgeM:TILE_EDGE_M,
      grid, spawnOpts: opts });
    return { result, opts };
  };
  const name = nameFor(false), { result, opts } = build(name);
  assert.eq(SV.VARIANT_BY_ID.thorny.title, 'Thorny Way');
  assert.eq(SV.VARIANT_BY_ID.thorny.code, SV.VARIANT_BY_ID.snare.code + 1, 'append preserves existing codes');
  assert.eq(SV.THORNY_VERGE_MAX_CELLS, SV.VERGE_MAX_CELLS);
  assert.eq(SV.VARIANT_BY_ID.thorny.terrain, 'WASTELAND', 'a thorn lane\'s verge is dry khaki scrub');
  assert.eq(SV.VARIANT_BY_ID.thorny.terrainVergeCells, SV.THORNY_VERGE_MAX_CELLS, 'painted as deep as its thickets');
  const strays = result.wildplants.filter(p => Math.abs(cellOf(p.y,TY) - 25) > SV.THORNY_VERGE_MAX_CELLS);
  assert.eq(strays.length, 0, 'brambles remain within the shared verge cap');
  assert.falsy(result.wildplants.some(p => Math.abs(cellOf(p.y,TY) - 25) > SV.THORNY_SCATTER_CELLS + 1),
    'and stop at the scatter reach');
  const thicket = result.wildplants.length - strays.length;
  assert.inRange(thicket / 264, 0.35, 0.75, 'thickets plus the strays among them');
  assert.eq(new Set(result.wildplants.map(p => p.id)).size, result.wildplants.length, 'unique shrubs');
  assert.eq(JSON.stringify(result), JSON.stringify(build(name, [[line[1],mid],[mid,line[0]]]).result),
    'reversal and fragments keep identical generated content');
  for (const plant of result.wildplants) {
    const ix=cellOf(plant.x,TX), iy=cellOf(plant.y,TY);
    assert.eq(plant.crop, 'shrub'); assert.eq(plant._streetArt, 'bramble');
    if (opts.roadMask[iy*CPE+ix]) assert.eq(iy,25,'only this authored road is crossed');
    assert.truthy(opts.occupied.has(iy*CPE+ix));
    assert.eq(plant.id, WorldGen.cellId('bramble',TX,TY,ix,iy));
  }
  const first = result.wildplants[0], occupiedCell = cellOf(first.y,TY)*CPE+cellOf(first.x,TX);
  assert.lt(build(name,[line],false,new Set([occupiedCell])).result.wildplants.length,result.wildplants.length,'occupied cells terminate their outward ray');
  const wall = new Set(Array.from({length:33},(_,x)=>27*CPE+x+10));
  const stopped = build(name,[line],false,wall).result;
  assert.falsy(stopped.wildplants.some(p=>cellOf(p.y,TY)>=27),'an obstacle band prevents brambles appearing behind it');
  assert.truthy(result.wildplants.some(p=>cellOf(p.y,TY)===25),'brambles span their road');
  assert.falsy(build(name,[line],false,new Set(),true).result.wildplants.some(p=>cellOf(p.x,TX)===26&&cellOf(p.y,TY)!==25),'a crossing road terminates the outward ray');
  assert.eq(build(name,[line],true).result.wildplants.length,0,'private land cannot host brambles');
  assert.eq(result.objects.filter(o=>o.kind==='grove_shrine').length,0,'unselected street has no shrine');

  const shrineName = nameFor(true), shrineResult = build(shrineName).result;
  const shrines = shrineResult.objects.filter(o=>o.kind==='grove_shrine');
  assert.eq(shrines.length,1,'selected street seats one shrine');
  const shrine = shrines[0], sx=cellOf(shrine.x,TX), sy=cellOf(shrine.y,TY);
  assert.eq(shrine.shrineKind, Shrines.kindForStreet('thorny'));
  const cells = new Set(shrineResult.wildplants.map(p=>cellOf(p.y,TY)*CPE+cellOf(p.x,TX)));
  assert.falsy(cells.has(sy*CPE+sx),'shrine seat stays free');
  for(let dy=-1;dy<=1;dy++) for(let dx=-1;dx<=1;dx++) {
    if(dx || dy) assert.truthy(cells.has((sy+dy)*CPE+sx+dx),'one complete cuttable ring encloses the shrine');
  }
  assert.eq(JSON.stringify(shrineResult),JSON.stringify(build(shrineName,[[line[1],mid],[mid,line[0]]]).result));
  assert.eq(build(shrineName,[line],true).result.objects.filter(o=>o.kind==='grove_shrine').length,0,
    'private land cannot host the shrine');
});

test('snare lane: a deterministic central T3 cave cache surrounded by reserved traps', () => {
  const SV_SNARE_CLUSTER_REACH = 4;   // the cluster's radius plus its cross-section spread
  const name = nameWhere((n,k) => SV.variantFor(k,n,'minor') === 'snare', 'Snare Street');
  const line = pts([[10,25],[54,25]]), middle = pts([[32,25]])[0];
  const build = (lines, blocked = false, occupied = new Set(), major = false) => {
    const index = indexOfLines(lines, name, TX, TY, TILE_EDGE_M / EXTENT);
    const spawnWhy = new Uint16Array(CPE*CPE);
    if (blocked) spawnWhy.fill(blocked === true ? WorldGen.SPAWN_WHY.RESTRICTED : blocked);
    const roadMask = new Uint8Array(CPE*CPE), roadClass = new Uint8Array(CPE*CPE);
    const grid = new Uint8Array(CPE*CPE).fill(T.PARK);
    for (let x=10; x<=54; x++) { roadMask[25*CPE+x]=1; grid[25*CPE+x]=T.ROAD; }
    if (major) roadClass.fill(WorldGen.ROAD_CLASS_MAJOR_BAND | WorldGen.ROAD_CLASS_MAJOR_BUFFER);
    const opts = {roadMask, roadClass, spawnWhy, occupied,
      gameplayTiers: new Uint8Array(CPE*CPE).fill(blocked ? 4 : major ? 3 : 1)};
    return {result: SV.dress({index,tx:TX,ty:TY,N:CPE,tileEdgeM:TILE_EDGE_M,grid,spawnOpts:opts}), opts, grid};
  };
  const {result,opts,grid} = build([line]);
  const caches = r => r.objects.filter(o=>o._street==='snare' && o.kind==='chest');
  assert.eq(caches(result).length,1);
  const deterministicSnapshot = JSON.stringify(result);
  const chest=caches(result)[0];
  assert.eq(chest.kind,'chest'); assert.eq(chestTier(chest),3);
  assert.eq(chestLook(chest).texKey,'chest'); assert.falsy(restocks(chest));
  assert.falsy(chest.depth,'the cache remains a surface object');
  assert.eq(chestLootDepth(chest),1,'the reward picker uses the canonical cave mix');
  assert.eq(chestLootDepth({depth:4}),4,'ordinary underground chests retain their depth');
  assert.eq(cellOf(chest.x,TX),32,'reward halfway along the street');
  assert.gt(result.traps.length,24,'dense cluster spans the road and both verges');
  for (let x=30; x<=34; x++) {
    assert.truthy(result.traps.some(t=>t._ix===x && t._iy===25),'no road passage through the cluster');
  }
  assert.truthy(result.traps.some(t=>t._iy<25),'traps reach the opposite verge');
  assert.truthy(result.traps.some(t=>t._iy>25),'traps cover the reward verge');
  const strays=result.traps.filter(t=>Math.abs(t._ix-32)>SV_SNARE_CLUSTER_REACH);
  assert.inRange(strays.length,8,SV.SNARE_STRAYS,'more seeded snares spread down the lane, off the cluster');
  assert.truthy(strays.every(t=>Math.abs(t._iy-25)<=1),'strays sit on the band or its first verge cell');
  assert.truthy(strays.every(a=>strays.every(b=>a===b||Math.max(Math.abs(a._ix-b._ix),Math.abs(a._iy-b._iy))>=SV.SNARE_STRAY_GAP_CELLS)),'strays keep apart');
  const occupied=new Set();
  for(const o of [chest,...result.traps]) {
    const ix=cellOf(o.x,TX),iy=cellOf(o.y,TY),i=iy*CPE+ix;
    assert.falsy(occupied.has(i)); occupied.add(i);
    assert.truthy(opts.occupied.has(i));
    if(o===chest) assert.falsy(opts.roadMask[i],'reward stays off the road');
    const gate={...opts,occupied:new Set()};
    assert.truthy(WorldGen.isSpawnCell(grid,CPE,CPE,ix,iy,gate,opts.roadMask[i]?'streetObstacle':'fastEnemy'));
    if(o!==chest) { assert.eq(o._ix,ix); assert.eq(o._iy,iy); }
  }
  assert.eq(deterministicSnapshot,JSON.stringify(build([[line[1],middle],[middle,line[0]]]).result),
    'reversed, fragmented geometry keeps the cache and traps');
  assert.eq(caches(build([line],true).result).length,0,'restricted ground holds no reward');
  assert.eq(build([line],true).result.traps.length,0);
  assert.eq(build([line],WorldGen.SPAWN_WHY.PRIVATE).result.traps.length,0,'private land stays excluded');
  assert.eq(build([line],false,new Set(),true).result.traps.length,0,'major roads and their buffers stay excluded');
  assert.inRange(Math.abs(cellOf(chest.y,TY)-25),1,2,'cache sits immediately beside its own road');
  assert.eq(caches(build([line],false,new Set(Array.from({length:CPE*CPE},(_,i)=>i))).result).length,0,
    'occupied ground holds no reward');
  const picked=build([line]).result;
  assert.eq(JSON.stringify(result.traps),JSON.stringify(picked.traps),'reload uses stable trap identities');
});

test('dead ends: each unjoined Small-road end in the tile holds one tier-1 supply crate, opened once', () => {
  const name = nameWhere((n,k) => SV.VARIANT_BY_ID[SV.variantFor(k,n,'minor')]?.baseline, 'Quiet Close');
  const dress = (lines) => {
    const index = indexOfLines(lines, name, TX, TY, TILE_EDGE_M / EXTENT);
    const roadMask = new Uint8Array(CPE*CPE), grid = new Uint8Array(CPE*CPE).fill(T.PARK);
    const opts = {roadMask, roadClass: new Uint8Array(CPE*CPE), spawnWhy: new Uint16Array(CPE*CPE), occupied: new Set()};
    return SV.dress({index,tx:TX,ty:TY,N:CPE,tileEdgeM:TILE_EDGE_M,grid,spawnOpts:opts}).objects.filter(o=>/^crate_end/.test(o.id));
  };
  const lone = dress([pts([[10,25],[40,25]])]);
  assert.eq(lone.length,2,'both ends of a lone close');
  for (const c of lone) {
    assert.truthy(c.kind==='chest' && c.crate,'a supply crate');
    assert.eq(chestTier(c),SV.DEAD_END_CRATE_TIER); assert.eq(SV.DEAD_END_CRATE_TIER,1);
    assert.falsy(restocks(c),'opened once: no POI class, no restock');
  }
  assert.truthy(lone.some(c=>Math.abs(cellOf(c.x,TX)-10)<=4) && lone.some(c=>Math.abs(cellOf(c.x,TX)-40)<=4),'seated at the ends');
  const tee = dress([pts([[10,25],[40,25]]), pts([[25,10],[25,25]])]);
  assert.eq(tee.length,3,'a T: the stem\'s junction end holds none, its far end does');
  assert.falsy(tee.some(c=>Math.abs(cellOf(c.x,TX)-25)<=1 && Math.abs(cellOf(c.y,TY)-25)<=1),'no crate at the junction');
  assert.eq(dress([pts([[10,25],[CPE,25]])]).length,1,'an end clipped at the tile edge is not a dead end');
  assert.eq(JSON.stringify(dress([pts([[40,25],[10,25]])])),JSON.stringify(lone),'reversed geometry keeps the crates');
});

test('barricade scenery adds stakes and barriers without multiplying guards', () => {
  const { d } = dressedVariants();
  assert.gt(d.wildplants.filter((o) => o._streetScenery && o.crop === 'barricade').length, 4);
  assert.gt(d.objects.filter((o) => o._streetScenery && o.kind === 'stakes').length, 2);
  const scattered = d.objects.filter(o => o._streetScatter && o.kind === 'stakes');
  assert.inRange(scattered.length, 1, SV.BARRICADE_STRAY_MAX, 'a few seeded ground stakes beyond the barricade rows');
  assert.eq(JSON.stringify(scattered), JSON.stringify(dressedVariants().d.objects.filter(o => o._streetScatter && o.kind === 'stakes')), 'scattered stakes keep their positions on rebuild');
  assert.eq(d.creatureRequests.filter((o) => o.rule === 'barricade').length, 1);
});
test('hedgerow encounters: one stable post holds two hedge-ambush runts per street and tile', () => {
  const {d}=dressed(rasterize());
  const posts=d.creatureRequests.filter(l=>l.rule==='street_hedgerow');
  assert.eq(posts.length,1);
  assert.eq(JSON.stringify(posts),JSON.stringify(dressed(rasterize()).d.creatureRequests.filter(l=>l.rule==='street_hedgerow')));
  assert.eq(SV.creatureRequestMembers({rule:'street_hedgerow'}).length,2);
  assert.eq(SV.CREATURE_REQUEST_RULES.street_hedgerow[0].kind,'goblin_runt');
  assert.falsy(Lairs.DAILY_TIERS.has('street_hedgerow'),'defeated slimes do not reset daily');
  const N=64,edge=N*7,grid=new Uint8Array(N*N).fill(WorldGen.T.GRASS);
  const entry={cellsPerEdge:N,grid,objects:[],buildingShapes:[],_spawnOpts:{occupied:new Set(),roadMask:new Uint8Array(N*N),spawnWhy:new Uint16Array(N*N)}};
  const cand={tier:'street_hedgerow',sid:'hedge-slime-test',tx:0,ty:0,ox:0,oy:0,lx:32.5*7,ly:32.5*7,ix:32,iy:32,halfW:0,halfH:0};
  const wake=(caughtSet)=>streetResidents(entry,[cand],caughtSet);
  const guards=wake();
  assert.eq(guards.length,2);assert.truthy(guards.every(g=>g.kind==='goblin_runt'&&g.ambush),'finite street request retains ambushers');
  assert.eq(JSON.stringify(wake()),JSON.stringify(guards),'guard positions and IDs repeat');
  assert.eq(wake(new Set(guards.map(g=>g.id))).length,0,'caught ledger spends both guards');
  for(const guard of guards) entry._spawnOpts.occupied.add(Math.floor(guard.y/7)*N+Math.floor(guard.x/7));
  const blockedSeats=wake();
  assert.eq(JSON.stringify(blockedSeats), JSON.stringify(guards), 'passable lamp reservations preserve guard seats');
  entry._spawnOpts.spawnWhy.fill(WorldGen.SPAWN_WHY.RESTRICTED);
  assert.eq(wake().length,0,'hard spawn reasons prevent the pair');
});
test('street residents: migrated hedge ambushers wait for nearby players without lair AI', () => {
  const N=24, edge=N*7, entry={cellsPerEdge:N,tileEdgeM:edge,grid:new Uint8Array(N*N).fill(T.GRASS),
    objects:[],_spawnOpts:{occupied:new Set()}};
  const requests=[{rule:'street_hedgerow',_street:'hedgerow',sid:'ordinary-hedge',lx:80.5,ly:80.5}];
  const [c]=streetResidents(entry,requests);
  assert.truthy(isAmbusher(c));assert.falsy(c.lair);assert.falsy(c.immobile);
  c._lurk={x:c.x,y:c.y,key:'hedge-hide'};
  const scene={cellM:7,depth:2,save:{energy:100,armor:{}},
    cellAt:()=>({loaded:true,type:T.CAVE_FLOOR}),_cellBlocked:()=>false,_nearAny:()=>false};
  const see=Combat.seesTarget, ranges=[];
  Combat.seesTarget=(s,foe,x,y,cells)=>{ranges.push(cells);return Math.hypot(foe.x-x,foe.y-y)<=cells*s.cellM;};
  try {
    const x=c.x,y=c.y;
    rosterEnemyMove(scene,c,EnemyRoster.get(c.kind),10000,x+70,y,false,false,null,.1);
    assert.falsy(c._sprung,'waits hidden in its cover instead of chasing a distant player');
    assert.eq(c.x,x);assert.eq(c.y,y);
    assert.lte(ranges[0],Visibility.HEAR_CELLS,'unsprung notice distance stays within hearing');
    rosterEnemyMove(scene,c,EnemyRoster.get(c.kind),10100,x+3.5,y,false,false,null,.1);
    assert.truthy(c._sprung,'adjacent player springs the ambush through ordinary enemy AI');
  } finally {Combat.seesTarget=see;}
});

test('themed street encounters: one finite spider post per street and tile, outside the kerb', () => {
  const { d, r } = dressedVariants();
  const posts = d.creatureRequests.filter(l => l.rule === 'street_toadstool');
  assert.eq(posts.length, 1);
  const again = dressedVariants().d.creatureRequests.filter(l => l.rule === 'street_toadstool');
  assert.eq(JSON.stringify(posts), JSON.stringify(again));
  for (const p of posts) {
    const ix = Math.floor(p.lx / (TILE_EDGE_M / CPE)), iy = Math.floor(p.ly / (TILE_EDGE_M / CPE));
    assert.falsy(inBuf(r, iy * CPE + ix));
  }
});



// Affinities alter which theme wins, never whether a road is special.
test('street affinity: context and names preserve the rarity gate for every key', () => {
  let orchardPlain = 0, orchardAligned = 0;
  for (let i = 0; i < 10000; i++) {
    const key = `affinity-road-${i}`;
    const neutral = SV.variantFor(key, null, 'minor');
    const aligned = SV.variantFor(key, null, 'minor', { cultivated: 1 });
    const named = SV.variantFor(key, 'Cherry Lane', 'minor', { cultivated: 1 });
    assert.eq(!!SV.VARIANT_BY_ID[neutral]?.baseline, !!SV.VARIANT_BY_ID[aligned]?.baseline, 'context cannot turn an ordinary road special');
    assert.eq(!!SV.VARIANT_BY_ID[neutral]?.baseline, !!SV.VARIANT_BY_ID[named]?.baseline, 'name cannot turn an ordinary road special');
    if (neutral === 'orchard') orchardPlain++;
    if (aligned === 'orchard') orchardAligned++;
  }
  assert.gt(orchardAligned, orchardPlain * 1.1, 'cultivated ground favours orchards across the fixed eligible keys');
  const chance = context => SV.selectionWeights(null, 'minor', context).find(r => r.id === 'orchard').probability;
  assert.gt(chance({cultivated:1}), chance(null), 'the weighted probability increases independently of hash sampling');
});

test('street affinity: conditional probabilities are normalized and retain alternatives', () => {
  const rows = SV.selectionWeights(null, 'minor', { cultivated: .6, woodland: .3, neutral: .1 });
  assert.inRange(rows.reduce((n, r) => n + r.probability, 0), .999999, 1.000001);
  const orchard = rows.find(r => r.id === 'orchard');
  assert.gt(orchard.contextMultiplier, 1);
  assert.truthy(rows.every(r => r.probability > 0), 'affinities never ban an eligible variant');
  assert.truthy(SV.selectionWeights(null, 'path', { coastal: 1 }).some(r => r.id === 'lantern'), 'paths can receive Lantern Row');
  assert.eq(SV.selectionWeights(null, 'major', { coastal: 1 }).length, 0, 'medium and large roads have no theme weights');
});

test('street affinity: final coverage overrides halo ownership and length weights split context', () => {
  const N = 10, coverage = new Uint16Array(N * N), idx = new Uint8Array(N * N).fill(2);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) coverage[y*N+x] = x < 5 ? 1 : 2;
  const zone = { coverage, idx, anchors: [
    { kind: 'grove', variant: 'orchard' }, { kind: 'grove', variant: 'mushroom_grove' },
  ] };
  const rec = { key: 'mixed', affinityKey: 'mixed', size: 'minor', name: null,
    variantEligible: true, line: [{ x: 10, y: 50 }, { x: 90, y: 50 }] };
  const index = { extent: 100, lines: [rec] };
  for (const _ of SV.applyAffinitiesSteps(index, zone, N, 1)) {}
  assert.inRange(rec.affinityContext.cultivated, .24, .26, 'half the road is orchard; its two traits share that weight');
  assert.inRange(Object.values(rec.affinityContext).reduce((a,b) => a+b,0), .999999, 1.000001);
  assert.eq(rec.variant, SV.variantFor(rec.affinityKey, null, 'minor', rec.affinityContext));
});

test('street affinity: duplicates, reversed geometry and feature order keep one road choice', () => {
  const zone = { coverage: new Uint16Array(100).fill(1), anchors: [{ kind: 'grove', variant: 'orchard' }] };
  const line = [{x:10,y:50},{x:40,y:50}];
  const second = [{x:40,y:50},{x:90,y:50}];
  const make = (lines) => ({ extent:100, lines:lines.map(line => ({ line, key:'same', affinityKey:'same', size:'minor', variantEligible:true })) });
  const a = make([line,second]), b = make([second.slice().reverse(),line.slice().reverse(),line]);
  for (const index of [a,b]) for (const _ of SV.applyAffinitiesSteps(index,zone,10,1)) {}
  assert.eq(JSON.stringify(a.lines[0].affinityContext), JSON.stringify(b.lines[0].affinityContext));
  assert.truthy([...a.lines,...b.lines].every(r => r.variant === a.lines[0].variant));
  const excluded = { ...a.lines[0], variant: null, variantEligible:false };
  for (const _ of SV.applyAffinitiesSteps({extent:100,lines:[excluded]},zone,10,1)) {}
  assert.eq(excluded.variant,null,'length/seam exclusions cannot be revived');
});
test('street affinity: gold routes are paths only and saved Golden Road codes remain readable', () => {
  const legacy = SV.VARIANT_BY_ID.golden;
  assert.truthy(legacy.retired);
  assert.eq(SV.variantByCode(legacy.code), legacy);
  assert.eq(Shrines.kindForStreet('golden'), 'golden_idol', 'saved shrines retain their reward');
  assert.truthy(SV.selectionWeights(null, 'path').some(row => row.id === 'golden_path'));
  for (const context of [{ cultivated: 1 }, { woodland: 1 }, { formal: 1 }]) {
    assert.falsy(SV.selectionWeights('Golden Lane', 'minor', context).some(row => row.id === 'golden'));
    for (let i = 0; i < 1000; i++) {
      assert.falsy(['golden', 'golden_path'].includes(SV.variantFor('golden-affinity-' + i, 'Golden Lane', 'minor', context)));
    }
  }
});

test('street affinity: local dressing follows the choice and bounded patches keep neutral identity', () => {
  const zone = { coverage: new Uint16Array(100).fill(1), anchors: [{ kind: 'grove', variant: 'orchard' }] };
  const line = [{x:10,y:50},{x:90,y:50}];
  const local = { key:'local', affinityKey:'local', size:'minor', variantEligible:true, line };
  const bounded = { key:'bounded', affinityKey:'bounded', size:'minor', variantEligible:false, variant:'hedgerow', line };
  const index = { extent:100, lines:[local,bounded], dressingLines:[{...local},{...bounded}] };
  for (const _ of SV.applyAffinitiesSteps(index,zone,10,1)) {}
  assert.eq(index.dressingLines[0].variant,local.variant);
  assert.eq(index.dressingLines[1].variant,'hedgerow');
  assert.eq(bounded.affinityContext,undefined);
});

test('street styles: patch gaps use ordinary variants for paving and lamp consumers', () => {
  const line = [{x:0,y:0},{x:100,y:0}];
  const rec = {fi:0,li:0,line,size:'minor',variant:'golden',fallbackVariant:'grassy_lane',variantRanges:[[20,80]]};
  const styles = SV.lineStyles({streetIndex:{lines:[rec]}},{geom:[line]},0,0,2);
  assert.eq(JSON.stringify(styles.map(p=>[p.a,p.b,p.variant])),JSON.stringify([[0,40,'grassy_lane'],[40,160,'golden'],[160,200,'grassy_lane']]));
});

function paintVerge(ctx) {
  const it = SV.paintTerrainSteps(ctx);
  let result = it.next();
  while (!result.done) result = it.next();
  return result.value;
}
test('Causeway pools keep straight and diagonal road footprints dry', () => {
  for(const diagonal of [false,true]) {
    const N=24, halfW=3.5;
    const line=diagonal?[{x:2,y:2},{x:22,y:22}]:[{x:2,y:12.5},{x:22,y:12.5}];
    const build=(occupied=new Set(), restricted=-1,crossing=false)=>{
      const rec={key:'causeway-check',variant:'causeway',size:'minor',halfW,line};
      const grid=new Uint8Array(N*N).fill(T.GRASS), roadMask=new Uint8Array(N*N), spawnWhy=new Uint16Array(N*N);
      for(let y=0;y<N;y++)for(let x=0;x<N;x++) {
        if(diagonal ? x===y : y===12) {grid[y*N+x]=T.ROAD;roadMask[y*N+x]=1;}
      }
      if(restricted>=0)spawnWhy[restricted]=WorldGen.SPAWN_WHY.RESTRICTED;
      const streetGround=new Uint8Array(N*N);
      const lines=crossing?[rec,{...rec,key:'crossing',line:[{x:12.5,y:0},{x:12.5,y:N}]}]:[rec];
      paintVerge({index:{extent:N,lines,dressingLines:[rec]},N,grid,roadMask,spawnWhy,streetGround,occupied});
      return {grid,roadMask,streetGround};
    };
    const a=build(), water=[];
    let left=0,right=0;
    for(let y=0;y<N;y++)for(let x=0;x<N;x++) {
      const i=y*N+x;
      if(a.roadMask[i]) {assert.eq(a.grid[i],T.ROAD);assert.eq(a.streetGround[i],T.ROCK+1,'dry rocky road underlay');}
      if(a.grid[i]!==T.WATER)continue;
      water.push(i);
      const offset=diagonal ? (y-x)/Math.SQRT2 : y-12;
      const squareReach=diagonal ? Math.SQRT1_2 : .5;
      const projection=diagonal ? (x+y+1)/2 : x+.5;
      if(projection>=2&&projection<=22)assert.truthy(Math.abs(offset)-squareReach>=halfW/7-1e-9,'whole water square clears road band');
      if(offset<0)left++;else right++;
    }
    assert.gt(left,0,'pools on left');assert.gt(right,0,'pools on right');
    assert.gt(Array.from(a.grid).filter(t=>t===T.ROCK).length,0,'dry gaps use rock');
    assert.eq(a.grid[diagonal?23:0],T.GRASS,'outside the influence keeps source ground');
    assert.eq(JSON.stringify(Array.from(a.grid)),JSON.stringify(Array.from(build().grid)),'stable pool mask');
    const protectedCell=water[Math.floor(water.length/2)];
    assert.eq(build(new Set([protectedCell])).grid[protectedCell],T.ROCK,'occupied ground receives dry rock instead of water');
    assert.eq(build(new Set(),protectedCell).grid[protectedCell],T.GRASS,'restricted ground remains dry');
    const crossing=build(new Set(),-1,true);
    for(let y=0;y<N;y++)assert.truthy(crossing.grid[y*N+12]!==T.WATER,'crossing road stays dry even without raster mask');
  }
});

test('street ground: claims preserve residential land cover and access reasons', () => {
  const f = vergeFixture('hedgerow');
  f.index.dressingLines[0].halfW = 0;
  const N = f.N, W = WorldGen.SPAWN_WHY;
  for (const y of [3, 4, 5]) for (let x = 1; x < 11; x++) {
    f.grid[y*N+x] = T.RESIDENTIAL; f.spawnWhy[y*N+x] = W.PRIVATE;
  }
  f.spawnWhy[8*N+5] = W.RESTRICTED;
  const reasons=JSON.stringify(Array.from(f.spawnWhy));
  const painted = paintVerge(f);
  for (const y of [3,4,5]) assert.eq(f.grid[y*N+5],T.RESIDENTIAL);
  assert.eq(f.grid[8*N+5],T.GRASS);
  assert.truthy(painted[7*N+5], 'eligible public ground receives the theme');
  assert.eq(JSON.stringify(Array.from(f.spawnWhy)),reasons);
  assert.eq(SV.TERRAIN_VERGE_CELLS,2,'the existing claim width is unchanged');
});

test('street ground: Thorny Way paints its thicket footprint but respects private land', () => {
  const f = vergeFixture('thorny');
  f.index.dressingLines[0].halfW = 0;
  const N = f.N;
  f.grid[3*N+4] = T.RESIDENTIAL; f.spawnWhy[3*N+4] = WorldGen.SPAWN_WHY.PRIVATE;
  paintVerge(f);
  assert.eq(f.grid[3*N+4], T.RESIDENTIAL, 'private land retains its material');
  assert.eq(f.grid[3*N+5], T.WASTELAND, 'the extended thicket receives dry ground');
  assert.eq(f.grid[1*N+5], T.GRASS, 'ground beyond three cells stays unchanged');
  assert.eq(SV.THORNY_VERGE_MAX_CELLS,SV.VERGE_MAX_CELLS,'thickets respect the shared verge cap');
});

function vergeFixture(variant = 'overgrown') {
  const N = 12;
  const grid = new Uint8Array(N*N).fill(T.GRASS);
  const roadMask = new Uint8Array(N*N), spawnWhy = new Uint16Array(N*N);
  for (let x=1;x<11;x++) grid[6*N+x]=T.ROAD,roadMask[6*N+x]=1;
  return { N, grid, roadMask, spawnWhy, index: {extent:N, dressingLines:[{
    key:'road', variant, halfW:3.5, line:[{x:1.5,y:6.5},{x:10.5,y:6.5}]
  }]}};
}
test('Gone to seed leaves one empty cell between equal stage groups and puts its shrine after the stumps', () => {
  const stage = o => o.kind === 'tree_stump' ? 4 : o._objectArt === 'dead_tree' ? 3 : o.variant - 1;
  const build = cells => {
    const N = 64, grid = new Uint8Array(N * N).fill(T.GRASS), roadMask = new Uint8Array(N * N);
    let key;
    for (let i = 0; i < 1000; i++) if (SV.streetShrineChosen('continuous-' + i, 'overgrown')) { key = 'continuous-' + i; break; }
    assert.truthy(key, 'fixture selects a shrine');
    for (let x = 2; x <= 2 + cells; x++) { grid[20 * N + x] = T.ROAD; roadMask[20 * N + x] = 1; }
    const rec = { key, variant:'overgrown', size:'minor', halfW:3.5, line:[{x:2.5,y:20.5},{x:2.5+cells,y:20.5}] };
    return SV.dress({N,grid,tx:0,ty:0,tileEdgeM:N*7,index:{extent:N,dressingLines:[rec]},
      spawnOpts:{roadMask,spawnWhy:new Uint16Array(N*N),occupied:new Set()}});
  };
  for (const cells of [9, 15, 30, 33]) {
    const result = build(cells), trees = result.objects.filter(o => o.id.startsWith('tree_og_'));
    const perStage = Math.floor((cells + 1) / 10);
    assert.eq(trees.length, perStage * 5, 'road length sets the number in each group');
    assert.eq(new Set(trees.map(o => o.y)).size, 1, 'one straight row');
    for (let i = 0; i < trees.length; i++) {
      assert.eq(stage(trees[i]), Math.floor(i / perStage), 'equal ordered groups');
      if (i) assert.eq(trees[i].x - trees[i - 1].x, WorldGen.CELL_M * 2, 'exactly one empty cell between trees');
    }
    assert.eq(result.wildplants.length, 0, 'no grass, ferns or other scattered plants');
    const shrine = result.objects.find(o => o._shrineStreet === 'overgrown');
    assert.truthy(shrine, 'selected shrine fits at the row end');
    assert.eq(shrine.y, trees.at(-1).y, 'shrine aligns with the row');
    assert.eq(shrine.x - trees.at(-1).x, WorldGen.CELL_M, 'shrine follows the final stump');
  }
});

test('Gone to seed leaves blocked row seats empty without moving the life-cycle progression', () => {
  const build = (occupied = [], restricted = false, duplicate = false) => {
    const f = vergeFixture('overgrown');
    if (restricted) f.spawnWhy.fill(WorldGen.SPAWN_WHY.RESTRICTED);
    if (duplicate) f.index.dressingLines.push({ ...f.index.dressingLines[0] });
    return SV.dress({ ...f, tx: 0, ty: 0, tileEdgeM: f.N * 7,
      spawnOpts: { roadMask: f.roadMask, spawnWhy: f.spawnWhy, occupied: new Set(occupied) } }).objects
      .filter(o => o._street === 'overgrown' && ['tree', 'tree_stump'].includes(o.kind));
  };
  const original = build();
  assert.gt(original.length, 2, 'fixture covers several stages');
  const blocked = original[Math.floor(original.length / 2)];
  const cell = Math.floor(blocked.y / 7) * 12 + Math.floor(blocked.x / 7);
  assert.eq(JSON.stringify(build([cell])), JSON.stringify(original.filter(o => o.id !== blocked.id)),
    'an occupied seat leaves a gap; all other seats and stages stay unchanged');
  assert.eq(JSON.stringify(build()), JSON.stringify(original), 'reloading keeps the row');
  assert.eq(JSON.stringify(build([], false, true)), JSON.stringify(original), 'duplicate fragments do not add trees');
  assert.eq(build([], true).length, 0, 'restricted ground stays empty');
});

// The overgrown street's posts (SV.dress → res.lairs) for a street `key`;
// `fragments` doubles the geometry, `blocked` restricts every cell.
function overgrownPosts(key, fragments = false, blocked = false) {
  const f = vergeFixture(), rec = f.index.dressingLines[0];
  rec.key = key;
  if (fragments) f.index.dressingLines.push({...rec, line: rec.line.slice()});
  if (blocked) f.spawnWhy.fill(WorldGen.SPAWN_WHY.RESTRICTED);
  return SV.dress({...f, tx:0, ty:0, tileEdgeM:f.N*7,
    spawnOpts:{roadMask:f.roadMask, spawnWhy:f.spawnWhy, occupied:new Set()}}).creatureRequests;
}
// Wake one street post's garrison on a 64-cell grass tile; `marked` stamps
// the whole tile as an overgrown street (entry.streetMarks), the way a real
// tile carries its dressing.
function wakeStreetPost(tier, sid, caughtSet, marked = false) {
  const N=64,entry={cellsPerEdge:N,tileEdgeM:N*7,grid:new Uint8Array(N*N).fill(T.GRASS),objects:[],buildingShapes:[],
    _spawnOpts:{occupied:new Set(),roadMask:new Uint8Array(N*N),spawnWhy:new Uint16Array(N*N)}};
  if (marked) entry.streetMarks = new Uint8Array(N*N).fill(SV.VARIANT_BY_ID.overgrown.code);
  const cand={tier,sid,tx:0,ty:0,ox:0,oy:0,lx:32.5*7,ly:32.5*7,ix:32,iy:32,halfW:0,halfH:0};
  return streetResidents(entry,[cand],caughtSet);
}
test('forest roads: one third add one finite giant bear without replacing the plant', () => {
  const tier = 'street_forest_bear';
  assert.eq(SV.VARIANT_BY_ID.overgrown.extraEncounters.find(e => e.tier === tier).chance, 1 / 3);
  assert.truthy(SV.EXTRA_ENCOUNTER_TIERS.has(tier));
  const build = overgrownPosts;
  let selected = 0, chosen;
  for (let i=0;i<300;i++) {
    const key = `forest-test-${i}`, posts = build(key), bears = posts.filter(p=>p.rule===tier);
    assert.eq(posts.filter(p=>p.rule==='street_overgrown').length,1,'plant remains');
    assert.lte(bears.length,1);
    if (bears.length) { selected++; chosen=key; }
  }
  assert.inRange(selected,75,125,'seeded population is approximately one third');
  const posts = build(chosen).filter(p=>p.rule===tier);
  assert.eq(JSON.stringify(build(chosen).filter(p=>p.rule===tier)),JSON.stringify(posts),'reload is stable');
  assert.eq(JSON.stringify(build(chosen,true).filter(p=>p.rule===tier)),JSON.stringify(posts),'duplicate fragments do not multiply posts');
  assert.eq(build(chosen,false,true).filter(p=>p.rule===tier).length,0,'restricted land excludes bears');
  const wake=caughtSet=>wakeStreetPost(tier,posts[0].sid,caughtSet);
  const bears=wake();assert.eq(bears.length,1);assert.eq(bears[0].kind,'giant_bear');
  assert.eq(wake(new Set([bears[0].id])).length,0,'defeated bear stays gone');
  // On a real tile the street's marks name a building family (EnemyHabitats
  // BUILDING_FAMILIES.overgrown: plants and spiders); the bear's post is
  // authored by its own ladder and keeps its bear.
  const marked=wakeStreetPost(tier,posts[0].sid,undefined,true);
  assert.eq(marked.map(g=>g.kind).join(),'giant_bear','the street family never re-themes the bear');
  assert.falsy(Lairs.DAILY_TIERS.has(tier));
});
test('forest roads: every overgrown street posts a sounder of two wild boars beside the plant', () => {
  const tier = 'street_wild_boar';
  assert.eq(SV.VARIANT_BY_ID.overgrown.extraEncounters.find(e => e.tier === tier).chance, 1, 'every overgrown street');
  assert.truthy(SV.EXTRA_ENCOUNTER_TIERS.has(tier));
  assert.eq(SV.creatureRequestMembers({rule:tier}).length, 2, 'a sounder of two');
  assert.eq(SV.CREATURE_REQUEST_RULES[tier][0].kind, 'boar');
  assert.eq(SV.creatureRequestMembers({rule:tier},'hard').length,2,'same count every mode');
  assert.falsy(Lairs.OCCUPANCY[tier], 'no lair occupancy draw');
  let chosen;
  for (let i=0;i<40;i++) {
    const key = `boar-test-${i}`, posts = overgrownPosts(key);
    assert.eq(posts.filter(p=>p.rule===tier).length,1,`${key}: one boar post`);
    assert.eq(posts.filter(p=>p.rule==='street_overgrown').length,1,`${key}: the plant remains`);
    chosen = key;
  }
  const posts = overgrownPosts(chosen).filter(p=>p.rule===tier);
  assert.eq(JSON.stringify(overgrownPosts(chosen).filter(p=>p.rule===tier)),JSON.stringify(posts),'reload is stable');
  assert.eq(JSON.stringify(overgrownPosts(chosen,true).filter(p=>p.rule===tier)),JSON.stringify(posts),'duplicate fragments do not multiply posts');
  assert.eq(overgrownPosts(chosen,false,true).filter(p=>p.rule===tier).length,0,'restricted land excludes boars');
  const plant = overgrownPosts(chosen).find(p=>p.rule==='street_overgrown');
  assert.truthy(plant.sid !== posts[0].sid && (plant.lx !== posts[0].lx || plant.ly !== posts[0].ly), 'its own post, not the plant\'s seat');
  const wake=(caughtSet,marked)=>wakeStreetPost(tier,posts[0].sid,caughtSet,marked);
  const boars=wake();
  assert.eq(boars.map(g=>g.kind).join(),'boar,boar','two boars wake');
  assert.eq(wake(new Set([boars[0].id])).map(g=>g.id).join(),boars[1].id,'a defeated boar stays gone, the other keeps its seat');
  assert.eq(wake(undefined,true).map(g=>g.kind).join(),'boar,boar','the street family never re-themes the sounder');
  // The street's own stretch still takes the street family (its plants, a spider).
  for (const g of wakeStreetPost('street_overgrown',plant.sid,undefined,true)) assert.includes(['plant','spider'],g.kind);
  assert.falsy(Lairs.DAILY_TIERS.has(tier));
});

test('street terrain: Small-road themes paint their verge and road underlay without changing safety masks', () => {
  for (const row of SV.STREET_VARIANTS.filter(row => row.size === 'minor' && !row.terrainPools)) for (const ground of [T.GRASS,T.FOREST,T.SAND,T.PARK,T.WETLAND]) {
    const f=vergeFixture(row.id), N=f.N;
    f.grid.fill(ground);f.grid[6*N+5]=T.ROAD;f.grid[6*N+6]=T.PATH;
    f.grid[5*N+2]=T.WATER;f.grid[5*N+3]=T.BUILDING;
    f.streetGround=new Uint8Array(N*N);
    const masks=JSON.stringify([Array.from(f.roadMask),Array.from(f.spawnWhy)]);
    const painted=paintVerge(f);
    assert.eq(f.grid[5*N+5], SV.terrainFor(row.id), row.id+' themes the verge');
    assert.eq(f.grid[0*N+5], ground, 'outside the verge retains source ground');
    assert.eq(f.grid[6*N+5], T.ROAD, 'physical road code remains intact');
    assert.eq(f.grid[6*N+6], T.PATH, 'crossing path code remains intact');
    assert.eq(f.streetGround[6*N+5], SV.terrainFor(row.id) + 1, 'cobble gaps receive themed ground');
    assert.eq(f.streetGround[6*N+6], 0, 'crossing path keeps its own backdrop');
    assert.eq(f.grid[5*N+2], T.WATER); assert.eq(f.grid[5*N+3], T.BUILDING);
    assert.truthy(painted[5*N+5], 'painted cells enter ambient cleanup');
    assert.eq(JSON.stringify([Array.from(f.roadMask),Array.from(f.spawnWhy)]),masks);
  }
});

test('street terrain: Orchard grass stops one cell from the road edge; Pilgrim uses old-stone ground', () => {
  const f=vergeFixture('orchard'), N=f.N;
  f.grid.fill(T.FOREST); f.grid[6*N+5]=T.ROAD;
  f.streetGround=new Uint8Array(N*N);
  paintVerge(f);
  assert.eq(f.grid[5*N+5], T.GRASS); assert.eq(f.grid[7*N+5], T.GRASS);
  assert.eq(f.grid[4*N+5], T.FOREST); assert.eq(f.grid[8*N+5], T.FOREST);
  assert.eq(f.streetGround[6*N+5], T.GRASS+1, 'zero-valued grass is an explicit underlay');
  const pilgrim=vergeFixture('pilgrim'); paintVerge(pilgrim);
  assert.eq(pilgrim.grid[4*N+5], T.CHURCHYARD);
  assert.eq(SV.terrainFor('pilgrim'), T[Zones.ZONE_KINDS.stones.terrain], 'same material as the old-stones Nexus');
});

test('street terrain: Nexus coverage, major-road buffers and restricted land retain their ground', () => {
  const f=vergeFixture('overgrown'), N=f.N;
  f.zone={coverage:new Uint8Array(N*N)}; f.roadClass=new Uint8Array(N*N);
  f.zone.coverage[5*N+3]=1; f.roadClass[5*N+4]=WorldGen.ROAD_CLASS_MAJOR_BUFFER;
  f.spawnWhy[5*N+5]=WorldGen.SPAWN_WHY.RESTRICTED;
  f.grid[5*N+6]=T.ROAD_MD; f.grid[5*N+7]=T.ROAD_LG; f.grid[5*N+8]=T.PIER;
  const before=f.grid.slice(); f.streetGround=new Uint8Array(N*N);
  const painted=paintVerge(f);
  for (const x of [3,4,5,6,7,8]) {
    const i=5*N+x; assert.eq(f.grid[i],before[i]); assert.eq(painted[i],0); assert.eq(f.streetGround[i],0);
  }
});

test('street terrain: intersecting road themes choose nearest edges and break ties deterministically', () => {
  const f=vergeFixture('overgrown'), N=f.N;
  const other={...f.index.dressingLines[0], key:'a-pilgrim', variant:'pilgrim', line:[{x:5.5,y:1.5},{x:5.5,y:10.5}]};
  f.index.dressingLines.push(other); f.grid.fill(T.GRASS); paintVerge(f);
  const first=JSON.stringify(Array.from(f.grid));
  f.index.dressingLines.reverse();f.grid.fill(T.GRASS);paintVerge(f);
  assert.eq(JSON.stringify(Array.from(f.grid)),first);
  assert.eq(f.grid[6*N+5],T.CHURCHYARD,'stable key wins equal-distance crossing');
  assert.eq(f.grid[6*N+9],T.FOREST,'remote horizontal section retains its own theme');
});

test('street terrain: scenic paths retain their source ground', () => {
  const f=vergeFixture();f.index.dressingLines=[];
  const feature={id:9,type:2,tags:{class:'path'},geom:[[{x:1.5,y:6.5},{x:10.5,y:6.5}]]};
  f.transportation={extent:12,features:[feature]};
  f.scenic={ext:12,lines:new Map([[Streets.lineKey(feature,0),[[2,5,'shore']]]])};
  const before=JSON.stringify(Array.from(f.grid));
  paintVerge(f);
  assert.eq(JSON.stringify(Array.from(f.grid)),before);
});

test('street terrain: only opted-in path themes paint their floor and verge', () => {
  for (const row of SV.STREET_VARIANTS.filter(row => row.size === 'path' || row.pathWeight)) {
    const f=vergeFixture(row.id), N=f.N;
    f.index.dressingLines[0].size='path';
    f.grid.fill(T.SAND); for (let x=1;x<11;x++) f.grid[6*N+x]=T.PATH;
    f.streetGround=new Uint8Array(N*N);
    const painted=paintVerge(f);
    const enabled=['grassy_lane','old_growth_path','spider_path','poison_path','barricade'].includes(row.id);
    assert.eq(f.grid[6*N+5],T.PATH,'path remains a physical path');
    assert.eq(f.grid[5*N+5],enabled ? SV.terrainFor(row.id) : T.SAND,row.id+' verge policy');
    assert.eq(f.streetGround[6*N+5],enabled ? SV.terrainFor(row.id)+1 : 0,row.id+' floor policy');
    assert.eq(Boolean(painted[5*N+5]),enabled);
    assert.eq(f.grid[2*N+5],T.SAND,'outside the buffer retains its source terrain');
  }
});

test('street terrain: opted-in path influence still yields to Nexus ground and access exclusions', () => {
  const f=vergeFixture('old_growth_path'), N=f.N;
  f.index.dressingLines[0].size='path'; f.grid.fill(T.SAND);
  for (let x=1;x<11;x++) f.grid[6*N+x]=T.PATH;
  f.zone={coverage:new Uint8Array(N*N)};
  f.zone.coverage[6*N+3]=1; f.zone.coverage[5*N+3]=1;
  f.spawnWhy[6*N+4]=WorldGen.SPAWN_WHY.RESTRICTED;
  f.streetGround=new Uint8Array(N*N); paintVerge(f);
  assert.eq(f.streetGround[6*N+3],0,'Nexus path floor retains the Nexus underlay');
  assert.eq(f.grid[5*N+3],T.SAND,'Nexus verge retains its ground');
  assert.eq(f.streetGround[6*N+4],0,'restricted path floor remains unchanged');
  assert.eq(f.streetGround[6*N+5],T.FOREST+1,'eligible path receives forest floor');
});

test('street terrain: Spider and Poison buffers remain walkable beneath unchanged paths', () => {
  for (const [variant, terrain] of [['spider_path',T.CAVE_FLOOR],['poison_path',T.WETLAND]]) {
    const f=vergeFixture(variant), N=f.N;
    f.index.dressingLines[0].size='path';
    f.grid.fill(T.GRASS); for (let x=1;x<11;x++) f.grid[6*N+x]=T.PATH;
    f.streetGround=new Uint8Array(N*N); paintVerge(f);
    assert.eq(f.streetGround[6*N+5],terrain+1);
    assert.eq(f.grid[4*N+5],terrain,'default two-cell verge');
    assert.truthy(WorldGen.isWalkable(f.grid[4*N+5]),'the themed verge remains traversable');
    assert.eq(f.grid[6*N+5],T.PATH,'the path raster code is preserved');
    assert.eq(Render.roadBackdropType({neighborNonRoadType:()=>terrain},T.PATH,0,0),terrain,
      'surface path renderer accepts its themed base material');
  }
});

test('street shrines: chosen streets seat safely and independently without a tile cap', () => {
  const build = (streets, chosen = true, blocked = false) => {
    const indexes = streets.map(([v, y]) => {
      const name = nameWhere((n, k) => SV.variantFor(k, n, 'minor') === v
        && SV.streetShrineChosen(k) === chosen, `Shrine ${v}`);
      return indexOfLines([pts([[10, y], [54, y]])], name, TX, TY, TILE_EDGE_M / EXTENT);
    });
    const index = { ...indexes[0], lines: indexes.flatMap(i => i.lines),
      dressingLines: indexes.flatMap(i => i.dressingLines), hoardPois: [] };
    const roadMask = new Uint8Array(CPE*CPE), grid = new Uint8Array(CPE*CPE).fill(T.PARK);
    for (const [, y] of streets) for (let x=10; x<=54; x++) { roadMask[y*CPE+x]=1; grid[y*CPE+x]=T.ROAD; }
    const opts = { roadMask, roadClass: new Uint8Array(CPE*CPE), spawnWhy: new Uint16Array(CPE*CPE), occupied: new Set() };
    if (blocked) opts.spawnWhy.fill(WorldGen.SPAWN_WHY.PRIVATE);
    const result = SV.dress({ index, tx:TX, ty:TY, N:CPE, tileEdgeM:TILE_EDGE_M, grid, spawnOpts: opts });
    return { result, grid, roadMask };
  };
  const { result, grid, roadMask } = build([['orchard', 25]]);
  const shrines = result.objects.filter(o => o.kind === 'grove_shrine');
  assert.eq(shrines.length, 1, 'one shrine for the orchard street');
  assert.eq(shrines[0].shrineKind, Shrines.kindForStreet('orchard'));
  assert.eq(shrines[0]._shrineStreet, 'orchard');
  const ix = cellOf(shrines[0].x, TX), iy = cellOf(shrines[0].y, TY);
  assert.falsy(roadMask[iy*CPE+ix], 'off the road');
  assert.truthy(WorldGen.isSpawnCell(grid, CPE, CPE, ix, iy,
    { roadMask, roadClass: new Uint8Array(CPE*CPE), spawnWhy: new Uint16Array(CPE*CPE), occupied: new Set() }, 'attractor'),
    'an attractor seat: open ground outside every buffer');
  assert.eq(JSON.stringify(shrines), JSON.stringify(build([['orchard', 25]]).result.objects.filter(o => o.kind === 'grove_shrine')),
    'stable rebuild');
  const many = build([['orchard', 10], ['toadstool', 30], ['overgrown', 50]]).result.objects.filter(o => o.kind === 'grove_shrine');
  assert.eq(many.length, 3, 'every selected street seats, even above the former cap: ' + many.map(o => o._shrineStreet).join(','));
  const reversed = build([['overgrown', 50], ['toadstool', 30], ['orchard', 10]]).result.objects.filter(o => o.kind === 'grove_shrine');
  assert.eq(JSON.stringify(many), JSON.stringify(reversed), 'street input order does not choose winners');
  assert.eq(build([['orchard', 25]], false).result.objects.filter(o => o.kind === 'grove_shrine').length, 0,
    'the other half receive no shrine');
  assert.eq(build([['orchard', 25]], true, true).result.objects.filter(o => o.kind === 'grove_shrine').length, 0,
    'selected streets still cannot place on private ground');
  const plain = build([['overgrown', 25]]).result.objects.filter(o => o.kind === 'grove_shrine');
  assert.eq(plain[0].shrineKind, 'moss_cairn');
});

test('street shrines: half of canonical street keys qualify and every road variant has a kind', () => {
  assert.eq(Shrines.STREET_SHRINE_CHANCE, 0.5);
  let chosen = 0;
  for (let i = 0; i < 10000; i++) {
    const name = 'Shrine frequency ' + i;
    const key = SV.streetKey(name, TX, TY);
    if (SV.streetShrineChosen(key)) chosen++;
    assert.eq(SV.streetShrineChosen(key), SV.streetShrineChosen(SV.streetKey(name, TX + 1, TY)),
      'adjacent tiles agree on a named street');
  }
  assert.inRange(chosen / 10000, 0.45, 0.55, 'roughly half, without a tile-density cap');
  for (const row of SV.STREET_VARIANTS.filter(row => !row.baseline && ['minor', 'major'].includes(row.size))) {
    assert.truthy(Shrines.kindForStreet(row.id), row.id + ' has a shrine kind');
  }
});

test('authored street obstacles: the shared tier policy replaces special road permissions', () => {
  const W=WorldGen, grid=new Uint8Array([T.ROAD]), roadMask=new Uint8Array([1]);
  const mask=new Uint32Array([W.SPAWN_WHY.ROAD|W.SPAWN_WHY.TERRAIN]);
  const opts={roadMask,spawnWhy:mask,occupied:new Set(),gameplayTiers:new Uint8Array([2])};
  const ok=cls=>W.isSpawnCell(grid,1,1,0,0,opts,cls);
  for(const cls of W.SPAWN_CLASSES) assert.eq(ok(cls),GameplayTiers.allowed(2,cls),'Calm '+cls);
  opts.gameplayTiers[0]=3;assert.falsy(ok('streetObstacle'),'Passing refuses obstacle hazards');
  assert.truthy(ok('minor'),'Passing permits ordinary scenery');
  opts.gameplayTiers[0]=4;
  for(const cls of W.SPAWN_CLASSES) assert.falsy(ok(cls),'Excluded '+cls);
  opts.gameplayTiers[0]=2;opts.occupied.add(0);assert.falsy(ok('streetObstacle'));opts.occupied.clear();
  for(const t of [T.WATER,T.BUILDING,T.CAVE_WALL,T.EXCLUSION_ROCK]) {
    grid[0]=t;assert.falsy(ok('streetObstacle'),'live physical terrain '+t);
  }
});

test('barricade scenery: perpendicular lines fit the painted influence', () => {
  const {d,r}=dressedVariants();
  const generated = [...(r.streetDress?.objects || []), ...(r.streetDress?.wildplants || [])]
    .filter(o => o._street === 'barricade' && o._streetScenery);
  assert.gt(generated.length, 6, 'actual rasterization keeps barricades through clustered grass cover');
  const pieces=[...d.objects,...d.wildplants].filter(o=>o._street==='barricade'&&o._streetScenery&&!o._streetScatter);
  const rows=new Map();
  for(const o of pieces){const y=cellOf(o.y,TY);if(!rows.has(y))rows.set(y,[]);rows.get(y).push(cellOf(o.x,TX));}
  assert.truthy([...rows.values()].some(xs=>xs.length>=2*SV.TERRAIN_VERGE_CELLS),'multiple pieces span both painted verges');
  assert.truthy(pieces.some(o=>o.kind==='stakes'));
  assert.truthy(pieces.some(o=>o.crop==='barricade'));
  assert.eq(SV.BARRICADE_VERGE_MAX_CELLS,SV.VERGE_MAX_CELLS);
  const crossingRows = [...rows.keys()].sort((a, b) => a - b);
  assert.gt(crossingRows.length, 1, 'the road has repeated crossings');
  for (let i = 1; i < crossingRows.length; i++) {
    const gapM = (crossingRows[i] - crossingRows[i - 1]) * WorldGen.CELL_M;
    assert.inRange(gapM, 43, 57, 'single barricade layers sit about 50 m apart after cell snapping');
  }
});

test('medium and large roads remain free of themed obstacles, including diagonal pavement', () => {
  for (const roadClass of ['secondary', 'primary', 'motorway']) {
    for (const diagonal of [false, true]) {
      const line = diagonal
        ? [{ x: (32 - 23 / Math.hypot(23, 23.5)) * CELL_MVT,
            y: (32 - 23.5 / Math.hypot(23, 23.5)) * CELL_MVT },
            { x: 55 * CELL_MVT, y: 55.5 * CELL_MVT }]
        : pts([[32, 32], [32, 63]]);
      const r = WorldGen.rasterizeTile([
        { name: 'landcover', features: [{ type: 3, tags: { class: 'meadow' }, geom: [wholeTile()] }] },
        { name: 'transportation', extent: EXTENT, features: [
          { type: 2, tags: { class: roadClass }, geom: [line] },
        ] },
        { name: 'transportation_name', extent: EXTENT, features: [
          { type: 2, tags: { name: BARR }, geom: [line] },
        ] },
      ], CPE, TX, TY, TILE_EDGE_M);
      const pieces = [...r.streetDress.objects, ...r.streetDress.wildplants]
        .filter(o => o._street === 'barricade' && o._streetScenery);
      const occupied = new Set(pieces.map(o => cellOf(o.y, TY) * CPE + cellOf(o.x, TX)));
      // The first diagonal crossing reaches this paved tile whose center
      // is outside a secondary road's 4.5 m half-width. Treating it as verge
      // used to reject its road terrain and stop the barrier mid-crossing.
      const x = diagonal ? 34 : 32, y = diagonal ? 33 : 36, i = y * CPE + x;
      assert.truthy(WorldGen.isRoadTerrain(r.grid[i]), `${roadClass}: fixture checks actual pavement`);
      assert.truthy(r.spawnWhy[i] & WorldGen.SPAWN_WHY.TERRAIN, 'ordinary terrain spawn exclusion remains');
      assert.falsy(occupied.has(i), `${roadClass}: pavement remains unobstructed`);
      assert.eq(pieces.length, 0, 'medium and large roads have no barricade dressing');
      assert.truthy(r.streetIndex.lines.every(rec => rec.variant === null), 'all major source lines remain plain');
      assert.eq(r.streetIndex.dressingLines.length, 0, 'no themed sections are assigned');
    }
  }
});


test('Goblin Gang Street: deterministic barrel stacks leave creatures to the regular spawner', () => {
  const row = SV.VARIANT_BY_ID.goblin_gang;
  assert.eq(row.size, 'minor');
  const grid = new Uint8Array(CPE * CPE).fill(T.GRASS);
  const roadMask = new Uint8Array(grid.length), roadClass = new Uint8Array(grid.length);
  const streetArea = new Uint8Array(grid.length);
  for (let y = 28; y <= 34; y++) for (let x = 8; x <= 55; x++) {
    streetArea[y * CPE + x] = row.code;
    if (y >= 30 && y <= 32) { grid[y * CPE + x] = T.ROAD; roadMask[y * CPE + x] = 1; }
  }
  const rec = { variant: row.id, key: 'gang-test', lineKey: 'gang-test', size: 'minor',
    line: pts([[10, 31], [53, 31]]), halfW: 7 };
  const index = { extent: EXTENT, lines: [rec], vehicleLines: [], hoardPois: [], roadClass };
  function run(blocked = false) {
    const spawnOpts = { roadMask, roadClass, occupied: new Set(), pois: [] };
    if (blocked) spawnOpts.spawnWhy = new Uint16Array(grid.length).fill(WorldGen.SPAWN_WHY.PRIVATE);
    const d = SV.dress({ index, tx: TX, ty: TY, N: CPE, tileEdgeM: TILE_EDGE_M, grid, spawnOpts });
    return { d, spawnOpts };
  }
  const { d, spawnOpts } = run();
  const barrels = d.objects.filter(o => o.barrel && o._street === row.id);
  assert.eq(barrels.length, 30);
  assert.eq(d.lairs.length, 0, 'no fixed gang posts');
  assert.eq(JSON.stringify(d), JSON.stringify(run().d), 'stable ids and positions');
  const blocked = run(true).d;
  assert.eq(blocked.lairs.length, 0);
  assert.eq(blocked.objects.filter(o => o.barrel).length, 0);
});

// ── House barrels on plain Small streets ────────────────────────────────
// A plain Small street along row 6 (halfW half a cell: the verge's k = 1 is
// row 5 / row 7). North of it a HOUSE (T.BUILDING, rows 2-3, cols 3-5: the
// ray hits its wall at k = 3, its frontage is rows 5 and 4), a FORT
// (BUILDING_MED, rows 2-3, cols 8-9) and a house out of reach (row 0, cols
// 1-2: k = 6). South a second house (rows 9-10, cols 7-8).
function houseFixture(tx = 0, ty = 0, over = {}) {
  const N = 12;
  const grid = new Uint8Array(N * N).fill(T.GRASS);
  const roadMask = new Uint8Array(N * N), spawnWhy = new Uint16Array(N * N);
  for (let x = 1; x < 11; x++) { grid[6 * N + x] = T.ROAD; roadMask[6 * N + x] = 1; spawnWhy[6 * N + x] = WorldGen.SPAWN_WHY.ROAD; }
  for (const y of [2, 3]) for (const x of [3, 4, 5]) grid[y * N + x] = T.BUILDING;
  for (const y of [2, 3]) for (const x of [8, 9]) grid[y * N + x] = T.BUILDING_MED;
  for (const x of [1, 2]) grid[x] = T.BUILDING;
  for (const y of [9, 10]) for (const x of [7, 8]) grid[y * N + x] = T.BUILDING;
  for (let i = 0; i < N * N; i++) if (grid[i] !== T.GRASS && grid[i] !== T.ROAD) spawnWhy[i] = WorldGen.SPAWN_WHY.TERRAIN;
  const rec = { key: 'plain', name: 'Plain Street', size: 'minor', variant: null, variantRanges: null,
    halfW: 3.5, lineKey: 'plain-row-6', line: [{ x: 1.5, y: 6.5 }, { x: 10.5, y: 6.5 }], ...over };
  const index = { extent: N, lines: [rec], dressingLines: [] };
  const spawnOpts = { roadMask, spawnWhy, occupied: new Set() };
  return { N, grid, roadMask, spawnWhy, index, rec, spawnOpts, tx, ty };
}
const houseBarrels = (f) => SV.dress({ index: f.index, tx: f.tx, ty: f.ty, N: f.N, tileEdgeM: f.N * 7,
  grid: f.grid, spawnOpts: f.spawnOpts }).objects.filter(o => /^h(?:barrel|crate)_/.test(o.id));
const cellsOf = (f, list) => list.map(o => ({ ix: Math.floor((o.x - f.tx * f.N * 7) / 7), iy: Math.floor((o.y - f.ty * f.N * 7) / 7) }));
const northOf = (f) => cellsOf(f, houseBarrels(f)).filter(c => c.iy < 6);

test('house barrels: 0-2 per house, on the verge between the house and the street', () => {
  assert.eq(SV.HOUSE_BARRELS_MAX, 2);
  assert.eq(JSON.stringify(SV.HOUSE_BARREL_ODDS), JSON.stringify([0.5, 0.4, 0.1]), 'quieter plain streets');
  let north = 0, south = 0, seen = new Set();
  for (let tx = 0; tx < 120; tx++) {
    const f = houseFixture(tx, 3), got = cellsOf(f, houseBarrels(f));
    for (const o of houseBarrels(f)) assert.truthy(o.kind === 'chest' && o._houseFront && (o.barrel === true || (o.crate && o.tierSeed === 1)), 'a loot barrel or a tier-1 crate');
    const n = got.filter(c => c.iy < 6), s = got.filter(c => c.iy > 6);
    assert.lte(n.length, 2, 'at most two before the north house'); assert.lte(s.length, 2, 'and the south');
    for (const c of n) assert.truthy(c.ix >= 3 && c.ix <= 5 && (c.iy === 4 || c.iy === 5), `north frontage only: ${c.ix},${c.iy}`);
    for (const c of s) assert.truthy(c.ix >= 7 && c.ix <= 8 && (c.iy === 7 || c.iy === 8), `south frontage only: ${c.ix},${c.iy}`);
    assert.eq(got.filter(c => c.iy === 5 && c.ix >= 1 && c.ix <= 2).length, 0, 'the house out of reach stands none');
    assert.eq(got.filter(c => c.iy === 5 && c.ix >= 8).length, 0, 'the fort stands none');
    north += n.length; south += s.length; seen.add(n.length);
  }
  assert.eq([...seen].sort().join(','), '0,1,2', 'every count of 0, 1 and 2 occurs');
  assert.inRange(north / 120, 0.4, 0.8, 'about 0.6 a house on average');
  assert.inRange(south / 120, 0.4, 0.8);
});

test('house barrels: a cluster a cell back from the kerb, the reward gate, and stable', () => {
  let f = null;
  for (let tx = 0; tx < 200 && !f; tx++) if (northOf(houseFixture(tx, 3)).length === 2) f = houseFixture(tx, 3);
  assert.truthy(f, 'a house that rolls two');
  const cells = northOf(f);
  assert.truthy(cells.every(c => c.iy === 4), 'both a cell back from the kerb cell (row 5), never on it');
  assert.eq(Math.abs(cells[0].ix - cells[1].ix), 1, 'clustered: adjacent along the frontage');
  assert.eq(JSON.stringify(houseBarrels(houseFixture(f.tx, f.ty))), JSON.stringify(houseBarrels(houseFixture(f.tx, f.ty))), 'a reload lays the same');
  // Occupied back cells pull a barrel onto the kerb cell — the last resort —
  // never into the wall.
  const g = houseFixture(f.tx, f.ty);
  for (let x = 0; x < g.N; x++) g.spawnOpts.occupied.add(4 * g.N + x);
  const back = northOf(g);
  assert.eq(back.length, 2); assert.truthy(back.every(c => c.iy === 5), 'the kerb cell, only when nothing deeper is free');
  // A frontage one cell deep (the wall at k = 2) stands its barrels on that cell.
  const one = houseFixture(f.tx, f.ty);
  for (const x of [3, 4, 5]) { one.grid[4 * one.N + x] = T.BUILDING; one.spawnWhy[4 * one.N + x] = WorldGen.SPAWN_WHY.TERRAIN; }
  assert.truthy(northOf(one).every(c => c.iy === 5), 'a one-deep frontage uses its only cell');
  // Passing replaces the old kerb reward veto for static barrels.
  const k = houseFixture(f.tx, f.ty);
  for (let x = 0; x < k.N; x++) for (const y of [4, 5]) k.spawnWhy[y * k.N + x] |= WorldGen.SPAWN_WHY.KERB;
  assert.eq(northOf(k).length, 2, 'Passing permits static barrel rewards');
  // A themed street or a Major road dresses no house barrels.
  assert.eq(houseBarrels(houseFixture(f.tx, f.ty, { variant: 'hedgerow' })).length, 0, 'a themed street');
  assert.eq(houseBarrels(houseFixture(f.tx, f.ty, { size: 'major', variant: null })).length, 0, 'a Major road');
});

test('house barrels: one in ten seats stands a tier-1 crate, decided by the seat', () => {
  assert.eq(SV.HOUSE_CRATE_SHARE, 0.1);
  let all = 0, crates = 0;
  for (let tx = 0; tx < 400; tx++) for (const o of houseBarrels(houseFixture(tx, 11))) {
    all++;
    if (o.crate) { crates++; assert.truthy(/^hcrate_/.test(o.id) && o.tierSeed === 1 && !o.barrel, 'a dead-end style crate'); }
    else assert.truthy(o.barrel === true && /^hbarrel_/.test(o.id));
  }
  assert.gt(all, 300);
  assert.inRange(crates / all, 0.06, 0.14, 'about a tenth are crates');
});

test('house barrels: a terrace rolls a house per frontage span', () => {
  // One joined footprint along the whole north verge: rows 2-3, cols 1..10
  // (ten samples) — two spans of HOUSE_FRONT_SPAN_CELLS, up to four barrels.
  assert.eq(SV.HOUSE_FRONT_SPAN_CELLS, 6);
  let most = 0;
  for (let tx = 0; tx < 150; tx++) {
    const f = houseFixture(tx, 9);
    for (let x = 1; x < 11; x++) for (const y of [2, 3]) { f.grid[y * f.N + x] = T.BUILDING; f.spawnWhy[y * f.N + x] = WorldGen.SPAWN_WHY.TERRAIN; }
    for (const x of [1, 2]) { f.grid[x] = T.GRASS; f.spawnWhy[x] = 0; }
    const n = northOf(f).length;
    assert.lte(n, 4); most = Math.max(most, n);
  }
  assert.gt(most, 2, 'a terrace stands more than one house\'s worth');
});

// ── Berry Lane / Berry Trail ─────────────────────────────────────────────
// The lane on row 6 of vergeFixture (halfW half a cell): its bushes stand on
// rows 5 and 7 (k = 1) or, where a seat is taken, rows 4 and 8 (walk 2).
function berryLane(tx, variant = 'berry', key = `berry-${tx}`) {
  const f = vergeFixture(variant);
  f.index.dressingLines[0].key = key;
  const d = SV.dress({ ...f, tx, ty: 0, tileEdgeM: f.N * 7,
    spawnOpts: { roadMask: f.roadMask, spawnWhy: f.spawnWhy, occupied: new Set() } });
  const cellOfM = v => Math.floor((v - 0) / 7);
  const bushes = d.wildplants.filter(p => /^wp_berrylane_/.test(p.id))
    .map(p => ({ ...p, ix: cellOfM(p.x - tx * f.N * 7), iy: cellOfM(p.y) }));
  return { d, bushes, f };
}
test('berry lane: a Small-road row and a path row, appended last, bushes of every kind on both verges', () => {
  const lane = SV.VARIANT_BY_ID.berry, trail = SV.VARIANT_BY_ID.berry_trail;
  assert.eq(lane.size, 'minor'); assert.eq(lane.share, 0.05);
  assert.eq(trail.size, 'path'); assert.eq(trail.pathWeight, 0.04);
  assert.eq(trail.code, lane.code + 1); assert.eq(SV.VARIANT_BY_ID.pottery.code, trail.code + 1, 'only Pottery Road after them');
  assert.eq(lane.art, 'street_berry', 'dedicated berry lane painting');
  assert.eq(SV.VERGE_ROWS.berry, SV.VERGE_ROWS.berry_trail, 'road and trail share their two-row layout');
  assert.falsy(SV.APPROVED_DECORATIONS.some(p=>p.art==='yellow_flowers'&&p.variants.some(id=>['berry','berry_trail'].includes(id))),'neither berry route adds yellow flowers');
  let named = 0, plain = 0;
  for (let i = 0; i < 20000; i++) {
    if (SV.variantFor(`s${i}|0,0`, `Maple ${i}`, 'minor') === 'berry') plain++;
    if (SV.variantFor(`s${i}|0,0`, `Blueberry ${i}`, 'minor') === 'berry') named++;
  }
  assert.gt(named, plain * 2, `a berry street is likelier a Berry Lane (${named} vs ${plain})`);
  const counts = {}, total = { n: 0 };
  let thorns = 0, gold = 0;
  const berryRows = new Set();
  for (let tx = 0; tx < 300; tx++) {
    const { bushes } = berryLane(tx, 'berry');
    for (const b of bushes) {
      assert.truthy(b.iy !== 6 && Math.abs(b.iy - 6) <= 2, `on a verge: ${b.ix},${b.iy}`);
      assert.truthy(['shrub', 'berry', 'poisonberry', 'goldenberry'].includes(b.crop), b.crop);
      assert.truthy(b._street === 'berry' || b._street === 'berry_trail');
      counts[b.crop] = (counts[b.crop] || 0) + 1; total.n++;
      berryRows.add(b.iy - 6);
      if (b._streetArt === 'bramble') { thorns++; assert.eq(b.crop, 'shrub', 'a thorn is a shrub in its bramble look'); }
      if (b.crop === 'goldenberry') { gold++; assert.falsy(b._streetArt, 'a golden bush wears no other look'); }
    }
  }
  assert.gt(total.n, 2000, 'both verges are lined');
  assert.eq([...berryRows].sort((a,b)=>a-b).join(),'-2,-1,1,2','two rows on both sides, no bushes outside them');
  for (const [name,count,share] of [['plain',counts.shrub-thorns,.48],['berry',counts.berry,.25],['poison',counts.poisonberry,.15],['thorn',thorns,.10],['golden',gold,.02]])
    assert.inRange(count/total.n,share-.015,share+.015,name+' keeps its configured share without a second gold roll');
  for (const crop of ['shrub', 'berry', 'poisonberry']) assert.gt(counts[crop], total.n / 10, `${crop} bushes are common`);
  assert.inRange(thorns / total.n, .07, .13, 'thorns are occasional');
  assert.lte(thorns / total.n, SV.BERRY_LANE_THORN_MAX, 'but never more than a third of the bushes');
  assert.inRange(SV.BERRY_LANE_BUSHES.find(b => b.art === 'bramble').below - SV.BERRY_LANE_BUSHES[2].below, 0.1 - 1e-9, 0.1 + 1e-9, 'the table says so');
  assert.inRange(gold / total.n, GOLDEN_BUSH_SHARE.street * 0.6, GOLDEN_BUSH_SHARE.street * 1.5, 'one bush in fifty is golden');
  assert.eq(GOLDEN_BUSH_SHARE.street, 1 / 50);
  const a = berryLane(7), b = berryLane(7);
  assert.eq(JSON.stringify(a.bushes), JSON.stringify(b.bushes), 'a reload lays the same bushes');
});

test('berry lane: goblin runts hide behind the bushes — one-runt ambush posts, a third of them held', () => {
  assert.eq(SV.creatureRequestMembers({rule:'street_berry'}).length,1);
  assert.eq(SV.CREATURE_REQUEST_RULES.street_berry[0].kind,'goblin_runt');
  assert.eq(SV.BERRY_RUNT_CHANCE, 1 / 3);
  let posts = 0, lanes = 0;
  for (let tx = 0; tx < 200; tx++) {
    const { d } = berryLane(tx);
    const runts = d.creatureRequests.filter(l => l.rule === 'street_berry');
    for (const r of runts) {
      const iy = Math.floor(r.ly / 7);
      assert.truthy(iy === 4 || iy === 8, `behind the bush row: row ${iy}`);
    }
    posts += runts.length; lanes++;
  }
  // The 63 m lane holds two 40 m posts (at 20 m and 60 m), a third of them held.
  assert.inRange(posts / lanes, 0.45, 0.85, 'a third of the posts are held');
  assert.eq(JSON.stringify(berryLane(3).d.lairs), JSON.stringify(berryLane(3).d.lairs), 'stable');
  const N=64,edge=N*7,grid=new Uint8Array(N*N).fill(WorldGen.T.GRASS);
  const entry={cellsPerEdge:N,grid,objects:[],buildingShapes:[],_spawnOpts:{occupied:new Set(),roadMask:new Uint8Array(N*N),spawnWhy:new Uint16Array(N*N)}};
  const cand={tier:'street_berry',sid:'berry-runt-test',tx:0,ty:0,ox:0,oy:0,lx:32.5*7,ly:32.5*7,ix:32,iy:32,halfW:0,halfH:0};
  const guards=streetResidents(entry,[cand]);
  assert.eq(guards.length,1);
  assert.truthy(guards[0].kind==='goblin_runt'&&guards[0].ambush,'finite street request retains one ambusher');
});

// ── Pottery Road ─────────────────────────────────────────────────────────
// The road on row 6 of vergeFixture (halfW half a cell): its front rank
// stands on rows 5 and 7 (k = 1), with its back rank on rows 4 and 8
// (k = 2). An occupied seat leaves a gap in its row.
function potteryRoad(tx, key = `pottery-${tx}`, over = {}) {
  const f = vergeFixture('pottery');
  f.index.dressingLines[0].key = key;
  if (over.kerb) for (let x = 0; x < f.N; x++) for (const y of [4, 5, 7, 8]) f.spawnWhy[y * f.N + x] |= WorldGen.SPAWN_WHY.KERB;
  const occupied = new Set(over.occupied || []);
  const d = SV.dress({ ...f, tx, ty: 0, tileEdgeM: f.N * 7,
    spawnOpts: { roadMask: f.roadMask, spawnWhy: f.spawnWhy, occupied } });
  const cellOfM = v => Math.floor(v / 7);
  const pots = d.objects.filter(o => /^pot_/.test(o.id))
    .map(o => ({ ...o, ix: cellOfM(o.x - tx * f.N * 7), iy: cellOfM(o.y) }));
  return { d, pots, f };
}
test('Berry Trail: matches the Lane bush mix and two verge rows, retaining its large bear', () => {
  const counts={plain:0,berry:0,poison:0,thorn:0,golden:0}, rows=new Set();let total=0;
  for (let tx=0;tx<300;tx++) {
    const trail=berryLane(tx,'berry_trail');
    for(const bush of trail.bushes) {
      const kind=bush._streetArt==='bramble'?'thorn':({shrub:'plain',berry:'berry',poisonberry:'poison',goldenberry:'golden'})[bush.crop];
      assert.truthy(kind,'only the five configured bush kinds');counts[kind]++;total++;rows.add(bush.iy-6);
      assert.inRange(Math.abs(bush.iy-6),1,2,'bush stays inside two-row influence');
    }
    assert.eq(trail.d.creatureRequests.filter(l=>l.rule==='street_forest_bear').length,1,'one large bear encounter');
  }
  assert.eq([...rows].sort((a,b)=>a-b).join(),'-2,-1,1,2');
  for(const [kind,share] of Object.entries({plain:.48,berry:.25,poison:.15,thorn:.10,golden:.02}))
    assert.inRange(counts[kind]/total,share-.015,share+.015,kind+' matches the Lane share');
  assert.eq(SV.CREATURE_REQUEST_RULES.street_forest_bear[0].kind,'giant_bear');
});

test('pottery road: a Small-road row, appended last, two ranks of clay pots starting directly beside the road', () => {
  const row = SV.VARIANT_BY_ID.pottery;
  assert.eq(row.size, 'minor'); assert.eq(row.share, 0.05); assert.eq(row.code, SV.VARIANT_BY_ID.trade.code - 1, 'older row codes stay stable');
  assert.eq(row.art, 'street_pottery', 'dedicated pottery painting'); assert.eq(row.sectionMaxM, 250);
  assert.truthy(Shrines.kindForStreet('pottery'), 'its shrine kind');
  assert.eq(SV.POTTERY_GAP, 0); assert.eq(SV.POTTERY_BACK_GAP, 0);
  let named = 0, plain = 0;
  for (let i = 0; i < 20000; i++) {
    if (SV.variantFor(`s${i}|0,0`, `Maple ${i}`, 'minor') === 'pottery') plain++;
    if (SV.variantFor(`s${i}|0,0`, `Kiln ${i}`, 'minor') === 'pottery') named++;
  }
  assert.gt(named, plain * 2, `a kiln street is likelier a Pottery Road (${named} vs ${plain})`);
  let front = 0, back = 0, samples = 0, signSeats = 0, north = 0, south = 0;
  for (let tx = 0; tx < 200; tx++) {
    const { pots, d } = potteryRoad(tx);
    signSeats += d.objects.filter(o => o.kind === 'roadsign').length;
    samples += 9 * 2;   // the line spans nine cells (x 1.5 to 10.5): a sample each, two sides
    for (const p of pots) {
      assert.truthy(p.kind === 'chest' && p.barrel === true && p.barrelStyle === 'clay_pot' && p._street === 'pottery', 'a generated clay pot');
      assert.truthy([4, 5, 6, 7, 8].includes(p.iy), `adjacent front and back rows: ${p.ix},${p.iy}`);
      if (p.iy === 6) continue;
      if (p.iy < 6) north++; else south++;
      if (p.iy === 5 || p.iy === 7) front++; else back++;
    }
  }
  assert.eq(front + signSeats, samples, 'every front seat holds a pot or the roadside sign');
  assert.inRange(back / samples, 1 - SV.POTTERY_BACK_GAP - 0.05, 1 - SV.POTTERY_BACK_GAP + 0.05, 'POTTERY_BACK_GAP of the back seats are left empty');
  assert.inRange(north / south, 0.8, 1.25, 'both verges');
  const a = potteryRoad(7), b = potteryRoad(7);
  assert.eq(JSON.stringify(a.pots), JSON.stringify(b.pots), 'a reload lays the same pots');
  // A taken front seat leaves a gap; it cannot displace the row outward.
  const g = potteryRoad(7, 'pottery-7', { occupied: Array.from({ length: 12 }, (_, x) => 5 * 12 + x) });
  assert.truthy(g.pots.length > 0 && g.pots.filter(p => p.iy < 6).every(p => p.iy === 4), 'only the existing back rank remains');
  // Passing keeps static pots eligible while suppressing hazards and fast movers.
  assert.gt(potteryRoad(7, 'pottery-7', { kerb: true }).pots.length, 0, 'Passing permits static pottery rewards');
});

// ── Trade Row ─────────────────────────────────────────────────────────────
// The road on row 6 of vergeFixture: its barrels stand on rows 5 and 7
// (k = 1), its grunt posts a cell behind them (rows 4 and 8, k = 2).
function tradeRow(tx, key = `trade-${tx}`) {
  const f = vergeFixture('trade');
  f.index.dressingLines[0].key = key;
  const d = SV.dress({ ...f, tx, ty: 0, tileEdgeM: f.N * 7,
    spawnOpts: { roadMask: f.roadMask, spawnWhy: f.spawnWhy, occupied: new Set() } });
  const cellOfM = v => Math.floor(v / 7);
  const barrels = d.objects.filter(o => /^trade_barrel_/.test(o.id))
    .map(o => ({ ...o, ix: cellOfM(o.x - tx * f.N * 7), iy: cellOfM(o.y) }));
  const grunts = d.creatureRequests.filter(l => l.rule === 'street_trade').map(l => ({ ...l, iy: cellOfM(l.ly) }));
  return { d, barrels, grunts };
}
test('trade row: a Small-road row, appended last, barrels directly beside the road and grunt pairs behind them', () => {
  const row = SV.VARIANT_BY_ID.trade;
  assert.eq(row.size, 'minor'); assert.eq(row.share, 0.04); assert.eq(row.code, SV.VARIANT_BY_ID.rocky_path.code - 1, 'older row codes stay stable');
  assert.eq(row.art, 'street_trade', 'dedicated trade row painting'); assert.eq(row.sectionMaxM, 250);
  assert.truthy(Shrines.kindForStreet('trade'), 'its shrine kind');
  assert.eq(SV.TRADE_BARREL_GAP, 0.3); assert.eq(SV.TRADE_GRUNT_STEP_M, 25); assert.eq(SV.TRADE_GRUNT_CHANCE, 2 / 3);
  assert.eq(SV.creatureRequestMembers({rule:'street_trade'}).length,3);
  assert.eq(SV.CREATURE_REQUEST_RULES.street_trade.map(r=>r.kind).join(),'thief,goblin_runt');
  assert.eq(SV.CREATURE_REQUEST_RULES.street_trade.map(m => `${m.kind}:${m.count}`).join(','), 'thief:1,goblin_runt:2', 'the thief leads');
  assert.truthy(EnemyRoster.get('thief').hitAndRun, 'the Trade Row thief cuts purses like any thief');
  let named = 0, plain = 0;
  for (let i = 0; i < 20000; i++) {
    if (SV.variantFor(`s${i}|0,0`, `Maple ${i}`, 'minor') === 'trade') plain++;
    if (SV.variantFor(`s${i}|0,0`, `Market ${i}`, 'minor') === 'trade') named++;
  }
  assert.gt(named, plain * 2, `a market street is likelier a Trade Row (${named} vs ${plain})`);
  let total = 0, samples = 0, posts = 0, roads = 0;
  for (let tx = 0; tx < 200; tx++) {
    const { barrels, grunts } = tradeRow(tx);
    samples += 10 * 2; roads++;
    for (const b of barrels) {
      assert.truthy(b.kind === 'chest' && b.barrel === true && b.barrelStyle === 'barrel' && b._street === 'trade', 'a generated wooden barrel');
      assert.eq(b.iy, b.iy < 6 ? 5 : 7, `adjacent to the road: ${b.ix},${b.iy}`);
      total++;
    }
    for (const g of grunts) { assert.truthy(g.iy === 4 || g.iy === 8, `behind the barrel row: ${g.iy}`); posts++; }
  }
  // The grunt posts take a few seats first, so a little under the gap's share.
  assert.inRange(total / samples, 1 - SV.TRADE_BARREL_GAP - 0.12, 1 - SV.TRADE_BARREL_GAP + 0.05, 'about TRADE_BARREL_GAP of the seats are left empty');
  // Ten cells of road: two or three posts, two thirds of them held.
  assert.inRange(posts / roads, 1.2, 2.3, 'about two grunt posts on the fixture\'s road');
  const a = tradeRow(7), b = tradeRow(7);
  assert.eq(JSON.stringify([a.barrels, a.grunts]), JSON.stringify([b.barrels, b.grunts]), 'a reload lays the same');
});
test('Way of Variety adds crop plants and low-tier deposits without generated trees', () => {
  const build = () => {
    const N = 64, rec = { key: 'variety-specials', variant: 'way_of_variety', size: 'minor', halfW: 3.5,
      line: [{ x: 1.5, y: 32.5 }, { x: 62.5, y: 32.5 }] };
    return SV.dress({ index: { extent: N, dressingLines: [rec] }, N,
      grid: new Uint8Array(N * N).fill(T.GRASS), tx: 0, ty: 0, tileEdgeM: N * 7,
      spawnOpts: { roadMask: new Uint8Array(N * N), spawnWhy: new Uint16Array(N * N), occupied: new Set() } });
  };
  const result = build(), crops = result.wildplants.filter(p => ['potato', 'cress', 'onion', 'nut'].includes(p.crop));
  assert.gt(crops.length, 5, 'crop plants appear among the common finds');
  assert.lt(crops.length, result.wildplants.length / 3, 'crop plants stay occasional');
  assert.truthy(crops.every(p => p.kind === 'wildplant' && itemTierOf(p.crop, 1) <= 2), 'real T1–T2 crop plants');
  assert.falsy(result.objects.some(o => ['tree', 'fruittree', 'tree_stump'].includes(o.kind)), 'no generated trees');
  const copper = result.objects.filter(o => o.kind === 'mineralrock' && o.yieldTier === 2 && !o.deposit);
  const quartz = result.objects.filter(o => o.kind === 'mineralrock' && o.deposit === 'quartz');
  assert.gt(copper.length, 0, 'ordinary copper deposits');
  assert.gt(quartz.length, 0, 'rose quartz deposits');
  assert.truthy([...copper, ...quartz].every(o => o.requiredTier === 1), 'existing low-tier mining semantics');
  assert.eq(JSON.stringify(build()), JSON.stringify(result), 'same cells reproduce plants and deposits');
  assert.truthy(SV.VARIANT_BY_ID.way_of_variety.materialLooks.tree, 'satellite tree appearance remains');
});

test('Variety decoration rows have no random empty seats on either side', () => {
  for(const halfW of [1.25,3.5]) {
    const f=vergeFixture('way_of_variety');f.index.dressingLines[0].halfW=halfW;
    const result=SV.dress({...f,tx:0,ty:0,tileEdgeM:f.N*7,
      spawnOpts:{roadMask:f.roadMask,spawnWhy:f.spawnWhy,occupied:new Set()}});
    const cells=new Set([...result.objects,...result.wildplants].map(o=>Math.floor(o.y/7)*f.N+Math.floor(o.x/7)));
    for(const y of [4,5,7,8])for(let x=2;x<10;x++)assert.truthy(cells.has(y*f.N+x),'all clear verge seats filled: '+x+','+y);
  }
});

test('common route themes: deterministic dressing, dense variety and shared safety gates', () => {
  const ids = ['rocky_path', 'grassy_lane', 'old_growth_path', 'haunted_forest_path', 'way_of_variety'];
  const dress = (variant, blocked = false) => {
    const f = vergeFixture(variant);
    if (blocked) f.spawnWhy.fill(WorldGen.SPAWN_WHY.RESTRICTED);
    return SV.dress({ ...f, tx: 0, ty: 0, tileEdgeM: f.N * 7,
      spawnOpts: { roadMask: f.roadMask, spawnWhy: f.spawnWhy, occupied: new Set() } });
  };
  for (const id of ids) {
    const a = dress(id), b = dress(id), blocked = dress(id, true);
    const finds = [...a.objects, ...a.wildplants];
    assert.gt(finds.length, 0, id + ' dresses its verges');
    assert.eq(JSON.stringify(finds), JSON.stringify([...b.objects, ...b.wildplants]), id + ' is stable');
    assert.eq(blocked.objects.length + blocked.wildplants.length, 0, id + ' respects restricted ground');
    if (!['rocky_path', 'grassy_lane', 'way_of_variety'].includes(id)) assert.truthy(finds.every(o => o.kind === 'ground_hole' || Math.floor(o.y / 7) !== 6), id + ' keeps ordinary dressing off the route');
  }
  const variety = dress('way_of_variety');
  const finds = [...variety.objects, ...variety.wildplants];
  assert.gt(finds.length, 30, 'variety thickly fills two verge rows per side');
  assert.gt(new Set(finds.map(o => o.crop || o.kind)).size, 4, 'variety mixes common interactables');
  assert.truthy(finds.some(o => Math.floor(o.y / 7) === 5) && finds.some(o => Math.floor(o.y / 7) === 7), 'variety adjoins both sides of the road');
  assert.truthy(finds.some(o => Math.floor(o.y / 7) === 6), 'variety stands on the road itself');
  assert.truthy(dress('haunted_forest_path').objects.filter(o => o.kind === 'tree').every(o => o._objectArt === 'dead_tree'), 'haunted trees use the shared dead-tree art');
  assert.truthy(dress('haunted_forest_path').objects.some(o => o.kind === 'headstone'), 'haunted route has headstones');
  assert.truthy(dress('old_growth_path').objects.some(o => o.kind === 'tree' && o.variant === 3), 'old growth has mature trees');
});
for (const variant of ['snare', 'barricade']) test(variant + ' debris scatters across three painted verge cells without paired rows', () => {
  assert.eq(SV.VARIANT_BY_ID[variant].terrainVergeCells,3);
  const build = (key, blocked = false) => {
    const f=vergeFixture(variant);
    f.index.dressingLines[0].key=key;
    if(blocked) f.spawnWhy.fill(WorldGen.SPAWN_WHY.RESTRICTED);
    const out=SV.dress({...f,tx:0,ty:0,tileEdgeM:f.N*7,
      spawnOpts:{roadMask:f.roadMask,spawnWhy:f.spawnWhy,occupied:new Set()}});
    return [...out.objects,...out.wildplants].filter(o=>['bone_fragments','dusty_stones','plank_fragments','muted_stones'].includes(o._streetArt));
  };
  const rows=new Set(), columns=new Set(), arts=new Set();
  let total=0;
  for(let seed=0;seed<30;seed++) {
    const key='snare-scatter-'+seed, a=build(key), b=build(key), cells=new Set();
    assert.eq(JSON.stringify(a),JSON.stringify(b),'stable seeded debris');
    for(const o of a) {
      const x=Math.floor(o.x/7),y=Math.floor(o.y/7),cell=y*12+x;
      assert.inRange(Math.abs(y-6),1,3,'inside painted verge');
      assert.falsy(cells.has(cell),'no shared occupied cell');cells.add(cell);
      rows.add(y);columns.add(x%2);arts.add(o._streetArt);total++;
    }
    assert.eq(build(key,true).length,0,'restricted ground stays empty');
  }
  assert.gt(total,30,'representative debris coverage');
  assert.eq(rows.size,6,'scatter reaches every setback on both sides');
  assert.eq(columns.size,2,'scatter is not locked to alternating columns');
  assert.truthy(arts.has('plank_fragments')&&arts.has('dusty_stones'),'rocks and planks appear');
});

test('approved decorations retain collectible identities and one shared bare-tree family', () => {
  const byArt = Object.fromEntries(SV.APPROVED_DECORATIONS.map(r=>[r.art,r]));
  for (const [art,crop] of Object.entries({white_flower:'white_flower',yellow_flowers:'yellow_flower',
    golden_flowers:'golden_flower',young_fern:'young_fern',bone_fragments:'bone_fragments',
    dark_rubble:'flint',plank_fragments:'driftwood',golden_bowl:'golden_bowl',green_slick:'slime_slick'}))
    assert.eq(byArt[art].crop,crop,art+' uses its intended interaction');
  assert.eq(wildplantOutput('bone_fragments'),'bone');
  for(const variant of ['burned','thorny','spider_path','haunted_forest_path'])
    assert.truthy(byArt.dead_tree.variants.includes(variant),'same bare family on '+variant);
  assert.eq(byArt.healing_mushrooms.extra.gasKind,'healing');
  assert.eq(byArt.dark_urn.extra.barrelStyle,'street_decor_dark_urn');
  assert.truthy(byArt.healing_mushrooms.weight<.1,'healing clusters remain rare among ordinary fungi');
  for(const variant of ['orchard','old_growth_path'])
    assert.truthy(byArt.mossy_tree.variants.includes(variant),'approval reaches every suggested route');
});

test('paralytic routes seed one creeping-vine colony and remain eligible for Small roads and paths', () => {
  const row=SV.VARIANT_BY_ID.paralysis_path;
  assert.eq(row.size,'minor'); assert.gt(row.share,0); assert.gt(row.pathWeight,0);
  const f=vergeFixture('paralysis_path');
  const result=SV.dress({...f,tx:0,ty:0,tileEdgeM:f.N*7,
    spawnOpts:{roadMask:f.roadMask,spawnWhy:f.spawnWhy,occupied:new Set()}});
  const vines=result.wildplants.filter(p=>p.crop==='creeping_vine');
  assert.eq(vines.length,1,'one live source, not a row of independent colonies');
  assert.eq(vines[0]._vineColony,vines[0].id);
  assert.truthy(vines[0]._creepingVine);
});

test('rare healing clusters stay rare even when they are the only ground decoration', () => {
  const row=SV.approvedDecorationRows('paralysis_path')[0];
  let placed=0;
  for(let i=0;i<1000;i++) {const at={rng:()=>i/1000};row.draw(at);if(!row.skip(at))placed++;}
  assert.inRange(placed,40,70,'under seven percent of available seats, not a normalized all-healing field');
});

test('approved decorations never overlap theme obstacles or signs and regenerate identically', () => {
  for(const variant of ['hedgerow','pottery','snare','toadstool','berry_trail','slime_trail','spider_path']) {
    // A second road meets the first at its east end: the junction earns the sign.
    const draw=()=>{ const f=vergeFixture(variant);
      f.index.dressingLines.push({ key:'cross', variant, halfW:3.5, line:[{x:10.5,y:6.5},{x:10.5,y:2.5}] });
      return SV.dress({...f,tx:0,ty:0,tileEdgeM:f.N*7,
      spawnOpts:{roadMask:f.roadMask,spawnWhy:f.spawnWhy,occupied:new Set()}}); };
    const a=draw(),b=draw(),pieces=[...a.objects,...a.wildplants,...a.traps];
    const cells=pieces.map(p=>Math.floor(p.y/7)+','+Math.floor(p.x/7));
    assert.eq(new Set(cells).size,cells.length,variant+' has one interactable per cell');
    assert.eq(JSON.stringify(a),JSON.stringify(b),variant+' placement is deterministic');
    assert.truthy(a.objects.some(o=>o.kind==='roadsign'),variant+' has a junction sign');
  }
});

test('road cleanup: surface mushrooms and pots, grass-only verges, and no unwanted decorations', () => {
  const build = variant => {
    const f = vergeFixture(variant);
    return SV.dress({index:f.index,N:f.N,grid:f.grid,tx:0,ty:0,tileEdgeM:f.N*7,
      spawnOpts:{roadMask:f.roadMask,spawnWhy:f.spawnWhy,occupied:new Set()}});
  };
  for (const variant of ['toadstool', 'pottery']) {
    const d=build(variant), items=variant==='toadstool'?d.wildplants:d.objects.filter(o=>o.barrelStyle==='clay_pot');
    assert.truthy(items.some(o=>Math.floor(o.y/7)===6), variant+' has road-surface spawns');
  }
  assert.truthy(build('grassy_lane').wildplants.every(p=>p.crop==='longgrass'),'grass only');
  assert.falsy(build('orchard').wildplants.some(p=>p.crop==='white_flower'),'no Orchard white flowers');
  assert.falsy(build('berry').wildplants.some(p=>p.crop==='yellow_flower'),'no Berry Lane yellow flowers');
  const old=build('old_growth_path');
  assert.falsy(old.objects.some(o=>o.kind==='tree_stump'),'no generated Old Growth stumps');
  assert.falsy(old.wildplants.some(p=>['shrub','berry','poisonberry'].includes(p.crop)),'no Old Growth bushes');
});

test('Grassy Lane fills its road and both verges with unique harvestable grass', () => {
  const build = (blocked = false, major = false, duplicate = false) => {
    const f = vergeFixture('grassy_lane');
    if (blocked) f.spawnWhy.fill(WorldGen.SPAWN_WHY.RESTRICTED);
    if (major) for (let x = 1; x < 11; x++) f.grid[6 * f.N + x] = T.ROAD_MD;
    if (duplicate) f.index.dressingLines.push({ ...f.index.dressingLines[0] });
    return SV.dress({ ...f, tx: 0, ty: 0, tileEdgeM: f.N * 7,
      spawnOpts: { roadMask: f.roadMask, spawnWhy: f.spawnWhy, occupied: new Set([6 * f.N + 5]) } });
  };
  const dressed = build(), plants = dressed.wildplants, grass = plants.filter(p => p.crop === 'longgrass');
  const signs = dressed.objects.filter(o => o.kind === 'roadsign');
  const cells = new Set(grass.map(p => Math.floor(p.x / 7) + ',' + Math.floor(p.y / 7)));
  // The lane's hidden pet (street_hidden_pets.test.js) keeps its one grass
  // cell bare; it is seated before the grass rows walk.
  const pet = dressed.guards.map(g => Math.floor(g.x / 7) + ',' + Math.floor(g.y / 7));
  assert.eq(pet.length, 1, 'one hidden pet');
  for (let x = 1; x < 10; x++) for (let y = 4; y <= 8; y++) {
    if (x === 5) continue; // an occupied centre stops this cross-section
    if (pet.includes(x + ',' + y)) continue;
    if (signs.some(o => Math.floor(o.x / 7) === x
      && (y >= 6 ? Math.floor(o.y / 7) >= 6 && Math.floor(o.y / 7) <= y
        : Math.floor(o.y / 7) <= 6 && Math.floor(o.y / 7) >= y))) continue;
    assert.truthy(cells.has(x + ',' + y), `thick grass at ${x},${y}`);
  }
  assert.falsy(cells.has('5,6'), 'existing occupants keep their seat');
  assert.eq(new Set(plants.map(p => p.id)).size, plants.length, 'one stable identity per seat');
  assert.eq(JSON.stringify(build(true).wildplants), '[]', 'restricted land remains empty');
  assert.falsy(build(false, true).wildplants.some(p => Math.floor(p.y / 7) === 6), 'major road exclusions stay intact');
  assert.eq(JSON.stringify(build(false, false, true).wildplants.filter(p => p.crop === 'longgrass').map(p => p.id)),
    JSON.stringify(grass.map(p => p.id)), 'duplicate mapped pieces cannot multiply grass');
  assert.truthy(SaveState.regrows('longgrass'), 'road grass shares normal harvest regrowth');
});

test('street section limits: ordinary roads are capped and share intervals with lamp and paving consumers', () => {
  const name = nameWhere((n,k)=>SV.VARIANT_BY_ID[SV.variantFor(k,n,'minor')]?.baseline,'Ordinary cap');
  const index = indexOfLines([[{x:100,y:100},{x:1900,y:100}]],name);
  assert.truthy(index.dressingLines.length >= 4);
  assert.truthy(index.dressingLines.every(r=>Streets.lineLengthM(r.line,1)<=500+1e-6));
  const parts=SV.lineParts(index.lines[0],1);
  assert.inRange(parts.reduce((n,p)=>n+p.b-p.a,0),1799.999,1800.001);
  assert.truthy(parts.every(p=>p.b-p.a<=500+1e-6));
  assert.gt(new Set(parts.map(p=>p.variant)).size,1,'the cap changes the visible theme, not just the record');
});
test('street section limits: tiny branches inherit the nearest full same-level theme', () => {
  const long={key:'long',size:'path',variant:'old_growth_path',tags:{},line:[{x:100,y:100},{x:500,y:100}]};
  const short={key:'short',size:'path',variant:'slime_trail',tags:{},line:[{x:100,y:100},{x:100,y:140}]};
  const index={mvtToM:1,lines:[{...long},{...short}],dressingLines:[{...long},{...short}]};
  WorldGen.runSteps(SV.boundSectionsSteps(index,1));
  const inherited=index.dressingLines.find(r=>r.key==='short');
  assert.eq(inherited.variant,'old_growth_path');assert.eq(inherited.subsumedBy,'long');
  assert.eq(SV.variantAt(index.lines[1],20),'old_growth_path');
  const higher={...long,tags:{layer:1}};
  const separate={mvtToM:1,lines:[{...higher},{...short}],dressingLines:[{...higher},{...short}]};
  WorldGen.runSteps(SV.boundSectionsSteps(separate,1));
  assert.eq(separate.dressingLines.find(r=>r.key==='short').variant,'slime_trail','an overpass never lends its theme');
});


test('street section limits: short branch inheritance ignores source direction, order and duplicates', () => {
  const a={x:100,y:100},b={x:500,y:100},junction={x:300,y:100},c={x:300,y:140};
  const features=[{id:81,geom:[[a,b]]},{id:82,geom:[[junction,c]]}];
  const before=pathIndex(features);
  const after=pathIndex([...features.slice().reverse().map(f=>({...f,geom:f.geom.map(l=>l.slice().reverse())})),features[0]]);
  assert.eq(pathSectionGeometry(before),pathSectionGeometry(after));
  const short=before.pathSections.find(r=>r.segmentLengthM<75);
  assert.truthy(short.subsumedBy,'short branch points at its owning neighbouring section');
  const owner=before.pathSections.find(r=>r.key===short.subsumedBy);
  assert.eq(short.variant,owner.variant);
});

test('street verge distance: exactly twenty percent overlap counts as row one', () => {
  const halfW=2.75, cell=WorldGen.CELL_M;
  const seat=(overlap,k=1)=>SV.vergeCellAt({halfW},10.5*cell,(25+overlap)*cell-halfW,0,1,1,k,cell);
  const exact=seat(.2);
  assert.eq(exact.iy,25,'inclusive twenty-percent edge is adjacent');
  assert.inRange(exact.roadOverlap,.2-1e-12,.2+1e-12);
  assert.eq(seat(.200001).iy,26,'just over twenty percent is still road');
  assert.eq(seat(.199999).iy,25);
  assert.eq(seat(0).iy,25,'an exactly aligned edge starts outside the road');
  assert.eq(seat(.2,2).iy,26,'the following row is a distinct cell');
  const reversed=SV.vergeCellAt({halfW},10.5*cell,25.2*cell-halfW,0,-1,-1,1,cell);
  assert.eq(reversed.ix,exact.ix);assert.eq(reversed.iy,exact.iy);
});

test('street verge distance: diagonal clipped cells are visited once in bounded outward order', () => {
  const nx=Math.cos(.05),ny=Math.sin(.05),halfW=2;
  const x=.01-nx*halfW,y=.99-ny*halfW;
  const first=SV.vergeCellAt({halfW},x,y,nx,ny,1,1,1);
  assert.eq(first.ix,0);assert.eq(first.iy,0,'a half-cell probe used to skip this lightly clipped corner');
  assert.inRange(first.roadOverlap,.03,.04);
  let seed=37591;
  const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  for(let n=0;n<500;n++) {
    const angle=random()*Math.PI*2,nx=Math.cos(angle),ny=Math.sin(angle),side=random()<.5?-1:1;
    const rec={halfW:random()*14+.1},x=random()*10000-5000,y=random()*10000-5000,seen=new Set();
    let previous=-Infinity;
    for(let k=1;k<=4;k++) {
      const c=SV.vergeCellAt(rec,x,y,nx,ny,side,k,7),key=`${c.ix},${c.iy}`;
      assert.falsy(seen.has(key),'later rows cannot repeat a cell');seen.add(key);
      assert.lte(c.roadOverlap,SV.VERGE_ROAD_OVERLAP_MAX+1e-10);
      const projection=((c.ix+.5)*7-x)*nx*side+((c.iy+.5)*7-y)*ny*side;
      assert.gt(projection,previous,'every row advances outward');previous=projection;
    }
  }
});

test('street verge dressing: light road paint permits ground-only rows but keeps crossing and access gates', () => {
  const halfW=WorldGen.roadOverlayWidthM({class:'minor'})/2;
  const run=(overlap=.2,blocked='',terrain=T.ROAD,fragmented=false)=>{
    const y=(25+overlap)-halfW/WorldGen.CELL_M;
    const line=[{x:10.5*CELL_MVT,y:y*CELL_MVT},{x:42.5*CELL_MVT,y:y*CELL_MVT}];
    const mid={x:26.5*CELL_MVT,y:y*CELL_MVT};
    const grid=new Uint8Array(CPE*CPE).fill(T.PARK),roadMask=new Uint8Array(CPE*CPE),spawnWhy=new Uint16Array(CPE*CPE),occupied=new Set();
    for(let x=0;x<CPE;x++){grid[25*CPE+x]=terrain;if(blocked==='occupied')occupied.add(25*CPE+x);}
    if(blocked==='crossing')for(let y=0;y<CPE;y++){roadMask[y*CPE+26]=1;grid[y*CPE+26]=T.ROAD;}
    if(blocked==='private')spawnWhy.fill(WorldGen.SPAWN_WHY.PRIVATE);
    const index=indexOfLines(fragmented?[[line[1],mid],[mid,line[0]]]:[line],ROCKY,TX,TY,TILE_EDGE_M/EXTENT);
    const row = SV.VERGE_ROWS.rocky_path[0], saved = { ...row };
    Object.assign(row, { crossRoad: false, groundOnly: true, side: 'both' });
    let d;
    try { d=SV.dress({index,tx:TX,ty:TY,N:CPE,tileEdgeM:TILE_EDGE_M,grid,
      spawnOpts:{roadMask,spawnWhy,occupied,roadClass:new Uint8Array(CPE*CPE)}});
    } finally { delete row.groundOnly; delete row.side; Object.assign(row, saved); }
    return [...d.objects,...d.wildplants].filter(o=>o._street==='rocky_path' && o.kind !== 'roadsign');
  };
  const firstRow=items=>items.filter(o=>cellOf(o.y,TY)===25);
  const baseline=run();
  assert.gt(firstRow(baseline).length,20,'lightly painted Small-road terrain accepts the ground-only row');
  assert.eq(JSON.stringify(baseline.map(o=>o.id).sort()),JSON.stringify(run(.2,'',T.ROAD,true).map(o=>o.id).sort()),
    'reversed fragments retain seats under identical occupancy');
  assert.eq(firstRow(run(.200001)).length,0,'more than twenty percent stays outside the first verge');
  assert.eq(firstRow(run(.2,'occupied')).length,0,'live occupancy remains authoritative');
  assert.eq(run(.2,'private').length,0,'access exclusions remain authoritative');
  assert.eq(firstRow(run(.2,'',T.ROAD_MD)).length,0,'a Small-road edge cannot open major road terrain');
  assert.falsy(run(.2,'crossing').some(o=>cellOf(o.x,TX)===26),'masked crossing road remains empty');
});

test('street verge rasterization: twenty-percent edges provide unmasked adjacent seats', () => {
  const halfW=WorldGen.roadOverlayWidthM({class:'minor'})/2;
  const y=25.2-halfW/WorldGen.CELL_M;
  const a={x:10.5*CELL_MVT,y:y*CELL_MVT},b={x:42.5*CELL_MVT,y:y*CELL_MVT};
  const run=lines=>openStreetTile([
    {name:'landcover',features:[{type:3,tags:{class:'meadow'},geom:[wholeTile()]}]},
    {name:'transportation',extent:EXTENT,features:[{type:2,tags:{class:'minor'},geom:lines}]},
    {name:'transportation_name',extent:EXTENT,features:[{type:2,tags:{name:ROCKY},geom:lines}]},
  ]);
  const seats=r=>[...r.streetDress.objects,...r.streetDress.wildplants].filter(o=>o._street==='rocky_path');
  const forward=run([[a,b]]),items=seats(forward);
  assert.gt(items.filter(o=>cellOf(o.y,TY)===25).length,0,'actual rasterization places finds in the clipped edge row');
  assert.gt(items.filter(o=>forward.roadMask[cellOf(o.y,TY)*CPE+cellOf(o.x,TX)]).length,0,'actual rasterization allows stones on the Small road');
});

})();


test('street variants: MD/LG reject stale assigned variants in every paving lookup', () => {
  for (const cls of ['secondary', 'tertiary', 'primary', 'motorway']) {
    const feature = { type: 2, tags: { class: cls }, geom: [[{x:0,y:0},{x:100,y:0}]] };
    const rec = { fi:0, li:0, tags:feature.tags, size:'major', line:feature.geom[0],
      variant:'orchard', fallbackVariant:'berry', variantSegments:[{a:0,b:100,variant:'lantern'}] };
    const entry = { streetIndex:{lines:[rec]}, layers:[] };
    assert.eq(StreetVariants.variantFor('fixed-road', 'Orchard', 'major'), null);
    assert.eq(StreetVariants.variantAt(rec, 50), null);
    assert.eq(StreetVariants.pavementVariantFor(feature.tags, 'orchard'), null);
    const styles = StreetVariants.lineStyles(entry, feature, 0, 0, 1);
    assert.eq(styles.length, 1, 'stale variant interval cannot split a fixed road');
    assert.eq(styles[0].variant, null);
  }
});

test('street sampling: long lines yield without changing points, normals or early stop', () => {
  const points = [], line = [{x:0,y:0},{x:64,y:0},{x:64,y:64}];
  const steps = StreetVariants.sampleLineSteps(line, 1, 1, 0, (...p) => points.push(p));
  let previous = 0, result;
  do {
    result = steps.next();
    assert.lte(points.length - previous, 32, 'each resumable batch bounds callback work');
    previous = points.length;
  } while (!result.done);
  assert.eq(points.length, 129);
  for (let s = 0; s <= 128; s++) {
    assert.eq(JSON.stringify(points[s]), JSON.stringify(s <= 64
      ? [s,s,0,0,-1] : [s,64,s-64,1,0]), 'shared vertices keep the incoming normal');
  }
  const stopped = [];
  WorldGen.runSteps(StreetVariants.sampleLineSteps(line, 1, 1, 0, s => {
    stopped.push(s); return s < 39;
  }));
  assert.eq(stopped.length, 40, 'false stops after exactly the rejecting callback across batches');
  const degenerate = Array.from({length:1024}, () => ({x:1,y:1}));
  assert.gt([...StreetVariants.sampleLineSteps(degenerate, 1, 1, 0, () => {
    throw new Error('zero-length segments have no samples');
  })].length, 1, 'vertex-only scans also return control');
});

test('street dressing: diagonal pilgrim corridor yields inside one road', () => {
  const N=256, index={extent:N,dressingLines:[{key:'long-pilgrim',variant:'pilgrim',size:'minor',
    halfW:3.5,line:[{x:2,y:2},{x:254,y:254}]}]};
  const steps=StreetVariants.dressSteps({index,N,tx:0,ty:0,tileEdgeM:N*7,
    grid:new Uint8Array(N*N).fill(WorldGen.T.GRASS),
    spawnOpts:{occupied:new Set(),spawnWhy:new Uint16Array(N*N)}});
  const labels=[]; let r;
  do { r=steps.next(); if(!r.done) labels.push(r.value); } while(!r.done);
  assert.gt(labels.filter(x=>x==='street sampling').length, 5, 'dense marks are interruptible');
  assert.gt(labels.filter(x=>x==='pilgrim corridor cells').length, 5, 'corridor seating is interruptible');
});
