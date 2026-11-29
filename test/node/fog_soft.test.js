// Fog-of-war renderer removed from src/render.js (Tier B cleanup; Batch 3 removes src/fog.js + fog*.test.js).
test('fog renderer: detached from src/render.js', () => {
  assert.eq(typeof window.fogDistField, 'undefined');
  assert.eq(typeof window.fogRampAlpha, 'undefined');
  assert.falsy(/\bFog\./.test(RENDER_SRC), 'zero Fog.* calls remain in src/render.js');
});
