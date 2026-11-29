// Synthetic pond carving is retired (watering can refills at Home).
// Keep a regression check that the compatibility stubs leave grids untouched.
(() => {
  const N = 32, CELL_M = 7;
  test('starter pond: synthetic pond carving is retired and leaves tile grids untouched', () => {
    const grid = new Uint8Array(N * N).fill(WorldGen.T.GRASS);
    const entry = { cellsPerEdge: N, tileEdgeM: N * CELL_M, status: 'ready', _spawned: true, grid, objects: [], wildplants: [] };
    const scene = { save: { starterCratesAt: { x: 16.5 * CELL_M, y: 16.5 * CELL_M } }, cellM: CELL_M, tileEdgeM: N * CELL_M, cellsPerTile: N, depth: 0, ...__pond };
    scene._carveStarterPond(entry, 0, 0);
    scene._carveStarterPondAround();
    assert.falsy(scene.save.starterPondAt, 'no synthetic pond frozen');
    assert.truthy(entry.grid.every(t => t === WorldGen.T.GRASS), 'grid untouched');
  });
})();
