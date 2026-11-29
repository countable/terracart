// Canvas-2D TerrainCache hijack removed from src/render.js (Tier B cleanup; delete in Batch 3).
test('terrain cache: Canvas-2D TerrainCache removed from Render', () => {
  assert.eq(Render.TerrainCache, undefined);
});
