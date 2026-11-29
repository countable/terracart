// Fixed class/restoration surfaces remain independent of street variants.
(function () {
  test('fixed road surfaces: only Medium/Large classification selects a family', () => {
    for (const cls of ['secondary', 'tertiary']) {
      assert.eq(RoadSurfaces.familyFor({ class: cls }), 'md', cls);
      assert.eq(RoadSurfaces.familyFor({ class: cls, name: 'Berry Orchard Lane' }), 'md', 'name does not create a variant');
    }
    for (const cls of ['motorway', 'trunk', 'primary']) assert.eq(RoadSurfaces.familyFor({ class: cls }), 'lg', cls);
    for (const cls of ['minor', 'residential', 'service', 'path', 'footway', 'cycleway', 'rail']) {
      assert.eq(RoadSurfaces.familyFor({ class: cls }), null, cls + ' keeps its own renderer');
    }
    assert.eq(RoadSurfaces.familyFor(null), null, 'missing source class has no fixed-road treatment');
  });

  test('fixed road surfaces: atlas setup caches four state tiles without pixel reads and clears stale sources', () => {
    const original = document.createElement, draws = [];
    document.createElement = () => {
      const ctx = { drawImage(...args) { draws.push(args); },
        getImageData() { throw new Error('production material setup must not read pixels'); } };
      return { width: 0, height: 0, getContext: () => ctx };
    };
    try {
      const source = { width: 512, height: 128 };
      RoadSurfaces.setSource(source);
      const tiles = ['md', 'lg'].flatMap(family => [false, true].map(state => {
        const tile = RoadSurfaces.tile(family, state);
        assert.truthy(tile, 'all fixed class/state combinations load');
        assert.eq(RoadSurfaces.tile(family, state), tile, 'repeat requests reuse their canvas');
        assert.eq(tile.width, 128); assert.eq(tile.height, 128);
        return tile;
      }));
      assert.eq(new Set(tiles).size, 4, 'class/state combinations do not overwrite each other');
      assert.eq(draws.length, 4, 'each atlas frame is cropped once');
      RoadSurfaces.setSource(null);
      assert.eq(RoadSurfaces.tile('md', false), null, 'an unloaded source cannot leave stale art');
      assert.eq(RoadSurfaces.tile('lg', true), null);
    } finally {
      RoadSurfaces.setSource(null);
      document.createElement = original;
    }
  });
})();
