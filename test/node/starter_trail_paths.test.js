// Ground-ink BFS trails are retired; keep a regression check that the
// compatibility stubs answer empty/false cleanly.
(() => {
  test('chest trails: ground-ink BFS trails are retired', () => {
    assert.eq(Starter.trailPaths({}, 0).length, 0);
    assert.eq(Starter.isTrailTreasure({}, { id: 'treasure_x' }), false);
  });
})();
