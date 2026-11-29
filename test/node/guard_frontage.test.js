(function () {
  const N = 40, cellM = 7, edge = N * cellM, homeM = { x: -5000, y: 0 };
  function fixture(side) {
    let cx = 140, cy = 140;
    for (let x = 10; x < 30; x++) {
      const rng = WorldGen.makeRng(Lairs.hashKey(Lairs.structureKey(0, 0, x, 20)));
      if (rng() >= Lairs.occupancyFor(9)) continue;
      const strength = rng();
      if (Lairs.groupFor(9, strength, rng, true)) continue;
      cx = x * cellM; break;
    }
    const h = 14, ring = new Float32Array([cx - h, cy - h, cx + h, cy - h, cx + h, cy + h, cx - h, cy + h]);
    const shape = { key: 'ring-house', tier: 9, ring, areaM2: 4 * h * h };
    const entry = { cellsPerEdge: N, tileEdgeM: edge, grid: new Uint8Array(N * N),
      buildingShapes: [shape], objects: [], roadMask: new Uint8Array(N * N), spawnWhy: new Uint32Array(N * N) };
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++)
      if (Math.abs((x + .5) * cellM - cx) < h && Math.abs((y + .5) * cellM - cy) < h) entry.grid[y * N + x] = WorldGen.T.BUILDING_SMALL;
    entry._spawnOpts = { roadMask: entry.roadMask, spawnWhy: entry.spawnWhy };
    const normal = { east: [1, 0], west: [-1, 0], south: [0, 1], north: [0, -1] }[side];
    if (normal) {
      const at = { x: cx + normal[0] * (h + 21), y: cy + normal[1] * (h + 21) };
      const line = normal[0] ? [{ x: at.x, y: cy - 50 }, { x: at.x, y: cy + 50 }] : [{ x: cx - 50, y: at.y }, { x: cx + 50, y: at.y }];
      entry.layers = [{ name: 'transportation', extent: edge, features: [{ type: 2, id: 1, tags: { class: 'minor' }, geom: [line] }] }];
    }
    const cand = [...Lairs.buildIndex(entry, 0, 0, cellM, edge).buckets.values()].flat()[0];
    return { entry, cand, cx, cy, h };
  }
  const wake = f => Lairs.garrisonFor(f.entry, f.cand, { tileEdgeM: edge, homeM });

  test('guard ring: ruins seat guards deterministically in a 1-cell ring without MVT doorway projection', () => {
    const streetDoor = BuildingLowPoly.streetDoor, transportLines = RoadOverlay.transportLines;
    let doors = 0, streets = 0;
    BuildingLowPoly.streetDoor = (...args) => { doors++; return streetDoor(...args); };
    RoadOverlay.transportLines = function* (...args) { streets++; yield* transportLines(...args); };
    try {
      const f = fixture('east'), guards = wake(f);
      assert.gt(guards.length, 0, 'ruin wakes guards in the 1-cell ring');
      const radii = Lairs.seatRadii(f.cand.halfW, f.cand.halfH, cellM);
      for (const g of guards) {
        const dist = Math.hypot(g.x - f.cand.wx, g.y - f.cand.wy);
        assert.gte(dist, radii.ring - cellM, 'outside the building footprint');
        assert.lte(dist, radii.ring * 1.35 + cellM, 'within the 1-cell ring band');
      }
      assert.eq(JSON.stringify(guards), JSON.stringify(wake(f)), 'repeated wakes are deterministic');
      assert.eq(doors, 0, 'never invokes per-building doorway projection');
      assert.eq(streets, 0, 'never scans MVT streets for guard seating');
    } finally {
      BuildingLowPoly.streetDoor = streetDoor; RoadOverlay.transportLines = transportLines;
    }
  });

  test('guard ring: restricted ring drops seats and removing restriction restores identities', () => {
    const f = fixture('east'), guards = wake(f);
    assert.gt(guards.length, 0);
    f.entry.spawnWhy.fill(WorldGen.SPAWN_WHY.RESTRICTED);
    assert.eq(wake(f).length, 0, 'excluded ground seats no guard');
    f.entry.spawnWhy.fill(0);
    assert.eq(JSON.stringify(wake(f)), JSON.stringify(guards), 'removing exclusion restores stable identities and seats');
  });

  test('guard ring: batch occupancy matches fresh checks and ordinary wakes observe live objects', () => {
    const f = fixture('east');
    f.entry.genObjects = [];
    const first = wake(f);
    assert.gt(first.length, 0);
    f.entry.objects = first.map(g => ({ kind: 'rock', pushable: true, x: g.seatX, y: g.seatY }));
    const liveOccupied = Lairs.liveOccupiedFor(f.entry, 0, 0, edge);
    const batch = Lairs.garrisonFor(f.entry, f.cand, { tileEdgeM: edge, homeM, liveOccupied });
    assert.eq(batch.length, 0, 'live objects claim all generated guard seats');
    assert.eq(JSON.stringify(batch), JSON.stringify(wake(f)), 'batch snapshot matches ordinary live occupancy checks');
    f.entry.objects.forEach(o => { o.pushable = false; });
    assert.eq(JSON.stringify(wake(f)), JSON.stringify(first), 'passable scenery preserves the original guard seats');
    f.entry.objects = [];
    assert.eq(JSON.stringify(wake(f)), JSON.stringify(first), 'ordinary wake observes removed live objects without rerolling seats');
  });

  test('guard ring: fort and castle formations keep their existing seats and all 12 groups remain', () => {
    assert.eq(Object.keys(Lairs.GROUPS).length, 12, 'all 12 lair group formations kept');
    for (const tier of [11, 12]) {
      const f = fixture('east');
      f.cand.tier = tier; f.cand.shape.tier = tier;
      if (tier === 12) f.cand.key = f.cand.shape.key = 'citadel';
      const guards = wake(f);
      assert.gt(guards.length, 0, 'held keep has a formation');
      delete f.entry.layers;
      assert.eq(JSON.stringify(wake(f)), JSON.stringify(guards), 'street direction does not move keep formations');
    }
  });

  test('guard ring: road masks still refuse cells on roads', () => {
    const f = fixture('south');
    f.entry.roadMask.fill(1);
    assert.eq(wake(f).length, 0, 'road spawn gate still refuses road cells');
  });
})();
