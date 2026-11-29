// STREET LAMPS — always-lit restored lamps and walking-path lamp density.
// Restored streets and pre-repaired walking paths keep their lamps warmly lit
// permanently with no fade timer or visit ledger.
(function () {
const S = Streets;
const SW = __trailCounter;
const LP = __streetLampPasses;
const N = 51, CELL_M = 7, TILE_EDGE_M = N * CELL_M, EXTENT = 4096;
const M_PER_PX = CELL_M * N / WorldGen.TILE_PX;
const way = (cls) => ({ id: 9, type: 2, tags: { class: cls },
  geom: [[{ x: 0, y: EXTENT / 2 }, { x: EXTENT, y: EXTENT / 2 }]] });
const mkEntry = (cls) => ({ cellsPerEdge: N, tileEdgeM: TILE_EDGE_M,
  layers: [{ name: 'transportation', extent: EXTENT, features: [way(cls)] }] });
const scene = (over) => Object.assign({
  depth: 0, save: { energy: 10, reachUpgrades: 0, trail: { greeted: true }, inv: [{ id: 'engineer_ring', count: 1 }] }, cellM: CELL_M, cellsPerTile: N, mPerPx: M_PER_PX,
  originPx: { x: 0, y: 0 }, startWorldM: { x: 0, y: 0 }, feetOffsetM: 0,
  playerM: { x: 0, y: 0 }, peekM: { x: 0, y: 0 }, gpsM: { x: 0, y: 0 },
  toasts: [], _toast(text, opts) { this.toasts.push({ text, opts }); },
  pops: [], _popCellNumber(text, color, ix, iy) { this.pops.push({ text, ix, iy }); },
  _drainTrailPrizes() {}, showMessageModal(o) { if (o.onDismiss) o.onDismiss(); },
  _burstAtWorld() { return 1; },
  ...SW,
  _streetLampsForTile: LP._streetLampsForTile,
}, over || {});
const withTile = (entry, fn) => {
  const key = WorldGen.tileKey(0, 0);
  const had = WorldGen.tileCache.get(key);
  WorldGen.tileCache.set(key, entry);
  try { return fn({ key }); }
  finally {
    if (had === undefined) WorldGen.tileCache.delete(key); else WorldGen.tileCache.set(key, had);
  }
};

test('street lamps: WALKING PATHS lay lamps at half the spacing with a 50 m minimum floor', () => {
  assert.eq(S.LAMP_PATH_SPACING_M, S.LAMP_SPACING_M / S.LAMP_PATH_SPACING_DIV, 'derived');
  assert.eq(S.LAMP_PATH_SPACING_DIV, 2);
  for (const c of ['footway', 'path', 'cycleway', 'pedestrian']) {
    assert.truthy(S.isWalkingPath({ class: c }), `${c} is a walking path`);
    assert.eq(S.lampLayFor({ class: c }).spacingM, S.LAMP_PATH_SPACING_M, `${c}: path spacing`);
  }
  assert.falsy(S.isWalkingPath({ class: 'minor' }), 'a street is not');
  assert.eq(S.lampLayFor({ class: 'minor' }).spacingM, S.LAMP_SPACING_M, 'a street keeps its spacing');
  assert.eq(S.lampLayFor({ class: 'footway' }, 50).spacingM, 50, 'a variant\'s own spacing wins');
  const line = (m) => [{ x: 0, y: 0 }, { x: m, y: 0 }];
  const along = (m, tags) => { const l = S.lampLayFor(tags); return S.lampsAlong(line(m), 1, l.spacingM, l.minLenM); };
  assert.eq(along(180, { class: 'minor' }).length, 5, 'a 180 m street: five lamps');
  assert.eq(along(180, { class: 'footway' }).length, 11, 'a 180 m path: eleven');
  assert.eq(S.LAMP_PATH_MIN_LEN_M, 50);
  assert.eq(along(30, { class: 'footway' }).length, 0, 'a 30 m footway (a crossing) stands no lamp');
  assert.eq(along(49, { class: 'footway' }).length, 0, 'nor anything under the path floor');
  assert.eq(along(60, { class: 'footway' }).length, 4, 'a 60 m path stands four');
});

test('street lamps: a WALKING PATH is pre-repaired and its lamps are always lit with no save delta', () => {
  const entry = mkEntry('footway');
  withTile(entry, () => {
    const s = scene({ save: { energy: 10, reachUpgrades: 0, trail: { greeted: true } } });
    const lamps = s._streetLampsForTile(0, 0, entry);
    assert.gt(lamps.length, 0, 'the path stands lamps');
    const L = lamps.find(l => l.s > 100 && l.s < 200);
    assert.truthy(L.path, 'a path lamp');
    const hit = s._roadSectionAt(L.x, TILE_EDGE_M / 2);
    assert.eq(hit.todo.length, 0, 'nothing to repair on a path');
    assert.truthy(Streets.covers(Streets.restoredList(s.save, L.tileKey, L.lineKey, L.path), L.s));
    assert.falsy(s.save.streets, 'pre-repaired is not a save delta');
    assert.falsy(s.save.lampVisits, 'no visit ledger written');
  });
  const road = mkEntry('minor');
  withTile(road, () => {
    const s = scene({ save: { energy: 10, reachUpgrades: 0, trail: { greeted: true } } });
    const L = s._streetLampsForTile(0, 0, road).find(l => l.s > 100 && l.s < 200);
    assert.gt(s._roadSectionAt(L.x, TILE_EDGE_M / 2).todo.length, 0, 'a road is dilapidated');
  });
});

test('street lamps: tapping a mended section flashes already lit without double-paying', () => {
  const entry = mkEntry('minor');
  withTile(entry, () => {
    const flashes = [];
    const s = scene({ save: { energy: 10, reachUpgrades: 0, trail: { greeted: true } }, flash(t) { flashes.push(t); } });
    const L = s._streetLampsForTile(0, 0, entry).find(l => l.s > 100 && l.s < 200);
    s.playerM = { x: L.x, y: L.y };
    const hit = s._roadSectionAt(L.x, TILE_EDGE_M / 2);
    assert.gt(hit.lamps, 0);
    s._runRepairAnimation = (kind, duration, draw, done) => done();
    assert.truthy(s._tapRoadSection(hit));
    const repaired = s.save.trail.metres;
    assert.gt(repaired, 0);
    assert.falsy(s.save.lampVisits, 'no visit ledger created');
    assert.truthy(s._tapRoadSection(s._roadSectionAt(L.x, TILE_EDGE_M / 2)));
    assert.eq(s.save.trail.metres, repaired, 'tapping again never re-pays');
    assert.eq(flashes.pop(), TAP_RELIGHT_FRESH_LINE);
  });
});

test('street lamps: ordinary walking-path lamps do not change habitat populations', () => {
  const grid = new Uint8Array(N * N).fill(WorldGen.T.GRASS);
  const generate = entry => WorldGen.runSteps(HabitatSpawns.populationSteps(
    { tileEdgeM: TILE_EDGE_M, cellM: CELL_M }, { ...entry, grid, cellsPerEdge: N, tileEdgeM: TILE_EDGE_M }, 0, 0,
    { spawnOpts: { occupied: new Set(), spawnWhy: new Uint16Array(N * N) } }
  )).map(c => `${c.id}:${c.kind}@${c.x},${c.y}`).join('|');
  assert.eq(generate(mkEntry('footway')), generate(mkEntry('minor')));
});
})();
