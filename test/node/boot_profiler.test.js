// Headless tests for the older-device performance-profiling hooks (Phaser's
// render step vs our JS, which layer rebuild is expensive on a cell-crossing
// frame, how much drawObjects walks per frame, what device is slow; see
// window.__boot in index.html and its report handler `debug-load-profile`).
//
// Two halves:
//   1. render.js, road_overlay.js and building_overlay.js load headlessly, so
//      their ticks/counters run for REAL against a recording `window.__boot` stub.
//   2. app.js can't load (it needs Phaser), so its hooks are pinned as source
//      text (SCENE_SRC), as are the border-crossing stamp and fog-paint tick
//      inside Render.drawCells (RENDER_SRC; no Graphics-shaped fixture exists).
//
// Every test that sets window.__boot restores it to undefined afterward
// (try/finally) — window IS the shared vm global every other *.test.js file
// in this run also sees, so a stub left behind would leak into them.

(function () {

if (typeof CELL_PX === 'undefined') globalThis.CELL_PX = 32;

function frameProfiler() {
  const start = INDEX_HTML_SRC.indexOf('    // ── Boot profiler');
  const end = INDEX_HTML_SRC.indexOf('</script>', start);
  const source = INDEX_HTML_SRC.slice(start, end);
  let now = 0, nextFrame;
  const handlers = new Map();
  const window = { addEventListener: (name, fn) => handlers.set(name, fn) };
  const document = { hidden: false, addEventListener: window.addEventListener };
  new Function('window', 'document', 'performance', 'requestAnimationFrame', 'PerformanceObserver', source)(
    window, document, { now: () => now }, fn => { nextFrame = fn; }, undefined);
  return {
    boot: window.__boot,
    frame(ms) { now += ms; nextFrame(now); },
    wait(ms) { now += ms; },
    now: () => now,
    hidden(value) { document.hidden = value; handlers.get('visibilitychange')(); },
    event(name) { handlers.get(name)(); },
  };
}

test('boot profiler: boot summary excludes relocation and clips overlapping work', () => {
  const start = INDEX_HTML_SRC.indexOf('      const ms = (v) =>', INDEX_HTML_SRC.indexOf("document.getElementById('debug-load-profile')"));
  const end = INDEX_HTML_SRC.indexOf('      // A real waterfall', start);
  const summary = new Function('B', INDEX_HTML_SRC.slice(start, end) + '\nreturn out.join("\\n");');
  const B = { marks: [{ name: 'MAP PLAYABLE — boot overlay hidden', t: 6110 }], spans: [
    { name: 'centre tile (blocks the boot)', t: 4530, ms: 1580 },
    { name: 'centre tile (blocks the boot)', t: 6810, ms: 9200 },
    { name: 'tile 14/1/1 rasterize', t: 6000, ms: 2000 },
    { name: 'tile 14/2/2 rasterize', t: 7000, ms: 7000 },
    { name: 'scene create', t: 2970, ms: 1560 },
    { name: 'scene create', t: 8000, ms: 2500 },
    { name: 'neighbour ring (in the background)', t: 6110, ms: 10740 },
  ] };
  const result = summary(B);
  assert.truthy(/centre tile\s+1\.58s/.test(result), 'later GPS relocation does not replace boot time');
  assert.truthy(/rasterize\s+110ms/.test(result), 'only the overlap before playable is counted');
  assert.truthy(/scene create\s+1\.56s/.test(result), 'scene restarts are not boot work');
  assert.truthy(/ring\s+10\.74s/.test(result), 'background totals remain available');
  assert.eq(B.spans[2].ms, 2000, 'timeline retains full spans');
  B.marks = [];
  assert.truthy(summary(B).includes('still loading'));
});

test('boot profiler: browser suspension is excluded without hiding foreground stalls', () => {
  const d = frameProfiler();
  d.frame(16); d.frame(16);
  assert.eq(d.boot.live.n, 1);
  d.hidden(true);
  d.frame(1000); // Some browsers still deliver throttled hidden callbacks.
  d.wait(34000);
  d.hidden(false);
  d.frame(16); d.frame(16);
  assert.eq(d.boot.suspendedMs, 35000);
  assert.eq(d.boot.live.n, 2);
  assert.eq(d.boot.live.worst, 16);
  d.frame(400);
  assert.eq(d.boot.live.worst, 400, 'a real foreground stall remains visible');
  assert.eq(d.boot.hitches[0].during, 'unattributed (no named span)');
});

test('boot profiler: power states count held foreground time and stop while hidden', () => {
  const d = frameProfiler(), B = d.boot;
  B.state('screen wake lock', true); B.state('screen wake lock', true);   // idempotent
  d.wait(60000);
  B.state('GPS watch', true);
  d.wait(60000);
  d.hidden(true); d.wait(600000); d.hidden(false);
  d.wait(60000);
  B.state('screen wake lock', false);
  d.wait(60000);
  for (let i = 0; i < 8; i++) B.bump('presence frames');
  const fg = 240000, lines = B.powerLines(fg).join('\n');
  assert.eq(B.power.states['screen wake lock'].ms, 180000, 'ten hidden minutes are not held time');
  assert.eq(B.power.states['screen wake lock'].n, 1);
  assert.includes(lines, 'screen wake lock:');
  assert.truthy(/screen wake lock:\s+3\.0 min \(75%\), 1x$/m.test(lines), lines);
  assert.truthy(/GPS watch:\s+3\.0 min \(75%\), 1x, on now$/m.test(lines), lines);
  assert.includes(lines, '8 presence frames (2.0/min)');
  assert.includes(lines, 'battery: not readable on this browser');
});

test('boot profiler: battery drain needs an unplugged stretch and restarts on resume', () => {
  const d = frameProfiler(), B = d.boot;
  const bat = { level: 0.9, charging: false };
  B.power.rebase = () => { B.power.battery = { bat, level0: bat.level, t0: d.now() }; };
  B.power.rebase();
  d.wait(5 * 60000); bat.level = 0.89;
  assert.includes(B.powerLines(1).join('\n'), '90% → 89% over 5.0 min in the foreground — needs 10 min');
  d.wait(25 * 60000); bat.level = 0.84;
  assert.includes(B.powerLines(1).join('\n'), '90% → 84% over 30.0 min in the foreground (~12%/h)');
  d.hidden(true); d.wait(3600000); bat.level = 0.5; d.hidden(false);
  assert.includes(B.powerLines(1).join('\n'), '50% → 50% over 0.0 min', 'an hour in the pocket is not this game');
  bat.charging = true;
  assert.includes(B.powerLines(1).join('\n'), 'charging — unplug');
});

test('boot profiler (pin): the report prints POWER and the held states are wired', () => {
  assert.includes(INDEX_HTML_SRC, "for (const line of B.powerLines(");
  assert.includes(SCENE_GEO_SRC, "window.__boot?.state?.('screen wake lock', true)");
  assert.includes(SCENE_GEO_SRC, "window.__boot?.state?.('screen wake lock', false)");
  assert.includes(ALL_SRC['geo.js'], "window.__boot?.state?.('GPS watch', on)");
  assert.includes(APP_JS_SRC, "window.__boot?.state?.('story cadence', this._storyPause)");
  assert.includes(MULTIPLAYER_SRC, "window.__boot?.bump?.(msg.t === 'p' ? 'presence frames' : 'other relay frames')");
});

test('boot profiler: page cache lifecycle also resets the frame baseline', () => {
  const d = frameProfiler();
  d.frame(16); d.frame(16);
  d.event('pagehide');
  d.hidden(true);
  d.wait(60000);
  d.hidden(false); // Still hidden until pageshow, regardless of event order.
  d.frame(16);
  d.event('pageshow');
  d.frame(16); d.frame(16);
  assert.eq(d.boot.suspendedMs, 60016, 'overlapping lifecycle events count once');
  assert.eq(d.boot.live.n, 2);
  assert.eq(d.boot.live.worst, 16);
});

test('boot profiler: a heading change inside update is not a still step', () => {
  const start = APP_JS_SRC.indexOf('  update(_, dtMs) {');
  const end = APP_JS_SRC.indexOf('\n  _updateTimed(', start);
  const boot = makeBootStub();
  const update = new Function('window', 'performance', `return ({${APP_JS_SRC.slice(start, end)}}).update;`)(
    { __boot: boot }, { now: () => 0 });
  const scene = { playerM: {x: 0, y: 0}, mapRot: 0, _updateTimed() {} };
  update.call(scene, 0, 33); update.call(scene, 0, 33);
  assert.truthy(scene._boot_still);
  scene._updateTimed = function () { this.mapRot += 0.1; };
  update.call(scene, 0, 33);
  assert.falsy(scene._boot_still, 'render hook sees the changed heading on the same frame');
  assert.eq(boot.ticks.filter(t => t.name === 'update @still').length, 1);
  scene._updateTimed = function () {};
  scene.peekM = { x: 3, y: 0 };
  update.call(scene, 0, 33);
  assert.falsy(scene._boot_still, 'a moving peek is not still');
  update.call(scene, 0, 33);
  assert.truthy(scene._boot_still, 'a held peek has a fixed camera');
  scene.peekM = null;
  update.call(scene, 0, 33);
  assert.falsy(scene._boot_still, 'returning from peek moves the camera');
});

// A minimal recording profiler with the real window.__boot's call shape
// (tick(name, ms), count(name, n)); the real aggregation is index.html's job.
function makeBootStub() {
  const ticks = [], counts = [];
  return {
    ticks, counts,
    tick(name, ms) { ticks.push({ name, ms }); },
    count(name, n) { counts.push({ name, n }); },
    lastTick(name) { return ticks.filter(t => t.name === name).pop(); },
    lastCount(name) { return counts.filter(c => c.name === name).pop(); },
  };
}

// ── RoadOverlay / BuildingOverlay rebuild ticks ─────────────────────────────
// Same fixture geometry road_overlay.test.js / building_overlay.test.js use:
// mPerPx = 10 → tileEdgeM = 2560, cellsPerTile = 512 → one cell is 5 m.
const TILE_EDGE_M = 2560;
function makeGfxStub() {
  return {
    ops: [],
    clear() { this.ops.length = 0; },
    lineStyle() {}, beginPath() {}, moveTo() {}, lineTo() {}, strokePath() {},
    fillPoly() {}, strokePoly() {}, insetStroke() {}, texturePoly() {}, gridPoly() {},
    eraseRect() {}, decorPath() {}, texturePhase() {}, commit() {},
  };
}
function makeContainerStub() {
  return { visible: true, x: 0, y: 0, setVisible(v) { this.visible = v; return this; }, setPosition(x, y) { this.x = x; this.y = y; return this; } };
}
function makeOverlayScene(over) {
  const base = {
    startWorldM: { x: 0, y: 0 }, playerM: { x: 0, y: 0 },
    mPerPx: 10, originPx: { x: 0, y: 0 },
    cellM: 5, cellsPerTile: 512, depth: 0, save: {},
    viewCenterX: 176, viewCenterY: 176, viewLeft: 0, viewTop: 0, viewSize: 352,
    roadGeomGfx: makeGfxStub(), roadGeomContainer: makeContainerStub(),
    buildingGeomGfx: makeGfxStub(), buildingGeomContainer: makeContainerStub(),
    isClaimedKey: () => true,
    playerToWorldCell() {
      const tilePx = WorldGen.TILE_PX;
      const wx = this.originPx.x + this.playerM.x / this.mPerPx;
      const wy = this.originPx.y + this.playerM.y / this.mPerPx;
      const tx = Math.floor(wx / tilePx), ty = Math.floor(wy / tilePx);
      const cellPxSize = tilePx / this.cellsPerTile;
      return { tx, ty, cx: (wx - tx * tilePx) / cellPxSize, cy: (wy - ty * tilePx) / cellPxSize };
    },
  };
  return Object.assign(base, over);
}
const line = (pts, tags) => ({ type: 2, tags: tags || {}, geom: [pts] });
function putRoadTile(tx, ty, features) {
  WorldGen.tileCache.set(`${WorldGen.Z}/${tx}/${ty}`, {
    tileEdgeM: TILE_EDGE_M,
    layers: [{ name: 'transportation', extent: 4096, features }],
  });
}
function putBuildingTile(tx, ty, shapes) {
  WorldGen.tileCache.set(`${WorldGen.Z}/${tx}/${ty}`, { tileEdgeM: TILE_EDGE_M, buildingShapes: shapes });
}

test('boot profiler: road overlay rebuild ticks when window.__boot is present', () => {
  WorldGen.tileCache.clear();
  putRoadTile(0, 0, [line([{ x: 0, y: 0 }, { x: 16, y: 0 }])]);
  const scene = makeOverlayScene();
  const boot = makeBootStub();
  window.__boot = boot;
  try {
    RoadOverlay.draw(scene);
    const t = boot.lastTick('road overlay rebuild');
    assert.truthy(t, 'road overlay rebuild ticked');
    assert.gte(t.ms, 0, 'tick reported a non-negative duration');
  } finally {
    window.__boot = undefined;
    WorldGen.tileCache.clear();
  }
});

test('boot profiler: road overlay draw does not throw with window.__boot absent', () => {
  WorldGen.tileCache.clear();
  putRoadTile(0, 0, [line([{ x: 0, y: 0 }, { x: 16, y: 0 }])]);
  const scene = makeOverlayScene();
  window.__boot = undefined;
  RoadOverlay.draw(scene);   // throws on failure — no return value to assert
  WorldGen.tileCache.clear();
});

test('boot profiler: building overlay rebuild ticks when window.__boot is present', () => {
  WorldGen.tileCache.clear();
  putBuildingTile(0, 0, [{ tier: 9, ownerKey: 'b1', ring: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }] }]);
  const scene = makeOverlayScene();
  const boot = makeBootStub();
  window.__boot = boot;
  try {
    BuildingOverlay.draw(scene);
    const t = boot.lastTick('building overlay rebuild');
    assert.truthy(t, 'building overlay rebuild ticked');
    assert.gte(t.ms, 0, 'tick reported a non-negative duration');
  } finally {
    window.__boot = undefined;
    WorldGen.tileCache.clear();
  }
});

test('boot profiler: building overlay draw does not throw with window.__boot absent', () => {
  WorldGen.tileCache.clear();
  putBuildingTile(0, 0, [{ tier: 9, ownerKey: 'b1', ring: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }] }]);
  const scene = makeOverlayScene();
  window.__boot = undefined;
  BuildingOverlay.draw(scene);
  WorldGen.tileCache.clear();
});

test('overlay rebuild slot: road and building canvas uploads land on separate updates', () => {
  WorldGen.tileCache.clear();
  WorldGen.tileCache.set(`${WorldGen.Z}/0/0`, {
    tileEdgeM: TILE_EDGE_M,
    layers: [{ name: 'transportation', extent: 4096,
      features: [line([{ x: 0, y: 0 }, { x: 16, y: 0 }])] }],
    buildingShapes: [{ tier: 9, ownerKey: 'b1',
      ring: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }] }],
  });
  const scene = makeOverlayScene({ _overlayFrameSeq: 1 });
  const boot = makeBootStub();
  window.__boot = boot;
  const tickCount = (name) => boot.ticks.filter(t => t.name === name).length;
  try {
    RoadOverlay.draw(scene);
    BuildingOverlay.draw(scene);
    assert.eq(tickCount('road overlay rebuild'), 1, 'road takes the first update slot');
    assert.eq(tickCount('building overlay rebuild'), 0, 'building waits rather than sharing the upload frame');
    assert.eq(scene._buildingGeomKey, undefined, 'a deferred first paint is not falsely marked current');

    scene._overlayFrameSeq++;
    RoadOverlay.draw(scene);
    BuildingOverlay.draw(scene);
    assert.eq(tickCount('road overlay rebuild'), 1, 'the current road cache does no work');
    assert.eq(tickCount('building overlay rebuild'), 1, 'building takes the next update slot');

    // Exhaust both 1.5-cell caches together. Road rebuilds now; the retained
    // building paint keeps scrolling from its old anchor for this one frame.
    scene.playerM.x += scene.cellM * 1.75;
    scene._overlayFrameSeq++;
    RoadOverlay.draw(scene);
    BuildingOverlay.draw(scene);
    assert.eq(tickCount('road overlay rebuild'), 2, 'road rebuilds at the pad threshold');
    assert.eq(tickCount('building overlay rebuild'), 1, 'building is still deferred');
    assert.eq(scene.buildingGeomContainer.x, -CELL_PX * 1.75,
      'deferred paint remains aligned from its retained anchor');

    scene._overlayFrameSeq++;
    RoadOverlay.draw(scene);
    BuildingOverlay.draw(scene);
    assert.eq(tickCount('building overlay plan frame'), 1, 'building plans without touching retained paint');
    assert.eq(tickCount('building overlay rebuild'), 1, 'planning stays separate from the expensive paint');
    assert.eq(scene.buildingGeomContainer.x, -CELL_PX * 1.75,
      'the planning update keeps retained paint aligned');

    scene._overlayFrameSeq++;
    RoadOverlay.draw(scene);
    BuildingOverlay.draw(scene);
    assert.eq(tickCount('building overlay rebuild'), 2, 'building paints its saved plan on the following update');
    assert.eq(scene.buildingGeomContainer.x, -CELL_PX * 0.75,
      'fresh paint returns to the current snapped-cell offset');
  } finally {
    window.__boot = undefined;
    WorldGen.tileCache.clear();
  }
});

test('overlay rebuild slot: a same-tile teleport drops a staged building plan', () => {
  WorldGen.tileCache.clear();
  putBuildingTile(0, 0, [{ tier: 9, ownerKey: 'b1',
    ring: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }] }]);
  const scene = makeOverlayScene({ _overlayFrameSeq: 1 });
  const boot = makeBootStub();
  window.__boot = boot;
  try {
    BuildingOverlay.draw(scene);                    // first paint at cell 0
    scene.playerM.x += scene.cellM * 1.75;
    scene._overlayFrameSeq++;
    BuildingOverlay.draw(scene);                    // plan at cell 1
    assert.truthy(scene._buildingGeomPending, 'the retained picture covers one planning update');

    scene.playerM.x += scene.cellM * 3;
    scene._overlayFrameSeq++;
    BuildingOverlay.draw(scene);                    // teleport to cell 4
    assert.falsy(scene._buildingGeomPending, 'the old-anchor plan is discarded');
    assert.eq(scene._buildingGeomFrame.x, scene.cellM * 4,
      'the synchronous replacement belongs to the teleported anchor');
    assert.eq(scene.buildingGeomContainer.x, -CELL_PX * 0.75,
      'fresh paint keeps only the current sub-cell offset');
  } finally {
    window.__boot = undefined;
    WorldGen.tileCache.clear();
  }
});

// ── Render.drawObjects: entries scanned / kept ──────────────────────────────
// Render.drawObjects draws real sprites via Phaser (scene.add, textures,
// pools) well past the counting loop this test targets, so the fixture below
// is deliberately NOT a full Phaser stub — it only has to survive the loop
// that counts. Whatever Render.drawObjects does past that point is expected
// to throw against this minimal fixture; the counts are read back before
// that, and a throw afterward can't un-record them.
function setOfLocal(a) { return new Set(a || []); }
test('boot profiler: drawObjects counts entries scanned and kept', () => {
  WorldGen.tileCache.clear();
  const halfM = (VIEW_CELLS / 2 + 1) * 7;   // cellM=7 below — matches app.js's real cell
  const farAway = halfM * 100;
  WorldGen.tileCache.set(`${WorldGen.Z}/0/0`, {
    objects: [
      { kind: 'tree', x: 5, y: 0, id: 'o1' },            // in range -> kept
      { kind: 'tree', x: farAway, y: 0, id: 'o2' },       // out of range -> not even walked (chunk index)
      { kind: 'chest', x: 3, y: 3, id: 'c1' },            // in range -> kept
      { kind: 'chest', x: 3.2, y: 3.2, id: 'c2' },        // same cellKey as c1 -> dup, scanned only
    ],
    creatures: [
      { id: 'cr1', x: 2, y: 2 },   // not caught, in range -> kept
      { id: 'cr2', x: 2, y: 2 },   // caught -> scanned only
    ],
    wildplants: [
      { id: 'wp1', x: 1, y: 1, crop: 'wheat' },   // not picked, in range -> kept
      { id: 'wp2', x: 1, y: 1, crop: 'wheat' },   // picked -> scanned only
    ],
  });
  const scene = {
    startWorldM: { x: 0, y: 0 }, playerM: { x: 0, y: 0 },
    cellM: 7, depth: 0,
    save: { picked: ['wp2'], caught: ['cr2'], planted: [] },
    viewCenterX: 176, viewCenterY: 176,
    placedRockSet: null, brokenRockSet: new Set(),
    playerToWorldCell() { return { tx: 0, ty: 0, cx: 0, cy: 0 }; },
  };
  const boot = makeBootStub();
  window.__boot = boot;
  try {
    try { Render.drawObjects(scene); } catch (_) { /* expected — no Phaser stub past the loop */ }
    const scanned = boot.lastCount('drawObjects scanned');
    const kept = boot.lastCount('drawObjects kept');
    assert.truthy(scanned, 'scanned count recorded');
    assert.truthy(kept, 'kept count recorded');
    assert.eq(scanned.n, 7, 'scanned = every object + creature + wildplant the walk touched — the far tree sits in a chunk the query never opens');
    assert.eq(kept.n, 4, 'kept = the 4 that survived culling/dedup/caught/picked');
  } finally {
    window.__boot = undefined;
    WorldGen.tileCache.clear();
  }
});

// ── Source pins: app.js hooks that can't load headlessly ───────────────────
test('boot profiler (pin): update() ticks the whole frame and a crossing-frame label', () => {
  assert.truthy(/_uB\.tick\('update \(all\)', _dt\)/.test(SCENE_SRC), 'update (all) ticked');
  assert.truthy(/_uB\.tick\('update @crossing', _dt\)/.test(SCENE_SRC), 'update @crossing ticked');
  assert.truthy(/this\._boot_crossing/.test(SCENE_SRC), 'update() reads the crossing flag drawCells stamps');
});

test('boot profiler (pin): drawCells forwarder ticks a crossing-frame label too', () => {
  assert.truthy(/B\.tick\('drawCells @crossing', dt\)/.test(SCENE_SRC), 'drawCells @crossing ticked');
  assert.truthy(/this\._overlayFrameSeq = \(this\._overlayFrameSeq \|\| 0\) \+ 1/.test(SCENE_SRC),
    'road wrapper opens one shared overlay rebuild slot per update');
});

test('boot profiler (pin): create() wires the game-level prerender/postrender events', () => {
  assert.truthy(/this\.game\.events\.on\('prerender'/.test(SCENE_SRC), 'prerender listener registered');
  assert.truthy(/this\.game\.events\.on\('postrender'/.test(SCENE_SRC), 'postrender listener registered');
  assert.truthy(/__boot\?\.tick\('phaser render'/.test(SCENE_SRC), 'phaser render tick fired from postrender');
});

test('boot profiler (pin): create() populates window.__boot.device', () => {
  assert.truthy(/window\.__boot\.device = device/.test(SCENE_SRC), 'device object assigned onto window.__boot');
  assert.truthy(/deviceMemory/.test(SCENE_SRC), 'navigator.deviceMemory read');
  assert.truthy(/WEBGL_debug_renderer_info/.test(SCENE_SRC), 'unmasked GPU strings read (guarded)');
});

test('boot profiler (pin): render.js stamps the crossing flag and ticks the fog repaint', () => {
  assert.truthy(/scene\._boot_crossing = borderDirty/.test(RENDER_SRC), 'border-crossing flag stamped from borderDirty');
  assert.truthy(/_fogB\.tick\('fog paint'/.test(RENDER_SRC), 'fog repaint ticked');
});

})();
